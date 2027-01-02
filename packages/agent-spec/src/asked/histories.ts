/**
 * Tables that keep a row for each time: the addresses of a partner, each from a day until another one (#2481). SAP keeps prices, conditions and everything about its people like this, and a data
 * warehouse its customers. Whoever brings one in counts a contract in each town in which its customer has ever lived, and every line looks right.
 */
import type { Expr } from '../expr/tree.ts'
import { columnsIn, partsOf } from '../meanings/index.ts'
import type { AskableTable } from './askable.ts'
import type { CheckedQuestion, CheckedTable } from './check.ts'
import { isDay } from './slips.ts'
import { wordsOf } from './words.ts'

/** `of`: what its rows are about. `from` and `until`: the days between which a row held. */
export interface History { of: string[]; from: string; until: string }
/** What the last day of something is called, in English, German, French, Spanish and Italian, and in SAP. */
const LAST_DAY = new Set(['until', 'to', 'till', 'thru', 'through', 'end', 'ends', 'ended', 'ending', 'expires', 'expired', 'expiry', 'bis', 'ende', 'endet', 'ablauf', 'endda', 'datbi', 'bdatu', 'fin', 'hasta', 'fine', 'jusque', 'au', 'al'])

/** A key of a number and a day, and beside it the day on which the row ended. Null: a reading for each day, a rate for each month, and every other table. */
export function historyOf({ key, fields }: Pick<AskableTable, 'key' | 'fields'>): History | null {
  const days = key.filter((name) => isDay(fields[name]))
  if (days.length !== 1 || key.length < 2) return null
  const ends = Object.keys(fields).filter((name) => !key.includes(name) && isDay(fields[name]) && [name.replaceAll('_', ' '), fields[name]!.title ?? ''].some((text) => wordsOf(text).some((word) => LAST_DAY.has(word))))
  return ends.length === 1 ? { of: key.filter((name) => name !== days[0]), from: days[0]!, until: ends[0]! } : null
}
/** The newest of these days is the one on which something changed last. It says nothing of up to when the table goes: whoever has lived there since July has no newer row. */
export const saysHowLong = (table: Pick<AskableTable, 'key' | 'fields'>, field: string): boolean => { const history = historyOf(table); return history !== null && [history.from, history.until].includes(field) }
/** The condition that leaves one row of each: how it is today. */
const ofToday = (name: string, { from, until }: History): string => `${name}.${from} <= today() AND (${name}.${until} IS NULL OR ${name}.${until} >= today())`
/** What a model is told of such a table before it writes a query. */
export function sayHistory(table: AskableTable): string {
  const history = historyOf(table)
  return history ? ` Each row says what held from ${history.from} until ${history.until}, so one ${history.of.join(', ')} can have several. How it is today: ${ofToday(table.name, history)}.` : ''
}

/** With this begins the note of an answer that took the rows of every time. */
export const EVERY_TIME = 'Every row of'
const sideOf = (path: string): string => path.slice(0, path.lastIndexOf('.'))
/**
 * Something is counted by what a row of such a table says, and nothing chooses the time of it. Not where only its number is used: the different partners in it are as many as there are. A question about
 * numbers over several sources takes one row of each, and says so itself.
 */
export function everyTime({ tables, where, keys, columns, having, isGrouped, chosen = [], across }: CheckedQuestion, all: readonly AskableTable[]): string[] {
  if (across) return []
  const formulas = [...columns.map(({ from }) => ('formula' in from ? from.formula : null)), having]
  const grouped = keys.flatMap((key) => (key.kind === 'field' || key.kind === 'part' ? [key.field] : []))
  const found = new Map<string, string>()
  const look = (used: readonly CheckedTable[], exprs: ReadonlyArray<Expr | null>, more: readonly string[], counts: boolean): void => {
    const paths = [...exprs.flatMap((one) => (one === null ? [] : columnsIn(one))), ...more]
    for (const [at, { as, id }] of used.entries()) {
      const table = all.find((one) => one.id === id)
      const history = table ? historyOf(table) : null
      if (!table || !history) continue
      const named = new Set(paths.filter((path) => sideOf(path) === as).map((path) => path.slice(as.length + 1)))
      if (named.has(history.from) || named.has(history.until)) continue
      if (![...named].some((name) => !history.of.includes(name)) && !(counts && at === 0)) continue
      found.set(id, `${EVERY_TIME} "${table.title}" counts here, also of a time that is over: each of them says what held from "${table.fields[history.from]!.title ?? history.from}" until "${table.fields[history.until]!.title ?? history.until}". How it is today: ${ofToday(table.name, history)}.`)
    }
  }
  const countsRows = formulas.some((one) => one !== null && [...partsOf(one)].some((part) => part.kind === 'call' && part.name === 'count'))
  if (isGrouped) look(tables, [where, ...formulas], grouped, countsRows)
  for (const choice of chosen) look(choice.tables, [choice.where], [], false)
  return [...found.values()]
}
