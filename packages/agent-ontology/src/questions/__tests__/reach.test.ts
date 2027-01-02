/** Up to when a table goes, and when an answer has to say it. That the newest times come from each real database: `reach-tests.ts` of the Runtime. */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { missingOf, questionOfNewest, reachesOf, saidOfReach } from '../index.ts'
import { isPlan } from '../reach.ts'

const TODAY = '2027-01-20' // a Wednesday
const field = (more: Record<string, unknown>) => ({ agents_may: ['show', 'group', 'add_up', 'join'], ...more })
const FIELDS = {
  id: field({ type: 'integer' }), customer: field({ type: 'integer' }), branch: field({ type: 'string' }), total: field({ type: 'string', format: 'decimal' }),
  ordered_at: field({ type: 'string', format: 'date-time', title: 'Ordered at' }), shipped_on: field({ type: 'string', format: 'date', column: 'ship_day', title: 'Shipped on' }),
}
const object = (id: string, fields: (keyof typeof FIELDS)[]) => ({ id, title: id, key: ['id'], table: `s.${id}`, fields: Object.fromEntries(fields.map((name) => [name, FIELDS[name]])), questions: { connection: 'c', rows: [{ who: 'role:all', all: true }] } })
const ASKABLE = askableOf({
  objects: { orders: object('orders', ['id', 'customer', 'branch', 'total', 'ordered_at', 'shipped_on']), customers: object('customers', ['id', 'branch']) },
  links: { one: { title: 'of', from: { object: 'orders', fields: ['customer'] }, to: { object: 'customers', fields: ['id'] }, kind: 'many_to_one' } }, numbers: {}, examples: [],
} as never, ['orders', 'customers'], () => true)
const check = (query: string, askable = ASKABLE): CheckedQuestion => {
  const found = checkQuestion(query, askable, { today: TODAY, limit: 100 })
  if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
  return found.question
}
const asks = (query: string) => reachesOf(check(query)).map(({ id, field: name, spans }) => [`${id}.${name}`, ...spans.map(({ first, last }) => `${first}..${last}`)])

describe('the days that a question asks for', () => {
  test.each([
    ["select sum(total) from orders where ordered_at >= '2027-01-20'", ['orders.ordered_at', '2027-01-20..2027-01-20']],
    ["select sum(total) from orders where ordered_at >= '2027-01-01' and ordered_at < '2027-02-01'", ['orders.ordered_at', '2027-01-01..2027-01-20']],
    // "before the first" ends with the day before it, and "after" begins with the day behind it
    ["select sum(total) from orders where ordered_at > '2026-11-30' and ordered_at < '2027-01-01'", ['orders.ordered_at', '2026-12-01..2026-12-31']],
    ["select id from orders where shipped_on = '2027-01-19'", ['orders.shipped_on', '2027-01-19..2027-01-19']],
    ["select count(*) as n from orders where shipped_on = '2027-01-19' or shipped_on = '2027-01-12'", ['orders.shipped_on', '2027-01-12..2027-01-19']],
    // two times in one line: each of them is asked for
    ["select sum(case when ordered_at >= '2027-01-18' then total end) as now, sum(case when ordered_at between '2027-01-11' and '2027-01-17' then total end) as before from orders", ['orders.ordered_at', '2027-01-18..2027-01-20', '2027-01-11..2027-01-17']],
    // of the lines people look at the last one
    ["select date_trunc('month', ordered_at) as month, sum(total) as t from orders group by date_trunc('month', ordered_at)", ['orders.ordered_at', '2027-01-01..2027-01-20']],
    ["select date_trunc('week', ordered_at) as week, sum(total) as t from orders where ordered_at >= '2026-10-01' group by date_trunc('week', ordered_at)", ['orders.ordered_at', '2026-10-01..2027-01-20', '2027-01-18..2027-01-20']],
    ["select date_trunc('quarter', ordered_at) as q, count(*) as n from orders where ordered_at < '2027-01-01' group by date_trunc('quarter', ordered_at)", ['orders.ordered_at', '0001-01-01..2026-12-31', '2026-10-01..2026-12-31']],
    ["select c.branch, count(*) as n from customers c join orders o on o.customer = c.id where o.ordered_at >= '2027-01-18' group by c.branch", ['orders.ordered_at', '2027-01-18..2027-01-20']],
  ])('%s', (query, found) => { expect(asks(query)).toEqual([found as string[]]) })

  test('and those that ask for no day, for one behind today, or for one of long ago have none', () => {
    for (const query of [
      'select sum(total) from orders', 'select id, ordered_at from orders order by ordered_at desc limit 20', "select count(*) as n from orders where branch = 'Köln'", "select count(*) as n from orders where ordered_at < '2026-01-01'",
      "select sum(total) from orders where ordered_at >= '2025-01-01' and ordered_at < '2026-01-01'", "select count(*) as n from orders where shipped_on > '2027-01-20'", "select count(*) as n from orders where ordered_at is null",
    ]) expect([query, asks(query)]).toEqual([query, []])
    expect(reachesOf({ ...check("select sum(total) from orders where ordered_at >= '2027-01-20'"), isFirstDay: true })).toEqual([])
  })

  test('a customer who has not ordered this week is one of these questions too', () => {
    const found = [['orders', 'ordered_at', [{ first: '2027-01-18', last: TODAY }]]]
    for (const question of [
      check("select count(*) as n from customers c where not exists (select 1 from orders o where o.customer = c.id and o.ordered_at >= '2027-01-18')", { ...ASKABLE, isAcross: true }),
      check("select count(*) as n from customers c left join orders o on o.customer = c.id and o.ordered_at >= '2027-01-18' where o.id is null"),
    ]) expect(reachesOf(question).map(({ id, field: name, spans }) => [id, name, spans])).toEqual(found as never)
  })
})

