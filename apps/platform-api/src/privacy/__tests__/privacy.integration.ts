/**
 * Deletion, restore and retention against PostgreSQL (OPS-07 M1): an organisation deleted, restored within the 7 days,
 * deleted again and hard deleted by the `privacy.deletion` job (runners, volumes and snapshots with the fake provider,
 * objects, secrets, the GitHub App installation on OPS-01's fake GitHub, every row) while Globex, the control, keeps
 * every row; `DELETE /api/v1/me` (401, 409 `sole_owner`, 202) and the person's deletion; a workspace's request; a
 * request resumed after a crash; the retention job; support's `admin delete`; and the audit rows of each request.
 *
 * The job runs in the test (`runDueDeletions` with the world's fake clock moved past `hardDeleteAfter`), so every
 * step happens when the test chose. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { createAuditSink } from '../../audit/sink.ts'
import { runAdmin } from '../../admin/cli.ts'
import { testConfig, type PlatformConfig } from '../../config.ts'
import { registerApiTokenHooks } from '../../modules/api-tokens/hooks.ts'
import { JobRegistry } from '../../jobs/registry.ts'
import { orgDeletedHooks } from '../../modules/orgs/hooks.ts'
import { registerOrgJobs } from '../../modules/orgs/jobs.ts'
import { registerRunnerHooks } from '../../modules/runners/hooks.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { registerRunnerJobs } from '../../modules/runners/jobs.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import type { SnapshotRef, VolumeSnapshots } from '../../modules/runners/volume-snapshots.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createHttpMetrics, MetricsRegistry } from '../../observability/metrics.ts'
import { MemoryEmailProvider } from '../../notifications/email/providers/memory.ts'
import { ACCOUNT_DELETED_EMAIL_JOB, sendAccountDeletedEmail } from '../account-email.ts'
import { claimNext, runDueDeletions, type DeletionDeps } from '../deletion-job.ts'
import { privacyMetricsFor } from '../metrics.ts'
import { DAY_MS } from '../requests.ts'
import { runRetention, type RetentionDeps } from '../retention-job.ts'
import { auditLeft, auditRows } from '../../../test/helpers/audit-rows.ts'
import { githubWorld, type GitHubWorld } from '../../../test/helpers/github-world.ts'
import { addMember, createOrg, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'

let gw: GitHubWorld
let w: OrgsWorld
let app: WorldApp
let cfg: PlatformConfig
let fake: FakeRunnerProvider
let runners: RunnerServices
let snapshots: MemorySnapshots
let deletion: DeletionDeps
let removers: Array<() => void> = []
const captured = createCapturingLogger({ env: 'test', version: 'test' })
let n = 0

/** OPS-06's snapshots of the fake provider's volumes, in memory: two regions per volume. */
class MemorySnapshots implements VolumeSnapshots {
  readonly byVolume = new Map<string, SnapshotRef[]>()
  async snapshotVolume(volumeRef: string): Promise<SnapshotRef> {
    const list = this.byVolume.get(volumeRef) ?? []
    const snap: SnapshotRef = { id: `snap-${++n}`, volumeRef, takenAt: new Date(w.clock.now).toISOString(), region: list.length % 2 === 0 ? 'local' : 'backup', reason: 'stop' }
    this.byVolume.set(volumeRef, [snap, ...list])
    return snap
  }
  async restoreVolume(): Promise<{ volumeRef: string }> {
    throw new Error('not used')
  }
  async listSnapshots(volumeRef: string): Promise<SnapshotRef[]> {
    return [...(this.byVolume.get(volumeRef) ?? [])]
  }
  async deleteSnapshot(id: string): Promise<void> {
    for (const [ref, list] of this.byVolume) this.byVolume.set(ref, list.filter((s) => s.id !== id))
  }
  async copySnapshotToRegion(): Promise<SnapshotRef> {
    throw new Error('not used')
  }
  count(volumeRef: string): number {
    return this.byVolume.get(volumeRef)?.length ?? 0
  }
}

beforeAll(async () => {
  gw = await githubWorld()
  w = gw.w
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3, volumeRetentionDays: 7, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  fake = new FakeRunnerProvider()
  const auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  runners = createRunnerServices({ config: cfg, db: w.t.db, logger: captured.logger, metrics: createHttpMetrics(), auditSink, keys: w.deps.keys, now: () => w.clock.now, provider: fake, inProcess: false })
  app = w.app({ config: { runners: cfg.runners }, deps: { runners } })
  removers = [registerRunnerHooks({ runners, auditSink, logger: captured.logger }), registerApiTokenHooks({ auditSink, logger: captured.logger })]
  snapshots = new MemorySnapshots()
  deletion = {
    db: w.t.db,
    config: { ...app.deps.config, runners: cfg.runners },
    logger: captured.logger,
    auditSink,
    now: () => w.clock.now,
    runners,
    snapshots,
    storageDeletion: app.deps.storageDeletion,
    keys: app.deps.keys,
    git: app.deps.git,
    metrics: privacyMetricsFor(new MetricsRegistry()),
  }
})

afterAll(async () => {
  for (const r of removers) r()
  fake?.close()
  await gw?.close()
})

// ---- helpers ----

const orgPath = (orgId: string, tail = '') => `/api/v1/orgs/${orgId}${tail}`

/** A new session for `p` (a sign-in within the last 5 minutes, which deletion and restore need). */
async function fresh(p: Person): Promise<Person> {
  return app.signIn(p.email)
}

async function person(tag: string): Promise<Person> {
  return app.signIn(uniqueEmail(tag, 'privacy.test'))
}

