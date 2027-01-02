/** What the connector for databases does on a real PostgreSQL: values, limits, persons, attacks and failures. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Json, JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { startProxy } from '../../../testing/proxy.ts'
import type { Session } from '../driver.ts'
import { SqlSettingsSchema, createSqlConnector } from '../index.ts'
import { systemOf } from '../systems.ts'
import { ATTACKS } from './attacks.ts'
import { expectFortyReads } from './forty-reads.ts'
import { expectReadsLikeAList, madeRows } from './random-reads.ts'
import { estimateOf, expectOwnLine, queryOf, withSession } from './own-line-tests.ts'
import { AROUND, BY_ID, ROWS, SECRET, callOf, openShop, rows, type Shop } from './world.ts'

let shop: Shop
beforeAll(async () => {
  shop = await openShop()
})
afterAll(() => shop?.close())

const read = (...call: Parameters<typeof callOf>): Promise<ToolOutcome> => shop.connector.read(callOf(...call))
const idsOf = (outcome: ToolOutcome): unknown => (outcome.kind === 'done' ? (outcome.output as Array<{ id: unknown }>).map(({ id }) => id) : `${outcome.kind} ${outcome.code}: ${outcome.message}`)
const codeOf = (outcome: ToolOutcome): string => (outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`)
const query = (text: string, more: JsonObject = {}): JsonObject => ({ query: text, limit: 10, ...more })
const text = { type: 'string' }
const amount = { type: 'string', format: 'decimal' }
const NATURAL: Partial<ToolCall> = { outputSchema: null }

describe('a table with its columns', () => {
  const table = (more: JsonObject): JsonObject => ({ table: 'shop.orders', columns: { id: 'order_no' }, order: [{ column: 'order_no', direction: 'up' }], limit: 10, ...more })
  const where = async (column: string, is: string, value?: unknown, input: JsonObject = {}) => idsOf(await read(table({ where: [{ column, is, ...(value !== undefined && { value: value as string }) }] }), input))

  test('gives its rows as the output names them, with the time and without a note', async () => {
    const before = Date.now()
    const outcome = await read(table({ columns: { id: 'order_no', amount: 'amount', isOpen: 'open', lines: 'lines', country: 'country' } }), {}, { outputSchema: rows({ id: text, amount, isOpen: { type: 'boolean' }, lines: { type: 'integer' }, country: { type: 'string', enum: ['DE', 'AT'] } }) })
    expect(outcome).toMatchObject({
      kind: 'done',
      more: false,
      notes: [],
      version: null,
      output: [
        { id: 'r-1', amount: '120.00', isOpen: true, lines: 2, country: 'DE' },
        { id: 'r-2', amount: '80.10', isOpen: false, lines: 1, country: 'AT' },
        { id: 'r-3', amount: '5000.01', isOpen: true, lines: 7, country: 'DE' },
      ],
    })
    const at = outcome.kind === 'done' ? Date.parse(outcome.at) : 0
    expect(at >= before && at <= Date.now()).toBe(true)
  })

  test('each way to compare', async () => {
    expect(await where('amount', 'equals', '120')).toEqual(['r-1'])
    expect(await where('amount', 'equals', '120.001')).toEqual([])
    expect(await where('amount', 'less', '120.00')).toEqual(['r-2'])
    expect(await where('amount', 'at_most', '120.00')).toEqual(['r-1', 'r-2'])
    expect(await where('amount', 'more', '120.00')).toEqual(['r-3'])
    expect(await where('amount', 'at_least', '120.00')).toEqual(['r-1', 'r-3'])
    expect(await where('country', 'not_equals', 'DE')).toEqual(['r-2'])
    // an empty column is not 1 either
    expect(await where('price', 'not_equals', 1)).toEqual(['r-1', 'r-3'])
    expect(await where('order_no', 'one_of', ['r-1', 'r-3', 'r-9'])).toEqual(['r-1', 'r-3'])
    expect(await where('order_no', 'one_of', '${input.ids}', { ids: ['r-2', 'a"b', 'a\\b', 'a,b', '{}', 'null', ''] })).toEqual(['r-2'])
    expect(await where('lines', 'one_of', [1, 7])).toEqual(['r-2', 'r-3'])
    expect(await where('order_no', 'one_of', [])).toEqual([])
    expect(await where('order_no', 'begins_with', 'r-')).toEqual(['r-1', 'r-2', 'r-3'])
    expect(await where('order_no', 'begins_with', '%')).toEqual([])
    expect(await where('order_no', 'begins_with', 'r_')).toEqual([])
    expect(await where('price', 'is_empty')).toEqual(['r-3'])
    expect(await where('price', 'is_not_empty')).toEqual(['r-1', 'r-2'])
    expect(await where('open', 'equals', false)).toEqual(['r-2'])
  })

  test('of two columns whose names differ in capitals alone, the one with the name of the field gives it, and of two others none does', async () => {
    const owner = (text: string, ...required: string[]) => read(query(text), {}, { outputSchema: rows({ owner: { type: 'string' } }, required) })
    for (const text of [`select 'right' as owner, 'wrong' as "OWNER"`, `select 'wrong' as "OWNER", 'right' as owner`]) expect(await owner(text)).toMatchObject({ kind: 'done', output: [{ owner: 'right' }] })
    expect(await owner(`select 'one' as "Owner"`)).toMatchObject({ kind: 'done', output: [{ owner: 'one' }] })
    expect(await owner(`select 'one' as "Owner", 'two' as "OWNER"`, 'owner')).toMatchObject({ kind: 'refused', code: 'bad_answer', message: 'No column of this read gives the field "owner" of its output.' })
  })

  test('a list of single values from a query without a column is refused, and is no error of the program', async () => {
    expect(await read(query('select from shop.countries'), {}, { outputSchema: { type: 'array', items: text } })).toMatchObject({ kind: 'refused', code: 'bad_answer', message: 'This read gives no column at all.' })
  })

  // what the check of a package says about these two is in packages/agent-spec/src/check/__tests__/never-fits.test.ts
  test('more rows than the output takes are refused whole, and so is a field that no column gives', async () => {
    const atMost = (maxItems: number) => ({ outputSchema: { ...ROWS, maxItems } })
    expect(idsOf(await read(table({}), {}, atMost(3)))).toEqual(['r-1', 'r-2', 'r-3'])
    expect(await read(table({}), {}, atMost(2))).toMatchObject({ kind: 'refused', code: 'bad_answer' })
    expect(idsOf(await read(table({ limit: 2 }), {}, atMost(2)))).toEqual(['r-1', 'r-2'])
    const withOpen = (...required: string[]) => ({ outputSchema: rows({ id: text, isOpen: { type: 'boolean' } }, required) })
    expect(await read(table({}), {}, withOpen('id', 'isOpen'))).toMatchObject({ kind: 'refused', code: 'bad_answer', message: 'No column of this read gives the field "isOpen" of its output.' })
    expect(await read(table({ limit: 1 }), {}, withOpen('id'))).toMatchObject({ kind: 'done', output: [{ id: 'r-1' }] })
  })

  test('order, limit and whether there is more', async () => {
    const down = table({ order: [{ column: 'country', direction: 'down' }, { column: 'amount', direction: 'down' }], limit: 2 })
    expect(await read(down)).toMatchObject({ kind: 'done', more: true, output: [{ id: 'r-3' }, { id: 'r-1' }], notes: [] })
    expect(await read(table({ limit: 3 }))).toMatchObject({ kind: 'done', more: false })
    // an empty value stands at the end in both directions
    for (const direction of ['up', 'down']) expect((idsOf(await read(table({ order: [{ column: 'price', direction }] }))) as string[]).at(-1)).toBe('r-3')
    const any = await read({ table: 'shop.orders', columns: { id: 'order_no' }, limit: 2 })
    expect(any).toMatchObject({ kind: 'done', more: true, notes: [expect.stringContaining('names no order')] })
  })

  test('the newest of many rows come from the index that the table has, with the empty ones at the end when there is room for them', async () => {
    await shop.admin.query(`create table shop.arrivals (id text, at timestamptz, closed_at timestamptz, customer text);
      insert into shop.arrivals select 't-' || i, timestamptz '2027-01-01' + i * interval '1 minute', case when i % 5000 = 0 then timestamptz '2027-02-01' + i * interval '1 minute' end, 'c-' || i % 400 from generate_series(1, 20000) i;
      insert into shop.arrivals values ('t-none', null, null, 'c-9999');
      create index arrivals_at on shop.arrivals (at); create index arrivals_closed on shop.arrivals (closed_at); analyze shop.arrivals; grant select on shop.arrivals to ${shop.reader}`)
    const newest = (column: string, limit: number, where: JsonObject[] = []) => read({ table: 'shop.arrivals', columns: { id: 'id' }, where, order: [{ column, direction: 'down' }], limit })
    const used = async (index: string): Promise<number> => Number((await shop.admin.query('select idx_scan from pg_stat_user_indexes where indexrelname = $1', [index])).rows[0].idx_scan)
    const before = await used('arrivals_at')
    expect(await newest('at', 3)).toMatchObject({ kind: 'done', more: true, output: [{ id: 't-20000' }, { id: 't-19999' }, { id: 't-19998' }] })
    // a session tells its numbers at most once a second, at the end of a read
    for (let at = 0; at < 20 && (await used('arrivals_at')) === before; at++) { await Bun.sleep(300); await newest('at', 3) }
    expect(await used('arrivals_at')).toBeGreaterThan(before)
    expect(await newest('closed_at', 3)).toMatchObject({ kind: 'done', more: true, output: [{ id: 't-20000' }, { id: 't-15000' }, { id: 't-10000' }] })
    const all = (await newest('closed_at', 6)) as Extract<ToolOutcome, { kind: 'done' }>
    expect([all.more, (all.output as Array<{ id: string }>).slice(0, 4).map(({ id }) => id), (all.output as unknown[]).length]).toEqual([true, ['t-20000', 't-15000', 't-10000', 't-5000'], 6])
    expect(idsOf(await newest('at', 5, [{ column: 'customer', is: 'equals', value: 'c-9999' }]))).toEqual(['t-none'])
    expect(idsOf(await newest('at', 2, [{ column: 'at', is: 'less', value: '2027-01-01T00:03:00Z' }]))).toEqual(['t-2', 't-1'])

    // each row that is looked at in this order takes its time, as when nearly none fits
    await shop.admin.query(`create view shop.slow_arrivals as select * from shop.arrivals where not exists (select 1 from pg_cursors where statement like '%is not null%') or pg_sleep(0.5) is not null; grant select on shop.slow_arrivals to ${shop.reader}`)
    const began = performance.now()
    expect(idsOf(await read({ table: 'shop.slow_arrivals', columns: { id: 'id' }, order: [{ column: 'at', direction: 'down' }], limit: 8 }))).toEqual(Array.from({ length: 8 }, (_, at) => `t-${20_000 - at}`))
    expect(performance.now() - began).toBeGreaterThan(2_400)
  }, 30_000)

  test('a field with the name of another column does not change the order', async () => {
    const crossed = (more: JsonObject = {}) => table({ columns: { id: 'order_no', price: 'lines', lines: 'price' }, order: [{ column: 'lines', direction: 'down' }], limit: 1, ...more })
    expect(await read(crossed(), {}, NATURAL)).toMatchObject({ output: [{ id: 'r-3', price: 7, lines: null }], more: true })
    expect(idsOf(await read(crossed({ limit: 3, order: [{ column: 'price', direction: 'up' }, { column: 'price', direction: 'down' }] }), {}, NATURAL))).toEqual(['r-2', 'r-1', 'r-3'])
  })

  test('any conditions, orders, limits and names of fields give what a plain list gives', async () => {
    const { rows: made, values } = madeRows(1, (text) => `(${text} = 1)`)
    await shop.admin.query(`
      create table shop.made (id int, n int, net numeric(10, 2), c0 text, c1 text, yes boolean, day date, at timestamptz); grant select on shop.made to ${shop.reader};
      insert into shop.made select id, n, net, c0, c1, yes, day::date, at::timestamptz from (values ${values}) v(id, n, net, c0, c1, yes, day, at)`)
    await expectReadsLikeAList(shop.connector, 'shop.made', made, Array.from({ length: 300 }, (_, seed) => seed))
  }, 30_000)

  test('the same 40 reads as on every other database give the same rows', async () => {
    await expectFortyReads('postgresql', shop.connector, (text) => shop.admin.query(text), (name) => shop.admin.query(`grant select on ${name} to ${shop.reader}`))
  }, 30_000)

  test('0 rows is an answer; one row for an output that is an object, and several are an error', async () => {
    const one: Partial<ToolCall> = { outputSchema: { type: 'object', properties: { id: text }, required: ['id'] } }
    expect(await read(BY_ID, { id: 'r-9' })).toMatchObject({ kind: 'done', output: [], more: false })
    expect(await read(BY_ID, { id: 'r-9' }, one)).toMatchObject({ kind: 'done', output: null })
    expect(await read(BY_ID, { id: 'r-1' }, one)).toMatchObject({ kind: 'done', output: { id: 'r-1' } })
    expect(await read(table({}), {}, one)).toMatchObject({ kind: 'refused', code: 'several_rows' })
  })

  test('a condition without a value never gives every row', async () => {
    for (const input of [{}, { id: null }, { id: '' }, { id: { $ne: null } }, { id: ['r-1'] }, { id: [] }] as JsonObject[]) expect(codeOf(await read(BY_ID, input))).toBe('refused bad_input')
    const list = { ...BY_ID, where: [{ column: 'order_no', is: 'one_of', value: '${input.ids}' }] }
    for (const input of [{}, { ids: 'r-1' }, { ids: [null] }, { ids: [['r-1']] }, { ids: [{}] }, { ids: Array.from({ length: 501 }, (_, i) => `r-${i}`) }] as JsonObject[]) expect(codeOf(await read(list, input))).toBe('refused bad_input')
  })

  test('names with quotes, points and capital letters are only names', async () => {
    await shop.admin.query(`update shop.orders set "Odd ""name"".x" = 'here' where order_no = 'r-1'`)
    expect(await read(table({ columns: { id: 'Odd "name".x' }, where: [{ column: 'Odd "name".x', is: 'equals', value: 'here' }] }))).toMatchObject({ kind: 'done', output: [{ id: 'here' }] })
    for (const name of ['order_no" from shop.orders --', 'order_no; drop table shop.orders', "order_no' or 1=1", 'ORDER_NO']) expect(codeOf(await read(table({ columns: { id: name } })))).toBe('refused no_column')
    for (const name of ['shop.orders where 1=1', 'shop.orders; select 1', '"shop.orders"', 'shop.Orders', 'orders']) expect({ name, code: codeOf(await read(table({ table: name }))) }).toEqual({ name, code: 'refused no_table' })
    for (const name of ['shop..orders', '.orders', 'a.b.c.d', 'shop."orders']) expect({ name, code: codeOf(await read(table({ table: name }))) }).toEqual({ name, code: 'refused no_table' })
    expect(idsOf(await read(table({ table: '"shop"."orders"' })))).toEqual(['r-1', 'r-2', 'r-3'])
  })
})

describe('a query that a person wrote', () => {
  test('takes its parameters by name, each as often as it stands there', async () => {
    const text = "select order_no as id, ':id' as said from shop.orders where (order_no = :id or buyer_mail = :mail) and :id <> '' -- :nothing\n order by 1;"
    expect(await read(query(text), { id: 'r-3', mail: 'mia@acme.test', other: 'x' }, NATURAL)).toMatchObject({ kind: 'done', output: [{ id: 'r-1', said: ':id' }, { id: 'r-2', said: ':id' }, { id: 'r-3', said: ':id' }] })
    expect(idsOf(await read(query('select order_no as id from shop.orders where order_no = any(:ids) order by 1'), { ids: ['r-1', 'r-2'] }))).toEqual(['r-1', 'r-2'])
    expect(idsOf(await read(query('select order_no as id from shop.orders where :country::text is null or country = :country order by 1'), {}))).toEqual(['r-1', 'r-2', 'r-3'])
    // nothing is equal to nothing
    expect(idsOf(await read(query('select order_no as id from shop.orders where order_no = :id'), {}))).toEqual([])
  })

  test('the limit holds for it too, and its order stays', async () => {
    expect(await read(query('select order_no as id from shop.orders order by amount desc', { limit: 2 }))).toMatchObject({ kind: 'done', more: true, output: [{ id: 'r-3' }, { id: 'r-1' }] })
    expect(await read(query('with a as (select n as id from generate_series(1, 100000) n) select id::text from a', { limit: 1000 }))).toMatchObject({ kind: 'done', more: true })
  })

  test('a name without quotes comes in small letters, and finds its field', async () => {
    expect(await read(query("select order_no as orderNo, country as Country from shop.orders where order_no = 'r-1'"), {}, { outputSchema: rows({ orderNo: text, country: text }, ['orderNo']) })).toMatchObject({ kind: 'done', output: [{ orderNo: 'r-1', country: 'DE' }] })
    expect(await read(query('select order_no as number from shop.orders'), {}, { outputSchema: rows({ orderNo: text }, ['orderNo']) })).toMatchObject({ kind: 'refused', code: 'bad_answer', message: expect.stringContaining('"orderNo"') })
    expect(await read(query('select order_no, order_no from shop.orders'), {}, NATURAL)).toMatchObject({ kind: 'refused', code: 'bad_query', message: expect.stringContaining('"order_no"') })
  })

  test('mistakes in it are said without a value', async () => {
    expect(await read(query('select nothing from shop.orders'))).toMatchObject({ kind: 'refused', code: 'no_column', message: expect.stringContaining('"nothing"') })
    expect(await read(query('select a frm shop.orders b c'))).toMatchObject({ kind: 'refused', code: 'bad_query', message: expect.stringContaining('syntax error') })
    expect(await read(query('select 1 as id where :a is null'), { a: 'x' })).toMatchObject({ kind: 'refused', code: 'bad_query', message: expect.stringContaining('::text') })
    const wrong = await read(query('select order_no as id from shop.orders where lines = :lines'), { lines: 'secret-4711' })
    expect(wrong).toMatchObject({ kind: 'refused', code: 'bad_input' })
    expect(JSON.stringify(wrong)).not.toContain('4711')
    const divided = await read(query('select 1 / (lines - lines) as id from shop.orders where order_no = :id'), { id: 'r-1' })
    expect(divided).toMatchObject({ kind: 'refused', code: 'failed', message: expect.stringContaining('22012') })
  })
})

describe('values', () => {
  const values = (list: string, schema: JsonObject | null = null) => read(query(`select ${list}`), {}, { outputSchema: schema === null ? null : rows(schema) })
  const only = async (list: string, schema: JsonObject | null = null): Promise<unknown> => {
    const outcome = await values(list, schema)
    return outcome.kind === 'done' ? { ...(outcome.output as JsonObject[])[0], ...(outcome.notes.length > 0 && { notes: outcome.notes }) } : `${codeOf(outcome)}: ${outcome.message}`
  }

  test('exact numbers are texts with every digit', async () => {
    expect(await only("123456789012345678901234567890.12::numeric as a, 0.1::numeric + 0.2 as b, 9007199254740993::int8 as c, 5::int8 as d, 1.5000000000::numeric as e, (-0.000001)::numeric as f")).toEqual({
      a: '123456789012345678901234567890.12', b: '0.3', c: '9007199254740993', d: 5, e: '1.500000', f: '-0.000001',
    })
    expect(await only('0.1::float8 as a, 1e20::float8 as b, 1e-7::float8 as c, 3::float4 as d')).toEqual({ a: '0.1', b: '100000000000000000000', c: '0.0000001', d: '3' })
  })

  test('a value takes the form that the output names, and never another value', async () => {
    expect(await only('5::int as a, 5.00::numeric as b, 7::int as c, 4711::int8 as d', { a: amount, b: { type: 'integer' }, c: text, d: text })).toEqual({ a: '5', b: 5, c: '7', d: '4711' })
    for (const [value, schema] of [['5.5::numeric', { type: 'integer' }], ['9007199254740993::int8', { type: 'integer' }], ["'a'::text", { type: 'integer' }], ['1::int', { type: 'boolean' }], ['123456789012345678901234567890.12::numeric', amount], ["'x'::text", { type: 'string', format: 'date' }]] as Array<[string, JsonObject]>)
      expect({ value, said: await only(`${value} as a`, { a: schema }) }).toEqual({ value, said: expect.stringMatching(/^refused bad_answer: .* at \[0\]\.a: /) })
  })

  test('what JSON cannot hold is left out and said, and an empty value stays one', async () => {
    expect(await only("'NaN'::numeric as a, 'Infinity'::numeric as b, 'NaN'::float8 as c, null::numeric as d, 1 as e", { a: amount, b: amount, c: amount, d: { ...amount, nullable: true }, e: { type: 'integer' } })).toEqual({
      d: null,
      e: 1,
      notes: [expect.stringContaining('"a" is no number'), expect.stringContaining('"b" is no number'), expect.stringContaining('"c" is no number')],
    })
    expect(await only("'infinity'::timestamptz as a, '-infinity'::date as b, '0044-03-15 BC'::date as c, '12000-01-01'::date as d")).toEqual({ a: null, b: null, c: null, d: null, notes: expect.arrayContaining([expect.stringContaining('"d" is no day between the years 1 and 9999')]) })
    // a field that is needed and has nothing is an error, never an empty answer
    expect(await read(query("select 'NaN'::numeric as a"), {}, { outputSchema: rows({ a: amount }, ['a']) })).toMatchObject({ kind: 'refused', code: 'bad_answer', message: expect.stringContaining('is no number') })
  })

  test('times have a zone, and days have none', async () => {
    expect(await only("'2027-03-28 03:30:00.123456+02'::timestamptz as a, '1890-06-01 12:00:00+00:53:28'::timestamptz as b, '0001-01-01 00:00:00+00'::timestamptz as c, '1899-12-31'::date as d, '14:30'::time as e")).toEqual({
      a: '2027-03-28T01:30:00.123456Z', b: '1890-06-01T11:06:32Z', c: '0001-01-01T00:00:00Z', d: '1899-12-31', e: '14:30:00',
    })
    expect(await only("'2027-07-01 12:00:00'::timestamp as a")).toEqual({ a: '2027-07-01T12:00:00Z', notes: [expect.stringContaining('taken as UTC')] })
    // a day that is kept with midnight stays this day, and no zone is asked for
    expect(await only("'2027-07-01 00:00:00'::timestamp as a", { a: { type: 'string', format: 'date' } })).toEqual({ a: '2027-07-01' })
  })

  test('times without a zone are taken in the zone of the connection', async () => {
    shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: SECRET }
    const local = (at: string) => read(query(`select '${at}'::timestamp as a`), {}, { outputSchema: null, connection: 'berlin' })
    expect(await local('2027-07-01 12:00:00')).toMatchObject({ output: [{ a: '2027-07-01T10:00:00Z' }], notes: [] })
    expect(await local('2027-01-01 12:00:00.5')).toMatchObject({ output: [{ a: '2027-01-01T11:00:00.5Z' }], notes: [] })
    expect(await local('1880-01-01 12:00:00')).toMatchObject({ output: [{ a: '1880-01-01T11:06:32Z' }], notes: [] })
    // the night when 02:30 comes twice, and the one when it does not come
    expect(await local('2027-10-31 02:30:00')).toMatchObject({ output: [{ a: '2027-10-31T00:30:00Z' }], notes: [expect.stringContaining('the clock changes')] })
    expect(await local('2027-03-28 02:30:00')).toMatchObject({ output: [{ a: '2027-03-28T01:30:00Z' }], notes: [expect.stringContaining('the clock changes')] })
  })

  test('a time in a question is the same moment as the time in the answer', async () => {
    await shop.admin.query("update shop.orders set shipped_at = '2027-07-01 12:00:00', placed_at = '2027-07-01 12:00:00+02', due = '2027-07-01' where order_no = 'r-1'")
    const find = (column: string, is: string, value?: Json) => read({ table: 'shop.orders', columns: { id: 'order_no', at: column }, where: [{ column, is, ...(value !== undefined && { value }) }], limit: 5 }, {}, { outputSchema: null, connection: 'berlin' })
    for (const column of ['shipped_at', 'placed_at']) {
      expect(await find(column, 'is_not_empty')).toMatchObject({ output: [{ at: '2027-07-01T10:00:00Z' }] })
      for (const value of ['2027-07-01T10:00:00Z', '2027-07-01T15:30:00+05:30', '2027-07-01T12:00:00']) expect({ column, value, found: idsOf(await find(column, 'equals', value)) }).toEqual({ column, value, found: ['r-1'] })
      expect(idsOf(await find(column, 'one_of', ['2027-07-01T10:00:00Z', '2027-01-01T10:00:00Z']))).toEqual(['r-1'])
      expect(idsOf(await find(column, 'less', '2027-07-01T10:00:00Z'))).toEqual([])
      expect(idsOf(await find(column, 'less', '2027-07-01T10:00:00.001Z'))).toEqual(['r-1'])
      // a day begins at midnight in Berlin
      expect(idsOf(await find(column, 'at_least', '2027-07-01'))).toEqual(['r-1'])
      expect(idsOf(await find(column, 'less', '2027-07-01'))).toEqual([])
      expect(codeOf(await find(column, 'less', '2027-02-30'))).toBe('refused bad_input')
    }
    expect(idsOf(await find('due', 'equals', '2027-07-01'))).toEqual(['r-1'])
    expect(await find('due', 'less', '2027-07-01T10:00:00Z')).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('holds days') })
    // a text that only looks like a time stays what it is
    expect(idsOf(await find('order_no', 'equals', '2027-07-01T10:00:00Z'))).toEqual([])
  })

  test('lists, JSON, files and padded texts', async () => {
    expect(await only(`array['a', null, 'NULL', '', 'b"c', 'd\\e', 'f,g', '{h}'] as a, array[1.10, 2]::numeric[] as b, array[[1, 2], [3, 4]] as c, '{}'::text[] as d, '[0:1]={5,6}'::int[] as e, array[true, false] as f`)).toEqual({
      a: ['a', null, 'NULL', '', 'b"c', 'd\\e', 'f,g', '{h}'], b: ['1.10', '2'], c: [[1, 2], [3, 4]], d: [], e: [5, 6], f: [true, false],
    })
    expect(await only(`'{"price": 12.30, "big": 12345678901234567890.123, "count": 3, "list": [1e2, "x"], "__proto__": 1}'::json as a`)).toEqual({ a: JSON.parse('{"price": "12.30", "big": "12345678901234567890.123", "count": 3, "list": ["100", "x"], "__proto__": 1}') as JsonObject })
    expect(await only("'\\x0102'::bytea as a, 1 as b")).toEqual({ a: null, b: 1, notes: [expect.stringContaining('"a" holds files')] })
    expect(await only("'DE'::char(5) as a, 'x '::text as b, '7c9e6679-7425-40de-944b-e07fc1f90ae7'::uuid as c, interval '1 day 2 hours' as d")).toEqual({ a: 'DE', b: 'x ', c: '7c9e6679-7425-40de-944b-e07fc1f90ae7', d: 'P1DT2H' })
    expect(await only("'退款 استرداد 🧾 é' as a")).toEqual({ a: '退款 استرداد 🧾 é' })
  })

  test('an answer that is too large is refused, and the next read works', async () => {
    expect(await read(query("select repeat('x', 100000) as a from generate_series(1, 1000)", { limit: 1000 }), {}, NATURAL)).toMatchObject({ kind: 'refused', code: 'too_large' })
    expect(await read(BY_ID, { id: 'r-1' })).toMatchObject({ kind: 'done' })
  })

  test('whole files in the rows: with the first that is too much the line ends, and they do not fill the memory', async () => {
    const before = process.memoryUsage.rss()
    let most = before
    const look = setInterval(() => (most = Math.max(most, process.memoryUsage.rss())), 10)
    const files = (count: number, size: number) => read(query(`select repeat('x', ${size}) as a from generate_series(1, ${count})`, { limit: 100 }), {}, NATURAL)
    // the whole batch of rows lay in the memory before one of them was counted, which took 500 MB here
    expect(await files(20, 20_000_000)).toMatchObject({ kind: 'refused', code: 'too_large', message: expect.stringContaining('more than 4 MB') })
    // and one value is never taken, when its length alone says that it is too much
    expect(await files(1, 200_000_000)).toMatchObject({ kind: 'refused', code: 'too_large', message: expect.stringContaining('more than 64 MB') })
    clearInterval(look)
    expect((most - before) / 1024 / 1024).toBeLessThan(250)
    expect(await files(5, 200_000)).toMatchObject({ kind: 'done' })
  }, 60_000)
})

describe('nothing can change the query or the data', () => {
  test('more than 30 attacks through a value: the database gets the same text each time, and finds exactly this value', async () => {
    const proxy = await startProxy({ host: shop.settings.host, port: shop.settings.port! }, Buffer.from('declare nexgile_read'))
    shop.connections.watched = { settings: { ...shop.settings, host: '127.0.0.1', port: proxy.port }, password: SECRET }
    try {
      const statements = () => [...proxy.taken().toString('utf8').matchAll(/declare nexgile_read[^\0]*/g)].map(([all]) => all)
      const inQuery = query('select order_no as id from shop.orders where order_no = :id')
      expect(ATTACKS.length).toBeGreaterThan(30)
      const before = (await shop.admin.query('select count(*) from shop.orders')).rows[0]
      for (const operation of [BY_ID, inQuery]) {
        await read(operation, { id: 'plain' }, { connection: 'watched' })
        const [usual] = statements()
        for (const id of ATTACKS) {
          expect({ id, found: idsOf(await read(operation, { id }, { connection: 'watched' })) }).toEqual({ id, found: [] })
          expect({ id, sent: statements() }).toEqual({ id, sent: [usual!] })
        }
      }
      expect((await shop.admin.query('select count(*) from shop.orders')).rows[0]).toEqual(before)
      // a record that is really called like this is found, and nothing beside it
      for (const id of ATTACKS) await shop.admin.query('insert into shop.orders (order_no, buyer_mail) values ($1, $2)', [id, 'attack'])
      for (const id of ATTACKS) expect(idsOf(await read(BY_ID, { id }))).toEqual([id])
    } finally {
      await shop.admin.query(`delete from shop.orders where buyer_mail = 'attack'`)
      await proxy.close()
    }
  })

  test('values that are no value at all are refused before they leave', async () => {
    for (const id of ['r-1\0', 'x'.repeat(10_001), '\ud800', Number.NaN, Infinity, { a: 1 }, [['a']]] as unknown[]) expect(codeOf(await read(BY_ID, { id } as JsonObject))).toBe('refused bad_input')
    expect(codeOf(await read(BY_ID, { id: 'x'.repeat(10_000) }))).toBe('done')
  })

  test('an insert fails in the database, in every form that a query can give it', async () => {
    const writer = `${shop.reader}_w`
    await shop.admin.query(`create role ${writer} login password '${SECRET}'; grant usage on schema shop to ${writer}; grant all on all tables in schema shop to ${writer}; grant all on all sequences in schema shop to ${writer}`)
    try {
      shop.connections.writer = { settings: { ...shop.settings, user: writer }, password: SECRET }
      for (const connection of ['warehouse', 'writer']) {
        const code = async (text: string) => codeOf(await read(query(text), {}, { outputSchema: null, connection }))
        // PostgreSQL itself: a cursor is for a query, and the transaction is read-only
        expect(await code("with a as (insert into shop.log (text) values ('x') returning id) select id from a")).toMatch(/^refused (bad_query|no_access)$/)
        expect(await code('select shop.write_log() as id')).toBe('refused read_only')
        expect(await code("select nextval('shop.log_id_seq') as id")).toMatch(/^refused (read_only|no_access)$/)
        expect(await code("select set_config('transaction_read_only', 'off', true) as id")).not.toBe('done')
        expect(await code('select id into shop.copy from shop.log')).toBe('refused bad_query')
        expect(await code('select id from shop.log for update')).toMatch(/^refused (read_only|no_access|bad_query)$/)
      }
      // and our own code sends no second statement and nothing that is no query
      for (const text of ["insert into shop.log (text) values ('x')", 'select 1; delete from shop.log']) await expect(read(query(text))).rejects.toThrow('no read of a database')
      expect((await shop.admin.query('select count(*)::int as n from shop.log')).rows).toEqual([{ n: 0 }])
    } finally {
      await shop.admin.query(`drop owned by ${writer}; drop role ${writer}`)
    }
  })

  test('the database takes one statement and no second one behind it, whatever our own check of a query says', async () => {
    const settings = SqlSettingsSchema.parse(shop.settings)
    const session = await systemOf(settings).open(settings, { password: SECRET }, AbortSignal.timeout(5_000), AROUND)
    try {
      for (const text of ['select 1 as id; delete from shop.log', 'select 1 as id; commit; select 2']) {
        const question = { kind: 'query' as const, parts: [text], values: new Map() }
        await expect(session.read({ question, person: null, limit: 1, timeoutMs: 1_000 }, AbortSignal.timeout(5_000))).rejects.toMatchObject({ kind: 'refused', code: 'bad_query', message: expect.stringContaining('multiple commands') })
      }
    } finally {
      session.destroy()
    }
  })

  test('a write is refused without a word to the database', async () => {
    expect(await shop.connector.write(callOf(BY_ID, { id: 'r-1' }))).toMatchObject({ kind: 'refused', code: 'read_only' })
  })
})

