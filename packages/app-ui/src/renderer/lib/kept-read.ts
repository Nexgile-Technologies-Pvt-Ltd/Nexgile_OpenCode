/**
 * Something the server holds and a screen keeps current: the workspace's projects, scheduled tasks, creations (#1224).
 *
 * A read that got no answer, because the connection dropped or the time ran out, says nothing about what the server
 * holds. What is shown stays, the read is tried again, and at once when the connection is back. Only an answer changes
 * the screen: what was read, or the server's refusal.
 *
 * After a connection that was away for so long that the server no longer had the events of that time (`isStale`), what
 * others changed was not told: it is read again too.
 */
import { isConnectionLoss } from './file-error'
import { ipcErrorMessage } from './ipc-error'

/** How long to wait before each further try; the last one repeats. */
export const KEPT_READ_WAITS_MS = [2_000, 5_000, 15_000, 30_000]

export interface KeptReadOptions {
  /** Reads, and shows what it read. `isCurrent` turns false once a later read began or the screen went: show nothing then. */
  read: (isCurrent: () => boolean) => Promise<void>
  /** Nothing can be shown: the server refused the read, or no read of this one has worked yet and another try follows. */
  onNothing: (error: unknown, willRetry: boolean) => void
  /** `window.electronAPI.onReconnected`; without it a failed read waits for its next try. */
  onReconnected?: (callback: (isStale: boolean) => void) => () => void
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (id: unknown) => void
}

export interface KeptRead {
  refresh: () => Promise<void>
  stop: () => void
}

/** Whether a call failed without an answer of the server (`packages/server-core/src/transport/client.ts`). */
export function gotNoAnswer(error: unknown): boolean {
  return isConnectionLoss(error) || /^Request timeout: /.test(ipcErrorMessage(error))
}

export function keepRead(options: KeptReadOptions): KeptRead {
  const later = options.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const cancel = options.clearTimeout ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>))
  let newest = 0
  let tries = 0
  let timer: unknown = null
  let stopped = false
  let shown = false
  /** The newest read has no answer yet, or got none */
  let open = false

  const refresh = async (): Promise<void> => {
    if (stopped) return
    if (timer !== null) cancel(timer)
    timer = null
    const mine = ++newest
    const isCurrent = () => !stopped && mine === newest
    open = true
    try {
      await options.read(isCurrent)
      if (!isCurrent()) return
      open = false
      shown = true
      tries = 0
    } catch (error) {
      if (!isCurrent()) return
      const willRetry = gotNoAnswer(error)
      if (!willRetry) {
        open = false
        shown = false
        tries = 0
      } else {
        const wait = KEPT_READ_WAITS_MS[Math.min(tries++, KEPT_READ_WAITS_MS.length - 1)]!
        timer = later(() => { timer = null; void refresh() }, wait)
      }
      if (!shown) options.onNothing(error, willRetry)
    }
  }

  const offReconnected = options.onReconnected?.((isStale) => {
    if (isStale || open) void refresh()
  })

  return {
    refresh,
    stop: () => {
      stopped = true
      if (timer !== null) cancel(timer)
      timer = null
      offReconnected?.()
    },
  }
}
