/**
 * The activity feed against PostgreSQL (PLT-10 step 10): rows from catalogue events (same transaction, successes only)
 * and from runner events, the visibility rules (a test rule over a table of its own: a member it does not admit
 * sees none of those rows, a type without a rule is visible to nobody, pages stay full), the cursor, the workspace
 * filter, other organisations (404), the rate limit, retention (fake clock) and the metrics of step 12.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ActivityPage } from '@nexgile/platform-client'
import { activityRunnerEventSink, activityVisibilityTypes, listActivity, registerActivityVisibility } from '../src/audit/activity.ts'
import { registerAuditJobs } from '../src/audit/jobs.ts'
import { auditMetricsFor, createAuditSink } from '../src/audit/sink.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { addMember, createOrg, orgsWorld, twoOrgs, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

const DAY = 86_400_000

let w: OrgsWorld
let ctx: TwoOrgContext
let unregister: () => void
beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'activity')
  // The test resource type and who may see each resource (PLT-07's workspace_access plays this part for workspaces).
  await w.t.admin`create table test_resource_access (resource_id text not null, user_id uuid not null, primary key (resource_id, user_id))`
  await w.t.admin`grant select on test_resource_access to public`
  unregister = registerActivityVisibility('test_resource', (sql, userId) => sql`exists (select 1 from test_resource_access r where r.resource_id = a.object_id and r.user_id::text = ${userId})`)
})
afterAll(async () => {
  unregister?.()
  await w?.close()
})

let n = 0
const slug = () => `act-${++n}-${Date.now().toString(36)}`

async function ownOrg(): Promise<{ owner: Person; org: OrgRef }> {
  const owner = await w.signIn(uniqueEmail('act-owner'))
  return { owner, org: await createOrg(w, owner, 'Activity', slug()) }
}

interface SeedActivity {
  occurredAt: string
  verb?: string
  objectType?: string
  objectId?: string
  workspaceId?: string | null
  visibility?: 'org' | 'resource'
  summary?: Record<string, unknown>
  actorId?: string | null
}

async function seed(orgId: string, rows: SeedActivity[]): Promise<string[]> {
  const payload = rows.map((r) => ({
    id: Bun.randomUUIDv7(),
    org_id: orgId,
    occurred_at: r.occurredAt,
    actor_type: 'user',
    actor_id: r.actorId === undefined ? null : r.actorId,
    verb: r.verb ?? 'org.updated',
    object_type: r.objectType ?? 'organization',
    object_id: r.objectId ?? orgId,
    workspace_id: r.workspaceId ?? null,
    visibility: r.visibility ?? 'org',
    summary: r.summary ?? {},
  }))
  const rowsJson = { rows: payload }
  await w.t.admin`
    insert into activity_events (id, org_id, occurred_at, actor_type, actor_id, verb, object_type, object_id, workspace_id, visibility, summary)
    select id, org_id, occurred_at, actor_type, actor_id, verb, object_type, object_id, workspace_id, visibility, summary
    from jsonb_to_recordset((${rowsJson}::jsonb)->'rows') as v(id uuid, org_id uuid, occurred_at timestamptz, actor_type text, actor_id text, verb text,
      object_type text, object_id text, workspace_id uuid, visibility text, summary jsonb)`
  return payload.map((p) => p.id)
}

const feed = (who: Person, orgId: string, query: Record<string, string> = {}, app: WorldApp = w) => {
  const qs = new URLSearchParams(query).toString()
  return app.call(who, 'GET', `/api/v1/orgs/${orgId}/activity${qs ? `?${qs}` : ''}`)
}

/** Every item of the feed for `who`, page by page (`limit` a page); returns the pages' sizes too. */
async function walk(who: Person, orgId: string, limit: number, extra: Record<string, string> = {}): Promise<{ ids: string[]; sizes: number[] }> {
  const ids: string[] = []
  const sizes: number[] = []
  let cursor: string | null = null
  for (let i = 0; i < 50; i++) {
    const res = await feed(who, orgId, { limit: String(limit), ...extra, ...(cursor ? { cursor } : {}) })
    expect(res.status).toBe(200)
    const page = ActivityPage.parse(res.body)
    sizes.push(page.items.length)
    ids.push(...page.items.map((x) => x.id))
    cursor = page.nextCursor
    if (!cursor) break
  }
  return { ids, sizes }
}

