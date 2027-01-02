/** An amount is added up as a place of the company does it (#2519): with the rate that stands beside it, and less where it is a credit note. */
import { describe, expect, test } from 'bun:test'
import type { MapForNumbers } from '@nexgile/agent-spec/meanings'
import { LinkSchema, ObjectSchema } from '@nexgile/agent-spec/schema'
import type { z } from 'zod'
import { isExchangeRate } from '../names.ts'
import { thingOfRows } from '../../../from-queries/index.ts'
import { measureIn, type NumbersGiven, readNumbers } from '../index.ts'
import { signedBy, termsIn } from '../money.ts'
import { columnIn, parsed } from '../parts.ts'

test('a rate of exchange is told from every other rate', () => {
  for (const [column, beside] of [['KURS', []], ['KURSF', []], ['exchange_rate', []], ['FxRate', []], ['currency_rate', []], ['CurrencyFactor', []], ['rate_to_eur', ['net']], ['eur_rate', ['amount']], ['rate', ['net_amount']], ['Wechselkurs', []]] as const) expect([column, isExchangeRate(column, beside)]).toEqual([column, true])
  for (const [column, beside] of [['rate', ['hours']], ['rate', []], ['tax_rate', ['net']], ['vat_rate', ['net']], ['daily_rate', ['days']], ['discount', ['net']], ['factor', ['net']], ['quantity', ['price']], ['conversion', ['net']], ['currency', ['net']], ['course_id', ['fee']]] as const) expect([column, isExchangeRate(column, beside)]).toEqual([column, false])
})
test('what is added up is read part by part', () => {
  const terms = (formula: string) => termsIn(parsed(formula), { nameIn: columnIn, columnOf: (name) => name.split('.').at(-1)! }).map(({ columns, rates, isLess, by }) => `${isLess ? '-' : '+'}${columns.join('*')}${rates.map(({ name, op }) => ` ${op}${name}`).join('')}${by.length > 0 ? ` by ${by.join(',')}` : ''}`)
  expect(terms('(-sum(net * kurs, kind == "G") + sum(net * kurs, kind != "G")) / 100')).toEqual(['-net *kurs by kind', '+net *kurs by kind'])
  expect(terms('sum(net / kurs) - sum(a.cost) + average(-fee)')).toEqual(['+net /kurs', '-a.cost', '-fee'])
  expect(terms('sum(net - tax * kurs)')).toEqual(['+net', '-tax *kurs'])
  expect(terms('median(net * kurs, kind == "G") - percentile(net / kurs, 0.9, state == "B")')).toEqual(['+net *kurs by kind', '-net /kurs by state'])
  expect(terms('sum(100 / kurs * net)')).toEqual(['+net /kurs'])
  expect(terms('sum(net / (kurs * 100))')).toEqual(['+net /kurs'])
  expect(terms('sum(kurs) + count(kurs > 1) + max(kurs)')).toEqual(['+kurs'])
  const by = (formula: string) => signedBy(termsIn(parsed(formula), { nameIn: columnIn, columnOf: (name) => name }), (name) => name !== 'pages', (one, other) => one === other)
  expect([by('sum(net, kind != "G") + sum(net, kind == "G")'), by('sum(net, paid) - sum(cost)'), by('sum(pages, kind == "B") - sum(pages, kind == "G")')]).toEqual([[], [], []])
  expect([by('sum(net, kind != "G") - sum(net, kind == "G")'), by('sum(net) - 2 * sum(net, kind == "G")'), by('sum(net) - sum(cost, kind == "G")'), by('-sum(net, kind == "G")')]).toEqual([['kind', 'kind', 'kind', 'kind'], ['kind', 'kind'], [], []])
})

