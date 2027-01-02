/**
 * Who may begin, who waits and who is refused by the budgets of an area (ORG-2, #2054). docs/agents/budgets.md is the page.
 *
 * What a run may use at most is set aside in the transaction in which it begins, and one start after the other asks for it. So many starts at
 * once, also in several programs, never get more together than there is. What a run did not need is free again when it is over, or while it
 * waits for a person. A run that began goes on to its own limits, and a budget that asks only at starts stops none in the middle.
 *
 * A budget that asks before each call of a model (BLD-10, #2209) holds back the next call too, whoever began the run and however long ago. A call that is
 * on its way is never cut off, and a step that has begun comes to its end: it waits, or goes on.
 */
import { callsFrom } from '@nexgile/agent-spec/others'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { StudioLinkLimitNow } from '@nexgile/agent-spec/studio-link'
import type { CallRoom, CallToAsk, MayCall } from '../agent-step/room.ts'
import type { Clock, Decimal, JsonObject } from '../contracts/index.ts'
import { dayAfter, dayOf } from '../ledger/window.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addBudgetExtra, addBudgetMarks, addBudgetRest, addBudgetRun, addBudgetTurn, type AreaActor, type AreaTx, beginBudgetRuns, beginStarts, type BudgetExtra, type BudgetMark, type BudgetMarkName, type BudgetNumbers, type BudgetTurns, type BudgetWhat, type ClosedBudgets, countBudgetDays, countBudgetTimes, countBudgetTurns, countWaitingTurns, type DearestPrice, deleteOldBudgetRows, endBudgetRest, endBudgetTurn,
  gatherBudgetHours, getArea, hasAskedBefore, hasBudgetExtra, hasCountedBudgetDays, hasCountedBudgetTimes, type FineReach, holdBudgets, holdBudgetTurns, type LineLimit, listBudgetExtras, listBudgetLines, listBudgetMarks, listBudgetRests, listLines, listUnknownRuns, listWaitingRuns, overAreas, payerOf, type PayerOfRun, readBudgetNeeds, readBudgets, readBudgetSubjects, readStudioShares, setDearestPrice, settleTroubles, startsThatMayBegin, type Store, type StudioShare, tellWaitingRuns, turnsThatMayBegin, waitForBudgets, type WaitsFor, wakeBudgetRests, wantLargerShare, whenSoMuchHasLeft,
} from '../store/index.ts'
import { amountOf, type AnyBudget, askedOf, asksCalls, type Budget, type Budgets, type BudgetStop, type BudgetWindow, isClosedBudget, isFine, isForCalled, isForEach, isShared, kindOf, leftOf, limitOfBudget, nameOfBudget, OF_PUBLIC, oneOf, type OwnBudget, rollsFor, type RunOfBudgets, secondsUntil, sentenceOf, subjectOf, type UnitLimit, whatOf, wholeAt, windowFor, windowOfBudget, withTheirOwn } from './budget.ts'
import { type ChosenOther, type LimitsOfPackages, type MostOfRun, mostOfRun } from './most.ts'

/** A sum of decimals in a number of JavaScript can be too large by less than this. */
const DUST = 1e-9
/** The first day of a week can lie in the month before. */
const DAYS_BACK = 38
/** While all that wait wait for a budget with nothing free, the lines are gone through only so often. */
const LOOK_THROUGH_MS = 10_000
const MARKS = [50, 80, 100] as const
/** Of a budget for each person: so many are looked at. */
const MOST_SUBJECTS = 1_000
/** A step that waits before a call looks again by itself after this time at the latest. It is woken when there is room before. */
const LOOK_AGAIN_MS = 600_000
/** Studio gives a Runtime a larger share within seconds, when others do not need theirs. Whoever waits for it looks again after so long. */
const GROWS_MS = 10_000
/** When it did not come in so long, because another Runtime does not answer Studio, the share counts as used up. After a while somebody tries once more. */
const TRUSTS_MS = 20_000
const TRIES_AGAIN_MS = 90_000
/** What Studio said of others is old after this time: a question to it ends after half a minute at the latest. */
const HEARD_MS = 60_000
/** So much of a share is used when Studio has to hear that it will not be enough. */
const SHORT_AT = 0.7
/** A step that waits before a call needs something, and nobody knows how much: this part of the limit. */
const PART_FOR_RESTING = 0.05
/** Studio counts money in millionths. */
const DOLLAR = 1_000_000
/** How far back an area is counted by the hour. */
const REACHES = ['none', 'days', 'month', 'month_minutes'] as const satisfies ReadonlyArray<FineReach | 'none'>
/** A run of a test waits no longer than this for room: whoever has started it wants to see how it ends. */
const LONGEST_TEST_WAIT_MS = 60_000
/** So many of those that wait are woken at once for one budget. Whoever finds no room any more waits again. */
const MOST_WOKEN = 25
/** For whom a run counts never changes. */
const PAYERS_KEPT = 5_000

export interface BudgetDeskOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  /** Null: this area has no budgets at all, and everything is as if they were not there. */
  budgetsOf(areaId: string): Budgets | null
  limitsOf(areaId: string): LimitsOfPackages
  releases: { load(areaId: string, digest: string): Promise<AgentPackage | null> }
  /** The releases of other packages that a run of this workflow would use if it began now. Without it, nothing is set aside for what they may use. */
  others?: { now(areaId: string, pkg: AgentPackage, workflow: string): Promise<ChosenOther> }
  /** US dollars for a million tokens of the dearest model of the area, for calls whose price nobody knows. */
  dearestOf(areaId: string): DearestPrice
  /** There may be something free now: whoever waits is looked at again. */
  onMore?(): void
  /** All areas of the Runtime, over which a limit of a unit in Studio counts. Without them there are none of those limits. */
  areas?: readonly string[]
  /** The share of this Runtime in a limit of a unit has held somebody back, or soon does: Studio should hear of it at once. */
  onShort?(): void
  /** Tells a step that waits before a call to ask again. `place`: the one that it named in `askCall`. */
  wake?(areaId: string, waiting: { runId: string; place: string }): Promise<void>
}

/** A run that wants to begin. */
export interface RunToBegin {
  runId: string
  pkg: Pick<AgentPackage, 'manifest' | 'agents' | 'workflows'>
  workflow: string
  personId: string | null
  accessKey: string | null
  at: Date
  until: Date | null
  /** What its steps call of other packages: from `othersOf`, or what was chosen when the run above began. */
  other?: ChosenOther
  /** An agent outside of the Runtime does the work, and its models are none of ours: the run counts, and has nothing set aside. */
  isOutside?: boolean
}

export type MayBegin =
  /** `own`: what is left of the budget of the access key that started it, with this run in it. Of several, the one that is over first. */
  | { kind: 'begins'; own?: OwnBudget & { seconds: number } }
  /** Null: it waits for something else, and its budgets are looked at when that is over. */
  | { kind: 'waits'; stop: BudgetStop | null }
  | { kind: 'refused'; stop: BudgetStop }

export interface MoreBudget {
  id: string
  budget: string
  subject?: string
  amount: string
  reason: string
  by: { id: string }
  seen?: { until: Date; /** With what was given on top. */ limit: string }
  /** Until when it is there. Left out: until the end of the time that runs. A window that rolls has no end, so there it has to be said. */
  ends?: Date
}

/** `over`: the day, the week or the month that the page showed is over. `changed`: somebody gave more meanwhile, or changed the budget. `of_unit`: it comes from Studio. `no_end`: nobody said until when. `wrong_end`: it is over by then, or it lasts too long. */
export type WhyNotMore = 'no_such_budget' | 'no_such_subject' | 'over' | 'changed' | 'of_unit' | 'no_end' | 'wrong_end'
/** Nobody gives more for longer than this. For good, the budget itself is changed. */
export const LONGEST_MORE_MS = 31 * 24 * 3_600_000

/** To leave a transaction that must not write anything. */
export class OverBudget extends Error {
  override readonly name = 'OverBudget'
  constructor(readonly stop: BudgetStop) {
    super('The budget has nothing free')
  }
}