describe('time', () => {
  /** What the database does for this account at the moment. */
  const working = async () => (await shop.admin.query<{ n: number }>(`select count(*)::int as n from pg_stat_activity where usename = $1 and state <> 'idle' and wait_event = 'PgSleep'`, [shop.reader])).rows[0]!.n
  const until = async (count: number) => {
    for (const end = Date.now() + 3_000; (await working()) !== count; ) {
      if (Date.now() > end) throw new Error(`the database does not work on ${count} reads`)
      await Bun.sleep(20)
    }
  }

  test('a slow query ends after 5 seconds, in the database too', async () => {
    const begin = Date.now()
    const outcome = read(query("select 'slow-1' as id, pg_sleep(30)::text as slept"), {}, { timeoutMs: 60_000 })
    await until(1)
    expect(codeOf(await outcome)).toBe('not_known timeout')
    const took = Date.now() - begin
    expect(took).toBeGreaterThan(4_900)
    expect(took).toBeLessThan(7_000)
    expect(await working()).toBe(0)
  }, 15_000)

  test('a shorter time of the call, and a cancel, end it in the database too', async () => {
    expect(codeOf(await read(query("select 'slow-2' as id, pg_sleep(30)::text as slept"), {}, { timeoutMs: 300 }))).toBe('not_known timeout')
    await until(0)
    const controller = new AbortController()
    const outcome = shop.connector.read(callOf(query("select 'slow-3' as id, pg_sleep(30)::text as slept")), controller.signal)
    await until(1)
    controller.abort()
    expect(codeOf(await outcome)).toBe('not_known canceled')
    await until(0)
    expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
  })

  test('more reads than connections wait, and one that waits too long was not sent', async () => {
    shop.connections.narrow = { settings: { ...shop.settings, at_once: 1 }, password: SECRET }
    const slow = read(query("select '1' as id, pg_sleep(0.6)::text as slept"), {}, { connection: 'narrow' })
    await Bun.sleep(100)
    expect(codeOf(await read(BY_ID, { id: 'r-1' }, { connection: 'narrow', timeoutMs: 100 }))).toBe('not_sent too_many_calls')
    const waits = read(BY_ID, { id: 'r-1' }, { connection: 'narrow' })
    expect(codeOf(await slow)).toBe('done')
    expect(codeOf(await waits)).toBe('done')
  })
})

