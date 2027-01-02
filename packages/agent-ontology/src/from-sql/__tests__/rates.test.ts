import { describe, expect, test } from 'bun:test'
import { EMPTY_MAP } from '../../entry/index.ts'
import { draftFromDatabase, placeDrafts, type DraftOptions, type DraftProgress } from '../index.ts'
import { columns, memoryDatabase, rows, table, type MadeTable } from './memory-database.ts'
import { rateQuestions } from '../rates.ts'

const COINS = [['EUR', 1], ['USD', 0.855], ['JPY', 0.0061]] as const
const coin = (n: number) => COINS[n % 3]!
/** Invoices as SAP keeps them, orders as Business Central does, bookings of two companies, and a list of rates, which has no amount. */
const TABLES = (): MadeTable[] => [
  table('fin.bkpf', { belnr: 'integer', waers: 'text(5)', kursf: 'decimal', wrbtr: 'decimal', dmbtr: 'decimal' }, {
    primaryKey: ['belnr'], data: rows(90, (n) => ({ belnr: n, waers: coin(n)[0], kursf: n % 3 === 0 ? 0 : coin(n)[1], wrbtr: 100 * n, dmbtr: 100 * n * coin(n)[1] })),
  }),
  table('fin.sales_header', { no: 'integer', currency_code: 'text(10)', currency_factor: 'decimal', amount: 'decimal' }, {
    primaryKey: ['no'], data: rows(90, (n) => ({ no: n, currency_code: coin(n)[0], currency_factor: 1 / coin(n)[1], amount: 100 * n })),
  }),
  table('fin.bookings', { no: 'integer', currency: 'text(3)', home_currency: 'text(3)', exchange_rate: 'decimal', amount: 'decimal' }, {
    primaryKey: ['no'], data: rows(90, (n) => ({ no: n, currency: coin(n)[0], home_currency: n % 2 === 0 ? 'EUR' : 'USD', exchange_rate: coin(n)[1] / (n % 2 === 0 ? 1 : 0.855), amount: 100 * n })),
  }),
  table('fin.pricing', { no: 'integer', currency: 'text(3)', exchange_rate: 'decimal', amount: 'decimal' }, {
    primaryKey: ['no'], data: rows(90, (n) => ({ no: n, currency: 'USD', exchange_rate: 1.01, amount: 100 * n })),
  }),
  table('fin.rates', { currency: 'text(3)', valid_on: 'date', exchange_rate: 'decimal' }, { primaryKey: ['currency', 'valid_on'], data: rows(30, (n) => ({ currency: coin(n)[0], valid_on: `2026-01-${String(n).padStart(2, '0')}`, exchange_rate: coin(n)[1] })) }),
]
async function draft(more: Partial<DraftOptions> = {}, options: Parameters<typeof memoryDatabase>[1] = {}) {
  const tables = TABLES()
  const reader = memoryDatabase(tables, options)
  const drafts = await draftFromDatabase({ reader, tables: tables.map(({ schema, name }) => ({ schema, name })), questions: true, ...more })
  const { map } = await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, '2027-01-02T00:00:00Z', { ask: 'warehouse' })
  const object = (name: string) => map.entries.find(({ kind, content }) => kind === 'object' && content.table === `fin.${name}`)!
  const rates = (name: string) => Object.fromEntries(Object.entries(object(name).content.fields as Record<string, { rate?: unknown }>).flatMap(([field, { rate }]) => (rate === undefined ? [] : [[field, rate]])))
  const points = (name: string) => (object(name).open ?? []).filter(({ code }) => code === 'rate').map(({ kind, text }) => [kind, text])
  return { reader, map, object, rates, points }
}

