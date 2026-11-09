/**
 * Session terminals: one PTY per session, running the user's shell in the session's folder.
 *
 * The manager outlives the views: closing the terminal panel, switching sessions or opening the
 * session in another window leaves the shell running; a view that opens later gets the screen so
 * far (`TerminalInfo.buffer`) and then the live output. The PTY ends when the user restarts or
 * closes the terminal, when the session is deleted, or when the app quits.
 */

import type { TerminalInfo, TerminalOutput, TerminalSize } from '@nexgile/shared/protocol'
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
  onData(sessionId: string, data: string): void
  onExit(sessionId: string, exitCode: number): void
}

export interface TerminalManagerOptions {
  spawn: SpawnPty
  /** Folder a session's shell starts in */
  resolveCwd: (sessionId: string) => string
  resolveShell?: () => ShellCommand
  env?: () => Record<string, string>
  appVersion?: string
  /** Output is sent to views in batches at most this often (ms) */
  flushIntervalMs?: number
}

interface SessionTerminal {
  sessionId: string
  pty: PtyProcess
  shell: string
  cwd: string
  screen: TerminalScreen
  size: TerminalSize
  running: boolean
  exitCode: number | null
  pending: string
  flushTimer: ReturnType<typeof setTimeout> | null
  disposables: Array<{ dispose(): void }>
}

const DEFAULT_SIZE: TerminalSize = { cols: 80, rows: 24 }

export class TerminalManager {
  private readonly terminals = new Map<string, SessionTerminal>()
  private events: TerminalManagerEvents | null = null

  constructor(private readonly options: TerminalManagerOptions) {}

  setEvents(events: TerminalManagerEvents | null): void {
    this.events = events
  }

  has(sessionId: string): boolean {
    return this.terminals.has(sessionId)
  }

  /** Session ids with a terminal (running or exited) */
  list(): string[] {
    return [...this.terminals.keys()]
  }

  /** The session's terminal, started if it has none; resized to the view's size. */
  async open(sessionId: string, size?: Partial<TerminalSize>): Promise<TerminalInfo> {
    assertSessionId(sessionId)
    const wanted = normalizeSize(size)
    let terminal = this.terminals.get(sessionId)
    if (!terminal) {
      terminal = this.start(sessionId, wanted)
    } else if (wanted.cols !== terminal.size.cols || wanted.rows !== terminal.size.rows) {
      this.applyResize(terminal, wanted)
    }
    return this.info(terminal)
  }

  /** Ends the session's shell (if any) and starts a fresh one in the same folder. */
  async restart(sessionId: string, size?: Partial<TerminalSize>): Promise<TerminalInfo> {
    assertSessionId(sessionId)
    const previous = this.terminals.get(sessionId)
    const wanted = normalizeSize(size ?? previous?.size)
    if (previous) this.dispose(previous)
    return this.info(this.start(sessionId, wanted))
  }

  write(sessionId: string, data: string): void {
    const terminal = this.terminals.get(sessionId)
    if (!terminal || !terminal.running || typeof data !== 'string' || !data) return
    terminal.pty.write(data)
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const terminal = this.terminals.get(sessionId)
    if (!terminal) return
    this.applyResize(terminal, normalizeSize({ cols, rows }))
  }

  /** Ends the session's shell and forgets its output. */
  close(sessionId: string): void {
    const terminal = this.terminals.get(sessionId)
    if (terminal) this.dispose(terminal)
  }

  closeAll(): void {
    for (const terminal of [...this.terminals.values()]) this.dispose(terminal)
  }

  /** Recent output as plain text, or null when the session has no terminal. */
  async getOutput(sessionId: string, options: { maxLines?: number } = {}): Promise<TerminalOutput | null> {
    const terminal = this.terminals.get(sessionId)
    if (!terminal) return null
    this.flush(terminal)
    const tail = await terminal.screen.tail(options.maxLines ?? DEFAULT_CONTEXT_LINES)
    return {
      sessionId,
      cwd: terminal.cwd,
      shell: terminal.shell,
      running: terminal.running,
      exitCode: terminal.exitCode,
      text: tail.text,
      lineCount: tail.lineCount,
      truncated: tail.truncated,
    }
  }

  private start(sessionId: string, size: TerminalSize): SessionTerminal {
    const shell = (this.options.resolveShell ?? resolveShell)()
    const cwd = this.options.resolveCwd(sessionId)
    const env = this.options.env?.() ?? buildShellEnv(process.env, { appVersion: this.options.appVersion, sessionId })
    const pty = this.options.spawn(shell.file, shell.args, {
      name: 'xterm-256color',
      cols: size.cols,
      rows: size.rows,
      cwd,
      env,
    })

    const terminal: SessionTerminal = {
      sessionId,
      pty,
      shell: shell.file,
      cwd,
      screen: new TerminalScreen(size),
      size,
      running: true,
      exitCode: null,
      pending: '',
      flushTimer: null,
      disposables: [],
    }

    terminal.disposables.push(pty.onData((data) => {
      if (this.terminals.get(sessionId) !== terminal) return
      terminal.screen.write(data)
      terminal.pending += data
      if (!terminal.flushTimer) {
        terminal.flushTimer = setTimeout(() => this.flush(terminal), this.options.flushIntervalMs ?? 8)
      }
    }))
    terminal.disposables.push(pty.onExit(({ exitCode }) => {
      if (this.terminals.get(sessionId) !== terminal) return
      this.flush(terminal)
      terminal.running = false
      terminal.exitCode = exitCode
      this.events?.onExit(sessionId, exitCode)
    }))

    this.terminals.set(sessionId, terminal)
    return terminal
  }

  private flush(terminal: SessionTerminal): void {
    if (terminal.flushTimer) {
      clearTimeout(terminal.flushTimer)
      terminal.flushTimer = null
    }
    if (!terminal.pending) return
    const data = terminal.pending
    terminal.pending = ''
    this.events?.onData(terminal.sessionId, data)
  }

  private applyResize(terminal: SessionTerminal, size: TerminalSize): void {
    terminal.size = size
    terminal.screen.resize(size)
    if (!terminal.running) return
    try {
      terminal.pty.resize(size.cols, size.rows)
    } catch {
      // The shell exited between the check and the resize
    }
  }

  private async info(terminal: SessionTerminal): Promise<TerminalInfo> {
    this.flush(terminal)
    return {
      sessionId: terminal.sessionId,
      cwd: terminal.cwd,
      shell: terminal.shell,
      pid: terminal.pty.pid,
      running: terminal.running,
      exitCode: terminal.exitCode,
      buffer: await terminal.screen.serialize(),
    }
  }

  private dispose(terminal: SessionTerminal): void {
    if (this.terminals.get(terminal.sessionId) === terminal) this.terminals.delete(terminal.sessionId)
    if (terminal.flushTimer) clearTimeout(terminal.flushTimer)
    terminal.flushTimer = null
    terminal.pending = ''
    for (const d of terminal.disposables) d.dispose()
    if (terminal.running) {
      terminal.running = false
      try {
        terminal.pty.kill()
      } catch {
        // Already gone
      }
    }
    terminal.screen.dispose()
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

function assertSessionId(sessionId: string): void {
  if (typeof sessionId !== 'string' || !sessionId.trim()) throw new Error('A session id is required to open a terminal')
}
