/**
 * The exchange rate that stands in each row of an invoice, and which way round it is. Nothing in the catalogue says it: SAP writes what one dollar is worth in euros, Business Central how many dollars
 * one euro is worth, and both columns are called a rate. The rows say it: what an amount comes out at beside one that is in the currency of the company already, and what a yen is worth. Only counts and
 * averages leave the database, each of one currency.
 */
import { isCurrency, isExchangeRate, nameWords, namesMoney } from '@nexgile/agent-spec/names'
import { QUESTION_SQL } from '../questions/sql.ts'
import { asNumber, type SqlConnection } from './connection.ts'
import type { AskedEngine, ColumnDescription, DatabaseReader, TableDescription } from './describe.ts'

/** A column that is called like a rate, with what stands beside it. */
export interface RateQuestion {
  rate: ColumnDescription
  /** The currency of the amount, and the one of the company where the table has it too, as with several companies. */
  currency: ColumnDescription
  own: ColumnDescription | null
  /** Two amounts of which the second can be the first one in the other currency. */
  pairs: readonly (readonly [ColumnDescription, ColumnDescription])[]
}
export interface RateAnswer {
  /** `asOne`: so many of its rows have 1 or nothing. `average`: of the others. */
  currencies: { currency: string | null; own: string | null; rows: number; asOne: number; average: number | null }[]
  /** Of the rows with an amount and a rate that is not 1: in how many the second amount is the first one times the rate, and in how many divided by it. */
  pairs: { filled: number; times: number; divided: number }[]
}
/** An example of the rows, by which a person sees whether it is right: 1,000 USD at 0.92 are 920 EUR. */
export interface RateExample { amount: string; from: string; rate: string; full: string; to: string }
/** What is known of a rate. `of` and `into`: columns, or a currency. `op`: how an amount becomes one in the other currency. */
export interface FoundRate {
  op: '*' | '/'; of: string; into: string; isColumn: boolean; example: RateExample; seen: { rows: number; of: number; amount: string } | null
  /** Of each pair the first is in the currency of its row, and the second is what comes out in the other one. */
  amounts: readonly (readonly [string, string])[]
}
/** By column. Null: it looks like a rate, and nobody can say which way round it is. */
export type RatesOfTable = Record<string, FoundRate | null>

const OWN = new Set('own local lcy home haus hauswaehrung hwaer hwae2 company firma base basis functional reporting group konzern book books ledger landeswaehrung eigene'.split(' '))
const MOST_RATES = 4
const MOST_AMOUNTS = 5
/** More currencies are in no table, so the column holds something else. */
const MOST_CURRENCIES = 200
const CODE = /^[A-Z]{3}$/
const NEARLY_ALL = 0.98
/** So many of a hundred rows have to come out, and at most so few the other way round. */
const [COMES_OUT, BY_CHANCE] = [0.9, 0.1]

/** A text that no database puts into groups, or that is too long for a currency. */
const isShort = ({ type, maxLength }: ColumnDescription): boolean => !/\b(?:n?clob|long|n?text|xml)\b(?<!^text)|\(max\)/i.test(type) && (maxLength === undefined || maxLength <= 40)
/** The columns that could be a rate. A table of rates, with a currency and a day and no amount, is none of them. */
export function rateQuestions({ columns, primaryKey }: TableDescription): RateQuestion[] {
  const asked = columns.filter(({ notAsked, choices }) => notAsked === undefined && choices === undefined)
  const amounts = asked.filter(({ name, kind }) => kind === 'decimal' && !isExchangeRate(name, ['amount']))
  const money = amounts.filter(({ name }) => namesMoney(name))
  const beside = money.map(({ name }) => name)
  const rates = asked.filter(({ name, kind }) => kind === 'decimal' && isExchangeRate(name, beside) && !primaryKey?.includes(name))
  const coins = asked.filter((column) => column.kind === 'text' && isCurrency(column.name) && isShort(column))
  const [own, others] = [coins.filter(({ name }) => nameWords(name).some((word) => OWN.has(word))), coins.filter(({ name }) => !nameWords(name).some((word) => OWN.has(word)))]
  if (amounts.length === 0 || others.length !== 1 || own.length > 1) return []
  const few = (money.length > 1 ? money : amounts).slice(0, MOST_AMOUNTS)
  const pairs = few.flatMap((one) => few.flatMap((other) => (one === other ? [] : [[one, other] as const])))
  return rates.slice(0, MOST_RATES).map((rate) => ({ rate, currency: others[0]!, own: own[0] ?? null, pairs }))
}

