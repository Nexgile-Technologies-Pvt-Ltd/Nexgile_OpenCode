/** What only MySQL and MariaDB do, beside the tests of every system: `mysql.container.ts` and `mariadb.container.ts` run them. */
import { describe, expect, test } from 'bun:test'
import { shapeOf } from '@nexgile/agent-ontology/from-sql'
import type { JsonObject } from '../../../contracts/index.ts'
import { randomFrom } from '../../../testing/random.ts'
import { comparedBy } from '../mysql.ts'
import { openDatabase } from '../catalogue.ts'
import { acrossByChance, besidePostgres, numbersByChance } from './across-by-chance.ts'
import { askedReadTests, askedShopOf } from './asked-read-tests.ts'
import { tryMadeChecks } from './made-checks.ts'
import { reachTests } from './reach-tests.ts'
import { addressOf, codeOf, expectSameTables, idsOf, query, startSystem, systemTests } from './system-tests.ts'
import type { SystemShop } from './systems-world.ts'
import { TEXTS } from './told-before.ts'
import { callOf, rows } from './world.ts'

const numberOf = (error: unknown): number => Number((error as { errno?: number }).errno)
const day = '2027-01-01'
const moment = '2027-01-01T10:00:00'

export function mysqlTests(system: 'mysql' | 'mariadb'): void {
  const openAsked = async () => { const started = await startSystem(system)(); return askedShopOf(await started.openShop(), () => started.stop()) }
  askedReadTests(system, openAsked)
  reachTests(system, openAsked)
  acrossByChance(`${system} and a PostgreSQL`, besidePostgres(openAsked))
  acrossByChance(`${system} and a PostgreSQL, with strange values`, besidePostgres(openAsked), { odd: 'plain' })
  acrossByChance(`${system} and a PostgreSQL, with amounts of 14 digits`, besidePostgres(openAsked), { odd: 'large' })
  acrossByChance(`${system} and a PostgreSQL, with strange days`, besidePostgres(openAsked), { odd: 'days' })
  acrossByChance(`${system} and a PostgreSQL, with wide numbers`, besidePostgres(openAsked), { odd: 'wide' })
  acrossByChance(`${system} and a PostgreSQL, with cents and thousands`, besidePostgres(openAsked), { isKept: true })
  acrossByChance(`${system} and a PostgreSQL, with an exchange rate in each row`, besidePostgres(openAsked), { isRated: true })
  acrossByChance(`${system} and a PostgreSQL, with customers whom only a match knows`, besidePostgres(openAsked), { matched: 'erp' })
  acrossByChance(`${system} and a PostgreSQL, with customers who have an old and a new number`, besidePostgres(openAsked), { kind: 'moved' })
  numbersByChance(`${system} and a PostgreSQL`, besidePostgres(openAsked), { ignoresCase: true })
  numbersByChance(`${system} and a PostgreSQL, with cents and thousands`, besidePostgres(openAsked), { ignoresCase: true, isKept: true })
  const isMariaDb = system === 'mariadb'
  const accountOf = (shop: SystemShop) => shop.run(`select id from information_schema.processlist where user = '${shop.reader}'`)
  systemTests(
    {
      system,
      start: startSystem(system),
      howToRead: /Make an account that can only read: create user .*grant select/,
      readsNothing: null,
      missingIs: 'no_access',
      noDatabaseIs: 'no_login',
      refusesWrite: '1792',
      version: isMariaDb ? /^MariaDB (10\.([6-9]|1\d)|1[1-9])\./ : /^MySQL (8|9)\./,
      longest: 65,
      marks: 'as `c0`',
      slow: (name) => `select '${name}' as id, sum(a.id * b.id * c.id * d.id * e.id * f.id) as n from ${['a', 'b', 'c', 'd', 'e', 'f'].map((as) => `shop.tickets ${as}`).join(', ')}`,
      working: async (shop) => Number((await shop.run(`select count(*) as n from information_schema.processlist where user = '${shop.reader}' and command in ('Query', 'Execute')`))[0]!.n),
      async kill(shop) {
        for (const row of await accountOf(shop)) await shop.run(`kill ${Number(Object.values(row)[0])}`)
      },
      again: {
        'datetime(6)': ['2027-07-01T12:00:00.123456', '2027-07-01T12:00:00.123457', '9999-12-30T23:59:59.999999', '1753-01-01T00:00:00'], datetime: ['2027-07-01T12:00:00', '2027-07-01T12:00:01'], 'datetime(3)': ['2027-07-01T12:00:00.123', '2027-07-01T12:00:00.12'],
        'timestamp(6) null': ['2027-07-01T12:00:00.123456', '1970-01-01T00:00:01'], date: ['2027-07-01', '1000-01-01', '9999-12-31', '2028-02-29'], 'time(6)': ['14:00:00.123456', '00:00'], time: ['14:00:01'], year: ['2027', '1999'],
        double: ['0.1', '1e20', '1e-7', '-3.5'], float: ['0.1', '1.1', '16777216'], 'decimal(38,10)': ['1234567890123456789012345678.0123456789', '0.1'], 'decimal(65,0)': ['9'.repeat(65)], bigint: ['9007199254740993', '-1'], 'bigint unsigned': ['18446744073709551615'], boolean: ['1', '0'], 'bit(1)': ['1', '0'], 'bit(12)': ['7', '4095'],
        'varchar(50)': ['Größe ', 'a%b_[c]', "it's", '你好 🧾', 'ẞ', 'ﬁn', 'a|b', 'a\\b'], 'varchar(50) character set latin1': ['Größe', 'x\ty', 'OPEN'], 'varchar(50) character set latin1 collate latin1_german1_ci': ['Größe', 'OPEN'], 'varchar(50) character set utf8mb3 collate utf8mb3_unicode_ci': ['Größe ', 'Łódź', "it's"], 'char(9)': ['ab', ' ab'], longtext: ['Text'], "enum('open','paid')": ['open', 'paid'], "set('a','b')": ['a,b', 'b'],
        'varchar(20) collate utf8mb4_bin': ['Ab', 'ab'], ...(isMariaDb ? { inet6: ['2001:db8::ff00:42:8329'] } : { 'varchar(20) collate utf8mb4_0900_as_cs': ['Ab', 'ab', 'ab '] }),
      },
      told: {
        tinyint: ['1', '7'], 'tinyint(1)': ['1', '0'], bigint: ['0'], 'decimal(10,2)': ['1.5', '1'], 'decimal(12,0)': ['1'], double: ['1.5', '1'], float: ['1.5', '1'], 'bit(1)': ['1', '0'], 'bit(5)': ['3'], 'varchar(40)': TEXTS, longtext: TEXTS, 'char(40)': TEXTS, date: [day], 'time(0)': ['14:00'],
        'datetime(6)': [day, moment], datetime: [day, moment], 'timestamp null': [day, moment], 'varbinary(10)': ['x'], json: ['{"a": 1}', '[1]', '"x"'], year: ['2027'], "enum('a','b')": ['a'], point: ['point(1, 1)'],
      },
      unclear: ['json', 'varbinary(10)', 'point', "enum('a','b')", 'bit(5)'],
      literal: (type, value) => (type === 'point' ? value : /^bit/.test(type) ? `cast('${value}' as unsigned)` : `'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`),
      // a sign that has no width is none for the newest orders of letters, and a query of a person compares as the server does
      alsoFound: async (shop, value) => (value === '\u202er-1' && (!isMariaDb || /^(11\.([6-9]|\d\d)|1[2-9])\./.test(String((await shop.run('select version() as version'))[0]!.version))) ? ['r-1'] : []),
      changing: () => [
        "select 1 as id insert into shop.log values (1, 'x')", 'select id from shop.log for update', 'select id from shop.log lock in share mode', "select id into outfile '/tmp/a' from shop.log", 'select id into @a from shop.log', 'delete from shop.log', 'call shop.nothing()', "update shop.log set owner = 'x'", 'create table shop.copy (id int)',
        'select 1 as id /*!80000 , (select 2) */', 'select /*+ SET_VAR(max_execution_time = 0) */ 1 as id', "select 1 as id # it's", 'select 1 --1 as id', 'set @a = 1', "load data infile 'a' into table shop.log", 'handler shop.log open', "select id from shop.log where owner = '\\' or 1 = 1 -- '", "select 'a\\\\\\'b' as id", 'select 1 as id; delete from shop.log', "select '' as id' ; delete from shop.log -- '",
      ],
      rights: () => [
        ['plain', 'done', 'grant select on shop.log to $user'],
        ['one_table', 'INSERT on shop.log', 'grant insert on shop.log to $user'],
        ['one_column', 'UPDATE on shop.log', 'grant update (owner) on shop.log to $user'],
        ['one_schema', 'UPDATE on ', 'grant select, update on shop.* to $user'],
        ['another_schema', 'DELETE on ', 'grant delete on `else%`.* to $user'],
        ['whole', 'DROP on the whole server', 'grant drop on *.* to $user'],
        ['administrator', 'on the whole server', 'grant all on *.* to $user'],
        ['files', 'FILE on the whole server', 'grant file on *.* to $user'],
        ['by_role', 'INSERT on shop.log', 'create or replace role changers_of_shop', 'grant insert on shop.log to changers_of_shop', 'grant changers_of_shop to $user', isMariaDb ? 'set default role changers_of_shop for $user' : 'set default role changers_of_shop to $user'].map((line) => (isMariaDb ? line : line.replace('create or replace role', 'create role if not exists'))) as [string, string, ...string[]],
      ],
    },
    (theShop, read) => {
      const only = async (list: string, schema: JsonObject | null = null, connection = 'warehouse'): Promise<unknown> => {
        const outcome = await read(query(`select ${list}`), {}, { outputSchema: schema === null ? null : rows(schema), connection })
        return outcome.kind === 'done' ? { ...(outcome.output as JsonObject[])[0], ...(outcome.notes.length > 0 && { notes: outcome.notes }) } : `${codeOf(outcome)}: ${outcome.message}`
      }
      const amount = { type: 'string', format: 'decimal' }

      test('exact numbers are texts with every digit', async () => {
        expect(await only("cast('123456789012345678901234567890.12' as decimal(38, 2)) as a, cast(9223372036854775807 as signed) as c, cast(5 as signed) as d, cast(0.1 as decimal(9, 2)) + 0.2 as e, cast(-0.000001 as decimal(9, 6)) as f, cast('99999999999999999999999999999999999999' as decimal(38, 0)) as g, cast(18446744073709551615 as unsigned) as h")).toEqual({
          a: '123456789012345678901234567890.12', c: '9223372036854775807', d: 5, e: '0.30', f: '-0.000001', g: '9'.repeat(38), h: '18446744073709551615',
        })
        expect(await only('0.1e0 as a, 1e20 as b, 1e-7 as c, 3e0 as d')).toEqual({ a: '0.1', b: '100000000000000000000', c: '0.0000001', d: '3' })
        expect(await only('5 as a, 5.00 as b, 4711 as c, 2 > 1 as d', { a: amount, b: { type: 'integer' }, c: { type: 'string' }, d: { type: 'boolean' } })).toEqual({ a: '5', b: 5, c: '4711', d: true })
      })

      test('times have a zone, days have none, and a day without a month is no day', async () => {
        const shop = theShop()
        shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: shop.secret }
        expect(await only("cast('1000-01-01' as date) as b, cast('14:30' as time) as d, cast('9999-12-31' as date) as e, cast('2028-02-29' as date) as f, cast(null as date) as g")).toEqual({ b: '1000-01-01', d: '14:30:00', e: '9999-12-31', f: '2028-02-29', g: null })
        expect(await only("cast('1753-01-01 12:00:00' as datetime) as a")).toEqual({ a: '1753-01-01T12:00:00Z', notes: [expect.stringContaining('taken as UTC')] })
        expect(await only("cast('2027-07-01 12:00:00' as datetime) as a, cast('2027-01-01 12:00:00.5' as datetime(6)) as b", null, 'berlin')).toEqual({ a: '2027-07-01T10:00:00Z', b: '2027-01-01T11:00:00.5Z' })
        expect(await only("cast('2027-10-31 02:30:00' as datetime) as a", null, 'berlin')).toEqual({ a: '2027-10-31T00:30:00Z', notes: [expect.stringContaining('the clock changes')] })
        await shop.run(`create table shop.zeros (id int primary key, d date, m datetime, t time)`)
        await shop.grant('shop.zeros')
        await shop.run(`set session sql_mode = ''; insert into shop.zeros values (1, '0000-00-00', '0000-00-00 00:00:00', '-01:30:00'), (2, '2027-02-00', '2027-00-01 10:00:00', '100:00:00'); set session sql_mode = default`)
        const zeros = (columns: JsonObject) => read({ table: 'shop.zeros', columns, order: [{ column: 'id', direction: 'up' }], limit: 5 }, {}, { outputSchema: null })
        // nobody makes another day of it, or none at all: the read says that it is not one
        for (const column of ['d', 'm', 't']) expect({ column, code: codeOf(await zeros({ v: column })) }).toEqual({ column, code: expect.stringMatching(/^(done|refused bad_answer)$/) as unknown as string })
      })

      test('each type, drafted into the map and then read with the shape of the draft', async () => {
        const shop = theShop()
        const types: Record<string, string[]> = {
          bigint: ['-5'], 'decimal(10,2)': ['1.5'], 'decimal(12,0)': ['7'], 'decimal(12,8)': ['1.23456789', '1.5'], double: ['0.1', '3.3333333333333335'], float: ['1.1', '3.3333333'], 'tinyint(1)': ['1', '0'], 'char(5)': ['ab'], longtext: ['x'], json: ['{"a": 1}'],
          date: ['2027-03-31'], 'time(6)': ['14:00', '14:00:00.123456'], 'datetime(6)': ['2027-03-31T14:00:00'], 'timestamp(6) null': ['2027-03-31T14:00:00'], "enum('open','paid')": ['open'],
        }
        const said: Record<string, unknown> = {}
        for (const [index, [type, values]] of Object.entries(types).entries()) {
          await shop.run(`create table shop.types_${index} (id int primary key, v ${type}); insert into shop.types_${index} values ${values.map((value, at) => `(${at}, '${value}')`).join(', ')}`)
          await shop.grant(`shop.types_${index}`)
          const look = await shop.connector.look('sales', 'warehouse', { needs: [{ kind: 'database', ref: 'warehouse', tables: [{ table: `shop.types_${index}`, isRead: true, columns: [{ name: 'v' }] }], query: null }], queries: [] })
          if (!look.ok) throw new Error(look.message)
          const shape = shapeOf(look.now.described.get(`shop.types_${index}`)!.columns.find(({ name }) => name === 'v')!) as unknown as JsonObject
          const outcome = await read({ table: `shop.types_${index}`, columns: { v: 'v' }, order: [{ column: 'id', direction: 'up' }], limit: 10 }, {}, { outputSchema: rows({ v: shape }) })
          said[type] = [shape.format ?? shape.type ?? null, ...(outcome.kind === 'done' ? [...(outcome.output as { v: unknown }[]).map(({ v }) => v), ...outcome.notes] : [outcome.message])]
        }
        expect(said).toEqual({
          bigint: ['integer', -5], 'decimal(10,2)': ['decimal', '1.50'], 'decimal(12,0)': ['integer', 7], 'decimal(12,8)': ['string', '1.23456789', '1.500000'], double: ['decimal', '0.1', '3.333333', expect.stringContaining('rounded to six')], float: ['decimal', '1.1', '3.333333', expect.stringContaining('rounded to six')],
          'tinyint(1)': ['boolean', true, false], 'char(5)': ['string', 'ab'], longtext: ['string', 'x'], json: [expect.anything(), expect.anything()], date: ['date', '2027-03-31'], 'time(6)': ['time', '14:00:00', '14:00:00.123456'],
          'datetime(6)': ['date-time', '2027-03-31T14:00:00Z', expect.stringContaining('taken as UTC')], 'timestamp(6) null': ['date-time', '2027-03-31T14:00:00Z'], "enum('open','paid')": ['string', 'open'],
        })
      }, 30_000)

      test('the values of a check, drafted into the map, are given as the draft writes them', async () => {
        const shop = theShop()
        await shop.run(`create table shop.states (id int primary key,
            state varchar(9) check (state in ('open', 'paid')), short char(6) check (short in ('new', 'old')), exact varchar(9) collate utf8mb4_bin check (exact in ('open', 'paid')),
            word varchar(9) check (word in ('größe', 'x')), kind enum('Big', 'small', 'it''s', 'a\\\\b'), lowered varchar(9) check (lower(lowered) = 'open'), other varchar(9) check (not (other in ('x', 'y'))),
            signs varchar(9) check (signs in ('it''s', 'a\\\\b', '€', '退款', '🧾')));
          insert into shop.states values (1, 'open', 'new', 'open', 'größe', 'Big', 'open', 'a', 'it''s'), (2, 'OPEN', 'NEW', 'paid', 'Größe', 'small', 'Open', 'b', 'a\\\\b'), (3, 'Paid', 'Old', 'open', 'GRÖßE', 'it''s', null, null, '€'), (4, null, null, null, 'X', 'a\\\\b', null, null, '🧾')`)
        await shop.grant('shop.states')
        const look = await shop.connector.look('sales', 'warehouse', { needs: [{ kind: 'database', ref: 'warehouse', tables: [{ table: 'shop.states', isRead: true, columns: [] }], query: null }], queries: [] })
        if (!look.ok) throw new Error(look.message)
        const shapes = Object.fromEntries(look.now.described.get('shop.states')!.columns.map((column) => [column.name, shapeOf(column) as unknown as JsonObject]))
        expect(Object.fromEntries(Object.entries(shapes).map(([name, shape]) => [name, shape.enum ?? null]))).toEqual({ id: null, state: ['open', 'paid'], short: ['new', 'old'], exact: ['open', 'paid'], word: ['größe', 'x'], kind: ['Big', 'small', "it's", 'a\\b'], lowered: null, other: null, signs: ["it's", 'a\\b', '€', '退款', '🧾'] })
        const outcome = await read({ table: 'shop.states', columns: Object.fromEntries(Object.keys(shapes).map((name) => [name, name])), order: [{ column: 'id', direction: 'up' }], limit: 10 }, {}, { outputSchema: rows(shapes) })
        expect(outcome).toMatchObject({ kind: 'done', output: [
          { id: 1, state: 'open', short: 'new', exact: 'open', word: 'größe', kind: 'Big', lowered: 'open', other: 'a', signs: "it's" },
          { id: 2, state: 'open', short: 'new', exact: 'paid', word: 'größe', kind: 'small', lowered: 'Open', other: 'b', signs: 'a\\b' },
          { id: 3, state: 'paid', short: 'old', exact: 'open', word: 'größe', kind: "it's", lowered: null, other: null, signs: '€' },
          { id: 4, state: null, short: null, exact: null, word: 'x', kind: 'a\\b', lowered: null, other: null, signs: '🧾' },
        ] })
        expect(outcome.kind === 'done' && outcome.notes.length).toBe(3)
      })

      test('what is one value for a collation here is one for the server too', async () => {
        const shop = theShop()
        const LETTERS = ['a', 'A', 'b', 'B', 'e', 'E', 'é', 'É', 'ß', 'ss', 'SS', 'ü', 'Ü', 'i', 'I', 'ø', 'Ø', 'æ', 'Æ', 'ç', 'c', 'ñ', 'n', 'σ', 'ς', 'Σ', 'ı', 'İ', 'ж', 'Ж', 'й', 'и', '1', '2', '-', '_', ' ', ' ', '你', 'か']
        const { below, pick } = randomFrom(11)
        const word = () => Array.from({ length: 1 + below(3) }, () => pick(LETTERS))
        const pairs = Array.from({ length: 2_000 }, (): [string, string] => {
          const a = word()
          const b = below(4) === 0 ? word() : [...a.map((one) => [one, one.toUpperCase(), one.toLowerCase(), one.normalize('NFD')[0]!][below(4)]!), ...(below(4) === 0 ? [' '] : [])]
          return [a.join(''), b.join('')]
        })
        const collations = ['utf8mb4_general_ci', 'utf8mb4_unicode_ci', 'utf8mb4_unicode_520_ci', 'utf8mb4_bin', 'utf8mb4_swedish_ci', 'utf8mb4_danish_ci', 'utf8mb4_turkish_ci', 'utf8mb4_german2_ci', ...(isMariaDb ? ['utf8mb4_nopad_bin', 'utf8mb4_unicode_nopad_ci'] : ['utf8mb4_0900_ai_ci', 'utf8mb4_0900_as_ci', 'utf8mb4_0900_as_cs', 'utf8mb4_0900_bin', 'utf8mb4_de_pb_0900_ai_ci', 'utf8mb4_tr_0900_ai_ci'])]
        for (const collation of collations) {
          const form = comparedBy(collation)
          const said = await shop.run(`select n, convert(a using utf8mb4) collate ${collation} = convert(b using utf8mb4) collate ${collation} as same from json_table(?, '$[*]' columns (n for ordinality, a varchar(20) character set utf8mb4 path '$[0]', b varchar(20) character set utf8mb4 path '$[1]')) j order by n`, [JSON.stringify(pairs)])
          expect(said).toHaveLength(pairs.length)
          // what counts as one value here and not there would be a wrong answer. What only the server takes for one is said as another value
          // "aa" is one letter in Danish and "aA" is two, which nobody writes
          const wrong = pairs.filter(([a, b], n) => form(a) === form(b) && Number(said[n]!.same) !== 1 && !(collation.includes('danish') && /aA/.test(a + b)))
          expect({ collation, wrong }).toEqual({ collation, wrong: [] })
          expect(said.filter(({ same }) => Number(same) === 1).length).toBeGreaterThan(200)
        }
      }, 30_000)

      test('a table that a read finds is there for the look, by whatever name, and one that it does not find is not', async () => {
        const shop = theShop()
        const [there, gone] = [{ column: 'id', is: 'there' }, { column: 'id', is: 'gone' }] as const
        await expectSameTables(shop.connector, {
          'shop.tickets': there, tickets: there, '"tickets"': there, 'shop.ticket_view': there,
          'shop.nothing': { ...gone, read: 'no_access' }, nothing: { ...gone, read: 'no_access' }, '`shop`.`tickets`': { ...gone, read: 'no_access' },
          'information_schema.TABLES': { column: 'TABLE_NAME', is: 'not known' },
        })
      })

      test('a text of a comparison with a number, which MySQL would take for 0, is refused in a query too', async () => {
        const free = (text: string, input: JsonObject) => read(query(text), input, { outputSchema: null })
        expect(codeOf(await free('select order_no as id from shop.orders where `lines` = :lines', { lines: 'r-1' }))).toBe('refused bad_input')
        expect(codeOf(await free('select order_no as id from shop.orders where `lines` = :lines', { lines: '7' }))).toBe('done')
        expect(idsOf(await free('select order_no as id from shop.orders where `lines` = :lines', { lines: 7 }))).toEqual(['r-3'])
      })

      describe('rules about rows', () => {
        test('there are none, and a call that counts on them is refused', async () => {
          expect(codeOf(await read({ table: 'shop.tickets', columns: { id: 'id' }, person: 'row_rules', limit: 5 }, {}, { forPerson: 'mia@acme.test' }))).toBe('refused no_row_rules')
        })
      })

      test('the choices of a draft hold for every row that a check lets in', async () => {
        const shop = theShop()
        const opened = openDatabase({ url: addressOf(shop), name: 'made' })!
        try {
          await tryMadeChecks({
            textTypes: ['varchar(5)', 'char(5)', 'varchar(5) collate utf8mb4_bin', 'varchar(5) collate utf8mb4_general_ci', 'tinytext', 'varchar(5) character set latin1'],
            numberTypes: ['int', 'smallint', 'bigint', 'decimal(5,0)', 'decimal(5,1)', 'double', 'boolean'],
            name: shop.q,
            madeOfText: (column) => [`lower(${column})`, `upper(${column})`, `trim(${column})`, `left(${column}, 1)`, `cast(${column} as char(9))`, `concat(${column}, '')`, `coalesce(${column}, 'a')`, `${column} collate utf8mb4_bin`, `binary ${column}`],
            madeOfNumber: (column) => [`abs(${column})`, `-${column}`, `cast(${column} as decimal(9, 1))`, `cast(cast(${column} as char(9)) as signed)`, `${column} + 1`, `${column} % 2`],
            async createTable(table, column) {
              await shop.run(`create table ${table} (id int auto_increment primary key, ${column})`)
              await shop.grant(table)
            },
            insert: (table, column, value) => shop.run(`insert into ${table} (${column}) values (?)`, [value]),
            // two orders of letters in one comparison
            isNoCheck: (error) => [1253, 1267, 1270].includes(numberOf(error)),
            // the check, a text that is no number, and one that is too long
            isNoValue: (error) => [3819, 4025, 1366, 1265, 1406, 1264, 1292].includes(numberOf(error)),
          }, opened.reader, shop.connector)
        } finally {
          await opened.close()
        }
      }, 90_000)

      test('a text with letters that an old table does not have is in none of its rows, and is no failure', async () => {
        const shop = theShop()
        await shop.run('create table shop.letters (id int, old varchar(50) character set latin1 collate latin1_german1_ci, wide varchar(50) character set utf8mb3 collate utf8mb3_unicode_ci)')
        await shop.run("insert into shop.letters values (1, 'Zug?17', 'Zug?17'), (2, 'Zug-17', 'Zug-17')")
        await shop.grant('shop.letters')
        const rowsWith = async (column: string, is: string, more: JsonObject) => {
          const outcome = await shop.connector.read(callOf({ table: 'shop.letters', columns: { id: 'id' }, where: [{ column, is, ...more }], order: [{ column: 'id', direction: 'up' }], limit: 5 }, {}, { outputSchema: null }))
          return outcome.kind === 'done' ? (outcome.output as Array<{ id: number }>).map(({ id }) => id) : outcome.message
        }
        for (const column of ['old', 'wide']) for (const value of ['Zug🧾17', '🧾']) {
          expect([column, value, await rowsWith(column, 'equals', { value }), await rowsWith(column, 'begins_with', { value }), await rowsWith(column, 'not_equals', { value }), await rowsWith(column, 'one_of', { value: [value, 'Zug-17'] })]).toEqual([column, value, [], [], [1, 2], [2]])
        }
        await shop.run('drop table shop.letters')
      }, 20_000)

      test('a table that another program holds is waited for no longer than the read may take', async () => {
        const shop = theShop()
        await shop.run('create table shop.held (id int)')
        await shop.grant('shop.held')
        await shop.run('lock tables shop.held write')
        try {
          const begin = Date.now()
          expect(codeOf(await shop.connector.read(callOf({ table: 'shop.held', columns: { id: 'id' }, limit: 1 }, {}, { outputSchema: null, timeoutMs: 1_000 })))).toMatch(/^not_known (timeout|conflict)$/)
          expect(Date.now() - begin).toBeLessThan(3_000)
        } finally {
          await shop.run('unlock tables')
        }
      }, 10_000)
    },
  )
}