const ENTRY = { state: 'draft', source: { kind: 'database', ref: 'erp', read_at: '2027-01-01T00:00:00Z' }, owner: 'role:head', valid: { from: '2027-01-01', until: null } } as const
const text = { type: 'string', agents_may: ['show'] }
const key = { type: 'string', agents_may: ['show', 'join'] }
const cents = { type: 'integer', agents_may: ['show'] }
const decimal = { type: 'string', format: 'decimal', agents_may: ['show'] }
const byId = <Of extends { id: string }>(schema: z.ZodType<Of>, all: readonly object[]): Record<string, Of> => Object.fromEntries(all.map((one) => { const read = schema.parse({ ...ENTRY, ...one }); return [read.id, read] }))
const object = (id: string, title: string, fields: object) => ({ id, title, table: `dbo.${id}`, key: ['no'], fields: { no: key, ...fields }, questions: { connection: 'erp', rows: [] } })
const mapWith = (net: object, rate?: object): MapForNumbers => ({
  objects: byId(ObjectSchema, [
    object('rech-k', 'Invoice', { REDAT: { type: 'string', format: 'date', agents_may: ['show'] }, ART: { ...text, title: 'Kind' }, NETTO: { ...net, title: 'Net amount' }, WAEHR: { ...text, title: 'Currency' }, KURS: { ...decimal, title: 'Exchange rate', ...(rate && { rate }) }, PLAN_KURS: { ...decimal, title: 'Planned rate' }, MWST: { ...net, title: 'Tax amount' }, PAGES: cents, STORNO: text }),
    object('offer', 'Offer', { SUMME: { ...net, title: 'Total' }, WAEHR: text }), object('kurse', 'Rates', { cur: key, since: { type: 'string', format: 'date', agents_may: ['show'] }, rate: { ...decimal, description: 'What one unit is worth in EUR' } }),
    object('rech-p', 'Invoice item', { rechnung: key, BETRAG: { ...net, title: 'Amount' }, MENGE: { ...cents, title: 'Quantity' }, ARTIKEL: text }),
  ]),
  links: byId(LinkSchema, [{ id: 'item-invoice', title: 'Item to invoice', from: { object: 'rech-p', fields: ['rechnung'] }, to: { object: 'rech-k', fields: ['no'] }, many: 'from' }]), numbers: {}, things: {},
})
const TURNOVER = { object: 'rech-k', formula: '(sum(NETTO * KURS, ART != "G") - sum(NETTO * KURS, ART == "G")) / 100', where: 'STORNO == "N"', day: 'REDAT' }
const PLAIN = { object: 'rech-k', formula: 'sum(NETTO * KURS) / 100', day: 'REDAT' }
const answer = (one: Record<string, unknown>, { net = cents, rate, today = TURNOVER, rates = null, currencies = new Map([['rech-k', 'WAEHR'], ['offer', 'WAEHR']]) }: { net?: object; rate?: object; today?: object | object[] | null; rates?: object | null; currencies?: Map<string, string> } = {}): string => {
  const map = mapWith(net, rate)
  const given: NumbersGiven = { map, found: [], sentences: [], currencies, sourceOf: () => 'ERP', isOpen: () => true, language: 'en', ownThing: (one) => (rates === null ? null : thingOfRows(one, map)) }
  const found = new Map([today ?? []].flat().map((one, at) => [`n${at + 1}`, { said: one as never, measure: measureIn(one as never, map)! }]))
  const { numbers, problems } = readNumbers({ rates, numbers: [{ name: 'a_number', is: '', title: 'A number', meaning: '', also: [], over: 'invoice', where: '', day: '', unit: '', rate_day: '', sentences: [], asks: null, ...one }] }, { given, data: 'net_amount amount pages quantity rates are in EUR', found })
  return numbers[0] ? `taken: ${numbers[0].said.formula}${rate === undefined ? '' : ` in ${numbers[0].said.unit}`}` : problems[0]!.problem
}

