/** What the connector for databases does on a made-up Databricks, which refuses what the real one refuses (infra/dev/fake-warehouses/databricks.ts). */
import type { FakeDatabricks } from '../../../../../../infra/dev/fake-warehouses/databricks.ts'
import { systemTests, textsInJson } from './system-tests.ts'
import { TEXTS } from './told-before.ts'
import { warehouseTests, type AnyWarehouse } from './warehouse-tests.ts'
import { openDatabricksShop, startWarehouse, type WarehouseShop } from './warehouses-world.ts'

const day = '2027-01-01'
const moment = '2027-01-01T10:00:00'

let fake: FakeDatabricks
const slow = (name: string) => `select '${name}' as id, sum(a.id * b.id * c.id * d.id * e.id * f.id) as n from ${['a', 'b', 'c', 'd', 'e', 'f'].map((as) => `shop.tickets ${as}`).join(', ')}`

systemTests(
  {
    system: 'databricks',
    async start() {
      fake = await startWarehouse.databricks()
      const address = new URL(fake.url)
      return { server: { host: address.hostname, port: Number(address.port), certificates: null }, openShop: () => openDatabricksShop(fake), stop: () => fake.close() }
    },
    howToRead: /Make an account that can only read: grant use catalog on catalog `world` to `/,
    readsNothing: 'no_access',
    missingIs: 'no_table',
    noDatabaseIs: 'no_table',
    refusesWrite: null,
    nobody: { client_id: 'nobody_here' },
    elsewhere: { catalog: 'nothing_here' },
    version: /^Databricks 17\./,
    longest: 38,
    marks: '"statement":"select `',
    textsIn: textsInJson,
    slow,
    working: (shop) => Promise.resolve((shop as WarehouseShop<FakeDatabricks>).fake.questions().filter(({ state, user }) => user === shop.reader && state === 'running').length),
    kill: () => Promise.resolve(fake.signOut()),
    again: {
      timestamp_ntz: ['2027-07-01T12:00:00.123456', '2027-07-01T12:00:00.123457', '9999-12-30T23:59:59.999999', '1753-01-01T00:00:00'],
      timestamp: ['2027-07-01T12:00:00.123456+05:30', '2027-07-01T06:30:00.123457+00:00', '1969-12-31T23:59:59.5+00:00'], date: ['2027-07-01', '1000-01-01', '9999-12-31', '2028-02-29'],
      double: ['0.1', '1e20', '1e-7', '-3.5'], float: ['0.1', '16777216', '-3.5'], 'decimal(38,10)': ['1234567890123456789012345678.0123456789', '0.1'], 'decimal(38,0)': ['9'.repeat(38)], bigint: ['9007199254740993', '-1'], 'decimal(3,1)': ['1.5', '-0.1'], tinyint: ['127'], boolean: ['true', 'false'],
      string: ['Größe ', 'a%b_[c]', "it's", '你好 🧾', 'ẞ', 'ﬁn', 'a|b', 'a\\b', 'Text'], 'varchar(50)': ['Größe ', 'a"b'], 'char(9)': ['ab', ' ab'], 'string collate UTF8_LCASE': ['Größe', 'OPEN'],
    },
    told: {
      'decimal(1,0)': ['1', '0'], bigint: ['0'], 'decimal(10,2)': ['1.5', '1'], 'decimal(12,0)': ['1'], double: ['1.5', '1'], float: ['1.5', '1'], boolean: ['true', 'false'], string: TEXTS, 'varchar(40)': TEXTS, 'char(40)': TEXTS, date: [day],
      timestamp_ntz: [day, moment], timestamp: [`${day}T00:00:00+00:00`, `${moment}+00:00`], binary: ['00ff'], variant: ['{"a": 1}', '[1]', '"x"'], 'array<int>': ['[1]'], 'struct<a:int>': ['{"a": 1}'],
    },
    unclear: ['variant', 'array<int>', 'struct<a:int>', 'binary'],
    literal(type, value) {
      if (type === 'binary') return `x'${value}'`
      if (type === 'variant') return `parse_json('${value}')`
      if (/^(array|struct)/.test(type)) return `from_json('${value}', '${type}')`
      return `cast('${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}' as ${type.replace(/ collate .*/, '')})`
    },
    alsoFound: () => [],
    changing: () => [
      'delete from shop.log', "update shop.log set owner = 'x'", "insert into shop.log values (1, 'x')", 'merge into shop.log using shop.tickets on 1 = 1 when matched then delete', 'truncate table shop.log', 'create table shop.made as select 1 as id', 'drop table shop.log',
      'optimize shop.log', 'vacuum shop.log', "copy into shop.log from 's3://x'", 'call shop.do_it()', "execute immediate 'select 1'", 'with x as (select 1 as id) delete from shop.log', 'use catalog other', "set timezone = 'UTC'", 'from shop.log |> select id', 'from shop.tickets |> aggregate count(*) as id',
      "select http_request(conn => 'x', method => 'POST', path => '/') as id", "select ai_query('m', 'x') as id", "select id from remote_query('c', query => 'delete from x')",
      `select "it's" as id; delete from shop.log`, `select '\\'' as id; delete from shop.log -- '`, `select r'\\' as id; delete from shop.log -- '`, `select '' as id' ; delete from shop.log -- '`, 'select 1 as id; select 2 as id', `begin delete from shop.log; end`, 'select 1 as id /* a /* b */ */; delete from shop.log',
    ],
    rights: () => [
      ['plain', 'done', 'grant select on table shop.log to `$user`'],
      ['one_table', 'MODIFY on table shop.log', 'grant modify on table shop.log to `$user`'],
      ['makes', 'CREATE TABLE on schema shop', 'grant create table on schema shop to `$user`'],
      ['by_group', 'MODIFY on table shop.log', 'create group `changers of the shop`', 'grant modify on table shop.log to `changers of the shop`', 'alter group `changers of the shop` add user `$user`'],
      ['everything', 'ALL PRIVILEGES on catalog world', 'grant all privileges on catalog world to `$user`'],
      ['owner', 'owner of the table shop.own_things', 'create table shop.own_things (n int)', 'alter table shop.own_things set owner to `$user`'],
      ['looks_around', 'done', 'grant use catalog, browse on catalog world to `$user`'],
    ],
  },
  (theShop, read) => {
    warehouseTests(
      {
        notEnforced: ' not enforced',
        labelOf: (label) => Object.fromEntries(Object.entries(label as Record<string, unknown>).filter(([key]) => key !== 'nexgile_number')),
        saysBytes: false,
        isTheQuestion: ({ text }) => !/information_schema|^select 1 as n$|session_user\(\)|^select version\(\)/.test(text),
        sleep: (ms) => void Object.assign(fake.warehouse, { state: ms === 0 ? 'RUNNING' : 'STOPPED', startsInMs: ms }),
        nested: {
          variant: { literal: `parse_json('{"a": [1, "x", null], "b": {"c": 1.5}}')`, value: { a: [1, 'x', null], b: { c: '1.5' } } },
          'array<int>': { literal: 'array(1, 2)', value: [1, 2] },
          'struct<`größe`:string>': { literal: `named_struct('größe', 'ü "q"')`, value: { größe: 'ü "q"' } },
        },
        broken: {
          by_zero: { select: 'select id, 1 / (id - 1) as share from shop.clients', message: 'The database cannot read it: it divides by zero (22012).' },
          no_number: { select: 'select id, cast(name as int) as n from shop.clients', message: 'The database cannot read it: a value in it does not fit (22018).' },
        },
        slow,
        askPath: 'POST /api/2.0/sql/statements?',
        lookPath: 'GET /api/2.0/sql/history/queries',
        pagePath: '/result/chunks/',
        faults: ['too_many', 'unavailable', 'broken', 'token_over', 'lost_answer', 'lost_page'],
        callsUntilAsked: 5,
        tooMuch: { who: 'drafts', right: 'grant modify on table shop.log to `$user`', says: /MODIFY on table shop\.log/ },
      },
      theShop as () => AnyWarehouse,
      read,
    )
  },
)