/** A budget that a run counts for. */
interface Asked {
  id: string
  budget: AnyBudget
  subject: string
  window: BudgetWindow
}
interface Standing {
  limit: number
  used: number
  held: number
  use: BudgetNumbers
  /** Runs of it that are at work. */
  working: number
  /** Somebody waits for it, so nobody else begins before. */
  isClosed: boolean
  /** Of a limit that Studio divides: `limit` is the share of this Runtime and `used` what it has used itself. */
  whole?: Whole
}
/** The whole of a limit that Studio divides, with what others have used of it as far as they have told. */
interface Whole {
  limit: number
  used: number
  runtimes: number
  /** Under which Studio told the share. */
  number: number
  /** Somebody has waited for a larger one than this for some time, and it did not come. */
  isInVain: boolean
  /** Studio was heard a moment ago, others do not need all of theirs, and nobody has just waited in vain for it. */
  grows: boolean
}

const keyOf = (id: string, subject: string): string => `${id} ${subject}`
const isWithin = (since: number, now: Date, ms: number): boolean => now.getTime() - since >= 0 && now.getTime() - since < ms

/** How far back these budgets need more than the days. Null: the days are enough. A month of a limit that Studio divides has a time zone of its own. */
function reachOf(budgets: readonly AnyBudget[], now: Date): FineReach | null {
  const months = budgets.filter((budget) => isShared(budget) && budget.per === 'month').map((budget) => windowFor(budget, now, 'UTC').start.getUTCMinutes())
  if (months.length > 0) return months.some((minutes) => minutes !== 0) ? 'month_minutes' : 'month'
  return budgets.some((budget) => isShared(budget) || isFine(budget.per)) ? 'days' : null
}

export class BudgetDesk implements CallRoom {
  /** Areas whose days are counted, with the time zone. */
  private readonly counted = new Map<string, string>()
  /** Areas whose hours, minutes and seconds are counted too, and how far back. */
  private readonly fine = new Map<string, FineReach>()
  private readonly payers = new Map<string, PayerOfRun>()
  private readonly lookedThrough = new Map<string, number>()
  private readonly cleaned = new Map<string, string>()
  private readonly gathered = new Map<string, string>()

  constructor(private readonly options: BudgetDeskOptions) {}

  isOn(areaId: string): boolean {
    return this.options.budgetsOf(areaId) !== null
  }
  /** So many limits hold in the area, those that a unit in Studio has with them. */
  howMany(areaId: string): number {
    return Object.keys(this.options.budgetsOf(areaId) ?? {}).filter(isOnPages).length
  }

  /** Before the first look at an area: counts what was used before it had budgets. Null: the area has none. */
  async ready(areaId: string): Promise<{ budgets: Budgets; timeZone: string } | null> {
    const budgets = this.options.budgetsOf(areaId)
    if (!budgets) return null
    const all = Object.values(budgets)
    const reach = reachOf(all, this.options.clock.now())
    const timeZone = await this.counts(areaId, reach)
    // what counts for a unit is used in every area
    if (all.some(isShared)) for (const other of this.options.areas ?? []) if (other !== areaId) await this.counts(other, reach)
    return { budgets, timeZone }
  }

  /** Counts the days of an area, and what `reach` asks for, unless that is done. Tells its time zone. */
  private async counts(areaId: string, reach: FineReach | null): Promise<string> {
    const known = this.counted.get(areaId)
    const needsFine = reach !== null && REACHES.indexOf(this.fine.get(areaId) ?? 'none') < REACHES.indexOf(reach)
    if (known !== undefined && !needsFine) return known
    const { store, clock } = this.options
    const { timeZone, isCounted } = await store.inArea(areaId, async (tx) => ({ timeZone: (await getArea(tx))!.timeZone, isCounted: await hasCountedBudgetDays(tx) }), 'budgets.look')
    const at = clock.now()
    if (!isCounted) await store.inArea(areaId, (tx) => countBudgetDays(tx, { timeZone, from: dayAfter(dayOf(at, timeZone), -DAYS_BACK), at, dearest: this.options.dearestOf(areaId) }), 'budgets.count')
    if (needsFine) {
      await store.inArea(areaId, async (tx) => void ((await hasCountedBudgetTimes(tx, at, reach)) || (await countBudgetTimes(tx, { at, reach, dearest: this.options.dearestOf(areaId) }))), 'budgets.count_fine')
      this.fine.set(areaId, reach)
    }
    this.counted.set(areaId, timeZone)
    return timeZone
  }

  mostOf(areaId: string, pkg: RunToBegin['pkg'], workflow: string, other?: ChosenOther): MostOfRun {
    return mostOfRun(pkg, workflow, this.options.limitsOf(areaId), other)
  }

  /** For `RunToBegin.other`, before the transaction. Undefined: the area has no budgets, or this workflow calls no other package. */
  async othersOf(areaId: string, pkg: AgentPackage, workflow: string): Promise<ChosenOther | undefined> {
    return this.isOn(areaId) && callsFrom(pkg, { kind: 'workflow', id: workflow }).length > 0 ? await this.options.others?.now(areaId, pkg, workflow) : undefined
  }

  // --- A new run ----------------------------------------------------------------------------------------------------------------------------

  /** Whether a budget could hold a run of this area back, so that `enter` has to be asked before the run is let in. */
  stops(areaId: string): boolean {
    return Object.values(this.options.budgetsOf(areaId) ?? {}).some(({ atEnd }) => atEnd !== 'warn')
  }

  /**
   * In the transaction that writes the run, after its row and that of its start and as the last thing: one start of the area after the other passes here. One that `begins` has begun then. `isInLine`: it
   * waits for something else first. `mayWait`: false for one whose asker sits there, such as a try. `refused`: the caller throws `OverBudget`,
   * so that nothing of the run stays, and tells `noteRefused`.
   */
  async enter(tx: AreaTx, run: RunToBegin, { isInLine = false, mayWait = true }: { isInLine?: boolean; mayWait?: boolean } = {}): Promise<MayBegin> {
    const area = tx.area
    const budgets = this.options.budgetsOf(area)
    const timeZone = this.counted.get(area)
    if (!budgets || timeZone === undefined) return isInLine ? { kind: 'waits', stop: null } : { kind: 'begins' }
    const name = run.pkg.manifest.name
    const most: MostOfRun = run.isOutside ? { usd: '0', tokens: 0, agents: {} } : this.mostOf(area, run.pkg, run.workflow, run.other)
    const row = { runId: run.runId, package: name, personId: run.personId, accessKey: run.accessKey, most, agents: most.agents, at: run.at, until: run.until }
    if (isInLine) {
      await addBudgetRun(tx, row)
      return { kind: 'waits', stop: null }
    }
    const asked = stoppingBudgets(budgets, { package: name, agents: Object.keys(most.agents), personId: run.personId, accessKey: run.accessKey }, run.at, timeZone)
    let own: ReturnType<typeof ownOfKey>
    if (asked.length > 0) {
      // sent together, and the second one is looked at when the first one is done
      const [, standings] = await Promise.all([holdBudgets(tx), this.standingsOf(tx, budgets, asked, run.at)])
      const no = asked.filter((one) => !hasRoom(standings.get(keyOf(one.id, one.subject))!, one, most))
      if (no.length > 0) {
        const refuses = no.find(({ id, subject, budget }) => budget.atEnd === 'refuse' && !standings.get(keyOf(id, subject))!.whole?.grows) ?? (mayWait ? undefined : no[0])
        const one = refuses ?? no[0]!
        const stop = await this.stopOf(tx, budgets, one, standings.get(keyOf(one.id, one.subject))!, run.at)
        if (refuses) return { kind: 'refused', stop }
        await addBudgetRun(tx, row, waitsFor(stop))
        await this.noteStop(tx, stop, { runId: run.runId })
        return { kind: 'waits', stop }
      }
      own = ownOfKey(asked, standings, most, run.at)
    }
    // one behind the other on the same connection, without waiting in between
    await Promise.all([addBudgetRun(tx, row), beginBudgetRuns(tx, [run.runId], run.at), beginStarts(tx, [run.runId], run.at)])
    return { kind: 'begins', ...(own && { own }) }
  }

