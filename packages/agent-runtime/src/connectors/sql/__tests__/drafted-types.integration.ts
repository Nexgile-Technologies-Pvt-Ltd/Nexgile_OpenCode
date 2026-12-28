/**
 * Each type of a column on a real PostgreSQL: the business map is drafted from the table, and an agent reads the table with exactly the
 * shape that the draft gives. One value that does not fit would refuse the whole read (#1546).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { shapeOf } from '@nexgile/agent-ontology/from-sql'
import type { Json, JsonObject } from '../../../contracts/index.ts'
import type { OpenedDatabase } from '../../../sql-reader/index.ts'
import { startProxy } from '../../../testing/proxy.ts'
import { openDatabase } from '../catalogue.ts'
import { expectFoundAgain, type TableOfAType } from './found-again.ts'
import { expectToldBefore, TEXTS } from './told-before.ts'
import { SECRET, callOf, openShop, rows, type Shop } from './world.ts'

let shop: Shop
let opened: OpenedDatabase
let tables = 0
beforeAll(async () => {
  shop = await openShop()
  await shop.admin.query(`
    create extension if not exists citext; create type shop.mood as enum ('ok', 'very bad', 'a,b "c"'); create domain shop.amount as numeric(10, 2) check (value >= 0);
    create domain shop.code as citext; create domain shop.short_code as shop.code; create domain shop.codes as text[]; create domain shop.feeling as shop.mood; create domain shop.flag as boolean;
    create domain shop.clock as timestamp; create domain shop.opened as shop.clock;`)
  const url = new URL(process.env.TEST_DATABASE_URL!)
  url.pathname = `/${shop.settings.database}`
  opened = openDatabase({ url: url.href, name: 'types' })!
})
afterAll(async () => {
  await opened?.close()
  await shop?.close()
})

/** A table with the columns `id`, from 0 on, and `v`. */
const makeTable = async (table: string, { type, values }: TableOfAType): Promise<void> => {
  await shop.admin.query(`create table ${table} (id int primary key, v ${type}); grant select on ${table} to ${shop.reader}`)
  for (const [id, value] of values.entries()) await shop.admin.query(`insert into ${table} select ${id}, cast($1::text as ${type})`, [value])
}

/** The shape of the draft, and the value and the notes of the read for each written value. */
async function drafted(type: string, written: string[], check = ''): Promise<{ shape: JsonObject | null; read: Json[]; notes: string[] }> {
  const name = `types_${++tables}`
  await shop.admin.query(`create table shop.${name} (id int primary key, v ${type} ${check}); grant select on shop.${name} to ${shop.reader}`)
  for (const [index, value] of written.entries()) await shop.admin.query(`insert into shop.${name} values ($1, $2)`, [index, value])
  const { tables: [table] } = await opened.reader.describe([{ schema: 'shop', name }])
  const shape = shapeOf(table!.columns.find((column) => column.name === 'v')!) as JsonObject | null
  const operation = { table: `shop.${name}`, columns: { id: 'id', v: 'v' }, order: [{ column: 'id', direction: 'up' }], limit: 100 }
  const outcome = await shop.connector.read(callOf(operation, {}, { outputSchema: shape === null ? null : rows({ id: { type: 'integer' }, v: shape }) }))
  if (outcome.kind !== 'done') throw new Error(`${type}: ${outcome.code}: ${outcome.message}`)
  return { shape, read: (outcome.output as JsonObject[]).map(({ v }) => v ?? null), notes: outcome.notes }
}

const text = { type: 'string', nullable: true }
const amount = { type: 'string', format: 'decimal', nullable: true }
const whole = { type: 'integer', nullable: true }
const list = (items: JsonObject): JsonObject => ({ type: 'array', items: { ...items, nullable: undefined as never }, nullable: true })

