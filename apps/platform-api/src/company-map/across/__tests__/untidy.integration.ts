/**
 * #2481: two PostgreSQL databases as they have grown in a real company (untidy-world.ts), from the list of their tables over the entries that are made of them to the answer. What an answer
 * says is held against what the database itself says, asked by somebody who knows it.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { objectOfTable } from '@nexgile/agent-ontology/from-table'
import type { CompanyMapEntry, DataConnection } from '@nexgile/platform-client'
import { type AcrossWorld, acrossWorld } from './across-world.ts'
import { untidy } from './untidy-world.ts'

let a: AcrossWorld
const HEAD = { description: 'Made up.', source: { kind: 'person', ref: 'Adam' }, owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null } }
type Row = Record<string, any>
const tableOf = (source: 'crm' | 'erp', name: string, schema = 'grown'): Promise<Row> => a.map(a.editor, 'GET', `/sources/${source}/table?schema=${schema}&name=${encodeURIComponent(name)}`).then(({ table }) => table)

beforeAll(async () => {
  a = await acrossWorld(untidy)
  for (const one of [a.crm, a.erp]) await a.set(one, { seen: { schemas: ['sales', 'grown'], tables: [] } })
  const take = async (source: 'crm' | 'erp', name: string, id: string, change: (content: Row) => void = () => undefined): Promise<void> => {
    const table = await tableOf(source, name)
    const { content: { id: _, ...content } } = objectOfTable({ ...table, columns: table.columns.map((column: Row) => ({ ...column, isClosed: false })) } as never, { key: source, system: 'postgresql' }) as unknown as { content: Row }
    for (const field of Object.values(content.fields as Row) as Row[]) {
      delete field.personal
      field.description = 'Made up.'
      const isNumber = field.type === 'integer' || field.format === 'decimal'
      if (field.type !== 'array') field.agents_may = ['show', ...(field.format === 'decimal' ? [] : ['group']), 'join', ...(isNumber ? ['add_up'] : [])]
    }
    content.questions = { connection: source, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] }
    change(content)
    await a.write(`object/${id}`, { ...HEAD, ...content })
    await a.approve(`object/${id}`)
  }
  await take('crm', 'order', 'shop-order')
  await take('crm', 'positions', 'position')
  await take('crm', 'per_kind', 'per-kind', (content) => { content.key = [] })
  await take('crm', 'moves', 'move')
  await take('crm', 'Kunden. Liste (neu)', 'kunde')
  await take('crm', 'v_orders', 'paid-order', (content) => { content.key = [] })
  await take('crm', 'accounts', 'old-account')
  await take('crm', 'from_file', 'bill')
  await take('erp', 'shipments', 'shipment')
  await take('erp', 'orders', 'erp-order')
  for (const [key, content] of Object.entries({
    'thing/order': { title: 'Order', in: { crm: { object: 'shop-order', key: 'Order_No' }, erp: { object: 'erp-order', key: 'order_ref' } }, leading: 'crm', leads: {} },
    'link/position-order': { title: 'of', from: { object: 'position', fields: ['order_no'] }, to: { object: 'shop-order', fields: ['Order_No'] }, many: 'from' },
    'link/bill-order': { title: 'of', from: { object: 'bill', fields: ['order_no'] }, to: { object: 'shop-order', fields: ['Order_No'] }, many: 'from' },
    'link/shipment-order': { title: 'of', from: { object: 'shipment', fields: ['order_ref'] }, to: { object: 'erp-order', fields: ['order_ref'] }, many: 'from' },
  })) { await a.write(key, content); await a.approve(key) }
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)

/** `120.50` and `120.5` are one number. */
const plain = (value: unknown): string | null => (value === null || value === undefined ? null : /^-?\d+\.\d+$/.test(String(value)) ? String(value).replace(/\.?0+$/, '') : String(value))
const shopSays = async (sql: string): Promise<Array<Array<string | null>>> => (await a.crmShop.admin.query({ text: sql, rowMode: 'array' })).rows.map((row: unknown[]) => row.map(plain))
/** The orders here end in April, their last "until" is in August, and an answer over their days says so. These tests are about the other notes (that one: until.integration.ts). */
const isOfEnd = (note: string): boolean => /^No row of "Order" has a "\w+" in the last 12 months,/.test(note) || /^The newest "(?:made_\w+|until)" of the rows of "Order" is 2026-0[48]-\d\d[ ,]/.test(note)
async function answerTo(question: string): Promise<{ rows: Array<Array<string | null>>; notes: string[] }> {
  const { notes, rows } = await allOf(question)
  return { rows, notes: notes.filter((note) => !isOfEnd(note)) }
}
async function allOf(question: string): Promise<{ rows: Array<Array<string | null>>; notes: string[] }> {
  const { question: asked, answer } = await a.ask(question)
  if (!answer) throw new Error(`${question}\n${asked.message}`)
  return { rows: answer.rows.map((row) => row.map(plain)), notes: answer.notes }
}

