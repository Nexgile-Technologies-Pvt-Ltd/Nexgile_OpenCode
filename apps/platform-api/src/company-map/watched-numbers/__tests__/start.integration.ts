/** USE-6 (#2470): a watched number that falls starts the tasks that wait for it: once, with what the run has to know, in the name of whoever watches it, and inside the limits of the task. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { NumberWatch } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { NUMBERS_JOB } from '../../../cowork/task-triggers/numbers-queue.ts'
import { type TriggersWorld, triggersWorld } from '../../../cowork/task-triggers/__tests__/triggers-world.ts'
import { DAY, dayOf, HOUR, plus, SEVEN, START, type WatchedWorld, watchedWorld } from './watched-world.ts'

let m: WatchedWorld
let t: TriggersWorld
let owner: Person
const YESTERDAY = dayOf(SEVEN, -1)
beforeAll(async () => {
  m = await watchedWorld()
  t = await triggersWorld('numbers', { on: { w: m.x.w, c: m.x.c, deps: { flags: m.x.w.deps.flags } } })
  owner = m.owner
}, 180_000)
afterAll(async () => { await t?.close(); await m?.close() }, 60_000)
beforeEach(async () => {
  await m.clear()
  for (const table of ['cowork_task_messages', 'cowork_task_queues', 'cowork_task_starts']) await m.sql.unsafe(`delete from ${table}`)
  t.spaces.runs.clear()
  t.spaces.held = () => []
})

const watch = (more: Parameters<WatchedWorld['watch']>[0] = {}): Promise<NumberWatch> => m.watch(more, owner)
const starts = async (one: NumberWatch): Promise<string> => { const ws = await t.tasks(); await t.add(ws, 't1', { type: 'number_watched', watchId: one.id }, owner); return ws }
const falls = async (iso = SEVEN): Promise<void> => { await m.day(dayOf(iso, -1), 20, 10); await m.to(iso); await m.work(); await t.settle() }

test('a fall starts its task once, with the value, the one before, the sources and the entry; it is nobody\'s message before', async () => {
  const one = await watch({ me: false })
  const ws = await starts(one)
  expect((await m.one(one.id, owner)).watch.tasks).toMatchObject([{ workspaceId: ws, taskId: 't1', name: 'Task t1', isOn: true }])
  await m.day(YESTERDAY, 20, 19)
  await m.to(SEVEN)
  await m.work()
  await t.settle()
  expect(t.runs(ws)).toEqual([])
  await falls(plus(SEVEN, DAY))
  expect(t.runs(ws)).toHaveLength(1)
  expect(t.fields(t.runs(ws)[0])).toMatchObject({
    trigger: 'number_watched', title: 'Delivered on time', entry: 'number/on-time', rule: 'under', value: '50', unit: '%', limit: '95', before: '95', sources: 'ERP', from: dayOf(SEVEN), to: dayOf(SEVEN),
    link: expect.stringContaining('/map/entries?entry=number%2Fon-time'),
  })
  expect(await m.told()).toEqual([])
  expect((await m.audits()).at(-1)).toMatchObject({ action: 'company_map.watch_told', details: { tasks: 1, people: 0 } })
  // quiet for the next days: no other run
  await falls(plus(SEVEN, 2 * DAY))
  expect(t.runs(ws)).toHaveLength(1)
  await falls(plus(SEVEN, 3 * DAY))
  await falls(plus(SEVEN, 4 * DAY))
  expect(t.runs(ws)).toHaveLength(2)
})

test('50 falls, each told to the tasks three times by two copies of the service, with workspaces that do not answer in between: 50 starts', async () => {
  const one = await watch({ quietDays: 1 })
  const ws = await starts(one)
  let calls = 0
  t.spaces.after = async () => { if (++calls % 3 === 0) throw new Error('the line broke after the workspace did its work') }
  try {
    for (let day = 0; day < 100; day++) {
      await m.day(dayOf(YESTERDAY, day), 20, day % 2 ? 10 : 19)
      await m.to(SEVEN, day * DAY)
      await m.work()
      const jobs = (await m.sql`select payload from jobs where kind = ${NUMBERS_JOB} and status = 'queued'`) as unknown as Array<{ payload: Record<string, unknown> }>
      expect(jobs).toHaveLength(day % 2)
      // the same once more from a worker that died after its work, beside another one
      for (const { payload } of jobs) await Promise.all([1, 2].map(() => m.x.w.t.admin`insert into jobs (id, org_id, kind, payload, status, run_at) values (gen_random_uuid(), ${m.x.A}, ${NUMBERS_JOB}, ${payload}::jsonb, 'queued', now())`))
      await t.settle()
      for (let tries = 0; tries < 5 && (await t.s.queue(ws)) !== null; tries++) { t.later(5 * 60_000); await t.settle() }
    }
  } finally { t.spaces.after = () => {} }
  expect(t.runs(ws)).toHaveLength(50)
  expect(t.runs(ws).map((run) => t.fields(run).from)).toEqual(Array.from({ length: 50 }, (_, at) => dayOf(YESTERDAY, 2 * at + 1)))
}, 300_000)

test('a task without budget waits with its start, and begins when it has some again; people are told at once', async () => {
  const one = await watch()
  const ws = await starts(one)
  t.spaces.held = () => [{ taskId: 't1', by: 'month', until: plus(SEVEN, HOUR) }]
  await falls()
  expect(await m.told()).toHaveLength(1)
  expect(t.runs(ws)).toEqual([])
  expect((await t.overview(ws, 't1', owner)).waiting).toMatchObject({ count: 1, reason: 'limit' })
  t.spaces.held = () => []
  t.later(HOUR)
  await t.settle()
  expect(t.runs(ws)).toHaveLength(1)
})

describe('whose it is', () => {
  const add = (ws: string, who: Person, watchId: string) => t.s.call(who, 'POST', t.path(ws, 't1', '/triggers'), { trigger: { type: 'number_watched', watchId } })
  test('only whoever watches it can let a task wait for it, and everybody else hears the same words as for none', async () => {
    const [mine, theirs] = [await watch(), await m.watch()]
    const ws = await t.tasks()
    const no = (await add(ws, owner, theirs.id)).body.error
    expect(no).toMatchObject({ code: 'validation_failed', details: [{ path: 'body.trigger.watchId', message: 'is not a number that you watch' }] })
    expect((await add(ws, owner, Bun.randomUUIDv7())).body.error.details).toEqual(no.details)
    expect((await add(ws, owner, mine.id)).status).toBe(201)
  })
  test('they lose the right: the task is not started with a value, and the page of the task says why', async () => {
    const one = await watch()
    const ws = await starts(one)
    await m.sql`update memberships set role = 'viewer' where org_id = ${m.x.A} and user_id = ${owner.userId}`
    try { await falls() } finally { await m.sql`update memberships set role = 'owner' where org_id = ${m.x.A} and user_id = ${owner.userId}` }
    expect(t.runs(ws)).toEqual([])
    expect((await m.told()).map(({ payload }) => payload.why)).toEqual(['no_right'])
    expect((await t.overview(ws, 't1', owner)).triggers).toMatchObject([{ trigger: { type: 'number_watched', watchId: one.id }, problem: 'rights' }])
  })
  test('the right goes between the look and the start: no run gets the value', async () => {
    const one = await watch()
    const ws = await starts(one)
    await m.day(YESTERDAY, 20, 10)
    await m.to(SEVEN)
    expect(await m.work()).toEqual(['told'])
    await m.sql`update memberships set role = 'viewer' where org_id = ${m.x.A} and user_id = ${owner.userId}`
    try { await t.settle() } finally { await m.sql`update memberships set role = 'owner' where org_id = ${m.x.A} and user_id = ${owner.userId}` }
    expect(t.runs(ws)).toEqual([])
  })
  test('a task starts to wait for it while the source is asked: the value of whoever watches it alone is not for the others who read there, so it is asked once more', async () => {
    const one = await watch()
    await m.day(YESTERDAY, 20, 10)
    await m.to(SEVEN)
    const asks = Promise.withResolvers<void>(), may = Promise.withResolvers<void>()
    const slow = { ...m.x.env, sessions: new Proxy(m.x.env.sessions, { get: (target, key) => (key !== 'read' ? Reflect.get(target, key) : async (...args: unknown[]) => {
      asks.resolve()
      await may.promise
      return (Reflect.get(target, key) as (...all: unknown[]) => Promise<unknown>).apply(target, args)
    }) }) }
    const looks = m.work(slow)
    await asks.promise
    const ws = await starts(one)
    may.resolve()
    expect(await looks).toEqual(['waiting', 'told'])
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
  })
  test('a source with each person\'s own rows: a task is read by others, so its watch stops', async () => {
    const one = await watch({ me: false })
    const ws = await starts(one)
    await m.set(m.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'deliveries', sees: 'own', column: 'state', is: 'address', field: null }] } })
    await falls()
    expect([t.runs(ws).length, (await m.one(one.id, owner)).watch.paused]).toEqual([0, 'own_rows'])
  })
})

test('a watch that is taken out takes the starts with it that waited for it, and a task that is switched off is not told', async () => {
  const [one, other] = [await watch(), await watch()]
  const [ws, wsOther] = [await starts(one), await starts(other)]
  await m.must(owner, 'DELETE', m.at(`/${one.id}`))
  expect((await m.sql`select count(*)::int as n from cowork_task_starts where source_id = ${one.id}`)[0]!.n).toBe(0)
  await m.sql`update cowork_task_starts set enabled = false where source_id = ${other.id}`
  await falls()
  expect([t.runs(ws), t.runs(wsOther)]).toEqual([[], []])
})

test('the form offers the watches that there are, and trying shows the last fall, or an example', async () => {
  const ws = await t.tasks()
  const offer = async () => (await m.must(owner, 'GET', t.path(ws, 't1', '/triggers/offer'))).triggers.find(({ type }: { type: string }) => type === 'number_watched')
  expect(await offer()).toMatchObject({ state: 'connect' })
  const one = await watch()
  expect(await offer()).toMatchObject({ state: 'ready' })
  const tried = async () => (await t.s.call(owner, 'POST', t.path(ws, 't1', '/triggers/try'), { trigger: { type: 'number_watched', watchId: one.id } })).body
  expect(JSON.stringify(await tried())).toContain('number_watched')
  await falls()
  expect(JSON.stringify(await tried())).toContain('Delivered on time: under its limit')
  const choices = await t.s.call(owner, 'GET', `${t.path(ws, 't1', '/triggers/choices')}?of=watched_numbers`)
  expect([choices.status, choices.body.choices]).toEqual([200, [expect.objectContaining({ value: one.id, name: 'Delivered on time', more: 'under 95' })]])
  await m.to(START)
})
