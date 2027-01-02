/** The exchange rate that stands in each row (docs/agents/questions.md, "The rate of each row"): what the form offers, and what a column becomes. */
import { itemsOf, fieldsOf, textOf, type Fields } from './form-parts'

/** An amount times the rate is in the other currency, or an amount divided by it. */
export type RateWay = 'times' | 'divided'
/** `of`: the field with the currency of the amount. `into`: the other currency, or the field that holds it. */
export interface RateSaid { way: RateWay; of: string; into: string }

/** Only an amount can be one, and none that somebody has said the currency, the tax or the unit of. */
export const canBeRate = ({ type, format, enum: choices, currency, currency_field: holder, tax, unit, unit_field: unitHolder, rate }: Fields): boolean =>
  rate !== undefined || (type === 'string' && format === 'decimal' && [choices, currency, holder, tax, unit, unitHolder].every((one) => one === undefined))

/** What people say of it: the amount has its currency in a field, and the other one is mostly the currency of the company. `chosen`: between two fields, the file does not say from which side somebody looks at it. */
export function rateSaid(rate: unknown, isField: (name: string) => boolean, chosen: RateWay | null = null): RateSaid | null {
  if (rate === undefined) return null
  const { from, to } = fieldsOf(rate)
  const [one, other] = [textOf(from), textOf(to)]
  return (chosen ?? (!isField(one) && isField(other) ? 'divided' : 'times')) === 'divided' ? { way: 'divided', of: other, into: one } : { way: 'times', of: one, into: other }
}
export const rateOf = ({ way, of, into }: RateSaid): Record<string, unknown> => (way === 'times' ? { from: of, to: into } : { from: into, to: of })

/** The column as a rate. Nobody adds rates up, and examples of one say nothing. Null: it is none. */
export function withRate(field: Fields, said: RateSaid | null): Record<string, unknown> {
  const { rate: _rate, ...own } = field
  if (said === null) return own
  const made = { ...own, rate: rateOf(said) }
  if (!Array.isArray(field.agents_may) || !field.agents_may.includes('add_up')) return made
  const may = itemsOf(field.agents_may).filter((right) => right !== 'add_up')
  return { ...made, agents_may: may.length > 0 ? may : ['show'] }
}

/** What the form begins with: the field that names the currency of an amount of this table already, and the currency in which others are. */
export function firstRate(fields: Fields, columns: ReadonlyArray<{ name: string }>): RateSaid {
  const all = Object.values(fields).map(fieldsOf)
  const only = (found: readonly string[]): string => { const different = [...new Set(found.filter((one) => one !== ''))]; return different.length === 1 ? different[0]! : '' }
  const of = only(all.map(({ currency_field: holder }) => textOf(holder)).filter((one) => columns.some(({ name }) => name === one)))
  return { way: 'times', of, into: only(all.map(({ currency }) => textOf(currency))) }
}
