/**
 * A terminal's input on its way to its process. In the web app every `terminal:write` is a message to the workspace's
 * gateway, which closes a connection that sends more than 50 a second for long (PLT-08: 50 a second, a burst of 200,
 * then close 4105). xterm hands over each key on its own, so fast typing, key repeat or a test that types a long
 * line would get there. Here a key goes out at once when nothing went out in the last `intervalMs`; keys that come
 * sooner wait and go together at the end of that time, so the terminal sends at most 1000 / `intervalMs` writes a
 * second and a single key still reaches the shell without delay.
 *
 * With `intervalMs` 0 (the desktop, whose main process has no such limit) every key goes out as it comes.
 * Writes stay within `maxBytes` (the runner refuses a larger write, and nothing of it reaches the shell): a larger paste
 * goes out in parts, one each interval, in order, and what is typed meanwhile after it. Plain TypeScript with timers
 * passed in (tests use fakes).
 */

/** The web app's: at most 20 writes a second, well under the gateway's 50 with room for everything else */
export const WEB_TERMINAL_INPUT_INTERVAL_MS = 50

export interface TerminalInput {
  write(data: string): void
  /** Sends what waits now (the view goes away; the process keeps running and gets it) */
  dispose(): void
}

const encoder = new TextEncoder()
/** UTF-8 bytes of `text`, counted only when they could matter (each UTF-16 unit is at most 3 bytes) */
function bytesOf(text: string, limit: number): number {
  return text.length * 3 <= limit ? text.length : encoder.encode(text).length
}

/** The start of `text` that fits into `maxBytes`, never half of a character that takes two UTF-16 units. */
function firstPart(text: string, maxBytes: number): string {
  let end = Math.min(text.length, maxBytes)
  for (let bytes = bytesOf(text.slice(0, end), maxBytes); bytes > maxBytes; bytes = bytesOf(text.slice(0, end), maxBytes)) {
    end = Math.max(1, Math.min(end - 1, Math.floor((end * maxBytes) / bytes)))
  }
  const last = text.charCodeAt(end - 1)
  if (end < text.length && last >= 0xd800 && last <= 0xdbff) end = end > 1 ? end - 1 : 2
  return text.slice(0, end)
}

export function createTerminalInput(options: {
  send: (data: string) => void
  intervalMs: number
  maxBytes?: number
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}): TerminalInput {
  const { send, intervalMs } = options
  const maxBytes = options.maxBytes ?? 64 * 1024
  const now = options.now ?? (() => Date.now())
  const setTimer = options.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let pending = ''
  let lastSentAt = Number.NEGATIVE_INFINITY
  let timer: unknown = null
  let disposed = false

  const nextPart = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
    if (!pending) return
    const data = firstPart(pending, maxBytes)
    pending = pending.slice(data.length)
    lastSentAt = now()
    send(data)
    if (pending) timer = setTimer(nextPart, intervalMs)
  }

  return {
    write(data: string) {
      if (disposed || !data) return
      if (intervalMs <= 0) {
        send(data)
        return
      }
      pending += data
      const wait = lastSentAt + intervalMs - now()
      if (timer === null && wait <= 0) nextPart()
      else timer ??= setTimer(nextPart, Math.max(0, wait))
    },
    dispose() {
      if (disposed) return
      while (pending) nextPart()
      if (timer !== null) clearTimer(timer)
      timer = null
      disposed = true
    },
  }
}
