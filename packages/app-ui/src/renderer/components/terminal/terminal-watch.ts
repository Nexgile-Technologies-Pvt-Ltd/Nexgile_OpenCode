/**
 * A terminal a workspace viewer reads (WEB-08, D11). RUN-07 lets a viewer list a session's terminals and read their
 * recent output (`terminal:getOutput`), but not open, type into, resize or restart them, and sends the live output
 * (`terminal:data`) only to the clients that opened the terminal. So the panel reads the output again every second
 * while it shows, and draws it afresh when the text changed. Nothing is ever sent to the terminal.
 *
 * - Each read waits for the one before (a slow link reads less often, never twice at once).
 * - `null` (no such terminal: nobody opened the session's shell yet, or it was closed) clears the screen and says so.
 * - A failed read (the connection is down, the role changed) is told and the next read comes as usual.
 *
 * Plain TypeScript with the screen as an interface and the timers passed in (tests use fakes).
 */
import type { TerminalOutput } from '../../../shared/types'

/** How often the output is read again while the panel shows (ms). */
export const TERMINAL_WATCH_INTERVAL_MS = 1_000

/** The most lines one read asks for (the panel's scrollback keeps 5,000; a viewer reads the recent part). */
export const TERMINAL_WATCH_MAX_LINES = 1_000

export interface TerminalWatchApi {
  getOutput(terminalId: string, options?: { maxLines?: number }): Promise<TerminalOutput | null>
}

/** What the panel shows about the terminal read. */
export type TerminalWatchState =
  | { open: false }
  | { open: true; running: boolean; exitCode: number | null; cwd: string; shell: string }

export interface TerminalWatchOptions {
  api: TerminalWatchApi
  terminalId: string
  screen: { reset(): void; write(data: string): void }
  /** The terminal's state, each time it changes. */
  onState(state: TerminalWatchState): void
  /** A read that failed; the next one comes as usual. */
  onFailed?(error: unknown): void
  intervalMs?: number
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (handle: unknown) => void
}

export interface TerminalWatch {
  /**
   * Draws the text that shows once more, after the panel changed its width: xterm leaves the last line to the shell, which
   * draws it again for the one who opened the terminal, and here it stayed cut off.
   */
  redraw(): void
  dispose(): void
}

/** The output's text as a terminal draws it: each line starts at the left edge. */
export function screenText(text: string): string {
  return text.replace(/\r?\n/g, '\r\n')
}

export function watchTerminalOutput(options: TerminalWatchOptions): TerminalWatch {
  const after = options.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const cancel = options.clearTimeout ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  const interval = options.intervalMs ?? TERMINAL_WATCH_INTERVAL_MS
  let disposed = false
  let timer: unknown = null
  let shownText: string | null = null
  let lastState = ''

  const tell = (state: TerminalWatchState) => {
    const key = JSON.stringify(state)
    if (key === lastState) return
    lastState = key
    options.onState(state)
  }

  const draw = (text: string) => {
    options.screen.reset()
    if (text) options.screen.write(screenText(text))
    shownText = text
  }

  const read = async () => {
    timer = null
    try {
      const output = await options.api.getOutput(options.terminalId, { maxLines: TERMINAL_WATCH_MAX_LINES })
      if (disposed) return
      if (!output) {
        if (shownText !== null) options.screen.reset()
        shownText = null
        tell({ open: false })
      } else {
        if (output.text !== shownText) draw(output.text)
        tell({ open: true, running: output.running, exitCode: output.exitCode, cwd: output.cwd, shell: output.shell })
      }
    } catch (error) {
      if (disposed) return
      options.onFailed?.(error)
    }
    if (!disposed) timer = after(() => void read(), interval)
  }

  void read()
  return {
    redraw() {
      if (!disposed && shownText) draw(shownText)
    },
    dispose() {
      disposed = true
      if (timer !== null) cancel(timer)
      timer = null
    },
  }
}
