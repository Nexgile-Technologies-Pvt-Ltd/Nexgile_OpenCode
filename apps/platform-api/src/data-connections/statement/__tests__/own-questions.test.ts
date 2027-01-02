/**
 * What the product writes itself passes its own check, for each of the ten systems: the numbers of a map, and questions made by chance as they go to one source. A share in "only where", and a
 * sum of amounts that are divided by a rate, were refused at the four systems that are no database, because the check did not know how our own program divides (found with #2424).
 */
import { describe, expect, test } from 'bun:test'
import { type AskedRows, QUESTION_SQL, writeNumber, writeQuestion, type QuestionTable } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion, type CheckedQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import { checkNumber } from '@nexgile/agent-spec/meanings'
import { askThree, THREE_MAP, THREE_TODAY } from '@nexgile/data-across/bench'
import { DATA_SYSTEMS } from '@nexgile/platform-client'
import { checkStatement, type Shows } from '../check.ts'
import type { SystemKind } from '../systems.ts'
import { withValues } from '../values.ts'

const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 60)
const FRONT: Partial<Record<SystemKind, string>> = { snowflake: 'DB', bigquery: 'proj-1', databricks: 'main' }
const MOMENT: Partial<Record<SystemKind, string>> = { sqlserver: 'datetime2', bigquery: 'datetime', snowflake: 'timestamp_ntz(9)', databricks: 'timestamp_ntz', salesforce: 'datetime', sap: 'DateTimeOffset', servicenow: 'glide_date_time', dynamics: 'DateTimeType' }
const own = THREE_MAP.objects
/** The customer is a thing of several sources, so the questions are about the records of each one. */
const askable = askableOf(THREE_MAP, Object.keys(own), () => true, ['boss'])

/** Those of `askThree` that are about records of these tables alone, as if all of them lay in one source. */
const questions: Array<{ text: string; question: CheckedQuestion }> = []
for (let at = 0; questions.length < QUESTIONS; at++) {
  const text = askThree(at)
  const checked = checkQuestion(text, askable, { today: THREE_TODAY, limit: 100 })
  if (checked.ok) questions.push({ text, question: checked.question })
}
const FORMULAS = [
  'sum(amount)', 'sum(amount) / count()', 'sum(amount / (no + 1))', 'average(amount / 3)', 'count_different(kunnr) / count()', 'average(days_between(booked, posted))', 'max(amount) - min(amount)', 'sum(amount) / (count() + 1) * 100',
  'median(amount)', 'percentile(days_between(booked, posted), 0.9)', 'median(amount / 3, no > 5) / average(amount)', '100 * count(amount > 5) / count() - percentile(amount, 0.001)',
]

describe.each([...DATA_SYSTEMS])('%s', (system) => {
  const columnsOf = (id: string) => Object.entries(own[id]!.fields).map(([name, { type, ...more }]) => {
    const { format } = more as { format?: string }
    const kind = type === 'integer' ? ['integer', 'integer'] : type === 'boolean' ? ['boolean', 'boolean'] : format === 'decimal' ? ['decimal', 'decimal(18,2)'] : format === 'date' ? ['date', 'date'] : format === 'date-time' ? ['moment', MOMENT[system] ?? 'timestamp without time zone'] : ['text', 'varchar(80)']
    return { name, kind: kind[0], type: kind[1], nullable: true }
  })
  const pathOf = (id: string): string[] => [...(FRONT[system] ? [FRONT[system]] : []), 'sales', id]
  const shows: Shows = { system, schema: 'sales', schemas: ['sales'], tables: Object.keys(own).map((id) => ({ path: pathOf(id), columns: Object.keys(own[id]!.fields), hidden: new Map(), isListed: false })) }
  const tableOf = (id: string) => ({ schema: 'sales', name: id, columns: columnsOf(id), key: own[id]!.key, uniques: [], indexes: [], links: [] }) as unknown as QuestionTable['table']
  const sql = QUESTION_SQL[system]
  const said = (text: string): Promise<string> => checkStatement(text, shows).then(() => 'passes', (error: Error) => error.message)

  test('questions made by chance', async () => {
    const refused: string[] = []
    for (const { text, question } of questions) {
      const tables = new Map(everyTableOf(question).map(({ as, id }): [string, QuestionTable] => [as, { alias: as, fields: own[id]!.fields as QuestionTable['fields'], table: tableOf(id), clocks: { from: 'UTC', to: own[id]!.questions!.time_zone ?? 'UTC' }, seen: null }]))
      const written = writeQuestion(sql, question, tables, { today: THREE_TODAY })
      const answer = await said(withValues(system, written.parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join(''), written.values))
      if (answer !== 'passes') refused.push(`${text}: ${answer}`)
    }
    expect(refused).toEqual([])
  }, 60_000)

  test.each(FORMULAS)('the number %s', async (formula) => {
    const { invoice } = own
    const table = { id: 'invoice', fields: invoice!.fields }
    const checked = checkNumber({ formula, where: 'amount / 2 > 10 and not is_missing(kunnr)', day: 'booked' } as never, table as never)
    expect(checked.problems).toEqual([])
    const rows = { alias: 'f', fields: invoice!.fields, table: tableOf('invoice'), clocks: { from: 'UTC', to: 'Europe/Berlin' } } as unknown as AskedRows
    const { text, values } = writeNumber(sql, rows, checked, { today: THREE_TODAY }, { days: { of: 'booked', from: '2026-01-01', to: '2026-12-31' } })
    expect(await said(withValues(system, text, values))).toBe('passes')
  })
})
