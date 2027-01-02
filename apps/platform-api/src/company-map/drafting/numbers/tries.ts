/**
 * DRF-2 (#2447): trying a number before anybody reads it: what it gives for a month that is over, beside what the place gives where it was found (docs/cloud/company-map-drafts.md).
 *
 * Both are questions of the person who started the run, and go the two ways that every question goes: a statement over the place through `ask`, and the number through `askAcross`, with its
 * rights, its limits and its record. Each of them gives one value for each time, and no row.
 */
import type { SaidNumber } from '@nexgile/agent-ontology/from-queries'
import { ConnectionLost, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { type Days, daysOf, type PlaceNumber } from '@nexgile/agent-ontology/drafting/numbers'
import { by, type Exact, exactOf, isAsWritten, minus, plus, times, writtenWith } from '@nexgile/agent-ontology/questions'
import type { BusinessObject, MapThing } from '@nexgile/agent-spec/schema'
import type { MAP_DRAFT_NOT_TRIED } from '@nexgile/platform-client'
import { WRITING } from '../../../data-connections/statement/systems.ts'
import { askAcross } from '../../across/ask.ts'
import { partWithout } from '../../across/asked.ts'
import { OVER_LIMITS } from '../../across/source.ts'
import { offersOf, questionFor } from '../../numbers/offers.ts'
import { DRAFT_TITLE, type DraftWork, NoDraft } from '../run.ts'
import { draftedMap, type NewNumber } from './map.ts'
import type { SourceOfNumbers } from './places.ts'

export type NotTried = (typeof MAP_DRAFT_NOT_TRIED)[number]
/** A value, and the days for which it holds. Null: for all there are. */
export interface Value { days: Days | null; value: string | null; /** It was added up out of so many lines, and each of them was written with so many digits behind the point. */ of?: Lines }
export interface Lines { lines: number; digits: number }
export type Told = Value | { why: NotTried }

/** Times that a place gives in one answer, the newest first. Of days it takes more than of months to get to one that is over. */
const MOST_TIMES = 100
/** As everywhere where nobody has rounded a number. */
const DIGITS = 6

// ── the place ────────────────────────────────────────────────────────────────

type Row = Record<string, string | number | null>
const textOf = (value: string | number | null | undefined): string | null => (value === null || value === undefined ? null : String(value))
const columnsOf = ({ day }: PlaceNumber): string[] => { const shown = day?.shown; return !shown ? [] : 'in' in shown ? [shown.in] : [shown.year, ...(shown.month === undefined ? [] : [shown.month])] }
/** Each line has one value of it for its time. An average of several groups is no average of all. */
const canBeRead = ({ isSum, by: groups }: PlaceNumber): boolean => isSum || groups.length === 0

/** What a place gives for each of its numbers, by the column. `again`: the same once more, to see whether it gives something else each time. */
export async function askPlace({ counts }: Pick<SourceOfNumbers, 'counts'>, numbers: readonly PlaceNumber[], { today, statement }: { today: string; /** Of a kept answer or a question. Null: the place is a view and is asked by its name. */ statement: string | null }): Promise<Map<string, Told>> {
  const told = new Map<string, Told>(numbers.flatMap((one) => (canBeRead(one) ? [] : [[one.column, { why: 'by_group' } as const]])))
  const left = numbers.filter((one) => !told.has(one.column))
  const all = (why: NotTried, of = left) => { for (const { column } of of) told.set(column, { why }) }
  const ways = statement === null ? [...Map.groupBy(left, (one) => JSON.stringify(columnsOf(one))).values()] : left.length === 0 ? [] : [left]
  for (const group of ways) {
    let rows: Row[]
    try { rows = await counts.query(statement ?? overView(counts, group)) } catch (error) {
      if (!(error instanceof SqlFailed)) throw error
      all(OVER_LIMITS.has(error.code) ? 'limit' : 'no_answer', group)
      continue
    }
    for (const one of group) told.set(one.column, newest(one, statement === null ? group.indexOf(one) : null, rows, today))
  }
  return told
}

/** How many different values a column has, as `n`. The names are those that the source itself told, each quoted as its system does. */
export function howManyIn({ system }: SourceOfNumbers['counts'], table: readonly string[], column: string): string {
  const { quoted } = WRITING[system]
  return `select count(distinct ${quoted(column)}) as ${quoted('n')} from ${table.map(quoted).join('.')}`
}

/** The different values of a column, as `v`, and no more than `most` of them. */
export function valuesIn({ system }: SourceOfNumbers['counts'], table: readonly string[], column: string, most: number): string {
  const { quoted } = WRITING[system]
  return `select distinct ${system === 'sqlserver' ? `top (${most}) ` : ''}${quoted(column)} as ${quoted('v')} from ${table.map(quoted).join('.')}${system === 'sqlserver' ? '' : ` limit ${most}`}`
}

function overView({ system }: SourceOfNumbers['counts'], numbers: readonly PlaceNumber[]): string {
  const { quoted } = WRITING[system]
  const [first] = numbers
  const shown = columnsOf(first!).map(quoted)
  const values = numbers.flatMap(({ column, isSum }, at) => (isSum ? [`sum(${quoted(column)}) as ${quoted(`c${at}`)}`, `count(${quoted(column)}) as ${quoted(`l${at}`)}`] : [`max(${quoted(column)}) as ${quoted(`c${at}`)}`]))
  const from = first!.place.name!.split('.').map(quoted).join('.')
  const begin = system === 'sqlserver' && shown.length > 0 ? `select top (${MOST_TIMES})` : 'select'
  const times = shown.length === 0 ? '' : ` where ${shown[0]} is not null group by ${shown.join(', ')} order by ${shown.map((name) => `${name} desc`).join(', ')}${system === 'sqlserver' ? '' : ` limit ${MOST_TIMES}`}`
  return `${begin} ${[...shown, ...values].join(', ')} from ${from}${times}`
}

/** The newest time that is over and has a value. */
function newest(one: PlaceNumber, at: number | null, rows: readonly Row[], today: string): Told {
  const valueOf = (row: Row): string | null => textOf(row[at === null ? one.column : `c${at}`])
  const { day, period, isSum } = one
  /** Of a view the database has added up the lines already, and says how many. */
  const ofLines = (all: readonly Row[]): { of?: Lines } => {
    const lines = all.reduce((sum, row) => sum + Number(row[`l${at}`] ?? 1), 0)
    return !(lines > 1) ? {} : { of: { lines, digits: Math.max(...all.map((row) => digitsIn(valueOf(row)))) } }
  }
  if (!day?.shown || !day.unit) {
    const values = rows.map(valueOf)
    const value = values.length === 1 ? values[0]! : isSum ? sumOf(values) : null
    if (value === null) return { why: 'no_rows' }
    if (!period) return { days: null, value, ...ofLines(rows) }
    return period.from !== undefined && period.to !== undefined ? (period.to < today ? { days: { from: period.from, to: period.to }, value, ...ofLines(rows) } : { why: 'still_open' }) : { why: 'still_open' }
  }
  const lines = new Map<string, { days: Days; rows: Row[] }>()
  let isOpen = false
  for (const row of rows) {
    const days = daysOf(day.shown, day.unit, (column) => textOf(row[column]))
    if (!days) continue
    // the first and the last time of a query with fixed days can be only a part of one
    if (days.to >= today || (period?.to !== undefined && days.to > period.to) || (period?.from !== undefined && days.from < period.from)) { isOpen = true; continue }
    const line = lines.get(days.from) ?? { days, rows: [] }
    line.rows.push(row)
    lines.set(days.from, line)
  }
  const found = [...lines.values()].toSorted((a, b) => (a.days.from < b.days.from ? 1 : -1))
  for (const { days, rows: all } of found) { const values = all.map(valueOf); const value = values.length === 1 ? values[0]! : sumOf(values); if (value !== null) return { days, value, ...ofLines(all) } }
  return { why: rows.length > 0 && lines.size === 0 && !isOpen ? 'no_time' : isOpen && lines.size === 0 ? 'still_open' : 'no_rows' }
}
const digitsIn = (value: string | null): number => value?.trim().split('.')[1]?.length ?? 0
function sumOf(values: readonly (string | null)[]): string | null {
  const numbers = values.flatMap((value) => { const exact = value === null ? null : exactOf(value); return exact ? [exact] : [] })
  return numbers.length === 0 ? null : plainly(numbers.reduce(plus))
}
const plainly = (value: Exact): string => writtenWith(value, 12).replace(/\.?0+$/, '')

// ── the number ───────────────────────────────────────────────────────────────

/** `beside`: the numbers of which it is made, by the names that its formula has for them. */
export interface ToTry { title: string; said: SaidNumber; objects: ReadonlyMap<string, BusinessObject>; things: ReadonlyMap<string, MapThing>; beside: readonly NewNumber[] }
const PROBE = 'number-to-try'
const AWAY: ReadonlySet<string> = new Set(['not_reachable', 'connection_lost', 'not_ready', 'sign_in'])

/** What the number gives now, as an approved one would. Ends the step when a source is away, as every other question of the run does. */
export async function askNumberOf(work: DraftWork, { title, said, objects, things, beside }: ToTry, days: Days | null): Promise<Value | { why: NotTried; says?: string }> {
  const { env, orgId, userId, signal, run } = work
  const change = { objects, things, numbers: [...beside, { id: PROBE, title, said }], standing: run.about.standing }
  const question = await work.read('number_question', async (tx) => {
    const offer = offersOf(await draftedMap(tx, await work.rights(tx), change)).get(PROBE)
    return offer && (days === null || offer.noDays === null) ? questionFor({ ...offer, splits: [] }, { from: days?.from ?? null, to: days?.to ?? null, by: [] }) : null
  })
  if (question === null) return { why: 'no_time' }
  work.counts(1)
  const asked = await askAcross(env, { orgId, id: Bun.randomUUIDv7(), userId, workspaceId: null, sessionId: null, title: DRAFT_TITLE, question, lines: 1, isProgram: true, map: (tx, viewer) => draftedMap(tx, viewer, change) }, signal)
  signal.throwIfAborted()
  if (asked.answer) {
    const value = asked.answer.rows[0]?.[0] ?? null
    return value === null ? { why: 'no_rows' } : { days, value }
  }
  const { message, parts } = asked.question
  const part = partWithout(parts)
  if (part?.reason === 'day') throw new NoDraft('day', work.keyOf(part.connectionId))
  if (part && AWAY.has(part.reason!)) {
    const source = work.keyOf(part.connectionId)
    if (source !== null) work.awayOf = { source, why: 'source' }
    throw new ConnectionLost(message ?? 'The source gave no answer.')
  }
  return { why: 'no_answer', ...(message !== null && { says: message }) }
}

// ── both beside each other ───────────────────────────────────────────────────

/**
 * As the place wrote it, up to its digits. `of`: a view that rounds the turnover of each month and region to cents is a few cents off after 200 of them, and it is the same number. So much as the
 * rounding can do, and no more. What is counted in whole numbers on both sides was never rounded, and one more is another number.
 */
export function isTheSame(value: string, there: string, of?: Lines): boolean {
  const exact = exactOf(value)
  const other = exactOf(there)
  if (!exact || !other) return value === there
  if (isAsWritten(exact, there) || isAsWritten(other, value)) return true
  // a database that divides in floating numbers is right to 12 digits or so
  const difference = minus(exact, other)
  const size = other.over < 0n ? -other.over : other.over
  if (of && digitsIn(writtenWith(exact, 12).replace(/0+$/, '')) > 0) {
    const half = 0.5 / 10 ** of.digits
    if (Math.abs(Number(writtenWith(difference, 12))) <= half * Math.min(of.lines, 3 * Math.sqrt(of.lines)) * (1 + 1e-9)) return true
  }
  return (difference.over < 0n ? -difference.over : difference.over) * other.under * 10n ** 10n <= size * difference.under
}
/** How much more the second is than the first, in percent with one digit, and with more where one would say nothing. Null: of nothing nobody can say it. */
export function percentMore(first: string, second: string): number | null {
  const [one, other] = [exactOf(first), exactOf(second)]
  const share = one && other && by(minus(other, one), one.over < 0n ? { ...one, over: -one.over } : one)
  if (!share) return null
  const percent = times(share, { over: 100n, under: 1n })
  return Number(writtenWith(percent, 1)) || Number(writtenWith(percent, 8))
}
export const shorter = (value: string): string => { const exact = exactOf(value); return exact ? writtenWith(exact, DIGITS).replace(/\.?0+$/, '') : value }
