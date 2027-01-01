/**
 * Days that a system keeps in digits (#2513): 20261104 as a whole number or as letters, 2026-11-04 as a text, and "none" as 0 or as nothing. Each question is asked of each of these columns, and the
 * answer is the one that the same question gets of a column with real days, on a real server.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type DatabaseReader, draftFromDatabase, placeDrafts, type SqlEngine, storedReader, type StoredEngine } from '@nexgile/agent-ontology/from-sql'
import { keyQuestions } from '@nexgile/agent-ontology/across'
import { EMPTY_MAP } from '@nexgile/agent-ontology/entry'
import { QUESTION_SQL, writeQuestion, type QuestionTable, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import type { WrittenDay } from '@nexgile/agent-spec/schema'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn } from '../../testing/figures.ts'
import type { MeaningsServer } from './meanings-tests.ts'

/** SAP stands for the systems that are no database, whose answers DuckDB works out. */
type Engine = Extract<SqlEngine, 'postgresql' | 'mysql' | 'mariadb' | 'sqlserver' | 'oracle'> | 'sap'
type Way = 'whole' | 'large' | 'amount' | 'letters' | 'longer' | 'nation' | 'memo' | 'lines' | 'lined'
const TODAY = '2027-01-01'

const TYPES: Record<Engine, Partial<Record<Way, string>>> = {
  postgresql: { whole: 'int', large: 'bigint', amount: 'numeric(12, 2)', letters: 'char(8)', longer: 'varchar(20)', memo: 'text', lines: 'char(10)', lined: 'varchar(20)' },
  mysql: { whole: 'int', large: 'int(10) zerofill', amount: 'decimal(12, 2)', letters: 'char(8)', longer: 'varchar(20) character set latin1', memo: 'text', lines: 'char(10)', lined: 'varchar(20)' },
  mariadb: { whole: 'int', large: 'int(10) zerofill', amount: 'decimal(12, 2)', letters: 'char(8)', longer: 'varchar(20) character set latin1', memo: 'text', lines: 'char(10)', lined: 'varchar(20)' },
  sqlserver: { whole: 'int', large: 'float', amount: 'decimal(12, 2)', letters: 'char(8)', longer: 'varchar(20)', nation: 'nvarchar(20)', memo: 'ntext', lines: 'char(12)', lined: 'nvarchar(20)' },
  oracle: { whole: 'number(8)', large: 'binary_double', amount: 'number(12, 2)', letters: 'char(8)', longer: 'varchar2(20)', nation: 'nchar(12)', memo: 'clob', lines: 'char(12)', lined: 'varchar2(20)' },
  sap: { whole: 'integer', large: 'double', amount: 'decimal(12, 2)', letters: 'varchar', lined: 'varchar' },
}
/** What stands there in place of a day, for each column that can hold it. */
export const NO_DAY = {
  numbers: ['0', '20261399', '20260230', '20260431', '20260030', '20260100', '20230229', '19000229', '261104', '9991231', '-20261104', '2026110', null],
  amounts: ['20261104.50'],
  letters: ['00000000', '', '20261399', '20260230', '20260431', '20260030', '20260100', '19000229', '2026110', '2026 104', 'none', '99999999', null],
  signs: ['20261104x', ' 20261104', '2026-11-04', '２０２６1104', '2026²104', '202611041200'],
  lines: ['0000-00-00', '', '2026-13-99', '2026-02-30', '2026-00-30', '2026-1-4', '2026-1104', '20261104', '2026/11/04', '04.11.2026', null],
}
const isNumber = (way: Way): boolean => way === 'whole' || way === 'large' || way === 'amount'
const noDayOf = (way: Way): readonly (string | null)[] =>
  isNumber(way) ? [...NO_DAY.numbers, ...(way === 'amount' ? NO_DAY.amounts : [])]
  : way === 'lines' || way === 'lined' ? NO_DAY.lines
  : way === 'letters' || way === 'longer' ? [...NO_DAY.letters, ...(way === 'longer' ? NO_DAY.signs.filter((text) => /^[\x20-\x7e]*$/.test(text)) : [])] : [...NO_DAY.letters, ...NO_DAY.signs]

