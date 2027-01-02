/**
 * PLT-07 M4 against PostgreSQL with the fake provider: the idle stop (step 8) with a fake activity source, scheduled
 * wakes (step 6), the `runner_image` setting and its canary (step 5), `scripts/settings.ts`, the orphan clean-up
 * (step 6, fake clock) and `ensureRunning`'s early wake on `workspace_state` (step 7).
 *
 * The reconciler is driven by the test with the world's fake clock. Workspaces are inserted with the store's
 * `insertWorkspace` (the API's create limits are tested in workspaces.integration.ts), each test in its own
 * organisation where counts matter. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import type { RunnerHeartbeat } from '@nexgile/platform-client/internal'
import { runSettings } from '../scripts/settings.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { TEST_MASTER_KEY, testConfig, type PlatformConfig } from '../src/config.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { storeHeartbeat } from '../src/modules/runners/heartbeat.ts'
import type { WorkspaceActivitySource } from '../src/modules/runners/idle.ts'
import { readRunnerImageSetting, RUNNER_IMAGE_SETTING } from '../src/modules/runners/image.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { registerRunnerJobs } from '../src/modules/runners/jobs.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { IDLE_CHECK_JOB, ORPHANS_JOB, WAKE_DEFER_MS } from '../src/modules/runners/reconciler.ts'
import { insertWorkspace, markWorkspaceActive, setDesiredState } from '../src/modules/runners/store.ts'
import { putSetting } from '../src/modules/settings/settings.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { createOrg, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let app: WorldApp
let cfg: PlatformConfig
let captured: ReturnType<typeof createCapturingLogger>
let metrics: ReturnType<typeof createHttpMetrics>
const fakes: FakeRunnerProvider[] = []
const services: RunnerServices[] = []
let n = 0

/** Busy per workspace (unknown for any other, so workspaces of other tests are never idle-stopped). */
const busy = new Map<string, boolean | null | 'throw'>()
const connections = new Map<string, number>()
let onBusyCall: ((workspaceId: string) => Promise<void>) | null = null
const activity: WorkspaceActivitySource = {
  openConnections: async (id) => connections.get(id) ?? 0,
  async runnerBusy(id) {
    await onBusyCall?.(id)
    const b = busy.has(id) ? busy.get(id) : null
    if (b === 'throw') throw new Error('heartbeat store unreachable')
    return b ?? null
  },
}

function runnerServices(config: PlatformConfig = cfg, extra: { inProcess?: boolean; ensurePollMs?: number; fake?: FakeRunnerProvider } = {}): { svc: RunnerServices; fake: FakeRunnerProvider } {
  const fake = extra.fake ?? new FakeRunnerProvider()
  fakes.push(fake)
  const svc = createRunnerServices({
    config,
    db: w.t.db,
    logger: captured.logger,
    metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: extra.inProcess ?? false,
    activity,
    ...(extra.ensurePollMs ? { ensurePollMs: extra.ensurePollMs } : {}),
  })
  services.push(svc)
  return { svc, fake }
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'hk')
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000, orphanGraceSeconds: 3600 } }
  captured = createCapturingLogger({ env: 'test', version: 'test' })
  metrics = createHttpMetrics()
  // freshOrg makes a dozen organisations owned by A's owner.
  app = w.app({ config: { runners: cfg.runners, orgs: { ...base.orgs, maxOrgsPerUser: 100 } } })
})
afterAll(async () => {
  for (const s of services) await s.close()
  for (const f of fakes) f.close()
  await w?.close()
})
beforeEach(() => {
  if (w) w.clock.now += 61_000
})

/** A new organisation owned by A's owner (for tests where counts across the organisation matter). */
async function freshOrg(): Promise<string> {
  const k = ++n
  return (await createOrg(app, ctx.members.A.owner, `Housekeeping ${k}`, `hk-org-${k}-${Bun.randomUUIDv7().slice(-6)}`)).id
}

/** A workspace inserted as a create would (pending, desired running), with no repositories. */
async function insert(orgId: string, opts: { id?: string; owner?: Person; idleStopMinutes?: number; kind?: 'interactive' | 'specs_agent' } = {}): Promise<string> {
  const id = opts.id ?? Bun.randomUUIDv7()
  const owner = opts.owner ?? ctx.members.A.owner
  await w.t.db.withOrg(orgId, (tx) =>
    insertWorkspace(tx, {
      id,
      name: `hk-${++n}`,
      ownerUserId: owner.userId,
      kind: opts.kind ?? 'interactive',
      specProjectId: opts.kind === 'specs_agent' ? Bun.randomUUIDv7() : null,
      resourceClass: 'small',
      idleStopMinutes: opts.idleStopMinutes ?? 30,
      timeZone: 'UTC',
      provider: 'fake',
      repositoryIds: [],
      ownerAccess: opts.kind !== 'specs_agent',
      desiredReason: 'created',
      at: new Date(w.clock.now),
    }),
  )
  return id
}

async function settle(svc: RunnerServices, orgId: string, id: string): Promise<string> {
  let result = ''
  for (let i = 0; i < 20; i++) {
    result = await svc.reconciler!.reconcileOne(orgId, id)
    if (result === 'settled' || result === 'gone') return result
    w.clock.now += 1000
  }
  return result
}

async function running(svc: RunnerServices, orgId: string, opts: Parameters<typeof insert>[1] = {}): Promise<string> {
  const id = await insert(orgId, opts)
  await settle(svc, orgId, id)
  expect((await row(id)).state).toBe('running')
  return id
}

async function stop(svc: RunnerServices, orgId: string, id: string): Promise<void> {
  await w.t.db.withOrg(orgId, (tx) => setDesiredState(tx, id, 'stopped', 'api_stop'))
  await settle(svc, orgId, id)
  expect((await row(id)).state).toBe('stopped')
}

