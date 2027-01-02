/** "How many jobs were finished in December?" and the number goes by the day for which they were planned (#2481). */
import { describe, expect, test } from 'bun:test'
import { company, number, object } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import type { PackageNumber } from '../../schema/index.ts'
import { type Askable, askableOf, checkQuestion, otherDayIn, twoDaysIn, withoutOwnNames, wordsLeft } from '../index.ts'

type Field = Record<string, unknown>
const day = (title?: string, more: Field = {}): Field => ({ type: 'string', format: 'date', nullable: true, ...(title && { title }), agents_may: ['show', 'group'], ...more })
const world = (fields: Record<string, Field> = {}, numbers: Record<string, Partial<PackageNumber>> = {}): Askable => {
  const map = company()
  map.objects = { ...map.objects, job: object('job', 'warehouse', ['id'], { id: { type: 'integer', agents_may: ['show'] }, customer_no: { type: 'string', agents_may: ['show', 'group', 'join'] }, planned_for: day('Planned for'), finished_at: day('Finished at', { format: 'date-time' }), paid: day('Settled on'), ...fields }, { title: 'Job' }) }
  map.numbers = Object.fromEntries(Object.entries({ jobs: { object: 'job', formula: 'count()', day: 'planned_for' }, 'customer-jobs': { thing: 'customer', formula: 'count_different(job.id)', day: 'job.planned_for' }, ...numbers }).map(([id, one]) => [id, number(id, one)]))
  return askableOf({ ...map, examples: {} } as MapForNumbers & { examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
}
const other = (asking: string, query: string, askable = world(), before = ''): string | null => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 100 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  const [left, earlier] = [asking, before].map((words) => wordsLeft(words, withoutOwnNames(query), found.question, askable)) as [string[], string[]]
  const one = otherDayIn(left, query, found.question, askable, { before: earlier, asking })
  return one && `${one.word}: ${one.table}.${one.column}, not ${one.by}`
}

test('a question that names another day of the same rows than the number goes by', () => {
  for (const query of ["SELECT jobs FROM job WHERE during('2026-12')", "SELECT customer_jobs FROM job WHERE during('2026-12')", "SELECT date_trunc('month'), jobs FROM job GROUP BY 1", "SELECT count(*) FROM job WHERE during(planned_for, '2026-12')"]) {
    expect([query, other('How many jobs were finished in December 2026?', query)]).toEqual([query, 'finished: job.finished_at, not Planned for'])
  }
  // a column that the model calls "jobs_finished" makes no finished jobs of them
  for (const query of ["SELECT jobs AS jobs_finished FROM job WHERE during('2026-12')", "SELECT customer_no, jobs AS \"Finished jobs\" FROM job WHERE during('2026-12') GROUP BY 1 ORDER BY \"Finished jobs\" DESC", 'SELECT customer_no, jobs AS jobs_finished FROM job WHERE during(\'2026-12\') GROUP BY 1 ORDER BY jobs_finished DESC']) {
    expect([query, other('How many jobs were finished in December 2026?', query)]).toEqual([query, 'finished: job.finished_at, not Planned for'])
  }
  for (const query of ["SELECT jobs AS jobs_finished FROM job WHERE during(finished_at, '2026-12')", "SELECT jobs AS finished_at FROM job WHERE during(finished_at, '2026-12')"]) expect([query, other('How many jobs were finished in December 2026?', query)]).toEqual([query, null])
  // it goes on from one that named the day, and does not name the other one itself
  const [grouped, finished] = ["SELECT customer_no, jobs FROM job WHERE during('2026-12') GROUP BY 1", 'How many jobs were finished in December 2026?']
  expect(other('by customer please', grouped, world(), finished)).toBe('finished: job.finished_at, not Planned for')
  expect(other('by customer please', grouped)).toBeNull()
  expect(other('and how many were planned for it, by customer?', grouped, world(), finished)).toBeNull()
  // what people call the day counts as well as its name
  expect(other('Jobs settled in December', "SELECT jobs FROM job WHERE during('2026-12')")).toBe('settled: job.paid, not Planned for')
  expect(other('Jobs paid in December', "SELECT jobs FROM job WHERE during('2026-12')")).toBe('paid: job.paid, not Planned for')
  // the day on which somebody inspects has the name of the inspection
  expect(other('jobs inspected in December', "SELECT jobs FROM job WHERE during('2026-12')", world({ inspection_date: day() }))).toBe('inspected: job.inspection_date, not Planned for')
})

test('and not when it names this one, none, or the query has it', () => {
  const byItsDay = "SELECT jobs FROM job WHERE during('2026-12')"
  for (const [asking, query] of [
    ['How many jobs were planned for December?', byItsDay], ['How many jobs did we have in December?', byItsDay], ['How many jobs were finished in December?', "SELECT jobs FROM job WHERE during(finished_at, '2026-12')"],
    ['How many jobs of December are finished?', `${byItsDay} AND finished_at IS NOT NULL`],
    // without a time there is no day by which it goes
    ['How many jobs are finished?', 'SELECT jobs FROM job'],
  ] as const) expect([asking, query, other(asking, query)]).toEqual([asking, query, null])
  // "last month" is no "last visit", and nobody is told of a day that no answer may show
  expect(other('jobs of last month', byItsDay, world({ last_visit: day('Last visit') }))).toBe(null)
  for (const closed of [{ agents_may: 'never' }, { agents_may: ['group'] }, { personal: true }]) expect([closed, other('jobs invoiced in December', byItsDay, world({ invoiced_on: day('Invoiced on', closed) }))]).toEqual([closed, null])
  // a number that says it itself
  expect(other('How many jobs were finished in December?', "SELECT finished_jobs FROM job WHERE during('2026-12')", world({}, { 'finished-jobs': { title: 'Finished jobs', object: 'job', formula: 'count()', day: 'planned_for' } }))).toBe(null)
})

describe('a time by one day, and lines by another one of the same rows (#2481)', () => {
  const two = (query: string, askable = world(), asking = ''): string | null => {
    const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 100, overLines: 1, isCounted: true })
    if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
    const one = twoDaysIn(query, found.question, askable, asking)
    return one && `${one.number} by ${one.chosen}, lines by ${one.line}${one.word === null ? '' : ` ("${one.word}" is ${one.column})`}`
  }
  test('is found for a number of one table and of several', () => {
    for (const [name, query] of [
      ['jobs', "SELECT date_trunc('month', finished_at) AS month, jobs FROM job WHERE during('2026') GROUP BY 1"], ['jobs', "SELECT extract(month FROM j.finished_at) AS m, jobs FROM job j WHERE during('this year', 'last year') GROUP BY 1"],
      ['jobs', "SELECT date_trunc('month', finished_at) AS month, jobs FILTER (WHERE during('2026')) AS n FROM job GROUP BY 1"], ['customer_jobs', "SELECT date_trunc('month', finished_at) AS month, customer_jobs FROM job WHERE during('2026') GROUP BY 1"],
      // the average of the lines that a query inside makes
      ['jobs', "SELECT avg(jobs) AS a_day FROM (SELECT date_trunc('day', finished_at) AS day, jobs FROM job WHERE during('2026-12') GROUP BY 1) d"],
    ] as const) expect([query, two(query)]).toEqual([query, `${name} by Planned for, lines by Finished at`])
  })
  test('and the word of the question that names the one of the lines', () => {
    const query = "SELECT date_trunc('day', finished_at) AS day, jobs FROM job WHERE during('2026-12') GROUP BY 1"
    const plain = 'jobs by Planned for, lines by Finished at'
    for (const [asking, more] of [['How many jobs do we finish per working day in December?', ' ("finish" is finished_at)'], ['Jobs of December by day', ''], ['Jobs planned for December by day', '']] as const) expect([asking, two(query, world(), asking)]).toEqual([asking, plain + more])
  })
  test('and not where both go by one day, or the query names the day of its time', () => {
    for (const query of [
      "SELECT date_trunc('month') AS month, jobs FROM job WHERE during('2026') GROUP BY 1", "SELECT date_trunc('month', planned_for) AS month, jobs FROM job WHERE during('2026') GROUP BY 1", "SELECT date_trunc('month', finished_at) AS month, jobs FROM job WHERE during(finished_at, '2026') GROUP BY 1",
      // who names both days means both
      "SELECT date_trunc('month', finished_at) AS month, jobs FROM job WHERE during(planned_for, '2026') GROUP BY 1", "SELECT date_trunc('month', finished_at) AS month, jobs FROM job GROUP BY 1", "SELECT jobs FROM job WHERE during('2026')",
      "SELECT customer_no, jobs FROM job WHERE during('2026') GROUP BY 1",
    ]) expect([query, two(query)]).toEqual([query, null])
  })
})
