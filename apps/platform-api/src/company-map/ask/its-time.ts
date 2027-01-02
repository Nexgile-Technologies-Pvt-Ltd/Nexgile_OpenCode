import { parseQuery } from '@nexgile/agent-spec/asked'
import { monthsIn, saidAsToday, timeIn } from '@nexgile/shared/databases/asked-in'
import { daysIn, timesIn, withPlainNames } from '@nexgile/shared/databases/model-words'
import type { TableNames } from '../across/told.ts'

const namesDays = (text: string): boolean => /\bduring\s*\(/i.test(text) || daysIn(text) !== ''

const AGO = /(?<![\p{L}\p{M}])(?:ago|vor|il y a|hace|fa|há|atrás|geleden|पहले|قبل|منذ)(?![\p{L}\p{M}])|[前전]$/iu
const BY_AGE = /\b(?:days|hours|minutes)_between\s*\([^()]*\btoday\s*\(\s*\)\s*\)\s*(?:[<>]=?|=|between\b)|[<>]=?\s*today\s*\(\s*\)/i
/** "Parcels that left us more than 30 days ago", asked as `days_between(sent_on, today()) > 30`: the query has the time that is meant. `meant`: the words of the question, such as "30 days ago". */
export const isByAge = (meant: string, query: string): boolean => AGO.test(meant) && BY_AGE.test(query)

/**
 * "How many claims did we get for every 1,000 pieces that we sold in 2026?" counted over all years, by a model that had heard of it and forgot it again (#2556). Null: the query has a time, or the words
 * say how old something is, which a number of the company can know by itself. `question`: as the person wrote it.
 */
export function timeLeftOut(question: string, query: string, today: string): string | null {
  const time = timeIn(question)
  return time === null || AGO.test(time) || isOfSomeTime(query) || query.includes(time) || saidAsToday(question, today) !== null ? null : time
}

/**
 * Whether the time of a query is the one of this column: `turnover FILTER (WHERE during('2026-12')) AS december, complaints` is of December only in its first one. What stands in WHERE holds for
 * all of them. What stands in ORDER BY and HAVING puts the rows in order or chooses them, and the number that is shown beside them is still of all days. `at`: the place of the column behind SELECT. What nobody can read is of some time when the query names one.
 */
export function isOfSomeTime(asked: string, at: number | null = null): boolean {
  // `turnover AS turnover_2022` is of no time
  const query = withPlainNames(asked)
  const parsed = at === null ? null : parseQuery(query, { mayChoose: true, mayWorkOn: true })
  // `SELECT avg(turnover) FROM (SELECT …)`: the time stands inside, and holds for all that is made of its lines
  if (!parsed?.ok || parsed.query.around) return namesDays(query)
  const { items, orderBy, having } = parsed.query
  // each column as it is written, and with it those that it names: `december / november AS growth`
  const own = new Set<number>([at!])
  for (const one of own) {
    const text = written(one)
    items.forEach(({ as }, other) => { if (as !== null && new RegExp(`(?<![\\p{L}\\p{N}_])${RegExp.escape(as)}(?![\\p{L}\\p{N}_])`, 'iu').test(text)) own.add(other) })
  }
  function written(item: number): string { const one = items[item]; return one ? query.slice(one.from, one.to) : '' }
  const inList = items.map((_, item) => written(item))
  const around = [...orderBy, ...(having === null ? [] : [having])].map(({ from, to }) => query.slice(from, to))
  const rest = [...inList, ...around].reduce((text, one) => text.replace(one, ' '), query)
  return namesDays(rest) || [...own].some((item) => namesDays(written(item)))
}

const LOOKS_IN = /\b(?:exists|in)\s*\(\s*select\b/giu
/** Where the bracket that stands at `from` is closed. */
export function closedAt(text: string, from: number): number {
  let [depth, isText] = [0, false]
  for (let at = from; at < text.length; at++) {
    if (text[at] === "'") isText = !isText
    else if (!isText && text[at] === '(') depth++
    else if (!isText && text[at] === ')' && --depth === 0) return at + 1
  }
  return text.length
}
/** What a query looks for with EXISTS or IN, and the rest of it. */
function looksOf(query: string): { inside: string[]; outside: string } {
  const inside = [...query.matchAll(LOOKS_IN)].map(({ index, 0: begins }) => query.slice(index, closedAt(query, index + begins.indexOf('('))))
  return { inside, outside: inside.reduce((text, one) => text.replace(one, ' '), query) }
}
/** A query without what it looks for. */
export const withoutLooks = (query: string): string => looksOf(query).outside
/** So many times does this part of a query choose: `during('2026-12')` and `during('2025-12')` are two, and so are two years in one of them. */
function manyTimes(part: string): number {
  const days = daysIn(part)
  return Math.max([...part.matchAll(/\bduring\s*\(/gi)].length, new Set(days.match(/(?<!\d)(?:19|20)\d\d(?!\d)/g) ?? []).size)
}
/**
 * "The turnover of the fourth quarter with customers who complained in 2026", and the complaints of all years choose the customers: the table of the map that is looked at so. Null: the question names
 * one time only, or as many as the query has, or what EXISTS looks at has no day. Who forgets the time of the number itself hears that elsewhere (`COUNTED_ALWAYS`).
 */
export function looksInAllDays(tables: ReadonlyArray<Pick<TableNames, 'name' | 'hasDays'>>, question: string, asked: string): string | null {
  const many = timesIn(question).length
  if (many < 2) return null
  const query = withPlainNames(asked)
  const { inside, outside } = looksOf(query)
  if (manyTimes(outside) === 0 || manyTimes(outside) + inside.reduce((sum, one) => sum + manyTimes(one), 0) >= many) return null
  const names = inside.filter((one) => !namesDays(one)).flatMap((one) => /\bfrom\s+"?([\p{L}\p{N}_]+)/iu.exec(one)?.[1]?.toLowerCase() ?? [])
  return tables.find(({ name, hasDays }) => hasDays && names.includes(name.toLowerCase()))?.name ?? null
}

const CHOOSES_BY = /\bduring\s*\(\s*(?:([\w".]+)\s*,\s*)?'((?:19|20)\d\d(?:-(?:Q[1-4]|\d\d(?:-\d\d)?))?)'\s*\)/gi
/**
 * "Who ordered in 2024, in 2025 and in 2026?" asked as one order of all three years: no row has its day in two years, and the 0 looks like an answer. The two times. Null: no row has to lie in two
 * times at once, or nobody can tell. What stands inside of FILTER or EXISTS is a row of its own.
 */
export function twoAtOnce(asked: string): [string, string] | null {
  const query = withPlainNames(asked)
  const alone = [...query.matchAll(/\b(?:filter|exists|in)\s*\(/gi)].map(({ index, 0: begins }) => query.slice(index, closedAt(query, index + begins.length - 1))).reduce((text, one) => text.replace(one, ' '), query)
  if (/\b(?:or|case)\b|\bnot\s+(?:\(\s*)*during\b/i.test(alone)) return null
  const times = [...alone.matchAll(CHOOSES_BY)].map(([, column = '', time]) => ({ column: column.toLowerCase(), time: time!.toUpperCase() }))
  // a quarter and a month of one year can lie in each other
  const isApart = (one: string, other: string): boolean => one.slice(0, 4) !== other.slice(0, 4) || (one.includes('Q') === other.includes('Q') && !one.startsWith(other) && !other.startsWith(one))
  for (const [at, one] of times.entries()) for (const other of times.slice(at + 1)) if (one.column === other.column && isApart(one.time, other.time)) return [one.time, other.time]
  return null
}

/** Days and the words of a time, as they stand in a query: `during('2026-12-31')`, `>= '2026-10-01'`. */
const A_TIME = /(\bduring\s*\([^()']*)'(?:[^']|'')*'|'\d{4}-\d\d(?:-\d\d)?(?:[T ][^']*)?'/gi

/** "How many were it on 31 December, and how many a year before?": these columns count the same, and each of them at another time. */
export function isOneAtTimes(query: string, columns: readonly number[]): boolean {
  const parsed = parseQuery(query, { mayChoose: true, mayWorkOn: true })
  if (!parsed.ok || parsed.query.around || columns.length < 2) return false
  const written = columns.map((at) => { const one = parsed.query.items[at]; return one ? query.slice(one.from, one.to).replace(/\s+as\s+\S+\s*$/i, '').replace(/\s+/g, ' ').toLowerCase() : '' })
  return new Set(written).size === columns.length && new Set(written.map((text) => text.replace(A_TIME, (_, call?: string) => `${call ?? ''}''`))).size === 1
}

/** The time belongs to what stands in front of it: "the invoices of the third quarter of 2026". "Invoices in May that were paid" can be read both ways. */
const OF_THE_TIME = /(?<!\p{L})(?:(?:of|from|vom|von|des|der|aus|du|de|del|della|di|do|da)\s+|d['’])(?:(?!(?:in|im|en|em|during|nel|no)(?!\p{L}))[\p{L}\p{N}.'’]+\s+){0,5}$/iu
/** It only says which of them. */
const WHICH_OF_THEM = /^,?\s+(?:that|which|who|die|der|das|welche|qui|que|che)\s+(.+)$/iu
/**
 * "How many days did customers take to pay the invoices of the third quarter of 2026 that are paid?" has the quarter of the invoices, and "that are paid" says only which ones. A model that had asked just
 * that heard of us that the question says "paid", took the day of the payment, and 23.68 became 23.56 (#2558). The question without what stands behind such a time.
 */
export function withoutWhichOfThem(question: string): string {
  const plain = question.replace(/\s+/g, ' ')
  for (const said of [...timesIn(plain), ...monthsIn(plain).map((month) => month.said)]) {
    const end = plain.indexOf(said) + said.length
    const which = plain.includes(said) && OF_THE_TIME.test(plain.slice(0, end - said.length)) ? WHICH_OF_THEM.exec(plain.slice(end))?.[1] : undefined
    if (which !== undefined && timeIn(which) === null && monthsIn(which).length === 0) return plain.slice(0, end)
  }
  return question
}
