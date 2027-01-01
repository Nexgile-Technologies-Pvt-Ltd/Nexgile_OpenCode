/**
 * The same last step in the closed process and in a PostgreSQL that holds the same rows: 200 steps by chance over rows that are made to be awkward, and not one answer may differ, to the last
 * digit and the last line. The SQL of both comes out of one tree, and what is different between the two databases is what this looks for.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion } from '@nexgile/agent-ontology/questions'
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Columns } from '@nexgile/agent-spec/meanings'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { CLIENT, partsOf, SALE, salesAndClients, STEPS_ZONE, stepsByChance } from '@nexgile/data-across/bench'
import { putTogether, type Row } from '@nexgile/data-across/join'

const ASKER = { id: 'u-7', email: 'mia@acme.test' }
// texts by the number of each sign, as the closed process sorts them
const TYPES = { text: 'text collate "C"', integer: 'numeric', decimal: 'numeric', boolean: 'boolean', date: 'date', moment: 'timestamptz' } as const
type Kind = keyof typeof TYPES
const kindOf = ({ type, format }: { type: string; format?: string }): Kind =>
  type === 'integer' || type === 'boolean' ? type : format === 'decimal' || format === 'date' ? format : format === 'date-time' ? 'moment' : 'text'
const kinds = (fields: Columns): Array<[string, Kind]> => Object.entries(fields).map(([name, field]) => [name, kindOf(field as { type: string })])
const described = (name: string, fields: Columns): TableDescription => ({
  kind: 'table', schema: 'public', name, columns: kinds(fields).map(([column, kind]) => ({ name: column, kind, type: kind === 'text' ? 'text' : kind === 'moment' ? 'timestamp with time zone' : TYPES[kind], nullable: true })),
  primaryKey: null, uniqueKeys: [], foreignKeys: [], rows: { count: null, how: 'unknown' }, readable: true,
})
const clocks = { from: 'UTC', to: STEPS_ZONE }
const TABLES = new Map([['sale', { fields: SALE, table: described('sale', SALE), clocks, seen: null }], ['client', { fields: CLIENT, table: described('client', CLIENT), clocks, seen: null }]])

describe('the last step in the closed process and in PostgreSQL', () => {
  const rows = salesAndClients(41, 400)
  let database: TestDatabase
  let sql: SQL

  const there = async (question: CheckedQuestion): Promise<Array<Array<string | null>>> => {
    const { parts, values, names, read } = writeQuestion(QUESTION_SQL.postgresql, question, new Map(question.tables.map(({ as, id }) => [as, { ...TABLES.get(id)!, alias: as }])), { today: question.today, person: ASKER })
    const order: string[] = []
    const text = parts.map((part) => (typeof part === 'string' ? part : `$${order.push(values[part]!)}::text`)).join('')
    const lines = (await sql.unsafe(text, order)) as Array<Record<string, unknown>>
    return lines.slice(0, question.limit).map((line) => read(names.map((one) => (line[one] === null || line[one] === undefined ? null : String(line[one])))))
  }
  const fill = async (table: string, fields: Columns, all: Row[]): Promise<void> => {
    const columns = kinds(fields)
    await sql.unsafe(`create table ${table} (${columns.map(([name, kind]) => `"${name}" ${TYPES[kind]}`).join(', ')})`)
    const values = columns.map(([, kind], at) => (kind === 'moment' ? `(v->>${at})::timestamp at time zone 'UTC'` : `(v->>${at})::${kind === 'text' ? 'text' : TYPES[kind]}`))
    await sql.unsafe(`insert into ${table} select ${values.join(', ')} from jsonb_array_elements($1::text::jsonb) v`, [JSON.stringify(all)])
  }

  beforeAll(async () => {
    database = await createTestDatabase({ migrate: false, report: false })
    sql = new SQL(database.url, { max: 4 })
    await fill('sale', SALE, rows.sale)
    await fill('client', CLIENT, rows.client)
  }, 60_000)
  afterAll(async () => {
    await sql?.close()
    await database?.drop()
  }, 60_000)

  test('200 steps by chance have the same answer, line by line and digit by digit', async () => {
    const steps = stepsByChance(7, 200)
    const mistakes: unknown[] = []
    let lines = 0
    // several questions about the same rows, as an answer and the count of what has no partner are
    const groups = Array.from({ length: 20 }, (_, at) => steps.slice(at * 10, at * 10 + 10))
    await Promise.all(groups.map(async (group) => {
      const here = await putTogether({ parts: partsOf(rows), asks: group.map(({ question }) => question), asker: ASKER })
      if (!here.ok) {
        mistakes.push({ here, group: group.map(({ text }) => text) })
        return
      }
      for (const [at, { text, question }] of group.entries()) {
        const wanted = await there(question)
        const got = here.answers[at]!.rows
        lines += got.length
        const first = wanted.findIndex((line, place) => JSON.stringify(line) !== JSON.stringify(got[place]))
        if (first >= 0 || got.length !== wanted.length) mistakes.push({ text, lines: [got.length, wanted.length], here: got[first], postgresql: wanted[first] })
      }
    }))
    expect(mistakes.slice(0, 5)).toEqual([])
    expect(lines).toBeGreaterThan(2_000)
  }, 60_000)

  test('and so do those over no row at all', async () => {
    const steps = stepsByChance(11, 60).filter(({ question }) => question.isGrouped && question.keys.length === 0 && question.having === null)
    expect(steps.length).toBeGreaterThan(3)
    const here = await putTogether({ parts: partsOf({ sale: [], client: [] }), asks: steps.map(({ question }) => question), asker: ASKER })
    expect(here.ok && here.answers.every(({ rows: [line] }) => line!.every((value) => value === null || Number(value) === 0))).toBe(true)
  }, 60_000)
})
