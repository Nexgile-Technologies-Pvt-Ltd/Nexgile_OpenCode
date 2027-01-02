/**
 * The exchange rate that stands in each row of an invoice, as the draft of a table has it (docs/agents/questions.md, "The rate of each row"). Which way round it is, the rows have said
 * (`from-sql/rates.ts`). A person is asked with an example of them, because an amount that is divided where it has to be multiplied looks as right as the other one.
 */
import type { Rate } from '@nexgile/agent-spec/schema'
import type { FoundRate } from '../from-sql/rates.ts'

/** A column as the description of its table has it. */
interface Described { name: string; rate?: FoundRate | null }
/** A field as a draft has it. */
interface Drafted { type?: unknown; format?: unknown }
export interface RateGuess { value: Record<string, Rate>; text: string; reason: string }

const inEnglish = (digits: string): string => new Intl.NumberFormat('en', { maximumFractionDigits: 20 }).format(digits as `${number}`)
const listed = (names: readonly string[]): string => new Intl.ListFormat('en').format(names.map((name) => `"${name}"`))

/** `fieldOf`: what the draft calls a column. `unclear`: fields that look like a rate, and nobody can say which way round they are. */
export function ratesIn(columns: readonly Described[], fields: Readonly<Record<string, Drafted>>, fieldOf: (column: string) => string | undefined): { rates: Record<string, Rate>; guess: RateGuess | null; unclear: string[] } {
  const rates: Record<string, Rate> = {}
  const [asks, seen, unclear]: [string[], string[], string[]] = [[], [], []]
  for (const { name: column, rate: found } of columns) {
    const name = fieldOf(column)
    const field = name === undefined ? undefined : fields[name]
    if (found === undefined || name === undefined || field?.type !== 'string' || field.format !== 'decimal') continue
    const [of, into] = [found && fieldOf(found.of), found && (found.isColumn ? fieldOf(found.into) : found.into)]
    if (!found || of === undefined || of === null || into === undefined || into === null) { unclear.push(name); continue }
    rates[name] = found.op === '*' ? { from: of, to: into } : { from: into, to: of }
    const { amount, from, rate, full, to } = found.example
    asks.push(`Are ${inEnglish(amount)} ${from} with the rate ${inEnglish(rate)} in "${name}" worth ${inEnglish(full)} ${to}?`)
    const own = found.seen === null ? undefined : fieldOf(found.seen.amount)
    if (own !== undefined) seen.push(`In ${inEnglish(String(found.seen!.rows))} of ${inEnglish(String(found.seen!.of))} rows that were looked at, "${own}" is what comes out.`)
  }
  const why = 'The rates in the rows say so. Every question can then add up amounts in several currencies, each with the rate of its row.'
  return { rates, guess: asks.length === 0 ? null : { value: rates, text: asks.join(' '), reason: [...seen, why].join(' ') }, unclear }
}
/** The amounts that a rate has told apart: what times the rate of its row is the other one is in the currency of the row. `into`: a currency, or the field that names it. */
export function amountsOfRates(columns: readonly Described[], fieldOf: (column: string) => string | undefined): Map<string, { currency: string } | { currency_field: string }> {
  const said = new Map<string, { currency: string } | { currency_field: string }>()
  for (const { rate } of columns) {
    const [of, into] = [rate && fieldOf(rate.of), rate && (rate.isColumn ? fieldOf(rate.into) : rate.into)]
    if (!rate || of === undefined || of === null || into === undefined || into === null) continue
    for (const [amount, full] of rate.amounts) {
      const [one, other] = [fieldOf(amount), fieldOf(full)]
      if (one !== undefined && !said.has(one)) said.set(one, { currency_field: of })
      if (other !== undefined && !said.has(other)) said.set(other, rate.isColumn ? { currency_field: into } : { currency: into })
    }
  }
  return said
}
/** What only a person can answer. */
export const askOfRates = (unclear: readonly string[]): string =>
  `${listed(unclear)} ${unclear.length === 1 ? 'looks like the exchange rate' : 'look like exchange rates'} of each row, and nothing says which way round. Is an amount taken times it or divided by it, and in which currency is it then? Say it at this column. Then amounts in several currencies can be added up.`

/** What an amount says of itself, and no rate does. */
const OF_AMOUNTS = new Set(['currency', 'currency_field', 'tax', 'unit', 'unit_field'])
/** The same field as a rate. */
export function withRate<Of extends object>(field: Of, rate: Rate): Of {
  return { ...Object.fromEntries(Object.entries(field).filter(([name]) => !OF_AMOUNTS.has(name))), rate } as unknown as Of
}
