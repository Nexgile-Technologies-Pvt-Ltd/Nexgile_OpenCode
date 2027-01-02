/**
 * The calls that a system takes in a day are there for the whole company (#2215): the shop, the accounting and the people of sales use them too. So a connection can say
 * how many the Runtime takes of them (`per_day`), and where a system says with each answer how much is used, the Runtime leaves a part of it to the others
 * (`kept_for_others`). What comes after that waits, as it does when the system itself takes no more. docs/agents/connections.md#the-calls-of-a-day
 */
import { type Clock, DAY_USED_UP } from '../../contracts/index.ts'
import { dayOf } from '../../ledger/index.ts'
import { type AreaTx, type CallsOfDay, countCall, deleteTrouble, getArea, hasTrouble, lastSaidUse, noteCalls, type SaidUse, settleTroubles, type Store } from '../../store/index.ts'
import { CallFailure } from '../failure.ts'
import type { DayBook, DayCall, DayShare, DayUse } from '../http/day.ts'

/** From here on the operators know that the day will not be enough. */
export const NEARLY = 0.8
/** The codes of the two entries for operators, one for each connection. What the system says of itself has a code of its own (`DAY_TROUBLE`). */
export const NEARLY_TROUBLE = 'connection.share_nearly_used_up'
export const SHARE_TROUBLE = 'connection.share_used_up'
/** When the others have left nothing for us, one call in this time finds out whether that is still so. */
const LOOK_AFTER_MS = 10 * 60_000
/** What a program has counted is written this often. */
const WRITE_EVERY_MS = 10_000
/** The time zone of an area hardly ever changes. */
const ZONE_FOR_MS = 60_000
const number = (count: number): string => count.toLocaleString('en-US')

interface Known {
  said: SaidUse | null
}

export interface DayCallsDeps {
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

export class DayCalls implements DayBook {
  private readonly zones = new Map<string, { zone: string; until: number }>()
  private readonly known = new Map<string, Promise<Known>>()
  private counted = new Map<string, CallsOfDay & { areaId: string }>()
  private heard = new Map<string, SaidUse & { areaId: string; connection: string; day: string }>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly deps: DayCallsDeps) {}

  async begin(call: DayCall, { perDay, keptForOthers }: DayShare): Promise<void> {
    const { areaId, connection } = call
    const now = this.deps.clock.now()
    const day = dayOf(now, await this.zoneOf(areaId, now))
    if (keptForOthers !== null && !call.isNeeded) await this.leavesSome(call, keptForOthers, now)
    if (perDay === null) return this.count(call, day, false)
    const calls = await this.deps.store.inArea(areaId, (tx) => countCall(tx, { connection, day, most: call.isNeeded ? Number.MAX_SAFE_INTEGER : perDay }), 'connection_days.count')
    if (calls !== null) this.count(call, day, true)
    // a new day
    if (calls === 1) await this.clear(call, null)
    if (calls === null || calls >= perDay) {
      await this.tell(call, day, SHARE_TROUBLE, `The Runtime has made the ${number(perDay)} calls that it may make through the connection "${connection}" on one day. ${WAITS} Whoever looks after the connection can allow more.`)
    } else {
      // the calls of a day only grow: with fewer than the limit after it was reached, somebody allows more than before
      const isNearly = calls >= perDay * NEARLY
      await this.clear(call, day, isNearly ? [SHARE_TROUBLE] : undefined)
      if (isNearly) await this.tell(call, day, NEARLY_TROUBLE, `The Runtime has made ${number(calls)} of the ${number(perDay)} calls that it may make through the connection "${connection}" today. When they are used up, runs that need the system wait until the next day.`)
    }
    if (calls === null) throw new CallFailure('not_sent', DAY_USED_UP, `The system "${connection}" was not called: the Runtime may make ${number(perDay)} calls there on one day, and has made them today.`)
  }

  said({ areaId, connection }: Pick<DayCall, 'areaId' | 'connection'>, { used, all }: DayUse): void {
    const at = this.deps.clock.now()
    const key = JSON.stringify([areaId, connection])
    const use = { used, all, at }
    const before = this.known.get(key)
    this.known.set(key, Promise.resolve(before ?? this.read(areaId, connection)).then((known) => ({ ...known, said: use })))
    const zone = this.zones.get(areaId)?.zone
    if (zone === undefined) return
    this.heard.set(key, { areaId, connection, day: dayOf(at, zone), ...use })
    this.soon()
  }

