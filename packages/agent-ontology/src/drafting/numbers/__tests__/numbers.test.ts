/** Where a company counts today (DRF-2): what each view, kept answer and question says as a number of the map, which of them are one, and which ones a person has to choose between. */
import { describe, expect, test } from 'bun:test'
import type { MapForNumbers } from '@nexgile/agent-spec/meanings'
import { type BusinessObject, LinkSchema, ObjectSchema } from '@nexgile/agent-spec/schema'
import type { z } from 'zod'
import { type Dialect, parsed, table, tablesOf, SHOP } from '../../../from-queries/__tests__/shop.ts'
import { thingOfRows } from '../../../from-queries/index.ts'
import { calledIn, type CountingPlace, currencyOf, daysOf, groupNumbers, isQuantity, isSame, measuresOf, numberToFind, readPlaces, withNeeds } from '../index.ts'
import { saysNothingAddedUp } from '../names.ts'
import { Reach } from '@nexgile/agent-spec/meanings'

const ENTRY = { state: 'draft', source: { kind: 'database', ref: 'shop', read_at: '2027-01-01T00:00:00Z' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null } } as const
const text = { type: 'string', agents_may: ['show'] }
const key = { type: 'string', agents_may: ['show', 'join'] }
const amount = { type: 'string', format: 'decimal', agents_may: ['show'] }
const day = { type: 'string', format: 'date', agents_may: ['show'] }
const byId = <Of extends { id: string }>(schema: z.ZodType<Of>, all: readonly object[]): Record<string, Of> => Object.fromEntries(all.map((one) => { const read = schema.parse({ ...ENTRY, ...one }); return [read.id, read] }))
const object = (id: string, of: string, keys: string[], fields: object) => ({ id, title: id, table: of, key: keys, fields, questions: { connection: 'shop', rows: [] } })
const map: MapForNumbers = {
  objects: byId(ObjectSchema, [
    object('order', 'orders', ['id'], { id: key, customer: key, state: text, channel: { ...text, nullable: true }, currency: text, net: { ...amount, column: 'amount' }, ordered_on: day }),
    object('customer', 'customers', ['id'], { id: key, country: text, mail: { ...text, personal: true } }),
  ]),
  links: byId(LinkSchema, [{ id: 'order-customer', title: 'Order to customer', from: { object: 'order', fields: ['customer'] }, to: { object: 'customer', fields: ['id'] }, many: 'from' }]), numbers: {}, things: {},
}
const ID: Record<string, string> = { orders: 'order', customers: 'customer' }
const ALL = [...SHOP.filter(({ id }) => id !== 'customers'), table('customers', 'id', 'id country! mail')]
const place = (name: string | null, sql: string | null, more: Partial<CountingPlace> = {}, dialect: Dialect = 'postgresql'): CountingPlace =>
  ({ id: `view ${name ?? 'x'}`, kind: 'view', connection: 'shop', name, query: sql === null ? null : parsed(sql, dialect), ...more })
const read = (places: readonly CountingPlace[], views: Record<string, string> = {}, dialect: Dialect = 'postgresql') => readPlaces(places, { tables: tablesOf(views, dialect, ALL), engine: null, objectOf: (id) => ID[id] ?? null }, map)
const MONTH = `to_char(ordered_on, 'YYYY-MM') m`

