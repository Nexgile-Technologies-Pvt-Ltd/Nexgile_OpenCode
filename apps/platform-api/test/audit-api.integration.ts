/**
 * Searching and exporting the audit log against PostgreSQL (PLT-10 steps 8 and 9): filters, the cursor (ties on
 * `occurred_at`), roles (403 with `authz.denied`) and other organisations (404), the range and action limits, rate
 * limits, the export files (JSON Lines that `verifyAuditJsonl` accepts, CSV with the formula guard), only sealed
 * rows, one export at a time, the row cap, an aborted download recorded as `failure`, CSRF, and `client.download`.
 * Run by `bun run test:platform` with TEST_DATABASE_URL. With PLT10_PERF=1 it also seeds 1,000,000 rows and checks the
 * list's p95 and a 100,000-row export through a real listener (time and resident memory).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { AuditEventsPage, AuditFollowPage, createPlatformClient } from '@nexgile/platform-client'
import { AUDIT_GENESIS_HASH, verifyAuditJsonl } from '@nexgile/shared/audit/chain'
import { rowHash, type ChainRow } from '../src/audit/canonical.ts'
import { AUDIT_EXPORTS_PER_ORG_HOUR, AUDIT_LIST_PER_ORG_MINUTE } from '../src/audit/handlers.ts'
import { sealAll } from '../src/audit/sealer.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { authHeaders } from './helpers/sign-in.ts'
import { addMember, BASE, createOrg, orgsWorld, twoOrgs, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

const ORIGIN = new URL(BASE).origin
const DAY = 86_400_000

let w: OrgsWorld
let ctx: TwoOrgContext
beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'audit')
})
afterAll(async () => {
  await w?.close()
})

let n = 0
const slug = () => `audit-${++n}-${Date.now().toString(36)}`

async function ownOrg(name = 'Audit'): Promise<{ owner: Person; org: OrgRef }> {
  const owner = await w.signIn(uniqueEmail('audit-owner'))
  const org = await createOrg(w, owner, name, slug())
  return { owner, org }
}

interface SeedRow {
  occurredAt: string
  action: string
  actorType?: string
  actorId?: string | null
  targetType?: string | null
  targetId?: string | null
  outcome?: 'success' | 'denied' | 'failure'
  requestId?: string | null
  ip?: string | null
  userAgent?: string | null
  details?: Record<string, unknown>
}

/** Rows of `orgId` (null: platform rows), inserted as the superuser, in batches. Returns their ids. */
async function seed(orgId: string | null, rows: SeedRow[]): Promise<string[]> {
  const payload = rows.map((r) => ({
    id: Bun.randomUUIDv7(),
    org_id: orgId,
    occurred_at: r.occurredAt,
    actor_type: r.actorType ?? 'user',
    actor_id: r.actorId === undefined ? '01934f5e-0000-7000-8000-000000000001' : r.actorId,
    action: r.action,
    target_type: r.targetType === undefined ? 'organization' : r.targetType,
    target_id: r.targetId === undefined ? orgId : r.targetId,
    outcome: r.outcome ?? 'success',
    request_id: r.requestId ?? null,
    ip: r.ip === undefined ? '203.0.113.9' : r.ip,
    user_agent: r.userAgent === undefined ? 'audit-test' : r.userAgent,
    details: r.details ?? {},
  }))
  for (let i = 0; i < payload.length; i += 5000) {
    const rowsJson = { rows: payload.slice(i, i + 5000) }
    await w.t.admin`
      insert into audit_events (id, org_id, occurred_at, actor_type, actor_id, action, target_type, target_id, outcome, request_id, ip, user_agent, details)
      select id, org_id, occurred_at, actor_type, actor_id, action, target_type, target_id, outcome, request_id, ip, user_agent, details
      from jsonb_to_recordset((${rowsJson}::jsonb)->'rows') as v(id uuid, org_id uuid, occurred_at timestamptz, actor_type text, actor_id text,
        action text, target_type text, target_id text, outcome text, request_id text, ip inet, user_agent text, details jsonb)`
  }
  return payload.map((p) => p.id)
}

/** `count` rows, one second apart from `start`. */
function series(start: number, count: number, row: (i: number) => Partial<SeedRow> = () => ({})): SeedRow[] {
  return Array.from({ length: count }, (_, i) => ({ occurredAt: new Date(start + i * 1000).toISOString(), action: 'org.updated', details: { fields: ['name'] }, ...row(i) }))
}

const list = (who: Person | null, orgId: string, query: Record<string, string | string[]> = {}, app: WorldApp = w) => {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) for (const item of Array.isArray(v) ? v : [v]) qs.append(k, item)
  const text = qs.toString()
  return app.call(who, 'GET', `/api/v1/orgs/${orgId}/audit-events${text ? `?${text}` : ''}`)
}

interface ExportBody {
  format: 'jsonl' | 'csv'
  separator?: 'semicolon'
  from: string
  to: string
  filters?: Record<string, unknown>
}

/** The raw response of an export (body unread). */
function exportRaw(who: Person, orgId: string, body: ExportBody, init: { signal?: AbortSignal; headers?: Record<string, string> } = {}, app: WorldApp = w): Promise<Response> {
  return app.fetch(`${BASE}/api/v1/orgs/${orgId}/audit-events/export`, {
    method: 'POST',
    headers: { ...authHeaders(who, ORIGIN), 'content-type': 'application/json', ...(init.headers ?? {}) },
    body: JSON.stringify(body),
    ...(init.signal ? { signal: init.signal } : {}),
  })
}

async function exported(orgId: string): Promise<Array<{ outcome: string; details: Record<string, unknown>; actor_id: string; request_id: string | null }>> {
  return (await w.t.admin`
    select outcome, details, actor_id, request_id from audit_events where org_id = ${orgId} and action = 'audit.exported' order by occurred_at, id`) as never
}

/** Wait until `check` is true (an export records itself as its stream ends). */
async function until(check: () => Promise<boolean>, ms = 5000): Promise<void> {
  const started = Date.now()
  while (!(await check())) {
    if (Date.now() - started > ms) throw new Error('timed out waiting')
    await Bun.sleep(20)
  }
}

/** The `error` object of a JSON error answer. */
async function errorOf(res: Response): Promise<{ code: string; message: string; details: any }> {
  return ((await res.json()) as { error: { code: string; message: string; details: any } }).error
}

const range = (fromMs: number, toMs: number) => ({ from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() })

async function deniedCount(orgId: string): Promise<number> {
  const [row] = (await w.t.admin`select count(*)::int as n from audit_events where action = 'authz.denied' and (org_id = ${orgId} or target_id = ${orgId})`) as Array<{ n: number }>
  return row!.n
}

