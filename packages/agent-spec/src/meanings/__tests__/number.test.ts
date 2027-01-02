import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import type { PackageNumber } from '../../schema/index.ts'
import { NUMBER_FUNCTIONS, NUMBER_HELP, checkFormula, checkNumber, type AskedTable } from '../index.ts'

const { objects, numbers } = fixture('sales')
const [order, product, customer] = [objects.order!, objects.product!, objects.customer!]
const said = (text: string, table: AskedTable = order, fixed?: Map<string, string>) => checkFormula(text, table, fixed).errors.map(({ code, message }) => `${code}: ${message}`)
const kindOf = (text: string, table = order) => checkFormula(text, table).type
const problems = (number: Partial<PackageNumber>, table = order) => checkNumber({ formula: 'count()', ...number }, table).problems.map(({ severity, path, code }) => `${severity} ${path.join('.')} ${code}`)

describe('a formula', () => {
  test('goes through many rows and gives one number', () => {
    for (const text of [
      'sum(net_amount)', 'sum(net_amount, region == "DE")', 'average(net_amount)', 'min(net_amount)', 'max(pieces)', 'count()', 'count(shipped_day <= promised_day)', 'count_different(customer)', 'count_different(customer, region == "DE")',
      'sum(net_amount) / count()', '100 * count(shipped_day <= promised_day) / count()', 'sum(net_amount - 5)', 'sum(net_amount) / sum(pieces)', '-sum(pieces)', '(sum(pieces) + 1) * 2',
    ]) expect([text, said(text)]).toEqual([text, []])
    expect(Object.keys(NUMBER_HELP)).toEqual([...NUMBER_FUNCTIONS])
  })

  test('knows what comes out', () => {
    expect(kindOf('sum(net_amount)')).toEqual({ kind: 'money', currency: 'EUR' })
    expect(kindOf('sum(pieces)')?.kind).toBe('whole')
    expect(kindOf('average(pieces)')?.kind).toBe('decimal')
    expect(kindOf('count() * 2')?.kind).toBe('whole')
    expect(kindOf('count(pieces > 3) / count()')?.kind).toBe('decimal')
    expect(kindOf('sum(net_amount) / count()')?.kind).toBe('money')
    // a currency goes away when money is divided by money
    expect(kindOf('sum(net_amount) / sum(net_amount)')?.kind).toBe('decimal')
  })

  test('a column alone has another value in each row', () => {
    expect(said('net_amount')).toEqual(['not_allowed: "net_amount" has another value in each row. Say what to make of them, such as sum(net_amount) or count_different(net_amount).'])
    expect(said('sum(net_amount) - pieces')[0]).toStartWith('not_allowed: "pieces" has another value')
  })

  test('what cannot be added up is not added up', () => {
    expect(said('sum(region)')[0]).toStartWith('wrong_type: "region" is no number')
    expect(said('average(order_day)')[0]).toStartWith('wrong_type')
    expect(said('sum(list_price)', product, new Map([['price_currency', 'EUR']]))[0]).toStartWith('not_allowed: "list_price" may not be added up')
    // and it has an average: whoever sees each price may see the average price
    expect(said('sum(list_price)', product)[0]).toContain('has no sum. Write average(list_price), take another column, or add "add_up"')
    expect(said('average(list_price)', product, new Map([['price_currency', 'EUR']]))).toEqual([])
    expect(said('average(list_price)', product)[0]).toStartWith('wrong_currency')
    const may = (...agents_may: string[]) => ({ fields: { ...product.fields, rating: { type: 'integer', agents_may } } }) as AskedTable
    for (const rights of [['show'], ['add_up'], ['show', 'group']]) expect([rights, said('average(rating)', may(...rights))]).toEqual([rights, []])
    expect(said('average(rating)', may('group'))).toEqual(['not_allowed: There is no average of "rating": its table says neither "show" nor "add_up" for it. Take another column, or add one of them.'])
    expect(said('sum(rating)', may('group'))[0]).toContain('has no sum. Take another column, or add "add_up"')
    expect(said('max(order_day)')[0]).toStartWith('wrong_type')
    expect(said('count_different(net_amount * 2)')[0]).toStartWith('wrong_arguments')
    expect(said('count_different(labels)', customer)[0]).toStartWith('wrong_type')
  })

  test('two currencies cannot be added up, and one is made sure of with a condition', () => {
    const priced = { fields: { ...product.fields, list_price: { ...product.fields.list_price!, agents_may: ['show', 'add_up'] } } } as AskedTable
    expect(said('sum(list_price)', priced)[0]).toStartWith('wrong_currency: The amounts in "list_price" are in the currency that "price_currency" names in each row')
    expect(said('sum(list_price)', priced, new Map([['price_currency', 'EUR']]))).toEqual([])
    expect(said('sum(list_price, price_currency == "EUR")', priced)).toEqual([])
    expect(said('sum(list_price, price_currency == "EUR" or product_no == "1")', priced)[0]).toStartWith('wrong_currency')
    expect(said('sum(list_price, price_currency == "EUR") + sum(list_price, price_currency == "USD")', priced)[0]).toStartWith('wrong_currency')
    expect(said('max(list_price)', priced)[0]).toStartWith('wrong_currency')
  })

  test('a column marked "never" is in no number', () => {
    for (const text of ['count_different(bank_account)', 'count_different(sales_person)', 'min(bank_account)']) expect([text, said(text)[0]?.startsWith('not_allowed: Agents may never use')]).toEqual([text, true])
    const unsaid = { fields: { ...order.fields, pieces: { type: 'integer' } } } satisfies AskedTable
    expect(said('sum(pieces)', unsaid)[0]).toStartWith('not_allowed: Agents may never use "pieces"')
  })

  test('says how a function is written', () => {
    expect(said('sum()')[0]).toContain('Write sum(amount) or sum(amount, condition).')
    expect(said('sum(pieces, pieces > 3, 5)')[0]).toStartWith('wrong_arguments')
    expect(said('count(region)')[0]).toContain('count_different(region) for its different values')
    expect(said('count(region == "DE", pieces > 3)')[0]).toStartWith('wrong_arguments')
    expect(said('summe(pieces)')[0]).toContain('is no function of a formula')
    expect(said('counts()')[0]).toContain('Did you mean count?')
    expect(said('sum(max(pieces))')[0]).toContain('"max" stands inside "sum"')
    expect(said('sum(starts_with(region, "D"))')[0]).toContain('Only + - * /, days_between, working_days_between and minutes_between are')
    const time = { type: 'string', format: 'date-time', agents_may: ['show'] }
    const times = { ...order, fields: { ...order.fields, opened: time, closed: time } } as typeof order
    expect(said('average(minutes_between(opened, closed)) / 60', times)).toEqual([])
    expect(kindOf('sum(minutes_between(opened, closed))', times)).toEqual({ kind: 'whole' })
    expect(said('average(minutes_between(opened, shipped_day))', times)).toEqual(['wrong_type: A day has no minutes, and a time is expected here. For days use days_between(start, end).'])
    for (const wrong of ['today()', 'region', '2027-01-01T10:00:00Z', 'pieces']) expect([wrong, said(`average(minutes_between(opened, ${wrong}))`, times)[0]?.split(':')[0]]).toEqual([wrong, 'wrong_type'])
    expect(said('average(closed - opened)', times)[0]).toContain('minutes_between(start, end) for two times')
    expect([said('average(days_between(promised_day, shipped_day))'), said('max(days_between(promised_day, today()))')]).toEqual([[], []])
    expect(said('sum(pieces) > 3')[0]).toStartWith('not_allowed: A formula gives one number')
    expect(said('"text"')[0]).toStartWith('wrong_type')
    expect(said('sum(pieces) / 0')[0]).toStartWith('division_by_zero')
    expect(said('sum(pieces, sales_person == "mia@acme.test")')[0]).toStartWith('not_allowed')
    expect(said('sum(pieces, sales_person == ${person.email})').length).toBeGreaterThan(0)
    expect(said('sum(piecs)')[0]).toContain('Did you mean "pieces"?')
    expect(said('sum(pieces')[0]).toStartWith('unfinished')
  })
})

