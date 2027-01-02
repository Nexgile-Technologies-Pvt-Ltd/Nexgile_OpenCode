/**
 * AUT-7 (#2354) on PostgreSQL: what a person does with the goal of a workstream stands in the audit log once, in their name, with ids and
 * numbers alone; a stranger has no name there, an event of a wrong shape writes nothing, and the other organisation sees none of it.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { startsWorld, type StartsWorld } from '../task-starts/__tests__/world.ts'
import { registerWorkstreamGoalSink } from '../workstream-goals.ts'

setDefaultTimeout(60_000)

let s: StartsWorld
let stop: () => void
beforeAll(async () => {
  s = await startsWorld('aut7')
  stop = registerWorkstreamGoalSink(s.w.deps.auditSink)
}, 120_000)
afterAll(async () => {
  stop?.()
  await s?.close()
})

const EVENT = 'workstream_goal.changed'
const goal = (change: string, more: object = {}) => ({ projectId: 'p1', goalId: 'goal-1', change, measure: 'command', target: 600, weeklyUsd: 20, ...more })
const rows = async (ws: string) => (await auditRows(s.w.t.admin, s.A, 'workspace.workstream_goal_changed')).filter((row) => row.target_id === ws)

test('who set, changed, paused, resumed and ended a goal, and who let its values count again', async () => {
  const ws = await s.workspace()
  const by = { userId: s.P.editor.userId }
  for (const change of ['set', 'changed', 'paused', 'resumed', 'round', 'counted', 'ended']) expect((await s.tellEvent(ws, EVENT, goal(change), by)).body.rejected).toEqual([])
  const found = await rows(ws)
  expect(found.map((row) => row.details.change).sort()).toEqual(['changed', 'counted', 'ended', 'paused', 'resumed', 'round', 'set'])
  for (const row of found) {
    expect([row.actor_type, row.actor_id]).toEqual(['runner', s.P.editor.userId])
    expect(row.details).toMatchObject({ project_id: 'p1', goal_id: 'goal-1', measure: 'command', target: 600, weekly_usd: 20 })
  }
  expect(await auditRows(s.w.t.admin, s.B, 'workspace.workstream_goal_changed')).toEqual([])
})

test('somebody of another organisation is not named', async () => {
  const ws = await s.workspace()
  await s.tellEvent(ws, EVENT, goal('set'), { userId: s.P.outsider.userId })
  expect((await rows(ws)).map((row) => row.actor_id)).toEqual([null])
})

test('the same event told twice is one row', async () => {
  const ws = await s.workspace()
  const id = Bun.randomUUIDv7()
  for (let n = 0; n < 2; n++) await s.tellEvent(ws, EVENT, goal('paused'), { id, userId: s.P.editor.userId })
  expect(await rows(ws)).toHaveLength(1)
})

test('a word that somebody typed is left out like each field that this release does not know: the act stands there, the word nowhere', async () => {
  const ws = await s.workspace()
  const told = await s.tellEvent(ws, EVENT, goal('set', { name: 'Keep the build fast' }), { userId: s.P.editor.userId })
  expect(told.body).toEqual({ accepted: 1, rejected: [] })
  const found = await rows(ws)
  expect(found.map((row) => [row.details.change, row.details.goal_id])).toEqual([['set', 'goal-1']])
  expect(JSON.stringify(found)).not.toContain('Keep the build')
})

test.each([
  ['a target that is no number', { target: '600' }], ['money below nothing', { weeklyUsd: -1 }],
  ['an act that is not there', { change: 'merged' }], ['no goal', { goalId: '' }],
])('%s: refused, and nothing is written', async (_, more) => {
  const ws = await s.workspace()
  expect((await s.tellEvent(ws, EVENT, goal('set', more), { userId: s.P.editor.userId })).body.rejected).toHaveLength(1)
  expect(await rows(ws)).toEqual([])
})
