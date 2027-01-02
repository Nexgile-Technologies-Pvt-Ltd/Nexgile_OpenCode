/**
 * The runner's terminals (RUN-07 steps 4, 6 and 7, `terminal.ts`) on fake PTYs, a fake pty host and a fake launcher:
 *
 * - E4: a shell is the launcher's (`/bin/bash -l`, purpose `terminal`, interactive, the session's folder, the history
 *   folder writable), with the commands' environment, `HOME`, the terminal and the history; a dev server goes through
 *   the launcher too, not interactive. Without a launcher (a development runner) the shell is `/bin/bash -l`.
 * - The kill switch (N4): open, restart and dev-server starts refused in words, running terminals stopped.
 * - Shared writes (C15): one line a minute per terminal and writer, with both subs, never the input.
 * - RUN-08's activity (N5): a shell with input in the last 15 minutes, a running dev server.
 * - The logs and metrics, a missing pty host, a deleted session and the runner's stop.
 * - RUN-22: a shell's inbound socket, listed for the port router while that shell runs, and its folder removed when
 *   the shell exits, restarts, is closed or switched off, its session is deleted, a start is cancelled and at stop.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { CLOUD_TERMINAL_LIMITS, type PtyProcess, type PtySpawnOptions } from '@nexgile/server-core/terminal'
import { RPC_CHANNELS, type PushTarget } from '@nexgile/shared/protocol'
import type { LaunchPlan, LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { setCommandEnvRule } from '@nexgile/shared/sandbox/command-env'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { setLogWriters } from '../log.ts'
import {
  createRunnerTerminals,
  exportTerminalMetrics,
  historyFolder,
  ownShellId,
  PROMPT_WITH_OWN_SECRETS,
  registerUnavailableTerminalHandlers,
  SHARED_WRITE_LOG_MS,
  SHELL_INPUT_KEEPS_BUSY_MS,
  TERMINAL_NOT_SET_UP,
  TERMINAL_SWITCHED_OFF,
  type RunnerTerminals,
  type RunnerTerminalsOptions,
  type TerminalSessions,
} from '../terminal.ts'

class FakePty implements PtyProcess {
  static nextPid = 41000
  readonly pid = FakePty.nextPid++
  written: string[] = []
  exited = false
  private dataListeners: Array<(data: string) => void> = []
  private exitListeners: Array<(e: { exitCode: number }) => void> = []
  constructor(readonly file: string, readonly args: string[], readonly options: PtySpawnOptions) {}
  onData(listener: (data: string) => void) {
    this.dataListeners.push(listener)
    return { dispose: () => { this.dataListeners = this.dataListeners.filter(l => l !== listener) } }
  }
  onExit(listener: (e: { exitCode: number }) => void) {
    this.exitListeners.push(listener)
    return { dispose: () => { this.exitListeners = this.exitListeners.filter(l => l !== listener) } }
  }
  write(data: string) { this.written.push(data) }
  resize() {}
  kill() { queueMicrotask(() => this.exit(143)) }
  emit(data: string) { for (const l of this.dataListeners) l(data) }
  exit(code: number) {
    if (this.exited) return
    this.exited = true
    for (const l of [...this.exitListeners]) l({ exitCode: code })
  }
}

function fakePtyHost() {
  const ptys: FakePty[] = []
  let readyError: Error | null = null
  let stops = 0
  return {
    ptys,
    failReady(error: Error | null) { readyError = error },
    get stops() { return stops },
    host: {
      spawn: (file: string, args: string[], options: PtySpawnOptions) => {
        const pty = new FakePty(file, args, options)
        ptys.push(pty)
        return pty
      },
      ready: async () => { if (readyError) throw readyError },
      stop: async () => {
        stops++
        // The real host hangs up every PTY: a shell exits with its own code (0 here); one whose exit the host did not
        // send before it went is ended by the client with -1 (PTY_HOST_LOST_EXIT_CODE)
        ptys.forEach((pty, i) => pty.exit(i === 0 ? 0 : -1))
      },
      restarts: 0,
    },
  }
}

interface Logged { event: string; fields: Record<string, unknown>; level?: string }

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const pushed: Array<{ channel: string; target: PushTarget; args: unknown[] }> = []
  const server: RpcServer = {
    handle: (channel, handler) => {
      if (handlers.has(channel)) throw new Error(`Handler already registered for channel: ${channel}`)
      handlers.set(channel, handler)
    },
    push: (channel, target, ...args) => { pushed.push({ channel, target, args }) },
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
  }
  const call = (who: { clientId: string; sub: string }, channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    const principal: Principal = { sub: who.sub, orgId: 'o', workspaceId: 'w', role: 'editor', name: who.sub, kind: 'person', tokenId: `t-${who.sub}` }
    const ctx: RequestContext = { clientId: who.clientId, workspaceId: 'w1', webContentsId: null, principal }
    return Promise.resolve().then(() => handler(ctx, ...args))
  }
  return { server, handlers, pushed, call }
}

const A = { clientId: 'client-a', sub: 'member-a' }
const B = { clientId: 'client-b', sub: 'member-b' }
const C = { clientId: 'client-c', sub: 'member-c' }

let root: string
let home: string
let workspace: string
let sessionDir: string
let workingDir: string
let restoreLog: () => void

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'run07-terminals-'))
  home = join(root, 'home')
  workspace = join(root, 'workspace')
  sessionDir = join(workspace, 'sessions', 's1')
  workingDir = join(root, 'repo')
  for (const dir of [home, workspace, sessionDir, workingDir]) mkdirSync(dir, { recursive: true })
  const quiet = () => {}
  restoreLog = setLogWriters({ info: quiet, warn: quiet, error: quiet })
})

afterEach(() => {
  restoreLog()
  setCommandEnvRule(null)
  resetDisabledFeatures()
  rmSync(root, { recursive: true, force: true })
})

interface Setup {
  terminals: RunnerTerminals
  pty: ReturnType<typeof fakePtyHost>
  launched: LaunchRequest[]
  logged: Logged[]
  clock: { now: number }
  switched: { off: boolean }
  rpc: ReturnType<typeof fakeServer>
}

function setup(options: Omit<Partial<RunnerTerminalsOptions>, 'sessions'> & { noLauncher?: boolean; sessions?: TerminalSessions | null } = {}): Setup {
  const { noLauncher, sessions: sessionsOverride, ...overrides } = options
  const pty = fakePtyHost()
  const launched: LaunchRequest[] = []
  const logged: Logged[] = []
  const clock = { now: 1_000_000 }
  const switched = { off: false }
  const sessions: TerminalSessions | null = sessionsOverride !== undefined ? sessionsOverride : {
    getSessionWorkingDirectory: id => (id === 's1' ? workingDir : undefined),
    getSessionPath: id => (id === 's1' ? sessionDir : null),
    startedBy: id => (id === 's1' ? A.sub : null),
  }
  const launcher = async (req: LaunchRequest): Promise<LaunchPlan> => {
    launched.push(req)
    // As the sandbox does: the inbound socket's folder exists once the plan is made
    if (req.inbound) mkdirSync(join(home, 'inbound', req.inbound.id), { recursive: true })
    return {
      file: '/opt/nexgile/bin/limit-run',
      args: ['--nproc=100', 'bwrap', '--die-with-parent', '--', req.command, ...(req.args ?? [])],
      env: { ...req.env, NEXGILE_SANDBOX: 'bwrap', WORKSPACE_SECRET: 's3cret' },
      ...(req.inbound ? { inboundSocket: join(home, 'inbound', req.inbound.id, 'in.sock') } : {}),
    }
  }
  const terminals = createRunnerTerminals({
    homeDir: home,
    workspaceRoot: workspace,
    ptyHost: pty.host,
    sessions: () => sessions,
    launcher: () => (noLauncher ? null : launcher),
    isSwitchedOff: () => switched.off,
    env: () => ({ PATH: '/usr/local/bin:/usr/bin:/bin', NEXGILE_RUNNER_PLANTED: 'runner-value', GH_TOKEN: 'ghs_planted', TZ: 'Asia/Kolkata' }),
    appVersion: '1.2.3',
    flushIntervalMs: 1,
    devServerSettle: { maxMs: 20, quietMs: 5 },
    now: () => clock.now,
    log: (event, fields, level) => { logged.push({ event, fields, ...(level ? { level } : {}) }) },
    ...overrides,
  })
  const rpc = fakeServer()
  terminals.register(rpc.server)
  return { terminals, pty, launched, logged, clock, switched, rpc }
}

const events = (logged: Logged[], event: string) => logged.filter(l => l.event === event).map(l => l.fields)
const settle = () => Bun.sleep(10)

describe('a shell through the launcher (E4)', () => {
  it('asks the launcher for /bin/bash -l, interactive, in the session\'s working directory, with the history folder writable', async () => {
    setCommandEnvRule(name => name.startsWith('NEXGILE_RUNNER_') || name === 'GH_TOKEN')
    const { rpc, launched, pty, terminals, logged } = setup()
    const info = await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1', { cols: 120, rows: 30 }) as { kind: string; running: boolean; cwd: string }
    expect(info).toMatchObject({ kind: 'shell', running: true, cwd: workingDir })
    expect(launched).toHaveLength(1)
    const req = launched[0]!
    expect(req).toMatchObject({ command: '/bin/bash', args: ['-l'], cwd: workingDir, purpose: 'terminal', interactive: true, sessionId: 's1', writable: [historyFolder(home)] })
    // The commands' environment: no runner variable and no GitHub token, whatever the runner holds
    expect(req.env.NEXGILE_RUNNER_PLANTED).toBeUndefined()
    expect(req.env.GH_TOKEN).toBeUndefined()
    expect(req.env).toMatchObject({
      PATH: '/usr/local/bin:/usr/bin:/bin',
      TZ: 'Asia/Kolkata',
      HOME: home,
      SHELL: '/bin/bash',
      TERM: 'xterm-256color',
      LANG: 'C.UTF-8',
      NEXGILE_SESSION_ID: 's1',
      TERM_PROGRAM_VERSION: '1.2.3',
      HISTFILE: join(historyFolder(home), 'bash_history'),
      HISTSIZE: '5000',
      HISTFILESIZE: '5000',
      PROMPT_COMMAND: 'history -a',
    })
    // The PTY runs the launcher's plan, with the launcher's variables on top
    expect(pty.ptys).toHaveLength(1)
    expect(pty.ptys[0]!.file).toBe('/opt/nexgile/bin/limit-run')
    expect(pty.ptys[0]!.args).toEqual(['--nproc=100', 'bwrap', '--die-with-parent', '--', '/bin/bash', '-l'])
    expect(pty.ptys[0]!.options).toMatchObject({ cwd: workingDir, cols: 120, rows: 30 })
    expect(pty.ptys[0]!.options.env).toMatchObject({ NEXGILE_SANDBOX: 'bwrap', WORKSPACE_SECRET: 's3cret', HOME: home })
    // The history folder exists, the member's alone
    // Windows has no POSIX file modes
    if (process.platform !== 'win32') expect(statSync(historyFolder(home)).mode & 0o777).toBe(0o700)
    // The shell is listed and logged as sandboxed
    expect(terminals.manager.list('s1').map(t => t.sandboxed)).toEqual([true])
    expect(events(logged, 'terminal.opened')).toEqual([{ terminalId: 's1', sessionId: 's1', kind: 'shell', sandboxed: true, openedBy: A.sub }])
  })

  it('starts in the session folder when the working directory is gone, else in the workspace root', async () => {
    const { rpc, launched } = setup({
      sessions: { getSessionWorkingDirectory: () => join(root, 'missing'), getSessionPath: id => (id === 's1' ? sessionDir : null) },
    })
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's2')
    expect(launched.map(r => r.cwd)).toEqual([sessionDir, workspace])
  })

  it('starts in the workspace root before the session manager exists', async () => {
    const { rpc, launched } = setup({ sessions: null })
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    expect(launched[0]!.cwd).toBe(workspace)
  })

  it('without a launcher (a development runner) runs /bin/bash -l itself', async () => {
    const { rpc, launched, pty, terminals } = setup({ noLauncher: true })
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    expect(launched).toHaveLength(0)
    expect(terminals.manager.list('s1').map(t => t.sandboxed)).toEqual([false])
    expect(pty.ptys[0]!.file).toBe('/bin/bash')
    expect(pty.ptys[0]!.args).toEqual(['-l'])
    expect(pty.ptys[0]!.options.env.HOME).toBe(home)
  })

  it('a pty host that cannot start fails the open in its words and leaves no terminal (C16)', async () => {
    const { rpc, pty, terminals } = setup()
    pty.failReady(new Error('The terminal is not available: Node.js was not found at /usr/local/bin/node.'))
    await expect(rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')).rejects.toThrow('Node.js was not found')
    expect(terminals.manager.list('s1')).toEqual([])
    expect(pty.ptys).toHaveLength(0)
    // And it works once the host can start
    pty.failReady(null)
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    expect(terminals.manager.list('s1')).toHaveLength(1)
  })

  it('a launcher that refuses fails the open with its reason', async () => {
    const pty = fakePtyHost()
    const terminals = createRunnerTerminals({
      homeDir: home,
      workspaceRoot: workspace,
      ptyHost: pty.host,
      sessions: () => null,
      launcher: () => async () => { throw new Error('The cloud runner could not turn the sandbox on for this command.') },
      isSwitchedOff: () => false,
      log: () => {},
    })
    const rpc = fakeServer()
    terminals.register(rpc.server)
    await expect(rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')).rejects.toThrow('could not turn the sandbox on')
    expect(terminals.manager.list('s1')).toEqual([])
    expect(pty.ptys).toHaveLength(0)
  })
})

describe('dev servers through the launcher', () => {
  // The dev server host names bash by its path on macOS (server-core terminal/dev-servers.ts); the runner is Linux
  const BASH = process.platform === 'darwin' ? '/bin/bash' : 'bash'

  it('runs the command in bash -c through the launcher (not interactive) and counts the start', async () => {
    const { terminals, launched, pty, logged } = setup({ portAnswers: async port => port === 5173 })
    const started = await terminals.devServers.start('s1', { command: 'bun --version && sleep 600' })
    expect(started.reused).toBe(false)
    expect(started.server).toMatchObject({ sessionId: 's1', running: true, sandboxed: true, cwd: workingDir, name: 'Nexgile: bun --version && sleep 600' })
    expect(launched).toHaveLength(1)
    expect(launched[0]).toMatchObject({ command: BASH, args: ['-c', 'bun --version && sleep 600'], cwd: workingDir, purpose: 'terminal', sessionId: 's1' })
    expect(launched[0]!.interactive).toBeUndefined()
    expect(pty.ptys[0]!.args).toEqual(['--nproc=100', 'bwrap', '--die-with-parent', '--', BASH, '-c', 'bun --version && sleep 600'])
    expect(pty.ptys[0]!.options.env).toMatchObject({ NEXGILE_SANDBOX: 'bwrap', WORKSPACE_SECRET: 's3cret', NEXGILE_SESSION_ID: 's1' })
    // Its tool tells the agent which ports a command in Bash reaches
    expect(terminals.devServers.separateNetworks!()).toBe(true)
    // and a workstream's Run asks the port router for them, not the runner's own localhost (#1260)
    expect(await terminals.devServers.answers!(5173)).toBe(true)
    expect(await terminals.devServers.answers!(5046)).toBe(false)
    // The same command again reuses its terminal
    const again = await terminals.devServers.start('s1', { command: 'bun --version && sleep 600' })
    expect(again.reused).toBe(true)
    expect(events(logged, 'dev_server.start').map(f => f.result)).toEqual(['started', 'reused'])
    // Never the command line in the log
    expect(JSON.stringify(logged)).not.toContain('sleep 600')
    expect(terminals.runningDevServers()).toBe(1)
    await terminals.devServers.stop('s1', started.server.id)
    expect(terminals.runningDevServers()).toBe(0)
    expect(events(logged, 'terminal.exited').at(-1)).toMatchObject({ terminalId: started.server.id, kind: 'task', reason: 'stopped' })
  })

  it('RUN-17: a dev server asks for an inbound socket, listed for the port router while it runs (RUN-22: the shell\'s too)', async () => {
    const { terminals, launched, rpc } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1', { cols: 120, rows: 30 })
    const started = await terminals.devServers.start('s1', { command: 'bun run dev' })
    expect(launched.map(l => l.inbound?.id ?? null)).toEqual([expect.stringMatching(/^sh-[0-9a-f]{12}$/), expect.stringMatching(/^[0-9a-f]{12}$/)])
    const shell = { owner: 's1', terminalId: 's1', socket: join(home, 'inbound', launched[0]!.inbound!.id, 'in.sock'), startedAt: expect.any(Number) }
    expect(terminals.inboundSockets()).toEqual([
      { owner: 's1', terminalId: started.server.id, socket: join(home, 'inbound', launched[1]!.inbound!.id, 'in.sock'), startedAt: expect.any(Number) },
      shell,
    ])
    await terminals.devServers.stop('s1', started.server.id)
    expect(terminals.inboundSockets()).toEqual([shell])
  })

  it('a server and a shell are announced before they start, and the ports are looked at once a server runs or has ended', async () => {
    const told: string[] = []
    const chatPorts = { starts: async (owner: string, inbound: string) => { told.push(`${owner} starts ${inbound}`) }, look: async () => { told.push('look') } }
    const { terminals, launched, rpc } = setup({ chatPorts })
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1', { cols: 120, rows: 30 })
    const started = await terminals.devServers.start('s1', { command: 'bun run dev' })
    await terminals.devServers.stop('s1', started.server.id)
    expect(told).toEqual([`s1 starts ${launched[0]!.inbound!.id}`, `s1 starts ${launched[1]!.inbound!.id}`, 'look', 'look'])
  })

  it('a 5th dev server in a session is refused with the limit message, counted as refused', async () => {
    const { terminals, logged } = setup()
    for (let i = 0; i < 4; i++) await terminals.devServers.start('s1', { command: `sleep ${600 + i}` })
    await expect(terminals.devServers.start('s1', { command: 'sleep 700' })).rejects.toThrow('This session already runs 4 dev servers')
    expect(events(logged, 'dev_server.start').map(f => f.result)).toEqual(['started', 'started', 'started', 'started', 'refused'])
  })
})

describe('RUN-22: a shell\'s own inbound socket', () => {
  const socketOf = (req: LaunchRequest) => join(home, 'inbound', req.inbound!.id, 'in.sock')

  it('each shell start asks for a socket in a folder of its own; listed with the session as owner while the shell runs', async () => {
    const { rpc, terminals, launched, pty } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(B, RPC_CHANNELS.terminal.OPEN, 's2')
    expect(launched.map(l => [l.sessionId, l.interactive, l.inbound?.id])).toEqual([
      ['s1', true, expect.stringMatching(/^sh-[0-9a-f]{12}$/)],
      ['s2', true, expect.stringMatching(/^sh-[0-9a-f]{12}$/)],
    ])
    expect(launched[0]!.inbound!.id).not.toBe(launched[1]!.inbound!.id)
    const startedAt = (id: string) => terminals.manager.list(id)[0]!.startedAt
    expect(terminals.inboundSockets()).toEqual([
      { owner: 's1', terminalId: 's1', socket: socketOf(launched[0]!), startedAt: startedAt('s1') },
      { owner: 's2', terminalId: 's2', socket: socketOf(launched[1]!), startedAt: startedAt('s2') },
    ])
    // A second open of the same shell starts nothing and asks for nothing
    await rpc.call(B, RPC_CHANNELS.terminal.OPEN, 's1')
    expect(launched).toHaveLength(2)
    expect(pty.ptys).toHaveLength(2)
    expect(terminals.inboundSockets()).toHaveLength(2)
  })

  it('the shell\'s exit takes its socket out of the list and removes its folder; a new open makes a new one', async () => {
    const { rpc, terminals, launched, pty } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    const first = socketOf(launched[0]!)
    expect(existsSync(dirname(first))).toBe(true)
    pty.ptys[0]!.exit(0)
    // Removed at the exit, before anything asks for the list
    expect(existsSync(dirname(first))).toBe(false)
    expect(terminals.inboundSockets()).toEqual([])
    // The exited shell is still listed (its screen kept) and reaches nothing until it starts again
    expect(terminals.manager.list('s1').map(t => t.running)).toEqual([false])
    await rpc.call(A, RPC_CHANNELS.terminal.RESTART, 's1')
    expect(terminals.inboundSockets()).toEqual([{ owner: 's1', terminalId: 's1', socket: socketOf(launched[1]!), startedAt: terminals.manager.list('s1')[0]!.startedAt }])
  })

  it('a restart of a running shell replaces its socket: the old folder goes, the new one is listed with the new start', async () => {
    const { rpc, terminals, launched } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    const before = terminals.inboundSockets()
    await rpc.call(A, RPC_CHANNELS.terminal.RESTART, 's1')
    const after = terminals.inboundSockets()
    expect(after).toHaveLength(1)
    expect(after[0]!.socket).toBe(socketOf(launched[1]!))
    expect(after[0]!.startedAt).toBeGreaterThan(before[0]!.startedAt)
    expect(existsSync(dirname(before[0]!.socket))).toBe(false)
    expect(existsSync(dirname(after[0]!.socket))).toBe(true)
  })

  it('closing the terminal, deleting its session, the kill switch and the runner\'s stop each remove the socket and its folder', async () => {
    const { rpc, terminals, launched, switched } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's2')
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's3')
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's4')
    const folders = launched.map(l => dirname(socketOf(l)))
    expect(folders.every(f => existsSync(f))).toBe(true)
    await rpc.call(A, RPC_CHANNELS.terminal.CLOSE, 's1')
    expect(terminals.inboundSockets().map(e => e.owner)).toEqual(['s2', 's3', 's4'])
    expect(existsSync(folders[0]!)).toBe(false)
    terminals.closeSession('s2')
    expect(terminals.inboundSockets().map(e => e.owner)).toEqual(['s3', 's4'])
    expect(existsSync(folders[1]!)).toBe(false)
    switched.off = true
    await terminals.applySwitch()
    expect(terminals.inboundSockets()).toEqual([])
    expect(existsSync(folders[2]!)).toBe(false)
    expect(existsSync(folders[3]!)).toBe(false)
    switched.off = false
    await rpc.call(A, RPC_CHANNELS.terminal.RESTART, 's3')
    expect(terminals.inboundSockets().map(e => e.owner)).toEqual(['s3'])
    await terminals.shutdown()
    expect(terminals.inboundSockets()).toEqual([])
    expect(existsSync(dirname(socketOf(launched.at(-1)!)))).toBe(false)
  })

  it('a shell closed while its sandbox was being made never lists a socket, and its folder is removed', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const made: string[] = []
    const { rpc, terminals, pty } = setup({
      launcher: () => async (req: LaunchRequest) => {
        mkdirSync(join(home, 'inbound', req.inbound!.id), { recursive: true })
        made.push(join(home, 'inbound', req.inbound!.id))
        await gate
        return { file: '/bin/bwrap', args: [req.command], env: {}, inboundSocket: join(home, 'inbound', req.inbound!.id, 'in.sock') }
      },
    })
    const opening = rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await settle()
    expect(terminals.manager.isStarting('s1')).toBe(true)
    // Asked while it starts: nothing is listed, and the folder is not taken away from the start
    expect(terminals.inboundSockets()).toEqual([])
    expect(existsSync(made[0]!)).toBe(true)
    await rpc.call(A, RPC_CHANNELS.terminal.CLOSE, 's1')
    release()
    await expect(opening).rejects.toThrow('This terminal was closed')
    expect(pty.ptys).toHaveLength(0)
    // Removed when the open ended, before anything asks for the list
    expect(existsSync(made[0]!)).toBe(false)
    expect(terminals.inboundSockets()).toEqual([])
  })

  it('switched off while the sandbox was made: nothing starts and the new folder is removed', async () => {
    const made: string[] = []
    const switched = { off: false }
    const { rpc, terminals, pty } = setup({
      isSwitchedOff: () => switched.off,
      launcher: () => async (req: LaunchRequest) => {
        mkdirSync(join(home, 'inbound', req.inbound!.id), { recursive: true })
        made.push(join(home, 'inbound', req.inbound!.id))
        switched.off = true
        return { file: '/bin/bwrap', args: [req.command], env: {}, inboundSocket: join(home, 'inbound', req.inbound!.id, 'in.sock') }
      },
    })
    await expect(rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')).rejects.toThrow(TERMINAL_SWITCHED_OFF)
    expect(pty.ptys).toHaveLength(0)
    expect(terminals.inboundSockets()).toEqual([])
    expect(existsSync(made[0]!)).toBe(false)
  })

  it('a pty host that went away ends every shell: their sockets go with them', async () => {
    const { rpc, terminals, pty } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's2')
    for (const p of pty.ptys) p.exit(-1)
    expect(terminals.inboundSockets()).toEqual([])
  })

  it('a development runner (no launcher) and a launcher without a socket list none', async () => {
    const dev = setup({ noLauncher: true })
    await dev.rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    expect(dev.terminals.inboundSockets()).toEqual([])
    const plain = setup({ launcher: () => async (req: LaunchRequest) => ({ file: '/bin/bwrap', args: [req.command], env: {} }) })
    await plain.rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    expect(plain.terminals.manager.list('s1').map(t => t.running)).toEqual([true])
    expect(plain.terminals.inboundSockets()).toEqual([])
  })
})

describe('the kill switch: cloud.terminal (N4)', () => {
  it('refuses open and restart in words, and a dev-server start', async () => {
    const { rpc, terminals, switched, logged, pty } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    switched.off = true
    await expect(rpc.call(B, RPC_CHANNELS.terminal.OPEN, 's2')).rejects.toThrow(TERMINAL_SWITCHED_OFF)
    await expect(rpc.call(A, RPC_CHANNELS.terminal.RESTART, 's1')).rejects.toThrow(TERMINAL_SWITCHED_OFF)
    await expect(terminals.devServers.start('s1', { command: 'sleep 600' })).rejects.toThrow(TERMINAL_SWITCHED_OFF)
    expect(events(logged, 'dev_server.start')).toEqual([{ sessionId: 's1', result: 'refused', reason: TERMINAL_SWITCHED_OFF }])
    expect(pty.ptys).toHaveLength(1)
    // Reads still answer
    expect(await rpc.call(A, RPC_CHANNELS.terminal.LIST, 's1')).toHaveLength(1)
  })

  it('applySwitch stops every running shell and dev server, keeps their screens, and logs why', async () => {
    const { rpc, terminals, switched, logged } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    const dev = await terminals.devServers.start('s1', { command: 'sleep 600' })
    expect(await terminals.applySwitch()).toBe(0)
    switched.off = true
    expect(await terminals.applySwitch()).toBe(2)
    const list = terminals.manager.list('s1')
    expect(list.map(t => [t.kind, t.running])).toEqual([['shell', false], ['task', false]])
    expect(events(logged, 'terminal.exited').map(f => [f.terminalId, f.reason])).toEqual([['s1', 'switched_off'], [dev.server.id, 'switched_off']])
    expect(events(logged, 'terminal.switched_off')).toEqual([{ stopped: 2 }])
    expect(await rpc.call(A, RPC_CHANNELS.terminal.GET_OUTPUT, 's1')).not.toBeNull()
  })

  it('by default follows RUN-08\'s heartbeat: the key arriving stops them at once', async () => {
    const pty = fakePtyHost()
    const logged: Logged[] = []
    const terminals = createRunnerTerminals({ homeDir: home, workspaceRoot: workspace, ptyHost: pty.host, sessions: () => null, launcher: () => null, log: (event, fields) => logged.push({ event, fields }) })
    const rpc = fakeServer()
    terminals.register(rpc.server)
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    setDisabledFeatures(['cloud.browser_tool'])
    await settle()
    expect(terminals.manager.list('s1')[0]!.running).toBe(true)
    setDisabledFeatures(['cloud.terminal'])
    await settle()
    expect(terminals.manager.list('s1')[0]!.running).toBe(false)
    await expect(rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's2')).rejects.toThrow(TERMINAL_SWITCHED_OFF)
    setDisabledFeatures([])
    await rpc.call(A, RPC_CHANNELS.terminal.RESTART, 's1')
    expect(terminals.manager.list('s1')[0]!.running).toBe(true)
    await terminals.shutdown()
  })
})

describe('whose name the commits of a shell get (PRQ-6)', () => {
  it('is said before the shell starts, and again by whoever types into it', async () => {
    const said: string[] = []
    const { rpc, launched } = setup({ personGit: {
      shellOpened: async (sessionId, person) => { said.push(`opened ${sessionId} ${person}, ${launched.length} started`) },
      shellTyped: (sessionId, person) => { said.push(`typed ${sessionId} ${person}`) },
    } })
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(A, RPC_CHANNELS.terminal.WRITE, 's1', 'git push\r')
    await rpc.call(B, RPC_CHANNELS.terminal.WRITE, 's1', 'ls\r')
    expect(said).toEqual([`opened s1 ${A.sub}, 0 started`, `typed s1 ${A.sub}`, `typed s1 ${B.sub}`])
  })
})

describe('a terminal of one\'s own, where people have secrets of their own (CTL-8)', () => {
  const T = RPC_CHANNELS.terminal
  function own(options: Parameters<typeof setup>[0] = {}) {
    const said: string[] = []
    const secrets = {
      isOn: true,
      shellOpens: async (id: string, sessionId: string, person: string) => { said.push(`opens ${id} of ${sessionId} for ${person}`) },
      shellClosed: (id: string) => { said.push(`closed ${id}`) },
      mask: (text: string) => text.replaceAll('anna-pass-word', '[secret DATABASE_PASSWORD]'),
    }
    const made = setup({ ownSecrets: secrets, onOwnClosed: (id) => { said.push(`gone ${id}`) }, ...options })
    return { ...made, said, secrets, a: ownShellId('s1', A.sub), b: ownShellId('s1', B.sub) }
  }

  it('each person has theirs under the id of the session, and nobody reads, writes, resizes or stops another one', async () => {
    const { rpc, pty, launched, said, a, b } = own()
    expect(await rpc.call(A, T.OPEN, 's1', { cols: 80, rows: 24 })).toMatchObject({ terminalId: 's1', sessionId: 's1', running: true, secrets: 'own' })
    expect(await rpc.call(B, T.OPEN, 's1', { cols: 80, rows: 24 })).toMatchObject({ terminalId: 's1', sessionId: 's1', running: true, secrets: 'own', buffer: '' })
    expect(launched.map(({ sessionId, terminalId, interactive }) => ({ sessionId, terminalId, interactive }))).toEqual([a, b].map(terminalId => ({ sessionId: 's1', terminalId, interactive: true })))
    // before the shell starts, so that its first prompt has them
    expect(said).toEqual([`opens ${a} of s1 for ${A.sub}`, `opens ${b} of s1 for ${B.sub}`])
    await rpc.call(A, T.WRITE, 's1', 'of a\r')
    await rpc.call(B, T.WRITE, 's1', 'of b\r')
    pty.ptys[0]!.emit('anna-pass-word\r\n')
    pty.ptys[1]!.emit('of ben\r\n')
    await settle()
    expect(pty.ptys.map(one => one.written)).toEqual([['of a\r'], ['of b\r']])
    // the app hears the id that it knows, and each client only of its own
    expect(rpc.pushed.filter(one => one.channel === T.DATA).map(({ target, args }) => [target, args[0], args[1]])).toEqual([
      [{ to: 'client', clientId: A.clientId }, 's1', 'anna-pass-word\r\n'], [{ to: 'client', clientId: B.clientId }, 's1', 'of ben\r\n'],
    ])
    await rpc.call(B, T.STOP, 's1')
    await settle()
    expect(pty.ptys.map(one => one.exited)).toEqual([false, true])
  })

  it('what is read into a chat has no value in it, and is of the own terminal alone', async () => {
    const { rpc, pty } = own()
    await rpc.call(A, T.OPEN, 's1')
    await rpc.call(B, T.OPEN, 's1')
    pty.ptys[0]!.emit('password: anna-pass-word\r\n')
    await settle()
    expect(await rpc.call(A, T.GET_OUTPUT, 's1')).toMatchObject({ terminalId: 's1', text: expect.stringContaining('password: [secret DATABASE_PASSWORD]') })
    expect((await rpc.call(B, T.GET_OUTPUT, 's1') as { text: string }).text).not.toContain('password')
  })

  it('refuses every way to name somebody else\'s, and lists only one\'s own', async () => {
    const { rpc, a } = own()
    await rpc.call(A, T.OPEN, 's1')
    for (const channel of [...rpc.handlers.keys()]) {
      for (const who of [A, B]) await expect(rpc.call(who, channel, a, 'x', 1)).rejects.toThrow('This terminal was closed')
    }
    expect(await rpc.call(A, T.LIST, 's1')).toMatchObject([{ terminalId: 's1', sessionId: 's1', kind: 'shell', running: true, secrets: 'own' }])
    expect(await rpc.call(B, T.LIST, 's1')).toEqual([])
    // nor does a list that goes to everybody say that there is one
    expect(rpc.pushed.filter(one => one.channel === T.LIST_CHANGED)).toEqual([])
  })

  it('has a history of its own, which begins with what everybody\'s had, and looks for the secrets at each prompt', async () => {
    const { rpc, launched } = own()
    mkdirSync(historyFolder(home), { recursive: true })
    writeFileSync(join(historyFolder(home), 'bash_history'), 'npm test\n')
    await rpc.call(A, T.OPEN, 's1')
    await rpc.call(B, T.OPEN, 's1')
    const [ofA, ofB] = launched.map(req => req.writable![0]!) as [string, string]
    expect(ofA).not.toBe(ofB)
    for (const [i, folder] of [ofA, ofB].entries()) {
      expect(dirname(folder)).toBe(join(historyFolder(home), 'people'))
      expect(folder).not.toContain(A.sub)
      expect(readFileSync(join(folder, 'bash_history'), 'utf8')).toBe('npm test\n')
      expect(launched[i]!.env).toMatchObject({ HISTFILE: join(folder, 'bash_history'), PROMPT_COMMAND: PROMPT_WITH_OWN_SECRETS })
    }
  })

  // A command on Windows makes no link without rights of its own, and none runs beside a runner there
  it.skipIf(process.platform === 'win32')('a link in the place of the history leads to no other file: not to one of the runner, and not out of the folder', async () => {
    const { rpc, launched } = own()
    const hidden = join(home, 'hidden')
    writeFileSync(hidden, 'the key of the runner')
    mkdirSync(historyFolder(home), { recursive: true })
    const everybodys = join(historyFolder(home), 'bash_history')
    symlinkSync(hidden, everybodys)
    await rpc.call(A, T.OPEN, 's1')
    const ofA = launched[0]!.writable![0]!
    expect(existsSync(join(ofA, 'bash_history'))).toBe(false)

    // and one that a shell of the person left in their own folder, which leads to a file that is not there
    rmSync(everybodys)
    writeFileSync(everybodys, 'echo mine >> ~/.profile\n')
    symlinkSync(join(home, '.made'), join(ofA, 'bash_history'))
    const again = own()
    await again.rpc.call(A, T.OPEN, 's1')
    expect(again.launched[0]!.writable![0]).toBe(ofA)
    expect(existsSync(join(home, '.made'))).toBe(false)
    expect(readFileSync(hidden, 'utf8')).toBe('the key of the runner')
  })

  it('whose shells run: one of one\'s own is its person\'s, and of a session all are named', async () => {
    const { rpc, terminals, a, b } = own()
    await rpc.call(A, T.OPEN, 's1')
    await rpc.call(B, T.OPEN, 's1')
    expect([terminals.openedBy(a), terminals.openedBy(b), terminals.openedBy('s1')]).toEqual([A.sub, B.sub, null])
    expect([terminals.peopleAt(a), terminals.peopleAt('s1').sort()]).toEqual([[A.sub], [A.sub, B.sub]])
    expect([terminals.runs(a), terminals.runs(ownShellId('s1', C.sub)), terminals.runs('s1')]).toEqual([true, false, true])
    expect(terminals.inboundSockets().map(({ owner, terminalId }) => [owner, terminalId])).toEqual([['s1', a], ['s1', b]])
    // What runs there is not for the commands of the chat (chat-ports.ts)
    expect(terminals.inboundSockets().every(({ isOwn }) => isOwn)).toBe(true)
  })

  it('a shell that everybody uses goes on, without anybody\'s secrets, until somebody starts it again', async () => {
    const { rpc, pty, launched, secrets, said, a } = own()
    secrets.isOn = false
    expect(await rpc.call(A, T.OPEN, 's1')).not.toHaveProperty('secrets')
    secrets.isOn = true
    expect(await rpc.call(B, T.OPEN, 's1')).toMatchObject({ secrets: 'shared' })
    // also to a page that had it open before
    expect(await rpc.call(A, T.LIST, 's1')).toMatchObject([{ terminalId: 's1', secrets: 'shared' }])
    await rpc.call(B, T.WRITE, 's1', 'x')
    expect([pty.ptys.length, pty.ptys[0]!.written, launched[0]!.terminalId, launched[0]!.env.PROMPT_COMMAND, said]).toEqual([1, ['x'], undefined, 'history -a', []])
    expect(await rpc.call(A, T.RESTART, 's1')).toMatchObject({ secrets: 'own', running: true })
    await settle()
    expect([pty.ptys[0]!.exited, launched[1]!.terminalId]).toEqual([true, a])
    expect(await rpc.call(B, T.OPEN, 's1')).toMatchObject({ secrets: 'own' })
    expect(pty.ptys).toHaveLength(3)
  })

  it('switched off, an own one stays its person\'s until it ends, and then everybody has one again', async () => {
    const { rpc, pty, secrets, launched } = own()
    await rpc.call(A, T.OPEN, 's1')
    secrets.isOn = false
    await rpc.call(A, T.WRITE, 's1', 'still mine')
    expect(pty.ptys[0]!.written).toEqual(['still mine'])
    await rpc.call(B, T.OPEN, 's1')
    expect(launched[1]!.terminalId).toBeUndefined()
    await rpc.call(A, T.CLOSE, 's1')
    await settle()
    await rpc.call(A, T.OPEN, 's1')
    expect(pty.ptys).toHaveLength(2)
  })

  it('a service and the desktop have no shell of their own', async () => {
    const { rpc, launched } = own()
    const handler = rpc.handlers.get(T.OPEN)!
    await handler({ clientId: 'c', workspaceId: 'w1', webContentsId: null, principal: { sub: 'svc', orgId: 'o', workspaceId: 'w', role: 'editor', name: 'svc', kind: 'service', tokenId: 't' } } as never, 's1')
    expect(launched.map(one => one.terminalId)).toEqual([undefined])
  })

  it('everything that was made for it goes with it: on its end, when it is closed, with its session, and when its person left', async () => {
    const { rpc, terminals, pty, said, a, b } = own()
    await rpc.call(A, T.OPEN, 's1')
    pty.ptys[0]!.exit(0)
    await settle()
    expect(said.slice(1)).toEqual([`closed ${a}`])
    await rpc.call(A, T.OPEN, 's1')
    await rpc.call(B, T.OPEN, 's1')
    said.length = 0
    terminals.endThoseOf(A.sub)
    await settle()
    expect([terminals.runs(a), terminals.runs(b)]).toEqual([false, true])
    expect(said).toContain(`gone ${a}`)
    expect(said).not.toContain(`gone ${b}`)
    terminals.closeSession('s1')
    await settle()
    expect(terminals.runs(b)).toBe(false)
    expect(said).toContain(`gone ${b}`)
  })

  it('one that could not start leaves nothing behind', async () => {
    const { rpc, pty, said, a } = own()
    pty.failReady(new Error('no pty host'))
    await expect(rpc.call(A, T.OPEN, 's1')).rejects.toThrow()
    expect(said).toEqual([`closed ${a}`, `gone ${a}`])
  })

  it('the shells of others that ended make room, and those that run do not', async () => {
    const { rpc, pty } = own({ limits: { ...CLOUD_TERMINAL_LIMITS, maxTerminals: 2 } })
    await rpc.call(A, T.OPEN, 's1')
    await rpc.call(B, T.OPEN, 's1')
    await expect(rpc.call(C, T.OPEN, 's1')).rejects.toThrow()
    pty.ptys[0]!.exit(0)
    await settle()
    expect(await rpc.call(C, T.OPEN, 's1')).toMatchObject({ running: true })
  })
})

describe('shared terminals (C15)', () => {
  it('logs a write by another member once a minute per terminal and writer, with both subs and never the input', async () => {
    const { rpc, logged, clock, pty } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(B, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(A, RPC_CHANNELS.terminal.WRITE, 's1', 'echo mine\r')
    expect(events(logged, 'terminal.shared_write')).toEqual([])
    await rpc.call(B, RPC_CHANNELS.terminal.WRITE, 's1', 'echo secret-pasted-value\r')
    clock.now += SHARED_WRITE_LOG_MS - 1
    await rpc.call(B, RPC_CHANNELS.terminal.WRITE, 's1', 'ls\r')
    expect(events(logged, 'terminal.shared_write')).toEqual([{ terminalId: 's1', sessionId: 's1', kind: 'shell', openedBy: A.sub, writtenBy: B.sub }])
    await rpc.call(C, RPC_CHANNELS.terminal.WRITE, 's1', 'pwd\r')
    expect(events(logged, 'terminal.shared_write').map(f => f.writtenBy)).toEqual([B.sub, C.sub])
    clock.now += 1
    await rpc.call(B, RPC_CHANNELS.terminal.WRITE, 's1', 'ls\r')
    expect(events(logged, 'terminal.shared_write').map(f => f.writtenBy)).toEqual([B.sub, C.sub, B.sub])
    // Every write reached the shell, and no line holds what anyone typed
    expect(pty.ptys[0]!.written).toEqual(['echo mine\r', 'echo secret-pasted-value\r', 'ls\r', 'pwd\r', 'ls\r'])
    const text = JSON.stringify(logged)
    for (const typed of ['echo mine', 'secret-pasted-value', 'pwd']) expect(text).not.toContain(typed)
  })

  it('a restart by another member makes them the shell\'s opener', async () => {
    const { rpc, logged } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(B, RPC_CHANNELS.terminal.RESTART, 's1')
    await rpc.call(A, RPC_CHANNELS.terminal.WRITE, 's1', 'x')
    expect(events(logged, 'terminal.shared_write')).toEqual([{ terminalId: 's1', sessionId: 's1', kind: 'shell', openedBy: B.sub, writtenBy: A.sub }])
    expect(events(logged, 'terminal.opened').map(f => f.openedBy)).toEqual([A.sub, B.sub])
    expect(events(logged, 'terminal.exited')).toEqual([{ terminalId: 's1', sessionId: 's1', kind: 'shell', code: null, reason: 'restarted' }])
  })

  it('a restart in the same millisecond as the open is still a new shell (CI ran both within one)', async () => {
    const realNow = Date.now
    Date.now = () => 1_700_000_000_000
    try {
      const { rpc, logged } = setup()
      await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
      await rpc.call(B, RPC_CHANNELS.terminal.RESTART, 's1')
      await rpc.call(A, RPC_CHANNELS.terminal.WRITE, 's1', 'x')
      expect(events(logged, 'terminal.opened').map(f => f.openedBy)).toEqual([A.sub, B.sub])
      expect(events(logged, 'terminal.shared_write')).toEqual([{ terminalId: 's1', sessionId: 's1', kind: 'shell', openedBy: B.sub, writtenBy: A.sub }])
      expect(events(logged, 'terminal.exited').map(f => f.reason)).toEqual(['restarted'])
    } finally {
      Date.now = realNow
    }
  })

  it('a dev server the agent started belongs to the member who started the session', async () => {
    const { rpc, terminals, logged } = setup()
    const dev = await terminals.devServers.start('s1', { command: 'sleep 600' })
    await rpc.call(A, RPC_CHANNELS.terminal.WRITE, dev.server.id, 'q')
    await rpc.call(B, RPC_CHANNELS.terminal.WRITE, dev.server.id, 'q')
    expect(events(logged, 'terminal.shared_write')).toEqual([{ terminalId: dev.server.id, sessionId: 's1', kind: 'task', openedBy: A.sub, writtenBy: B.sub }])
  })

  it('MCH-12: a terminal counts for its opener while nobody else types in it, and for nobody after', async () => {
    const { rpc, terminals } = setup()
    expect(terminals.openedBy('s1')).toBeNull()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(B, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(A, RPC_CHANNELS.terminal.WRITE, 's1', 'ls\r')
    expect([terminals.openedBy('s1'), terminals.openedBy('s2')]).toEqual([A.sub, null])
    await rpc.call(B, RPC_CHANNELS.terminal.WRITE, 's1', 'ls\r')
    expect(terminals.openedBy('s1')).toBeNull()
    // a new shell is the one's who started it
    await rpc.call(B, RPC_CHANNELS.terminal.RESTART, 's1')
    expect(terminals.openedBy('s1')).toBe(B.sub)
  })

  it('CTL-6: everybody who opened a shell or wrote into it is at it, from before it starts until it ends', async () => {
    const { rpc, terminals, launched } = setup()
    expect(terminals.peopleAt('s1')).toEqual([])
    const opening = rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await opening
    expect([terminals.peopleAt('s1'), terminals.peopleAt('s2'), launched.length]).toEqual([[A.sub], [], 1])
    await rpc.call(B, RPC_CHANNELS.terminal.OPEN, 's1')
    expect(terminals.peopleAt('s1')).toEqual([A.sub])
    await rpc.call(B, RPC_CHANNELS.terminal.WRITE, 's1', 'ls\r')
    expect(terminals.peopleAt('s1').sort()).toEqual([A.sub, B.sub].sort())
    await rpc.call(B, RPC_CHANNELS.terminal.RESTART, 's1')
    expect(terminals.peopleAt('s1')).toEqual([B.sub])
    await rpc.call(B, RPC_CHANNELS.terminal.CLOSE, 's1')
    expect(terminals.peopleAt('s1')).toEqual([])
  })

  it('a refused write (over 64 KiB) is neither input nor a shared write, and nothing reaches the shell (N1)', async () => {
    const { rpc, logged, terminals, pty } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await expect(rpc.call(B, RPC_CHANNELS.terminal.WRITE, 's1', 'x'.repeat(1024 * 1024))).rejects.toThrow('Input too large for one write.')
    expect(pty.ptys[0]!.written).toEqual([])
    expect(events(logged, 'terminal.shared_write')).toEqual([])
    expect(terminals.activeShells()).toBe(0)
  })
})

describe('RUN-08\'s activity (N5)', () => {
  it('a shell keeps the runner busy for 15 minutes after its last input, not while it only stays open', async () => {
    const { rpc, terminals, clock } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    expect(terminals.activeShells()).toBe(0)
    await rpc.call(A, RPC_CHANNELS.terminal.WRITE, 's1', 'make\r')
    expect(terminals.activeShells()).toBe(1)
    clock.now += SHELL_INPUT_KEEPS_BUSY_MS
    expect(terminals.activeShells()).toBe(1)
    clock.now += 1
    expect(terminals.activeShells()).toBe(0)
    // An ended shell never counts
    await rpc.call(A, RPC_CHANNELS.terminal.WRITE, 's1', 'exit\r')
    expect(terminals.activeShells()).toBe(1)
    await rpc.call(A, RPC_CHANNELS.terminal.STOP, 's1')
    expect(terminals.activeShells()).toBe(0)
  })

  it('a running dev server keeps it busy however long it is idle; a stopped one does not', async () => {
    const { terminals, clock } = setup()
    const dev = await terminals.devServers.start('s1', { command: 'sleep 600' })
    clock.now += 24 * 60 * 60_000
    expect(terminals.runningDevServers()).toBe(1)
    expect(terminals.activeShells()).toBe(0)
    await terminals.devServers.stop('s1', dev.server.id)
    expect(terminals.runningDevServers()).toBe(0)
  })

  it('takes a scaled window (the runner\'s time scale)', async () => {
    const { rpc, terminals, clock } = setup({ inputKeepsBusyMs: 1000 })
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(A, RPC_CHANNELS.terminal.WRITE, 's1', 'a')
    clock.now += 1001
    expect(terminals.activeShells()).toBe(0)
  })
})

describe('logs, a deleted session and the runner\'s stop', () => {
  it('logs each start and end with its reason, never a command or output', async () => {
    const { rpc, terminals, logged, pty } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    pty.ptys[0]!.emit('hello-output\r\n')
    pty.ptys[0]!.exit(0)
    await rpc.call(A, RPC_CHANNELS.terminal.RESTART, 's1')
    await rpc.call(A, RPC_CHANNELS.terminal.CLOSE, 's1')
    const dev = await terminals.devServers.start('s1', { command: 'sleep 600' })
    // The pty host went away under it
    pty.ptys.at(-1)!.exit(-1)
    expect(events(logged, 'terminal.opened').map(f => [f.terminalId, f.kind, f.openedBy])).toEqual([['s1', 'shell', A.sub], ['s1', 'shell', A.sub], [dev.server.id, 'task', A.sub]])
    expect(events(logged, 'terminal.exited').map(f => [f.terminalId, f.code, f.reason])).toEqual([['s1', 0, 'exited'], ['s1', null, 'closed'], [dev.server.id, -1, 'pty_host_lost']])
    expect(logged.find(l => l.event === 'terminal.exited' && l.fields.reason === 'pty_host_lost')?.level).toBe('warn')
    expect(JSON.stringify(logged)).not.toContain('hello-output')
  })

  it('a deleted session\'s shell and dev servers end with it', async () => {
    const { rpc, terminals, logged } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's2')
    await terminals.devServers.start('s1', { command: 'sleep 600' })
    terminals.closeSession('s1')
    expect(terminals.manager.list('s1')).toEqual([])
    expect(terminals.manager.list('s2')).toHaveLength(1)
    expect(events(logged, 'terminal.exited').map(f => [f.sessionId, f.kind, f.reason])).toEqual([['s1', 'shell', 'closed'], ['s1', 'task', 'closed']])
  })

  it('the runner\'s stop ends every terminal through the pty host, pushes their exits, and starts nothing after', async () => {
    const { rpc, terminals, logged, pty } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await terminals.devServers.start('s1', { command: 'sleep 600' })
    await terminals.shutdown()
    expect(pty.stops).toBe(1)
    expect(events(logged, 'terminal.exited').map(f => [f.code, f.reason])).toEqual([[0, 'runner_stopping'], [-1, 'runner_stopping']])
    expect(rpc.pushed.filter(p => p.channel === RPC_CHANNELS.terminal.EXIT).map(p => p.target)).toEqual([{ to: 'client', clientId: A.clientId }])
    expect(terminals.manager.stats().terminals).toBe(0)
    await expect(rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')).rejects.toThrow('The runner is stopping.')
    await expect(terminals.devServers.start('s1', { command: 'sleep 1' })).rejects.toThrow('The runner is stopping.')
    await terminals.shutdown()
    expect(pty.stops).toBe(1)
  })

  it('output goes only to the clients that opened the terminal (A10, through the runner\'s wrapper)', async () => {
    const { rpc, pty } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await rpc.call(B, RPC_CHANNELS.terminal.LIST, 's1')
    pty.ptys[0]!.emit('only-for-a')
    await settle()
    const data = rpc.pushed.filter(p => p.channel === RPC_CHANNELS.terminal.DATA)
    expect(data.length).toBeGreaterThan(0)
    expect(data.every(p => (p.target as { clientId?: string }).clientId === A.clientId)).toBe(true)
  })
})

describe('metrics and a runner without terminals', () => {
  it('exports runner_terminals by kind and the dropped output', async () => {
    const { rpc, terminals } = setup()
    await rpc.call(A, RPC_CHANNELS.terminal.OPEN, 's1')
    await terminals.devServers.start('s1', { command: 'sleep 600' })
    await terminals.devServers.start('s1', { command: 'sleep 601' })
    const gauges = new Map<string, () => unknown>()
    const collects: Array<() => void> = []
    const totals: Array<[string, number]> = []
    exportTerminalMetrics({
      gauge: (name, source) => { gauges.set(name, source as () => unknown) },
      onCollect: read => { collects.push(read) },
      setTotal: (name, _labels, total) => { totals.push([name, total]) },
    }, terminals)
    expect(gauges.get('runner_terminals')!()).toEqual([{ labels: { kind: 'shell' }, value: 1 }, { labels: { kind: 'task' }, value: 2 }])
    for (const read of collects) read()
    expect(totals).toEqual([['runner_terminal_output_dropped_bytes_total', 0]])
  })

  it('answers CAPABILITY_UNAVAILABLE on every terminal channel when the runner has none', async () => {
    const rpc = fakeServer()
    registerUnavailableTerminalHandlers(rpc.server)
    expect([...rpc.handlers.keys()].sort()).toEqual([
      'terminal:close', 'terminal:getOutput', 'terminal:list', 'terminal:open', 'terminal:resize', 'terminal:restart', 'terminal:stop', 'terminal:write',
    ])
    const refused = await rpc.call(A, RPC_CHANNELS.terminal.LIST, 's1').catch((error: unknown) => error as { code?: string; message: string })
    expect(refused).toMatchObject({ code: 'CAPABILITY_UNAVAILABLE', message: TERMINAL_NOT_SET_UP })
  })
})