describe('what a place says', () => {
  test('each column that counts is a number with its formula, its rows, its day and its unit', () => {
    const { numbers, left, changed, map: after } = read([place('sales.v_sales_month', `select ${MONTH}, sum(amount) "UMSATZ_EUR", count(*) orders from orders where state <> 'cancelled' and currency = 'EUR' group by 1`)])
    expect(numbers.map(({ column, title, unit, said, isSum, tables }) => ({ column, title, unit, said, isSum, tables }))).toEqual([
      { column: 'UMSATZ_EUR', title: 'Umsatz', unit: 'EUR', isSum: true, tables: ['orders'], said: { object: 'order', formula: 'sum(net)', where: 'state != "cancelled" and currency == "EUR"', day: 'ordered_on', unit: 'EUR' } },
      { column: 'orders', title: 'Orders', unit: null, isSum: true, tables: ['orders'], said: { object: 'order', formula: 'count()', where: 'state != "cancelled" and currency == "EUR"', day: 'ordered_on' } },
    ])
    expect([left, [...changed]]).toEqual([[], ['order']])
    // the objects say now what the numbers need of them, and keep what they said
    expect([after.objects.order!.fields.net!.agents_may, after.objects.order!.fields.ordered_on!.agents_may, map.objects.order!.fields.net!.agents_may]).toEqual([['show', 'add_up'], ['show', 'group'], ['show']])
    // an average needs to see each value, and says nothing of a sum
    const mean = read([place('sales.v_mean', "select avg(amount) mean_eur from orders where currency = 'EUR'")])
    expect([mean.numbers.map(({ said }) => said.formula), mean.map.objects.order!.fields.net!.agents_may]).toEqual([['average(net)'], ['show']])
  })
  test.each<[Dialect, string]>([
    ['postgresql', `select to_char(ordered_on, 'YYYY-MM') m, sum(amount) umsatz_eur from orders where state <> 'cancelled' and currency = 'EUR' group by 1`],
    ['mssql', `select format(ordered_on, 'yyyy-MM') as m, sum(amount) as umsatz_eur from orders where state <> 'cancelled' and currency = 'EUR' group by format(ordered_on, 'yyyy-MM')`],
    ['bigquery', "select format_date('%Y-%m', ordered_on) as m, sum(amount) as umsatz_eur from orders where state != 'cancelled' and currency = 'EUR' group by 1"],
    ['snowflake', `select to_char(ordered_on, 'YYYY-MM') as m, sum(amount) as umsatz_eur from orders where state != 'cancelled' and currency = 'EUR' group by 1`],
    ['databricks', "select date_format(ordered_on, 'yyyy-MM') as m, sum(amount) as umsatz_eur from orders where state != 'cancelled' and currency = 'EUR' group by 1"],
    ['redshift', `select date_trunc('month', ordered_on)::date as m, sum(amount) as umsatz_eur from orders where state <> 'cancelled' and currency = 'EUR' group by 1`],
    ['sqlite', `select strftime('%Y-%m', ordered_on) as m, sum(amount) as umsatz_eur from orders where state <> 'cancelled' and currency = 'EUR' group by 1`],
  ])('in the words of %s it is the same number', (dialect, sql) => {
    const { numbers, left } = read([place('v_sales_month', sql)], {}, dialect)
    expect(left).toEqual([])
    expect(numbers[0]!.said).toEqual({ object: 'order', formula: 'sum(net)', where: 'state != "cancelled" and currency == "EUR"', day: 'ordered_on', unit: 'EUR' })
    expect(numbers[0]!.day!.unit).toBe('month')
  })
  test('a view over two tables goes over the rows of one of them, and the next one goes over the same thing', () => {
    const germans = (name: string, what: string) => place(name, `select ${what} x from orders o join customers c on c.id = o.customer where c.country = 'DE'`)
    const places = [germans('v_orders', 'count(o.id)'), germans('v_sales', 'sum(o.amount)')]
    expect(read(places).left.map(({ why }) => why.code)).toEqual(['no_thing', 'no_thing'])
    const made: string[] = []
    const ownThing = (object: BusinessObject) => { made.push(object.id); return thingOfRows(object, map) }
    const { numbers, things, map: after } = readPlaces(places, { tables: tablesOf({}, 'postgresql', ALL), engine: null, objectOf: (id) => ID[id] ?? null, ownThing }, map)
    expect(numbers.map(({ said }) => said)).toEqual([{ thing: 'order-as-one', formula: 'count()', where: 'customer.country == "DE"' }, { thing: 'order-as-one', formula: 'sum(net)', where: 'customer.country == "DE"' }])
    expect([made, things.map(({ id }) => id), Object.keys(after.things), Object.keys(map.things)]).toEqual([['order'], ['order-as-one'], ['order-as-one'], []])
  })
  test('a place that nobody may read, a table that is not in the map and a rank are left with their reason', () => {
    const { numbers, left } = read([place('v_closed', null, { why: { code: 'text_closed' } }), place('v_pieces', 'select sum(pieces) pieces from lines'), place('v_ranks', 'select id, rank() over (order by amount desc) place from orders'), place(null, null, { kind: 'answer', id: 'answer 1' })])
    expect(numbers).toEqual([])
    expect(left.map(({ place: { id }, column, why }) => [id, column, why.code])).toEqual([['view v_closed', null, 'text_closed'], ['view v_pieces', 'pieces', 'not_in_map'], ['view v_ranks', 'place', 'over_rows'], ['answer 1', null, 'not_readable']])
  })
  test('amounts that are added up in whatever currency they are name their table', () => {
    const of = (sql: string) => read([place('v', sql)]).numbers[0]!.anyCurrency
    expect([of('select sum(amount) x from orders'), of("select sum(amount) x from orders where currency = 'EUR'"), of('select count(*) x from orders')]).toEqual([['orders'], [], []])
  })
  test('what somebody asked about one customer, one order or one person is no number of the company, and in a view it is one', () => {
    const asked = (sql: string, kind: 'question' | 'answer' = 'question') => read([place(null, sql, { kind, id: `${kind} 1` })]).numbers.length
    expect([asked("select sum(amount) x from orders where customer = 'C-1'"), asked("select count(*) x from orders where id = 'O-1'"), asked("select count(*) x from customers where mail = 'a@b.test'", 'answer'), asked("select sum(amount) x from orders where state = 'open'")]).toEqual([0, 0, 0, 1])
    expect(read([place('v_big', "select sum(amount) x from orders where customer = 'C-1'")]).numbers.length).toBe(1)
  })
  test('one view says the currency, and the next one only "margin"', () => {
    const { numbers } = read([place('v_a', 'select sum(amount) umsatz_eur from orders'), place('v_b', 'select sum(amount) margin from orders')])
    expect(numbers.map(({ unit }) => unit)).toEqual(['EUR', null])
  })
})

