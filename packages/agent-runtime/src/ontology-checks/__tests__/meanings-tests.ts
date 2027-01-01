/**
 * Conditions and formulas over the rows of a table (DAT-4) on a real server of each system. One table has everything that systems see in different
 * ways: empty texts, capitals, accents, signs of a pattern, days at midnight, times in two zones, numbers that lose digits. What has to come out
 * is worked out a second time in `meanings-world.ts`, row by row and without any SQL, so all systems are held against the same answers.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { checkMap, type DatabaseToCheck } from '@nexgile/agent-ontology/checks'
import type { EntryContent, MapEntry } from '@nexgile/agent-ontology/entry'
import type { SqlEngine, TableDescription } from '@nexgile/agent-ontology/from-sql'
import { isAsWritten, QUESTION_SQL, RowsWriter, written, writeNumber, writeNumberPipeline, type AskedRows } from '@nexgile/agent-ontology/questions'
import { clockAt, parseMoment, writeDay } from '@nexgile/agent-spec/expr'
import { checkNumber, checkRows } from '@nexgile/agent-spec/meanings'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { ASKING, CLOCKS, columnOf, CONDITIONS, different, FIELDS, FORMULAS, holds, madeUp, objectOf, parsed, rowsOn, worksOut, type Value, type World } from './meanings-world.ts'

/** A server with a place of its own for this run. */
export interface MeaningsServer {
  /** For `openDatabase`, or what opens a warehouse, which has a connection and no address. */
  url: string | (() => OpenedDatabase)
  /** The schema of the table, as the system keeps its name. */
  schema: string
  run(statement: string): Promise<unknown>
  close(): Promise<void>
}

interface Types { id: string; code: string; text: (length: number) => string; amount: string; count: string; half: string; yes: string; day: string; local: string; instant: string }
const POSTGRES: Types = { id: 'int primary key', code: 'char(4)', text: (n) => `varchar(${n})`, amount: 'numeric(14, 2)', count: 'int', half: 'double precision', yes: 'boolean', day: 'date', local: 'timestamp', instant: 'timestamptz' }
const MYSQL: Types = { ...POSTGRES, amount: 'decimal(14, 2)', half: 'double', yes: 'tinyint(1)', local: 'datetime(3)', instant: 'timestamp(3) null' }
const TYPES: Record<SqlEngine, Types> = {
  postgresql: POSTGRES, mysql: MYSQL, mariadb: MYSQL,
  sqlserver: { ...POSTGRES, text: (n) => `nvarchar(${n})`, amount: 'decimal(14, 2)', half: 'float', yes: 'bit', local: 'datetime2(3)', instant: 'datetimeoffset(3)' },
  oracle: { id: 'number(9) primary key', code: 'char(4 char)', text: (n) => `varchar2(${n} char)`, amount: 'number(14, 2)', count: 'number(9)', half: 'binary_double', yes: 'number(1)', day: 'date', local: 'timestamp(3)', instant: 'timestamp(3) with time zone' },
  bigquery: { ...POSTGRES, id: 'int64 not null primary key not enforced', code: 'string(4)', text: (n) => `string(${n})`, amount: 'numeric(14, 2)', count: 'int64', half: 'float64', yes: 'bool', local: 'datetime', instant: 'timestamp' },
  databricks: { ...POSTGRES, id: 'int not null primary key', amount: 'decimal(14, 2)', half: 'double', local: 'timestamp_ntz', instant: 'timestamp' },
  redshift: { ...POSTGRES, id: 'int not null primary key', amount: 'decimal(14, 2)' },
  snowflake: { ...POSTGRES, id: 'number(9) not null primary key', amount: 'number(14, 2)', count: 'number(9)', half: 'float', local: 'timestamp_ntz(9)', instant: 'timestamp_tz(9)' },
}
/** These take "de" for "DE". The others do not. */
const IGNORES_CAPITALS: readonly SqlEngine[] = ['sqlserver', 'mysql', 'mariadb']