  /**
   * The same for a run with which another package is called, after its row. The case that calls has begun long ago, and counts for the area, for the
   * person and for every package above it: so only the budgets of the package that is called are asked now, and it stands in no line. When it `waits`,
   * the caller throws `OverBudget` too, and asks again later. `callers`: the packages of the runs above. `mayWait`: false when somebody
   * sits there and waits for the answer.
   */
  async call(tx: AreaTx, { callers, ...run }: RunToBegin & { callers: readonly string[] }, { mayWait = true }: { mayWait?: boolean } = {}): Promise<MayBegin> {
    const area = tx.area
    const budgets = this.options.budgetsOf(area)
    const timeZone = this.counted.get(area)
    if (!budgets || timeZone === undefined) return { kind: 'begins' }
    const name = run.pkg.manifest.name
    const most = this.mostOf(area, run.pkg, run.workflow, run.other)
    const asked = stoppingBudgets(budgets, { package: name, agents: Object.keys(most.agents), personId: null, accessKey: null }, run.at, timeZone).filter(({ budget }) => isForCalled(budget, budgets, callers))
    if (asked.length > 0) {
      const [, standings] = await Promise.all([holdBudgets(tx), this.standingsOf(tx, budgets, asked, run.at)])
      // whoever waits in the line has not begun yet, and what has begun comes to its end first
      for (const standing of standings.values()) standing.isClosed = false
      const no = asked.filter((one) => !hasRoom(standings.get(keyOf(one.id, one.subject))!, one, most))
      if (no.length > 0) {
        const refuses = no.find(({ id, subject, budget }) => budget.atEnd === 'refuse' && !standings.get(keyOf(id, subject))!.whole?.grows)
        const one = refuses ?? no[0]!
        return { kind: refuses || !mayWait ? 'refused' : 'waits', stop: await this.stopOf(tx, budgets, one, standings.get(keyOf(one.id, one.subject))!, run.at) }
      }
    }
    await Promise.all([addBudgetRun(tx, { runId: run.runId, package: name, personId: run.personId, accessKey: run.accessKey, callers, most, agents: most.agents, at: run.at, until: run.until }), beginBudgetRuns(tx, [run.runId], run.at)])
    return { kind: 'begins' }
  }

  /** The record gets the first refusal of each window, in a transaction of its own: that of the run wrote nothing. */
  async noteRefused(areaId: string, stop: BudgetStop, by: { runId?: string } = {}): Promise<void> {
    await this.options.store.inArea(areaId, (tx) => this.noteStop(tx, stop, by), 'budgets.refused')
  }

  private async noteStop(tx: AreaTx, stop: BudgetStop, by: { runId?: string }): Promise<void> {
    const budget = this.options.budgetsOf(tx.area)?.[stop.budget]
    const [at, timeZone] = [new Date(stop.at), this.counted.get(tx.area)!]
    const window = budget ? windowFor(budget, at, timeZone) : windowOfBudget(stop.per, at, timeZone)
    const isNew = (await addBudgetMarks(tx, [{ budget: stop.budget, subject: stop.subject, window: window.mark, limit: stop.limit, mark: 'stopped', used: stop.used, at }])).length > 0
    if (stop.share) this.options.onShort?.()
    if (isNew) await addAreaEvent(tx, this.options.clock, { type: 'budget.stopped', v: 1, actor: { kind: 'system' }, details: { ...stop, ...by } as unknown as JsonObject })
  }

  /** Until when a window that rolls has no room, when it is used up. One of the calendar begins anew at its end. */
  private async stopOf(tx: AreaTx, budgets: Budgets, one: Asked, standing: Standing, at: Date): Promise<BudgetStop> {
    if (standing.whole?.grows && isShared(one.budget)) await wantLargerShare(tx, one.budget.shared, { number: standing.whole.number, since: at.getTime() }, at.getTime() - TRIES_AGAIN_MS + 1)
    return stopWith(one, standing, at, standing.whole?.grows ? new Date(at.getTime() + GROWS_MS) : ((await this.roomAt(tx, budgets, one, standing)) ?? one.window.end))
  }

  /** Null: it is not used up, or a budget of zero, which no time opens. */
  private async roomAt(tx: AreaTx, budgets: Budgets, { id, budget, subject, window }: Asked, { limit, used }: Pick<Standing, 'limit' | 'used'>): Promise<Date | null> {
    if (used + DUST < limit || isClosedBudget(budget)) return null
    const lengthMs = rollsFor(budget.per)
    if (lengthMs === null || !window.since) return window.end
    const [asked, how] = [{ ...askedOf(id, budget, budgets, subject, window), since: window.since }, { amount: plain(used - limit + 2 * DUST), lengthMs }]
    return (isShared(budget) ? await overAreas(tx, () => whenSoMuchHasLeft(tx, asked, { ...how, areas: this.options.areas! })) : await whenSoMuchHasLeft(tx, asked, how)) ?? window.end
  }

  // --- Before a call of a model ---------------------------------------------------------------------------------------------------------------