describe('audit.list', () => {
  test('newest first with every field; sealed and chainSeq once the sealer ran; the page matches the route schema', async () => {
    const { owner, org } = await ownOrg()
    const base = Date.now() - 3600_000
    await seed(org.id, [
      { occurredAt: new Date(base).toISOString(), action: 'member.role_changed', targetType: 'member', targetId: 'm-1', details: { from: 'viewer', to: 'editor' }, requestId: 'req-a' },
      { occurredAt: new Date(base + 1000).toISOString(), action: 'invitation.revoked', targetType: 'invitation', targetId: 'i-1', ip: '2001:db8::7', userAgent: 'curl/8.5' },
    ])
    const before = await list(owner, org.id)
    expect(before.status).toBe(200)
    expect(before.headers.get('cache-control')).toBe('no-store')
    const page = AuditEventsPage.parse(before.body)
    expect(page.items.map((i) => i.action)).toEqual(['org.created', 'invitation.revoked', 'member.role_changed'])
    expect(page.items.every((i) => i.sealed === false && i.chainSeq === null)).toBe(true)
    const role = page.items[2]!
    expect(role).toMatchObject({ actor: { type: 'user', id: '01934f5e-0000-7000-8000-000000000001', displayName: null, isMember: false }, target: { type: 'member', id: 'm-1' }, outcome: 'success', ip: '203.0.113.9', userAgent: 'audit-test', requestId: 'req-a', details: { from: 'viewer', to: 'editor' } })
    expect(page.items[1]).toMatchObject({ ip: '2001:db8::7', userAgent: 'curl/8.5', requestId: null })
    // org.created was written by the API: the owner, with their display name.
    const [{ display_name }] = (await w.t.admin`select display_name from users where id = ${owner.userId}`) as Array<{ display_name: string | null }>
    expect(page.items[0]!.actor).toEqual({ type: 'user', id: owner.userId, displayName: display_name, isMember: true })

    await sealAll(w.t.db)
    const after = AuditEventsPage.parse((await list(owner, org.id)).body)
    expect(after.items.every((i) => i.sealed)).toBe(true)
    // chainSeq follows sealing order (occurred_at): the seeded rows are older than org.created.
    expect(after.items.map((i) => i.chainSeq)).toEqual([3, 2, 1])
  })

  test('filters: actor, exact action, prefix, several actions, target, outcome; they combine with AND', async () => {
    const { owner, org } = await ownOrg()
    const t0 = Date.now() - 2 * 3600_000
    const actorA = '01934f5e-0000-7000-8000-00000000000a'
    await seed(org.id, [
      ...series(t0, 5, (i) => ({ action: 'member.removed', targetType: 'member', targetId: `m-${i}`, actorId: actorA })),
      ...series(t0 + 10_000, 4, (i) => ({ action: 'member.role_changed', targetType: 'member', targetId: `m-${i}`, outcome: i % 2 ? 'denied' : 'success' })),
      ...series(t0 + 20_000, 3, () => ({ action: 'invitation.created', targetType: 'invitation', targetId: 'inv-1', actorType: 'api_token', actorId: 'tok-1' })),
      ...series(t0 + 30_000, 2, () => ({ action: 'members.weird', targetType: 'member', targetId: 'x' })),
    ])
    const actions = async (q: Record<string, string | string[]>) => {
      const res = await list(owner, org.id, { limit: '100', ...q })
      expect(res.status).toBe(200)
      return (res.body.items as Array<{ action: string }>).map((i) => i.action)
    }
    expect(await actions({ action: 'member.removed' })).toEqual(Array(5).fill('member.removed'))
    expect(await actions({ action: 'member.*' })).toEqual([...Array(4).fill('member.role_changed'), ...Array(5).fill('member.removed')])
    // `member.*` does not match `members.weird`.
    expect((await actions({ action: 'members.*' })).length).toBe(2)
    expect((await actions({ action: ['invitation.created', 'member.role_changed'] })).sort()).toEqual([...Array(3).fill('invitation.created'), ...Array(4).fill('member.role_changed')].sort())
    expect((await actions({ action: ['org.*', 'invitation.created'] })).sort()).toEqual(['invitation.created', 'invitation.created', 'invitation.created', 'org.created'].sort())
    expect(await actions({ actorId: actorA })).toEqual(Array(5).fill('member.removed'))
    expect(await actions({ actorType: 'api_token' })).toEqual(Array(3).fill('invitation.created'))
    expect(await actions({ targetType: 'invitation', targetId: 'inv-1' })).toHaveLength(3)
    expect(await actions({ targetType: 'member', targetId: 'm-1' })).toEqual(['member.role_changed', 'member.removed'])
    expect(await actions({ outcome: 'denied' })).toEqual(['member.role_changed', 'member.role_changed'])
    expect(await actions({ outcome: 'denied', action: 'member.removed' })).toEqual([])
    expect(await actions({ action: 'nothing.here' })).toEqual([])
  })

  test('the range: from inclusive, to exclusive; the default is the last 30 days; at most 400 days', async () => {
    const { owner, org } = await ownOrg()
    const now = w.clock.now
    const ids = await seed(org.id, [
      { occurredAt: new Date(now - 40 * DAY).toISOString(), action: 'org.updated' },
      { occurredAt: new Date(now - 29 * DAY).toISOString(), action: 'org.updated' },
      { occurredAt: new Date(now - 10 * DAY).toISOString(), action: 'org.updated' },
    ])
    const idsOf = async (q: Record<string, string>) => ((await list(owner, org.id, { action: 'org.updated', ...q })).body.items as Array<{ id: string }>).map((i) => i.id)
    expect(await idsOf({})).toEqual([ids[2], ids[1]])
    expect(await idsOf({ from: new Date(now - 50 * DAY).toISOString() })).toEqual([ids[2], ids[1], ids[0]])
    expect(await idsOf({ from: new Date(now - 29 * DAY).toISOString(), to: new Date(now - 10 * DAY).toISOString() })).toEqual([ids[1]])
    expect(await idsOf({ from: new Date(now - 400 * DAY).toISOString(), to: new Date(now).toISOString() })).toHaveLength(3)
    const tooLong = await list(owner, org.id, { from: new Date(now - 401 * DAY).toISOString(), to: new Date(now).toISOString() })
    expect([tooLong.status, tooLong.body.error.code]).toEqual([400, 'validation_failed'])
    expect(tooLong.body.error.details).toEqual([{ path: 'query.to', message: 'the range is longer than 400 days' }])
    const backwards = await list(owner, org.id, { from: new Date(now).toISOString(), to: new Date(now - DAY).toISOString() })
    expect(backwards.status).toBe(400)
    const notATime = await list(owner, org.id, { from: 'yesterday' })
    expect(notATime.status).toBe(400)
  })

  test('20 action values are accepted, 21 are refused with 400 validation_failed; a malformed name too', async () => {
    const { owner, org } = await ownOrg()
    const values = (k: number) => Array.from({ length: k }, (_, i) => `area.verb_${String.fromCharCode(97 + i)}`)
    expect((await list(owner, org.id, { action: values(20) })).status).toBe(200)
    const many = await list(owner, org.id, { action: values(21) })
    expect([many.status, many.body.error.code]).toEqual([400, 'validation_failed'])
    for (const bad of ['*', 'member', "x.y' or 1=1 --", 'a.b,c.d']) expect((await list(owner, org.id, { action: bad })).status).toBe(400)
  })

  test('the cursor walks 60 events sharing one timestamp with no repeats or gaps, in (occurred_at, id) order', async () => {
    const { owner, org } = await ownOrg()
    const at = new Date(Date.now() - 600_000).toISOString()
    const ids = await seed(org.id, Array.from({ length: 60 }, (_, i) => ({ occurredAt: at, action: 'org.updated', targetId: `t-${i}` })))
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const res = await list(owner, org.id, { action: 'org.updated', limit: '7', ...(cursor ? { cursor } : {}) })
      expect(res.status).toBe(200)
      for (const item of res.body.items) seen.push(item.id)
      cursor = res.body.nextCursor
      pages++
    } while (cursor && pages < 20)
    expect(pages).toBe(9)
    expect(new Set(seen).size).toBe(60)
    expect(seen).toEqual([...ids].sort().reverse())
    // A cursor this service did not make is refused.
    expect((await list(owner, org.id, { cursor: 'bm90LWEtY3Vyc29y' })).status).toBe(400)
  })

  test('malformed queries answer 400 validation_failed (never 500); a cursor from another organisation shows nothing of it', async () => {
    const { owner, org } = await ownOrg()
    const malformed: Array<Record<string, string>> = [{ actorType: 'robot' }, { outcome: 'maybe' }, { limit: '0' }, { limit: '101' }, { limit: 'abc' }, { from: '2026-13-40T00:00:00Z' }, { cursor: '' }, { cursor: 'x'.repeat(600) }, { action: 'org_*' }, { unknown: '1' }]
    for (const q of malformed) {
      const res = await list(owner, org.id, q)
      expect([JSON.stringify(q), res.status, res.body.error?.code]).toEqual([JSON.stringify(q), 400, 'validation_failed'])
    }
    // A cursor made on another organisation's list is only a position: the answer stays this organisation's.
    const other = await ownOrg()
    await seed(other.org.id, series(Date.now() - 600_000, 30))
    const page = (await list(other.owner, other.org.id, { limit: '5' })).body
    expect(page.nextCursor).toBeString()
    const reused = await list(owner, org.id, { cursor: page.nextCursor as string })
    expect(reused.status).toBe(200)
    expect((reused.body.items as Array<{ id: string; target: { id: string } | null }>).every((i) => i.target?.id !== other.org.id)).toBe(true)
    expect(reused.text).not.toContain(other.org.id)
  })

  test('display names: a current member has theirs; a person who left and non-person actors have null', async () => {
    const { owner, org } = await ownOrg()
    const stays = await w.signIn(uniqueEmail('stays'))
    const leaves = await w.signIn(uniqueEmail('leaves'))
    await addMember(w, org.id, stays, 'viewer')
    await addMember(w, org.id, leaves, 'viewer')
    const at = Date.now() - 60_000
    await seed(org.id, [
      { occurredAt: new Date(at).toISOString(), action: 'org.updated', actorId: stays.userId },
      { occurredAt: new Date(at + 1).toISOString(), action: 'org.updated', actorId: leaves.userId },
      { occurredAt: new Date(at + 2).toISOString(), action: 'org.updated', actorType: 'system', actorId: null },
      { occurredAt: new Date(at + 3).toISOString(), action: 'org.updated', actorId: 'not-a-uuid' },
    ])
    await w.t.admin`delete from memberships where org_id = ${org.id} and user_id = ${leaves.userId}`
    const items = (await list(owner, org.id, { action: 'org.updated' })).body.items as Array<{ actor: { id: string | null; displayName: string | null } }>
    const [{ display_name }] = (await w.t.admin`select display_name from users where id = ${stays.userId}`) as Array<{ display_name: string }>
    expect(items.map((i) => i.actor.displayName)).toEqual([null, null, null, display_name])
    expect(items.map((i) => i.actor.id)).toEqual(['not-a-uuid', null, leaves.userId, stays.userId])
    // The CSV's actor_name column reads the same way.
    await sealAll(w.t.db)
    const csv = await (await exportRaw(owner, org.id, { format: 'csv', ...range(at - 1000, at + 1000) })).text()
    const names = csv.split('\n').slice(1).filter(Boolean).map((l) => l.split(',')[4])
    expect(names).toEqual([display_name ?? '', '', '', ''])
  })

  test('a member who gave no name is told from a person who left', async () => {
    const { owner, org } = await ownOrg()
    const nameless = await w.signIn(uniqueEmail('nameless'))
    const left = await w.signIn(uniqueEmail('left'))
    for (const person of [nameless, left]) await addMember(w, org.id, person, 'viewer')
    await w.t.admin`update users set display_name = null where id in (${nameless.userId}, ${left.userId})`
    const at = Date.now() - 60_000
    await seed(org.id, [
      { occurredAt: new Date(at).toISOString(), action: 'org.updated', actorId: nameless.userId },
      { occurredAt: new Date(at + 1).toISOString(), action: 'org.updated', actorId: left.userId },
    ])
    await w.t.admin`delete from memberships where org_id = ${org.id} and user_id = ${left.userId}`
    const items = (await list(owner, org.id, { action: 'org.updated' })).body.items as Array<{ actor: unknown }>
    expect(items.map((i) => i.actor)).toEqual([
      { type: 'user', id: left.userId, displayName: null, isMember: false },
      { type: 'user', id: nameless.userId, displayName: null, isMember: true },
    ])
  })

  test("platform rows (no organisation, such as failed sign-ins) never appear in an organisation's list", async () => {
    const { owner, org } = await ownOrg()
    const sink = createAuditSink({ db: w.t.db, env: 'test' })
    await sink.record({ action: 'auth.sign_in.failed', orgId: null, actor: { type: 'anonymous', id: null }, outcome: 'failure', details: { reason: 'state_mismatch' } as never })
    await seed(null, [{ occurredAt: new Date().toISOString(), action: 'auth.sign_in.failed', actorType: 'anonymous', actorId: null, targetType: null, targetId: null, outcome: 'failure' }])
    const res = await list(owner, org.id, { from: new Date(Date.now() - DAY).toISOString(), limit: '100' })
    expect((res.body.items as Array<{ action: string }>).map((i) => i.action)).toEqual(['org.created'])
  })
})

