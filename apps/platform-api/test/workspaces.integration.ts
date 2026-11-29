/**
 * Workspaces and their runners against PostgreSQL with the fake provider (PLT-07 M1): the API (create, list, get,
 * update, start, stop, delete, events), inputs, roles, limits, idempotency, audit, and the reconciler: transitions,
 * crash restarts, crash loops, provider errors with backoff, a stop that never returns, adoption after a crash, two
 * reconcilers on one workspace, deletion with the volume kept for the retention time, and `ensureRunning`.
 *
 * The reconciler is driven by the test (`reconcileOne` with the world's fake clock), so every transition happens at a
 * time the test chose. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { createRunnerServices, WorkspaceUnavailableError, type RunnerServices } from '../src/modules/runners/index.ts'
import { deleteWorkspaceVolume } from '../src/modules/runners/jobs.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { VOLUME_DELETE_JOB } from '../src/modules/runners/reconciler.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { addMember, createOrg, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let fake: FakeRunnerProvider
let runners: RunnerServices
let app: WorldApp
let cfg: PlatformConfig
let captured: ReturnType<typeof createCapturingLogger>
let metrics: ReturnType<typeof createHttpMetrics>

const A = () => ctx.orgA.id
let n = 0

/** Runner services over the world's database and clock, with their own fake provider and logger. */
function runnerServices(config: PlatformConfig, provider: FakeRunnerProvider, extra: { inProcess?: boolean; logger?: ReturnType<typeof createCapturingLogger> } = {}): RunnerServices {
  return createRunnerServices({
    config,
    db: w.t.db,
    logger: (extra.logger ?? captured).logger,
    metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider,
    inProcess: extra.inProcess ?? false,
  })
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'ws')
  const base = testConfig()
  // Organisation A collects many workspaces over the file: the limits test runs its own services at the defaults.
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3, volumeRetentionDays: 7, maxRunning: 1000, maxWorkspaces: 1000 } }
  captured = createCapturingLogger({ env: 'test', version: 'test' })
  metrics = createHttpMetrics()
  fake = new FakeRunnerProvider()
  runners = runnerServices(cfg, fake)
  app = w.app({ config: { runners: cfg.runners }, deps: { runners } })
})
afterAll(async () => {
  fake?.close()
  await w?.close()
})
beforeEach(() => {
  if (!w) return
  w.clock.now += 61_000
  // A new app (and rate-limit store) per test: creates are limited to 10 an hour per member.
  app = w.app({ config: { runners: cfg.runners }, deps: { runners } })
})

/** An installation of `orgId` with `count` repositories (and `removed` removed ones); their ids. */
async function repositories(orgId: string, count = 1, removed = 0): Promise<{ ids: string[]; removedIds: string[]; names: string[] }> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(5_000_000 + k)}, ${`acct-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const ids: string[] = []
  const removedIds: string[] = []
  const names: string[] = []
  for (let i = 0; i < count + removed; i++) {
    const id = Bun.randomUUIDv7()
    const fullName = `acct-${k}/repo-${i}`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at, removed_at)
      values (${id}, ${orgId}, ${inst}, 'github', ${String(6_000_000 + k * 100 + i)}, ${fullName}, 'main', true, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now}, ${i >= count ? now : null})`
    if (i >= count) removedIds.push(id)
    else {
      ids.push(id)
      names.push(fullName)
    }
  }
  return { ids, removedIds, names }
}

const wsPath = (orgId: string, id?: string, tail = '') => `/api/v1/orgs/${orgId}/workspaces${id ? `/${id}` : ''}${tail}`