  /**
   * Whether this call may go, in a transaction of its own: one call of the area after the other passes here, and is counted as on its way until the
   * record has it. So however many come at once, no more than one of them goes over a budget, and none goes when it is used up.
   */
  async askCall(call: CallToAsk): Promise<MayCall> {
    const { areaId, runId, step, agentId, callKey, place, most, lastsMs, hasWaited } = call
    const there = await this.ready(areaId)
    const stopping = there ? Object.entries(there.budgets).filter(([, budget]) => asksCalls(budget)) : []
    const payer = stopping.length === 0 ? null : await this.payerOf(areaId, runId)
    const goes = async (): Promise<MayCall> => {
      // it has waited for a budget that is there no more
      if (hasWaited && there) await this.options.store.inArea(areaId, (tx) => endBudgetRest(tx, { runId, step: place }), 'budgets.end_rest')
      return { kind: 'goes', isCounted: false }
    }
    if (!there || !payer) return goes()
    const patienceMs = Math.min(call.patienceMs ?? Number.POSITIVE_INFINITY, payer.isTest ? LONGEST_TEST_WAIT_MS : Number.POSITIVE_INFINITY)
    const { budgets, timeZone } = there
    const now = this.options.clock.now()
    const asked = stopping.flatMap(([id, budget]): Asked[] => {
      const subject = subjectOfCall(budget, budgets, payer, agentId)
      return subject === null ? [] : [{ id, budget, subject, window: windowFor(budget, now, timeZone) }]
    })
    if (asked.length === 0) return goes()
    const names = asked.map(({ id, subject }) => keyOf(id, subject))
    let waitsAt: string | null = null
    const answer = await this.options.store.inArea(areaId, async (tx): Promise<MayCall> => {
      // a call that is recorded in between goes from the ones under way to what was used: so it may count twice for a moment, and never not at all
      const own = asked.filter(({ budget }) => !isShared(budget))
      // its place is written down together with the questions, because most calls go, and each word more with the database takes time. Nobody sees it before the end
      const usd = most.usd ?? plain((most.tokens * Math.max(...Object.values(this.options.dearestOf(areaId)).map(Number))) / 1_000_000)
      const turn = { runId, step: place, callKey, budgets: names, most: { usd, tokens: most.tokens }, at: now, until: new Date(now.getTime() + lastsMs) }
      const [, { isResting }, turnsOfOwn, standings] = await Promise.all([holdBudgetTurns(tx), addBudgetTurn(tx, turn), countBudgetTurns(tx, own.map(({ id, subject }) => keyOf(id, subject)), { runId, callKey }, now), this.standingsOf(tx, budgets, own, now, { usedAlone: true })])
      // also when a program that has ended since then wrote it down and the engine does not know it: then nobody else would ever take it away
      const waited = hasWaited || isResting
      const turns = new Map(own.map(({ id, subject }, index) => [keyOf(id, subject), turnsOfOwn[index]!]))
      if (own.length < asked.length) {
        const those = await this.sharesOf(tx, budgets, asked.filter(({ budget }) => isShared(budget)), now, { usedAlone: true, but: { runId, callKey } })
        for (const { key, standing, turns: underway } of those) {
          standings.set(key, standing)
          turns.set(key, underway!)
        }
      }
      const full = asked.filter(({ budget }, index) => {
        const { limit, used } = standings.get(names[index]!)!
        const { calls, usd, tokens, resting } = turns.get(names[index]!)!
        const underway = whatOf(budget) === 'money' ? Number(usd) : tokens
        if (isShared(budget) && used + underway >= limit * SHORT_AT) this.options.onShort?.()
        if (used + underway + DUST < limit) return false
        // one at a time, and whoever has waited goes before whoever comes now
        return budget.atEnd !== 'slow' || calls > 0 || (!waited && resting > 0)
      })
      const grows = ({ id, subject }: Asked): boolean => standings.get(keyOf(id, subject))!.whole?.grows === true
      const refuses = full.find((one) => one.budget.atEnd === 'refuse' && !grows(one))
      // a step that has begun is not cut
      const no = refuses && !(await hasAskedBefore(tx, runId, step)) ? refuses : full.find((one) => one.budget.atEnd !== 'refuse' || grows(one))
      if (no) {
        await endBudgetTurn(tx, { runId, callKey })
        const stop: BudgetStop = { ...(await this.stopOf(tx, budgets, no, standings.get(keyOf(no.id, no.subject))!, now)), isCall: true }
        // its turn comes soon, whenever the budget has room again
        const isTurn = no.budget.atEnd === 'slow'
        const isRefused = no === refuses || patienceMs === 0 || (!isTurn && !grows(no) && new Date(stop.until).getTime() - now.getTime() > patienceMs)
        await this.noteStop(tx, stop, { runId })
        if (isRefused) return { kind: 'refused', message: sentenceOf(stop, { timeZone, does: 'refused' }) }
        const until = new Date(isTurn ? now.getTime() + LOOK_AGAIN_MS : Math.min(Math.max(new Date(stop.until).getTime(), now.getTime() + 1000), now.getTime() + LOOK_AGAIN_MS))
        await addBudgetRest(tx, { runId, step: place, firstRun: payer.firstRun, ...waitsFor(stop), since: now, until: new Date(until.getTime() + LOOK_AGAIN_MS) })
        // of a shared one the calls of the other areas count too, and its next round looks
        waitsAt = isShared(no.budget) ? null : keyOf(no.id, no.subject)
        return { kind: 'waits', until, message: sentenceOf(stop, { timeZone, does: 'waits' }) }
      }
      if (waited) await endBudgetRest(tx, { runId, step: place })
      return { kind: 'goes', isCounted: true }
    }, 'budgets.ask_call')
    // the last call that it saw on its way may have ended before anybody could see that this one waits. Then nobody else tells it
    if (answer.kind === 'waits' && waitsAt !== null && (await this.isNothingUnderway(areaId, waitsAt))) await this.wakeRests(areaId)
    return answer
  }

  private async isNothingUnderway(areaId: string, budget: string): Promise<boolean> {
    const [turns] = await this.options.store.inArea(areaId, (tx) => countBudgetTurns(tx, [budget], { runId: '', callKey: '' }, this.options.clock.now()), 'budgets.underway')
    return turns!.calls === 0
  }

  /** What it used is in the record already. */
  async endCall({ areaId, runId, callKey }: Pick<CallToAsk, 'areaId' | 'runId' | 'callKey'>): Promise<void> {
    if (await this.options.store.inArea(areaId, (tx) => endBudgetTurn(tx, { runId, callKey }), 'budgets.end_call')) await this.wakeRests(areaId)
  }

  private async payerOf(areaId: string, runId: string): Promise<PayerOfRun | null> {
    const key = `${areaId} ${runId}`
    const known = this.payers.get(key)
    if (known) return known
    const payer = await this.options.store.inArea(areaId, (tx) => payerOf(tx, runId), 'budgets.payer')
    if (payer) {
      if (this.payers.size >= PAYERS_KEPT) this.payers.delete(this.payers.keys().next().value!)
      this.payers.set(key, payer)
    }
    return payer
  }

  /** Tells those that wait in the middle to ask again, as far as their budgets have room now, or are there no more. */
  private async wakeRests(areaId: string): Promise<void> {
    const { store, clock, wake } = this.options
    const budgets = this.options.budgetsOf(areaId)
    const timeZone = this.counted.get(areaId)
    if (!wake || !budgets || timeZone === undefined) return
    const now = clock.now()
    const ready = await store.inArea(areaId, async (tx) => {
      const waiting = await listBudgetRests(tx, now)
      if (waiting.length === 0) return []
      const isTold = new Set(waiting.filter(({ isWoken }) => isWoken))
      const lines = [...Map.groupBy(waiting, ({ budget, subject }) => keyOf(budget, subject)).values()]
      const asked = lines.map((line): Asked | null => {
        const { budget: id, subject } = line[0]!
        const budget = Object.hasOwn(budgets, id) ? budgets[id]! : undefined
        return budget && asksCalls(budget) ? { id, budget, subject, window: windowFor(budget, now, timeZone) } : null
      })
      const there = asked.filter((one) => one !== null)
      const standings = await this.standingsOf(tx, budgets, there, now, { usedAlone: true })
      const turns = new Map((await countBudgetTurns(tx, there.map(({ id, subject }) => keyOf(id, subject)), { runId: '', callKey: '' }, now)).map((one, index) => [there[index]!, one] as const))
      const next = lines.flatMap((line, index) => {
        const one = asked[index]
        const those = line.filter((step) => !isTold.has(step))
        // somebody has taken the budget away, or it asks only at starts now
        if (!one) return those
        const { limit, used } = standings.get(keyOf(one.id, one.subject))!
        if (used + DUST < limit) return those.slice(0, Math.max(0, MOST_WOKEN - (line.length - those.length)))
        return one.budget.atEnd === 'slow' && turns.get(one)!.calls === 0 && those.length === line.length ? those.slice(0, 1) : []
      })
      if (next.length > 0) await wakeBudgetRests(tx, next, now)
      // told a while ago that its budget is there no more, and still written down: the program that wrote it has ended, and the step goes on without it
      for (const { runId, step } of lines.flatMap((line, index) => (asked[index] ? [] : line.filter(({ isWoken, wasWoken }) => wasWoken && !isWoken)))) await endBudgetRest(tx, { runId, step })
      return next
    }, 'budgets.rests')
    for (const { runId, step } of ready) await wake(areaId, { runId, place: step })
  }

  // --- The line -----------------------------------------------------------------------------------------------------------------------------

