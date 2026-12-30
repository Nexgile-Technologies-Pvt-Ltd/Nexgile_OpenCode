/**
 * The disk of the database is full in the middle of a request: what was written before stays, and the answer says what holds. A trigger gives the
 * error of PostgreSQL for a full disk (53100) at one change of one table, so everything before it is done and nothing after it.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ROLES } from '@nexgile/agent-runtime/store'
import { AREA_FEATURES } from '../features.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addKey, addPerson, call } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { ROUTE_FIXTURES, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

let t: TestInstallation
let program: Program
let people = 0

beforeAll(async () => {
  t = await createInstallation((text) => withPeopleInMemory(withFeatures(...AREA_FEATURES)(text)))
  program = await t.start({ connectionsIn: 'database', channels: madeUpChannels() })
  await t.owner.unsafe(`create function disk_is_full() returns trigger language plpgsql as $$ begin raise exception 'could not extend file "base/16384/2619": No space left on device' using errcode = '53100'; end $$`)
}, 60_000)
afterAll(() => t.drop())

/** `at`: the change for which there is no room any more, as a trigger names it. */
async function whileFull<T>({ change, table, when }: { change: 'insert' | 'update' | 'delete'; table: string; when?: string }, work: () => Promise<T>): Promise<T> {
  await t.owner.unsafe(`create trigger disk_is_full before ${change} on ${table} for each ${when ? `row when (${when})` : 'statement'} execute function disk_is_full()`)
  try {
    return await work()
  } finally {
    await t.owner.unsafe(`drop trigger disk_is_full on ${table}`)
  }
}

/** Calls a route as somebody who may, first while there is no room for one of its changes, and once more when there is room again. */
async function called(id: string, full: Parameters<typeof whileFull>[0]) {
  const entry = ROUTE_FIXTURES[id]!
  const caller = await addPerson(program, `person-${++people}`, { finance: [...ROLES] })
  const { path, body, headers } = await entry.request(program, ROLES, caller)
  const ask = () => call(program, caller, ROUTES.find((route) => route.id === id)!.method, path, body, headers)
  return { caller, path, whileFull: await whileFull(full, ask), again: ask }
}
const rows = async (from: string): Promise<number> => ((await t.owner.unsafe(`select count(*)::int as count from ${from}`)) as [{ count: number }])[0].count

describe('while the disk of the database is full', () => {
  test('whoever wants to change something hears why it does not go, and that not everything of it may be undone', async () => {
    const { whileFull: refused, again } = await called('runs.tag', { change: 'insert', table: 'run_tags' })
    expect(refused).toMatchObject({ status: 503, body: { error: { code: 'unavailable', reason: 'disk_full', message: 'The disk of the database of the Runtime is full, so this was not done, or not to its end. An operator makes room there. Then look at what holds, and do it again.' } } })
    expect((await again()).status).toBe(ROUTE_FIXTURES['runs.tag']!.status)
  })

  test('so do those whose request goes on in the engine, whose errors come from another driver', async () => {
    const { whileFull: refused, again } = await called('runs.retry_step', { change: 'insert', table: 'agent_engine.retries' })
    expect(refused).toMatchObject({ status: 503, body: { error: { code: 'unavailable', reason: 'disk_full' } } })
    expect((await again()).status).toBe(204)
  })

  test('a conversation that nobody sees any more is deleted, and what is left of it goes when there is room', async () => {
    const { caller, path, whileFull: done, again } = await called('conversations.delete', { change: 'delete', table: 'conversations' })
    expect(done.status).toBe(204)
    expect((await call(program, caller, 'GET', path)).status).toBe(404)
    expect((await again()).status).toBe(404)
    const id = path.split('/').at(-1)!
    expect(await rows(`conversations where id = '${id}' and state = 'deleting'`)).toBe(1)
    await program.runtime.conversations.deleteOld('finance')
    expect(await rows(`conversations where id = '${id}'`)).toBe(0)
  })

  test('a decision that is written down is taken, and the run hears of it when there is room', async () => {
    const { path, whileFull: done } = await called('approvals.decide', { change: 'update', table: 'approvals', when: 'old.signal_due and not new.signal_due' })
    expect(done).toMatchObject({ status: 200 })
    const id = path.split('/').at(-2)!
    expect(await rows(`approvals where id = '${id}' and state = 'given' and signal_due`)).toBe(1)
    expect(t.lines).toContainEqual(expect.objectContaining({ event: 'people.signal_failed', about: 'approval', id, error: 'database_away' }))
  })

  test('so is an answer to a question', async () => {
    const { path, whileFull: done } = await called('questions.answer', { change: 'update', table: 'questions', when: 'old.signal_due and not new.signal_due' })
    expect(done).toMatchObject({ status: 200 })
    expect(await rows(`questions where id = '${path.split('/').at(-2)!}' and state = 'answered' and signal_due`)).toBe(1)
  })

  test('a file that nobody has any more is dropped, and its row goes with the next round', async () => {
    const { path, whileFull: done } = await called('files.drop', { change: 'delete', table: 'files' })
    expect(done.status).toBe(204)
    const id = path.split('/').at(-1)!
    expect(await rows(`files where id = '${id}' and state = 'gone'`)).toBe(1)
    await program.runtime.files.cleanUp('finance')
    expect(await rows(`files where id = '${id}'`)).toBe(0)
  })

  test('what an agent remembers about somebody is gone for everybody, and the answer says how much of it is still to be deleted', async () => {
    const { whileFull: done } = await called('memory.delete_subject', { change: 'delete', table: 'agent_memory_entries' })
    expect(done).toMatchObject({ status: 200 })
    expect(done.body.entries).toBeGreaterThan(0)
    expect(done.body.left).toBe(done.body.entries)
  })

  test('an account of the area that was taken back is taken back, also when nobody can be told yet what does not work without it', async () => {
    const { whileFull: done, again } = await called('connections.take_back_account', { change: 'delete', table: 'troubles' })
    expect(done.status).toBe(204)
    expect((await again()).status).toBe(404)
  })
})
