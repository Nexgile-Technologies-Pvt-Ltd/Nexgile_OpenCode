/**
 * The time that the tokens for runners carry (LST-4). A program whose own clock is wrong signs tokens that no runner takes, and a runner does not say why it
 * refuses one. So whoever is refused asks for the time of the database once, and if the own clock was wrong, all tokens have the right time from then on.
 */
import type { Db } from '@nexgile/db'

/** A runner allows half a minute (`CLOCK_TOLERANCE_SECONDS`). A smaller difference than this one is no reason for a refusal. */
const WRONG_FROM_MS = 5_000
/** A token that was on its way while another one's refusal set the time right is refused for the old time all the same. */
const JUST_NOW_MS = 10_000

export class RunnerClock {
  private offMs = 0
  private setAt = -Infinity
  private looking: Promise<boolean> | null = null

  constructor(private readonly own: () => number, private readonly databaseTime: () => Promise<Date>) {}

  now = (): number => this.own() + this.offMs

  /** Compares with the database's clock, and says whether the tokens had a wrong time until a moment ago: then the next one may be taken. */
  look(): Promise<boolean> {
    this.looking ??= this.compare().finally(() => (this.looking = null))
    return this.looking
  }

  private async compare(): Promise<boolean> {
    const there = await this.databaseTime().catch(() => null)
    const offMs = there ? there.getTime() - this.own() : this.offMs
    if (Math.abs(offMs - this.offMs) >= WRONG_FROM_MS) {
      this.offMs = Math.abs(offMs) < WRONG_FROM_MS ? 0 : offMs
      this.setAt = performance.now()
    }
    return performance.now() - this.setAt < JUST_NOW_MS
  }
}

export const databaseTime = (db: Db) => async (): Promise<Date> => {
  const [row] = await db.system('keys.signing', tx => tx.named('keys.database_time')<{ at: Date }>`select clock_timestamp() as at`, { name: 'keys.database_time' })
  return row!.at
}
