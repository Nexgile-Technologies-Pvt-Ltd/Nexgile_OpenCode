/**
 * What the budgets of an organisation allow (CTL-1, docs/cloud/budgets.md): pure functions of what the database holds, so that each rule is tested by
 * itself (`__tests__/budget-rules.test.ts`). Amounts are whole millionths of a US dollar.
 */
import type { BudgetPeriod, BudgetScope, BudgetState, BudgetWork, SpendWork } from '@nexgile/platform-client'
import type { Span } from './local-days.ts'

export const MICRO = 1_000_000
export const toMicro = (usd: number): number => Math.round(usd * MICRO)
/** Dollars with four digits behind the point, as every other amount of an agent. */
export const toUsd = (micro: number): number => Math.round(micro / 100) / 10_000

export interface BudgetRow {
  id: string
  /** `group`: what the people of a group share (CTL-2). */
  scope: BudgetScope | 'group'
  userId: string | null
  work: BudgetWork
  period: BudgetPeriod
  /** Null: no limit (an exception). With what was given on top. */
  amount: number | null
  warnPercent: number
  version: number
  updatedAt: Date
  /** The group that it is of: what its people share (`group`), or what each of them has in place of what holds for each person (`each_person`). */
  group?: { id: string; name: string; ownerId: string | null }
  /** Of `amount`, what somebody was given on top for a while. */
  raised?: number
}

/** One that is written down by itself: for each person, for one of them, or for the organisation. Those of groups have their own table. */
export type OwnBudgetRow = BudgetRow & { scope: BudgetScope }

/** A budget of a group (CTL-2). */
export interface GroupBudgetRow {
  id: string
  groupId: string
  /** `shared`: one amount for all of them together; `each`: one for each of them. */
  share: 'shared' | 'each'
  work: BudgetWork
  period: BudgetPeriod
  amount: number
  warnPercent: number
  version: number
  /** Who decides when somebody asks for more; null: whoever may manage budgets. */
  ownerId: string | null
  createdAt: Date
  updatedAt: Date
}

/** What was given on top of a budget and holds now: of the budget of this person, group or organisation for this work and period, whichever that is by now. */
export interface Raise {
  scope: 'person' | 'group' | 'organization'
  userId: string
  groupId: string | null
  work: BudgetWork
  period: BudgetPeriod
  microusd: number
}

/** What there is besides the budgets of the organisation and of its people. */
export interface MoreRules {
  groups: readonly GroupBudgetRow[]
  raises: readonly Raise[]
  place: { groups: ReadonlyArray<{ id: string; name: string }>; counts: { id: string; name: string } | null }
}
const NO_MORE: MoreRules = { groups: [], raises: [], place: { groups: [], counts: null } }

const DAYS = { day: 1, week: 7, month: 365.25 / 12 } as const
/** To compare amounts of different periods. */
export const perDay = (b: Pick<GroupBudgetRow, 'amount' | 'period'>): number => b.amount / DAYS[b.period]

/** Of the values that somebody's groups have for each of their people, the largest; of two that are the same the older one. */
export function largestEach(groups: readonly GroupBudgetRow[], in_: ReadonlyArray<{ id: string }>, work: BudgetWork): GroupBudgetRow | null {
  const mine = groups.filter((b) => b.share === 'each' && b.work === work && in_.some((g) => g.id === b.groupId))
  return mine.sort((a, b) => perDay(b) - perDay(a) || a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))[0] ?? null
}

/**
 * The budgets that hold for work of this kind for this person (null: for nobody, so only the organisation's). An exception stands in place of what each person
 * has for the same kind of work, whatever its period is: "Mia has 300 a month" and not also "25 a day". So does what each of a group has, where the person has
 * no exception: the largest one of their groups. What a group shares holds besides, for the one group that the person counts in.
 */
export function budgetsFor(rows: readonly BudgetRow[], userId: string | null, work: SpendWork, more: MoreRules = NO_MORE): BudgetRow[] {
  return ownBudgets(rows, userId, more).filter((b) => b.work === 'all' || b.work === work)
}

