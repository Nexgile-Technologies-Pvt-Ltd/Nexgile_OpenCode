/**
 * The key rules of the map (CMP-2) on real servers: for each rule the database makes of 2,000 keys exactly what our own process makes of them.
 * `TEST_KEY_SEED=7` tries other keys and other rules, `TEST_KEY_RULES=500` more rules.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import type { ColumnDescription, SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { commonKeySql, QUESTION_SQL, type KeyColumn } from '@nexgile/agent-ontology/questions'
import { commonKeyMaker, type KeyReading, type KeyValue } from '@nexgile/agent-spec/key-rules'
import { keyRules, keyTexts, randomFrom, tableOf } from '@nexgile/agent-spec/testing'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import type { MeaningsServer } from './meanings-tests.ts'

interface Types { text: string; short: string; fixed: string; long: string; whole: string; exact: string; free: string; float: string; single: string; day: string; id?: string }
const POSTGRES: Types = { text: 'varchar(400)', short: 'varchar(40)', fixed: 'char(12)', long: 'text', whole: 'bigint', exact: 'numeric(20, 4)', free: 'numeric', float: 'double precision', single: 'real', day: 'date', id: 'uuid' }
const MYSQL: Types = { ...POSTGRES, long: 'longtext', whole: 'bigint(20) zerofill', exact: 'decimal(20, 4)', free: 'decimal(38, 0)', float: 'double', single: 'float', id: undefined }
const TYPES: Record<SqlEngine, Types> = {
  postgresql: POSTGRES, mysql: MYSQL, mariadb: MYSQL,
  sqlserver: { ...POSTGRES, text: 'nvarchar(400)', short: 'nvarchar(40)', fixed: 'nchar(20)', long: 'nvarchar(max)', exact: 'money', free: 'decimal(38, 0)', float: 'float', id: 'uniqueidentifier' },
  oracle: { text: 'nvarchar2(400)', short: 'varchar2(40 char)', fixed: 'char(12 char)', long: 'nclob', whole: 'number(18)', exact: 'number(20, 4)', free: 'number', float: 'binary_double', single: 'binary_float', day: 'date' },
  snowflake: { ...POSTGRES, fixed: 'char(12)', long: 'varchar', exact: 'number(20, 4)', free: 'number(38, 0)', float: 'float', single: 'float', id: undefined },
  databricks: { ...POSTGRES, text: 'string', short: 'varchar(40)', long: 'string', exact: 'decimal(20, 4)', free: 'decimal(38, 0)', float: 'double', single: 'float', id: undefined },
  bigquery: { text: 'string', short: 'string(40)', fixed: 'string(12)', long: 'string', whole: 'int64', exact: 'numeric', free: 'bignumeric', float: 'float64', single: 'float64', day: 'date' },
  redshift: { ...POSTGRES, text: 'varchar(1600)', short: 'varchar(160)', long: 'varchar(65535)', free: 'numeric(38, 0)', id: undefined },
}
/** There a backslash in a text is written twice. */
const DOUBLED: ReadonlySet<SqlEngine> = new Set(['mysql', 'mariadb', 'databricks', 'bigquery', 'snowflake', 'redshift'])
/** A text with the sign 0 in it, where a system can have one. */
const WITH_NOTHING: Partial<Record<SqlEngine, string>> = { mysql: "concat('47', char(0 using utf8mb4), '11')", mariadb: "concat('47', char(0 using utf8mb4), '11')", sqlserver: "N'47' + nchar(0) + N'11'", oracle: "unistr('47\\000011')" }
const KEYS = 2_000
const SEED = Number(process.env.TEST_KEY_SEED ?? 1)
const RULES = Number(process.env.TEST_KEY_RULES ?? 60)

