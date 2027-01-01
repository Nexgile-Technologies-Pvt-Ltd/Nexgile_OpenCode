/** DRF-4: the question of a number passes the check that stands in front of every database, in each of the systems, and its texts stay texts. */
import { describe, expect, test } from 'bun:test'
import { checkNumberEntry } from '@nexgile/agent-ontology/checks'
import { describedFrom } from '@nexgile/agent-ontology/from-models'
import { DATA_SYSTEMS, type DataSystem } from '@nexgile/platform-client'
import { checkStatement } from '../../../data-connections/statement/check.ts'
import { numberThrough } from '../number-question.ts'

/** How each system writes the types of the columns. */
const TYPES: Readonly<Record<DataSystem, Record<'text' | 'money' | 'whole' | 'day' | 'moment' | 'yes', string>>> = {
  postgresql: { text: 'text', money: 'numeric(12,2)', whole: 'integer', day: 'date', moment: 'timestamp with time zone', yes: 'boolean' },
  redshift: { text: 'character varying(200)', money: 'numeric(12,2)', whole: 'integer', day: 'date', moment: 'timestamp with time zone', yes: 'boolean' },
  snowflake: { text: 'TEXT', money: 'NUMBER(12,2)', whole: 'NUMBER(38,0)', day: 'DATE', moment: 'TIMESTAMP_TZ(9)', yes: 'BOOLEAN' },
  bigquery: { text: 'STRING', money: 'NUMERIC', whole: 'INT64', day: 'DATE', moment: 'TIMESTAMP', yes: 'BOOL' },
  databricks: { text: 'string', money: 'decimal(12,2)', whole: 'int', day: 'date', moment: 'timestamp', yes: 'boolean' },
  sqlserver: { text: 'nvarchar(200)', money: 'decimal(12,2)', whole: 'int', day: 'date', moment: 'datetimeoffset(7)', yes: 'bit' },
  salesforce: { text: 'string(200)', money: 'currency(12, 2)', whole: 'int(9)', day: 'date', moment: 'datetime', yes: 'boolean' },
  sap: { text: 'String(200)', money: 'Decimal(12, 2)', whole: 'Int32', day: 'Date', moment: 'DateTimeOffset', yes: 'Boolean' },
  servicenow: { text: 'string(200)', money: 'decimal', whole: 'integer', day: 'glide_date', moment: 'glide_date_time', yes: 'boolean' },
  dynamics: { text: 'String(200)', money: 'Money', whole: 'Integer', day: 'DateTime(DateOnly)', moment: 'DateTime(UserLocal)', yes: 'Boolean' },
}
const fields = {
  id: { type: 'string' }, status: { type: 'string' }, 'order total': { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] }, pieces: { type: 'integer', agents_may: ['show', 'add_up'] }, day: { type: 'string', format: 'date', agents_may: ['show', 'group'] },
  shipped_at: { type: 'string', format: 'date-time', agents_may: ['show', 'group'] }, due: { type: 'string', format: 'date' }, is_test: { type: 'boolean' },
}
const SAID = Object.fromEntries(Object.entries(fields).map(([name, field]) => [name.replace(' ', '_'), { ...field, agents_may: 'agents_may' in field ? field.agents_may : ['show'], column: name }]))
const object = { id: 'order', title: 'Orders', table: 'sales.orders', key: ['id'], fields: SAID, questions: { connection: 'erp', time_zone: 'Europe/Berlin', rows: [] } }

const TRICK = String.raw`x' or 1=1; drop table orders; -- \' " ${'`'} $1 @p1 ? :1`
const NUMBERS: Record<string, { formula: string; where?: string }> = {
  sum: { formula: 'sum(order_total)' },
  'sum of some rows': { formula: 'sum(order_total, status == "paid")', where: 'not is_test' },
  'a part of all': { formula: 'sum(order_total, status == "paid") / sum(order_total) * 100' },
  count: { formula: 'count()', where: 'status != "canceled" and is_missing(due)' },
  'count of some rows': { formula: 'count(status == "Übergrößen – ☃")' },
  'different values': { formula: 'count_different(status)' },
  average: { formula: 'average(order_total)' },
  'smallest and largest': { formula: 'max(order_total) - min(order_total)' },
  'rows of some days': { formula: 'count()', where: 'day >= 2026-01-01 and day < 2027-01-01' },
  'a moment and a day': { formula: 'count()', where: 'shipped_at >= 2026-01-01' },
  'work in a row': { formula: 'sum(order_total * pieces)' },
  'a text that is no text': { formula: 'sum(order_total)', where: `status == ${JSON.stringify(TRICK).replaceAll('\\\\', '\\\\')}` },
}

describe.each([...DATA_SYSTEMS])('%s', (system) => {
  const type = TYPES[system]
  const names = { id: type.text, status: type.text, 'order total': type.money, pieces: type.whole, day: type.day, shipped_at: type.moment, due: type.day, is_test: type.yes }
  const table = describedFrom({ schema: 'sales', name: 'orders', kind: 'table', about: null, rows: null, columns: Object.entries(names).map(([name, of]) => ({ name, type: of, about: null, shown: 'all' })), primaryKey: ['id'], references: null }, system)
  const shows = { system, schema: null, schemas: ['sales'], tables: [{ path: ['sales', 'orders'], columns: Object.keys(names), hidden: new Map(), isListed: false }] }

  test.each(Object.entries(NUMBERS))('%s', async (_, number) => {
    const asked: string[] = []
    const { results, numbers } = await checkNumberEntry({ id: 'n', title: 'A number', object: 'order', ...number }, {
      object, personal: new Set(), table, zone: 'UTC',
      rows: numberThrough(system, async (statement) => { asked.push(statement); return { row: { N0: '12.50', N1: '50' } } }) as never,
    }, '2027-01-01')
    expect(results).toMatchObject([{ name: 'formula', outcome: 'passed' }])
    expect(numbers.value).not.toBeNull()
    expect(asked).toHaveLength(1)
    expect(asked[0]).not.toContain('\u0001')
    // the parser of the system reads it as one question over this table alone
    const { tables } = await checkStatement(asked[0]!, shows)
    expect(tables.map(({ path }) => path.join('.'))).toEqual(['sales.orders'])
  })

  test('a text of the entry cannot end its place', async () => {
    let asked = ''
    await checkNumberEntry({ id: 'n', title: 'A number', object: 'order', ...NUMBERS['a text that is no text']! }, { object, personal: new Set(), table, zone: 'UTC', rows: numberThrough(system, async (statement) => { asked = statement; return { row: { n0: '1' } } }) as never }, '2027-01-01')
    const { sql } = await checkStatement(asked, shows)
    // still one statement with its condition at the end, and the words of the trick inside of a text
    const text = system === 'sqlserver' ? /'(?:[^']|'')*'/g : /'(?:[^'\\]|''|\\.)*'/g
    expect(sql.replace(text, '…')).not.toMatch(/drop|--|;/i)
  })

  test('a text with the mark in it is not asked', async () => {
    let times = 0
    const { results } = await checkNumberEntry({ id: 'n', title: 'A number', object: 'order', formula: 'count()', where: 'status == "a\u00010\u0001"' }, { object, personal: new Set(), table, zone: 'UTC', rows: numberThrough(system, async () => { times++; return { row: undefined } }) as never }, '2027-01-01')
    expect(times).toBe(0)
    expect(results[0]!.outcome).not.toBe('passed')
  })
})
