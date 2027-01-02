/** The questions to a catalogue, when something else needs what they read: a copy of a database ends a question that is in the way of a change. */
import { expect, test } from 'bun:test'
import { ConnectionLost } from '@nexgile/agent-ontology/from-sql'
import { askOver } from '../asking.ts'
import type { Session } from '../driver.ts'
import { SqlFailure } from '../failure.ts'

const inTheWay = () => new SqlFailure('not_known', 'conflict', 'The database ended the read because of another one.', true)
/** A pool whose first `bad` questions fail so. */
function over(bad: number, why: () => Error, signal?: AbortSignal) {
  let asked = 0
  const session = { catalog: async () => { if (++asked <= bad) throw why(); return [{ one: 1 }] } } as unknown as Session
  const connection = askOver({ use: async (given, work) => { given.throwIfAborted(); return work(session) } }, { connections: 2, timeoutMs: 1_000, waitMs: 1_000, title: 'PostgreSQL', ...(signal && { signal }) })
  return { ask: () => connection.query('select 1', []), asked: () => asked }
}

test('one that was ended because of a change is asked again', async () => {
  const once = over(1, inTheWay)
  expect(await once.ask()).toEqual([{ one: 1 }])
  expect(once.asked()).toBe(2)
})

test('not without end, and not when something else is wrong', async () => {
  const always = over(99, inTheWay)
  expect(await always.ask().catch((error: unknown) => error)).toBeInstanceOf(ConnectionLost)
  expect(always.asked()).toBe(3)
  const noRight = over(99, () => new SqlFailure('refused', 'no_access', 'No right.'))
  expect(await noRight.ask().catch((error: unknown) => error)).toBeInstanceOf(ConnectionLost)
  expect(noRight.asked()).toBe(1)
})

test('nor after somebody stopped the whole look', async () => {
  const stop = new AbortController()
  const stopped = over(99, () => { stop.abort(new Error('stopped')); return inTheWay() }, stop.signal)
  expect(await stopped.ask().catch((error: unknown) => (error as Error).message)).toBe('stopped')
  expect(stopped.asked()).toBe(1)
})