/** Every budget that some work of this person counts in, with what was given on top. */
export function ownBudgets(rows: readonly BudgetRow[], userId: string | null, more: MoreRules = NO_MORE): BudgetRow[] {
  const exceptions = new Set(userId === null ? [] : rows.filter((b) => b.scope === 'person' && b.userId === userId).map((b) => b.work))
  const { groups, place } = more
  const each = userId === null ? [] : [...new Set(groups.map((b) => b.work))].filter((work) => !exceptions.has(work)).flatMap((work) => largestEach(groups, place.groups, work) ?? [])
  const shared = userId === null ? [] : groups.filter((b) => b.share === 'shared' && b.groupId === place.counts?.id)
  const held = rows.filter((b) => {
    if (b.scope === 'organization') return true
    if (userId === null) return false
    return b.scope === 'person' ? b.userId === userId : !exceptions.has(b.work) && !each.some((g) => g.work === b.work)
  })
  const ofGroup = (b: GroupBudgetRow): BudgetRow => ({
    id: b.id,
    scope: b.share === 'shared' ? 'group' : 'each_person',
    userId: null,
    work: b.work,
    period: b.period,
    amount: b.amount,
    warnPercent: b.warnPercent,
    version: b.version,
    updatedAt: b.updatedAt,
    group: { id: b.groupId, name: place.groups.find((g) => g.id === b.groupId)?.name ?? '', ownerId: b.ownerId },
  })
  return [...held, ...each.map(ofGroup), ...shared.map(ofGroup)].map((b) => raisedBy(b, userId, more.raises))
}

/** Whose sum a budget counts, as a request for more names it. */
export const subjectScope = (b: Pick<BudgetRow, 'scope'>): Raise['scope'] => (b.scope === 'organization' || b.scope === 'group' ? b.scope : 'person')

/** The budget with what was given on top and holds now. */
export function raisedBy(b: BudgetRow, userId: string | null, raises: readonly Raise[]): BudgetRow {
  const scope = subjectScope(b)
  const raised = raises
    .filter((r) => r.scope === scope && r.work === b.work && r.period === b.period && (scope === 'organization' || (scope === 'group' ? r.groupId === b.group?.id : r.userId === (b.userId ?? userId))))
    .reduce((n, r) => n + r.microusd, 0)
  return raised === 0 || b.amount === null ? b : { ...b, amount: b.amount + raised, raised }
}

export interface Standing {
  budget: BudgetRow & { amount: number }
  span: Span
  /** What was recorded, and what runners said they used and did not record yet. */
  used: number
  /** What calls that go on now may still use up. */
  held: number
}

export const stateOf = (used: number, amount: number | null, warnPercent: number): BudgetState => {
  if (amount === null) return 'ok'
  if (used >= amount) return 'ended'
  return used * 100 >= amount * warnPercent ? 'warned' : 'ok'
}

/**
 * How far calls that go on at the same time may go over a budget together, if each of them costs the most it can: 1 % of the budget, or up to half a dollar
 * (never more than a tenth of a small budget). Without it, the last dollars of a budget would be used up by one call at a time.
 */
export const slackOf = (amount: number): number => Math.max(Math.floor(amount / 100), Math.min(MICRO / 2, Math.floor(amount / 10)))

/** What a runner gets on top of what its next call can cost, so that it can go on for a moment when the platform does not answer. */
export const smallAmountOf = (amount: number, room: number): number => Math.max(0, Math.min(MICRO / 4, Math.floor(amount / 100), Math.floor(room / 10)))

export type Decision = { state: 'granted'; extra: number } | { state: 'wait' } | { state: 'ended'; by: Standing }

const WIDER: Readonly<Record<BudgetRow['scope'], number>> = { person: 0, each_person: 0, group: 1, organization: 2 }

/** The ended one that ends last: with it over, the others are over too, or have a new period. */
export function endedOf(standings: readonly Standing[]): Standing | null {
  return standings.filter((s) => s.used >= s.budget.amount).sort((a, b) => b.span.end.getTime() - a.span.end.getTime() || WIDER[a.budget.scope] - WIDER[b.budget.scope])[0] ?? null
}

/**
 * Whether a call that can cost `need` may start.
 * - A budget that is used up ends it, whatever the call costs.
 * - What is left must hold everything that goes on now and this call at its most (with the slack). If not, it waits: calls mostly cost less than they can, and
 *   what they did not use comes back when they end.
 * - Alone, a call may always start while anything is left, also one that costs more than the whole budget: else a small budget would allow nothing at all.
 */
export function decide(standings: readonly Standing[], need: number): Decision {
  const by = endedOf(standings)
  if (by) return { state: 'ended', by }
  let extra = Number.POSITIVE_INFINITY
  for (const { budget, used, held } of standings) {
    const room = budget.amount - used - held
    if (need > room + slackOf(budget.amount) && held > 0) return { state: 'wait' }
    extra = Math.min(extra, smallAmountOf(budget.amount, room - need))
  }
  return { state: 'granted', extra: Number.isFinite(extra) ? extra : MICRO / 4 }
}
