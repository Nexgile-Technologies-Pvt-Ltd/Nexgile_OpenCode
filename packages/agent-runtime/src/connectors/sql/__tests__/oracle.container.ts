/** What the connector for databases does on a real Oracle: `bun run test:databases`. */
import { describe, expect, test } from 'bun:test'
import { shapeOf } from '@nexgile/agent-ontology/from-sql'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { openDatabase } from '../catalogue.ts'
import { acrossByChance, besidePostgres, numbersByChance } from './across-by-chance.ts'
import { askedReadTests, askedShopOf } from './asked-read-tests.ts'
import { tryMadeChecks } from './made-checks.ts'
import { reachTests } from './reach-tests.ts'
import { changesOn, sourceChangesTests } from './source-changes-tests.ts'
import { addressOf, codeOf, expectSameTables, idsOf, query, startSystem, systemTests } from './system-tests.ts'
import { TEXTS } from './told-before.ts'
import { rows } from './world.ts'

const day = '2027-01-01'
const moment = '2027-01-01T10:00:00'
const text = { type: 'string' }
const amount = { type: 'string', format: 'decimal' }
const FORM = `'YYYY-MM-DD"T"HH24:MI:SS`

const openAsked = async (more: { alphabet?: string } = {}) => { const started = await startSystem('oracle', more)(); return askedShopOf(await started.openShop(), () => started.stop()) }
askedReadTests('oracle', openAsked)
reachTests('oracle', openAsked)
acrossByChance('oracle and a PostgreSQL', besidePostgres(openAsked))
acrossByChance('oracle and a PostgreSQL, with strange values', besidePostgres(openAsked), { odd: 'all' })
acrossByChance('an oracle that is not kept in Unicode and a PostgreSQL, with strange values', besidePostgres(() => openAsked({ alphabet: 'WE8MSWIN1252' }), { isOld: true }), { odd: 'all' })
acrossByChance('oracle and a PostgreSQL, with amounts of 14 digits', besidePostgres(openAsked), { odd: 'large' })
acrossByChance('oracle and a PostgreSQL, with strange days', besidePostgres(openAsked), { odd: 'days' })
acrossByChance('oracle and a PostgreSQL, with wide numbers', besidePostgres(openAsked), { odd: 'wide' })
acrossByChance('oracle and a PostgreSQL, with cents and thousands', besidePostgres(openAsked), { isKept: true })
acrossByChance('oracle and a PostgreSQL, with an exchange rate in each row', besidePostgres(openAsked), { isRated: true })
acrossByChance('oracle and a PostgreSQL, with customers whom only a match knows', besidePostgres(openAsked), { matched: 'erp' })
acrossByChance('oracle and a PostgreSQL, with customers who have an old and a new number', besidePostgres(openAsked), { kind: 'moved' })
numbersByChance('oracle and a PostgreSQL', besidePostgres(openAsked))
numbersByChance('oracle and a PostgreSQL, with cents and thousands', besidePostgres(openAsked), { isKept: true })
sourceChangesTests('Oracle', changesOn('oracle'))
systemTests(
  {
    system: 'oracle',
    start: startSystem('oracle'),
    howToRead: /Make an account that can only read: create user .*grant select/,
    readsNothing: 'no_access',
    missingIs: 'no_table',
    noDatabaseIs: 'no_login',
    refusesWrite: 'ORA-01456',
    version: /^Oracle (19|2\d)\./,
    longest: 38,
    marks: 'as "c0"',
    slow: (name) => `select '${name}' as id, sum(sqrt(a."id" * b."id" * c."id" * d."id" * e."id" * f."id")) as n from ${['a', 'b', 'c', 'd', 'e', 'f'].map((as) => `"shop"."tickets" ${as}`).join(', ')}`,
    working: async (shop) => Number((await shop.run(`select count(*) as n from v$session where username = '${shop.reader.toUpperCase()}' and status = 'ACTIVE'`))[0]!.N),
    async kill(shop) {
      for (const { S } of await shop.run(`select sid || ',' || serial# as s from v$session where username = '${shop.reader.toUpperCase()}'`)) await shop.run(`alter system disconnect session '${String(S)}' immediate`)
    },
    again: {
      date: ['2027-07-01T12:00:00', '2027-07-01T12:00:01', '2027-07-01T00:00:00', '9999-12-30T23:59:59', '0001-01-02T00:00:00'], 'timestamp(6)': ['2027-07-01T12:00:00.123456', '2027-07-01T12:00:00.123457'], 'timestamp(9)': ['2027-07-01T12:00:00.123456789'], 'timestamp(3)': ['2027-07-01T12:00:00.123', '2027-07-01T12:00:00.12'],
      'timestamp(6) with time zone': ['2027-07-01T12:00:00.123456+05:30', '2027-07-01T06:30:00.123457+00:00'], 'timestamp(6) with local time zone': ['2027-07-01T12:00:00.123456+02:00'],
      binary_double: ['0.1', '1e20', '1e-7', '-3.5'], binary_float: ['0.1', '1.1', '16777216'], float: ['0.1', '1234.5'], 'number(38,10)': ['1234567890123456789012345678.0123456789', '0.1'], 'number(38)': ['9'.repeat(38)], number: ['9007199254740993', '-1', '0.5', '-0.25'], 'number(1)': ['1', '0'], 'number(5,-2)': ['1200'],
      'varchar2(50 char)': ['Größe ', 'a%b_[c]', "it's", '你好 🧾', 'ẞ', 'ﬁn', 'a|b', 'a\\b'], 'nvarchar2(50)': ['Größe', '你好 🧾', 'OPEN'], 'char(9)': ['ab', ' ab'], 'nchar(9)': ['ab', 'ü'], clob: ['Text', 'ü'], nclob: ['Text', '你好'], 'interval day(2) to second(3)': ['1 02:03:04.5'], boolean: ['true', 'false'],
    },
    told: {
      'number(1)': ['1', '0'], number: ['1.5', '1'], 'number(10,2)': ['1.5', '1'], 'number(12)': ['1'], 'number(3)': ['7'], float: ['1.5', '1'], binary_double: ['1.5', '1'], 'varchar2(40)': TEXTS, 'nvarchar2(40)': TEXTS, 'char(40)': TEXTS, clob: TEXTS, date: [`${day}T00:00:00`, moment], 'timestamp(6)': [`${day}T00:00:00`, moment],
      'timestamp(6) with time zone': [`${day}T00:00:00+00:00`, `${moment}+00:00`], 'timestamp(6) with local time zone': [`${day}T00:00:00+00:00`, `${moment}+00:00`], blob: ['00ff'], 'raw(10)': ['00ff'], json: ['{"a": 1}', '[1]', '"x"'], boolean: ['true', 'false'], 'interval day(2) to second(3)': ['1 02:03:04.5'],
    },
    unclear: ['json', 'blob', 'raw(10)', 'interval day(2) to second(3)'],
    literal: (type, value) => {
      if (type === 'date') return `to_date('${value}', ${FORM}')`
      if (/zone$/.test(type)) return `to_timestamp_tz('${value}', ${FORM}.FFTZH:TZM')`
      if (/^timestamp/.test(type)) return `to_timestamp('${value}', ${FORM}.FF')`
      if (/^interval/.test(type)) return `to_dsinterval('${value}')`
      if (type === 'blob' || /^raw/.test(type)) return `hextoraw('${value}')`
      if (/^(number|binary|float)/.test(type)) return `to_number('${value}' ${/e/.test(value) ? ", '9.9EEEE'" : ''})`
      if (type === 'boolean') return `to_boolean('${value}')`
      return `${/^n/.test(type) ? 'n' : ''}'${value.replaceAll("'", "''")}'`
    },
    alsoFound: () => [],
    changing: () => [
      'with function f return number is begin return 1; end; select f as id from dual', 'select "id" from "shop"."log" for update', 'delete from "shop"."log"', `update "shop"."log" set "owner" = 'x'`, 'select 1 as id from dual insert into "shop"."log" values (1, \'x\')', 'begin null; end;', 'create table copy (id number)', 'lock table "shop"."log" in share mode',
      "select q'[it's]' as id from dual; delete from \"shop\".\"log\"", "select '' as id from dual' ; delete from \"shop\".\"log\" -- '", 'select 1 as id from dual) q; drop table "shop"."log"; select * from (select 1 as id from dual', 'select "shop".write_log as id from dual', 'commit', 'merge into "shop"."log" using dual on (1 = 0) when not matched then insert values (1, \'x\')',
    ],
    rights: () => [
      ['plain', 'done', 'grant select on "shop"."log" to $user'],
      ['only_reads', 'done', 'grant read on "shop"."log" to $user'],
      ['one_table', 'INSERT on shop.log', 'grant insert on "shop"."log" to $user'],
      ['one_column', 'UPDATE on shop.log', 'grant update ("owner") on "shop"."log" to $user'],
      ['makes', 'CREATE TABLE', 'grant create table to $user'],
      ['whole', 'DELETE ANY TABLE in the whole database', 'grant delete any table to $user'],
      ['administrator', 'administrator', 'grant dba to $user'],
      ['by_role', 'INSERT on shop.log', "declare n number; begin select count(*) into n from dba_roles where role = 'CHANGERS_OF_SHOP'; if n = 0 then execute immediate 'create role changers_of_shop'; end if; end;", 'grant insert on "shop"."log" to changers_of_shop', 'grant changers_of_shop to $user'],
      ['owner', 'it owns a table', 'create table $user.own_things (n number)'],
    ],
  },
  (theShop, read) => {
    const mia = 'mia@acme.test'
    const ben = 'ben@acme.test'
    const only = async (list: string, schema: JsonObject | null = null, connection = 'warehouse'): Promise<unknown> => {
      const outcome = await read(query(`select ${list} from dual`), {}, { outputSchema: schema === null ? null : rows(schema), connection })
      return outcome.kind === 'done' ? { ...(outcome.output as JsonObject[])[0], ...(outcome.notes.length > 0 && { notes: outcome.notes }) } : `${codeOf(outcome)}: ${outcome.message}`
    }

    test('exact numbers are texts with every digit', async () => {
      expect(await only(`cast('123456789012345678901234567890.12' as number(38, 2)) as "a", cast(9223372036854775807 as number(19)) as "c", cast(5 as number(19)) as "d", cast(0.1 as number(9, 2)) + 0.2 as "e", cast(-0.000001 as number(9, 6)) as "f", cast('99999999999999999999999999999999999999' as number(38)) as "g"`)).toEqual({
        a: '123456789012345678901234567890.12', c: '9223372036854775807', d: 5, e: '0.3', f: '-0.000001', g: '9'.repeat(38),
      })
      expect(await only('0.1d as "a", 1e20d as "b", 1e-7d as "c", 3f as "d"')).toEqual({ a: '0.1', b: '100000000000000000000', c: '0.0000001', d: '3' })
      expect(await only('5 as "a", 5.00 as "b", 4711 as "c", 1 as "d"', { a: amount, b: { type: 'integer' }, c: text, d: { type: 'integer' } })).toEqual({ a: '5', b: 5, c: '4711', d: 1 })
      expect(await only('cast(1 as number(1)) as "d"', { d: { type: 'boolean' } })).toEqual({ d: true })
    })

    test('times have a zone, days have none, and a year before the first one is none', async () => {
      const shop = theShop()
      shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: shop.secret }
      expect(await only(`timestamp '2027-03-28 03:30:00.123456789 +02:00' as "a", timestamp '9999-12-31 00:00:00 +00:00' as "e", timestamp '2028-02-29 10:00:00 +00:00' as "f"`)).toEqual({ a: '2027-03-28T01:30:00.123456789Z', e: '9999-12-31T00:00:00Z', f: '2028-02-29T10:00:00Z' })
      expect(await only('cast(null as timestamp with time zone) as "g", cast(null as number) as "h", to_clob(null) as "i"')).toMatchObject({ g: null, h: null, i: null })
      expect(await only(`date '1753-01-01' as "a"`)).toEqual({ a: '1753-01-01T00:00:00Z', notes: [expect.stringContaining('taken as UTC')] })
      expect(await only(`to_date('2027-07-01 12:00', 'YYYY-MM-DD HH24:MI') as "a", timestamp '2027-01-01 12:00:00.5' as "b"`, null, 'berlin')).toEqual({ a: '2027-07-01T10:00:00Z', b: '2027-01-01T11:00:00.5Z' })
      expect(await only(`timestamp '2027-10-31 02:30:00' as "a"`, null, 'berlin')).toEqual({ a: '2027-10-31T00:30:00Z', notes: [expect.stringContaining('the clock changes')] })
      // the time of a day stays with it: a day that is kept with midnight is this day
      expect(await only(`date '2027-07-01' as "a", date '2028-02-29' as "b"`, { a: { type: 'string', format: 'date' }, b: { type: 'string', format: 'date' } }, 'berlin')).toEqual({ a: '2027-07-01', b: '2028-02-29' })
      expect(await only(`date '-0044-03-15' as "a"`)).toMatchObject({ a: null })
    })

    test('each type, drafted into the map and then read with the shape of the draft', async () => {
      const shop = theShop()
      const types: Record<string, string[]> = {
        'number(19)': ['-5'], 'number(10,2)': ['1.5'], 'number(12,8)': ['1.23456789', '1.5'], number: ['7', '0.5'], binary_double: ['0.1', '3.3333333333333335'], binary_float: ['1.1', '3.3333333'], 'char(5)': ["'ab'"], clob: ["'x'"], 'nvarchar2(9)': ["n'ü'"],
        date: ["date '2027-03-31'", "timestamp '2027-03-31 14:00:00'"], 'timestamp(6)': ["timestamp '2027-03-31 14:00:00'"], 'timestamp(6) with time zone': ["timestamp '2027-03-31 14:00:00 +02:00'"], 'number(1) check (v in (0, 1))': ['1', '0'], "varchar2(9) check (v in ('open', 'paid'))": ["'open'"],
      }
      const said: Record<string, unknown> = {}
      for (const [index, [type, values]] of Object.entries(types).entries()) {
        const name = `"shop"."types_${index}"`
        await shop.run(`create table ${name} (id int primary key, ${type.replace(/\(v in/, '("v" in').replace(/^/, '"v" ')})`)
        for (const [at, value] of values.entries()) await shop.run(`insert into ${name} values (${at}, ${value})`)
        await shop.grant(`shop.types_${index}`)
        const look = await shop.connector.look('sales', 'warehouse', { needs: [{ kind: 'database', ref: 'warehouse', tables: [{ table: `shop.types_${index}`, isRead: true, columns: [{ name: 'v' }] }], query: null }], queries: [] })
        if (!look.ok) throw new Error(look.message)
        const shape = shapeOf(look.now.described.get(`shop.types_${index}`)!.columns.find((column) => column.name === 'v')!) as unknown as JsonObject
        const outcome = await read({ table: `shop.types_${index}`, columns: { v: 'v' }, order: [{ column: 'ID', direction: 'up' }], limit: 10 }, {}, { outputSchema: rows({ v: shape }) })
        said[type] = [shape.format ?? shape.type ?? null, ...(outcome.kind === 'done' ? [...(outcome.output as { v: unknown }[]).map(({ v }) => v), ...outcome.notes] : [outcome.message])]
      }
      const UTC = expect.stringContaining('taken as UTC')
      expect(said).toEqual({
        'number(19)': ['integer', -5], 'number(10,2)': ['decimal', '1.50'], 'number(12,8)': ['string', '1.23456789', '1.500000'], number: ['decimal', '7', '0.5'], binary_double: ['decimal', '0.1', '3.333333', expect.stringContaining('rounded to six')], binary_float: ['decimal', '1.1', '3.333333', expect.stringContaining('rounded to six')],
        'char(5)': ['string', 'ab'], clob: ['string', 'x'], 'nvarchar2(9)': ['string', 'ü'], date: ['date-time', '2027-03-31T00:00:00Z', '2027-03-31T14:00:00Z', UTC], 'timestamp(6)': ['date-time', '2027-03-31T14:00:00Z', UTC], 'timestamp(6) with time zone': ['date-time', '2027-03-31T12:00:00Z'],
        'number(1) check (v in (0, 1))': ['boolean', true, false], "varchar2(9) check (v in ('open', 'paid'))": ['string', 'open'],
      })
    }, 60_000)

    test('the values of a check, drafted into the map, are given as the draft writes them, and what the database only says of new rows is left out', async () => {
      const shop = theShop()
      await shop.run(`create table "shop"."states" ("id" int primary key, "state" varchar2(9) check ("state" in ('open', 'paid')), "short" char(6) check ("short" in ('new', 'old')), "word" nvarchar2(9) check ("word" in (n'größe', n'x')), "old" varchar2(9), "lowered" varchar2(9) check (lower("lowered") = 'open'), "other" varchar2(9) check (not ("other" in ('x', 'y'))))`)
      await shop.run(`insert into "shop"."states" values (1, 'open', 'new', n'größe', 'gone', 'Open', 'a')`)
      await shop.run(`alter table "shop"."states" add constraint old_states check ("old" in ('open', 'paid')) enable novalidate`)
      await shop.grant('shop.states')
      const look = await shop.connector.look('sales', 'warehouse', { needs: [{ kind: 'database', ref: 'warehouse', tables: [{ table: 'shop.states', isRead: true, columns: [] }], query: null }], queries: [] })
      if (!look.ok) throw new Error(look.message)
      const shapes = Object.fromEntries(look.now.described.get('shop.states')!.columns.map((column) => [column.name, shapeOf(column) as unknown as JsonObject]))
      expect(Object.fromEntries(Object.entries(shapes).map(([name, shape]) => [name, shape.enum ?? null]))).toEqual({ id: null, state: ['open', 'paid'], short: ['new', 'old'], word: ['größe', 'x'], old: null, lowered: null, other: null })
      expect(await read({ table: 'shop.states', columns: Object.fromEntries(Object.keys(shapes).map((name) => [name, name])), limit: 10 }, {}, { outputSchema: rows(shapes) })).toMatchObject({ kind: 'done', output: [{ id: 1, state: 'open', short: 'new', word: 'größe', old: 'gone', lowered: 'Open', other: 'a' }] })
    }, 20_000)

    test('a table that a read finds is there for the look, by whatever name, and names without quotes are kept in capitals', async () => {
      const shop = theShop()
      await shop.run('create table "shop".invoices (id number, "Total" number)')
      await shop.run(`grant select on "shop".invoices to ${shop.reader}`)
      await shop.run(`create synonym ${shop.reader}.other_name for "shop".invoices`)
      await shop.run(`create synonym ${shop.reader}.leads_nowhere for "shop".nothing`)
      const [there, gone] = [{ column: 'ID', is: 'there' }, { column: 'ID', is: 'gone' }] as const
      await expectSameTables(shop.connector, {
        'shop.INVOICES': there, OTHER_NAME: there, 'shop.tickets': { column: 'id', is: 'there' }, 'shop.invoices': gone, INVOICES: gone, 'shop.nothing': gone, other_name: gone,
        LEADS_NOWHERE: { column: 'ID', is: 'not known', read: 'no_table' }, 'SYS.ALL_TABLES': { column: 'OWNER', is: 'not known' },
      })
      // the hint for who writes the names as in a query
      expect(await read({ table: 'shop.invoices', columns: { id: 'ID' }, limit: 1 })).toMatchObject({ kind: 'refused', code: 'no_table', message: expect.stringContaining('Is it "SHOP.INVOICES"?') })
      expect(await read({ table: 'shop.INVOICES', columns: { id: 'id' }, limit: 1 })).toMatchObject({ kind: 'refused', code: 'no_column', message: expect.stringContaining('"ID"') })
    }, 30_000)

    test('a query of a person: other ways to write a text, no name, and words that are only names', async () => {
      expect(await read(query(`select q'[it's; :id]' as "id" from dual`), {})).toMatchObject({ kind: 'done', output: [{ id: "it's; :id" }] })
      expect(codeOf(await read(query('select count(*) from "shop"."tickets"'), {}, { outputSchema: null }))).toBe('refused bad_query')
      expect(await read(query('select count(*) as ID from "shop"."tickets"'), {}, { outputSchema: rows({ id: { type: 'integer' } }) })).toMatchObject({ kind: 'done', output: [{ id: 40 }] })
      expect(await read(query(`select "order_no" as "id" from "shop"."orders" where "lines" = :lines`), { lines: '7' })).toMatchObject({ kind: 'done', output: [{ id: 'r-3' }] })
      expect(await read(query('select 1 / 0 as "id" from dual'), {}, { outputSchema: null })).toMatchObject({ kind: 'refused', code: 'failed', message: expect.stringContaining('ORA-01476') })
    })

    test('a function that writes, behind a query, is stopped by the database', async () => {
      const shop = theShop()
      await shop.run(`create or replace function "shop".write_log return number authid definer is pragma autonomous_transaction; begin insert into "shop"."log" values (1, 'x'); commit; return 1; end;`)
      await shop.run('create or replace function "shop".write_here return number authid definer is begin insert into "shop"."log" values (1, \'x\'); return 1; end;')
      await shop.run(`grant execute on "shop".write_here to ${shop.reader}`)
      const free = (text: string) => read(query(text), {}, { outputSchema: null })
      expect(await free('select "shop".write_here as id from dual')).toMatchObject({ kind: 'refused', code: 'read_only' })
      // a transaction of its own is a door that only the missing right closes, and the inspection says so
      expect(codeOf(await free('select "shop".write_log as id from dual'))).toMatch(/^refused no_(column|access|table)$/)
      expect(await shop.run('select count(*) as n from "shop"."log"')).toEqual([{ N: 0 }])
      expect(await shop.connector.inspect('sales', 'warehouse')).toMatchObject({ ok: true, report: { canChange: null, warnings: expect.arrayContaining([expect.stringContaining('EXECUTE')]) } })
      await shop.run(`revoke execute on "shop".write_here from ${shop.reader}`)
    })

    describe('rules about rows (Virtual Private Database)', () => {
      const tickets: JsonObject = { table: 'shop.tickets', columns: { id: 'id', owner: 'owner' }, person: 'row_rules', order: [{ column: 'id', direction: 'up' }], limit: 100 }
      const TICKETS = { outputSchema: rows({ id: { type: 'integer' }, owner: text }) }
      const ownersOf = (outcome: ToolOutcome) => (outcome.kind === 'done' ? [...new Set((outcome.output as Array<{ owner: string }>).map(({ owner }) => owner))] : codeOf(outcome))
      const policy = (action: string) => theShop().run(`begin dbms_rls.${action}; end;`)

      test('two persons get different rows for the same read, by the rules of the database, and nobody gets any without them', async () => {
        const shop = theShop()
        await shop.run(`create or replace function "shop".own_rows (s varchar2, t varchar2) return varchar2 is begin return '"owner" = sys_context(''USERENV'', ''CLIENT_IDENTIFIER'')'; end;`)
        await policy(`add_policy(object_schema => '"shop"', object_name => '"tickets"', policy_name => 'own_tickets', function_schema => '"shop"', policy_function => 'own_rows', statement_types => 'SELECT')`)
        const both = (operation: JsonObject) => Promise.all([mia, ben].map(async (forPerson) => ownersOf(await read({ limit: 100, person: 'row_rules', ...operation }, {}, { ...TICKETS, forPerson }))))
        const each = [[mia], [ben]]
        const none = ['refused no_row_rules', 'refused no_row_rules']
        expect(await both(tickets)).toEqual(each)
        expect(await both({ ...tickets, table: 'shop.ticket_view' })).toEqual(each)
        expect(await both({ query: 'select "id", "owner" from "shop"."tickets"' })).toEqual(each)
        expect(await both({ query: `with t as (select * from "shop"."tickets") select t."id", t."owner" from t join "shop"."countries" c on c."code" = 'DE'` })).toEqual(each)
        expect(await both({ ...tickets, table: 'shop.open_notes' })).toEqual(none)
        expect(await both({ query: `select "id", "owner" from "shop"."open_notes" -- from "shop"."tickets"\n where "owner" <> ' from "shop"."tickets" '` })).toEqual(none)
        // no person: the rules let nobody through
        expect(await read({ ...tickets, person: undefined as unknown as string }, {}, TICKETS)).toMatchObject({ kind: 'done', output: [] })
        await policy(`enable_policy('"shop"', '"tickets"', 'own_tickets', false)`)
        try {
          expect(await both(tickets)).toEqual(none)
        } finally {
          await policy(`enable_policy('"shop"', '"tickets"', 'own_tickets', true)`)
        }
        expect(await both(tickets)).toEqual(each)
      }, 30_000)

      test('100 reads of two persons at the same time on five connections: nobody sees a row of the other, and nobody is left on one', async () => {
        const people = Array.from({ length: 100 }, (_, index) => (index % 2 === 0 ? mia : ben))
        const outcomes = await Promise.all(people.map((person) => read(tickets, {}, { ...TICKETS, forPerson: person, timeoutMs: 60_000 })))
        const seen = outcomes.map(ownersOf)
        expect(seen.filter((owners, at) => typeof owners !== 'string' && !Bun.deepEquals(owners, [people[at]]))).toEqual([])
        expect(seen.filter((owners) => typeof owners !== 'string').length).toBeGreaterThan(20)
        for (let at = 0; at < 10; at++) expect(await read({ query: `select sys_context('USERENV', 'CLIENT_IDENTIFIER') as "id" from dual`, limit: 1 }, {}, { outputSchema: null })).toMatchObject({ kind: 'done', output: [{ id: null }] })
      }, 30_000)

      test('a person whose name the database would cut is refused', async () => {
        expect(codeOf(await read(tickets, {}, { ...TICKETS, forPerson: `${'x'.repeat(70)}@acme.test` }))).toBe('refused no_person')
      })
    })

    test('a table that was just made, emptied or changed gives its rows', async () => {
      const shop = theShop()
      const fresh = async () => idsOf(await read({ table: 'shop.fresh', columns: { id: 'id' }, limit: 5 }, {}, { outputSchema: null }))
      await shop.run('create table "shop"."fresh" ("id" number(5))')
      await shop.grant('shop.fresh')
      expect(await fresh()).toEqual([])
      await shop.run('insert into "shop"."fresh" values (1)')
      expect(await fresh()).toEqual([1])
      await shop.run('create index "shop".fresh_ids on "shop"."fresh" ("id")')
      expect(await fresh()).toEqual([1])
      await shop.run('truncate table "shop"."fresh"')
      expect(await fresh()).toEqual([])
    }, 20_000)

    test('the choices of a draft hold for every row that a check lets in', async () => {
      const shop = theShop()
      const opened = openDatabase({ url: addressOf(shop), name: 'made' })!
      try {
        await tryMadeChecks({
        textTypes: ['varchar2(5)', 'char(5)', 'nvarchar2(5)', 'nchar(5)', 'varchar2(5 char)'],
        numberTypes: ['number(10)', 'number(5)', 'number(19)', 'number(5,1)', 'number', 'binary_double', 'number(1)'],
        name: shop.q,
        isNoName: (column) => column.includes('"'),
        madeOfText: (column) => [`lower(${column})`, `upper(${column})`, `trim(${column})`, `substr(${column}, 1, 1)`, `cast(${column} as char(9))`, `${column} || ''`, `nvl(${column}, 'a')`],
        madeOfNumber: (column) => [`abs(${column})`, `-${column}`, `cast(${column} as number(9, 1))`, `to_number(to_char(${column}))`, `${column} + 1`, `mod(${column}, 2)`],
        async createTable(table, column) {
          await shop.run(`create table ${shop.t(table)} ("id" number(9) generated always as identity primary key, ${column})`)
          await shop.grant(table)
        },
        insert: (table, column, value) => shop.run(`insert into ${shop.t(table)} (${column}) values (:1)`, [value]),
        isNoCheck: () => false,
        // the check, a text that is no number, and one that is too long
        isNoValue: (error) => /^ORA-(?:02290|01722|12899|01438)/.test((error as Error).message),
        }, opened.reader, shop.connector)
      } finally {
        await opened.close()
      }
    // 60 tables with their rows: less than a minute on a fast machine, and more than 90 seconds on GitHub's
    }, 240_000)
  },
)