describe('in the name of a person', () => {
  const tickets: JsonObject = { table: 'shop.tickets', columns: { id: 'id', owner: 'owner' }, person: 'row_rules', order: [{ column: 'id', direction: 'up' }], limit: 100 }
  const TICKETS = { outputSchema: rows({ id: { type: 'integer' }, owner: text }) }
  const ownersOf = (outcome: ToolOutcome) => (outcome.kind === 'done' ? [...new Set((outcome.output as Array<{ owner: string }>).map(({ owner }) => owner))] : codeOf(outcome))
  const mia = 'mia@acme.test'
  const ben = 'ben@acme.test'

  test('two persons get different rows for the same read, by the rules of the database', async () => {
    const [ofMia, ofBen] = [await read(tickets, {}, { ...TICKETS, forPerson: mia }), await read(tickets, {}, { ...TICKETS, forPerson: ben })]
    expect([ownersOf(ofMia), ownersOf(ofBen)]).toEqual([[mia], [ben]])
    expect([ofMia, ofBen].map((outcome) => (outcome.kind === 'done' ? (outcome.output as unknown[]).length : 0))).toEqual([20, 20])
    expect(ownersOf(await read({ ...tickets, table: 'shop.ticket_view' }, {}, { ...TICKETS, forPerson: ben }))).toEqual([ben])
    expect(ownersOf(await read({ query: 'select id, owner from shop.tickets', person: 'row_rules', limit: 100 }, {}, { ...TICKETS, forPerson: mia }))).toEqual([mia])
  })

  test('rules that the package counts on have to be there for each way to the rows', async () => {
    const of = async (operation: JsonObject) => {
      const outcomes = [mia, ben].map((forPerson) => read({ limit: 100, ...operation, person: 'row_rules' }, {}, { ...TICKETS, forPerson }))
      return (await Promise.all(outcomes)).map(ownersOf)
    }
    const table = (name: string) => of({ table: `shop.${name}`, columns: { id: 'id', owner: 'owner' } })
    const each = [[mia], [ben]]
    const none = ['refused no_row_rules', 'refused no_row_rules']
    // without this check, each of these views gives the rows of both
    expect(await table('owner_view')).toEqual(none)
    expect(await table('over_owner_view')).toEqual(none)
    expect(await table('kept_view')).toEqual(none)
    expect(await table('open_notes')).toEqual(none)
    expect(await table('own_view')).toEqual(each)
    expect(await table('ticket_view')).toEqual(each)
    expect(await of({ query: 'select id, owner from shop.open_notes' })).toEqual(none)
    expect(await of({ query: 'select id, owner from shop.owner_view' })).toEqual(none)
    expect(await of({ query: "select 1 as id, 'x' as owner" })).toEqual(none)
    expect(await of({ query: "with t as (select * from shop.tickets) select t.id, t.owner from t join shop.countries c on c.code = 'DE'" })).toEqual(each)
    expect(await of({ query: 'select id, owner from shop.ticket_view' })).toEqual(each)
  })

  test('100 reads of two persons at the same time on five connections: nobody sees a row of the other', async () => {
    const people = Array.from({ length: 100 }, (_, index) => (index % 2 === 0 ? mia : ben))
    const outcomes = await Promise.all(people.map((person) => read(tickets, {}, { ...TICKETS, forPerson: person })))
    expect(outcomes.map(ownersOf)).toEqual(people.map((person) => [person]))
  })

  test('the setting of the person is gone when the connection is used again', async () => {
    const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings: { ...shop.settings, at_once: 1 }, password: SECRET }) })
    try {
      const now = () => connector.read(callOf(query("select pg_backend_pid() as pid, coalesce(current_setting('app.person', true), '') as person"), {}, NATURAL))
      const pidAndPerson = (outcome: ToolOutcome) => (outcome.kind === 'done' ? (outcome.output as [{ pid: number; person: string }])[0] : null)
      const before = pidAndPerson(await now())!
      expect(ownersOf(await connector.read(callOf(tickets, {}, { ...TICKETS, forPerson: mia })))).toEqual([mia])
      expect(pidAndPerson(await now())).toEqual({ pid: before.pid, person: '' })
      // also when a query sets it for the whole session, and when a read fails in the middle
      await connector.read(callOf(query("select set_config('app.person', 'ben@acme.test', false) as id")))
      expect(pidAndPerson(await now())).toEqual({ pid: before.pid, person: '' })
      expect(codeOf(await connector.read(callOf({ ...tickets, columns: { id: 'nothing' } }, {}, { ...TICKETS, forPerson: mia })))).toBe('refused no_column')
      expect(pidAndPerson(await now())).toEqual({ pid: before.pid, person: '' })
    } finally {
      connector.close()
    }
  })

  test('a database without such rules needs a column of the person, and the package has to say it', async () => {
    const notes: JsonObject = { table: 'shop.open_notes', columns: { id: 'id', owner: 'owner' }, limit: 10 }
    const of = (more: JsonObject, forPerson: string | null) => read({ ...notes, ...more }, {}, { ...TICKETS, forPerson })
    expect(codeOf(await of({}, mia))).toBe('refused no_person_rule')
    expect(codeOf(await of({ person: 'row_rules' }, mia))).toBe('refused no_row_rules')
    expect(ownersOf(await of({ person: { column: 'owner' } }, mia))).toEqual([mia])
    expect(ownersOf(await of({ person: { column: 'owner' }, where: [{ column: 'owner', is: 'equals', value: ben }] }, mia))).toEqual([])
    expect(codeOf(await of({ person: { column: 'owner' } }, null))).toBe('refused no_person')
    const inQuery: JsonObject = { query: 'select id, owner from shop.open_notes where owner = :for_person', person: 'in_query', limit: 10 }
    expect(ownersOf(await read(inQuery, {}, { ...TICKETS, forPerson: ben }))).toEqual([ben])
    expect(codeOf(await read(inQuery, { for_person: mia }, { ...TICKETS, forPerson: ben }))).toBe('refused bad_input')
    // the agent as itself sees what its account sees
    expect(ownersOf(await of({}, null))).toEqual([mia, ben])
  })
})