describe('the list of the tables', () => {
  test('has what somebody can ask, each once: a view that is kept and a table in parts too, and no part by itself', async () => {
    const { items } = await a.x.call(a.x.P.admin, 'GET', `/api/v1/orgs/${a.x.A}/data-connections/${a.crm.id}/tables?limit=100`, undefined, 200)
    const grown = (items as Row[]).filter(({ schema }) => schema === 'grown').map(({ name }) => name)
    expect(grown.filter((name) => !/^moves_\d+$/.test(name)).sort()).toEqual(['Kunden. Liste (neu)', 'accounts', 'from_file', 'moves', 'nothing_known', 'order', 'per_kind', 'positions', 'v_orders', 'wide'])
  })

  test('a type that the company made is what the type below it holds, and its name stays where it holds words of its own', async () => {
    const types = new Map(((await tableOf('crm', 'order')).columns as Row[]).map(({ name, type }) => [name, type]))
    expect([types.get('net'), types.get('state'), types.get('Order No')]).toEqual(['numeric(12,2)', 'character varying(20)', 'character(10)'])
    expect(types.get('kind')).toBe(`enum('web', 'shop', 'It''s a gift')`)
    expect(types.get('mail')).toMatch(/^(?:public\.)?citext$/)
  })
})

describe('one source', () => {
  const ORDERS = 'grown."order"'
  test.each([
    ['words of its own', 'select kind, count(*) from shop_order group by kind order by kind', `select kind::text, count(*) from ${ORDERS} group by 1 order by 1`],
    ['a quote in a value', `select count(*) from shop_order where kind = 'It''s a gift'`, `select count(*) from ${ORDERS} where kind = 'It''s a gift'`],
    ['a number of a fixed length, without its blanks', `select count(*) from shop_order where Order_No = 'A-7'`, `select count(*) from ${ORDERS} where "Order No" = 'A-7'`],
    ['yes and no as a letter', 'select paid, count(*) from shop_order group by paid order by paid', `select paid, count(*) from ${ORDERS} group by 1 order by 1`],
    ['yes and no as a bit', 'select flag, count(*) from shop_order group by flag order by flag', `select flag::text, count(*) from ${ORDERS} group by 1 order by 1`],
    ['yes and no as they are', 'select count(*) from shop_order where is_open', `select count(*) from ${ORDERS} where is_open`],
    ['a sum with the sign of a currency', 'select sum(price), max(price) from shop_order where price > 100', `select sum(price::numeric), max(price::numeric) from ${ORDERS} where price::numeric > 100`],
    ['amounts in a type of its own', 'select sum(net), avg(net), max(net) from shop_order', `select sum(net), avg(net), max(net) from ${ORDERS}`],
    ['a text in a type of its own', 'select state, count(*) from shop_order group by state order by state', `select state, count(*) from ${ORDERS} group by 1 order by 1`],
    ['a column that the database works out', 'select sum(gross) from shop_order', `select sum(gross) from ${ORDERS}`],
    ['no number among the numbers', 'select sum(weight), count(weight) from shop_order', `select sum(weight), count(weight) from ${ORDERS} where weight <> 'NaN'`],
    ['a number of four bytes', 'select sum(small) from shop_order', `select sum(small) from ${ORDERS}`],
    ['a column whose name is a word of SQL', `select "from", count(*) from shop_order where "from" = 'web' group by "from"`, `select "from", count(*) from ${ORDERS} where "from" = 'web' group by 1`],
    ['a view that is kept', 'select kind, orders, net from per_kind order by kind', 'select kind::text, orders, net from grown.per_kind order by 1'],
    ['a view', 'select count(*), sum(net) from paid_order', 'select count(*), sum(net) from grown.v_orders'],
    ['a table in parts', `select sum(kg) from move where moved_on between '2026-02-01' and '2026-03-31'`, `select sum(kg) from grown.moves where moved_on between '2026-02-01' and '2026-03-31'`],
    ['names that nobody would choose', `select sum(Umsatz), count(*) from kunde where a_b = 'x1'`, `select sum("Umsatz €"), count(*) from grown."Kunden. Liste (neu)" where "a.b" = 'x1'`],
    ['a part of a key of three columns', `select sum(p.amount) from position p join shop_order o on o.Order_No = p.order_no where o.paid = 'Y'`, `select sum(p.amount) from grown.positions p join ${ORDERS} o on o."Order No" = p.order_no where o.paid = 'Y'`],
    ['two tables of one name', `select count(*) from old_account where since = '2020-02-29'`, 'select count(*) from grown.accounts'],
    ['the other one of the two', 'select count(*) from account', 'select count(*) from sales.accounts'],
  ])('%s', async (_, question, truth) => {
    expect((await answerTo(question)).rows).toEqual(await shopSays(truth))
  })

  test('a text in which capitals do not count is found in whatever capitals, as the reports of the company find it', async () => {
    const all = await shopSays(`select count(*) from ${ORDERS} where mail = 'ada@acme.test'`)
    expect(all).toEqual([['240']])
    for (const mail of ['ada@acme.test', 'ADA@ACME.TEST', 'Ada@Acme.test']) expect([mail, (await answerTo(`select count(*) from shop_order where mail = '${mail}'`)).rows]).toEqual([mail, all])
    expect((await answerTo(`select count(*) from shop_order where mail in ('ada@acme.test', 'bo@acme.test')`)).rows).toEqual(all)
    expect((await answerTo(`select count(*) from shop_order where mail != 'ada@acme.test'`)).rows).toEqual([['0']])
    // both ways of writing it are in one line, and where each counts as one more the answer says how many there are
    const said = (so: string) => [expect.stringMatching(new RegExp(`^".*" of ".*" has the same in several ways of writing, such as "Ada@Acme\\.test" and "ada@acme\\.TEST", and each of them ${so}$`))]
    const line = await answerTo('select mail, count(*) from shop_order group by mail')
    expect([line.rows, line.notes]).toEqual([[['Ada@Acme.test', '240']], said('is in one line with the others here\\.')])
    const different = await answerTo('select count(distinct mail) from shop_order')
    expect([different.rows, different.notes]).toEqual([[['2']], said('counts here as one more\\. Written alike, there are 1\\.')])
  })

  test('a name with a quote in it is refused in a sentence that says why', async () => {
    const { question } = await a.ask('select max(Groesse_XL) from kunde')
    expect([question.state, question.message]).toEqual(['refused', expect.stringContaining('A name in this statement has a quote, a bracket or a backslash in it.')])
  })
})

