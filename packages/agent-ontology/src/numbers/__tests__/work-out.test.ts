/** Numbers over several sources, worked out from small made-up rows, each held against a count by hand that goes over the same rows in another way. */
import { describe, expect, test } from 'bun:test'
import { checkAcross, splitsOf, type MapForNumbers } from '@nexgile/agent-spec/meanings'
import type { PackageNumber } from '@nexgile/agent-spec/schema'
import { company, number } from './company.ts'
import { exactOf, writtenWith } from '../../questions/exact.ts'
import { NoNumber, notAddedUp, WHOLE, wholeOf, workOut, type WantedOf } from '../index.ts'
import { letter, order, rate, rows } from './few-rows.ts'
import { Memory, type Rows } from './memory.ts'

type Map_ = ReturnType<typeof company>
const withNumber = (id: string, more: Partial<PackageNumber>, map: Map_ = company()): Map_ => { map.numbers[id] = number(id, more); return map }
const checked = (map: MapForNumbers, id: string) => {
  const { number: made, problems } = checkAcross(id, map)
  if (!made) throw new Error(problems.map(({ message }) => message).join('\n'))
  return made
}
interface Want { by?: string[]; day?: WantedOf['day']; days?: [string, string]; map?: Map_; rows?: Rows; digits?: number; known?: boolean }
const wantedOf = (map: MapForNumbers, id: string, { by = [], day = null, days, known = false }: Want): WantedOf => ({
  ...WHOLE, day, known, days: days ? [{ from: days[0], to: days[1] }] : null,
  splits: by.map((name) => { const split = splitsOf(map, checked(map, id)).fields.find((one) => one.name === name); if (!split) throw new Error(`${id} is not split by ${name}`); return split }),
})
/** One number, as `{ 'North|2026-10': '100.10' }`. A reason in place of a number that is not there. */
async function of(id: string, want: Want = {}) {
  const { map = company(), rows: own = rows(), digits = 2 } = want
  const memory = new Memory(map, own)
  const { lines, changed } = await workOut([checked(map, id)], [wantedOf(map, id, want)], memory, (one) => map.numbers[one]!.title)
  return { memory, changed, sums: lines, values: Object.fromEntries(lines.map(({ keys, values: [one] }) => [keys.join('|'), one!.value === null ? one!.why : writtenWith(one!.value, digits)])) }
}
const fails = async (id: string, want: Want = {}): Promise<string> => of(id, want).then(({ values }) => { throw new Error(`There is a number: ${JSON.stringify(values)}`) }, (error) => { if (!(error instanceof NoNumber)) throw error; return error.message })