describe('a number', () => {
  test('those of the example are right, and know which columns they use', () => {
    for (const number of Object.values(numbers)) expect([number.id, checkNumber(number, objects[number.object!]!).problems]).toEqual([number.id, []])
    const turnover = checkNumber(numbers.turnover!, order)
    expect([turnover.currency, turnover.columns]).toEqual(['EUR', ['net_amount', 'state', 'order_day']])
    expect(checkNumber(numbers['new-customers']!, customer).columns).toEqual(['segment', 'since'])
  })

  test('each of its parts is checked, and the place is said', () => {
    expect(problems({ where: 'stat == "open"' })).toEqual(['error where unknown_field'])
    expect(problems({ formula: 'sum(region)' })).toEqual(['error formula wrong_type'])
    expect(problems({ known: { is: '1', where: 'nothing == 1' } })).toEqual(['error known.where unknown_field'])
    expect(problems({ day: 'order_dya' })).toEqual(['error day unknown_field'])
    expect(problems({ day: 'region' })).toEqual(['error day wrong_type'])
    expect(problems({ day: 'constructor' })).toEqual(['error day unknown_field'])
    expect(problems({ day: 'order_day' })).toEqual([])
    expect(problems({ day: 'order_day' }, { ...order, fields: { ...order.fields, order_day: { ...order.fields.order_day!, agents_may: 'never' } } })).toEqual(['error day not_allowed'])
  })

  test('the unit is the currency in which it comes out', () => {
    expect(problems({ formula: 'sum(net_amount)', unit: 'EUR' })).toEqual([])
    expect(problems({ formula: 'sum(net_amount)' })).toEqual([])
    expect(problems({ formula: 'sum(net_amount)', unit: 'USD' })).toEqual(['error unit wrong_currency'])
    expect(problems({ formula: 'sum(pieces)', unit: 'boxes' })).toEqual([])
  })

  test('a "never" column may decide which rows count, and never be the number', () => {
    const table = { ...order, fields: { ...order.fields, state: { ...order.fields.state!, agents_may: 'never' as const } } }
    expect(problems({ where: 'state != "cancelled"' }, table)).toEqual([])
  })
})
