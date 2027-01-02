import { describe, expect, test } from 'bun:test'
import { type HiddenThere, NOTHING_HIDDEN, saidAfter, saidOfHidden, saidWithCheck } from '../hides.ts'

const masked = (...columns: Array<[name: string, isText: boolean, masked: 'shown' | 'everywhere' | 'maybe']>): HiddenThere => ({ someRows: false, masked: columns.map(([name, isText, how]) => ({ name, isText, masked: how })) })
const ORDERS = masked(['Amount', false, 'shown'], ['email', true, 'shown'])
const of = (statement: string, there: HiddenThere, system: 'sqlserver' | 'postgresql' | 'snowflake' = 'sqlserver') => saidOfHidden(system, statement, [{ path: ['dbo', 'orders'], there, isSaid: false }, { path: ['dbo', 'lines'], there: NOTHING_HIDDEN, isSaid: false }])
const WRONG = 'The database does not show this connection what stands in orders.Amount: it gives something else in its place, such as 0 or "xxxx". A number that is made of it would be wrong, so it was not given. Ask without it, or let whoever looks after the database give the account of this connection the right to see it.'

describe('a rule about rows', () => {
  const some: HiddenThere = { someRows: true, masked: [] }
  test('the answer says of which tables only some rows are there, once', async () => {
    const say = (...tables: Array<[string, HiddenThere, boolean]>) => saidOfHidden('postgresql', 'select 1', tables.map(([name, there, isSaid]) => ({ path: ['crm', name], there, isSaid })))
    expect(await say(['deals', some, false], ['cities', NOTHING_HIDDEN, false], ['tickets', some, false])).toEqual({ refused: null, notes: ['The database shows this connection only some rows of crm.deals and crm.tickets, by a rule of its own. There can be others, and nothing here counts them.'] })
    // where each person gets their own rows by the rules of the database, the answer says that already
    expect(await say(['tickets', some, true])).toEqual({ refused: null, notes: [] })
  })
})

describe('a mask', () => {
  test('nothing is made of a hidden value, and no hidden number is shown', async () => {
    for (const statement of [
      'select sum(amount) from dbo.orders', 'select o.Amount from dbo.orders o', 'select * from dbo.orders', 'select o.* from orders o', 'with x as (select amount as a from dbo.orders) select max(a) from x',
      'select id from dbo.orders order by amount', 'select id from dbo.orders where amount = (select max(amount) from dbo.orders)', 'select sum(amount) from (select * from dbo.orders) t', 'select avg(o.amount) from dbo.orders o join dbo.lines l on l.id = o.id',
    ]) expect([statement, (await of(statement, ORDERS)).refused]).toEqual([statement, WRONG])
    for (const statement of ['select count(distinct email) from dbo.orders', 'select email, count(*) from dbo.orders group by email', 'select distinct email from dbo.orders', 'select lower(email) from dbo.orders']) expect([statement, (await of(statement, ORDERS)).refused]).toEqual([statement, WRONG.replace('orders.Amount', 'orders.email')])
  })
  test('a hidden text may be shown, and the answer says it. A condition goes by the real value, where the database says so', async () => {
    expect(await of('select id, email from dbo.orders', ORDERS)).toEqual({ refused: null, notes: ['The database does not show this connection what stands in orders.email, and gives something else in its place, such as "xxxx".'] })
    expect(await of('select count(*) from dbo.orders where amount > 100', ORDERS)).toEqual({ refused: null, notes: [] })
    expect((await of('select count(*) from dbo.orders where amount > 100', masked(['amount', false, 'everywhere']))).refused).toContain('orders.amount')
  })
  test('nothing is said of a column that the statement does not read, and of one of the same name in another table', async () => {
    for (const statement of ['select count(*) from dbo.orders', 'select id from dbo.orders', 'select sum(l.amount) from dbo.orders o join dbo.lines l on l.id = o.id', 'select count(*) from (select * from dbo.orders) t']) expect([statement, await of(statement, ORDERS)]).toEqual([statement, { refused: null, notes: [] }])
  })
  test('where the system does not say whether it hid the value, the number is there with a word about it', async () => {
    expect(await of('select sum(amount) from dbo.orders', masked(['AMOUNT', false, 'maybe']), 'snowflake')).toEqual({ refused: null, notes: ['The database can give this connection something else than what stands in orders.AMOUNT, such as 0 or "xxxx", and does not say whether it did.'] })
  })
})

test('a system that says it after the question: rows are named, and an answer out of hidden values is not given', () => {
  expect(saidAfter(undefined, ['shop.sales'])).toEqual({ refused: null, notes: [] })
  expect(saidAfter({ rows: false, values: false }, ['shop.sales'])).toEqual({ refused: null, notes: [] })
  expect(saidAfter({ rows: true, values: false }, ['shop.sales', 'shop.calls']).notes).toEqual(['The database shows this connection only some rows of shop.sales and shop.calls, by a rule of its own. There can be others, and nothing here counts them.'])
  expect(saidAfter({ rows: false, values: true }, ['shop.sales']).refused).toStartWith('The database does not show this connection what stands in some of the columns of shop.sales:')
})

test('the check names five of them and how many more there are, and not those where each person gets their own rows by that rule', () => {
  const some: HiddenThere = { someRows: true, masked: [] }
  const of = (name: string, hides: HiddenThere | null, isMeant = false) => ({ schema: 'crm', name, hides, isMeant })
  expect(saidWithCheck([of('a', null), of('b', some, true)])).toEqual([])
  expect(saidWithCheck([...'abcdefg'].map((name) => of(name, some)))).toEqual(['The database shows this account only some rows of crm.a, crm.b, crm.c, crm.d, crm.e and 2 more tables, by a rule of its own. A number counts only those.'])
  expect(saidWithCheck([of('orders', ORDERS), of('sales', masked(['vat', false, 'maybe']))])).toEqual([
    'The database does not show this account what stands in orders.Amount and orders.email, and gives something else in its place, such as 0 or "xxxx". No number is made of it.',
    'The database can give this account something else than what stands in sales.vat, such as 0 or "xxxx", and does not say whether it does.',
  ])
})