async function row(id: string): Promise<Record<string, any>> {
  const [r] = (await w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>
  return r!
}

async function events(id: string): Promise<string[]> {
  const rows = (await w.t.admin`select from_state, to_state, reason from workspace_events where workspace_id = ${id} order by at, id`) as Array<{ from_state: string | null; to_state: string; reason: string }>
  return rows.map((e) => `${e.from_state}>${e.to_state}:${e.reason}`)
}

async function instances(id: string): Promise<Array<Record<string, any>>> {
  return (await w.t.admin`select * from runner_instances where workspace_id = ${id} order by created_at, id`) as Array<Record<string, any>>
}

async function audit(action: string, targetId: string): Promise<Array<Record<string, any>>> {
  return (await w.t.admin`select * from audit_events where action = ${action} and target_id = ${targetId} order by occurred_at, id`) as Array<Record<string, any>>
}

const minutes = (m: number) => m * 60_000

describe('idle stop (step 8)', () => {
  test('no connection and busy false: a workspace with idle_stop_minutes 5 stops with reason idle after 5 minutes; busy true or null keeps it running', async () => {
    const { svc } = runnerServices()
    const org = await freshOrg()
    const quiet = await running(svc, org, { idleStopMinutes: 5 })
    const working = await running(svc, org, { idleStopMinutes: 5 })
    const unknown = await running(svc, org, { idleStopMinutes: 5 })
    busy.set(quiet, false)
    busy.set(working, true)
    busy.set(unknown, null)
    const t0 = w.clock.now

    w.clock.now = t0 + minutes(4)
    let r = await svc.reconciler!.idleCheck()
    expect(r.stopped).toEqual([])
    w.clock.now = t0 + minutes(5)
    r = await svc.reconciler!.idleCheck()
    expect(r.stopped).toEqual([quiet])
    await settle(svc, org, quiet)
    expect(await row(quiet)).toMatchObject({ state: 'stopped', state_reason: 'idle', desired_state: 'stopped' })
    expect((await events(quiet)).slice(-2)).toEqual(['running>stopping:idle', 'stopping>stopped:idle'])
    const rows = await audit('workspace.stopped', quiet)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ org_id: org, actor_type: 'system', actor_id: 'runner.reconcile', outcome: 'success', details: { reason: 'idle', from_state: 'running' } })
    expect(captured.entries().some((e) => e.event === 'workspace_idle_stop' && e.workspace_id === quiet)).toBe(true)

    // Hours later the busy one and the unknown one still run; the busy one's last activity is the last check.
    w.clock.now = t0 + minutes(300)
    r = await svc.reconciler!.idleCheck()
    expect(r.stopped).toEqual([])
    expect((await row(working)).state).toBe('running')
    expect((await row(unknown)).state).toBe('running')
    expect((await row(working)).last_active_at.getTime()).toBe(t0 + minutes(300))
    expect((await row(unknown)).last_active_at).toBeNull()
    for (const id of [working, unknown]) busy.delete(id)
  })

  test('a workspace whose scheduled wake is due is not stopped as idle: its task runs, and it stops once the wake is far away again', async () => {
    const { svc } = runnerServices()
    const org = await freshOrg()
    const id = await running(svc, org, { idleStopMinutes: 5 })
    busy.set(id, false)
    const t0 = w.clock.now
    // A task at t0 + 6 min: the runner asked to be woken 60 s before it, which is the minute the idle time is over
    await w.t.admin`update workspaces set next_wake_at = ${new Date(t0 + minutes(5))} where id = ${id}`
    w.clock.now = t0 + minutes(5)
    let r = await svc.reconciler!.idleCheck()
    expect(r.stopped).toEqual([])
    expect(r.verdicts).toMatchObject({ wait: 1, idle: 0 })
    expect(await row(id)).toMatchObject({ state: 'running', desired_state: 'running' })
    expect(new Date((await row(id)).next_wake_at).getTime()).toBe(t0 + minutes(5))

    // The task ran; the runner's heartbeat named the next one, a day later: now nothing holds the stop
    await w.t.admin`update workspaces set next_wake_at = ${new Date(t0 + minutes(24 * 60 + 5))} where id = ${id}`
    w.clock.now = t0 + minutes(7)
    r = await svc.reconciler!.idleCheck()
    expect(r.stopped).toEqual([id])
    await settle(svc, org, id)
    expect(await row(id)).toMatchObject({ state: 'stopped', state_reason: 'idle' })
    expect(new Date((await row(id)).next_wake_at).getTime()).toBe(t0 + minutes(24 * 60 + 5))
    busy.delete(id)
  })

  test('an open connection is activity: last_active_at moves, and the idle time counts from the last activity seen', async () => {
    const { svc } = runnerServices()
    const org = await freshOrg()
    const id = await running(svc, org, { idleStopMinutes: 5 })
    busy.set(id, false)
    const t0 = w.clock.now
    connections.set(id, 1)
    w.clock.now = t0 + minutes(3)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([])
    expect((await row(id)).last_active_at.getTime()).toBe(t0 + minutes(3))
    connections.delete(id)
    w.clock.now = t0 + minutes(7.9)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([])
    w.clock.now = t0 + minutes(8)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([id])
    busy.delete(id)
  })

  test('one that woke up for its schedule stops after five minutes of rest; once somebody was in it, it waits for them as long as it is set to', async () => {
    const { svc } = runnerServices()
    const org = await freshOrg()
    const [alone, visited] = [await running(svc, org), await running(svc, org)]
    for (const id of [alone, visited]) {
      await stop(svc, org, id)
      await w.t.admin`update workspaces set next_wake_at = ${new Date(w.clock.now - 1000)} where id = ${id}`
    }
    expect((await svc.reconciler!.pass()).woken).toBe(2)
    for (const id of [alone, visited]) {
      await settle(svc, org, id)
      expect(await row(id)).toMatchObject({ state: 'running', desired_reason: 'scheduled' })
    }
    const beat = async (id: string, told: Partial<RunnerHeartbeat>) => {
      const [instance] = (await instances(id)).slice(-1)
      const heartbeat: RunnerHeartbeat = {
        state: 'busy', busy: true, busyReasons: [], idleSince: null, activeClients: 0, busySessions: 0, lastActivityAt: null, uptimeSeconds: 60, nextWakeAt: null,
        watchedPullRequests: [], githubTriggers: [], diskFull: false, credentialKeyId: null, version: 'test', ...told,
      }
      const at = new Date(w.clock.now)
      await w.t.db.withOrg(org, (tx) => storeHeartbeat(tx, { workspaceId: id, runnerInstanceId: instance!.id, heartbeat, workspace: { desiredState: 'running', nextWakeAt: null }, at }))
    }
    // the task runs in both, for two minutes, and somebody looks into one of them meanwhile
    w.clock.now += minutes(2)
    await beat(alone, { busyReasons: ['thread_working'] })
    await beat(visited, { busyReasons: ['thread_working', 'person_active'] })
    expect((await row(alone)).desired_reason).toBe('scheduled')
    expect((await row(visited)).desired_reason).toBe('connect')
    for (const id of [alone, visited]) busy.set(id, false)
    const t0 = w.clock.now

    w.clock.now = t0 + minutes(4.9)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([])
    w.clock.now = t0 + minutes(5)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([alone])
    await settle(svc, org, alone)
    expect(await row(alone)).toMatchObject({ state: 'stopped', state_reason: 'idle' })
    w.clock.now = t0 + minutes(29.9)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([])
    w.clock.now = t0 + minutes(30)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([visited])
    await settle(svc, org, visited)
    for (const id of [alone, visited]) busy.delete(id)
  })

  test("an agent's workspace with an old list of allowed hosts stops once it rests for 45 seconds, and its next start has the list of now; a person's keeps running", async () => {
    const { svc } = runnerServices()
    const org = await freshOrg()
    const agent = await running(svc, org, { idleStopMinutes: 30, kind: 'specs_agent' })
    const person = await running(svc, org, { idleStopMinutes: 30 })
    busy.set(agent, false)
    busy.set(person, false)
    const allow = async (hosts: string[]) => {
      const r = await app.call(ctx.members.A.owner, 'PUT', `/api/v1/orgs/${org}/settings/egress`, { allowedHosts: hosts })
      expect(r.status).toBe(200)
    }
    const t0 = w.clock.now
    w.clock.now = t0 + minutes(3)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([])
    await allow(['staging.example.com'])
    // somebody's question arrived a moment ago
    await w.t.db.withOrg(org, (tx) => markWorkspaceActive(tx, [agent], new Date(w.clock.now)))
    w.clock.now += 44_000
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([])
    // work that goes on is never cut off
    w.clock.now += 1000
    busy.set(agent, true)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([])
    busy.set(agent, false)
    w.clock.now += 45_000
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([agent])
    await settle(svc, org, agent)
    expect(await row(agent)).toMatchObject({ state: 'stopped', state_reason: 'idle' })

    await w.t.db.withOrg(org, async (tx) => setDesiredState(tx, agent, 'running', 'platform_call'))
    await settle(svc, org, agent)
    w.clock.now += minutes(5)
    // the same list saved again is no change
    await allow(['staging.example.com'])
    w.clock.now += minutes(5)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([])
    expect((await row(agent)).state).toBe('running')
    expect((await row(person)).state).toBe('running')
    busy.delete(agent)
    busy.delete(person)
  })

  test('renewAgentNetwork: stops the runner with the old list and answers when it is gone; says in_use while others work in it; does nothing with the list of now', async () => {
    const { svc } = runnerServices(cfg, { inProcess: true, ensurePollMs: 20 })
    const org = await freshOrg()
    const agent = await running(svc, org, { kind: 'specs_agent' })
    busy.set(agent, false)
    const first = (await instances(agent)).at(-1)!.id
    w.clock.now += minutes(1)
    expect(await svc.renewAgentNetwork(org, agent)).toBe('current')
    expect((await row(agent)).state).toBe('running')
    await w.t.admin`update organizations set settings = jsonb_set(settings, '{egress}', ${{ allowedHosts: ['staging.example.com'], changedAt: new Date(w.clock.now).toISOString() }}::jsonb) where id = ${org}`
    w.clock.now += minutes(1)
    busy.set(agent, true)
    expect(await svc.renewAgentNetwork(org, agent, 100)).toBe('in_use')
    expect((await row(agent)).state).toBe('running')
    busy.set(agent, false)
    expect(await svc.renewAgentNetwork(org, agent, 10_000)).toBe('current')
    expect((await row(agent)).desired_state).toBe('stopped')
    const again = await svc.ensureRunning(org, agent, 'platform_call')
    expect(again.runnerInstanceId).not.toBe(first)
    expect(await svc.renewAgentNetwork(org, agent)).toBe('current')
    expect((await row(agent)).state).toBe('running')
    await svc.idle()
    busy.delete(agent)
  })

  test('activity recorded between the check and the stop (PLT-08 or PLT-15 calling markWorkspaceActive) cancels the stop; a failing source keeps it running', async () => {
    const { svc } = runnerServices()
    const org = await freshOrg()
    const id = await running(svc, org, { idleStopMinutes: 5 })
    busy.set(id, false)
    w.clock.now += minutes(10)
    onBusyCall = async (wsId) => {
      if (wsId === id) await w.t.db.withOrg(org, (tx) => markWorkspaceActive(tx, [id], new Date(w.clock.now)))
    }
    try {
      expect((await svc.reconciler!.idleCheck()).stopped).toEqual([])
    } finally {
      onBusyCall = null
    }
    expect((await row(id)).desired_state).toBe('running')

    busy.set(id, 'throw')
    w.clock.now += minutes(10)
    const r = await svc.reconciler!.idleCheck()
    expect(r.stopped).toEqual([])
    expect(captured.entries().some((e) => e.event === 'runner_activity_source_failed' && e.workspace_id === id)).toBe(true)
    expect((await row(id)).state).toBe('running')
    busy.delete(id)
  })

  test('a project agent workspace (0 repositories) starts and idle-stops; nobody connects to it', async () => {
    const { svc } = runnerServices()
    const org = await freshOrg()
    const ws = await svc.createAgentWorkspace({ orgId: org, ownerUserId: ctx.members.A.owner.userId, specProjectId: Bun.randomUUIDv7(), repositoryIds: [], idleStopMinutes: 5 })
    await settle(svc, org, ws.id)
    expect(await row(ws.id)).toMatchObject({ kind: 'specs_agent', state: 'running' })
    busy.set(ws.id, false)
    w.clock.now += minutes(5)
    expect((await svc.reconciler!.idleCheck()).stopped).toEqual([ws.id])
    await settle(svc, org, ws.id)
    expect(await row(ws.id)).toMatchObject({ state: 'stopped', state_reason: 'idle' })
    busy.delete(ws.id)
  })
})

