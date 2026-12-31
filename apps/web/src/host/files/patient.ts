/**
 * Asking until there is an answer (SHW-8). What passes by itself, a line that is gone, a server that starts again, too many requests, is
 * waited for, a little longer each time, and at once when the browser has a network again or the computer wakes up. A request that was on
 * its way when that happened is not waited for: a connection of before would only end after minutes.
 */
import { isConnectionLoss } from '@/lib/file-error'
import { codeOf, retryAfterOf, statusOf } from '../../shell/errors'

const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 30_000
/** An error of the server itself may be about this one question: it is not asked for ever. */
const SERVER_ERRORS = 12
/** The clock is looked at this often; when much more than that has gone by, the computer slept. */
const LOOK_MS = 5_000
const SLEPT_MS = 20_000

/** Whether an error of the platform passes by itself. */
export function passes(error: unknown): boolean {
  const code = codeOf(error)
  if (code === 'network' || code === 'timeout' || code === 'unavailable' || code === 'internal' || code === 'rate_limited' || code === 'unauthenticated') return true
  return (statusOf(error) ?? 0) >= 500
}

/** Whether the line itself is gone, as the person is told; not that somebody asks for patience. */
const isLineGone = (error: unknown): boolean => isConnectionLoss(error) || (passes(error) && codeOf(error) !== 'rate_limited' && codeOf(error) !== 'unauthenticated')

/** Says when it is worth to ask again at once: there is a network again, or the computer woke up (then with the moment it fell asleep). */
export function onBackAgain(tell: (sleptSince?: number) => void): () => void {
  let looked = Date.now()
  const timer = setInterval(() => {
    const now = Date.now()
    if (now - looked > SLEPT_MS) tell(looked)
    looked = now
  }, LOOK_MS)
  const events = typeof window === 'undefined' ? null : window
  const online = () => tell()
  events?.addEventListener('online', online)
  return () => {
    clearInterval(timer)
    events?.removeEventListener('online', online)
  }
}

export interface PatientDeps {
  signal: AbortSignal
  /** Before each question: while the person pauses, it does not end. */
  before?: () => Promise<void>
  /** The line is gone since `at`, or there again (null). */
  onLine?: (goneSince: number | null) => void
  /** Too many at once: it is asked again at this time. */
  onBusy?: (until: number | null) => void
  now?: () => number
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  random?: () => number
}

export interface Patient {
  ask<T>(question: (signal?: AbortSignal) => Promise<T>, passing?: (error: unknown) => boolean): Promise<T>
  /** Ends what is on its way and every wait, and asks again; with the moment since when nothing got through. */
  again(goneSince?: number): void
}

export function sleepUntil(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}

export function createPatient({ signal, before, onLine, onBusy, now = Date.now, sleep = sleepUntil, random = Math.random }: PatientDeps): Patient {
  let round = new AbortController()
  let goneSince: number | null = null
  const gone = (is: boolean, since = now()) => {
    if (is === (goneSince !== null)) return
    goneSince = is ? since : null
    onLine?.(goneSince)
  }
  return {
    async ask(question, passing = passes) {
      let tries = 0
      let serverErrors = 0
      for (;;) {
        signal.throwIfAborted()
        await before?.()
        const asked = round.signal
        const until = AbortSignal.any([signal, asked])
        try {
          const answer = await question(until)
          gone(false)
          return answer
        } catch (error) {
          signal.throwIfAborted()
          if (asked.aborted) continue
          if (!passing(error) || (codeOf(error) === 'internal' && ++serverErrors > SERVER_ERRORS)) throw error
          if (isLineGone(error)) gone(true)
          const isBusy = codeOf(error) === 'rate_limited'
          const wait = isBusy ? Math.max(FIRST_WAIT_MS, retryAfterOf(error) * 1000) : Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** tries++) * (0.75 + random() * 0.5)
          if (isBusy) onBusy?.(now() + wait)
          await sleep(wait, until).catch(() => undefined)
          if (isBusy) onBusy?.(null)
        }
      }
    },
    again(since) {
      if (since !== undefined) gone(true, since)
      const before = round
      round = new AbortController()
      before.abort(new DOMException('Asked again', 'AbortError'))
    },
  }
}
