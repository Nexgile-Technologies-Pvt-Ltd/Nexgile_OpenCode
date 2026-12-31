/**
 * OPS-13 step 3: the environment-wide cap on running runners (`PLATFORM_MAX_RUNNING_RUNNERS`) against PostgreSQL with
 * the fake provider: concurrent starts across organisations, the counter row the trigger keeps, the create and
 * `ensureRunning` paths, scheduled wakes, the recount job and what the request role may do with the row.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { WORKSPACE_DESIRED_STATES, WORKSPACE_STATES } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { drainsRunner, holdsRunner, recountCapacity } from '../src/modules/runners/capacity.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let fake: FakeRunnerProvider
let metrics: ReturnType<typeof createHttpMetrics>
const captured = createCapturingLogger({ env: 'test', version: 'test' })

interface Tenant {
  owner: Person
  orgId: string
}
const tenants: Tenant[] = []

function services(max: number): { cfg: PlatformConfig; runners: RunnerServices; app: WorldApp } {
  const base = testConfig()
  const cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3, maxRunning: 1000, maxWorkspaces: 1000, maxRunningRunners: max } }
  const runners = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: captured.logger,
    metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: false,
  })
  return { cfg, runners, app: w.app({ config: { runners: cfg.runners }, deps: { runners } }) }
}

const wsPath = (orgId: string, id?: string, tail = '') => `/api/v1/orgs/${orgId}/workspaces${id ? `/${id}` : ''}${tail}`

/** A stopped workspace of the tenant, as an earlier create and stop would leave it. */
async function stoppedWorkspace(t: Tenant): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, desired_state, state, provider) values (${id}, ${t.orgId}, ${`ws-${id.slice(-6)}`}, ${t.owner.userId}, 'stopped', 'stopped', 'fake')`
  await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${id}, ${t.orgId}, ${t.owner.userId}, 'owner')`
  return id
}

async function counted(): Promise<number> {
  return ((await w.t.admin`select running from runner_capacity where id = 1`)[0] as { running: number }).running
}

async function holding(): Promise<number> {
  return ((await w.t.admin`select count(*)::int as n from workspaces where runner_capacity_holds(desired_state, state) = 1`)[0] as { n: number }).n
}

/** Stop every workspace of the world (rows), so each test starts from an empty count. */
async function stopAll(): Promise<void> {
  await w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped' where desired_state <> 'deleted'`
}

beforeAll(async () => {
  w = await orgsWorld()
  metrics = createHttpMetrics()
  fake = new FakeRunnerProvider()
  const run = Date.now().toString(36)
  for (let i = 0; i < 10; i++) {
    const owner = await w.signIn(uniqueEmail(`cap${i}`))
    const org = await createOrg(w, owner, `Capacity ${i}`, `cap-${i}-${run}`)
    tenants.push({ owner, orgId: org.id })
  }
})
afterAll(async () => {
  fake?.close()
  await w?.close()
})