const IS_WAREHOUSE: ReadonlySet<SqlEngine> = new Set(['snowflake', 'databricks', 'bigquery', 'redshift'])

export function meaningTests(engine: SqlEngine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const types = TYPES[engine]
  const OBJECT = objectOf(engine)
  /** The rows that are in the table of this system. */
  const inside = rowsOn(engine)
  const world: World = { ignoresCapitals: IGNORES_CAPITALS.includes(engine), clocks: CLOCKS }
  const table = `orders_${randomBytes(3).toString('hex')}`
  let server: MeaningsServer
  let opened: OpenedDatabase
  let described: TableDescription
  let asked: AskedRows

  /** A time by the clock of the database, and one with its zone. */
  const localOf = (moment: string): string => { const { day, time } = clockAt(parseMoment(moment)!, CLOCKS.from); return `${writeDay(day)} ${new Date(Number(time / 1_000_000n)).toISOString().slice(11, 23)}` }
  const cell = (name: string, value: Value): string => {
    if (value === null) return 'null'
    const [text, isOracle] = [String(value), engine === 'oracle']
    const { type, format } = FIELDS[name as keyof typeof FIELDS] as { type: string; format?: string }
    if (type === 'boolean') return engine === 'postgresql' || IS_WAREHOUSE.has(engine) ? text : value === true ? '1' : '0'
    if (type === 'integer' || format === 'decimal') return text
    if (name === 'day') return engine === 'sqlserver' ? `'${text}'` : `date '${text}'`
    if (engine === 'bigquery' && (name === 'booked' || name === 'placed' || name === 'sent')) return name === 'booked' ? `datetime '${text} 00:00:00'` : name === 'placed' ? `datetime '${localOf(text)}'` : `timestamp '${text}'`
    if (engine === 'databricks' && (name === 'booked' || name === 'placed' || name === 'sent')) return `cast('${name === 'booked' ? `${text} 00:00:00` : name === 'placed' ? localOf(text) : text}' as timestamp${name === 'sent' ? '' : '_ntz'})`
    if (name === 'booked') return isOracle ? `timestamp '${text} 00:00:00'` : `'${text} 00:00:00'`
    if (name === 'placed') return isOracle ? `timestamp '${localOf(text)}'` : `'${localOf(text)}'`
    const utc = text.replace('T', ' ').replace('Z', '')
    if (name === 'sent') return engine === 'postgresql' ? `'${utc}+00'` : engine === 'sqlserver' || IS_WAREHOUSE.has(engine) ? `'${utc} +00:00'` : isOracle ? `timestamp '${utc} +00:00'` : `'${utc}'`
    const quoted = engine === 'databricks' || engine === 'bigquery' ? `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'` : `'${text.replaceAll("'", "''")}'`
    return engine === 'sqlserver' ? `N${quoted}` : ['mysql', 'mariadb', 'snowflake', 'redshift'].includes(engine) ? quoted.replaceAll('\\', '\\\\') : quoted
  }

  beforeAll(async () => {
    server = await start()
    const typeOf: Record<keyof typeof FIELDS, string> = {
      id: types.id, region: types.code, state: types.text(20), city: types.text(40), other_city: types.text(40), sales_person: types.text(80), person_id: types.text(20), net: types.amount, qty: types.count, weight: types.half, paid: types.yes, day: types.day, booked: types.local, placed: types.local, sent: types.instant,
    }
    const names = Object.keys(FIELDS) as (keyof typeof FIELDS)[]
    const place = `${sql.quoted(server.schema)}.${sql.quoted(table)}`
    await server.run(`create table ${place} (${names.map((name) => `${sql.quoted(columnOf(engine, name))} ${typeOf[name]}`).join(', ')})`)
    for (const row of inside) await server.run(`insert into ${place} (${names.map((name) => sql.quoted(columnOf(engine, name))).join(', ')}) values (${names.map((name) => cell(name, row[name]!)).join(', ')})`)
    opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'made-up' })! : server.url()
    const { tables, notRead } = await opened.reader.describe([{ schema: server.schema, name: table }])
    expect(notRead).toEqual([])
    described = tables[0]!
    asked = { alias: 'f', fields: OBJECT.fields, table: described, clocks: CLOCKS }
  }, 240_000)
  afterAll(async () => {
    await opened?.close()
    await server?.close()
  }, 60_000)

  const idsFor = async (text: string): Promise<number[]> => {
    const writer = new RowsWriter(sql, asked, ASKING)
    const where = writer.condition(parsed(text))
    const rows = await opened.connection.query(`select f.${sql.quoted('id')} as ${sql.quoted('id')} from ${writer.from()} where ${where}`, writer.values)
    return rows.map(({ id }) => Number(id)).sort((a, b) => a - b)
  }
  const idsHere = (text: string): number[] => { const expr = parsed(text); return inside.filter((row) => holds(expr, row, world)).map(({ id }) => Number(id)) }

  describe('conditions', () => {
    test('each one takes the rows that it says, and no text of it stands in the query', async () => {
      const wrong: unknown[] = []
      for (const text of CONDITIONS) {
        expect([text, checkRows(text, { fields: { ...OBJECT.fields, sales_person: { ...OBJECT.fields.sales_person!, personal: false } } }, { person: true }).errors]).toEqual([text, []])
        const [there, here] = [await idsFor(text).catch((error: Error) => error.message), idsHere(text)]
        if (JSON.stringify(there) !== JSON.stringify(here)) wrong.push(different(text, there, here))
      }
      expect(wrong).toEqual([])
    }, 60_000)

    test('and so do 400 that are put together by chance', async () => {
      const wrong: unknown[] = []
      for (const text of madeUp(400)) {
        const [there, here] = [await idsFor(text).catch((error: Error) => error.message), idsHere(text)]
        if (JSON.stringify(there) !== JSON.stringify(here)) wrong.push(different(text, there, here))
      }
      expect(wrong.slice(0, 5)).toEqual([])
    }, 60_000)
  })

  const numberFor = async (formula: string, where?: string, more: { known?: { from?: string; to?: string; where?: string; is: string }; day?: string } = {}) => {
    const checked = checkNumber({ formula, ...(where !== undefined && { where }), ...more }, OBJECT)
    expect([formula, checked.problems.filter(({ severity }) => severity === 'error')]).toEqual([formula, []])
    const which = more.known ? { known: true, ...(more.known.from !== undefined && { days: { of: more.day!, from: more.known.from, to: more.known.to! } }) } : {}
    const answer = await opened.rows.number({ write: (own) => writeNumber(own, asked, checked, ASKING, which), pipeline: () => writeNumberPipeline(asked, checked, ASKING, which) })
    if (!answer.ok) throw new Error(answer.why)
    return { value: answer.value, checked }
  }

  describe('formulas', () => {
    test('each one comes to the same number everywhere', async () => {
      const wrong: unknown[] = []
      for (const [formula, where] of FORMULAS) {
        const { value, checked } = await numberFor(formula, where)
        const here = worksOut(checked.formula!, checked.where ? inside.filter((row) => holds(checked.where!, row, world)) : inside, world)
        const there = value && Number(written(value, 15))
        const isSame = there === null || here === null ? there === here : Math.abs(there - here) <= 1e-9 * Math.max(1, Math.abs(here))
        if (!isSame) wrong.push({ formula, where, there, here })
      }
      expect(wrong).toEqual([])
    }, 60_000)

    test('no cent is lost, and the days of an answer begin at midnight of the company', async () => {
      const sum = (await numberFor('sum(net)')).value!
      const cents = inside.reduce((all, { net }) => all + (net === null ? 0n : BigInt(String(net).replace('.', ''))), 0n)
      expect(written(sum, 6)).toBe(`${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`.replace(/\.?0+$/, ''))
      const ofDay = async (day: string) => written((await numberFor('count()', undefined, { day: 'placed', known: { from: day, to: day, is: '0' } })).value!, 0)
      expect([await ofDay('2027-01-01'), await ofDay('2027-01-02'), await ofDay('2027-03-31')]).toEqual(['7', '7', '7'])
    })
  })

  test('the known answer of a number: right, wrong, of a time without a row, and one that nobody can work out', async () => {
    const entry = (kind: 'object' | 'number', content: object): MapEntry => ({ kind, content: { source: { kind: 'database', ref: 'made-up' }, ...content } as EntryContent, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: '2026-12-25T00:00:00Z' })
    const { approved: _approved, ...content } = OBJECT as typeof OBJECT & { approved?: unknown }
    const order = entry('object', { ...content, table: `${server.schema}.${table}`, questions: { connection: 'made-up', rows: [], time_zone: CLOCKS.to } })
    const number = (id: string, more: object) => entry('number', { id, title: id, object: 'order', formula: 'sum(net)', where: 'state != "cancelled"', unit: 'EUR', day: 'placed', ...more })
    const here = worksOut(parsed('sum(net)'), inside.filter((row) => holds(parsed('state != "cancelled" and placed >= 2027-01-01 and placed <= 2027-12-31'), row, world)), world)!.toFixed(2)
    const known = (is: string, more: object = {}) => ({ known: { from: '2027-01-01', to: '2027-12-31', is, ...more } })
    const entries = [
      order, number('right', known(here)), number('rounded', known(Number(here).toFixed(0))), number('wrong', known('4812330.10')), number('nothing', { formula: 'average(net)', known: { from: '2001-01-01', to: '2001-12-31', is: '5' } }),
      number('open', {}), number('odd', { formula: 'sum(nett)' }), number('person', { formula: 'count_different(sales_person)', unit: undefined, ...known('1') }),
    ]
    const databases = new Map<string, DatabaseToCheck>([['made-up', { reader: opened.reader, rows: opened.rows, zone: CLOCKS.from }]])
    const look = async (examples: boolean) => Object.fromEntries([...await checkMap({ map: { entries, removed: [] }, databases, today: ASKING.today, examples, only: ({ kind }) => kind === 'number' })].map(([key, { results }]) => [key.slice(7), results.map(({ name, outcome, note }) => `${name}: ${outcome}${note === undefined ? '' : `. ${note}`}`)]))
    const said = await look(true)
    expect(said.right).toEqual(['formula: passed', 'known answer: passed'])
    expect(said.rounded).toEqual(['formula: passed', 'known answer: passed'])
    expect(said.wrong).toEqual(['formula: passed', expect.stringMatching(/^known answer: failed\. The known answer is 4,812,330\.10 EUR, and it comes out at [\d,.]+ EUR\. Either the formula is not the one that gave it, or somebody has changed the data of that time\.$/)])
    expect(said.nothing![1]).toStartWith('known answer: failed. The known answer is 5 EUR, and there is no number')
    expect(said.open).toEqual([expect.stringMatching(/^formula: passed\. Over all rows it is -?[\d,.]+ EUR now\. Nobody has written down a known answer/)])
    expect(said.odd).toEqual(['formula: failed. "formula": This table has no column "nett". Did you mean "net"?'])
    // how many people there are says something about them
    expect(said.person![1]).not.toMatch(/comes out at/)
    const quiet = await look(false)
    expect(quiet.wrong![1]).toContain('it comes out differently, by more than 10%')
    expect(JSON.stringify(quiet)).not.toMatch(/comes out at|Over all rows/)
    expect(isAsWritten({ over: 1n, under: 3n }, '0.33')).toBe(true)
  }, 60_000)
}
