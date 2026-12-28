/** What the connector for databases does on a made-up Snowflake, which refuses what the real one refuses (infra/dev/fake-warehouses/snowflake.ts). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { FakeSnowflake } from '../../../../../../infra/dev/fake-warehouses/snowflake.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import { createSqlConnector } from '../index.ts'
import { systemTests, textsInJson } from './system-tests.ts'
import { TEXTS } from './told-before.ts'
import { warehouseTests, type AnyWarehouse } from './warehouse-tests.ts'
import { openSnowflakeShop, pairOfKeys, startWarehouse, type WarehouseShop } from './warehouses-world.ts'
import { BY_ID, callOf } from './world.ts'

const day = '2027-01-01'
const moment = '2027-01-01T10:00:00'

let fake: FakeSnowflake
const slow = (name: string) => `select '${name}' as id, sum(a."id" * b."id" * c."id" * d."id" * e."id" * f."id") as n from ${['a', 'b', 'c', 'd', 'e', 'f'].map((as) => `"shop"."tickets" ${as}`).join(', ')}`

systemTests(
  {
    system: 'snowflake',
    async start() {
      fake = await startWarehouse.snowflake()
      const address = new URL(fake.url)
      return { server: { host: address.hostname, port: Number(address.port), certificates: null }, openShop: () => openSnowflakeShop(fake), stop: () => fake.close() }
    },
    howToRead: /Make an account that can only read: create role .*create user .*default_secondary_roles = \(\)/,
    readsNothing: 'no_access',
    missingIs: 'no_table',
    noDatabaseIs: 'no_table',
    refusesWrite: null,
    version: /^Snowflake 9\./,
    longest: 38,
    // the plan of a query is asked for with the same words behind "explain"
    marks: '"statement":"select \\"',
    textsIn: textsInJson,
    slow,
    working: (shop) => Promise.resolve((shop as WarehouseShop<FakeSnowflake>).fake.questions().filter(({ state, user }) => user === shop.reader && state === 'running').length),
    kill: () => Promise.resolve(fake.signOut()),
    again: {
      'timestamp_ntz(9)': ['2027-07-01T12:00:00.123456', '2027-07-01T12:00:00.123457', '9999-12-30T23:59:59.999999', '1753-01-01T00:00:00'], 'timestamp_ntz(3)': ['2027-07-01T12:00:00.123', '2027-07-01T12:00:00.12'],
      'timestamp_tz(9)': ['2027-07-01T12:00:00.123456+05:30', '2027-07-01T06:30:00.123457+00:00', '1969-12-31T23:59:59.5+00:00'], 'timestamp_ltz(9)': ['2027-07-01T12:00:00.123456+02:00'], date: ['2027-07-01', '1000-01-01', '9999-12-31', '2028-02-29'], 'time(9)': ['14:00:00.123456', '00:00'],
      float: ['0.1', '1e20', '1e-7', '-3.5'], 'number(38,10)': ['1234567890123456789012345678.0123456789', '0.1'], 'number(38,0)': ['9'.repeat(38)], bigint: ['9007199254740993', '-1'], 'number(3,1)': ['1.5', '-0.1'], boolean: ['true', 'false'],
      'varchar(50)': ['Größe ', 'a%b_[c]', "it's", '你好 🧾', 'ẞ', 'ﬁn', 'a|b', 'a\\b'], 'char(9)': ['ab', ' ab'], varchar: ['Text'], "varchar(20) collate 'de-ci'": ['Größe', 'OPEN'],
    },
    told: {
      'number(1,0)': ['1', '0'], bigint: ['0'], 'number(10,2)': ['1.5', '1'], 'number(12,0)': ['1'], float: ['1.5', '1'], boolean: ['true', 'false'], 'varchar(40)': TEXTS, varchar: TEXTS, 'char(40)': TEXTS, date: [day], 'time(0)': ['14:00'],
      'timestamp_ntz(9)': [day, moment], 'timestamp_tz(9)': [`${day}T00:00:00+00:00`, `${moment}+00:00`], 'timestamp_ltz(9)': [`${day}T00:00:00+00:00`, `${moment}+00:00`], 'binary(10)': ['00ff'], variant: ['{"a": 1}', '[1]', '"x"'], array: ['[1]'], object: ['{"a": 1}'],
    },
    unclear: ['variant', 'array', 'object', 'binary(10)'],
    literal(type, value) {
      if (/^binary/.test(type)) return `x'${value}'`
      if (/^(variant|array|object)/.test(type)) return `parse_json('${value}')`
      return `cast('${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}' as ${type.replace(/ collate .*/, '')})`
    },
    alsoFound: () => [],
    changing: () => [
      'delete from "shop"."log"', `update "shop"."log" set "owner" = 'x'`, `insert into "shop"."log" values (1, 'x')`, 'select "id" from "shop"."log" for update', 'merge into "shop"."log" using "shop"."tickets" on 1 = 1 when matched then delete', 'truncate table "shop"."log"', 'create table "shop"."copy" as select 1 as id',
      'call system$wait(1)', "select system$cancel_query('01b') as id", 'select SYSTEM$ABORT_SESSION(1) as id', "execute immediate 'select 1'", 'show tables ->> select * from $1', 'select 1 as id ->> select 2 as id', 'with x as (select 1 as id) delete from "shop"."log"', 'use role accountadmin', 'set a = 1', "copy into @~ from (select 1)",
      `select $$it's$$ as id; delete from "shop"."log"`, `select 1 as id // it's\n; delete from "shop"."log"`, `select '\\'' as id; delete from "shop"."log" -- '`, `select '' as id' ; delete from "shop"."log" -- '`, 'select 1 as id; select 2 as id', `begin delete from "shop"."log"; end`,
    ],
    rights: () => [
      ['plain', 'done', 'grant select on table "shop"."log" to role $user'],
      ['one_table', 'INSERT on table WORLD.shop.log', 'grant insert on table "shop"."log" to role $user'],
      ['makes', 'CREATE TABLE on schema WORLD.shop', 'grant create table on schema "shop" to role $user'],
      ['by_role', 'UPDATE on table WORLD.shop.log', 'create role changers_of_shop', 'grant update on table "shop"."log" to role changers_of_shop', 'grant role changers_of_shop to role $user'],
      ['owner', 'OWNERSHIP on table WORLD.shop.own_things', 'create table "shop"."own_things" ("n" int)', 'grant ownership on table "shop"."own_things" to role $user'],
      // what a second role may do holds too, when the user has all of its roles at once
      ['has_two', 'DELETE on table WORLD.shop.log', 'create role second_of_shop', 'grant delete on table "shop"."log" to role second_of_shop', 'grant role second_of_shop to user $user', "alter user $user set default_secondary_roles = ('ALL')"],
      ['has_two_and_one_at_a_time', 'done', 'grant role second_of_shop to user $user'],
      ['administrator', 'on account ACME-EU1', 'grant role accountadmin to role $user'],
    ],
  },
  (theShop, read) => {
    warehouseTests(
      {
        notEnforced: '',
        labelOf: (label) => (label === '' ? {} : (JSON.parse(String(label)) as Record<string, unknown>)),
        saysBytes: true,
        isTheQuestion: ({ text }) => /^\s*(select|with)\b/i.test(text) && !/query_history_by_user|generator\(/.test(text),
        sleep(ms) {
          for (const { settings } of Object.values(theShop().connections)) if (typeof settings.warehouse === 'string') Object.assign(fake.warehouse(settings.warehouse), { state: ms === 0 ? 'STARTED' : 'SUSPENDED', wakesInMs: ms })
        },
        longSleepMs: 20_000,
        nested: {
          variant: { literal: `parse_json('{"a": [1, "x", null], "b": {"c": 1.5}}')`, value: { a: [1, 'x', null], b: { c: '1.5' } } },
          array: { literal: `parse_json('[1, 2]')`, value: [1, 2] },
          object: { literal: `parse_json('{"größe": "ü \\\\"q\\\\""}')`, value: { größe: 'ü "q"' } },
        },
        broken: {
          by_zero: { select: 'select "id", 1 / ("id" - 1) as "share" from "shop"."clients"', message: 'The database cannot read it: it divides by zero (100051).' },
          no_number: { select: 'select "id", cast("name" as int) as "n" from "shop"."clients"', message: 'The database cannot read it: a value in it does not fit (100038).' },
        },
        slow,
        askPath: 'POST /api/v2/statements?',
        lookPath: 'GET /api/v2/statements/',
        pagePath: 'partition=',
        faults: ['too_many', 'unavailable', 'broken', 'token_over', 'lost_answer', 'lost_page'],
        callsUntilAsked: 10,
        tooMuch: { who: 'drafts', right: 'grant insert on table "shop"."log" to role $user', says: /INSERT on table WORLD\.shop\.log/ },
      },
      theShop as () => AnyWarehouse,
      read,
    )
  },
)

/** https://docs.snowflake.com/en/user-guide/key-pair-auth, "Configuring key-pair rotation" */
test('two keys of one user: the new one that Snowflake does not know yet, both, and the one before that was taken away in the middle', async () => {
  const own = await startWarehouse.snowflake()
  try {
    const { connections, reader } = await openSnowflakeShop(own)
    const { settings, password: before } = connections.warehouse!
    const next = pairOfKeys()
    let used = 0
    const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings, password: next.secret, old: { value: before, used: () => void used++ } }) })
    const read = async () => {
      const outcome = await connector.read(callOf(BY_ID, { id: 'r-1' }))
      return outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`
    }
    expect([await read(), used]).toEqual(['done', 1])
    await own.run(`alter user ${reader} set rsa_public_key_2 = '${next.body}'`)
    expect([await read(), used]).toEqual(['done', 1])
    // the one before is no longer known there, and the session that signs with it is still in the pool
    await own.run(`alter user ${reader} set rsa_public_key = '${pairOfKeys().body}'`)
    expect([await read(), used]).toEqual(['done', 1])
    // none of the two: said at once, with one question for each key
    await own.run(`alter user ${reader} set rsa_public_key_2 = '${pairOfKeys().body}'`)
    expect(await read()).toBe('refused no_login')
    connector.close()
  } finally {
    await own.close()
  }
}, 60_000)

