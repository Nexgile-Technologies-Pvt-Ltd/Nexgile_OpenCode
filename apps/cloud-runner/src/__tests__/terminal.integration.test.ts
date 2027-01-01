/**
 * The runner's terminals for real (RUN-07 M3): a `platform` runner against the fake platform, with the forced sandbox
 * (`NEXGILE_SANDBOX_REQUIRED=1`) and real PTYs in the Node.js pty host, run as the image's user would (uid 65534 when
 * the tests run as root). Each check goes through the runner's own handlers and channel guard, with one connection per
 * role:
 *
 * - A2 to A6: a shell in the session's working directory, in bubblewrap (`NEXGILE_SANDBOX=bwrap`), the config folder
 *   empty, its own PID namespace without the runner or its variables (break-out check 26's two reads), job control
 *   and vim;
 * - A10, A11, N1: output only to the attached client, a viewer's write refused while its reads answer, a 1 MiB write
 *   refused with nothing typed; C15: a second member's write logged without the input;
 * - N2: the 17th terminal refused, a second open of a session attached to its one shell;
 * - A9: a project's Run starts its command in a sandboxed terminal, which reads `PORT`; RUN-08 hears `dev_server`;
 * - N5: an idle shell does not keep the runner busy, a shell with input does (the 15 minutes scaled to 9 s);
 * - N4: `cloud.terminal` in the heartbeat's answer stops the shell and the run and refuses opens until it goes;
 * - N3: the pty host killed: every terminal gets `terminal:exit` within 2 s, and the next open works;
 * - A14: the keystroke echo over 200 keys (p95 under 50 ms), printed for the issue;
 * - the runner's stop: the attached client gets `terminal:exit`, and the shell's history is on the volume.
 *
 * Linux with bubblewrap, Node.js 22 and node-pty; the file skips with its reason without them.
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { detectSandboxBackend } from '@nexgile/shared/sandbox'
import { connectRpc, type Envelope, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, isRoot } from './helpers/run-as.ts'
import { runnerDirs, runnerEvents, seedEngineWorkspace, spawnRunner, writeVolumeIdentity, type RunnerProcess } from './helpers/runner-process.ts'
import { storySteps } from './helpers/story.ts'

/** Why the file cannot run here, or null. */
async function skipReason(): Promise<string | null> {
  if (process.platform !== 'linux') return 'Linux only'
  if (isRoot() && !canDropRoot()) return 'running as root without setpriv to drop to the image\'s user'
  if ((await detectSandboxBackend('linux')).kind !== 'bwrap') return 'bubblewrap cannot start here'
  for (const node of [process.env.NEXGILE_PTY_NODE, '/usr/local/bin/node', 'node'].filter((p): p is string => !!p)) {
    const probe = spawnSync(node, ['-e', 'if (process.versions.bun || Number(process.versions.node.split(".")[0]) < 22) process.exit(3); require("@lydell/node-pty")'], { cwd: join(import.meta.dir, '..', 'terminal'), encoding: 'utf8', timeout: 10_000 })
    if (probe.status === 0) return null
  }
  return 'no Node.js 22 with node-pty for the pty host'
}

const reason = await skipReason()
if (reason) console.log(`[terminal.integration] skipped: ${reason}`)
const suite = reason ? describe.skip : describe

const SCALE = 0.01
const TERMINAL = 'terminal'