/** Two years of days, the last days of each month among them, and days that are far away. */
export const DAYS = [...Array.from({ length: 92 }, (_, at) => new Date(Date.UTC(2025, 0, 1 + at * 8)).toISOString().slice(0, 10)), ...['2024-02-29', '2025-02-28', '2026-01-31', '2026-02-28', '2026-04-30', '2026-11-01', '2026-11-30', '2026-12-31', '2000-02-29', '1000-01-01', '9999-12-31']]
const ROWS = DAYS.length + Math.max(...Object.keys(TYPES.postgresql).map((way) => noDayOf(way as Way).length))
const written = (way: Way, at: number): string | null => {
  const day = DAYS[at]
  if (day === undefined) return noDayOf(way)[at - DAYS.length] ?? null
  return way === 'lines' || way === 'lined' ? day : day.replaceAll('-', '')
}

/** `§` stands for the column. */
export const DAY_QUESTIONS = [
  "select count(*) as n, sum(worth) as total from kept where § >= date '2026-11-01' and § < date '2026-12-01'",
  "select count(*) as n from kept where § between date '2026-11-01' and date '2026-11-30'",
  "select count(*) as n from kept where § < date '2026-12-01' and row_no > 3 and date '2026-11-01' <= § and § >= date '2026-10-01'",
  "select count(*) as n from kept where row_no > 3 and not (§ < date '2026-11-01') and § <= date '2026-11-30'",
  "select count(*) as n from kept where § >= date '2026-11-01' and not (§ > date '2026-11-30')",
  "select count(*) as n from kept where § > date '2026-12-31' and § < date '2026-01-01'",
  "select count(*) as n from kept where (§ > date '2026-10-31' and § < date '2026-12-01') or row_no = 2",
  "select count(*) as n from kept where § > date '9999-12-31' and § < date '2026-12-01'",
  "select row_no from kept where § = date '2026-11-30' order by row_no",
  "select count(*) as n from kept where § <> date '2026-11-30'",
  "select count(*) as n from kept where not (§ > date '2026-06-30')",
  "select count(*) as n from kept where § <= date '9999-12-31'",
  "select count(*) as n from kept where § > date '2026-12-31'",
  'select count(*) as n from kept where § is null',
  'select count(*) as n from kept where § is not null',
  "select date_trunc('month', §) as m, sum(worth) as total, count(*) as n from kept where § < date '2100-01-01' group by 1 order by 1",
  "select date_trunc('quarter', §) as q, count(*) as n from kept group by 1 order by 1",
  'select extract(year from §) as y, count(*) as n from kept group by 1 order by 1',
  'select min(§) as first, max(§) as last, count(distinct §) as days from kept',
  'select row_no, § from kept order by § desc, row_no limit 12',
  'select row_no, § from kept order by §, row_no limit 12',
  'select §, count(*) as n from kept group by § order by § limit 200',
  "select count(*) as n from kept where § >= current_date - interval '30 days' and § <= current_date",
]

/**
 * A table of which nobody says what its columns hold, as a draft meets it. `is`: what the draft has to find. `holds`: what stands in row 0, 1, 2, … A draft takes a column for one with days when nearly
 * all of its values are some, and a number that only looks like a day now and then stays a number.
 */
