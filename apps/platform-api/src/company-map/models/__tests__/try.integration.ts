/** Trying the numbers of a model in the shop itself (DRF-4): with the rights and the limits of whoever asks, and what came out is in the answer alone. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { DBT, files, modelsWorld, type ModelsWorld } from './models-world.ts'

let w: ModelsWorld
let erp: Awaited<ReturnType<ModelsWorld['connect']>>
const NUMBERS = ['turnover', 'number-of-orders', 'average-order', 'customers']
beforeAll(async () => {
  w = await modelsWorld()
  erp = await w.connect('erp')
  await w.bring(DBT)
}, 120_000)
afterAll(() => w?.close(), 60_000)
const inShop = async (sql: string) => Object.values((await w.shop.admin.query(sql)).rows[0]!)[0] as string

describe('a number is worked out in its source', () => {
  test('each has the value that the shop has', async () => {
    const tried = await w.tryThem(NUMBERS)
    expect(tried.map(({ id, why }) => [id, why])).toEqual(NUMBERS.map((id) => [id, null]))
    for (const [id, sql] of [['turnover', 'select sum(total) from sales.orders'], ['number-of-orders', 'select count(id) from sales.orders'], ['average-order', 'select sum(total) / count(id) from sales.orders'], ['customers', 'select count(id) from sales.customers']] as const) {
      expect([id, Number(tried.find((one) => one.id === id)!.value)]).toEqual([id, Number(await inShop(sql))])
    }
  })

  test('the check stands beside the entry, which is tested then and not approved, and the value stands nowhere', async () => {
    const entry = await w.entry('number/turnover')
    expect([entry.state, entry.approved, entry.checks!.results.map(({ name, outcome }) => [name, outcome])]).toEqual(['tested', null, expect.arrayContaining([['formula', 'passed']])])
    const value = (await w.tryThem(['turnover']))[0]!.value!
    expect(Number(value)).toBe(18_753_750)
    const tables = (await w.x.w.t.admin`select table_name as name from information_schema.columns where table_schema = 'public' and column_name = 'org_id' and table_name ~ '^(company_|data_|audit_)'`) as unknown as { name: string }[]
    for (const name of new Set(tables.map((one) => one.name))) {
      const [{ n }] = (await w.x.w.t.admin.unsafe(`select count(*)::int as n from ${name} t where t::text like '%18753750%' or t::text like '%${value}%'`)) as unknown as [{ n: number }]
      expect([name, n]).toEqual([name, 0])
    }
    // the question itself is in the record of the source, of this person
    const asked = await w.x.w.t.admin`select user_id as who, state, workspace_id as workspace from data_questions where org_id = ${w.A} and title = 'Company map: Turnover' limit 1`
    expect({ ...asked[0] }).toEqual({ who: w.P.editor.userId, state: 'ok', workspace: null })
  })

  test('the same one again counts again, and two people at once both get their answer', async () => {
    const both = await Promise.all([w.tryThem(NUMBERS), w.tryThem(NUMBERS, w.P.admin), w.tryThem(NUMBERS)])
    for (const one of both) expect(one.map(({ why }) => why)).toEqual([null, null, null, null])
    expect(new Set(both.map((one) => JSON.stringify(one.map(({ value }) => value)))).size).toBe(1)
  })

  test('at most five, each of them one that is there', async () => {
    for (const numbers of [[], ['a', 'b', 'c', 'd', 'e', 'f'], ['x'.repeat(65)], [''], [1]]) expect([numbers, (await w.post('/try', { numbers })).status]).toEqual([numbers, 400])
    expect(await w.tryThem(['nobody-has-it', 'turnover', 'turnover', '../object/order'])).toMatchObject([{ id: 'turnover', why: null }])
  })
})

describe('a number that cannot be tried says why', () => {
  const why = async (ids: string[], who = w.P.editor, by = w.app) => (await w.tryThem(ids, who, by)).map((one) => one.why)

  test('a column that is closed is counted for nobody, and its name is said', async () => {
    await w.change(erp.id, { hidden: [{ schema: 'sales', table: 'orders', column: 'total', shown: 'nothing' }] })
    const [one, other] = await w.tryThem(['turnover', 'number-of-orders'])
    expect(one).toMatchObject({ why: 'closed', value: null, note: '"total"' })
    expect(other).toMatchObject({ why: null, value: '5000' })
    await w.change(erp.id, { hidden: [] })
    expect(await why(['turnover'])).toEqual([null])
  })

  test('where each person gets only their own rows, the value is over those and says so', async () => {
    const all = (name: string) => ({ schema: 'sales', name, sees: 'all' as const, column: null, is: null, field: null })
    await w.change(erp.id, { rows: { by: 'column', tables: [all('customers'), { ...all('orders'), sees: 'own', column: 'order', is: 'field', field: 'orders' }] } })
    const [found] = (await w.tablesFor([{ name: 'orders' }])).found
    expect([found!.table.name, found!.table.rows]).toEqual(['orders', null])
    const people = `/api/v1/orgs/${w.A}/data-people`
    const me = ((await w.ok(w.app.call(w.P.admin, 'GET', `${people}?limit=100`))) as { items: Array<{ id: string; version: number }> }).items.find(({ id }) => id === w.P.editor.userId)!
    await w.ok(w.app.call(w.P.admin, 'PUT', `${people}/${me.id}`, { expectedVersion: me.version, fields: { orders: ['o1', 'o2'] } }))
    const [turnover, customers] = await w.tryThem(['turnover', 'customers'])
    expect([Number(turnover!.value), turnover!.ownRows, customers!.value, customers!.ownRows]).toEqual([4.5, true, '200', undefined])
    expect((await w.entry('number/turnover')).checks!.results.find(({ name }) => name === 'formula')).toMatchObject({ outcome: 'passed', note: expect.stringMatching(/^Worked out over the rows that one person may see\. /) })
    await w.change(erp.id, { rows: { by: 'everyone', tables: [] } })
    expect((await w.tryThem(['turnover']))[0]).not.toHaveProperty('ownRows')
  })

  test('a table that may not be seen any more', async () => {
    await w.change(erp.id, { seen: { schemas: [], tables: [{ schema: 'sales', name: 'customers' }] } })
    expect(await w.tryThem(['turnover', 'customers'])).toMatchObject([{ why: 'no_table', value: null }, { why: null, value: '200' }])
    await w.change(erp.id, { seen: { schemas: ['sales'], tables: [] } })
  })

  test('a source that this person may not ask, as one that is connected nowhere', async () => {
    await w.bring(DBT.replaceAll("ref('orders')", "ref('nowhere')").replace('name: turnover,', 'name: elsewhere,').replace('label: Turnover', 'label: Elsewhere'), { name: 'Not connected' })
    const elsewhere = (await w.keys('&kind=number')).find((key) => key.startsWith('number/elsewhere'))!.slice('number/'.length)
    const [never] = await w.tryThem([elsewhere])
    expect(never).toMatchObject({ why: 'not_connected', value: null })
    await w.change(erp.id, { audience: { of: 'people', people: [w.P.admin.userId] } })
    // the entry is about a source that is not for them, so it is not there at all
    expect(await w.tryThem(['turnover'])).toEqual([])
    expect(await why(['turnover'], w.P.admin)).toEqual([null])
    await w.change(erp.id, { audience: { of: 'everyone', people: [] } })
  })

  test('the databases are switched off, the server is away, and a limit', async () => {
    await w.flag('cloud.data_agent', false)
    expect(await why(['turnover'])).not.toEqual([null])
    await w.flag('cloud.data_agent', true)
    expect(await why(['turnover'])).toEqual([null])

    await w.shop.admin.query(`alter role ${w.shop.reader} nologin`)
    expect(['not_ready', 'failed']).toContain((await why(['turnover'], w.P.editor, w.makeApp()))[0]!)
    await w.shop.admin.query(`alter role ${w.shop.reader} login`)
    await w.halfAMinute()
    // what happens at a moment is no result of the check
    expect((await w.entry('number/turnover')).checks!.results.find(({ name }) => name === 'formula')!.outcome).toBe('passed')
  })

  test('a formula with a mistake, and one over the rows of a few people has no value here', async () => {
    await w.write('number/broken', { title: 'Broken', object: 'order', formula: 'sum(nothing_like_it)' })
    const [broken] = await w.tryThem(['broken'])
    expect([broken!.why, broken!.value, broken!.note]).toEqual(['cannot', null, expect.stringContaining('nothing_like_it')])
    expect((await w.entry('number/broken')).checks!.results.find(({ name }) => name === 'formula')!.outcome).toBe('failed')
    // where somebody lives says something about a person. Somebody allowed it to be counted: it works, and nobody reads here what it gives
    const { content, revision } = await w.entry('object/customer') as unknown as { content: { fields: Record<string, object> }; revision: number }
    await w.ok(w.app.call(w.x.P.editor, 'POST', w.at('/entries/object/customer'), { decision: 'change', revision, content: { ...content, fields: { ...content.fields, city: { ...content.fields.city, agents_may: ['group'] } } } }))
    await w.write('number/cities', { title: 'Cities', object: 'customer', formula: 'count_different(city)' })
    const [cities] = await w.tryThem(['cities'])
    expect([cities!.why, cities!.note, cities!.value]).toEqual([null, null, null])
    expect((await w.entry('number/cities')).checks!.results.find(({ name }) => name === 'formula')!.outcome).toBe('passed')
  })
})

describe('a number over a thing, which can lie in several sources', () => {
  const may = (...agents_may: string[]) => ({ agents_may })
  const text = (column: string, more: object = {}) => ({ type: 'string', column, ...may('show', 'group', 'join'), ...more })
  const object = (connection: string, table: string, more: object) => ({ table, key: ['no'], questions: { connection, rows: [{ who: 'role:sales', all: true }] }, source: { kind: 'database', ref: connection, place: table }, ...more })
  const number = (id: string, formula: string, more: object = {}) => w.write(`number/${id}`, { title: id.replaceAll('-', ' '), thing: 'buyer', formula, unit: 'EUR', ...more })
  const one = async (id: string, who = w.P.editor) => (await w.tryThem([id], who))[0]
  const formulaOf = async (id: string, name = 'formula') => (await w.entry(`number/${id}`)).checks!.results.find((result) => result.name === name)
  let crm: Awaited<ReturnType<ModelsWorld['connect']>>

  beforeAll(async () => {
    crm = await w.connect('crm')
    await w.write('object/buyer', { title: 'Buyer', ...object('crm', 'sales.customers', { fields: { no: text('id'), town: text('city', { personal: false }), mail: text('email', { agents_may: ['show', 'group'] }) } }) })
    await w.write('object/purchase', { title: 'Purchase', ...object('erp', 'sales.orders', { fields: { no: text('id'), buyer: text('customer_id'), total: { type: 'string', format: 'decimal', column: 'total', currency: 'EUR', ...may('show', 'add_up') } } }) })
    await w.write('thing/buyer', { title: 'Buyer', in: { crm: { object: 'buyer', key: 'no' } } })
    await w.write('link/purchase-buyer', { title: 'was bought by', from: { object: 'purchase', fields: ['buyer'] }, to: { thing: 'buyer' }, many: 'from' })
  }, 60_000)

  test('has the value that is counted in both, and the check beside the entry has no value in it', async () => {
    await number('bought-by-each', 'sum(purchase.total) / count()')
    await number('bought-dearly', 'sum(purchase.total)', { where: 'purchase.total > 3000', known: { is: '15700000' } })
    const [each, dearly] = await w.tryThem(['bought-by-each', 'bought-dearly'])
    expect(each).toMatchObject({ why: null, value: '93768.75', unit: 'EUR', note: null })
    expect([dearly!.why, Number(dearly!.value)]).toEqual([null, Number(await inShop('select sum(total) from sales.orders where total > 3000'))])
    // it is another one than somebody knows, and only the answer of this moment says which
    expect(dearly!.note).toMatch(/^The known answer is 15,700,000 EUR, and it comes out differently, by less than 1%\./)
    expect(await formulaOf('bought-by-each')).toMatchObject({ outcome: 'passed' })
    expect(await formulaOf('bought-dearly', 'known answer')).toMatchObject({ outcome: 'failed', note: dearly!.note })
    expect(JSON.stringify((await w.entry('number/bought-by-each')).checks)).not.toMatch(/93,?768/)
    await number('bought-by-some', 'sum(purchase.total)', { known: { is: '5', where: 'purchase.total > 3000' } })
    expect(await one('bought-by-some')).toMatchObject({ why: null, note: null })
    expect(await formulaOf('bought-by-some', 'known answer')).toMatchObject({ outcome: 'not_run' })
  })

  test('the question stands in the record as theirs, with both sources, and nothing is asked for somebody who may ask only one', async () => {
    const asked = await w.x.w.t.admin`select user_id as who, state from data_questions_across where org_id = ${w.A} and title = 'Company map: bought by each'`
    expect([...asked].map((row: object) => ({ ...row }))).toEqual([{ who: w.P.editor.userId, state: 'ok' }])
    await w.change(crm.id, { audience: { of: 'people', people: [w.P.admin.userId] } })
    expect(await one('bought-by-each')).toBeUndefined()
    expect(await one('bought-by-each', w.P.admin)).toMatchObject({ why: null, value: '93768.75' })
    await w.change(crm.id, { audience: { of: 'everyone', people: [] } })
  })

  test('says why there is none, with what is missing and not with a sentence about an object that it does not have', async () => {
    await number('bought-nothing', 'sum(purchase.totals)')
    expect(await one('bought-nothing')).toMatchObject({ why: 'cannot', value: null, note: expect.stringContaining('totals') })
    expect((await formulaOf('bought-nothing'))!.outcome).toBe('failed')
    await w.change(erp.id, { hidden: [{ schema: 'sales', table: 'orders', column: 'total', shown: 'nothing' }] })
    const closed = await one('bought-by-each')
    expect([closed!.why, closed!.value, closed!.note]).toEqual([expect.stringMatching(/^(closed|cannot)$/), null, expect.stringContaining('total')])
    await w.change(erp.id, { hidden: [] })
    await w.shop.admin.query(`alter role ${w.shop.reader} nologin`)
    expect(['not_ready', 'failed']).toContain((await w.tryThem(['bought-by-each'], w.P.editor, w.makeApp()))[0]!.why!)
    await w.shop.admin.query(`alter role ${w.shop.reader} login`)
    await w.halfAMinute()
    expect(await one('bought-by-each')).toMatchObject({ why: null, value: '93768.75' })
  })

  test('over what says something about a person has no value here, and it can be worked out', async () => {
    await number('mails', 'count_different(mail)', { unit: undefined })
    expect(await one('mails')).toMatchObject({ why: null, note: null, value: null })
    expect((await formulaOf('mails'))!.outcome).toBe('passed')
    // where they live, too, also when it only says which rows count
    await number('bought-in-berlin', 'sum(purchase.total)', { where: 'town == "Berlin"', known: { is: '1' } })
    const berlin = await one('bought-in-berlin')
    expect([berlin!.why, berlin!.value, berlin!.note]).toEqual([null, null, expect.stringMatching(/^The known answer is 1 EUR, and it comes out differently, by more than 10%\./)])
  })
})

describe('who may', () => {
  test('whoever may not write in the map gets no answer, in none of the routes', async () => {
    const brought = await w.look(files(DBT))
    const routes: Array<[string, string, unknown]> = [
      ['GET', '', undefined], ['POST', '/tables', { tables: [{ name: 'orders' }] }], ['POST', '/compare', { name: 'x', format: 'dbt', entries: brought.drafts.finds }], ['POST', '/take', w.sent(brought)], ['POST', '/try', { numbers: ['turnover'] }],
    ]
    const before = (await w.models()).length
    for (const [method, rest, body] of routes) {
      const at = w.at(`/models${rest}`)
      const statuses = [(await w.app.call(w.P.viewer, method, at, body)).status, (await w.app.call(w.outsider, method, at, body)).status, (await w.app.request(at, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).status]
      expect([rest, ...statuses]).toEqual([rest, 403, 404, 401])
      if (body) for (const wrong of [{}, { ...(body as object), more: 1 }, [], 'x', null]) expect([rest, JSON.stringify(wrong).slice(0, 20), (await w.app.call(w.P.editor, method, at, wrong)).status]).toEqual([rest, expect.any(String), 400])
    }
    await w.flag('cloud.company_map', false)
    for (const [method, rest, body] of routes) { const answer = await w.app.call(w.P.admin, method, w.at(`/models${rest}`), body); expect([rest, answer.status, answer.body.error.code]).toEqual([rest, 403, 'feature_disabled']) }
    await w.flag('cloud.company_map', true)
    expect(await w.models()).toHaveLength(before)
  })

  test('a find about a source that somebody may not ask is counted, and does not come in', async () => {
    const secret = await w.connect('board books')
    const mine = await w.look(files(DBT), { name: 'Board', which: new Map([['orders', { source: 'board-books', schema: 'sales', name: 'orders' }], ['customers', { source: 'board-books', schema: 'sales', name: 'customers' }]]) })
    await w.change(secret.id, { audience: { of: 'people', people: [w.P.admin.userId] } })
    const taken = await w.take(mine, { name: 'Board' })
    expect(taken.drafted.noSuchSource).toBeGreaterThan(0)
    expect(taken.numbers).toEqual([])
    expect((await w.keys('&source=board-books')).length).toBe(0)
    await takeInWhatIsNew(sourcesEnv(w.w.deps))
  })
})

describe('at the same moment', () => {
  test('the same file twice at once is there once, by one person and by two', async () => {
    await w.empty()
    const brought = await w.look(files(DBT))
    const answers = await Promise.all([w.take(brought), w.take(brought), w.take(brought, {}, w.P.admin)])
    expect(answers.map(({ drafted }) => drafted.added).sort()).toEqual([0, 0, 7])
    expect(await w.keys()).toHaveLength(7)
    expect(await w.models()).toHaveLength(1)
  })

  test('the same press twice is one', async () => {
    await w.empty()
    const body = w.sent(await w.look(files(DBT)))
    const headers = { 'idempotency-key': crypto.randomUUID() }
    const both = await Promise.all([w.app.call(w.P.editor, 'POST', w.at('/models/take'), body, headers), w.app.call(w.P.editor, 'POST', w.at('/models/take'), body, headers)])
    expect(both.map(({ status }) => status).sort()[0]).toBe(200)
    expect((await w.app.call(w.P.editor, 'POST', w.at('/models/take'), body, headers)).body.drafted.added).toBe(7)
    expect(await w.keys()).toHaveLength(7)
  })
})
