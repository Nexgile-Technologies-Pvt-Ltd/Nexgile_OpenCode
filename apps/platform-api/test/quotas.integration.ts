/**
 * Plans and quotas against PostgreSQL (PLT-11 steps 7 to 9): `quotas.check` (fields, boundaries, the default row
 * created once), every enforcement point under concurrency (the last workspace, the last running slot, the last seat,
 * the last storage bytes), resource classes, the monthly runner limit with its open part, AI spending (byok never
 * limited), `quota.exceeded` audited at most once an hour, limits below current use, and warnings and stops (80% and
 * 100% once, the grace notice and the stop 10 minutes later, a raised limit calling it off, PLATFORM_QUOTA_STOPS=off).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { createJobQueue, type OrgTx } from '@nexgile/db'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { createNotifier } from '../src/notifications/notify.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics, MetricsRegistry } from '../src/observability/metrics.ts'
import { registerSeatsHook } from '../src/modules/orgs/hooks.ts'
import { createRunnerServices, WorkspaceUnavailableError, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { insertWorkspace } from '../src/modules/runners/store.ts'
import { OBJECT_CLASSES, type ObjectClassRegistry } from '../src/modules/storage/classes.ts'
import { createMemoryStore } from '../src/modules/storage/local-stores.ts'
import { createObjectsService } from '../src/modules/storage/objects-service.ts'
import { createUsageServices, type UsageServices } from '../src/modules/usage/index.ts'
import type { LimitKey, LimitValue } from '../src/modules/usage/limits.ts'
import { assignPlan } from '../src/modules/usage/plans.ts'
import { evaluateLimits, runDueStops, STOP_DELAY_MS } from '../src/modules/usage/warnings.ts'
import { createOrg, addMember, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let cfg: PlatformConfig
let fake: FakeRunnerProvider
const capture = createCapturingLogger({ level: 'debug' })
const registry = new MetricsRegistry()
// A class that counts toward the storage quota (none on main does yet; SAG-02 adds knowledge files).
const CLASSES: ObjectClassRegistry = { ...OBJECT_CLASSES, quota_test: { ...OBJECT_CLASSES.dev_demo, countsTowardQuota: true } }

beforeAll(async () => {
  w = await orgsWorld()
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3 }, usage: { quotaStops: true } }
  fake = new FakeRunnerProvider()
})
afterAll(async () => {
  fake?.close()
  await w?.close()
})

interface Setup {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  usage: UsageServices
  runners: RunnerServices
  app: WorldApp
  repositoryId: string
}

let k = 0
/** An organisation of its own (owner, admin, editor), with usage and runner services wired as createDeps wires them. */
async function setup(opts: { stops?: boolean } = {}): Promise<Setup> {
  const tag = `q${++k}-${Date.now().toString(36)}`
  const owner = await w.signIn(uniqueEmail(`owner-${tag}`))
  const admin = await w.signIn(uniqueEmail(`admin-${tag}`))
  const editor = await w.signIn(uniqueEmail(`editor-${tag}`))
  const org = await createOrg(w, owner, `Quota ${tag}`, tag)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  const auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  const notifier = createNotifier({ authorizer: dbAuthorizer(w.t.db), encryptForOrg: (tx, c, p) => w.deps.keys.encryptForOrg(tx, c, p), now: () => w.clock.now })
  const config = { ...cfg, usage: { quotaStops: opts.stops ?? true } }
  const usage = createUsageServices({ config, db: w.t.db, auditSink, rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }), registry, logger: capture.logger, notifier, now: () => w.clock.now, classes: CLASSES })
  const runners = createRunnerServices({ config, db: w.t.db, logger: capture.logger, metrics: createHttpMetrics(), auditSink, keys: w.deps.keys, now: () => w.clock.now, provider: fake, inProcess: false, quota: usage.runnerQuota })
  const app = w.app({ config: { usage: config.usage }, deps: { runners, usage, auditSink } })
  return { org, owner, admin, editor, usage, runners, app, repositoryId: await repository(org.id) }
}

