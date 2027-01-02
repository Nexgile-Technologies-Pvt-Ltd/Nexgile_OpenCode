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
 * goes out in parts, one each interval, in order, and what is typed meanwhile after it.
 *
 * The connection may break while somebody types, for a second when the platform gets a new release (#2305). What was typed
 * in that second got lost, also out of the middle of a command whose end then arrived. So each part has a number, and one
 * that is not answered is kept: nothing goes out until the view shows the same process again and says which part came last
 * (`resume`); the parts after it go out again with their numbers, which the process never takes twice, and then what was
 * typed since. A runner of before counts nothing: there only what certainly never left is sent again.
 *
 * Plain TypeScript with timers passed in (tests use fakes).
 */
import { isConnectionLoss, isNeverSent } from '@/lib/file-error'

/** The web app's: at most 20 writes a second, well under the gateway's 50 with room for everything else */
export const WEB_TERMINAL_INPUT_INTERVAL_MS = 50

/** Parts that wait for their answer at one time; the next one waits for one of them. It is also the most that is sent again at once after a break. */
const UNANSWERED_MAX = 40
/** What is typed while the connection is gone is kept this long: nobody expects a command that they gave up to run minutes later. */
export const TYPED_KEPT_MS = 60_000

export interface TerminalInput {
  write(data: string): void
  /**
   * The same process is on the screen again after a break: what it did not get goes out now. `taken` is the number of the last part that it got from this view,
   * when it counts them. False when something that was typed is thrown away, because it is too old.
   */
  resume(taken?: number): boolean
  /** Another process is on the screen: what was typed was not for it. False when that was something. */
  forget(): boolean
  /** Sends what waits now (the view goes away; the process keeps running and gets it) */
  dispose(): void
}

interface Part {
  n: number
  data: string
  /** Its answer was a broken connection: it may have arrived, or it certainly never left. */
  broke?: 'unknown' | 'never-sent'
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
  /** Sends a part with its number; fails with a connection's error when that broke. */
  send: (data: string, n: number) => Promise<unknown> | void
  intervalMs: number
  maxBytes?: number
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}): TerminalInput {
  const { send, intervalMs } = options
  const maxBytes = intervalMs > 0 ? options.maxBytes ?? 64 * 1024 : Number.POSITIVE_INFINITY
  const now = options.now ?? (() => Date.now())
  const setTimer = options.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let pending = ''
  let lastSentAt = Number.NEGATIVE_INFINITY
  let timer: unknown = null
  let disposed = false
  let count = 0
  /** The parts without an answer, in order */
  let unanswered: Part[] = []
  /** Since when the connection is gone; nothing goes out until the view says that it shows the process again */
  let heldSince: number | null = null

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }
  const plan = () => {
    if (pending && timer === null && heldSince === null && unanswered.length < UNANSWERED_MAX) timer = setTimer(nextPart, Math.max(0, lastSentAt + intervalMs - now()))
  }

  const goOut = (part: Part) => {
    const answer = send(part.data, part.n)
    if (!answer) return
    unanswered.push(part)
    const answered = () => {
      unanswered = unanswered.filter(one => one !== part)
      if (!disposed) plan()
    }
    answer.then(answered, (error: unknown) => {
      if (!isConnectionLoss(error)) return answered()
      part.broke = isNeverSent(error) ? 'never-sent' : 'unknown'
      heldSince ??= now()
      stopTimer()
    })
  }

  function nextPart() {
    stopTimer()
    if (!pending) return
    const data = firstPart(pending, maxBytes)
    pending = pending.slice(data.length)
    lastSentAt = now()
    goOut({ n: ++count, data })
    plan()
  }

  return {
    write(data: string) {
      if (disposed || !data) return
      pending += data
      if (heldSince !== null || timer !== null || unanswered.length >= UNANSWERED_MAX) return
      if (lastSentAt + intervalMs <= now()) nextPart()
      else plan()
    },
    resume(taken) {
      if (heldSince === null) return true
      if (now() - heldSince > TYPED_KEPT_MS) return this.forget()
      heldSince = null
      const broken = unanswered.filter(part => part.broke)
      unanswered = unanswered.filter(part => !part.broke)
      for (const { n, data, broke } of broken) if (taken === undefined ? broke === 'never-sent' : n > taken) goOut({ n, data })
      lastSentAt = now()
      plan()
      return true
    },
    forget() {
      const isNothing = pending === '' && !unanswered.some(part => part.broke)
      pending = ''
      unanswered = unanswered.filter(part => !part.broke)
      heldSince = null
      stopTimer()
      return isNothing
    },
    dispose() {
      if (disposed) return
      while (pending && heldSince === null) nextPart()
      stopTimer()
      disposed = true
    },
  }
}
