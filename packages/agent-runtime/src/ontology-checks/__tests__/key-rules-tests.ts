/**
 * The key rules of two sources on real servers (ONE-2): the leading one is a PostgreSQL, and the other one is the system of the test. Both write the same customers in their own way.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { findKeyRule, findKeyRules, keyBy, keyQuestions, proposeThings, sayMeeting, sayThing, WITH_A_WARNING, type KeyEnd, type Meeting, type Source as KnownSource, type Split } from '@nexgile/agent-ontology/across'
import type { SqlConnection, SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL } from '@nexgile/agent-ontology/questions'
import { SQL } from 'bun'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import type { MeaningsServer } from './meanings-tests.ts'

interface Types { text: (length: number) => string; int: string; float: string; fixed: (length: number) => string; day: string }
const POSTGRES: Types = { text: (n) => `varchar(${n})`, int: 'int', float: 'double precision', fixed: (n) => `char(${n})`, day: 'date' }
const TYPES: Record<SqlEngine, Types> = {
  postgresql: POSTGRES, mysql: { ...POSTGRES, float: 'double' }, mariadb: { ...POSTGRES, float: 'double' },
  sqlserver: { ...POSTGRES, text: (n) => `nvarchar(${n})`, float: 'float' },
  oracle: { text: (n) => `varchar2(${n} char)`, int: 'number(9)', float: 'binary_double', fixed: (n) => `char(${n} char)`, day: 'date' },
  bigquery: { text: (n) => `string(${n})`, int: 'int64', float: 'float64', fixed: (n) => `string(${n})`, day: 'date' },
  databricks: { ...POSTGRES, float: 'double' }, redshift: POSTGRES, snowflake: { ...POSTGRES, float: 'float' },
}
/** There a backslash in a text is written twice. */
const DOUBLED: ReadonlySet<SqlEngine> = new Set(['mysql', 'mariadb', 'databricks', 'bigquery', 'snowflake', 'redshift'])
const pad = (n: number | string, length: number) => String(n).padStart(length, '0')

/** A source of the test: its tables, and every statement that it was asked. */
interface Source {
  engine: SqlEngine
  name: string
  asked: string[]
  table(name: string, columns: Record<string, string>, rows: readonly (readonly (string | number | bigint | null)[])[], days?: readonly string[]): Promise<void>
  end(table: string, columns: string[], more?: Partial<KeyEnd>): Promise<KeyEnd>
  run(text: string): Promise<unknown>
  schema: string
}

function sourceOf(engine: SqlEngine, name: string, server: MeaningsServer, opened: OpenedDatabase): Source {
  const asked: string[] = []
  const connection: SqlConnection = { query: (text, values) => { asked.push(text); return opened.connection.query(text, values) } }
  const q = QUESTION_SQL[engine].quoted
  const place = (table: string) => `${q(server.schema)}.${q(table)}`
  const cell = (value: string | number | bigint | null) => (value === null ? 'null' : typeof value !== 'string' ? String(value) : `${engine === 'sqlserver' ? 'N' : ''}'${(DOUBLED.has(engine) ? value.replaceAll('\\', '\\\\') : value).replaceAll("'", engine === 'bigquery' || engine === 'databricks' ? "\\'" : "''")}'`)
  return {
    engine, name, asked, schema: server.schema, run: (text) => server.run(text),
    async table(table, columns, rows, days = []) {
      await server.run(`create table ${place(table)} (${Object.entries(columns).map(([column, type]) => `${q(column)} ${type}`).join(', ')})`)
      const into = `insert into ${place(table)} (${Object.keys(columns).map(q).join(', ')})`
      for (let at = 0; at < rows.length; at += 500) {
        const some = rows.slice(at, at + 500).map((row) => row.map((value, column) => (days.includes(Object.keys(columns)[column]!) && engine !== 'sqlserver' ? `date ${cell(value)}` : cell(value))).join(', '))
        await server.run(engine === 'oracle' ? `${into} ${some.map((row) => `select ${row} from dual`).join(' union all ')}` : `${into} values ${some.map((row) => `(${row})`).join(', ')}`)
      }
    },
    async end(table, columns, more = {}) {
      const { tables } = await opened.reader.describe([{ schema: server.schema, name: table }])
      if (!tables[0]) throw new Error(`There is no table ${table}.`)
      return { source: name, ask: keyQuestions(connection, engine), table: tables[0], columns, ...more }
    },
  }
}
const open = (server: MeaningsServer, name: string): OpenedDatabase => (typeof server.url === 'string' ? openDatabase({ url: server.url, name, timeoutMs: 20_000 })! : server.url())