async function create(who: Person, orgId: string, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<Answer> {
  return app.call(who, 'POST', wsPath(orgId), body, headers)
}

/** A new workspace of A owned by `who` through the API (201). */
async function newWorkspace(who: Person = ctx.members.A.owner, orgId = A(), body: Record<string, unknown> = {}): Promise<{ id: string; name: string; body: Answer['body'] }> {
  const repos = await repositories(orgId)
  const name = `ws-${++n}`
  const res = await create(who, orgId, { name, repositoryIds: repos.ids, ...body })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return { id: res.body.workspace.id, name, body: res.body }
}

async function row(id: string): Promise<Record<string, any>> {
  const [r] = (await w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>
  return r!
}

async function events(id: string): Promise<Array<{ from_state: string | null; to_state: string | null; reason: string | null }>> {
  return (await w.t.admin`select from_state, to_state, reason from workspace_events where workspace_id = ${id} order by at, id`) as Array<{ from_state: string | null; to_state: string | null; reason: string | null }>
}

async function instances(id: string): Promise<Array<Record<string, any>>> {
  return (await w.t.admin`select * from runner_instances where workspace_id = ${id} order by created_at, id`) as Array<Record<string, any>>
}

async function auditOf(orgId: string, action: string, targetId?: string): Promise<Array<Record<string, any>>> {
  return (await w.t.admin`
    select * from audit_events where org_id = ${orgId} and action = ${action} and (${targetId ?? null}::text is null or target_id = ${targetId ?? null}) order by occurred_at, id`) as Array<Record<string, any>>
}

/** Reconcile until the workspace settles (or 20 steps), advancing the clock a second between waits. */
async function settle(id: string, orgId = A(), services = runners): Promise<string> {
  let result = ''
  for (let i = 0; i < 20; i++) {
    result = await services.reconciler!.reconcileOne(orgId, id)
    if (result === 'settled' || result === 'gone') return result
    w.clock.now += 1000
  }
  return result
}

async function grant(workspaceId: string, orgId: string, who: Person, role: 'editor' | 'viewer') {
  await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by) values (${workspaceId}, ${orgId}, ${who.userId}, ${role}, ${who.userId})`
}

describe('creating a workspace', () => {
  test('answers 201 pending; the reconciler takes it pending → provisioning → starting → running with one event per transition', async () => {
    const repos = await repositories(A(), 2)
    const res = await create(ctx.members.A.editor, A(), { name: '  My workspace  ', repositoryIds: repos.ids, resourceClass: 'medium', timeZone: 'Europe/Berlin' })
    expect(res.status).toBe(201)
    const ws = res.body.workspace
    expect(ws).toMatchObject({ name: 'My workspace', kind: 'interactive', state: 'pending', desiredState: 'running', resourceClass: 'medium', timeZone: 'Europe/Berlin', idleStopMinutes: 30, myAccess: 'owner' })
    expect(ws.owner.userId).toBe(ctx.members.A.editor.userId)
    expect(ws.repositories.map((r: { fullName: string }) => r.fullName)).toEqual(repos.names)
    expect((await auditOf(A(), 'workspace.created', ws.id))[0]?.details).toEqual({ kind: 'interactive', resource_class: 'medium', repositories: 2, idle_stop_minutes: 30 })

    const createsBefore = fake.calls.create
    const notified: Array<{ org_id: string; workspace_id: string; state: string }> = []
    const sub = await w.t.db.listen('workspace_state', (payload) => notified.push(JSON.parse(payload)))
    try {
      expect(await settle(ws.id)).toBe('settled')
      for (let i = 0; i < 50 && notified.filter((p) => p.workspace_id === ws.id).length < 3; i++) await Bun.sleep(20)
    } finally {
      await sub.unlisten()
    }
    // One notification per committed transition, snake_case like the other channels.
    expect(notified.filter((p) => p.workspace_id === ws.id)).toEqual(['provisioning', 'starting', 'running'].map((state) => ({ org_id: A(), workspace_id: ws.id, state })))
    expect((await row(ws.id)).state).toBe('running')
    expect(await events(ws.id)).toEqual([
      { from_state: null, to_state: 'pending', reason: 'created' },
      { from_state: 'pending', to_state: 'provisioning', reason: 'created' },
      { from_state: 'provisioning', to_state: 'starting', reason: 'provisioned' },
      { from_state: 'starting', to_state: 'running', reason: 'ready' },
    ])
    expect(fake.calls.create - createsBefore).toBe(1)
    const [inst] = await instances(ws.id)
    expect(inst?.ready_at).not.toBeNull()
    expect(inst?.provider_ref).toBe(`fake-${inst?.id}`)
    // PLT-09's protector key was created during provisioning.
    expect((await w.t.admin`select count(*)::int as n from workspace_keys where workspace_id = ${ws.id}`)[0].n).toBe(1)
    // The runner's environment carries ids and settings only.
    const spec = fake.activeRunnerOf(ws.id)!.spec
    expect(spec.env).toMatchObject({ TZ: 'Europe/Berlin', NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'test', NEXGILE_WORKSPACE_ID: ws.id, NEXGILE_RUNNER_ID: inst?.id })
    expect(JSON.stringify(spec.env)).not.toContain('My workspace')
    expect(spec.labels).toEqual({ 'nexgile.org': A(), 'nexgile.workspace': ws.id, 'nexgile.instance': inst?.id, 'nexgile.managed': '1' })
    expect(metrics.runnerStartSeconds.render()).toContain('runner_start_seconds_count 1')

    const got = await app.call(ctx.members.A.editor, 'GET', wsPath(A(), ws.id))
    expect(got.status).toBe(200)
    expect(got.body.workspace).toMatchObject({ state: 'running', stateReason: 'ready' })
  })

  test('the same Idempotency-Key and body give one workspace and the same answer; another body with that key is 409', async () => {
    const repos = await repositories(A())
    const key = `ws-key-${++n}`
    const body = { name: `idem-${n}`, repositoryIds: repos.ids }
    const first = await create(ctx.members.A.owner, A(), body, { 'idempotency-key': key })
    const second = await create(ctx.members.A.owner, A(), body, { 'idempotency-key': key })
    expect(first.status).toBe(201)
    expect(second.status).toBe(201)
    expect(second.body).toEqual(first.body)
    expect((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${A()} and name = ${body.name}`)[0].n).toBe(1)
    const other = await create(ctx.members.A.owner, A(), { ...body, name: 'another' }, { 'idempotency-key': key })
    expect(other.status).toBe(409)
  })

  test('inputs: another organisation\'s repository is 404 and creates nothing; bad fields are 400 naming them; a removed repository is 409', async () => {
    const mine = await repositories(A(), 1, 1)
    const theirs = await repositories(ctx.orgB.id)
    const before = (await w.t.admin`select count(*)::int as n from workspaces where org_id = ${A()}`)[0].n
    const foreign = await create(ctx.members.A.owner, A(), { name: 'x', repositoryIds: [mine.ids[0], theirs.ids[0]] })
    expect(foreign.status).toBe(404)
    expect(foreign.body.error.code).toBe('not_found')
    expect(foreign.text).not.toContain(theirs.ids[0])
    const unknown = await create(ctx.members.A.owner, A(), { name: 'x', repositoryIds: [Bun.randomUUIDv7()] })
    expect(unknown.status).toBe(404)

    // Every create counts toward the 10 an hour, refused or not: each bad body goes to an app of its own.
    const bad = async (body: Record<string, unknown>, path: string) => {
      const fresh = w.app({ config: { runners: cfg.runners }, deps: { runners } })
      const res = await fresh.call(ctx.members.A.owner, 'POST', wsPath(A()), { name: 'x', repositoryIds: mine.ids, ...body })
      expect([res.status, res.body.error?.code]).toEqual([400, 'validation_failed'])
      expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(path)
    }
    await bad({ repositoryIds: Array.from({ length: 6 }, () => Bun.randomUUIDv7()) }, 'body.repositoryIds')
    await bad({ repositoryIds: [] }, 'body.repositoryIds')
    await bad({ repositoryIds: [mine.ids[0], mine.ids[0]] }, 'body.repositoryIds')
    await bad({ timeZone: 'Mars/Base' }, 'body.timeZone')
    await bad({ timeZone: `Europe/${'x'.repeat(58)}` }, 'body.timeZone')
    await bad({ timeZone: '+05:00' }, 'body.timeZone')
    await bad({ idleStopMinutes: 4 }, 'body.idleStopMinutes')
    await bad({ idleStopMinutes: 241 }, 'body.idleStopMinutes')
    await bad({ resourceClass: 'huge' }, 'body.resourceClass')
    await bad({ name: '   ' }, 'body.name')
    await bad({ name: 'x'.repeat(81) }, 'body.name')
    await bad({ name: 'tab\there' }, 'body.name')

    const removed = await create(ctx.members.A.owner, A(), { name: 'x', repositoryIds: [mine.ids[0], mine.removedIds[0]] })
    expect(removed.status).toBe(409)
    expect(removed.body.error.details).toEqual({ reason: 'repository_removed', repositoryId: mine.removedIds[0] })
    expect((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${A()}`)[0].n).toBe(before)
  })

  test('an organisation viewer cannot create (403, audited); signed out is 401', async () => {
    const repos = await repositories(A())
    const res = await create(ctx.members.A.viewer, A(), { name: 'nope', repositoryIds: repos.ids })
    expect(res.status).toBe(403)
    expect((await auditOf(A(), 'authz.denied')).some((r) => r.actor_id === ctx.members.A.viewer.userId && r.details.action === 'workspace.create')).toBe(true)
    const out = await app.call(null, 'POST', wsPath(A()), { name: 'nope', repositoryIds: repos.ids })
    expect(out.status).toBe(401)
  })
})

describe('roles on a workspace', () => {
  test('a workspace viewer may start but not stop, update or delete; an editor may stop; a member not added gets 403; an admin manages', async () => {
    const ws = await newWorkspace()
    await settle(ws.id)
    await grant(ws.id, A(), ctx.members.A.viewer, 'viewer')
    await grant(ws.id, A(), ctx.members.A.editor, 'editor')
    const viewer = ctx.members.A.viewer
    expect((await app.call(viewer, 'GET', wsPath(A(), ws.id))).body.workspace.myAccess).toBe('viewer')
    expect((await app.call(viewer, 'POST', wsPath(A(), ws.id, '/stop'))).status).toBe(403)
    expect((await app.call(viewer, 'PATCH', wsPath(A(), ws.id), { name: 'renamed' })).status).toBe(403)
    expect((await app.call(viewer, 'DELETE', wsPath(A(), ws.id), { confirmName: ws.name })).status).toBe(403)
    expect((await app.call(viewer, 'POST', wsPath(A(), ws.id, '/start'))).status).toBe(200)
    expect((await auditOf(A(), 'authz.denied')).filter((r) => r.actor_id === viewer.userId && r.details.action === 'workspace.manage').length).toBeGreaterThanOrEqual(3)
    expect((await row(ws.id)).name).toBe(ws.name)

    const editor = ctx.members.A.editor
    expect((await app.call(editor, 'PATCH', wsPath(A(), ws.id), { name: 'renamed' })).status).toBe(403)
    const stopped = await app.call(editor, 'POST', wsPath(A(), ws.id, '/stop'))
    expect(stopped.status).toBe(200)
    expect(stopped.body.workspace.desiredState).toBe('stopped')

    // A member who was not added: 403 on the workspace's own routes, and it is not in their list.
    const outsider = await w.signIn(uniqueEmail('outsider'))
    await addMember(w, A(), outsider, 'editor')
    for (const [method, tail, body] of [['GET', ''], ['POST', '/start'], ['POST', '/stop'], ['GET', '/events'], ['PATCH', '', { name: 'x' }], ['DELETE', '', { confirmName: ws.name }]] as const) {
      expect([method, tail, (await app.call(outsider, method, wsPath(A(), ws.id, tail), body)).status]).toEqual([method, tail, 403])
    }
    expect((await app.call(outsider, 'GET', wsPath(A()))).body.items.map((i: { id: string }) => i.id)).not.toContain(ws.id)

    // An organisation admin who was not added sees it as `manage` and may update, stop and delete it.
    const admin = ctx.members.A.admin
    const asAdmin = await app.call(admin, 'GET', wsPath(A(), ws.id))
    expect(asAdmin.body.workspace.myAccess).toBe('manage')
    expect((await app.call(admin, 'GET', wsPath(A()))).body.items.find((i: { id: string }) => i.id === ws.id)?.myAccess).toBe('manage')
    const patched = await app.call(admin, 'PATCH', wsPath(A(), ws.id), { idleStopMinutes: 60, resourceClass: 'large', timeZone: 'Asia/Kolkata' })
    expect(patched.status).toBe(200)
    expect(patched.body.workspace).toMatchObject({ idleStopMinutes: 60, resourceClass: 'large', timeZone: 'Asia/Kolkata', myAccess: 'manage' })
    expect((await auditOf(A(), 'workspace.updated', ws.id)).at(-1)?.details).toEqual({ fields: ['resource_class', 'idle_stop_minutes', 'time_zone'], resource_class: 'large', idle_stop_minutes: 60 })
    expect((await app.call(admin, 'PATCH', wsPath(A(), ws.id), { idleStopMinutes: 4 })).status).toBe(400)
    expect((await app.call(admin, 'PATCH', wsPath(A(), ws.id), {})).status).toBe(400)
  })

  test('the list: owners and admins see every workspace, others their own; specs_agent is for owners and admins only', async () => {
    const mine = await newWorkspace(ctx.members.A.editor)
    const other = await newWorkspace(ctx.members.A.owner)
    const editorList = await app.call(ctx.members.A.editor, 'GET', wsPath(A(), undefined, '?limit=100'))
    expect(editorList.status).toBe(200)
    const editorIds = editorList.body.items.map((i: { id: string }) => i.id)
    expect(editorIds).toContain(mine.id)
    expect(editorIds).not.toContain(other.id)
    const ownerIds = (await app.call(ctx.members.A.owner, 'GET', wsPath(A(), undefined, '?limit=100'))).body.items.map((i: { id: string }) => i.id)
    expect(ownerIds).toEqual(expect.arrayContaining([mine.id, other.id]))
    expect((await app.call(ctx.members.A.editor, 'GET', wsPath(A(), undefined, '?kind=specs_agent'))).status).toBe(403)
    expect((await app.call(ctx.members.A.admin, 'GET', wsPath(A(), undefined, '?kind=specs_agent'))).status).toBe(200)

    // Pages: newest first, no duplicates, every workspace once.
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: Answer = await app.call(ctx.members.A.owner, 'GET', wsPath(A(), undefined, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`))
      seen.push(...page.body.items.map((i: { id: string }) => i.id))
      cursor = page.body.nextCursor
    } while (cursor)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toEqual(expect.arrayContaining(ownerIds))
    expect((await app.call(ctx.members.A.owner, 'GET', wsPath(A(), undefined, '?cursor=bogus'))).status).toBe(400)
  })
})