describe('the limit of running workspaces (resting-agents.ts)', () => {
  test('a start takes the place of the project agent that rests longest, never of a person, a busy agent or one asked just now', async () => {
    const { svc } = runnerServices({ ...cfg, runners: { ...cfg.runners, maxRunning: 4 } })
    const org = await freshOrg()
    const person = await running(svc, org)
    const working = await running(svc, org, { kind: 'specs_agent' })
    const longest = await running(svc, org, { kind: 'specs_agent' })
    const rested = await running(svc, org, { kind: 'specs_agent' })
    const waiting = await insert(org, { kind: 'specs_agent' })
    await w.t.db.withOrg(org, (tx) => setDesiredState(tx, waiting, 'stopped', 'api_stop'))
    await settle(svc, org, waiting)
    busy.set(person, false).set(working, true).set(longest, false).set(rested, false)
    const start = () => svc.wake(org, waiting, 'platform_call')

    // the answers of all three just ended
    await w.t.db.withOrg(org, (tx) => markWorkspaceActive(tx, [longest, rested, working], new Date(w.clock.now)))
    w.clock.now += minutes(1)
    await expect(start()).rejects.toMatchObject({ reason: 'quota' })
    w.clock.now += minutes(1)
    // a question for this one arrives before its runner says that it works
    expect(await svc.wake(org, longest, 'platform_call')).toBe('already')
    expect((await row(longest)).last_active_at.getTime()).toBe(w.clock.now)

    expect(await start()).toBe('woken')
    expect(await row(rested)).toMatchObject({ desired_state: 'stopped', desired_reason: 'idle' })
    for (const id of [person, working, longest]) expect((await row(id)).desired_state).toBe('running')
    expect((await audit('workspace.stopped', rested)).map((e) => e.details)).toEqual([{ reason: 'idle', from_state: 'running' }])
    await settle(svc, org, rested)
    await settle(svc, org, waiting)
    expect([(await row(rested)).state, (await row(waiting)).state]).toEqual(['stopped', 'running'])

    // nobody rests any more: the limit holds, for a new workspace too
    await expect(svc.wake(org, rested, 'platform_call')).rejects.toMatchObject({ reason: 'quota' })
    w.clock.now += minutes(2)
    busy.set(waiting, null)
    const made = await svc.createAgentWorkspace({ orgId: org, ownerUserId: ctx.members.A.owner.userId, specProjectId: Bun.randomUUIDv7(), repositoryIds: [] })
    expect(await row(longest)).toMatchObject({ desired_state: 'stopped', desired_reason: 'idle' })
    expect(await row(made.id)).toMatchObject({ desired_state: 'running' })
    for (const id of [person, working, longest, rested]) busy.delete(id)
  })
})