let r = 0
/** One repository of the organisation (a create names 1 to 5); as workspaces.integration inserts them. */
async function repository(orgId: string): Promise<string> {
  const inst = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++r + Math.floor(Math.random() * 1_000_000)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${`q${k}`}, ${`quota-${k}`}, 'organization', 'selected', ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${`qr${k}`}, ${`quota-${k}/repo`}, 'main', true, ${`https://github.com/quota-${k}/repo`}, ${`https://github.com/quota-${k}/repo.git`}, ${now})`
  return id
}

const inOrg = <T>(s: Setup, fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(s.org.id, fn)
const override = (s: Setup, overrides: Partial<Record<LimitKey, LimitValue>>, planId = 'default') => assignPlan({ db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, { org: s.org.id, planId, overrides, operator: 'test' })

let n = 0
async function workspace(s: Setup, o: { running?: boolean; resourceClass?: 'small' | 'medium' | 'large' } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  await inOrg(s, async (tx) => {
    await insertWorkspace(tx, { id, name: `q-${++n}`, ownerUserId: s.owner.userId, kind: 'interactive', specProjectId: null, resourceClass: o.resourceClass ?? 'small', idleStopMinutes: 30, timeZone: 'UTC', provider: 'fake', repositoryIds: [], ownerAccess: true, desiredReason: 'created', at: new Date(w.clock.now) })
    if (o.running === false) await tx.sql`update workspaces set desired_state = 'stopped', state = 'stopped' where id = ${id}`
  })
  return id
}
const create = (s: Setup, who: Person, body: Record<string, unknown> = {}) => s.app.call(who, 'POST', `/api/v1/orgs/${s.org.id}/workspaces`, { name: `ws-${++n}`, repositoryIds: [s.repositoryId], ...body })
const start = (s: Setup, who: Person, id: string) => s.app.call(who, 'POST', `/api/v1/orgs/${s.org.id}/workspaces/${id}/start`)
const recordSeconds = (s: Setup, quantity: number) =>
  inOrg(s, (tx) => s.usage.recorder.record(tx, { meter: 'runner.seconds', quantity, occurredAt: new Date(w.clock.now), source: 'test', idempotencyKey: Bun.randomUUIDv7(), dimensions: { resourceClass: 'small' } }))

describe('quotas.check', () => {
  test('fields at the boundaries: below, at, and without a limit; the default row is created once under concurrency', async () => {
    const s = await setup()
    // no org_plans row yet: two checks at once create one
    await Promise.all([inOrg(s, (tx) => s.usage.quotas.check(tx, 'workspaces.max')), inOrg(s, (tx) => s.usage.quotas.check(tx, 'workspaces.max'))])
    expect((await w.t.admin`select plan_id, assigned_by from org_plans where org_id = ${s.org.id}`) as unknown).toEqual([{ plan_id: 'default', assigned_by: 'system' }])
    await override(s, { 'workspaces.max': 2 })
    await workspace(s)
    expect(await inOrg(s, (tx) => s.usage.quotas.check(tx, 'workspaces.max'))).toEqual({ allowed: true, limit: 2, used: 1, remaining: 1, resetsAt: null })
    await workspace(s)
    expect(await inOrg(s, (tx) => s.usage.quotas.check(tx, 'workspaces.max'))).toEqual({ allowed: false, limit: 2, used: 2, remaining: 0, resetsAt: null })
    await override(s, { 'workspaces.max': null })
    expect(await inOrg(s, (tx) => s.usage.quotas.check(tx, 'workspaces.max'))).toMatchObject({ allowed: true, limit: null, remaining: null })
    const monthly = await inOrg(s, (tx) => s.usage.quotas.check(tx, 'runner.seconds.monthly'))
    expect(monthly.resetsAt).toMatch(/T00:00:00\.000Z$/)
  })
})

describe('enforcement points', () => {
  test('workspaces.max = 2 with one: ten concurrent creates make exactly one; nine answer 402 limitKey workspaces.max; audited once', async () => {
    const s = await setup()
    await override(s, { 'workspaces.max': 2, 'runners.running.max': 100 })
    await workspace(s)
    const people = [s.owner, s.admin, s.editor]
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => create(s, people[i % 3]!)))
    expect(answers.filter((a) => a.status === 201)).toHaveLength(1)
    const refused = answers.filter((a) => a.status === 402)
    expect(refused).toHaveLength(9)
    expect(refused[0]!.body.error).toMatchObject({ code: 'quota_exceeded', details: { limitKey: 'workspaces.max', limit: 2, used: 2, resetsAt: null } })
    expect((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${s.org.id}`)[0].n).toBe(2)
    expect((await w.t.admin`select count(*)::int as n from audit_events where org_id = ${s.org.id} and action = 'quota.exceeded'`)[0].n).toBe(1)
  })

  test('runners.running.max = 1 with one running: a start answers 402; only small allowed: a medium create answers 402; two starts racing for the last slot: one wins', async () => {
    const s = await setup()
    await override(s, { 'runners.running.max': 1 })
    await workspace(s, { running: true })
    const stopped = await workspace(s, { running: false })
    const r = await start(s, s.owner, stopped)
    expect([r.status, r.body.error?.details?.limitKey]).toEqual([402, 'runners.running.max'])
    await override(s, { 'runners.running.max': 100, 'runner.resource_classes': ['small'] })
    const medium = await create(s, s.owner, { resourceClass: 'medium' })
    expect([medium.status, medium.body.error?.details?.limitKey]).toEqual([402, 'runner.resource_classes'])
    const small = await create(s, s.owner, { resourceClass: 'small' })
    expect(small.status).toBe(201)
    // a workspace that has one is not given a size outside the list either, and keeps what it had
    const resize = (resourceClass: string) => s.app.call(s.owner, 'PATCH', `/api/v1/orgs/${s.org.id}/workspaces/${small.body.workspace.id}`, { resourceClass })
    const larger = await resize('large')
    expect([larger.status, larger.body.error?.details?.limitKey]).toEqual([402, 'runner.resource_classes'])
    expect((await resize('small')).body.workspace.resourceClass).toBe('small')
    // what a list of sizes offers (Threads work on), the smallest first
    const offered = () => inOrg(s, (tx) => s.app.deps.usage.runnerQuota.classes(tx))
    expect(await offered()).toEqual(['small'])
    await override(s, { 'runners.running.max': 100, 'runner.resource_classes': ['large', 'small'] })
    expect(await offered()).toEqual(['small', 'large'])
    expect((await resize('large')).body.workspace.resourceClass).toBe('large')
    // the race: running.max = 2 with one running and two stopped
    const t = await setup()
    await override(t, { 'runners.running.max': 2 })
    await workspace(t, { running: true })
    const [a, b] = [await workspace(t, { running: false }), await workspace(t, { running: false })]
    const both = await Promise.all([start(t, t.owner, a), start(t, t.admin, b)])
    expect(both.map((x) => x.status).sort()).toEqual([200, 402].sort())
  })

  test('above 100% of runner.seconds.monthly no workspace starts or wakes; below it does; the open, unrecorded part counts', async () => {
    const s = await setup()
    await override(s, { 'runner.seconds.monthly': 3600 })
    const stopped = await workspace(s, { running: false })
    await recordSeconds(s, 3600)
    const r = await start(s, s.owner, stopped)
    expect([r.status, r.body.error?.details?.limitKey]).toEqual([402, 'runner.seconds.monthly'])
    expect(r.body.error.details.resetsAt).toMatch(/T00:00:00\.000Z$/)
    // a wake (the gateway's connect, PLT-15's GitHub events) is refused the same way: WorkspaceUnavailableError('quota'),
    // which the gateway closes with 4102 `workspace_quota` (src/modules/gateway/index.ts, ensureRunner)
    const woke = await s.runners.wake(s.org.id, stopped, 'connect', { actor: { type: 'user', id: s.editor.userId } }).then(
      () => 'woken',
      (e: unknown) => (e instanceof WorkspaceUnavailableError ? `unavailable:${e.reason}` : String(e)),
    )
    expect(woke).toBe('unavailable:quota')
    expect((await w.t.admin`select desired_state from workspaces where id = ${stopped}`)[0].desired_state).toBe('stopped')
    await override(s, { 'runner.seconds.monthly': 100_000 })
    expect((await start(s, s.owner, stopped)).status).toBe(200)
    // an instance running for 30 minutes of this hour, nothing recorded yet
    const t = await setup()
    const ws = await workspace(t, { running: true })
    const hour = Math.floor(w.clock.now / 3_600_000) * 3_600_000
    await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, started_at, last_heartbeat_at)
      values (${Bun.randomUUIDv7()}, ${t.org.id}, ${ws}, 'small', 'test', ${new Date(Math.max(hour, w.clock.now - 1_800_000))}, ${new Date(w.clock.now)})`
    const plan = await inOrg(t, (tx) => t.usage.quotas.planOf(tx))
    const used = await inOrg(t, (tx) => t.usage.quotas.used(tx, 'runner.seconds.monthly', plan))
    expect(used).toBeGreaterThan(0)
    expect(used).toBeLessThanOrEqual(1800 + 3600)
    // Usage and plan shows the same time that its percent is of, not the recorded part ("0 min" beside "93%")
    await override(t, { 'runner.seconds.monthly': 7200 })
    const summary = await t.app.call(t.owner, 'GET', `/api/v1/orgs/${t.org.id}/usage/summary`)
    const meter = summary.body.meters.find((m: { meter: string }) => m.meter === 'runner.seconds')
    expect(meter).toMatchObject({ used, limit: 7200, percent: Math.floor((used * 100) / 7200) })
  })

  test('members.max: two invitations for the last seat at once, one is refused 402 (PLT-04 through the registered hook)', async () => {
    const s = await setup()
    const remove = registerSeatsHook(s.usage.seatsHook)
    try {
      await override(s, { 'members.max': 4 }) // 3 members, one seat left
      const both = await Promise.all([
        s.app.call(s.owner, 'POST', `/api/v1/orgs/${s.org.id}/invitations`, { email: uniqueEmail('seat-a', 'elsewhere.test'), role: 'viewer' }),
        s.app.call(s.admin, 'POST', `/api/v1/orgs/${s.org.id}/invitations`, { email: uniqueEmail('seat-b', 'elsewhere.test'), role: 'viewer' }),
      ])
      expect(both.map((a) => a.status).sort()).toEqual([201, 402])
      // PLT-04's own 402 (the invite page reads details.limit, the Members page the plan's number, #1139), with the
      // audit row of every limit
      expect(both.find((a) => a.status === 402)!.body.error.details).toEqual({ limit: 'members', max: 4 })
      expect((await w.t.admin`select details from audit_events where org_id = ${s.org.id} and action = 'quota.exceeded'`) as unknown).toEqual([{ details: { limit_name: 'members.max', limit: 4, used: 4 } }])
    } finally {
      remove()
    }
  })

  test('storage.bytes.max: two uploads at once for the last bytes, one gets a signed URL, the other 402 storage.bytes.max', async () => {
    const s = await setup()
    await override(s, { 'storage.bytes.max': 1500 })
    const objects = createObjectsService({ db: w.t.db, store: createMemoryStore({ baseUrl: cfg.publicUrl, now: () => w.clock.now }), env: 'test', queue: createJobQueue(w.t.db), classes: CLASSES, quota: s.usage.quotas.storagePolicy(CLASSES), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), now: () => w.clock.now })
    const upload = (name: string) =>
      inOrg(s, (tx) => objects.createUpload(tx, { orgId: s.org.id, class: 'quota_test', fileName: name, contentType: 'text/plain', sizeBytes: 1000, sha256: createHash('sha256').update(name).digest('hex'), createdBy: s.owner.userId })).then(
        () => 'signed',
        (e) => (e?.details?.limitKey as string) ?? String(e),
      )
    expect((await Promise.all([upload('a.txt'), upload('b.txt')])).sort()).toEqual(['signed', 'storage.bytes.max'])
  })

  test('AI spending: byok usage is recorded and never limited; platform usage counts', async () => {
    const s = await setup()
    await override(s, { 'ai.cost_estimate_microusd.monthly': 1000 })
    const cost = (kind: 'byok' | 'platform', quantity: number) =>
      inOrg(s, (tx) => s.usage.recorder.record(tx, { meter: 'ai.cost_estimate_microusd', quantity, occurredAt: new Date(w.clock.now), source: 'test', idempotencyKey: Bun.randomUUIDv7(), dimensions: { model: 'm', connectionKind: kind } }))
    await cost('byok', 1_000_000)
    expect((await inOrg(s, (tx) => s.usage.quotas.check(tx, 'ai.cost_estimate_microusd.monthly'))).allowed).toBe(true)
    await cost('platform', 1000)
    expect(await inOrg(s, (tx) => s.usage.quotas.check(tx, 'ai.cost_estimate_microusd.monthly'))).toMatchObject({ allowed: false, used: 1000 })
  })

  test('quota.exceeded is audited at most once an hour per organisation and limit', async () => {
    const s = await setup()
    await override(s, { 'workspaces.max': 0 })
    for (let i = 0; i < 11; i += 1) expect((await create(s, [s.owner, s.admin, s.editor][i % 3]!)).status).toBe(402)
    expect((await w.t.admin`select count(*)::int as n from audit_events where org_id = ${s.org.id} and action = 'quota.exceeded'`)[0].n).toBe(1)
    expect(capture.entries().filter((e) => e.event === 'quota_refused' && e.org_id === s.org.id)).toHaveLength(11)
    // the next clock hour
    w.clock.now = (Math.floor(w.clock.now / 3_600_000) + 1) * 3_600_000 + 60_000
    expect((await create(s, s.owner)).status).toBe(402)
    expect((await w.t.admin`select count(*)::int as n from audit_events where org_id = ${s.org.id} and action = 'quota.exceeded'`)[0].n).toBe(2)
  })

  test('a limit below what is used deletes and stops nothing; new creates and starts are refused', async () => {
    const s = await setup()
    for (let i = 0; i < 3; i += 1) await workspace(s, { running: true })
    await override(s, { 'workspaces.max': 1, 'runners.running.max': 1 })
    expect((await create(s, s.owner)).status).toBe(402)
    expect((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${s.org.id} and desired_state = 'running'`)[0].n).toBe(3)
  })
})