describe('numbers that came out of a file as texts', () => {
  test.each(['points', 'total'])('nobody is told that the first lines by "%s" are the largest', async (column) => {
    expect((await shopSays(`select bill_no from grown.from_file order by ${column} desc limit 1`))[0]).not.toEqual(['R120'])
    for (const query of [`select bill_no, ${column} from bill order by ${column} desc limit 3`, `select bill_no from bill where week = '12' order by ${column} limit 2`]) {
      const { question, answer } = await a.ask(query)
      expect([question.state, question.reason, answer]).toEqual(['refused', 'not_possible', null])
      expect(question.message).toContain('holds numbers, and the source keeps them as texts.')
    }
  })
  test('all lines stand in the order of the numbers', async () => {
    const largestFirst = (await shopSays('select bill_no, total from grown.from_file order by line_no desc')).slice(0, 120)
    expect((await answerTo('select bill_no, total from bill order by total desc')).rows).toEqual(largestFirst)
    expect((await answerTo('select week, count(*) as bills from bill group by week order by week')).rows).toEqual(await shopSays('select week, count(*) from grown.from_file group by week order by week::int'))
  })
  test('nor where the other source says something of each line, or which of them count (#2561)', async () => {
    for (const query of [
      'select b.bill_no, b.points, o.carrier from bill b join "order" o on o.Order_No = b.order_no order by b.points desc limit 2',
      `select b.week, count(*) as bills from bill b join "order" o on o.Order_No = b.order_no where o.carrier <> 'Carrier 9' group by b.week order by b.week desc limit 3`,
      `select b.bill_no from bill b join "order" o on o.Order_No = b.order_no where o.carrier = 'Carrier 1' order by b.total limit 1`,
    ]) {
      const { question, answer } = await a.ask(query)
      expect([query, question.state, question.reason, answer]).toEqual([query, 'refused', 'not_possible', null])
      expect(question.message).toContain('holds numbers, and the source keeps them as texts.')
    }
    // codes of one length, and all lines
    expect((await answerTo(`select b.bill_no, b.city_code, o.carrier from bill b join "order" o on o.Order_No = b.order_no order by b.city_code desc, b.line_no limit 2`)).rows)
      .toEqual(await shopSays(`select bill_no, city_code, 'Carrier ' || line_no % 4 from grown.from_file order by city_code desc, line_no limit 2`))
    expect((await answerTo(`select b.week, count(*) as bills from bill b join "order" o on o.Order_No = b.order_no where o.carrier <> 'Carrier 9' group by b.week order by b.week desc`)).rows)
      .toEqual(await shopSays('select week, count(*) from grown.from_file group by week order by week::int desc'))
  })
  test('codes of one length, words and real numbers are asked for as before', async () => {
    for (const [query, sql] of [
      ['select bill_no, city_code from bill order by city_code desc, line_no limit 3', 'select bill_no, city_code from grown.from_file order by city_code desc, line_no limit 3'],
      ['select bill_no, points from bill order by line_no desc limit 3', 'select bill_no, points from grown.from_file order by line_no desc limit 3'],
      ['select bill_no from bill order by bill_no limit 3', 'select bill_no from grown.from_file order by bill_no collate "C" limit 3'],
    ] as const) expect([query, (await answerTo(query)).rows]).toEqual([query, await shopSays(sql)])
  })
})

