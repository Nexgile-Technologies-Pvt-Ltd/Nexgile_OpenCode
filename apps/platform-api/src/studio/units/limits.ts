/**
 * Limits of units over several Runtimes (BLD-10, docs/agents/units.md#limits-over-several-runtimes): what holds now, which Runtimes share it, and what
 * each of them is told next. Without a database: limits-store.ts keeps it, limit-desk.ts asks for it, and divide.ts does the sums.
 */
import { studioLimitId, type StudioLinkLimit, type StudioLinkLimitNow, type StudioLinkShare } from '@nexgile/agent-spec/studio-link'
import { type StudioUnitLimit, type StudioUnitLimitPer, type StudioUnitLimitWhat, type StudioUnitRuleLayer } from '@nexgile/platform-client'
import { couldHave, divided, heardFrom, type Holder, isShort, mostOf, moved } from './divide.ts'
import type { RuleSetRow } from './rules-store.ts'

/** A Runtime that works asks at least twice in this time. One that was not heard for longer goes on with what it holds. */
export const AWAY_MS = 60_000
/** Studio and the Runtimes count money in millionths of a US dollar. */
const DOLLAR = 1_000_000
const HOUR = 3_600_000
/** How long a time is at most, with the day on which the clocks go back. */
const LONGEST: Record<StudioUnitLimitPer, number> = { hour: HOUR, day: 25 * HOUR, week: 169 * HOUR, month: 745 * HOUR, any_60_minutes: HOUR, any_24_hours: 24 * HOUR, any_7_days: 168 * HOUR }

export const inWhole = (what: StudioUnitLimitWhat, amount: string): number => (what === 'money' ? Math.round(Number(amount) * DOLLAR) : Number(amount))
/** As a person reads it: `20.5`, `30000`. */
export const inWords = (what: StudioUnitLimitWhat, amount: number): string => (what === 'money' ? String(amount / DOLLAR) : String(amount))

/** One limit of one set of rules. Each of them holds by itself. */
export interface DividedLimit {
  id: string
  of: RuleSetRow['unit']
  layer: StudioUnitRuleLayer
  limit: StudioUnitLimit
  /** In whole numbers, with what is there on top now. */
  amount: number
}

const isNow = ({ more }: StudioUnitLimit, now: number): boolean => more !== undefined && Date.parse(more.until) > now

/** Every limit that somebody has written, as it is at this moment. */
export const limitsOf = (sets: ReadonlyArray<Pick<RuleSetRow, 'unit' | 'layer' | 'rules'>>, now: number): DividedLimit[] =>
  sets.flatMap(({ unit, layer, rules }) => rules.limits.map((limit) => ({
    id: studioLimitId(unit?.id ?? null, layer, limit.per, limit.what), of: unit, layer, limit,
    amount: inWhole(limit.what, limit.amount) + (isNow(limit, now) ? inWhole(limit.what, limit.more!.amount) : 0),
  })))

/** The same for a Runtime. `packages`: whose runs count for it there, null for all of them. */
export const forRuntime = ({ id, of, limit, amount }: DividedLimit, packages: string[] | null, now: number): StudioLinkLimit => ({
  id, unit: of?.name ?? null, per: limit.per, what: limit.what, amount, atEnd: limit.atEnd, timeZone: limit.timeZone, packages,
  ...(limit.says !== undefined && { says: limit.says }), ...(isNow(limit, now) && { more: { amount: inWhole(limit.what, limit.more!.amount), until: limit.more!.until } }),
})

/** A Runtime that goes by a share of a limit. Its `id` is that of the Runtime. */
export interface ShareRow extends Omit<Holder, 'isAway' | 'isIdle'> {
  /** Until when `used` counts. Null: the time rolls, and it is what the Runtime said last. */
  usedUntil: Date | null
  /** When it was heard last. */
  toldAt: Date
  /** It does not belong to the limit any more: until then nobody else gets what it holds. */
  leavesAt: Date | null
}

/** One that belongs to a limit now. */
export interface Member {
  id: string
  /** Its unit is another one, and it runs none of the packages of this one. */
  isIdle: boolean
  /** It is there, so it can get a share if it has none. */
  isHere: boolean
}

export interface SaidOfLimits {
  runtimeId: string
  limits: readonly StudioLinkLimitNow[]
}

/** What was used in a time that is over is nothing in the one that runs. Of a time that rolls, everything has left it once the Runtime was not heard for as long as it is. */
const isOver = ({ usedUntil, toldAt }: Pick<ShareRow, 'usedUntil' | 'toldAt'>, per: StudioUnitLimitPer, now: number): boolean => (usedUntil?.getTime() ?? toldAt.getTime() + LONGEST[per]) <= now