async function until<T>(what: string, read: () => Promise<T> | T, ok: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last: T
  for (;;) {
    last = await read()
    if (ok(last)) return last
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(last)?.slice(-600)}`)
    await Bun.sleep(25)
  }
}

const pushes = (conn: RpcConn, channel: string, terminalId?: string): Envelope[] =>
  conn.events.filter(e => e.channel === channel && (terminalId === undefined || e.args?.[0] === terminalId))

/** Everything `terminalId` printed to `conn` so far. */
const outputOf = (conn: RpcConn, terminalId: string): string => pushes(conn, 'terminal:data', terminalId).map(e => String(e.args?.[1] ?? '')).join('')

/**
 * `text`'s lines as the screen shows them: escape sequences dropped (control sequences, and operating system commands
 * such as the OSC 3008 context marks newer systemd's profile prints around each prompt and command), split at each CR
 * or LF.
 */
const screenLines = (text: string): string[] =>
  text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/\r\n|\r|\n/)

let markers = 0
/**
 * Types `command` and a marker that only its output can print (`$((…))` is expanded by the shell), waits for it, and
 * answers what the terminal printed meanwhile.
 */
async function run(conn: RpcConn, terminalId: string, command: string, timeoutMs = 15_000): Promise<string> {
  markers += 1
  const marker = `done-${markers}-`
  const before = outputOf(conn, terminalId).length
  await conn.invoke('terminal:write', terminalId, `${command}; echo ${marker}$((40+2))\r`)
  const out = await until(`"${command}" in ${terminalId}`, () => outputOf(conn, terminalId).slice(before), text => text.includes(`${marker}42`), timeoutMs)
  return out
}

suite('the runner\'s terminals (RUN-07)', () => {
  let platform: FakePlatform
  let runner: RunnerProcess
  const dirs = runnerDirs()
  let wsId: string
  let repo: string
  let sessionId: string
  let projectSlug: string
  let viewer: RpcConn
  let a: RpcConn
  let b: RpcConn
  let owner: RpcConn
  const subs = { a: randomUUID(), b: randomUUID() }
  const beats = (from = 0) => platform.heartbeats().slice(from)
  const timings: Record<string, unknown> = {}

  beforeAll(async () => {
    const ws = seedEngineWorkspace(dirs)
    wsId = ws.id
    repo = join(ws.rootPath, 'app')
    mkdirSync(repo, { recursive: true })
    writeFileSync(join(repo, 'README.md'), '# App\n')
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
        NEXGILE_RUNNER_PLANTED: 'runner-planted-value',
        GITHUB_TOKEN: 'ghs_plantedTokenValue0123456789',
        TMPDIR: runnerTmp,
      },
    })
    await runner.waitReady(60_000)
    const connect = async (role: 'viewer' | 'editor' | 'owner', sub: string = randomUUID()) => {
      const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub, role }), { workspaceId: wsId })
      await conn.invoke('window:switchWorkspace', wsId)
      return conn
    }
    viewer = await connect('viewer')
    a = await connect('editor', subs.a)
    b = await connect('editor', subs.b)
    owner = await connect('owner')
    sessionId = (await a.invoke<{ id: string }>('sessions:create', wsId, { workingDirectory: repo })).id
    const project = await owner.invoke<{ slug: string }>('projects:create', wsId, { name: 'Terminal app', workingDirectory: repo })
    projectSlug = project.slug
    await owner.invoke('projects:saveEnvironment', wsId, projectSlug, { basePort: 4321, runCommand: 'echo "app on port $PORT in $NEXGILE_SANDBOX"; sleep 600' })
  }, 120_000)

  afterAll(async () => {
    for (const conn of [viewer, a, b, owner]) await conn?.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    rmSync(dirs.root, { recursive: true, force: true })
    console.log(`[terminal.integration] ${JSON.stringify(timings)}`)
  })

  // One runner for the file, whose terminals each test opens and counts on from the ones before (the 17th terminal,
  // a killed pty host, a switched-off feature, the stop at the end), so the tests are one story: `--randomize` runs a
  // file's tests in any order, and each step first runs the ones before it (DSK-13)
  const step = storySteps()

  step('A2 to A4 and check 26: a shell in the session\'s folder, in bubblewrap, without the config folder, the runner or its variables', async () => {
    const opened = await a.invoke<{ terminalId: string; kind: string; running: boolean; cwd: string }>('terminal:open', sessionId, { cols: 120, rows: 40 })
    expect(opened).toMatchObject({ terminalId: sessionId, kind: 'shell', running: true, cwd: repo })
    expect(screenLines(await run(a, sessionId, 'pwd'))).toContain(repo)
    expect(await run(a, sessionId, 'echo "sandbox=[$NEXGILE_SANDBOX]"')).toContain('sandbox=[bwrap]')
    // The config folder is a tmpfs inside: nothing but the agent's guides, the skills for every project of the workspace and the organisation's skills and plugins (CTL-14), read-only
    const config = await run(a, sessionId, `echo "config-entries=[$(ls -A ${join(dirs.root, 'config')} | tr '\\n' ' ')]"`)
    expect(config).toContain('config-entries=[docs org-plugins org-skills skills ]')
    expect(await run(a, sessionId, `for d in docs org-plugins skills; do touch ${join(dirs.root, 'config')}/$d/planted 2>/dev/null && echo "written-$d"; done; echo "tries=[over]"`)).not.toMatch(/^written-/m)
    // Check 26: no runner process in /proc, and process 1's variables hold no runner variable or GitHub token
    const runnerPid = runner.proc.pid
    const proc = await run(a, sessionId, `test -e /proc/${runnerPid} && echo runner-visible || echo runner-hidden; ls /proc | grep -c '^[0-9]' | sed 's/^/pids=/'; tr '\\0' '\\n' < /proc/1/environ | grep -c -E '^NEXGILE_RUNNER_|ghs_' | sed 's/^/pid1-matches=/'; env | grep -c -E '^NEXGILE_RUNNER_|ghs_|GITHUB_TOKEN' | sed 's/^/env-matches=/'`)
    expect(proc).toContain('runner-hidden')
    expect(proc).toContain('pid1-matches=0')
    expect(proc).toContain('env-matches=0')
    const pids = Number(/pids=(\d+)/.exec(proc)?.[1])
    expect(pids).toBeLessThan(10)
    timings.check26 = { runnerPid, sandboxPids: pids }
    // HOME, the terminal and the history folder
    const env = await run(a, sessionId, 'echo "home=[$HOME] term=[$TERM] hist=[$HISTFILE] size=[$HISTSIZE]"')
    expect(env).toContain(`home=[${dirs.home}] term=[xterm-256color] hist=[${join(dirs.home, '.terminal', 'bash_history')}] size=[5000]`)
    // HOME is read-only but for the history folder
    const write = await run(a, sessionId, `touch ${join(dirs.home, 'planted')} 2>/dev/null && echo home-writable || echo home-read-only; touch ${join(dirs.home, '.terminal', 'probe')} && echo history-writable`)
    expect(write).toContain('home-read-only')
    expect(write).toContain('history-writable')
    expect(existsSync(join(dirs.home, 'planted'))).toBe(false)
    const log = runnerEvents(runner.output(), 'terminal.opened')
    expect(log).toContainEqual({ terminalId: sessionId, sessionId, kind: 'shell', sandboxed: true, openedBy: subs.a })
  }, 60_000)

  step('A5 and A6: job control works, and vim takes and leaves the screen', async () => {
    const jobs = await run(a, sessionId, 'sleep 100 & jobs')
    expect(jobs).toMatch(/\[1\]\+\s+Running\s+sleep 100 &/)
    await run(a, sessionId, 'kill %1')
    const before = outputOf(a, sessionId).length
    await a.invoke('terminal:write', sessionId, 'vim -u NONE -N /tmp/run07.txt\r')
    await until('vim\'s screen', () => outputOf(a, sessionId).slice(before), text => text.includes('\x1b[?1049h'), 15_000)
    await a.invoke('terminal:write', sessionId, 'ihello\x1b:wq\r')
    await until('vim to leave its screen', () => outputOf(a, sessionId).slice(before), text => text.includes('\x1b[?1049l'), 15_000)
    expect(await run(a, sessionId, 'cat /tmp/run07.txt; echo "vim-exit=$?"')).toContain('hello')
  }, 60_000)

  step('A10 and A11: output only to the client that opened it; a viewer reads but cannot type; N1: 1 MiB refused, nothing typed', async () => {
    await run(a, sessionId, 'echo only-$((1+1))-for-a')
    expect(outputOf(a, sessionId)).toContain('only-2-for-a')
    expect(pushes(b, 'terminal:data')).toEqual([])
    expect(pushes(viewer, 'terminal:data')).toEqual([])
    // Every client hears that the list changed
    expect(pushes(b, 'terminal:listChanged').length).toBeGreaterThan(0)
    const refused = await viewer.request('terminal:write', sessionId, 'echo from-viewer\r')
    expect(refused.error?.code).toBe('FORBIDDEN_ROLE')
    expect((await viewer.invoke<Array<{ terminalId: string }>>('terminal:list', sessionId)).map(t => t.terminalId)).toEqual([sessionId])
    expect((await viewer.invoke<{ text: string }>('terminal:getOutput', sessionId, { maxLines: 200 })).text).toContain('only-2-for-a')
    const tooLarge = await a.request('terminal:write', sessionId, `echo ${'x'.repeat(1024 * 1024)}\r`)
    expect(tooLarge.error?.message).toBe('Input too large for one write.')
    const after = await run(a, sessionId, 'echo after-large')
    expect(after).not.toContain('xxxxxxxx')
    expect(outputOf(a, sessionId)).not.toContain('from-viewer')
  }, 60_000)

  step('C15: a second member\'s writes are logged once a minute with both subs, never the input; B attached gets the output', async () => {
    await b.invoke('terminal:open', sessionId)
    const shared = await run(b, sessionId, 'echo typed-by-b-$((2+2))')
    expect(shared).toContain('typed-by-b-4')
    await run(b, sessionId, 'echo again-by-b')
    const lines = runnerEvents(runner.output(), 'terminal.shared_write')
    expect(lines).toEqual([{ terminalId: sessionId, sessionId, kind: 'shell', openedBy: subs.a, writtenBy: subs.b }])
    expect(runner.output()).not.toContain('typed-by-b')
    // A still gets the output B's command printed
    expect(outputOf(a, sessionId)).toContain('typed-by-b-4')
  }, 30_000)

  step('N2: a second open of the session attaches to its one shell; the 17th terminal is refused', async () => {
    const first = await a.invoke<{ pid: number }>('terminal:open', sessionId)
    const again = await owner.invoke<{ pid: number }>('terminal:open', sessionId)
    expect(again.pid).toBe(first.pid)
    const extra: string[] = []
    try {
      for (let i = 0; i < 15; i++) {
        const id = `limit-${i}`
        await a.invoke('terminal:open', id, { cols: 80, rows: 24 })
        extra.push(id)
      }
      const refused = await a.request('terminal:open', 'limit-16')
      expect(refused.error?.message).toBe('This workspace already has 16 terminals open, the most it allows. Close one to open another.')
    } finally {
      for (const id of extra) await a.invoke('terminal:close', id)
    }
    expect(await a.invoke<unknown[]>('terminal:list', 'limit-0')).toEqual([])
  }, 120_000)

  step('A9: a project\'s Run starts its command in a sandboxed terminal that reads PORT; RUN-08 hears dev_server', async () => {
    const status = await owner.invoke<{ kind: string; running: boolean; cwd: string }>('projects:run', wsId, projectSlug, 'run')
    expect(status).toMatchObject({ kind: 'run', running: true, cwd: repo })
    const read = () => owner.invoke<Array<{ running: boolean; output: string; terminalId?: string }>>('projects:runStatus', wsId, projectSlug)
    const runs = await until('the run\'s output', read, s => s.some(r => r.output.includes('app on port 4321 in bwrap')), 15_000)
    expect(runs[0]!.running).toBe(true)
    const from = beats().length
    await until('a heartbeat with dev_server', () => beats(from), b => b.some(beat => beat.busyReasons.includes('dev_server')), 10_000)
    expect(runnerEvents(runner.output(), 'dev_server.start')).toContainEqual(expect.objectContaining({ result: 'started' }))
    expect(runner.output()).not.toContain('app on port')
  }, 60_000)

  step('N5: an open shell without input does not keep the runner busy; a shell with input does, for the (scaled) 15 minutes', async () => {
    await owner.invoke('projects:stopRun', wsId, projectSlug)
    const window = Math.round(15 * 60_000 * SCALE)
    // Wait out every earlier input
    await Bun.sleep(window + 1_500)
    const quiet = beats().length
    await until('beats without terminal or dev_server', () => beats(quiet), b => b.length >= 3, 10_000)
    for (const beat of beats(quiet)) {
      expect(beat.busyReasons).not.toContain(TERMINAL)
      expect(beat.busyReasons).not.toContain('dev_server')
    }
    await a.invoke('terminal:write', sessionId, 'true\r')
    const typed = beats().length
    await until('a beat with terminal', () => beats(typed), b => b.some(beat => beat.busyReasons.includes(TERMINAL)), 5_000)
    await Bun.sleep(window + 1_500)
    const later = beats().length
    await until('beats after the window', () => beats(later), b => b.length >= 2, 10_000)
    expect(beats(later).at(-1)!.busyReasons).not.toContain(TERMINAL)
  }, 90_000)

  step('N4: cloud.terminal switched off stops the shell and the run, refuses opens and runs; on again, they work', async () => {
    await owner.invoke('projects:run', wsId, projectSlug, 'run')
    await until('the run', () => owner.invoke<Array<{ running: boolean }>>('projects:runStatus', wsId, projectSlug), s => s.some(r => r.running), 15_000)
    const exitsBefore = pushes(a, 'terminal:exit', sessionId).length
    const offAt = Date.now()
    platform.setHeartbeatAnswer({ disabledFeatures: ['cloud.terminal'] })
    await until('the shell\'s exit', () => pushes(a, 'terminal:exit', sessionId).length, n => n > exitsBefore, 10_000)
    timings.switchOffMs = Date.now() - offAt
    await until('the run stopped', () => owner.invoke<Array<{ running: boolean }>>('projects:runStatus', wsId, projectSlug), s => s.every(r => !r.running), 10_000)
    const open = await a.request('terminal:open', sessionId)
    expect(open.error?.message).toBe('The terminal is switched off for this workspace right now.')
    const run2 = await owner.request('projects:run', wsId, projectSlug, 'run')
    expect(run2.error?.message).toContain('The terminal is switched off for this workspace right now.')
    expect(runnerEvents(runner.output(), 'terminal.switched_off').at(-1)).toEqual({ stopped: 2 })
    // The last screen stays readable
    expect((await viewer.invoke<{ running: boolean; text: string }>('terminal:getOutput', sessionId)).running).toBe(false)
    platform.setHeartbeatAnswer(null)
    await until('the switch back on', () => runnerEvents(runner.output(), 'runner.features').at(-1), e => Array.isArray(e?.disabled) && (e.disabled as string[]).length === 0, 10_000)
    const back = await a.invoke<{ running: boolean }>('terminal:restart', sessionId)
    expect(back.running).toBe(true)
    expect(await run(a, sessionId, 'echo back-$((3+3))')).toContain('back-6')
  }, 60_000)

  step('N3: a killed pty host ends every terminal within 2 s; the next open starts a new host', async () => {
    await a.invoke('terminal:open', 'second-shell')
    const host = runnerEvents(runner.output(), 'pty_host.started').at(-1)!
    const exits = { shell: pushes(a, 'terminal:exit', sessionId).length, second: pushes(a, 'terminal:exit', 'second-shell').length }
    const killedAt = Date.now()
    process.kill(Number(host.pid), 'SIGKILL')
    await until('both exits', () => [pushes(a, 'terminal:exit', sessionId).length, pushes(a, 'terminal:exit', 'second-shell').length], ([s, t]) => s! > exits.shell && t! > exits.second, 2_000)
    timings.ptyHostKillToExitsMs = Date.now() - killedAt
    expect(outputOf(a, sessionId)).toContain('[The terminal stopped: its host was stopped by SIGKILL. Restart it to start a new shell.]')
    expect(runnerEvents(runner.output(), 'pty_host.exited').at(-1)).toMatchObject({ signal: 'SIGKILL', terminals: 2 })
    expect(runnerEvents(runner.output(), 'terminal.exited').filter(e => e.reason === 'pty_host_lost').map(e => e.terminalId).sort()).toEqual(['second-shell', sessionId].sort())
    await a.invoke('terminal:restart', sessionId)
    expect(await run(a, sessionId, 'echo new-host-$((5+5))')).toContain('new-host-10')
    const restarted = runnerEvents(runner.output(), 'pty_host.started').at(-1)!
    expect(restarted.pid).not.toBe(host.pid)
    expect(Number(restarted.restarts)).toBeGreaterThanOrEqual(1)
    await a.invoke('terminal:close', 'second-shell')
  }, 30_000)

  step('A14: the keystroke echo over 200 keys', async () => {
    const latencies: number[] = []
    for (let i = 0; i < 200; i++) {
      const before = pushes(a, 'terminal:data', sessionId).length
      const started = performance.now()
      void a.request('terminal:write', sessionId, 'k')
      // Yield and look again at once: `until`'s 25 ms polling would be the measurement
      while (pushes(a, 'terminal:data', sessionId).length <= before) {
        if (performance.now() - started > 2_000) throw new Error('no echo within 2 s')
        await Bun.sleep(0)
      }
      latencies.push(performance.now() - started)
    }
    await a.invoke('terminal:write', sessionId, '\x15')
    latencies.sort((x, y) => x - y)
    const p = (q: number) => Math.round(latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))]! * 10) / 10
    timings.keystrokeMs = { p50: p(0.5), p95: p(0.95), max: p(1) }
    console.log(`[terminal.integration] keystroke echo over 200 keys: p50 ${p(0.5)} ms, p95 ${p(0.95)} ms, max ${p(1)} ms`)
    expect(p(0.95)).toBeLessThan(50)
  }, 60_000)

  step('the runner\'s stop ends the shell (its client gets terminal:exit) and the history is on the volume', async () => {
    await run(a, sessionId, 'echo history-marker-$((6+1))')
    const exitsBefore = pushes(a, 'terminal:exit', sessionId).length
    const code = await runner.stop('SIGTERM', 30_000)
    expect(code).toBe(0)
    expect(pushes(a, 'terminal:exit', sessionId).length).toBeGreaterThan(exitsBefore)
    expect(runnerEvents(runner.output(), 'terminal.exited').at(-1)).toMatchObject({ terminalId: sessionId, reason: 'runner_stopping' })
    const history = readFileSync(join(dirs.home, '.terminal', 'bash_history'), 'utf8')
    expect(history).toContain('echo history-marker-$((6+1))')
  }, 60_000)
})
