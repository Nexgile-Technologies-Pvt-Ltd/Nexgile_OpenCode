#!/usr/bin/env bun
/**
 * RUN-13's end-to-end check of the language servers and the debugger (issue #432, "How to evaluate"):
 *
 *   bun run runner:image && bun run infra/runner/editor-smoke.ts --verbose
 *   bun run infra/runner/editor-smoke.ts --model deepseek --verbose     # also #problems through a DeepSeek chat
 *   bun run infra/runner/editor-smoke.ts --url ws://127.0.0.1:9100 --token "$(cat /tmp/runner-dev-token)" --verbose
 *
 * Against the image (the default) it starts, on this host, OPS-01's fake GitHub and RUN-01's fake platform (the
 * runner clones `acme-dev/hello-world` at start, as in `terminal-smoke.ts`), and the image with RUN-09's security
 * profile in platform mode on the host network. It connects Member A and Member B (editors) and a viewer over the
 * runner's WebSocket RPC, so every call goes through RUN-10's guard. With `--url` it uses a runner that is already
 * running (RUN-01's `dev` mode with `NEXGILE_SANDBOX_REQUIRED=1`, on this host): the token is A's, and the checks
 * that need a second member or a viewer run only when `--editor-token` and `--viewer-token` are given.
 *
 * In a folder `editor-smoke/` of the repository (written with `workbench:writeTextFile`, as the editor saves):
 * 1. A TypeScript file with a type error: `lsp:diagnostics` within 15 s of the first `lsp:didOpen`, cleared within
 *    2 s of a `didChange` that fixes it and back within 2 s of one that breaks it again (A2); the server runs under
 *    `bwrap` (A3).
 * 2. A Python file with a type error: Pyright's diagnostics from the image's `pyright-langserver` within 15 s, its
 *    server under `bwrap` too (A4).
 * 3. A Node program under the debugger: a stop at the breakpoint, the locals from `debug:scopes` and
 *    `debug:variables`, `debug:evaluate`, a step and continue, the program in the sandbox (`NEXGILE_SANDBOX`) (A5).
 * 4. From a debugged program, the runner's RPC and health ports cannot be reached (A7).
 * 5. Only the starter gets the session's output; the viewer gets FORBIDDEN_ROLE on `debug:start` and `lsp:didOpen`
 *    and its `lsp:getState` answers (A8).
 * 6. `--model deepseek`: the TypeScript file's problems, as `#problems` attaches them (the desktop's
 *    `<context provider="problems">` block), go to a DeepSeek chat in the repository; the agent fixes the file, and
 *    the next `didChange` with its text clears the diagnostics.
 * 7. The runner's log has `lsp.server_state` and `debug.session` lines and no path, document text or program
 *    output; `docker stop` exits 0.
 * 3b. A Python program under the debugger, with debugpy in the fixture's virtual environment (A6): the venv is made
 *    from the image's Python (uv's, for the bundled scripts) and debugpy is copied in from a Python on this host
 *    (`NEXGILE_TEST_DEBUGPY_PYTHON`, or `python3` on PATH), since the sandbox reaches no package index; SKIP
 *    without one.
 *
 * One PASS, FAIL or SKIP line per check; exit 1 on any FAIL. `--verbose` prints the diagnostics, the stop at the
 * breakpoint and the evaluated values. `--json <file>` writes the checks and the timings. Tokens and keys are never
 * printed; the model key goes to the runner over RPC only.
 *
 * Options: --url <ws://…> --token <t> [--editor-token <t>] [--viewer-token <t>] [--health-port 9101],
 *          --model none|deepseek, --verbose, --json <file>, --keep (leave the container), --rpc-port 9140,
 *          --health-port 9141.
 * Environment: RUNNER_IMAGE (default nexgile/cloud-runner:dev), EDITOR_SMOKE_EXTRA_CA (a PEM bundle of a
 *              TLS-inspecting proxy between this host and the model's API, for test hosts only), DEEPSEEK_API_KEY
 *              (with --model deepseek).
 */
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CliRpcClient } from '../../apps/cli/src/client.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import { startFakeGitHub, type FakeGitHub } from '../dev/fake-github/server.ts'
import { startFixtureGateway } from './browser-live-smoke.ts'

const ROOT = resolve(import.meta.dir, '../..')
const REPO = 'acme-dev/hello-world'
const WORKDIR = `/data/workspace/${REPO}`
const GITHUB_HOST = 'github.test'
const DEEPSEEK_MODEL = 'deepseek-chat'
const MB = 1024 * 1024
const BROKEN_TS = 'export function double(value: number): number {\n  return value * 2\n}\n\nconst label: number = \'eight\'\nexport const result = double(label)\n'
const FIXED_TS = 'export function double(value: number): number {\n  return value * 2\n}\n\nconst label: number = 8\nexport const result = double(label)\n'
const BROKEN_PY = 'def double(value: int) -> int:\n    return value * 2\n\n\ncount: int = "eight"\nprint(double(count))\n'
const DEBUG_JS = 'function add(a, b) {\n  const sum = a + b\n  return sum\n}\nconst result = add(40, 2)\nconsole.log(\'result\', result, process.env.NEXGILE_SANDBOX)\n'
const DEBUG_PY = 'def add(a, b):\n    total = a + b\n    return total\n\n\nresult = add(40, 2)\nprint("result", result)\n'
const NET_JS = 'let left = process.argv.length - 2\nfor (const port of process.argv.slice(2)) {\n  require(\'http\').get(`http://127.0.0.1:${port}/`, res => { console.log(\'net-ok\', port, res.statusCode); if (--left === 0) process.exit(0) })\n    .on(\'error\', e => { console.log(\'net-error\', port, e.code); if (--left === 0) process.exit(0) })\n}\n'