  /**
   * Lets in what waits, the oldest first, as far as the limits of the starts and the budgets allow. A run that has to wait for a budget holds back
   * all others behind it that need the same one, so that they begin in the order in which they came. Null: the area has no budgets.
   */
  async letIn(areaId: string, { limitsOf, most }: { limitsOf(triggerId: string): LineLimit; most: number }): Promise<{ letIn: string[]; waiting: number } | null> {
    const there = await this.ready(areaId)
    if (!there) return null
    const { store, clock } = this.options
    const { lines, turns, held, unknown } = await store.inArea(areaId, async (tx) => ({ lines: await listLines(tx), turns: await countWaitingTurns(tx), held: await listBudgetLines(tx), unknown: await listUnknownRuns(tx, most) }), 'budgets.lines')
    const waiting = lines.reduce((sum, line) => sum + line.waiting, turns)
    if (lines.length === 0 && turns === 0) return { letIn: [], waiting }
    if (unknown.length > 0) await this.learn(areaId, unknown)
    const now = clock.now()
    const closed = held.length === 0 ? [] : await store.inArea(areaId, (tx) => this.closedOf(tx, there, held, now), 'budgets.closed')
    const isHeld = (budget: string, subject: string): boolean => closed.some((one) => one.budget === budget && one.subject === subject)
    const onlyHeld = held.filter(({ budget, subject }) => isHeld(budget, subject)).reduce((sum, line) => sum + line.waiting, 0)
    // a run whose time is over or that somebody canceled leaves the line too, only not at once
    if (onlyHeld >= waiting && now.getTime() - (this.lookedThrough.get(areaId) ?? 0) < LOOK_THROUGH_MS) return { letIn: [], waiting }
    const letIn = await store.inArea(areaId, async (tx) => {
      await holdBudgets(tx)
      const now = clock.now()
      const closed = await this.closedOf(tx, there, await listBudgetLines(tx), now)
      await this.tellOfShares(tx, there, closed, now)
      const [over, next]: [string[], string[]] = [[], []]
      for (const { triggerId } of lines) {
        const may = await startsThatMayBegin(tx, triggerId, { ...limitsOf(triggerId), most, now, closed })
        over.push(...may.over)
        next.push(...may.next)
      }
      if (turns > 0) next.push(...(await turnsThatMayBegin(tx, { most, now, closed })))
      return this.letInOf(tx, there, { over, next, now })
    }, 'budgets.let_in')
    if (letIn.length === 0) this.lookedThrough.set(areaId, now.getTime())
    return { letIn, waiting: Math.max(0, waiting - letIn.length) }
  }

  /** Of runs that were asked for before the area had budgets: what each may use. */
  private async learn(areaId: string, runs: Awaited<ReturnType<typeof listUnknownRuns>>): Promise<void> {
    const { store, releases } = this.options
    const known: Array<Parameters<typeof addBudgetRun>[1]> = []
    for (const { workflow, releaseDigest, ...run } of runs) {
      // of a release that cannot be read the run ends without any call
      const pkg = await releases.load(areaId, releaseDigest)
      const most: MostOfRun = pkg ? this.mostOf(areaId, pkg, workflow, await this.othersOf(areaId, pkg, workflow)) : { usd: '0', tokens: 0, agents: {} }
      known.push({ ...run, most, agents: most.agents })
    }
    await store.inArea(areaId, async (tx) => {
      for (const run of known) await addBudgetRun(tx, run)
    }, 'budgets.learn')
  }

  /** The lines whose budget has nothing free at all. One that is no budget any more, or that only warns now, holds nobody. */
  private async closedOf(tx: AreaTx, { budgets, timeZone }: { budgets: Budgets; timeZone: string }, lines: ClosedBudgets, now: Date): Promise<ClosedBudgets> {
    const asked = lines.flatMap(({ budget: id, subject }): Asked[] => {
      const budget = Object.hasOwn(budgets, id) ? budgets[id]! : undefined
      return budget && budget.atEnd !== 'warn' ? [{ id, budget, subject, window: windowFor(budget, now, timeZone) }] : []
    })
    const standings = await this.standingsOf(tx, budgets, asked, now)
    return asked.filter((one) => isShutNow(one, standings.get(keyOf(one.id, one.subject))!)).map(({ id, subject }) => ({ budget: id, subject }))
  }

  /** Nobody of a closed line is looked at one by one. Of a limit that Studio divides they still hear whether more can come. */
  private async tellOfShares(tx: AreaTx, { budgets, timeZone }: { budgets: Budgets; timeZone: string }, closed: ClosedBudgets, now: Date): Promise<void> {
    const asked = closed.flatMap(({ budget: id, subject }): Asked[] => (isShared(budgets[id]!) ? [{ id, budget: budgets[id]!, subject, window: windowFor(budgets[id]!, now, timeZone) }] : []))
    if (asked.length === 0) return
    const standings = await this.standingsOf(tx, budgets, asked, now)
    for (const one of asked) {
      const standing = standings.get(keyOf(one.id, one.subject))!
      const whole = standing.whole!
      await tellWaitingRuns(tx, waitsFor(await this.stopOf(tx, budgets, one, { ...standing, whole: { ...whole, grows: whole.grows && !whole.isInVain } }, now)))
    }
  }

  private async letInOf(tx: AreaTx, { budgets, timeZone }: { budgets: Budgets; timeZone: string }, { over, next, now }: { over: readonly string[]; next: readonly string[]; now: Date }): Promise<string[]> {
    const runs = (await listWaitingRuns(tx, next)).map((run) => ({ run, asked: stoppingBudgets(budgets, { ...run, agents: Object.keys(run.agents) }, now, timeZone) }))
    const each = new Map(runs.flatMap(({ asked }) => asked.map((one) => [keyOf(one.id, one.subject), one] as const)))
    const standings = await this.standingsOf(tx, budgets, [...each.values()], now)
    // everybody here is in the line already, and stands in its order
    for (const standing of standings.values()) standing.isClosed = false
    const begin: string[] = []
    const wait: Array<{ runId: string } & WaitsFor> = []
    const until = new Map<string, Date | null>()
    const stops = new Map<string, { stop: BudgetStop; runId: string }>()
    for (const { run, asked } of runs) {
      const most: MostOfRun = { ...run.most, agents: run.agents }
      const no = asked.find((one) => !hasRoom(standings.get(keyOf(one.id, one.subject))!, one, most))
      if (no) {
        const key = keyOf(no.id, no.subject)
        const standing = standings.get(key)!
        standing.isClosed = true
        // all that stand in one line wait for the same moment
        if (!until.has(key)) until.set(key, await this.roomAt(tx, budgets, no, standing))
        const stop = stopWith(no, standing, now, until.get(key) ?? no.window.end)
        wait.push({ runId: run.runId, ...waitsFor(stop) })
        if (!stops.has(key)) stops.set(key, { stop, runId: run.runId })
        continue
      }
      begin.push(run.runId)
      for (const one of asked) take(standings.get(keyOf(one.id, one.subject))!, one, most)
    }
    // those whose time is over begin only to end, and are asked about nothing
    const letIn = [...over, ...(await beginStarts(tx, begin, now))]
    await beginBudgetRuns(tx, letIn, now)
    await waitForBudgets(tx, wait)
    for (const { stop, runId } of stops.values()) await this.noteStop(tx, stop, { runId })
    return letIn
  }

  private async standingsOf(tx: AreaTx, budgets: Budgets, asked: readonly Asked[], now: Date, how?: { usedAlone: boolean }): Promise<Map<string, Standing>> {
    const [own, shared] = [asked.filter(({ budget }) => !isShared(budget)), asked.filter(({ budget }) => isShared(budget))]
    const uses = await readBudgets(tx, own.map(({ id, budget, subject, window }) => askedOf(id, budget, budgets, subject, window)), now, how)
    const standings = new Map(uses.map((use, index) => {
      const { budget, window } = own[index]!
      // what a unit has used in other areas and other Runtimes counts here too, and nobody here can say more about it
      const isOfUnit = budget.for === 'unit' && !isShared(budget)
      const used = Number(use.used) + (isOfUnit ? budget.elsewhere(window.from.slice(0, 7)) : 0)
      return [keyOf(use.id, use.subject), { use: isOfUnit ? { ...use, used: plain(used) } : use, limit: Number(limitOfBudget(budget)) + Number(use.more), used, held: Number(use.held), working: use.working, isClosed: use.hasLine } as Standing] as const
    }))
    if (shared.length > 0) for (const { key, standing } of await this.sharesOf(tx, budgets, shared, now, how)) standings.set(key, standing)
    return standings
  }

