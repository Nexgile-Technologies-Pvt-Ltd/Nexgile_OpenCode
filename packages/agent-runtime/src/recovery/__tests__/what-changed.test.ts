/** Which changes of people are left to do after a restore, and by whom (#2215). */
import { expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import type { AreaActor } from '../../store/index.ts'
import { ITS_TIME_IS_OVER } from '../../record/deletion.ts'
import { CHANGES_THAT_MATTER, DONE_AGAIN, leftToDo, matters, type NotedChange } from '../what-changed.ts'

const ADA: AreaActor = { kind: 'person', id: 'ada' }
const SYSTEM: AreaActor = { kind: 'system' }
let count = 0
const did = (type: string, details: { [name: string]: Json }, actor: AreaActor = ADA, life = 'first'): NotedChange => ({ type, details, actor, life, event: ++count, digest: `digest-${count}` })
const left = (...changes: NotedChange[]) => leftToDo(changes).map(({ type, does, details }) => [does, type, details.reason ?? null])

test('of each thing only the last change is left, and nothing of what was taken away and given again', () => {
  const key = { id: 'key-1' }
  expect(left(did('key.revoked', { ...key, reason: 'lost' }))).toEqual([['again', 'key.revoked', 'lost']])
  // one that is made and taken back since the copy is in neither
  expect(left(did('key.created', key), did('key.revoked', key))).toEqual([])
  const stop = { stopId: 's', covers: 'agent', id: 'writer' }
  expect(left(did('stop.set', stop), did('stop.lifted', stop))).toEqual([])
  expect(left(did('stop.lifted', { ...stop, reason: 'a' }), did('stop.set', { ...stop, stopId: 'other', reason: 'b' }))).toEqual([['look', 'stop.lifted', 'a'], ['again', 'stop.set', 'b']])
  // taken, given and taken once more: it is taken
  const role = { person: 'otto', role: 'operator', source: 'hand' }
  expect(left(did('role.taken', { ...role, reason: 'a' }), did('role.given', role), did('role.taken', { ...role, reason: 'b' }))).toEqual([['again', 'role.taken', 'b']])
  // one with another role, or of another person, is another thing
  expect(left(did('role.taken', { ...role, reason: 'a' }), did('role.given', { ...role, role: 'approver', reason: 'b' }), did('role.taken', { ...role, person: 'mia', reason: 'c' }))).toEqual([
    ['again', 'role.taken', 'a'], ['look', 'role.given', 'b'], ['again', 'role.taken', 'c'],
  ])
  // what was changed twice has the last words
  expect(left(did('setting.changed', { name: 'budget', reason: 'a' }), did('setting.changed', { name: 'budget', reason: 'b' }))).toEqual([['look', 'setting.changed', 'b']])
  // who connects an account again has it again
  expect(left(did('access.taken_back', { connection: 'ledger' }), did('access.connected', { connection: 'ledger' }))).toEqual([])
  expect(left(did('access.taken_back', { connection: 'ledger' }), did('access.connected', { connection: 'ledger' }, { kind: 'person', id: 'otto' }))).toEqual([['again', 'access.taken_back', null]])
})

test('what comes again by itself is not noted', () => {
  // the sign-in service, the end of a day, a plan, and the days of an area
  expect(matters(did('role.taken', { person: 'otto', role: 'operator' }, SYSTEM))).toBe(false)
  expect(matters(did('stop.set', { stopId: 's', covers: 'area', id: null, plan: 'weekend' }, SYSTEM))).toBe(false)
  expect(matters(did('stop.lifted', { stopId: 's', covers: 'area', id: null }, SYSTEM))).toBe(false)
  for (const reason of Object.values(ITS_TIME_IS_OVER)) for (const type of ['case.forgotten', 'conversation.deleted']) expect(matters(did(type, { case: 'c', conversation: 'c', reason }, SYSTEM))).toBe(false)
  // but not one of a person, nor what somebody did on the server, nor what the Runtime did again after a restore before this one
  expect(matters(did('stop.set', { stopId: 's', covers: 'area', id: null, by: 'server:root' }, SYSTEM))).toBe(true)
  expect(matters(did('case.forgotten', { case: 'c', reason: 'She asked for it.' }, SYSTEM))).toBe(true)
  // everything else of an area
  for (const type of ['area.opened', 'run.started', 'budget.stopped', 'toString', '']) expect(matters(did(type, {}))).toBe(false)
  expect(left(did('area.opened', {}), did('toString', {}))).toEqual([])
})

test('the numbers of a no begin again in each life: the same number is another person there, and one that was said again is the same', () => {
  const said = did('no.said', { no: 4, reason: 'mia' })
  const other = did('no.said', { no: 4, reason: 'tom' }, ADA, 'second')
  expect(left(said, other)).toEqual([['again', 'no.said', 'mia'], ['again', 'no.said', 'tom']])
  // said in the first life as 4, again in the second as 5, and ended there
  const again = did('no.said', { no: 5, again: said.digest }, SYSTEM, 'second')
  expect(left(said, other, again, did('no.ended', { no: 5 }, ADA, 'second'))).toEqual([['again', 'no.said', 'tom']])
  // one of the copy that is ended is looked at
  expect(left(did('no.ended', { no: 2, reason: 'x' }))).toEqual([['look', 'no.ended', 'x']])
})

test('whatever takes something away is done again, and whatever gives something is not', () => {
  expect(DONE_AGAIN.length).toBeGreaterThan(20)
  for (const type of ['key.created', 'role.given', 'stop.lifted', 'no.ended', 'hold.ended', 'outside.domain_allowed', 'public_agent.opened', 'release.activated', 'connection.secret_stored', 'telemetry.content_on', 'mail_front.allowed']) {
    expect([type, CHANGES_THAT_MATTER.includes(type), DONE_AGAIN.includes(type)]).toEqual([type, true, false])
  }
})