describe('rows from catalogue events', () => {
  test('creating an organisation and changing a role add org rows every member sees; refusals and failures add none', async () => {
    const { owner, org } = await ownOrg()
    const viewer = await w.signIn(uniqueEmail('act-viewer'))
    const editor = await w.signIn(uniqueEmail('act-editor'))
    await addMember(w, org.id, viewer, 'viewer')
    await addMember(w, org.id, editor, 'editor')
    await w.t.admin`update users set display_name = 'Act Editor' where id = ${editor.userId}`
    const change = await w.call(owner, 'PATCH', `/api/v1/orgs/${org.id}/members/${editor.userId}`, { role: 'viewer' })
    expect(change.status).toBe(200)
    // A refusal (an editor cannot change roles) is an audit event, not activity.
    expect((await w.call(viewer, 'PATCH', `/api/v1/orgs/${org.id}/members/${editor.userId}`, { role: 'admin' })).status).toBe(403)
    const res = await feed(viewer, org.id)
    expect(res.status).toBe(200)
    const page = ActivityPage.parse(res.body)
    expect(page.items.map((i) => [i.verb, i.visibility, i.summary])).toEqual([
      ['member.role_changed', 'org', { from: 'editor', to: 'viewer' }],
      ['org.created', 'org', { slug: org.slug }],
    ])
    expect(page.items[0]!.object).toEqual({ type: 'user', id: editor.userId, displayName: 'Act Editor' })
    // about the organisation, no person is named; nor is one who left since
    expect(page.items[1]!.object).toEqual({ type: 'organization', id: org.id, displayName: null })
    expect((await w.call(owner, 'DELETE', `/api/v1/orgs/${org.id}/members/${editor.userId}`)).status).toBe(204)
    expect(ActivityPage.parse((await feed(viewer, org.id)).body).items.map((i) => [i.verb, i.object.displayName])).toEqual([['member.removed', null], ['member.role_changed', null], ['org.created', null]])
    expect(page.items[0]!.actor).toMatchObject({ type: 'user', id: owner.userId })
    expect(page.items[0]!.actor.displayName).not.toBeUndefined()
    expect(page.items[0]!.actor.isMember).toBe(true)
    // No addresses, user agents or request ids in the feed.
    for (const key of ['ip', 'userAgent', 'requestId', 'details']) expect(res.text).not.toContain(`"${key}"`)
  })

  test('the activity row is written in the same transaction as the change and its audit row: a rollback leaves neither', async () => {
    const { org } = await ownOrg()
    const sink = createAuditSink({ db: w.t.db, env: 'test' })
    await expect(
      w.t.db.withOrg(org.id, async (tx) => {
        await sink.record({ action: 'org.updated', orgId: org.id, actor: { type: 'user', id: null }, target: { type: 'organization', id: org.id }, outcome: 'success', details: { fields: ['name'] } }, tx)
        throw new Error('the change failed')
      }),
    ).rejects.toThrow('the change failed')
    const [{ a }] = (await w.t.admin`select count(*)::int as a from activity_events where org_id = ${org.id} and verb = 'org.updated'`) as Array<{ a: number }>
    const [{ e }] = (await w.t.admin`select count(*)::int as e from audit_events where org_id = ${org.id} and action = 'org.updated'`) as Array<{ e: number }>
    expect([a, e]).toEqual([0, 0])
    // Without a transaction the sink opens one for both rows.
    await sink.record({ action: 'org.updated', orgId: org.id, actor: { type: 'system', id: null }, target: { type: 'organization', id: org.id }, outcome: 'success', details: { fields: ['slug'], slug: { from: 'a-b-c', to: 'd-e-f' } } })
    const rows = (await w.t.admin`select verb, summary, actor_type from activity_events where org_id = ${org.id} and verb = 'org.updated'`) as Array<{ verb: string; summary: unknown; actor_type: string }>
    // Only the verb's display fields: the slug change stays in the audit log.
    expect(rows).toEqual([{ verb: 'org.updated', summary: { fields: ['slug'] }, actor_type: 'system' }])
    // A failure outcome adds no activity row.
    await sink.record({ action: 'org.updated', orgId: org.id, actor: { type: 'system', id: null }, outcome: 'failure', details: { fields: ['name'] } })
    expect((await w.t.admin`select 1 from activity_events where org_id = ${org.id} and verb = 'org.updated'`).length).toBe(1)
  })
})