/** Repositories of a GitHub installation inserted as PLT-05's sync would (external id `5_000_000 + n`). */
async function repositories(orgId: string): Promise<string[]> {
  const inst = Bun.randomUUIDv7()
  const k = ++n
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(5_000_000 + k)}, ${`acct-${k}`}, 'organization', 'selected', ${at}, ${at})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(6_000_000 + k)}, ${`acct-${k}/repo`}, 'main', true, ${`https://github.com/acct-${k}/repo`}, ${`https://github.com/acct-${k}/repo.git`}, ${at})`
  return [id]
}

/** A wiki of `repositoryId` with a page, one part that `person` wrote, a run that they asked for, and their organisation settings (WIS-3). */
async function wiki(orgId: string, repositoryId: string, person: Person): Promise<{ pageId: string; sectionId: string }> {
  const [pageId, sectionId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const at = new Date(w.clock.now)
  const commit = 'a'.repeat(40)
  await w.t.admin.begin(async (sql) => {
    await sql`insert into org_wiki_settings (org_id, updated_by) values (${orgId}, ${person.userId})`
    await sql`insert into repository_wikis (org_id, repository_id, commit_sha, checked_at, created_by) values (${orgId}, ${repositoryId}, ${commit}, ${at}, ${person.userId})`
    await sql`insert into repository_wiki_pages (id, org_id, repository_id, slug, kind, title, position, commit_sha, checked_at, written_at, written_for)
      values (${pageId}, ${orgId}, ${repositoryId}, 'start-here', 'overview', 'Start here', 0, ${commit}, ${at}, ${at}, 'x')`
    await sql`insert into repository_wiki_sections (id, org_id, page_id, position, heading, body, by_hand, written_by, written_at)
      values (${sectionId}, ${orgId}, ${pageId}, 0, 'What only we know', 'Ask the office first.', true, ${person.userId}, ${at})`
    await sql`insert into repository_wiki_runs (id, org_id, repository_id, kind, state, requested_by, ended_at) values (${Bun.randomUUIDv7()}, ${orgId}, ${repositoryId}, 'first', 'done', ${person.userId}, ${at})`
  })
  return { pageId, sectionId }
}

async function settle(orgId: string, id: string): Promise<string> {
  let result = ''
  for (let i = 0; i < 20; i++) {
    result = await runners.reconciler!.reconcileOne(orgId, id)
    if (result === 'settled' || result === 'gone') return result
    w.clock.now += 1000
  }
  return result
}

/** A running workspace of `owner` in `orgId`, with a snapshot of its volume in two regions. */
async function workspace(owner: Person, orgId: string): Promise<{ id: string; volumeRef: string }> {
  const res = await app.call(owner, 'POST', orgPath(orgId, '/workspaces'), { name: `ws-${++n}`, repositoryIds: await repositories(orgId) })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  expect(await settle(orgId, id)).toBe('settled')
  const volumeRef = fake.volumeRefOf(id)
  await snapshots.snapshotVolume(volumeRef)
  await snapshots.snapshotVolume(volumeRef)
  return { id, volumeRef }
}

/** An object of `orgId` in the memory store with its row. */
async function storedObject(orgId: string, createdBy: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  const key = `orgs/${orgId}/dev_demo/${id}`
  await app.deps.objectStore.put('objects', key, new TextEncoder().encode('hello'), { contentType: 'text/plain' })
  await w.t.admin`
    insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state, created_by, created_at, ready_at)
    values (${id}, ${orgId}, 'dev_demo', 'objects', ${key}, 'notes.txt', 'text/plain', 5, 'ready', ${createdBy}, ${new Date(w.clock.now)}, ${new Date(w.clock.now)})`
  return key
}

interface OrgWorld {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  ws: { id: string; volumeRef: string }
  objectKey: string
}

/** An organisation with an owner, an admin and an editor, a running workspace, an object, a secret and a service token. */
async function populated(tag: string): Promise<OrgWorld> {
  const owner = await person(`${tag}-owner`)
  const org = await createOrg(app, owner, `${tag} Corp`, `${tag}-${Date.now().toString(36)}-${++n}`)
  const admin = await person(`${tag}-admin`)
  const editor = await person(`${tag}-editor`)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  const ws = await workspace(owner, org.id)
  const objectKey = await storedObject(org.id, owner.userId)
  await wiki(org.id, (await repositories(org.id))[0]!, owner)
  const secret = await app.call(owner, 'PUT', orgPath(org.id, '/secrets/DEPLOY_KEY'), { value: `value-${tag}-${n}`, kind: 'env' })
  expect(secret.status).toBeLessThan(300)
  const token = await app.call(owner, 'POST', orgPath(org.id, '/api-tokens'), { name: 'ci', scopes: ['org:read'], role: 'viewer' })
  expect(token.status).toBe(201)
  return { org, owner, admin, editor, ws, objectKey }
}

async function runOrgDeletedHooks(orgId: string): Promise<void> {
  for (const [, hook] of orgDeletedHooks()) await hook(orgId, { db: w.t.db, log: captured.logger, now: () => new Date(w.clock.now) })
}

/** Runs the queued jobs of `kind` of `orgId` that are due on the test's clock, as the worker would; returns how many. */
async function runDueJobs(kind: string, orgId: string): Promise<number> {
  const registry = new JobRegistry()
  registerOrgJobs(registry)
  registerRunnerJobs(registry, { runners, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) })
  const due = (await w.t.admin`
    update jobs set status = 'done', finished_at = now() where kind = ${kind} and org_id = ${orgId} and status = 'queued' and run_at <= greatest(now(), ${new Date(w.clock.now)}::timestamptz)
    returning id, payload`) as Array<{ id: string; payload: Record<string, unknown> }>
  for (const job of due) {
    await registry.get(kind)!.handler(job.payload, {
      jobId: job.id,
      kind,
      orgId,
      attempt: 1,
      maxAttempts: 8,
      log: captured.logger,
      signal: new AbortController().signal,
      db: w.t.db,
      queue: createJobQueue(w.t.db),
      now: () => new Date(w.clock.now),
    })
  }
  return due.length
}

async function deleteOrg(o: OrgWorld): Promise<Answer> {
  const owner = await fresh(o.owner)
  return app.call(owner, 'DELETE', orgPath(o.org.id), { confirmSlug: o.org.slug })
}

async function request(id: string): Promise<Record<string, any>> {
  const [r] = (await w.t.admin`select * from deletion_requests where id = ${id}`) as Array<Record<string, any>>
  return r!
}

/** Every table with an `org_id` column and how many rows it holds for `orgId` (only those above zero). */
async function rowsOf(orgId: string): Promise<Record<string, number>> {
  const tables = (await w.t.admin`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'org_id' order by 1`) as Array<{ table_name: string }>
  const out: Record<string, number> = {}
  for (const { table_name } of tables) {
    const [r] = (await w.t.admin.unsafe(`select count(*)::int as n from "${table_name}" where org_id = $1`, [orgId])) as Array<{ n: number }>
    if (r!.n > 0) out[table_name] = r!.n
  }
  const [o] = (await w.t.admin`select count(*)::int as n from organizations where id = ${orgId}`) as Array<{ n: number }>
  if (o!.n > 0) out.organizations = o!.n
  return out
}

/** Rows of every table whose uuid column holds `userId`, but the audit log, the activity feed and deletion requests. */
async function rowsNaming(userId: string): Promise<string[]> {
  const cols = (await w.t.admin`
    select table_name, column_name from information_schema.columns
    where table_schema = 'public' and data_type = 'uuid' and table_name not in ('audit_events', 'activity_events', 'deletion_requests')
    order by 1, 2`) as Array<{ table_name: string; column_name: string }>
  const out: string[] = []
  for (const c of cols) {
    const [r] = (await w.t.admin.unsafe(`select count(*)::int as n from "${c.table_name}" where "${c.column_name}" = $1`, [userId])) as Array<{ n: number }>
    if (r!.n > 0) out.push(`${c.table_name}.${c.column_name}`)
  }
  return out
}

const sweepAt = (at: number, only?: string) => runDueDeletions(deletion, new Date(at), captured.logger, only ? { only } : {})

// ---- organisations ----

describe('an organisation that is restored and deleted again', () => {
  const activeTokens = async (orgId: string) => (await w.t.admin`select name from api_tokens where org_id = ${orgId} and revoked_at is null order by name`).map((t: { name: string }) => t.name)
  const stateOf = async (id: string) => (await w.t.admin`select state from workspaces where id = ${id}`)[0].state as string

  test('the second deletion ends its tokens and workspaces like the first, and keeps the files for the whole time after it', async () => {
    const o = await populated('twice')
    expect((await deleteOrg(o)).status).toBe(202)
    expect(await runDueJobs('org.on_deleted', o.org.id)).toBe(1)
    expect(await settle(o.org.id, o.ws.id)).toBe('settled')
    expect(await activeTokens(o.org.id)).toEqual([])

    // Restored on the third day, used again, and deleted again on the sixth
    w.clock.now += 3 * DAY_MS
    expect((await app.call(await fresh(o.owner), 'POST', orgPath(o.org.id, '/restore'))).status).toBe(200)
    expect((await app.call(await fresh(o.owner), 'POST', orgPath(o.org.id, '/api-tokens'), { name: 'ci-2', scopes: ['org:read'], role: 'viewer' })).status).toBe(201)
    expect((await app.call(await fresh(o.owner), 'POST', orgPath(o.org.id, `/workspaces/${o.ws.id}/start`))).status).toBeLessThan(300)
    expect(await settle(o.org.id, o.ws.id)).toBe('settled')
    expect(await stateOf(o.ws.id)).toBe('running')
    w.clock.now += 3 * DAY_MS
    const second = await deleteOrg(o)
    expect(second.status).toBe(202)
    expect(await runDueJobs('org.on_deleted', o.org.id)).toBe(1)
    expect(await activeTokens(o.org.id)).toEqual([])
    expect(await settle(o.org.id, o.ws.id)).toBe('settled')
    expect(await stateOf(o.ws.id)).toBe('deleted')

    // The volume job of the first deletion comes due on the eighth day: the owners can still restore, so nothing goes
    w.clock.now += 2 * DAY_MS
    expect(await runDueJobs('runner.volume_delete', o.org.id)).toBe(1)
    expect(fake.volumes.has(o.ws.volumeRef)).toBe(true)
    w.clock.now += 6 * DAY_MS
    expect(await runDueJobs('runner.volume_delete', o.org.id)).toBe(1)
    expect(fake.volumes.has(o.ws.volumeRef)).toBe(false)
    expect(await sweepAt(w.clock.now, second.body.requestId)).toMatchObject({ done: 1, failed: 0 })
  })

  test('restored before the deletion work ran: nothing of the organisation is ended', async () => {
    const o = await populated('quick')
    expect((await deleteOrg(o)).status).toBe(202)
    expect((await app.call(await fresh(o.owner), 'POST', orgPath(o.org.id, '/restore'))).status).toBe(200)
    expect(await runDueJobs('org.on_deleted', o.org.id)).toBe(1)
    expect(await activeTokens(o.org.id)).toEqual(['ci'])
    await settle(o.org.id, o.ws.id)
    expect(await stateOf(o.ws.id)).toBe('running')
  })

  test('an organisation with 2,000 workspaces is deleted like a small one, with the volume of each', async () => {
    const today = w.clock.now
    const o = await populated('large')
    const volume = (i: number) => `vol-large-${o.ws.id}-${i}-${'x'.repeat(120)}`
    const more = Array.from({ length: 1_999 }, (_, i) => ({ id: Bun.randomUUIDv7(), name: `Workspace ${i}`, volume: volume(i) }))
    for (const m of more) fake.volumes.set(m.volume, new Map())
    await w.t.admin`
      insert into workspaces
      select (jsonb_populate_record(w, jsonb_build_object('id', m->>'id', 'name', m->>'name', 'volume_ref', m->>'volume', 'state', 'stopped', 'provider_ref', null))).*
        from workspaces w, jsonb_array_elements(${JSON.stringify(more)}::text::jsonb) m where w.id = ${o.ws.id}`
    const gone = await deleteOrg(o)
    expect(gone.status).toBe(202)
    expect((await request(gone.body.requestId)).targets.workspaces).toHaveLength(2_000)
    expect(await runDueJobs('org.on_deleted', o.org.id)).toBe(1)
    // The rows forget their volumes before the time is over; the request still knows them
    await w.t.admin`update workspaces set volume_ref = null where org_id = ${o.org.id}`
    w.clock.now = new Date(gone.body.hardDeleteAfter).getTime() + 60_000
    expect(await sweepAt(w.clock.now, gone.body.requestId)).toMatchObject({ done: 1, failed: 0 })
    expect((await request(gone.body.requestId)).steps.runners.result).toMatchObject({ workspaces: 2_000 })
    expect(more.filter((m) => fake.volumes.has(m.volume))).toEqual([])
    expect(await rowsOf(o.org.id)).toEqual({})
    w.clock.now = today
  }, 60_000)
})

describe('deleting and restoring an organisation', () => {
  let acme: OrgWorld
  let globex: OrgWorld
  let first: Answer

  beforeAll(async () => {
    acme = await populated('acme')
    globex = await populated('globex')
    // Acme's real GitHub App installation (installation 42 on the fake), which the hard delete uninstalls.
    const installed = await gw.install(await fresh(acme.owner), acme.org.id)
    expect(installed.location).toContain('installed')
  })

  test('DELETE answers 202 with the request and its hard-delete date, 7 days later; access stops; every owner gets the email', async () => {
    const before = w.clock.now
    first = await deleteOrg(acme)
    expect(first.status).toBe(202)
    const { deletedAt, requestId, hardDeleteAfter } = first.body
    expect(new Date(hardDeleteAfter).getTime() - new Date(deletedAt).getTime()).toBe(7 * DAY_MS)
    expect(new Date(deletedAt).getTime()).toBeGreaterThanOrEqual(before)
    const r = await request(requestId)
    expect(r).toMatchObject({ subject_type: 'org', subject_id: acme.org.id, subject_org_id: acme.org.id, requested_by: acme.owner.userId, source: 'api', status: 'scheduled' })
    // Its workspaces and volumes are recorded, so they are found after PLT-07 clears volume_ref.
    expect(r.targets.workspaces).toEqual([{ orgId: acme.org.id, workspaceId: acme.ws.id, volumeRef: acme.ws.volumeRef }])
    expect((await app.call(await fresh(acme.owner), 'GET', orgPath(acme.org.id))).status).toBe(404)
    expect((await app.call(await fresh(acme.editor), 'GET', orgPath(acme.org.id, '/workspaces'))).status).toBe(404)
    // The email to the owners (the admin and the editor get none), with the date and the restore link's org id.
    const emails = (await w.t.admin`select user_id, template, data from email_outbox where org_id = ${acme.org.id} and template = 'org.deletion_scheduled'`) as Array<{ user_id: string; data: Record<string, unknown> }>
    expect(emails.map((e) => e.user_id)).toEqual([acme.owner.userId])
    expect(JSON.stringify(emails[0]?.data)).toContain(hardDeleteAfter)
    // The audit row names the request, never a name or an email.
    const audit = await auditRows(w.t.admin, acme.org.id, 'privacy.deletion_requested')
    expect(audit.map((a) => [a.actor_type, a.actor_id, a.target_type, a.target_id, a.details])).toEqual([
      ['user', acme.owner.userId, 'organization', acme.org.id, { request_id: requestId, subject_type: 'org', source: 'api', hard_delete_after: hardDeleteAfter }],
    ])
    expect(JSON.stringify(audit)).not.toContain(acme.owner.email)
    expect(JSON.stringify(audit)).not.toContain('acme Corp')
    // PLT-04's hooks stop its runners (the volume is kept for the 7 days).
    await runOrgDeletedHooks(acme.org.id)
    expect(await settle(acme.org.id, acme.ws.id)).toBe('settled')
    expect((await w.t.admin`select state from workspaces where id = ${acme.ws.id}`)[0].state).toBe('deleted')
    expect(fake.volumes.has(acme.ws.volumeRef)).toBe(true)
  })

  test('restore: owner only, with a recent sign-in; within the 7 days it brings back access and the workspace with its volume', async () => {
    const path = orgPath(acme.org.id, '/restore')
    const admin = await fresh(acme.admin)
    expect((await app.call(admin, 'POST', path)).status).toBe(403)
    const owner = await fresh(acme.owner)
    w.clock.now += 6 * 60_000
    const stale = await app.call(owner, 'POST', path)
    expect([stale.status, stale.body.error?.code]).toEqual([401, 'reauth_required'])
    w.clock.now += 2 * DAY_MS
    const res = await app.call(await fresh(acme.owner), 'POST', path)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ orgId: acme.org.id, requestId: first.body.requestId })
    expect((await app.call(await fresh(acme.editor), 'GET', orgPath(acme.org.id))).status).toBe(200)
    expect(await request(first.body.requestId)).toMatchObject({ status: 'cancelled' })
    const [ws] = (await w.t.admin`select state, desired_state, desired_reason, state_reason, deleted_at from workspaces where id = ${acme.ws.id}`) as Array<Record<string, unknown>>
    expect(ws).toEqual({ state: 'stopped', desired_state: 'stopped', desired_reason: 'org_restored', state_reason: 'org_restored', deleted_at: null })
    expect(fake.volumes.has(acme.ws.volumeRef)).toBe(true)
    expect((await w.t.admin`select from_state, to_state, reason from workspace_events where workspace_id = ${acme.ws.id} order by at desc, id desc limit 1`)[0]).toEqual({ from_state: 'deleted', to_state: 'stopped', reason: 'org_restored' })
    expect((await auditRows(w.t.admin, acme.org.id, 'privacy.deletion_cancelled')).map((a) => [a.actor_id, a.details])).toEqual([[acme.owner.userId, { request_id: first.body.requestId, subject_type: 'org' }]])
    // Restoring an organisation that is not deleted is a conflict.
    const again = await app.call(await fresh(acme.owner), 'POST', path)
    expect([again.status, again.body.error?.details?.reason]).toEqual([409, 'not_deleted'])
    // The workspace starts again with its volume.
    expect((await app.call(await fresh(acme.owner), 'POST', orgPath(acme.org.id, `/workspaces/${acme.ws.id}/start`))).status).toBeLessThan(300)
    expect(await settle(acme.org.id, acme.ws.id)).toBe('settled')
    expect((await w.t.admin`select state from workspaces where id = ${acme.ws.id}`)[0].state).toBe('running')
  })

  test("after the 7 days restore answers 410, and the job deletes every row, object, volume, snapshot and the App installation of Acme, and nothing of Globex", async () => {
    const second = await deleteOrg(acme)
    expect(second.status).toBe(202)
    expect(second.body.requestId).not.toBe(first.body.requestId)
    await runOrgDeletedHooks(acme.org.id)
    await settle(acme.org.id, acme.ws.id)
    const globexBefore = await rowsOf(globex.org.id)
    expect(globexBefore).toMatchObject({ org_wiki_settings: 1, repository_wikis: 1, repository_wiki_pages: 1, repository_wiki_sections: 1, repository_wiki_runs: 1 })
    const globexAudit = await auditLeft(w.t.admin, globex.org.id)
    w.clock.now = new Date(second.body.hardDeleteAfter).getTime() + 60_000
    const late = await app.call(await fresh(acme.owner), 'POST', orgPath(acme.org.id, '/restore'))
    expect([late.status, late.body.error?.code]).toEqual([410, 'gone'])

    const summary = await sweepAt(w.clock.now)
    expect(summary).toMatchObject({ done: 1, failed: 0, waiting: 0 })
    const r = await request(second.body.requestId)
    expect(r.status).toBe('done')
    expect(r.completed_at).not.toBeNull()
    expect(Object.keys(r.steps)).toEqual(['runners', 'objects', 'credentials', 'github', 'secrets', 'rows', 'tombstone'].sort((a, b) => Object.keys(r.steps).indexOf(a) - Object.keys(r.steps).indexOf(b)))
    for (const s of ['runners', 'objects', 'credentials', 'github', 'secrets', 'rows', 'tombstone']) expect([s, r.steps[s]?.status]).toEqual([s, 'done'])
    expect(r.steps.runners.result).toMatchObject({ workspaces: 1, snapshots: 2, volumes: 1 })
    expect(r.steps.objects.result).toMatchObject({ objects_before: 1, rows: 1 })
    expect(r.steps.github.result).toMatchObject({ uninstalled: 1 })
    expect(r.steps.secrets.result).toMatchObject({ values: 1 })
    // The tombstone: ids, times and counts, never a name, a slug or an email.
    const tombstone = JSON.stringify(r)
    for (const text of [acme.org.slug, 'acme Corp', acme.owner.email, 'DEPLOY_KEY']) expect(tombstone).not.toContain(text)

    expect(await rowsOf(acme.org.id)).toEqual({})
    expect(await auditLeft(w.t.admin, acme.org.id)).toEqual({ rows: 0, heads: 0, anchors: 0 })
    expect(fake.volumes.has(acme.ws.volumeRef)).toBe(false)
    expect(snapshots.count(acme.ws.volumeRef)).toBe(0)
    expect(gw.fake.state.uninstalled).toContain(42)
    expect(await app.deps.objectStore.list('objects', `orgs/${acme.org.id}/`)).toEqual([])
    expect(captured.lines.some((l) => l.includes('"privacy.deletion.done"') && l.includes(second.body.requestId))).toBe(true)

    // Globex, the control: every row, its object, volume, snapshots and audit chain are still there.
    expect(await rowsOf(globex.org.id)).toEqual(globexBefore)
    expect(await auditLeft(w.t.admin, globex.org.id)).toEqual(globexAudit)
    expect(fake.volumes.has(globex.ws.volumeRef)).toBe(true)
    expect(snapshots.count(globex.ws.volumeRef)).toBe(2)
    expect(await app.deps.objectStore.list('objects', `orgs/${globex.org.id}/`)).toEqual([globex.objectKey])
    expect((await app.call(await fresh(globex.owner), 'GET', orgPath(globex.org.id, '/secrets'))).body.items).toHaveLength(1)
  })
})

// ---- people ----

describe('DELETE /api/v1/me', () => {
  test('401 without a recent sign-in; 409 sole_owner naming the organisations with other members; 202 once someone else owns them', async () => {
    const pat = await person('pat')
    const shared = await createOrg(app, pat, 'Initech', `initech-${Date.now().toString(36)}`)
    const solo = await createOrg(app, pat, 'Pat Solo', `pat-solo-${Date.now().toString(36)}`)
    const colleague = await person('colleague')
    await addMember(w, shared.id, colleague, 'editor')
    // What Pat made inside Initech stays there without Pat's id: a workspace (deleted with Pat), a spec project Pat
    // alone owns (it passes to an owner of Initech), a notification. Pat's spec project in Pat Solo goes with Pat Solo.
    const patWs = await workspace(pat, shared.id)
    // So does what Pat wrote in the wiki of a repository (WIS-3).
    const written = await wiki(shared.id, (await repositories(shared.id))[0]!, pat)
    const project = Bun.randomUUIDv7()
    const soloProject = Bun.randomUUIDv7()
    for (const [id, org, key] of [[project, shared.id, 'INI'], [soloProject, solo.id, 'SOLO']] as const) {
      await w.t.admin.begin(async (sql) => {
        await sql`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${id}, ${org}, ${key}, 'Roadmap', 'organisation', ${pat.userId})`
        await sql`insert into spec_project_members (org_id, project_id, user_id, role, added_by) values (${org}, ${id}, ${pat.userId}, 'owner', ${pat.userId})`
      })
    }
    await w.t.admin`
      insert into notifications (id, org_id, user_id, type, payload, actor_id, actor_name, created_at)
      values (${Bun.randomUUIDv7()}, ${shared.id}, ${colleague.userId}, 'member.joined', '{}'::jsonb, ${pat.userId}, 'Pat', ${new Date(w.clock.now)})`

    w.clock.now += 6 * 60_000
    const stale = await app.call(pat, 'DELETE', '/api/v1/me')
    expect([stale.status, stale.body.error?.code]).toEqual([401, 'reauth_required'])

    let me = await fresh(pat)
    const refused = await app.call(me, 'DELETE', '/api/v1/me')
    expect(refused.status).toBe(409)
    expect(refused.body.error).toMatchObject({ code: 'sole_owner', details: { orgs: [{ id: shared.id, name: 'Initech' }] } })

    await w.t.admin`update memberships set role = 'owner' where org_id = ${shared.id} and user_id = ${colleague.userId}`
    me = await fresh(pat)
    const res = await app.call(me, 'DELETE', '/api/v1/me')
    expect(res.status).toBe(202)
    expect(new Date(res.body.hardDeleteAfter).getTime() - w.clock.now).toBe(7 * DAY_MS)
    expect(res.headers.get('set-cookie') ?? '').toContain('Max-Age=0')
    // Every session ended at once, and the organisation where Pat was alone went with the account (its own request).
    expect((await app.call(me, 'GET', '/api/v1/me')).status).toBe(401)
    const soloRequest = (await w.t.admin`select source, requested_by from deletion_requests where subject_type = 'org' and subject_id = ${solo.id}`) as Array<Record<string, unknown>>
    expect(soloRequest).toEqual([{ source: 'account', requested_by: pat.userId }])
    const userAudit = await auditRows(w.t.admin, null, 'privacy.deletion_requested')
    expect(userAudit.filter((a) => a.target_id === pat.userId).map((a) => [a.actor_type, a.details.subject_type, a.details.source])).toEqual([['user', 'user', 'api']])

    // The job: Pat's workspace has its own request (due at once), then Pat's rows go; no row names Pat any more.
    w.clock.now = new Date(res.body.hardDeleteAfter).getTime() + 60_000
    const summary = await sweepAt(w.clock.now)
    expect(summary.failed).toBe(0)
    const r = (await w.t.admin`select status, steps from deletion_requests where id = ${res.body.requestId}`)[0] as { status: string; steps: Record<string, { status: string; result?: Record<string, unknown> }> }
    expect(r.status).toBe('done')
    expect(r.steps.workspaces?.result).toEqual({ owned: 1, deletion_requested: 1, transferred: 0 })
    expect((await w.t.admin`select count(*)::int as n from users where id = ${pat.userId}`)[0].n).toBe(0)
    expect(await rowsNaming(pat.userId)).toEqual([])
    expect(fake.volumes.has(patWs.volumeRef)).toBe(false)
    // Initech and what Pat made there stay, without Pat's id ("Deleted user").
    expect((await w.t.admin`select created_by from spec_projects where id = ${project}`)[0]).toEqual({ created_by: null })
    expect([...(await w.t.admin`select user_id, role, added_by from spec_project_members where project_id = ${project}`)]).toEqual([{ user_id: colleague.userId, role: 'owner', added_by: null }])
    expect(r.steps.authors?.result).toMatchObject({ spec_projects_handed_over: 1, spec_projects: 1, spec_project_members: 1, notifications: 1 })
    expect((await w.t.admin`select body, by_hand, written_by from repository_wiki_sections where id = ${written.sectionId}`)[0]).toEqual({ body: 'Ask the office first.', by_hand: true, written_by: null })
    expect((await w.t.admin`select count(*)::int as n from spec_projects where id = ${soloProject}`)[0].n).toBe(0)
    expect((await w.t.admin`select actor_id, actor_name from notifications where org_id = ${shared.id} and user_id = ${colleague.userId}`)[0]).toEqual({ actor_id: null, actor_name: null })
    expect((await app.call(await fresh(colleague), 'GET', orgPath(shared.id))).status).toBe(200)
  })

  test('the person gets one email that says so and until when, also when they turned every email off; not at an address that bounced', async () => {
    const provider = new MemoryEmailProvider()
    const send = async (requestId: string) => {
      const jobs = (await w.t.admin`select id, payload from jobs where kind = ${ACCOUNT_DELETED_EMAIL_JOB} and payload ->> 'request_id' = ${requestId}`) as Array<{ id: string; payload: Record<string, unknown> }>
      expect(jobs).toHaveLength(1)
      // ids only: the address is read when the email goes out
      expect(Object.keys(jobs[0]!.payload)).toEqual(['request_id'])
      const options = { provider, auditSink: w.deps.auditSink, from: 'Nexgile <no-reply@nexgile.example>', replyTo: null, publicUrl: 'https://app.nexgile.example' }
      await sendAccountDeletedEmail(options, jobs[0]!.payload, { db: w.t.db, jobId: jobs[0]!.id, log: captured.logger, now: () => new Date(w.clock.now) })
    }
    const suppress = (email: string, reason: string) => w.t.admin`insert into email_suppressions (address_hash, reason) values (sha256(convert_to(${email.toLowerCase()}, 'UTF8')), ${reason})`

    const quiet = await person('quiet')
    await suppress(quiet.email, 'unsubscribed_all')
    const first = await app.call(await fresh(quiet), 'DELETE', '/api/v1/me')
    expect(first.status).toBe(202)
    await send(first.body.requestId)
    const [mail, ...more] = provider.to(quiet.email)
    expect(more).toEqual([])
    const until = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(first.body.hardDeleteAfter))
    expect(mail!.subject).toBe('Your Nexgile account is deleted')
    expect(mail!.text).toContain(`${until} (UTC)`)
    expect(mail!.text).not.toContain('nsubscribe')

    const bounced = await person('bounced')
    await suppress(bounced.email, 'bounce')
    const second = await app.call(await fresh(bounced), 'DELETE', '/api/v1/me')
    await send(second.body.requestId)
    expect(provider.to(bounced.email)).toEqual([])
  })

  test("support's `admin delete --user` does the same with the operator and the ticket in the audit row; a second run changes nothing", async () => {
    const sam = await person('sam')
    await createOrg(app, sam, 'Sam Solo', `sam-solo-${Date.now().toString(36)}`)
    const out: string[] = []
    const io = { out: (l: string) => out.push(l), err: (l: string) => out.push(l) }
    const argv = ['delete', '--user', sam.email.toUpperCase(), '--reason', 'SUP-1234', '--operator', 'ops@nexgile.test']
    expect(await runAdmin(argv, {}, { io, db: w.t.db, config: deletion.config, now: () => new Date(w.clock.now) })).toBe(0)
    expect(out.join('\n')).toContain(`person ${sam.userId}: deletion request`)
    expect(out.join('\n')).toContain('1 organisation(s) where they were the only member deleted with them')
    const audit = (await auditRows(w.t.admin, null, 'privacy.deletion_requested')).filter((a) => a.target_id === sam.userId)
    expect(audit.map((a) => [a.actor_type, a.actor_id, a.details.source, a.details.reason])).toEqual([['operator', 'ops@nexgile.test', 'operator', 'SUP-1234']])
    out.length = 0
    expect(await runAdmin(argv, {}, { io, db: w.t.db, config: deletion.config, now: () => new Date(w.clock.now) })).toBe(0)
    expect(out.join('\n')).toContain('is already deleted')
    expect(await runAdmin(['delete', '--user', 'nobody@privacy.test', '--reason', 'SUP-1', '--operator', 'ops@nexgile.test'], {}, { io, db: w.t.db, config: deletion.config })).toBe(1)
  })

  test('an owner whose account is deleted is none any more: the last one who can come stays, and somebody left with nobody is alone', async () => {
    const [olga, otto, ann] = [await person('olga'), await person('otto'), await person('ann')]
    const team = await createOrg(app, olga, 'Two Owners', `two-owners-${Date.now().toString(36)}`)
    await addMember(w, team.id, otto, 'owner')
    await addMember(w, team.id, ann, 'editor')
    expect((await app.call(await fresh(otto), 'DELETE', '/api/v1/me')).status).toBe(202)

    const me = await fresh(olga)
    const refused = async (method: string, path: string, body?: unknown) => {
      const res = await app.call(me, method, path, body)
      return [res.status, res.body.error?.code, (res.body.error?.details as { reason?: string } | undefined)?.reason]
    }
    expect(await refused('DELETE', orgPath(team.id, `/members/${olga.userId}`))).toEqual([409, 'conflict', 'last_owner'])
    expect(await refused('PATCH', orgPath(team.id, `/members/${olga.userId}`), { role: 'editor' })).toEqual([409, 'conflict', 'last_owner'])
    expect((await refused('DELETE', '/api/v1/me')).slice(0, 2)).toEqual([409, 'sole_owner'])
    expect(await refused('POST', orgPath(team.id, '/transfer'), { toUserId: otto.userId })).toEqual([409, 'conflict', 'account_deleted'])
    // the one who is gone may be removed at once, and otherwise leaves by themselves
    expect((await app.call(me, 'PATCH', orgPath(team.id, `/members/${ann.userId}`), { role: 'owner' })).status).toBe(200)
    expect((await app.call(await fresh(olga), 'DELETE', '/api/v1/me')).status).toBe(202)

    // Ann is the only one who can still come: the organisation goes with the account, as with one member
    expect((await app.call(await fresh(ann), 'DELETE', '/api/v1/me')).status).toBe(202)
    expect((await w.t.admin`select deleted_at is not null as gone from organizations where id = ${team.id}`)[0]).toEqual({ gone: true })
  })

  test("support's `admin restore --user` brings the account back until its data goes; not beside a newer account with the address", async () => {
    const out: string[] = []
    const io = { out: (l: string) => out.push(l), err: (l: string) => out.push(l) }
    const restore = (email: string, at = w.clock.now) => runAdmin(['restore', '--user', email, '--reason', 'SUP-77', '--operator', 'ops@nexgile.test'], {}, { io, db: w.t.db, config: deletion.config, now: () => new Date(at) })
    const team = await createOrg(app, await person('rlead'), 'Restore Team', `restore-team-${Date.now().toString(36)}`)
    const rita = await person('rita')
    await addMember(w, team.id, rita, 'editor')

    expect(await restore(rita.email)).toBe(0)
    expect(out.join('\n')).toContain('is not deleted')
    const gone = await app.call(await fresh(rita), 'DELETE', '/api/v1/me')
    expect(gone.status).toBe(202)

    out.length = 0
    expect(await restore(rita.email, new Date(gone.body.hardDeleteAfter).getTime() + 1)).toBe(1)
    expect(out.join('\n')).toContain('can no longer be restored')
    expect(await restore(rita.email.toUpperCase())).toBe(0)
    expect((await w.t.admin`select status from deletion_requests where id = ${gone.body.requestId}`)[0]).toEqual({ status: 'cancelled' })
    const cancelled = (await auditRows(w.t.admin, null, 'privacy.deletion_cancelled')).filter((a) => a.target_id === rita.userId)
    expect(cancelled.map((a) => [a.actor_type, a.actor_id, a.details.reason])).toEqual([['operator', 'ops@nexgile.test', 'SUP-77']])
    // signed in again, with the membership; the old session stays ended
    expect((await app.call(rita, 'GET', '/api/v1/me')).status).toBe(401)
    expect((await app.call(await fresh(rita), 'GET', orgPath(team.id))).status).toBe(200)

    // deleted again, and by then somebody has a new account with the address
    expect((await app.call(await fresh(rita), 'DELETE', '/api/v1/me')).status).toBe(202)
    await w.t.admin`insert into users (id, primary_email, email_verified, display_name) values (gen_random_uuid(), ${rita.email}, true, 'Rita again')`
    out.length = 0
    expect(await restore(rita.email)).toBe(1)
    expect(out.join('\n')).toContain('a newer account uses that email address')
  })
})

// ---- workspaces, crashes, retention ----

describe('workspace requests, crashes and retention', () => {
  test("PLT-07's DELETE makes the workspace's request, due when its volume's retention ends; the job then deletes the rest", async () => {
    const o = await populated('wsdel')
    const owner = await fresh(o.owner)
    const ws = (await app.call(owner, 'GET', orgPath(o.org.id, `/workspaces/${o.ws.id}`))).body.workspace
    const res = await app.call(owner, 'DELETE', orgPath(o.org.id, `/workspaces/${o.ws.id}`), { confirmName: ws.name })
    expect(res.status).toBe(202)
    const [r] = (await w.t.admin`select id, source, requested_at, hard_delete_after, status from deletion_requests where subject_type = 'workspace' and subject_id = ${o.ws.id}`) as Array<Record<string, any>>
    expect(r).toMatchObject({ source: 'api', status: 'scheduled' })
    expect(new Date(r!.hard_delete_after).getTime() - new Date(r!.requested_at).getTime()).toBe(7 * DAY_MS)
    await settle(o.org.id, o.ws.id)
    // Not due yet: nothing happens.
    expect((await sweepAt(w.clock.now)).done).toBe(0)
    w.clock.now += 8 * DAY_MS
    expect((await sweepAt(w.clock.now)).done).toBeGreaterThanOrEqual(1)
    expect((await request(r!.id)).status).toBe('done')
    expect((await w.t.admin`select count(*)::int as n from workspaces where id = ${o.ws.id}`)[0].n).toBe(0)
    expect(fake.volumes.has(o.ws.volumeRef)).toBe(false)
    expect(snapshots.count(o.ws.volumeRef)).toBe(0)
    // The organisation keeps everything else.
    expect((await app.call(await fresh(o.owner), 'GET', orgPath(o.org.id))).status).toBe(200)
  })

  test('a request another worker holds is skipped until its lease ends; one that died half-way resumes without repeating its done steps', async () => {
    const o = await populated('crash')
    const del = await deleteOrg(o)
    await runOrgDeletedHooks(o.org.id)
    await settle(o.org.id, o.ws.id)
    const due = new Date(del.body.hardDeleteAfter).getTime() + 60_000
    w.clock.now = due
    // Another worker claims it (lease of 10 minutes) and dies.
    const held = await claimNext(deletion, new Date(due), { only: del.body.requestId })
    expect(held?.id).toBe(del.body.requestId)
    expect(await sweepAt(due, del.body.requestId)).toMatchObject({ done: 0, failed: 0 })
    // The object step dies half-way through on the next attempt: its first count is kept.
    let calls = 0
    const real = deletion.storageDeletion
    deletion.storageDeletion = {
      ...real,
      deleteForOrg: async (orgId: string) => {
        if (++calls === 1) throw new Error('worker lost its connection')
        return real.deleteForOrg(orgId)
      },
    }
    try {
      const volumeDeletes = fake.calls.deleteVolume
      expect(await sweepAt(due + 11 * 60_000, del.body.requestId)).toMatchObject({ failed: 1 })
      const failed = await request(del.body.requestId)
      expect(failed.steps.runners.status).toBe('done')
      expect(failed.steps.objects).toMatchObject({ status: 'failed', attempts: 1, result: { objects_before: 1 } })
      expect(fake.calls.deleteVolume - volumeDeletes).toBe(1)
      expect(await sweepAt(due + 12 * 60_000, del.body.requestId)).toMatchObject({ done: 1 })
      const done = await request(del.body.requestId)
      expect(done.steps.objects).toMatchObject({ status: 'done', attempts: 2, result: { objects_before: 1, rows: 1 } })
      // The runners step was not run again.
      expect(fake.calls.deleteVolume - volumeDeletes).toBe(1)
      expect(await rowsOf(o.org.id)).toEqual({})
    } finally {
      deletion.storageDeletion = real
    }
  })

  test('retention: warns at 60 and 83 days once each, deletes the workspace at 90 with a request due at once; old invitations, sign-in state, payloads and waitlist entries go', async () => {
    const o = await populated('idle')
    const owner = o.owner
    await app.call(await fresh(owner), 'POST', orgPath(o.org.id, `/workspaces/${o.ws.id}/stop`))
    await settle(o.org.id, o.ws.id)
    const opened = new Date(w.clock.now - 61 * DAY_MS)
    await w.t.admin`update workspaces set last_active_at = ${opened} where id = ${o.ws.id}`
    // Short-lived rows, one past its 7 days and one not, for each kind.
    const now = w.clock.now
    const old = new Date(now - 8 * DAY_MS)
    const recent = new Date(now - 6 * DAY_MS)
    for (const [at, email] of [[old, uniqueEmail('old-invite', 'privacy.test')], [recent, uniqueEmail('new-invite', 'privacy.test')]] as const) {
      await w.t.admin`
        insert into invitations (id, org_id, email, role, token_hash, invited_by, created_at, expires_at)
        values (${Bun.randomUUIDv7()}, ${o.org.id}, ${email}, 'editor', ${new Uint8Array(32).fill(++n % 255)}, ${owner.userId}, ${at}, ${at})`
    }
    await w.t.admin`insert into waitlist (id, email, created_at) values (${Bun.randomUUIDv7()}, ${uniqueEmail('waiting', 'privacy.test')}, ${new Date(now - 400 * DAY_MS)})`
    await w.t.admin`
      insert into webhook_deliveries (provider, delivery_id, event, received_at, status, payload)
      values ('github', ${`d-${++n}`}, 'push', ${old}, 'done', '{"ref":"main"}'::jsonb)`

    const retention: RetentionDeps = { db: w.t.db, config: deletion.config, auditSink: deletion.auditSink, notifier: app.deps.notifier, runners, metrics: deletion.metrics }
    const first = await runRetention(retention, new Date(now), captured.logger)
    expect(first.workspacesWarned).toBe(1)
    expect(first.invitations).toBeGreaterThanOrEqual(1)
    expect(first.waitlist).toBe(1)
    expect(first.webhookPayloads).toBeGreaterThanOrEqual(1)
    expect((await w.t.admin`select count(*)::int as n from invitations where org_id = ${o.org.id}`)[0].n).toBe(1)
    const warned = (await w.t.admin`select user_id, payload from notifications where org_id = ${o.org.id} and type = 'workspace.retention_warning'`) as Array<{ user_id: string; payload: Record<string, unknown> }>
    expect(warned).toEqual([{ user_id: owner.userId, payload: { workspaceId: o.ws.id, workspaceName: expect.any(String), deleteAfter: new Date(opened.getTime() + 90 * DAY_MS).toISOString(), days: 60 } }])
    expect((await w.t.admin`select count(*)::int as n from email_outbox where org_id = ${o.org.id} and template = 'workspace.retention_warning'`)[0].n).toBe(1)
    // An hour later: no second warning.
    expect((await runRetention(retention, new Date(now + 3_600_000), captured.logger)).workspacesWarned).toBe(0)
    // Day 83: the second warning.
    expect((await runRetention(retention, new Date(now + 22 * DAY_MS), captured.logger)).workspacesWarned).toBe(1)
    // Day 90: deleted, with its request due at once.
    const at90 = new Date(now + 29 * DAY_MS + 60_000)
    expect((await runRetention(retention, at90, captured.logger)).workspacesDeleted).toBe(1)
    const [ws] = (await w.t.admin`select desired_state, desired_reason from workspaces where id = ${o.ws.id}`) as Array<Record<string, unknown>>
    expect(ws).toEqual({ desired_state: 'deleted', desired_reason: 'retention' })
    const [req] = (await w.t.admin`select source, requested_by, hard_delete_after from deletion_requests where subject_type = 'workspace' and subject_id = ${o.ws.id}`) as Array<Record<string, any>>
    expect(req).toMatchObject({ source: 'retention', requested_by: null })
    expect(new Date(req!.hard_delete_after).getTime()).toBe(at90.getTime())
    expect((await auditRows(w.t.admin, o.org.id, 'workspace.deleted')).at(-1)).toMatchObject({ actor_type: 'system', actor_id: 'privacy.retention', details: { volume_retention_days: 0 } })
  })
})

// ---- the breach notice (OPS-07 step 8, docs/runbooks/data-breach.md step 4) ----

describe('the breach notice', () => {
  test('`admin breach-notice` counts the owners first, then tells each owner of each organisation once (in-app and email), with an audit row; a wrong id sends nothing', async () => {
    const first = await person('breach-a')
    const second = await person('breach-b')
    const bob = await person('breach-c')
    const editor = await person('breach-d')
    const a = await createOrg(app, first, 'Breach A', `breach-a-${Date.now().toString(36)}`)
    const b = await createOrg(app, bob, 'Breach B', `breach-b-${Date.now().toString(36)}`)
    await addMember(w, a.id, second, 'owner')
    await addMember(w, a.id, editor, 'editor')
    const out: string[] = []
    const err: string[] = []
    const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) }
    const run = (...extra: string[]) =>
      runAdmin(['breach-notice', '--org', a.id, '--org', b.id, '--incident', 'INC-2026-12-02', '--detected', '2026-12-02T08:15:00Z', '--data', 'personal,credential', '--operator', 'oncall@nexgile.test', ...extra], {}, { io, db: w.t.db, config: deletion.config, now: () => new Date(w.clock.now) })
    const notices = async () => [...(await w.t.admin`select org_id, user_id, payload from notifications where type = 'privacy.breach_notice' and org_id in (${a.id}, ${b.id}) order by org_id, user_id`)]
    const emails = async () => [...(await w.t.admin`select org_id, user_id, template from email_outbox where template = 'privacy.breach_notice' and org_id in (${a.id}, ${b.id})`)]

    // Without --send: the counts, nothing written
    expect(await run()).toBe(0)
    expect(out).toEqual([`${a.id}: 2 owners`, `${b.id}: 1 owner`, 'nothing was sent; run it again with --send to tell these owners'])
    expect([await notices(), await emails(), await auditRows(w.t.admin, a.id, 'admin.breach_notice_sent')]).toEqual([[], [], []])

    // A wrong id among them: nothing is sent to anyone
    out.length = 0
    const missing = Bun.randomUUIDv7()
    expect(await runAdmin(['breach-notice', '--org', a.id, '--org', missing, '--incident', 'INC-1', '--detected', '2026-12-02T08:15:00Z', '--data', 'personal', '--operator', 'oncall@nexgile.test', '--send'], {}, { io, db: w.t.db, config: deletion.config })).toBe(1)
    expect(err.join('\n')).toContain(`no organisation has the id ${missing}; nothing was changed`)
    expect(await notices()).toEqual([])

    // --send: each owner, never the editor, in-app and by email; one audit row per organisation with no name or email
    out.length = 0
    expect(await run('--send')).toBe(0)
    expect(out).toEqual([`${a.id}: told 2 of 2 owners`, `${b.id}: told 1 of 1 owner`])
    const payload = { incident: 'INC-2026-12-02', detectedAt: '2026-12-02T08:15:00.000Z', data: ['personal', 'credential'] }
    const byOrg = (rows: Array<Record<string, unknown>>, org: string) => rows.filter((r) => r.org_id === org).map((r) => r.user_id).sort()
    const got = await notices()
    expect(byOrg(got, a.id)).toEqual([first.userId, second.userId].sort())
    expect(byOrg(got, b.id)).toEqual([bob.userId])
    for (const n of got) expect(n.payload).toEqual(payload)
    const mails = await emails()
    expect([byOrg(mails, a.id), byOrg(mails, b.id)]).toEqual([[first.userId, second.userId].sort(), [bob.userId]])
    const auditA = await auditRows(w.t.admin, a.id, 'admin.breach_notice_sent')
    expect(auditA.map((r) => [r.actor_type, r.actor_id, r.target_type, r.target_id, r.details])).toEqual([['operator', 'oncall@nexgile.test', 'organization', a.id, { incident: 'INC-2026-12-02', owners: 2, data: ['personal', 'credential'] }]])
    expect((await auditRows(w.t.admin, b.id, 'admin.breach_notice_sent')).map((r) => r.details.owners)).toEqual([1])
    for (const v of [first.email, second.email, bob.email, 'Breach A']) expect(JSON.stringify(auditA).includes(v)).toBe(false)
    // One JSON log line per organisation told: ids and counts, no address
    const sentLines = err.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)).filter((l) => l.event === 'privacy.breach_notice_sent')
    expect(sentLines.map((l) => [l.org_id, l.incident, l.owners])).toEqual([[a.id, 'INC-2026-12-02', 2], [b.id, 'INC-2026-12-02', 1]])
    expect(err.join('\n')).not.toContain('@privacy.test')

    // The same incident again: nobody is told twice, no second audit row
    out.length = 0
    expect(await run('--send')).toBe(0)
    expect(out[0]).toBe(`${a.id}: incident INC-2026-12-02's notice had already reached its 2 owners; nobody was told again`)
    expect([(await notices()).length, (await emails()).length, (await auditRows(w.t.admin, a.id, 'admin.breach_notice_sent')).length]).toEqual([3, 3, 1])
  })
})