describe('stop, start and crashes', () => {
  test('stop keeps the volume; start runs a new runner instance on it', async () => {
    const ws = await newWorkspace()
    await settle(ws.id)
    fake.writeFile(ws.id, '/data/workspace/manual.txt', 'hi')
    const firstRef = (await row(ws.id)).provider_ref
    const stop = await app.call(ctx.members.A.owner, 'POST', wsPath(A(), ws.id, '/stop'))
    expect(stop.status).toBe(200)
    expect((await auditOf(A(), 'workspace.stopped', ws.id))[0]?.details).toEqual({ reason: 'api_stop', from_state: 'running' })
    expect(await settle(ws.id)).toBe('settled')
    expect((await row(ws.id)).state).toBe('stopped')
    expect(fake.volumes.has(`fake-ws-${ws.id}`)).toBe(true)

    const start = await app.call(ctx.members.A.owner, 'POST', wsPath(A(), ws.id, '/start'))
    expect(start.status).toBe(200)
    expect((await auditOf(A(), 'workspace.started', ws.id))[0]?.details).toEqual({ reason: 'api_start', from_state: 'stopped' })
    await settle(ws.id)
    const r = await row(ws.id)
    expect(r.state).toBe('running')
    expect(r.provider_ref).not.toBe(firstRef)
    const all = await instances(ws.id)
    expect(all).toHaveLength(2)
    expect(all[0]?.stopped_at).not.toBeNull()
    expect(all[0]?.stop_reason).toBe('api_stop')
    expect(all[1]?.stopped_at).toBeNull()
    expect(fake.readFile(ws.id, '/data/workspace/manual.txt')).toBe('hi')
    expect((await events(ws.id)).slice(-4).map((e) => `${e.from_state}>${e.to_state}:${e.reason}`)).toEqual(['running>stopping:api_stop', 'stopping>stopped:api_stop', 'stopped>starting:api_start', 'starting>running:ready'])
    expect(metrics.runnerWakeSeconds.render()).toMatch(/runner_wake_seconds_count [1-9]/)
  })

  test('a crash restarts as a new instance; four crashes in 10 minutes end failed with crash_loop; Start brings it back', async () => {
    const ws = await newWorkspace()
    await settle(ws.id)
    for (let i = 1; i <= 3; i++) {
      fake.kill((await row(ws.id)).provider_ref)
      w.clock.now += 60_000
      await settle(ws.id)
      expect([i, (await row(ws.id)).state, (await row(ws.id)).restart_count]).toEqual([i, 'running', i])
    }
    fake.kill((await row(ws.id)).provider_ref)
    w.clock.now += 60_000
    await settle(ws.id)
    const failed = await row(ws.id)
    expect([failed.state, failed.state_reason, failed.desired_state]).toEqual(['failed', 'crash_loop', 'stopped'])
    expect((await events(ws.id)).filter((e) => e.reason === 'crash_restart')).toHaveLength(3)
    expect((await auditOf(A(), 'runner.failed', ws.id))[0]?.details).toMatchObject({ reason: 'crash_loop', restarts: 3 })
    expect(fake.activeRunnerOf(ws.id)).toBeUndefined()
    // A connection does not wake a failed workspace; the owner's Start does, with the restart count reset.
    await expect(runners.ensureRunning(A(), ws.id, 'connect')).rejects.toMatchObject({ code: 'workspace_unavailable', reason: 'failed' })
    expect((await app.call(ctx.members.A.owner, 'POST', wsPath(A(), ws.id, '/start'))).status).toBe(200)
    expect((await row(ws.id)).restart_count).toBe(0)
    await settle(ws.id)
    expect((await row(ws.id)).state).toBe('running')
    const evs = await app.call(ctx.members.A.owner, 'GET', wsPath(A(), ws.id, '/events?limit=100'))
    expect(evs.status).toBe(200)
    expect(evs.body.items.filter((e: { reason: string }) => e.reason === 'crash_restart')).toHaveLength(3)
    expect(evs.body.items[0]).toMatchObject({ fromState: 'starting', toState: 'running', reason: 'ready', actorType: 'system', actorId: 'runner.reconcile' })
  })

  test('a provider whose create throws twice then succeeds reaches running with two runner_provider_error lines', async () => {
    const ws = await newWorkspace()
    const lines = () => captured.entries().filter((e) => e.event === 'runner_provider_error' && e.workspace_id === ws.id)
    // A longer start timeout for this one: the 3 s of the suite would end it failed within the first backoff.
    const patient = runnerServices({ ...cfg, runners: { ...cfg.runners, startTimeoutSeconds: 120 } }, fake)
    fake.failNext('create', 2)
    expect(await patient.reconciler!.reconcileOne(A(), ws.id)).toBe('backoff')
    expect((await row(ws.id)).provider_errors).toBe(1)
    expect(new Date((await row(ws.id)).retry_at).getTime() - w.clock.now).toBe(15_000)
    // Within the backoff nothing is called.
    const creates = fake.calls.create
    expect(await patient.reconciler!.reconcileOne(A(), ws.id)).toBe('backoff')
    expect(fake.calls.create).toBe(creates)
    w.clock.now += 15_000
    expect(await patient.reconciler!.reconcileOne(A(), ws.id)).toBe('backoff')
    expect(fake.calls.create).toBe(creates + 1)
    expect(new Date((await row(ws.id)).retry_at).getTime() - w.clock.now).toBe(30_000)
    w.clock.now += 30_000
    expect(await settle(ws.id, A(), patient)).toBe('settled')
    expect((await row(ws.id)).state).toBe('running')
    expect(lines()).toHaveLength(2)
    expect(lines()[0]).toMatchObject({ method: 'create', errors: 1 })
    expect(metrics.runnerProviderErrors.get({ method: 'create' })).toBeGreaterThanOrEqual(2)
  })

  test('a create that always throws ends failed with provider_error after the start timeout, and ensureRunning rejects', async () => {
    const ws = await newWorkspace()
    fake.failAlways('create')
    try {
      expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('backoff')
      w.clock.now += 3_000
      expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('settled')
    } finally {
      fake.heal('create')
    }
    const r = await row(ws.id)
    expect([r.state, r.state_reason]).toEqual(['failed', 'provider_error'])
    await expect(runners.ensureRunning(A(), ws.id, 'connect')).rejects.toBeInstanceOf(WorkspaceUnavailableError)
    expect(metrics.runnerFailures.get({ reason: 'provider_error' })).toBeGreaterThanOrEqual(1)
  })

  test('a runner that never becomes healthy ends failed with start_timeout', async () => {
    const ws = await newWorkspace()
    fake.unhealthyNext()
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('poll')
    const ref = (await row(ws.id)).provider_ref
    expect([(await row(ws.id)).state, fake.runners.get(ref)?.phase]).toEqual(['starting', 'running'])
    w.clock.now += 3_000
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('settled')
    expect((await row(ws.id)).state_reason).toBe('start_timeout')
    expect(fake.runners.has(ref)).toBe(false)
  })

  test('a stop that never returns is forced with delete after 5 minutes; the volume stays', async () => {
    const ws = await newWorkspace()
    await settle(ws.id)
    const ref = (await row(ws.id)).provider_ref
    fake.hang('stop')
    try {
      await app.call(ctx.members.A.owner, 'POST', wsPath(A(), ws.id, '/stop'))
      expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('poll')
      expect((await row(ws.id)).state).toBe('stopping')
      w.clock.now += 4 * 60_000
      expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('poll')
      // One stop call only: the reconciler does not stop again while its stop is still running.
      expect(fake.calls.stop).toBeGreaterThanOrEqual(1)
      const stops = fake.calls.stop
      w.clock.now += 61_000
      expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('settled')
      expect(fake.calls.stop).toBe(stops)
    } finally {
      fake.release('stop')
    }
    const r = await row(ws.id)
    expect([r.state, r.provider_ref]).toEqual(['stopped', null])
    expect(fake.runners.has(ref)).toBe(false)
    expect(fake.volumes.has(`fake-ws-${ws.id}`)).toBe(true)
    expect(captured.entries().some((e) => e.event === 'runner_stop_forced' && e.workspace_id === ws.id)).toBe(true)
    // It wakes again on the same volume (a fresh create, as the old runner is gone).
    await app.call(ctx.members.A.owner, 'POST', wsPath(A(), ws.id, '/start'))
    await settle(ws.id)
    expect((await row(ws.id)).state).toBe('running')
  })
})