describe('an amount with a rate beside it', () => {
  test('is added up times that rate, as the turnover of today is', () => {
    for (const net of [cents, decimal]) {
      expect(answer({ formula: 'average(net_amount) / 100' }, { net, today: PLAIN })).toBe('"net_amount" is in several currencies, as "currency" says, and they cannot be added up as they stand. n1 takes such an amount times "exchange_rate" of "invoice" before it adds it up. Do the same, or leave the number out.')
      expect(answer({ formula: 'average(net_amount * exchange_rate) / 100' }, { net, today: PLAIN })).toBe('taken: average(NETTO * KURS) / 100')
      expect(answer({ formula: 'average(net_amount * planned_rate) / 100' }, { net, today: PLAIN })).toContain('n1 takes such an amount times "exchange_rate"')
      // the wrong way round looks right too
      expect(answer({ formula: 'average(net_amount / exchange_rate)' }, { net, today: PLAIN })).toContain('n1 takes such an amount times "exchange_rate"')
      expect(answer({ formula: 'sum(net_amount) / 100', where: 'currency == "EUR"' }, { net, today: { ...PLAIN, where: 'WAEHR == "EUR"' } })).toBe('taken: sum(NETTO) / 100')
    }
  })
  test('is left out when no place of today says what its rate does', () => {
    expect(answer({ formula: 'sum(net_amount * exchange_rate)' }, { today: null })).toContain('Nothing says whether an amount is taken times "exchange_rate" or by it. Leave the number out.')
    expect(answer({ formula: 'sum(net_amount)' }, { today: null })).toContain('No table of rates can change whole numbers. Leave the number out.')
    expect(answer({ over: 'offer', formula: 'sum(total)' }, { today: PLAIN })).toContain('No table of rates can change whole numbers.')
    // an amount with digits behind the point is changed by a table of rates
    expect(answer({ formula: 'sum(net_amount)', day: 'REDAT' }, { net: decimal, today: null })).toContain('Name the table of rates in "rates"')
  })
  test('and where the map says what the rate does, it is taken so, without any place of today', () => {
    const known = { net: { ...decimal, currency_field: 'WAEHR' }, rate: { from: 'WAEHR', to: 'EUR' }, today: null }
    expect(answer({ formula: 'sum(net_amount * exchange_rate)' }, known)).toBe('taken: sum(NETTO * KURS) in EUR')
    expect(answer({ formula: 'sum(net_amount)' }, known)).toBe('"net_amount" is in several currencies, as "currency" says, and they cannot be added up as they stand. "exchange_rate" has the exchange rate of each row: take net_amount * exchange_rate, which is in EUR.')
    expect(answer({ formula: 'sum(net_amount / exchange_rate)' }, known)).toContain('so an amount in that currency is taken times it, and not divided by it. Write')
    // the other way round
    expect(answer({ formula: 'sum(net_amount / exchange_rate)' }, { ...known, rate: { from: 'EUR', to: 'WAEHR' } })).toBe('taken: sum(NETTO / KURS) in EUR')
    expect(answer({ formula: 'sum(net_amount)' }, { ...known, rate: { from: 'EUR', to: 'WAEHR' } })).toContain('take net_amount / exchange_rate, which is in EUR.')
  })
  test('or changed by a table of rates, where there is one', () => {
    const rates = { table: 'rates', currency: 'cur', since: 'since', rate: 'rate', into: 'EUR', day: '', is_worth: true }
    expect(answer({ formula: 'sum(net_amount)', day: 'REDAT' }, { net: decimal, today: PLAIN, rates })).toBe('taken: sum(NETTO)')
    expect(answer({ formula: 'sum(net_amount * exchange_rate)', day: 'REDAT' }, { net: decimal, today: PLAIN, rates })).toBe('taken: sum(NETTO * KURS)')
    expect(answer({ formula: 'sum(net_amount)', day: 'REDAT' }, { today: PLAIN, rates })).toContain('n1 takes such an amount times "exchange_rate"')
  })
  test('and nothing is asked of pages, of one currency, and of an invoice that nobody adds up', () => {
    expect(answer({ formula: 'sum(PAGES)' })).toBe('taken: sum(PAGES)')
    expect(answer({ formula: 'average(net_amount) / 100' }, { today: null, currencies: new Map() })).toBe('taken: average(NETTO) / 100')
    expect(answer({ formula: 'count()' })).toBe('taken: count()')
  })
  test('the lines of an invoice are in its currency', () => {
    const lines = { over: 'invoice_item', formula: 'sum(amount) / 100' }
    expect(answer(lines, { today: PLAIN })).toContain('"amount" of "invoice_item" belongs to one of "invoice", and those are in several currencies. n1 takes such an amount times "exchange_rate" of "invoice"')
    expect(answer({ ...lines, formula: 'sum(quantity)' })).toBe('taken: sum(MENGE)')
  })
})

describe('an amount that a place takes off for some rows', () => {
  const one = new Map<string, string>()
  test('is not added up as if each row were the same', () => {
    expect(answer({ formula: 'sum(net_amount * exchange_rate) / 100' }, { currencies: one })).toBe('n1 adds such amounts up for some rows and takes them off for others, by "kind" of "invoice". Do the same for "net_amount" with a condition in each sum, or say in "where" which of them count, or leave the number out.')
    expect(answer({ formula: 'sum(net_amount * exchange_rate, kind != "G") - sum(net_amount * exchange_rate, kind == "G")' }, { currencies: one })).toStartWith('taken: sum(NETTO * KURS, ART != "G")')
    expect(answer({ formula: 'sum(net_amount) / 100', where: 'kind == "G"' }, { currencies: one })).toBe('taken: sum(NETTO) / 100')
    expect(answer({ formula: 'sum(PAGES)' }, { currencies: one })).toBe('taken: sum(PAGES)')
  })
  test('and neither is its tax', () => {
    expect(answer({ formula: 'sum(tax_amount) / 100' }, { currencies: one })).toContain('Do the same for "tax_amount"')
    expect(answer({ formula: 'sum(net_amount)' }, { currencies: one, today: { object: 'rech-k', formula: 'sum(PAGES, ART != "G") - sum(PAGES, ART == "G")' } })).toBe('taken: sum(NETTO)')
  })
  test('and neither are its lines', () => {
    expect(answer({ over: 'invoice_item', formula: 'sum(amount) / 100' }, { currencies: one })).toContain('n1 adds such amounts up for some rows and takes them off for others, by "kind" of "invoice". Do the same for "amount"')
    expect(answer({ over: 'offer', formula: 'sum(total)' }, { currencies: one })).toBe('taken: sum(SUMME)')
    expect(answer({ over: 'invoice_item', formula: 'sum(quantity)' }, { currencies: one })).toBe('taken: sum(MENGE)')
  })
  test('unless the company adds it up as it stands somewhere', () => {
    expect(answer({ formula: 'average(net_amount) / 100' }, { currencies: one, today: { object: 'rech-k', formula: 'sum(NETTO) / 100' } })).toBe('taken: average(NETTO) / 100')
    expect(answer({ formula: 'average(net_amount) / 100' }, { currencies: one, today: [TURNOVER, { object: 'rech-k', formula: 'sum(NETTO) / 100' }] })).toBe('taken: average(NETTO) / 100')
  })
})
