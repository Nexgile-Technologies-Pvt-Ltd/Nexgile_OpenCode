/** How a source is asked for the number of a working day. Which numbers come out of it: `working-days-tests.ts` of the Runtime, on real servers. */
import { describe, expect, test } from 'bun:test'
import { type Expr, parseExpression } from '@nexgile/agent-spec/expr'
import { type Columns, workingDaysOf } from '@nexgile/agent-spec/meanings'
import { USUAL_DAYS, type WorkingDays, writeWorkingDays } from '@nexgile/agent-spec/working-days'
import { table } from '../../from-sql/__tests__/memory-database.ts'
import { isTangled, tangleOf } from '../../from-sql/tangled.ts'
import { type AskedRows, type Asking, NotWritten, QUESTION_SQL, RowsWriter } from '../index.ts'

const day = (written?: string) => ({ type: 'string', format: 'date', agents_may: ['show'], ...(written && { written }) })
const fields = { ordered: day(), shipped: day(), digits: day('yyyymmdd'), region: { type: 'string', agents_may: ['show'] } } as unknown as Columns
const ROWS: AskedRows = { alias: 'f', fields, table: table('sales.orders', { ordered: 'date', shipped: 'date', digits: 'integer', region: 'text' }), clocks: { from: 'UTC', to: 'Europe/Berlin' } }
const ASKING: Asking = { today: '2027-03-31', person: { id: 'u-1', email: null } }
type Engine = keyof typeof QUESTION_SQL
const ENGINES = Object.keys(QUESTION_SQL) as Engine[]
const USUAL = writeWorkingDays(USUAL_DAYS)
const BERLIN = writeWorkingDays({ ...USUAL_DAYS, holidays: 'de-be', closed: ['2026-12-24'] })
const parsed = (text: string): Expr => { const found = parseExpression(text, { inRows: true }); if (!found.ok) throw new Error(found.problem.message); return found.expr }
/** `days(a, b) > 2 and …`, with the days of a calendar. */
const write = (text: string, calendar: string, engine: Engine = 'postgresql', asking = ASKING) => {
  const ready = (expr: Expr): Expr => (expr.kind === 'call' && expr.name === 'working_days_between' ? workingDaysOf([expr.args[0]!, expr.args[1]!], calendar, expr) : expr.kind === 'compare' || expr.kind === 'logic' ? { ...expr, left: ready(expr.left), right: ready(expr.right) } : expr)
  const writer = new RowsWriter(QUESTION_SQL[engine], ROWS, asking)
  return { text: writer.condition(ready(parsed(text))), values: writer.values }
}
const LATE = 'working_days_between(ordered, shipped) > 2'

describe('the number of a working day', () => {
  test('in every system it is made of weeks and the day of the week, and nothing of it is a value beside the query', () => {
    for (const engine of ENGINES) {
      const { text, values } = write(LATE, USUAL, engine)
      expect([engine, text.split(/5 \* floor\(/).length - 1, text.split('when 1 then 1 when 2 then 2 when 3 then 3 when 4 then 4 else 5 end').length - 1, values.length, /undefined|NaN|null/.test(text)]).toEqual([engine, 2, 2, 0, false])
      for (const column of ['ordered', 'shipped']) expect([engine, text.includes(QUESTION_SQL[engine].quoted(column))]).toEqual([engine, true])
    }
  })

  test('a week of another company, and one in which each day is a working day', () => {
    const of = (week: WorkingDays['week']) => write(LATE, writeWorkingDays({ ...USUAL_DAYS, week })).text
    expect(of(['mon', 'sat'])).toContain('when 1 then 1 when 2 then 1 when 3 then 1 when 4 then 1 when 5 then 1 else 2 end')
    expect(of(['sun'])).toContain('when 1 then 0 when 2 then 0 when 3 then 0 when 4 then 0 when 5 then 0 when 6 then 0 else 1 end')
    expect(of(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])).toContain('when 6 then 6 else 7 end')
  })

  test('the days without work of a year are a list that somebody can read, the newest first, and only as far as the question asks', () => {
    const within = (first: string, last: string) => write(LATE, BERLIN, 'postgresql', { ...ASKING, daysOf: () => ({ first, last }) }).text
    const december = within('2026-12-01', '2026-12-31')
    // what lies before it is one number, and nothing behind it is asked for
    expect([december.includes("date '2026-12-24'"), december.includes("date '2026-12-25'"), december.includes('2026-05-01'), december.includes('2027-01-01')]).toEqual([true, true, false, false])
    expect([...within('2026-01-02', '2026-12-31').matchAll(/"ordered" >= date '([\d-]+)' then (\d+)/g)].map(([, day]) => day)).toEqual(['2026-12-25', '2026-12-24', '2026-05-25', '2026-05-14', '2026-05-01', '2026-04-06', '2026-04-03'])
    // a week without one, and a time that nobody can have
    expect(within('2026-07-06', '2026-07-12')).toMatch(/end - \d+\)/)
  })

  test('those of forty years are no list of conditions, which the check of the statements would refuse', () => {
    for (const engine of ENGINES) {
      const { text, values } = write(LATE, BERLIN, engine)
      const sql = `select count(*) as n from sales.orders f where ${text}`
      expect([engine, isTangled(sql), tangleOf(sql) < 100_000, sql.length < 20_000, values.length]).toEqual([engine, false, true, true, 0])
    }
    expect(write(LATE, BERLIN, 'postgresql').text).toContain("'::integer[])")
    expect(write(LATE, BERLIN, 'mysql').text).toContain('interval(')
    expect(write(LATE, BERLIN, 'bigquery').text).toContain('range_bucket(')
  })

  test('a day that stands there in digits is read first, and up to a fixed day one number stands there', () => {
    for (const engine of ENGINES) expect([engine, write('working_days_between(digits, shipped) > 2', USUAL, engine).text.includes(QUESTION_SQL[engine].quoted('digits'))]).toEqual([engine, true])
    expect(write('working_days_between(2027-01-04, shipped) > 2', USUAL).text).toContain('33136')
    expect(write('working_days_between(ordered, today()) > 2', USUAL).text).toContain('33198')
  })

  test('a column that is no day is none', () => {
    expect(() => write('working_days_between(region, shipped) > 2', USUAL)).toThrow(NotWritten)
  })
})