describe('disconnects from a workspace', () => {
  test('of one person and one workspace only the last in 24 hours is given, so that reloads do not hide the rest; pages stay full', async () => {
    const { owner, org } = await ownOrg()
    const other = await w.signIn(uniqueEmail('act-other'))
    await addMember(w, org.id, other, 'editor')
    const [one, two] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const start = Date.now() - 5 * DAY
    const left = (minutes: number, workspaceId: string, person: Person): SeedActivity => ({
      occurredAt: new Date(start + minutes * 60_000).toISOString(), verb: 'workspace.disconnected', objectType: 'workspace', objectId: workspaceId, workspaceId, actorId: person.userId,
    })
    const changed: SeedActivity = { occurredAt: new Date(start + 100 * 60_000).toISOString(), summary: { fields: ['name'] } }
    const ids = await seed(org.id, [
      ...Array.from({ length: 30 }, (_, i) => left(i, one, owner)),
      changed,
      left(40, one, other),
      left(41, two, owner),
      // the same moment twice counts once; two days later it is another visit
      left(29, one, owner),
      left(2 * 24 * 60 + 60, one, owner),
    ])
    const [created] = (await walk(owner, org.id, 1)).ids
    const last = ids[29]! > ids[33]! ? ids[29]! : ids[33]!
    expect((await walk(owner, org.id, 2)).ids).toEqual([created!, ids[34]!, ids[30]!, ids[32]!, ids[31]!, last])
    expect((await walk(owner, org.id, 2)).sizes).toEqual([2, 2, 2])
    expect((await walk(owner, org.id, 10, { workspaceId: one })).ids).toEqual([ids[34]!, ids[31]!, last])
  })
})

