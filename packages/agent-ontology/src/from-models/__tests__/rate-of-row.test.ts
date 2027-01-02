/** What a company says itself about invoices in its own currency is the rate of the map, and both halves of such a sum are one (#2215). */
import { expect, test } from 'bun:test'
import { parseExpression } from '@nexgile/agent-spec/expr'
import { withRateOfRow, type RateOfRow } from '../rate-of-row.ts'
import { changed, column, write, type ColumnName } from '../tree.ts'

const at = (field: string): ColumnName => ({ table: 'bill', field })
const RATES: Record<string, RateOfRow> = { kurs: { from: at('coin'), to: 'EUR' }, factor: { from: 'EUR', to: at('coin') }, to_home: { from: at('coin'), to: at('home') } }
const made = (formula: string, rates: Record<string, RateOfRow> = RATES): string => {
  const read = parseExpression(formula, { inRows: true })
  if (!read.ok) throw new Error(`${formula}: ${read.problem.message}`)
  const ofTable = changed(read.expr, (part) => (part.kind === 'reference' && part.reference.root === 'row' ? column('bill', part.reference.path[0]!) : part))
  return write(withRateOfRow(ofTable, ({ field }) => (Object.hasOwn(rates, field) ? rates[field]! : null)))
}

test('an amount as it stands and the others with their rate are one sum', () => {
  for (const [formula, whole] of Object.entries({
    'sum(net, coin == "EUR") + sum(net * kurs, coin != "EUR")': 'sum(net * kurs)',
    'sum(net * kurs, coin != "EUR") + sum(net, coin == "EUR")': 'sum(net * kurs)',
    'sum(net, kurs == 0) + sum(net * kurs, kurs != 0)': 'sum(net * kurs)',
    'sum(net, kurs == 0 or is_missing(kurs)) + sum(net * kurs, not (kurs == 0 or is_missing(kurs)))': 'sum(net * kurs)',
    'sum(net * kurs) + sum(net, is_missing(kurs))': 'sum(net * kurs)',
    'sum(net * kurs, kurs != 0) + sum(net, not (not is_missing(kurs) and kurs != 0))': 'sum(net * kurs)',
    'sum(net, one_of(coin, "EUR")) + sum(kurs * net, not one_of(coin, "EUR"))': 'sum(kurs * net)',
    'sum(net, factor == 0) + sum(net / factor, factor != 0)': 'sum(net / factor)',
    'sum(net - tax, coin == "EUR") + sum((net - tax) * kurs, coin != "EUR")': 'sum((net - tax) * kurs)',
    // what else counts stays, and so does everything beside it
    'sum(net, kind == "A" and coin == "EUR") + sum(net * kurs, kind == "A" and coin != "EUR")': 'sum(net * kurs, kind == "A")',
    '(sum(net, kurs == 0) + sum(net * kurs, kurs != 0)) / count()': 'sum(net * kurs) / count()',
    'sum(net, kind == "A" and kurs == 0) + sum(net * kurs, kind == "A" and kurs != 0) - sum(net, kind == "B" and kurs == 0) - sum(net * kurs, kind == "B" and kurs != 0)': 'sum(net * kurs, kind == "A") - sum(net * kurs, kind == "B")',
    // each company has its own currency
    'sum(net, coin == home) + sum(net * to_home, coin != home)': 'sum(net * to_home)',
  })) expect([formula, made(formula)]).toEqual([formula, whole])
})

test('and anything else stays as it is', () => {
  for (const formula of [
    'sum(net * kurs)', 'sum(net)',
    // dollars as they stand, yen left out, both halves for everybody, and another amount
    'sum(net, coin == "USD") + sum(net * kurs, coin != "USD")', 'sum(net, coin == "EUR") + sum(net * kurs, coin != "EUR" and coin != "JPY")', 'sum(net) + sum(net * kurs)', 'sum(tax, coin == "EUR") + sum(net * kurs, coin != "EUR")',
    'sum(net, coin == "EUR") + sum(net * kurs, coin == "USD")', 'sum(net, coin == "EUR") - sum(net * kurs, coin != "EUR")', 'sum(net, kind == "A") + sum(net * kurs, kind != "A")', 'sum(net, kurs < 1) + sum(net * kurs, kurs >= 1)',
    'sum(net, coin == "EUR") + sum(net * to_home, coin != "EUR")',
  ]) expect([formula, made(formula)]).toEqual([formula, formula])
  // without a word of the map it is a column like any other
  expect(made('sum(net, kurs == 0) + sum(net * kurs, kurs != 0)', {})).toBe('sum(net, kurs == 0) + sum(net * kurs, kurs != 0)')
})
