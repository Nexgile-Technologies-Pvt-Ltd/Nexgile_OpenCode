/**
 * The same company, whose amounts are in several currencies, each with the exchange rate of its own row. One system writes what one unit of the currency is worth in euros, another one how many units one
 * euro is worth, and some rows have a rate below 0, which is written the other way round, or none at all. The truth is a company that has written everything in euros: whoever works it out knows
 * nothing of rates.
 */
import type { CheckedQuestion, MapEntries } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { partsOf, RATE_IN_ROW } from '@nexgile/agent-spec/meanings'
import type { Row } from '../../src/join/index.ts'
import { rounded } from './kept.ts'
import { dice } from './world.ts'

type Given = Readonly<Record<string, readonly Row[]>>
/** One in each source, and one of them is a field of a thing. */
const RATED = [['invoice', 'amount'], ['ticket', 'minutes'], ['account', 'goal']] as const
const named = (field: string) => ({ currency: `${field}_in`, by: `${field}_by`, per: `${field}_per` })
/** `by`: an amount is taken times it. `per`: it is divided by it. */
export type WayOfRate = 'by' | 'per'

const [OWN, OTHERS] = [['EUR', 'EUR', 'eur'], ['USD', 'JPY', 'usd', 'GBP']] as const
const RATES = ['0.92', '1.25', '0.00613497', '0.5', '1.087', '163.5', '2', '100', '0.919963', '1'] as const
const withRate = (fields: object, field: string, more: object): object => {
  const { currency, by, per } = named(field)
  const text = { type: 'string', nullable: true, agents_may: ['show', 'group'] }
  const rate = (from: string, to: string, title: string) => ({ type: 'string', format: 'decimal', nullable: true, title, rate: { from, to }, agents_may: ['show'] })
  return { ...fields, [field]: { ...(fields as Record<string, object>)[field], ...more }, [currency]: { ...text, title: currency }, [by]: rate(currency, 'EUR', by), [per]: rate('EUR', currency, per) }
}
const inMap = (map: MapEntries, more: (field: string) => object): MapEntries => {
  const own = structuredClone(map)
  for (const [id, field] of RATED) Object.assign(own.objects[id]!, { fields: withRate(own.objects[id]!.fields, field, more(field)) })
  return own
}

/** `map` with a currency and two rates beside these amounts, and each row with its own ones. `inEuros`: the map of the company that has everything in euros. */
export function ratedCompany(map: MapEntries, rows: Given, seed: number): { map: MapEntries; inEuros: MapEntries; rows: Record<string, Row[]> } {
  const { one, chance } = dice(seed + 4_711)
  const rate = (): string | null => (chance(0.1) ? null : chance(0.1) ? '0' : chance(0.1) ? `-${one(RATES)}` : one(RATES))
  const more = (): Row => [chance(0.08) ? null : chance(0.05) ? '' : one(chance(0.4) ? OWN : OTHERS), rate(), rate()]
  const isRated = (id: string): boolean => RATED.some(([object]) => object === id)
  const own = inMap(map, (field) => ({ currency_field: named(field).currency }))
  // two currencies are never added up, so the numbers of the company take the rate too
  for (const number of Object.values(own.numbers)) Object.assign(number, { formula: number.formula.replaceAll(/\b(?:amount|minutes|goal)\b/g, (field) => `${field} * ${named(field).by}`) })
  return {
    map: own, inEuros: inMap(map, () => ({ currency: 'EUR' })),
    rows: Object.fromEntries(Object.entries(rows).map(([id, all]) => [id, all.map((row) => (isRated(id) ? [...row, ...more()] : [...row]))])),
  }
}

/** `12.5` as whole numbers above and below a line. */
const exact = (digits: string): readonly [over: bigint, under: bigint] => { const [whole = '', behind = ''] = digits.replace('-', '').split('.'); return [BigInt(whole + behind) * (digits.startsWith('-') ? -1n : 1n), 10n ** BigInt(behind.length)] }
const DIGITS = 14
/** With so many digits behind the point, and none that says nothing. A half goes away from zero. */
function written(over: bigint, under: bigint): string {
  const [isBelow, most] = [over < 0n !== under < 0n, 10n ** BigInt(DIGITS)]
  const [a, b] = [over < 0n ? -over : over, under < 0n ? -under : under]
  const all = String((a * most * 2n + b) / (b * 2n)).padStart(DIGITS + 1, '0')
  const plain = `${all.slice(0, -DIGITS)}.${all.slice(-DIGITS)}`.replace(/\.?0+$/, '')
  return isBelow && plain !== '0' ? `-${plain}` : plain
}
/** What an amount of this row is worth in euros. */
function inEuro(amount: string | null, currency: string | null, rate: string | null, way: WayOfRate): string | null {
  const own = (currency ?? '').trim().toUpperCase()
  const isNone = rate === null || Number(rate) === 0
  if (amount === null || own === 'EUR' || (own === '' && isNone)) return amount
  if (isNone) return null
  const [[over, under], [up, down]] = [exact(amount), exact(rate.replace('-', ''))]
  return (way === 'by') !== rate.startsWith('-') ? written(over * up, under * down) : written(over * down, under * up)
}
/** The rows of the company that has everything in euros, changed with the one or the other rate of each row. */
export const rowsInEuros = ({ objects }: MapEntries, rows: Given, way: WayOfRate): Record<string, Row[]> =>
  Object.fromEntries(Object.entries(rows).map(([id, all]) => {
    const field = RATED.find(([object]) => object === id)?.[1]
    if (field === undefined) return [id, [...all]]
    const at = (name: string): number => Object.keys(objects[id]!.fields).indexOf(name)
    const [amount, currency, rate] = [at(field), at(named(field).currency), at(named(field)[way])]
    return [id, all.map((row) => row.map((value, place) => (place === amount ? inEuro(value, row[currency]!, row[rate]!, way) : value)))]
  }))

/** The same question to the company with rates: each of these amounts with the one of its row. */
export const withRates = (question: string, way: WayOfRate): string =>
  question.replaceAll(/'(?:[^']|'')*'|\b(\w+)\.(amount|minutes|goal)\b/g, (whole, as?: string, field?: string) => (as === undefined ? whole : `(${whole} ${way === 'by' ? '*' : '/'} ${as}.${named(field!)[way]})`))
const isRate = (expr: Expr): boolean => [...partsOf(expr)].some((part) => part.kind === 'call' && part.name === RATE_IN_ROW)
/** An amount that was changed with the rate of its row is shown with two digits behind the point where it is money, and with four where it is none any more, as the shares of a division are. */
export function shownInEuros(lines: ReadonlyArray<ReadonlyArray<string | null>>, { columns, keys }: Pick<CheckedQuestion, 'columns' | 'keys'>): Array<Array<string | null>> {
  const digits = columns.map(({ from, unit }) => {
    const key = 'key' in from ? keys[from.key]! : null
    const expr = 'formula' in from ? from.formula : key?.kind === 'number' ? key.expr : null
    return expr !== null && isRate(expr) ? (/^[A-Z]{3}$/.test(unit ?? '') ? 2 : 4) : null
  })
  return lines.map((line) => line.map((value, at) => (value === null || digits[at] === null ? value : rounded(value, digits[at]!))))
}
