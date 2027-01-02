/**
 * A system that takes no more calls today, because the whole company has used all that it has for a day over there (CNX-8, #2016). The runs that
 * need it wait and go on by themselves. The operators have it on their list once, and not once for each run, for as long as it is so.
 */
import type { Clock } from '../../contracts/index.ts'
import { dayAfter, dayOf } from '../../ledger/index.ts'
import { type AreaTx, deleteOldConnectionDays, deleteTrouble, settleTroubles, type Store } from '../../store/index.ts'
import { NEARLY_TROUBLE, SHARE_TROUBLE } from './day-calls.ts'

/** The code of the entry for operators, one for each connection. */
export const DAY_TROUBLE = 'connection.day_used_up'
/** While its calls work, the list of the operators is looked at this often: another program may have written the entry. */
const LOOK_EVERY_MS = 15 * 60_000
/** When nothing calls the system any more, nobody sees that it works again. After a day it does. */
const OVER_AFTER_MS = 26 * 60 * 60_000
/** The page of a connection shows two weeks of its calls. */
const KEEP_DAYS = 35

export class DayLimits {
  private readonly worked = new Map<string, number>()

  constructor(private readonly deps: { store: Store; clock: Pick<Clock, 'now'> }) {}

  /** The system has just said that nothing goes any more today. */
  async usedUp(areaId: string, connection: string, system: string): Promise<void> {
    const { store, clock } = this.deps
    this.worked.delete(JSON.stringify([areaId, connection]))
    const message = `${system} takes no more calls through the connection "${connection}" today: the company has used all calls that it has for a day over there. Runs that need it wait, and go on by themselves when there are some again. An administrator of ${system} sees there which programs use them.`
    // whoever took note of it reads it once a day, however many runs find the same
    await store.inArea(areaId, (tx) => settleTroubles(tx, DAY_TROUBLE, [{ about: { connection }, message }], clock.now(), { firstWordsStay: true, notLookedAt: [{}] }), 'day_limits.used_up')
  }

  /** A call has worked. */
  async works(areaId: string, connection: string): Promise<void> {
    const key = JSON.stringify([areaId, connection])
    const now = this.deps.clock.now().getTime()
    if (now - (this.worked.get(key) ?? -Infinity) < LOOK_EVERY_MS) return
    this.worked.set(key, now)
    await this.deps.store.inArea(areaId, (tx) => deleteTrouble(tx, { code: DAY_TROUBLE, about: { connection } }), 'day_limits.works')
  }
}

/** What is older than a day is over. When it is not, the next call writes it again. */
export async function forgetOldDays(tx: AreaTx, now: Date): Promise<void> {
  for (const code of [DAY_TROUBLE, NEARLY_TROUBLE, SHARE_TROUBLE]) await deleteTrouble(tx, { code, before: new Date(now.getTime() - OVER_AFTER_MS) })
  await deleteOldConnectionDays(tx, dayAfter(dayOf(now, 'UTC'), -KEEP_DAYS))
}
