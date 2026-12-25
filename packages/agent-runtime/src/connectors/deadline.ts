/** The time of one call, and its cancel: one signal for both, and afterwards the way to tell which of them it was. */
import type { ToolOutcome } from '../contracts/index.ts'

class OverError extends Error {
  constructor(readonly code: 'timeout' | 'canceled') {
    super(code)
    this.name = 'OverError'
  }
}

export class Deadline {
  private readonly controller = new AbortController()
  private readonly timer: ReturnType<typeof setTimeout>
  private readonly cancel = () => this.controller.abort(new OverError('canceled'))
  /** Aborted when the time is over or the call is canceled. */
  readonly signal = this.controller.signal

  constructor(
    private readonly timeoutMs: number,
    private readonly outer?: AbortSignal,
  ) {
    this.timer = setTimeout(() => this.controller.abort(new OverError('timeout')), timeoutMs)
    if (outer?.aborted) this.cancel()
    outer?.addEventListener('abort', this.cancel, { once: true })
  }

  /** Ends the watch, never the call. */
  done(): void {
    clearTimeout(this.timer)
    this.outer?.removeEventListener('abort', this.cancel)
  }

  /** What an error that was thrown because this deadline ended means, or null for any other error. */
  outcomeOf(error: unknown, system: string, { hasLeft, call }: { hasLeft: boolean; call: 'read' | 'write' }): ToolOutcome | null {
    if (!(error instanceof OverError)) return null
    // a read that is canceled is always "not known": nothing depends on whether it left
    if (error.code === 'canceled') return { kind: hasLeft || call === 'read' ? 'not_known' : 'not_sent', code: 'canceled', message: `The ${call} was canceled${hasLeft && call === 'write' ? ' after it had been sent' : ''}.` }
    const time = this.timeoutMs >= 1000 ? `${Math.round(this.timeoutMs / 1000)} seconds` : `${this.timeoutMs} milliseconds`
    return { kind: hasLeft ? 'not_known' : 'not_sent', code: 'timeout', message: `${system} did not answer within ${time}.` }
  }

  /** Waits, unless the deadline ends before. */
  async pause(ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout>
    await this.within(new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) })).finally(() => clearTimeout(timer))
  }

  /** The result of work that knows no signal of its own. */
  within<T>(work: Promise<T>): Promise<T> {
    return within(work, this.signal)
  }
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