describe('over both', () => {
  test('a number of a fixed length finds the one without blanks at its end', async () => {
    // the weight of a shipment is twice its number, and every second order is paid
    expect((await answerTo(`select sum(s.kg) from shipment s join "order" o on o.order_ref = s.order_ref where o.paid = 'Y'`)).rows).toEqual([['29040']])
    expect((await answerTo(`select count(*) from "order" where mail = 'ADA@acme.test' and carrier = 'Carrier 1'`)).rows).toEqual([['60']])
  })

  test('amounts in a type of its own add up by what the other source says', async () => {
    const truth = await shopSays(`select 'Carrier ' || substr("Order No", 3)::int % 4, sum(net) from ${'grown."order"'} group by 1 order by 1`)
    expect((await answerTo('select carrier, sum(net) from "order" group by carrier order by carrier')).rows).toEqual(truth)
  })
})

describe('times without a zone', () => {
  const MADE = 'select month(made_at), count(*) from shop_order group by month(made_at) order by month(made_at)'
  const NOTE = 'CRM: Times without a zone: "made_at" of "Order". The connection does not say which one is meant, so they are taken as UTC.'
  const byClock = (shown: string) => shopSays(`select extract(month from ${shown}), count(*) from grown."order" group by 1 order by 1`)
  const now = (): Promise<DataConnection> => a.x.get(a.crm.id)
  const zone = async (time_zone: string | null): Promise<DataConnection> => {
    const { settings } = await now()
    const { sign_in: _, time_zone: __, ...rest } = settings as Record<string, string | number>
    return a.set(a.crm, { place: { way: 'password', settings: { ...rest, ...(time_zone !== null && { time_zone }) }, relaySystemId: null } })
  }

  test('are taken as UTC as long as nobody said more, and the answer says so', async () => {
    const answer = await answerTo(MADE)
    expect(answer).toEqual({ rows: await byClock(`(made_at at time zone 'UTC' at time zone 'Europe/Berlin')`), notes: [NOTE] })
    // both stand there: up to when the orders go, and by which clock
    expect((await allOf(MADE)).notes).toEqual([expect.stringMatching(/^(?:The newest "made_at" of the rows of "Order" is 2026-04-0\d |No row of "Order" has a "made_at" in the last 12 months,)/), NOTE])
    expect((await answerTo(`select count(*) from shop_order where made_at >= '2026-04-01'`)).notes).toEqual([NOTE])
    // over two sources, and where its minutes are held against a time that has a zone
    expect((await answerTo(`select carrier, count(*) from "order" where made_at < '2026-04-01' group by carrier`)).notes).toEqual([NOTE])
    expect((await answerTo('select max(minutes_between(made_tz, made_at)) from shop_order')).notes).toEqual([NOTE])
  })

  test('nothing is said where it makes no difference', async () => {
    for (const question of ['select count(*) from shop_order', `select count(*) from shop_order where made_tz >= '2026-04-01'`, `select count(*) from shop_order where until >= '2026-04-01'`, 'select count(made_at) from shop_order']) expect([question, (await answerTo(question)).notes]).toEqual([question, []])
  })

  test('are read by the clock that the connection names, and nothing that is known of the database is gone', async () => {
    const before = await now()
    const tables = await tableOf('crm', 'order')
    const after = await zone('Europe/Berlin')
    expect([after.state, after.settings?.time_zone, after.version]).toEqual(['ready', 'Europe/Berlin', before.version + 1])
    // only what said that nobody had named a clock is gone
    const { unsaidClock, ...known } = tables
    expect(unsaidClock).toEqual(['made_at'])
    expect(await tableOf('crm', 'order')).toEqual(known)
    // the clock of the database is that of the company, so a month is what the database calls one
    expect(await answerTo(MADE)).toEqual({ rows: await byClock('made_at'), notes: [] })
    expect(await answerTo(`select count(*) from shop_order where made_at >= '2026-04-01'`)).toEqual({ rows: await shopSays(`select count(*) from grown."order" where made_at >= '2026-04-01'`), notes: [] })
    expect((await answerTo('select max(minutes_between(made_tz, made_at)) from shop_order')).rows).toEqual(await shopSays(`select max(extract(epoch from (made_at at time zone 'Europe/Berlin') - made_tz) / 60)::int from grown."order"`))
  })

  test('another clock than that of the company is changed into it, and UTC said aloud is no question any more', async () => {
    await zone('America/New_York')
    expect(await answerTo(MADE)).toEqual({ rows: await byClock(`(made_at at time zone 'America/New_York' at time zone 'Europe/Berlin')`), notes: [] })
    await zone('UTC')
    expect(await answerTo(MADE)).toEqual({ rows: await byClock(`(made_at at time zone 'UTC' at time zone 'Europe/Berlin')`), notes: [] })
    expect((await zone(null)).settings).not.toHaveProperty('time_zone')
    expect((await answerTo(MADE)).notes).toEqual([NOTE])
  })

  test('a name that is no zone is refused at its field', async () => {
    const { version, settings } = await now()
    const { sign_in: _, ...rest } = settings as Record<string, string | number>
    const { error } = await a.x.call(a.x.P.admin, 'PATCH', `/api/v1/orgs/${a.x.A}/data-connections/${a.crm.id}`, { expectedVersion: version, place: { way: 'password', settings: { ...rest, time_zone: 'Berlin' }, relaySystemId: null } }, 400)
    expect(error.details).toEqual([expect.objectContaining({ path: 'body.place.settings.time_zone' })])
  })
})