describe('visibility', () => {
  test('a member the rule does not admit sees none of those rows; a type without a rule is visible to nobody; pages stay full', async () => {
    const { owner, org } = await ownOrg()
    const allowed = await w.signIn(uniqueEmail('act-allowed'))
    const other = await w.signIn(uniqueEmail('act-other'))
    await addMember(w, org.id, allowed, 'viewer')
    await addMember(w, org.id, other, 'viewer')
    const t0 = Date.now() - 3 * DAY
    // 100 rows, interleaved in time: 40 org rows, 30 test_resource rows `allowed` may see, 20 it may not, 10 of a type with no rule.
    const kinds = Array.from({ length: 100 }, (_, i) => (i % 10 < 4 ? 'org' : i % 10 < 7 ? 'admitted' : i % 10 < 9 ? 'hidden' : 'norule'))
    const ids = await seed(
      org.id,
      kinds.map((k, i) => ({
        occurredAt: new Date(t0 + i * 1000).toISOString(),
        verb: k === 'org' ? 'org.updated' : 'thread.finished',
        objectType: k === 'org' ? 'organization' : k === 'norule' ? 'no_rule_type' : 'test_resource',
        objectId: k === 'org' ? org.id : `res-${k}-${i}`,
        visibility: k === 'org' ? 'org' : 'resource',
        summary: k === 'org' ? { fields: ['name'] } : { title: `resource ${i}` },
      })),
    )
    for (const [i, k] of kinds.entries()) if (k === 'admitted') await w.t.admin`insert into test_resource_access values (${`res-${k}-${i}`}, ${allowed.userId})`
    const idsOf = (want: string[]) => new Set(ids.filter((_, i) => want.includes(kinds[i]!)))
    const range = { limit: '25' }

    const forAllowed = await walk(allowed, org.id, 25, range)
    const expectAllowed = idsOf(['org', 'admitted'])
    expect(forAllowed.ids.filter((id) => ids.includes(id)).sort()).toEqual([...expectAllowed].sort())
    const forOther = await walk(other, org.id, 25, range)
    expect(forOther.ids.filter((id) => ids.includes(id)).sort()).toEqual([...idsOf(['org'])].sort())
    // The owner is not admitted to the test resources either, and nobody sees the type without a rule.
    const forOwner = await walk(owner, org.id, 25, range)
    for (const id of [...idsOf(['hidden']), ...idsOf(['norule']), ...idsOf(['admitted'])]) expect(forOwner.ids).not.toContain(id)
    // Full pages: every page but the last holds 25 (the org.created row of the API adds one org row).
    for (const r of [forAllowed, forOther, forOwner]) {
      expect(r.sizes.slice(0, -1).every((s) => s === 25)).toBe(true)
      expect(r.sizes.at(-1)).toBeGreaterThan(0)
    }
    expect(forAllowed.ids).toHaveLength(71)
    expect(forOther.ids).toHaveLength(41)
    expect(forAllowed.sizes).toEqual([25, 25, 21])
    expect(activityVisibilityTypes()).toContain('test_resource')
  })

  test("the viewer's id reaches a rule as a bound parameter: hostile text matches nothing and changes nothing", async () => {
    const { org } = await ownOrg()
    await seed(org.id, [{ occurredAt: new Date().toISOString(), verb: 'thread.finished', objectType: 'test_resource', objectId: 'res-x', visibility: 'resource', summary: {} }])
    const hostile = "x' or 1=1; drop table activity_events; --"
    const page = await w.t.db.withOrg(org.id, (tx) => listActivity(tx, hostile, { workspaceId: null, limit: 25, cursor: null }))
    expect(page.items.filter((i) => i.visibility === 'resource')).toEqual([])
    expect((await w.t.admin`select to_regclass('public.activity_events') as t`)[0].t).toBe('activity_events')
    // Without a viewer (no person), resource rows are never visible.
    const none = await w.t.db.withOrg(org.id, (tx) => listActivity(tx, null, { workspaceId: null, limit: 25, cursor: null }))
    expect(none.items.every((i) => i.visibility === 'org')).toBe(true)
  })

  test("the workspace rule of PLT-07: a workspace's resource rows are for the people on its access list; an admin who was not added and a project agent's rows see none", async () => {
    expect(activityVisibilityTypes()).toContain('workspace')
    const { owner, org } = await ownOrg()
    const admin = await w.signIn(uniqueEmail('act-ws-admin'))
    const editor = await w.signIn(uniqueEmail('act-ws-editor'))
    await addMember(w, org.id, admin, 'admin')
    await addMember(w, org.id, editor, 'editor')
    const ws = Bun.randomUUIDv7()
    const agent = Bun.randomUUIDv7()
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
      values (${ws}, ${org.id}, 'activity-ws', ${owner.userId}, 'interactive', null, 'stopped', 'stopped', 'fake'),
             (${agent}, ${org.id}, 'Project agent', ${owner.userId}, 'specs_agent', ${Bun.randomUUIDv7()}, 'stopped', 'stopped', 'fake')`
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by) values (${ws}, ${org.id}, ${owner.userId}, 'owner', ${owner.userId})`
    const at = new Date(Date.now() - 60_000).toISOString()
    const mine = await seed(org.id, [
      { occurredAt: at, verb: 'thread.finished', objectType: 'workspace', objectId: ws, workspaceId: ws, visibility: 'resource', summary: { title: 'visible' } },
      // A row naming the workspace only as its object (no workspace_id) follows the same rule.
      { occurredAt: at, verb: 'task.finished', objectType: 'workspace', objectId: ws, workspaceId: null, visibility: 'resource', summary: { title: 'by object id' } },
    ])
    const agentRows = await seed(org.id, [{ occurredAt: at, verb: 'thread.finished', objectType: 'workspace', objectId: agent, workspaceId: agent, visibility: 'resource', summary: {} }])
    const resourceIds = async (who: Person) => (await walk(who, org.id, 100)).ids.filter((id) => [...mine, ...agentRows].includes(id)).sort()
    expect(await resourceIds(owner)).toEqual([...mine].sort())
    expect(await resourceIds(admin)).toEqual([])
    expect(await resourceIds(editor)).toEqual([])
    // Once the owner adds the editor, they see the workspace's rows; removed again, they do not.
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by) values (${ws}, ${org.id}, ${editor.userId}, 'viewer', ${owner.userId})`
    expect(await resourceIds(editor)).toEqual([...mine].sort())
    await w.t.admin`delete from workspace_access where workspace_id = ${ws} and user_id = ${editor.userId}`
    expect(await resourceIds(editor)).toEqual([])
    // The workspace filter keeps the rows whose workspace_id is the workspace.
    expect((await walk(owner, org.id, 100, { workspaceId: ws })).ids.sort()).toEqual([mine[0]!])
  })
})

describe('the feed', () => {
  test('60 rows sharing one timestamp walk with no repeats or gaps; workspaceId filters', async () => {
    const { owner, org } = await ownOrg()
    const at = new Date(Date.now() - 3600_000).toISOString()
    const ws = '01a227c8-0000-7000-8000-00000000aaaa'
    const ids = await seed(org.id, Array.from({ length: 60 }, (_, i) => ({ occurredAt: at, workspaceId: i % 3 === 0 ? ws : null })))
    const all = await walk(owner, org.id, 7)
    expect(all.ids.filter((id) => ids.includes(id))).toEqual([...ids].sort().reverse())
    expect(new Set(all.ids).size).toBe(all.ids.length)
    const one = await walk(owner, org.id, 100, { workspaceId: ws })
    expect(one.ids.sort()).toEqual(ids.filter((_, i) => i % 3 === 0).sort())
    expect((await feed(owner, org.id, { workspaceId: 'not-a-uuid' })).status).toBe(400)
  })

  test("an owner of organisation B gets 404 for organisation A's feed; every member of A reads it", async () => {
    const res = await feed(ctx.members.B.owner, ctx.orgA.id)
    expect(res.status).toBe(404)
    for (const role of ['owner', 'admin', 'editor', 'viewer'] as const) expect((await feed(ctx.members.A[role], ctx.orgA.id)).status).toBe(200)
  })

  test('the 121st call of one person in a minute answers 429', async () => {
    const { owner, org } = await ownOrg()
    const app = w.app({ deps: { rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }) } })
    for (let i = 0; i < 120; i++) expect((await feed(owner, org.id, {}, app)).status).toBe(200)
    const refused = await feed(owner, org.id, {}, app)
    expect([refused.status, refused.body.error.code]).toEqual([429, 'rate_limited'])
  })
})

describe('runner events', () => {
  test('thread.finished, thread.failed and task.finished become workspace rows with display fields only; other types are ignored', async () => {
    const { owner, org } = await ownOrg()
    const ws = '01a227c8-0000-7000-8000-00000000bbbb'
    const metrics = auditMetricsFor(new MetricsRegistry())
    const sink = activityRunnerEventSink(metrics.activityWritten)
    const base = { at: new Date().toISOString(), sessionId: 's-1', userId: owner.userId }
    await w.t.db.withOrg(org.id, async (tx) => {
      const c = { orgId: org.id, workspaceId: ws, runnerInstanceId: 'r-1', tx }
      await sink({ ...base, id: Bun.randomUUIDv7(), type: 'thread.finished', threadId: 't-1', title: `${'Long title '.repeat(30)}\u0000`, data: { messages: 12, toolCalls: 3, durationMs: 4500, content: 'the message text must never be kept' } }, c)
      await sink({ ...base, id: Bun.randomUUIDv7(), type: 'thread.failed', threadId: 't-2', title: 'Broken', data: { durationMs: 10, messages: 99, error: 'stack trace' } }, c)
      await sink({ ...base, id: Bun.randomUUIDv7(), type: 'task.finished', title: 'Nightly', data: { taskId: 'task-9', durationMs: 1 } }, c)
      await sink({ ...base, id: Bun.randomUUIDv7(), type: 'repository.trusted', data: {} }, c)
      await sink({ ...base, id: Bun.randomUUIDv7(), type: 'thread.finished', data: { messages: -1, toolCalls: 1.5 } }, c)
    })
    const rows = (await w.t.admin`
      select verb, actor_type, actor_id, object_type, object_id, workspace_id::text as ws, visibility, summary from activity_events
      where org_id = ${org.id} and verb like 'thread.%' or (org_id = ${org.id} and verb like 'task.%') order by occurred_at, id`) as Array<Record<string, unknown>>
    expect(rows).toHaveLength(4)
    expect(rows.map((r) => r.verb)).toEqual(['thread.finished', 'thread.failed', 'task.finished', 'thread.finished'])
    for (const r of rows) expect(r).toMatchObject({ actor_type: 'runner', actor_id: owner.userId, object_type: 'workspace', object_id: ws, ws, visibility: 'resource' })
    const first = rows[0]!.summary as Record<string, unknown>
    expect(Object.keys(first).sort()).toEqual(['durationMs', 'messages', 'sessionId', 'threadId', 'title', 'toolCalls'])
    expect((first.title as string).length).toBeLessThanOrEqual(200)
    expect(first.title as string).not.toContain('\u0000')
    expect(rows[1]!.summary).toEqual({ sessionId: 's-1', threadId: 't-2', title: 'Broken', durationMs: 10 })
    expect(rows[2]!.summary).toEqual({ sessionId: 's-1', taskId: 'task-9', title: 'Nightly', durationMs: 1 })
    expect(rows[3]!.summary).toEqual({ sessionId: 's-1' })
    expect(JSON.stringify(rows)).not.toContain('message text')
    expect(JSON.stringify(rows)).not.toContain('stack trace')
    expect(metrics.activityWritten.get({ verb: 'thread.finished' })).toBe(2)
    // The workspace is nobody's (PLT-07's rule: no access rows for it), so nobody sees them.
    expect(((await feed(owner, org.id)).body.items as Array<{ verb: string }>).map((i) => i.verb)).toEqual(['org.created'])
  })
})

describe('retention', () => {
  test('activity rows older than PLATFORM_ACTIVITY_RETENTION_DAYS are deleted by audit.retention (fake clock); newer ones stay', async () => {
    const { org } = await ownOrg()
    const now = new Date(Date.now() + 200 * DAY)
    const ids = await seed(org.id, [
      { occurredAt: new Date(now.getTime() - 91 * DAY).toISOString() },
      { occurredAt: new Date(now.getTime() - 89 * DAY).toISOString() },
      { occurredAt: new Date(now.getTime() - 120 * DAY).toISOString() },
    ])
    const registry = new JobRegistry()
    registerAuditJobs(registry, { auditRetentionDays: 400, activityRetentionDays: 90 })
    const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
    const jobCtx: JobContext = { jobId: 'j', kind: 'audit.retention', orgId: null, attempt: 1, maxAttempts: 3, log: logger, signal: new AbortController().signal, db: w.t.db, queue: undefined as never, now: () => now }
    await registry.get('audit.retention')!.handler({}, jobCtx)
    const left = ((await w.t.admin`select id from activity_events where id in ${w.t.admin(ids)}`) as Array<{ id: string }>).map((r) => r.id)
    expect(left).toEqual([ids[1]])
  })
})

describe('metrics (step 12)', () => {
  test('the internal /metrics lists every audit and activity metric', async () => {
    const res = await w.request('/metrics', { listener: 'internal' })
    const text = await res.text()
    for (const name of [
      'audit_events_written_total',
      'audit_details_invalid_total',
      'audit_unsealed_rows',
      'audit_seal_lag_seconds',
      'audit_chain_verify_failures_total',
      'audit_exports_total',
      'activity_events_written_total',
    ]) {
      expect([name, text.includes(`# TYPE ${name}`)]).toEqual([name, true])
    }
  })
})