describe('warnings and stops', () => {
  const quotaRows = async (s: Setup) =>
    ((await w.t.admin`select user_id, payload->>'threshold' as threshold from notifications where org_id = ${s.org.id} and type = 'quota.warning' order by created_at, user_id`) as Array<{ user_id: string; threshold: string }>)

  test('whoever manages two organisations is warned by each of them', async () => {
    const [one, two] = [await setup(), await setup()]
    await addMember(w, two.org.id, one.admin, 'admin')
    for (const s of [one, two]) {
      await override(s, { 'runner.seconds.monthly': 1000 })
      await recordSeconds(s, 800)
      expect((await inOrg(s, (tx) => evaluateLimits(s.usage.warningDeps, tx))).notices).toBe(1)
      expect((await quotaRows(s)).map((r) => r.user_id)).toContain(one.admin.userId)
    }
  })

  test('80% and 100% warn the owners and admins once each; past 110% a final notice, and 10 minutes later running workspaces stop with reason quota', async () => {
    const s = await setup()
    await override(s, { 'runner.seconds.monthly': 1000 })
    const running = await workspace(s, { running: true })
    const deps = s.usage.warningDeps
    await recordSeconds(s, 800)
    expect((await inOrg(s, (tx) => evaluateLimits(deps, tx))).notices).toBe(1)
    expect((await inOrg(s, (tx) => evaluateLimits(deps, tx))).notices).toBe(0)
    let rows = await quotaRows(s)
    expect(rows.map((r) => r.user_id).sort()).toEqual([s.owner.userId, s.admin.userId].sort())
    expect(rows.every((r) => r.threshold === '80')).toBe(true)
    await recordSeconds(s, 200)
    expect((await inOrg(s, (tx) => evaluateLimits(deps, tx))).notices).toBe(1)
    // two checks at once past the grace: one final notice per person
    await recordSeconds(s, 150)
    const twice = await Promise.all([inOrg(s, (tx) => evaluateLimits(deps, tx)), inOrg(s, (tx) => evaluateLimits(deps, tx))])
    expect(twice.reduce((a, b) => a + b.stopsScheduled, 0)).toBe(1)
    rows = await quotaRows(s)
    expect(rows.filter((r) => r.threshold === 'grace').map((r) => r.user_id).sort()).toEqual([s.owner.userId, s.admin.userId].sort())
    expect(rows.filter((r) => r.user_id === s.editor.userId)).toEqual([])
    // not yet: the 10 minutes are not over
    expect(await runDueStops({ ...deps, runners: s.runners })).toBe(0)
    w.clock.now += STOP_DELAY_MS + 1000
    expect(await runDueStops({ ...deps, runners: s.runners })).toBe(1)
    expect((await w.t.admin`select desired_state, desired_reason from workspaces where id = ${running}`) as unknown).toEqual([{ desired_state: 'stopped', desired_reason: 'quota' }])
    expect(capture.entries().find((e) => e.event === 'quota_stop' && e.org_id === s.org.id)).toMatchObject({ limit_name: 'runner.seconds.monthly', workspace_ids: [running] })
    expect(registry.render()).toContain('quota_stops_total')
  })

  test('use that passes 80%, 100% and the grace at once is one notice; after a stop was called off or carried out, passing the raised limit warns and stops again', async () => {
    const s = await setup()
    const running = await workspace(s, { running: true })
    const evaluate = () => inOrg(s, (tx) => evaluateLimits(s.usage.warningDeps, tx))
    const due = () => runDueStops({ ...s.usage.warningDeps, runners: s.runners })
    const told = async () => (await quotaRows(s)).filter((r) => r.user_id === s.owner.userId).map((r) => r.threshold)
    await recordSeconds(s, 1000)
    await override(s, { 'runner.seconds.monthly': 1000 })
    expect(await evaluate()).toMatchObject({ notices: 1, stopsScheduled: 0 })
    expect(await told()).toEqual(['100'])
    await override(s, { 'runner.seconds.monthly': 500 })
    expect(await evaluate()).toMatchObject({ notices: 1, stopsScheduled: 1 })
    expect(await told()).toEqual(['100', 'grace'])
    // called off, then passed again: nobody's workspace stops without a word
    await override(s, { 'runner.seconds.monthly': 5000 })
    expect(await evaluate()).toMatchObject({ notices: 0, stopsCancelled: 1 })
    w.clock.now += 1000
    await override(s, { 'runner.seconds.monthly': 500 })
    expect(await evaluate()).toMatchObject({ notices: 1, stopsScheduled: 1 })
    expect(await told()).toEqual(['100', 'grace', 'grace'])
    w.clock.now += STOP_DELAY_MS + 1000
    expect(await due()).toBe(1)
    // the limit is raised after the stop, and passed as well
    await override(s, { 'runner.seconds.monthly': 5000 })
    expect(await evaluate()).toMatchObject({ notices: 0, stopsCancelled: 0 })
    await w.t.admin`update workspaces set desired_state = 'running' where id = ${running}`
    await override(s, { 'runner.seconds.monthly': 500 })
    expect(await evaluate()).toMatchObject({ notices: 1, stopsScheduled: 1 })
    expect(await told()).toEqual(['100', 'grace', 'grace', 'grace'])
    w.clock.now += STOP_DELAY_MS + 1000
    expect(await due()).toBe(1)
  })

  test('raising the limit during the 10 minutes calls the stop off; grace 0 stops at 100%; PLATFORM_QUOTA_STOPS=off never stops', async () => {
    const s = await setup()
    await override(s, { 'runner.seconds.monthly': 1000, 'quota.grace_percent': 0 })
    const running = await workspace(s, { running: true })
    await recordSeconds(s, 1000)
    expect((await inOrg(s, (tx) => evaluateLimits(s.usage.warningDeps, tx))).stopsScheduled).toBe(1)
    await override(s, { 'runner.seconds.monthly': 5000, 'quota.grace_percent': 0 })
    expect((await inOrg(s, (tx) => evaluateLimits(s.usage.warningDeps, tx))).stopsCancelled).toBe(1)
    w.clock.now += STOP_DELAY_MS + 1000
    expect(await runDueStops({ ...s.usage.warningDeps, runners: s.runners })).toBe(0)
    expect((await w.t.admin`select desired_state from workspaces where id = ${running}`)[0].desired_state).toBe('running')

    const off = await setup({ stops: false })
    await override(off, { 'runner.seconds.monthly': 1000 })
    const keeps = await workspace(off, { running: true })
    await recordSeconds(off, 2000)
    await inOrg(off, (tx) => evaluateLimits(off.usage.warningDeps, tx))
    w.clock.now += STOP_DELAY_MS + 1000
    expect(await runDueStops({ ...off.usage.warningDeps, runners: off.runners })).toBe(0)
    expect((await w.t.admin`select desired_state from workspaces where id = ${keeps}`)[0].desired_state).toBe('running')
    expect(capture.entries().some((e) => e.event === 'quota_stop_skipped' && e.org_id === off.org.id)).toBe(true)
  })
})
