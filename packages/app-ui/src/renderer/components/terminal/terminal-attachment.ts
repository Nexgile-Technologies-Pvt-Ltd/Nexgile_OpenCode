/**
 * One terminal view's tie to its process (TerminalPanel): open (or reattach to) the terminal, show the copy of its
 * screen the answer carries (`buffer`), then write its output as it comes. Output that arrives while an open is on its
 * way is already in that copy, so it is dropped until the answer is shown.
 *
 * After a reconnect (WEB-05: the web app's connection to the workspace's runner dropped and came back) output sent
 * meanwhile never arrived: the terminal is opened again and its screen replaced with the runner's copy, so nothing is
 * lost or shown twice (WEB-08). Only the latest open counts: an answer to an older one is dropped. A reopen lost with
 * its connection (the connection dropped again before the answer) changes nothing on screen: the page says it is
 * reconnecting, and the next reconnect opens the terminal again.
 *
 * The cloud runner sends a terminal at most 1 MB of output a second (RUN-07) and puts a notice in place of the rest
 * ("[… of output not shown: …]"). Once the output has paused after such a notice, the terminal is opened again the
 * same way, so a burst such as `seq 1 200000` ends on screen with its last lines and the prompt. A stream that never
 * pauses keeps the notice: opening again each second would only add to the load.
 *
 * Each reopen is a `terminal_reattach` breadcrumb with its reason (no output).
 *
 * Plain TypeScript with the screen as an interface (xterm in the panel, a recorder in tests).
 */
import type { TerminalInfo } from '../../../shared/types'
import { workspaceBreadcrumb } from '../../../shared/workspace-breadcrumbs'

/**
 * The notice the runner sends in place of output over its rate cap (`droppedOutputNotice` in server-core's terminal
 * manager; the test checks this against it).
 */
export const DROPPED_OUTPUT_NOTICE = /\[\d+(?:\.\d+)? (?:KB|MB) of output not shown: /

/** How long the output must pause after a dropped-output notice before the terminal is opened again (ms). */
export const REOPEN_AFTER_DROP_QUIET_MS = 250

/** The terminal methods of the client API this uses (`window.electronAPI.terminal`). */
export interface TerminalAttachmentApi {
  open(terminalId: string, size: { cols: number; rows: number }): Promise<TerminalInfo>
  restart(terminalId: string, size: { cols: number; rows: number }): Promise<TerminalInfo>
  onData(callback: (terminalId: string, data: string) => void): () => void
  onExit(callback: (terminalId: string, exitCode: number | null) => void): () => void
}

/** What the view draws on. */
export interface TerminalScreen {
  reset(): void
  write(data: string): void
  size(): { cols: number; rows: number }
}

export interface TerminalAttachmentEvents {
  /** The terminal's screen so far is shown. `again`: after a reconnect (keep the keyboard where it is). */
  attached(info: TerminalInfo, how: { again: boolean }): void
  failed(error: unknown): void
  exited(exitCode: number | null): void
}

export interface TerminalAttachment {
  /** The screen shows the terminal and its output is being written. */
  readonly attached: boolean
  /** Restart the terminal's process (Restart, or Enter after it ended). */
  restart(): void
  dispose(): void
}

/** The client's answer to a call whose connection closed before its answer came (`WsRpcClient`). */
function isConnectionLost(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('Connection lost')
}

export function attachTerminal(options: {
  api: TerminalAttachmentApi
  terminalId: string
  screen: TerminalScreen
  events: TerminalAttachmentEvents
  /** `window.electronAPI.onReconnected`; without it the view never reattaches by itself. */
  onReconnected?: (callback: () => void) => () => void
  /** Timers (tests pass fakes) */
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}): TerminalAttachment {
  const { api, terminalId, screen, events } = options
  const setTimer = options.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let disposed = false
  let attached = false
  let latest = 0
  /** Set from a dropped-output notice until the reopen it asks for; reset by each later output */
  let reopenTimer: unknown = null

  const cancelReopen = () => {
    if (reopenTimer !== null) clearTimer(reopenTimer)
    reopenTimer = null
  }

  const show = (request: () => Promise<TerminalInfo>, again: boolean) => {
    const mine = ++latest
    attached = false
    cancelReopen()
    request().then(
      (info) => {
        if (disposed || mine !== latest) return
        screen.reset()
        if (info.buffer) screen.write(info.buffer)
        attached = true
        events.attached(info, { again })
      },
      (error: unknown) => {
        if (disposed || mine !== latest) return
        if (again && isConnectionLost(error)) return
        events.failed(error)
      },
    )
  }

  const reopen = (reason: 'reconnect' | 'dropped-output') => {
    if (disposed) return
    workspaceBreadcrumb({ message: 'terminal_reattach', data: { reason } })
    show(() => api.open(terminalId, screen.size()), true)
  }

  const offData = api.onData((id, data) => {
    if (id !== terminalId || !attached) return
    screen.write(data)
    // A notice starts the wait, any later output restarts it (the output has not paused yet)
    if (reopenTimer === null && !DROPPED_OUTPUT_NOTICE.test(data)) return
    cancelReopen()
    reopenTimer = setTimer(() => {
      reopenTimer = null
      reopen('dropped-output')
    }, REOPEN_AFTER_DROP_QUIET_MS)
  })
  const offExit = api.onExit((id, exitCode) => {
    if (id !== terminalId || !attached) return
    events.exited(exitCode)
  })
  const offReconnected = options.onReconnected?.(() => reopen('reconnect')) ?? (() => {})

  show(() => api.open(terminalId, screen.size()), false)

  return {
    get attached() {
      return attached
    },
    restart() {
      if (!disposed) show(() => api.restart(terminalId, screen.size()), false)
    },
    dispose() {
      disposed = true
      attached = false
      cancelReopen()
      offData()
      offExit()
      offReconnected()
    },
  }
}