describe('the reconciler across processes and crashes', () => {
  test('two reconcilers on the same workspaces never call create twice for one', async () => {
    const slow = new FakeRunnerProvider({ delayMs: 15 })
    const one = runnerServices(cfg, slow)
    const two = runnerServices(cfg, slow)
    const ids: string[] = []
    for (let i = 0; i < 3; i++) ids.push((await newWorkspace()).id)
    try {
      const drive = async (s: RunnerServices) => {
        for (let round = 0; round < 15; round++) await Promise.all(ids.map((id) => s.reconciler!.reconcileOne(A(), id)))
      }
      await Promise.all([drive(one), drive(two)])
      for (const id of ids) {
        await settle(id, A(), one)
        expect((await row(id)).state).toBe('running')
        expect(slow.runnersOf(id)).toHaveLength(1)
        expect(await instances(id)).toHaveLength(1)
      }
      expect(slow.calls.create).toBe(3)
    } finally {
      slow.close()
    }
  })

  test('after a crash between create and saving the ref, the runner is adopted: one runner, one create', async () => {
    const ws = await newWorkspace()
    // Up to starting with its instance row committed, as the crashed process left it.
    await runners.reconciler!.reconcileOne(A(), ws.id)
    await w.t.admin`update workspaces set state = 'starting', provider_ref = null where id = ${ws.id}`
    await w.t.admin`update runner_instances set provider_ref = null, started_at = null, ready_at = null, stopped_at = null where workspace_id = ${ws.id}`
    const [inst] = await instances(ws.id)
    const leftover = fake.activeRunnerOf(ws.id)
    expect(leftover?.spec.runnerInstanceId).toBe(inst?.id)
    const creates = fake.calls.create
    await settle(ws.id)
    expect((await row(ws.id)).state).toBe('running')
    expect(fake.calls.create).toBe(creates)
    expect(fake.runnersOf(ws.id)).toHaveLength(1)
    expect(captured.entries().some((e) => e.event === 'runner_adopted' && e.workspace_id === ws.id)).toBe(true)
  })

  test('one pass reconciles every workspace that needs it and leaves stopped ones alone', async () => {
    const a = await newWorkspace()
    const b = await newWorkspace()
    const result = await runners.reconciler!.pass()
    expect(result.workspaces).toBeGreaterThanOrEqual(2)
    for (const id of [a.id, b.id]) {
      for (let i = 0; i < 5 && (await row(id)).state !== 'running'; i++) {
        w.clock.now += 1000
        await runners.reconciler!.pass()
      }
      expect((await row(id)).state).toBe('running')
    }
    expect(metrics.runnersRunning.get({ resource_class: 'small' })).toBeGreaterThanOrEqual(2)
  })
})

