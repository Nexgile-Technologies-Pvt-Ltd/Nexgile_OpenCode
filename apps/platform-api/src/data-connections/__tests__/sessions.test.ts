/** WIS-4 (#2366): when a question is tried once more, and what of its failure is said. The databases themselves are in the integration tests. */
import { expect, test } from 'bun:test'
import { ConnectionLost } from '@nexgile/agent-ontology/from-sql'
import { GoneBefore, SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { DataSessions, type Turned } from '../sessions.ts'
import { freeTurn } from '../turns.ts'

const open: Turned = { turn: freeTurn(6), orgId: 'org', id: 'one', placeVersion: '1', personId: null, limits: { seconds: 5, bytes: 1e9, calls: null }, place: { system: 'postgresql', way: 'password', settings: {} }, secret: async () => 'a-word-of-its-own', relayed: null, access: null }
/** Sessions whose turns end as `turns` say, one after the other. */
const sessionsWith = (...turns: Array<Error | number>) => sessionsOf(open, ...turns)
function sessionsOf(open: Turned, ...turns: Array<Error | number>): { ask: (signal?: AbortSignal) => Promise<number | null>; tried: () => number } {
  let tried = 0
  const sessions = Object.create(new DataSessions({ allowPrivate: [] }, Date.now, async () => { throw new Error('no relay here') }), {
    of: { value: () => ({ secrets: ['a-word-of-its-own'], pool: { use: async () => { const turn = turns[tried++]; if (turn instanceof Error) throw turn; return turn } } }) },
  }) as DataSessions
  return { ask: (signal = new AbortController().signal) => sessions.estimate(open, 'select 1', [], signal), tried: () => tried }
}
const passes = () => new SqlFailure('not_sent', 'busy', 'Too many connections.', true)

test('a session that was dead before the question came to it is no answer: the next one is asked', async () => {
  const { ask, tried } = sessionsWith(new GoneBefore('gone'), new GoneBefore('gone'), 7)
  expect([await ask(), tried()]).toEqual([7, 3])
  const always = sessionsWith(new GoneBefore('gone'), new GoneBefore('gone'), new GoneBefore('gone'), 7)
  await expect(always.ask()).rejects.toThrow('gone')
  expect(always.tried()).toBe(3)
})

test('what passes in a moment and was never sent is tried again, and nothing else', async () => {
  const { ask, tried } = sessionsWith(passes(), 7)
  expect([await ask(), tried()]).toEqual([7, 2])
  // whether the database has it nobody knows, so it is not asked twice
  for (const failure of [new SqlFailure('not_known', 'connection_lost', 'It broke.', true), new SqlFailure('not_sent', 'not_reachable', 'No such machine.', false), new SqlFailure('refused', 'no_access', 'No.', true), new ConnectionLost('broke in the middle')]) {
    const one = sessionsWith(failure, 7)
    await expect(one.ask()).rejects.toThrow(failure.message)
    expect([failure.message, one.tried()]).toEqual([failure.message, 1])
  }
})

test('whether a source is back is asked once (ACR-9), and a session that was dead before says nothing of it', async () => {
  const isTry = { ...open, turn: { ...freeTurn(6), isTry: true } }
  const one = sessionsOf(isTry, passes(), 7)
  await expect(one.ask()).rejects.toThrow('Too many connections.')
  expect(one.tried()).toBe(1)
  const back = sessionsOf(isTry, new GoneBefore('gone'), 7)
  expect([await back.ask(), back.tried()]).toEqual([7, 2])
})

test('a Stop ends the tries, and no failure says a secret', async () => {
  const stopped = new AbortController()
  stopped.abort(new Error('stopped by the person'))
  const { ask, tried } = sessionsWith(new GoneBefore('gone'), 7)
  await expect(ask(stopped.signal)).rejects.toThrow('stopped by the person')
  expect(tried()).toBe(1)
  await expect(sessionsWith(new SqlFailure('refused', 'no_login', 'The password a-word-of-its-own is wrong.')).ask()).rejects.toThrow(/^The password (?!a-word).* is wrong\.$/)
})
