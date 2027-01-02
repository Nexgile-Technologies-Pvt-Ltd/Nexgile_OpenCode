/**
 * The time of an appointment (docs/agents/appointments.md). Two customers write in the same minute, two runs look into the same calendar, and both see that ten
 * o'clock is free. So whoever takes a time writes that down under one lock: one of them gets it, and the other one hears who was faster.
 */
import type { HourTaken, HourUse } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addHours, type AreaTx, hoursTaken, lockHours } from '../store/index.ts'
import { keyDigest } from './key.ts'
import { keyedDigests } from './keyed-digest.ts'
import type { RequestOf } from './parts.ts'

/** What nobody has heard of for so long stands in the calendar, or never came there. */
const ON_ITS_WAY_MS = 10 * 60_000
/** The clocks of two servers of the Runtime, and the moment that a calendar needs before it shows what is new. */
const CLOCKS_MS = 30_000

export class TakenHours {
  private readonly keyed: ((digest: string) => readonly { digest: string }[]) | null

  /** `keys`: nobody can tell from a copy of the database whose calendar it is. */
  constructor(keys?: RuntimeKeys) {
    this.keyed = keys ? keyedDigests(keys, 'taken hours: digest') : null
  }

  /** Takes it, and says who takes it already. When somebody does, the caller has to end the transaction without a change. */
  async take(tx: AreaTx, attemptId: string, { of, dates, before = [], lookedAt, known }: HourUse, now: Date, own: RequestOf): Promise<HourTaken[]> {
    if (of.length === 0 || dates.length === 0) return []
    const all = of.map(({ name, isGuest }) => {
      const plain = keyDigest(tx.area, 'taken hours', [name.normalize('NFKC').toLowerCase()])
      return { name, isGuest, plain, prints: this.keyed?.(plain).map(({ digest }) => digest) ?? [plain] }
    })
    await lockHours(tx, all.map(({ plain }) => plain))
    const taken = await hoursTaken(tx, {
      prints: all.flatMap(({ prints }) => prints), mayRepeat: all.flatMap(({ isGuest, prints }) => (isGuest ? prints : [])), hours: dates, before, own, known,
      since: new Date(now.getTime() - ON_ITS_WAY_MS), lookedAt, unseen: new Date(lookedAt.getTime() - CLOCKS_MS),
    })
    if (taken.length === 0) await addHours(tx, { attemptId, prints: all.map(({ prints }) => prints[0]!), hours: dates, at: now })
    return taken.map(({ attemptId: other, print, from, until }) => ({ attemptId: other, name: all.find(({ prints }) => prints.includes(print))!.name, from: from.toISOString(), until: until.toISOString() }))
  }
}
