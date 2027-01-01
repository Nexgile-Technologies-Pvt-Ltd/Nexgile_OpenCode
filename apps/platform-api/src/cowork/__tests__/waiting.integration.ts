/**
 * LST-4: `cowork_waiting_seconds` tells of a piece of work from outside that was forgotten, and of nothing that is known to wait for something.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { threadsWorld, type ThreadsWorld } from '../../../test/helpers/threads-world.ts'
import { sendMessage } from '../threads/service.ts'
import { oldestWaiting, startWaitingGauge } from '../waiting.ts'

setDefaultTimeout(60_000)
let T: ThreadsWorld
beforeAll(async () => {
  T = await threadsWorld('lst4w')
})
afterAll(() => T?.close())
beforeEach(async () => {
  for (const table of ['cowork_thread_messages', 'cowork_threads', 'cowork_task_queues']) await T.w.t.admin.unsafe(`delete from ${table}`)
})

const NOTHING = { task: 0, thread: 0, message: 0, review: 0 }
const waiting = () => oldestWaiting(T.w.deps.db)
/** What waits for an hour, within a minute: the clock of the database counts. */
const anHour = async () => Object.entries(await waiting()).filter(([, seconds]) => seconds >= 3_600 && seconds < 3_660).map(([what]) => what)

test('an empty database: nothing waits', async () => {
  expect(await waiting()).toEqual(NOTHING)
})

test('a thread that did not begin counts, and one that waits for a place, works or asks does not', async () => {
  const { thread } = await T.start(T.P.dana)
  const old = async (state: string, waitsFor: string | null) => void (await T.w.t.admin`update cowork_threads set state = ${state}, waits_for = ${waitsFor}, state_at = now() - interval '1 hour' where id = ${thread.id}`)
  for (const state of ['queued', 'starting']) {
    await old(state, null)
    expect(await anHour()).toEqual(['thread'])
  }
  for (const [state, waitsFor] of [['queued', 'active_runs'], ['queued', 'workspace'], ['queued', 'threads'], ['working', null], ['needs_you', null]] as const) {
    await old(state, waitsFor)
    expect(await waiting()).toEqual(NOTHING)
  }
})

test('a message that no thread has counts, also when its thread is over; one behind a place or the trust of the owner does not', async () => {
  const thread = await T.working(T.P.dana)
  await sendMessage(T.caller(T.P.dana), thread.id, { key: 'x', text: 'Look at the second error too.' })
  await T.w.t.admin`update cowork_thread_messages set created_at = now() - interval '1 hour'`
  expect(await anHour()).toEqual(['message'])
  await T.w.t.admin`update cowork_threads set state = 'finished', ended_at = now() where id = ${thread.id}`
  expect(await anHour()).toEqual(['message'])
  await T.w.t.admin`update cowork_threads set state = 'queued', ended_at = null, waits_for = 'active_runs' where id = ${thread.id}`
  expect(await waiting()).toEqual(NOTHING)
  await T.w.t.admin`update cowork_threads set state = 'needs_you', waits_for = null, question = ${{ needs: 'trust', text: 'Look at it first.', choices: [] }} where id = ${thread.id}`
  expect(await waiting()).toEqual(NOTHING)
  await T.w.t.admin`update cowork_threads set question = ${{ needs: 'question', text: 'Which one?', choices: [] }} where id = ${thread.id}`
  expect(await anHour()).toEqual(['message'])
  await T.w.t.admin`update cowork_thread_messages set state = 'taken', how = 'steered', text = null, taken_at = now()`
  expect(await waiting()).toEqual(NOTHING)
})

test('messages to tasks: a workspace that should have them counts, and one with a limit, a budget or no place does not', async () => {
  const workspaceId = await T.workspace(T.P.dana, [T.repos.app.id])
  const since = async (reason: string) => void (await T.w.t.admin`
    insert into cowork_task_queues (org_id, workspace_id, reason, reason_since, next_at, created_at, updated_at)
    select org_id, id, ${reason}, now() - interval '1 hour', now(), now(), now() from workspaces where id = ${workspaceId}
    on conflict (org_id, workspace_id) do update set reason = excluded.reason`)
  for (const reason of ['waking', 'unreachable']) {
    await since(reason)
    expect(await anHour()).toEqual(['task'])
  }
  for (const reason of ['line', 'quota', 'budget', 'off', 'rights', 'limit']) {
    await since(reason)
    expect(await waiting()).toEqual(NOTHING)
  }
})

test('a review counts from its last step, and one that is over or waits until a time does not', async () => {
  const [{ orgId, repositoryId }] = (await T.w.t.admin`select org_id as "orgId", id as "repositoryId" from repositories limit 1`) as [{ orgId: string; repositoryId: string }]
  const id = Bun.randomUUIDv7()
  await T.w.t.admin`insert into pull_request_reviews (id, org_id, repository_id, pr_number, head_sha, base_ref, is_private, trigger, status, max_cost_usd, updated_at)
    values (${id}, ${orgId}, ${repositoryId}, 1, ${'a'.repeat(40)}, 'main', true, 'host', 'running', 1, now() - interval '1 hour')`
  expect(await anHour()).toEqual(['review'])
  await T.w.t.admin`update pull_request_reviews set waits_until = now() + interval '5 minutes' where id = ${id}`
  expect(await waiting()).toEqual(NOTHING)
  await T.w.t.admin`update pull_request_reviews set waits_until = null, status = 'completed', finished_at = now() where id = ${id}`
  expect(await waiting()).toEqual(NOTHING)
  await T.w.t.admin`delete from pull_request_reviews where id = ${id}`
})

test('the worker counts at its start, and a database that is away leaves the last numbers and a line in the log', async () => {
  const set: Array<[string, number]> = []
  const said: unknown[] = []
  const gauge = { set: (value: number, labels?: { what: string }) => void set.push([labels!.what, value]) }
  const input = { gauge, lifecycle: { onShutdown: () => {} }, logger: { warn: (_: string, fields?: { event?: unknown }) => void said.push(fields?.event) } } as unknown as Omit<Parameters<typeof startWaitingGauge>[0], 'db'>
  const one = startWaitingGauge({ ...input, db: T.w.deps.db })
  await one.sample()
  one.stop()
  expect(set).toEqual([['task', 0], ['thread', 0], ['message', 0], ['review', 0]])
  const two = startWaitingGauge({ ...input, db: { system: async () => { throw new Error('the database is away') } } as never })
  await two.sample()
  two.stop()
  expect(set).toHaveLength(4)
  expect(said).toEqual(['cowork.waiting_not_counted'])
})