describe('the counter row', () => {
  test('the SQL rule the trigger counts with is the TypeScript rule, on every pair of states', async () => {
    for (const desired of WORKSPACE_DESIRED_STATES) {
      for (const state of WORKSPACE_STATES) {
        const [r] = (await w.t.admin`select runner_capacity_holds(${desired}, ${state}) as h`) as Array<{ h: number }>
        expect([desired, state, r!.h === 1]).toEqual([desired, state, holdsRunner(desired, state)])
        const [d] = (await w.t.admin`select runner_capacity_draining(${desired}, ${state}) as d`) as Array<{ d: number }>
        expect([desired, state, d!.d === 1]).toEqual([desired, state, drainsRunner(desired, state)])
      }
    }
  })

  test('TIM-4: a workspace that should stop or go and still has its machine counts apart, and the recount repairs that number too', async () => {
    await stopAll()
    const id = await stoppedWorkspace(tenants[0]!)
    const draining = async () => ((await w.t.admin`select draining from runner_capacity where id = 1`)[0] as { draining: number }).draining
    for (const [desired, state, expected] of [
      ['running', 'running', 0],
      ['stopped', 'running', 1],
      ['stopped', 'stopping', 0],
      ['stopped', 'stopped', 0],
      ['deleted', 'deleting', 1],
      ['deleted', 'deleted', 0],
      ['stopped', 'starting', 1],
    ] as const) {
      await w.t.admin`update workspaces set desired_state = ${desired}, state = ${state} where id = ${id}`
      expect([desired, state, await draining()]).toEqual([desired, state, expected])
    }
    await w.t.admin`update runner_capacity set draining = 9 where id = 1`
    await recountCapacity(w.t.db, undefined as never, 25)
    expect(await draining()).toBe(1)
    await w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped' where id = ${id}`
    expect(await draining()).toBe(0)
  })

  test('inserts, state changes and deletes keep the count equal to the workspaces that hold a runner', async () => {
    await stopAll()
    expect(await counted()).toBe(0)
    const t = tenants[0]!
    const id = await stoppedWorkspace(t)
    expect(await counted()).toBe(0)
    for (const [desired, state, expected] of [
      ['running', 'stopped', 1],
      ['running', 'starting', 1],
      ['running', 'running', 1],
      ['stopped', 'stopping', 1],
      ['stopped', 'stopped', 0],
      ['running', 'failed', 0],
      ['deleted', 'deleting', 0],
    ] as const) {
      await w.t.admin`update workspaces set desired_state = ${desired}, state = ${state} where id = ${id}`
      expect([desired, state, await counted()]).toEqual([desired, state, expected])
    }
    // Two changes of one workspace in one transaction count once; a rolled-back change not at all.
    await w.t.admin.begin(async (tx) => {
      await tx`update workspaces set desired_state = 'running', state = 'pending' where id = ${id}`
      await tx`update workspaces set state = 'provisioning' where id = ${id}`
    })
    expect(await counted()).toBe(1)
    await w.t.admin
      .begin(async (tx) => {
        await tx`update workspaces set desired_state = 'stopped', state = 'stopped' where id = ${id}`
        throw new Error('roll back')
      })
      .catch(() => undefined)
    expect(await counted()).toBe(1)
    await w.t.admin`delete from workspace_access where workspace_id = ${id}`
    await w.t.admin`delete from workspace_events where workspace_id = ${id}`
    await w.t.admin`delete from workspaces where id = ${id}`
    expect(await counted()).toBe(0)
  })

  test('the request role may lock the row but not change the count; the recount job repairs a count changed by hand', async () => {
    await stopAll()
    const t = tenants[1]!
    const id = await stoppedWorkspace(t)
    await w.t.admin`update workspaces set desired_state = 'running', state = 'running' where id = ${id}`
    expect(await counted()).toBe(1)
    await w.t.db.withOrg(t.orgId, async (tx) => {
      expect((await tx.named('test.capacity_lock')`select running from runner_capacity where id = 1 for update`)[0]).toEqual({ running: 1 })
    })
    await expect(w.t.db.withOrg(t.orgId, (tx) => tx.named('test.capacity_update')`update runner_capacity set running = 0 where id = 1`)).rejects.toThrow(/permission denied/)
    await expect(w.t.db.withOrg(t.orgId, (tx) => tx.named('test.capacity_insert')`insert into runner_capacity (id, running) values (1, 0)`)).rejects.toThrow(/permission denied/)

    await w.t.admin`update runner_capacity set running = 7 where id = 1`
    const gauges = { running: { value: -1, set(v: number) { this.value = v } }, max: { value: -1, set(v: number) { this.value = v } } }
    expect(await recountCapacity(w.t.db, gauges, 25)).toBe(1)
    expect([await counted(), gauges.running.value, gauges.max.value]).toEqual([1, 1, 25])
    const [row] = (await w.t.admin`select recounted_at from runner_capacity`) as Array<{ recounted_at: Date | null }>
    expect(row!.recounted_at).not.toBeNull()
  })
})