describe('scheduled wakes (step 6)', () => {
  test('a stopped workspace whose next_wake_at has passed is woken with reason scheduled; next_wake_at is cleared when it runs', async () => {
    const { svc } = runnerServices()
    const org = await freshOrg()
    const due = await running(svc, org)
    const later = await running(svc, org)
    const ownerGone = await running(svc, org)
    for (const id of [due, later, ownerGone]) await stop(svc, org, id)
    const leaver = await w.signIn(uniqueEmail('hk-leaver'))
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${org}, ${leaver.userId}, 'editor')`
    await w.t.admin`update workspaces set owner_user_id = ${leaver.userId} where id = ${ownerGone}`
    await w.t.admin`delete from memberships where org_id = ${org} and user_id = ${leaver.userId}`
    const now = new Date(w.clock.now)
    await w.t.admin`update workspaces set next_wake_at = ${new Date(now.getTime() - 1000)} where id in (${due}, ${ownerGone})`
    await w.t.admin`update workspaces set next_wake_at = ${new Date(now.getTime() + minutes(60))} where id = ${later}`

    const pass = await svc.reconciler!.pass()
    expect(pass.woken).toBe(1)
    await settle(svc, org, due)
    expect(await row(due)).toMatchObject({ state: 'running', next_wake_at: null })
    expect((await events(due)).slice(-2)).toEqual(['stopped>starting:scheduled', 'starting>running:ready'])
    const started = await audit('workspace.started', due)
    expect(started.at(-1)).toMatchObject({ actor_type: 'system', actor_id: 'runner.reconcile', details: { reason: 'scheduled', from_state: 'stopped' } })
    expect((await row(later)).state).toBe('stopped')
    expect((await row(ownerGone)).state).toBe('stopped')

    w.clock.now += minutes(61)
    expect((await svc.reconciler!.pass()).woken).toBe(1)
    await settle(svc, org, later)
    expect(await row(later)).toMatchObject({ state: 'running', next_wake_at: null })
  })

  test('a wake refused for the running limit is tried again 5 minutes later, then done once a runner stops', async () => {
    const limited = { ...cfg, runners: { ...cfg.runners, maxRunning: 1 } }
    const { svc } = runnerServices(limited)
    const org = await freshOrg()
    const first = await running(svc, org)
    const second = await insert(org)
    await settle(svc, org, second)
    await w.t.db.withOrg(org, (tx) => setDesiredState(tx, second, 'stopped', 'api_stop'))
    await settle(svc, org, second)
    // second never ran (the limit is not checked by the reconciler); it is stopped now.
    expect((await row(second)).state).toBe('stopped')
    await w.t.admin`update workspaces set next_wake_at = ${new Date(w.clock.now - 1000)} where id = ${second}`

    expect(await svc.reconciler!.wakeScheduled()).toBe(0)
    const refused = () => captured.entries().filter((e) => e.event === 'workspace_scheduled_wake_refused' && e.workspace_id === second)
    expect(refused()).toHaveLength(1)
    expect(refused()[0]).toMatchObject({ reason: 'running_limit', retry_in_seconds: WAKE_DEFER_MS / 1000 })
    w.clock.now += minutes(1)
    expect(await svc.reconciler!.wakeScheduled()).toBe(0)
    expect(refused()).toHaveLength(1)

    await stop(svc, org, first)
    w.clock.now += WAKE_DEFER_MS
    expect(await svc.reconciler!.wakeScheduled()).toBe(1)
    await settle(svc, org, second)
    expect((await row(second)).state).toBe('running')
  })
})

/** 100 fixed workspace ids (as in image.test.ts), so the canary count is the same on every run. */
const IDS = Array.from({ length: 100 }, (_, i) => {
  const h = createHash('sha256').update(`plt07-it-canary-${i}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
})
const IMAGE_A = 'registry.example.com/nexgile/cloud-runner@sha256:' + 'a'.repeat(64)
const IMAGE_B = 'registry.example.com/nexgile/cloud-runner@sha256:' + 'b'.repeat(64)

describe('the runner image setting (step 5)', () => {
  test('{ image: A, canaryImage: B, canaryPercent: 10 }: between 5 and 15 of 100 workspaces start with B, and each gets the same image on every wake', async () => {
    const { svc } = runnerServices()
    const org = await freshOrg()
    await putSetting(w.t.db, RUNNER_IMAGE_SETTING, { image: IMAGE_A, canaryImage: IMAGE_B, canaryPercent: 10 }, { audit: createAuditSink({ db: w.t.db, env: 'test' }), actor: 'test' })
    for (const id of IDS) await insert(org, { id })
    for (const id of IDS) await settle(svc, org, id)
    const first = new Map<string, string>()
    for (const id of IDS) {
      const inst = await instances(id)
      expect(inst).toHaveLength(1)
      first.set(id, inst[0]!.image)
      expect((await row(id)).image).toBe(inst[0]!.image)
    }
    const canary = IDS.filter((id) => first.get(id) === IMAGE_B)
    console.log(`runner_image canary: ${canary.length} of ${IDS.length} workspaces started with the canary image (canaryPercent 10)`)
    expect(canary.length).toBeGreaterThanOrEqual(5)
    expect(canary.length).toBeLessThanOrEqual(15)
    expect(IDS.filter((id) => first.get(id) === IMAGE_A)).toHaveLength(IDS.length - canary.length)

    // Two wakes of ten of them (some canaries, some not): the same image each time.
    const sample = [...canary.slice(0, 5), ...IDS.filter((id) => !canary.includes(id)).slice(0, 5)]
    for (let round = 0; round < 2; round++) {
      for (const id of sample) {
        await stop(svc, org, id)
        await w.t.db.withOrg(org, (tx) => setDesiredState(tx, id, 'running', 'api_start'))
        await settle(svc, org, id)
        const inst = await instances(id)
        expect(inst).toHaveLength(round + 2)
        expect(inst.at(-1)!.image).toBe(first.get(id)!)
      }
    }

    // Without the row, RUNNER_IMAGE.
    await w.t.admin`delete from platform_settings where key = ${RUNNER_IMAGE_SETTING}`
    const plain = await running(svc, org)
    expect((await instances(plain))[0]!.image).toBe(cfg.runners.image)
  }, 30_000)

  test('a stored value that fails the schema is ignored: RUNNER_IMAGE, with runner_image_setting_invalid logged', async () => {
    const { svc } = runnerServices()
    const org = await freshOrg()
    await w.t.admin`insert into platform_settings (key, value, updated_by) values (${RUNNER_IMAGE_SETTING}, ${{ image: '-bad' }}::jsonb, 'test')`
    try {
      const id = await running(svc, org)
      expect((await instances(id))[0]!.image).toBe(cfg.runners.image)
      const logged = captured.entries().filter((e) => e.event === 'runner_image_setting_invalid')
      expect(logged.length).toBeGreaterThan(0)
      expect(logged.at(-1)!.problems).toEqual(expect.arrayContaining(['image', 'canaryPercent']))
    } finally {
      await w.t.admin`delete from platform_settings where key = ${RUNNER_IMAGE_SETTING}`
    }
  })

  test('in staging and production a stored tag (not a digest) is ignored by the reader as well, with a log', async () => {
    const digest = `registry.example.com/nexgile/cloud-runner@sha256:${'d'.repeat(64)}`
    await w.t.admin`insert into platform_settings (key, value, updated_by) values (${RUNNER_IMAGE_SETTING}, ${{ image: 'nexgile/cloud-runner:next', canaryPercent: 0 }}::jsonb, 'test')`
    try {
      const before = captured.entries().filter((e) => e.event === 'runner_image_setting_invalid').length
      expect(await readRunnerImageSetting(w.t.db, captured.logger, 'test')).toEqual({ image: 'nexgile/cloud-runner:next', canaryPercent: 0 })
      expect(await readRunnerImageSetting(w.t.db, captured.logger, 'production')).toBeNull()
      expect(await readRunnerImageSetting(w.t.db, captured.logger, 'staging')).toBeNull()
      const logged = captured.entries().filter((e) => e.event === 'runner_image_setting_invalid').slice(before)
      expect(logged.map((e) => e.problems)).toEqual([['not_pinned_by_digest'], ['not_pinned_by_digest']])
      await w.t.admin`update platform_settings set value = ${{ image: digest, canaryPercent: 0 }}::jsonb where key = ${RUNNER_IMAGE_SETTING}`
      expect(await readRunnerImageSetting(w.t.db, captured.logger, 'production')).toEqual({ image: digest, canaryPercent: 0 })
    } finally {
      await w.t.admin`delete from platform_settings where key = ${RUNNER_IMAGE_SETTING}`
    }
  })
})

describe('scripts/settings.ts', () => {
  const env = () => ({ NEXGILE_ENV: 'test', DATABASE_URL: w.t.url, PLATFORM_MASTER_KEY: TEST_MASTER_KEY })
  async function settings(args: string[]) {
    const out: string[] = []
    const err: string[] = []
    const code = await runSettings(args, env(), { out: (l) => out.push(l), err: (l) => err.push(l) })
    return { code, out, err }
  }
  const changes = async () => (await w.t.admin`select * from audit_events where action = 'platform.setting_changed' order by occurred_at, id`) as Array<Record<string, any>>

  test(`set runner_image '{"image":"x"}' (no canaryPercent) exits 1 naming the field and writes nothing`, async () => {
    const before = (await changes()).length
    const r = await settings(['set', 'runner_image', '{"image":"x"}'])
    expect(r.code).toBe(1)
    expect(r.err.join('\n')).toContain('canaryPercent')
    expect(await w.t.admin`select * from platform_settings where key = 'runner_image'`).toHaveLength(0)
    expect(await changes()).toHaveLength(before)
    const bad = await settings(['set', 'runner_image', '{"image":"\\"; rm -rf / #","canaryPercent":0}'])
    expect(bad.code).toBe(1)
    expect(bad.err.join('\n')).toContain('image: must be an image reference')
  })

  test('a valid value is stored with a platform.setting_changed audit row; the same value again changes nothing; get prints it; delete removes it', async () => {
    const before = (await changes()).length
    const value = { image: IMAGE_A, canaryImage: IMAGE_B, canaryPercent: 10 }
    const set = await settings(['set', 'runner_image', JSON.stringify(value), '--by', 'ops.deploy-42'])
    expect(set).toMatchObject({ code: 0, out: ['runner_image stored (changed: canaryImage, canaryPercent, image)'] })
    const [stored] = (await w.t.admin`select * from platform_settings where key = 'runner_image'`) as Array<Record<string, any>>
    expect(stored).toMatchObject({ value, updated_by: 'ops.deploy-42' })
    const rows = await changes()
    expect(rows).toHaveLength(before + 1)
    expect(rows.at(-1)).toMatchObject({
      org_id: null,
      actor_type: 'operator',
      actor_id: 'ops.deploy-42',
      target_type: 'platform_setting',
      target_id: 'runner_image',
      outcome: 'success',
      details: { setting: 'runner_image', deleted: false, changed_fields: ['canaryImage', 'canaryPercent', 'image'], image: IMAGE_A, canary_image: IMAGE_B, canary_percent: 10 },
    })

    expect(await settings(['set', 'runner_image', JSON.stringify(value)])).toMatchObject({ code: 0, out: ['runner_image unchanged (the same value is stored)'] })
    expect(await changes()).toHaveLength(before + 1)

    const get = await settings(['get', 'runner_image'])
    expect(get.code).toBe(0)
    expect(JSON.parse(get.out[0]!)).toEqual(value)
    expect(get.err[0]).toContain('by ops.deploy-42')

    const narrower = await settings(['set', 'runner_image', JSON.stringify({ image: IMAGE_A, canaryPercent: 0 })])
    expect(narrower).toMatchObject({ code: 0, out: ['runner_image stored (changed: canaryImage, canaryPercent)'] })
    expect((await changes()).at(-1)!.details).toEqual({ setting: 'runner_image', deleted: false, changed_fields: ['canaryImage', 'canaryPercent'], image: IMAGE_A, canary_percent: 0 })

    expect(await settings(['delete', 'runner_image'])).toMatchObject({ code: 0, out: ['runner_image removed (the default applies)'] })
    expect((await changes()).at(-1)!.details).toEqual({ setting: 'runner_image', deleted: true, changed_fields: ['canaryPercent', 'image'] })
    expect(await settings(['get', 'runner_image'])).toMatchObject({ code: 0, out: ['null'] })
    expect(await settings(['delete', 'runner_image'])).toMatchObject({ code: 0, out: ['runner_image was not set'] })
    expect(await changes()).toHaveLength(before + 3)
  })

  test('usage errors exit 2 and touch nothing', async () => {
    for (const args of [[], ['frob'], ['get'], ['get', 'nope'], ['set', 'runner_image'], ['set', 'runner_image', '{}', 'extra'], ['get', 'runner_image', '--by', 'x'], ['set', 'runner_image', '{}', '--by', 'bad name'], ['list', 'x']]) {
      const r = await settings(args)
      expect([args.join(' '), r.code]).toEqual([args.join(' '), 2])
    }
    const list = await settings(['list'])
    expect(list.code).toBe(0)
    expect(list.out[0]).toStartWith('runner_image\t')
  })
})

describe('orphan clean-up (step 6)', () => {
  test('a runner labelled managed with no workspace is removed after the orphan grace (fake clock), with its audit row', async () => {
    const { svc, fake } = runnerServices()
    const ref = `fake-stray-${++n}`
    const stray = { providerRef: ref, workspaceId: Bun.randomUUIDv7(), runnerInstanceId: Bun.randomUUIDv7() }
    fake.strays.set(ref, stray)
    const removedBefore = metrics.runnerOrphansRemoved.get()
    const t0 = w.clock.now
    expect((await svc.reconciler!.sweepOrphans()).runners).toEqual({ seen: 1, orphans: 1, removed: 0 })
    w.clock.now = t0 + minutes(59)
    expect((await svc.reconciler!.sweepOrphans()).runners.removed).toBe(0)
    w.clock.now = t0 + minutes(60)
    expect((await svc.reconciler!.sweepOrphans()).runners).toEqual({ seen: 1, orphans: 1, removed: 1 })
    expect(fake.strays.size).toBe(0)
    expect(metrics.runnerOrphansRemoved.get()).toBe(removedBefore + 1)
    const rows = await audit('runner.orphan_removed', stray.workspaceId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ org_id: null, actor_type: 'system', actor_id: 'runner.reconcile', target_type: 'workspace', details: { runner_instance_id: stray.runnerInstanceId, provider: 'fake' } })
    expect(captured.entries().some((e) => e.event === 'runner_orphan_removed' && e.runner_instance_id === stray.runnerInstanceId)).toBe(true)
  })

  test("active runners and a stopped workspace's runner (kept for its wake) stay; a runner whose instance stopped long ago goes at once", async () => {
    const { svc, fake } = runnerServices()
    const org = await freshOrg()
    const live = await running(svc, org)
    const parked = await running(svc, org)
    await stop(svc, org, parked)
    const [parkedInstance] = await instances(parked)
    expect(await fake.listManaged()).toHaveLength(2)
    // A second runner of the parked workspace's stopped instance (a leftover the provider still has).
    fake.strays.set('fake-leftover', { providerRef: 'fake-leftover', workspaceId: parked, runnerInstanceId: parkedInstance!.id })
    w.clock.now += minutes(120)
    const r = await svc.reconciler!.sweepOrphans()
    expect(r.runners).toEqual({ seen: 3, orphans: 1, removed: 1 })
    expect(fake.strays.size).toBe(0)
    expect((await fake.listManaged()).map((m) => m.workspaceId).sort()).toEqual([live, parked].sort())
    const rows = await audit('runner.orphan_removed', parked)
    expect(rows.at(-1)).toMatchObject({ org_id: org, details: { runner_instance_id: parkedInstance!.id, provider: 'fake' } })
    // The parked workspace still wakes on its own runner's volume.
    await w.t.db.withOrg(org, (tx) => setDesiredState(tx, parked, 'running', 'api_start'))
    await settle(svc, org, parked)
    expect((await row(parked)).state).toBe('running')
  })

  test('egress resources of a workspace with no active runner instance go after the grace; those of a running one stay', async () => {
    const { svc, fake } = runnerServices()
    const org = await freshOrg()
    const live = await running(svc, org)
    const parked = await running(svc, org)
    await stop(svc, org, parked)
    const unknown = Bun.randomUUIDv7()
    for (const id of [live, parked, unknown]) fake.workspaceResources.add(id)
    const t0 = w.clock.now
    expect((await svc.reconciler!.sweepOrphans()).resources).toEqual({ seen: 3, orphans: 2, removed: 0 })
    w.clock.now = t0 + minutes(60)
    expect((await svc.reconciler!.sweepOrphans()).resources).toEqual({ seen: 3, orphans: 2, removed: 2 })
    expect([...fake.workspaceResources]).toEqual([live])
  })

  test("a stopped workspace's egress resources go an hour after its stop, also when platform-api restarted in between", async () => {
    const { svc, fake } = runnerServices()
    const org = await freshOrg()
    const parked = await running(svc, org)
    await stop(svc, org, parked)
    const unknown = Bun.randomUUIDv7()
    for (const id of [parked, unknown]) fake.workspaceResources.add(id)
    w.clock.now += minutes(61)
    // A process that never saw them: the stop is known from the database, the stray's first sight is now
    expect((await svc.reconciler!.sweepOrphans()).resources).toEqual({ seen: 2, orphans: 2, removed: 1 })
    expect([...fake.workspaceResources]).toEqual([unknown])
  })

  test('a workspace whose runner could not be made takes its egress resources along when it is deleted', async () => {
    const { svc, fake } = runnerServices()
    const org = await freshOrg()
    const live = await running(svc, org)
    fake.failAlways('create')
    const id = await insert(org)
    await settle(svc, org, id)
    expect(await row(id)).toMatchObject({ state: 'failed', provider_ref: null })
    for (const one of [live, id]) fake.workspaceResources.add(one)
    await w.t.db.withOrg(org, (tx) => setDesiredState(tx, id, 'deleted', 'api_delete'))
    await settle(svc, org, id)
    expect((await row(id)).state).toBe('deleted')
    expect([...fake.workspaceResources]).toEqual([live])
  })

  test('an orphan that goes away and comes back starts its grace again', async () => {
    const { svc, fake } = runnerServices()
    const stray = { providerRef: 'fake-flaky', workspaceId: Bun.randomUUIDv7(), runnerInstanceId: Bun.randomUUIDv7() }
    const t0 = w.clock.now
    fake.strays.set(stray.providerRef, stray)
    await svc.reconciler!.sweepOrphans()
    fake.strays.delete(stray.providerRef)
    w.clock.now = t0 + minutes(30)
    await svc.reconciler!.sweepOrphans()
    fake.strays.set(stray.providerRef, stray)
    w.clock.now = t0 + minutes(61)
    expect((await svc.reconciler!.sweepOrphans()).runners.removed).toBe(0)
    w.clock.now = t0 + minutes(121)
    expect((await svc.reconciler!.sweepOrphans()).runners.removed).toBe(1)
  })
})