  /** The same for limits that Studio divides, over all areas. `but`: also the calls that are on their way, without this one. They are read first, because one that ends in between counts then. */
  private async sharesOf(tx: AreaTx, budgets: Budgets, asked: readonly Asked[], now: Date, { usedAlone = false, but }: { usedAlone?: boolean; but?: { runId: string; callKey: string } } = {}): Promise<Array<{ key: string; standing: Standing; turns: BudgetTurns | null }>> {
    const areas = this.options.areas!
    const names = asked.map(({ id, subject }) => keyOf(id, subject))
    const { turns, uses, said } = await overAreas(tx, async () => ({
      turns: but ? await countBudgetTurns(tx, names, but, now, areas) : null,
      uses: await readBudgets(tx, asked.map(({ id, budget, subject, window }) => askedOf(id, budget, budgets, subject, window)), now, { usedAlone, areas }),
      said: await readStudioShares(tx),
    }))
    const isHeard = said.heardAt !== null && Math.abs(now.getTime() - said.heardAt.getTime()) < HEARD_MS
    return asked.map(({ budget }, index) => {
      const [use, limit] = [uses[index]!, budget as UnitLimit]
      const share = said.shares[limit.shared]
      const size = whatOf(limit) === 'money' ? DOLLAR : 1
      const [used, { limit: all, part }] = [Number(use.used), wholeAt(limit, now)]
      const wanted = said.wanted[limit.shared]
      // somebody has waited for more than this share, and it did not come
      const isInVain = wanted !== undefined && wanted.number === share?.number && !isWithin(wanted.since, now, TRUSTS_MS)
      const whole: Whole = {
        limit: all, used: used + (share?.elsewhere ?? 0) / size, runtimes: share?.runtimes ?? 1, number: share?.number ?? 0, isInVain,
        // one that only tells of its end holds nobody back
        grows: limit.atEnd !== 'warn' && isHeard && !(isInVain && isWithin(wanted.since, now, TRIES_AGAIN_MS)) && share !== undefined && share.most > share.share && used + DUST < share.most / size,
      }
      // without a share it has nothing. Studio sends both in one word
      return { key: names[index]!, turns: turns && turns[index]!, standing: { use, limit: limit.atEnd === 'warn' ? all : Math.min(all, Math.floor((share?.share ?? 0) * part) / size), used, held: Number(use.held), working: use.working, isClosed: use.hasLine, whole } }
    })
  }

  /** What Studio has to know of each limit that it divides, to give this Runtime the share that it needs. Read as one with those that ask, so whoever asks after it goes by the same share. */
  async limitsNow(): Promise<StudioLinkLimitNow[]> {
    const { areas, clock, store } = this.options
    const [area] = areas ?? []
    const there = area === undefined ? null : await this.ready(area)
    const limits = Object.entries(there?.budgets ?? {}).flatMap(([id, budget]) => (isShared(budget) ? [{ id, budget, subject: '' }] : []))
    if (!there || limits.length === 0) return []
    const now = clock.now()
    const asked = limits.map((one): Asked & { budget: UnitLimit } => ({ ...one, window: windowFor(one.budget, now, there.timeZone) }))
    const { turns, uses, needs, said } = await store.inArea(area!, (tx) => overAreas(tx, async () => ({
      turns: await countBudgetTurns(tx, asked.map(({ id }) => keyOf(id, '')), { runId: '', callKey: '' }, now, areas),
      uses: await readBudgets(tx, asked.map(({ id, budget, subject, window }) => askedOf(id, budget, there.budgets, subject, window)), now, { areas }),
      needs: await readBudgetNeeds(tx, asked.map(({ id, budget }) => ({ id, what: whatOf(budget) })), now, areas!),
      said: await readStudioShares(tx),
    })), 'budgets.limits_now')
    return asked.map(({ budget, window }, index) => {
      const what = whatOf(budget)
      const whole = (amount: number): number => Math.ceil(amount * (what === 'money' ? DOLLAR : 1) - 1e-6)
      const share = said.shares[budget.shared]
      const { usd, tokens } = turns[index]!
      const { line, resting } = needs[index]!
      const underway = what === 'money' ? Number(usd) : what === 'tokens' ? tokens : 0
      const used = Number(uses[index]!.used) + underway
      const wants = Number(uses[index]!.used) + Math.max(underway, Number(uses[index]!.held)) + Number(line) + (resting > 0 ? wholeAt(budget, now).limit * PART_FOR_RESTING : 0)
      return { id: budget.shared, number: share?.number ?? 0, share: share?.share ?? 0, used: whole(used), wants: Math.max(whole(used), whole(wants)), until: budget.timeZone === null ? null : window.end.toISOString() }
    })
  }

  /** What no page shows any more. `round` does it where the area has budgets; this is also for an area that had some once. */
  async clean(areaId: string): Promise<void> {
    const now = this.options.clock.now()
    await this.options.store.inArea(areaId, async (tx) => deleteOldBudgetRows(tx, dayOf(now, (await getArea(tx))!.timeZone), now, this.fine.get(areaId)), 'budgets.clean')
  }

  // --- What was reached ---------------------------------------------------------------------------------------------------------------------

  /** From time to time: says what was reached, once each, and gives what is new. */
  async round(areaId: string): Promise<BudgetMark[]> {
    const { store, clock } = this.options
    // the time zone of an area changes only with a new start of the program, and another one may count in the new one already
    const there = await this.ready(areaId)
    if (!there) return []
    const { budgets, timeZone } = there
    const now = clock.now()
    const today = dayOf(now, timeZone)
    if (this.cleaned.get(areaId) !== today) {
      await store.inArea(areaId, (tx) => deleteOldBudgetRows(tx, today, now, this.fine.get(areaId)), 'budgets.clean')
      this.cleaned.set(areaId, today)
    }
    const hour = now.toISOString().slice(0, 13)
    if (this.fine.has(areaId) && this.gathered.get(areaId) !== hour) {
      await store.inArea(areaId, (tx) => gatherBudgetHours(tx, now), 'budgets.gather')
      this.gathered.set(areaId, hour)
    }
    await this.priceUnknown(areaId)
    await this.wakeRests(areaId)
    return store.inArea(areaId, async (tx) => {
      const asked: Asked[] = []
      for (const [id, budget] of Object.entries(budgets)) {
        // it was closed on purpose, so nobody has to hear that it is used up
        if (isClosedBudget(budget)) continue
        const window = windowFor(budget, now, timeZone)
        const subjects = isForEach(budget) ? (await readBudgetSubjects(tx, askedOf(id, budget, budgets, '', window), { without: withTheirOwn(budgets, budget), least: String(Number(limitOfBudget(budget)) * 0.5), limit: MOST_SUBJECTS })).map(({ subject }) => subject) : [subjectOfAll(budget)]
        asked.push(...subjects.map((subject) => ({ id, budget, subject, window })))
      }
      const standings = await this.standingsOf(tx, budgets, asked, now)
      const reached = asked.map((one) => ({ one, standing: standings.get(keyOf(one.id, one.subject))! })).map(({ one, standing }) => ({ one, standing: ofWhole(standing) })).map((one) => ({ ...one, percent: (100 * (one.standing.used + DUST)) / one.standing.limit }))
      const marks = reached.flatMap(({ one, standing, percent }) => MARKS.filter((mark) => percent >= mark).map((mark): BudgetMark => ({ budget: one.id, subject: one.subject, window: one.window.mark, limit: plain(standing.limit), mark: String(mark) as BudgetMarkName, used: plain(standing.used), at: now })))
      const fresh = await addBudgetMarks(tx, marks)
      for (const [code, isIt] of [['budget.near', (percent: number) => percent >= 80 && percent < 100], ['budget.used_up', (percent: number) => percent >= 100]] as const) {
        const those = Map.groupBy(reached.filter(({ percent }) => isIt(percent)), ({ one }) => one.id)
        await settleTroubles(tx, code, [...those].map(([id, all]) => ({ about: { budget: id, window: all[0]!.one.window.mark }, message: troubleOf(code, all[0]!.one, all[0]!.standing, timeZone) })), now, { firstWordsStay: true })
      }
      return fresh
    }, 'budgets.marks')
  }

  private async priceUnknown(areaId: string): Promise<void> {
    await this.options.store.inArea(areaId, (tx) => setDearestPrice(tx, this.options.dearestOf(areaId)), 'budgets.price')
  }

  // --- Give more ----------------------------------------------------------------------------------------------------------------------------

