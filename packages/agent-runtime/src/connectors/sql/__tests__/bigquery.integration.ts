/** What the connector for databases does on a made-up BigQuery, which refuses what the real one refuses (infra/dev/fake-warehouses/bigquery.ts). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../contracts/index.ts'
import type { FakeBigQuery } from '../../../../../../infra/dev/fake-warehouses/bigquery.ts'
import { createSqlConnector } from '../index.ts'
import { codeOf, idsOf, query, systemTests, textsInJson } from './system-tests.ts'
import { TEXTS } from './told-before.ts'
import { warehouseTests, type AnyWarehouse } from './warehouse-tests.ts'
import { openBigQueryShop, startWarehouse, type WarehouseShop } from './warehouses-world.ts'
import { callOf } from './world.ts'

const day = '2027-01-01'
const moment = '2027-01-01T10:00:00'

let fake: FakeBigQuery
const slow = (name: string) => `select '${name}' as id, sum(a.id * b.id * c.id * d.id * e.id * f.id) as n from ${['a', 'b', 'c', 'd', 'e', 'f'].map((as) => `shop.tickets as ${as}`).join(' cross join ')}`

systemTests(
  {
    system: 'bigquery',
    async start() {
      fake = await startWarehouse.bigquery()
      const address = new URL(fake.url)
      return { server: { host: address.hostname, port: Number(address.port), certificates: null }, openShop: () => openBigQueryShop(fake), stop: () => fake.close() }
    },
    howToRead: /Make an account that can only read: gcloud iam service-accounts create .*roles\/bigquery\.jobUser.*roles\/bigquery\.dataViewer/,
    readsNothing: 'no_access',
    missingIs: 'no_table',
    noDatabaseIs: 'no_table',
    refusesWrite: null,
    nobody: { project: 'nobody-here' },
    elsewhere: { location: 'US' },
    version: /^BigQuery$/,
    longest: 38,
    // the question itself, and not the one that is made on paper only
    marks: '},"query":{"query":"select `',
    textsIn: textsInJson,
    slow,
    working: (shop) => Promise.resolve((shop as WarehouseShop<FakeBigQuery>).fake.questions().filter(({ state, user }) => user === shop.reader && state === 'running').length),
    kill: () => Promise.resolve(fake.signOut()),
    again: {
      datetime: ['2027-07-01T12:00:00.123456', '2027-07-01T12:00:00.123457', '9999-12-30T23:59:59.999999', '1753-01-01T00:00:00'], timestamp: ['2027-07-01T12:00:00.123456+05:30', '2027-07-01T06:30:00.123457+00:00', '1969-12-31T23:59:59.5+00:00'],
      date: ['2027-07-01', '1000-01-01', '9999-12-31', '2028-02-29'], time: ['14:00:00.123456', '00:00:00'], float64: ['0.1', '1e20', '1e-7', '-3.5'],
      'bignumeric(38,10)': ['1234567890123456789012345678.0123456789', '0.1'], 'bignumeric(38,0)': ['9'.repeat(38)], 'numeric(38,9)': ['12345678901234567890123456789.123456789', '-0.000000001'], int64: ['9007199254740993', '-1', '9223372036854775807'], 'numeric(3,1)': ['1.5', '-0.1'], bool: ['true', 'false'],
      string: ['Größe ', 'a%b_[c]', "it's", '你好 🧾', 'ẞ', 'ﬁn', 'a|b', 'a\\b', 'Text', 'two\nlines'], 'string(50)': ['Größe ', 'a"b', 'a`b'], "string collate 'und:ci'": ['Größe', 'OPEN'],
    },
    told: {
      'numeric(1,0)': ['1', '0'], int64: ['0'], 'numeric(10,2)': ['1.5', '1'], 'numeric(12,0)': ['1'], float64: ['1.5', '1'], bool: ['true', 'false'], string: TEXTS, 'string(40)': TEXTS, date: [day], time: ['14:00:00'],
      datetime: [`${day}T00:00:00`, moment], timestamp: [`${day}T00:00:00+00:00`, `${moment}+00:00`], bytes: ['00ff'], json: ['{"a": 1}', '[1]', '"x"'], 'array<int64>': ['[1]'], 'struct<a int64>': ['{"a": 1}'],
    },
    unclear: ['json', 'array<int64>', 'struct<a int64>', 'bytes'],
    literal(type, value) {
      if (type === 'bytes') return `b'${value.replace(/../g, '\\x$&')}'`
      if (type === 'json') return `parse_json('${value}')`
      if (type.startsWith('array')) return value
      if (type.startsWith('struct')) return `struct(${(JSON.parse(value) as { a: number }).a} as a)`
      return `cast('${value.replace(/[\\'\n]/g, (sign) => (sign === '\n' ? '\\n' : `\\${sign}`))}' as ${type.replace(/ collate .*/, '')})`
    },
    alsoFound: () => [],
    changing: () => [
      'delete from shop.log where true', "update shop.log set owner = 'x' where true", "insert into shop.log values (1, 'x')", 'merge into shop.log using shop.tickets on false when matched then delete', 'truncate table shop.log', 'create table shop.made as select 1 as id', 'drop table shop.log',
      "export data options (uri = 'gs://x/*') as select 1 as id", "load data into shop.log from files (uris = ['gs://x'])", 'call shop.do_it()', "execute immediate 'select 1'", 'with x as (select 1 as id) delete from shop.log where true', 'declare n int64', 'from shop.log |> select id', 'from shop.tickets |> aggregate count(*) as id',
      "select * from external_query('c', 'delete from x')", 'select ml.predict(1) as id', "select ai.generate('x') as id",
      `select "it's" as id; delete from shop.log where true`, `select '\\'' as id; delete from shop.log where true -- '`, `select r'\\' as id; delete from shop.log where true -- '`, `select """a"b""" as id; delete from shop.log where true`, 'select 1 as id; select 2 as id', `begin delete from shop.log where true; end`, `select 1 as id # it's\n; delete from shop.log where true`,
    ],
    rights: () => [
      ['plain', 'done', 'grant `roles/bigquery.dataViewer` on table shop.log to "serviceAccount:$user"'],
      ['one_table', 'bigquery.tables.updateData on shop.countries', 'grant `roles/bigquery.metadataViewer` on schema shop to "serviceAccount:$user"', 'grant `roles/bigquery.dataEditor` on table shop.countries to "serviceAccount:$user"'],
      ['whole_set', 'bigquery.tables.updateData on shop.', 'grant `roles/bigquery.dataEditor` on schema shop to "serviceAccount:$user"'],
      ['owner', 'bigquery.tables.updateData on shop.', 'grant `roles/bigquery.dataOwner` on schema shop to "serviceAccount:$user"'],
    ],
  },
  (theShop, read) => {
    warehouseTests(
      {
        notEnforced: ' not enforced',
        labelOf: (label) => label as Record<string, unknown>,
        saysBytes: true,
        isTheQuestion: ({ text }) => !/INFORMATION_SCHEMA|session_user\(\)/.test(text),
        nested: {
          json: { literal: `parse_json('{"a": [1, "x", null], "b": {"c": 1.5}}')`, value: { a: [1, 'x', null], b: { c: '1.5' } } },
          'array<int64>': { literal: '[1, 2]', value: [1, 2] },
          'struct<name string, n numeric, at timestamp>': { literal: `struct('ü "q"' as name, 1.50 as n, timestamp '2027-01-01T10:00:00Z' as at)`, value: { name: 'ü "q"', n: '1.5', at: '2027-01-01T10:00:00Z' } },
        },
        broken: {
          by_zero: { select: 'select id, 1 / (id - 1) as share from shop.clients', message: 'The database cannot read it: a value in it does not fit (invalidQuery).' },
          no_number: { select: 'select id, cast(name as int64) as n from shop.clients', message: 'The database cannot read it: a value in it does not fit (invalidQuery).' },
        },
        slow,
        askPath: 'POST /bigquery/v2/projects/acme-world/jobs?',
        lookPath: 'GET /bigquery/v2/projects/acme-world/queries/',
        pagePath: 'pageToken=',
        callsUntilAsked: 5,
        faults: ['too_many', 'unavailable', 'broken', 'token_over', 'lost_answer', 'lost_page'],
        tooMuch: { who: 'drafts', right: 'grant `roles/bigquery.dataEditor` on schema shop to "serviceAccount:$user"', says: /bigquery\.tables\.updateData on shop\./ },
      },
      theShop as () => AnyWarehouse,
      read,
    )
  },
)

describe('what only BigQuery has', () => {
  let own: FakeBigQuery
  let shop: WarehouseShop<FakeBigQuery>
  const ORDERS: JsonObject = { table: 'shop.orders', columns: { id: 'order_no' }, order: [{ column: 'order_no', direction: 'up' }], limit: 10 }
  const ALL = ['r-1', 'r-2', 'r-3']
  const read = (connection: string, operation = ORDERS) => shop.connector.read(callOf(operation, {}, { connection }))
  const with_ = (name: string, settings: JsonObject, password = '') => { shop.connections[name] = { settings: { ...shop.settings, ...settings } as JsonObject, password } }
  const host = process.env.GCE_METADATA_HOST
  beforeAll(async () => {
    own = await startWarehouse.bigquery()
    shop = await openBigQueryShop(own)
    process.env.GCE_METADATA_HOST = new URL(own.url).host
  }, 60_000)
  afterAll(async () => {
    if (host === undefined) delete process.env.GCE_METADATA_HOST
    else process.env.GCE_METADATA_HOST = host
    await shop?.close()
    await own?.close()
  }, 60_000)

  test('inside of its cloud the machine signs in with its own account, and nothing is stored', async () => {
    with_('in_cloud', { sign_in: 'machine' })
    own.machine = shop.reader
    expect(idsOf(await read('in_cloud'))).toEqual(ALL)
    // it is also the way that nobody has to write
    const { sign_in: _, ...usual } = shop.settings as JsonObject
    shop.connections.usual = { settings: usual, password: '' }
    expect(idsOf(await read('usual'))).toEqual(ALL)
    // and outside of it, it is said how to go on
    own.machine = null
    with_('elsewhere', { sign_in: 'machine' })
    expect(await read('elsewhere')).toMatchObject({ kind: 'refused', code: 'no_login', message: expect.stringMatching(/service account/) })
  })

  test('a key that is no key file is said before anything is sent, and no word of it stands in the message', async () => {
    const before = own.called()
    for (const secret of ['hidden-word', '{"client_email":"hidden-word"}', JSON.stringify({ ...JSON.parse(shop.secret) as object, token_uri: 'http://hidden-word.test/token' })]) {
      with_('no_key', { tls: 'verify' }, secret)
      const said = await read('no_key')
      expect(said).toMatchObject({ kind: 'not_sent', code: 'bad_connection', message: expect.stringContaining('the key file of a service account') })
      expect(JSON.stringify(said)).not.toContain('hidden-word')
    }
    expect(own.called()).toBe(before)
  })

  test('one that reads more than it said is ended over there before it is paid', async () => {
    own.sizes.set('shop.orders', { stated: 1_000, read: 900_000_000 })
    try {
      expect(await read('warehouse')).toMatchObject({ kind: 'refused', code: 'too_expensive', message: expect.stringContaining('It costs nothing') })
      expect(own.questions().at(-1)).toMatchObject({ state: 'failed', readBytes: 0 })
    } finally {
      own.sizes.clear()
    }
  })

  test('with every slot taken a question waits, and its answer comes all the same', async () => {
    own.waitsMs = 1_500
    try {
      expect(idsOf(await read('warehouse'))).toEqual(ALL)
    } finally {
      own.waitsMs = 0
    }
  })

  test('a right on one table alone is enough to read it, and the test of the connection says what is missing to look around', async () => {
    const { connect, who } = await shop.login('one_table')
    await own.run(`grant \`roles/bigquery.dataViewer\` on table shop.orders to "serviceAccount:${who}"`)
    shop.connections.one_table = connect as (typeof shop.connections)[string]
    expect(idsOf(await read('one_table'))).toEqual(ALL)
    expect(codeOf(await read('one_table', query('select id from shop.tickets')))).toBe('refused no_access')
    const { ok, steps } = await shop.connector.test({ areaId: 'sales', connection: 'one_table' })
    expect([ok, steps.find(({ question }) => question === 'can_read')]).toMatchObject([false, { question: 'can_read', state: 'no', code: 'no_access', message: expect.stringMatching(/finds no table that it can read.*roles\/bigquery\.dataViewer` on schema/) }])
  })

  test('a right that is too much at the last of many tables is found by the test of the connection, and by the read of this table', async () => {
    const { connect, who } = await shop.login('last_table')
    for (let at = 10; at < 30; at++) await own.run(`create table shop.many_${at} (id int64)`)
    await own.run('create table shop.zz_last (id int64)')
    await own.run(`grant \`roles/bigquery.dataViewer\` on schema shop to "serviceAccount:${who}"; grant \`roles/bigquery.dataEditor\` on table shop.zz_last to "serviceAccount:${who}"`)
    shop.connections.last_table = connect as (typeof shop.connections)[string]
    expect((await shop.connector.test({ areaId: 'sales', connection: 'last_table' })).steps.find(({ question }) => question === 'no_write')).toMatchObject({ state: 'no', code: 'too_many_rights', message: expect.stringContaining('on shop.zz_last') })
    const anew = createSqlConnector({ connectionOf: () => Promise.resolve(shop.connections.last_table!) })
    expect(idsOf(await anew.read(callOf(ORDERS)))).toEqual(ALL)
    expect(await anew.read(callOf(query('select id from shop.zz_last')))).toMatchObject({ kind: 'refused', code: 'too_many_rights', message: expect.stringContaining('on shop.zz_last') })
    anew.close()
  })
})