describe('the database went back to an earlier moment (LST-7, docs/runbooks/restore-database.md)', () => {
  /** What the database says of a workspace now. The answer puts that back, as a restore to this moment does; what runs stays as it is. */
  async function moment(id: string): Promise<() => Promise<void>> {
    const [was] = (await w.t.admin`
      select w.state, w.desired_state, w.state_reason, w.state_changed_at, w.provider_ref, w.restart_count from workspaces w where w.id = ${id}`) as Array<Record<string, any>>
    const before = await instances(id)
    return async () => {
      const known = new Set(before.map((i) => i.id))
      for (const { id: later } of (await instances(id)).filter((i) => !known.has(i.id))) {
        await w.t.admin`delete from runner_credentials where runner_instance_id = ${later}`
        await w.t.admin`delete from runner_instances where id = ${later}`
      }
      for (const i of before) await w.t.admin`update runner_instances set stopped_at = ${i.stopped_at}, stop_reason = ${i.stop_reason}, exit_code = ${i.exit_code} where id = ${i.id}`
      await w.t.admin`
        update workspaces set state = ${was!.state}, desired_state = ${was!.desired_state}, state_reason = ${was!.state_reason}, state_changed_at = ${was!.state_changed_at},
          provider_ref = ${was!.provider_ref}, restart_count = ${was!.restart_count} where id = ${id}`
    }
  }
  const want = (org: string, id: string, state: 'running' | 'stopped') => w.t.db.withOrg(org, (tx) => setDesiredState(tx, id, state, state === 'running' ? 'api_start' : 'api_stop'))

  /** A workspace that ran at that moment, was stopped and started again after it, and whose database then went back. */
  async function startedAgainInTheLostHour(svc: RunnerServices, org: string) {
    const id = await running(svc, org)
    const goBack = await moment(id)
    await stop(svc, org, id)
    await want(org, id, 'running')
    await settle(svc, org, id)
    const lost = (await instances(id)).at(-1)!
    await goBack()
    expect(await instances(id)).toHaveLength(1)
    return { id, lost }
  }

  test('a workspace that was started again in the lost hour: the runner that nobody knows ends gently and goes before the next one is made, on the same disk', async () => {
    const { svc, fake } = runnerServices()
    const org = await freshOrg()
    const { id, lost } = await startedAgainInTheLostHour(svc, org)
    fake.writeFile(id, 'work.txt', 'of the lost hour')
    const order: string[] = []
    // a pass looks at the workspaces of the other tests too, and what it does for those is not meant
    const isOfThis = (given: unknown): boolean => (typeof given === 'string' ? given === lost.provider_ref || fake.runnersOf(id).some((r) => r.providerRef === given) : (given as { workspaceId?: string } | undefined)?.workspaceId === id)
    for (const method of ['stop', 'delete', 'create', 'wake'] as const) {
      const real = fake[method].bind(fake) as (ref: unknown, more?: unknown) => Promise<unknown>
      Object.assign(fake, { [method]: async (ref: unknown, more?: unknown) => {
        if (isOfThis(ref) || isOfThis(more)) order.push(typeof ref === 'string' && ref === lost.provider_ref ? `${method} the lost one` : method)
        return real(ref, more)
      } })
    }
    await svc.reconciler!.pass()
    await settle(svc, org, id)

    expect(order).toEqual(['stop the lost one', 'delete the lost one', 'wake'])
    const [now, ...others] = fake.runnersOf(id)
    expect(others).toEqual([])
    expect(now!.phase).toBe('running')
    expect(now!.spec.runnerInstanceId).not.toBe(lost.id)
    expect(fake.readFile(id, 'work.txt')).toBe('of the lost hour')
    expect(await row(id)).toMatchObject({ state: 'running', provider_ref: now!.providerRef })
    // once, and never as a fault of the workspace
    expect((await events(id)).filter((e) => e.includes('crash_restart'))).toHaveLength(1)
    const removed = await audit('runner.orphan_removed', id)
    expect(removed.map((r) => [r.org_id, r.actor_id, r.details])).toEqual([[org, 'runner.reconcile', { runner_instance_id: lost.id, provider: 'fake' }]])
  })

  test('a workspace at rest at that moment whose runner works since: pressing Start gives the disk to the new one', async () => {
    const { svc, fake } = runnerServices()
    const org = await freshOrg()
    const id = await running(svc, org)
    await stop(svc, org, id)
    const goBack = await moment(id)
    await want(org, id, 'running')
    await settle(svc, org, id)
    const lost = (await instances(id)).at(-1)!
    await goBack()
    expect(await row(id)).toMatchObject({ state: 'stopped' })
    // Nobody asked for it, so it goes only with the clean-up
    await svc.reconciler!.pass()
    expect(fake.runnersOf(id).map((r) => r.spec.runnerInstanceId)).toEqual([lost.id])

    await want(org, id, 'running')
    await settle(svc, org, id)
    expect((await row(id)).state).toBe('running')
    const now = fake.runnersOf(id)
    expect(now).toHaveLength(1)
    expect(now[0]!.spec.runnerInstanceId).not.toBe(lost.id)
  })

  test('one that has ended already is removed without a stop; one that does not end is removed after five minutes', async () => {
    const { svc, fake } = runnerServices()
    const org = await freshOrg()
    const ended = await startedAgainInTheLostHour(svc, org)
    fake.kill(ended.lost.provider_ref)
    const stops = fake.calls.stop
    await settle(svc, org, ended.id)
    expect((await row(ended.id)).state).toBe('running')
    expect(fake.calls.stop).toBe(stops)

    const stuck = await startedAgainInTheLostHour(svc, org)
    fake.hang('stop')
    const wakes = fake.calls.wake
    for (let i = 0; i < 4; i++) expect(await svc.reconciler!.reconcileOne(org, stuck.id)).toBe('poll')
    expect(fake.calls.stop).toBe(stops + 1 + 1)
    expect(fake.calls.wake).toBe(wakes)
    expect(fake.runners.has(stuck.lost.provider_ref)).toBe(true)
    w.clock.now += minutes(5)
    await settle(svc, org, stuck.id)
    expect((await row(stuck.id)).state).toBe('running')
    expect(fake.runnersOf(stuck.id)).toHaveLength(1)
    fake.release('stop')
  })

  test('the runners of other workspaces are left alone, and a host that refuses is asked again', async () => {
    const { svc, fake } = runnerServices()
    const org = await freshOrg()
    const other = await startedAgainInTheLostHour(svc, org)
    const { id, lost } = await startedAgainInTheLostHour(svc, org)
    fake.failNext('delete')
    await settle(svc, org, id)
    w.clock.now += minutes(1)
    await settle(svc, org, id)
    expect((await row(id)).state).toBe('running')
    expect(fake.runners.has(lost.provider_ref)).toBe(false)
    expect(fake.runners.get(other.lost.provider_ref)?.phase).toBe('running')
    expect(await audit('runner.orphan_removed', other.id)).toEqual([])
  })
})