// the last ones here: they change what the database can hold
describe('the company needs one more state', () => {
  const kinds = async () => (await a.map(a.editor, 'GET', '/entries/object/shop-order')) as unknown as CompanyMapEntry
  const readAgain = async () => { a.x.w.clock.now += 60_000; await a.x.call(a.x.P.admin, 'POST', `${a.x.at(a.crm.id)}/check`, {}, 202); await a.x.work() }

  test('whoever asks for it gets its rows, and the page of the entry says that it does not name it', async () => {
    await a.crmShop.admin.query(`alter type grown.order_kind add value 'phone'; alter type grown.order_kind add value 'it''s "new"'`)
    await a.crmShop.admin.query(`insert into grown."order" ("Order No", kind, state, net) values ('Z-999', 'phone', 'open', 5)`)
    await readAgain()
    expect((await tableOf('crm', 'order')).columns.find(({ name }: Row) => name === 'kind').type).toBe(`enum('web', 'shop', 'It''s a gift', 'phone', 'it''s "new"')`)
    expect(await answerTo(`select count(*) from shop_order where kind = 'phone'`)).toEqual({ rows: [['1']], notes: [] })
    expect((await answerTo(`select kind, count(*) from shop_order group by kind order by 1`)).rows).toEqual(await shopSays(`select kind::text, count(*) from grown."order" group by 1 order by 1`))
    await expect(answerTo(`select count(*) from shop_order where kind = 'fax'`)).rejects.toThrow(`It has web, shop, It's a gift, phone`)
    const { open, content, counts } = await kinds()
    expect(open.filter(({ code }) => code === 'new_words')).toEqual([expect.objectContaining({ kind: 'warning', risk: 'low', text: expect.stringContaining(`"phone" and "it's "new""`) })])
    // nobody has changed what somebody approved
    expect([counts, (content.fields as Row).kind.enum]).toEqual([true, ['web', 'shop', `It's a gift`]])
  })
})