  /** What is counted and not written yet. When the program ends, this is the last thing that it says. */
  async write(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const [counted, heard] = [[...this.counted.values()], [...this.heard.values()]]
    ;[this.counted, this.heard] = [new Map(), new Map()]
    const areas = new Set([...counted, ...heard].map(({ areaId }) => areaId))
    this.writing = this.writing.then(async () => {
      for (const areaId of areas) {
        const of = <T extends { areaId: string }>(all: T[]) => all.filter((one) => one.areaId === areaId).map(({ areaId: _, ...one }) => one)
        try {
          await this.deps.store.inArea(areaId, (tx) => noteCalls(tx, of(counted), of(heard)), 'connection_days.note')
        } catch (error) {
          // numbers for a page, and no record: whoever waits for them has nothing of it
          this.deps.log.warn('connection_calls_not_noted', { area: areaId, why: error instanceof Error ? error.name : 'unknown error' })
        }
      }
    })
    await this.writing
  }

  // --- the share of the others ---

  private async leavesSome(call: DayCall, kept: number, now: Date): Promise<void> {
    const { areaId, connection } = call
    const key = JSON.stringify([areaId, connection])
    let knows = this.known.get(key)
    if (!knows) this.known.set(key, (knows = this.read(areaId, connection)))
    const { said } = await knows
    if (said === null || said.used < said.all * (1 - kept / 100)) return this.clear(call, 'others')
    // the day over there can be over by now, and only an answer says so
    if (now.getTime() - said.at.getTime() >= LOOK_AFTER_MS) {
      this.known.set(key, Promise.resolve({ ...(await knows), said: { ...said, at: now } }))
      return
    }
    const used = `${Math.floor((said.used / said.all) * 100)} %`
    await this.tell(call, 'others', SHARE_TROUBLE, `The company has used ${used} of the ${number(said.all)} calls that the system behind the connection "${connection}" takes in a day, and the Runtime leaves the last ${kept} % to the other programs. ${WAITS}`)
    throw new CallFailure('not_sent', DAY_USED_UP, `The system "${connection}" was not called: the company has used ${used} of the calls that it takes in a day, and the last ${kept} % stay for the other programs of the company.`)
  }

  private async read(areaId: string, connection: string): Promise<Known> {
    return { said: await this.deps.store.inArea(areaId, (tx) => lastSaidUse(tx, connection), 'connection_days.said') }
  }

  // --- what is counted ---

  private count({ areaId, connection, runId }: DayCall, day: string, isCounted: boolean): void {
    const key = JSON.stringify([areaId, connection, day, runId, isCounted])
    const one = this.counted.get(key)
    if (one) one.calls++
    else this.counted.set(key, { areaId, connection, day, runId, calls: 1, isCounted })
    this.soon()
  }

  private soon(): void {
    if (this.timer) return
    this.timer = setTimeout(() => void this.write(), WRITE_EVERY_MS)
    this.timer.unref()
  }

  private async zoneOf(areaId: string, now: Date): Promise<string> {
    const known = this.zones.get(areaId)
    if (known && known.until > now.getTime()) return known.zone
    const zone = (await this.deps.store.inArea(areaId, (tx: AreaTx) => getArea(tx), 'connection_days.zone'))?.timeZone ?? 'UTC'
    this.zones.set(areaId, { zone, until: now.getTime() + ZONE_FOR_MS })
    return zone
  }

  // --- what the operators hear ---

  /** What this program has written down: for a day, or for what the others have left. It is not written again for each call. */
  private readonly told = new Map<string, string>()
  private async tell({ areaId, connection }: DayCall, of: string, code: string, message: string): Promise<void> {
    const { store, clock } = this.deps
    const key = JSON.stringify([areaId, connection, code])
    const now = clock.now()
    if (this.told.get(key) === of) return
    this.told.set(key, of)
    if (code === SHARE_TROUBLE) this.told.delete(JSON.stringify([areaId, connection, NEARLY_TROUBLE]))
    await store.inArea(areaId, async (tx) => {
      // another program has found meanwhile that it is used up
      if (code === NEARLY_TROUBLE && (await hasTrouble(tx, { code: SHARE_TROUBLE, about: { connection } }))) return
      // it is used up now, and no longer nearly. In this order everywhere, so that no two programs wait for each other
      if (code === SHARE_TROUBLE) await deleteTrouble(tx, { code: NEARLY_TROUBLE, about: { connection } })
      await settleTroubles(tx, code, [{ about: { connection }, message }], now, { firstWordsStay: true, notLookedAt: [{}] })
    }, 'connection_days.tell')
  }

  /** There are calls again. `of`: only what this program has said of it. Null: what anybody has said, such as another program yesterday. */
  private async clear({ areaId, connection }: DayCall, of: string | null, which: readonly string[] = [NEARLY_TROUBLE, SHARE_TROUBLE]): Promise<void> {
    const codes = which.filter((code) => of === null || this.told.get(JSON.stringify([areaId, connection, code])) === of)
    if (codes.length === 0) return
    for (const code of codes) this.told.delete(JSON.stringify([areaId, connection, code]))
    await this.deps.store.inArea(areaId, async (tx) => {
      for (const code of codes) await deleteTrouble(tx, { code, about: { connection } })
    }, 'connection_days.clear')
  }
}
const WAITS = 'Runs that need it wait, and go on by themselves when there are calls again.'
