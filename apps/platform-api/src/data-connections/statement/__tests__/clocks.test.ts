/**
 * What the product writes itself passes its own check, also where the source and the company have different clocks. Such a question brings every time since 1916 at which one of the clocks was put
 * forward or back, and it was refused as a row of things that hang on each other (found with #2479): a list with a date and a time, and a number for each month.
 */
import { describe, expect, test } from 'bun:test'
import { tangleOf } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { DATA_SYSTEMS } from '@nexgile/platform-client'
import { checkStatement, MOST_LETTERS, type Shows } from '../check.ts'
import type { SystemKind } from '../systems.ts'
import { withValues } from '../values.ts'

const FRONT: Partial<Record<SystemKind, string>> = { snowflake: 'DB', bigquery: 'proj-1', databricks: 'main' }
const MOMENT: Partial<Record<SystemKind, string>> = { sqlserver: 'datetime2', bigquery: 'datetime', snowflake: 'timestamp_ntz(9)', databricks: 'timestamp_ntz' }
const TIMES = ['opened', 'due', 'closed', 'changed']
/** All that an order has gone through. */
const STEPS = Array.from({ length: 12 }, (_, at) => `step_${at + 1}`)
const field = (type: object) => ({ ...type, nullable: true, agents_may: ['show', 'group', 'filter'] })
const fields = { no: field({ type: 'integer' }), state: field({ type: 'string' }), ...Object.fromEntries([...TIMES, ...STEPS].map((name) => [name, field({ type: 'string', format: 'date-time' })])) }
const ticket = { title: 'Ticket', table: 'sales.tickets', key: ['no'], fields, questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } }
const askable = askableOf({ objects: { ticket }, links: {}, numbers: {}, examples: {} } as never, ['ticket'], () => true)

const ASKED = [
  `select ${TIMES.join(', ')}, state from ticket order by opened desc limit 20`,
  `select no, ${[...TIMES, ...STEPS].join(', ')} from ticket order by opened desc limit 20`,
  "select date_trunc('month', opened) as month, count(*) as n from ticket group by 1 order by 1",
  "select date_trunc('month', opened) as month, date_trunc('month', closed) as until, count(*) as n from ticket group by 1, 2 order by 1, 2",
  'select state, avg(minutes_between(opened, closed)) as minutes, max(changed) as last from ticket group by state',
]
/** Both are put forward and back, and not on the same days. The clocks of London and Lisbon have the longest histories: a statement has to hold more of them than of any others. */
const CLOCKS = [
  { from: 'UTC', to: 'Europe/Berlin' }, { from: 'America/New_York', to: 'Europe/Berlin' }, { from: 'Europe/Berlin', to: 'Australia/Sydney' }, { from: 'America/New_York', to: 'Europe/London' },
  { from: 'Europe/London', to: 'Europe/Lisbon' },
]

describe.each([...DATA_SYSTEMS])('%s', (system) => {
  const path = [...(FRONT[system] ? [FRONT[system]] : []), 'sales', 'tickets']
  const shows: Shows = { system, schema: 'sales', schemas: ['sales'], tables: [{ path, columns: Object.keys(fields), hidden: new Map(), isListed: false }] }
  const columns = Object.keys(fields).map((name) => ([...TIMES, ...STEPS].includes(name) ? { name, kind: 'moment', type: MOMENT[system] ?? 'timestamp without time zone' } : name === 'no' ? { name, kind: 'integer', type: 'integer' } : { name, kind: 'text', type: 'varchar(20)' }))
  const table = { schema: 'sales', name: 'tickets', columns, key: ['no'], uniques: [], indexes: [], links: [] } as unknown as QuestionTable['table']

  test.each(CLOCKS)('a list with sixteen times and a number for each month pass the check, with the clock of $from in the source and that of $to in the company', async (clocks) => {
    for (const query of ASKED) {
      const checked = checkQuestion(query, askable, { today: '2027-01-01', limit: 100 })
      if (!checked.ok) throw new Error(checked.problems[0]!.message)
      const sql = QUESTION_SQL[system]
      const written = writeQuestion(sql, checked.question, new Map(checked.question.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table, clocks, seen: null }])), { today: '2027-01-01' })
      const text = withValues(system, written.parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join(''), written.values)
      expect({ query, isShort: text.length < MOST_LETTERS, isFarFromTheLimit: tangleOf(text) < 900_000 }).toEqual({ query, isShort: true, isFarFromTheLimit: true })
      expect(await checkStatement(text, shows).then(() => 'passes', (error: Error) => `${query}: ${error.message}`)).toBe('passes')
    }
  })
})