describe('which of them are one', () => {
  const group = (places: readonly CountingPlace[], views: Record<string, string> = {}) => groupNumbers(read(places, views).numbers)
  const SALES = `select ${MONTH}, sum(amount) umsatz_eur from orders where state <> 'cancelled' group by 1`

  test('the same under other names, in another order and behind other views is one number with all its places', () => {
    const views = { v_real: "select id, ordered_on, amount from orders where not (state = 'cancelled')", v_year: 'select id, ordered_on, amount, extract(year from ordered_on)::int y from v_real' }
    const { groups, conflicts } = group([place('v_revenue', 'select y, sum(amount) "NET_REVENUE" from v_year group by y'), place('v_sales_month', SALES), place(null, "select sum(amount) from orders where state <> 'cancelled'", { kind: 'question', id: 'question q1', times: 5 })], views)
    expect(groups.map(({ id, title, unit, also, places }) => ({ id, title, unit, also, places: places.map(({ place: { id: at }, column }) => `${at} ${column}`) }))).toEqual([
      // the one that counts by months comes first: a month is over soon
      { id: 'shop view v_sales_month umsatz_eur', title: 'Umsatz', unit: 'EUR', also: ['Net revenue'], places: ['view v_sales_month umsatz_eur', 'view v_revenue NET_REVENUE', expect.stringContaining('question q1 ')] },
    ])
    expect(conflicts).toEqual([])
  })
  test('what is called the same and counted in another way is a choice for a person, and what is called otherwise is another number', () => {
    const { groups, conflicts } = group([place('v_a', SALES), place('v_b', `select ${MONTH}, sum(amount) umsatz from orders group by 1`), place('v_c', `select ${MONTH}, count(*) bestellungen from orders group by 1`)])
    expect(groups.map(({ title }) => title)).toEqual(['Umsatz', 'Umsatz', 'Bestellungen'])
    expect(conflicts).toEqual([['shop view v_a umsatz_eur', 'shop view v_b umsatz']])
  })
  test('the order in which the places come changes nothing', () => {
    const places = [place('v_a', SALES), place('v_b', `select ${MONTH}, sum(amount) umsatz from orders group by 1`), place('v_c', `select extract(year from ordered_on)::int y, sum(amount) revenue from orders where state <> 'cancelled' group by 1`)]
    const ids = (all: readonly CountingPlace[]) => group(all).groups.map(({ id, places: of }) => [id, of.map(({ place: { id: at } }) => at)]).sort()
    for (const other of [[2, 1, 0], [1, 2, 0], [0, 2, 1]]) expect(ids(other.map((at) => places[at]!))).toEqual(ids(places))
  })
  test('a number that the map has is the same one, however a person wrote it', () => {
    const { numbers, map: after } = read([place('v_a', SALES)])
    const isIt = (said: object) => {
      const own = { ...after, numbers: { turnover: { id: 'turnover', title: 'Turnover', state: 'approved', object: 'order', formula: 'sum(net)', ...said } } } as unknown as MapForNumbers
      return isSame(numbers[0]!.measure, measuresOf(own, new Reach(own)).get('turnover')!)
    }
    expect([{ where: 'not (state == "cancelled")', day: 'ordered_on' }, { where: '"cancelled" != state' }, { where: 'state != "cancelled" and not is_missing(state)' }].map(isIt)).toEqual([true, true, true])
    expect([{}, { where: 'state == "cancelled"' }, { where: 'state != "cancelled"', formula: 'average(net)' }, { where: 'state != "canceled"' }].map(isIt)).toEqual([false, false, false, false])
  })
})

