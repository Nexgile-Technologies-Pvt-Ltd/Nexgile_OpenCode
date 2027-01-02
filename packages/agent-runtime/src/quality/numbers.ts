/**
 * What the scores of a sample say about an agent (QUA-2, #2042), without a database and without a model. A few runs that were judged badly can be
 * chance, so somebody is warned only when that cannot be the reason. docs/agents/quality.md says it in words.
 */
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import type { KindDayRow, QualityDayRow } from '../store/index.ts'
import type { ModelChange } from './model-changes.ts'
import type { LotOfSetting } from './setting.ts'

/** All judges are brought to this scale, so that an agent can have several of them, and have others next month. */
export const LOWEST = 1
export const HIGHEST = 5
export const scoreOn = (result: number, { least, most }: { least: number; most: number }): number => LOWEST + ((HIGHEST - LOWEST) * (result - least)) / (most - least)

/** As it is shown and kept: 4.3. Sums are made of the numbers before they are rounded. */
export const meanOf = (numbers: readonly number[]): number => numbers.reduce((sum, one) => sum + one, 0) / numbers.length

type Counted = Pick<QualityDayRow, 'judged' | 'sum' | 'squares'>
export interface Average {
  judged: number
  mean: number
  /** How far the average may lie from that of all runs, by chance: its standard error. */
  error: number
}

/** Runs that are all judged alike still say little when there are few of them. */
const LEAST_SPREAD = 0.5

/** Null: nothing was judged. */
export function averageOf(rows: readonly Counted[]): Average | null {
  const [judged, sum, squares] = rows.reduce(([a, b, c], row) => [a + row.judged, b + row.sum, c + row.squares], [0, 0, 0])
  if (judged === 0) return null
  const mean = sum / judged
  const spread = judged < 2 ? LEAST_SPREAD : Math.sqrt(Math.max(0, (squares - judged * mean * mean) / (judged - 1)))
  return { judged, mean, error: Math.max(spread, LEAST_SPREAD) / Math.sqrt(judged) }
}

/**
 * The calls of all tools of a day as one number. Of a tool that is used rarely nearly every call is judged, and of a frequent one a few in a hundred, so each tool counts by how often it was called.
 * What is left is how good an average call was.
 */
export function acrossTools(rows: readonly KindDayRow[]): QualityDayRow[] {
  return [...Map.groupBy(rows, ({ day, package: name, agent, version }) => JSON.stringify([day, name, agent, version])).values()].map((its) => {
    const sum = (of: (row: KindDayRow) => number, some: readonly KindDayRow[] = its): number => some.reduce((all, row) => all + of(row), 0)
    const seen = its.filter(({ judged }) => judged > 0)
    const [judged, there] = [sum((row) => row.judged), sum((row) => row.runs, seen)]
    const share = (of: (row: KindDayRow) => number): number => (there === 0 ? 0 : (judged * sum((row) => (of(row) / row.judged) * row.runs, seen)) / there)
    return {
      ...its[0]!, runs: sum((row) => row.runs), chosen: sum((row) => row.chosen), judged, waits: sum((row) => row.waits), leftOut: sum((row) => row.leftOut), noResult: sum((row) => row.noResult), low: sum((row) => row.low), critical: sum((row) => row.critical),
      sum: share((row) => row.sum), squares: share((row) => row.squares), marksGood: 0, marksBad: 0, problem: its.findLast(({ problem }) => problem !== null)?.problem ?? null, warned: its.find(({ warned }) => warned !== null)?.warned ?? null,
    }
  })
}

/** Fewer runs say nothing about an agent. */
export const LEAST_JUDGED = 5
/** So many standard errors. With them, chance alone warns in fewer than one of a hundred months, also when three runs a day are judged. A release is looked at again on each of its days, so it takes more. */
const SURE = { under: 2.5, fell: 4 }
/** By so much of five the average has to fall after a release. */
export const FALLS_BY = 0.5
/** Days of the calendar that are looked at: when few runs are judged, a sum of two days says nothing yet. */
const DAYS_TOGETHER = [2, 3, 4, 5, 7, 10, 14] as const
/** What an agent did before a release is compared with what it did after it. */
const DAYS_BEFORE = 30
/** For so long after its first day somebody is told that a release made it worse. Then it is how the agent is. */
const DAYS_AFTER = 14
export const DAYS_LOOKED_AT = DAYS_BEFORE + DAYS_AFTER