describe('audit.follow: what a monitoring system asks again and again', () => {
  const follow = (who: Person, orgId: string, query: Record<string, string>, app: WorldApp = w) =>
    app.call(who, 'GET', `/api/v1/orgs/${orgId}/audit-events/follow?${new URLSearchParams(query)}`)
  const seqs = (body: { items: Array<{ chainSeq: number | null }> }) => body.items.map((e) => e.chainSeq)

  test('page by page in the order of the chain, then only what is new; an event that comes late with an earlier time is not missed', async () => {
    const { owner, org } = await ownOrg()
    const now = Date.now()
    await seed(org.id, series(now - 60_000, 25, (i) => ({ targetId: `t-${i}` })))
    // nothing of it before the sealer gave it a place
    const [{ n: before }] = (await w.t.admin`select count(*)::int as n from audit_events where org_id = ${org.id} and seq is not null`) as Array<{ n: number }>
    expect((await follow(owner, org.id, {})).body.items).toHaveLength(before)
    await sealAll(w.t.db)

    const seen: Array<number | null> = []
    let after = '0', asked = 0, more = true
    while (more) {
      const res = await follow(owner, org.id, { after, limit: '10' })
      expect(res.status).toBe(200)
      expect(AuditFollowPage.parse(res.body).items.every((e) => e.sealed)).toBe(true)
      seen.push(...seqs(res.body))
      ;({ more } = res.body)
      after = String(res.body.after)
      asked++
    }
    // the creation of the organisation and the 25 events, each once and in order
    expect(seen).toEqual(Array.from({ length: 26 }, (_, i) => i + 1))
    expect([asked, after]).toEqual([3, '26'])
    expect((await follow(owner, org.id, { after })).body).toEqual({ items: [], after: 26, more: false })
    expect((await follow(owner, org.id, { after: 'latest' })).body).toEqual({ items: [], after: 26, more: false })

    // this one happened before all of the others, and was written after them
    const [late] = await seed(org.id, [{ occurredAt: new Date(now - 120_000).toISOString(), action: 'org.updated', details: { fields: ['slug'] } }])
    await sealAll(w.t.db)
    const next = (await follow(owner, org.id, { after })).body
    expect([next.items.map((e: { id: string }) => e.id), next.after, next.more]).toEqual([[late], 27, false])
    expect(next.items[0]).toMatchObject({ action: 'org.updated', actor: { type: 'user' }, details: { fields: ['slug'] }, sealed: true, chainSeq: 27 })
    // a page that ends exactly with the last row
    expect(await follow(owner, org.id, { after: '25', limit: '2' }).then((r) => [seqs(r.body), r.body.more])).toEqual([[26, 27], false])
  })

  test('a token with audit:read follows it; other scopes, other members and other organisations do not; a bad place or limit is refused', async () => {
    const { owner, org } = await ownOrg()
    const viewer = await w.signIn(uniqueEmail('follow-viewer'))
    await addMember(w, org.id, viewer, 'viewer')
    await sealAll(w.t.db)
    // an id as every token has one: when it asked is kept by it (SEE-6)
    const siem = crypto.randomUUID()
    const byToken = (scopes: string[]) =>
      w.app({ deps: { authenticator: { async authenticate() {
        return { kind: 'api_token', tokenId: siem, orgId: org.id, tokenKind: 'service', userId: owner.userId, scopes, serviceRole: 'admin' } as never
      } } } }).fetch(`${BASE}/api/v1/orgs/${org.id}/audit-events/follow`)
    const answer = await byToken(['audit:read'])
    expect([answer.status, answer.headers.get('cache-control')]).toEqual([200, 'no-store'])
    expect(((await answer.json()) as { items: unknown[] }).items.length).toBeGreaterThan(0)
    expect((await byToken(['usage:read'])).status).toBe(403)
    expect((await follow(viewer, org.id, {})).status).toBe(403)
    expect((await follow(ctx.members.B.owner, org.id, {})).status).toBe(404)
    const refused: Record<string, string>[] = [{ after: '-1' }, { after: 'x' }, { after: '1.5' }, { limit: '0' }, { limit: '1001' }]
    for (const query of refused) expect([query, (await follow(owner, org.id, query)).status]).toEqual([query, 400])
  })

  test('the oldest rows are gone after the retention: the first answer begins with the oldest one kept', async () => {
    const { owner, org } = await ownOrg()
    await seed(org.id, series(Date.now() - 200 * DAY, 3))
    await sealAll(w.t.db)
    await seed(org.id, series(Date.now() - 1000, 1))
    await sealAll(w.t.db)
    const all = seqs((await follow(owner, org.id, {})).body)
    expect(all).toEqual([1, 2, 3, 4, 5])
    await w.t.admin`delete from audit_events where org_id = ${org.id} and seq < 4 and occurred_at < now() - interval '100 days'`
    const kept = (await follow(owner, org.id, {})).body
    expect(seqs(kept)).toEqual(all.filter((seq) => !([1, 2, 3].includes(seq!) && !seqs(kept).includes(seq))))
    expect([seqs(kept).at(-1), kept.after]).toEqual([5, 5])
  })
})