describe('limits', () => {
  test('the 21st workspace is 402 quota_exceeded; a 4th concurrent start is 402 until one stops', async () => {
    const base = testConfig()
    expect([base.runners.maxRunning, base.runners.maxWorkspaces]).toEqual([3, 20])
    const limited = { ...cfg, runners: { ...cfg.runners, maxRunning: base.runners.maxRunning, maxWorkspaces: base.runners.maxWorkspaces } }
    const runners = runnerServices(limited, fake)
    const app = w.app({ config: { runners: limited.runners }, deps: { runners } })
    const create = (who: Person, orgId: string, body: Record<string, unknown>) => app.call(who, 'POST', wsPath(orgId), body)
    const owner = await w.signIn(uniqueEmail('limits'))
    const org = await createOrg(w, owner, 'Limits', `limits-${Date.now().toString(36)}`)
    const repos = await repositories(org.id)
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const res = await create(owner, org.id, { name: `run-${i}`, repositoryIds: repos.ids })
      expect(res.status).toBe(201)
      ids.push(res.body.workspace.id)
    }
    // A 4th create would start a 4th runner.
    const fourth = await create(owner, org.id, { name: 'run-3', repositoryIds: repos.ids })
    expect(fourth.status).toBe(402)
    expect(fourth.body.error).toMatchObject({ code: 'quota_exceeded', details: { limit: 'workspaces.running.max', max: 3 } })
    // Stopped workspaces up to the count limit (rows, as earlier creates and stops would leave them).
    for (let i = 0; i < 16; i++) {
      await w.t.admin`
        insert into workspaces (id, org_id, name, owner_user_id, desired_state, state, provider)
        values (${Bun.randomUUIDv7()}, ${org.id}, ${`stopped-${i}`}, ${owner.userId}, 'stopped', 'stopped', 'fake')`
    }
    const stoppedId = Bun.randomUUIDv7()
    await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, desired_state, state, provider) values (${stoppedId}, ${org.id}, 'stopped-x', ${owner.userId}, 'stopped', 'stopped', 'fake')`
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${stoppedId}, ${org.id}, ${owner.userId}, 'owner')`
    const startFourth = await app.call(owner, 'POST', wsPath(org.id, stoppedId, '/start'))
    expect(startFourth.status).toBe(402)
    expect(startFourth.body.error.details.limit).toBe('workspaces.running.max')
    expect((await row(stoppedId)).desired_state).toBe('stopped')
    await expect(runners.ensureRunning(org.id, stoppedId, 'connect')).rejects.toMatchObject({ reason: 'quota' })
    // One stops: the start goes through.
    expect((await app.call(owner, 'POST', wsPath(org.id, ids[0], '/stop'))).status).toBe(200)
    expect((await app.call(owner, 'POST', wsPath(org.id, stoppedId, '/start'))).status).toBe(200)
    // 20 workspaces now: the 21st is refused whatever runs.
    expect((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${org.id}`)[0].n).toBe(20)
    expect((await app.call(owner, 'POST', wsPath(org.id, ids[1], '/stop'))).status).toBe(200)
    const twentyFirst = await create(owner, org.id, { name: 'too-many', repositoryIds: repos.ids })
    expect(twentyFirst.status).toBe(402)
    expect(twentyFirst.body.error.details).toEqual({ limit: 'workspaces.max', max: 20 })
  })

  test('creates: 10 an hour per member, refused ones included (429 with Retry-After); another member is not affected', async () => {
    const repos = await repositories(A())
    for (let i = 0; i < 10; i++) {
      const res = await create(ctx.members.A.admin, A(), { name: 'x', repositoryIds: repos.ids, idleStopMinutes: 1 })
      expect([i, res.status]).toEqual([i, 400])
    }
    const over = await create(ctx.members.A.admin, A(), { name: 'x', repositoryIds: repos.ids })
    expect(over.status).toBe(429)
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await create(ctx.members.A.owner, A(), { name: 'x', repositoryIds: repos.ids, idleStopMinutes: 1 })).status).toBe(400)
  })

  test('starts and stops: 30 an hour per workspace (429 with Retry-After)', async () => {
    const ws = await newWorkspace()
    for (let i = 0; i < 30; i++) {
      const res = await app.call(ctx.members.A.owner, 'POST', wsPath(A(), ws.id, i % 2 === 0 ? '/stop' : '/start'))
      expect([i, res.status]).toEqual([i, 200])
    }
    const over = await app.call(ctx.members.A.owner, 'POST', wsPath(A(), ws.id, '/stop'))
    expect(over.status).toBe(429)
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

describe('deleting', () => {
  test('a wrong confirmName is 400 and nothing changes; delete removes the runner at once and the volume after the retention time', async () => {
    const ws = await newWorkspace()
    await settle(ws.id)
    const ref = (await row(ws.id)).provider_ref
    const wrong = await app.call(ctx.members.A.owner, 'DELETE', wsPath(A(), ws.id), { confirmName: `${ws.name}x` })
    expect([wrong.status, wrong.body.error.code]).toEqual([400, 'confirm_mismatch'])
    expect((await row(ws.id)).desired_state).toBe('running')

    const del = await app.call(ctx.members.A.owner, 'DELETE', wsPath(A(), ws.id), { confirmName: ws.name })
    expect(del.status).toBe(202)
    expect(del.body.workspace.desiredState).toBe('deleted')
    expect((await auditOf(A(), 'workspace.deleted', ws.id))[0]?.details).toEqual({ from_state: 'running', volume_retention_days: 7 })
    expect(await settle(ws.id)).toBe('settled')
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('gone')
    const r = await row(ws.id)
    expect([r.state, r.deleted_at !== null]).toEqual(['deleted', true])
    expect(fake.runners.has(ref)).toBe(false)
    expect(fake.volumes.has(`fake-ws-${ws.id}`)).toBe(true)
    expect((await app.call(ctx.members.A.owner, 'GET', wsPath(A(), ws.id))).status).toBe(404)
    expect((await app.call(ctx.members.A.owner, 'GET', wsPath(A()))).body.items.map((i: { id: string }) => i.id)).not.toContain(ws.id)

    const [job] = (await w.t.admin`select run_at, payload from jobs where kind = ${VOLUME_DELETE_JOB} and payload->>'workspace_id' = ${ws.id}`) as Array<{ run_at: Date; payload: Record<string, unknown> }>
    expect(new Date(job!.run_at).getTime() - new Date(r.deleted_at).getTime()).toBe(7 * 86_400_000)
    expect(await deleteWorkspaceVolume({ runners, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, A(), ws.id, { db: w.t.db, log: captured.logger })).toBe('deleted')
    expect(fake.volumes.has(`fake-ws-${ws.id}`)).toBe(false)
    expect((await w.t.admin`select count(*)::int as n from workspace_keys where workspace_id = ${ws.id}`)[0].n).toBe(0)
    expect((await auditOf(A(), 'workspace.volume_deleted', ws.id))[0]?.details).toEqual({ stored_values_deleted: 0, protector_versions_deleted: 1 })
    // Every step of the deletion is in the workspace's events.
    expect((await events(ws.id)).slice(-2).map((e) => `${e.from_state}>${e.to_state}:${e.reason}`)).toEqual(['running>deleting:api_delete', 'deleting>deleted:api_delete'])
  })
})

describe('ensureRunning', () => {
  test('wakes a stopped workspace (reason connect) and answers its endpoint once it runs', async () => {
    const driven = runnerServices(cfg, fake, { inProcess: true })
    const ws = await newWorkspace()
    await settle(ws.id)
    await app.call(ctx.members.A.owner, 'POST', wsPath(A(), ws.id, '/stop'))
    await settle(ws.id)
    const answer = await driven.ensureRunning(A(), ws.id, 'connect')
    await driven.idle()
    expect(answer.endpoint.healthUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/health\?ref=/)
    const r = await row(ws.id)
    expect(r.state).toBe('running')
    expect(answer.runnerInstanceId).toBe((await instances(ws.id)).at(-1)?.id)
    expect((await events(ws.id)).some((e) => e.to_state === 'starting' && e.reason === 'connect')).toBe(true)
    await expect(driven.ensureRunning(A(), Bun.randomUUIDv7(), 'connect')).rejects.toMatchObject({ reason: 'not_found' })
  })
})