export type QualityWarning =
  /** The average of the last `days` days is under the limit of the settings. One of these days can be over it. */
  | { why: 'under'; day: string; version: string; days: number; judged: number; average: number; limit: number }
  /** Since this release, whose first day was `since`, the work is worse than it was. With `model` it is the same release, and since that day another model answers behind a name. */
  | { why: 'fell'; day: string; version: string; since: string; judged: number; average: number; before: number; beforeVersion: string; model?: Omit<ModelChange, 'at' | 'day'> }

const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000
export const round1 = (score: number): number => Math.round(score * 10) / 10

/** The days of one agent that are judged to their end, the oldest first. */
export type DayOfAgent = Pick<QualityDayRow, 'day' | 'version' | 'judged' | 'sum' | 'squares' | 'waits'> & {
  /** Since when the release is here. It says which one of two of the same day is the newer one. */
  installedAt: Date | null
}

/**
 * The days that nothing can change any more. When the judges are not through with the newest one, it says nothing yet: what is left of it can lie
 * on the one side or on the other.
 */
export function finishedDays<T extends DayOfAgent>(rows: readonly T[]): T[] {
  const waits = new Set(rows.filter((row) => row.waits > 0).map(({ day }) => day))
  return rows.filter(({ day }) => !waits.has(day))
}

/** Whether the average of the last days is under this limit. The newest days have to be under it by themselves, so that an agent that was repaired is not told of for weeks. */
export function isUnder(rows: readonly DayOfAgent[], limit: number): Extract<QualityWarning, { why: 'under' }> | null {
  const last = rows.findLast(({ judged }) => judged > 0)
  if (!last) return null
  const newest = dayNumber(last.day)
  let isFirst = true
  for (const days of DAYS_TOGETHER) {
    const its = rows.filter(({ day, judged }) => judged > 0 && dayNumber(day) > newest - days)
    const average = averageOf(its)
    // one day alone can have had its reason
    if (!average || average.judged < LEAST_JUDGED || new Set(its.map(({ day }) => day)).size < 2) continue
    if (isFirst && average.mean >= limit) return null
    isFirst = false
    if (average.mean + SURE.under * average.error < limit) return { why: 'under', day: last.day, version: last.version, days, judged: average.judged, average: average.mean, limit }
  }
  return null
}

/** By more than what nobody would notice, and by more than chance makes. */
const isLess = (before: Average, after: Average): boolean => before.mean - after.mean > FALLS_BY && before.mean - after.mean > SURE.fell * Math.hypot(before.error, after.error)

/** Whether the work became worse with a release that is still at work. */
export function fellAfterRelease(rows: readonly DayOfAgent[]): QualityWarning | null {
  if (rows.length === 0) return null
  const newest = dayNumber(rows.at(-1)!.day)
  // in the order in which they came to work here
  const releases = new Map<string, { version: string; first: number; installed: number; last: number }>()
  for (const { day, version, installedAt } of rows) {
    const known = releases.get(version)
    if (known) known.last = dayNumber(day)
    else releases.set(version, { version, first: dayNumber(day), installed: installedAt?.getTime() ?? 0, last: dayNumber(day) })
  }
  const inOrder = [...releases.values()].toSorted((a, b) => a.first - b.first || a.installed - b.installed)
  for (const [index, { version, first, last }] of [...inOrder.entries()].toReversed()) {
    const earlier = new Set(inOrder.slice(0, index).map((one) => one.version))
    if (earlier.size === 0 || newest - first >= DAYS_AFTER || newest - last > 1) continue
    const after = averageOf(rows.filter((row) => row.version === version))
    const before = averageOf(rows.filter((row) => earlier.has(row.version) && dayNumber(row.day) >= first - DAYS_BEFORE && dayNumber(row.day) <= first))
    if (!after || !before || after.judged < LEAST_JUDGED || before.judged < LEAST_JUDGED) continue
    if (!isLess(before, after)) continue
    const day = (number: number): string => new Date(number * 86_400_000).toISOString().slice(0, 10)
    return { why: 'fell', day: day(last), version, since: day(first), judged: after.judged, average: after.mean, before: before.mean, beforeVersion: inOrder[index - 1]!.version }
  }
  return null
}

/**
 * Whether the work became worse since another model answers for the agent, or judges it. Only releases that worked on both sides of that day say it: what came with a new one is the doing of the
 * release. The day itself has answers of both models, and says nothing.
 */
