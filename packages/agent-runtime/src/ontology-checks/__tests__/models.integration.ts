/**
 * The numbers of models that somebody brings in (DRF-4), in a real PostgreSQL: each one is asked as its own program asks it, and as the map asks it after the
 * translation. Both have to give the same. `NEXGILE_WRITE_KNOWN=1` writes the answers of PostgreSQL into the file that the unit tests compare with.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { filesIn, KNOWN, MODELS, numbersByName, SHOP, SHOP_TABLES, shopSource, TODAY, TRUTH, type TriedFormat } from '@nexgile/agent-ontology/bench'
import { draftFromModel, readModel } from '@nexgile/agent-ontology/from-models'
import { QUESTION_SQL, writeNumber } from '@nexgile/agent-ontology/questions'
import { checkNumber } from '@nexgile/agent-spec/meanings'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'

let database: TestDatabase
let sql: SQL
beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  sql = new SQL(database.url, { max: 1 })
  // in "filled" a text without a letter is no text, as it is for the map
  await sql.unsafe('create schema filled')
  for (const [name, { columns, rows }] of Object.entries(SHOP)) {
    const list = Object.entries(columns).map(([column, { type, isFilled }]) => `"${column}" ${type}${isFilled ? ' not null' : ''}`).join(', ')
    for (const schema of ['public', 'filled']) {
      await sql.unsafe(`create table ${schema}.${name} (${list}, primary key (id))`)
      await sql.unsafe(`insert into ${schema}.${name} select * from json_populate_recordset(null::${schema}.${name}, $1::text::json)`, [JSON.stringify(schema === 'public' ? rows : rows.map((row) => Object.fromEntries(Object.entries(row).map(([column, value]) => [column, value === '' ? null : value]))))])
    }
  }
}, 60_000)
afterAll(async () => { await sql?.close(); await database?.drop() })

const valueOf = async (query: string, schema: string): Promise<string | null> => {
  await sql.unsafe(`set search_path to ${schema}`)
  const [row] = (await sql.unsafe(`select (${query})::numeric::text as value`)) as { value: string | null }[]
  return row!.value
}
const near = (left: string | number | null, right: string | number | null): boolean => left === right || (left !== null && right !== null && Math.abs(Number(left) - Number(right)) <= 1e-9 * Math.max(1, Math.abs(Number(right))))

const written: Record<string, Record<string, string | null>> = {}
describe.each(Object.keys(TRUTH) as TriedFormat[])('%s', (format) => {
  const read = readModel(filesIn(format))
  if (!read.ok) throw new Error(read.message)
  const numbers = numbersByName(draftFromModel({ model: read.model, ref: 'shop', readAt: '2027-01-04', tables: shopSource() }))

  test('each number gives in the map what it gives in its own program', async () => {
    const wrong: string[] = []
    written[format] = {}
    for (const [name, truth] of Object.entries(TRUTH[format])) {
      const number = numbers.get(name)
      const isBlank = number?.notes.some(({ code }) => code === 'blank_text') === true
      const right = await valueOf(truth, isBlank ? 'filled' : 'public')
      written[format]![name] = right
      if (!number) continue
      const { object, content } = number
      const checked = checkNumber(content, { fields: object.fields as never })
      if (checked.problems.some(({ severity }) => severity === 'error')) { wrong.push(`${name}: ${checked.problems[0]!.message}`); continue }
      const table = SHOP_TABLES.find((one) => `public.${one.name}` === object.table)!
      const query = writeNumber(QUESTION_SQL.postgresql, { alias: 't', fields: object.fields as never, table, clocks: { from: 'UTC', to: 'UTC' } }, checked, { today: TODAY })
      const [row] = (await sql.unsafe(query.text, query.values)) as Record<string, unknown>[]
      const exact = query.read(query.columns.map((column) => (row![column] === null ? null : String(row![column]))))
      const value = exact && Number(exact.over) / Number(exact.under)
      if (!near(value, right)) wrong.push(`${name}: ${content.formula}${content.where ? ` where ${content.where}` : ''} gives ${value}, and ${truth} gives ${right}`)
    }
    expect(wrong).toEqual([])
  })

  test('the known answers of the unit tests are those of PostgreSQL', () => {
    if (process.env.NEXGILE_WRITE_KNOWN) writeFileSync(join(MODELS, 'known.json'), `${JSON.stringify({ ...KNOWN, [format]: written[format] }, null, 2)}\n`)
    else expect(written[format]).toEqual(KNOWN[format])
  })
})
