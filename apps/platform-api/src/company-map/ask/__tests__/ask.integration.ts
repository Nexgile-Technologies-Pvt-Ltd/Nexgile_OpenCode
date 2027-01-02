/** USE-10 (#2474) on a real PostgreSQL, with a model that does what each test says: one question of one person, from its words to the card. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { DataConnection, MapAnswer } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { type AskWorld, askWorld, CHECK, COUNT, count, first } from './ask-world.ts'

let w: AskWorld
let colleague: Person

beforeAll(async () => {
  w = await askWorld()
  colleague = await w.w.signIn('colleague@a.test')
  await addMember(w.w, w.A, colleague, 'editor')
}, 120_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(async () => {
  w.model.reset()
  w.w.clock.now += 61_000
  await w.w.t.admin`delete from company_map_asked`
  await w.w.t.admin`delete from data_notes`
  await w.w.t.admin`delete from data_pages`
})

/** What is said, without the ids and the times: these can have any digits in them. */
const words = (body: string): string => body.replace(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|\d{4}-\d\d-\d\dT[\d:.]+Z/g, '')
const numberOf = ({ answer, body }: { answer: MapAnswer | undefined; body: string }): string | null | undefined => { if (!answer?.card) throw new Error(body); return answer.card.value }

describe('a question', () => {
  test('becomes a card whose number comes from the rows, counted in two ways, and nothing of it is kept but its words and how it was counted', async () => {
    w.model.reset(first([count({ period: null })]))
    const before = await w.asked()
    const got = await w.ask('How many customers do we have?')
    expect(got.steps).toEqual(['count'])
    expect(got.answer).toMatchObject({ id: got.id, question: 'How many customers do we have?', follows: null, result: 'card', connection: { id: w.sales.id, name: 'shop' }, reasons: [], closest: [], which: null, no: null, isAgain: false })
    const { card } = got.answer!
    expect(card).toMatchObject({ kind: 'number', question: 'How many customers do we have?', connection: 'shop', value: '200', unit: 'customers', statement: COUNT, tables: ['sales.customers'], check: { state: 'same', statement: CHECK, value: '200', how: 'As the sum of its cities' }, why: null, dataUntil: null })
    expect(got.answer!.usd).toBeGreaterThan(0)
    expect(w.model.asked).toHaveLength(1)
    // both are in the record of the database, as questions of this person
    expect(await w.asked()).toBe(before + 2)
    const [row, ...more] = await w.rows()
    expect(more).toEqual([])
    expect(row).toMatchObject({ id: got.id, person_id: w.P.editor.userId, question: 'How many customers do we have?', state: 'card', connection_id: w.sales.id, model: 'deepseek-flash', rounds: 1, held_by: null, reasons: null })
    expect(row!.plan).toMatchObject({ statement: COUNT, checkStatement: CHECK })
    // the number is nowhere in it
    expect(JSON.stringify(row!.plan)).not.toContain('200')
    const use: Array<{ meter: string; n: number }> = await w.w.t.admin`select meter, sum(quantity)::int as n from usage_events where org_id = ${w.A} and source = 'company_map' group by meter order by meter`
    expect(use.map((one) => ({ ...one }))).toEqual([{ meter: 'ai.tokens.input', n: 100 }, { meter: 'ai.tokens.output', n: 20 }])
  })

  test('the model is told what the source is, what people wrote about it, that all of it is data, and what day it is', async () => {
    await w.x.call(w.P.editor, 'POST', `${w.x.at(w.sales.id)}/notes`, { about: { term: 'active customer' }, note: 'Somebody with a paid order in the last 90 days.' }, 201)
    w.model.reset(first([count()]))
    await w.ask('How many active customers?', { timeZone: 'Europe/Berlin' })
    const { instructions, tools, talk } = w.model.asked[0]!
    for (const part of ['SOURCE "shop", PostgreSQL', 'It is about: Customers and orders', 'Somebody with a paid order in the last 90 days.', 'sales.customers', 'One row for each order. Paid ones have a date.', 'In euros, with tax.', 'Europe/Berlin', '1. active customer (shop)']) expect(instructions).toContain(part)
    expect(instructions).not.toContain('salary')
    expect(instructions).not.toContain('database_')
    expect(tools).toEqual(['count', 'cannot_answer', 'ask_back', 'find_tables', 'read_tables', 'look_at_rows'])
    expect(talk).toEqual(['user: How many active customers?'])
  })

  test('with looks before it: tables, columns and rows, and the card names the notes that were used', async () => {
    const { note } = await w.x.call(w.P.editor, 'POST', `${w.x.at(w.sales.id)}/notes`, { about: { schema: 'sales', table: 'customers' }, note: 'One row for each customer.' }, 201)
    w.model.reset(first([['find_tables', { source: 'shop', words: 'customer' }], ['read_tables', { source: 'shop', tables: ['sales.customers'] }], ['look_at_rows', { source: 'shop', title: 'Cities', sql: 'select distinct city from sales.customers order by 1' }]], [count({ sql: "select count(*) as n from sales.customers where city = 'Berlin'", check_sql: "select count(*) filter (where city = 'Berlin') as n from sales.customers", notes: [note.id.slice(-12)] })]))
    const got = await w.ask('How many customers live in Berlin?')
    expect(got.steps).toEqual(['read', 'read', 'look', 'count'])
    expect(w.told()).toContain('Köln')
    expect(numberOf(got)).toBe('100')
    expect(got.answer!.card!.notes).toMatchObject([{ id: note.id, note: 'One row for each customer.' }])
  })

  test('0 for a word that the source writes in another way: the model is told once to look, and 0 stays when it is right', async () => {
    const living = (city: string) => count({ sql: `select count(*) as n from sales.customers where city = '${city}'`, check_sql: `select coalesce(sum(case when city = '${city}' then 1 end), 0) as n from sales.customers` })
    w.model.reset(first([living('Koeln')], [['look_at_rows', { source: 'shop', title: 'Cities', sql: 'select distinct city from sales.customers' }]], [living('Köln')]))
    const got = await w.ask('How many customers live in Koeln?')
    expect(w.model.asked[1]!.talk.at(-1)).toContain('"Koeln"')
    expect([got.steps, numberOf(got)]).toEqual([['count', 'look', 'count'], '100'])
    w.model.reset(first([living('Hamburg')], [living('Hamburg')]))
    const none = await w.ask('How many customers live in Hamburg?')
    expect([none.steps, numberOf(none)]).toEqual([['count', 'count'], '0'])
    // one that the source itself has shown is taken at once
    w.model.reset(first([['look_at_rows', { source: 'shop', title: 'Cities', sql: "select distinct city, 'x' as more from sales.customers" }]], [count({ sql: "select count(*) as n from sales.customers where city = 'Berlin' and id < 0", check_sql: "select coalesce(sum(case when city = 'Berlin' and id < 0 then 1 end), 0) as n from sales.customers" })]))
    expect(numberOf(await w.ask('How many customers of Berlin have no number?'))).toBe('0')
  })

  test('what a statement leaves out and nobody has seen in the source: the model is told once to look, and the same number stays when it is right', async () => {
    const without = (city: string) => count({ sql: `select count(*) as n from sales.customers where city <> '${city}'`, check_sql: `select coalesce(sum(case when city <> '${city}' then 1 end), 0) as n from sales.customers` })
    w.model.reset(first([without('Koeln')], [['look_at_rows', { source: 'shop', title: 'Cities', sql: 'select distinct city from sales.customers' }]], [without('Köln')]))
    const got = await w.ask('How many customers do not live in Koeln?')
    expect(w.model.asked[1]!.talk.at(-1)).toContain('leaves out "Koeln", and nobody has seen this in the source')
    expect(got.steps).toEqual(['count', 'look', 'count'])
    w.model.reset(first([without('Hamburg')], [without('Hamburg')]))
    const all = await w.ask('How many customers do not live in Hamburg?')
    expect([all.steps, Number(numberOf(all)) > Number(numberOf(got))]).toEqual([['count', 'count'], true])
  })

  test('several numbers, and the largest of them', async () => {
    const sql = 'select city, count(*) as n from sales.customers group by city order by city'
    w.model.reset(first([count({ sql, check_sql: 'select city, count(distinct id) as n from sales.customers group by city order by city', label_column: 'city', row: 'all' })]))
    const got = await w.ask('How many customers by city?')
    expect(got.answer!.card).toMatchObject({ kind: 'rows', check: { state: 'same' } })
    expect(got.answer!.card!.points!.labels).toEqual(['Berlin', 'Köln'])

    // a list of one is its number, and says what it is the number of
    w.model.reset(first([count({ sql: `${sql} desc limit 1`, check_sql: "select 'Köln' as city, count(*) as n from sales.customers where city = 'Köln'", label_column: 'city', row: 'all' })]))
    const one = await w.ask('How many customers by city, in the last of them?')
    expect(one.answer!.card).toMatchObject({ kind: 'number', value: '100', period: 'Köln', check: { state: 'same' }, look: { row: 'all' } })
  })

  test('the same words again are counted the same way, without a model, until somebody writes another meaning down', async () => {
    w.model.reset(first([count()]))
    await w.ask('How many customers do we have?')
    w.model.reset(first([count({ sql: 'select count(distinct id) as n from sales.customers' })]))
    const again = await w.ask('  how many customers do we have ')
    expect(numberOf(again)).toBe('200')
    expect(again.answer).toMatchObject({ isAgain: true, usd: 0 })
    expect(w.model.asked).toHaveLength(0)
    await w.x.call(w.P.editor, 'POST', `${w.x.at(w.sales.id)}/notes`, { about: { term: 'customer' }, note: 'Somebody of Berlin.' }, 201)
    const anew = await w.ask('How many customers do we have?')
    expect(w.model.asked).toHaveLength(1)
    expect(anew.answer).toMatchObject({ isAgain: false })
  })

  test('one of before is opened by its id alone, and counted again with the numbers of now', async () => {
    w.model.reset(first([count()]))
    const { id } = await w.ask('How many customers do we have?')
    const asked = w.model.asked.length
    const again = await w.ask(undefined, { id })
    expect(again.answer).toMatchObject({ id, question: 'How many customers do we have?', result: 'card', isAgain: true, card: { value: '200' } })
    expect(w.model.asked).toHaveLength(asked)
    expect((await w.list()).items).toHaveLength(1)
  })
  test('somebody else who asks the same gets the way of a page that is kept, and never the question of a colleague', async () => {
    w.model.reset(first([count()]))
    const mine = await w.ask('How many customers do we have?')
    w.model.reset(first([count({ sql: 'select count(distinct id) as n from sales.customers' })]))
    expect((await w.ask('How many customers do we have?', { who: colleague })).answer!.isAgain).toBe(false)
    expect(w.model.asked).toHaveLength(1)
    const { card } = mine.answer!
    await w.x.call(w.P.editor, 'POST', `/api/v1/orgs/${w.A}/data-pages`, { id: Bun.randomUUIDv7(), title: 'Customers today', look: card!.look, asked: card!.asked, checked: card!.checked }, 200)
    w.model.reset()
    const kept = await w.ask('Customers today?', { who: w.P.admin })
    expect(numberOf(kept)).toBe('200')
    expect(w.model.asked).toHaveLength(0)
  })

  test('words about a time that moves are not counted with the days of then', async () => {
    const day = (n: number) => new Date(w.w.clock.now + n * 86_400_000).toISOString().slice(0, 10)
    const between = (from: string, to: string) => `select count(*) as n from sales.orders where paid_at >= '${from}' and paid_at < '${to}'`
    w.model.reset(first([count({ sql: between(day(-7), day(0)), check_sql: null, no_check: 'one table', unit: 'orders' })]))
    await w.ask('How many orders in the last 7 days?')
    w.w.clock.now += 3 * 86_400_000
    w.model.reset(first([count({ sql: between(day(-7), day(0)), check_sql: null, no_check: 'one table', unit: 'orders' })]))
    const later = await w.ask('How many orders in the last 7 days?')
    expect(w.model.asked).toHaveLength(1)
    expect(later.answer!.card!.statement).toContain(day(-7))
  })

  test('"this year" is never answered with all years or with the one before, and nothing yet is 0', async () => {
    const year = new Date(w.w.clock.now).getUTCFullYear()
    const orders = (where: string, more: object = {}) => count({ sql: `select count(*) as n from sales.orders${where}`, check_sql: null, no_check: 'one table', unit: 'orders', ...more })
    const from = (one: number, sign = '<') => ` where paid_at >= date '${one}-01-01' and paid_at ${sign} '${one + 1}-01-01'`
    const right = orders(from(year), { period: String(year) })
    w.model.reset(first([orders('')], [orders(from(year - 1), { period: String(year - 1) })], [orders(from(year - 1), { period: String(year - 1) })], [right]))
    const got = await w.ask('How many orders did we get this year?')
    // neither of the three was asked of the source
    expect(got.steps).toEqual(['count'])
    expect(got.answer!.card).toMatchObject({ period: String(year), statement: expect.stringContaining(`'${year}-01-01'`) })
    expect(w.told()).toMatch(new RegExp(`names a time \\("this year"\\)[\\s\\S]*"this year" is ${year} as far as it has come[\\s\\S]*counts other days than the question names[\\s\\S]*counts other days than the question names`))

    // whoever stays with the year before gets no number
    w.model.reset(first([orders(from(year - 1))], [orders(from(year - 1))]))
    expect((await w.ask('How many orders came in so far this year?')).answer).toMatchObject({ result: 'none', card: null })

    // no row at all is no reason to take another year
    const byDay = (sql: string) => count({ sql, check_sql: null, no_check: 'one table', label_column: null, unit: 'orders' })
    w.model.reset(first([byDay(`select date_trunc('month', paid_at) as m, count(*) as n from sales.orders where paid_at >= '${year}-01-01' and id < 0 group by 1`)], [byDay(`select count(*) as n from sales.orders where paid_at >= '${year}-01-01' and id < 0`)]))
    const none = await w.ask('How many orders without a number did we get by month this year?')
    expect(w.told()).toContain(`"this year" is ${year} as far as it has come, and never the one before. When there is nothing in it yet, 0 is the answer`)
    expect(numberOf(none)).toBe('0')
  })

  test('0 for a time before the first row of a table is no answer, and 0 of a time that it knows is one', async () => {
    // the year after the one of the first order (`data-world.ts`), and not the one of today: this test has to hold in 2028 too
    const year = 2027
    const orders = (where: string, period: string) => count({ sql: `select count(*) as n from sales.orders where ${where}`, check_sql: null, no_check: 'one table', unit: 'orders', period })
    // the first order of this source is of December of the year before
    for (const where of [`paid_at >= date '${year - 2}-01-01' and paid_at < '${year - 1}-01-01'`, `extract(year from paid_at) = ${year - 2}`]) {
      w.model.reset(first([orders(where, String(year - 2))]))
      const got = await w.ask(`How many orders did we get in ${year - 2}${where.startsWith('extract') ? ' altogether' : ''}?`)
      expect(got.answer).toMatchObject({ result: 'no', no: { why: 'no_rows', message: expect.stringContaining(`is of ${year - 1}-12-01`) } })
    }
    // the sum of no row is empty, and says as little of that year
    w.model.reset(first([count({ sql: `select sum(total) as n from sales.orders where extract(year from paid_at) = ${year - 2}`, check_sql: null, no_check: 'one table', unit: 'EUR', period: String(year - 2) })]))
    expect((await w.ask(`What did our orders come to in ${year - 2}?`)).answer).toMatchObject({ result: 'no', no: { why: 'no_rows', message: expect.stringContaining(`is of ${year - 1}-12-01`) } })
    // within the days that it knows, nothing is 0
    w.model.reset(first([orders(`paid_at >= date '${year - 1}-01-01' and paid_at < '${year}-01-01' and id < 0`, String(year - 1))]))
    expect(numberOf(await w.ask(`How many orders without a number did we get in ${year - 1}?`))).toBe('0')
  })

  test('0 for a day behind the last row of a table says up to when the table goes', async () => {
    const day = (back: number): string => new Date(w.w.clock.now - back * 86_400_000).toISOString().slice(0, 10)
    await w.shop.admin.query(`create table sales.nightly as select n as id, date '${day(3)}' - n as sold_on from generate_series(0, 40) n; grant select on sales.nightly to ${w.shop.reader}`)
    await w.x.call(w.P.admin, 'POST', `${w.x.at(w.sales.id)}/check`)
    await w.x.work()
    let ways = 0
    const sold = async (where: string): Promise<[string | null, string[]]> => {
      w.model.reset(first([count({ sql: `select count(*) as n from sales.nightly where ${where}`, check_sql: null, no_check: 'one table', unit: 'sales' })]))
      const got = await w.ask(`How many sales are there of way ${++ways}?`)
      return [numberOf(got) ?? null, got.answer?.card?.says ?? []]
    }
    for (const where of [`sold_on >= '${day(1)}'`, `sold_on = '${day(1)}'`]) expect(await sold(where)).toEqual(['0', [expect.stringContaining(`The newest "sold_on" of the rows of "sales.nightly" is ${day(3)}, so there is none of ${day(1)}`)]])
    // a day that it knows has a number, and so has one on which nothing was sold
    expect(await sold(`sold_on >= '${day(3)}'`)).toEqual(['1', []])
    expect(await sold(`sold_on >= '${day(3)}' and id < 0`)).toEqual(['0', []])
  })
})