const holderOf = (per: StudioUnitLimitPer, now: number, members: ReadonlyMap<string, Member>) => (row: ShareRow): Holder => {
  const used = usedNow(row, per, now)
  return {
    id: row.id, share: row.share, number: row.number, target: row.target, holds: row.holds, used, wants: used === 0 && isOver(row, per, now) ? 0 : row.wants,
    isAway: row.leavesAt !== null || now - row.toldAt.getTime() > AWAY_MS, isIdle: members.get(row.id)?.isIdle ?? false,
  }
}

/** What one Runtime has said of this limit. One that says nothing of it does not go by it: it has not heard of it yet, or belongs to it no more. */
function heard(row: ShareRow, { limits }: SaidOfLimits, id: string, now: number): ShareRow {
  const toldAt = new Date(now)
  const one = limits.find((limit) => limit.id === id)
  if (!one) return row.leavesAt === null ? { ...row, toldAt } : { ...row, toldAt, share: 0, target: 0, holds: 0 }
  const { share, number, holds, used, wants } = heardFrom({ ...row, isAway: false }, one)
  return { ...row, toldAt, share, number, holds, used, wants, usedUntil: one.until === null ? null : new Date(one.until) }
}

const total = (list: readonly number[]): number => list.reduce((sum, one) => sum + one, 0)

/** Whether the shares have to be divided anew: somebody is new or away, the limit is another one, or one of them needs more than it has while others do not need theirs. */
function isDue(limit: number, holders: readonly Holder[]): boolean {
  const here = holders.filter(({ isAway }) => !isAway)
  if (here.some(({ number }) => number === 0)) return true
  const all = total(here.map(({ target }) => target)) + total(holders.filter(({ isAway }) => isAway).map(mostOf))
  if (all > limit) return here.some(({ target }) => target > 0)
  return (all < limit && here.some(({ isIdle }) => !isIdle)) || isShort(limit, holders)
}

/**
 * The shares of one limit after what `said` tells, one round further. Doing it again without anything new changes nothing. All that anybody can go by is
 * never more than the limit, unless it was lowered under what somebody holds already.
 */
export function settled({ id, limit: { per }, amount }: DividedLimit, rows: readonly ShareRow[], { members, said, now }: { members: ReadonlyMap<string, Member>; said?: SaidOfLimits; now: number }): ShareRow[] {
  const at = new Date(now)
  const known = rows
    .map((row): ShareRow => (members.has(row.id) ? { ...row, leavesAt: null } : { ...row, leavesAt: row.leavesAt ?? (row.usedUntil !== null && row.usedUntil > at ? row.usedUntil : new Date(now + LONGEST[per])) }))
    .map((row) => (said?.runtimeId === row.id ? heard(row, said, id, now) : row))
    .filter(({ leavesAt }) => leavesAt === null || leavesAt > at)
  const isThere = new Set(known.map((row) => row.id))
  const fresh = [...members.values()].filter((member) => member.isHere && !isThere.has(member.id)).map((member): ShareRow => {
    const row: ShareRow = { id: member.id, share: 0, number: 0, target: 0, holds: 0, used: 0, wants: 0, usedUntil: null, toldAt: at, leavesAt: null }
    return said?.runtimeId === member.id ? heard(row, said, id, now) : row
  })
  const all = [...known, ...fresh].sort((a, b) => (a.id < b.id ? -1 : 1))
  const holders = all.map(holderOf(per, now, members))
  const next = moved(amount, isDue(amount, holders) ? divided(amount, holders) : holders)
  return all.map((row, index) => {
    const { share, number, target, holds } = next[index]!
    return { ...row, share, number, target, holds }
  })
}

/** What a Runtime is told of its share. */
export function shareFor({ id, amount, limit: { per } }: DividedLimit, rows: readonly ShareRow[], runtimeId: string, { members, now }: { members: ReadonlyMap<string, Member>; now: number }): StudioLinkShare | null {
  const holders = rows.map(holderOf(per, now, members))
  const one = holders.find((holder) => holder.id === runtimeId)
  if (!one || one.number === 0 || one.isAway) return null
  return { id, number: one.number, share: one.share, most: couldHave(amount, holders, runtimeId), elsewhere: total(holders.filter((holder) => holder.id !== runtimeId).map(({ used }) => used)), runtimes: holders.length }
}

/** How a Runtime goes by its share, for whoever looks at the limit. */
export const stateOfShare = ({ share, holds, toldAt, leavesAt }: ShareRow, now: number): 'goes' | 'told' | 'away' | 'leaves' =>
  leavesAt !== null ? 'leaves' : now - toldAt.getTime() > AWAY_MS ? 'away' : holds > share ? 'told' : 'goes'
/** What was used in the time that runs now. */
export const usedNow = (row: Pick<ShareRow, 'used' | 'usedUntil' | 'toldAt'>, per: StudioUnitLimitPer, now: number): number => (isOver(row, per, now) ? 0 : row.used)