  /**
   * Only for the window that runs now. `subject`: of a budget for each person or each key, whose; empty for all of them. `seen`: what whoever
   * gives it had before them, so that two people do not both give more without knowing of each other. The same `id` again changes nothing.
   */
  async giveMore(areaId: string, { id, budget: name, subject = '', amount, reason, by, seen, ends }: MoreBudget): Promise<{ kind: 'given'; isNew: boolean } | { kind: 'refused'; why: WhyNotMore }> {
    const there = await this.ready(areaId)
    const budget = there && isOnPages(name) && Object.hasOwn(there.budgets, name) ? there.budgets[name]! : undefined
    if (!there || !budget || (subject !== '' && !isForEach(budget))) return { kind: 'refused', why: 'no_such_budget' }
    if (budget.for === 'unit') return { kind: 'refused', why: 'of_unit' }
    const { store, clock } = this.options
    const at = clock.now()
    const window = windowFor(budget, at, there.timeZone)
    const what = whatOf(budget)
    const rolls = rollsFor(budget.per) !== null
    if (rolls && !ends) return { kind: 'refused', why: 'no_end' }
    if (ends && (ends <= at || (rolls ? ends.getTime() - at.getTime() > LONGEST_MORE_MS : ends > window.end))) return { kind: 'refused', why: 'wrong_end' }
    const extra: BudgetExtra = { id, budget: name, subject, window: window.key, what, amount, reason, by: by.id, at, endsAt: ends ?? null }
    const why = await store.inArea(areaId, async (tx): Promise<WhyNotMore | 'again' | null> => {
      await holdBudgets(tx)
      if (await hasBudgetExtra(tx, id)) return 'again'
      const one: Asked = { id: name, budget, subject: isForEach(budget) ? subject : subjectOfAll(budget), window }
      const standing = (await this.standingsOf(tx, there.budgets, [one], at)).get(keyOf(name, one.subject))!
      if (subject !== '' && standing.used + standing.held === 0 && !standing.isClosed) return 'no_such_subject'
      if (seen && !rolls && seen.until.getTime() !== window.end.getTime()) return 'over'
      if (seen && Math.abs(Number(seen.limit) - standing.limit) > DUST) return 'changed'
      await addBudgetExtra(tx, extra)
      const actor: AreaActor = { kind: 'person', id: by.id }
      await addAreaEvent(tx, clock, { type: 'budget.given', v: 1, actor, details: { budget: name, ...(subject !== '' && { subject }), window: window.key, what, amount, limit: limitOfBudget(budget), ...(ends && { until: ends.toISOString() }), reason } })
      return null
    }, 'budgets.give')
    if (why === null) {
      this.options.onMore?.()
      await this.wakeRests(areaId)
    }
    return why === null || why === 'again' ? { kind: 'given', isNew: why === null } : { kind: 'refused', why }
  }

  // --- For a page ---------------------------------------------------------------------------------------------------------------------------

  /** Everything about the budgets of an area as they are now, without those of the agents for visitors, which stand on a page of their own. */
  async list(areaId: string): Promise<{ timeZone: string; budgets: BudgetToSee[] } | null> {
    const there = await this.ready(areaId)
    if (!there) return null
    const { budgets, timeZone } = there
    const now = this.options.clock.now()
    const all = Object.entries(budgets).filter(([id]) => isOnPages(id)).map(([id, budget]) => ({ id, budget, window: windowFor(budget, now, timeZone) }))
    const keysOf = (name: 'key' | 'mark'): string[] => [...new Set(all.map(({ window }) => window[name]))]
    return this.options.store.inArea(areaId, async (tx) => {
      const asked = all.filter(({ budget }) => !isForEach(budget)).map((one): Asked => ({ ...one, subject: subjectOfAll(one.budget) }))
      const lines = await listBudgetLines(tx)
      const [marks, extras] = [await listBudgetMarks(tx, keysOf('mark')), await listBudgetExtras(tx, keysOf('key'), now)]
      const resting = await listBudgetRests(tx, now)
      // of a budget for each of them: those who have used the most, and all for whom a run waits
      const highest = new Map<string, { count: number; subjects: string[] }>()
      for (const { id, budget, window } of all.filter(({ budget }) => isForEach(budget))) {
        const top = await readBudgetSubjects(tx, { kind: kindOf(budget), what: whatOf(budget), from: window.from, to: window.to, ...(window.since && { since: window.since }) }, { without: withTheirOwn(budgets, budget), limit: TOP_SUBJECTS })
        const subjects = [...new Set([...[...lines, ...resting].filter((line) => line.budget === id).map(({ subject }) => subject), ...top.map(({ subject }) => subject)])]
        highest.set(id, { count: top[0]?.of ?? 0, subjects })
        // the empty one is the part of whoever has used nothing yet: with what was given to everybody
        asked.push(...['', ...subjects].map((subject) => ({ id, budget, subject, window })))
      }
      const standings = await this.standingsOf(tx, budgets, asked, now)
      const rooms = new Map<string, Date | null>()
      for (const one of asked) rooms.set(keyOf(one.id, one.subject), await this.roomAt(tx, budgets, one, standings.get(keyOf(one.id, one.subject))!))
      const see = ({ id, budget, window }: (typeof all)[number], subject: string): BudgetSeen => {
        const standing = standings.get(keyOf(id, subject))!
        const { whole } = standing
        const { use, limit, used, held } = ofWhole(standing)
        const line = lines.find((one) => one.budget === id && one.subject === subject)
        const isOfThis = (one: { budget: string; subject: string; window: string }, name: 'key' | 'mark'): boolean => one.budget === id && one.window === window[name] && (one.subject === subject || one.subject === '')
        const paused = resting.filter((one) => one.budget === id && one.subject === subject)
        const warned = marks.filter((one) => isOfThis(one, 'mark') && one.subject === subject && Number(one.limit) <= limit + DUST)
        return {
          subject, limit: plain(limit), used: whole ? plain(used) : use.used, guessed: use.guessed, held: use.held, isFull: used + DUST >= limit || (whole !== undefined && !whole.grows && standing.used + DUST >= standing.limit), hasNothingFree: used + held + DUST >= limit || (whole !== undefined && hasNothingFree(standing)),
          ...(whole && { share: { limit: plain(standing.limit), used: use.used, runtimes: whole.runtimes, grows: whole.grows } }),
          warnedAt: warned.findLast(({ mark, limit: of }) => mark === '80' && Number(of) >= limit - DUST)?.at ?? null, stoppedAt: warned.findLast(({ mark }) => mark === 'stopped')?.at ?? null,
          roomAt: rooms.get(keyOf(id, subject)) ?? null, waiting: line?.waiting ?? 0, waitingSince: line?.since ?? null, paused: new Set(paused.map(({ runId }) => runId)).size,
          given: extras.filter((one) => isOfThis(one, 'key') && one.what === whatOf(budget)),
        }
      }
      return {
        timeZone,
        budgets: all.map((one) => {
          const { id, budget, window } = one
          const each = highest.get(id)
          const base = { id, budget, what: whatOf(budget), window: { start: window.start, end: window.end }, rolls: rollsFor(budget.per) !== null, asksCalls: asksCalls(budget) }
          return each ? { ...base, all: null, each: { count: each.count, limit: plain(standings.get(keyOf(id, ''))!.limit), those: each.subjects.map((subject) => see(one, subject)) } } : { ...base, all: see(one, subjectOfAll(budget)), each: null }
        }),
      }
    }, 'budgets.list')
  }
}

const TOP_SUBJECTS = 20

/** One budget, or the part of one person or key in it, as it is now. */
export interface BudgetSeen {
  subject: string
  /** With what was given on top. */
  limit: string
  used: string
  /** The part of it for calls whose price nobody knows, at the price of the dearest model. */
  guessed: string
  held: string
  isFull: boolean
  /** Used up, or set aside: whoever comes now waits. */
  hasNothingFree: boolean
  warnedAt: Date | null
  stoppedAt: Date | null
  /** When there is room again by itself, of one that is used up: a window of the calendar begins anew, or enough has left one that rolls. */
  roomAt: Date | null
  waiting: number
  waitingSince: Date | null
  /** Runs at work that wait before their next call of a model. */
  paused: number
  given: Array<BudgetExtra & { byName: string | null }>
  /** Of a limit that Studio divides between several Runtimes: what this one may use of it, and has used. `limit` and `used` are those of all together, as far as they have told. */
  share?: { limit: string; used: string; runtimes: number; /** Studio can give it more. */ grows: boolean }
}

