/**
 * Numbers that are none. A program that works with tables writes `NaN` where a value is missing, and `Infinity` where it has divided by zero, and a column of floating-point numbers holds both. One of
 * them must not end a question, take a whole sum with it, or be the largest number of all.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion, type Askable, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn, FIGURES_TODAY } from '../../testing/figures.ts'
import { wrongAmong } from './far-days-tests.ts'
import type { MeaningsServer } from './meanings-tests.ts'

type Engine = Extract<SqlEngine, 'postgresql' | 'oracle'>
/** `rate` and `half`: floating point with eight bytes and with four. `paid`: with digits behind the point, where only some systems have `NaN`. */
export const NUMBERS = ['rate', 'half', 'paid'] as const
export type NoNumber = (typeof NUMBERS)[number]
const TYPES: Record<Engine, Record<NoNumber, string>> = {
  postgresql: { rate: 'double precision', half: 'real', paid: 'numeric' },
  oracle: { rate: 'binary_double', half: 'binary_float', paid: 'number(12, 2)' },
}
/** What stands in each row, and the team that it belongs to. */
export const ROWS: ReadonlyArray<{ value: string | null; team: 'north' | 'south' | 'nobody' }> = [
  { value: '1.5', team: 'north' }, { value: '100.25', team: 'north' }, { value: 'NaN', team: 'north' }, { value: '-3.25', team: 'south' }, { value: 'Infinity', team: 'south' }, { value: '0', team: 'south' },
  { value: '-Infinity', team: 'north' }, { value: null, team: 'south' }, { value: 'NaN', team: 'nobody' }, { value: 'Infinity', team: 'nobody' }, { value: '100.25', team: 'south' },
]
/** What somebody reads there. */
export const readIn = (value: string | null): number | null => (value === null || !Number.isFinite(Number(value)) ? null : Number(value))

const SIGNS: Record<string, (a: number, b: number) => boolean> = { '=': (a, b) => a === b, '<>': (a, b) => a !== b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b }
const cell = (value: string | number | null): string => String(value ?? '')
/** Of nothing it is 0. */
const sumOf = (values: number[]): number => values.reduce((all, one) => all + one, 0)
const rounded = (value: number | null): string => (value === null ? '' : String(Number(value.toFixed(4))))

export function askedOfNumbers(column: NoNumber): Array<{ query: string; lines: string[] }> {
  const all = ROWS.map(({ value, team }, at) => ({ no: at + 1, team, value: readIn(value) }))
  const there = all.flatMap(({ value }) => value ?? [])
  const where = (condition: string, fits: (value: number | null) => boolean) => ({ query: `select row_no from numbers where ${condition}`, lines: all.filter(({ value }) => fits(value)).map(({ no }) => String(no)) })
  const teams = ['north', 'south', 'nobody'].map((team) => ({ team, rows: all.filter((row) => row.team === team), values: all.filter((row) => row.team === team).flatMap(({ value }) => value ?? []) }))
  return [
    { query: `select row_no, ${column} from numbers`, lines: all.map(({ no, value }) => `${no}|${cell(value)}`) },
    { query: `select row_no, ${column} from numbers order by ${column} desc limit 3`, lines: all.toSorted((a, b) => (b.value ?? -1e9) - (a.value ?? -1e9) || a.no - b.no).slice(0, 3).map(({ no, value }) => `${no}|${cell(value)}`) },
    { query: `select count(*) as a, count(${column}) as b, min(${column}) as d, max(${column}) as e from numbers`, lines: [[all.length, there.length, Math.min(...there), Math.max(...there)].join('|')] },
    { query: `select team, sum(${column}) as a, avg(${column}) as b from numbers group by team`, lines: teams.map(({ team, values }) => [team, rounded(sumOf(values)), rounded(values.length === 0 ? null : sumOf(values) / values.length)].join('|')) },
    { query: `select team, sum(${column} * 2 + 1) as a from numbers group by team`, lines: teams.map(({ team, values }) => [team, rounded(sumOf(values.map((value) => value * 2 + 1)))].join('|')) },
    { query: `select team, count(*) as n from numbers group by team having sum(${column}) > 50`, lines: teams.filter(({ values }) => sumOf(values) > 50).map(({ team, rows }) => `${team}|${rows.length}`) },
    { query: `select team, sum(case when ${column} > 50 then 1 else 0 end) as n from numbers group by team`, lines: teams.map(({ team, values }) => `${team}|${values.filter((value) => value > 50).length}`) },
    { query: `select ${column}, count(*) as n from numbers group by ${column}`, lines: [...new Set(all.map(({ value }) => value))].map((value) => `${cell(value)}|${all.filter((one) => one.value === value).length}`) },
    where(`${column} is null`, (value) => value === null),
    where(`${column} is not null`, (value) => value !== null),
    ...['-3.25', '0', '50', '100.25'].flatMap((other) => Object.entries(SIGNS).flatMap(([sign, fits]) => [
      where(`${column} ${sign} ${other}`, (value) => (value === null ? sign === '<>' : fits(value, Number(other)))),
      where(`not (${column} ${sign} ${other})`, (value) => (value === null ? sign !== '<>' : !fits(value, Number(other)))),
    ])),
    where(`${column} between 0 and 100`, (value) => value !== null && value >= 0 && value <= 100),
    where(`${column} * 2 > 10`, (value) => value !== null && value * 2 > 10),
  ]
}

