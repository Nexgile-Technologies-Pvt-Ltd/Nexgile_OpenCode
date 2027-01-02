/** Amounts that their source keeps in cents, in thousands or in the smallest coin of each currency: every question has them in full, and nobody makes euros of them once more (#2215). */
import { describe, expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import { checkAcross, checkNumber, factorOf, keptOf, type MapForNumbers, moved, placesOfCoin } from '../../meanings/index.ts'
import { KEPT_IN, type ObjectField, ObjectSchema, type PackageNumber } from '../../schema/index.ts'
import { type Askable, askableOf, calledMoney, centsLimits, checkQuestion, isKeptInCents, tellTables } from '../index.ts'

const text = (more: object = {}) => ({ type: 'string', agents_may: ['show', 'group', 'join'], ...more })
const amount = (more: object = {}) => ({ type: 'string', format: 'decimal', agents_may: ['show', 'add_up'], ...more })
const byId = <T extends { id: string }>(...all: T[]): Record<string, T> => Object.fromEntries(all.map((one) => [one.id, one]))
const MAP = {
  objects: byId(
    object('invoice', 'erp', ['no'], {
      no: text(), day: text({ format: 'date' }), customer_no: text(), currency: text({ title: 'Currency' }), pieces: { type: 'integer', agents_may: ['show', 'add_up'] },
      net_ct: amount({ title: 'Net', currency: 'EUR', kept_in: 'hundredths' }), plan: amount({ title: 'Plan', currency: 'EUR', kept_in: 'thousands' }), paid: amount({ title: 'Paid', currency_field: 'currency', kept_in: 'minor_units' }),
      budget: amount({ title: 'Budget', currency: 'EUR', kept_in: 'hundreds' }), stock: amount({ title: 'Stock', unit: 'pcs', kept_in: 'hundreds' }), sold: amount({ title: 'Sold', unit: 'pcs' }), weight: amount({ title: 'Weight', unit: 'kg' }),
      fee_ct: { type: 'integer', title: 'Fee in cents', agents_may: ['show', 'add_up'] }, freight: amount({ title: 'Freight', currency: 'EUR' }),
    }),
    object('customer-row', 'crm', ['customer_no'], { customer_no: text(), region: text() }),
  ),
  things: {}, links: byId(link('invoice-customer', 'invoice', 'customer_no', 'customer-row', 'customer_no')),
  numbers: byId(number('turnover', { title: 'Turnover', object: 'invoice', formula: 'sum(net_ct)', unit: 'EUR', day: 'day' }), number('fees', { title: 'Fees', object: 'invoice', formula: 'sum(fee_ct)', unit: 'EUR', day: 'day' })),
}
const askable: Askable = askableOf({ ...(MAP as unknown as MapForNumbers), examples: {} }, Object.keys(MAP.objects), () => true, ['sales'], { things: [], connections: ['crm', 'erp'] })
const check = (query: string) => checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
const asked = (query: string): string => {
  const found = check(query)
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return [...found.question.columns.map(({ title, unit }) => `${title}: ${unit ?? '-'}`), ...found.question.notes].join(' | ')
}
const refused = (query: string): string => { const found = check(query); if (found.ok) throw new Error(`Nobody refused it: ${query}`); return found.problems.map(({ code, message }) => `${code}: ${message}`).join(' ') }

describe('the point moves, and nothing is rounded', () => {
  test('over digits of any length, in both directions', () => {
    const MOVED = [['4711', -2, '47.11'], ['5', -2, '0.05'], ['100', -2, '1'], ['-35', -2, '-0.35'], ['47.115', 2, '4711.5'], ['0.01', 2, '1'], ['10000', 2, '1000000'], ['12.5', 3, '12500'], ['12500', -3, '12.5'], ['0', -2, '0'], ['0.00', 2, '0'], ['-0', 3, '0'], ['007', 1, '70'],
      ['123456789012345678901234567890', -6, '123456789012345678901234.56789'], ['0.000001', 6, '1'], ['1', 9, '1000000000'], ['1', -6, '0.000001'], ['12.345', 1, '123.45'], ['12.345', -1, '1.2345']] as const
    for (const [digits, places, wanted] of MOVED) expect([digits, places, moved(digits, places)]).toEqual([digits, places, wanted])
    for (const none of ['', '1e5', ' 1', '1.', '.5', 'NaN', '--1', '1,000']) expect(moved(none, 2)).toBeNull()
    expect([factorOf(-2), factorOf(3), factorOf(-6)]).toEqual(['0.01', '1000', '0.000001'])
  })

  test('there and back again it is the same', () => {
    for (let at = 0; at < 2000; at++) {
      const value = `${at % 3 === 0 ? '-' : ''}${(at * 7919) % 100003}${at % 2 === 0 ? '' : `.${String((at * 31) % 97 + 1).replace(/0+$/, '')}`}`
      const places = (at % 13) - 6
      const plain = moved(value, 0)!
      expect([value, places, moved(moved(value, places)!, -places)]).toEqual([value, places, plain])
      expect(Number(plain)).toBe(Number(value) + 0)
    }
  })

  test('each word says by how much, and of the smallest coin the currency says it', () => {
    const field = (more: object): ObjectField => ({ type: 'string', format: 'decimal', ...more }) as ObjectField
    expect(KEPT_IN.filter((one) => one !== 'minor_units').map((one) => { const kept = keptOf(field({ kept_in: one })); return kept && 'moves' in kept ? kept.moves : null })).toEqual([-6, -4, -3, -2, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(['EUR', 'JPY', 'KWD', 'CLF', 'usd', ' krw '].map(placesOfCoin)).toEqual([2, 0, 3, 4, 2, 0])
    expect([{ currency: 'EUR' }, { currency: 'KWD' }, { currency: 'JPY' }, { currency_field: 'cur' }, {}].map((more) => keptOf(field({ kept_in: 'minor_units', ...more })))).toEqual([{ moves: -2 }, { moves: -3 }, null, { byCurrencyIn: 'cur' }, null])
    expect([field({}), { type: 'integer' } as ObjectField].map(keptOf)).toEqual([null, null])
  })
})

describe('a question', () => {
  test('has the amounts in their currency, and says nothing of cents', () => {
    expect(asked('select min(net_ct) as net, sum(plan) as plan, sum(freight) as freight from invoice')).toBe('net: EUR | plan: EUR | freight: EUR')
    expect(asked('select sum(net_ct) + sum(freight) as gross from invoice')).toBe('gross: EUR')
    expect(asked('select no, net_ct from invoice where net_ct > 10000')).toBe('no: - | Net: EUR')
    expect(asked('select sum(fee_ct) as fee from invoice')).toMatch(/^fee: cents \| .*"fee" is an amount in cents\./)
    expect(isKeptInCents('net_ct', MAP.objects.invoice!.fields.net_ct as never)).toBe(false)
  })

  test('that makes euros of them once more is refused, with what it has to write', () => {
    const TWICE = 'made_twice: "Net" comes in full, in EUR: the map knows in what its source keeps it. Take "/ 100" out.'
    for (const query of ['select sum(net_ct) / 100 as net from invoice', 'select round(sum(net_ct) / 100.0, 2) as net from invoice', 'select no, net_ct / 100 as net from invoice', 'select no from invoice where net_ct / 100 > 50',
      'select customer_no, sum(net_ct) as net from invoice group by customer_no having sum(net_ct) / 100 > 5', 'select sum(net_ct / 100) as net from invoice', 'select customer_no from invoice group by customer_no order by sum(net_ct) / 100 desc']) expect([query, refused(query)]).toEqual([query, TWICE])
    expect(refused('select sum(plan) * 1000 as plan from invoice')).toBe('made_twice: "Plan" comes in full, in EUR: the map knows in what its source keeps it. Take "* 1000" out.')
    expect(refused("select sum(paid) / 100 as paid from invoice where currency = 'EUR'")).toContain('"Paid" comes in full: the map knows')
  })

  test('may have a share of them, a hundredth and a thousandth', () => {
    for (const query of ['select sum(net_ct) * 0.01 as part from invoice', 'select sum(net_ct) * 19 / 100 as tax from invoice', 'select sum(net_ct) / 1000 as thousands from invoice', 'select sum(plan) / 1000 as thousands from invoice', 'select sum(plan) / 100 as part from invoice',
      'select 100 * sum(net_ct) / sum(freight) as share from invoice', 'select sum(freight) / 100 as part from invoice', 'select sum(pieces) / 100 as part from invoice']) expect([query, check(query).ok]).toEqual([query, true])
  })

  test('may have a percentage of an amount that is kept in hundreds, and no amount that is a hundred times too high', () => {
    for (const query of ['select 100 * sum(budget) / sum(freight) as share from invoice', 'select round(sum(budget) * 100.0 / nullif(sum(freight), 0), 1) as share from invoice', 'select -(100 * sum(budget)) / sum(freight) as share from invoice',
      'select 100 * sum(budget) / (sum(freight) + sum(net_ct)) as share from invoice', 'select 100 * sum(stock) / sum(sold) as share from invoice', 'select no, budget * 100 / freight as share from invoice', 'select 100 * (sum(budget) / sum(freight)) as share from invoice']) expect([query, check(query).ok]).toEqual([query, true])
    const TWICE = 'made_twice: "Budget" comes in full, in EUR: the map knows in what its source keeps it. Take "* 100" out.'
    for (const query of ['select sum(budget) * 100 as budget from invoice', 'select sum(budget) * 100 / count(*) as budget from invoice', 'select sum(budget) * 100 / sum(pieces) as price from invoice', 'select sum(budget * 100) / sum(freight) as share from invoice', 'select sum(budget) * 100 / 2 as half from invoice',
      'select sum(freight) / (sum(budget) * 100) as share from invoice', 'select no from invoice where budget * 100 > 5000', 'select 100 * sum(budget) / sum(freight) as share, sum(budget) * 100 as budget from invoice', 'select customer_no from customer_row c where exists (select 1 from invoice i where i.customer_no = c.customer_no and i.budget * 100 > 50)']) expect([query, refused(query)]).toEqual([query, TWICE])
    expect(refused('select sum(stock) * 100 / sum(weight) as each from invoice')).toBe('made_twice: "Stock" comes in full: the map knows in what its source keeps it. Take "* 100" out.')
    // with thousands it is rather somebody who makes euros of them
    expect(refused('select sum(plan) * 1000 / sum(freight) as share from invoice')).toContain('Take "* 1000" out.')
  })

  test('a limit is written in full, and is none in cents', () => {
    const found = check('select no from invoice where net_ct > 10000')
    if (!found.ok) throw new Error('refused')
    expect(centsLimits(found.question, askable)).toEqual([])
    expect(calledMoney('turnover', askable)).toBeNull()
    expect(calledMoney('fees', askable)).toMatchObject({ unit: 'EUR' })
  })

  test('the model hears that they come in full', () => {
    const told = tellTables(askable, ['What is the net of all invoices?']).text
    expect(told).toContain('amount in EUR, in full: never divide it by 100')
    expect(told).toContain('amount in EUR, in full: never multiply it by 1000')
    expect(told).toContain('amount in the currency that currency names, in full: never divide it by 100')
  })
})

describe('the map', () => {
  const made = (more: object) => ObjectSchema.safeParse({ ...object('x', 'erp', ['no'], { no: text(), cur: text() }), fields: { no: text(), cur: text(), a: { type: 'string', ...more } } })
  const why = (more: object): string[] => (made(more).error?.issues ?? []).filter(({ path }) => path.includes('kept_in')).map(({ message }) => message)
  test('only an amount is kept so, and the smallest coin needs a currency beside it', () => {
    expect(why({ format: 'decimal', kept_in: 'hundredths' })).toEqual([])
    expect(why({ format: 'decimal', kept_in: 'minor_units', currency_field: 'cur' })).toEqual([])
    expect(why({ format: 'decimal', kept_in: 'minor_units', currency: 'JPY' })).toEqual([])
    expect(why({ format: 'date', kept_in: 'hundredths' })).toEqual(['Only a number is kept in hundredths or thousands. Say "format: decimal" for "a", or take "kept_in" out.'])
    for (const more of [{}, { currency_field: 'order.cur' }]) expect(why({ format: 'decimal', kept_in: 'minor_units', ...more })).toEqual([expect.stringContaining('What the smallest coin is depends on the currency.')])
    expect(why({ format: 'decimal', kept_in: 'cents' })).toHaveLength(1)
  })

  test('a number over them that divides by 100 is a mistake, over one table and over several', () => {
    const table = { fields: MAP.objects.invoice!.fields } as never
    const of = (formula: string, where?: string) => checkNumber({ formula, ...(where !== undefined && { where }), unit: 'EUR' }, table).problems.map(({ code, path }) => `${code} ${path.join('.')}`)
    expect(of('sum(net_ct)')).toEqual([])
    expect(of('sum(net_ct) / 100')).toEqual(['made_twice formula'])
    expect([of('100 * sum(budget) / sum(freight)'), of('100 * sum(budget) / count()')]).toEqual([[], ['made_twice formula']])
    expect(of('sum(net_ct)', 'net_ct / 100 > 5')).toEqual(['made_twice where'])
    const over = (formula: string, more: Partial<PackageNumber> = {}) => {
      const map = { ...MAP, things: byId(thing('customer', { crm: { object: 'customer-row', key: 'customer_no' } })), numbers: byId(number('euros', { title: 'Euros', thing: 'customer', formula, unit: 'EUR', ...more })) } as unknown as MapForNumbers
      return checkAcross('euros', map).problems.map(({ code, path }) => `${code} ${path.join('.')}`)
    }
    expect(over('sum(invoice.net_ct)')).toEqual([])
    expect(over('sum(invoice.net_ct) / 100')).toEqual(['made_twice formula'])
    expect(over('sum(invoice.net_ct)', { where: 'invoice.plan * 1000 > 5' })).toEqual(['made_twice where'])
  })
})