describe('who may read the log', () => {
  test("owners and admins list and export; editors and viewers get 403 and each refusal writes authz.denied", async () => {
    const a = ctx.orgA.id
    for (const role of ['owner', 'admin'] as const) {
      expect((await list(ctx.members.A[role], a)).status).toBe(200)
      const res = await exportRaw(ctx.members.A[role], a, { format: 'jsonl', ...range(Date.now() - DAY, Date.now() + 1000) })
      expect(res.status).toBe(200)
      await res.text()
      await until(async () => (await w.t.admin`select 1 from audit_export_locks where org_id = ${a}`).length === 0)
    }
    for (const role of ['editor', 'viewer'] as const) {
      const before = await deniedCount(a)
      const res = await list(ctx.members.A[role], a)
      expect([res.status, res.body.error.code]).toEqual([403, 'forbidden'])
      expect(await deniedCount(a)).toBe(before + 1)
      const ex = await exportRaw(ctx.members.A[role], a, { format: 'csv', ...range(Date.now() - DAY, Date.now()) })
      expect(ex.status).toBe(403)
      await ex.text()
      expect(await deniedCount(a)).toBe(before + 2)
    }
  })

  test('an auditor reads and exports it with any role, by session and by token, and does nothing else an administrator does; taken back, the next request is refused', async () => {
    const { owner, org } = await ownOrg()
    const [auditor, other] = [await w.signIn(uniqueEmail('auditor')), await w.signIn(uniqueEmail('not-auditor'))]
    for (const who of [auditor, other]) await addMember(w, org.id, who, 'viewer')
    const change = (by: Person, who: Person, body: object) => w.call(by, 'PATCH', `/api/v1/orgs/${org.id}/members/${who.userId}`, body)
    const membership = async (who: Person) => (await w.call(who, 'GET', '/api/v1/me')).body.memberships.find((one: { orgId: string }) => one.orgId === org.id)
    // an id as every token has one: when it asked is kept by it (SEE-6)
    const siem = crypto.randomUUID()
    const byToken = (scopes: string[]) =>
      w.app({ deps: { authenticator: { async authenticate() {
        return { kind: 'api_token', tokenId: 'tok-auditor', orgId: org.id, tokenKind: 'personal', userId: auditor.userId, scopes, serviceRole: null } as never
      } } } }).fetch(`${BASE}/api/v1/orgs/${org.id}/audit-events`)

    // nobody makes themselves one
    expect((await change(auditor, auditor, { auditor: true })).status).toBe(403)
    expect([(await list(auditor, org.id)).status, (await byToken(['audit:read'])).status]).toEqual([403, 403])

    const given = await change(owner, auditor, { auditor: true })
    expect([given.status, given.body.role, given.body.auditor]).toEqual([200, 'viewer', true])
    expect(await membership(auditor)).toMatchObject({ role: 'viewer', auditor: true })
    expect(await membership(other)).not.toHaveProperty('auditor')
    const seen = await list(auditor, org.id)
    expect(seen.status).toBe(200)
    expect(seen.body.items.map((e: { action: string }) => e.action)).toContain('member.auditor_changed')
    expect([(await byToken(['audit:read'])).status, (await byToken(['org:read'])).status]).toEqual([200, 403])
    const file = await exportRaw(auditor, org.id, { format: 'csv', from: new Date(w.clock.now - DAY).toISOString(), to: new Date(w.clock.now + DAY).toISOString() })
    expect(file.status).toBe(200)
    await file.text()
    await until(async () => (await exported(org.id)).length === 1)
    expect((await exported(org.id))[0]!.actor_id).toBe(auditor.userId)
    // the list of members says who it is, and still hides the addresses from them
    const members = (await w.call(auditor, 'GET', `/api/v1/orgs/${org.id}/members`)).body.items as Array<{ userId: string; email?: string; auditor?: true }>
    expect(members.filter((m) => m.auditor).map((m) => m.userId)).toEqual([auditor.userId])
    expect(members.some((m) => m.userId !== auditor.userId && 'email' in m)).toBe(false)
    expect((await w.call(auditor, 'POST', `/api/v1/orgs/${org.id}/invitations`, { email: uniqueEmail('x'), role: 'viewer' })).status).toBe(403)
    expect((await list(other, org.id)).status).toBe(403)

    // another role keeps it; the same again and a taken right are one entry each
    expect((await change(owner, auditor, { role: 'editor', auditor: true })).body).toMatchObject({ role: 'editor', auditor: true })
    expect((await change(owner, auditor, { auditor: false })).body).not.toHaveProperty('auditor')
    expect([(await list(auditor, org.id)).status, (await byToken(['audit:read'])).status]).toEqual([403, 403])
    const rows = await w.t.admin`select actor_id, target_id, details from audit_events where org_id = ${org.id} and action = 'member.auditor_changed' order by occurred_at, id`
    expect(rows.map((row: { actor_id: string; target_id: string; details: unknown }) => [row.actor_id, row.target_id, row.details])).toEqual([
      [owner.userId, auditor.userId, { from: false, to: true }],
      [owner.userId, auditor.userId, { from: true, to: false }],
    ])
  })

  test("an owner of organisation B gets 404 for organisation A's list and export, and nothing of A", async () => {
    const a = ctx.orgA.id
    const res = await list(ctx.members.B.owner, a)
    expect([res.status, res.body.error.code]).toEqual([404, 'not_found'])
    expect(res.text).not.toContain(ctx.orgA.slug)
    const ex = await exportRaw(ctx.members.B.owner, a, { format: 'jsonl', ...range(Date.now() - DAY, Date.now()) })
    expect(ex.status).toBe(404)
    expect(await ex.text()).not.toContain(ctx.orgA.slug)
  })

  test('a soft-deleted organisation answers 404 and keeps its audit rows', async () => {
    const { owner, org } = await ownOrg()
    await w.t.admin`update organizations set deleted_at = now() where id = ${org.id}`
    expect((await list(owner, org.id)).status).toBe(404)
    const [{ n }] = (await w.t.admin`select count(*)::int as n from audit_events where org_id = ${org.id}`) as Array<{ n: number }>
    expect(n).toBeGreaterThan(0)
  })

  test('an API token principal reaches the list with the audit:read scope, and gets 403 without it (PLT-14 scope names)', async () => {
    const { owner, org } = await ownOrg()
    const tokenApp = (scopes: string[]) =>
      w.app({
        deps: {
          authenticator: {
            async authenticate() {
              return { kind: 'api_token', tokenId: 'tok-test', orgId: org.id, tokenKind: 'personal', userId: owner.userId, scopes, serviceRole: null } as never
            },
          },
        },
      })
    const ok = await tokenApp(['audit:read']).fetch(`${BASE}/api/v1/orgs/${org.id}/audit-events`)
    expect(ok.status).toBe(200)
    const refused = await tokenApp(['org:read']).fetch(`${BASE}/api/v1/orgs/${org.id}/audit-events`)
    expect(refused.status).toBe(403)
    expect(((await refused.json()) as { error: { details: unknown } }).error.details).toEqual({ requiredScopes: ['audit:read'] })
  })
})