describe('the words', () => {
  test('the name of a column without what belongs to its unit, and with the view where it says nothing', () => {
    const called = (column: string, at: string | null = null) => { const { title, unit, name } = calledIn(column, at); return [title, unit, name] }
    expect([called('UMSATZ_EUR'), called('PuenktlichPct'), called('open_orders'), called('count', 'sales.v_open_tickets_month'), called('DSO'), called('€')]).toEqual([
      ['Umsatz', 'EUR', 'umsatz'], ['Puenktlich', '%', 'puenktlich'], ['Open orders', null, 'open order'], ['Open tickets count', null, 'open ticket count'], ['DSO', null, 'dso'], ['€', null, ''],
    ])
    expect([currencyOf(['a_eur', 'b_eur', 'c']), currencyOf(['a_eur', 'b_usd']), currencyOf(['c'])]).toEqual(['EUR', null, null])
    expect(['pieces', 'qty', 'net', 'amount'].map(isQuantity)).toEqual([true, true, false, false])
  })
  test('percentages, ratios and averages of a row are not added up, and amounts with such a word are', () => {
    expect(['ratio', 'discount_percent', 'RabattProzent', 'MarginPct', 'tax_rate', 'Steuersatz', '%', 'avg_price', '達成比率', 'rang'].filter((column) => !saysNothingAddedUp(column))).toEqual([])
    // a rate can be what a room costs for a night, a quote an offer, and a record is a "Datensatz"
    expect(['rate', 'quote', 'discount_percent_amount', 'percent_fee', 'Umsatz', 'Datensatz', 'shares', 'credit_limit', 'score', 'net', 'operations'].filter(saysNothingAddedUp)).toEqual([])
  })
  test('the time of a line is one that a calendar knows', () => {
    const days = (shown: Parameters<typeof daysOf>[0], unit: Parameters<typeof daysOf>[1], value: string | null) => { const found = daysOf(shown, unit, () => value); return found && `${found.from} ${found.to}` }
    expect([
      days({ in: 'm', written: 'first' }, 'month', '2026-02-01T00:00:00.000Z'), days({ in: 'm', written: 'last' }, 'month', '2024-02-29'), days({ in: 'm', written: 'YYYY-MM' }, 'month', '2026-11'), days({ in: 'm', written: 'YYYY' }, 'year', '2026.0'),
      days({ in: 'm', written: 'first' }, 'quarter', '2026-10-01'), days({ in: 'm', written: 'first' }, 'week', '2026-12-28'),
    ]).toEqual(['2026-02-01 2026-02-28', '2024-02-01 2024-02-29', '2026-11-01 2026-11-30', '2026-01-01 2026-12-31', '2026-10-01 2026-12-31', '2026-12-28 2027-01-03'])
    // a system that keeps its days as digits
    expect([days({ in: 'm', written: 'first' }, 'day', '20260204'), days({ in: 'm', written: 'first' }, 'day', '20260231'), days({ in: 'm', written: 'first' }, 'day', '0')]).toEqual(['2026-02-04 2026-02-04', null, null])
    expect([days({ in: 'm', written: 'first' }, 'month', '2026-02-02'), days({ in: 'm', written: 'YYYY-MM' }, 'month', '2026-13'), days({ in: 'm', written: 'last' }, 'month', '2026-02-27'), days({ in: 'm', written: 'first' }, 'quarter', '2026-11-01'), days({ in: 'm', written: 'YYYY' }, 'year', null)]).toEqual([null, null, null, null, null])
  })
})

