/** The fields of "At most" (AUT-5): what is typed, what it means, and what is said of it. No React, no window. */
import { TASK_LIMIT_MAX, type RaisedLimits, type TaskLimitName, type TaskLimits, type TaskLimitsView } from '@nexgile/shared/automations/task-limits'
import { parseTypedDollars } from '@nexgile/shared/projects/usage'
import { readTypedNumber } from '@nexgile/ui/typed-number'
import { hostNow } from '@nexgile/ui/host-clock'

export type LimitNumber = Exclude<keyof TaskLimits, 'whenFull'>
export type RaisedNumber = keyof RaisedLimits
export const MONEY: ReadonlySet<LimitNumber> = new Set<LimitNumber>(['runUsd', 'monthUsd'])
/** In the order of the page. */
export const LIMIT_NUMBERS = ['runUsd', 'perHour', 'perDay', 'monthUsd', 'atOnce', 'offAfter'] as const satisfies readonly LimitNumber[]
export const RAISED_NUMBERS = ['perHour', 'perDay', 'monthUsd'] as const satisfies readonly RaisedNumber[]

/** What a person typed and did not save: only the fields that they touched. `base`: the limits that they saw then. */
export interface LimitsDraft {
  base: TaskLimits
  numbers: Partial<Record<LimitNumber, string>>
  whenFull?: TaskLimits['whenFull']
}

/** `typed`: an amount that can be read in two ways, such as `1.500`. */
export type FieldProblem = { key: 'number' | 'dollars' | 'least' | 'most'; max?: number; typed?: string }

/** A number of runs as it is typed: digits, with commas between groups of three. Empty is no limit. */
function parseCount(text: string): number {
  const cleaned = text.trim()
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(cleaned)) return NaN
  return Number(cleaned.replaceAll(',', ''))
}

/** What a field means. An empty one is no limit, and 0 lets nothing start. */
export function readField(name: LimitNumber, text: string): { value: number | null } | { problem: FieldProblem } {
  if (!text.trim()) return { value: null }
  const isMoney = MONEY.has(name)
  const value = isMoney ? parseTypedDollars(text) : parseCount(text)
  if (!Number.isFinite(value) || value < 0) return { problem: isMoney ? { key: 'dollars', ...(readTypedNumber(text).is === 'two_ways' && { typed: text }) } : { key: 'number' } }
  if (value > TASK_LIMIT_MAX[name]) return { problem: { key: 'most', max: TASK_LIMIT_MAX[name] } }
  if (name === 'offAfter' && value < 1) return { problem: { key: 'least' } }
  return { value: isMoney ? Math.round(value * 100) / 100 : value }
}

/** A limit as it stands in its field. */
export function fieldText(name: LimitNumber, value: number | null): string {
  if (value === null) return ''
  return MONEY.has(name) && (name === 'runUsd' || !Number.isInteger(value)) ? value.toFixed(2) : String(value)
}

export const same = (a: TaskLimits, b: TaskLimits): boolean => a.whenFull === b.whenFull && LIMIT_NUMBERS.every(name => a[name] === b[name])

/** The limits with what was typed; `problems` when some of it means nothing. */
export function readDraft(limits: TaskLimits, draft: LimitsDraft | null): { next: TaskLimits; problems: Partial<Record<LimitNumber, FieldProblem>>; isChanged: boolean } {
  const next = { ...limits, ...(draft?.whenFull ? { whenFull: draft.whenFull } : {}) }
  const problems: Partial<Record<LimitNumber, FieldProblem>> = {}
  for (const name of LIMIT_NUMBERS) {
    const text = draft?.numbers[name]
    if (text === undefined) continue
    const read = readField(name, text)
    if ('problem' in read) problems[name] = read.problem
    else next[name] = read.value
  }
  return { next, problems, isChanged: Object.keys(problems).length > 0 || !same(next, limits) }
}

/** The fields that a person typed in and that somebody else changed since: they have to see it before theirs goes over it. */
export function changedMeanwhile(limits: TaskLimits, draft: LimitsDraft): Array<LimitNumber | 'whenFull'> {
  return [
    ...LIMIT_NUMBERS.filter(name => draft.numbers[name] !== undefined && limits[name] !== draft.base[name]),
    ...(draft.whenFull !== undefined && limits.whenFull !== draft.base.whenFull ? (['whenFull'] as const) : []),
  ]
}

export interface FullChip {
  /** `automations.limits.full.<by>` */
  by: TaskLimitName | 'zero'
  count: number
  /** They wait; else they were skipped. */
  waits: boolean
  until: string | null
}

/**
 * The limit that holds the task back, with how many starts it cost in its own time: "Hour is full: 3 were skipped". `platformSkips`: all that
 * the platform skipped while the workspace slept, which hears of the last of them a little later.
 */
export function fullChip({ full, skipped, use, platformSkips }: Pick<TaskLimitsView, 'full' | 'skipped' | 'use' | 'platformSkips'>, platformTotal: number | null, waitingOutside = 0): FullChip | null {
  if (!full) return null
  const { by, until, waits } = full
  const isZero = until === null && !waits && by !== 'unknown'
  const late = Math.max(0, (platformTotal ?? 0) - platformSkips)
  const count = waits ? use.waiting + waitingOutside : (by === 'hour' ? skipped.hour : by === 'month' ? skipped.month : skipped.day) + late
  return { by: isZero ? 'zero' : by, count, waits, until }
}

/** What "Raise for today" sends: the fields that let more happen than the limit does. Null when none of them does. */
export function raisedOf(limits: TaskLimits, texts: Record<RaisedNumber, string>): RaisedLimits | null {
  const raised: RaisedLimits = {}
  for (const name of RAISED_NUMBERS) {
    const read = readField(name, texts[name])
    const limit = limits[name]
    if ('problem' in read || limit === null || (read.value !== null && read.value <= limit)) continue
    raised[name] = read.value
  }
  return Object.keys(raised).length > 0 ? raised : null
}

/** An amount beside the words "US dollars": cents, or 4 places below a cent. */
export function amountOf(value: number, language: string | undefined): string {
  const places = value > 0 && value < 0.01 ? 4 : Number.isInteger(value) ? 0 : 2
  return new Intl.NumberFormat(language, { minimumFractionDigits: places, maximumFractionDigits: places }).format(value)
}

/** The time alone for a moment of today, with the day for a later one, on the clock of the person who reads it. */
export function momentOf(at: string, language: string | undefined, now = hostNow()): string {
  const day = new Date(at)
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
  return new Intl.DateTimeFormat(language, day.toDateString() === new Date(now).toDateString() ? time : { month: 'short', day: 'numeric', ...time }).format(day)
}
