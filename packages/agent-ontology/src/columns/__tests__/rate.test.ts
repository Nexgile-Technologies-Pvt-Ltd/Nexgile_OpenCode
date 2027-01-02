/** Which way round an exchange rate is, as the rows of a table say it, and what a person is asked (#2215). */
import { describe, expect, test } from 'bun:test'
import type { ColumnDescription, TableDescription } from '../../from-sql/describe.ts'
import { decideRate, findRates, type RateAnswer, rateQuestions, withRates } from '../../from-sql/rates.ts'
import { askOfRates, ratesIn } from '../rate.ts'

const column = (name: string, kind: ColumnDescription['kind'] = 'decimal', more: object = {}): ColumnDescription => ({ name, kind, type: kind === 'text' ? 'varchar(3)' : 'numeric(12,2)', nullable: true, ...(kind === 'text' && { maxLength: 3 }), ...more })
const table = (...columns: ColumnDescription[]): TableDescription => ({ schema: 'fi', name: 'invoices', kind: 'table', columns, primaryKey: ['no'], uniqueKeys: [], foreignKeys: [], rows: { count: 100, how: 'counted' }, readable: true })
const NO = column('no', 'integer')
const asks = (...columns: ColumnDescription[]): string[] => rateQuestions(table(NO, ...columns)).map(({ rate, currency, own, pairs }) => `${rate.name}: ${currency.name}${own ? ` into ${own.name}` : ''}${pairs.map(([one, other]) => ` ${one.name}>${other.name}`).join('')}`)

describe('the columns that are looked at', () => {
  test('are called like a rate, and stand beside an amount and its currency', () => {
    expect(asks(column('net'), column('waers', 'text'), column('kursf'))).toEqual(['kursf: waers'])
    expect(asks(column('NETTO'), column('NETTO_EUR'), column('WAEHRUNG', 'text'), column('Umrechnungskurs'))).toEqual(['Umrechnungskurs: WAEHRUNG NETTO>NETTO_EUR NETTO_EUR>NETTO'])
    expect(asks(column('wrbtr'), column('dmbtr'), column('WAERS', 'text'), column('HWAER', 'text'), column('KURSF'))).toEqual(['KURSF: WAERS into HWAER wrbtr>dmbtr dmbtr>wrbtr'])
    expect(asks(column('amount'), column('currency_code', 'text'), column('currency_factor'))).toEqual(['currency_factor: currency_code'])
  })
  test('are none in a table of rates, of hours or of taxes, and none where two columns hold a currency of the amount', () => {
    for (const columns of [
      [column('currency', 'text'), column('since', 'date'), column('exchange_rate')], [column('hours'), column('currency', 'text'), column('rate')], [column('net'), column('currency', 'text'), column('tax_rate')],
      [column('net'), column('exchange_rate')], [column('net'), column('exchange_rate'), column('order_currency', 'text'), column('invoice_currency', 'text')], [column('net'), column('exchange_rate'), column('currency', 'integer')],
    ]) expect(asks(...columns)).toEqual([])
  })
})

const NET = [column('net'), column('waers', 'text'), column('kursf')]
const decided = (currencies: [string | null, number, number, number | null, (string | null)?][], { columns = NET, pairs = [], codes = [] }: { columns?: ColumnDescription[]; pairs?: RateAnswer['pairs']; codes?: string[] } = {}) => {
  const found = decideRate(rateQuestions(table(NO, ...columns))[0]!, { currencies: currencies.map(([currency, rows, asOne, average, own = null]) => ({ currency, own, rows, asOne, average })), pairs }, codes)
  return found && [`${found.of} ${found.op} ${found.into}`, `${found.example.amount} ${found.example.from} at ${found.example.rate}: ${found.example.full} ${found.example.to}`, ...(found.seen ? [`${found.seen.rows} of ${found.seen.of} ${found.seen.amount}`] : [])]
}