describe('a question after another one', () => {
  test('keeps what was meant: the model gets the questions before it and how they were counted, and the card has the whole question', async () => {
    w.model.reset(first([count()]))
    const one = await w.ask('How many customers do we have?')
    w.model.reset(first([count({ sql: "select count(*) as n from sales.customers where city = 'Berlin'", check_sql: "select count(id) as n from sales.customers where city = 'Berlin'", whole_question: 'How many customers do we have in Berlin?' })]))
    const two = await w.ask('And in Berlin?', { follows: one.id })
    expect(w.model.asked[0]!.instructions).toContain(`1. "How many customers do we have?", counted in "shop" with:\n${COUNT}`)
    expect(two.answer!.card).toMatchObject({ value: '100', question: 'How many customers do we have in Berlin?' })
    w.model.reset(first([count({ whole_question: 'In Köln there are 4711 of them' })]))
    const three = await w.ask('And in Köln?', { follows: two.id })
    // a whole question with a number that nobody said is not shown
    expect(three.answer!.card!.question).toBe('How many customers do we have in Berlin? And in Köln?')
    expect(w.model.asked[0]!.instructions).toContain('2. "How many customers do we have in Berlin?"')
    expect((await w.list()).items.map(({ question, follows }) => [question, follows?.question ?? null])).toEqual([['And in Köln?', 'And in Berlin?'], ['And in Berlin?', 'How many customers do we have?'], ['How many customers do we have?', null]])
  })
  test('that is whole by itself keeps its own words, and the one before it is not written in front of it', async () => {
    const after = async (question: string, whole: string | null) => {
      w.model.reset(first([count()]))
      const one = await w.ask('How many customers do we have?')
      w.model.reset(first([count({ whole_question: whole })]))
      return (await w.ask(question, { follows: one.id })).answer!.card!.question
    }
    expect(await after('How many people buy from us today?', null)).toBe('How many people buy from us today?')
    // these say nothing alone, whatever the model leaves out
    expect(await after('And how many of them do we still have today?', null)).toBe('How many customers do we have? And how many of them do we still have today?')
    expect(await after('By city?', null)).toBe('How many customers do we have? By city?')
  })
  test('the same short words after another question are another question', async () => {
    w.model.reset(first([count()], [count()], [count()], [count()]))
    const [a, b] = [await w.ask('How many customers do we have?'), await w.ask('How many people bought something?')]
    await w.ask('And in Berlin?', { follows: a.id })
    expect((await w.ask('And in Berlin?', { follows: b.id })).answer!.isAgain).toBe(false)
    expect(w.model.asked).toHaveLength(4)
  })
  test('goes on only from a question of their own', async () => {
    w.model.reset(first([count()]))
    const one = await w.ask('How many customers do we have?')
    for (const follows of [one.id, Bun.randomUUIDv7()]) {
      const other = await w.ask('And in Berlin?', { who: colleague, follows })
      expect(other.status).toBe(404)
      expect(JSON.parse(other.body).error.details).toEqual({ reason: 'before' })
    }
  })
})