/** `written` as an administrator writes it, and `read` as the agent gets it. */
const TYPES: Array<[type: string, shape: JsonObject | null, values: Record<string, Json>]> = [
  ['smallint', whole, { '32767': 32767 }],
  ['bigint', whole, { '-5': -5, '9007199254740991': 9007199254740991 }],
  ['numeric', amount, { '1.50': '1.50', '-0.000001': '-0.000001', '3.10000000000': '3.100000' }],
  ['numeric(10,2)', amount, { '1.5': '1.50' }],
  ['numeric(12,0)', whole, { '7': 7 }],
  ['numeric(5,-2)', whole, { '12345': 12300 }],
  ['numeric(10,6)', amount, { '48.137107': '48.137107' }],
  ['money', amount, { '1234567.5': '1234567.50', '-3': '-3.00', '0': '0.00' }],
  ['boolean', { type: 'boolean', nullable: true }, { t: true, f: false }],
  ['char(5)', { ...text, maxLength: 5 }, { ab: 'ab', ' a': ' a' }],
  ['varchar(5)', { ...text, maxLength: 5 }, { 'ab ': 'ab ' }],
  ['citext', text, { Ab: 'Ab' }],
  ['date', { ...text, format: 'date' }, { '2027-03-31': '2027-03-31' }],
  ['time', { ...text, format: 'time' }, { '14:00': '14:00:00', '14:00:00.5': '14:00:00.5' }],
  ['timetz', text, { '14:00+02': '14:00:00+02' }],
  ['timestamptz', { ...text, format: 'date-time' }, { '2027-03-31 14:00+02': '2027-03-31T12:00:00Z' }],
  ['uuid', text, { '7c9e6679-7425-40de-944b-e07fc1f90ae7': '7c9e6679-7425-40de-944b-e07fc1f90ae7' }],
  ['json', text, { '{"a":  1.10}': '{"a":  1.10}', '[]': '[]', '"x \\"y\\""': 'x "y"', '12345678901234567890': '12345678901234567890', true: 'true', null: null }],
  ['jsonb', text, { '{"b": {"c": [1, 2.50]}, "a": null}': '{"a": null, "b": {"c": [1, 2.50]}}' }],
  ['shop.mood', { ...text, enum: ['ok', 'very bad', 'a,b "c"'] }, { 'very bad': 'very bad' }],
  ['shop.feeling', { ...text, enum: ['ok', 'very bad', 'a,b "c"'] }, { ok: 'ok' }],
  ['shop.amount', amount, { '12.5': '12.50' }],
  ['shop.short_code', text, { Ab: 'Ab' }],
  ['text[]', list(text), { '{a,"b c"}': ['a', 'b c'], '{}': [] }],
  ['int[]', list(whole), { '[0:1]={1,2}': [1, 2] }],
  ['float8[]', list(amount), { '{1.5,2}': ['1.5', '2'] }],
  ['money[]', list(amount), { '{1.5,"1,234.50"}': ['1.50', '1234.50'] }],
  ['char(3)[]', list(text), { '{a,"b c"}': ['a', 'b c'] }],
  ['jsonb[]', list(text), { '{"{\\"a\\": 1}","[]"}': ['{"a": 1}', '[]'] }],
  ['timetz[]', list(text), { '{14:00+02}': ['14:00:00+02'] }],
  ['timestamptz[]', list({ ...text, format: 'date-time' }), { '{2027-01-01 10:00+01}': ['2027-01-01T09:00:00Z'] }],
  ['name[]', list(text), { '{a}': ['a'] }],
  // types that somebody made have another number in each database
  ['citext[]', list(text), { '{Ab,"NULL"}': ['Ab', 'NULL'] }],
  ['shop.mood[]', list({ ...text, enum: ['ok', 'very bad', 'a,b "c"'] }), { '{ok,"a,b \\"c\\""}': ['ok', 'a,b "c"'], '{}': [] }],
  ['shop.feeling[]', list({ ...text, enum: ['ok', 'very bad', 'a,b "c"'] }), { '{ok}': ['ok'] }],
  ['shop.amount[]', list(amount), { '{12.5}': ['12.50'] }],
  ['shop.flag[]', list({ type: 'boolean' }), { '{t,f}': [true, false] }],
  ['shop.codes', list(text), { '{a,b}': ['a', 'b'] }],
  // no shape: the draft leaves the column out and says so
  ['bytea', null, {}],
  ['point', null, { '(1,2)': '(1,2)' }],
]

