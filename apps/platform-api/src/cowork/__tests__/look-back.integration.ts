/**
 * WIS-6 (#2368) on PostgreSQL: what a person decides about a proposal of a look back stands in the audit log once, in their name, with the place and the chat and
 * no word of it; somebody of another organisation has no name there, an event of a wrong shape writes nothing, and the other organisation sees none of it.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { registerLookBackSink } from '../look-back.ts'
import { startsWorld, type StartsWorld } from '../task-starts/__tests__/world.ts'

setDefaultTimeout(60_000)

let s: StartsWorld
let stop: () => void
beforeAll(async () => {
  s = await startsWorld('wis6')
  stop = registerLookBackSink(s.w.deps.auditSink)
}, 120_000)
afterAll(async () => {
  stop?.()
  await s?.close()
})

const EVENT = 'look_back.changed'
const taken = { change: 'taken', target: 'workstream', sessionId: '261231-quick-otter' }
const rows = async (ws: string) => (await auditRows(s.w.t.admin, s.A, 'workspace.look_back_changed')).filter((row) => row.target_id === ws)

test('who took a proposal over, said no, took it back, and turned the look back at every chat on and off', async () => {
  const ws = await s.workspace()
  const by = { userId: s.P.editor.userId }
  for (const data of [taken, { ...taken, change: 'declined', target: 'rule' }, { ...taken, change: 'undone' }, { change: 'on_for_all' }, { change: 'off_for_all' }]) {
    expect((await s.tellEvent(ws, EVENT, data, by)).body.rejected).toEqual([])
  }
  const found = await rows(ws)
  expect(found.map(({ details: { change, target, session_id } }) => [change, target, session_id].join(' ')).sort()).toEqual([
    'declined rule 261231-quick-otter', 'off_for_all  ', 'on_for_all  ', 'taken workstream 261231-quick-otter', 'undone workstream 261231-quick-otter',
  ])
  for (const row of found) expect([row.actor_type, row.actor_id]).toEqual(['runner', s.P.editor.userId])
  expect(await auditRows(s.w.t.admin, s.B, 'workspace.look_back_changed')).toEqual([])
})

test('somebody of another organisation is not named, and the same event told twice is one row', async () => {
  const ws = await s.workspace()
  const id = Bun.randomUUIDv7()
  for (let n = 0; n < 2; n++) await s.tellEvent(ws, EVENT, taken, { id, userId: s.P.outsider.userId })
  expect((await rows(ws)).map((row) => row.actor_id)).toEqual([null])
})

test('a word of the proposal is left out like each field that this release does not know: the act stands there, the word nowhere', async () => {
  const ws = await s.workspace()
  expect((await s.tellEvent(ws, EVENT, { ...taken, text: 'Run the tests first' }, { userId: s.P.editor.userId })).body).toEqual({ accepted: 1, rejected: [] })
  const found = await rows(ws)
  expect(found.map(({ details: { change, target } }) => [change, target])).toEqual([['taken', 'workstream']])
  expect(JSON.stringify(found)).not.toContain('Run the tests')
})

test.each([
  ['a place that is not there', { target: 'merge' }], ['an act that is not there', { change: 'merged' }], ['no act', { change: undefined }],
])('%s: refused, and nothing is written', async (_, more) => {
  const ws = await s.workspace()
  expect((await s.tellEvent(ws, EVENT, { ...taken, ...more }, { userId: s.P.editor.userId })).body.rejected).toHaveLength(1)
  expect(await rows(ws)).toEqual([])
})