test('the question for the newest times names the table alone, goes back a year, and asks in the order of the column', () => {
  const question = check("select c.branch, sum(o.total) as t from orders o join customers c on o.customer = c.id where o.ordered_at >= '2027-01-18' group by c.branch")
  const [reach] = reachesOf(question)
  const fields = ASKABLE.tables.find(({ id }) => id === 'orders')!.fields
  const newest = questionOfNewest(reach!, question, { fields })
  expect(newest).toMatchObject({ tables: [{ id: 'orders', on: null }], isGrouped: false, limit: 100, keys: [{ kind: 'field', field: reach!.path }], order: [{ isDescending: true }], columns: [{ kind: 'time' }] })
  expect(reachesOf(newest)[0]!.spans).toEqual([{ first: '2026-01-19', last: TODAY }])
  const behind = questionOfNewest(reach!, question, { fields }, 'later')
  expect([behind.limit, JSON.stringify(behind.where).match(/\d{4}-\d\d-\d\d/g)]).toEqual([3, ['2027-01-21', '2028-01-21']])
  const before = questionOfNewest(reach!, question, { fields }, { until: '2026-12-14' })
  expect([before.limit, JSON.stringify(before.where).match(/\d{4}-\d\d-\d\d/g)]).toEqual([100, ['2026-01-19', '2026-12-14']])
  expect([isPlan(2), isPlan(3)]).toEqual([false, true])
  expect(questionOfNewest({ ...reach!, path: 't0.shipped_on' }, question, { fields })).toMatchObject({ keys: [{ kind: 'part', part: 'day', field: 't0.shipped_on' }], columns: [{ kind: 'day' }] })
})

/** Every hour of these days, the newest first. */
const hourly = (last: string, count = 100) => Array.from({ length: count }, (_, at) => new Date(Date.parse(`${last}:00Z`) - at * 3_600_000).toISOString().slice(0, 16).replace('T', ' '))
const missing = (times: string[], first: string, last = TODAY, now = '2027-01-20T14:00:00Z', zone = 'Europe/Berlin') => missingOf({ spans: [{ first, last }] }, { times }, new Date(now), zone)