const LOOKED_AT = 120
const dayOfRow = (at: number): string => new Date(Date.UTC(2026, 0, 1 + at * 3)).toISOString().slice(0, 10).replaceAll('-', '')
const FOUND: Record<string, { way: Way; is: 'yyyymmdd' | 'yyyy-mm-dd' | null; odd?: number; holds(at: number): string | null }> = {
  abgdat: { way: 'whole', is: 'yyyymmdd', holds: (at) => (at % 4 === 0 ? '0' : at % 5 === 0 ? '99991231' : dayOfRow(at)) },
  // not called like a day
  posted: { way: 'letters', is: 'yyyymmdd', holds: (at) => (at % 3 === 0 ? '00000000' : dayOfRow(at)) },
  shipped: { way: 'lines', is: 'yyyy-mm-dd', holds: (at) => dayOfRow(at).replace(/(....)(..)(..)/, '$1-$2-$3') },
  paid_date: { way: 'longer', is: 'yyyymmdd', holds: (at) => (at % 7 === 0 ? null : dayOfRow(at)) },
  // twice the same wrong thing is more than one of a hundred, and once is not
  changed_on: { way: 'whole', is: 'yyyymmdd', odd: 1, holds: (at) => (at === 17 ? '20261399' : dayOfRow(at)) },
  due_date: { way: 'whole', is: null, holds: (at) => (at % 10 === 1 ? '20261399' : dayOfRow(at)) },
  article: { way: 'whole', is: null, holds: (at) => String(10_000_000 + at * 7_919) },
  batch: { way: 'letters', is: null, holds: (at) => String(10_000_000 + at * 7_919) },
  // the year and a number that counts up: some of them are days
  order_no: { way: 'whole', is: null, holds: (at) => String(20_260_001 + at) },
  // days, but three of them are a list of choices as well, and nothing else speaks for days
  release: { way: 'whole', is: null, holds: (at) => ['20260101', '20260401', '20260701'][at % 3]! },
  empty_date: { way: 'whole', is: null, holds: () => '0' },
}

