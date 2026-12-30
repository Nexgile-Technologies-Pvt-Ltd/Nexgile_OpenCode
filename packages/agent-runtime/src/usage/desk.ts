/**
 * Keeps the sums of what an area uses (OBS-3, #2049). The database counts each call itself, in the transaction of the record. This begins it, counts
 * what the record has from before, a piece at a time beside the work, takes the names of those away who have left, and what is too old.
 */
import type { Clock } from '../contracts/index.ts'
import { dayOf } from '../ledger/window.ts'
import { beginUsage, countOldUsage, deleteOldUsage, forgetRunPayer, forgetUsagePerson, getArea, listUsageLeavers, setUsageRules, type Store } from '../store/index.ts'
import { firstDayOf, monthOf, monthsAfter } from './months.ts'
import { centreRulesOf, type UsageRules } from './rules.ts'

/** Whoever writes a call into the record waits while so many of the old ones are counted: less than half a second. */
const AT_ONCE = 1_000

export interface UsageDeskOptions {
  store: Store
  clock: Clock
  /** What the settings say now. Null: the area does not have this part. */
  rulesOf(areaId: string): UsageRules | null
}

/** What a look has done, for the log. */
export interface UsageRound {
  gone: number
  deletedDays: number
}

/** What the reports say about the runs of those who have left is said about a number from now on, one person after the other. The same again changes nothing. */
export async function forgetRunsOfLeavers(store: Store, areaId: string): Promise<void> {
  let isMore = true
  while (isMore) isMore = await store.inArea(areaId, (tx) => forgetRunPayer(tx), 'usage.forget_runs')
}

export class UsageDesk {
  constructor(private readonly options: UsageDeskOptions) {}

  /** Begins to count an area that has the part for the first time, and says what the settings say now. The same again changes nothing. */
  async ready(areaId: string): Promise<void> {
    const rules = this.options.rulesOf(areaId)
    if (!rules) return
    const { store, clock } = this.options
    await store.inArea(areaId, async (tx) => {
      const { timeZone } = (await getArea(tx))!
      await beginUsage(tx, { timeZone, at: clock.now() })
      await setUsageRules(tx, { byPerson: rules.byPerson, centres: centreRulesOf(rules), timeZone })
    }, 'usage.ready')
  }

  /**
   * Counts a piece of what the record has from before the area had this part, from the newest to the oldest. True: there is more. Each piece is one
   * transaction with the mark up to where it went, so a program that is killed, or a second one, counts nothing twice.
   */
  async countOld(areaId: string, most = AT_ONCE): Promise<boolean> {
    const { store } = this.options
    const from = await this.keepFrom(areaId)
    return store.inArea(areaId, (tx) => countOldUsage(tx, { from, most }), 'usage.count')
  }

  /** Those who have left get a number in place of their name, and months that are too old go. Also in an area that has the part no more. */
  async clean(areaId: string): Promise<UsageRound> {
    const { store, clock } = this.options
    const leavers = await store.inArea(areaId, (tx) => listUsageLeavers(tx), 'usage.leavers')
    for (const person of leavers) await store.inArea(areaId, (tx) => forgetUsagePerson(tx, person, clock.now()), 'usage.forget')
    await forgetRunsOfLeavers(store, areaId)
    const keepFrom = await this.keepFrom(areaId)
    const month = await store.inArea(areaId, async (tx) => monthOf(dayOf(clock.now(), (await getArea(tx))!.timeZone)), 'usage.month')
    const deletedDays = await store.inArea(areaId, (tx) => deleteOldUsage(tx, { keepFrom, month: firstDayOf(month) }), 'usage.clean')
    return { gone: leavers.length, deletedDays }
  }

  /** The first day of the oldest month that stays: this one, and as many before it as the area says. */
  private async keepFrom(areaId: string): Promise<string> {
    const { store, clock, rulesOf } = this.options
    const { timeZone } = (await store.inArea(areaId, (tx) => getArea(tx), 'usage.area'))!
    // an area without the part keeps what it has for the longest time that there is: nobody said that it may go
    return firstDayOf(monthsAfter(monthOf(dayOf(clock.now(), timeZone)), -(rulesOf(areaId)?.months ?? 120)))
  }
}