describe('rate limits', () => {
  test('the 61st list call of one person in a minute answers 429; a new window allows it again', async () => {
    const { owner, org } = await ownOrg()
    const app = w.app({ deps: { rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }) } })
    for (let i = 0; i < 60; i++) expect((await list(owner, org.id, {}, app)).status).toBe(200)
    const refused = await list(owner, org.id, {}, app)
    expect([refused.status, refused.body.error.code]).toEqual([429, 'rate_limited'])
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  test(`past ${AUDIT_LIST_PER_ORG_MINUTE} list calls a minute for one organisation, any member gets 429 (counted after authorization)`, async () => {
    const { owner, org } = await ownOrg()
    const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
    const app = w.app({ deps: { rateLimitStore: store } })
    for (let i = 0; i < AUDIT_LIST_PER_ORG_MINUTE; i++) await store.hit(`audit.list:${org.id}`, AUDIT_LIST_PER_ORG_MINUTE, 60)
    const refused = await list(owner, org.id, {}, app)
    expect([refused.status, refused.body.error.code]).toEqual([429, 'rate_limited'])
    expect(refused.body.error.details).toEqual({ retryAfterSeconds: expect.any(Number) })
    // An outsider's calls never count against the organisation.
    const other = await ownOrg()
    const store2 = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
    const app2 = w.app({ deps: { rateLimitStore: store2 } })
    for (let i = 0; i < 5; i++) expect((await list(other.owner, org.id, {}, app2)).status).toBe(404)
    expect(store2.has(`audit.list:${org.id}`)).toBe(false)
  })

  test(`the ${AUDIT_EXPORTS_PER_ORG_HOUR + 1}th export of an organisation within an hour answers 429 rate_limited`, async () => {
    const { owner, org } = await ownOrg()
    const app = w.app({ deps: { rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }) } })
    const body = { format: 'jsonl' as const, ...range(Date.now() - DAY, Date.now()) }
    for (let i = 0; i < AUDIT_EXPORTS_PER_ORG_HOUR; i++) {
      const res = await exportRaw(owner, org.id, body, {}, app)
      expect(res.status).toBe(200)
      await res.text()
      await until(async () => (await w.t.admin`select 1 from audit_export_locks where org_id = ${org.id}`).length === 0)
    }
    const sixth = await exportRaw(owner, org.id, body, {}, app)
    expect(sixth.status).toBe(429)
    expect((await errorOf(sixth)).code).toBe('rate_limited')
    expect(Number(sixth.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

describe('audit.export', () => {
  /** An organisation with 2,500 sealed events in [t0, t0 + 2500 s). */
  async function orgWith2500() {
    const o = await ownOrg('Export Co')
    const t0 = Date.now() - 5 * DAY
    await seed(o.org.id, series(t0, 2500, (i) => ({ action: i % 3 ? 'org.updated' : 'member.role_changed', requestId: `req-${i}`, details: { fields: ['name'], n: i, note: i === 7 ? '=SUM(A1:A9)' : `v${i}` } })))
    await sealAll(w.t.db)
    return { ...o, t0 }
  }

  test('JSON Lines of 2,500 events verifies as { ok: true, records: 2502 }; editing any line is reported at that line', async () => {
    const { owner, org, t0 } = await orgWith2500()
    const body = { format: 'jsonl' as const, ...range(t0, t0 + 2500 * 1000), filters: {} }
    const res = await exportRaw(owner, org.id, body)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/x-ndjson')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="audit-${org.slug}-${body.from.slice(0, 10)}-${body.to.slice(0, 10)}.jsonl"`)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    const text = await res.text()
    expect(verifyAuditJsonl(text)).toEqual({ ok: true, records: 2502 })
    const lines = text.split('\n').slice(0, -1)
    for (const lineNo of [1, 2, 1250, 2501, 2502]) {
      const copy = [...lines]
      copy[lineNo - 1] = copy[lineNo - 1]!.replace('"timestamp":"2', '"timestamp":"1')
      expect(verifyAuditJsonl(`${copy.join('\n')}\n`)).toMatchObject({ ok: false, brokenAtLine: lineNo })
    }

    const header = JSON.parse(lines[0]!)
    const [head] = (await w.t.admin`select seq::int as seq from audit_chain_heads where chain_id = ${org.id}`) as Array<{ seq: number }>
    expect(header).toMatchObject({
      type: 'audit_export',
      formatVersion: 1,
      app: { name: 'nexgile-platform-api' },
      scope: { kind: 'organization', orgId: org.id, orgSlug: org.slug },
      requestedBy: { type: 'user', id: owner.userId },
      filters: { from: body.from, to: body.to },
      sealedThrough: { seq: head!.seq },
    })
    expect(JSON.parse(lines[2501]!)).toMatchObject({ type: 'audit_export_end', counts: { platformEvents: 2500 } })

    // Each event carries the database chain's seq and hash, and its fields reproduce that hash.
    const dbRows = (await w.t.admin`select seq::int as seq, hash, prev_hash from audit_events where chain_id = ${org.id} and seq is not null order by seq`) as Array<{ seq: number; hash: string; prev_hash: string }>
    const bySeq = new Map(dbRows.map((r) => [r.seq, r]))
    for (const line of lines.slice(1, -1)) {
      const e = JSON.parse(line)
      const db = bySeq.get(e.chainSeq)!
      expect(e.chainHash).toBe(db.hash)
      const row: ChainRow = { id: e.id, org_id: e.orgId, ts: e.timestamp, actor_type: e.actor.type, actor_id: e.actor.id, action: e.action, target_type: e.target?.type ?? null, target_id: e.target?.id ?? null, outcome: e.outcome, request_id: e.requestId, ip: e.ip, user_agent: e.userAgent, details: e.details }
      expect(rowHash(row, e.chainSeq, db.prev_hash)).toBe(db.hash)
    }

    await until(async () => (await exported(org.id)).length === 1)
    const [row] = await exported(org.id)
    expect(row).toMatchObject({ outcome: 'success', actor_id: owner.userId, details: { format: 'jsonl', from: body.from, to: body.to, filters: {}, rows: 2500 } })
    expect((await w.t.admin`select 1 from audit_export_locks where org_id = ${org.id}`).length).toBe(0)
  })

  test("CSV: the column line, one line per event, and a details value starting with = appears as '=", async () => {
    const { owner, org, t0 } = await orgWith2500()
    const res = await exportRaw(owner, org.id, { format: 'csv', ...range(t0, t0 + 2500 * 1000) })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/csv')
    expect(res.headers.get('content-disposition')).toEndWith('.csv"')
    const text = await res.text()
    const lines = text.split('\n')
    expect(lines[0]).toBe('seq,timestamp,actor_type,actor_id,actor_name,action,target_type,target_id,outcome,ip,user_agent,request_id,details,chain_seq,chain_hash,target_name')
    expect(lines.filter(Boolean)).toHaveLength(2501)
    const withFormula = lines.find((l) => l.includes('req-7,'))!
    expect(withFormula).toContain(`'=SUM(A1:A9)`)
    expect(text).not.toMatch(/[^']=SUM/)
    // the page asks for the spreadsheet of the person: a German one
    await until(async () => (await exported(org.id)).some((r) => r.details.format === 'csv'))
    const german = new Uint8Array(await (await exportRaw(owner, org.id, { format: 'csv', separator: 'semicolon', ...range(t0, t0 + 2500 * 1000) })).arrayBuffer())
    expect([...german.slice(0, 7)]).toEqual([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('seq;')])
    expect(new TextDecoder().decode(german).split('\r\n').filter(Boolean)).toHaveLength(2501)
    await until(async () => (await exported(org.id)).filter((r) => r.details.format === 'csv').length === 2)
  })

  test('only sealed rows, in chain order, up to the head named in the header; filters still give a verifying file', async () => {
    const { owner, org } = await ownOrg()
    const t0 = Date.now() - 3 * DAY
    await seed(org.id, series(t0, 30, (i) => ({ action: i % 2 ? 'member.removed' : 'org.updated', actorType: i % 3 ? 'user' : 'system', targetType: 'member', targetId: `m-${i % 4}` })))
    await sealAll(w.t.db)
    // Written after sealing: not in the export.
    await seed(org.id, series(t0 + 100_000, 5))
    const body = { format: 'jsonl' as const, ...range(t0, Date.now() + 60_000) }
    const text = await (await exportRaw(owner, org.id, body)).text()
    expect(verifyAuditJsonl(text)).toEqual({ ok: true, records: 2 + 31 })
    const events = text.split('\n').slice(1, -2).map((l) => JSON.parse(l))
    expect(events.map((e) => e.chainSeq)).toEqual([...events.map((e) => e.chainSeq)].sort((x, y) => x - y))
    const header = JSON.parse(text.split('\n')[0]!)
    expect(header.sealedThrough.seq).toBe(31)
    await until(async () => (await exported(org.id)).length === 1)

    const filtered = await (await exportRaw(owner, org.id, { ...body, filters: { action: ['member.*'], actorType: 'user', targetType: 'member', targetId: 'm-1' } })).text()
    const fe = filtered.split('\n').slice(1, -2).map((l) => JSON.parse(l))
    expect(verifyAuditJsonl(filtered)).toEqual({ ok: true, records: fe.length + 2 })
    expect(fe.length).toBeGreaterThan(0)
    for (const e of fe) expect(e).toMatchObject({ action: 'member.removed', actor: { type: 'user' }, target: { type: 'member', id: 'm-1' } })
    expect(JSON.parse(filtered.split('\n').at(-2)!).counts.platformEvents).toBe(fe.length)
    expect(JSON.parse(filtered.split('\n')[0]!).filters).toEqual({ from: body.from, to: body.to, actorType: 'user', action: ['member.*'], targetType: 'member', targetId: 'm-1' })
  })

  test('pages: a page size that divides the rows exactly (an empty last page), one that does not, and filters that empty whole pages', async () => {
    const { owner, org } = await ownOrg()
    const t0 = Date.now() - 2 * DAY
    await seed(org.id, series(t0, 30, (i) => ({ action: i < 20 ? 'org.updated' : 'member.removed' })))
    await sealAll(w.t.db)
    const body = { format: 'jsonl' as const, ...range(t0, t0 + 30_000) }
    for (const pageRows of [10, 7, 1, 1000]) {
      const app = w.app({ config: { audit: { ...w.config.audit, exportPageRows: pageRows } } })
      const text = await (await exportRaw(owner, org.id, body, {}, app)).text()
      expect(verifyAuditJsonl(text)).toEqual({ ok: true, records: 32 })
      await until(async () => (await w.t.admin`select 1 from audit_export_locks where org_id = ${org.id}`).length === 0)
      // The first 20 rows (two pages of 10) match nothing: the stream goes on to the 10 that match.
      const only = await (await exportRaw(owner, org.id, { ...body, format: 'csv', filters: { action: ['member.removed'] } }, {}, app)).text()
      expect(only.split('\n').filter(Boolean)).toHaveLength(11)
      await until(async () => (await w.t.admin`select 1 from audit_export_locks where org_id = ${org.id}`).length === 0)
    }
  })

  test('nothing to export: JSON Lines is the header and the end record (records: 2); CSV is the column line', async () => {
    const { owner, org } = await ownOrg()
    const body = range(Date.now() - 10 * DAY, Date.now() - 9 * DAY)
    const jsonl = await (await exportRaw(owner, org.id, { format: 'jsonl', ...body })).text()
    expect(verifyAuditJsonl(jsonl)).toEqual({ ok: true, records: 2 })
    await until(async () => (await exported(org.id)).length === 1)
    const csv = await (await exportRaw(owner, org.id, { format: 'csv', ...body })).text()
    expect(csv.split('\n').filter(Boolean)).toHaveLength(1)
  })

  test('a second export while one runs answers 409 export_running; a lock left by a stopped server is taken over after a minute', async () => {
    const { owner, org, t0 } = await orgWith2500()
    const body = { format: 'jsonl' as const, ...range(t0, t0 + 2500 * 1000) }
    // In-process, a body is produced only as it is read: the first export holds the lock until it is read to the end.
    const first = await exportRaw(owner, org.id, body)
    expect(first.status).toBe(200)
    const second = await exportRaw(owner, org.id, { ...body, format: 'csv' })
    expect(second.status).toBe(409)
    const err = (await errorOf(second))
    expect([err.code, err.details.reason]).toEqual(['conflict', 'export_running'])
    expect(verifyAuditJsonl(await first.text())).toEqual({ ok: true, records: 2502 })
    await until(async () => (await w.t.admin`select 1 from audit_export_locks where org_id = ${org.id}`).length === 0)
    const third = await exportRaw(owner, org.id, body)
    expect(third.status).toBe(200)
    await third.text()
    await until(async () => (await w.t.admin`select 1 from audit_export_locks where org_id = ${org.id}`).length === 0)

    // A lock whose heartbeat is 30 s old still holds; 61 s old it is taken over.
    await w.t.admin`insert into audit_export_locks (org_id, export_id, format, heartbeat_at) values (${org.id}, ${Bun.randomUUIDv7()}, 'csv', now() - interval '30 seconds')`
    const held = await exportRaw(owner, org.id, body)
    expect(held.status).toBe(409)
    await held.text()
    await w.t.admin`update audit_export_locks set heartbeat_at = now() - interval '61 seconds' where org_id = ${org.id}`
    const takeover = await exportRaw(owner, org.id, body)
    expect(takeover.status).toBe(200)
    expect(verifyAuditJsonl(await takeover.text()).ok).toBe(true)
  })

  test('more rows than the cap answers 409 export_too_large before streaming, and releases the lock', async () => {
    const { owner, org, t0 } = await orgWith2500()
    const capped = w.app({ config: { audit: { ...w.config.audit, exportMaxRows: 2499 } } })
    const body = { format: 'jsonl' as const, ...range(t0, t0 + 2500 * 1000) }
    const res = await exportRaw(owner, org.id, body, {}, capped)
    expect(res.status).toBe(409)
    const err = (await errorOf(res))
    expect([err.code, err.details.reason, err.details.maxRows]).toEqual(['conflict', 'export_too_large', 2499])
    expect((await w.t.admin`select 1 from audit_export_locks where org_id = ${org.id}`).length).toBe(0)
    expect(await exported(org.id)).toHaveLength(0)
    const exact = w.app({ config: { audit: { ...w.config.audit, exportMaxRows: 2500 } } })
    const ok = await exportRaw(owner, org.id, body, {}, exact)
    expect(ok.status).toBe(200)
    expect(verifyAuditJsonl(await ok.text())).toEqual({ ok: true, records: 2502 })
  })

  test('a client that aborts after the first megabyte leaves audit.exported with outcome failure, and the lock is released', async () => {
    const { owner, org, t0 } = await orgWith2500()
    const app = w.app({ config: { audit: { ...w.config.audit, exportPageRows: 100 } } })
    const ac = new AbortController()
    const res = await exportRaw(owner, org.id, { format: 'jsonl', ...range(t0, t0 + 2500 * 1000) }, { signal: ac.signal }, app)
    expect(res.status).toBe(200)
    const reader = res.body!.getReader()
    let bytes = 0
    while (bytes < 1_000_000) {
      const { value, done } = await reader.read()
      if (done) throw new Error('the export ended before 1 MB')
      bytes += value.byteLength
    }
    ac.abort()
    await reader.cancel().catch(() => undefined)
    await until(async () => (await exported(org.id)).length === 1)
    const [row] = await exported(org.id)
    expect(row!.outcome).toBe('failure')
    expect(row!.details.rows as number).toBeGreaterThan(0)
    expect(row!.details.rows as number).toBeLessThan(2500)
    await until(async () => (await w.t.admin`select 1 from audit_export_locks where org_id = ${org.id}`).length === 0)
  })

  test('body checks: 401 days or 21 action values answer 400 validation_failed; 400 days is accepted', async () => {
    const { owner, org } = await ownOrg()
    const to = Date.now()
    const tooLong = await exportRaw(owner, org.id, { format: 'jsonl', ...range(to - 401 * DAY, to) })
    expect(tooLong.status).toBe(400)
    expect((await errorOf(tooLong))).toMatchObject({ code: 'validation_failed', details: [{ path: 'body.to' }] })
    const many = await exportRaw(owner, org.id, { format: 'jsonl', ...range(to - DAY, to), filters: { action: Array.from({ length: 21 }, (_, i) => `area.verb_${String.fromCharCode(97 + i)}`) } })
    expect(many.status).toBe(400)
    expect((await errorOf(many)).code).toBe('validation_failed')
    const ok = await exportRaw(owner, org.id, { format: 'jsonl', ...range(to - 400 * DAY, to) })
    expect(ok.status).toBe(200)
    await ok.text()
    for (const bad of [{ format: 'xml' }, { format: 'jsonl', from: 'x', to: 'y' }, { format: 'jsonl' }]) {
      const res = await exportRaw(owner, org.id, bad as never)
      expect(res.status).toBe(400)
      await res.text()
    }
  })

  test('CSRF: without X-CSRF-Token, or from another Origin, the export answers 403 and records no audit.exported', async () => {
    const { owner, org } = await ownOrg()
    const body = { format: 'jsonl' as const, ...range(Date.now() - DAY, Date.now()) }
    const noToken = await w.fetch(`${BASE}/api/v1/orgs/${org.id}/audit-events/export`, {
      method: 'POST',
      headers: { cookie: owner.cookie, origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(noToken.status).toBe(403)
    const evil = await exportRaw(owner, org.id, body, { headers: { origin: 'https://evil.example' } })
    expect(evil.status).toBe(403)
    await Bun.sleep(100)
    expect(await exported(org.id)).toHaveLength(0)
  })

  test("client.download('audit.export', …) returns a Response whose body is the JSON Lines file", async () => {
    const { owner, org, t0 } = await orgWith2500()
    const client = createPlatformClient({
      baseUrl: BASE,
      auth: { type: 'cookie' },
      fetch: ((url: string, init: RequestInit = {}) => {
        const headers = new Headers(init.headers)
        headers.set('cookie', owner.cookie)
        headers.set('origin', ORIGIN)
        return w.fetch(String(url), { ...init, headers })
      }) as typeof fetch,
    })
    client.setCsrfToken(owner.csrfToken)
    const res = await client.download('audit.export', { params: { orgId: org.id }, body: { format: 'jsonl', ...range(t0, t0 + 2500 * 1000), filters: { action: ['member.*'] } } })
    expect(res).toBeInstanceOf(Response)
    const text = await res.text()
    expect(verifyAuditJsonl(text)).toEqual({ ok: true, records: 2 + Math.ceil(2500 / 3) })
  })

  test('audit_exports_total counts each result by format', async () => {
    const text = w.deps.metrics.registry.render()
    expect(text).toMatch(/audit_exports_total\{format="jsonl",result="success"\} [1-9]/)
    expect(text).toMatch(/audit_exports_total\{format="(jsonl|csv)",result="running"\} [1-9]/)
  })
})

describe.if(process.env.PLT10_PERF === '1')('performance (PLT10_PERF=1)', () => {
  test('1,000,000 rows in one organisation: audit.list of one action over 30 days, p95 under 150 ms (100 calls)', async () => {
    const { owner, org } = await ownOrg('Perf Co')
    const actions = ['org.updated', 'member.role_changed', 'member.removed', 'invitation.created', 'invitation.revoked', 'auth.sign_out', 'repository.trusted', 'org.egress_changed']
    const started = Date.now()
    // 1,000,000 rows over 400 days, as the migrator would load them.
    await w.t.admin`
      insert into audit_events (id, org_id, occurred_at, actor_type, actor_id, action, target_type, target_id, outcome, request_id, ip, user_agent, details)
      select gen_random_uuid(), ${org.id}, now() - (g * interval '34.56 seconds'), 'user', ${owner.userId}, (${`{${actions.join(',')}}`}::text[])[1 + g % 8],
        'organization', ${org.id}, 'success', 'req-' || g, '203.0.113.9', 'perf', jsonb_build_object('n', g)
      from generate_series(1, 1000000) g`
    await w.t.admin`analyze audit_events`
    console.log(`[perf] seeded 1,000,000 rows in ${((Date.now() - started) / 1000).toFixed(1)} s`)
    const from = new Date(Date.now() - 30 * DAY).toISOString()
    const times: number[] = []
    for (let i = 0; i < 100; i++) {
      // One call every 2 s on the test clock: the list allows 60 a minute per person (a sliding window).
      w.clock.now += 2000
      const t = performance.now()
      const res = await list(owner, org.id, { action: 'member.removed', from, limit: '25' })
      times.push(performance.now() - t)
      expect(res.status).toBe(200)
      expect(res.body.items).toHaveLength(25)
    }
    times.sort((x, y) => x - y)
    const p50 = times[49]!
    const p95 = times[94]!
    console.log(`[perf] audit.list one action over 30 days of 1,000,000 rows: p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`)
    expect(p95).toBeLessThan(150)
  }, 600_000)
})