export function writtenDaysTests(engine: Engine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const ways = Object.keys(TYPES[engine]) as Way[]
  const column = (field: string): string => columnIn(engine as SqlEngine, field)
  const name = column('kept')
  const day = (more: object = {}) => ({ type: 'string', format: 'date', nullable: true, agents_may: ['show', 'group'], ...more })
  const fields = {
    row_no: { type: 'integer', column: column('row_no'), agents_may: ['show', 'group', 'join'] }, worth: { type: 'string', format: 'decimal', column: column('worth'), agents_may: ['show', 'add_up'] },
    ...Object.fromEntries(ways.map((way) => [way, day({ column: column(`d_${way}`), written: way === 'lines' || way === 'lined' ? 'yyyy-mm-dd' : 'yyyymmdd' })])),
    // in every row, to stand beside the others
    due: day({ column: column('due') }),
    // what the same rows are with real days
    ...Object.fromEntries(ways.map((way) => [`real_${way}`, day({ column: column(`r_${way}`) })])),
  }
  const objects = { kept: { title: 'Kept', table: `x.${name}`, key: ['row_no'], fields, questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } } }
  const askable = askableOf({ objects, links: {}, numbers: {}, examples: {} } as never, ['kept'], () => true)
  let server: MeaningsServer
  let opened: OpenedDatabase
  let table: QuestionTable['table']

  beforeAll(async () => {
    server = await start()
    const place = `${sql.quoted(server.schema)}.${sql.quoted(name)}`
    const own = [`${sql.quoted(column('row_no'))} int not null primary key`, `${sql.quoted(column('worth'))} ${engine === 'oracle' ? 'number(12, 2)' : 'decimal(12, 2)'}`, `${sql.quoted(column('due'))} date`, ...ways.flatMap((way) => [`${sql.quoted(column(`d_${way}`))} ${TYPES[engine][way]!}`, `${sql.quoted(column(`r_${way}`))} date`])]
    await server.run(`create table ${place} (${own.join(', ')})`)
    const literal = (way: Way, value: string | null): string => (value === null || (engine === 'mysql' || engine === 'mariadb') && way === 'large' && value.startsWith('-') ? 'null' : isNumber(way) ? value : `${engine === 'sqlserver' || engine === 'oracle' ? 'N' : ''}'${value}'`)
    const real = (at: number): string => (DAYS[at] === undefined ? 'null' : engine === 'sqlserver' ? `'${DAYS[at]}'` : `date '${DAYS[at]}'`)
    for (let at = 0; at < ROWS; at++) await server.run(`insert into ${place} values (${[String(at), `${at}.25`, engine === 'sqlserver' ? "'2026-06-30'" : "date '2026-06-30'", ...ways.flatMap((way) => [literal(way, written(way, at)), real(at)])].join(', ')})`)
    opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'made-up' })! : server.url()
    const found = await opened.reader.describe([{ schema: server.schema, name }])
    expect(found.notRead).toEqual([])
    table = found.tables[0]!
    const here = `${sql.quoted(server.schema)}.${sql.quoted(column('drafted'))}`
    const looked = Object.entries(FOUND)
    await server.run(`create table ${here} (${[`${sql.quoted(column('row_no'))} int not null primary key`, ...looked.map(([one, { way }]) => `${sql.quoted(column(one))} ${TYPES[engine][way] ?? 'varchar'}`)].join(', ')})`)
    for (let at = 0; at < LOOKED_AT; at++) await server.run(`insert into ${here} values (${[String(at), ...looked.map(([, { way, holds }]) => literal(way, holds(at)))].join(', ')})`)
  }, 300_000)
  afterAll(async () => { await opened?.close(); await server?.close() }, 60_000)

  /** `isPlain`: false for the first rows in the order of an index, which a database gives without a look at the others. */
  const ask = async (question: string, isPlain = true): Promise<{ rows: unknown[][]; text: string; early: unknown }> => {
    const found = checkQuestion(question, askable, { today: TODAY, limit: 1000 })
    if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
    const asked: WrittenQuestion = writeQuestion(sql, found.question, new Map(found.question.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen: null }])), { today: TODAY, person: { id: 'u-7', email: null } }, { isPlain })
    const text = asked.parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join('')
    const rows = await opened.connection.query(text, asked.values)
    return { rows: rows.map((row) => asked.read(asked.names.map((one) => { const cell = row[one] ?? row[one.toUpperCase()]; return cell === null || cell === undefined ? null : String(cell) }))), text, early: asked.early }
  }

  /** The draft of the table, with what it says about each column: whether it holds days, and how they are written. */
  async function drafted(reader: DatabaseReader): Promise<{ found: Record<string, unknown>; text: string; fields: Record<string, { type?: string; format?: string; written?: string; agents_may?: unknown }> }> {
    const drafts = await draftFromDatabase({ reader, tables: [{ schema: server.schema, name: column('drafted') }], exampleValues: true })
    const placed = await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, '2027-01-01T00:00:00Z', { ask: 'c' })
    const [entry] = placed.map.entries
    const made = entry!.content.fields as Record<string, object>
    return {
      found: Object.fromEntries(Object.keys(FOUND).map((one) => { const at = drafts.tables[0]!.columns.find((its) => its.name === column(one))!; return [one, at.written === undefined ? null : [at.written.as, at.written.odd]] })),
      text: (entry!.open ?? []).filter(({ code }) => code === 'written_days').map(({ text }) => text).join(' '),
      fields: Object.fromEntries(Object.keys(FOUND).map((one) => [one, made[column(one)]!])),
    }
  }

  describe(`days in digits on ${engine}`, () => {
    test('a draft finds them by itself, and nothing else', async () => {
      const described = await opened.reader.describe([{ schema: server.schema, name: column('drafted') }])
      const wanted = Object.fromEntries(Object.entries(FOUND).map(([one, { is, odd = 0 }]) => [one, is === null ? null : [is, odd]]))
      // the reader of Studio, and the one of a connection whose tables are known already
      const readers = [...(engine === 'sap' ? [] : [opened.reader]), ...(['postgresql', 'sqlserver', 'sap'].includes(engine) ? [storedReader(opened.connection, { name: 'made-up', engine: engine as StoredEngine, tables: described.tables })] : [])]
      for (const reader of readers) {
        const { found, text, fields } = await drafted(reader)
        expect(found).toEqual(wanted)
        expect(fields.abgdat).toMatchObject({ type: 'string', format: 'date', written: 'yyyymmdd', agents_may: ['show', 'group'] })
        expect(fields.shipped).toMatchObject({ format: 'date', written: 'yyyy-mm-dd' })
        expect(fields.order_no!.written).toBeUndefined()
        expect(text).toContain('20261104')
        expect(text).toContain('In 1 of 120 rows')
        // no value of a row
        expect(text).not.toContain('99991231')
      }
      expect(readers.length).toBeGreaterThan(0)
    }, 60_000)

    test('two systems are compared by these days: the newest one, and the day of each row', async () => {
      const as = (way: Way): WrittenDay => (way === 'lines' || way === 'lined' ? 'yyyy-mm-dd' : 'yyyymmdd')
      const isWay = new Map(ways.map((way) => [column(`d_${way}`), way]))
      const known = { ...table, columns: table.columns.map((one) => (isWay.has(one.name) ? { ...one, written: { as: as(isWay.get(one.name)!), filled: ROWS, odd: 0 } } : one)) }
      const keys = keyQuestions(opened.connection, engine)
      const [kept, real] = [ways.map((way) => column(`d_${way}`)), ways.map((way) => column(`r_${way}`))]
      for (const today of [TODAY, '2026-11-29']) {
        const [found, wanted] = [await keys.newest(known, kept, today), await keys.newest(known, real, today)]
        expect(found).toEqual(wanted)
        expect(found.ok && found.value.every((one) => one !== null && one <= today)).toBe(true)
      }
      const rows = async (columns: readonly string[]) => {
        const answer = await keys.rows({ table: known, columns: [column('row_no')] }, [['0'], ['5'], [String(DAYS.length)]], columns)
        // a database gives them in any order
        return answer.ok ? answer.value.toSorted((a, b) => Number(a.key[0]) - Number(b.key[0])) : answer
      }
      const [found, wanted] = [await rows(kept), await rows(real)]
      expect(found).toEqual(wanted)
      expect((found as Extract<typeof found, unknown[]>).map(({ values }) => (values.every((one) => one !== null) ? 'all' : values.every((one) => one === null) ? 'none' : 'some'))).toEqual(['all', 'all', 'none'])
    }, 60_000)

    for (const way of ways) test(`${way}: each answer is the one of real days, and what is no day is nothing`, async () => {
      for (const question of DAY_QUESTIONS) {
        const [kept, real] = [await ask(question.replaceAll('§', way)), await ask(question.replaceAll('§', `real_${way}`))]
        expect([question, kept.rows]).toEqual([question, real.rows])
      }
      for (const question of ['select row_no, § from kept order by § desc, row_no limit 12', 'select row_no, § from kept order by § limit 1', 'select max(§) as last from kept', 'select min(§) as first from kept', "select max(§) as last from kept where § < date '2100-01-01'"]) {
        const [kept, real] = [await ask(question.replaceAll('§', way), false), await ask(question.replaceAll('§', `real_${way}`))]
        expect([question, kept.rows]).toEqual([question, real.rows])
        // an index has the digits in the order of their days, where the texts of such a column have an order
        const hasOrder = engine !== 'sap' && !(way === 'memo' && (engine === 'sqlserver' || engine === 'oracle'))
        expect([question, kept.early !== undefined, kept.text.includes('in_order')]).toEqual([question, hasOrder, hasOrder])
      }
      // a day beside a day: what is none fits nothing, whatever stands on the other side
      for (const question of ['select count(*) as n from kept where § < due', 'select count(*) as n from kept where due <= §', 'select count(*) as n from kept where § <> due', 'select sum(due - §) as days from kept']) {
        const [kept, real] = [await ask(question.replaceAll('§', way)), await ask(question.replaceAll('§', `real_${way}`))]
        expect([question, kept.rows]).toEqual([question, real.rows])
      }
      // it is no test of two empty answers
      expect((await ask(`select count(*) as n from kept where ${way} is not null`)).rows).toEqual([[String(DAYS.length)]])
    }, 120_000)
  })
}
