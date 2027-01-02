/**
 * Tables that keep a row for each time: the addresses of a partner, each from a day until another one (#2481). SAP keeps prices, conditions and everything about its people like this, and a data
 * warehouse its customers. Whoever brings one in counts a contract in each town in which its customer has ever lived, and every line looks right.
 */
import type { Expr } from '../expr/tree.ts'
import { allOf, columnOf, columnsIn, partsOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { AskableTable } from './askable.ts'
import type { CheckedQuestion, CheckedTable } from './check.ts'
import { isDay } from './slips.ts'
import { spaced, wordsOf } from './words.ts'

/** `of`: what its rows are about. `from` and `until`: the days between which a row held. `isToday`: the column that says yes for the row that holds now. */
export interface History { of: string[]; from: string; until: string; isToday?: string }
const setOf = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/).filter(Boolean))
/** What the last day of something is called, in English, German, French, Spanish and Italian, and in SAP. */
const LAST_DAY = setOf(`
  until to till thru through end ends ended ending expires expired expiry expiration bis ende endet ablauf endda datbi bdatu fin hasta fine jusque au al ate`)
const FIRST_DAY = setOf('from since start starts started begin begins effective ab von seit beginn beginnt begda datab desde dal depuis du debut inizio inicio')
/** Of a day: that it says how long the row held, and not how long a contract runs. */
const HOLDS = setOf('valid validity effective gultig gueltig gultigkeit gueltigkeit valable validite valido valida validez vigencia validita validade dbt scd row record version')
/** A tool has written these days, and never somebody about a contract. */
const OF_A_TOOL = setOf('dbt scd row record version')
const IS_TODAY = setOf('current latest newest aktuell aktuelle aktueller actuel actuelle actual attuale atual')
const KEEPS_VERSIONS = setOf('history hist histories historie historisiert historique historial historico storico versions versionen snapshot snapshots scd')
/** A table that is written down whole again and again: each order stands in it once for each of these days. */
const COPIES = setOf('snapshot snapshots momentaufnahme momentaufnahmen tagesabzug tagesabzuge instantane instantanes instantanea instantaneas istantanea istantanee')
const COPIES_IN = /スナップショット|스냅샷|快照/
export const isCalledCopy = (name: string, title = ''): boolean => [spaced(name), title].some((text) => wordsOf(text).some((word) => COPIES.has(word)) || COPIES_IN.test(text))
const MADE_UP = setOf('key sk skey scd surrogate')

const textsOf = (name: string, field: ObjectField | undefined): string[] => [name.replaceAll('_', ' '), field?.title ?? '']
const says = (name: string, field: ObjectField | undefined, words: ReadonlySet<string>): boolean => textsOf(name, field).some((text) => wordsOf(text).some((word) => words.has(word)))

/** A key of a number and a day, and beside it the day on which the row ended. Null: a reading for each day, a rate for each month, and every other table. */
export function historyOf({ key, fields, name = '' }: Pick<AskableTable, 'key' | 'fields'> & Partial<Pick<AskableTable, 'name'>>): History | null {
  const days = key.filter((one) => isDay(fields[one]))
  if (days.length === 0 && key.length < 2) return versionsOf(key[0] ?? null, fields, name)
  if (days.length !== 1 || key.length < 2) return null
  const ends = Object.keys(fields).filter((one) => !key.includes(one) && isDay(fields[one]) && says(one, fields[one], LAST_DAY))
  const [from] = days as [string]
  // a copy of each contract for each day, and beside it the day on which the contract ends
  if ([name, from].some((one) => isCalledCopy(one)) && !says(from, fields[from], FIRST_DAY) && !says(from, fields[from], HOLDS)) return null
  return ends.length === 1 ? { of: key.filter((one) => one !== from), from, until: ends[0]! } : null
}

/**
 * The customers of a data warehouse: each time that one moves there is a new row with a key of its own, and the number of the customer stands beside it. A contract with a number, a first day and a
 * last day looks nearly the same, so something has to say that these are versions: a column for the newest one, or how the days, the key and the table are called.
 */