describe('a question that is not answered', () => {
  test('says why in reasons of the app, about words of the question, and what comes closest', async () => {
    for (const term of ['Customers without an order', 'Turnover']) await w.x.call(w.P.editor, 'POST', `${w.x.at(w.sales.id)}/notes`, { about: { term }, note: 'As it says.' }, 201)
    w.model.reset((got) => ({ calls: [['cannot_answer', { reasons: [{ why: 'future', of: 'will leave us' }, { why: 'meaning', of: 'platinum customers' }, { why: 'made up', of: 'x' }], closest: [Number(/(\d+)\. Customers without an order/.exec(got.instructions)![1])] }]] }))
    const got = await w.ask('And how many customers will leave us?')
    expect(got.answer).toMatchObject({ result: 'none', card: null, reasons: [{ why: 'future', of: 'will leave us' }, { why: 'meaning', of: null }], closest: [{ kind: 'term', text: 'Customers without an order', connection: 'shop' }] })
    expect(await w.asked()).toBe(await w.asked())
    const [row] = await w.rows()
    expect(row).toMatchObject({ state: 'none', plan: null, connection_id: null })
    // the page that is opened again gets the same without a model
    w.model.reset()
    expect((await w.ask('And how many customers will leave us?', { id: got.id })).answer).toMatchObject({ result: 'none', reasons: got.answer!.reasons })
    expect(w.model.asked).toHaveLength(0)
  })
  test('without a closest one of the model it has those that share words with it; small talk has none', async () => {
    w.model.reset(first([['cannot_answer', { reasons: [{ why: 'missing' }], closest: [99, -1, 'x'] }]]))
    expect((await w.ask('How old are our customers?')).answer!.closest).toEqual([{ kind: 'table', text: 'sales.customers', connection: 'shop' }])
    w.model.reset(first([['cannot_answer', { reasons: [{ why: 'other', of: null }], closest: [1] }]]))
    expect((await w.ask('Hello')).answer).toMatchObject({ result: 'none', reasons: [{ why: 'other', of: null }], closest: [] })
  })
  test('two meanings become a question back, and what was chosen goes on from it', async () => {
    w.model.reset(first([['ask_back', { question: 'Which customers?', options: ['Everybody who ever bought', 'Everybody in our list', 'The 318 good ones'] }]]))
    const one = await w.ask('How many customers?')
    expect(one.answer!.which).toEqual({ question: 'Which customers?', options: ['Everybody who ever bought', 'Everybody in our list'] })
    // what the model asked back is not kept
    expect(JSON.stringify(await w.rows())).not.toContain('ever bought')
    w.model.reset(first([count()]))
    expect(numberOf(await w.ask('Everybody in our list', { follows: one.id }))).toBe('200')
  })
  test('a source that gives no answer now: the question stays and is counted once more without a model', async () => {
    w.model.reset(first([count()]))
    const { app, env } = w.makeApp()
    const real = env.sessions
    const { SqlFailure } = await import('@nexgile/agent-runtime/connectors/sql/alone')
    env.sessions = new Proxy(real, { get: (target, key) => (key === 'read' || key === 'estimate' ? async () => { throw new SqlFailure('not_sent', 'not_reachable', 'The database did not answer.', false) } : Reflect.get(target, key)) })
    const got = await w.ask('How many customers do we have?', { by: app })
    expect(got.answer).toMatchObject({ result: 'no', no: { why: 'away' }, connection: { name: 'shop' } })
    w.model.reset()
    await w.halfAMinute()
    const again = await w.ask('How many customers do we have?', { id: got.id })
    expect(numberOf(again)).toBe('200')
    expect(w.model.asked).toHaveLength(0)
    expect(await w.rows()).toHaveLength(1)
  })
})