export interface BudgetToSee {
  id: string
  budget: AnyBudget
  what: BudgetWhat
  window: { start: Date; end: Date }
  /** Nothing begins anew at its end: what was used leaves it bit by bit. */
  rolls: boolean
  /** It is asked before each call of a model too. */
  asksCalls: boolean
  /** Null for a budget for each person or each key. */
  all: BudgetSeen | null
  /** `count`: how many have used something. `limit`: what each of them has, with what was given to everybody. `those`: for whom a run waits, and those who have used the most. */
  each: { count: number; limit: string; those: BudgetSeen[] } | null
}

const subjectOfAll = (budget: AnyBudget): string => (budget.for === 'package' ? budget.package! : budget.for === 'agent' ? `${budget.package}/${budget.agent}` : (oneOf(budget) ?? ''))

function stoppingBudgets(budgets: Budgets, run: RunOfBudgets, at: Date, timeZone: string): Asked[] {
  return Object.entries(budgets).flatMap(([id, budget]) => {
    const subject = budget.atEnd === 'warn' ? null : subjectOf(budget, budgets, run)
    return subject === null ? [] : [{ id, budget, subject, window: windowFor(budget, at, timeZone) }]
  })
}

/** Whose part of this budget a call of a model uses. What another package calls belongs to the budget of the one that calls too. */
function subjectOfCall(budget: AnyBudget, budgets: Budgets, { package: own, callers, personId, accessKey }: PayerOfRun, agentId: string | null): string | null {
  const of = (name: string, agents: readonly string[]): string | null => subjectOf(budget, budgets, { package: name, agents, personId, accessKey })
  const mine = of(own, agentId === null ? [] : [agentId])
  return mine ?? (kindOf(budget) === 'package' ? (callers.map((name) => of(name, [])).find((one) => one !== null) ?? null) : null)
}

/** What a run may use of this budget at most. */
const mostFor = ({ budget }: Asked, most: MostOfRun): number => {
  const what = whatOf(budget)
  if (what === 'runs') return 1
  const use = budget.for === 'agent' ? most.agents[budget.agent!]! : most
  return what === 'money' ? Number(use.usd) : use.tokens
}

const hasNothingFree = ({ limit, used, held }: Standing): boolean => used + held + DUST >= limit
/** Nobody of its line begins now. At the end of a budget that slows down, one begins when no other is at work. */
const isShutNow = ({ budget }: Asked, standing: Standing): boolean => hasNothingFree(standing) && (budget.atEnd !== 'slow' || standing.working > 0)

/**
 * A run that may use more than the whole budget begins alone, when nothing is set aside: else it would never begin. One that can use nothing of it never
 * waits; but what is closed is closed for it too, until somebody gives more.
 */
function hasRoom(standing: Standing, asked: Asked, most: MostOfRun): boolean {
  if (isClosedBudget(asked.budget) && standing.limit < DUST) return false
  const needs = mostFor(asked, most)
  if (needs === 0) return true
  if (standing.isClosed) return false
  if (asked.budget.atEnd === 'slow') return standing.used + standing.held + needs <= standing.limit + DUST || standing.working === 0
  if (hasNothingFree(standing)) return false
  return standing.used + standing.held + needs <= standing.limit + DUST || standing.held < DUST
}

function take(standing: Standing, asked: Asked, most: MostOfRun): void {
  standing.working += 1
  if (whatOf(asked.budget) === 'runs') standing.used += 1
  else standing.held += mostFor(asked, most)
}

function ownOfKey(asked: readonly Asked[], standings: ReadonlyMap<string, Standing>, most: MostOfRun, at: Date): (OwnBudget & { /** Until the time that runs is over. */ seconds: number }) | undefined {
  return asked
    .flatMap((one) => {
      const what = whatOf(one.budget)
      const { limit, used, held } = standings.get(keyOf(one.id, one.subject))!
      return one.budget.for !== 'access_key' || what === 'money' ? [] : [{ what: what as OwnBudget['what'], limit, left: leftOf(limit, used + held + mostFor(one, most)), seconds: secondsUntil(one.window.end, at) }]
    })
    .sort((a, b) => a.left / a.limit - b.left / b.limit)[0]
}

const plain = (value: number): string => String(Number(value.toFixed(9)))

/** Of a limit that Studio divides: how all Runtimes together stand. */
const ofWhole = (standing: Standing): Standing => (standing.whole ? { ...standing, limit: standing.whole.limit, used: standing.whole.used } : standing)

function stopWith({ id, budget, subject }: Asked, own: Standing, at: Date, until: Date): BudgetStop {
  // when all of it is used up, nobody needs to hear of shares
  const { whole } = own
  const isAll = whole !== undefined && whole.used + DUST >= whole.limit
  const { limit, used, held } = isAll ? ofWhole(own) : own
  return {
    budget: id, for: budget.for, ...(budget.package !== undefined && { package: budget.package }), ...(budget.agent !== undefined && { agent: budget.agent }), ...(budget.for === 'unit' && { unit: budget.unit }), subject, per: budget.per, what: whatOf(budget),
    limit: plain(limit), used: plain(used), held: plain(held), until: until.toISOString(), at: at.toISOString(), atEnd: budget.atEnd, ...(budget.says !== undefined && { says: budget.says }),
    ...(whole && !isAll && { share: { of: plain(whole.limit), runtimes: whole.runtimes, ...(whole.grows && { grows: true as const }) } }),
  }
}

const waitsFor = (stop: BudgetStop): WaitsFor => ({ budget: stop.budget, subject: stop.subject, said: stop as unknown as JsonObject })

const END: Record<Budget['atEnd'], string> = { warn: 'Nothing is held back.', slow: 'New runs go one at a time.', wait: 'New runs wait.', refuse: 'New runs are refused.' }

const isOnPages = (id: string): boolean => !id.startsWith(OF_PUBLIC)

function troubleOf(code: 'budget.near' | 'budget.used_up', { budget, id, subject, window }: Asked, standing: Standing, timeZone: string): string {
  const what = whatOf(budget)
  if (!isOnPages(id)) {
    const name = `The agent "${id.slice(OF_PUBLIC.length)}" for people without an account`
    return code === 'budget.near' ? `${name} has used at least 80 % of its budget for today.` : `${name} has used its budget for today, so nobody can begin a talk with it before tomorrow.`
  }
  const stop = stopWith({ id, budget, subject, window }, standing, window.start, window.end)
  const many = budget.for === 'person' ? 'person' : 'access key'
  const name = !isForEach(budget) && oneOf(budget) !== undefined ? `The budget "${id}" of one ${many} (${amountOf(what, stop.limit)} ${EVERY[budget.per]})` : isForEach(budget) ? `At least one ${many}: the budget of each ${many} (${amountOf(what, limitOfBudget(budget))} ${EVERY[budget.per]})` : `${nameOfBudget(stop)} (${amountOf(what, stop.limit)})`
  const next = sentenceOf({ ...stop, used: stop.limit }, { timeZone, does: 'refused' }).split('. ').at(-1)!
  return code === 'budget.near' ? `${name}: at least 80 % is used.` : `${name}: all of it is used. ${END[budget.atEnd]}${budget.atEnd === 'warn' || budget.atEnd === 'slow' || rollsFor(budget.per) !== null ? '' : ` ${next}`}`
}
const EVERY: Record<Budget['per'], string> = { hour: 'for each hour', day: 'for each day', week: 'for each week', month: 'for each month', any_60_minutes: 'in any 60 minutes', any_24_hours: 'in any 24 hours', any_7_days: 'in any 7 days' }