function versionsOf(key: string | null, fields: AskableTable['fields'], name: string): History | null {
  const others = Object.keys(fields).filter((one) => one !== key)
  const daysCalled = (words: ReadonlySet<string>): string[] => {
    const all = others.filter((one) => isDay(fields[one]) && says(one, fields[one], words))
    return all.length < 2 ? all : all.filter((one) => says(one, fields[one], HOLDS))
  }
  const untils = daysCalled(LAST_DAY)
  const froms = daysCalled(FIRST_DAY).filter((one) => !untils.includes(one))
  if (froms.length !== 1 || untils.length !== 1) return null
  const [from, until] = [froms[0]!, untils[0]!]
  const flags = others.filter((one) => fields[one]!.type === 'boolean' && says(one, fields[one], IS_TODAY))
  const isMadeUp = key !== null && wordsOf(key.replaceAll('_', ' ')).some((word) => MADE_UP.has(word))
  const keepsVersions = wordsOf(name.replaceAll('_', ' ')).some((word) => KEEPS_VERSIONS.has(word))
  if (flags.length !== 1 && !says(from, fields[from], OF_A_TOOL) && !((isMadeUp || keepsVersions) && says(from, fields[from], HOLDS))) return null
  const of = others.filter((one) => { const own = baseOf(one); return own !== null && [key === null ? '' : (baseOf(key) ?? ''), name].some((base) => isOfSame(own, base)) })
  return of.length === 1 ? { of, from, until, ...(flags.length === 1 && { isToday: flags[0]! }) } : null
}
/** `carrier` of `carrier_no`, and `kunden` of `kundennr`. Null: it is no number of anything. */
const baseOf = (name: string): string | null => /^(.{2,}?)_?(?:no|nr|num|number|nummer|id|code|kennung|numero|codigo|codice|key|sk|skey)$/i.exec(name)?.[1]?.toLowerCase() ?? null
/** "carrier" and "dim_carriers", "kunde" and "kunden", "transport_order" and "transport_order_snapshots". */
function isOfSame(own: string, base: string): boolean {
  const words = base.split(/_|(?<=\p{Ll})(?=\p{Lu})/u).map((word) => word.toLowerCase())
  const many = own.split('_').length
  return own.length > 2 && [base.toLowerCase(), ...words.map((_, at) => words.slice(at, at + many).join('_'))].some((word) => word.startsWith(own) && word.length - own.length < 4)
}
/** "order_id" in a table about orders, and "vertragsnr" in one about a "Vertrag". */
export const isNumberOf = (field: string, table: string): boolean => { const own = baseOf(field); return own !== null && [own, own.replace(/s$/, '')].some((one) => isOfSame(one, table.replaceAll(' ', '_'))) }

/** The newest of these days is the one on which something changed last. It says nothing of up to when the table goes: whoever has lived there since July has no newer row. */
export const saysHowLong = (table: Pick<AskableTable, 'key' | 'fields'> & Partial<Pick<AskableTable, 'name'>>, field: string): boolean => { const history = historyOf(table); return history !== null && [history.from, history.until].includes(field) }
const ofDay = (name: string, { from, until }: History, day: string): string => `${name}.${from} <= ${day} AND (${name}.${until} IS NULL OR ${name}.${until} >= ${day})`
/** The condition that leaves one row of each: how it is today. */
const ofToday = (name: string, history: History): string => (history.isToday === undefined ? ofDay(name, history, 'today()') : `${name}.${history.isToday}`)
/** What a model is told of such a table before it writes a query. */
export function sayHistory(table: AskableTable): string {
  const history = historyOf(table)
  if (!history) return ''
  const before = history.isToday === undefined ? '' : ` How it was on another day: ${ofDay(table.name, history, 'that day')}.`
  return ` Each row says what held from ${history.from} until ${history.until}, so one ${history.of.join(', ')} can have several. How it is today: ${ofToday(table.name, history)}.${before}`
}

const bare = (expr: unknown): string => JSON.stringify(expr, (key, value: unknown) => (key === 'from' || key === 'to' ? undefined : value))
/** These conditions leave at most one row for each of `of`: that of one day, the one of today, or the one without an end. */
export function isOfOneTime({ from, until, isToday }: History, as: string, conditions: readonly Expr[]): boolean {
  const [first, last] = [`${as}.${from}`, `${as}.${until}`]
  const isOf = (expr: Expr, path: string): boolean => { const all = columnsIn(expr); return all.length === 1 && all[0] === path }
  const isOpen = (expr: Expr): boolean => expr.kind === 'call' && expr.name === 'is_missing' && columnOf(expr.args[0]!) === last
  /** With what a day is compared, where the day comes before it (`<`) or behind it (`>`). */
  const against = (expr: Expr, path: string, sign: '<' | '>'): string[] => {
    if (expr.kind !== 'compare' || !['<', '<=', '>', '>='].includes(expr.op)) return []
    const isLeft = isOf(expr.left, path)
    if (!isLeft && !isOf(expr.right, path)) return []
    return isLeft === expr.op.startsWith(sign) ? [bare(isLeft ? expr.right : expr.left)] : []
  }
  const all = conditions.flatMap(allOf)
  if (all.some((one) => isOpen(one) || (isToday !== undefined && columnOf(one) === `${as}.${isToday}`))) return true
  const begun = new Set(all.flatMap((one) => against(one, first, '<')))
  const ended = all.flatMap((one) => (one.kind === 'logic' && one.op === 'or' ? (isOpen(one.left) ? against(one.right, last, '>') : isOpen(one.right) ? against(one.left, last, '>') : []) : against(one, last, '>')))
  return ended.some((day) => begun.has(day))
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
      if ([history.from, history.until, history.isToday].some((one) => one !== undefined && named.has(one))) continue
      if (![...named].some((name) => !history.of.includes(name)) && !(counts && at === 0)) continue
      found.set(id, `${EVERY_TIME} "${table.title}" counts here, also of a time that is over: each of them says what held from "${table.fields[history.from]!.title ?? history.from}" until "${table.fields[history.until]!.title ?? history.until}". How it is today: ${ofToday(table.name, history)}.`)
    }
  }
  const onlyOf = (used: readonly CheckedTable[]) => used.map(({ on }) => on?.only ?? null)
  const countsRows = formulas.some((one) => one !== null && [...partsOf(one)].some((part) => part.kind === 'call' && part.name === 'count'))
  if (isGrouped) look(tables, [where, ...formulas, ...onlyOf(tables)], grouped, countsRows)
  for (const choice of chosen) look(choice.tables, [choice.where, ...onlyOf(choice.tables)], [], false)
  return [...found.values()]
}