describe('a model that makes something up', () => {
  const none = async (...steps: Parameters<typeof first>) => { w.model.reset(first(...steps)); return w.ask('How many customers do we have?') }
  // the second way is another one each time, so that only the rule that is meant can refuse it
  test.each([
    ['a number in the statement', 'select 318 as n from sales.customers limit 1', 'select max(318) as n from sales.customers', 'The number 318 in your statement comes from nowhere'],
    ['a small one', 'select 2 as n from sales.customers limit 1', 'select max(2) as n from sales.customers', 'The number stands in your statement itself'],
    ['one that is worked out', 'select 40 + 2 as n from sales.customers limit 1', 'select max(40 + 2) as n from sales.customers', 'The number stands in your statement itself'],
    ['one behind a name', 'with a as (select 3 as n) select a.n from a, sales.customers limit 1', 'with a as (select 3 as n) select max(a.n) as n from a, sales.customers', 'The number stands in your statement itself'],
    ['one without a table', 'select extract(year from now())::int as n', "select date_part('year', now())::int as n", 'Your statement reads no table'],
    ['one that nothing else counts', COUNT, null, 'Count it in a second way too'],
  ])('%s is no count', async (_, sql, check_sql, why) => {
    const got = await none(...Array.from({ length: 7 }, () => [count({ sql, check_sql })]))
    expect(got.answer?.card ?? null).toBeNull()
    expect(w.model.asked[1]!.talk.at(-1)).toContain(why)
  })
  test('words around the number that say another number, a name or an address do not stand on the card', async () => {
    const got = await none([count({ unit: '318 customers', period: 'in March 2019', checked_how: 'Both gave 318, see https://x.example', whole_question: 'Something else' })])
    expect(got.answer!.card).toMatchObject({ value: '200', unit: null, period: null, question: 'How many customers do we have?', check: { state: 'same', how: null } })
    expect(words(got.body)).not.toMatch(/318|2019|x\.example|Something else/)
  })
  test('two ways that differ give no number, and the model is told both', async () => {
    const wrong = count({ check_sql: 'select count(*) as n from sales.orders' })
    const got = await none([wrong], [count()])
    expect(w.told()).toMatch(/200[\s\S]*5000|5000[\s\S]*200/)
    expect(numberOf(got)).toBe('200')
    await w.w.t.admin`delete from company_map_asked`
    const never = await none(...Array.from({ length: 7 }, () => [wrong]))
    expect(never.answer).toMatchObject({ result: 'none', card: null, reasons: [{ why: 'unsure', of: null }], closest: [{ text: 'sales.customers' }] })
    expect(words(never.body)).not.toMatch(/5000|\b200\b/)
  })
  test('tables, columns and sources that are not there, and a statement that writes', async () => {
    const got = await none([count({ sql: 'select count(*) as n from sales.clients' })], [count({ source: 'erp' })], [count({ sql: 'delete from sales.customers' })], [count({ sql: 'select count(*) as n from hr.people' })], [count()])
    const said = w.told()
    expect(said).toContain('There is no such source. There are: "shop".')
    expect(said).toContain('sales.clients')
    expect(numberOf(got)).toBe('200')
    expect((await w.shop.admin.query('select count(*)::int as n from sales.customers')).rows[0].n).toBe(200)
  })
  test('an answer in text is read by nobody', async () => {
    const got = await none({ text: 'You have 318 customers.' }, { text: 'As I said, 318.' })
    expect(got.answer).toMatchObject({ result: 'none', reasons: [{ why: 'other', of: null }] })
    expect(words(got.body)).not.toContain('318')
    expect(w.model.asked[1]!.talk.at(-1)).toContain('Nobody sees what you write here')
  })
  test('one that never ends is stopped', async () => {
    w.model.reset(() => ({ calls: [['find_tables', { source: 'shop', words: 'customer' }]] }))
    const got = await w.ask('How many customers do we have?')
    expect(got.error).toBe('steps')
    expect(w.model.asked).toHaveLength(9)
    expect(w.model.asked.at(-1)!.tools).toEqual(['count', 'cannot_answer', 'ask_back'])
  })
})

