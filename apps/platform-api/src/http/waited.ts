/**
 * The time in which a request waits because its caller asked for it (LST-4), such as `waitFor=change` of a thread, for up to 50 seconds. That is no
 * slowness of ours: `http_request_duration_seconds` leaves it out, or a few programs that wait at night would ring the alarms for slow answers.
 * Several waits of one request at the same time count once.
 *
 * Nor may it cost the caller their answer: the server closes a connection without data some seconds after the longest time that a request may work
 * (`idleTimeoutSeconds` in server.ts, 40 seconds), so whoever waited 50 seconds for news of a quiet thread got none, and no answer either.
 */
/** So long may a connection be silent once its request waits: longer than any of the waits. */
const SILENCE_SECONDS = 120

export class Waited {
  private open = 0
  private since = 0
  private sum = 0

  constructor(
    private readonly allowSilence: (seconds: number) => void = () => {},
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Milliseconds until now. */
  get ms(): number {
    return this.sum + (this.open > 0 ? this.now() - this.since : 0)
  }

  async during<T>(wait: () => Promise<T>): Promise<T> {
    if (this.open++ === 0) {
      this.since = this.now()
      this.allowSilence(SILENCE_SECONDS)
    }
    try {
      return await wait()
    } finally {
      if (--this.open === 0) this.sum += this.now() - this.since
    }
  }
}

/** Waits for what the caller asked to wait for. A request without a clock of its own, as in a test of a part, just waits. */
export const onPurpose = <T>(ctx: { waited?: Waited }, wait: () => Promise<T>): Promise<T> => (ctx.waited ? ctx.waited.during(wait) : wait())
