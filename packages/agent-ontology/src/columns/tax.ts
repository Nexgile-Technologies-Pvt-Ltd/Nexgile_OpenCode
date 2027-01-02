/**
 * Whether the tax is in an amount, where its source says it: in the comment of a column ("net, without VAT"), in its name (`total_ttc`, `price_excl_vat`, `税抜金額`), or by a column beside it that holds
 * the tax alone. Two amounts in euros look the same, and a sum of one with the tax and one without it is a number that nobody has (docs/agents/questions.md, "With the tax, or without it").
 * What no word says stays unsaid. `net` alone says nothing: many lists mean "after the discount" by it, and a weight is net, too.
 */
import { DISCOUNT, GROSS, isQuantity, isTaxItself, nameWords, NET, OF_TAX_DENSE, taxSaid } from '@nexgile/agent-spec/names'
import type { Tax } from '@nexgile/agent-spec/schema'

export { taxSaid }

/** A field as a draft has it, whatever it came from. */
interface Drafted { type?: unknown; format?: unknown; title?: unknown; description?: unknown; currency?: unknown; currency_field?: unknown; tax?: Tax }
export interface TaxGuess { value: Record<string, Tax>; text: string; reason: string }

const wordsIn = (text: string): string => nameWords(text).join(' ')
const isAmount = ({ type, format }: Drafted): boolean => type === 'string' && format === 'decimal'
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const quoted = (names: readonly string[]): string => new Intl.ListFormat('en').format(names.map((name) => `"${name}"`))

/**
 * The tax in the amounts of a table. `columnOf`: what a field is called in its source. `guess` is the part of it that no word says: a net amount with the tax beside it, so a person is asked. With a discount in the table, net is the price after it as often as the one without the tax, and nothing is guessed.
 */
export function taxesIn(fields: Readonly<Record<string, Drafted>>, columnOf: (field: string) => string = (field) => field): { taxes: Record<string, Tax>; guess: TaxGuess | null } {
  const taxes: Record<string, Tax> = {}
  const amounts = Object.entries(fields).filter(([, field]) => isAmount(field) && field.tax === undefined)
  const names = Object.keys(fields).map(columnOf)
  // `vat` alone is a rate as often as an amount, unless what it belongs to stands there as well
  const hasWhole = names.some((name) => nameWords(name).some((word) => NET.has(word) || GROSS.has(word) || word === 'total' || word === 'subtotal'))
  const open: Array<readonly [string, readonly string[]]> = []
  for (const [name, field] of amounts) {
    const column = columnOf(name)
    if (isTaxItself(column)) { if (hasWhole || nameWords(column).length > 1 || OF_TAX_DENSE.test(column) || field.currency !== undefined || field.currency_field !== undefined) taxes[name] = 'alone'; continue }
    if (isQuantity(column)) continue
    // what somebody has written about the column counts more than its name
    const said = taxSaid(text(field.description)) ?? taxSaid(text(field.title)) ?? taxSaid(wordsIn(column)) ?? taxSaid(column)
    if (said !== null) taxes[name] = said
    else open.push([name, nameWords(column)])
  }
  const alone = Object.keys(taxes).filter((name) => taxes[name] === 'alone')
  if (alone.length === 0 || names.some((name) => DISCOUNT.test(name))) return { taxes, guess: null }
  const [net, gross] = [NET, GROSS].map((kind) => open.filter(([, words]) => words.some((word) => kind.has(word))).map(([name]) => name)) as [string[], string[]]
  if (net.length + gross.length === 0) return { taxes, guess: null }
  const value = Object.fromEntries([...net.map((name) => [name, 'excluded' as const]), ...gross.map((name) => [name, 'included' as const])])
  const guess = {
    value, text: [...(net.length > 0 ? [`Is the tax left out of ${quoted(net)}?`] : []), ...(gross.length > 0 ? [`Is the tax in ${quoted(gross)}?`] : [])].join(' '),
    reason: `The tax stands beside it by itself, in ${quoted(alone)}.`,
  }
  return { taxes: { ...taxes, ...value }, guess }
}
/** The same fields with the tax in them. */
export const withTaxes = <Of extends Drafted>(fields: Readonly<Record<string, Of>>, taxes: Readonly<Record<string, Tax>>): Record<string, Of & { tax?: Tax }> =>
  Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, taxes[name] === undefined ? field : { ...field, tax: taxes[name] }]))
