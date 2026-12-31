/**
 * All schedules at the full hour (LST-4): 100 workspaces sleep, and each has a task that is due at the same minute. The provider takes half a second for
 * each call, about as long as a real one. Each workspace wakes once, also when two programs look at the same time and one of them dies in the middle; who
 * presses Start meanwhile does not wait for all the others; and what an organisation's limit does not let run comes later, and is not lost.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb } from '@nexgile/db'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig } from '../src/config.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { insertWorkspace, setDesiredState } from '../src/modules/runners/store.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from './helpers/two-orgs.ts'

setDefaultTimeout(180_000)

let w: OrgsWorld
let ctx: TwoOrgContext
const ends: Array<() => unknown> = []

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'hour')
}, 120_000)
afterAll(async () => {
  for (const end of ends) await end()
  await w?.close()
})
beforeEach(async () => {
  await w.t.admin`delete from audit_events where action = 'workspace.started'`.catch(() => {})
})

/** One program with its reconciler and 20 connections of its own, as it runs. Several share the provider, as the copies of the worker do. */
async function program(fake: FakeRunnerProvider, maxRunning = 2_000): Promise<RunnerServices> {
  const base = testConfig()
  const db = await createDb({ url: w.t.url, env: 'test', poolMax: 20 })
  const svc = createRunnerServices({
    config: { ...base, runners: { ...base.runners, maxRunning, maxRunningRunners: 2_000, maxWorkspaces: 2_000 } },
    db, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger, metrics: createHttpMetrics(), auditSink: createAuditSink({ db, env: 'test' }),
    keys: w.deps.keys, now: () => w.clock.now, provider: fake, inProcess: false,
  })
  ends.push(async () => (await svc.close(), db.close()))
  return svc
}

/** Workspaces that sleep, and whose tasks are due at `at`. */
async function asleep(orgId: string, ownerUserId: string, count: number, at: number): Promise<string[]> {
  const ids = Array.from({ length: count }, () => Bun.randomUUIDv7())
  await w.t.db.withOrg(orgId, async (tx) => {
    for (const id of ids) {
      await insertWorkspace(tx, {
        id, name: `hour-${id.slice(-8)}`, ownerUserId, kind: 'interactive', specProjectId: null, resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC', provider: 'fake',
        repositoryIds: [], ownerAccess: true, desiredReason: 'created', at: new Date(w.clock.now),
      })
    }
  })
  await w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped', next_wake_at = ${new Date(at)} where id in ${w.t.admin(ids)}`
  return ids
}

const statesOf = async (ids: string[]): Promise<Record<string, number>> =>
  Object.fromEntries(((await w.t.admin`select state, count(*)::int as n from workspaces where id in ${w.t.admin(ids)} group by state`) as Array<{ state: string; n: number }>).map(({ state, n }) => [state, n]))
/** How often each was woken by its schedule. */
const wakesOf = async (ids: string[]): Promise<number[]> =>
  ((await w.t.admin`select count(*)::int as n from audit_events where action = 'workspace.started' and target_id in ${w.t.admin(ids)} group by target_id`) as Array<{ n: number }>).map(({ n }) => n)
const instancesOf = async (ids: string[]): Promise<number> =>
  Number(((await w.t.admin`select count(*)::int as n from runner_instances where workspace_id in ${w.t.admin(ids)}`) as Array<{ n: number }>)[0]!.n)

test('100 workspaces whose tasks are due at the same minute wake once each, and a person who presses Start meanwhile does not wait for them', async () => {
  const fake = new FakeRunnerProvider({ delayMs: 500 })
  ends.push(() => fake.close())
  const [one, other] = await Promise.all([program(fake), program(fake)])
  const { orgA, members: { A } } = ctx
  const ids = await asleep(orgA.id, A.owner.userId, 100, w.clock.now)
  const [persons] = await asleep(orgA.id, A.owner.userId, 1, w.clock.now + 86_400_000)

  const began = performance.now()
  let isOver = false
  // both programs look, again and again, as the job of every few seconds does
  const looks = [one, other].map(async (svc) => {
    while (!isOver) {
      await svc.reconciler!.pass()
      await Bun.sleep(200)
    }
  })
  await Bun.sleep(1_000)
  const pressed = performance.now()
  await w.t.db.withOrg(orgA.id, (tx) => setDesiredState(tx, persons!, 'running', 'api_start'))
  await one.reconciler!.reconcileUntilSettled(orgA.id, persons!, { intervalMs: 200 })
  const personMs = performance.now() - pressed
  while (((await statesOf(ids)).running ?? 0) < 100 && performance.now() - began < 150_000) await Bun.sleep(250)
  const allMs = performance.now() - began
  isOver = true
  await Promise.all(looks)

  console.log(`100 at the full hour: all run after ${(allMs / 1_000).toFixed(1)} s; a person's start took ${(personMs / 1_000).toFixed(1)} s meanwhile`)
  expect(await statesOf([...ids, persons!])).toEqual({ running: 101 })
  expect(await wakesOf(ids)).toEqual(Array.from({ length: 100 }, () => 1))
  expect([await instancesOf(ids), fake.runners.size]).toEqual([100, 101])
  expect(personMs).toBeLessThan(10_000)
  expect(allMs).toBeLessThan(60_000)
})

test('a program that dies while it wakes them leaves none behind', async () => {
  const fake = new FakeRunnerProvider({ delayMs: 200 })
  ends.push(() => fake.close())
  const { orgB, members: { B } } = ctx
  const ids = await asleep(orgB.id, B.owner.userId, 30, w.clock.now)
  const dies = await program(fake)
  // it wakes all of them, and is gone before the first one runs
  await dies.reconciler!.wakeScheduled()
  expect(await statesOf(ids)).toEqual({ stopped: 30 })
  const next = await program(fake)
  for (let i = 0; i < 40 && ((await statesOf(ids)).running ?? 0) < 30; i++) await next.reconciler!.pass()
  expect(await statesOf(ids)).toEqual({ running: 30 })
  expect(await wakesOf(ids)).toEqual(Array.from({ length: 30 }, () => 1))
  expect(await instancesOf(ids)).toBe(30)
})

test('more than an organisation may run: the others come when there is room, and none is lost', async () => {
  const fake = new FakeRunnerProvider()
  ends.push(() => fake.close())
  const { orgB, members: { B } } = ctx
  await w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted' where org_id = ${orgB.id}`
  const ids = await asleep(orgB.id, B.owner.userId, 25, w.clock.now)
  const svc = await program(fake, 10)
  const ran = new Set<string>()
  for (let round = 0; round < 12 && ran.size < 25; round++) {
    for (let i = 0; i < 5; i++) await svc.reconciler!.pass()
    const running = ((await w.t.admin`select id from workspaces where id in ${w.t.admin(ids)} and state = 'running'`) as Array<{ id: string }>).map(({ id }) => id)
    expect(running.length).toBeLessThanOrEqual(10)
    for (const id of running) ran.add(id)
    // their tasks are done, and they sleep again
    await w.t.db.withOrg(orgB.id, async (tx) => { for (const id of running) await setDesiredState(tx, id, 'stopped', 'idle') })
    w.clock.now += 5 * 60_000 + 1_000
  }
  expect([...ran].sort()).toEqual([...ids].sort())
  expect(await wakesOf(ids)).toEqual(Array.from({ length: 25 }, () => 1))
})