// ---------------------------------------------------------------------------------------------------------------
// Checks

interface Check { ok: boolean | null; what: string; detail?: string }
const checks: Check[] = []
function check(ok: boolean, what: string, detail = ''): boolean {
  checks.push({ ok, what, ...(detail ? { detail } : {}) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`)
  return ok
}
function skip(what: string, why: string): void {
  checks.push({ ok: null, what, detail: why })
  console.log(`SKIP ${what}: ${why}`)
}

let verbose = false
const say = (text: string) => { if (verbose) console.log(text.split('\n').map(line => `     ${line}`).join('\n')) }

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))

async function waitFor<T>(what: string, probe: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 15_000, every = 25): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > until) throw new Error(`timed out after ${ms / 1000} s waiting for ${what}`)
    await sleep(every)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// A member's connection

interface Diagnostic { message: string; severity: string; line: number; column: number; code?: string; source?: string }
interface DebugState { key: string; status: string; error?: string; frames: Array<{ id: number; name: string; path: string | null; line: number }>; stopReason?: string }
interface ServerStatus { root: string; serverId: string; name: string; state: string; error?: string }

class Member {
  readonly pushes: Array<{ channel: string; args: unknown[]; at: number }> = []

  constructor(readonly label: string, readonly client: CliRpcClient) {
    for (const channel of ['lsp:diagnostics', 'lsp:status', 'debug:state', 'debug:output']) {
      client.on(channel, (...args: unknown[]) => { this.pushes.push({ channel, args, at: Date.now() }) })
    }
  }

  invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
    return this.client.invoke(channel, ...args) as Promise<T>
  }

  /** The call's error code (`FORBIDDEN_ROLE`…), its message when it has none, or `ok`. */
  async outcome(channel: string, ...args: unknown[]): Promise<string> {
    try {
      await this.client.invoke(channel, ...args)
      return 'ok'
    } catch (error) {
      return (error as { code?: string }).code ?? (error as Error).message
    }
  }

  of(channel: string): unknown[][] {
    return this.pushes.filter(p => p.channel === channel).map(p => p.args)
  }

  /** Every diagnostics push of `path` so far (the latest last). */
  diagnostics(path: string): Diagnostic[][] {
    return this.of('lsp:diagnostics').map(a => a[0] as { path: string; diagnostics: Diagnostic[] }).filter(d => d.path === path).map(d => d.diagnostics)
  }

  states(key: string): DebugState[] {
    return this.of('debug:state').map(a => a[0] as DebugState).filter(s => s.key === key)
  }

  output(key: string, category?: string): string {
    return this.of('debug:output').filter(a => a[0] === key && (!category || (a[1] as { category: string }).category === category)).map(a => (a[1] as { text: string }).text).join('')
  }

  /** The next diagnostics push of `path` after the `from`-th that `ok` accepts. */
  nextDiagnostics(path: string, from: number, ok: (list: Diagnostic[]) => boolean, ms: number): Promise<Diagnostic[]> {
    return waitFor(`diagnostics of ${path}`, () => this.diagnostics(path).slice(from).find(ok), ms)
  }

  /** The session's next stop (a paused state after the `from`-th state). */
  stopped(key: string, from: number, ms = 30_000): Promise<DebugState> {
    return waitFor(`${key} to stop`, () => this.states(key).slice(from).find(s => s.status === 'stopped' && s.frames.length > 0), ms)
  }

  ended(key: string, ms = 30_000): Promise<DebugState> {
    return waitFor(`${key} to end`, () => this.states(key).find(s => s.status === 'terminated'), ms)
  }
}

const openDoc = (root: string, path: string, text: string, languageId: string, version = 1) => ({ root, path, languageId, version, text })
const nodeConfig = (program: string, extra: Record<string, unknown> = {}) => ({ name: program.split('/').pop(), type: 'node', request: 'launch', program, ...extra })

/** One line per problem, as `#problems` attaches them (packages/app-ui/src/renderer/lib/problems-context.ts). */
function problemsBlock(problems: Array<Diagnostic & { path: string }>, root: string): string {
  const lines = problems.map((p) => {
    const relative = p.path.startsWith(`${root}/`) ? p.path.slice(root.length + 1) : p.path
    const code = p.code ? ` ${/^\d+$/.test(p.code) && p.source === 'typescript' ? `TS${p.code}` : p.code}` : ''
    return `${relative}:${p.line}:${p.column} ${p.severity}${code}${p.source ? ` [${p.source}]` : ''} ${p.message.replace(/\s*\n\s*/g, ' ').trim()}`
  })
  const errors = problems.filter(p => p.severity === 'error').length
  const warnings = problems.filter(p => p.severity === 'warning').length
  const files = new Set(problems.map(p => p.path)).size
  // formatContextBlock (packages/app-ui/src/renderer/lib/chat-context.ts)
  return `<context provider="problems" root="${root}" errors="${errors}" warnings="${warnings}" files="${files}">\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n</context>`
}

// ---------------------------------------------------------------------------------------------------------------
// Options and the container

interface Options {
  url?: string
  token?: string
  editorToken?: string
  viewerToken?: string
  model: 'none' | 'deepseek'
  image: string
  json?: string
  keep: boolean
  verbose: boolean
  rpcPort: number
  healthPort: number
  extraCa?: string
}

function parseOptions(argv: string[]): Options {
  const get = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const model = (get('--model') ?? 'none') as Options['model']
  if (model !== 'none' && model !== 'deepseek') {
    console.error('editor-smoke: --model is none or deepseek')
    process.exit(2)
  }
  const number = (name: string, fallback: number) => {
    const value = Number(get(name) ?? fallback)
    if (!Number.isInteger(value) || value < 1 || value > 65_535) {
      console.error(`editor-smoke: ${name} must be a port number`)
      process.exit(2)
    }
    return value
  }
  const url = get('--url')
  if (url && !get('--token')) {
    console.error('editor-smoke: --url needs --token')
    process.exit(2)
  }
  return {
    ...(url ? { url } : {}),
    ...(get('--token') ? { token: get('--token') } : {}),
    ...(get('--editor-token') ? { editorToken: get('--editor-token') } : {}),
    ...(get('--viewer-token') ? { viewerToken: get('--viewer-token') } : {}),
    model,
    image: process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev',
    ...(get('--json') ? { json: resolve(get('--json')!) } : {}),
    keep: argv.includes('--keep'),
    verbose: argv.includes('--verbose'),
    rpcPort: url ? Number(new URL(url).port || 80) : number('--rpc-port', 9140),
    healthPort: number('--health-port', url ? 9101 : 9141),
    ...(process.env.EDITOR_SMOKE_EXTRA_CA ? { extraCa: resolve(process.env.EDITOR_SMOKE_EXTRA_CA) } : {}),
  }
}

function run(command: string, args: string[]): { code: number; out: string; err: string } {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * MB })
  return { code: result.status ?? 1, out: result.stdout ?? '', err: result.stderr ?? '' }
}
const docker = (args: string[]) => run('docker', args)

/** debugpy's folder in a Python on this host (NEXGILE_TEST_DEBUGPY_PYTHON, else python3 on PATH), or null. */
function hostDebugpy(): string | null {
  for (const python of [process.env.NEXGILE_TEST_DEBUGPY_PYTHON, 'python3'].filter((p): p is string => !!p)) {
    const found = run(python, ['-c', 'import debugpy, os; print(os.path.dirname(debugpy.__file__))'])
    if (found.code === 0 && found.out.trim()) return found.out.trim()
  }
  return null
}

async function waitReady(port: number, alive: () => boolean, ms = 120_000): Promise<boolean> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/ready`, { signal: AbortSignal.timeout(2_000) })
      if (res.ok) return true
    } catch { /* not yet */ }
    if (!alive()) return false
    await sleep(500)
  }
  return false
}

/** The runner's log lines of one event: each line's `fields`. */
function events(log: string, event: string): Array<Record<string, unknown>> {
  return log.split('\n').filter(l => l.includes(`"event":"${event}"`)).flatMap((line) => {
    try {
      return [(JSON.parse(line.slice(line.indexOf('{'))) as { fields?: Record<string, unknown> }).fields ?? {}]
    } catch {
      return []
    }
  })
}

// ---------------------------------------------------------------------------------------------------------------

async function main(): Promise<number> {
  const opts = parseOptions(process.argv.slice(2))
  verbose = opts.verbose
  if (opts.model === 'deepseek' && !process.env.DEEPSEEK_API_KEY) {
    console.error('editor-smoke: --model deepseek needs DEEPSEEK_API_KEY in the environment')
    return 2
  }
  const image = !opts.url
  let imageId = ''
  if (image) {
    if (docker(['image', 'inspect', opts.image]).code !== 0) {
      console.log(`FAIL image ${opts.image} is not in the local image store (build it with bun run runner:image)`)
      return 1
    }
    imageId = docker(['image', 'inspect', '-f', '{{.Id}}', opts.image]).out.trim()
    console.log(`testing ${opts.image} (${imageId.slice(0, 19)})${opts.model === 'deepseek' ? ' with DeepSeek' : ''}`)
  } else {
    console.log(`testing the runner at ${opts.url}${opts.model === 'deepseek' ? ' with DeepSeek' : ''}`)
  }

  const work = mkdtempSync(join(tmpdir(), 'editor-smoke-'))
  const container = `nexgile-editor-smoke-${process.pid}`
  const volume = `${container}-data`
  const secrets: string[] = [opts.token, opts.editorToken, opts.viewerToken].filter((t): t is string => !!t)
  if (process.env.DEEPSEEK_API_KEY) secrets.push(process.env.DEEPSEEK_API_KEY)
  let gh: FakeGitHub | null = null
  let platform: FakePlatform | null = null
  let gateway: Awaited<ReturnType<typeof startFixtureGateway>> | null = null
  const members: Member[] = []
  const timings: Record<string, unknown> = {}
  let stopped = false
  const redact = (text: string) => secrets.reduce((out, secret) => (secret ? out.split(secret).join('[redacted]') : out), text)
  const runnerLog = () => {
    if (!image) return ''
    const logs = docker(['logs', container])
    return `${logs.out}\n${logs.err}`.replace(/\u0000/g, '')
  }
  /** The runner's processes (the container's, or this host's for --url), one command line each. */
  const processes = (): string[] => (image
    ? docker(['top', container, '-eo', 'pid,args']).out.split('\n').slice(1)
    : run('ps', ['-eo', 'pid,args']).out.split('\n').slice(1)).map(line => line.trim().replace(/^\d+\s+/, '')).filter(Boolean)
  const underBwrap = (needle: string) => processes().find(line => /^(\S*\/)?bwrap\s/.test(line) && line.includes(needle))

  try {
    const url = opts.url ?? `ws://127.0.0.1:${opts.rpcPort}`
    let openWorkspace: string | null = null
    const connect = async (label: string, token: string): Promise<Member> => {
      const client = new CliRpcClient(url, { token, requestTimeout: 120_000, connectTimeout: 15_000 })
      await client.connect()
      if (openWorkspace) await client.invoke('window:switchWorkspace', openWorkspace)
      const member = new Member(label, client)
      members.push(member)
      return member
    }
    let tokens: { a: string; b?: string; viewer?: string; owner?: string }

    if (image) {
      // The image's tools
      const nodeVersion = docker(['run', '--rm', '--entrypoint', 'node', opts.image, '--version']).out.trim()
      check(nodeVersion.startsWith('v22.'), 'A1: the image has Node.js 22', nodeVersion)
      const tools = docker(['run', '--rm', '--entrypoint', 'sh', opts.image, '-c',
        'command -v pyright-langserver; node /app/node_modules/pyright/index.js --version; node /app/node_modules/typescript-language-server/lib/cli.mjs --version; node -p "require(\'/app/node_modules/typescript/package.json\').version"']).out.trim().split('\n')
      check(tools[0] === '/usr/local/bin/pyright-langserver' && /^pyright \d/.test(tools[1] ?? ''), 'the image has pyright-langserver on PATH', `${tools[0]}, ${tools[1]}`)
      check(/^\d+\.\d+\.\d+$/.test(tools[2] ?? '') && /^\d+\.\d+\.\d+$/.test(tools[3] ?? ''), 'the image has typescript-language-server and TypeScript in /app/node_modules', `typescript-language-server ${tools[2]}, typescript ${tools[3]}`)
      timings.versions = { node: nodeVersion, pyright: tools[1], typescriptLanguageServer: tools[2], typescript: tools[3] }

      // The fake GitHub, the fake platform and the gateway
      const credDir = join(work, 'cred')
      mkdirSync(credDir)
      chmodSync(credDir, 0o777)
      const credFile = join(credDir, 'runner-credential')
      gh = await startFakeGitHub({ port: 0 })
      const webUrl = `http://${GITHUB_HOST}:${gh.port}`
      platform = await startFakePlatform({
        onBootstrapReissued: (token) => {
          secrets.push(token)
          writeFileSync(credFile, `${token}\n`, { mode: 0o644 })
          chmodSync(credFile, 0o644)
        },
        github: {
          apiUrl: gh.apiUrl, webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem,
          installationId: 1001, repositories: [REPO], mountRoot: '/data/workspace', onToken: token => { secrets.push(token) },
        },
      })
      secrets.push(platform.bootstrapToken)
      platform.writeCredentialFile(credFile)
      chmodSync(credFile, 0o644)
      const hostProxy = process.env.HTTPS_PROXY || process.env.https_proxy
      gateway = await startFixtureGateway(opts.model === 'deepseek' ? ['api.deepseek.com'] : [], hostProxy ? new URL(hostProxy) : null)
      const mint = async (role: 'owner' | 'editor' | 'viewer', name: string) => {
        const token = await platform!.mintClientToken({ sub: randomUUID(), role, name })
        secrets.push(token)
        return token
      }
      tokens = { owner: await mint('owner', 'Olivia Owner'), a: await mint('editor', 'Member A'), b: await mint('editor', 'Member B'), viewer: await mint('viewer', 'Vic Viewer') }

      // The runner
      const extraArgs: string[] = []
      if (opts.extraCa) {
        copyFileSync(opts.extraCa, join(work, 'extra-ca.pem'))
        chmodSync(join(work, 'extra-ca.pem'), 0o644)
        extraArgs.push('-v', `${join(work, 'extra-ca.pem')}:/etc/nexgile-dev/extra-ca.pem:ro`, '-e', 'NODE_EXTRA_CA_CERTS=/etc/nexgile-dev/extra-ca.pem')
      }
      const security = ['--user', '10001:10001', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '--security-opt', `seccomp=${join(ROOT, 'infra/runner/security/seccomp-runner.json')}`, '--security-opt', 'systempaths=unconfined',
        '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=1g', '--tmpfs', '/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001',
        '--ipc', 'private', '--cpus', '2', '--memory', '4096m', '--memory-swap', '4096m', '--pids-limit', '2048']
      const env = {
        NEXGILE_RUNNER_MODE: 'platform',
        NEXGILE_ENV: 'development',
        NEXGILE_RPC_HOST: '127.0.0.1',
        NEXGILE_RPC_PORT: String(opts.rpcPort),
        NEXGILE_HEALTH_HOST: '127.0.0.1',
        NEXGILE_HEALTH_PORT: String(opts.healthPort),
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile-cred/runner-credential',
        GITHUB_API_URL: gh.apiUrl,
        GITHUB_WEB_URL: webUrl,
        HTTPS_PROXY: `http://127.0.0.1:${gateway.port}`,
        NO_PROXY: `127.0.0.1,localhost,${GITHUB_HOST}`,
        NEXGILE_EGRESS_ALLOWED_DOMAINS: GITHUB_HOST,
      }
      docker(['volume', 'create', volume])
      const started = docker(['run', '-d', '--name', container, '--network', 'host', '--add-host', `${GITHUB_HOST}:127.0.0.1`, ...security,
        '-v', `${volume}:/data`, '-v', `${credDir}:/run/nexgile-cred`,
        ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]), ...extraArgs, opts.image])
      if (started.code !== 0) {
        check(false, 'the container started', redact(started.err.trim().split('\n').pop() ?? ''))
        return 1
      }
      const alive = () => docker(['inspect', '-f', '{{.State.Running}}', container]).out.trim() === 'true'
      if (!check(await waitReady(opts.healthPort, alive), 'the runner (platform mode, the fake platform and GitHub) is ready')) {
        console.log(redact(runnerLog().split('\n').slice(-40).join('\n')))
        return 1
      }
      const clone = await waitFor('the clone of the repository', () => events(runnerLog(), 'github.checkout').find(e => e.action === 'clone') ?? false, 60_000, 500).catch(() => null)
      check(clone?.result === 'ok', `the runner cloned ${REPO} into ${WORKDIR} at start`, clone ? `${clone.result}` : 'no github.checkout line')
    } else {
      tokens = { a: opts.token!, ...(opts.editorToken ? { b: opts.editorToken } : {}), ...(opts.viewerToken ? { viewer: opts.viewerToken } : {}) }
    }

    const a = await connect('Member A', tokens.a)
    const workspace = (await a.invoke<Array<{ id: string; rootPath: string }>>('workspaces:get'))[0]!
    await a.invoke('window:switchWorkspace', workspace.id)
    openWorkspace = workspace.id
    const owner = tokens.owner ? await connect('the owner', tokens.owner) : a
    const b = tokens.b ? await connect('Member B', tokens.b) : null
    const viewer = tokens.viewer ? await connect('the viewer', tokens.viewer) : null
    // The repository (the image), or a folder of the workspace (--url)
    const repo = image ? WORKDIR : workspace.rootPath
    const folder = `${repo}/editor-smoke`
    const tsFile = `${folder}/src/broken.ts`
    const pyFile = `${folder}/broken.py`
    const mainJs = `${folder}/debug/main.js`
    const netJs = `${folder}/debug/net.cjs`
    const mainPy = `${folder}/debug/main.py`
    for (const [path, content] of [
      [`${folder}/tsconfig.json`, '{ "compilerOptions": { "strict": true, "noEmit": true, "target": "ES2022", "module": "ESNext" }, "include": ["src"] }\n'],
      [tsFile, BROKEN_TS], [pyFile, BROKEN_PY], [mainJs, DEBUG_JS], [netJs, NET_JS], [mainPy, DEBUG_PY],
    ] as const) {
      const saved = await a.invoke<{ ok: boolean }>('workbench:writeTextFile', path, content)
      if (!saved.ok) throw new Error(`could not write ${path}`)
    }
    console.log(`fixture written in ${folder}`)

    // -----------------------------------------------------------------------------------------------------------
    // 1. TypeScript (A2, A3)
    console.log('1. TypeScript diagnostics')
    let version = 1
    const opened = Date.now()
    await a.invoke('lsp:didOpen', openDoc(folder, tsFile, BROKEN_TS, 'typescript', version))
    const first = await a.nextDiagnostics(tsFile, 0, list => list.length > 0, 15_000).catch(() => null)
    timings.typescriptFirstMs = Date.now() - opened
    check(!!first?.some(d => /Type 'string' is not assignable to type 'number'/.test(d.message)), 'A2: lsp:diagnostics with the type error within 15 s of the first open', `${timings.typescriptFirstMs} ms`)
    if (first) say(first.map(d => `${tsFile}:${d.line}:${d.column} ${d.severity} ${d.message}`).join('\n'))
    let from = a.diagnostics(tsFile).length
    let changed = Date.now()
    await a.invoke('lsp:didChange', folder, tsFile, ++version, [{ text: FIXED_TS }])
    const cleared = await a.nextDiagnostics(tsFile, from, list => list.length === 0, 2_000).then(() => true, () => false)
    timings.typescriptClearedMs = Date.now() - changed
    check(cleared, 'A2: a didChange that fixes it clears them within 2 s', `${timings.typescriptClearedMs} ms`)
    from = a.diagnostics(tsFile).length
    changed = Date.now()
    await a.invoke('lsp:didChange', folder, tsFile, ++version, [{ text: BROKEN_TS }])
    const back = await a.nextDiagnostics(tsFile, from, list => list.length > 0, 2_000).catch(() => null)
    timings.typescriptBackMs = Date.now() - changed
    check(!!back, 'A2: a didChange that breaks it again brings them back within 2 s', `${timings.typescriptBackMs} ms`)
    const tsServer = underBwrap('typescript-language-server')
    check(!!tsServer, 'A3: ps shows the TypeScript server under bwrap', tsServer ? `${tsServer.slice(0, 60)}… ${tsServer.slice(tsServer.indexOf('typescript-language-server') - 20, tsServer.indexOf('typescript-language-server') + 60)}` : 'not found')

    // -----------------------------------------------------------------------------------------------------------
    // 2. Python (A4)
    console.log('2. Python diagnostics')
    const pyOpened = Date.now()
    await a.invoke('lsp:didOpen', openDoc(folder, pyFile, BROKEN_PY, 'python'))
    const py = await a.nextDiagnostics(pyFile, 0, list => list.length > 0, 15_000).catch(() => null)
    timings.pythonFirstMs = Date.now() - pyOpened
    const pyState = (await a.invoke<{ servers: ServerStatus[] }>('lsp:getState', folder)).servers.find(s => s.serverId === 'python')
    check(!!py?.some(d => /is not assignable to declared type "int"/.test(d.message)) && pyState?.name === 'Python (Pyright)', 'A4: Pyright\'s diagnostics from the image\'s pyright-langserver within 15 s', `${timings.pythonFirstMs} ms, ${pyState?.name ?? 'no server'} ${pyState?.state ?? ''}${pyState?.error ? ` (${pyState.error})` : ''}`)
    if (py) say(py.map(d => `${pyFile}:${d.line}:${d.column} ${d.severity} ${d.message}`).join('\n'))
    const pyServer = underBwrap('pyright-langserver')
    check(!!pyServer, 'A4: ps shows the Python server under bwrap', pyServer ? 'bwrap … pyright-langserver --stdio' : 'not found')

    // -----------------------------------------------------------------------------------------------------------
    // 3. Node debugging (A5, A8)
    console.log('3. Node debugging')
    const debugStarted = Date.now()
    const startAnswer = await a.outcome('debug:start', 'smoke-node', { config: nodeConfig(mainJs), breakpoints: { [mainJs]: [{ line: 3 }] } })
    const paused = await a.stopped('smoke-node', 0).catch(() => null)
    timings.nodeBreakpointMs = Date.now() - debugStarted
    check(startAnswer === 'ok' && paused?.stopReason === 'breakpoint' && paused.frames[0]?.path === mainJs && paused.frames[0]?.line === 3, 'A5: debug:start stops at the breakpoint', paused ? `${paused.frames[0]?.name} at ${paused.frames[0]?.path?.split('/').pop()}:${paused.frames[0]?.line}, ${timings.nodeBreakpointMs} ms` : startAnswer)
    if (paused) {
      say(`stopped (${paused.stopReason}) in ${paused.frames[0]!.name} at ${paused.frames[0]!.path}:${paused.frames[0]!.line}`)
      const frame = paused.frames[0]!.id
      const scopes = await a.invoke<Array<{ name: string; variablesReference: number }>>('debug:scopes', 'smoke-node', frame)
      const local = scopes.find(s => s.name.toLowerCase().startsWith('local'))
      const variables = local ? await a.invoke<Array<{ name: string; value: string }>>('debug:variables', 'smoke-node', local.variablesReference) : []
      const values = Object.fromEntries(variables.map(v => [v.name, v.value]))
      check(values.a === '40' && values.b === '2' && values.sum === '42', 'A5: debug:scopes and debug:variables give the locals', `a=${values.a} b=${values.b} sum=${values.sum}`)
      say(`locals: ${variables.map(v => `${v.name}=${v.value}`).join(' ')}`)
      const evaluated = await a.invoke<{ result: string }>('debug:evaluate', 'smoke-node', 'sum * 2', frame)
      check(evaluated.result === '84', 'A5: debug:evaluate gives the value', `sum * 2 = ${evaluated.result}`)
      say(`evaluate sum * 2 = ${evaluated.result}`)
      const sandbox = await a.invoke<{ result: string }>('debug:evaluate', 'smoke-node', 'process.env.NEXGILE_SANDBOX', frame)
      say(`evaluate process.env.NEXGILE_SANDBOX = ${sandbox.result}`)
      const program = underBwrap(mainJs)
      check(sandbox.result.includes('bwrap') && !!program, 'A5: the program runs under bwrap (NEXGILE_SANDBOX is bwrap)', `${sandbox.result}, ${program ? 'bwrap … main.js in ps' : 'not under bwrap in ps'}`)
      const before = a.states('smoke-node').length
      await a.invoke('debug:command', 'smoke-node', 'next')
      const stepped = await a.stopped('smoke-node', before).catch(() => null)
      check((stepped?.frames[0]?.line ?? 0) >= 4, 'A5: a step goes on to the next line', stepped ? `line ${stepped.frames[0]!.line}` : 'no stop')
      await a.invoke('debug:command', 'smoke-node', 'continue')
      await a.ended('smoke-node').catch(() => null)
      const out = await waitFor('the program\'s output', () => (a.output('smoke-node', 'stdout').includes('result 42') ? a.output('smoke-node', 'stdout') : false), 10_000).catch(() => '')
      check(out.includes('result 42 bwrap'), 'A5: continue runs it to the end', out.trim())
      say(`output: ${out.trim()}`)
    }
    if (b) check(b.of('debug:output').length === 0 && b.of('debug:state').length === 0, 'A8: Member B (another editor) got none of the session\'s pushes', `${b.of('debug:output').length} outputs`)
    else skip('A8: another editor gets none of the session\'s pushes', 'no --editor-token')

    // -----------------------------------------------------------------------------------------------------------
    // 3b. Python debugging (A6)
    console.log('3b. Python debugging')
    const debugpy = hostDebugpy()
    if (!image) skip('A6: Python debugging', 'checked against the image only (it makes the fixture\'s venv inside the container)')
    else if (!debugpy) skip('A6: Python debugging', 'no Python with debugpy on this host (set NEXGILE_TEST_DEBUGPY_PYTHON)')
    else {
      // The fixture's virtual environment: the image's Python, debugpy copied in (the sandbox reaches no package index)
      const venv = `${folder}/.venv`
      const python = docker(['exec', container, 'uv', 'python', 'find', '3.12']).out.trim()
      const made = docker(['exec', container, python, '-m', 'venv', '--without-pip', venv])
      const site = docker(['exec', container, `${venv}/bin/python`, '-c', 'import sysconfig; print(sysconfig.get_paths()["purelib"])']).out.trim()
      const copied = made.code === 0 && site ? docker(['cp', debugpy, `${container}:${site}/debugpy`]) : made
      if (copied.code !== 0) check(false, 'A6: the fixture\'s venv with debugpy', redact((copied.err || made.err).trim().split('\n').pop() ?? ''))
      else {
        const pyStarted = Date.now()
        const answer = await a.outcome('debug:start', 'smoke-py', { config: { name: 'main.py', type: 'python', request: 'launch', program: mainPy }, breakpoints: { [mainPy]: [{ line: 3 }] } })
        const pyPaused = await a.stopped('smoke-py', 0, 60_000).catch(() => null)
        timings.pythonBreakpointMs = Date.now() - pyStarted
        check(answer === 'ok' && pyPaused?.frames[0]?.path === mainPy && pyPaused.frames[0]?.line === 3, 'A6: debug:start of a Python program stops at the breakpoint', pyPaused ? `${pyPaused.frames[0]?.name} at main.py:${pyPaused.frames[0]?.line}, ${timings.pythonBreakpointMs} ms` : answer)
        if (pyPaused) {
          say(`stopped (${pyPaused.stopReason}) in ${pyPaused.frames[0]!.name} at ${pyPaused.frames[0]!.path}:${pyPaused.frames[0]!.line}`)
          const frame = pyPaused.frames[0]!.id
          const scopes = await a.invoke<Array<{ name: string; variablesReference: number }>>('debug:scopes', 'smoke-py', frame)
          const variables = scopes[0] ? await a.invoke<Array<{ name: string; value: string }>>('debug:variables', 'smoke-py', scopes[0].variablesReference) : []
          const values = Object.fromEntries(variables.map(v => [v.name, v.value]))
          check(values.a === '40' && values.b === '2' && values.total === '42', 'A6: debug:scopes and debug:variables give the locals', `a=${values.a} b=${values.b} total=${values.total}`)
          const evaluated = await a.invoke<{ result: string }>('debug:evaluate', 'smoke-py', 'total * 2', frame)
          const sandbox = await a.invoke<{ result: string }>('debug:evaluate', 'smoke-py', '__import__("os").environ.get("NEXGILE_SANDBOX")', frame)
          check(evaluated.result === '84' && sandbox.result.includes('bwrap'), 'A6: debug:evaluate gives the value; the program runs under bwrap', `total * 2 = ${evaluated.result}, NEXGILE_SANDBOX ${sandbox.result}`)
          say(`locals: ${variables.map(v => `${v.name}=${v.value}`).join(' ')}; evaluate total * 2 = ${evaluated.result}`)
          const before = a.states('smoke-py').length
          await a.invoke('debug:command', 'smoke-py', 'next')
          const stepped = await a.stopped('smoke-py', before).catch(() => null)
          check(!!stepped, 'A6: a step stops again', stepped ? `line ${stepped.frames[0]?.line}` : 'no stop')
          await a.invoke('debug:command', 'smoke-py', 'continue')
          await a.ended('smoke-py', 30_000).catch(() => null)
          const out = await waitFor('the program\'s output', () => (a.output('smoke-py', 'stdout').includes('result 42') ? a.output('smoke-py', 'stdout') : false), 10_000).catch(() => '')
          check(out.includes('result 42'), 'A6: continue runs it to the end', out.trim())
        }
      }
    }

    // -----------------------------------------------------------------------------------------------------------
    // 4. The runner from a debugged program (A7)
    console.log('4. the runner from a debugged program')
    const netAnswer = await a.outcome('debug:start', 'smoke-net', { config: nodeConfig(netJs, { args: [String(opts.rpcPort), String(opts.healthPort)] }), breakpoints: {} })
    await a.ended('smoke-net').catch(() => null)
    const net = await waitFor('both answers', () => { const text = a.output('smoke-net', 'stdout'); return (text.match(/net-(ok|error)/g) ?? []).length === 2 ? text : false }, 15_000).catch(() => a.output('smoke-net', 'stdout'))
    check(!net.includes('net-ok') && net.includes(`net-error ${opts.rpcPort}`) && net.includes(`net-error ${opts.healthPort}`), 'A7: the debugged program cannot reach the runner\'s RPC or health port',
      net.trim() ? net.trim().replace(/\n/g, '; ') : `${netAnswer}; ${a.output('smoke-net').trim().replace(/\n/g, '; ')}; ${JSON.stringify(a.states('smoke-net').at(-1) ?? null)}`)

    // -----------------------------------------------------------------------------------------------------------
    // 5. The viewer (A8)
    console.log('5. the viewer')
    if (viewer) {
      const starts = await viewer.outcome('debug:start', 'smoke-viewer', { config: nodeConfig(mainJs), breakpoints: {} })
      const opens = await viewer.outcome('lsp:didOpen', openDoc(folder, `${folder}/src/other.ts`, 'export const x = 1\n', 'typescript'))
      const state = await viewer.invoke<{ servers: ServerStatus[] }>('lsp:getState', folder).catch(() => null)
      check(starts === 'FORBIDDEN_ROLE' && opens === 'FORBIDDEN_ROLE', 'A8: the viewer gets FORBIDDEN_ROLE on debug:start and lsp:didOpen', `${starts}, ${opens}`)
      check(!!state?.servers.some(s => s.serverId === 'typescript' && s.state === 'running'), 'A8: the viewer\'s lsp:getState answers', state ? state.servers.map(s => `${s.serverId} ${s.state}`).join(', ') : 'no answer')
    } else skip('A8: the viewer\'s roles', 'no --viewer-token')

    // -----------------------------------------------------------------------------------------------------------
    // 6. #problems through DeepSeek
    if (opts.model === 'deepseek') {
      console.log('6. #problems in a DeepSeek chat')
      const problems = a.diagnostics(tsFile).at(-1)!.map(d => ({ ...d, path: tsFile }))
      const slug = 'deepseek-editor-smoke'
      await owner.invoke('LLM_Connection:save', { slug, name: 'DeepSeek', providerType: 'pi', authType: 'api_key', createdAt: Date.now() })
      const setup = await owner.invoke<{ success: boolean; error?: string }>('settings:setupLlmConnection', { slug, credential: process.env.DEEPSEEK_API_KEY, piAuthProvider: 'deepseek' })
      if (!setup?.success) throw new Error(`settings:setupLlmConnection failed: ${redact(setup?.error ?? 'unknown error')}`)
      const session = await a.invoke<{ id: string }>('sessions:create', workspace.id, { name: 'editor-smoke-problems', workingDirectory: folder, permissionMode: 'allow-all', llmConnection: slug, model: DEEPSEEK_MODEL })
      let outcome: string | null = null
      let errorText = ''
      a.client.on('session:event', (event: unknown) => {
        const ev = event as { type: string; sessionId: string; error?: unknown; request?: { requestId: string } }
        if (ev.sessionId !== session.id) return
        if (ev.type === 'permission_request' && ev.request) void a.invoke('sessions:respondToPermission', session.id, ev.request.requestId, true, false).catch(() => {})
        if (ev.type === 'complete' || ev.type === 'interrupted') outcome = ev.type
        else if (ev.type === 'error' || ev.type === 'typed_error') { outcome = 'error'; errorText = redact(typeof ev.error === 'string' ? ev.error : JSON.stringify(ev.error ?? '')).slice(0, 300) }
      })
      const block = problemsBlock(problems, folder)
      say(block)
      const sent = Date.now()
      await a.invoke('sessions:sendMessage', session.id, `Please fix #problems. Edit the file so that it type-checks; do not change what double() returns.\n\n${block}`)
      await waitFor('the agent\'s turn', () => outcome, 240_000, 250).catch(() => null)
      timings.problemsTurnSeconds = Math.round((Date.now() - sent) / 100) / 10
      check(outcome === 'complete', 'the agent\'s turn with #problems completed', `${outcome ?? 'still running'} ${errorText}`.trim())
      const fixed = await a.invoke<{ content: string }>('workbench:readTextFile', tsFile)
      say(`the file after the turn:\n${fixed.content.trim()}`)
      from = a.diagnostics(tsFile).length
      await a.invoke('lsp:didChange', folder, tsFile, ++version, [{ text: fixed.content }])
      const clean = await a.nextDiagnostics(tsFile, from, () => true, 15_000).catch(() => null)
      check(clean !== null && clean.length === 0 && fixed.content !== BROKEN_TS, 'the agent fixed the file: the next didChange clears the diagnostics', clean ? `${clean.length} diagnostics` : 'no diagnostics push')
    }

    // -----------------------------------------------------------------------------------------------------------
    // 7. The log and the stop
    console.log(`${opts.model === 'deepseek' ? 7 : 6}. the log${image ? ' and the stop' : ''}`)
    if (image) {
      const log = runnerLog()
      const states = events(log, 'lsp.server_state')
      const sessions = events(log, 'debug.session')
      check(states.some(s => s.language === 'typescript' && s.state === 'running') && states.some(s => s.language === 'python' && s.state === 'running') && sessions.some(s => s.type === 'node' && s.result === 'ended'), 'lsp.server_state and debug.session are logged', `${states.length} server states, ${sessions.length} session lines`)
      const editorLines = log.split('\n').filter(l => /"event":"(lsp\.server_state|debug\.session)"/.test(l))
      check(!editorLines.some(l => l.includes(folder) || l.includes('eight') || l.includes('result 42')), 'they hold no path, document text or program output')
      const leaked = secrets.filter(s => s && log.includes(s)).length
      check(leaked === 0, 'no token, credential or key in the runner\'s log', leaked ? `${leaked} found` : '')
      const stop = docker(['stop', '-t', '30', container])
      stopped = true
      check(stop.code === 0 && docker(['inspect', '-f', '{{.State.ExitCode}}', container]).out.trim() === '0', 'docker stop: the runner exits 0')
    } else {
      skip('the runner\'s log', 'read it where the runner runs (--url)')
    }
  } catch (error) {
    check(false, 'editor-smoke', redact((error as Error).message))
  } finally {
    for (const m of members) m.client.destroy()
    if (image) {
      if (opts.keep && !stopped) console.log(`the container is kept: ${container} (docker rm -f ${container}; docker volume rm ${volume})`)
      else {
        docker(['rm', '-f', container])
        docker(['volume', 'rm', '-f', volume])
      }
    }
    if (gateway) await gateway.close().catch(() => {})
    if (platform) await platform.stop().catch(() => {})
    if (gh) await gh.stop().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }

  const failed = checks.filter(c => c.ok === false).length
  const passed = checks.filter(c => c.ok === true).length
  const skipped = checks.filter(c => c.ok === null).length
  if (opts.json) writeFileSync(opts.json, `${JSON.stringify({ image: image ? opts.image : null, imageId: imageId || null, url: opts.url ?? null, model: opts.model, at: new Date().toISOString(), passed, failed, skipped, checks, timings }, null, 2)}\n`)
  console.log(`editor-smoke: ${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ''}`)
  console.log(`[editor-smoke] ${JSON.stringify(timings)}`)
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