describe('ensureRunning (step 7)', () => {
  test('wakes early on the workspace_state notification: with a 60 s poll it still answers as soon as the runner runs', async () => {
    const { svc } = runnerServices(cfg, { inProcess: true, ensurePollMs: 60_000 })
    const org = await freshOrg()
    const id = await running(svc, org)
    await stop(svc, org, id)
    const started = Date.now()
    const answer = await svc.ensureRunning(org, id, 'connect')
    const ms = Date.now() - started
    await svc.idle()
    // The start timeout is 3 s: without the notification the 60 s poll would end in `timeout`.
    expect(ms).toBeLessThan(2500)
    expect(answer.endpoint.healthUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/health/)
    expect((await row(id)).state).toBe('running')
    await svc.close()
  })
})

describe('jobs', () => {
  test('the worker runs the idle check every minute and the orphan clean-up every 10 minutes', () => {
    const { svc } = runnerServices()
    const registry = new JobRegistry()
    registerRunnerJobs(registry, { runners: svc, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) })
    expect(registry.get(IDLE_CHECK_JOB)?.schedule).toEqual({ everySeconds: 60 })
    expect(registry.get(ORPHANS_JOB)?.schedule).toEqual({ everySeconds: 600 })
    expect(registry.get('runner.reconcile_all')?.schedule).toEqual({ everySeconds: cfg.runners.reconcileIntervalSeconds })
  })
})