export function fellAfterModel(rows: readonly DayOfAgent[], changes: readonly ModelChange[]): QualityWarning | null {
  if (rows.length === 0) return null
  const newest = dayNumber(rows.at(-1)!.day)
  for (const { at: _, day, ...model } of changes.toReversed()) {
    const change = dayNumber(day)
    if (change > newest || newest - change >= DAYS_AFTER) continue
    const [early, late] = [rows.filter((row) => dayNumber(row.day) < change && dayNumber(row.day) >= change - DAYS_BEFORE), rows.filter((row) => dayNumber(row.day) > change)]
    const worksOn = new Set(early.filter(({ version }) => late.some((row) => row.version === version)).map(({ version }) => version))
    const [before, after] = [averageOf(early.filter(({ version }) => worksOn.has(version))), averageOf(late.filter(({ version }) => worksOn.has(version)))]
    if (!before || !after || after.judged < LEAST_JUDGED || before.judged < LEAST_JUDGED || !isLess(before, after)) continue
    const last = late.findLast(({ version }) => worksOn.has(version))!
    return { why: 'fell', day: last.day, version: last.version, since: day, judged: after.judged, average: after.mean, before: before.mean, beforeVersion: last.version, model }
  }
  return null
}

/** Both can be true, and each of them is a problem of its own. Of a release and a model that came close to each other, the model is named: about it the same release was asked before and after. */
export function warningsOf(rows: readonly DayOfAgent[], { warnUnder, changes = [] }: { warnUnder?: number | undefined; changes?: readonly ModelChange[] | undefined }): QualityWarning[] {
  const done = finishedDays(rows)
  return [warnUnder === undefined ? null : isUnder(done, warnUnder), fellAfterModel(done, changes) ?? fellAfterRelease(done)].filter((one) => one !== null)
}

/** Runs and answers are in one lot, and so are their numbers, as they were before there were kinds. */
export const isTogether = ({ covers }: Pick<LotOfSetting, 'covers'>): boolean => covers.length > 1
export interface WarningOfLot {
  /** Empty: about runs and answers together. */
  about: { kind?: WorkKind; tool?: string }
  warning: QualityWarning
}
/** What somebody has to know about the work of one lot. `together`: the days of runs and answers; `apart`: those of each kind and tool. Both of one agent, and without today. */
export function warningsOfLot(lot: Pick<LotOfSetting, 'kind' | 'covers' | 'warnUnder'>, { together, apart, changes }: { together: readonly DayOfAgent[]; apart: readonly KindDayRow[]; changes?: readonly ModelChange[] }): WarningOfLot[] {
  const { kind, warnUnder } = lot
  const inThese = (rows: readonly DayOfAgent[], about: WarningOfLot['about']) => warningsOf(rows, { warnUnder, changes }).map((warning) => ({ about, warning }))
  if (isTogether(lot)) return inThese(together, {})
  const its = apart.filter((row) => row.kind === kind)
  // each tool stands for itself: one that is used rarely would be lost among the others
  return kind === 'call' ? [...Map.groupBy(its, ({ tool }) => tool)].flatMap(([tool, rows]) => inThese(rows, { kind, tool })) : inThese(its, { kind })
}

export interface WeekOfAgent {
  /** Of the last seven days. */
  runs: number
  judged: number
  average: number | null
  /** By how much it changed: since a release that made it worse, or since the seven days before. Null: there is nothing to compare it with. */
  change: { by: number; since: string | null } | null
}

/** What a page says first about an agent. `today` is not over, so its days end before it. */
export function weekOf(rows: readonly DayOfAgent[], runsOf: (row: DayOfAgent) => number, today: string, warnings: readonly QualityWarning[]): WeekOfAgent {
  const end = dayNumber(today)
  const between = (from: number, to: number) => rows.filter(({ day }) => dayNumber(day) >= end - from && dayNumber(day) < end - to)
  const week = between(7, 0)
  const [now, before] = [averageOf(week), averageOf(between(14, 7))]
  const fell = warnings.find((one) => one.why === 'fell')
  const change = fell
    ? { by: round1(round1(fell.average) - round1(fell.before)), since: fell.since }
    : now && before && now.judged >= LEAST_JUDGED && before.judged >= LEAST_JUDGED ? { by: round1(round1(now.mean) - round1(before.mean)), since: null } : null
  return { runs: week.reduce((sum, row) => sum + runsOf(row), 0), judged: now?.judged ?? 0, average: now && round1(now.mean), change }
}