describe('a database that is not as it was', () => {
  test('a table that was renamed, and a column that the account may not read', async () => {
    await shop.admin.query('create table shop.old_name (id text); grant select on shop.old_name to public')
    const old: JsonObject = { table: 'shop.old_name', columns: { id: 'id' }, limit: 1 }
    expect(codeOf(await read(old))).toBe('done')
    await shop.admin.query('alter table shop.old_name rename to new_name')
    expect(await read(old)).toMatchObject({ kind: 'refused', code: 'no_table', message: expect.stringContaining('old_name') })
    expect(codeOf(await read({ ...BY_ID, columns: { id: 'salary' } }, { id: 'r-1' }))).toBe('refused no_access')
    expect(codeOf(await read({ ...BY_ID, where: [{ column: 'salary', is: 'more', value: 1 }] }))).toBe('refused no_access')
    expect(codeOf(await read({ table: 'pg_catalog.pg_authid', columns: { id: 'rolpassword' }, limit: 1 }))).toBe('refused no_access')
  })

  test('a copy that is behind: the package says so, and every answer carries it', async () => {
    expect(await read({ ...BY_ID, behind: '10m' }, { id: 'r-1' })).toMatchObject({ kind: 'done', notes: ['The database is a copy, and what stands in it can be 10 minutes old.'] })
    expect(await read(query("select '1' as id", { behind: '1d' }))).toMatchObject({ kind: 'done', notes: [expect.stringContaining('1 day old')] })
  })

  test('the account, the address and the settings', async () => {
    const attempt = async (settings: JsonObject, password = SECRET) => {
      shop.connections.other = { settings: { ...shop.settings, ...settings }, password }
      const outcome = await read(BY_ID, { id: 'r-1' }, { connection: 'other' })
      expect(JSON.stringify(outcome)).not.toContain(SECRET)
      return codeOf(outcome)
    }
    expect(await attempt({ database: 'nothing_here' })).toBe('refused no_login')
    expect(await attempt({ user: 'nobody_here' })).toBe('refused no_login')
    expect(await attempt({ port: 1 })).toBe('not_sent not_reachable')
    expect(await attempt({ host: 'nothing.invalid' })).toBe('not_sent not_reachable')
    expect(await attempt({ host: 'a b' })).toBe('not_sent bad_connection')
    expect(await attempt({ pasword: 'x' })).toBe('not_sent bad_connection')
    expect(await attempt({ tls: 'verify' })).toBe('not_sent not_encrypted')
    expect(codeOf(await read(BY_ID, { id: 'r-1' }, { connection: 'nothing' }))).toBe('not_sent no_connection')
    expect(codeOf(await read(BY_ID, { id: 'r-1' }, { areaId: 'finance' }))).toBe('not_sent no_connection')
    // a changed setting works at the next read
    expect(await attempt({})).toBe('done')
  })

  test('a superuser is refused, and an administrator is told what an account can do', async () => {
    const admin = new URL(process.env.TEST_DATABASE_URL!)
    shop.connections.root = { settings: { ...shop.settings, user: admin.username }, password: admin.password }
    expect(codeOf(await read(BY_ID, { id: 'r-1' }, { connection: 'root' }))).toBe('refused too_many_rights')
    expect(await shop.connector.inspect('sales', 'warehouse')).toMatchObject({ ok: true, report: { version: expect.stringMatching(/^PostgreSQL 1[6-9]/), refusal: null, warnings: [expect.stringContaining('not encrypted')] } })
    await shop.admin.query(`grant insert on shop.log to ${shop.reader}`)
    expect(await shop.connector.inspect('sales', 'warehouse')).toMatchObject({ ok: true, report: { warnings: expect.arrayContaining([expect.stringContaining('shop.log')]) } })
    await shop.admin.query(`revoke insert on shop.log from ${shop.reader}`)
    expect(await shop.connector.inspect('sales', 'nothing')).toMatchObject({ ok: false, code: 'no_connection' })
  })

  test('a connection that the server closed is not used again', async () => {
    expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
    await shop.admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where usename = $1`, [shop.reader])
    expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
  })
})

test('a line that somebody else opens is used, and what they say when there is none is said', async () => {
  const settings = SqlSettingsSchema.parse(shop.settings)
  await expectOwnLine(settings, { password: SECRET }, { host: settings.host!, port: settings.port! })
})

test('no list is read once for each row of another one: that took 100 seconds in place of 0.1, and holds only for such a question', async () => {
  const loops = (session: Session, more: object) => session.read({ question: { ...queryOf("select current_setting('enable_nestloop') as loops"), ...more }, person: null, limit: 5, timeoutMs: 5_000 }, AbortSignal.timeout(5_000))
  await withSession(SqlSettingsSchema.parse(shop.settings), { password: SECRET }, {}, async (session) => {
    expect((await loops(session, { isInLists: true })).rows).toEqual([['off']])
    expect((await loops(session, {})).rows).toEqual([['on']])
  })
})

test('how much a query would read is said before it runs, and nothing is read for it', async () => {
  await shop.admin.query(`create table shop.big as select n, repeat('x', 1000) as filler from generate_series(1, 20000) n; create index on shop.big (n); analyze shop.big;
    create view shop.big_view as select n from shop.big; create table shop.nothing (n int); grant select on shop.big, shop.big_view, shop.nothing to ${shop.reader}`)
  const settings = SqlSettingsSchema.parse(shop.settings)
  await withSession(settings, { password: SECRET }, {}, async (session) => {
    const { rows: [size] } = await shop.admin.query<{ bytes: string }>("select pg_relation_size('shop.big') as bytes")
    const whole = Number(size!.bytes)
    expect(await estimateOf(session, 'select count(*) from shop.big')).toBe(whole)
    expect(await estimateOf(session, 'select count(filler) from shop.big_view v join shop.big b on b.n = v.n')).toBeGreaterThanOrEqual(whole)
    expect(await estimateOf(session, 'select filler from shop.big where n = 7')).toBeLessThan(100_000)
    // this one fails as soon as it runs
    expect(await estimateOf(session, 'select 1 / (n - n) from shop.big')).toBe(whole)
    // two columns with one name, and one without: a parser has read it
    expect(await estimateOf(session, 'select n, n, 1 from shop.nothing')).toBe(0)
    expect(await estimateOf(session, 'select 1 as one')).toBe(0)
    expect(await estimateOf(session, 'select nn from shop.big')).toBe('refused no_column')
    expect(await estimateOf(session, 'select 1 from shop.bigger')).toBe('refused no_table')
    expect(await estimateOf(session, 'select salary from shop.orders')).toBe('refused no_access')
    expect(await estimateOf(session, 'selec 1')).toBe('refused bad_query')
    // after each of them the connection is as it was
    expect(session.usable).toBe(true)
  })
})

test('an output that is no schema, and an operation of another connector, are mistakes of our code', async () => {
  await expect(read(BY_ID, { id: 'a' }, { outputSchema: { type: 'number' } })).rejects.toThrow(TypeError)
  await expect(read({ method: 'GET', path: '/a' })).rejects.toThrow(TypeError)
  expect(ROWS).toBeDefined()
})