describe('a table of a type, drafted and then read with the shape of the draft', () => {
  test.each(TYPES)('%s', async (type, shape, values) => {
    const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value))
    const result = await drafted(type, Object.keys(values))
    expect(plain(result.shape)).toEqual(plain(shape))
    const wanted = Object.values(values)
    expect(result).toMatchObject({ read: wanted, notes: [] })
  })

  test('a measured number is rounded to the digits of an amount, and the answer says it', async () => {
    const { shape, read, notes } = await drafted('float8', ['0.30000000000000004', '3.3333333333333335', '-0.0000001', '12.5', '19.99'])
    expect(shape).toEqual(amount)
    expect(read).toEqual(['0.3', '3.333333', '0', '12.5', '19.99'])
    expect(notes).toEqual(['In 3 rows "v" has more digits behind the point than an amount can have. The database does not keep it exactly, and it is rounded to six.'])
    expect(await drafted('real[]', ['{1.1,3.3333333}'])).toMatchObject({ read: [['1.1', '3.333333']], notes: [expect.stringContaining('In one row "v"')] })
  })

  test('an exact number with more digits is a text with each of them, and is never rounded', async () => {
    expect(await drafted('numeric(10,7)', ['48.1371079', '-0.0000001'])).toEqual({ shape: { ...text, description: 'A number with up to 7 digits behind the point.' }, read: ['48.1371079', '-0.0000001'], notes: [] })
    // nobody knows it before when the column has no limit. The message says what helps
    await expect(drafted('numeric', ['1', '3.3333333333'])).rejects.toThrow('at [1].v: This number has more digits than an amount can have, which are at most 18 before the point and 6 behind it. Round it in a query, or leave "format: decimal" out')
    await expect(drafted('bigint', ['9007199254740993'])).rejects.toThrow('at [0].v: This whole number has more digits than JSON can hold. Make the field a text')
  })

  test('the values of a check are choices, and only when the rows cannot hold another one', async () => {
    await shop.admin.query(`create collation shop.any_letters (provider = icu, locale = 'und-u-ks-level2', deterministic = false)`)
    const open = { ...text, enum: ['open', 'paid'] }
    const checks: Array<[type: string, check: string, shape: JsonObject, written: string[], read?: Json[]]> = [
      ['text', "v in ('open', 'paid')", open, ['open', 'paid']],
      ['varchar(9)', "v is null or v in ('open', 'paid')", open, ['paid']],
      ['varchar(9)', "v in ('open', 'paid') and v is not null", open, ['paid']],
      ['char(9)', "v = 'open  ' or v = 'paid'", open, ['open'], ['open']],
      ['int', 'v in (1, -2)', { ...whole, enum: [1, -2] }, ['1', '-2'], [1, -2]],
      ['int', 'v::text in (\'1\', \'2\')', { ...whole, enum: [1, 2] }, ['1'], [1]],
      // the check compares something that is made of the column
      ['text', "lower(v) in ('open', 'paid')", text, ['open', 'PAID']],
      ['text', "lower(v) = 'open' or lower(v) = 'paid'", text, ['open', 'PAID']],
      ['text', "trim(v) = 'open'", text, [' open ']],
      ['text', 'v::numeric in (1, 2)', text, ['1.0', '2']],
      ['varchar(9)', "v::char(1) in ('o', 'p')", { ...text, maxLength: 9 }, ['open']],
      ['int', 'abs(v) in (1, 2)', whole, ['-1'], [-1]],
      // and here it names what may not be there
      ['text', "not (v in ('open', 'paid'))", text, ['sent']],
      ['int', 'not v = 1', whole, ['2'], [2]],
      // for the database "OPEN" is "open"
      ['citext', "v in ('open', 'paid')", text, ['OPEN']],
      ['text collate shop.any_letters', "v in ('open', 'paid')", text, ['OPEN']],
    ]
    for (const [type, check, shape, written, read = written] of checks) {
      const result = await drafted(type, written, `check (${check})`)
      expect({ type, check, shape: JSON.parse(JSON.stringify(result.shape)) as Json, read: result.read }).toEqual({ type, check, shape, read })
    }
  })

  test('a column that has to be filled for new rows only, as PostgreSQL has it from version 18 on, can be empty', async () => {
    const name = `types_${++tables}`
    await shop.admin.query(`create table shop.${name} (id int primary key, v text); insert into shop.${name} values (1, null); grant select on shop.${name} to ${shop.reader}`)
    const { rows: [server] } = await shop.admin.query<{ version: number }>("select current_setting('server_version_num')::int as version")
    const onlyNew = shop.admin.query(`alter table shop.${name} add constraint ${name}_filled not null v not valid`)
    if (server!.version < 180_000) return await expect(onlyNew).rejects.toThrow('syntax error')
    await onlyNew
    const { tables: [table] } = await opened.reader.describe([{ schema: 'shop', name }])
    expect(table!.columns.map(({ nullable }) => nullable)).toEqual([false, true])
  })

  test('what a read gave is found again in every way to compare', async () => {
    shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: SECRET }
    const types = {
      timestamp: ['2027-07-01T12:00:00', '2027-07-01T12:00:00.003', '2027-07-01T12:00:00.123456', '2027-10-31T02:30:00', '0001-01-02'], 'timestamp(0)': ['2027-07-01T12:00:01'], timestamptz: ['2027-07-01T12:00:00.123456+05:30', '1890-01-01T00:00:00Z'],
      date: ['2027-07-01', '0001-01-01', '9999-12-31'], time: ['14:00:00.123456', '00:00'], timetz: ['14:00:00+02', '14:00:00.5-03:30'], float8: ['0.1', '1e20', '1e-7', '-3.5', '1e300'], real: ['0.1', '1.1', '16777216'], money: ['1234.56', '-0.01'],
      numeric: ['1234567890123456789012345678.0123456789', '1.500000000'], 'numeric(10,2)': ['5'], bigint: ['9007199254740993', '-1'], boolean: ['true', 'false'], uuid: ['7c9e6679-7425-40de-944b-e07fc1f90ae7'], interval: ['1 day 2 hours', '-3 months'], inet: ['10.0.0.1/8'], oid: ['4711'],
      text: ['Größe ', 'a%b_[c]', "it's", '你好 🧾', '\\x', 'a\nb', '{a,b}', 'NULL', '"q"'], 'varchar(50)': ['OPEN'], 'char(9)': ['ab', ' ab'], citext: ['Ab', 'b'], 'shop.mood': ['ok', 'very bad'], 'shop.amount': ['12.5', '3'], 'shop.opened': ['2027-07-01 14:00', '2027-07-01 15:00', '2027-07-01 16:00'],
    }
    await expectFoundAgain(shop.connector, ['warehouse', 'berlin'], types, makeTable)
  })

  test('what a read can never make of a column is told at the first look, for every form of a field', async () => {
    const [day, moment] = ['2027-01-01', '2027-01-01 10:00Z']
    const types = {
      smallint: ['1', '7'], bigint: ['0'], numeric: ['1.5', '0'], 'numeric(12,0)': ['1'], float8: ['1.5', '1'], money: ['1.5'], boolean: ['t', 'f'], text: TEXTS, citext: TEXTS, 'varchar(40)': TEXTS, date: [day], time: ['14:00'], timetz: ['14:00+02'],
      timestamptz: [moment, day], timestamp: [day, moment], uuid: ['7c9e6679-7425-40de-944b-e07fc1f90ae7'], bytea: ['\\x00'], point: ['(1,2)'], interval: ['1 day'], inet: ['192.0.2.4'], 'shop.mood': ['ok'], 'shop.amount': ['1.5', '1'], 'shop.flag': ['t'],
      json: [...TEXTS.map((one) => JSON.stringify(one)), '1', 'true', '{"a": 1}', ...TEXTS.map((one) => JSON.stringify([one])), '[1]', '[true]', '[{"a": 1}]', '[[1]]'],
      'text[]': [...TEXTS.map((one) => `{${one}}`), '{{1,2}}'], 'int[]': ['{1}', '{{1,2},{3,4}}'], 'numeric[]': ['{1.5}', '{1}', '{{1}}'], 'date[]': [`{${day}}`], 'timestamptz[]': [`{${moment}}`], 'timestamp[]': [`{${moment}}`], 'boolean[]': ['{t}'], 'jsonb[]': ['{1}', '{true}', '{"{\\"a\\": 1}"}', '{"[1]"}'], 'bytea[]': ['{"\\\\x00"}'],
    }
    await expectToldBefore(shop.connector, types, ['money', 'timetz', 'uuid', 'bytea', 'point', 'interval', 'inet', 'shop.mood', 'jsonb[]', 'bytea[]'], makeTable)
  }, 30_000)

  test('24:00, a day that is none and a number that is none are left out with a note', async () => {
    expect(await drafted('time', ['08:00', '24:00'])).toMatchObject({ read: ['08:00:00', null], notes: ['In one row "v" is 24:00, the end of a day, which is no time of a clock. It is left out there.'] })
    expect(await drafted('time[]', ['{08:00,24:00}'])).toMatchObject({ read: [null], notes: [expect.stringContaining('24:00')] })
    expect(await drafted('date', ['infinity'])).toMatchObject({ read: [null], notes: [expect.stringContaining('no day')] })
    expect(await drafted('float8', ['NaN'])).toMatchObject({ read: [null], notes: [expect.stringContaining('no number')] })
  })

  test('a connection asks once for the types that somebody made, however often it reads them', async () => {
    const name = `types_${++tables}`
    await shop.admin.query(`create table shop.${name} (a shop.mood[], b citext, c text[]); insert into shop.${name} select '{ok}', 'B', '{c}' from generate_series(1, 450); grant select on shop.${name} to ${shop.reader}`)
    const proxy = await startProxy({ host: shop.settings.host, port: shop.settings.port! }, Buffer.from('recursive item'))
    shop.connections.watched = { settings: { ...shop.settings, host: '127.0.0.1', port: proxy.port }, password: SECRET }
    try {
      for (let time = 0; time < 3; time++) {
        const outcome = await shop.connector.read(callOf({ table: `shop.${name}`, columns: { a: 'a', b: 'b', c: 'c' }, limit: 1000 }, {}, { connection: 'watched', outputSchema: null }))
        expect(outcome).toMatchObject({ kind: 'done' })
        expect(((outcome as { output: Json[] }).output)).toEqual(Array.from({ length: 450 }, () => ({ a: ['ok'], b: 'B', c: ['c'] })))
      }
      expect(proxy.reads()).toBe(1)
    } finally {
      await proxy.close()
    }
  })
})