test('an answer whose list of parts is shorter than its number of rows is none', async () => {
  const shop = await openSnowflakeShop(fake)
  let isShort = false
  const connector = createSqlConnector({
    connectionOf: () => Promise.resolve(shop.connections.warehouse!),
    fetch: async (input, init) => {
      const response = await fetch(input, init)
      const text = await response.text()
      const cut = isShort ? text.replace(/"numRows":(\d+)/, (_, count) => `"numRows":${Number(count) + 1}`) : text
      return new Response(cut, { status: response.status, headers: response.headers })
    },
  })
  try {
    expect(await connector.read(callOf(BY_ID, { id: 'r-1' }))).toMatchObject({ kind: 'done' })
    isShort = true
    expect(await connector.read(callOf(BY_ID, { id: 'r-1' }))).toMatchObject({ kind: 'not_known', code: 'connection_lost', message: expect.stringContaining('is missing') })
  } finally {
    connector.close()
    await shop.close()
  }
}, 60_000)

/** https://docs.snowflake.com/en/user-guide/oauth-ext-overview: a service of the company gives the token, and the scope of it names the role. */
describe('a token of the sign-in service of the company', () => {
  let own: Awaited<ReturnType<typeof startWarehouse.snowflake>>
  let shop: Awaited<ReturnType<typeof openSnowflakeShop>>
  beforeAll(async () => {
    own = await startWarehouse.snowflake()
    shop = await openSnowflakeShop(own)
  }, 60_000)
  afterAll(async () => {
    await shop?.close()
    await own?.close()
  })
  /** A client of its own for each test, and a connection with it. */
  async function signsIn(name: string, { seconds = 3_600, secret = `Secret-of-${name}`, settings = {}, old }: { seconds?: number; secret?: string; settings?: JsonObject; old?: { value: string; used(): void } } = {}) {
    await own.run(`create client ${name} secret 'Secret-of-${name}' user ${shop.reader} seconds ${seconds}`)
    const { user: _, ...rest } = shop.connections.warehouse!.settings
    const connection = { settings: { ...rest, sign_in: 'oauth', token_url: `${own.url}/_sign-in/oauth2/token`, client_id: name, scope: `session:role:${String(rest.role)}`, ...settings }, password: secret, ...(old && { old }) }
    const connector = createSqlConnector({ connectionOf: () => Promise.resolve(connection) })
    const tokens = () => own.calls.filter(({ path }) => path === '/_sign-in/oauth2/token').length
    return { connector, tokens, read: (wakeMs = 1_000) => connector.read(callOf(BY_ID, { id: 'r-1' }, { timeoutMs: 5_000, wakeMs })) }
  }

  test('one token does for many questions, and the test of the connection is right', async () => {
    const { connector, tokens, read } = await signsIn('many')
    const before = tokens()
    for (let at = 0; at < 3; at++) expect(await read()).toMatchObject({ kind: 'done' })
    expect(tokens() - before).toBe(1)
    expect(await connector.test({ areaId: 'sales', connection: 'warehouse' })).toMatchObject({ ok: true })
    connector.close()
  }, 60_000)

  test('a token that is over is asked for again, and nobody hears of it', async () => {
    const { connector, tokens, read } = await signsIn('short', { seconds: 1 })
    const before = tokens()
    expect(await read()).toMatchObject({ kind: 'done' })
    await Bun.sleep(1_200)
    expect(await read()).toMatchObject({ kind: 'done' })
    expect(tokens() - before).toBeGreaterThanOrEqual(2)
    connector.close()
  }, 60_000)

  test('it runs out while the warehouse wakes up, and the question still runs once', async () => {
    const { connector, tokens, read } = await signsIn('sleeper', { seconds: 1 })
    Object.assign(own.warehouse(String(shop.connections.warehouse!.settings.warehouse)), { state: 'SUSPENDED', wakesInMs: 3_500 })
    const [before, asked] = [tokens(), own.questions().length]
    expect(await read(20_000)).toMatchObject({ kind: 'done' })
    expect([tokens() - before > 1, own.questions().slice(asked).filter(({ text }) => /^select .*"orders"/.test(text)).length]).toEqual([true, 1])
    connector.close()
  }, 60_000)

  test('a wrong secret, a scope without a role and a service that is away are said in words, and no secret stands in them', async () => {
    const said = async (one: Awaited<ReturnType<typeof signsIn>>) => {
      const outcome = await one.read()
      one.connector.close()
      expect(JSON.stringify(outcome)).not.toContain('Secret-of')
      return outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`
    }
    expect(await said(await signsIn('wrong', { secret: 'Secret-of-somebody' }))).toBe('refused no_login')
    expect(await said(await signsIn('no_role', { settings: { scope: 'everything' } }))).toBe('refused no_login')
    expect(await said(await signsIn('away', { settings: { token_url: 'http://127.0.0.1:1/token' } }))).toMatch(/^not_sent /)
  }, 60_000)

  test('while the secret of the client is changed, the one before still opens', async () => {
    let used = 0
    const { connector, read } = await signsIn('change', { secret: 'Secret-of-tomorrow', old: { value: 'Secret-of-change', used: () => void used++ } })
    expect([(await read()).kind, used]).toEqual(['done', 1])
    connector.close()
  }, 60_000)
})