const field = (more: Record<string, unknown>): Record<string, unknown> => ({ nullable: true, agents_may: ['show', 'group'], ...more })
export function askableNumbers(table: string, named: (field: string) => string): { askable: Askable; check: (query: string) => CheckedQuestion } {
  const fields = Object.fromEntries(Object.entries({ row_no: field({ type: 'integer' }), team: field({ type: 'string' }), ...Object.fromEntries(NUMBERS.map((name) => [name, field({ type: 'string', format: 'decimal', agents_may: ['show', 'group', 'add_up'] })])) }).map(([name, of]) => [name, { ...of, column: named(name) }]))
  const numbers = { title: 'Numbers', table, key: ['row_no'], fields, questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } }
  const askable = askableOf({ objects: { numbers }, links: {}, numbers: {}, examples: {} } as never, ['numbers'], () => true)
  return {
    askable,
    check: (query) => {
      const found = checkQuestion(query, askable, { today: FIGURES_TODAY, limit: 100 })
      if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
      return found.question
    },
  }
}

export function noNumberTests(engine: Engine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const name = columnIn(engine, 'no_numbers')
  const { askable, check } = askableNumbers(`x.${name}`, (column) => columnIn(engine, column))
  const literal = (value: string | null, column: NoNumber): string => {
    if (value === null || (engine === 'oracle' && column === 'paid' && readIn(value) === null)) return 'null'
    if (engine === 'postgresql') return `'${value}'`
    return readIn(value) !== null ? value : `${value.startsWith('-') ? '-' : ''}binary_${column === 'rate' ? 'double' : 'float'}_${value === 'NaN' ? 'nan' : 'infinity'}`
  }

  describe(`numbers that are none on a real ${engine}`, () => {
    let server: MeaningsServer
    let opened: OpenedDatabase
    let table: QuestionTable['table']
    beforeAll(async () => {
      server = await start()
      const place = `${sql.quoted(server.schema)}.${sql.quoted(name)}`
      const quoted = (column: string): string => sql.quoted(columnIn(engine, column))
      await server.run(`create table ${place} (${quoted('row_no')} int, ${quoted('team')} varchar(20), ${NUMBERS.map((column) => `${quoted(column)} ${TYPES[engine][column]}`).join(', ')})`)
      for (const [at, { value, team }] of ROWS.entries()) await server.run(`insert into ${place} values (${at + 1}, '${team}', ${NUMBERS.map((column) => literal(value, column)).join(', ')})`)
      for (const column of NUMBERS) await server.run(`create index ${engine === 'oracle' ? `"${server.schema}".` : ''}none_by_${column} on ${place} (${quoted(column)})`)
      opened = openDatabase({ url: server.url as string, name: 'made-up' })!
      const found = await opened.reader.describe([{ schema: server.schema, name }])
      expect(found.notRead).toEqual([])
      table = found.tables[0]!
    }, 240_000)
    afterAll(async () => {
      await opened?.close()
      await server?.close()
    }, 60_000)

    for (const column of NUMBERS) {
      test(`${TYPES[engine][column]}: each question gives what somebody counts by hand`, async () => {
        const ask = async (query: string): Promise<string[]> => {
          const question = check(query)
          const written = writeQuestion(sql, question, new Map(question.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen: null }])), { today: FIGURES_TODAY })
          const lines = await opened.connection.query(written.parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join(''), written.values)
          const read = lines.map((line) => written.read(written.names.map((one) => { const value = (line as Record<string, unknown>)[one]; return value === null || value === undefined ? null : String(value) })).map(cell).join('|'))
          // the reader takes one line more, to say that there are more
          return question.limit === 3 ? read.slice(0, 3) : read
        }
        expect(await wrongAmong(askedOfNumbers(column), ask)).toEqual([])
      }, 60_000)
    }
  })
}