describe('whose answer it is', () => {
  let secret: DataConnection
  beforeAll(async () => { secret = await w.x.connected(w.shop.body({ name: 'board room', about: 'What the board knows' }), { seen: { schemas: ['hr'], tables: [] }, audience: { of: 'people', people: [w.P.owner.userId] } }) })
  afterAll(async () => { await w.x.call(w.P.admin, 'DELETE', w.x.at(secret.id)) })

  test('a source that somebody may not ask is nowhere: not in what the model is told, not in an example, not as a name, and not when the model asks it anyway', async () => {
    w.model.reset(first([count({ source: 'board room', sql: 'select count(*) as n from hr.people' })], [['read_tables', { source: 'board room', tables: ['hr.people'] }]], [['cannot_answer', { reasons: [{ why: 'missing' }], closest: [] }]]))
    const got = await w.ask('How many people work here?')
    expect(`${JSON.stringify(w.model.asked)} ${got.body} ${JSON.stringify((await w.app.call(w.P.editor, 'GET', w.at())).body)}`).not.toMatch(/board knows|salary|"hr\.people"[^\]]*"source":"board room"/)
    expect(w.model.asked[0]!.instructions).not.toMatch(/board room|hr\./)
    expect(w.told()).toContain('There is no such source. There are: "shop".')
    w.model.reset(first([count({ source: 'board room', sql: 'select count(*) as n from hr.people', check_sql: null, no_check: 'one table' })]))
    expect(numberOf(await w.ask('How many people work here?', { who: w.P.owner }))).toBe('1')
  })
  test('a right that is lost in the middle ends it without a number', async () => {
    w.model.reset(async (_, n) => {
      if (n === 1) return { calls: [['find_tables', { source: 'shop', words: 'customer' }]] }
      await w.w.t.admin`update memberships set role = 'viewer' where org_id = ${w.A} and user_id = ${colleague.userId}`
      return { calls: [count()] }
    })
    const got = await w.ask('How many customers do we have?', { who: colleague })
    await w.w.t.admin`update memberships set role = 'editor' where org_id = ${w.A} and user_id = ${colleague.userId}`
    expect(got.answer).toBeUndefined()
    expect(got.error).toBe('access')
    expect(words(got.body)).not.toContain('200')
  })
  test('a source that is closed in the middle ends it without a number', async () => {
    w.model.reset(async () => {
      await w.w.t.admin`update data_connections set is_paused = true where id = ${w.sales.id}`
      return { calls: [count()] }
    })
    const got = await w.ask('How many customers do we have?')
    await w.w.t.admin`update data_connections set is_paused = false where id = ${w.sales.id}`
    expect(got.answer?.card ?? null).toBeNull()
  })
  test('a way of before is not used when more was hidden since', async () => {
    w.model.reset(first([count({ sql: 'select count(city) as n from sales.customers', check_sql: null, no_check: 'one table' })]))
    await w.ask('How many cities are known?')
    await w.x.change(w.sales.id, { hidden: [{ schema: 'sales', table: 'customers', column: 'city', shown: 'nothing' }] } as never)
    w.model.reset(first([['cannot_answer', { reasons: [{ why: 'hidden', of: 'cities' }], closest: [] }]]))
    const got = await w.ask('How many cities are known?')
    await w.x.change(w.sales.id, { hidden: [] } as never)
    expect(got.answer).toMatchObject({ result: 'none', reasons: [{ why: 'hidden', of: 'cities' }] })
  })
  test('their list is theirs: nobody else sees, opens or deletes it, also not whoever looks after the databases', async () => {
    w.model.reset(first([count()], [count()]))
    const mine = await w.ask('How many customers do we have?')
    await w.ask('Is this one of somebody else?', { who: colleague })
    expect((await w.list(w.P.admin)).items).toEqual([])
    expect((await w.list()).items.map(({ id }) => id)).toEqual([mine.id])
    for (const who of [colleague, w.P.admin]) {
      expect((await w.app.call(who, 'DELETE', w.at(`/questions/${mine.id}`))).status).toBe(404)
      const taken = await w.ask('How many customers do we have?', { id: mine.id, who })
      expect([taken.status, JSON.parse(taken.body).error.details]).toEqual([409, { reason: 'id_taken' }])
      const nobodys = await w.ask(undefined, { id: Bun.randomUUIDv7(), who })
      const opened = await w.ask(undefined, { id: mine.id, who })
      expect([opened.status, JSON.parse(opened.body).error.message]).toEqual([404, JSON.parse(nobodys.body).error.message])
    }
    expect((await w.app.call(colleague, 'DELETE', w.at('/questions'))).body).toEqual({ forgotten: 1 })
    expect((await w.list()).items).toHaveLength(1)
  })
})