/** What the readers ask. `part`: some rows of the table with these columns, as the reader takes them for its other questions. `limited`: at most so many lines of an answer. */
export async function countRates(connection: SqlConnection, engine: AskedEngine, { rate, currency, own, pairs }: RateQuestion, part: (columns: string) => string, limited: (text: string, rows: number) => string): Promise<RateAnswer> {
  const sql = QUESTION_SQL[engine]
  const as = (name: string): string => sql.quoted(name)
  const columns = [rate, currency, ...(own ? [own] : [])]
  const listed = (all: readonly ColumnDescription[]): string => all.map(({ name }, at) => `f.${sql.quoted(name)} as v${at}`).join(', ')
  const number = (at: number, column: ColumnDescription): string => sql.number(`v${at}`, column)
  const r = number(0, rate)
  const isOne = `(v0 is null or ${r} in (0, 1))`
  const coins = ['v1', ...(own ? ['v2'] : [])]
  const rows = await connection.query(`with part as (${part(listed(columns))}) ${limited(`select v1 as ${as('currency')}, ${own ? 'v2' : 'null'} as ${as('own')}, count(*) as ${as('rows')}, sum(case when ${isOne} then 1 else 0 end) as ${as('ones')}, avg(case when ${isOne} then null else ${r} end) as ${as('average')} from part group by ${coins.join(', ')}`, MOST_CURRENCIES)}`, [])
  const currencies = rows.map((row) => ({ currency: codeOf(row.currency), own: codeOf(row.own), rows: asNumber(row.rows), asOne: asNumber(row.ones), average: numberOf(row.average) }))
  if (pairs.length === 0 || rows.length === MOST_CURRENCIES) return { currencies: rows.length === MOST_CURRENCIES ? [] : currencies, pairs: [] }
  const all = [rate, ...new Set(pairs.flat())]
  const sums = pairs.flatMap(([one, other], index) => {
    const [a, b] = [one, other].map((column) => number(all.indexOf(column), column)) as [string, string]
    // near 1, both ways round come out
    const isFilled = `v0 is not null and not (${r} between 0.97 and 1.03) and ${r} > 0 and ${a} <> 0 and ${b} <> 0`
    const comesOut = (made: string): string => `${isFilled} and abs(${made} - ${b}) <= 0.006 * abs(${b})`
    return [`sum(case when ${isFilled} then 1 else 0 end) as ${as(`f${index}`)}`, `sum(case when ${comesOut(`${a} * ${r}`)} then 1 else 0 end) as ${as(`t${index}`)}`, `sum(case when ${comesOut(sql.divided(a, r))} then 1 else 0 end) as ${as(`d${index}`)}`]
  })
  const [row] = await connection.query(`with part as (${part(listed(all))}) select ${sums.join(', ')} from part`, [])
  return { currencies, pairs: pairs.map((_, index) => ({ filled: asNumber(row![`f${index}`]), times: asNumber(row![`t${index}`]), divided: asNumber(row![`d${index}`]) })) }
}
const codeOf = (value: unknown): string | null => { const text = String(value ?? '').trim(); return text === '' ? null : text }
const numberOf = (value: unknown): number | null => { const number = Number(value ?? Number.NaN); return Number.isFinite(number) && number !== 0 ? number : null }

/**
 * What one unit was worth in dollars, by and large, in the last years. It never gives an answer: it only says whether 0.0061 or 164 is what a yen is worth in euros, and a person is asked with an
 * example of the rows.
 */
