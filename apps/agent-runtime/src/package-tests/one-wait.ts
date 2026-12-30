/**
 * One wait for a database that lets nobody in, for all tests of a bench together.
 *
 * A program that starts waits a minute for its database. Tests start it one after the other: the next one needs a program too, when the one before
 * got none. If each of them waited its own minute, 16 tests would stand still for 16 minutes, and say in the end what was clear after the first (#1764).
 */
import { isDown, storeError, type StoreError } from '@nexgile/agent-runtime/store'
import { WAIT_FOR_DATABASE_MS } from '../program.ts'
import { SettingsError } from '../settings.ts'

/**
 * What kept a program from starting, if it is the database, and if it can be back in a moment. A program that starts says it as a problem of its
 * settings, and when it had begun already, as the driver of the engine says it.
 */
const awayOf = (error: unknown): StoreError | null => {
  const why = storeError(error instanceof SettingsError ? error.cause : error, 'the start')
  return isDown(why) ? why : null
}

export class OneWait {
  /** How long programs have waited in vain, since the last one that did start. */
  private waitedMs = 0
  private gaveUp: { why: StoreError; upTo: number } | null = null

  constructor(private readonly limitMs = WAIT_FOR_DATABASE_MS) {}

  /**
   * Starts a program for the one with the number `turn` in the line; `last` says who came last until now. While there is time left, everybody tries
   * and waits for the rest of it. After that, those who stood in the line hear what the last one heard, and whoever comes later tries once, without waiting.
   */
  async start<T>(turn: number, last: () => number, begin: (waitForDatabaseMs: number) => Promise<T>): Promise<T> {
    if (this.gaveUp && turn <= this.gaveUp.upTo) throw this.gaveUp.why
    const since = performance.now()
    try {
      const started = await begin(Math.max(0, Math.ceil(this.limitMs - this.waitedMs)))
      this.waitedMs = 0
      this.gaveUp = null
      return started
    } catch (error) {
      const why = awayOf(error)
      if (!why) throw error
      this.waitedMs += performance.now() - since
      if (this.waitedMs >= this.limitMs) this.gaveUp = { why, upTo: last() }
      throw why
    }
  }
}
