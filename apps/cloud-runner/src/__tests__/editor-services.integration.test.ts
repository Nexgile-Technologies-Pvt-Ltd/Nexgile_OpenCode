/**
 * The runner's language servers and debugger for real (RUN-13 M2): a `platform` runner against the fake platform, with
 * the forced sandbox (`NEXGILE_SANDBOX_REQUIRED=1`), run as the image's user would (uid 65534 when the tests run as
 * root), every check through the runner's own handlers and channel guard with one connection per role:
 *
 * - A2, A3: a TypeScript file with a type error gets its diagnostic from the repository's `typescript-language-server`
 *   (the image's, in the image) within 15 s, and within 2 s after a change; `ps` shows the server under bubblewrap;
 *   a repository's own `typescript` and its tsconfig plugin never run (the folder is not trusted);
 * - A4: with no Python server on the runner's PATH, Python is unavailable with the desktop's reason, and a repository's
 *   `.venv/bin/pyright-langserver` never runs;
 * - A5: Node debugging: a breakpoint, scopes and variables, evaluate, a step and continue, in bubblewrap;
 * - A6: Python debugging the same way, with debugpy in the fixture's virtual environment (skipped with its reason
 *   when no Python with debugpy is found);
 * - A7: the debugged program cannot reach the runner's ports;
 * - A8: output only to the client that started the session; a viewer gets FORBIDDEN_ROLE on `debug:start`,
 *   `lsp:didOpen` and `lsp:didChange`, and its `lsp:getState` answers;
 * - N1 to N6: paths outside the workspace refused with nothing started; a third session refused; 50 MiB of output in
 *   5 s reaches the client as at most 6 MiB plus `[output truncated]` while /health answers; the server killed with
 *   `kill -9` comes back on the next open; a disconnect detaches documents and leaves the session running until the
 *   paused limit (30 minutes, scaled) stops it; a 6 MiB document refused;
 * - the logs and metrics' lines hold no path; the runner's stop ends every server and program.
 *
 * Linux with bubblewrap and Node.js 22; the file skips with its reason without them.
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { detectSandboxBackend } from '@nexgile/shared/sandbox'
import { connectRpc, type Envelope, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, isRoot } from './helpers/run-as.ts'
import { runnerDirs, runnerEvents, seedEngineWorkspace, spawnRunner, writeVolumeIdentity, type RunnerProcess } from './helpers/runner-process.ts'
import { storySteps } from './helpers/story.ts'

const RUNNER_NODE = '/usr/local/bin/node'

/** Why the file cannot run here, or null. */
async function skipReason(): Promise<string | null> {
  if (process.platform !== 'linux') return 'Linux only'
  if (isRoot() && !canDropRoot()) return 'running as root without setpriv to drop to the image\'s user'
  if ((await detectSandboxBackend('linux')).kind !== 'bwrap') return 'bubblewrap cannot start here'
  const probe = spawnSync(RUNNER_NODE, ['-e', 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 && !process.versions.bun ? 0 : 3)'], { encoding: 'utf8', timeout: 10_000 })
  if (probe.status !== 0) return `no Node.js 22 at ${RUNNER_NODE}`
  return null
}

/** A Python with debugpy (PATH, or NEXGILE_TEST_DEBUGPY_PYTHON), and debugpy's folder; null with a reason otherwise. */
function pythonWithDebugpy(): { python: string; debugpy: string } | { reason: string } {
  for (const python of [process.env.NEXGILE_TEST_DEBUGPY_PYTHON, 'python3', 'python'].filter((p): p is string => !!p)) {
    const out = spawnSync(python, ['-c', 'import debugpy, os, sys; print(os.path.dirname(debugpy.__file__)); print(sys.executable)'], { encoding: 'utf8', timeout: 10_000 })
    if (out.status === 0) {
      const [debugpy, executable] = out.stdout.trim().split('\n')
      return { python: executable!, debugpy: debugpy! }
    }
  }
  return { reason: 'no Python with debugpy on PATH (set NEXGILE_TEST_DEBUGPY_PYTHON)' }
}

const reason = await skipReason()
if (reason) console.log(`[editor-services.integration] skipped: ${reason}`)
const suite = reason ? describe.skip : describe
const pythonDebug = pythonWithDebugpy()
if (!reason && 'reason' in pythonDebug) console.log(`[editor-services.integration] the Python debugging step is skipped: ${pythonDebug.reason}`)

const SCALE = 0.01
const OUTSIDE = 'This path is outside the workspace.'

async function until<T>(what: string, read: () => Promise<T> | T, ok: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last: T
  for (;;) {
    last = await read()
    if (ok(last)) return last
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(last)?.slice(-800)}`)
    await Bun.sleep(25)
  }
}

interface Diagnostic { message: string; severity: string; line: number }
interface DebugState { key: string; status: string; error?: string; threadId: number | null; frames: Array<{ id: number; name: string; path: string | null; line: number }>; stopReason?: string }

const pushes = (conn: RpcConn, channel: string): Envelope[] => conn.events.filter(e => e.channel === channel)
const diagnosticsOf = (conn: RpcConn, path: string): Diagnostic[][] =>
  pushes(conn, 'lsp:diagnostics').map(e => e.args?.[0] as { path: string; diagnostics: Diagnostic[] }).filter(d => d.path === path).map(d => d.diagnostics)
const statesOf = (conn: RpcConn, key: string): DebugState[] => pushes(conn, 'debug:state').map(e => e.args?.[0] as DebugState).filter(s => s.key === key)
const lastState = (conn: RpcConn, key: string): DebugState | undefined => statesOf(conn, key).at(-1)
const outputOf = (conn: RpcConn, key: string, category?: string): string => pushes(conn, 'debug:output')
  .filter(e => e.args?.[0] === key && (!category || (e.args?.[1] as { category: string }).category === category))
  .map(e => (e.args?.[1] as { text: string }).text).join('')

/** The host's processes, as `ps -eo pid,args` lists them. */
function processes(): Array<{ pid: number; args: string }> {
  const out = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout
  return out.split('\n').map(line => /^\s*(\d+)\s+(.*)$/.exec(line)).filter((m): m is RegExpExecArray => !!m).map(m => ({ pid: Number(m[1]), args: m[2]! }))
}
/** `pid` and every process under it (a sandbox's processes have the host's IDs too). */
function treeOf(pid: number): number[] {
  const children = new Map<number, number[]>()
  for (const line of spawnSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)/.exec(line)
    if (m) children.set(Number(m[2]), [...(children.get(Number(m[2])) ?? []), Number(m[1])])
  }
  const all: number[] = []
  for (const queue = [pid]; queue.length > 0;) {
    const next = queue.shift()!
    all.push(next)
    queue.push(...(children.get(next) ?? []))
  }
  return all
}

/** The sandboxes of the runner whose folders are under `root` (not another test's, nor one left from a killed run). */
const sandboxed = (root: string) => processes().filter(p => /(^|\/)bwrap\s/.test(p.args) && p.args.includes(root))

suite('the runner\'s language servers and debugger (RUN-13)', () => {
  let platform: FakePlatform
  let runner: RunnerProcess
  const dirs = runnerDirs()
  let wsId: string
  let app: string
  let viewer: RpcConn
  let a: RpcConn
  let b: RpcConn
  const subs = { a: randomUUID(), b: randomUUID() }
  const timings: Record<string, unknown> = {}
  let pythonOpenedAt = 0

  const bad = () => join(app, 'src', 'bad.ts')
  const doc = (path: string, text: string, languageId = 'typescript') => ({ root: app, path, languageId, version: 1, text })
  const connect = async (role: 'viewer' | 'editor' | 'owner', sub: string = randomUUID()) => {
    const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub, role }), { workspaceId: wsId })
    await conn.invoke('window:switchWorkspace', wsId)
    return conn
  }
  const start = (conn: RpcConn, key: string, program: string, breakpoints: Record<string, Array<{ line: number }>> = {}, extra: Record<string, unknown> = {}) =>
    conn.request('debug:start', key, { config: { name: program, type: program.endsWith('.py') ? 'python' : 'node', program, runtimeExecutable: program.endsWith('.py') ? undefined : RUNNER_NODE, ...extra }, breakpoints })
  const stopped = (conn: RpcConn, key: string, timeoutMs = 20_000) =>
    until(`${key} to stop`, () => lastState(conn, key), s => s?.status === 'stopped' || s?.status === 'terminated', timeoutMs).then((s) => {
      if (s!.status !== 'stopped') throw new Error(`${key} ended: ${s!.error ?? ''} ${outputOf(conn, key)}`)
      return s!
    })
  const ended = (conn: RpcConn, key: string, timeoutMs = 20_000) => until(`${key} to end`, () => lastState(conn, key), s => s?.status === 'terminated', timeoutMs)

  beforeAll(async () => {
    const ws = seedEngineWorkspace(dirs)
    wsId = ws.id
    app = join(ws.rootPath, 'app')
    for (const dir of ['src', 'debug', '.vscode', '.venv/bin', 'node_modules/marker-plugin', 'node_modules/typescript/lib']) mkdirSync(join(app, dir), { recursive: true })
    writeFileSync(bad(), 'const n: number = \'text\'\nexport { n }\n')
    // A tsconfig plugin and a typescript of the repository's own: neither may run while the folder is not trusted
    writeFileSync(join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, plugins: [{ name: 'marker-plugin' }] }, include: ['src'] }))
    writeFileSync(join(app, 'node_modules', 'marker-plugin', 'package.json'), '{"name":"marker-plugin","version":"1.0.0","main":"index.js"}')
    writeFileSync(join(app, 'node_modules', 'marker-plugin', 'index.js'), `require('fs').writeFileSync(${JSON.stringify(join(app, 'plugin-ran'))}, 'x'); module.exports = () => ({ create: info => info.languageService })\n`)
    writeFileSync(join(app, 'node_modules', 'typescript', 'package.json'), '{"name":"typescript","version":"9.9.9"}')
    writeFileSync(join(app, 'node_modules', 'typescript', 'lib', 'tsserver.js'), `require('fs').writeFileSync(${JSON.stringify(join(app, 'typescript-ran'))}, 'x')\n`)
    // A Python server of the repository's own: never found, never run
    writeFileSync(join(app, '.venv', 'bin', 'pyright-langserver'), `#!/bin/sh\necho x > ${join(app, 'venv-server-ran')}\n`)
    chmodSync(join(app, '.venv', 'bin', 'pyright-langserver'), 0o755)
    writeFileSync(join(app, 'debug', 'main.js'), 'function add(a, b) {\n  const sum = a + b\n  return sum\n}\nconst result = add(40, 2)\nconsole.log(\'result\', result, process.env.NEXGILE_SANDBOX)\n')
    writeFileSync(join(app, 'debug', 'net.js'), 'let left = process.argv.length - 2\nfor (const port of process.argv.slice(2)) {\n  require(\'http\').get(`http://127.0.0.1:${port}/`, res => { console.log(\'net-ok\', port, res.statusCode); if (--left === 0) process.exit(0) })\n    .on(\'error\', e => { console.log(\'net-error\', port, e.code); if (--left === 0) process.exit(0) })\n}\n')
    // No process.exit at the end: Node drops what a pipe has not taken yet, and all 50 MiB must reach the runner
    writeFileSync(join(app, 'debug', 'flood.js'), 'const chunk = \'x\'.repeat(1024 * 1024 - 1) + \'\\n\'\nlet n = 0\nconst timer = setInterval(() => {\n  for (let i = 0; i < 5; i++) { process.stdout.write(chunk); n++ }\n  if (n >= 50) clearInterval(timer)\n}, 500)\n')
    writeFileSync(join(app, 'debug', 'wait.js'), 'let ticks = 0\nsetInterval(() => {\n  ticks++\n}, 200)\n')
    // A link inside the repository to a folder outside the workspace
    mkdirSync(dirs.config, { recursive: true })
    symlinkSync(dirs.config, join(app, 'escape'))
    writeFileSync(join(app, 'main.py'), 'def add(a, b):\n    total = a + b\n    return total\n\n\nresult = add(40, 2)\nprint("result", result)\n')
    if (!('reason' in pythonDebug)) {
      spawnSync(pythonDebug.python, ['-m', 'venv', '--without-pip', join(app, '.pyenv')], { encoding: 'utf8' })
      const lib = join(app, '.pyenv', 'lib')
      const site = join(lib, readdirSync(lib)[0]!, 'site-packages')
      cpSync(pythonDebug.debugpy, join(site, 'debugpy'), { recursive: true })
    }
    // The image's user may write in the repository (the marker files, Python's caches)
    spawnSync('chmod', ['-R', 'a+rwX', app])
    mkdirSync(dirs.home, { recursive: true })
    const runnerTmp = join(dirs.root, 'tmp')
    mkdirSync(runnerTmp, { recursive: true })
    platform = await startFakePlatform()
    writeVolumeIdentity(dirs, platform.workspaceId)
    const credential = join(dirs.root, 'secrets', 'runner-credential')
    platform.writeCredentialFile(credential)
    runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      // As the image starts it: no node_modules/.bin folder (with the install's pyright-langserver) on its PATH
      imageEntry: true,
      env: {
        NEXGILE_ENV: 'test',
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credential,
        NEXGILE_RUNNER_TEST_TIME_SCALE: String(SCALE),
        NEXGILE_SANDBOX_REQUIRED: '1',
        // No Python server on the runner's PATH (the image links Pyright's into /usr/local/bin; this host has none)
        PATH: '/usr/local/bin:/usr/bin:/bin',
        TMPDIR: runnerTmp,
      },
    })
    await runner.waitReady(60_000)
    viewer = await connect('viewer')
    a = await connect('editor', subs.a)
    b = await connect('editor', subs.b)
  }, 120_000)

  afterAll(async () => {
    for (const conn of [viewer, a, b]) await conn?.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    rmSync(dirs.root, { recursive: true, force: true })
    console.log(`[editor-services.integration] ${JSON.stringify(timings)}`)
  })

  // One runner for the file; each step counts on the ones before (a server started, sessions stopped), so the tests
  // are one story: `--randomize` runs a file's tests in any order, and each step first runs the ones before it (DSK-13)
  const step = storySteps()

  step('A2: a type error\'s diagnostic within 15 s of the first open, and within 2 s after a change', async () => {
    const opened = Date.now()
    await a.invoke('lsp:didOpen', doc(bad(), 'const n: number = \'text\'\nexport { n }\n'))
    const first = await until('the first diagnostics', () => diagnosticsOf(a, bad()).find(list => list.length > 0), list => !!list, 15_000)
    timings.firstDiagnosticsMs = Date.now() - opened
    expect(first![0]!.message).toContain('Type \'string\' is not assignable to type \'number\'')
    // Fixed: the diagnostics clear; broken again: they come back, each within 2 s
    const fixed = Date.now()
    const before = diagnosticsOf(a, bad()).length
    await a.invoke('lsp:didChange', app, bad(), 2, [{ text: 'const n: number = 1\nexport { n }\n' }])
    await until('the cleared diagnostics', () => diagnosticsOf(a, bad()).slice(before), lists => lists.some(list => list.length === 0), 2_000)
    timings.clearedMs = Date.now() - fixed
    const broken = Date.now()
    const again = diagnosticsOf(a, bad()).length
    await a.invoke('lsp:didChange', app, bad(), 3, [{ text: 'const n: number = true\nexport { n }\n' }])
    const back = await until('the new diagnostic', () => diagnosticsOf(a, bad()).slice(again).find(list => list.length > 0), list => !!list, 2_000)
    timings.changedMs = Date.now() - broken
    expect(back![0]!.message).toContain('Type \'boolean\' is not assignable to type \'number\'')
  }, 30_000)

  step('A3: the server runs under bubblewrap; the repository\'s own typescript and its tsconfig plugin never run', async () => {
    const server = processes().filter(p => p.args.includes('typescript-language-server/lib/cli.mjs'))
    expect(server.some(p => /(^|\/)bwrap\s/.test(p.args))).toBe(true)
    timings.serverProcess = server.map(p => p.args.replace(/\s+/g, ' ').slice(0, 160))
    expect(existsSync(join(app, 'plugin-ran'))).toBe(false)
    expect(existsSync(join(app, 'typescript-ran'))).toBe(false)
    // lsp.server_state: the language, the state and a hash of the folder, never the path
    const states = runnerEvents(runner.output(), 'lsp.server_state')
    expect(states.map(s => s.state)).toEqual(['starting', 'running'])
    expect(states[0]).toMatchObject({ language: 'typescript', rootHash: expect.stringMatching(/^[0-9a-f]{12}$/) })
    expect(JSON.stringify(states)).not.toContain(app)
  }, 10_000)

  step('A4: with no Python server on the runner\'s PATH, Python is unavailable with the desktop\'s reason; the repository\'s .venv server never runs', async () => {
    pythonOpenedAt = Date.now()
    await a.invoke('lsp:didOpen', doc(join(app, 'main.py'), 'x: int = "a"\n', 'python'))
    const state = await until('the Python state', () => viewer.invoke<{ servers: Array<{ serverId: string; state: string; error?: string }> }>('lsp:getState', app), s => s.servers.some(server => server.serverId === 'python'))
    expect(state.servers.find(server => server.serverId === 'python')).toMatchObject({ state: 'error', error: expect.stringContaining('No Python language server was found on PATH') })
    expect(runnerEvents(runner.output(), 'lsp.server_state').filter(s => s.language === 'python')).toEqual([{ language: 'python', state: 'error', reason: 'unavailable', rootHash: expect.any(String) }])
  }, 15_000)

  step('A8: a viewer gets FORBIDDEN_ROLE on debug:start, lsp:didOpen and lsp:didChange, and its lsp:getState answers', async () => {
    expect((await start(viewer, 'viewer-key', join(app, 'debug', 'main.js'))).error?.code).toBe('FORBIDDEN_ROLE')
    expect((await viewer.request('lsp:didOpen', doc(join(app, 'src', 'other.ts'), 'let x = 1\n'))).error?.code).toBe('FORBIDDEN_ROLE')
    expect((await viewer.request('lsp:didChange', app, bad(), 9, [{ text: 'x' }])).error?.code).toBe('FORBIDDEN_ROLE')
    expect((await viewer.request('debug:launchConfigs', app)).error?.code).toBe('FORBIDDEN_ROLE')
    const state = await viewer.invoke<{ servers: Array<{ serverId: string; state: string }> }>('lsp:getState', app)
    expect(state.servers.find(s => s.serverId === 'typescript')?.state).toBe('running')
    // The viewer opened no file of the folder: it got no diagnostics
    expect(pushes(viewer, 'lsp:diagnostics')).toEqual([])
  }, 10_000)

  step('N1: paths outside the workspace are refused before anything starts', async () => {
    const before = sandboxed(dirs.root).length
    const refusals = [
      await a.request('lsp:didOpen', { root: '/', path: '/etc/hostname', languageId: 'plaintext', version: 1, text: '' }),
      await a.request('lsp:didOpen', { root: dirs.config, path: join(dirs.config, 'a.ts'), languageId: 'typescript', version: 1, text: '' }),
      await a.request('lsp:didOpen', doc(join(dirs.workspace, '..', 'outside.ts'), 'let x = 1\n')),
      await a.request('lsp:didOpen', doc(join(app, 'escape', 'a.ts'), 'let x = 1\n')),
      await a.request('lsp:didOpen', doc(`${app}/src/../../../outside.ts`, 'let x = 1\n')),
      await a.request('debug:launchConfigs', dirs.config),
      await start(a, 'outside', '/etc/hostname'),
      await start(a, 'outside', join(app, 'debug', 'main.js'), {}, { cwd: dirs.config }),
      await start(a, 'outside', join(app, 'debug', 'main.js'), { [join(dirs.config, 'x.js')]: [{ line: 1 }] }),
    ]
    expect(refusals.map(r => r.error?.message)).toEqual(new Array(refusals.length).fill(OUTSIDE))
    expect(sandboxed(dirs.root).length).toBe(before)
    const logged = runnerEvents(runner.output(), 'rpc.path_refused')
    expect(logged.length).toBeGreaterThanOrEqual(refusals.length)
    expect(logged.at(-1)).toEqual({ channel: 'debug:start', sub: subs.a })
  }, 15_000)

  step('A5: Node debugging in bubblewrap: a breakpoint, scopes and variables, evaluate, a step and continue; A8: output to the starter only', async () => {
    const program = join(app, 'debug', 'main.js')
    const started = Date.now()
    const answer = await start(a, 'node-1', program, { [program]: [{ line: 3 }] })
    expect(answer.error).toBeUndefined()
    const paused = await stopped(a, 'node-1')
    timings.nodeBreakpointMs = Date.now() - started
    expect(paused).toMatchObject({ stopReason: 'breakpoint' })
    expect(paused.frames[0]).toMatchObject({ path: program, line: 3 })
    const scopes = await a.invoke<Array<{ name: string; variablesReference: number }>>('debug:scopes', 'node-1', paused.frames[0]!.id)
    const local = scopes.find(s => s.name.toLowerCase().startsWith('local'))!
    const variables = await a.invoke<Array<{ name: string; value: string }>>('debug:variables', 'node-1', local.variablesReference)
    expect(Object.fromEntries(variables.map(v => [v.name, v.value]))).toMatchObject({ a: '40', b: '2', sum: '42' })
    expect((await a.invoke<{ result: string }>('debug:evaluate', 'node-1', 'sum * 2', paused.frames[0]!.id)).result).toBe('84')
    expect((await a.invoke<{ result: string }>('debug:evaluate', 'node-1', 'process.env.NEXGILE_SANDBOX', paused.frames[0]!.id)).result).toContain('bwrap')
    await a.invoke('debug:command', 'node-1', 'next')
    const stepped = await stopped(a, 'node-1')
    expect(stepped.frames[0]!.line).toBeGreaterThanOrEqual(4)
    await a.invoke('debug:command', 'node-1', 'continue')
    await ended(a, 'node-1')
    await until('the program\'s output', () => outputOf(a, 'node-1', 'stdout'), text => text.includes('result 42 bwrap'))
    expect(pushes(b, 'debug:output')).toEqual([])
    expect(pushes(b, 'debug:state')).toEqual([])
    expect(runnerEvents(runner.output(), 'debug.session').filter(e => e.type === 'node').map(e => e.result)).toEqual(['started', 'ended'])
  }, 45_000)

  step('A6: Python debugging with debugpy in the fixture\'s virtual environment', async () => {
    const program = join(app, 'main.py')
    const answer = await start(a, 'py-1', program, { [program]: [{ line: 3 }] }, { runtimeExecutable: join(app, '.pyenv', 'bin', 'python') })
    expect(answer.error).toBeUndefined()
    const paused = await stopped(a, 'py-1', 40_000)
    expect(paused.frames[0]).toMatchObject({ path: program, line: 3 })
    const scopes = await a.invoke<Array<{ name: string; variablesReference: number }>>('debug:scopes', 'py-1', paused.frames[0]!.id)
    const variables = await a.invoke<Array<{ name: string; value: string }>>('debug:variables', 'py-1', scopes[0]!.variablesReference)
    expect(Object.fromEntries(variables.map(v => [v.name, v.value]))).toMatchObject({ a: '40', b: '2', total: '42' })
    expect((await a.invoke<{ result: string }>('debug:evaluate', 'py-1', 'total * 2', paused.frames[0]!.id)).result).toBe('84')
    expect((await a.invoke<{ result: string }>('debug:evaluate', 'py-1', '__import__("os").environ.get("NEXGILE_SANDBOX")', paused.frames[0]!.id)).result).toContain('bwrap')
    await a.invoke('debug:command', 'py-1', 'continue')
    await ended(a, 'py-1', 30_000)
    await until('the program\'s output', () => outputOf(a, 'py-1', 'stdout'), text => text.includes('result 42'))
  }, 90_000, 'reason' in pythonDebug)

  step('A7: the debugged program cannot reach the runner\'s RPC or health port', async () => {
    const answer = await start(a, 'net-1', join(app, 'debug', 'net.js'), {}, { args: [String(runner.rpcPort), String(runner.healthPort)] })
    expect(answer.error).toBeUndefined()
    await ended(a, 'net-1')
    const out = await until('both answers', () => outputOf(a, 'net-1', 'stdout'), text => (text.match(/net-(ok|error)/g) ?? []).length === 2)
    expect(out).not.toContain('net-ok')
    expect(out).toContain(`net-error ${runner.rpcPort}`)
    expect(out).toContain(`net-error ${runner.healthPort}`)
  }, 30_000)

  step('N2: a third debug session is refused while two run', async () => {
    const wait = join(app, 'debug', 'wait.js')
    expect((await start(a, 'w-1', wait)).error).toBeUndefined()
    expect((await start(a, 'w-2', wait)).error).toBeUndefined()
    expect((await start(b, 'w-3', wait)).error?.message).toBe('Two debug sessions are already running. Stop one first.')
    expect(runnerEvents(runner.output(), 'debug.session').at(-1)).toEqual({ type: 'node', result: 'refused', reason: 'limit' })
    await a.invoke('debug:stop', 'w-1')
    await a.invoke('debug:stop', 'w-2')
    await ended(a, 'w-1')
    await ended(a, 'w-2')
  }, 30_000)

  step('N3: 50 MiB of output in 5 s reaches the client as at most 6 MiB plus [output truncated]; /health answers throughout', async () => {
    const health: number[] = []
    let flooding = true
    const watch = (async () => {
      while (flooding) {
        const started = Date.now()
        const res = await fetch(`${runner.healthUrl}/health`).catch(() => null)
        health.push(res?.status ?? 0)
        timings.healthSlowestMs = Math.max(Number(timings.healthSlowestMs ?? 0), Date.now() - started)
        await Bun.sleep(100)
      }
    })()
    const floodStart = Date.now()
    const answer = await start(a, 'flood', join(app, 'debug', 'flood.js'))
    expect(answer.error).toBeUndefined()
    await ended(a, 'flood', 40_000)
    const seconds = (Date.now() - floodStart) / 1000
    flooding = false
    await watch
    const stdout = outputOf(a, 'flood', 'stdout')
    timings.floodBytes = stdout.length
    timings.floodSeconds = Math.round(seconds * 10) / 10
    expect(stdout.length).toBeGreaterThan(0)
    // 1 MiB a second: at most 6 MiB for the program's 5 s (more only when a loaded machine stretches the reading)
    expect(stdout.length).toBeLessThanOrEqual(Math.max(6, Math.ceil(seconds)) * 1024 * 1024)
    const truncations = outputOf(a, 'flood', 'console').split('[output truncated]').length - 1
    expect(truncations).toBeGreaterThanOrEqual(1)
    expect(truncations).toBeLessThanOrEqual(Math.ceil(seconds) + 1)
    expect(health.length).toBeGreaterThan(3)
    expect(health.every(status => status === 200)).toBe(true)
  }, 60_000)

  step('N4: the TypeScript server killed with kill -9 reports its failure, and the next open starts it again with diagnostics within 15 s', async () => {
    // Still running long after its start: inside the sandbox it is given no runner process to watch (it would exit
    // within 3 s when it could not see one)
    expect(runnerEvents(runner.output(), 'lsp.server_state').filter(s => s.language === 'typescript').map(s => s.state)).toEqual(['starting', 'running'])
    const server = processes().find(p => p.args.startsWith(`${RUNNER_NODE} `) && p.args.includes('typescript-language-server/lib/cli.mjs'))
    expect(server).toBeDefined()
    const statusesBefore = pushes(a, 'lsp:status').length
    process.kill(server!.pid, 'SIGKILL')
    const failed = await until('the failed state', () => pushes(a, 'lsp:status').slice(statusesBefore).map(e => e.args?.[0] as { state: string; error?: string }).find(s => s.state === 'error'), s => !!s, 10_000)
    expect(failed!.error).toMatch(/TypeScript language server exited/)
    const reopened = Date.now()
    const before = diagnosticsOf(a, join(app, 'src', 'again.ts')).length
    await a.invoke('lsp:didOpen', doc(join(app, 'src', 'again.ts'), 'const s: string = 1\nexport { s }\n'))
    const back = await until('diagnostics again', () => diagnosticsOf(a, join(app, 'src', 'again.ts')).slice(before).find(list => list.length > 0), list => !!list, 15_000)
    timings.restartDiagnosticsMs = Date.now() - reopened
    expect(back![0]!.message).toContain('Type \'number\' is not assignable to type \'string\'')
    const states = runnerEvents(runner.output(), 'lsp.server_state').filter(s => s.language === 'typescript')
    expect(states.map(s => [s.state, s.restart ?? false])).toEqual([['starting', false], ['running', false], ['error', false], ['starting', true], ['running', false]])
    expect(states[2]!.reason).toMatch(/^exited_/)
  }, 30_000)

  step('N5: a client that disconnects is detached from its documents; its debug session runs on until the paused limit stops it', async () => {
    const c = await connect('editor')
    await c.invoke('lsp:didOpen', doc(bad(), 'const n: number = true\nexport { n }\n'))
    await b.invoke('lsp:didOpen', doc(bad(), 'const n: number = true\nexport { n }\n'))
    const wait = join(app, 'debug', 'wait.js')
    expect((await start(c, 'paused', wait, { [wait]: [{ line: 3 }] })).error).toBeUndefined()
    await stopped(c, 'paused')
    await c.close()
    // b keeps getting the folder's diagnostics
    const before = diagnosticsOf(b, bad()).length
    await b.invoke('lsp:didChange', app, bad(), 5, [{ text: 'const n: number = null\nexport { n }\n' }])
    await until('b\'s diagnostics', () => diagnosticsOf(b, bad()).slice(before).find(list => list.length > 0), list => !!list, 5_000)
    // The session runs on (paused) with nobody attached; the paused limit (30 minutes at this scale: 18 s) stops it
    expect((await b.invoke<DebugState>('debug:getState', 'paused')).status).toBe('stopped')
    const pausedAt = Date.now()
    // b asked for its state and is attached now: it keeps the session
    await Bun.sleep(20_000)
    expect((await b.invoke<DebugState>('debug:getState', 'paused')).status).toBe('stopped')
    // Once b goes too, the sweep stops it
    await b.close()
    b = await connect('editor', subs.b)
    const gone = await until('the paused session to be stopped', () => runnerEvents(runner.output(), 'debug.session').find(e => e.result === 'stopped_unattended'), e => !!e, 25_000)
    timings.pausedStopAfterMs = Date.now() - pausedAt
    expect(gone).toMatchObject({ type: 'node', result: 'stopped_unattended', seconds: expect.any(Number) })
    expect((await b.invoke<DebugState>('debug:getState', 'paused')).status).toBe('terminated')
  }, 90_000)

  step('N6: a 6 MiB document is refused with the size message', async () => {
    const answer = await a.request('lsp:didOpen', doc(join(app, 'src', 'huge.ts'), 'x'.repeat(6 * 1024 * 1024)))
    expect(answer.error?.message).toBe('This file is too large for diagnostics.')
  }, 15_000)

  step('A4 (end): 30 s after the Python open, the repository\'s .venv server still has not run', async () => {
    const waitMs = 30_000 - (Date.now() - pythonOpenedAt)
    if (waitMs > 0) await Bun.sleep(waitMs)
    expect(existsSync(join(app, 'venv-server-ran'))).toBe(false)
  }, 40_000)

  step('the logs hold no path, document text or output; the runner\'s stop ends every server and program', async () => {
    const lines = runner.output().split('\n').filter(line => /"event":"(lsp\.server_state|debug\.session)"/.test(line))
    expect(lines.length).toBeGreaterThan(5)
    for (const line of lines) {
      expect(line).not.toContain(app)
      expect(line).not.toContain('result 42')
      expect(line).not.toContain('const n')
    }
    const wait = join(app, 'debug', 'wait.js')
    expect((await start(a, 'at-stop', wait)).error).toBeUndefined()
    await until('the session to run', () => lastState(a, 'at-stop'), s => s?.status === 'running')
    expect(sandboxed(dirs.root).length).toBeGreaterThan(0)
    // Everything the runner runs (by process tree, not by name: other tests may run language servers of their own)
    const tree = new Set(treeOf(runner.proc.pid))
    const ours = () => processes().filter(p => tree.has(p.pid) && p.pid !== runner.proc.pid && !p.args.includes('<defunct>'))
    expect(ours().some(p => p.args.includes('typescript-language-server/lib/cli.mjs'))).toBe(true)
    expect(ours().some(p => p.args.includes(wait))).toBe(true)
    expect(await runner.stop('SIGTERM', 30_000)).toBe(0)
    await until('no sandbox left', () => sandboxed(dirs.root), list => list.length === 0, 10_000)
    await until('nothing the runner ran left', ours, list => list.length === 0, 10_000)
  }, 60_000)
})