describe('PLATFORM_MAX_RUNNING_RUNNERS', () => {
  test('cap 2: 10 concurrent starts across 10 organisations start exactly 2; the other 8 get 503 capacity_full with Retry-After 60 within 1 s each (20 rounds)', async () => {
    const { app } = services(2)
    const slowest: number[] = []
    for (let round = 0; round < 20; round++) {
      await stopAll()
      const ids = await Promise.all(tenants.map((t) => stoppedWorkspace(t)))
      const answers = await Promise.all(
        tenants.map(async (t, i) => {
          const at = performance.now()
          const res = await app.call(t.owner, 'POST', wsPath(t.orgId, ids[i], '/start'))
          return { res, ms: performance.now() - at }
        }),
      )
      const started = answers.filter((a) => a.res.status === 200)
      const refused = answers.filter((a) => a.res.status === 503)
      expect([round, started.length, refused.length]).toEqual([round, 2, 8])
      for (const a of refused) {
        expect(a.res.body.error).toMatchObject({ code: 'capacity_full', details: { max: 2, retryAfterSeconds: 60 } })
        expect(a.res.headers.get('retry-after')).toBe('60')
        expect(a.ms).toBeLessThan(1000)
      }
      slowest.push(Math.max(...refused.map((a) => a.ms)))
      expect([round, await counted(), await holding()]).toEqual([round, 2, 2])
      const running = (await w.t.admin`select count(*)::int as n from workspaces where id in ${w.t.admin(ids)} and desired_state = 'running'`)[0] as { n: number }
      expect(running.n).toBe(2)
    }
    console.info(`[ops-13] cap 2, 10 concurrent starts x 20 rounds: always 2 started, 8 refused; slowest refusal ${Math.max(...slowest).toFixed(0)} ms (median of rounds ${slowest.sort((a, b) => a - b)[10]!.toFixed(0)} ms)`)
  })

  test('the 2 started become running runners; when one stops, the next start goes through', async () => {
    await stopAll()
    const { app, runners } = services(2)
    const [a, b, c] = [tenants[0]!, tenants[1]!, tenants[2]!]
    const [wa, wb, wc] = [await stoppedWorkspace(a), await stoppedWorkspace(b), await stoppedWorkspace(c)]
    expect((await app.call(a.owner, 'POST', wsPath(a.orgId, wa, '/start'))).status).toBe(200)
    expect((await app.call(b.owner, 'POST', wsPath(b.orgId, wb, '/start'))).status).toBe(200)
    for (const [t, id] of [[a, wa], [b, wb]] as const) {
      for (let i = 0; i < 20 && (await runners.reconciler!.reconcileOne(t.orgId, id)) !== 'settled'; i++) w.clock.now += 1000
    }
    const states = (await w.t.admin`select state from workspaces where id in ${w.t.admin([wa, wb])}`) as Array<{ state: string }>
    expect(states.map((s) => s.state)).toEqual(['running', 'running'])
    expect([...fake.runners.values()].filter((r) => r.phase === 'running' && (r.spec.workspaceId === wa || r.spec.workspaceId === wb))).toHaveLength(2)

    const refused = await app.call(c.owner, 'POST', wsPath(c.orgId, wc, '/start'))
    expect(refused.status).toBe(503)
    // Stopping: the runner still runs until it has stopped, so it still counts.
    expect((await app.call(a.owner, 'POST', wsPath(a.orgId, wa, '/stop'))).status).toBe(200)
    for (let i = 0; i < 20 && (await runners.reconciler!.reconcileOne(a.orgId, wa)) !== 'settled'; i++) w.clock.now += 1000
    expect(((await w.t.admin`select state from workspaces where id = ${wa}`)[0] as { state: string }).state).toBe('stopped')
    expect(await counted()).toBe(1)
    expect((await app.call(c.owner, 'POST', wsPath(c.orgId, wc, '/start'))).status).toBe(200)
    expect(await counted()).toBe(2)
  })

  test('a create past the cap is 503 capacity_full and makes no workspace; ensureRunning and wake are refused as capacity', async () => {
    await stopAll()
    const { app, runners } = services(1)
    const [a, b] = [tenants[3]!, tenants[4]!]
    const wa = await stoppedWorkspace(a)
    expect((await app.call(a.owner, 'POST', wsPath(a.orgId, wa, '/start'))).status).toBe(200)
    const before = ((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${b.orgId}`)[0] as { n: number }).n
    const repo = Bun.randomUUIDv7()
    const inst = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
      values (${inst}, ${b.orgId}, 'github', ${String(Date.now())}, 'cap-acct', 'organization', 'selected', ${now}, ${now})`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repo}, ${b.orgId}, ${inst}, 'github', ${String(Date.now() + 1)}, 'cap-acct/repo', 'main', true, 'https://github.com/cap-acct/repo', 'https://github.com/cap-acct/repo.git', ${now})`
    const created = await app.call(b.owner, 'POST', wsPath(b.orgId), { name: 'over the cap', repositoryIds: [repo] })
    expect(created.status).toBe(503)
    expect(created.body.error.code).toBe('capacity_full')
    expect(created.headers.get('retry-after')).toBe('60')
    expect(((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${b.orgId}`)[0] as { n: number }).n).toBe(before)

    const wb = await stoppedWorkspace(b)
    await expect(runners.ensureRunning(b.orgId, wb, 'connect')).rejects.toMatchObject({ name: 'WorkspaceUnavailableError', reason: 'capacity' })
    await expect(runners.wake(b.orgId, wb, 'github_event')).rejects.toMatchObject({ reason: 'capacity' })
    expect(((await w.t.admin`select desired_state from workspaces where id = ${wb}`)[0] as { desired_state: string }).desired_state).toBe('stopped')
    expect(metrics.registry.render()).toMatch(/capacity_rejected_total [1-9]/)
  })

  test("a scheduled wake refused for capacity is tried again 5 minutes later, like the organisation's limit", async () => {
    await stopAll()
    const { app, runners } = services(1)
    const [a, b] = [tenants[5]!, tenants[6]!]
    const wa = await stoppedWorkspace(a)
    expect((await app.call(a.owner, 'POST', wsPath(a.orgId, wa, '/start'))).status).toBe(200)
    const wb = await stoppedWorkspace(b)
    await w.t.admin`update workspaces set next_wake_at = ${new Date(w.clock.now - 1000)} where id = ${wb}`
    captured.lines.length = 0
    expect(await runners.reconciler!.wakeScheduled()).toBe(0)
    const refused = captured.lines.map((l) => JSON.parse(l)).find((l) => l.event === 'workspace_scheduled_wake_refused' && l.workspace_id === wb)
    expect(refused).toMatchObject({ reason: 'capacity_full', retry_in_seconds: 300 })
    // Within the 5 minutes it is not tried again, even with room.
    expect((await app.call(a.owner, 'POST', wsPath(a.orgId, wa, '/stop'))).status).toBe(200)
    await w.t.admin`update workspaces set state = 'stopped' where id = ${wa}`
    expect(await runners.reconciler!.wakeScheduled()).toBe(0)
    w.clock.now += 301_000
    expect(await runners.reconciler!.wakeScheduled()).toBe(1)
    expect(await counted()).toBe(1)
  })
})