export function keySqlTests(engine: SqlEngine, start: () => Promise<MeaningsServer>, keys = KEYS): void {
  const types = TYPES[engine]
  const q = QUESTION_SQL[engine].quoted
  describe(`the key rules of the map in ${engine}`, () => {
    const random = randomFrom(SEED)
    const table = `keys_${randomBytes(3).toString('hex')}`
    let [server, opened, place]: [MeaningsServer, OpenedDatabase, string] = [undefined!, undefined!, '']
    let columns = new Map<string, ColumnDescription>()
    const texts = keyTexts(random, keys)
    const shorts = texts.map((text) => [...text].slice(0, 10).join(''))
    const number = (at: number) => (at < 9 ? [0, 1, -1, 4711, 10, 100, -4700, 2 ** 31, 999_999_999_999][at]! : random.below(10 ** (1 + random.below(9))) * (random.below(9) === 0 ? -1 : 1))
    const wholes = texts.map((_, at) => number(at))
    const unsigned = wholes.map(Math.abs)
    const exacts = wholes.map((whole, at) => (at % 3 === 0 ? `${whole}` : at % 3 === 1 ? `${whole % 1_000_000}.5000` : `${whole % 1_000_000}.0104`))
    // no whole number, one that is too large to be exact, and one that a system writes as 1e+15. The made-up Snowflake stands on a PostgreSQL, which makes 15 digits of a float
    const floats = wholes.map((whole, at) => [0.5, 2 ** 53, engine === 'snowflake' ? 999_999_999_999_999 : 2 ** 53 - 1, 1e15, 1e22, -0.25, 1e-7][at] ?? whole)
    const days = texts.map((_, at) => new Date(Date.UTC(1990, 0, 1 + at * 7)).toISOString().slice(0, 10))

    const cell = (value: string) => {
      // there a quote is not written twice, and a text of BigQuery has no end of a line in it
      if (engine === 'bigquery' || engine === 'databricks') return `'${value.replace(/[\\'\u0000-\u001f\u007f-\u009f]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)}'`
      return `${engine === 'sqlserver' || engine === 'oracle' ? 'N' : ''}'${(DOUBLED.has(engine) ? value.replaceAll('\\', '\\\\') : value).replaceAll("'", "''")}'`
    }
    /** What our own process makes of the keys, beside what the database makes of them. */
    async function both(reading: KeyReading, of: readonly [column: string, values: readonly KeyValue[], isNumber?: boolean][]): Promise<{ differ: unknown[]; keys: number }> {
      const values: string[] = []
      const fields = of.map(([column]) => column)
      const key = commonKeySql(engine, of.map(([column]): KeyColumn => ({ field: column, name: `t.${q(column)}`, sort: columns.get(column)! })), reading, (value) => QUESTION_SQL[engine].place(values.push(value)))
      const rows = (await opened.connection.query(`select t.${q('id')} as ${q('id')}, ${key} as ${q('k')} from ${place} t`, values)) as { id: unknown; k: string | null }[]
      const make = commonKeyMaker(fields, reading, new Set(of.filter(([, , isNumber]) => isNumber).map(([column]) => column)))
      const theirs = new Map(rows.map(({ id, k }) => [Number(id), k]))
      const ours = texts.map((_, at) => make(of.map(([, all]) => all[at])))
      expect(theirs.size).toBe(texts.length)
      const differ = ours.flatMap((mine, at) => (mine === (theirs.get(at) ?? null) ? [] : [{ of: of.map(([, all]) => all[at]), ours: mine, theirs: theirs.get(at) }]))
      return { differ: differ.slice(0, 5), keys: ours.filter((one) => one !== null).length }
    }

    beforeAll(async () => {
      server = await start()
      place = `${q(server.schema)}.${q(table)}`
      const made: [string, string, (at: number) => string][] = [
        ['id', 'int', (at) => String(at)], ['text', types.text, (at) => cell(texts[at]!)], ['short', types.short, (at) => cell(shorts[at]!)], ['fixed', types.fixed, (at) => cell(shorts[at]!)],
        ['long', types.long, (at) => cell(texts[at]!)], ['whole', types.whole, (at) => String(engine === 'mysql' || engine === 'mariadb' ? unsigned[at] : wholes[at])], ['exact', types.exact, (at) => exacts[at]!], ['free', types.free, (at) => String(wholes[at])],
        ['float', types.float, (at) => `cast(${cell(String(floats[at]))} as ${types.float === 'double' ? 'double' : types.float})`], ['day', types.day, (at) => `${engine === 'sqlserver' ? '' : 'date '}'${days[at]}'`],
        ...(types.id ? [['uuid', types.id, (at: number) => `'5f0c${at.toString(16).padStart(4, '0')}-1b2c-4d5e-8f90-ABCDEF012345'`] as [string, string, (at: number) => string]] : []),
      ]
      await server.run(`create table ${place} (${made.map(([name, type]) => `${q(name)} ${type}`).join(', ')})`)
      const into = `insert into ${place} (${made.map(([name]) => q(name)).join(', ')})`
      for (let at = 0; at < texts.length; at += 250) {
        const rows = texts.slice(at, at + 250).map((_, next) => made.map(([, , value]) => value(at + next)).join(', '))
        await server.run(engine === 'oracle' ? `${into} ${rows.map((row) => `select ${row} from dual`).join(' union all ')}` : `${into} values ${rows.map((row) => `(${row})`).join(', ')}`)
      }
      opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'keys', timeoutMs: 30_000 })! : server.url()
      const { tables } = await opened.reader.describe([{ schema: server.schema, name: table }])
      columns = new Map(tables[0]!.columns.map((column) => [column.name, column]))
    }, 300_000)
    afterAll(async () => { await opened?.close(); await server?.close() }, 60_000)

    test(`${RULES} rules over ${keys} texts`, async () => {
      const wrong: unknown[] = []
      for (const rule of keyRules(random, RULES)) {
        const { differ } = await both(rule, [['text', texts]])
        if (differ.length > 0) wrong.push({ rule, differ })
      }
      expect(wrong.slice(0, 5)).toEqual([])
    }, 240_000)

    test('in a short column, one of a fixed length and one for long texts', async () => {
      for (const rule of [{}, { strip: 'C-', zeros: 'none' }, { capitals: true, strip_end: '.0', only: 'letters_and_digits' }, { before: '/', zeros: 10 }] satisfies KeyReading[]) {
        for (const column of ['short', 'fixed'] as const) expect({ column, rule, ...(await both(rule, [[column, shorts]])) }).toMatchObject({ differ: [] })
        expect({ rule, ...(await both(rule, [['long', texts]])) }).toMatchObject({ differ: [] })
      }
    }, 120_000)

    test('numbers, also with digits behind the point and out of a spreadsheet, days and ids', async () => {
      const whole = engine === 'mysql' || engine === 'mariadb' ? unsigned : wholes
      for (const rule of [{}, { zeros: 10 }, { zeros: 'none', values: [{ from: '4711', to: 'the lamp' }] }, { strip: '47', before: '.' }, { only: 'digits' }] satisfies KeyReading[]) {
        expect({ rule, ...(await both(rule, [['whole', whole]])) }).toMatchObject({ differ: [] })
        expect({ rule, ...(await both(rule, [['exact', exacts, true]])) }).toMatchObject({ differ: [] })
        expect({ rule, ...(await both(rule, [['free', wholes]])) }).toMatchObject({ differ: [] })
        expect({ rule, ...(await both(rule, [['float', floats]])) }).toMatchObject({ differ: [] })
        expect({ rule, ...(await both(rule, [['day', days]])) }).toMatchObject({ differ: [], keys: days.length })
      }
      if (types.id) {
        const ids = texts.map((_, at) => `5f0c${at.toString(16).padStart(4, '0')}-1b2c-4d5e-8f90-abcdef012345`.toUpperCase())
        expect(await both({ capitals: true }, [['uuid', ids]])).toEqual({ differ: [], keys: ids.length })
      }
    }, 120_000)

    test('a key of three columns, with a rule of its own for one of them, and no key where one is missing', async () => {
      const whole = engine === 'mysql' || engine === 'mariadb' ? unsigned : wholes
      const of: Parameters<typeof both>[1] = [['short', shorts], ['whole', whole], ['day', days]]
      for (const reading of [{ join: '-' }, { join: '', zeros: 'none' }, { join: "' ? || $1 \\", zeros: 6, by_field: { short: { strip: 'C-' }, whole: { zeros: 10 } } }] satisfies KeyReading[]) {
        const { differ, keys: made } = await both(reading, of)
        expect({ reading, differ }).toEqual({ reading, differ: [] })
        expect(made).toBeLessThan(texts.length)
        expect(made).toBeGreaterThan(texts.length / 2)
      }
    }, 120_000)

    test('a table of 200 values, the longest that a rule can have', async () => expect(await both(tableOf(200), [['whole', engine === 'mysql' || engine === 'mariadb' ? unsigned : wholes]])).toMatchObject({ differ: [] }), 60_000)

    test('the keys are put into groups, and capitals, accents and blanks are never one', async () => {
      const values: string[] = []
      const key = commonKeySql(engine, [{ field: 'text', name: q('text'), sort: columns.get('text')! }], { strip: 'C-' }, (value) => QUESTION_SQL[engine].place(values.push(value)))
      const rows = (await opened.connection.query(`select ${q('k')}, count(*) as ${q('n')} from (select ${key} as ${q('k')} from ${place}) g group by ${q('k')}`, values)) as { k: string | null; n: unknown }[]
      const make = commonKeyMaker(['text'], { strip: 'C-' })
      const ours = Map.groupBy(texts.map((text) => make([text])), (one) => one)
      expect(new Map(rows.map(({ k, n }) => [k, Number(n)]))).toEqual(new Map([...ours].map(([one, all]) => [one, all.length])))
    }, 60_000)

    if (WITH_NOTHING[engine]) {
      test('a text with the sign 0 in it', async () => {
        const values: string[] = []
        const key = commonKeySql(engine, [{ field: 'text', name: q('text'), sort: columns.get('text')! }], { capitals: true }, (value) => QUESTION_SQL[engine].place(values.push(value)))
        expect(await opened.connection.query(`select ${key} as ${q('k')} from (select ${WITH_NOTHING[engine]} as ${q('text')}${engine === 'oracle' ? ' from dual' : ''}) t`, values)).toEqual([{ k: '4711' }])
      }, 30_000)
    }
  })
}
