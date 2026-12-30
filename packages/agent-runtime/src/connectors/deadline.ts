/**
 * The time of one call, and its cancel: one signal for both, and afterwards the way to tell which of them it was. Whoever asks may have less time
 * than the call: when their signal ends by its time (`AbortSignal.timeout`), nobody has canceled anything.
 */
import type { ToolOutcome } from '../contracts/index.ts'

class OverError extends Error {
  constructor(readonly code: 'timeout' | 'canceled') {
    super(code)
    this.name = 'OverError'
  }
}

/** Whether a signal has ended because its time was over, and not because somebody ended it. */
export const isTime = (reason: unknown): boolean => (reason as { name?: unknown } | null | undefined)?.name === 'TimeoutError'

/** What stands in the message of a call whose turn did not come. */
export const inWords = (ms: number): string => (ms >= 1000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms)} milliseconds`)

/** While our own store holds a call up, nothing is left to wait for, and still the time is not over. */
export const AGAIN_MS = 100

export class Deadline {
  private readonly controller = new AbortController()
  private readonly begun = performance.now()
  private timer: ReturnType<typeof setTimeout>
  private wasOuterTime = false
  private readonly cancel = () => {
    this.wasOuterTime = isTime(this.outer?.reason)
    this.controller.abort(new OverError(this.wasOuterTime ? 'timeout' : 'canceled'))
  }
  /** Aborted when the time is over or the call is canceled. */
  readonly signal = this.controller.signal

  constructor(
    private readonly timeoutMs: number,
    private readonly outer?: AbortSignal,
    /** `ToolCall.heldMs`: for so much longer the call may last. */
    private readonly heldMs: () => number = () => 0,
  ) {
    this.timer = setTimeout(this.look, timeoutMs)
    if (outer?.aborted) this.cancel()
    outer?.addEventListener('abort', this.cancel, { once: true })
  }

  private get leftMs(): number {
    return this.begun + this.timeoutMs + this.heldMs() - performance.now()
  }

  private readonly look = (): void => {
    const { leftMs } = this
    // a timer can be a little early
    if (leftMs > 1) this.timer = setTimeout(this.look, Math.max(leftMs, AGAIN_MS))
    else this.controller.abort(new OverError('timeout'))
  }

  /**
   * How long the call may stand in the line of a busy system. A call leaves only while half of its time is left: one that is sent in its last
   * second is work for the system, and nobody waits for the answer.
   */
  get mayWaitMs(): number {
    return Math.max(0, this.leftMs - this.timeoutMs / 2)
  }

  /** Ends the watch, never the call. */
  done(): void {
    clearTimeout(this.timer)
    this.outer?.removeEventListener('abort', this.cancel)
  }

  /** What an error that was thrown because this deadline ended means, or null for any other error. `wasAsked`: a write has only asked something so far. */
  outcomeOf(error: unknown, system: string, { hasLeft, wasAsked = false, call }: { hasLeft: boolean; wasAsked?: boolean; call: 'read' | 'write' }): ToolOutcome | null {
    if (!(error instanceof OverError)) return null
    // a read that is canceled is always "not known": nothing depends on whether it left
    if (error.code === 'canceled') return { kind: hasLeft || call === 'read' ? 'not_known' : 'not_sent', code: 'canceled', message: `The ${call} was canceled${hasLeft && call === 'write' ? ' after it had been sent' : ''}.` }
    const time = this.wasOuterTime ? 'in time' : `within ${inWords(this.timeoutMs)}`
    if (!hasLeft && wasAsked) return { kind: 'not_sent', code: 'timeout', message: `${system} did not answer ${time}. Nothing was changed before that.` }
    if (!hasLeft) return { kind: 'not_sent', code: 'timeout', message: `${system} was not called: the way to it, with its settings and its sign-in, was not open ${time}.` }
    return { kind: 'not_known', code: 'timeout', message: `${system} did not answer ${time}.` }
  }

  /** Waits, unless the deadline ends before. */
  pause(ms: number): Promise<void> {
    return paused(ms, this.signal)
  }

  /** The result of work that knows no signal of its own. */
  within<T>(work: Promise<T>): Promise<T> {
    return within(work, this.signal)
  }
}

/** Waits, unless the signal comes before. */
export async function paused(ms: number, signal: AbortSignal): Promise<void> {
  let timer: ReturnType<typeof setTimeout>
  await within(new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) }), signal).finally(() => clearTimeout(timer))
}

/** The result of work that knows no signal of its own, or the reason of the signal when that comes first. */
export async function within<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const over = Promise.withResolvers<never>()
  const stop = () => over.reject(signal.reason as Error)
  if (signal.aborted) stop()
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([over.promise, work])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
