/** ACR-5 (#2460) in Ask: each person gets the number of their own rows, the card says so, and neither the model nor the person hears how many others there are. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { DataRowRules } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { type AskWorld, askWorld, count, first } from './ask-world.ts'

let w: AskWorld
let berlin: Person
let both: Person
let nowhere: Person

const QUESTION = 'How many customers do we have?'
const all = (name: string): DataRowRules['tables'][number] => ({ schema: 'sales', name, sees: 'all', column: null, is: null, field: null })
const BY_CITY = (): DataRowRules => ({ by: 'column', tables: [{ schema: 'sales', name: 'customers', sees: 'own', column: 'city', is: 'field', field: 'city' }, all('orders')] })

beforeAll(async () => {
  w = await askWorld()
  const member = async (name: string, cities: string[] | null): Promise<Person> => {
    const who = await w.w.signIn(`${name}@a.test`)
    await addMember(w.w, w.A, who, 'editor')
    if (cities) await w.w.t.admin`insert into data_people (org_id, user_id, fields, updated_at) values (${w.A}, ${who.userId}, ${JSON.stringify({ city: cities })}::text::jsonb, now())`
    return who
  }
  ;[berlin, both, nowhere] = [await member('berlin', ['Berlin']), await member('both', ['Berlin', 'Köln']), await member('nowhere', null)]
  await w.x.change(w.sales.id, { rows: BY_CITY() })
}, 120_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(async () => {
  w.model.reset()
  w.w.clock.now += 61_000
  await w.w.t.admin`delete from company_map_asked`
  await w.w.t.admin`delete from data_questions`
})

test('two people ask the same and each gets the number of their rows, and the card says that there can be others', async () => {
  for (const [who, n] of [[berlin, '100'], [both, '200']] as const) {
    w.model.reset(first([count()]))
    const { answer } = await w.ask(QUESTION, { who })
    expect([answer!.card!.value, answer!.card!.ownRows]).toEqual([n, true])
  }
  // a table that is the same for everybody
  w.model.reset(first([count({ sql: 'select count(*) as n from sales.orders', check_sql: 'select sum(n) as n from (select customer_id, count(*) as n from sales.orders group by customer_id) by_customer' })]))
  expect((await w.ask('How many orders do we have?', { who: nowhere })).answer!.card!.ownRows).toBeUndefined()
})

test('whoever has no value reads why, and neither the model nor a second try gets around it', async () => {
  w.model.reset(first([count()], [count({ sql: 'select 200 as n', check_sql: null, no_check: 'none' })]))
  const got = await w.ask(QUESTION, { who: nowhere })
  expect(got.answer).toMatchObject({ result: 'no', card: null, no: { why: 'closed', message: expect.stringContaining('"city"') } })
  expect(w.model.asked).toHaveLength(1)
  // neither there nor at the start is a table offered that gives them no row
  expect(got.answer!.closest).toEqual([])
  const offered = async (who: Person) => ((await w.x.api.call(who, 'GET', `/api/v1/orgs/${w.A}/company-map/ask`)).body as { examples: Array<{ text: string }> }).examples.map(({ text }) => text)
  expect([await offered(nowhere), await offered(berlin)]).toEqual([['sales.orders'], ['sales.customers', 'sales.orders']])
  // the same once more is counted as it was, without a model
  const again = await w.ask(QUESTION, { who: nowhere })
  expect([again.answer!.result, again.answer!.isAgain, w.model.asked.length]).toEqual(['no', true, 1])
})

test('the model hears the columns of such a table, and not how many rows it has or what exactly a question read', async () => {
  const look: Parameters<typeof count>[0] = { source: 'shop', title: 'Some', sql: 'select city from sales.customers' }
  w.model.reset(first([['find_tables', { source: 'shop', words: 'customers' }], ['read_tables', { source: 'shop', tables: ['sales.customers', 'sales.orders'] }], ['look_at_rows', look as never]], [count()]))
  await w.ask(QUESTION, { who: berlin })
  const { instructions } = w.model.asked[0]!
  const told = w.told()
  const known = await w.w.t.admin`select name, row_count::int as n from data_tables where connection_id = ${w.sales.id} and name in ('customers', 'orders') order by name` as Array<{ name: string; n: number }>
  const said = (text: string, name: string) => text.split('\n').filter((line) => line.includes(`sales.${name}`) && /\brows?\b/.test(line) && /\d/.test(line))
  expect(known.map(({ n }) => n > 0)).toEqual([true, true])
  for (const text of [instructions, told]) {
    expect(said(text, 'customers')).toEqual([])
    expect(said(text, 'orders').length).toBeGreaterThan(0)
  }
  expect(told).toContain('Berlin')
  expect(told).not.toContain('Köln')
  const [exact] = await w.w.t.admin`select stated_bytes::int as bytes from data_questions where title = 'Some'` as Array<{ bytes: number }>
  expect(told).not.toContain(String(exact!.bytes))
})

test('a table for which nobody said whose rows they are is not offered, and an open question ends when the rule changes', async () => {
  await w.x.change(w.sales.id, { rows: { ...BY_CITY(), tables: [all('orders')] } })
  w.model.reset(first([['read_tables', { source: 'shop', tables: ['sales.customers'] }]], [count()], [['cannot_answer', { reasons: [{ why: 'missing' }] }]]))
  const got = await w.ask(QUESTION, { who: berlin })
  expect(w.model.asked[0]!.instructions).not.toContain('sales.customers')
  expect(w.told(w.model.asked[1])).toContain('None of these tables is there')
  expect(got.answer).toMatchObject({ result: 'no', no: { message: expect.stringContaining('sales.customers') } })
  await w.x.change(w.sales.id, { rows: BY_CITY() })
})