describe('a number over several sources', () => {
  test('is one value, and the sum of its groups', async () => {
    // 100.10 + 200 * 0.90 + 200 * 0.80 + 50 + 7.77
    expect((await of('turnover')).values).toEqual({ '': '497.87' })
    expect((await of('turnover', { by: ['customer.region'] })).values).toEqual({ North: '330.10', South: '160.00', '': '7.77' })
    expect((await of('turnover', { by: ['customer.region', 'order.channel'], day: 'month' })).values).toEqual({ 'North|web|2026-10': '100.10', 'North|shop|2026-10': '180.00', 'South|web|2026-11': '160.00', 'North|web|2026-11': '50.00', '|shop|2026-12': '7.77' })
  })
  test('adds the lines of orders up in one currency, which only the order of each line names', async () => {
    const map = withNumber('sold', { title: 'Sold', thing: 'product', formula: 'sum(order_line.net_amount)', where: 'order.state != "cancelled"', unit: 'EUR', day: 'order.ordered_on', rates: { object: 'rate' } })
    // desk: 80.10 + 200 * 0.90 + 50, floor: 20 + 200 * 0.80
    const { values, changed } = await of('sold', { map, by: ['product.group'] })
    expect([values, changed]).toEqual([{ desk: '310.10', floor: '180.00' }, [{ number: 'sold', from: ['USD'], into: 'EUR', with: 'rate' }]])
    expect((await of('sold', { map })).values).toEqual({ '': '490.10' })
    // the order of a line is gone: nobody knows its currency
    const own = rows()
    own.order = own.order!.filter(({ order_no }) => order_no !== '101')
    expect(await fails('sold', { map: withNumber('sold', { title: 'Sold', thing: 'product', formula: 'sum(order_line.net_amount)', unit: 'EUR', day: 'order.ordered_on', rates: { object: 'rate' } }), rows: own })).toContain('have no currency')
  })
  test('has the days that somebody asks for, and every span of them', async () => {
    expect((await of('turnover', { days: ['2026-10-31', '2026-11-01'] })).values).toEqual({ '': '340.00' })
    expect((await of('turnover', { days: ['2030-01-01', '2030-12-31'] })).values).toEqual({ '': '0.00' })
    const spans = await Promise.all((['year', 'quarter', 'month', 'week', 'day'] as const).map(async (day) => Object.keys((await of('turnover', { day })).values)))
    expect(spans).toEqual([['2026'], ['2026-Q4'], ['2026-10', '2026-11', '2026-12'], ['2026-W41', '2026-W44', '2026-W47', '2026-W52'], ['2026-10-05', '2026-10-31', '2026-11-01', '2026-11-20', '2026-12-24'].sort()].map((all) => all.sort()) as string[][])
  })
  test('has the days of the week, and the months, the quarters and the days of a month of every year together', async () => {
    const own = rows()
    // a Monday and a Saturday of the year before, and the months of both years count together
    own.order = [...own.order!, order('901', '1', '2025-10-06', 'done', 'web', 'EUR', '1000'), order('902', '1', '2025-11-01', 'done', 'web', 'EUR', '2000')]
    const by = async (day: WantedOf['day']) => (await of('turnover', { day, rows: own })).values
    expect(await by('weekday')).toEqual({ 1: '1100.10', 4: '7.77', 5: '50.00', 6: '2180.00', 7: '160.00' })
    expect(await by('month_of_year')).toEqual({ 10: '1280.10', 11: '2210.00', 12: '7.77' })
    expect(await by('quarter_of_year')).toEqual({ 4: '3497.87' })
    expect(await by('day_of_month')).toEqual({ 1: '2160.00', 5: '100.10', 6: '1000.00', 20: '50.00', 24: '7.77', 31: '180.00' })
  })
  test('has no days where the map knows of none that all of it share, whoever asks for them, and no source hears of it', async () => {
    const map = company()
    const memory = new Memory(map, rows())
    const own = { ...checked(map, 'claims-per-thousand'), noDays: 'The sources go by two clocks.' }
    for (const wanted of [{ ...WHOLE, day: 'month' as const }, { ...WHOLE, days: [{ from: '2026-10-01', to: '2026-10-31' }] }]) await expect(workOut([own], [wanted], memory)).rejects.toThrow('The sources go by two clocks.')
    expect(memory.asked).toEqual([])
    expect((await workOut([own], [WHOLE], memory)).lines).toHaveLength(1)
  })
  test('counts every row of its own table once, and a claim of three letters once', async () => {
    expect((await of('claims', { digits: 0 })).values).toEqual({ '': '3' })
    // in each month in which a letter of it came
    expect((await of('claims', { digits: 0, day: 'month' })).values).toEqual({ '2026-10': '1', '2026-11': '2', '2026-12': '1' })
  })
  test('counts a claim once, on the day of its first letter, where the map says so', async () => {
    const map = withNumber('stars', { title: 'Stars', thing: 'claim', formula: 'average(stars)', where: 'not is_missing(stars)', day: 'written_at' })
    map.things.claim!.in.support!.first_by = 'written_at'
    const own = rows()
    // the second letter has the stars, and it is no claim of its own. One without a number is none either
    own.letter = [letter('9', '70', '2', 'late', '2026-11-30 10:00', '1'), ...own.letter!, { ...letter('8', '', '1', 'late', '2026-10-01 10:00', '3'), claim_no: null }]
    expect((await of('claims', { map, rows: own, digits: 0, day: 'month' })).values).toEqual({ '2026-10': '1', '2026-11': '1', '2026-12': '1' })
    expect((await of('claims', { map, rows: own, digits: 0, by: ['claim.reason'] })).values).toEqual({ broken: '1', late: '2' })
    // the customer of a claim is the one of its first letter
    expect((await of('claims', { map, rows: own, digits: 0, by: ['customer.region'] })).values).toEqual({ North: '1', '': '2' })
    expect((await of('stars', { map, rows: own })).values).toEqual({ '': '3.25' })
    expect((await of('claims', { rows: own, digits: 0, day: 'month' })).values).toEqual({ '2026-10': '1', '2026-11': '2', '2026-12': '1' })
  })
  test('finds the customer of an order under an old number, and counts one that was typed in twice once', async () => {
    const map = withNumber('customers', { title: 'Customers', thing: 'customer', formula: 'count()', unit: 'customers' })
    for (const [id, field] of [['account', 'note'], ['buyer', 'changed_on']] as const) map.objects[id]!.fields[field] = { type: 'string', nullable: true, title: 'New number', agents_may: ['show', 'join'] }
    map.things.customer!.in.crm!.moved_to = 'note'
    map.things.customer!.in.erp!.moved_to = 'changed_on'
    const own = rows()
    // 3 has the number 2 by now, in both systems, and 9 is 4 in the ERP alone
    own.account![2]!.note = '2'
    own.buyer![2]!.changed_on = '2'
    own.buyer![3]!.changed_on = '4'
    expect((await of('customers', { map, rows: own, digits: 0 })).values).toEqual({ '': '3' })
    expect((await of('turnover', { map, rows: own, by: ['customer.region'] })).values).toEqual({ North: '280.10', South: '210.00', '': '7.77' })
    // the country is the one that the ERP has for the number that counts. Of a number that has no row of its own there, the old row stands for it
    expect((await of('turnover', { map, rows: own, by: ['customer.country'] })).values).toEqual({ DE: '280.10', AT: '210.00', IT: '7.77' })
    expect((await of('turnover', { rows: own, by: ['customer.region'] })).values).toEqual({ North: '330.10', South: '160.00', '': '7.77' })
  })
  test('puts a line beside each other where one of them has none, and never a made-up number', async () => {
    const { values } = await of('claims-per-thousand', { by: ['customer.region'] })
    // the region that is missing has two claims of an account and of nobody, and one order of a buyer whom the CRM does not know
    expect(values).toEqual({ North: '333.33', South: '0.00', '': '2000.00' })
    const map = withNumber('orders-for-each-claim', { thing: 'customer', formula: 'orders / claims' })
    expect((await of('orders-for-each-claim', { map, by: ['customer.region'] })).values).toEqual({ North: '3.00', South: 'divided_by_zero', '': '0.50' })
  })
  test('is worked out with fractions, and nothing is rounded on the way', async () => {
    const map = withNumber('third', { thing: 'customer', formula: 'claims / orders * orders' })
    const own = rows()
    own.order = Array.from({ length: 7 }, (_, at) => order(String(at), '1', '2026-10-05', 'done', 'web', 'EUR', '1'))
    const { sums } = await of('third', { map, rows: own })
    const { value } = sums[0]!.values[0]!
    expect(value!.over).toBe(value!.under * 3n)
  })
  test('has an average of everything, and not one of averages', async () => {
    const map = withNumber('average-order', { thing: 'order', formula: 'average(net_amount)', where: 'state != "cancelled"', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' } })
    const own = rows()
    // one without an amount is in no average, and one without one and without a currency neither
    own.order!.push(order('106', '1', '2026-10-06', 'done', 'web', 'EUR', null), order('107', '1', '2026-10-06', 'done', 'web', null, null))
    expect((await of('average-order', { map, rows: own })).values).toEqual({ '': '99.57' })
    expect((await of('average-order', { map, rows: own, by: ['customer.region'] })).values).toEqual({ North: '110.03', South: '160.00', '': '7.77' })
    expect((await of('average-order', { map, rows: { ...own, order: [] } })).values).toEqual({ '': 'nothing' })
  })
  test('has the amount in the middle and the one that nine of ten stay below, each amount changed before its place is found', async () => {
    const rates = { where: 'state != "cancelled"', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' } }
    const map = withNumber('middle', { thing: 'order', formula: 'median(net_amount)', ...rates })
    withNumber('most', { thing: 'order', formula: 'percentile(net_amount, 0.9)', ...rates }, map)
    // 7.77, 50, 100.10, 200 * 0.80 and 200 * 0.90, so the two of 200 dollars are not the same
    expect((await of('middle', { map })).values).toEqual({ '': '100.10' })
    expect((await of('most', { map })).values).toEqual({ '': '172.00' })
    expect((await of('middle', { map, by: ['customer.region'] })).values).toEqual({ North: '100.10', South: '160.00', '': '7.77' })
    expect((await of('middle', { map, day: 'month' })).values).toEqual({ '2026-10': '140.05', '2026-11': '105.00', '2026-12': '7.77' })
    const own = rows()
    // one without an amount has no place, and one of 0 has one without a rate
    own.order!.push(order('106', '1', '2026-10-06', 'done', 'web', 'EUR', null), order('107', '1', '2026-10-06', 'done', 'web', 'CHF', '0'))
    expect((await of('middle', { map, rows: own })).values).toEqual({ '': '75.05' })
    expect((await of('middle', { map, rows: { ...own, order: [] } })).values).toEqual({ '': 'nothing' })
    own.order!.push(order('108', '1', '2026-10-06', 'done', 'web', 'CHF', '1'))
    expect(await fails('middle', { map, rows: own })).toContain('There is no rate from CHF on 2026-10 into EUR, so "Middles" cannot be worked out. Without these amounts another one would be in this place.')
  })
  test('asks for the places of one value together, and for everything else apart from them', async () => {
    const map = withNumber('shape', { thing: 'order', formula: '(percentile(order_line.pieces, 0.9) - median(order_line.pieces)) / average(order_line.pieces) + median(order_line.pieces * 2) / sum(order_line.pieces)' })
    const { memory, values } = await of('shape', { map, digits: 4 })
    // 1, 1, 2, 3, 5 and 100: (52.5 - 2.5) / (112 / 6) + 5 / 112
    expect(values).toEqual({ '': '2.7232' })
    expect(memory.asked.map(({ calls }) => calls.map(({ name, share }) => (share ? `${name} ${share.at}` : name)))).toEqual([['percentile 0.9', 'percentile 0.5'], ['sum', 'count', 'sum'], ['percentile 0.5']])
  })
  test('has a smallest and a largest amount, each with its own rate', async () => {
    const map = withNumber('largest', { thing: 'order', formula: 'max(net_amount)', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' } })
    withNumber('smallest', { thing: 'order', formula: 'min(net_amount, state != "cancelled")', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' } }, map)
    expect((await of('largest', { map, by: ['order.currency'] })).values).toEqual({ EUR: '999.99', USD: '180.00' })
    expect((await of('smallest', { map })).values).toEqual({ '': '7.77' })
    const own = rows()
    own.order = [order('1', '1', '2026-10-05', 'done', 'web', 'USD', '-3'), order('2', '1', '2026-11-05', 'done', 'web', 'USD', '-3'), order('3', '1', '2026-11-05', 'done', 'web', 'EUR', '-2.5')]
    expect([(await of('smallest', { map, rows: own })).values, (await of('largest', { map, rows: own })).values]).toEqual([{ '': '-2.70' }, { '': '-2.40' }])
  })
  test('of two tables adds up each at its own rows, so the lines of an order do not count it twice', async () => {
    const map = withNumber('margin', { thing: 'order', formula: 'sum(net_amount) - sum(order_line.pieces * product.cost)', where: 'state != "cancelled"', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' } })
    const made = await of('margin', { map, by: ['customer.region'] })
    // North: 330.10 - (2*10.50 + 20 + 5*10.50 + 10.50), South: 160 - 3*20
    expect(made.values).toEqual({ North: '226.10', South: '100.00', '': '7.77' })
    expect(made.memory.asked.map((one) => one.object).sort()).toEqual(['order', 'order', 'order-line'])
  })
  test('of another source in its condition leaves out the rows that it names, also where the other source has none', async () => {
    const map = withNumber('real', { thing: 'order', formula: 'sum(net_amount)', where: 'state != "cancelled" and not customer.is_test', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' } })
    expect((await of('real', { map, by: ['customer.region'] })).values).toEqual({ North: '280.10', South: '160.00', '': '7.77' })
  })
  test('of a known answer takes only the rows that it is said of', async () => {
    const map = withNumber('turnover', { thing: 'order', formula: 'sum(net_amount)', where: 'state != "cancelled"', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' }, known: { from: '2026-10-01', to: '2026-10-31', is: '180.00', where: 'channel == "shop"' } })
    expect((await of('turnover', { map, known: true, days: ['2026-10-01', '2026-10-31'] })).values).toEqual({ '': '180.00' })
  })
  test('asks the same sum once, however often it stands in it', async () => {
    const map = withNumber('same', { thing: 'customer', formula: '(orders - orders + claims) / (orders + 1) + orders / orders' })
    const memory = new Memory(map, rows())
    const numbers = ['same', 'orders', 'claims-per-thousand'].map((id) => checked(map, id))
    await workOut(numbers, numbers.map(() => WHOLE), memory)
    expect(memory.asked).toHaveLength(2)
  })
  test('keeps 38 digits, and a cent among them', async () => {
    const own = rows()
    const large = '9'.repeat(36)
    own.order = [order('1', '1', '2026-10-05', 'done', 'web', 'EUR', `${large}.99`), order('2', '1', '2026-10-05', 'done', 'web', 'USD', `${large}.99`), order('3', '1', '2026-10-05', 'done', 'web', 'EUR', '0.01')]
    const exact = (BigInt(`${large}99`) * 190n + 100n)
    expect((await of('turnover', { rows: own, digits: 4 })).values).toEqual({ '': `${String(exact).slice(0, -4)}.${String(exact).slice(-4)}` })
  })
})

describe('amounts in several currencies', () => {
  test('ask for no rate when all of them are in the one already', async () => {
    const own = rows()
    own.order = own.order!.filter(({ currency }) => currency === 'EUR')
    own.rate = []
    const { values, memory, changed } = await of('turnover', { rows: own })
    expect([values, memory.askedRates, changed]).toEqual([{ '': '157.87' }, [], []])
  })
  test('are looked for in the rows of the amounts alone, so that no other source has to give a row for each of them', async () => {
    const map = withNumber('real', { thing: 'order', formula: 'sum(net_amount)', where: 'state != "cancelled" and not customer.is_test', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' } })
    map.things.order!.in.erp!.first_by = 'ordered_on'
    const { values, memory } = await of('real', { map, by: ['customer.region'], days: ['2026-10-01', '2026-11-30'] })
    expect(values).toEqual({ North: '280.10', South: '160.00' })
    const [first, second] = memory.asked
    expect([[...first!.ways.keys()], first!.once, first!.days?.spans, first!.keys.map(({ field }) => field.field)]).toEqual([[], undefined, [{ from: '2026-10-01', to: '2026-11-30' }], ['currency', 'ordered_on']])
    expect(JSON.stringify(first!.where)).toContain('cancelled')
    expect(JSON.stringify(first!.where)).not.toContain('is_test')
    expect([[...second!.ways.keys()].sort(), second!.once]).toEqual([['account'], 'order'])
  })
  test('that only stand in rows which do not count change nothing, and the answer does not name them', async () => {
    const map = withNumber('real', { thing: 'order', formula: 'sum(net_amount)', where: 'state != "cancelled" and not customer.is_test', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' } })
    const own = rows()
    own.order = [order('1', '1', '2026-10-05', 'done', 'web', 'EUR', '100.10'), order('2', '3', '2026-10-05', 'done', 'web', 'USD', '5'), order('3', '3', '2026-10-05', 'done', 'web', 'GBP', '5'), order('4', '3', '2026-10-05', 'done', 'web', null, '5')]
    const { values, changed } = await of('real', { map, rows: own })
    // for pounds there is no rate, and one amount has no currency at all: both are of a test account
    expect([values, changed]).toEqual([{ '': '100.10' }, []])
    own.order.push(order('5', '2', '2026-10-05', 'done', 'web', 'USD', '10'))
    expect(await of('real', { map, rows: own })).toMatchObject({ values: { '': '109.10' }, changed: [{ number: 'real', from: ['USD'], into: 'EUR', with: 'rate' }] })
  })
  test('say which ones were changed, and ask only for those', async () => {
    const { memory, changed } = await of('turnover', { by: ['customer.region'] })
    expect(changed).toEqual([{ number: 'turnover', from: ['USD'], into: 'EUR', with: 'rate' }])
    expect(memory.askedRates).toMatchObject([{ object: 'rate', currencies: ['USD'], from: '2025-10-01', to: '2026-11-30' }])
    // rates of months: no source has to give a group for each day
    expect(memory.asked.at(-1)!.keys.map(({ by }) => by)).toEqual(['field', 'month', 'field'])
  })
  test('have the rate of their day when one begins in the middle of a month', async () => {
    const own = rows()
    own.rate = [rate('2026-10-01', '0.90'), rate('2026-10-31', '0.50'), rate('2026-11-02', '0.10')]
    const { values, memory } = await of('turnover', { rows: own })
    // 200 * 0.50 for the last day of October, and the same on the first one of November
    expect(values).toEqual({ '': '357.87' })
    expect(memory.asked.at(-1)!.keys.map(({ by }) => by)).toEqual(['day', 'field'])
  })
  test('have a rate that holds for years', async () => {
    const own = rows()
    own.rate = [rate('1999-01-01', '0.5')]
    const { values, memory } = await of('turnover', { rows: own })
    expect(values).toEqual({ '': '357.87' })
    expect(memory.askedRates.map(({ from }) => from)).toEqual(['2025-10-01', null])
  })
  test('give no number when a rate is missing, and say which', async () => {
    const own = rows()
    own.rate = [rate('2026-11-01', '0.80')]
    expect(await fails('turnover', { rows: own })).toBe('There is no rate from USD on 2026-10 into EUR, so "Turnover" cannot be added up. A sum without these amounts would be too small. Somebody has to write the rate into the table of rates.')
    own.rate = []
    expect(await fails('turnover', { rows: own })).toContain('no rate from USD on 2026-10 into EUR')
    // the days that are asked for have one
    own.rate = [rate('2026-11-01', '0.80')]
    expect((await of('turnover', { rows: own, days: ['2026-11-01', '2026-12-31'] })).values).toEqual({ '': '217.77' })
  })
  test('give no number when a month has been forgotten in a table that has one for each', async () => {
    const own = rows()
    const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-12'].map((month) => rate(`${month}-01`, '0.90'))
    own.rate = months
    expect(await fails('turnover', { rows: own })).toContain('no rate from USD on 2026-11 into EUR')
    // quarters have one for each of their months
    own.rate = ['2025-10', '2026-01', '2026-04', '2026-07', '2026-10'].map((month) => rate(`${month}-01`, '0.90'))
    expect((await of('turnover', { rows: own })).values).toEqual({ '': '517.87' })
    // and nobody has a habit who writes one when it changes
    own.rate = ['2020-03', '2021-01', '2024-07', '2025-02'].map((month) => rate(`${month}-01`, '0.90'))
    expect((await of('turnover', { rows: own })).values).toEqual({ '': '517.87' })
    own.rate = months.slice(3, 5)
    expect((await of('turnover', { rows: own })).values).toEqual({ '': '517.87' })
  })
  test('have the rate of Friday on a Sunday, and none when a table of days has stopped', async () => {
    const own = rows()
    const days = (from: string, many: number) => Array.from({ length: many }, (_, at) => new Date(Date.parse(`${from}T00:00:00Z`) + at * 86_400_000)).filter((day) => day.getUTCDay() % 6 !== 0).map((day) => rate(day.toISOString().slice(0, 10), '0.90'))
    // 31 October 2026 is a Saturday, and 1 November a Sunday
    own.rate = days('2026-10-01', 30)
    expect((await of('turnover', { rows: own })).values).toEqual({ '': '517.87' })
    own.rate = days('2026-10-01', 20)
    expect(await fails('turnover', { rows: own })).toContain('no rate from USD on 2026-10-31 into EUR')
  })
  test('need no rate for a zero, for nothing, or for what does not count', async () => {
    const own = rows()
    own.order!.push(order('1', '1', '2026-10-05', 'done', 'web', 'JPY', '0'), order('2', '1', '2026-10-05', 'done', 'web', 'GBP', null), order('3', '1', '2026-10-05', 'cancelled', 'web', 'CHF', '5'))
    expect((await of('turnover', { rows: own })).values).toEqual({ '': '497.87' })
  })
  test('give no number when nobody knows the currency or the day of one', async () => {
    const own = rows()
    own.order!.push(order('1', '1', '2026-10-05', 'done', 'web', null, '5'))
    expect(await fails('turnover', { rows: own })).toBe('Some amounts of "Turnover" have no currency, so nobody can add them to the others. Somebody has to write it into the source, or take these rows out with "where".')
    own.order = [order('1', '1', null, 'done', 'web', 'USD', '5')]
    expect(await fails('turnover', { rows: own })).toBe('Some amounts of "Turnover" in USD have no day, so nobody knows which rate holds for them.')
    // an amount that is not changed needs no day
    own.order = [order('1', '1', null, 'done', 'web', 'EUR', '5')]
    expect((await of('turnover', { rows: own })).values).toEqual({ '': '5.00' })
    own.order.push(order('2', '1', '2026-10-05', 'done', 'web', 'USD', '5'))
    expect((await of('turnover', { rows: own })).values).toEqual({ '': '9.50' })
  })
  test('give no number when the table of rates says two things, or nonsense', async () => {
    const own = rows()
    own.rate!.push(rate('2026-10-01', '0.91'))
    expect(await fails('turnover', { rows: own })).toBe('The table of rates has two different rates for USD from 2026-10-01 on, and nobody has said which one counts. Write it into "where" of its "rates", such as kind == "M".')
    own.rate = rows().rate!.concat(rate('2026-10-01', '0.9'))
    expect((await of('turnover', { rows: own })).values).toEqual({ '': '497.87' })
    for (const wrong of ['0', '-1', 'x', '']) { own.rate = [rate('2026-10-01', wrong)]; expect(await fails('turnover', { rows: own })).toContain('and that is no rate') }
  })
  test('are the same ones with blanks behind their codes', async () => {
    const own = rows()
    own.order = own.order!.map((one) => ({ ...one, currency: `${one.currency}  ` }))
    const memory = new Memory(company(), own)
    const padded = { today: memory.today, part: memory.part.bind(memory), firstDay: memory.firstDay.bind(memory), rates: async (question: Parameters<Memory['rates']>[0]) => (await memory.rates(question)).map((one) => ({ ...one, currency: `${one.currency}  ` })) }
    const { lines } = await workOut([checked(company(), 'turnover')], [WHOLE], padded)
    expect(writtenWith(lines[0]!.values[0]!.value!, 2)).toBe('497.87')
  })
  test('ask for the rates of the last day of a month too, in a leap year as well', async () => {
    const own = rows()
    own.order = [order('1', '1', '2028-02-29', 'done', 'web', 'USD', '10')]
    own.rate = [rate('2028-02-01', '0.5'), rate('2028-02-29', '0.25')]
    const { values, memory } = await of('turnover', { rows: own })
    expect([values, memory.askedRates[0]!.to]).toEqual([{ '': '2.50' }, '2028-02-29'])
  })
  test('have the rate of their day beside amounts of the first and of the last day that there is', async () => {
    // what systems write for "no day" and for "without an end"
    const own = rows()
    own.order = [order('1', '1', '2026-11-03', 'done', 'web', 'USD', '10'), order('2', '1', '9999-12-31', 'done', 'web', 'USD', '100')]
    own.rate = [rate('1999-01-01', '0.5'), rate('2026-11-01', '0.25')]
    const late = await of('turnover', { rows: own })
    expect([late.values, late.memory.askedRates.map(({ from, to }) => [from, to])]).toEqual([{ '': '27.50' }, [['2025-11-01', '9999-12-31']]])
    own.order!.push(order('3', '1', '0001-01-01', 'done', 'web', 'USD', '1000'))
    expect(await fails('turnover', { rows: own })).toContain('no rate from USD on 0001-01 into EUR')
    own.rate.push(rate('0001-01-01', '0.1'))
    const both = await of('turnover', { rows: own })
    expect([both.values, both.memory.askedRates.map(({ from, to }) => [from, to])]).toEqual([{ '': '127.50' }, [[null, '9999-12-31']]])
  })
  test('are refused when a source answers with no number', async () => {
    const memory = new Memory(company(), rows())
    const broken = { today: memory.today, part: async () => [{ keys: [], values: ['many'] }], rates: memory.rates.bind(memory), firstDay: memory.firstDay.bind(memory) }
    await expect(workOut([checked(company(), 'orders')], [WHOLE], broken)).rejects.toThrow('A source has answered "many" where a number should be.')
  })
})

describe('before a source begins', () => {
  // claims since 15 November, and orders since October
  const late = (): Rows => { const own = rows(); own.letter = own.letter!.map((one) => ({ ...one, written_at: '2026-11-15 10:00' })); return own }
  const all = async (want: Want) => {
    const map = company()
    const memory = new Memory(map, want.rows ?? late())
    const { lines, begins } = await workOut([checked(map, 'claims-per-thousand')], [wantedOf(map, 'claims-per-thousand', want)], memory)
    return { lines: Object.fromEntries(lines.map(({ keys, values: [value] }) => [keys.join('|'), value!.value === null ? value!.why : writtenWith(value!.value, 0)])), begins, memory }
  }
  const claims = { number: 'claims', first: '2026-11-15' }
  test('there is no number, and not 0', async () => {
    const { lines, begins } = await all({ day: 'month' })
    // in November it is there for a half of the month, and the answer says since when
    expect(lines).toEqual({ '2026-10': 'not_begun', '2026-11': '1500', '2026-12': '0' })
    expect(begins).toEqual([claims])
    expect((await all({ day: 'day' })).lines['2026-11-01']).toBe('not_begun')
    expect((await all({ day: 'day' })).lines['2026-11-20']).toBe('0')
    expect((await all({ day: 'week' })).lines).toMatchObject({ '2026-W44': 'not_begun', '2026-W46': 'divided_by_zero', '2026-W47': '0' })
    expect((await all({ day: 'quarter' })).lines).toEqual({ '2026-Q4': '600' })
    expect((await all({ day: 'year' })).lines).toEqual({ 2026: '600' })
  })
  test('each split has the same', async () => {
    expect((await all({ by: ['customer.region'], day: 'month' })).lines).toMatchObject({ 'North|2026-10': 'not_begun', 'North|2026-11': '1000', 'South|2026-11': '0' })
  })
  test('the days that are asked about count, and not the whole span of the line', async () => {
    expect((await all({ day: 'quarter', days: ['2026-10-01', '2026-11-14'] })).lines).toEqual({ '2026-Q4': 'not_begun' })
    expect(await all({ days: ['2026-10-01', '2026-10-31'] })).toMatchObject({ lines: { '': 'not_begun' }, begins: [claims] })
    expect(await all({ days: ['2026-11-15', '2026-12-31'] })).toMatchObject({ begins: [] })
    // less than a week says nothing: on some days nobody writes
    expect(await all({ days: ['2026-11-09', '2026-12-31'] })).toMatchObject({ begins: [] })
    expect(await all({ days: ['2026-11-06', '2026-12-31'] })).toMatchObject({ begins: [claims] })
  })
  test('without any time both are asked since when they count', async () => {
    expect(await all({})).toMatchObject({ lines: { '': '600' }, begins: [claims] })
    expect((await all({ rows: rows() })).begins).toEqual([])
  })
  test('a single sum is asked only when it has found nothing', async () => {
    const map = company()
    const one = async (days: [string, string] | undefined, from = rows()) => {
      const memory = new Memory(map, from)
      const { lines, begins } = await workOut([checked(map, 'orders')], [wantedOf(map, 'orders', days ? { days } : {})], memory)
      return { value: lines[0]!.values[0]!, begins, first: memory.askedFirst }
    }
    expect(await one(['2022-01-01', '2022-12-31'])).toEqual({ value: { value: null, why: 'not_begun' }, begins: [{ number: 'orders', first: '2026-10-05' }], first: ['order.ordered_on'] })
    // a day without an order is 0, because there were some before
    expect(await one(['2026-12-01', '2026-12-02'])).toMatchObject({ value: { why: null }, begins: [], first: ['order.ordered_on'] })
    expect(await one(['2026-10-01', '2026-10-31'])).toMatchObject({ value: { why: null }, begins: [], first: [] })
    expect(await one(undefined)).toMatchObject({ begins: [], first: [] })
    // and a table without any row has begun nowhere: 0 is 0
    expect(await one(['2026-10-01', '2026-10-31'], { ...rows(), order: [] })).toMatchObject({ value: { why: null }, begins: [], first: ['order.ordered_on'] })
  })
  test('all Mondays together have no last day, so nothing is said to come before the first row of a source', async () => {
    const own = rows()
    own.order = [order('1', '1', '2026-01-05', 'done', 'web', 'EUR', '1'), order('2', '1', '2026-01-06', 'done', 'web', 'EUR', '1')]
    own.letter = [letter('1', '1', '1', 'late', '2026-03-02 10:00')]
    expect((await all({ day: 'weekday', rows: own })).lines).toEqual({ 1: '1000', 2: '0' })
  })
  test('the last day of every week is the one of the calendar', async () => {
    for (const first of ['2020-12-28', '2024-12-30', '2026-12-28', '2027-01-04', '2032-12-27']) {
      const own = rows()
      own.order = [order('1', '1', first, 'done', 'web', 'EUR', '1')]
      const sunday = new Date(Date.parse(`${first}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10)
      const monday = new Date(Date.parse(`${first}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
      own.letter = [letter('1', '1', '1', 'late', `${sunday} 10:00`)]
      expect(Object.values((await all({ day: 'week', rows: own })).lines)).toEqual(['1000'])
      own.letter = [letter('1', '1', '1', 'late', `${monday} 10:00`)]
      expect(Object.values((await all({ day: 'week', rows: own })).lines).sort()).toEqual(['divided_by_zero', 'not_begun'])
    }
  })
})

describe('the second way to a number', () => {
  test('is that its groups add up to the whole', async () => {
    const map = company()
    const turnover = checked(map, 'turnover')
    const wanted = wantedOf(map, 'turnover', { by: ['customer.region'], day: 'month' })
    const memory = new Memory(map, rows())
    const [groups, whole] = [await workOut([turnover], [wanted], memory), await workOut([turnover], [wholeOf(wanted)], memory)]
    expect(notAddedUp(turnover, groups.lines.map(({ sums }) => sums[0]!), whole.lines[0]!.sums[0]!)).toEqual([])
    for (const day of ['weekday', 'month_of_year', 'quarter_of_year', 'day_of_month'] as const) expect([day, notAddedUp(turnover, (await workOut([turnover], [{ ...wanted, day }], memory)).lines.map(({ sums }) => sums[0]!), whole.lines[0]!.sums[0]!)]).toEqual([day, []])
    groups.lines.pop()
    expect(notAddedUp(turnover, groups.lines.map(({ sums }) => sums[0]!), whole.lines[0]!.sums[0]!)).toEqual([{ sum: 'p0.0', groups: exactOf('490.10')!, whole: exactOf('497.87')! }])
  })
})
