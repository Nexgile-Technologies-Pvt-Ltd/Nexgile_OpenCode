/** "Which technician finished the most jobs?" answered with a team, because the names of people are closed (#2481). */
import { expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, checkQuestion, inPlaceOfNames } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const key = (title: string): Field => text(title, { agents_may: ['show', 'group', 'join'] })
const CLOSED = { personal: true, agents_may: 'never' }
const world = (technician: Record<string, Field> = {}): Askable => {
  const objects = {
    job: object('job', 'erp', ['id'], { id: key('Number'), technician_id: key('Technician'), city: text('City') }, { title: 'Field job' }),
    technician: object('technician', 'erp', ['id'], { id: key('Number'), full_name: text('Full name', CLOSED), team: text('Team'), phone: text('Telephone', CLOSED), ...technician }, { title: 'Technician' }),
  }
  const things = { crew: thing('crew', { erp: { object: 'technician', key: 'id' } }, { title: 'Crew member' }) }
  return askableOf({ objects, links: { a: link('a', 'job', 'technician_id', 'technician', 'id') }, numbers: { jobs: number('jobs', { object: 'job', formula: 'count()' }) }, things, matches: {}, examples: {} } as never as MapForNumbers & { examples: {} }, Object.keys(objects), () => true, ['sales'], { things: ['crew'], connections: ['erp'] })
}
const OF = 'FROM job JOIN technician t ON job.technician_id = t.id'
const other = (asking: string, query: string, askable = world()) => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 100 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return inPlaceOfNames(asking, found.question, askable)
}

test('a list by something else than what the question names, whose names nobody may see', () => {
  const team = { by: 'Team', of: 'Technician', closed: ['Full name'] }
  for (const query of [`SELECT t.team, jobs ${OF} GROUP BY t.team ORDER BY jobs DESC LIMIT 1`, `SELECT t.team, count(*) AS n ${OF} GROUP BY t.team`, `SELECT job.city, t.team, count(*) AS n ${OF} GROUP BY 1, 2`]) {
    expect([query, other('Which technician did the most jobs?', query)]).toEqual([query, team])
  }
  expect(other('Jobs of each crew member', 'SELECT team, count(*) AS n FROM crew GROUP BY team')).toEqual({ ...team, of: 'Crew member' })
})

test('and not when the question asks for it, when there is one line for each, or when a name is open', () => {
  const byTeam = `SELECT t.team, jobs ${OF} GROUP BY t.team`
  for (const [asking, query] of [
    ['How many jobs did each team of technicians do?', byTeam], ['How many jobs were there?', byTeam], ['Which technician did the most jobs?', `SELECT job.technician_id, jobs FROM job GROUP BY job.technician_id`],
    ['Which technician did the most jobs?', `SELECT t.id, t.team, count(*) AS n ${OF} GROUP BY t.id, t.team`], ['Jobs of our technicians by city', `SELECT job.city, count(*) AS n ${OF} GROUP BY job.city`], ['How many technicians have a job?', `SELECT count(DISTINCT t.id) AS n ${OF}`],
  ] as const) expect([asking, query, other(asking, query)]).toEqual([asking, query, null])
  expect(other('Which technician did the most jobs?', byTeam, world({ display_name: text('Name') }))).toBe(null)
  expect(other('Which technician did the most jobs?', byTeam, world({ full_name: text('Full name', { personal: true, agents_may: ['show'] }) }))).toBe(null)
})