describe('what is missing', () => {
  test('of a table that was filled at 01:58: today has nearly nothing, and the month has nearly everything', () => {
    const times = hourly('2027-01-20 01:58')
    // 15:00 in Berlin
    expect(missing(times, TODAY)).toEqual({ newest: '2027-01-20 01:58', minutes: 13 * 60 + 2, isAll: null })
    expect(missing(times, '2027-01-01')).toBeNull()
    expect(missing(times, '2026-12-01', '2026-12-31')).toBeNull()
  })
  test('of one that was not filled for three nights: today, this week and this month say it, and last week does not', () => {
    const times = hourly('2027-01-18 01:58')
    expect(missing(times, TODAY)).toEqual({ newest: '2027-01-18 01:58', minutes: 61 * 60 + 2, isAll: { first: TODAY, last: TODAY } })
    expect(missing(times, '2027-01-18')).toMatchObject({ isAll: null })
    expect(missing(times, '2027-01-01')).toMatchObject({ isAll: null })
    expect(missing(times, '2027-01-11', '2027-01-17')).toBeNull()
    // two and a half days of a year change nothing, and four do not go by without a word
    expect(missing(times, '2026-01-20')).toBeNull()
    expect(missing(hourly('2027-01-16 01:58'), '2026-01-20')).toMatchObject({ newest: '2027-01-16 01:58', isAll: null })
  })
  test('of a table that is up to date nothing is said, also early in the morning and where little happens', () => {
    expect(missing(hourly('2027-01-20 14:10'), TODAY)).toBeNull()
    // 08:00 in Berlin, and the last order is of 22:30. Nothing came today yet, and the month is as it should be
    expect(missing(hourly('2027-01-19 22:30'), TODAY, TODAY, '2027-01-20T07:00:00Z')).toMatchObject({ isAll: { first: TODAY } })
    expect(missing(hourly('2027-01-19 22:30'), '2027-01-01', TODAY, '2027-01-20T07:00:00Z')).toBeNull()
    // a contract every ten days: a week without one is as always, and that there is none of today is right to say
    const contracts = ['2027-01-13', '2027-01-03', '2026-12-28', '2026-12-18']
    expect(missing(contracts, '2027-01-01')).toBeNull()
    expect(missing(contracts, TODAY)).toMatchObject({ newest: '2027-01-13', isAll: { first: TODAY, last: TODAY } })
    expect(missing(['2026-12-28', ...contracts.slice(3)], '2026-12-01')).toMatchObject({ newest: '2026-12-28' })
  })
  test('a day without an hour may be there in full, and midnight is such a day', () => {
    expect(missing(['2027-01-20', '2027-01-19'], TODAY)).toBeNull()
    expect(missing(['2027-01-19', '2027-01-18'], '2027-01-19', '2027-01-19')).toBeNull()
    expect(missing(['2027-01-19 00:00', '2027-01-18 00:00'], '2027-01-19', '2027-01-19')).toBeNull()
    expect(missing(['2027-01-18', '2027-01-17'], '2027-01-19', '2027-01-19')).toMatchObject({ minutes: 1440, isAll: { first: '2027-01-19' } })
  })
  test('the day is the one of the company, and the worst of several times is told', () => {
    // in Auckland it is the 21st already, and nobody has asked for it
    expect(missing(hourly('2027-01-20 23:58'), TODAY, TODAY, '2027-01-20T14:00:00Z', 'Pacific/Auckland')).toBeNull()
    const spans = [{ first: '2026-01-01', last: TODAY }, { first: '2027-01-18', last: TODAY }]
    expect(missingOf({ spans }, { times: hourly('2027-01-17 23:00') }, new Date('2027-01-20T14:00:00Z'), 'Europe/Berlin')).toMatchObject({ isAll: { first: '2027-01-18' } })
    expect(missing([], '2027-01-01')).toMatchObject({ newest: null, isAll: { first: '2027-01-01' } })
  })
})

test('the words', () => {
  const at = { id: 'orders', field: 'ordered_at' }
  const end = ' It looks like this when a table is filled at night or once a week, or when its last filling failed. Say up to when the numbers go. Do not say that nothing happened since: that is not known here.'
  expect(saidOfReach(at, { newest: '2027-01-18 01:58', minutes: 3662, isAll: { first: TODAY, last: TODAY } })).toBe(`The newest "ordered_at" of the rows of "orders" is 2027-01-18 01:58, so there is none of 2027-01-20, which was asked for.${end}`)
  expect(saidOfReach(at, { newest: '2027-01-18 01:58', minutes: 3662, isAll: null }, { isPartly: true })).toBe(`The newest "ordered_at" of the rows of "orders" that this person may see is 2027-01-18 01:58, so the 2 days after it are not in this answer.${end}`)
  expect(saidOfReach(at, { newest: '2027-01-20 01:58', minutes: 782, isAll: null })).toContain('so the 13 hours after it are not in this answer.')
  expect(saidOfReach(at, { newest: '2027-01-18', minutes: 2280, isAll: null }, { isFile: true })).toContain('not in this answer. The table is a file, and nobody has brought a newer one. Say up to when')
  expect(saidOfReach(at, { newest: null, minutes: Infinity, isAll: { first: '2027-01-01', last: TODAY } })).toStartWith('No row of "orders" has a "ordered_at" in the last 12 months, so there is none of 2027-01-01 to 2027-01-20, which was asked for.')
})
