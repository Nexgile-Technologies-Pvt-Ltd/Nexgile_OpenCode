/**
 * Session terminals, in the desktop's main process and in the cloud runner (RUN-07):
 * - each session's shell (terminal id = the session id), running the user's shell in the session's
 *   folder (issue #29);
 * - the long-running commands the agent starts, such as dev servers, each in its own terminal
 *   named "Nexgile: <command>" (`kind: 'task'`, issue #30). Starting a command that already runs
 *   in the same folder reuses its terminal.
 *
 * The manager outlives the views: closing the terminal panel, switching sessions or opening the
 * session in another window leaves the processes running; a view that opens later gets the screen
 * so far (`TerminalInfo.buffer`) and then the live output. A process ends when the user restarts,
 * stops or closes its terminal, when the session is deleted, or when the app quits.
 */

import type { TerminalInfo, TerminalKind, TerminalOutput, TerminalSize, TerminalSummary, TypedPart } from '@nexgile/shared/protocol'
import { devServerName, programExitCode, sameDevServerCommand, STOPPED_EXIT_CODE } from '@nexgile/shared/dev-servers'
import { TerminalScreen, DEFAULT_CONTEXT_LINES } from './terminal-screen'
import { buildShellEnv, resolveShell, type ShellCommand } from './shell'

/** The slice of node-pty's IPty the manager uses (so tests can pass a fake) */
export interface PtyProcess {
  readonly pid: number
  onData(listener: (data: string) => void): { dispose(): void }
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): { dispose(): void }
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(signal?: string): void
}

export interface PtySpawnOptions {
  name: string
  cols: number
  rows: number
  cwd: string
  env: Record<string, string>
}

export type SpawnPty = (file: string, args: string[], options: PtySpawnOptions) => PtyProcess

export interface TerminalManagerEvents {
  onData(terminalId: string, data: string): void
  onExit(terminalId: string, exitCode: number): void
  /** A session's terminals were added, removed, or started / stopped running */
  onListChanged?(sessionId: string, terminals: TerminalSummary[]): void
}

/** What a new session shell is for: `resolveShell` gets it (the cloud runner's launcher needs the session and folder) */
export interface ShellContext {
  sessionId: string
  /** The folder the shell starts in (`resolveCwd`) */
  cwd: string
  /** The terminal's environment, before the shell's own `env` is added */
  env: Record<string, string>
}

export interface TerminalManagerOptions {
  spawn: SpawnPty
  /** Folder a session's shell starts in */
  resolveCwd: (sessionId: string) => string
  /**
   * The shell of a new session terminal, read for every shell. The cloud runner's is asynchronous
   * (it asks the command launcher for the sandboxed shell, in the shell's session and folder); a
   * failure fails the `open`. The desktop's ignores the context.
   */
  resolveShell?: (context: ShellContext) => ShellCommand | Promise<ShellCommand>
  /** A session shell's environment (default: the process's, through `buildShellEnv`) */
  env?: (sessionId: string) => Record<string, string>
  appVersion?: string
  /** Output is sent to views in batches at most this often (ms) */
  flushIntervalMs?: number
  /**
   * Ends a terminal's process and what it started, before its console closes. On Windows a dev
   * server a shell started outlives the shell (and keeps its port and folder) unless the whole
   * tree is ended; elsewhere closing the pty signals the process group.
   */
  killTree?: (pid: number) => void
  /** Limits (the cloud runner's: {@link CLOUD_TERMINAL_LIMITS}); none on desktop */
  limits?: TerminalLimits
}

export interface TerminalLimits {
  /** Terminals at once (shells and tasks, running or not); the next one takes the place of the oldest ended task, or is refused */
  maxTerminals?: number
  /** Running tasks (dev servers) in one session; a session has one shell, its id */
  maxTasksPerSession?: number
  /** Bytes one `write` may carry; a larger one is refused and nothing is written */
  maxWriteBytes?: number
  /**
   * Output bytes a terminal sends to views each second. Beyond that its output is dropped for the
   * rest of the second and the drop is reported in the stream; the terminal's own screen (the
   * buffer a view gets on open, and getOutput) still gets everything.
   */
  outputBytesPerSecond?: number
}