describe('which way round it is', () => {
  test('is what the currencies are worth, and the own one is that whose rate is always 1 or nothing', () => {
    expect(decided([['EUR', 60, 60, null], ['USD', 30, 0, 0.855], ['JPY', 10, 0, 0.0061]])).toEqual(['waers * EUR', '1000 USD at 0.855: 855 EUR'])
    expect(decided([['EUR', 60, 60, null], ['USD', 30, 0, 1.17], ['JPY', 10, 0, 164]])).toEqual(['waers / EUR', '1000 USD at 1.17: 854.7 EUR'])
    expect(decided([['EUR', 60, 60, null], ['JPY', 10, 0, 0.0061]])).toEqual(['waers * EUR', '100000 JPY at 0.0061: 610 EUR'])
    expect(decided([['usd', 60, 60, null], ['eur', 30, 1, 1.1234567]])).toEqual(['waers * USD', '1000 EUR at 1.123: 1123 USD'])
  })
  test('is the currency of each company where the table has it', () => {
    const columns = [...NET, column('hwaer', 'text')]
    expect(decided([['EUR', 60, 60, null, 'EUR'], ['USD', 30, 0, 0.86, 'EUR'], ['JPY', 20, 0, 172, 'CHF'], ['CHF', 9, 9, null, 'CHF']], { columns })).toBeNull()
    expect(decided([['EUR', 60, 60, null, 'EUR'], ['USD', 30, 0, 0.86, 'EUR'], ['EUR', 20, 0, 0.97, 'CHF'], ['CHF', 9, 9, null, 'CHF']], { columns })).toEqual(['waers * hwaer', '1000 USD at 0.86: 860 EUR'])
  })
  test('is what comes out beside it, when the currencies do not say it', () => {
    const columns = [column('net'), column('net_eur'), column('waers', 'text'), column('kursf')]
    // net times the rate is net_eur, and so net_eur divided by it is net
    const pairs = [{ filled: 40, times: 39, divided: 0 }, { filled: 40, times: 0, divided: 39 }]
    expect(decided([['EUR', 60, 60, null], ['XAU', 40, 0, 2400]], { columns, pairs })).toEqual(['waers * EUR', '1000 XAU at 2400: 2400000 EUR', '39 of 40 net_eur'])
    expect(decided([['EUR', 60, 60, null], ['XAU', 40, 0, 2400]], { columns, pairs: pairs.toReversed() })).toEqual(['waers / EUR', '1000000 XAU at 2400: 416.67 EUR', '39 of 40 net_eur'])
    // and says it beside what they are worth, with the currency from the name where no invoice is in euros
    expect(decided([['USD', 40, 0, 0.855]], { columns, pairs, codes: ['EUR'] })).toEqual(['waers * EUR', '1000 USD at 0.855: 855 EUR', '39 of 40 net_eur'])
  })
  test('is asked where nothing says it, and a column with other values is no rate', () => {
    // a rate for a hundred yen, both ways at once, a currency that nobody knows, and no currency of the company
    expect(decided([['EUR', 60, 60, null], ['JPY', 40, 0, 0.61]])).toBeNull()
    expect(decided([['EUR', 60, 60, null], ['USD', 30, 0, 0.855], ['JPY', 10, 0, 164]])).toBeNull()
    expect(decided([['EUR', 60, 60, null], ['XAU', 40, 0, 2400]])).toBeNull()
    expect(decided([['USD', 40, 0, 0.855]])).toBeNull()
    expect(decided([['EUR', 60, 60, null]])).toBeNull()
    expect(decided([['1', 60, 60, null], ['2', 40, 0, 0.855]])).toBeUndefined()
    expect(decided([[null, 60, 60, null]])).toBeUndefined()
  })
  test('of Business Central, whose invoices in the own currency name none, is in the name, and only the currency is asked', () => {
    const columns = [column('amount'), column('currency_code', 'text'), column('currency_factor')]
    expect(decided([[null, 60, 60, null], ['USD', 40, 0, 1.17]], { columns })).toBeNull()
    expect(decided([[null, 60, 60, null], ['XAU', 40, 0, 0.0004]], { columns, codes: ['EUR'] })).toEqual(['currency_code / EUR', '1000 XAU at 0.0004: 2500000 EUR'])
  })
})

describe('a draft', () => {
  const described = table(NO, column('NETTO'), column('NETTO_EUR'), column('WAERS', 'text'), column('KURSF'), column('KURS_ALT'))
  const reader = { exchangeRates: async (_: unknown, { rate }: { rate: ColumnDescription }) => (rate.name === 'KURSF' ? { currencies: [{ currency: 'EUR', own: null, rows: 60, asOne: 60, average: null }, { currency: 'USD', own: null, rows: 40, asOne: 0, average: 0.855 }], pairs: [{ filled: 1040, times: 1039, divided: 0 }, { filled: 1040, times: 0, divided: 1039 }] } : null) }
  const names: Record<string, string> = { NETTO: 'netto', NETTO_EUR: 'netto_eur', WAERS: 'waers', KURSF: 'kursf', KURS_ALT: 'kurs_alt' }
  const AMOUNT = { type: 'string', format: 'decimal' }
  test('asks with an example of the rows, and says how many of them come out', async () => {
    const found = withRates(described, await findRates(reader as never, described))
    const { rates, guess, unclear } = ratesIn(found.columns, { netto: AMOUNT, netto_eur: AMOUNT, waers: { type: 'string' }, kursf: AMOUNT, kurs_alt: AMOUNT }, (one) => names[one])
    expect(rates).toEqual({ kursf: { from: 'waers', to: 'EUR' } })
    expect(guess).toEqual({
      value: rates, text: 'Are 1,000 USD with the rate 0.855 in "kursf" worth 855 EUR?',
      reason: 'In 1,039 of 1,040 rows that were looked at, "netto_eur" is what comes out. The rates in the rows say so. Every question can then add up amounts in several currencies, each with the rate of its row.',
    })
    expect(unclear).toEqual(['kurs_alt'])
    expect(askOfRates(unclear)).toStartWith('"kurs_alt" looks like the exchange rate of each row, and nothing says which way round.')
  })
  test('is as before without such a column, and where its source cannot be asked', async () => {
    expect(await findRates({} as never, described)).toEqual({})
    expect(withRates(described, {})).toBe(described)
    expect(ratesIn(described.columns, {}, (one) => names[one])).toEqual({ rates: {}, guess: null, unclear: [] })
  })
})
