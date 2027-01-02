/** From a time in one source to a time in another one, each with a clock of its own. What is right is counted from the rows, whose times are those of UTC. */
import { expect, test } from 'bun:test'
import { askableOf, checkQuestion, objectsOf } from '@nexgile/agent-spec/asked'
import { THREE_ACROSS, THREE_MAP, THREE_OBJECTS, THREE_TODAY, threeSources } from '../../../bench/index.ts'
import type { Row } from '../../join/index.ts'
import { planQuestion, type ToPlan } from '../../plan/index.ts'
import { runPlan } from '../index.ts'
import { MadeUpSources } from './made-up-sources.ts'

const { tables, links, ...others } = askableOf(THREE_MAP, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
const rows = threeSources(41, 160)
const at = (object: string, field: string) => Object.keys(THREE_MAP.objects[object]!.fields).indexOf(field)
const minute = (time: string): number => Math.floor(Date.parse(`${time.replace(' ', 'T')}Z`) / 60_000)
/** Each ticket with its invoice, and the minutes from the one to the other. */
const pairs = rows.ticket!.flatMap((ticket) => {
  const invoice = rows.invoice!.find((one) => one[at('invoice', 'company')] === ticket[at('ticket', 'company')] && one[at('invoice', 'no')] === ticket[at('ticket', 'invoice_no')])
  if (!invoice) return []
  const [from, to] = [invoice[at('invoice', 'posted')]!, ticket[at('ticket', 'opened')]!]
  return [{ id: ticket[0]!, state: invoice[at('invoice', 'state')]!, minutes: from === null || to === null ? null : minute(to) - minute(from) }]
})
const known = pairs.filter((one): one is typeof one & { minutes: number } => one.minutes !== null)
const FROM = 'from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no'

const sources = await MadeUpSources.with([...objectsOf(tables).values()].map(({ id, fields }) => ({ id, fields, rows: rows[id]! })))
async function ask(sql: string, more: Partial<ToPlan> = {}): Promise<readonly Row[]> {
  const checked = checkQuestion(sql, { tables, links, ...others }, { today: THREE_TODAY, limit: 1_000 })
  if (!checked.ok) throw new Error(checked.problems[0]!.message)
  const made = planQuestion({ question: checked.question, tables, rowsOf: (id) => rows[id]?.length ?? null, ...more })
  if (!made.ok) throw new Error(made.message)
  expect(made.plan.parts).toHaveLength(2)
  const found = await runPlan(made.plan, sources.source(), { asker: { id: 'u-1', email: 'mia@acme.test' } })
  if (!found.ok) throw new Error(found.message)
  return found.answer.rows
}
const numbers = (lines: readonly Row[]) => lines.map((line) => line.map((value) => (value === null ? null : Number(value)))).sort((a, b) => a[0]! - b[0]!)

test('the rows are enough to tell a mistake of an hour', () => {
  expect(known.length).toBeGreaterThan(40)
  expect(new Set(known.map(({ minutes }) => minutes)).size).toBeGreaterThan(20)
})
test('each pair has its minutes, and its hours with what is behind the point', async () => {
  expect(numbers(await ask(`select t.id, minutes_between(i.posted, t.opened), minutes_between(t.opened, i.posted) ${FROM}`))).toEqual(pairs.map(({ id, minutes }) => [Number(id), minutes, minutes === null ? null : 0 - minutes]).sort((a, b) => a[0]! - b[0]!))
  for (const [, hours, minutes] of numbers(await ask(`select t.id, hours_between(i.posted, t.opened), minutes_between(i.posted, t.opened) ${FROM}`))) {
    if (minutes === null) expect(hours).toBeNull()
    // an answer shows four digits behind the point
    else expect(hours).toBe(Number((minutes! / 60).toFixed(4)))
  }
})
test('they are added up, compared and split like every other number, whoever is asked first', async () => {
  const sum = known.reduce((all, { minutes }) => all + minutes, 0)
  const all = known.map(({ minutes }) => minutes)
  for (const more of [{}, { rowsOf: () => null }, { rowsOf: (id: string) => (id === 'ticket' ? 1_000_000 : 3) }, { limits: { keys: 5 } }] satisfies Array<Partial<ToPlan>>) {
    expect(numbers(await ask(`select sum(minutes_between(i.posted, t.opened)), min(minutes_between(i.posted, t.opened)), max(minutes_between(i.posted, t.opened)) ${FROM}`, more))).toEqual([[sum, Math.min(...all), Math.max(...all)]])
  }
  const [[average]] = numbers(await ask(`select avg(hours_between(i.posted, t.opened)) ${FROM}`)) as [[number]]
  expect(average).toBeCloseTo(sum / known.length / 60, 4)
  const late = known.filter(({ minutes }) => minutes > 90)
  expect(numbers(await ask(`select count(*) ${FROM} where hours_between(i.posted, t.opened) > 1.5`))).toEqual([[late.length]])
  const byState = new Map((await ask(`select i.state, count(*) filter (where minutes_between(i.posted, t.opened) > 90) ${FROM} group by 1`)).map(([state, count]) => [state, Number(count)]))
  for (const [state, of] of Map.groupBy(pairs, (one) => one.state)) expect({ state, count: byState.get(state) }).toEqual({ state, count: of.filter(({ minutes }) => minutes !== null && minutes > 90).length })
})
test('a day has no minutes, and the sentence says what to take', () => {
  const why = (sql: string) => { const checked = checkQuestion(sql, { tables, links, ...others }, { today: THREE_TODAY, limit: 10 }); return checked.ok ? null : checked.problems[0]!.message }
  expect(why(`select avg(hours_between(i.booked, t.opened)) ${FROM}`)).toContain('"booked" holds no time. For days write days_between')
  expect(why(`select avg(minutes_between(i.posted, current_date)) ${FROM}`)).toContain('a column with a time has to stand here')
  expect(why(`select avg(datediff('hour', i.posted, t.opened)) ${FROM}`)).toContain('hours_between(first_time, last_time)')
  expect(why(`select avg(minutes_between(i.posted)) ${FROM}`)).toContain('Write minutes_between(first_time, last_time).')
})