describe('the draft', () => {
  const { numbers, map: after } = read([place('sales.v_sales_month', `select ${MONTH}, sum(amount) umsatz_eur from orders group by 1`)])
  const [{ said, instead, notes, place: at, column }] = numbers as [(typeof numbers)[number]]
  const put = (more: object = {}) => numberToFind({ title: 'Umsatz', said, instead, notes, places: [{ place: at, column }], tried: 'From 2026-11-01 to 2026-11-30 it gives the same as there.', at: '2027-01-01T00:00:00Z', ...more })

  test('has its place as a source, and asks a person whether it is what the company means', () => {
    const { content, open } = put()
    expect(content).toMatchObject({ id: 'umsatz', title: 'Umsatz', formula: 'sum(net)', unit: 'EUR', source: { kind: 'database', ref: 'shop', place: 'sales.v_sales_month.umsatz_eur', read_at: '2027-01-01T00:00:00Z' } })
    expect(open!.map(({ code, risk }) => [code, risk])).toEqual([['guessed_number', 'high'], ['known_answer', 'low']])
    // a title of Chinese signs has no letters for an id, and the column has
    expect(put({ title: '売上' }).content).toMatchObject({ id: 'umsatz-eur', title: '売上' })
  })
  test('with a title in letters that no id has, its id comes from the name that it has there', () => {
    expect(['売上高', 'Umsatz 売上', 'Καθαρά έσοδα', 'Größe', '2026'].map((title) => put({ title }).content.id)).toEqual(['umsatz-eur', 'umsatz-eur', 'umsatz-eur', 'groesse', '2026'])
    expect(put({ title: '売上高', places: [{ place: at, column: '売上' }] }).content.id).toBe('number')
  })
  test('of somebody\'s answer or question it says that there is one, and no word of it', () => {
    const { content, open } = put({ places: [{ place: { ...at, kind: 'question', name: null, id: 'question abc' }, column: 'sum' }, { place: { ...at, kind: 'answer', name: null, id: 'answer 0197' }, column: 'sum' }] })
    expect((content.source as { place: string }[]).map(({ place: where }) => where)).toEqual(['a question that is asked often (abc): sum', 'a kept answer (0197): sum'])
    expect(JSON.stringify(open)).not.toContain('select')
  })
  test('what it needs of a table comes into the entry of that table, and nothing else of it changes', () => {
    const before = { ...map.objects.order, description: 'Written by a person', fields: { ...map.objects.order!.fields, net: { ...map.objects.order!.fields.net, description: 'without tax' } } } as never
    const content = withNeeds(before, after.objects.order!) as unknown as { description: string; fields: Record<string, object> }
    expect([content.description, content.fields.net]).toEqual(['Written by a person', { ...map.objects.order!.fields.net, description: 'without tax', agents_may: ['show', 'add_up'] }])
    expect(content.fields.state).toEqual(map.objects.order!.fields.state!)
    expect(put({ waitsFor: ['Order'] }).open!.map(({ code }) => code)).toContain('waits_for_table')
  })
})
