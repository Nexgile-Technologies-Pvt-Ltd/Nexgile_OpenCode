/**
 * Workspaces and their runners against PostgreSQL with the fake provider (PLT-07 M1): the API (create, list, get,
 * update, start, stop, delete, events), inputs, roles, limits, idempotency, audit, and the reconciler: transitions,
 * crash restarts, crash loops, provider errors with backoff, a stop that never returns, adoption after a crash, two
 * reconcilers on one workspace, deletion with the volume kept for the retention time, and `ensureRunning`.
 * M3: the access list (D11) through the routes and `authorize()`'s `workspace` resolver, the `workspace_access`
 * notifications, members who leave, transfers, the hooks of PLT-04 and PLT-05, and project agent workspaces.
 *
 * The reconciler is driven by the test (`reconcileOne` with the world's fake clock), so every transition happens at a
 * time the test chose. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { asReader, createDb, type Db } from '@nexgile/db'
import { createAuditSink } from '../src/audit/sink.ts'
import { decide } from '../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { startHandover } from '../src/handover/index.ts'
import type { Principal } from '../src/http/context.ts'
import { runRepositoriesRemovedHooks } from '../src/modules/git/hooks.ts'
import { orgDeletedHooks } from '../src/modules/orgs/hooks.ts'
import { placeFor, WORKSPACE_ACCESS_CHANNEL } from '../src/modules/runners/access.ts'
import { registerRunnerHooks } from '../src/modules/runners/hooks.ts'
import { createRunnerServices, WorkspaceUnavailableError, type RunnerServices } from '../src/modules/runners/index.ts'
import { WORKSPACE_CREATES_PER_ORG_HOUR } from '../src/modules/runners/create.ts'
import { deleteWorkspaceVolume } from '../src/modules/runners/jobs.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { VOLUME_DELETE_JOB } from '../src/modules/runners/reconciler.ts'
import { workspaceRecord } from '../src/modules/runners/control.ts'
import { getWorkspace } from '../src/modules/runners/store.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { guestRows } from './helpers/guests.ts'
import { ownAnswer } from './helpers/own-rows.ts'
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
function runnerServices(config: PlatformConfig, provider: FakeRunnerProvider, extra: { inProcess?: boolean; logger?: ReturnType<typeof createCapturingLogger>; db?: Db } = {}): RunnerServices {
  return createRunnerServices({
    config,
    db: extra.db ?? w.t.db,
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
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3, volumeRetentionDays: 7, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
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
      values (${id}, ${orgId}, ${inst}, 'github', ${String(6_000_000 + k * 1000 + i)}, ${fullName}, 'main', true, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now}, ${i >= count ? now : null})`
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

/** How many first starts the metric has counted so far: every test of this file adds to the same one. */
const starts = () => Number(/^runner_start_seconds_count (\d+)$/m.exec(metrics.runnerStartSeconds.render())?.[1] ?? 0)