const WORTH: Readonly<Record<string, number>> = {
  USD: 1, EUR: 1.12, GBP: 1.3, CHF: 1.14, AED: 0.272, AUD: 0.67, BRL: 0.19, CAD: 0.73, CLP: 0.0011, CNY: 0.14, COP: 0.00024, CZK: 0.044, DKK: 0.15, EGP: 0.025, HKD: 0.128, HUF: 0.0028, IDR: 0.000063, ILS: 0.28, INR: 0.012, JPY: 0.0068, KRW: 0.00074,
  MXN: 0.054, MYR: 0.22, NOK: 0.096, NZD: 0.61, PEN: 0.27, PHP: 0.0175, PLN: 0.255, RON: 0.225, SAR: 0.267, SEK: 0.097, SGD: 0.75, THB: 0.029, TWD: 0.031, TRY: 0.03, UAH: 0.025, VND: 0.00004, ZAR: 0.055,
}
const far = (one: number, other: number): number => Math.abs(Math.log(one / other))
/** Which way round a rate is by what the two currencies are worth. Null: both could be, or neither, such as a rate for a hundred yen. */
function byWorth(currency: string, own: string, average: number): '*' | '/' | null {
  const [one, other] = [WORTH[currency], WORTH[own]]
  if (one === undefined || other === undefined || average <= 0) return null
  const worth = one / other
  const [times, divided] = [far(average, worth), far(average, 1 / worth)]
  if (Math.abs(times - divided) < 0.06 || Math.min(times, divided) > 0.2 + far(worth, 1) / 2) return null
  return times < divided ? '*' : '/'
}

/** In each of its rows the rate is 1, or nothing: the currency of the company. A foreign one without a single rate looks the same, and then the one with by far the most rows is meant. */
function homeOf(all: readonly { currency: string; rows: number; asOne: number }[]): string | null {
  const [first, second] = all.filter(({ rows, asOne }) => asOne >= rows * NEARLY_ALL).sort((a, b) => b.rows - a.rows)
  return first === undefined || (second !== undefined && second.rows * 3 > first.rows) ? null : first.currency
}
const only = <T>(all: Iterable<T>): T | null => { const [first, ...others] = new Set(all); return first === undefined || others.length > 0 ? null : first }
/** So that a person can work it out: 4 digits are enough. */
const inDigits = (value: number): string => Number(value.toPrecision(value >= 1000 ? 6 : 4)).toLocaleString('en', { useGrouping: false, maximumFractionDigits: 10 })