/** The cloud runner's limits (RUN-07): 16 terminals, 4 dev servers a session, 64 KiB a write, 1 MB/s out */
export const CLOUD_TERMINAL_LIMITS: Readonly<Required<TerminalLimits>> = Object.freeze({
  maxTerminals: 16,
  maxTasksPerSession: 4,
  maxWriteBytes: 64 * 1024,
  outputBytesPerSecond: 1_000_000,
})

export type TerminalLimitCode = 'terminal_limit' | 'task_limit' | 'input_too_large'

/** A request over a limit; `code` names which, the message says it in words */
export class TerminalLimitError extends Error {
  constructor(readonly code: TerminalLimitCode, message: string) {
    super(message)
    this.name = 'TerminalLimitError'
  }
}

export const INPUT_TOO_LARGE_MESSAGE = 'Input too large for one write.'

export function terminalLimitMessage(max: number): string {
  return `This workspace already has ${max} terminals open, the most it allows. Close one to open another.`
}

export function taskLimitMessage(max: number): string {
  return `This session already runs ${max} dev servers, the most it allows. Stop one to start another.`
}

/** The line a view gets in place of output dropped over the rate cap */
export function droppedOutputNotice(bytes: number): string {
  const amount = bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`
  return `\r\n\x1b[0m[${amount} of output not shown: it came faster than this view takes. Reopen the terminal to see the screen as it is now.]\r\n`
}

/** How a task's process is started (kept so Restart runs it the same way) */
export interface TaskSpawn {
  file: string
  args: string[]
  env: Record<string, string>
  sandboxed: boolean
}

interface ManagedTerminal {
  id: string
  sessionId: string
  kind: TerminalKind
  name: string
  command: string | null
  spawn: TaskSpawn | null
  /** Runs in a sandbox (a task's spawn, or a shell the runner's launcher wrapped) */
  sandboxed: boolean
  startedAt: number
  pty: PtyProcess
  shell: string
  cwd: string
  screen: TerminalScreen
  size: TerminalSize
  /** The last part of each view's typing that the process got (`TypedPart`), the view that typed last at the end */
  typed: Map<string, number>
  running: boolean
  /** `stop()` was asked for: however the process ends now, it did not finish on its own */
  stopping: boolean
  exitCode: number | null
  pending: string
  flushTimer: ReturnType<typeof setTimeout> | null
  /** Last time the process printed something (ms since epoch) */
  lastOutputAt: number
  /** The output rate cap: this second's start and bytes sent, bytes dropped and the timer that reports them */
  rate: { windowStart: number; sent: number; dropped: number; timer: ReturnType<typeof setTimeout> | null }
  disposables: Array<{ dispose(): void }>
  exitWaiters: Array<() => void>
}

/** Views whose typing a terminal remembers: more than there are people and tabs in one at a time. */
const VIEWS_REMEMBERED = 50
const DEFAULT_SIZE: TerminalSize = { cols: 120, rows: 30 }
const TASK_ID_MARK = ':task:'

/** A task's terminal id: `<sessionId>:task:<n>`. The shell's id is the session id. */
export function isTaskTerminalId(terminalId: string): boolean {
  return terminalId.includes(TASK_ID_MARK)
}

export class TerminalManager {
  private readonly terminals = new Map<string, ManagedTerminal>()
  private events: TerminalManagerEvents | null = null
  private taskCounter = 0
  /** Each terminal's open / restart calls, run one after another (two opens start one shell) */
  private readonly queues = new Map<string, Promise<unknown>>()
  /** How many open / restart calls of each terminal have not finished */
  private readonly pendingCalls = new Map<string, number>()
  /** Shells waiting for `resolveShell`; closing the terminal or its session cancels the start */
  private readonly starting = new Map<string, { sessionId: string; cancelled: boolean }>()
  /** Output bytes the rate cap kept from views, since start */
  private droppedOutputBytes = 0
  /**
   * The last `startedAt` given out. Each start gets a later one, also within one millisecond, because
   * whoever watches the list (the runner's terminal log) tells a restart from the old process by it.
   */
  private lastStartedAt = 0

  constructor(private readonly options: TerminalManagerOptions) {}

  setEvents(events: TerminalManagerEvents | null): void {
    this.events = events
  }

  has(terminalId: string): boolean {
    return this.terminals.has(terminalId)
  }

  /** A session's terminals: its shell first, then its tasks in the order they started. */
  list(sessionId: string): TerminalSummary[] {
    return [...this.terminals.values()]
      .filter(t => t.sessionId === sessionId)
      .sort((a, b) => (a.kind === b.kind ? a.startedAt - b.startedAt : a.kind === 'shell' ? -1 : 1))
      .map(t => this.summary(t))
  }

  /** Every terminal's id (running or exited) */
  ids(): string[] {
    return [...this.terminals.keys()]
  }

  /** Counters for the host's metrics (never output or commands) */
  stats(): { terminals: number; shells: number; tasks: number; runningTasks: number; droppedOutputBytes: number } {
    const all = [...this.terminals.values()]
    return {
      terminals: all.length,
      shells: all.filter(t => t.kind === 'shell').length,
      tasks: all.filter(t => t.kind === 'task').length,
      runningTasks: all.filter(t => t.kind === 'task' && t.running).length,
      droppedOutputBytes: this.droppedOutputBytes,
    }
  }

  /** When a program that still runs in a terminal wrote something last (ms); 0: none has */
  lastOutputAt(): number {
    return Math.max(0, ...[...this.terminals.values()].filter(t => t.running).map(t => t.lastOutputAt))
  }

  /** Whether an open or restart of this terminal is still under way (its shell may not exist yet) */
  isStarting(terminalId: string): boolean {
    return this.pendingCalls.has(terminalId)
  }

  /**
   * A terminal for a view, resized to the view's size. The session's shell starts if it isn't
   * running yet (`terminalId` = the session id); a task's terminal must exist. A view that types says
   * who it is (`by`), and hears which part of its typing came last (`TypedPart`).
   */
  async open(terminalId: string, size?: Partial<TerminalSize>, by?: string): Promise<TerminalInfo> {
    assertId(terminalId)
    return this.serialized(terminalId, async () => {
      const wanted = normalizeSize(size)
      let terminal = this.terminals.get(terminalId)
      if (!terminal) {
        if (isTaskTerminalId(terminalId)) throw new Error('This terminal was closed')
        terminal = await this.startShell(terminalId, wanted)
      } else if (wanted.cols !== terminal.size.cols || wanted.rows !== terminal.size.rows) {
        this.applyResize(terminal, wanted)
      }
      const info = await this.info(terminal)
      return typeof by === 'string' ? { ...info, typed: terminal.typed.get(by) ?? 0 } : info
    })
  }

  /** Ends the terminal's process (if any) and starts it again: a fresh shell, or the same command. */
  async restart(terminalId: string, size?: Partial<TerminalSize>): Promise<TerminalInfo> {
    assertId(terminalId)
    return this.serialized(terminalId, async () => {
      const previous = this.terminals.get(terminalId)
      const wanted = normalizeSize(size ?? previous?.size)
      if (previous?.kind === 'task' && previous.command && previous.spawn) {
        const { sessionId, command, cwd, spawn } = previous
        this.dispose(previous, { notify: false })
        return this.info(this.spawnTask(sessionId, command, cwd, spawn, wanted, terminalId))
      }
      if (isTaskTerminalId(terminalId)) throw new Error('This terminal was closed')
      if (previous) this.dispose(previous, { notify: false })
      try {
        return this.info(await this.startShell(terminalId, wanted))
      } catch (error) {
        // The old shell is gone and no new one started: views drop its tab
        if (previous && !this.terminals.has(terminalId)) this.notifyList(previous.sessionId)
        throw error
      }
    })
  }

  /** Types into the process. With `part`, one that it got already is not typed again. */
  write(terminalId: string, data: string, part?: TypedPart): void {
    const maxWrite = this.options.limits?.maxWriteBytes
    if (maxWrite && typeof data === 'string' && data.length > maxWrite / 4 && Buffer.byteLength(data, 'utf8') > maxWrite) {
      throw new TerminalLimitError('input_too_large', INPUT_TOO_LARGE_MESSAGE)
    }
    const terminal = this.terminals.get(terminalId)
    if (!terminal || !terminal.running || typeof data !== 'string' || !data) return
    if (part && typeof part.by === 'string' && part.by.length <= 64 && Number.isSafeInteger(part.n)) {
      if (part.n <= (terminal.typed.get(part.by) ?? 0)) return
      terminal.typed.delete(part.by)
      if (terminal.typed.size >= VIEWS_REMEMBERED) terminal.typed.delete(terminal.typed.keys().next().value!)
      terminal.typed.set(part.by, part.n)
    }
    terminal.pty.write(data)
  }

  resize(terminalId: string, cols: number, rows: number): void {
    const terminal = this.terminals.get(terminalId)
    if (!terminal) return
    this.applyResize(terminal, normalizeSize({ cols, rows }))
  }

  /** Ends the terminal's process and forgets its output. */
  close(terminalId: string): void {
    this.cancelStarts(start => start === this.starting.get(terminalId))
    const terminal = this.terminals.get(terminalId)
    if (terminal) this.dispose(terminal)
  }

  /** Ends all of a session's terminals (the session was deleted). */
  closeSession(sessionId: string): void {
    this.cancelStarts(start => start.sessionId === sessionId)
    const own = [...this.terminals.values()].filter(t => t.sessionId === sessionId)
    for (const terminal of own) this.dispose(terminal, { notify: false })
    if (own.length > 0) this.notifyList(sessionId)
  }

  closeAll(): void {
    this.cancelStarts(() => true)
    for (const terminal of [...this.terminals.values()]) this.dispose(terminal, { notify: false })
  }

  /** Recent output as plain text, or null when there is no such terminal. */
  async getOutput(terminalId: string, options: { maxLines?: number } = {}): Promise<TerminalOutput | null> {
    const terminal = this.terminals.get(terminalId)
    if (!terminal) return null
    this.flush(terminal)
    const tail = await terminal.screen.tail(options.maxLines ?? DEFAULT_CONTEXT_LINES)
    return {
      terminalId: terminal.id,
      name: terminal.name,
      sessionId: terminal.sessionId,
      cwd: terminal.cwd,
      shell: terminal.shell,
      running: terminal.running,
      exitCode: terminal.exitCode,
      text: tail.text,
      lineCount: tail.lineCount,
      truncated: tail.truncated,
    }
  }

  // ---------------------------------------------------------------------------
  // Tasks: dev servers and other long-running commands (issue #30)
  // ---------------------------------------------------------------------------

  /** The session's running task for this command in this folder, if any (reuse instead of a second copy). */
  findRunningTask(sessionId: string, command: string, cwd: string): TerminalSummary | null {
    for (const terminal of this.terminals.values()) {
      if (terminal.sessionId === sessionId && terminal.kind === 'task' && terminal.running
        && terminal.command && sameDevServerCommand(terminal.command, command) && samePath(terminal.cwd, cwd)) {
        return this.summary(terminal)
      }
    }
    return null
  }

  /**
   * Starts `command` in a new terminal named "Nexgile: <command>". An exited terminal of the same
   * command in the same folder is replaced, so finished runs don't pile up.
   */
  startTask(sessionId: string, command: string, cwd: string, spawn: TaskSpawn, size?: Partial<TerminalSize>): TerminalSummary {
    assertId(sessionId)
    if (!command.trim()) throw new Error('A command is required')
    for (const terminal of [...this.terminals.values()]) {
      if (terminal.sessionId === sessionId && terminal.kind === 'task' && !terminal.running
        && terminal.command && sameDevServerCommand(terminal.command, command) && samePath(terminal.cwd, cwd)) {
        this.dispose(terminal, { notify: false })
      }
    }
    const maxTasks = this.options.limits?.maxTasksPerSession
    if (maxTasks) {
      const running = [...this.terminals.values()].filter(t => t.sessionId === sessionId && t.kind === 'task' && t.running).length
      if (running >= maxTasks) throw new TerminalLimitError('task_limit', taskLimitMessage(maxTasks))
    }
    this.assertRoomForTerminal()
    this.taskCounter += 1
    const id = `${sessionId}${TASK_ID_MARK}${this.taskCounter}`
    return this.summary(this.spawnTask(sessionId, command, cwd, spawn, normalizeSize(size), id))
  }

  /** Stops a terminal's process but keeps its tab and output. Resolves once it has exited (or after `timeoutMs`). */
  async stop(terminalId: string, timeoutMs = 3000): Promise<TerminalSummary | null> {
    const terminal = this.terminals.get(terminalId)
    if (!terminal) return null
    if (terminal.running) {
      terminal.stopping = true
      const exited = new Promise<void>(resolve => terminal.exitWaiters.push(resolve))
      this.killTree(terminal)
      try {
        terminal.pty.kill()
      } catch {
        // Already gone
      }
      const timedOut = await Promise.race([exited.then(() => false), delay(timeoutMs).then(() => true)])
      if (timedOut && terminal.running) {
        // Didn't stop on SIGHUP / SIGTERM: force it (on Windows kill() already terminates)
        try {
          terminal.pty.kill('SIGKILL')
        } catch {
          // Already gone
        }
        await Promise.race([exited, delay(1000)])
        if (terminal.running) this.markExited(terminal, -1)
      }
    }
    return this.terminals.has(terminalId) ? this.summary(terminal) : null
  }

  /**
   * Waits until a just-started process has had its say: it exited, it printed nothing for
   * `quietMs` after printing something, or `maxMs` passed.
   */
  async waitForOutputToSettle(terminalId: string, options: { maxMs?: number; quietMs?: number; pollMs?: number } = {}): Promise<void> {
    const maxMs = options.maxMs ?? 5000
    const quietMs = options.quietMs ?? 1000
    const pollMs = options.pollMs ?? 100
    const start = Date.now()
    for (;;) {
      const terminal = this.terminals.get(terminalId)
      if (!terminal || !terminal.running) return
      const now = Date.now()
      if (now - start >= maxMs) return
      if (terminal.lastOutputAt > 0 && now - terminal.lastOutputAt >= quietMs) return
      await delay(pollMs)
    }
  }

  // ---------------------------------------------------------------------------

  /** Runs `run` after the terminal's earlier open / restart calls have finished (or failed). */
  private serialized<T>(terminalId: string, run: () => Promise<T>): Promise<T> {
    this.pendingCalls.set(terminalId, (this.pendingCalls.get(terminalId) ?? 0) + 1)
    // Counted down before the caller hears the result, so it sees isStarting() false
    const result = (this.queues.get(terminalId) ?? Promise.resolve()).then(run).finally(() => {
      const left = (this.pendingCalls.get(terminalId) ?? 1) - 1
      if (left > 0) this.pendingCalls.set(terminalId, left)
      else this.pendingCalls.delete(terminalId)
    })
    const settled = result.then(() => undefined, () => undefined)
    this.queues.set(terminalId, settled)
    void settled.then(() => {
      if (this.queues.get(terminalId) === settled) this.queues.delete(terminalId)
    })
    return result
  }

  private cancelStarts(matches: (start: { sessionId: string; cancelled: boolean }) => boolean): void {
    for (const start of this.starting.values()) if (matches(start)) start.cancelled = true
  }

  /**
   * Makes room for one more terminal, or refuses it once the runner has `maxTerminals` (shells waiting
   * for their command count too). Tasks that have ended go first, the oldest before the others: the
   * agent's long commands leave one each, spread over its chats, and nobody could open a terminal any
   * more after sixteen of them. A shell that ended stays, as only a person closes it.
   */
  private assertRoomForTerminal(): void {
    const max = this.options.limits?.maxTerminals
    if (!max) return
    for (const terminal of [...this.terminals.values()]) {
      if (this.terminals.size + this.starting.size < max) return
      if (terminal.kind === 'task' && !terminal.running) this.dispose(terminal)
    }
    if (this.terminals.size + this.starting.size >= max) {
      throw new TerminalLimitError('terminal_limit', terminalLimitMessage(max))
    }
  }

  private async startShell(sessionId: string, size: TerminalSize): Promise<ManagedTerminal> {
    this.assertRoomForTerminal()
    const start = { sessionId, cancelled: false }
    this.starting.set(sessionId, start)
    try {
      const cwd = this.options.resolveCwd(sessionId)
      const baseEnv = this.options.env?.(sessionId) ?? buildShellEnv(process.env, { appVersion: this.options.appVersion, sessionId })
      const shell = this.options.resolveShell
        ? await this.options.resolveShell({ sessionId, cwd, env: { ...baseEnv } })
        : resolveShell()
      // Closed (or its session deleted) while the shell was being resolved: start nothing
      if (start.cancelled) throw new Error('This terminal was closed')
      const env = { ...baseEnv, ...shell.env }
      return this.launch({
        id: sessionId,
        sessionId,
        kind: 'shell',
        name: 'Terminal',
        command: null,
        spawn: null,
        sandboxed: shell.sandboxed ?? false,
        shell: shell.shell,
        file: shell.file,
        args: shell.args,
        env,
        cwd,
        size,
      })
    } finally {
      if (this.starting.get(sessionId) === start) this.starting.delete(sessionId)
    }
  }

  private spawnTask(sessionId: string, command: string, cwd: string, spawn: TaskSpawn, size: TerminalSize, id: string): ManagedTerminal {
    return this.launch({
      id,
      sessionId,
      kind: 'task',
      name: devServerName(command),
      command,
      spawn,
      sandboxed: spawn.sandboxed,
      file: spawn.file,
      args: spawn.args,
      env: spawn.env,
      cwd,
      size,
    })
  }

  private launch(spec: {
    id: string
    sessionId: string
    kind: TerminalKind
    name: string
    command: string | null
    spawn: TaskSpawn | null
    sandboxed: boolean
    shell?: string
    file: string
    args: string[]
    env: Record<string, string>
    cwd: string
    size: TerminalSize
  }): ManagedTerminal {
    const pty = this.options.spawn(spec.file, spec.args, {
      name: 'xterm-256color',
      cols: spec.size.cols,
      rows: spec.size.rows,
      cwd: spec.cwd,
      env: spec.env,
    })

    const terminal: ManagedTerminal = {
      id: spec.id,
      sessionId: spec.sessionId,
      kind: spec.kind,
      name: spec.name,
      command: spec.command,
      spawn: spec.spawn,
      sandboxed: spec.sandboxed,
      startedAt: (this.lastStartedAt = Math.max(Date.now(), this.lastStartedAt + 1)),
      pty,
      shell: spec.shell ?? spec.file,
      cwd: spec.cwd,
      screen: new TerminalScreen(spec.size),
      size: spec.size,
      typed: new Map(),
      running: true,
      stopping: false,
      exitCode: null,
      pending: '',
      flushTimer: null,
      lastOutputAt: 0,
      rate: { windowStart: 0, sent: 0, dropped: 0, timer: null },
      disposables: [],
      exitWaiters: [],
    }

    terminal.disposables.push(pty.onData((data) => {
      if (this.terminals.get(terminal.id) !== terminal) return
      terminal.screen.write(data)
      terminal.lastOutputAt = Date.now()
      if (!this.withinOutputRate(terminal, data)) return
      terminal.pending += data
      if (!terminal.flushTimer) {
        terminal.flushTimer = setTimeout(() => this.flush(terminal), this.options.flushIntervalMs ?? 8)
      }
    }))
    terminal.disposables.push(pty.onExit((end) => {
      if (this.terminals.get(terminal.id) !== terminal) return
      this.markExited(terminal, terminal.stopping ? STOPPED_EXIT_CODE : programExitCode(end))
    }))

    this.terminals.set(terminal.id, terminal)
    this.notifyList(terminal.sessionId)
    return terminal
  }

  /**
   * The output rate cap: true when `data` may go to views. Over the cap, the rest of the second's
   * output is dropped and one notice says how much, at the end of the second (or with the next
   * output after it).
   */
  private withinOutputRate(terminal: ManagedTerminal, data: string): boolean {
    const cap = this.options.limits?.outputBytesPerSecond
    if (!cap) return true
    const rate = terminal.rate
    const now = Date.now()
    if (now - rate.windowStart >= 1000) {
      this.reportDroppedOutput(terminal)
      rate.windowStart = now
      rate.sent = 0
    }
    const bytes = Buffer.byteLength(data, 'utf8')
    if (rate.dropped === 0 && rate.sent + bytes <= cap) {
      rate.sent += bytes
      return true
    }
    rate.dropped += bytes
    this.droppedOutputBytes += bytes
    rate.timer ??= setTimeout(() => this.reportDroppedOutput(terminal), Math.max(1, rate.windowStart + 1000 - now))
    return false
  }

  private reportDroppedOutput(terminal: ManagedTerminal): void {
    const rate = terminal.rate
    if (rate.timer) clearTimeout(rate.timer)
    rate.timer = null
    if (rate.dropped === 0) return
    const notice = droppedOutputNotice(rate.dropped)
    rate.dropped = 0
    // A new second starts with the notice
    rate.windowStart = Date.now()
    rate.sent = Buffer.byteLength(notice, 'utf8')
    if (this.terminals.get(terminal.id) !== terminal) return
    terminal.pending += notice
    this.flush(terminal)
  }

  private markExited(terminal: ManagedTerminal, exitCode: number): void {
    if (!terminal.running) return
    this.reportDroppedOutput(terminal)
    this.flush(terminal)
    terminal.running = false
    terminal.exitCode = exitCode
    for (const resolve of terminal.exitWaiters.splice(0)) resolve()
    this.events?.onExit(terminal.id, exitCode)
    this.notifyList(terminal.sessionId)
  }

  private notifyList(sessionId: string): void {
    this.events?.onListChanged?.(sessionId, this.list(sessionId))
  }

  private flush(terminal: ManagedTerminal): void {
    if (terminal.flushTimer) {
      clearTimeout(terminal.flushTimer)
      terminal.flushTimer = null
    }
    if (!terminal.pending) return
    const data = terminal.pending
    terminal.pending = ''
    this.events?.onData(terminal.id, data)
  }

  private applyResize(terminal: ManagedTerminal, size: TerminalSize): void {
    terminal.size = size
    terminal.screen.resize(size)
    if (!terminal.running) return
    try {
      terminal.pty.resize(size.cols, size.rows)
    } catch {
      // The process exited between the check and the resize
    }
  }

  private summary(terminal: ManagedTerminal): TerminalSummary {
    return {
      terminalId: terminal.id,
      sessionId: terminal.sessionId,
      kind: terminal.kind,
      name: terminal.name,
      command: terminal.command,
      cwd: terminal.cwd,
      running: terminal.running,
      exitCode: terminal.exitCode,
      pid: terminal.pty.pid ?? null,
      startedAt: terminal.startedAt,
      sandboxed: terminal.sandboxed,
    }
  }

  private async info(terminal: ManagedTerminal): Promise<TerminalInfo> {
    this.flush(terminal)
    return {
      terminalId: terminal.id,
      kind: terminal.kind,
      name: terminal.name,
      command: terminal.command,
      sessionId: terminal.sessionId,
      cwd: terminal.cwd,
      shell: terminal.shell,
      pid: terminal.pty.pid,
      startedAt: terminal.startedAt,
      running: terminal.running,
      exitCode: terminal.exitCode,
      buffer: await terminal.screen.serialize(),
    }
  }

  /** Ends what the terminal's process started too (see `killTree`), when the host says how. */
  private killTree(terminal: ManagedTerminal): void {
    const pid = terminal.pty.pid
    if (!this.options.killTree || !(pid > 0)) return
    try {
      this.options.killTree(pid)
    } catch {
      // Already gone
    }
  }

  private dispose(terminal: ManagedTerminal, options: { notify?: boolean } = {}): void {
    if (this.terminals.get(terminal.id) === terminal) this.terminals.delete(terminal.id)
    if (terminal.flushTimer) clearTimeout(terminal.flushTimer)
    terminal.flushTimer = null
    if (terminal.rate.timer) clearTimeout(terminal.rate.timer)
    terminal.rate.timer = null
    terminal.pending = ''
    for (const d of terminal.disposables) d.dispose()
    if (terminal.running) {
      terminal.running = false
      this.killTree(terminal)
      try {
        terminal.pty.kill()
      } catch {
        // Already gone
      }
    }
    for (const resolve of terminal.exitWaiters.splice(0)) resolve()
    terminal.screen.dispose()
    if (options.notify !== false) this.notifyList(terminal.sessionId)
  }
}

function normalizeSize(size?: Partial<TerminalSize>): TerminalSize {
  const cols = Number(size?.cols)
  const rows = Number(size?.rows)
  return {
    cols: Number.isFinite(cols) && cols >= 2 ? Math.min(1000, Math.floor(cols)) : DEFAULT_SIZE.cols,
    rows: Number.isFinite(rows) && rows >= 2 ? Math.min(1000, Math.floor(rows)) : DEFAULT_SIZE.rows,
  }
}

function assertId(id: string): void {
  if (typeof id !== 'string' || !id.trim()) throw new Error('A session id is required to open a terminal')
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/[\\/]+$/, '')
  return process.platform === 'win32' || process.platform === 'darwin'
    ? norm(a).toLowerCase() === norm(b).toLowerCase()
    : norm(a) === norm(b)
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