describe('creating a workspace', () => {
  test('Cowork reserves once per member, stays private across renames and provisions on demand', async () => {
    const { owner, editor, viewer } = ctx.members.A
    const body = { name: 'Personal Workspace', personal: true, repositoryIds: [] }
    const [first, second] = await Promise.all([create(owner, A(), body), create(owner, A(), body)])
    expect(first.status).toBe(201)
    expect(second.status).toBe(201)
    const { id } = first.body.workspace
    expect(second.body.workspace).toMatchObject({ id, state: 'stopped', desiredState: 'stopped', repositories: [], cowork: { canRun: true } })
    expect(await instances(id)).toHaveLength(0)
    expect(await auditOf(A(), 'workspace.created', id)).toHaveLength(1)
    expect((await app.call(owner, 'PATCH', wsPath(A(), id), { name: 'Renamed' })).status).toBe(200)
    expect((await create(owner, A(), body)).body.workspace).toMatchObject({ id, name: 'Renamed' })
    expect((await create(viewer, A(), body)).status).toBe(403)
    expect((await app.call(owner, 'PUT', wsPath(A(), id, '/access/' + editor.userId), { role: 'editor' })).status).toBe(403)
    const other = await create(editor, A(), body)
    expect(other.status).toBe(201)
    expect(other.body.workspace.id).not.toBe(id)
    expect((await app.call(owner, 'POST', wsPath(A(), id, '/start'))).status).toBe(200)
    await settle(id)
    expect((await row(id)).state).toBe('running')
    expect(await instances(id)).toHaveLength(1)
    expect((await w.t.admin`select count(*)::int as n from workspace_keys where workspace_id = ${id}`)[0].n).toBe(1)
    await app.call(owner, 'POST', wsPath(A(), id, '/stop'))
    await settle(id)
  })

  test('answers 201 pending; the reconciler takes it pending → provisioning → starting → running with one event per transition', async () => {
    const repos = await repositories(A(), 2)
    const res = await create(ctx.members.A.editor, A(), { name: '  My workspace  ', repositoryIds: repos.ids, resourceClass: 'medium', timeZone: 'Europe/Berlin' })
    expect(res.status).toBe(201)
    const ws = res.body.workspace
    expect(ws).toMatchObject({ name: 'My workspace', kind: 'interactive', state: 'pending', desiredState: 'running', resourceClass: 'medium', timeZone: 'Europe/Berlin', idleStopMinutes: 30, myAccess: 'owner' })
    expect(ws.owner.userId).toBe(ctx.members.A.editor.userId)
    expect(ws.repositories.map((r: { fullName: string }) => r.fullName)).toEqual(repos.names)
    expect((await auditOf(A(), 'workspace.created', ws.id))[0]?.details).toEqual({ kind: 'interactive', resource_class: 'medium', repositories: 2, idle_stop_minutes: 30 })

    const startsBefore = starts()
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
    expect(starts() - startsBefore).toBe(1)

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
    // Each new runner is told which ones ended, newest first, so it takes their volume lease over instead of waiting for it
    const ids = (await instances(ws.id)).map((inst) => inst.id as string)
    expect(ids).toHaveLength(4)
    expect(fake.activeRunnerOf(ws.id)?.spec.env.NEXGILE_RUNNER_ENDED_IDS).toBe([ids[2], ids[1], ids[0]].join(','))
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
    // Minutes after the crashes, one more is again the first of three, not the end
    fake.kill((await row(ws.id)).provider_ref)
    w.clock.now += 60_000
    await settle(ws.id)
    expect([(await row(ws.id)).state, (await row(ws.id)).restart_count]).toEqual(['running', 1])
  })

  test("a crash restart may take the crashed runner's volume lease (90 s) on top of the start timeout; then it ends start_timeout", async () => {
    const ws = await newWorkspace()
    await settle(ws.id)
    // the replacement does not become healthy: it waits for the lease the killed runner left on the volume
    fake.unhealthyNext()
    fake.kill((await row(ws.id)).provider_ref)
    w.clock.now += 1_000
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('poll')
    expect([(await row(ws.id)).state, (await row(ws.id)).state_reason]).toEqual(['starting', 'crash_restart'])
    // the suite's start timeout (3 s) is not the end of a crash restart
    w.clock.now += 3_000 + 60_000
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('poll')
    expect((await row(ws.id)).state).toBe('starting')
    // past the start timeout plus the lease's 90 s it is
    w.clock.now += 30_000
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('settled')
    expect([(await row(ws.id)).state, (await row(ws.id)).state_reason]).toEqual(['failed', 'start_timeout'])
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

  test('a runner that found the platform away while it started (exit 75) is replaced at once, three times; one that ended for another reason waits for the limit', async () => {
    const ws = await newWorkspace()
    fake.unhealthyNext(4)
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('poll')
    for (let i = 1; i <= 3; i++) {
      fake.kill((await row(ws.id)).provider_ref, 75)
      w.clock.now += 1_000
      expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('poll')
      expect([(await row(ws.id)).state, (await row(ws.id)).state_reason, (await row(ws.id)).restart_count]).toEqual(['starting', 'crash_restart', i])
      const all = await instances(ws.id)
      expect([all.length, all.filter((one) => one.stopped_at === null).length]).toEqual([i + 1, 1])
    }
    fake.kill((await row(ws.id)).provider_ref, 75)
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('settled')
    expect([(await row(ws.id)).state, (await row(ws.id)).state_reason]).toEqual(['failed', 'crash_loop'])

    const other = await newWorkspace()
    fake.unhealthyNext()
    expect(await runners.reconciler!.reconcileOne(A(), other.id)).toBe('poll')
    fake.kill((await row(other.id)).provider_ref, 78)
    w.clock.now += 1_000
    expect(await runners.reconciler!.reconcileOne(A(), other.id)).toBe('poll')
    expect((await instances(other.id)).length).toBe(1)
  })

  test('a runner that is killed while it starts is replaced at once: who wrote from outside waits for it, and nobody presses Start', async () => {
    const ws = await newWorkspace()
    fake.unhealthyNext()
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('poll')
    fake.kill((await row(ws.id)).provider_ref, 137)
    w.clock.now += 1_000
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('settled')
    expect([(await row(ws.id)).state, (await row(ws.id)).restart_count, (await instances(ws.id)).length]).toEqual(['running', 1, 2])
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

  test('while a runner is being made, what only names the workspace does not wait for it; a second change of it does', async () => {
    const ws = await newWorkspace()
    const before = fake.calls.create
    fake.hang('create')
    let made: Promise<unknown> | null = null
    try {
      made = runners.reconciler!.reconcileOne(A(), ws.id)
      const start = Date.now()
      while (fake.calls.create === before && Date.now() - start < 5_000) await Bun.sleep(10)
      expect(fake.calls.create).toBe(before + 1)
      // the lock of a foreign key: the first answer of a project's agent writes which workspace it runs in
      expect(await w.t.admin`select id from workspaces where id = ${ws.id} for key share nowait`).toHaveLength(1)
      await expect((async () => await w.t.admin`select id from workspaces where id = ${ws.id} for no key update nowait`)()).rejects.toThrow('could not obtain lock')
    } finally {
      fake.release('create')
      await made
    }
    expect((await row(ws.id)).state).toBe('running')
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

  test('a provider that takes longer than the database waits for a transaction: one create, and the workspace runs, stops and is deleted', async () => {
    const slow = new FakeRunnerProvider({ delayMs: 1_300 })
    const db = await createDb({ url: w.t.url, env: 'test', poolMax: 4, letGoMs: 1_000 })
    const services = runnerServices({ ...cfg, runners: { ...cfg.runners, startTimeoutSeconds: 60 } }, slow, { db })
    try {
      const ws = await newWorkspace()
      await settle(ws.id, A(), services)
      expect((await row(ws.id)).state).toBe('running')
      expect(slow.calls.create).toBe(1)
      expect((await app.call(ctx.members.A.owner, 'DELETE', wsPath(A(), ws.id), { confirmName: ws.name })).status).toBe(202)
      await settle(ws.id, A(), services)
      expect((await row(ws.id)).state).toBe('deleted')
      expect((await row(ws.id)).provider_errors).toBe(0)
      expect(slow.runnersOf(ws.id)).toHaveLength(0)
    } finally {
      await db.close()
      slow.close()
    }
  }, 60_000)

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
    // OPS-04: every state but deleted has its series, running counting these two
    expect(metrics.runnersByState.get({ state: 'running' })).toBeGreaterThanOrEqual(2)
    const text = metrics.registry.render()
    for (const state of ['pending', 'provisioning', 'starting', 'stopping', 'stopped', 'failed', 'deleting']) expect(text).toContain(`runners_by_state{state="${state}"}`)
    expect(text).not.toContain('runners_by_state{state="deleted"}')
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
    expect(fourth.body.error).toMatchObject({ code: 'quota_exceeded', details: { limitKey: 'runners.running.max', limit: 3, used: 3, resetsAt: null } })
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
    expect(startFourth.body.error.details.limitKey).toBe('runners.running.max')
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
    expect(twentyFirst.body.error.details).toEqual({ limitKey: 'workspaces.max', limit: 20, used: 20, resetsAt: null })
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

  test(`creates: ${WORKSPACE_CREATES_PER_ORG_HOUR} an hour per organisation from all its members (OPS-13); another organisation is not affected`, async () => {
    const repos = await repositories(A())
    const made: string[] = []
    // 10 each from two members (each within their own 10 an hour)
    for (const who of [ctx.members.A.owner, ctx.members.A.admin]) {
      for (let i = 0; i < 10; i++) {
        const res = await create(who, A(), { name: `org-${made.length}`, repositoryIds: repos.ids })
        expect([made.length, res.status]).toEqual([made.length, 201])
        made.push(res.body.workspace.id)
      }
    }
    // A third member has used none of their own: the organisation's count refuses
    const over = await create(ctx.members.A.editor, A(), { name: 'org-21', repositoryIds: repos.ids })
    expect(over.status).toBe(429)
    expect(over.body.error.code).toBe('rate_limited')
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${A()} and name = 'org-21'`)[0].n).toBe(0)
    // The workspace of a person's own first chat is no part of it: everybody of a company makes one on the first morning
    const own = await create(ctx.members.A.editor, A(), { name: 'Personal Workspace', personal: true, repositoryIds: [] })
    expect(own.status).toBe(201)
    // An organisation whose plan gives it more workspaces makes as many in an hour as it may have
    await w.t.admin`insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A()}, 'default', '{"workspaces.max": 100000}', 'system')
      on conflict (org_id) do update set overrides = excluded.overrides`
    expect((await create(ctx.members.A.editor, A(), { name: 'org-more', repositoryIds: repos.ids })).status).toBe(201)
    await w.t.admin`update org_plans set overrides = '{}'::jsonb where org_id = ${A()}`
    // An hour on, the organisation creates again; organisation B was never limited
    const bRepos = await repositories(ctx.orgB.id)
    expect((await create(ctx.members.B.editor, ctx.orgB.id, { name: 'b-1', repositoryIds: bRepos.ids })).status).toBe(201)
    w.clock.now += 2 * 3_600_000
    expect((await create(ctx.members.A.editor, A(), { name: 'org-22', repositoryIds: repos.ids })).status).toBe(201)
  }, 60_000)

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
    // one that runs needs no look after it, and is asked for with every message (LST-4)
    const looks = async () => Number((await w.t.admin`select count(*) as n from jobs where kind = 'runner.reconcile' and payload->>'workspace_id' = ${ws.id}`)[0].n)
    const before = await looks()
    for (let n = 0; n < 5; n++) expect((await driven.ensureRunning(A(), ws.id, 'platform_call')).runnerInstanceId).toBe(answer.runnerInstanceId)
    expect([await driven.wake(A(), ws.id, 'platform_call'), await looks()]).toEqual(['already', before])
    // one whose runner has died is looked after at once
    fake.kill((await row(ws.id)).provider_ref)
    w.clock.now += 1_000
    expect((await driven.ensureRunning(A(), ws.id, 'platform_call')).runnerInstanceId).not.toBe(answer.runnerInstanceId)
    await driven.idle()
  })

  test('`unlessStopped`: one that a person stops stays stopped, from the moment of the stop; one that fell asleep wakes', async () => {
    const driven = runnerServices(cfg, fake, { inProcess: true })
    const ws = await newWorkspace()
    await settle(ws.id)
    const reports = () => driven.ensureRunning(A(), ws.id, 'platform_call', { unlessStopped: true })
    const running = await reports()
    await app.call(ctx.members.A.owner, 'POST', wsPath(A(), ws.id, '/stop'))
    await expect(reports()).rejects.toMatchObject({ reason: 'not_running' })
    await settle(ws.id)
    await expect(reports()).rejects.toMatchObject({ reason: 'not_running' })
    expect([(await row(ws.id)).state, (await auditOf(A(), 'workspace.started', ws.id)).length]).toEqual(['stopped', 0])
    await w.t.admin`update workspaces set desired_reason = 'idle', state_reason = 'idle' where id = ${ws.id}`
    expect((await reports()).runnerInstanceId).not.toBe(running.runnerInstanceId)
    await driven.idle()
  })
})

// ---- M3: access (D11), transfer, project agent workspaces, hooks ----

const accessPath = (orgId: string, id: string, userId?: string) => wsPath(orgId, id, `/access${userId ? `/${userId}` : ''}`)
const userPrincipal = (userId: string): Principal => ({ kind: 'user', userId, sessionId: 'test-session' })

/** The decision of `authorize()` on a workspace for `userId`, through the registered `workspace` resolver. */
async function decideOn(orgId: string, workspaceId: string, userId: string, action: 'workspace.connect' | 'workspace.secret.manage' | 'workspace.manage') {
  return w.t.db.withOrg(orgId, (tx) => decide(tx, userPrincipal(userId), action, { orgId, resource: { type: 'workspace', id: workspaceId, orgId } }), { userId })
}

async function roleFor(orgId: string, workspaceId: string, userId: string) {
  return w.t.db.withOrg(orgId, async (tx) => (await placeFor(tx, workspaceId, userId))?.role ?? null, { userId })
}

/** A new member of A with `role`, signed in. */
async function newMember(role: 'admin' | 'editor' | 'viewer', name: string = role): Promise<Person> {
  const p = await w.signIn(uniqueEmail(`m3-${name}`))
  await addMember(w, A(), p, role)
  return p
}

let removeHooks: (() => void) | null = null
let notifications: Array<Record<string, unknown>> = []
let unlisten: (() => Promise<void>) | null = null
beforeAll(async () => {
  removeHooks = registerRunnerHooks({ runners, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: captured.logger })
  const l = await w.t.db.listen(WORKSPACE_ACCESS_CHANNEL, (payload) => notifications.push(JSON.parse(payload)))
  unlisten = l.unlisten
})
afterAll(async () => {
  removeHooks?.()
  await unlisten?.()
})

/** The access notifications of `workspaceId` received so far (they arrive on commit, a moment later). */
async function notified(workspaceId: string, count: number): Promise<Array<Record<string, unknown>>> {
  for (let i = 0; i < 100; i++) {
    const got = notifications.filter((x) => x.workspace_id === workspaceId)
    if (got.length >= count) return got
    await Bun.sleep(20)
  }
  return notifications.filter((x) => x.workspace_id === workspaceId)
}

describe('who may connect (D11)', () => {
  test('nobody new is let in where an answer stands that only whoever asked may see, and who is in already keeps their place (ACR-5)', async () => {
    const owner = ctx.members.A.owner
    const [editor, late] = [await newMember('editor'), await newMember('editor', 'second')]
    const ws = await newWorkspace(owner)
    const put = (who: typeof editor, role: string) => app.call(owner, 'PUT', accessPath(A(), ws.id, who.userId), { role })
    await ownAnswer(w.t.admin, { orgId: A(), workspaceId: ws.id, personId: owner.userId, chatId: 'chat-1', isOwn: false })
    expect((await put(editor, 'viewer')).status).toBe(200)
    await ownAnswer(w.t.admin, { orgId: A(), workspaceId: ws.id, personId: owner.userId, chatId: 'chat-1' })
    const refused = await put(late, 'viewer')
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'own_rows', table: 'erp.invoices' }])
    expect(refused.body.error.message).toContain('nobody else is let in. Make a new workspace')
    expect(await roleFor(A(), ws.id, late.userId)).toBeNull()
    expect((await auditOf(A(), 'workspace.access_granted', ws.id)).map(({ details }) => details.user_id)).toEqual([editor.userId])
    // whoever is in reads it already, and can be given more or less
    expect((await put(editor, 'editor')).status).toBe(200)
    expect((await app.call(owner, 'DELETE', accessPath(A(), ws.id, editor.userId))).status).toBe(204)
    expect((await put(editor, 'editor')).status).toBe(409)
  })

  test('the owner adds an editor and a viewer: both get workspace.connect with that role, the list shows all three, and each change is audited and notified', async () => {
    const owner = ctx.members.A.owner
    const editor = await newMember('editor')
    const viewer = await newMember('editor', 'second')
    const ws = await newWorkspace(owner)
    const added = await app.call(owner, 'PUT', accessPath(A(), ws.id, editor.userId), { role: 'editor' })
    expect(added.status).toBe(200)
    expect(added.body.access).toMatchObject({ userId: editor.userId, role: 'editor', addedBy: owner.userId })
    expect((await app.call(owner, 'PUT', accessPath(A(), ws.id, viewer.userId), { role: 'viewer' })).status).toBe(200)

    const list = await app.call(editor, 'GET', accessPath(A(), ws.id))
    expect(list.status).toBe(200)
    expect(list.headers.get('cache-control')).toBe('no-store')
    expect(list.body.items.map((i: { userId: string; role: string }) => [i.userId, i.role])).toEqual([
      [owner.userId, 'owner'],
      [editor.userId, 'editor'],
      [viewer.userId, 'viewer'],
    ])
    expect((await app.call(viewer, 'GET', accessPath(A(), ws.id))).status).toBe(200)

    // authorize(): connect for all three with their role (PLT-08's role claim), secrets for the owner only.
    for (const [who, role] of [
      [owner, 'owner'],
      [editor, 'editor'],
      [viewer, 'viewer'],
    ] as const) {
      expect(await decideOn(A(), ws.id, who.userId, 'workspace.connect')).toMatchObject({ allow: true })
      expect(await roleFor(A(), ws.id, who.userId)).toBe(role)
      expect((await app.call(who, 'GET', wsPath(A(), ws.id))).body.workspace.myAccess).toBe(role)
    }
    expect(await decideOn(A(), ws.id, owner.userId, 'workspace.secret.manage')).toMatchObject({ allow: true })
    expect(await decideOn(A(), ws.id, editor.userId, 'workspace.secret.manage')).toEqual({ allow: false, reason: 'resource', status: 403 })
    // An organisation admin who was not added manages it but may not connect.
    const admin = ctx.members.A.admin
    expect((await app.call(admin, 'GET', wsPath(A(), ws.id))).body.workspace.myAccess).toBe('manage')
    expect(await decideOn(A(), ws.id, admin.userId, 'workspace.connect')).toEqual({ allow: false, reason: 'resource', status: 403 })
    expect(await decideOn(A(), ws.id, admin.userId, 'workspace.manage')).toMatchObject({ allow: true, standing: { role: 'admin' } })
    expect(await roleFor(A(), ws.id, admin.userId)).toBeNull()
    expect((await app.call(admin, 'GET', accessPath(A(), ws.id))).status).toBe(200)
    // Unknown workspace: 404 from the resolver.
    expect(await decideOn(A(), Bun.randomUUIDv7(), owner.userId, 'workspace.connect')).toEqual({ allow: false, reason: 'resource', status: 404 })

    // The same role again changes nothing; viewer → editor records the previous role.
    expect((await app.call(owner, 'PUT', accessPath(A(), ws.id, viewer.userId), { role: 'viewer' })).status).toBe(200)
    const promoted = await app.call(owner, 'PUT', accessPath(A(), ws.id, viewer.userId), { role: 'editor' })
    expect(promoted.body.access.role).toBe('editor')
    const granted = await auditOf(A(), 'workspace.access_granted', ws.id)
    expect(granted.map((r) => r.details)).toEqual([
      { user_id: editor.userId, role: 'editor' },
      { user_id: viewer.userId, role: 'viewer' },
      { user_id: viewer.userId, role: 'editor', previous_role: 'viewer' },
    ])
    expect(granted.every((r) => r.actor_id === owner.userId && r.outcome === 'success')).toBe(true)

    const removed = await app.call(owner, 'DELETE', accessPath(A(), ws.id, viewer.userId))
    expect(removed.status).toBe(204)
    expect((await auditOf(A(), 'workspace.access_revoked', ws.id)).map((r) => r.details)).toEqual([{ user_id: viewer.userId, role: 'editor', reason: 'removed_by_owner' }])
    expect(await decideOn(A(), ws.id, viewer.userId, 'workspace.connect')).toEqual({ allow: false, reason: 'resource', status: 403 })
    expect((await app.call(viewer, 'GET', wsPath(A(), ws.id))).status).toBe(403)

    // One notification per change, on commit (PLT-08 closes that person's connections).
    const got = await notified(ws.id, 4)
    expect(got.map((x) => [x.user_id, x.role])).toEqual([
      [editor.userId, 'editor'],
      [viewer.userId, 'viewer'],
      [viewer.userId, 'editor'],
      [viewer.userId, null],
    ])
    expect(got.every((x) => x.org_id === A())).toBe(true)
  })

  test('refusals: an organisation viewer only as viewer (403), editors and admins cannot change the list (403), the owner row (409), non-members (404), bad bodies (400), signed out (401)', async () => {
    const owner = ctx.members.A.owner
    const ws = await newWorkspace(owner)
    const orgViewer = await newMember('viewer')
    const asEditor = await app.call(owner, 'PUT', accessPath(A(), ws.id, orgViewer.userId), { role: 'editor' })
    expect([asEditor.status, asEditor.body.error.code, asEditor.body.error.details?.reason]).toEqual([403, 'forbidden', 'org_viewer'])
    expect((await app.call(owner, 'PUT', accessPath(A(), ws.id, orgViewer.userId), { role: 'viewer' })).status).toBe(200)

    const editor = await newMember('editor')
    await app.call(owner, 'PUT', accessPath(A(), ws.id, editor.userId), { role: 'editor' })
    const before = await auditOf(A(), 'workspace.access_granted', ws.id)
    const byEditor = await app.call(editor, 'PUT', accessPath(A(), ws.id, orgViewer.userId), { role: 'viewer' })
    expect([byEditor.status, byEditor.body.error.code]).toEqual([403, 'forbidden'])
    expect((await app.call(editor, 'DELETE', accessPath(A(), ws.id, orgViewer.userId))).status).toBe(403)
    expect((await app.call(ctx.members.A.admin, 'PUT', accessPath(A(), ws.id, orgViewer.userId), { role: 'viewer' })).status).toBe(403)
    expect((await auditOf(A(), 'authz.denied')).filter((r) => r.actor_id === editor.userId && r.details.reason === 'not_workspace_owner').length).toBe(2)
    expect(await auditOf(A(), 'workspace.access_granted', ws.id)).toEqual(before)

    const self = await app.call(owner, 'PUT', accessPath(A(), ws.id, owner.userId), { role: 'viewer' })
    expect([self.status, self.body.error.details?.reason]).toEqual([409, 'owner'])
    expect((await app.call(owner, 'DELETE', accessPath(A(), ws.id, owner.userId))).status).toBe(409)
    expect((await app.call(owner, 'PUT', accessPath(A(), ws.id, ctx.members.B.editor.userId), { role: 'viewer' })).status).toBe(404)
    expect((await app.call(owner, 'PUT', accessPath(A(), ws.id, Bun.randomUUIDv7()), { role: 'viewer' })).status).toBe(404)
    expect((await app.call(owner, 'DELETE', accessPath(A(), ws.id, ctx.members.A.admin.userId))).status).toBe(404)
    for (const body of [{ role: 'owner' }, { role: 'manage' }, {}, { role: 'viewer', extra: 1 }]) {
      const res = await app.call(owner, 'PUT', accessPath(A(), ws.id, editor.userId), body)
      expect([JSON.stringify(body), res.status, res.body.error.code]).toEqual([JSON.stringify(body), 400, 'validation_failed'])
    }
    expect((await app.call(owner, 'PUT', `${wsPath(A(), ws.id)}/access/not-a-uuid`, { role: 'viewer' })).status).toBe(400)
    for (const [method, path, body] of [
      ['GET', accessPath(A(), ws.id)],
      ['PUT', accessPath(A(), ws.id, editor.userId), { role: 'viewer' }],
      ['DELETE', accessPath(A(), ws.id, editor.userId)],
      ['POST', wsPath(A(), ws.id, '/transfer'), { toUserId: editor.userId }],
    ] as const) {
      expect([method, path, (await app.call(null, method, path, body)).status]).toEqual([method, path, 401])
    }
    // A deleted workspace's list cannot change.
    await app.call(owner, 'DELETE', wsPath(A(), ws.id), { confirmName: ws.name })
    const late = await app.call(owner, 'PUT', accessPath(A(), ws.id, orgViewer.userId), { role: 'viewer' })
    expect([late.status, late.body.error.details?.reason]).toEqual([409, 'workspace_deleted'])
    expect(await decideOn(A(), ws.id, editor.userId, 'workspace.connect')).toEqual({ allow: false, reason: 'resource', status: 403 })
  })

  test('an editor who becomes an organisation viewer counts as a viewer; an admin who was added as editor still manages', async () => {
    const owner = ctx.members.A.owner
    const ws = await newWorkspace(owner)
    await settle(ws.id)
    const editor = await newMember('editor')
    await app.call(owner, 'PUT', accessPath(A(), ws.id, editor.userId), { role: 'editor' })
    await w.t.admin`update memberships set role = 'viewer' where org_id = ${A()} and user_id = ${editor.userId}`
    expect(await roleFor(A(), ws.id, editor.userId)).toBe('viewer')
    expect((await app.call(editor, 'GET', wsPath(A(), ws.id))).body.workspace.myAccess).toBe('viewer')
    expect((await app.call(owner, 'GET', accessPath(A(), ws.id))).body.items.find((i: { userId: string }) => i.userId === editor.userId)?.role).toBe('viewer')
    expect((await app.call(editor, 'POST', wsPath(A(), ws.id, '/stop'))).status).toBe(403)
    expect((await app.call(editor, 'POST', wsPath(A(), ws.id, '/start'))).status).toBe(200)

    const admin = await newMember('admin')
    await app.call(owner, 'PUT', accessPath(A(), ws.id, admin.userId), { role: 'viewer' })
    expect((await app.call(admin, 'GET', wsPath(A(), ws.id))).body.workspace.myAccess).toBe('viewer')
    expect((await app.call(admin, 'PATCH', wsPath(A(), ws.id), { idleStopMinutes: 90 })).status).toBe(200)
    expect((await app.call(admin, 'POST', wsPath(A(), ws.id, '/stop'))).status).toBe(200)
    expect((await app.call(admin, 'PUT', accessPath(A(), ws.id, editor.userId), { role: 'viewer' })).status).toBe(403)
  })
})

describe('members who leave, and transfers', () => {
  test("leaving removes a member's access; removing the owner stops the workspace until an admin transfers it to an editor", async () => {
    const owner = await newMember('editor', 'leaving-owner')
    const helper = await newMember('editor', 'helper')
    const ws = await newWorkspace(owner)
    const other = await newWorkspace(ctx.members.A.owner)
    await settle(ws.id)
    expect((await app.call(owner, 'PUT', accessPath(A(), ws.id, helper.userId), { role: 'editor' })).status).toBe(200)
    expect((await app.call(ctx.members.A.owner, 'PUT', accessPath(A(), other.id, helper.userId), { role: 'viewer' })).status).toBe(200)

    // The helper leaves: both rows go, audited and notified, in the same transaction as the membership.
    expect((await app.call(helper, 'DELETE', `/api/v1/orgs/${A()}/members/${helper.userId}`)).status).toBe(204)
    expect((await w.t.admin`select count(*)::int as n from workspace_access where user_id = ${helper.userId}`)[0].n).toBe(0)
    const revoked = [...(await auditOf(A(), 'workspace.access_revoked', ws.id)), ...(await auditOf(A(), 'workspace.access_revoked', other.id))]
    expect(revoked.map((r) => [r.target_id, r.details])).toEqual([
      [ws.id, { user_id: helper.userId, role: 'editor', reason: 'left_organization' }],
      [other.id, { user_id: helper.userId, role: 'viewer', reason: 'left_organization' }],
    ])
    expect(revoked.every((r) => r.actor_id === helper.userId)).toBe(true)
    expect((await notified(ws.id, 2)).at(-1)).toMatchObject({ user_id: helper.userId, role: null })
    expect((await row(ws.id)).desired_state).toBe('running')

    // An admin removes the owner: the workspace is asked to stop (owner_left) with a reconcile queued.
    const admin = ctx.members.A.admin
    const stopHandover = startHandover(w.deps, captured.logger)
    expect((await app.call(admin, 'DELETE', `/api/v1/orgs/${A()}/members/${owner.userId}`)).status).toBe(204)
    stopHandover()
    const r = await row(ws.id)
    expect([r.desired_state, r.desired_reason, r.owner_user_id]).toEqual(['stopped', 'owner_left', owner.userId])
    expect((await auditOf(A(), 'workspace.stopped', ws.id)).at(-1)).toMatchObject({ actor_id: admin.userId, details: { reason: 'owner_left', from_state: 'running' } })
    expect((await w.t.admin`select count(*)::int as n from jobs where kind = 'runner.reconcile' and payload->>'workspace_id' = ${ws.id}`)[0].n).toBeGreaterThanOrEqual(1)
    expect((await w.t.admin`select count(*)::int as n from workspace_access where workspace_id = ${ws.id}`)[0].n).toBe(0)
    await settle(ws.id)
    expect([(await row(ws.id)).state, (await row(ws.id)).state_reason]).toEqual(['stopped', 'owner_left'])
    const seen = await app.call(admin, 'GET', wsPath(A(), ws.id))
    // Whoever passes it on reads whose it was, on its page and in the list
    const [{ name }] = (await w.t.admin`select display_name as name from users where id = ${owner.userId}`) as Array<{ name: string }>
    expect(name).toBeTruthy()
    expect(seen.body.workspace.owner).toEqual({ userId: owner.userId, displayName: name, left: true })
    const listed = await app.call(admin, 'GET', `/api/v1/orgs/${A()}/workspaces?limit=100`)
    expect(listed.body.items.find((x: { id: string }) => x.id === ws.id).owner).toEqual({ userId: owner.userId, displayName: name, left: true })

    // It does not start while nobody owns it.
    const start = await app.call(admin, 'POST', wsPath(A(), ws.id, '/start'))
    expect([start.status, start.body.error.details?.reason]).toEqual([409, 'owner_left'])
    await expect(runners.ensureRunning(A(), ws.id, 'connect')).rejects.toMatchObject({ reason: 'owner_left' })

    // Transfers: only while the owner is gone, only by admins, only to members who may own one.
    const transfer = (who: Person, id: string, toUserId: string) => app.call(who, 'POST', wsPath(A(), id, '/transfer'), { toUserId })
    const early = await transfer(admin, other.id, ctx.members.A.editor.userId)
    expect([early.status, early.body.error.details?.reason]).toEqual([409, 'owner_is_member'])
    expect((await transfer(ctx.members.A.editor, ws.id, ctx.members.A.editor.userId)).status).toBe(403)
    const toViewer = await transfer(admin, ws.id, ctx.members.A.viewer.userId)
    expect([toViewer.status, toViewer.body.error.details?.reason]).toEqual([403, 'org_viewer'])
    expect((await transfer(admin, ws.id, owner.userId)).status).toBe(404)
    expect((await transfer(admin, ws.id, ctx.members.B.owner.userId)).status).toBe(404)
    const done = await transfer(admin, ws.id, ctx.members.A.editor.userId)
    expect(done.status).toBe(200)
    expect(done.body.workspace).toMatchObject({ owner: { userId: ctx.members.A.editor.userId, left: false }, myAccess: 'manage', desiredState: 'stopped' })
    expect((await auditOf(A(), 'workspace.transferred', ws.id)).map((x) => [x.actor_id, x.details])).toEqual([[admin.userId, { from_user_id: owner.userId, to_user_id: ctx.members.A.editor.userId }]])
    expect(((await w.t.admin`select user_id, role from workspace_access where workspace_id = ${ws.id}`) as Array<{ user_id: string; role: string }>).map((x) => [x.user_id, x.role])).toEqual([[ctx.members.A.editor.userId, 'owner']])
    // the helper came and went, the owner went, and this is the fourth: each comes a moment after its commit
    expect((await notified(ws.id, 4)).at(-1)).toMatchObject({ user_id: ctx.members.A.editor.userId, role: 'owner' })
    // The new owner is told who gave it to them, once; nobody else is.
    const told = (await w.t.admin`select user_id, type, payload from notifications where payload->>'workspaceId' = ${ws.id} and type = 'workspace.transferred'`) as Array<{ user_id: string; payload: { workspaceName: string; byName: string } }>
    expect(told.map((x) => [x.user_id, x.payload.workspaceName])).toEqual([[ctx.members.A.editor.userId, ws.name]])
    expect(told[0]!.payload.byName).not.toBe('')
    // The new owner opens and starts it; a second transfer is refused (the owner is a member again).
    expect((await app.call(ctx.members.A.editor, 'GET', wsPath(A(), ws.id))).body.workspace.myAccess).toBe('owner')
    expect((await app.call(ctx.members.A.editor, 'POST', wsPath(A(), ws.id, '/start'))).status).toBe(200)
    expect((await transfer(admin, ws.id, ctx.members.A.admin.userId)).status).toBe(409)
  })

  test('an owner who left and came back gets the workspace from an admin; until then it is one whose owner left, and nothing wakes it (LST-3)', async () => {
    const { admin } = ctx.members.A
    const owner = await newMember('editor', 'owner-comes-back')
    const ws = await newWorkspace(owner)
    await settle(ws.id)
    expect((await app.call(admin, 'DELETE', `/api/v1/orgs/${A()}/members/${owner.userId}`)).status).toBe(204)
    await settle(ws.id)
    await addMember(w, A(), owner, 'editor')

    expect((await app.call(admin, 'GET', wsPath(A(), ws.id))).body.workspace.owner).toMatchObject({ userId: owner.userId, left: true })
    expect((await app.call(owner, 'GET', wsPath(A(), ws.id))).status).toBe(403)
    // the time of a task comes, or a page that was left open connects: a machine that nobody may open would only cost
    for (const reason of ['scheduled', 'connect'] as const) await expect(runners.ensureRunning(A(), ws.id, reason)).rejects.toMatchObject({ reason: 'owner_left' })
    expect((await row(ws.id)).desired_state).toBe('stopped')

    const given = await app.call(admin, 'POST', wsPath(A(), ws.id, '/transfer'), { toUserId: owner.userId })
    expect([given.status, given.body.workspace?.owner.left]).toEqual([200, false])
    expect((await app.call(owner, 'GET', wsPath(A(), ws.id))).body.workspace.myAccess).toBe('owner')
    expect((await app.call(owner, 'POST', wsPath(A(), ws.id, '/start'))).status).toBe(200)
    expect((await app.call(admin, 'POST', wsPath(A(), ws.id, '/transfer'), { toUserId: owner.userId })).body.error.details?.reason).toBe('owner_is_member')
  })

  test('a transfer to an editor of the workspace makes their row the owner row', async () => {
    const owner = await newMember('editor', 'owner-two')
    const ws = await newWorkspace(owner)
    const editor = await newMember('editor', 'heir')
    await app.call(owner, 'PUT', accessPath(A(), ws.id, editor.userId), { role: 'editor' })
    await app.call(ctx.members.A.owner, 'DELETE', `/api/v1/orgs/${A()}/members/${owner.userId}`)
    expect((await app.call(ctx.members.A.owner, 'POST', wsPath(A(), ws.id, '/transfer'), { toUserId: editor.userId })).status).toBe(200)
    const rows = (await w.t.admin`select user_id, role from workspace_access where workspace_id = ${ws.id}`) as Array<{ user_id: string; role: string }>
    expect(rows.map((x) => [x.user_id, x.role])).toEqual([[editor.userId, 'owner']])
    expect(await roleFor(A(), ws.id, editor.userId)).toBe('owner')
  })
})

describe('hooks from other modules', () => {
  test("after the organisation is deleted, every one of its workspaces is asked to be deleted, once", async () => {
    const owner = await w.signIn(uniqueEmail('doomed-org'))
    const org = await createOrg(w, owner, 'Doomed', `doomed-${Date.now().toString(36)}`)
    const repos = await repositories(org.id)
    const ids: string[] = []
    for (const name of ['one', 'two']) ids.push((await create(owner, org.id, { name, repositoryIds: repos.ids })).body.workspace.id)
    await settle(ids[0]!, org.id)
    await w.t.admin`update organizations set deleted_at = ${new Date(w.clock.now)} where id = ${org.id}`
    const hook = orgDeletedHooks().find(([name]) => name === 'runners.workspaces')?.[1]
    expect(hook).toBeDefined()
    const hookCtx = { db: w.t.db, log: captured.logger, now: () => new Date(w.clock.now) }
    await hook!(org.id, hookCtx)
    for (const id of ids) expect([(await row(id)).desired_state, (await row(id)).desired_reason]).toEqual(['deleted', 'org_deleted'])
    expect((await auditOf(org.id, 'workspace.deleted')).map((r) => [r.target_id, r.actor_type, r.actor_id])).toEqual(ids.sort().map((id) => [id, 'system', 'org.on_deleted']))
    // Safe to run again (the job retries): nothing more is written.
    await hook!(org.id, hookCtx)
    expect(await auditOf(org.id, 'workspace.deleted')).toHaveLength(2)
    for (const id of ids) await settle(id, org.id)
    for (const id of ids) expect((await row(id)).state).toBe('deleted')
  })

  test('repositories removed: running workspaces that use them stop with repository_removed, once; the others keep running', async () => {
    const repos = await repositories(A(), 2)
    const using = await newWorkspace(ctx.members.A.owner, A(), {})
    await w.t.admin`update workspace_repositories set repository_id = ${repos.ids[0]} where workspace_id = ${using.id}`
    const other = await create(ctx.members.A.owner, A(), { name: 'other-repo', repositoryIds: [repos.ids[1]] })
    const stopped = await create(ctx.members.A.owner, A(), { name: 'stopped-user', repositoryIds: [repos.ids[0]] })
    await app.call(ctx.members.A.owner, 'POST', wsPath(A(), stopped.body.workspace.id, '/stop'))
    for (const id of [using.id, other.body.workspace.id, stopped.body.workspace.id]) await settle(id)
    await w.t.admin`update repositories set removed_at = ${new Date(w.clock.now)} where id = ${repos.ids[0]}`
    const event = { orgId: A(), installationId: Bun.randomUUIDv7(), repositoryIds: [repos.ids[0]!], removedAt: new Date(w.clock.now), byUserId: null, reason: 'sync' as const }
    await runRepositoriesRemovedHooks(event, { db: w.t.db, log: captured.logger })
    expect([(await row(using.id)).desired_state, (await row(using.id)).desired_reason]).toEqual(['stopped', 'repository_removed'])
    expect((await row(other.body.workspace.id)).desired_state).toBe('running')
    expect((await auditOf(A(), 'workspace.stopped', using.id)).at(-1)).toMatchObject({ actor_type: 'system', actor_id: 'runners.hooks', details: { reason: 'repository_removed', from_state: 'running' } })
    expect((await auditOf(A(), 'workspace.stopped', stopped.body.workspace.id)).map((r) => r.details.reason)).toEqual(['api_stop'])
    await runRepositoriesRemovedHooks(event, { db: w.t.db, log: captured.logger })
    expect((await auditOf(A(), 'workspace.stopped', using.id)).filter((r) => r.details.reason === 'repository_removed')).toHaveLength(1)
    await settle(using.id)
    expect([(await row(using.id)).state, (await row(using.id)).state_reason]).toEqual(['stopped', 'repository_removed'])
    const shown = await app.call(ctx.members.A.owner, 'GET', wsPath(A(), using.id))
    expect(shown.body.workspace.repositories).toEqual([{ id: repos.ids[0], fullName: repos.names[0], removed: true }])
  })
})

describe('project agent workspaces (SAG-01)', () => {
  test('createAgentWorkspace with no repositories starts a specs_agent workspace nobody connects to, once per spec project; admins stop and delete it', async () => {
    const owner = ctx.members.A.editor
    const specProjectId = Bun.randomUUIDv7()
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${specProjectId}, ${A()}, 'AGW', 'Agent at work', 'private', ${owner.userId})`
      await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${specProjectId}, ${A()}, ${owner.userId}, 'owner')`
    })
    const ws = await runners.createAgentWorkspace({ orgId: A(), ownerUserId: owner.userId, specProjectId, repositoryIds: [] })
    expect(ws).toMatchObject({ kind: 'specs_agent', specProjectId, ownerUserId: owner.userId, desiredState: 'running', state: 'pending', name: 'Project agent' })
    expect(await settle(ws.id)).toBe('settled')
    expect((await row(ws.id)).state).toBe('running')
    expect((await w.t.admin`select count(*)::int as n from workspace_access where workspace_id = ${ws.id}`)[0].n).toBe(0)
    expect((await auditOf(A(), 'workspace.created', ws.id)).map((r) => [r.actor_type, r.actor_id, r.details])).toEqual([
      ['system', 'runners.agent_workspace', { kind: 'specs_agent', resource_class: 'small', repositories: 0, idle_stop_minutes: 30 }],
    ])
    // Once per spec project: a second call returns it.
    const again = await runners.createAgentWorkspace({ orgId: A(), ownerUserId: owner.userId, specProjectId, repositoryIds: [] })
    expect(again.id).toBe(ws.id)
    expect((await w.t.admin`select count(*)::int as n from workspaces where spec_project_id = ${specProjectId}`)[0].n).toBe(1)

    // Nobody connects, not even its owner or an organisation owner.
    for (const who of [owner, ctx.members.A.owner, ctx.members.A.admin]) {
      expect(await decideOn(A(), ws.id, who.userId, 'workspace.connect')).toEqual({ allow: false, reason: 'resource', status: 403 })
      expect(await roleFor(A(), ws.id, who.userId)).toBeNull()
    }
    expect((await app.call(owner, 'GET', wsPath(A(), ws.id))).status).toBe(403)
    expect((await app.call(owner, 'POST', wsPath(A(), ws.id, '/start'))).status).toBe(403)
    expect((await app.call(owner, 'GET', wsPath(A(), undefined, '?limit=100'))).body.items.map((i: { id: string }) => i.id)).not.toContain(ws.id)
    const admin = ctx.members.A.admin
    expect((await app.call(admin, 'GET', wsPath(A(), undefined, '?limit=100'))).body.items.map((i: { id: string }) => i.id)).not.toContain(ws.id)
    const agents = await app.call(admin, 'GET', wsPath(A(), undefined, '?kind=specs_agent&limit=100'))
    expect(agents.body.items.find((i: { id: string }) => i.id === ws.id)).toMatchObject({ kind: 'specs_agent', myAccess: 'manage', project: { id: specProjectId, key: 'AGW', name: 'Agent at work' } })
    for (const [method, tail, body] of [
      ['GET', '/access'],
      ['PUT', `/access/${owner.userId}`, { role: 'viewer' }],
      ['DELETE', `/access/${owner.userId}`],
    ] as const) {
      const res = await app.call(admin, method, wsPath(A(), ws.id, tail), body)
      expect([method, tail, res.status, res.body.error?.details?.reason]).toEqual([method, tail, 409, 'specs_agent'])
    }
    expect((await app.call(admin, 'POST', wsPath(A(), ws.id, '/transfer'), { toUserId: admin.userId })).status).toBe(409)

    // An admin stops and deletes it.
    expect((await app.call(admin, 'POST', wsPath(A(), ws.id, '/stop'))).status).toBe(200)
    await settle(ws.id)
    expect((await row(ws.id)).state).toBe('stopped')
    expect((await app.call(admin, 'DELETE', wsPath(A(), ws.id), { confirmName: 'Project agent' })).status).toBe(202)
    await settle(ws.id)
    expect((await row(ws.id)).state).toBe('deleted')
    // A deleted one does not count: the next call makes a new one.
    const fresh = await runners.createAgentWorkspace({ orgId: A(), ownerUserId: owner.userId, specProjectId, repositoryIds: [] })
    expect(fresh.id).not.toBe(ws.id)
  })

  test("SGN-10: a guest's questions to the project's agent find the one workspace that the first of them made, and it runs", async () => {
    const owner = ctx.members.A.editor
    const specProjectId = Bun.randomUUIDv7()
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${specProjectId}, ${A()}, 'AGG', 'Agent for guests', 'private', ${owner.userId})`
      await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${specProjectId}, ${A()}, ${owner.userId}, 'owner')`
    })
    const guest = await guestRows(w.t.admin, { orgId: A(), projectId: specProjectId, by: owner.userId, email: uniqueEmail('guest'), role: 'editor', now: w.clock.now })
    const input = { orgId: A(), ownerUserId: owner.userId, specProjectId, repositoryIds: [], accessKey: 'a'.repeat(64) }
    const driven = runnerServices(cfg, fake, { inProcess: true })
    // as a turn of the agent runs: for the guest, who sees no workspace of the organisation
    const asked = <T>(fn: () => Promise<T>) => asReader({ userId: guest.userId, areas: true }, fn)
    const visible = () => w.t.db.withOrg(A(), (tx) => getWorkspace(tx, first.id), { name: 'test.workspace' })
    const first = await asked(() => driven.createAgentWorkspace(input))
    expect(await asked(visible)).toBeNull()
    expect((await asked(() => driven.createAgentWorkspace(input))).id).toBe(first.id)
    expect((await asked(() => driven.setAgentWorkspaceRepositories(A(), first.id, [])))).toEqual({ added: [], removed: [] })
    expect((await w.t.admin`select count(*)::int as n from workspaces where spec_project_id = ${specProjectId}`)[0].n).toBe(1)
    // the machine that runs is the one of the workspace; one that stopped starts again
    const running = await asked(() => driven.ensureRunning(A(), first.id, 'platform_call'))
    expect(await asked(() => driven.runningEndpoint(A(), first.id))).toEqual(running)
    await w.t.db.withOrg(A(), async (tx) => driven.requestStop(tx, (await getWorkspace(tx, first.id))!, 'api_stop'), { name: 'test.stop' })
    await driven.idle()
    await settle(first.id)
    expect((await row(first.id)).state).toBe('stopped')
    expect(await asked(() => driven.wake(A(), first.id, 'platform_call'))).toBe('woken')
    expect((await asked(() => driven.ensureRunning(A(), first.id, 'platform_call'))).runnerInstanceId).not.toBe(running.runnerInstanceId)
    await driven.idle()
  })

  test("a project agent's workspace that gave up starts again with a platform call a minute later: nobody could press Start", async () => {
    const ws = await runners.createAgentWorkspace({ orgId: A(), ownerUserId: ctx.members.A.owner.userId, specProjectId: Bun.randomUUIDv7(), repositoryIds: [] })
    fake.unhealthyNext()
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('poll')
    w.clock.now += 3_000
    expect(await runners.reconciler!.reconcileOne(A(), ws.id)).toBe('settled')
    expect([(await row(ws.id)).state, (await row(ws.id)).state_reason]).toEqual(['failed', 'start_timeout'])
    // A call right after it is refused at once: a runner that cannot start is not started in a loop.
    await expect(runners.ensureRunning(A(), ws.id, 'platform_call')).rejects.toMatchObject({ code: 'workspace_unavailable', reason: 'failed' })
    expect(await auditOf(A(), 'workspace.started', ws.id)).toHaveLength(0)
    w.clock.now += 60_000
    const driven = runnerServices(cfg, fake, { inProcess: true })
    const running = await driven.ensureRunning(A(), ws.id, 'platform_call')
    await driven.idle()
    expect(running.runnerInstanceId).toBe((await instances(ws.id)).at(-1)?.id)
    expect((await row(ws.id)).state).toBe('running')
    expect((await auditOf(A(), 'workspace.started', ws.id)).map((r) => r.details)).toEqual([{ reason: 'platform_call', from_state: 'failed' }])
  })

  test("the workspace of Studio's assistant: one for the organisation, which nobody opens, and another owner gets it when the one it had leaves", async () => {
    const orgId = ctx.orgB.id
    const [owner, second] = [ctx.members.B.owner, ctx.members.B.admin]
    const list = (who: typeof owner, kind: string) => app.call(who, 'GET', wsPath(orgId, undefined, `?kind=${kind}&limit=100`))
    // two first messages at once make one workspace
    const [ws, same] = await Promise.all([runners.createStudioWorkspace(orgId), runners.createStudioWorkspace(orgId)])
    expect(same.id).toBe(ws.id)
    expect(ws).toMatchObject({ kind: 'studio_agent', specProjectId: null, ownerUserId: owner.userId, desiredState: 'running', name: 'Studio assistant' })
    expect((await auditOf(orgId, 'workspace.created', ws.id)).map((r) => r.details)).toEqual([{ kind: 'studio_agent', resource_class: 'small', repositories: 0, idle_stop_minutes: 30 }])
    // the runner is told that it is a platform agent: an image of before knows that word
    const known = await w.t.db.withOrg(orgId, (tx) => workspaceRecord(tx, ws.id, fake, cfg, new Date(w.clock.now)))
    expect(known?.info).toMatchObject({ id: ws.id, kind: 'specs_agent', repositories: [] })

    expect(await decideOn(orgId, ws.id, owner.userId, 'workspace.connect')).toEqual({ allow: false, reason: 'resource', status: 403 })
    expect(await roleFor(orgId, ws.id, owner.userId)).toBeNull()
    expect((await list(ctx.members.B.editor, 'studio_agent')).status).toBe(403)
    expect((await list(second, 'studio_agent')).body.items).toMatchObject([{ id: ws.id, kind: 'studio_agent', myAccess: 'manage' }])
    for (const kind of ['interactive', 'specs_agent']) expect((await list(second, kind)).body.items.map((i: { id: string }) => i.id)).not.toContain(ws.id)
    for (const [method, tail, body] of [['GET', '/access'], ['PUT', `/access/${second.userId}`, { role: 'viewer' }], ['DELETE', `/access/${second.userId}`], ['POST', '/transfer', { toUserId: second.userId }]] as const) {
      const res = await app.call(second, method, wsPath(orgId, ws.id, tail), body)
      expect([method, tail, res.status, res.body.error?.details?.reason]).toEqual([method, tail, 409, 'studio_agent'])
    }

    // its owner leaves; the next message finds another one
    await settle(ws.id, orgId)
    const [role] = await w.t.admin`select role from memberships where org_id = ${orgId} and user_id = ${second.userId}`
    await w.t.admin`update memberships set role = 'owner' where org_id = ${orgId} and user_id = ${second.userId}`
    const [gone] = await w.t.admin`delete from memberships where org_id = ${orgId} and user_id = ${owner.userId} returning *`
    try {
      expect(await runners.createStudioWorkspace(orgId)).toMatchObject({ id: ws.id, ownerUserId: second.userId, desiredState: 'stopped' })
      expect((await auditOf(orgId, 'workspace.owner_changed', ws.id)).map((r) => r.details)).toEqual([{ from_user_id: owner.userId, to_user_id: second.userId }])
    } finally {
      await w.t.admin`insert into memberships ${w.t.admin(gone)}`
      await w.t.admin`update memberships set role = ${role!.role} where org_id = ${orgId} and user_id = ${second.userId}`
    }
    // after an admin deleted it, the next message makes a new one
    expect((await app.call(second, 'DELETE', wsPath(orgId, ws.id), { confirmName: 'Studio assistant' })).status).toBe(202)
    const fresh = await runners.createStudioWorkspace(orgId)
    expect(fresh.id).not.toBe(ws.id)
    expect((await app.call(second, 'DELETE', wsPath(orgId, fresh.id), { confirmName: 'Studio assistant' })).status).toBe(202)
    await expect(runners.createStudioWorkspace('x')).rejects.toThrow(TypeError)
  })

  test('createAgentWorkspace inputs: repositories as for the route, an owner who is not a member, malformed ids', async () => {
    const owner = ctx.members.A.owner.userId
    const base = { orgId: A(), ownerUserId: owner, repositoryIds: [] as string[] }
    const repos = await repositories(A(), 1, 1)
    const withRepo = await runners.createAgentWorkspace({ ...base, specProjectId: Bun.randomUUIDv7(), repositoryIds: repos.ids, name: 'Spec agent', resourceClass: 'medium', timeZone: 'Europe/Berlin' })
    expect(withRepo).toMatchObject({ name: 'Spec agent', resourceClass: 'medium', timeZone: 'Europe/Berlin' })
    await expect(runners.createAgentWorkspace({ ...base, specProjectId: Bun.randomUUIDv7(), repositoryIds: repos.removedIds })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'repository_removed' } })
    const bRepos = await repositories(ctx.orgB.id)
    await expect(runners.createAgentWorkspace({ ...base, specProjectId: Bun.randomUUIDv7(), repositoryIds: bRepos.ids })).rejects.toMatchObject({ code: 'not_found' })
    await expect(runners.createAgentWorkspace({ ...base, ownerUserId: ctx.members.B.owner.userId, specProjectId: Bun.randomUUIDv7() })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'owner_not_member' } })
    const six = Array.from({ length: 6 }, () => Bun.randomUUIDv7())
    await expect(runners.createAgentWorkspace({ ...base, specProjectId: Bun.randomUUIDv7(), repositoryIds: six })).rejects.toThrow(TypeError)
    await expect(runners.createAgentWorkspace({ ...base, specProjectId: 'not-a-uuid' })).rejects.toThrow(TypeError)
    await expect(runners.createAgentWorkspace({ ...base, specProjectId: Bun.randomUUIDv7(), name: '  ' })).rejects.toThrow(TypeError)
  })

  test("transferAgentWorkspace stops the runner first and records owner_changed; the same owner changes nothing", async () => {
    const specProjectId = Bun.randomUUIDv7()
    const ws = await runners.createAgentWorkspace({ orgId: A(), ownerUserId: ctx.members.A.owner.userId, specProjectId, repositoryIds: [] })
    await settle(ws.id)
    const moved = await runners.transferAgentWorkspace(A(), ws.id, ctx.members.A.editor.userId)
    expect(moved).toMatchObject({ ownerUserId: ctx.members.A.editor.userId, desiredState: 'stopped', desiredReason: 'owner_changed' })
    expect((await auditOf(A(), 'workspace.owner_changed', ws.id)).map((r) => r.details)).toEqual([{ from_user_id: ctx.members.A.owner.userId, to_user_id: ctx.members.A.editor.userId, spec_project_id: specProjectId }])
    expect((await auditOf(A(), 'workspace.stopped', ws.id)).map((r) => r.details)).toEqual([{ reason: 'owner_changed', from_state: 'running' }])
    await settle(ws.id)
    expect([(await row(ws.id)).state, (await row(ws.id)).state_reason]).toEqual(['stopped', 'owner_changed'])
    await runners.transferAgentWorkspace(A(), ws.id, ctx.members.A.editor.userId)
    expect(await auditOf(A(), 'workspace.owner_changed', ws.id)).toHaveLength(1)
    // The next job starts it with the new owner's connection (platform_call through ensureRunning).
    expect(await w.t.db.withOrg(A(), async (tx) => runners.requestRunning(tx, (await getWorkspace(tx, ws.id))!, 'platform_call'))).toBe(true)
    await expect(runners.transferAgentWorkspace(A(), ws.id, ctx.members.B.owner.userId)).rejects.toMatchObject({ details: { reason: 'owner_not_member' } })
    const interactive = await newWorkspace()
    await expect(runners.transferAgentWorkspace(A(), interactive.id, ctx.members.A.editor.userId)).rejects.toMatchObject({ details: { reason: 'not_specs_agent' } })
    await expect(runners.transferAgentWorkspace(A(), Bun.randomUUIDv7(), ctx.members.A.editor.userId)).rejects.toMatchObject({ code: 'not_found' })
    await expect(runners.transferAgentWorkspace(ctx.orgB.id, ws.id, ctx.members.B.owner.userId)).rejects.toMatchObject({ code: 'not_found' })
    await expect(runners.transferAgentWorkspace(A(), 'x', ctx.members.A.editor.userId)).rejects.toThrow(TypeError)
  })

  test('the workspaces of the agents of projects that are gone for good go, with their volumes; those of a project that can still come back stay', async () => {
    const owner = ctx.members.A.editor
    const day = 86_400_000
    const project = async (key: string, archivedDaysAgo: number | null) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin.begin(async (tx) => {
        await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by, archived_at) values (${id}, ${A()}, ${key}, ${key}, 'private', ${owner.userId}, ${archivedDaysAgo === null ? null : new Date(w.clock.now - archivedDaysAgo * day)})`
        await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${id}, ${A()}, ${owner.userId}, 'owner')`
      })
      return id
    }
    const agentOf = async (specProjectId: string, accessKey?: string) => {
      const { id } = await runners.createAgentWorkspace({ orgId: A(), ownerUserId: owner.userId, specProjectId, repositoryIds: [], ...(accessKey ? { accessKey } : {}) })
      await settle(id)
      return id
    }
    const gone = await project('AGONE', null)
    const [ofGone, ofSome] = [await agentOf(gone), await agentOf(gone, 'a'.repeat(64))]
    await w.t.admin`delete from spec_projects where id = ${gone}`
    // with a signature a project stays stored, and nobody can bring it back either
    const [live, lately, longAgo] = [await agentOf(await project('ALIVE', null)), await agentOf(await project('ALATE', 29)), await agentOf(await project('AOLD', 31))]
    const interactive = await newWorkspace()

    expect(await runners.retireWorkspacesOfGoneProjects(new Date(w.clock.now - 30 * day))).toBeGreaterThanOrEqual(3)
    for (const id of [ofGone, ofSome, longAgo]) {
      await settle(id)
      expect(await row(id)).toMatchObject({ state: 'deleted', desired_state: 'deleted', desired_reason: 'project_gone' })
      expect((await auditOf(A(), 'workspace.deleted', id)).map((r) => [r.actor_type, r.actor_id, r.details])).toEqual([['system', 'runners.agent_workspace', { from_state: 'running', volume_retention_days: 0 }]])
      // its secrets, volume and rows go with the next run of the deletions
      const [request] = (await w.t.admin`select source, requested_by, hard_delete_after from deletion_requests where subject_type = 'workspace' and subject_id = ${id}`) as Array<Record<string, unknown>>
      expect(request).toEqual({ source: 'retention', requested_by: null, hard_delete_after: new Date(w.clock.now) })
    }
    for (const id of [live, lately, interactive.id]) expect((await row(id)).desired_state).toBe('running')
    // nothing is left for the next day
    expect(await runners.retireWorkspacesOfGoneProjects(new Date(w.clock.now - 30 * day))).toBe(0)
  })

  test("setAgentWorkspaceRepositories: a repository connected or disconnected later joins or leaves; the runner keeps running and its list changes; the same set writes nothing", async () => {
    const specProjectId = Bun.randomUUIDv7()
    const repos = await repositories(A(), 3, 1)
    const [r0, r1, r2] = repos.ids as [string, string, string]
    const ws = await runners.createAgentWorkspace({ orgId: A(), ownerUserId: ctx.members.A.owner.userId, specProjectId, repositoryIds: [r0] })
    await settle(ws.id)
    const listed = async () => ((await w.t.admin`select repository_id::text as id, position from workspace_repositories where workspace_id = ${ws.id} order by position`) as Array<{ id: string; position: number }>).map((r) => [r.id, r.position])
    // what the runner reads (PLT-15's `workspace` answer, whose version the heartbeat answer carries)
    const seen = async () => (await w.t.db.withOrg(A(), (tx) => workspaceRecord(tx, ws.id, null, w.deps.config, new Date(w.clock.now))))!.info
    const before = await seen()
    expect(before.repositories.map((r) => r.fullName)).toEqual([repos.names[0]])
    await w.t.admin`update workspace_repositories set index_pending_pushes = 2 where workspace_id = ${ws.id}`

    // a repository connected after the workspace was made joins; the first keeps its place and its code index state
    w.clock.now += 1000
    expect(await runners.setAgentWorkspaceRepositories(A(), ws.id, [r0, r1.toUpperCase()])).toEqual({ added: [r1], removed: [] })
    expect(await listed()).toEqual([[r0, 0], [r1, 1]])
    expect(((await w.t.admin`select index_pending_pushes as n from workspace_repositories where workspace_id = ${ws.id} and repository_id = ${r0}`) as Array<{ n: number }>)[0]!.n).toBe(2)
    const after = await seen()
    expect(after.repositories.map((r) => r.fullName)).toEqual([repos.names[0], repos.names[1]])
    expect(after.repositoriesVersion).not.toBe(before.repositoriesVersion)
    expect([(await row(ws.id)).desired_state, (await row(ws.id)).state]).toEqual(['running', 'running'])
    expect(await auditOf(A(), 'workspace.stopped', ws.id)).toEqual([])

    // the same set, in another order: nothing written
    w.clock.now += 1000
    expect(await runners.setAgentWorkspaceRepositories(A(), ws.id, [r1, r0])).toEqual({ added: [], removed: [] })
    expect(await listed()).toEqual([[r0, 0], [r1, 1]])

    // one disconnected leaves and another joins; positions follow the new list
    w.clock.now += 1000
    expect(await runners.setAgentWorkspaceRepositories(A(), ws.id, [r2, r1])).toEqual({ added: [r2], removed: [r0] })
    expect(await listed()).toEqual([[r2, 0], [r1, 1]])
    // and none at all
    w.clock.now += 1000
    expect(await runners.setAgentWorkspaceRepositories(A(), ws.id, [])).toEqual({ added: [], removed: [r2, r1] })
    expect(await listed()).toEqual([])
    expect((await seen()).repositories).toEqual([])
    expect((await auditOf(A(), 'workspace.repositories_changed', ws.id)).map((r) => [r.actor_type, r.actor_id, r.details])).toEqual([
      ['system', 'runners.agent_workspace', { spec_project_id: specProjectId, added: [r1], removed: [], repositories: 2 }],
      ['system', 'runners.agent_workspace', { spec_project_id: specProjectId, added: [r2], removed: [r0], repositories: 2 }],
      ['system', 'runners.agent_workspace', { spec_project_id: specProjectId, added: [], removed: [r2, r1], repositories: 0 }],
    ])

    // refusals change nothing: a removed repository, another organisation's, an interactive or unknown workspace, bad input
    await expect(runners.setAgentWorkspaceRepositories(A(), ws.id, [r0, repos.removedIds[0]!])).rejects.toMatchObject({ code: 'conflict', details: { reason: 'repository_removed' } })
    const bRepos = await repositories(ctx.orgB.id)
    await expect(runners.setAgentWorkspaceRepositories(A(), ws.id, bRepos.ids)).rejects.toMatchObject({ code: 'not_found' })
    expect(await listed()).toEqual([])
    const interactive = await newWorkspace()
    await expect(runners.setAgentWorkspaceRepositories(A(), interactive.id, [r0])).rejects.toMatchObject({ details: { reason: 'not_specs_agent' } })
    await expect(runners.setAgentWorkspaceRepositories(A(), Bun.randomUUIDv7(), [r0])).rejects.toMatchObject({ code: 'not_found' })
    await expect(runners.setAgentWorkspaceRepositories(ctx.orgB.id, ws.id, [])).rejects.toMatchObject({ code: 'not_found' })
    await expect(runners.setAgentWorkspaceRepositories(A(), 'x', [])).rejects.toThrow(TypeError)
    await expect(runners.setAgentWorkspaceRepositories(A(), ws.id, ['x'])).rejects.toThrow(TypeError)
    await expect(runners.setAgentWorkspaceRepositories(A(), ws.id, [r0, r0])).rejects.toThrow(TypeError)
    await expect(runners.setAgentWorkspaceRepositories(A(), ws.id, Array.from({ length: 6 }, () => Bun.randomUUIDv7()))).rejects.toThrow(TypeError)
    expect(await auditOf(A(), 'workspace.repositories_changed', ws.id)).toHaveLength(3)

    // a deleted one: the deleted conflict while it is deleting, 404 once it is gone
    expect((await app.call(ctx.members.A.admin, 'DELETE', wsPath(A(), ws.id), { confirmName: 'Project agent' })).status).toBe(202)
    await expect(runners.setAgentWorkspaceRepositories(A(), ws.id, [r0])).rejects.toMatchObject({ code: 'conflict' })
    await settle(ws.id)
    await expect(runners.setAgentWorkspaceRepositories(A(), ws.id, [r0])).rejects.toMatchObject({ code: 'not_found' })
  })

  test('RPO-5.1: repositories opened on demand are listed to the runner apart, are not in the view or its count, and change their kind without a new row', async () => {
    const specProjectId = Bun.randomUUIDv7()
    const repos = await repositories(A(), 12)
    const main = repos.ids.slice(0, 5)
    const later = repos.ids.slice(5)
    const ws = await runners.createAgentWorkspace({ orgId: A(), ownerUserId: ctx.members.A.owner.userId, specProjectId, repositoryIds: main, readingRepositoryIds: later })
    await settle(ws.id)
    const rows = async () => ((await w.t.admin`select repository_id::text as id, position, reading, reading_state as state, id as row from (select *, ctid::text as id from workspace_repositories) x where workspace_id = ${ws.id} order by position, repository_id`) as Array<{ id: string; position: number; reading: boolean; state: unknown }>)
    const seen = async () => (await w.t.db.withOrg(A(), (tx) => workspaceRecord(tx, ws.id, null, w.deps.config, new Date(w.clock.now))))!.info
    expect((await rows()).filter((r) => !r.reading).map((r) => r.id)).toEqual(main)
    expect((await rows()).filter((r) => r.reading).map((r) => [r.id, r.position])).toEqual(later.map((id, i) => [id, 5 + i]))
    const first = await seen()
    expect(first.repositories.map((r) => r.fullName)).toEqual(repos.names.slice(0, 5))
    expect(first.readingRepositories!.map((r) => r.fullName).sort()).toEqual(repos.names.slice(5).sort())
    // an imported database (DBR-1.2) can be one of them: a copy, read from the platform
    await w.t.admin`update repositories set provider = 'import' where id = ${later[6]!}`
    expect((await seen()).readingRepositories!.find((r) => r.id === later[6])).toMatchObject({ provider: 'generic', fullName: repos.names[11], readOnlyCopy: true, cloneUrl: expect.stringContaining('/api/v1/git/') })
    await w.t.admin`update repositories set provider = 'github' where id = ${later[6]!}`
    // an admin's list of agent workspaces shows what it keeps checked out
    const view = await app.call(ctx.members.A.admin, 'GET', wsPath(A(), ws.id))
    expect(view.status).toBe(200)
    expect((view.body.workspace.repositories as Array<{ id: string }>).map((r) => r.id).sort()).toEqual([...main].sort())
    expect((await auditOf(A(), 'workspace.created', ws.id)).map((r) => r.details)).toEqual([{ kind: 'specs_agent', resource_class: 'small', repositories: 12, idle_stop_minutes: 30 }])

    // the same sets in another order: nothing written
    expect(await runners.setAgentWorkspaceRepositories(A(), ws.id, [...main].reverse(), [...later].reverse())).toEqual({ added: [], removed: [] })
    expect(await auditOf(A(), 'workspace.repositories_changed', ws.id)).toEqual([])

    // one swaps its kind with another: no repository joins or leaves, the runner's list changes, the state of an opening goes
    await w.t.admin`update workspace_repositories set reading_state = '{"state":"kept"}'::jsonb where workspace_id = ${ws.id} and reading`
    const swapped = [...main.slice(0, 4), later[0]!]
    expect(await runners.setAgentWorkspaceRepositories(A(), ws.id, swapped, [main[4]!, ...later.slice(1)])).toEqual({ added: [], removed: [] })
    const after = await seen()
    expect(after.repositories.map((r) => r.fullName)).toEqual([...repos.names.slice(0, 4), repos.names[5]!])
    expect(after.readingRepositories).toHaveLength(7)
    expect(after.repositoriesVersion).not.toBe(first.repositoriesVersion)
    expect((await rows()).find((r) => r.id === later[0])).toMatchObject({ reading: false, state: null, position: 4 })
    expect((await rows()).find((r) => r.id === later[1])).toMatchObject({ reading: true, state: { state: 'kept' } })
    expect((await auditOf(A(), 'workspace.repositories_changed', ws.id)).map((r) => r.details)).toEqual([{ spec_project_id: specProjectId, added: [], removed: [], repositories: 12, on_demand: 7 }])

    // with none to open on demand the runner's record is what it was before (an older runner reads it too)
    expect(await runners.setAgentWorkspaceRepositories(A(), ws.id, swapped)).toEqual({ added: [], removed: expect.arrayContaining([main[4]!]) })
    expect(await seen()).not.toHaveProperty('readingRepositories')
    // 200 fit (positions end at 99 and are shared after it); a repeated or a 201st one does not
    await expect(runners.setAgentWorkspaceRepositories(A(), ws.id, swapped, Array.from({ length: 201 }, () => Bun.randomUUIDv7()))).rejects.toThrow(TypeError)
    await expect(runners.setAgentWorkspaceRepositories(A(), ws.id, swapped, [later[1]!, later[1]!])).rejects.toThrow(TypeError)
    const many = await repositories(A(), 120)
    expect((await runners.setAgentWorkspaceRepositories(A(), ws.id, swapped, many.ids)).added).toHaveLength(120)
    expect(Math.max(...(await rows()).map((r) => r.position))).toBe(99)
    expect((await seen()).readingRepositories).toHaveLength(120)
    expect(await runners.setAgentWorkspaceRepositories(A(), ws.id, swapped, many.ids)).toEqual({ added: [], removed: [] })
  }, 60_000)
})