/** `large`: rows of the two large tables (`TEST_KEY_ROWS=5000000` tries more, with `TEST_KEY_PRIMARY=1` where the limit of 30 seconds is too short for it). Null for a made-up warehouse, whose rows come one by one. */
export function keyRuleTests(engine: SqlEngine, start: () => Promise<MeaningsServer>, large: number | null = Number(process.env.TEST_KEY_ROWS ?? 300_000)): void {
  const types = TYPES[engine]
  const id = randomBytes(3).toString('hex')
  // Databricks keeps no capitals and no blanks in the name of a table
  const t = (name: string) => `${engine === 'databricks' ? name.toLowerCase().replace(/[^a-z0-9]/g, '_') : name}_${id}`
  describe(`key rules between a PostgreSQL and ${engine}`, () => {
    let [crm, erp]: [Source, Source] = [undefined!, undefined!]
    const close: (() => Promise<void>)[] = []
    beforeAll(async () => {
      const database = await createTestDatabase({ migrate: false, report: false })
      const admin = new SQL(database.url, { max: 1 })
      const lead: MeaningsServer = { url: database.url, schema: 'public', run: (text) => admin.unsafe(text), close: async () => { await admin.close(); await database.drop() } }
      const server = await start()
      const [left, right] = [open(lead, 'crm'), open(server, 'erp')]
      close.push(() => left.close(), () => right.close(), () => lead.close(), () => server.close());
      [crm, erp] = [sourceOf('postgresql', 'CRM', lead, left), sourceOf(engine, 'ERP', server, right)]
    }, 240_000)
    afterAll(async () => { for (const one of close) await one() }, 60_000)

    const customers = Array.from({ length: 900 }, (_, at) => 4_000 + at * 37)
    const expectRule = (meeting: Meeting) => { if (!meeting.ok) throw new Error(JSON.stringify(meeting)); return meeting }

    test('C-004711 and 0000004711, as texts, as a number and out of a spreadsheet', async () => {
      await crm.table(t('accounts'), { account_no: 'varchar(20)' }, [...customers.map((n) => [`C-${pad(n, 6)}`]), [null], [''], ['  ']])
      const known = [...customers.slice(0, 870), ...Array.from({ length: 30 }, (_, at) => 900_001 + at * 11)]
      await erp.table(t('KNA1'), { KUNNR: types.text(10), 'no as number': types.int, 'of a sheet': types.float, fixed: types.fixed(12) }, known.map((n) => [pad(n, 10), n, n, String(n)]))
      const lead = await crm.end(t('accounts'), ['account_no'])
      for (const column of ['KUNNR', 'no as number', 'of a sheet', 'fixed']) {
        const met = expectRule(await findKeyRule(lead, await erp.end(t('KNA1'), [column])))
        expect({ column, lead: keyBy(met.lead, ['C-004711']), other: keyBy(met.other, [column === 'KUNNR' ? '0000004711' : '4711']) }).toEqual({ column, lead: '4711', other: '4711' })
        expect(met.proof).toEqual({
          lead: { source: 'CRM', rows: 903, empty: 3, long: 0, keys: 900, looked: 900, one: 870, none: 30, several: 0, same: 0, sameOf: 900 },
          other: { source: 'ERP', rows: 900, empty: 0, long: 0, keys: 900, looked: 900, one: 870, none: 30, several: 0, same: 0, sameOf: 900 }, all: true,
        })
      }
    }, 60_000)

    test('a table whose key the database itself sees to is asked without groups, and answers the same', async () => {
      await crm.table(t('keyed'), { no: 'varchar(20) primary key' }, customers.map((n) => [`C-${pad(n, 6)}`]))
      const lead = await crm.end(t('keyed'), ['no'])
      const asked = crm.asked.length
      const met = expectRule(await findKeyRule(lead, await erp.end(t('KNA1'), ['KUNNR'])))
      expect(met.proof.lead).toEqual({ source: 'CRM', rows: 900, empty: 0, long: 0, keys: 900, looked: 900, one: 870, none: 30, several: 0, same: 0, sameOf: 900 })
      expect(crm.asked[asked]).not.toContain('group by')
    }, 60_000)

    test('a name of a table that is none, and values that say something in SQL: they are values', async () => {
      const odd = ["O'Hara-1", "'; DROP TABLE x; --", '/* */ 7', 'Ä-ß 12', 'ａｂ-9', 'x\\y', '--', '%_%', '$1 ?', '京-4']
      const keys = [...odd, ...customers.slice(0, 200).map((n) => `K ${n}`)]
      await crm.table(t('select'), { 'order': 'varchar(40)' }, keys.map((key) => [`C-${key}`]))
      // Oracle has no such sign in a name
      const name = t(engine === 'oracle' ? "Group by 'x" : 'Group by "x')
      await erp.table(name, { 'from `a` [b]': types.text(40) }, keys.map((key) => [key]))
      const met = expectRule(await findKeyRule(await crm.end(t('select'), ['order']), await erp.end(name, ['from `a` [b]'])))
      expect([met.proof.lead.one, met.proof.other.one]).toEqual([keys.length, keys.length])
    }, 60_000)

    test('a text that is too long for a key is counted, and stays where it is', async () => {
      const long = 'x'.repeat(4_000)
      await erp.table(t('notes'), { no: types.text(4_000) }, [...customers.slice(0, 300).map((n) => [pad(n, 10)]), [long], [`${long.slice(1)}y`]])
      const met = expectRule(await findKeyRule(await crm.end(t('accounts'), ['account_no']), await erp.end(t('notes'), ['no'])))
      expect(met.proof.other).toMatchObject({ rows: 302, empty: 0, long: 2, keys: 300, looked: 300, one: 300 })
      expect(JSON.stringify(met)).not.toContain('xxx')
    }, 60_000)

    test('a key out of two columns against one, and a client that is the same in all rows', async () => {
      await crm.table(t('branches'), { code: 'varchar(20)' }, customers.map((n, at) => [`${1_000 * (1 + (at % 3))}-${n}`]))
      await erp.table(t('KNB1'), { MANDT: types.text(3), BUKRS: types.text(4), KUNNR: types.int }, [...customers.map((n, at) => ['100', String(1_000 * (1 + (at % 3))), n]), ...customers.slice(0, 10).map((n) => ['200', '9000', n])])
      const two = expectRule(await findKeyRule(await crm.end(t('branches'), ['code']), await erp.end(t('KNB1'), ['BUKRS', 'KUNNR'], { when: { column: 'MANDT', equals: '100' } })))
      expect(two.other).toMatchObject({ columns: [0, 1], join: '-' })
      expect(two.proof.other).toMatchObject({ rows: 900, one: 900, none: 0 })
      // without the client the ten of the other one are there too
      const three = expectRule(await findKeyRule(await crm.end(t('branches'), ['code']), await erp.end(t('KNB1'), ['BUKRS', 'KUNNR'])))
      expect(three.proof.other).toMatchObject({ rows: 910, one: 900, none: 10 })
    }, 60_000)

    test('a rule that makes one customer of two is refused, with the count', async () => {
      await crm.table(t('numbers'), { no: 'varchar(10)' }, ['007', '7', '0815', '815', '042', '42', ...customers.slice(0, 300).map((n) => pad(n, 6))].map((no) => [no]))
      await erp.table(t('numbers'), { no: types.int }, [7, 815, 42, ...customers.slice(0, 300)].map((no) => [no]))
      const met = await findKeyRule(await crm.end(t('numbers'), ['no']), await erp.end(t('numbers'), ['no']))
      expect(met).toMatchObject({ ok: false, why: 'joins', proof: { lead: { keys: 306, same: 3 } } })
    }, 60_000)

    test('two customers that become one, and that are not in the part that was compared: the database counts them', async () => {
      // no part begins with the keys that end in zeros
      await erp.table(t('whole'), { no: types.text(10) }, [...customers.map((n) => pad(n, 10)), '0000008100', '8100', '00008200', '8200'].map((no) => [no]))
      const [lead, other] = [await crm.end(t('accounts'), ['account_no']), await erp.end(t('whole'), ['no'])]
      const met = await findKeyRule(lead, other, { most: 300 })
      expect(met).toMatchObject({ ok: false, why: 'joins', proof: { all: false, other: { keys: 904, same: 2, sameOf: 904 }, lead: { same: 0, sameOf: 900 } } })
      expect(met.proof!.other.looked).toBeLessThan(400)
      expect(sayMeeting(met, { lead: 'CRM', other: 'ERP' })[0]).toBe('The rule that fits best (no zeros in front) is refused: it makes 2 keys of ERP the same as another one, of 904. They would become one.')
      // all of them are ten signs long here, and one begins in another way
      await erp.table(t('whole_2'), { no: types.text(10) }, [...customers.map((n) => `C-${pad(n, 8)}`), 'C-00008100', '0000008100'].map((no) => [no]))
      const mixed = await erp.end(t('whole_2'), ['no'])
      expect(await mixed.ask.joined(mixed, { strip: 'C-', zeros: 'none' })).toEqual({ ok: true, value: { rows: 902, same: 1 } })
      expect(await mixed.ask.joined(mixed, { zeros: 'none' })).toEqual({ ok: true, value: { rows: 902, same: 0 } })
    }, 60_000)

    test('numbers of 38 digits, 0 and less than 0, and the days of 1900 and 9999', async () => {
      const long = [...customers.slice(0, 100).map((n) => 10n ** 37n + BigInt(n) * 10n ** 20n + BigInt(n)), 0n, -4_711n]
      const days = ['1900-01-01', '9999-12-31', ...customers.slice(0, 100).map((n) => new Date(Date.UTC(1990, 0, n)).toISOString().slice(0, 10))]
      await crm.table(t('long'), { no: 'varchar(60)', day: 'varchar(20)' }, long.map((n, at) => [`C-${n}`, days[at]!.replaceAll('-', '')]))
      await erp.table(t('LONG'), { no: engine === 'oracle' ? 'number(38)' : engine === 'bigquery' ? 'bignumeric' : 'decimal(38, 0)', day: types.day }, long.map((n, at) => [n, days[at]!]), ['day'])
      const numbers = expectRule(await findKeyRule(await crm.end(t('long'), ['no']), await erp.end(t('LONG'), ['no'])))
      expect([keyBy(numbers.lead, [`C-${long[99]}`]), numbers.proof.lead.one, numbers.proof.other.one]).toEqual([String(long[99]), 102, 102])
      const moments = expectRule(await findKeyRule(await crm.end(t('long'), ['day']), await erp.end(t('LONG'), ['day'])))
      expect([moments.proof.lead.one, moments.proof.other.one]).toEqual([102, 102])
    }, 60_000)

    test('no rows, one row, and a column that is empty nearly everywhere', async () => {
      await crm.table(t('nothing'), { no: 'varchar(10)' }, [])
      await crm.table(t('one'), { no: 'varchar(10)' }, [['C-1']])
      await erp.table(t('mostly_empty'), { no: types.text(12) }, [...Array.from({ length: 4_950 }, (_, at) => [at % 2 === 0 ? null : ' ']), ...customers.slice(0, 50).map((n) => [pad(n, 8)])])
      const other = await erp.end(t('mostly_empty'), ['no'])
      expect(await findKeyRule(await crm.end(t('nothing'), ['no']), other)).toEqual({ ok: false, why: 'no_keys', source: 'CRM' })
      expect(await findKeyRule(await crm.end(t('one'), ['no']), other)).toMatchObject({ ok: false, why: 'few_keys' })
      const met = expectRule(await findKeyRule(await crm.end(t('accounts'), ['account_no']), other))
      expect(met.proof.other).toEqual({ source: 'ERP', rows: 5_000, empty: 4_950, long: 0, keys: 50, looked: 50, one: 50, none: 0, several: 0, same: 0, sameOf: 50 })
    }, 60_000)

    test('one rule for the leading source and its two others, also when one of them fits none', async () => {
      await erp.table(t('clients'), { ref: types.text(12) }, [...customers.slice(0, 400).map((n) => [`c${n}`]), ...customers.slice(0, 20).map((n) => [`c${n}`])])
      await erp.table(t('parts'), { ref: types.text(12) }, customers.map((n) => [`${n * 7_919}Z`]))
      const [kna1, clients, parts] = await findKeyRules(await crm.end(t('accounts'), ['account_no']), [await erp.end(t('KNA1'), ['KUNNR']), await erp.end(t('clients'), ['ref']), await erp.end(t('parts'), ['ref'])])
      expect(expectRule(kna1!).lead).toEqual(expectRule(clients!).lead)
      expect(expectRule(clients!).proof).toMatchObject({ lead: { one: 380, several: 20, none: 500 }, other: { rows: 420, keys: 400, one: 400 } })
      expect(parts).toMatchObject({ ok: false, why: 'no_rule' })
    }, 60_000)

    test('half of a column has another shape since 2024: two rules for two times', async () => {
      const rows = customers.map((n, at) => (at < 450 ? [`C-${pad(n, 6)}`, `2022-0${1 + (at % 9)}-15`] : [`K${n}/24`, `2024-0${1 + (at % 9)}-15`]))
      await crm.table(t('since'), { no: 'varchar(20)', made: 'date' }, rows)
      const met = await findKeyRule(await crm.end(t('since'), ['no'], { day: 'made' }), await erp.end(t('KNA1'), ['KUNNR']))
      expect(met.ok || met.why === 'no_rule').toBe(true)
      const split = (met as { split?: Split }).split!
      expect(split).toMatchObject({ side: 'lead', parts: [{ keys: 450, found: 450 }, { keys: 450, found: 420, since: '2024-01-15' }] })
      expect([keyBy(split.rule, ['0000004711']), keyBy(split.parts[0]!.rule, ['C-004711']), keyBy(split.parts[1]!.rule, ['K4711/24'])]).toEqual(['4711', '4711', '4711'])
      // the other way round, with the days in the system of the test
      await erp.table(t('since'), { no: types.text(20), made: types.day }, rows, ['made'])
      const turned = await findKeyRule(await crm.end(t('accounts'), ['account_no']), await erp.end(t('since'), ['no'], { day: 'made' }))
      expect((turned as { split?: Split }).split).toMatchObject({ side: 'other', parts: [{ keys: 450 }, { keys: 450, since: '2024-01-15' }] })
    }, 60_000)

    if (large !== null) {
      test(`two tables with ${large.toLocaleString('en-US')} rows: the same part of both is read, and no more than the limit`, async () => {
        await crm.run(`create table ${t('many')} as select 'C-' || lpad((n * 3)::text, 8, '0') as no from generate_series(1, ${large}) n`)
        const q = QUESTION_SQL[engine].quoted
        const place = `${q(erp.schema)}.${q(t('many'))}`
        // one in ten of the leading side is not there
        await erp.run(MANY[engine]!(place, large))
        // TEST_KEY_PRIMARY=1: with a primary key, as a table of customers mostly has one
        if (process.env.TEST_KEY_PRIMARY === '1') for (const one of engine === 'sqlserver' ? [`alter table ${place} alter column no varchar(10) not null`, `alter table ${place} add primary key (no)`] : [`alter table ${place} add primary key (no)`]) await erp.run(one)
        const [lead, other] = [await crm.end(t('many'), ['no']), await erp.end(t('many'), ['no'])]
        const before = performance.now()
        const met = expectRule(await findKeyRule(lead, other))
        const seconds = (performance.now() - before) / 1_000
        console.log(`${engine}: ${large} rows on both sides in ${seconds.toFixed(1)} s, ${met.proof.lead.looked} and ${met.proof.other.looked} keys looked at`)
        expect(seconds).toBeLessThan(20)
        expect([keyBy(met.lead, ['C-00004711']), keyBy(met.other, ['0000004711'])]).toEqual(['4711', '4711'])
        expect(met.proof).toMatchObject({ all: false, lead: { rows: large, keys: large, same: 0, several: 0 }, other: { none: 0 } })
        expect(met.proof.lead.looked).toBeLessThanOrEqual(10_000)
        expect(met.proof.lead.looked).toBeGreaterThan(2_000)
        const share = met.proof.lead.none / met.proof.lead.looked
        expect(share).toBeGreaterThan(0.07)
        expect(share).toBeLessThan(0.13)
      }, 120_000)
    }

    if (large !== null && MANY[engine]) {
      test('of a table with very many rows a part is asked, and the sentence says so', async () => {
        await crm.run(`create table ${t('few')} as select 'C-' || lpad((n * 3)::text, 8, '0') as no from generate_series(1, 9000) n`)
        const q = QUESTION_SQL[engine].quoted
        await erp.run(MANY[engine]!(`${q(erp.schema)}.${q(t('orders'))}`, 200_000, 9_000))
        const other = await erp.end(t('orders'), ['no'])
        expect(other.table.rows.count).toBeGreaterThan(150_000)
        const met = expectRule(await findKeyRule(await crm.end(t('few'), ['no']), other, { veryLarge: 100_000, part: 40_000 }))
        expect(met.proof.all).toBe(false)
        expect(met.proof.other.partOf).toBe(other.table.rows.count!)
        expect(met.proof.other.rows).toBeGreaterThan(20_000)
        expect(met.proof.other.rows).toBeLessThanOrEqual(40_000)
        expect(met.proof.other).toMatchObject({ none: 0, several: 0 })
        const said = sayMeeting(met, { lead: 'CRM', other: 'ERP' })
        expect(said[0]).toMatch(/^[\d,]+ of [\d,]+ keys of ERP \(100%\) find a partner in CRM\.$/)
        expect(said[1]).toMatch(/^ERP is very large: [\d,]+ of about [\d,]+ rows were looked at\.$/)
        // that a customer has no order in the part says nothing
        expect(said.join(' ')).not.toContain('find none')
      }, 60_000)
    }

    if (READER[engine]) {
      test('an account that may only read is enough, and one that may not read the table says so', async () => {
        const secret = `Px9read${id}Aa`
        const user = `reads_${id}`
        const server = await start()
        const { schema, url } = server as MeaningsServer & { url: string }
        const table = `${QUESTION_SQL[engine].quoted(schema)}.${QUESTION_SQL[engine].quoted(t('readable'))}`
        try {
          await server.run(MANY[engine]!(table, 300))
          for (const text of READER[engine]!.make(user, secret, schema)) await server.run(text)
          const asReader = new URL(url)
          Object.assign(asReader, { username: user, password: secret })
          const opened = open({ ...server, url: asReader.href }, 'reads')
          try {
            const reads = sourceOf(engine, 'READS', server, opened)
            await server.run(READER[engine]!.grant(user, table))
            const at = await reads.end(t('readable'), ['no'])
            const met = expectRule(await findKeyRule(await crm.end(t('few'), ['no']), at))
            expect(met.proof.other).toMatchObject({ none: 0, same: 0 })
            expect(reads.asked.length).toBeGreaterThan(1)
            await server.run(READER[engine]!.grant(user, table).replace('grant', 'revoke').replace(' to ', ' from '))
            const not = await findKeyRule(await crm.end(t('few'), ['no']), at)
            expect(not).toEqual({ ok: false, why: 'not_asked', source: 'READS', because: 'no_right' })
            expect(sayMeeting(not, { lead: 'CRM', other: 'READS' })).toEqual(['READS could not be looked at. The account may not read it.'])
          } finally { await opened.close() }
        } finally {
          for (const text of READER[engine]!.drop(user, schema)) await server.run(text)
          await server.close()
        }
      }, 120_000)
    }

    test('which tables hold the same things: customers, not the suppliers with the same numbers, and an old copy with a warning (ONE-1)', async () => {
      const cities = ['Köln', 'Graz', "L'Aquila", 'Łódź', 'Kiel', 'Bonn', 'Essen']
      const some = Array.from({ length: 320 }, (_, at) => ({ no: 1_001 + at, name: `${['Nordlicht', "O'Brien", 'Müller', 'Kranz'][at % 4]} ${(at * 7_919) % 997} GmbH`, city: cities[(at * 5) % 7]!, since: `20${10 + (at % 15)}-0${1 + (at % 9)}-1${at % 10}`, limit: String(((at * 31) % 90) * 1_000 + 500), rank: ['A', 'B', 'C'][at % 3]! }))
      const others = some.map(({ no }, at) => ({ no, name: `Lieferant ${(at * 104_729) % 9_973}`, city: cities[(at * 3 + 1) % 7]! }))
      const holds = { day: types.day, text: types.text(80) }
      const [kna1, lfa1, old] = [t('KNA1_all'), t('LFA1_all'), t('KNA1_old')]
      await crm.table(t('accounts_all'), { account_no: 'varchar(20) primary key', name: 'varchar(80)', city: 'varchar(80)', customer_since: 'date', credit_limit: 'numeric(38,2)', rank: 'varchar(10)', note: 'text' }, some.slice(0, 300).map(({ no, name, city, since, limit, rank }, at) => [`C-${pad(no, 6)}`, at % 40 === 0 ? null : name, at % 50 === 0 ? '' : city, at === 0 ? '1900-01-01' : at === 1 ? '9999-12-31' : since, limit, rank, 'x'.repeat(at % 7)]), ['customer_since'])
      const customer = { KUNNR: types.text(10), NAME1: holds.text, ORT01: holds.text, ERDAT: holds.day, KLIMK: types.int, KLABC: types.text(10) }
      const ranks: Record<string, string> = { A: '01', B: '02', C: '03' }
      const inErp = (rows: typeof some) => rows.map(({ no, name, city, since, limit, rank }) => [pad(no, 10), name.replace(' GmbH', '').toUpperCase(), city, since, Number(limit), ranks[rank]!])
      await erp.table(kna1, customer, inErp(some.slice(12)), ['ERDAT'])
      await erp.table(lfa1, { LIFNR: types.text(10), NAME1: holds.text, ORT01: holds.text }, others.map(({ no, name, city }) => [pad(no, 10), name, city]))
      await erp.table(old, customer, inErp(some.slice(12, 250)).map((row) => row.map((value, at) => (at === 3 ? '2011-03-01' : value))), ['ERDAT'])
      await crm.table(t('shop_clients'), { client_id: 'varchar(20)', company: 'varchar(80)', town: 'varchar(80)' }, some.slice(0, 200).map(({ no, name, city }) => [`SHOP_${no}`, name, city]))

      const sourceWith = async (of: Source, name: string, tables: string[]): Promise<KnownSource> => { const ends = await Promise.all(tables.map((one) => of.end(one, []))); return { name, tables: ends.map(({ table }) => table), ask: ends[0]!.ask } }
      const sources = [await sourceWith(crm, 'CRM', [t('accounts_all')]), await sourceWith(erp, 'ERP', [kna1, lfa1, old]), await sourceWith(crm, 'SHOP', [t('shop_clients')])]
      const found = await proposeThings(sources, { today: '2026-12-31' })
      const nameOf = (name: string) => name.replace(`_${id}`, '').toLowerCase()
      expect(found.things.map(({ name, parts }) => [name, ...parts.map(({ source, table }) => `${source}.${nameOf(table.name)}`).sort()])).toEqual([['customer', 'CRM.accounts_all', 'ERP.kna1_all', 'SHOP.shop_clients']])
      const [thing] = found.things
      expect(thing!.sure).toBeGreaterThanOrEqual(0.85)
      expect(thing!.beside.map(({ table, judged }) => [nameOf(table.name), judged.sure <= WITH_A_WARNING, judged.against.map(({ sign }) => sign).filter((sign) => ['name_warns', 'not_looked_after'].includes(sign))])).toEqual([['kna1_old', true, ['name_warns', 'not_looked_after']]])
      const fields = new Map(thing!.fields.map(({ columns }) => [columns.find(({ source }) => source === 'CRM')?.column, columns.map(({ source, column }) => `${source}.${column}`.toLowerCase()).sort()]))
      expect(fields.get('name')).toEqual(['crm.name', 'erp.name1', 'shop.company'])
      expect(fields.get('city')).toEqual(['crm.city', 'erp.ort01', 'shop.town'])
      expect(fields.get('customer_since')).toEqual(['crm.customer_since', 'erp.erdat'])
      expect(fields.get('credit_limit')).toEqual(['crm.credit_limit', 'erp.klimk'])
      expect(fields.get('rank')).toEqual(['crm.rank', 'erp.klabc'])
      const text = JSON.stringify([found, found.things.map(sayThing)])
      for (const { no, name } of some) { expect(text).not.toContain(name); expect(text).not.toContain(`C-${pad(no, 6)}`) }
    }, 120_000)

    test('this system knows how a part of a table is asked', async () => {
      const other = await erp.end(t('KNA1'), ['KUNNR'])
      const met = expectRule(await findKeyRule(await crm.end(t('accounts'), ['account_no']), { ...other, table: { ...other.table, rows: { count: 1_000, how: 'statistics' } } }, { veryLarge: 950, part: 999 }))
      expect(met.proof.other.partOf).toBe(1_000)
      expect(met.proof.other.looked).toBeGreaterThan(500)
    }, 60_000)

    test('each statement only reads', () => {
      for (const text of [...crm.asked, ...erp.asked]) expect(text).toMatch(/^with (?:all_keys|each_day) as \(select [^;]*$/)
      expect(crm.asked.length).toBeGreaterThan(5)
    })
  })
}

/** A table `no` with the numbers 3, 6, 9 … written with ten digits, without one in ten of them. `of`: so many different ones, which come again and again. */
const MANY: Partial<Record<SqlEngine, (place: string, rows: number, of?: number) => string>> = {
  postgresql: (place, rows, of = rows) => `create table ${place} as select lpad(((n % ${of} + 1) * 3)::text, 10, '0') as no from generate_series(0, ${rows - 1}) n where (n::bigint * 7919) % 101 >= 10; analyze ${place}`,
  mysql: (place, rows, of = rows) => `set session cte_max_recursion_depth = 3000; create table ${place} (no varchar(10)) as with recursive d as (select 0 as i union all select i + 1 from d where i < 2299) select lpad(((a.i * 2300 + b.i) % ${of} + 1) * 3, 10, '0') as no from d a cross join d b where a.i * 2300 + b.i < ${rows} and ((a.i * 2300 + b.i) * 7919) % 101 >= 10; analyze table ${place}`,
  // its version of 2017 has no series of numbers
  sqlserver: (place, rows, of = rows) => `with d as (select top (2300) row_number() over (order by (select null)) - 1 as i from sys.all_columns), n as (select cast(a.i as bigint) * 2300 + b.i as value from d a cross join d b) select right('0000000000' + cast((value % ${of} + 1) * 3 as varchar(10)), 10) as no into ${place} from n where value < ${rows} and (value * 7919) % 101 >= 10`,
}

/** An account that may sign in and read one table, and nothing else. */
const READER: Partial<Record<SqlEngine, { make(user: string, secret: string, schema: string): string[]; grant(user: string, table: string): string; drop(user: string, schema: string): string[] }>> = {
  postgresql: {
    make: (user, secret, schema) => [`create role ${user} login password '${secret}'`, `grant usage on schema ${schema} to ${user}`], grant: (user, table) => `grant select on ${table} to ${user}`,
    drop: (user) => [`drop owned by ${user}`, `drop role ${user}`],
  },
  mysql: { make: (user, secret) => [`create user ${user} identified by '${secret}'`], grant: (user, table) => `grant select on ${table} to ${user}`, drop: (user) => [`drop user ${user}`] },
  sqlserver: {
    make: (user, secret) => [`create login ${user} with password = '${secret}'`, `create user ${user} for login ${user}`], grant: (user, table) => `grant select on ${table} to ${user}`,
    drop: (user) => [`drop user ${user}`, `drop login ${user}`],
  },
}