describe('the exchange rate of each row in a draft', () => {
  test('is known by what the rows say, whichever way round it is, and a person is asked with an example', async () => {
    const { rates, points, object, map } = await draft()
    expect([rates('bkpf'), rates('sales_header'), rates('bookings')]).toEqual([{ kursf: { from: 'waers', to: 'EUR' } }, { currency_factor: { from: 'EUR', to: 'currency_code' } }, { exchange_rate: { from: 'currency', to: 'home_currency' } }])
    expect(points('bkpf')).toEqual([['guess', 'Are 1,000 USD with the rate 0.855 in "kursf" worth 855 EUR?']])
    expect(points('sales_header')).toEqual([['guess', 'Are 1,000 USD with the rate 1.17 in "currency_factor" worth 854.7 EUR?']])
    // nobody adds up rates, and no number of the draft does
    expect(object('bkpf').content.fields).toMatchObject({ kursf: { agents_may: ['show'] } })
    expect(map.entries.filter(({ kind }) => kind === 'number').map(({ content }) => String(content.formula ?? '')).filter((formula) => /kursf|factor|exchange_rate/.test(formula))).toEqual([])
  })

  test('tells the amounts apart: one is in the currency of its row, and the other is what comes out', async () => {
    const { object } = await draft()
    const said = (name: string, field: string) => { const { currency, currency_field } = (object(name).content.fields as Record<string, Record<string, unknown>>)[field]!; return [currency, currency_field] }
    expect([said('bkpf', 'wrbtr'), said('bkpf', 'dmbtr')]).toEqual([[undefined, 'waers'], ['EUR', undefined]])
    // one amount alone says nothing
    expect(said('pricing', 'amount')).toEqual([undefined, undefined])
  })

  test('is asked for where the rows do not say which way round it is, and a list of rates is none', async () => {
    const { rates, points } = await draft()
    expect([rates('pricing'), points('pricing')]).toEqual([{}, [['question', expect.stringContaining('"exchange_rate" looks like the exchange rate of each row')]]])
    expect([rates('rates'), points('rates')]).toEqual([{}, []])
  })

  test('is a question too when the database has no answer in time', async () => {
    const { rates, points } = await draft({}, { noRates: true })
    expect([rates('bkpf'), points('bkpf').map(([kind]) => kind)]).toEqual([{}, ['question']])
  })

  test('is not counted again when a draft goes on, and what is kept of it holds no value of a row', async () => {
    let saved: DraftProgress | undefined
    const first = await draft({ save: (progress) => { saved = structuredClone(progress) } })
    const second = await draft({ progress: saved! })
    expect([first, second].map(({ reader }) => reader.asked.filter(({ method }) => method === 'exchangeRates').length)).toEqual([4, 0])
    expect(second.rates('bkpf')).toEqual(first.rates('bkpf'))
    expect(second.points('bkpf')).toEqual(first.points('bkpf'))
  })
})

test('which columns are asked: a rate beside one currency and an amount, with the currency of the company where it stands there', () => {
  const asked = (short: Record<string, string>, more: Partial<MadeTable> = {}) =>
    rateQuestions({ ...table('a.b', {}), columns: columns(short), ...more }).map(({ rate, currency, own, pairs }) => [rate.name, currency.name, own?.name ?? null, pairs.length])
  expect(asked({ id: 'integer', waers: 'text(5)', kursf: 'decimal', hwaer: 'text(5)', wrbtr: 'decimal', dmbtr: 'decimal' })).toEqual([['kursf', 'waers', 'hwaer', 2]])
  // a tax rate, a rate without an amount or a currency, and two currencies of which nobody knows which one counts
  expect(asked({ id: 'integer', currency: 'text(3)', tax_rate: 'decimal', amount: 'decimal' })).toEqual([])
  expect(asked({ id: 'integer', currency: 'text(3)', exchange_rate: 'decimal' })).toEqual([])
  expect(asked({ id: 'integer', exchange_rate: 'decimal', amount: 'decimal' })).toEqual([])
  expect(asked({ id: 'integer', order_currency: 'text(3)', invoice_currency: 'text(3)', exchange_rate: 'decimal', amount: 'decimal' })).toEqual([])
})
