/** What the connector for databases does on a made-up Redshift, which refuses what the real one refuses (infra/dev/fake-warehouses/redshift.ts). */
import { expect, test } from 'bun:test'
import type { FakeRedshift } from '../../../../../../infra/dev/fake-warehouses/redshift.ts'
import { SqlSettingsSchema } from '../index.ts'
import { secretOf } from '../secret.ts'
import { expectOwnLine } from './own-line-tests.ts'
import { systemTests } from './system-tests.ts'
import { TEXTS } from './told-before.ts'
import { warehouseTests, type AnyWarehouse } from './warehouse-tests.ts'
import { openRedshiftShop, startWarehouse, type WarehouseShop } from './warehouses-world.ts'

const day = '2027-01-01'
const moment = '2027-01-01T10:00:00'

let fake: FakeRedshift
const slow = (name: string) => `select '${name}' as id, sum(a.id * b.id * c.id * d.id * e.id * f.id) as n from ${['a', 'b', 'c', 'd', 'e', 'f'].map((as) => `shop.tickets ${as}`).join(', ')}`

systemTests(
  {
    system: 'redshift',
    async start() {
      fake = await startWarehouse.redshift()
      return { server: { host: fake.host, port: fake.port, certificates: null }, openShop: () => openRedshiftShop(fake), stop: () => fake.close() }
    },
    howToRead: /Make an account that can only read: create user nexgile_reader password '.*revoke create on schema public from public/,
    readsNothing: 'no_access',
    missingIs: 'no_table',
    noDatabaseIs: 'no_login',
    refusesWrite: '25006',
    version: /^Redshift 1\.0/,
    longest: 38,
    marks: 'select "',
    slow,
    working: (shop) => Promise.resolve((shop as WarehouseShop<FakeRedshift>).fake.questions().filter(({ state, user }) => user === shop.reader && state === 'running').length),
    kill: () => Promise.resolve(fake.signOut()),
    again: {
      timestamp: ['2027-07-01T12:00:00.123456', '2027-07-01T12:00:00.123457', '9999-12-30T23:59:59.999999', '1753-01-01T00:00:00'],
      timestamptz: ['2027-07-01T12:00:00.123456+05:30', '2027-07-01T06:30:00.123457+00:00', '1969-12-31T23:59:59.5+00:00'], date: ['2027-07-01', '1000-01-01', '9999-12-31', '2028-02-29'], time: ['14:00:00.123456', '00:00'],
      'double precision': ['0.1', '1e20', '1e-7', '-3.5'], real: ['0.1', '16777216', '-3.5'], 'decimal(38,10)': ['1234567890123456789012345678.0123456789', '0.1'], 'decimal(38,0)': ['9'.repeat(38)], bigint: ['9007199254740993', '-1'], 'decimal(3,1)': ['1.5', '-0.1'], smallint: ['-32768'], boolean: ['true', 'false'],
      'varchar(50)': ['Größe ', 'a%b_[c]', "it's", '你好 🧾', 'ẞ', 'ﬁn', 'a|b', 'a\\b', 'a^b', 'Text'], 'char(9)': ['ab', ' ab'],
    },
    told: {
      'decimal(1,0)': ['1', '0'], bigint: ['0'], 'decimal(10,2)': ['1.5', '1'], 'decimal(12,0)': ['1'], 'double precision': ['1.5', '1'], real: ['1.5', '1'], boolean: ['true', 'false'], 'varchar(40)': TEXTS, 'char(40)': TEXTS, date: [day], time: ['14:00'],
      timestamp: [day, moment], timestamptz: [`${day}T00:00:00+00:00`, `${moment}+00:00`], 'varbyte(10)': ['00ff'], super: ['{"a": 1}', '[1]', '"x"'],
    },
    unclear: ['super', 'varbyte(10)'],
    literal(type, value) {
      if (/^varbyte/.test(type)) return `from_hex('${value}')`
      if (type === 'super') return `json_parse('${value}')`
      return `cast('${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}' as ${type})`
    },
    // blanks at the end of a text are nothing there
    alsoFound: (_, value) => (/^r-1 +$/.test(value) ? ['r-1'] : []),
    changing: () => [
      'delete from shop.log', "update shop.log set owner = 'x'", "insert into shop.log values (1, 'x')", 'merge into shop.log using shop.tickets on 1 = 1 when matched then delete', 'truncate shop.log', 'create table shop.made as select 1 as id', 'drop table shop.log', 'select 1 as id into shop.made',
      "copy shop.log from 's3://x' iam_role default", "unload ('select 1') to 's3://x' iam_role default", 'call shop.do_it()', 'with x as (select 1 as id) delete from shop.log', "set query_group to 'x'", 'vacuum shop.log', 'analyze shop.log', 'select 1 as id for update', 'lock table shop.log',
      "select set_config('statement_timeout', '0', true) as id", 'select pg_cancel_backend(1) as id', 'select pg_terminate_backend(1) as id', 'cancel 1', 'execute it', 'commit; delete from shop.log',
      `select "it's" as id; delete from shop.log`, `select '\\'' as id; delete from shop.log -- '`, `select $$it's$$ as id; delete from shop.log`, `select '' as id' ; delete from shop.log -- '`, 'select 1 as id; select 2 as id', `/* /* */ */ delete from shop.log`,
    ],
    rights: () => [
      ['plain', 'done', 'grant select on shop.log to $user'],
      ['one_table', 'INSERT on shop.log', 'grant insert on shop.log to $user'],
      ['makes', 'CREATE on the schema shop', 'grant create on schema shop to $user'],
      ['by_group', 'UPDATE on shop.log', 'create group changers_of_shop', 'grant update on shop.log to group changers_of_shop', 'alter group changers_of_shop add user $user'],
      // the functions of the catalogue say nothing of a right that came by a role
      ['by_role', 'DELETE on shop.log', 'create role changer_of_shop', 'grant delete on shop.log to role changer_of_shop', 'grant role changer_of_shop to $user'],
      ['tables_of_later', 'INSERT on all tables in the schema shop_of_later', 'create schema shop_of_later', 'grant insert for tables in schema shop_of_later to $user'],
      ['by_database', 'CREATE on the database', 'grant create on database world to $user'],
      ['by_system', 'the right of the system DROP TABLE', 'create role system_of_shop', 'grant drop table to role system_of_shop', 'grant role system_of_shop to $user'],
      ['owner', 'owner of the table shop.own_things', 'create table shop.own_things (n int)', 'alter table shop.own_things owner to $user'],
    ],
  },
  (theShop, read) => {
    warehouseTests(
      {
        notEnforced: '',
        labelOf: (label) => (label ? Object.fromEntries(Object.entries(JSON.parse(String(label)) as Record<string, unknown>).filter(([key]) => key !== 'number')) : {}),
        saysBytes: false,
        isTheQuestion: ({ text }) => !/\bpg_\w+|\bsvv_|\bsys_|\bversion\(\)|\bcurrent_database\(\)/.test(text),
        sleep: (ms) => fake.sleep(ms),
        nested: { super: { literal: `json_parse('{"a": [1, "x", null], "b": {"c": 1.5}, "größe": "ü"}')`, value: { a: [1, 'x', null], b: { c: '1.5' }, größe: 'ü' } } },
        broken: {
          by_zero: { select: 'select id, 1 / (id - 1) as share from shop.clients', message: 'The database cannot read it: it divides by zero (22012).' },
          no_number: { select: 'select id, cast(name as int) as n from shop.clients', message: 'The database cannot read it: a value in it does not fit (22P02).' },
        },
        slow,
        askPath: 'QUESTION',
        lookPath: 'QUESTION',
        pagePath: 'QUESTION',
        hasLine: true,
        faults: [],
        callsUntilAsked: 12,
        tooMuch: { who: 'drafts', right: 'grant insert on shop.log to $user', says: /INSERT on shop\.log/ },
      },
      theShop as () => AnyWarehouse,
      read,
    )
  },
)

test('a line that somebody else opens is used, and what they say when there is none is said', async () => {
  const own = await startWarehouse.redshift()
  const shop = await openRedshiftShop(own)
  try {
    const { settings, password } = shop.connections.warehouse!
    const parsed = SqlSettingsSchema.parse(settings)
    await expectOwnLine(parsed, secretOf(parsed, password), { host: own.host, port: own.port })
    expect(own.questions().length).toBeGreaterThan(0)
  } finally {
    await shop.close()
    await own.close()
  }
})