/** What the answers say about one column. Undefined: it is no rate of its row. Null: it looks like one, and nobody can say which way round it is, or into which currency. */
export function decideRate({ rate, currency, own, pairs }: RateQuestion, { currencies, pairs: counted }: RateAnswer, others: readonly string[] = []): FoundRate | null | undefined {
  const named = currencies.filter((one) => one.currency !== null)
  const isCode = (one: string | null): one is string => one !== null && CODE.test(one.toUpperCase())
  const rowsOf = (all: readonly { rows: number }[]): number => all.reduce((sum, { rows }) => sum + rows, 0)
  // 1, 2, 3 for a currency, or its name in words, is nothing that the map can hold against "EUR"
  if (named.length === 0 || rowsOf(named.filter((one) => isCode(one.currency))) < rowsOf(named) * NEARLY_ALL) return undefined
  const known = named.filter((one) => isCode(one.currency)).map((one) => ({ ...one, currency: one.currency!.toUpperCase(), own: isCode(one.own) ? one.own.toUpperCase() : null }))
  const foreign = known.filter(({ rows, asOne, average }) => average !== null && asOne < rows / 2)
  // every invoice is in the currency of the company
  if (foreign.length === 0) return null
  const home = own === null ? homeOf(known) ?? only(others.filter((one) => foreign.every((each) => each.currency !== one))) : null
  const ownOf = (one: (typeof foreign)[number]): string | null => (own === null ? home : one.own)

  const best = counted.map((one, at) => ({ ...one, at })).filter(({ filled, times, divided }) => filled > 0 && Math.max(times, divided) >= filled * COMES_OUT && Math.min(times, divided) <= filled * BY_CHANCE).sort((a, b) => b.filled - a.filled)
  // net times the rate is net_eur, and then net_eur divided by it is net: the amount is the one that is in the currency of the row, and that one is found by what the currencies are worth
  const votes = foreign.flatMap((one) => { const home = ownOf(one); return home === null ? [] : byWorth(one.currency, home, one.average!) ?? [] })
  const vote = only(votes)
  const sides = best.filter(({ times, divided }) => vote === null || (times > divided ? '*' : '/') === vote)
  const byPair = vote === null ? only(best.filter(({ at }) => isTurn(pairs[at]!, best, pairs) !== true).map(({ times, divided }) => (times > divided ? '*' as const : '/' as const))) : vote
  const op = vote ?? byPair ?? byName(rate.name)
  if (op === null || (own === null && home === null)) return null
  const most = [...foreign].filter((one) => ownOf(one) !== null && ownOf(one) !== one.currency).sort((a, b) => b.rows - a.rows)[0]
  // one that is the same on both sides in every row has been taken for a rate by its name alone
  if (!most) return null
  const fits = sides.filter(({ times, divided }) => (times > divided ? '*' : '/') === op)
  const [seen] = fits
  return {
    op, of: currency.name, into: own?.name ?? home!, isColumn: own !== null, example: exampleOf(most.currency, ownOf(most)!, op, most.average!),
    seen: seen ? { rows: Math.max(seen.times, seen.divided), of: seen.filled, amount: pairs[seen.at]![1].name } : null,
    amounts: fits.map(({ at }) => [pairs[at]![0].name, pairs[at]![1].name] as const),
  }
}
/** The same two amounts the other way round say the opposite. The one whose name has a currency or a word for the company's own is what comes out. */
function isTurn([, out]: RateQuestion['pairs'][number], best: readonly { at: number }[], pairs: RateQuestion['pairs']): boolean | null {
  const isOwn = (column: ColumnDescription): boolean => nameWords(column.name).some((word) => OWN.has(word) || CODE.test(word.toUpperCase()) && WORTH[word.toUpperCase()] !== undefined)
  return best.some(({ at }) => isOwn(pairs[at]![1])) ? !isOwn(out) : null
}
/** In Business Central, a currency factor says how many of them one unit of the own currency is worth. */
const byName = (name: string): '*' | '/' | null => { const words = nameWords(name); return words.length === 2 && words[0] === 'currency' && words[1] === 'factor' ? '/' : null }

function exampleOf(from: string, to: string, op: '*' | '/', average: number): RateExample {
  // a thousand yen are six euros, and nobody knows that by heart
  const worth = op === '*' ? average : 1 / average
  const amount = worth < 0.002 ? 1_000_000 : worth < 0.05 ? 100_000 : 1000
  const rate = inDigits(average)
  return { amount: String(amount), from, rate, full: (op === '*' ? amount * Number(rate) : amount / Number(rate)).toFixed(2).replace(/\.?0+$/, ''), to }
}

/** What the rows say about the rates of a table, by column. Where the database gives no answer in time, a person is asked. */
export async function findRates(reader: DatabaseReader, table: TableDescription): Promise<RatesOfTable> {
  if (!reader.exchangeRates || !table.readable) return {}
  const found: RatesOfTable = {}
  // `net_eur` beside `net` says which currency the company counts in
  const codes = [...new Set(table.columns.flatMap(({ name, kind }) => (kind === 'decimal' && namesMoney(name) ? nameWords(name).map((word) => word.toUpperCase()).filter((word) => WORTH[word] !== undefined) : [])))]
  for (const question of rateQuestions(table)) {
    const answer = await reader.exchangeRates(table, question)
    const said = answer === null ? null : decideRate(question, answer, codes)
    if (said !== undefined) found[question.rate.name] = said
  }
  return found
}
/** The table with what is known about its rates. */
export function withRates(table: TableDescription, rates: RatesOfTable | undefined): TableDescription {
  return rates === undefined || Object.keys(rates).length === 0 ? table : { ...table, columns: table.columns.map((column) => (Object.hasOwn(rates, column.name) ? { ...column, rate: rates[column.name]! } : column)) }
}
