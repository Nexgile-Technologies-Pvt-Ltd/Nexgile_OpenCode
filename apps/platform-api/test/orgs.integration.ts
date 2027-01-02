/**
 * Organisations against PostgreSQL (PLT-04): create, list, read, rename, slugs and their reservation, the quota,
 * Idempotency-Key, egress settings, deletion (confirmation, recent sign-in, the org.on_deleted job and its hooks),
 * ownership transfer and the session's current organisation. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { Lifecycle } from '../src/lifecycle.ts'
import { registerPlatformJobs } from '../src/jobs/platform-jobs.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { startWorker } from '../src/jobs/worker.ts'
import { registerOnOrgDeleted } from '../src/modules/orgs/hooks.ts'
import { cleanupSlugReservations } from '../src/modules/orgs/store.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person } from './helpers/two-orgs.ts'

let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  await w?.close()
})

const DAY = 86_400_000
let slugCounter = 0
const slug = (name: string) => `${name}-${++slugCounter}-${Date.now().toString(36)}`

async function auditRows(action: string, targetId?: string) {
  return (await w.t.admin`
    select org_id, actor_id, action, target_type, target_id, outcome, details, details::text as text from audit_events
    where action = ${action} and (${targetId ?? null}::text is null or target_id = ${targetId ?? null}::text) order by occurred_at`) as Array<{
    org_id: string | null
    actor_id: string | null
    action: string
    target_type: string | null
    target_id: string | null
    outcome: string
    details: Record<string, unknown>
    text: string
  }>
}

describe('create, list and read', () => {
  test('a signed-in person creates an organisation and is its owner; GET /api/v1/orgs lists it with role owner; GET shows myRole and memberCount', async () => {
    const dev = await w.signIn(uniqueEmail('dev'))
    const s = slug('manual-test')
    const created = await w.call(dev, 'POST', '/api/v1/orgs', { name: '  Manual Test  ', slug: s })
    expect(created.status).toBe(201)
    expect(created.body.org).toMatchObject({ slug: s, name: 'Manual Test' })
    const orgId = created.body.org.id as string
    const list = await w.call(dev, 'GET', '/api/v1/orgs')
    expect(list.status).toBe(200)
    expect(list.body.items).toEqual([{ id: orgId, slug: s, name: 'Manual Test', createdAt: created.body.org.createdAt, role: 'owner' }])
    const got = await w.call(dev, 'GET', `/api/v1/orgs/${orgId}`)
    expect(got.status).toBe(200)
    expect(got.body).toEqual({ org: created.body.org, myRole: 'owner', memberCount: 1 })
    const [row] = await w.t.admin`select created_by from organizations where id = ${orgId}`
    expect(row.created_by).toBe(dev.userId)
    const audit = await auditRows('org.created', orgId)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ org_id: orgId, actor_id: dev.userId, outcome: 'success', target_type: 'organization' })
    // /me lists it too.
    const me = await w.call(dev, 'GET', '/api/v1/me')
    expect(me.body.memberships).toEqual([{ orgId, slug: s, name: 'Manual Test', role: 'owner' }])
    expect(me.body.currentOrgId).toBeNull()
  })

  test('slugs: ab, -acme, Acme and a 41-character slug give 400 validation_failed; api gives 400 (reserved); a slug in use gives 409 slug_taken', async () => {
    const p = await w.signIn(uniqueEmail('slugs'))
    // Every create counts against the 10-an-hour rate limit, refused ones too: each request gets its own hour.
    const post = (body: unknown) => {
      w.clock.now += 3600_000
      return w.call(p, 'POST', '/api/v1/orgs', body)
    }
    for (const bad of ['ab', '-acme', 'Acme', 'a'.repeat(41), 'acme-', 'ac me']) {
      const res = await post({ name: 'X', slug: bad })
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('validation_failed')
    }
    for (const reserved of ['api', 'admin', 'www', 'app', 'auth', 'static', 'docs', 'status', 'nexgile']) {
      const res = await post({ name: 'X', slug: reserved })
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('validation_failed')
      expect(res.text).toContain('reserved')
    }
    for (const badName of ['', '   ', 'a'.repeat(81), 'tab\there']) {
      expect((await post({ name: badName, slug: slug('nm') })).status).toBe(400)
    }
    const s = slug('taken')
    expect((await post({ name: 'One', slug: s })).status).toBe(201)
    const other = await w.signIn(uniqueEmail('other'))
    const again = await w.call(other, 'POST', '/api/v1/orgs', { name: 'Two', slug: s })
    expect(again.status).toBe(409)
    // QAL-1: with one beside it that nobody has
    expect(again.body.error).toMatchObject({ code: 'conflict', details: { reason: 'slug_taken', suggestedSlug: `${s}-2` } })
    // Nothing was left behind by the refused create, and by the look for a free one.
    const [n] = await w.t.admin`select count(*)::int as n from organizations where slug = ${s} or name = ${s}`
    expect(n.n).toBe(1)
    const [kept] = await w.t.admin`select count(*)::int as n from org_slugs where slug like ${`${s}%`}`
    expect(kept.n).toBe(1)
    // The one that was offered can be taken, and the next person is offered another
    expect((await w.call(other, 'POST', '/api/v1/orgs', { name: 'Two', slug: `${s}-2` })).status).toBe(201)
    expect((await post({ name: 'Three', slug: s })).body.error.details.suggestedSlug).toBe(`${s}-3`)
  })

  test('two creates of one slug at the same moment: one 201, one 409 slug_taken', async () => {
    const a = await w.signIn(uniqueEmail('race-a'))
    const b = await w.signIn(uniqueEmail('race-b'))
    const s = slug('race')
    const [x, y] = await Promise.all([w.call(a, 'POST', '/api/v1/orgs', { name: 'A', slug: s }), w.call(b, 'POST', '/api/v1/orgs', { name: 'B', slug: s })])
    expect([x.status, y.status].sort()).toEqual([201, 409])
    const loser = x.status === 409 ? x : y
    expect(loser.body.error.details.reason).toBe('slug_taken')
  })

  test('two POST /api/v1/orgs with one Idempotency-Key create one organisation and both answer 201 with the same org.id', async () => {
    const p = await w.signIn(uniqueEmail('idem'))
    const s = slug('idem')
    const key = `org-create-${crypto.randomUUID()}`
    const first = await w.call(p, 'POST', '/api/v1/orgs', { name: 'Idem', slug: s }, { 'idempotency-key': key })
    const second = await w.call(p, 'POST', '/api/v1/orgs', { name: 'Idem', slug: s }, { 'idempotency-key': key })
    expect(first.status).toBe(201)
    expect(second.status).toBe(201)
    expect(second.body.org.id).toBe(first.body.org.id)
    expect(second.headers.get('idempotent-replayed')).toBe('true')
    const [n] = await w.t.admin`select count(*)::int as n from organizations where slug = ${s}`
    expect(n.n).toBe(1)
  })

  test('the 11th organisation of one person answers 402 quota_exceeded (limit orgs_per_user)', async () => {
    const p = await w.signIn(uniqueEmail('quota'))
    for (let i = 0; i < 10; i++) {
      if (i === 5) w.clock.now += 2 * 3600_000 // past the 10-an-hour rate limit, which counts the same requests
      const res = await w.call(p, 'POST', '/api/v1/orgs', { name: `Q${i}`, slug: slug('q') })
      expect(res.status).toBe(201)
    }
    const fresh = p
    const eleventh = await w.call(fresh, 'POST', '/api/v1/orgs', { name: 'Q10', slug: slug('q') })
    expect(eleventh.status).toBe(402)
    expect(eleventh.body.error).toMatchObject({ code: 'quota_exceeded', details: { limit: 'orgs_per_user', max: 10 } })
    // Leaving one of them frees a place (the quota counts organisations the person created and still belongs to)…
    const [mine] = await w.t.admin`select id from organizations where created_by = ${p.userId} order by created_at limit 1`
    const second = await w.signIn(uniqueEmail('co-owner'))
    await addMember(w, mine.id, second, 'owner')
    expect((await w.call(fresh, 'DELETE', `/api/v1/orgs/${mine.id}/members/${p.userId}`)).status).toBe(204)
    expect((await w.call(fresh, 'POST', '/api/v1/orgs', { name: 'Q11', slug: slug('q') })).status).toBe(201)
  })

  test('the create rate limit is 10 an hour per person: the 11th within the hour answers 429', async () => {
    const app = w.app({ config: { orgs: { maxOrgsPerUser: 100, defaultMaxMembers: 50 } } })
    const p = await app.signIn(uniqueEmail('rate'))
    for (let i = 0; i < 10; i++) expect((await app.call(p, 'POST', '/api/v1/orgs', { name: 'R', slug: slug('rate') })).status).toBe(201)
    const limited = await app.call(p, 'POST', '/api/v1/orgs', { name: 'R', slug: slug('rate') })
    expect(limited.status).toBe(429)
    expect(limited.body.error.code).toBe('rate_limited')
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  test('parallel creates by one person never pass the quota', async () => {
    const app = w.app({ config: { orgs: { maxOrgsPerUser: 3, defaultMaxMembers: 50 } } })
    const p = await app.signIn(uniqueEmail('par'))
    const answers = await Promise.all(Array.from({ length: 8 }, () => app.call(p, 'POST', '/api/v1/orgs', { name: 'P', slug: slug('par') })))
    expect(answers.filter((a) => a.status === 201)).toHaveLength(3)
    expect(answers.filter((a) => a.status === 402)).toHaveLength(5)
  })

  test('GET /api/v1/orgs/:orgId of an organisation the caller is not in, or that does not exist, answers 404', async () => {
    const p = await w.signIn(uniqueEmail('stranger'))
    const owner = await w.signIn(uniqueEmail('owner'))
    const org = await createOrg(w, owner, 'Private', slug('private'))
    for (const id of [org.id, '00000000-0000-7000-8000-000000000000']) {
      const res = await w.call(p, 'GET', `/api/v1/orgs/${id}`)
      expect(res.status).toBe(404)
      expect(res.body.error.code).toBe('not_found')
      expect(res.text).not.toContain('Private')
    }
    expect((await w.call(p, 'GET', '/api/v1/orgs/not-a-uuid')).status).toBe(400)
    const denied = await auditRows('authz.denied')
    const mine = denied.filter((d) => d.actor_id === p.userId)
    expect(mine.length).toBeGreaterThanOrEqual(2)
    // A probe of another organisation is a platform row naming the organisation, not a row in its own log.
    expect(mine.every((d) => d.org_id === null && d.details.reason === 'not_member' && d.details.action === 'org.read')).toBe(true)
    expect(mine.map((d) => d.target_id)).toContain(org.id)
  })
})

describe('rename and slug reservation', () => {
  test('PATCH renames and changes the slug (org.updated with the fields); the old slug stays reserved for 30 days, then anyone may take it', async () => {
    const owner = await w.signIn(uniqueEmail('rename'))
    const oldSlug = slug('old-slug')
    const newSlug = slug('new-slug')
    const org = await createOrg(w, owner, 'Before', oldSlug)
    const res = await w.call(owner, 'PATCH', `/api/v1/orgs/${org.id}`, { name: 'After', slug: newSlug })
    expect(res.status).toBe(200)
    expect(res.body.org).toMatchObject({ id: org.id, name: 'After', slug: newSlug })
    const audit = await auditRows('org.updated', org.id)
    expect(audit.at(-1)?.details).toMatchObject({ fields: ['name', 'slug'], slug: { from: oldSlug, to: newSlug } })
    expect((await w.call(owner, 'PATCH', `/api/v1/orgs/${org.id}`, {})).status).toBe(400)

    const other = await w.signIn(uniqueEmail('squatter'))
    const blocked = await w.call(other, 'POST', '/api/v1/orgs', { name: 'Squat', slug: oldSlug })
    expect(blocked.status).toBe(409)
    expect(blocked.body.error.details.reason).toBe('slug_taken')
    w.clock.now += 29 * DAY
    // (The sessions have expired by now: sign in again.)
    const again = await w.call(await w.signIn(other.email), 'POST', '/api/v1/orgs', { name: 'Squat', slug: oldSlug })
    expect(again.status).toBe(409)
    w.clock.now += DAY + 1000
    const later = await w.signIn(other.email)
    const taken = await w.call(later, 'POST', '/api/v1/orgs', { name: 'Squat', slug: oldSlug })
    expect(taken.status).toBe(201)
  })

  test('/me tells its members which slugs it had before, until somebody else has the slug or a year has passed; nobody else hears of them', async () => {
    const [owner, member, stranger] = [await w.signIn(uniqueEmail('moved')), await w.signIn(uniqueEmail('moved-member')), await w.signIn(uniqueEmail('moved-stranger'))]
    const [first, second, third] = [slug('moved-a'), slug('moved-b'), slug('moved-c')]
    const org = await createOrg(w, owner, 'Moved', first)
    await addMember(w, org.id, member, 'viewer')
    await createOrg(w, stranger, 'Stranger', slug('stranger'))
    const told = async (who: { email: string }) => ((await w.call(await w.signIn(who.email), 'GET', '/api/v1/me')).body.memberships as Array<{ orgId: string; formerSlugs?: string[] }>).map((m) => [m.orgId === org.id, m.formerSlugs])
    expect(await told(member)).toEqual([[true, undefined]])
    for (const next of [second, third]) {
      w.clock.now += 1000
      expect((await w.call(owner, 'PATCH', `/api/v1/orgs/${org.id}`, { slug: next })).status).toBe(200)
    }
    for (const who of [owner, member]) expect(await told(who)).toEqual([[true, [second, first]]])
    expect(await told(stranger)).toEqual([[false, undefined]])

    w.clock.now += 31 * DAY
    await cleanupSlugReservations(w.t.db, w.clock.now)
    expect(await told(member)).toEqual([[true, [second, first]]])
    expect((await w.call(await w.signIn(stranger.email), 'POST', '/api/v1/orgs', { name: 'Takes it', slug: first })).status).toBe(201)
    expect(await told(member)).toEqual([[true, [second]]])
    w.clock.now += 335 * DAY
    await cleanupSlugReservations(w.t.db, w.clock.now)
    expect(await told(member)).toEqual([[true, undefined]])
  })

  test('an organisation takes its own released slug back; another organisation cannot take a slug in use; no change writes no audit row', async () => {
    const owner = await w.signIn(uniqueEmail('back'))
    const first = slug('first')
    const second = slug('second')
    const org = await createOrg(w, owner, 'Back', first)
    expect((await w.call(owner, 'PATCH', `/api/v1/orgs/${org.id}`, { slug: second })).status).toBe(200)
    const back = await w.call(owner, 'PATCH', `/api/v1/orgs/${org.id}`, { slug: first })
    expect(back.status).toBe(200)
    expect(back.body.org.slug).toBe(first)
    const [rows] = await w.t.admin`select count(*)::int as n from org_slugs where org_id = ${org.id} and released_at is null`
    expect(rows.n).toBe(1)
    const otherOwner = await w.signIn(uniqueEmail('other-org'))
    const otherOrg = await createOrg(w, otherOwner, 'Other', slug('other'))
    const clash = await w.call(otherOwner, 'PATCH', `/api/v1/orgs/${otherOrg.id}`, { slug: first })
    expect(clash.status).toBe(409)
    expect(clash.body.error.details).toEqual({ reason: 'slug_taken', suggestedSlug: `${first}-2` })
    const [offered] = await w.t.admin`select count(*)::int as n from org_slugs where slug = ${`${first}-2`}`
    expect(offered.n).toBe(0)
    const before = (await auditRows('org.updated', org.id)).length
    expect((await w.call(owner, 'PATCH', `/api/v1/orgs/${org.id}`, { name: 'Back' })).status).toBe(200)
    expect((await auditRows('org.updated', org.id)).length).toBe(before)
  })

  test('an editor or viewer cannot rename (403, authz.denied with the action and reason role)', async () => {
    const owner = await w.signIn(uniqueEmail('o'))
    const editor = await w.signIn(uniqueEmail('e'))
    const org = await createOrg(w, owner, 'Roles', slug('roles'))
    await addMember(w, org.id, editor, 'editor')
    const res = await w.call(editor, 'PATCH', `/api/v1/orgs/${org.id}`, { name: 'Hacked' })
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('forbidden')
    const denied = (await auditRows('authz.denied')).filter((d) => d.actor_id === editor.userId)
    expect(denied.at(-1)).toMatchObject({ org_id: org.id, outcome: 'denied', details: { action: 'org.update', reason: 'role' } })
    const [row] = await w.t.admin`select name from organizations where id = ${org.id}`
    expect(row.name).toBe('Roles')
  })
})

describe('egress settings', () => {
  test('an admin sets ["api.example.com", "*.example.org"]; GET returns it; org.egress_changed names what changed; bad entries give 400; an editor gets 403', async () => {
    const owner = await w.signIn(uniqueEmail('eg-owner'))
    const admin = await w.signIn(uniqueEmail('eg-admin'))
    const editor = await w.signIn(uniqueEmail('eg-editor'))
    const org = await createOrg(w, owner, 'Egress', slug('egress'))
    await addMember(w, org.id, admin, 'admin')
    await addMember(w, org.id, editor, 'editor')
    expect((await w.call(editor, 'GET', `/api/v1/orgs/${org.id}/settings/egress`)).body).toEqual({ allowedHosts: [] })
    const set = await w.call(admin, 'PUT', `/api/v1/orgs/${org.id}/settings/egress`, { allowedHosts: ['api.example.com', '*.example.org', 'api.example.com'] })
    expect(set.status).toBe(200)
    expect(set.body).toEqual({ allowedHosts: ['api.example.com', '*.example.org'] })
    expect((await w.call(editor, 'GET', `/api/v1/orgs/${org.id}/settings/egress`)).body).toEqual({ allowedHosts: ['api.example.com', '*.example.org'] })
    const changed = await auditRows('org.egress_changed', org.id)
    expect(changed).toHaveLength(1)
    expect(changed[0]?.details).toMatchObject({ added: ['api.example.com', '*.example.org'], removed: [] })
    await w.call(admin, 'PUT', `/api/v1/orgs/${org.id}/settings/egress`, { allowedHosts: ['*.example.org', 'git.example.net'] })
    expect((await auditRows('org.egress_changed', org.id)).at(-1)?.details).toMatchObject({ added: ['git.example.net'], removed: ['api.example.com'] })

    // made from a list that somebody changed since: refused with the list as it is, and nothing changes
    const stale = await w.call(admin, 'PUT', `/api/v1/orgs/${org.id}/settings/egress`, { allowedHosts: ['late.example.com'], expectedHosts: ['api.example.com', '*.example.org'] })
    expect(stale.status).toBe(409)
    expect(stale.body.error).toMatchObject({ code: 'conflict', details: { reason: 'list_changed', allowedHosts: ['*.example.org', 'git.example.net'] } })
    expect((await w.call(admin, 'GET', `/api/v1/orgs/${org.id}/settings/egress`)).body.allowedHosts).toEqual(['*.example.org', 'git.example.net'])
    expect((await w.call(admin, 'PUT', `/api/v1/orgs/${org.id}/settings/egress`, { allowedHosts: ['*.example.org'], expectedHosts: ['git.example.net', '*.example.org'] })).status).toBe(200)

    const many = Array.from({ length: 201 }, (_, i) => `h${i}.example.com`)
    for (const bad of [many, ['https://x.example.com'], ['10.0.0.1'], ['*.*.example.com'], ['API.example.com'], ['x.example.com:443'], ['x.example.com/path'], ['localhost'], ['']]) {
      const res = await w.call(admin, 'PUT', `/api/v1/orgs/${org.id}/settings/egress`, { allowedHosts: bad })
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('validation_failed')
    }
    expect((await w.call(admin, 'PUT', `/api/v1/orgs/${org.id}/settings/egress`, { allowedHosts: many.slice(0, 200) })).status).toBe(200)
    const denied = await w.call(editor, 'PUT', `/api/v1/orgs/${org.id}/settings/egress`, { allowedHosts: [] })
    expect(denied.status).toBe(403)
    expect((await w.call(editor, 'GET', `/api/v1/orgs/${org.id}/settings/egress`)).body.allowedHosts).toHaveLength(200)
    // The rest of the settings object is kept.
    const [row] = await w.t.admin`select settings from organizations where id = ${org.id}`
    expect(Object.keys(row.settings)).toEqual(['egress'])
  })
})

describe('the time zone (TRC-4)', () => {
  test('none is UTC; an Admin sets one, once in the audit log, and takes it back; every member reads it; a name that is no time zone, or a viewer, is refused', async () => {
    const [owner, admin, viewer, outsider] = [await w.signIn(uniqueEmail('tz-owner')), await w.signIn(uniqueEmail('tz-admin')), await w.signIn(uniqueEmail('tz-viewer')), await w.signIn(uniqueEmail('tz-other'))]
    const org = await createOrg(w, owner, 'Time zone', slug('tz'))
    await addMember(w, org.id, admin, 'admin')
    await addMember(w, org.id, viewer, 'viewer')
    const path = `/api/v1/orgs/${org.id}/settings/time-zone`
    const get = async (who: Person) => (await w.call(who, 'GET', path)).body
    const set = (who: Person, timeZone: unknown) => w.call(who, 'PUT', path, { timeZone })
    expect(await get(viewer)).toEqual({ timeZone: null })
    expect((await set(admin, 'Europe/Vienna')).body).toEqual({ timeZone: 'Europe/Vienna' })
    await set(owner, 'Europe/Vienna')
    expect(await get(viewer)).toEqual({ timeZone: 'Europe/Vienna' })
    expect((await set(viewer, 'Asia/Tokyo')).status).toBe(403)
    for (const res of [await w.call(outsider, 'GET', path), await set(outsider, 'Asia/Tokyo')]) expect(res.status).toBe(404)
    for (const bad of ['Mars/Olympus', '', "UTC'; drop table organizations; --", 5, undefined]) expect((await set(admin, bad)).status).toBe(400)
    expect(await get(viewer)).toEqual({ timeZone: 'Europe/Vienna' })
    expect((await set(admin, null)).body).toEqual({ timeZone: null })
    expect((await auditRows('org.time_zone_changed', org.id)).map((r) => r.details)).toEqual([{ time_zone: 'Europe/Vienna' }, { time_zone: null }])
  })
})

describe('the largest file for a workspace (SHW-8)', () => {
  test('an Admin chooses less than the installation allows, once in the audit log; every member reads it; a second person who saw another number is told', async () => {
    const [owner, admin, editor, viewer, outsider] = await Promise.all(['owner', 'admin', 'editor', 'viewer', 'other'].map((name) => w.signIn(uniqueEmail(`fl-${name}`)))) as [Person, Person, Person, Person, Person]
    const org = await createOrg(w, owner, 'File limit', slug('fl'))
    await addMember(w, org.id, admin, 'admin')
    await addMember(w, org.id, editor, 'editor')
    await addMember(w, org.id, viewer, 'viewer')
    const path = `/api/v1/orgs/${org.id}/settings/file-limit`
    const get = async (who: Person) => (await w.call(who, 'GET', path)).body
    const set = (who: Person, body: unknown) => w.call(who, 'PUT', path, body)
    expect(await get(viewer)).toEqual({ mb: null, mostMb: 1024 })
    expect((await set(admin, { mb: 200, was: null })).body).toEqual({ mb: 200, mostMb: 1024 })
    expect(await get(viewer)).toEqual({ mb: 200, mostMb: 1024 })
    // The owner still saw none
    const late = await set(owner, { mb: 500, was: null })
    expect([late.status, late.body.error]).toMatchObject([409, { code: 'conflict', details: { reason: 'changed_elsewhere', mb: 200 } }])
    expect(await get(viewer)).toEqual({ mb: 200, mostMb: 1024 })
    // What it is already changes nothing, whatever they saw
    expect((await set(owner, { mb: 200, was: null })).status).toBe(200)
    // Two at the same moment: one wins and the other is told
    const both = await Promise.all([set(admin, { mb: 300, was: 200 }), set(owner, { mb: 400, was: 200 })])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    const now = (await get(viewer)).mb as number
    expect([300, 400]).toContain(now)

    for (const who of [editor, viewer]) expect((await set(who, { mb: 1, was: now })).status).toBe(403)
    for (const res of [await w.call(outsider, 'GET', path), await set(outsider, { mb: 1, was: now })]) expect(res.status).toBe(404)
    for (const bad of [{ mb: 0, was: now }, { mb: 1025, was: now }, { mb: 1.5, was: now }, { mb: '200', was: now }, { mb: 200 }, { was: now }, {}, { mb: 200, was: now, more: 1 }]) expect([bad, (await set(admin, bad)).status]).toEqual([bad, 400])
    expect(await get(viewer)).toEqual({ mb: now, mostMb: 1024 })
    expect((await set(admin, { mb: null, was: now })).body).toEqual({ mb: null, mostMb: 1024 })
    expect((await auditRows('org.file_limit_changed', org.id)).map((r) => r.details)).toEqual([{ mb: 200, was_mb: null }, { mb: now, was_mb: 200 }, { mb: null, was_mb: now }])
  })
})

describe('delete', () => {
  test('a wrong confirmSlug gives 400 confirm_mismatch; more than 5 minutes after sign-in 401 reauth_required (fake clock); both leave it untouched; then 202 and 404 everywhere', async () => {
    const owner = await w.signIn(uniqueEmail('del'))
    const s = slug('to-delete')
    const org = await createOrg(w, owner, 'To Delete', s)
    const invite = await w.call(owner, 'POST', `/api/v1/orgs/${org.id}/invitations`, { email: uniqueEmail('pending'), role: 'viewer' })
    expect(invite.status).toBe(201)
    const token = (invite.body.acceptUrl as string).split('#token=')[1]

    const wrong = await w.call(owner, 'DELETE', `/api/v1/orgs/${org.id}`, { confirmSlug: `${s}x` })
    expect(wrong.status).toBe(400)
    expect(wrong.body.error.code).toBe('confirm_mismatch')
    w.clock.now += 5 * 60_000 + 1000
    const stale = await w.call(owner, 'DELETE', `/api/v1/orgs/${org.id}`, { confirmSlug: s })
    expect(stale.status).toBe(401)
    expect(stale.body.error.code).toBe('reauth_required')
    expect(stale.body.error.details.signInUrl).toContain('prompt=login')
    const [untouched] = await w.t.admin`select deleted_at from organizations where id = ${org.id}`
    expect(untouched.deleted_at).toBeNull()
    expect((await w.call(owner, 'GET', `/api/v1/orgs/${org.id}`)).status).toBe(200)

    const again = await w.signIn(owner.email, { prompt: 'login' })
    const deleted = await w.call(again, 'DELETE', `/api/v1/orgs/${org.id}`, { confirmSlug: s })
    expect(deleted.status).toBe(202)
    expect(new Date(deleted.body.deletedAt).getTime()).toBe(w.clock.now)
    for (const [method, path] of [
      ['GET', `/api/v1/orgs/${org.id}`],
      ['PATCH', `/api/v1/orgs/${org.id}`],
      ['GET', `/api/v1/orgs/${org.id}/members`],
      ['GET', `/api/v1/orgs/${org.id}/invitations`],
      ['GET', `/api/v1/orgs/${org.id}/settings/egress`],
      ['DELETE', `/api/v1/orgs/${org.id}`],
    ] as const) {
      const res = await w.call(again, method, path, method === 'PATCH' ? { name: 'x' } : method === 'DELETE' ? { confirmSlug: s } : undefined)
      expect(res.status).toBe(404)
    }
    expect((await w.call(again, 'GET', '/api/v1/orgs')).body.items.map((o: { id: string }) => o.id)).not.toContain(org.id)
    expect((await w.call(again, 'GET', '/api/v1/me')).body.memberships.map((m: { orgId: string }) => m.orgId)).not.toContain(org.id)
    // Its open invitation no longer works.
    const invited = await w.signIn((invite.body.invitation as { email: string }).email)
    expect((await w.call(invited, 'POST', '/api/v1/invitations/lookup', { token })).status).toBe(404)
    expect((await w.call(invited, 'POST', '/api/v1/invitations/accept', { token })).status).toBe(404)
    const [inv] = await w.t.admin`select revoked_at from invitations where org_id = ${org.id}`
    expect(inv.revoked_at).not.toBeNull()
    const jobs = await w.t.admin`select org_id, dedupe_key, status from jobs where kind = 'org.on_deleted' and org_id = ${org.id}`
    expect(jobs).toEqual([{ org_id: org.id, dedupe_key: `org.on_deleted:${org.id}:${w.clock.now}`, status: 'queued' }])
    expect(await auditRows('org.deleted', org.id)).toHaveLength(1)
    // The slug stays taken by the deleted organisation.
    expect((await w.call(again, 'POST', '/api/v1/orgs', { name: 'Reuse', slug: s })).status).toBe(409)
  })

  test('an admin cannot delete (403); an onOrgDeleted hook that throws twice then succeeds is called three times through org.on_deleted, and the organisation answers 404 throughout', async () => {
    const owner = await w.signIn(uniqueEmail('hook'))
    const admin = await w.signIn(uniqueEmail('hook-admin'))
    const s = slug('hooked')
    const org = await createOrg(w, owner, 'Hooked', s)
    await addMember(w, org.id, admin, 'admin')
    expect((await w.call(admin, 'DELETE', `/api/v1/orgs/${org.id}`, { confirmSlug: s })).status).toBe(403)

    const calls: string[] = []
    const statuses: number[] = []
    const remove = registerOnOrgDeleted('test.flaky', async (orgId) => {
      // Other tests' deletions are queued too; this hook only fails for this organisation.
      if (orgId !== org.id) return
      calls.push(orgId)
      statuses.push((await w.call(owner, 'GET', `/api/v1/orgs/${org.id}`)).status)
      if (calls.length < 3) throw new Error(`flaky hook failure ${calls.length}`)
    })
    try {
      expect((await w.call(owner, 'DELETE', `/api/v1/orgs/${org.id}`, { confirmSlug: s })).status).toBe(202)
      const registry = new JobRegistry()
      registerPlatformJobs(registry)
      const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
      const lifecycle = new Lifecycle()
      const worker = startWorker({ logger, lifecycle, db: w.t.db, jobs: { pollMs: 50, concurrency: 1, lockSeconds: 30 }, registry })
      const [{ key }] = (await w.t.admin`select dedupe_key as key from jobs where kind = 'org.on_deleted' and org_id = ${org.id}`) as [{ key: string }]
      try {
        for (let attempt = 1; attempt <= 3; attempt++) {
          const deadline = Date.now() + 10_000
          while (calls.length < attempt && Date.now() < deadline) await Bun.sleep(50)
          expect(calls).toHaveLength(attempt)
          if (attempt < 3) {
            // The queue set a backoff; bring the retry forward instead of waiting 20 and 40 seconds.
            let row: { status: string; run_at: Date } | undefined
            while (Date.now() < deadline) {
              ;[row] = (await w.t.admin`select status, run_at from jobs where dedupe_key = ${key}`) as Array<{ status: string; run_at: Date }>
              if (row?.status === 'failed') break
              await Bun.sleep(50)
            }
            expect(row?.status).toBe('failed')
            const [{ due }] = await w.t.admin`select run_at > now() + interval '5 seconds' as due from jobs where dedupe_key = ${key}`
            expect(due).toBe(true)
            await w.t.admin`update jobs set run_at = now() where dedupe_key = ${key}`
          }
        }
        const deadline = Date.now() + 5000
        let done = ''
        while (Date.now() < deadline) {
          done = ((await w.t.admin`select status from jobs where dedupe_key = ${key}`)[0] as { status: string }).status
          if (done === 'done') break
          await Bun.sleep(50)
        }
        expect(done).toBe('done')
        const [job] = await w.t.admin`select attempts from jobs where dedupe_key = ${key}`
        expect(job.attempts).toBe(3)
      } finally {
        await worker.stop?.()
        await lifecycle.runHooks(2000, logger).catch(() => {})
      }
      expect(calls).toEqual([org.id, org.id, org.id])
      expect(statuses).toEqual([404, 404, 404])
    } finally {
      remove()
    }
  }, 30_000)
})

describe('ownership transfer and the current organisation', () => {
  async function orgWith(roles: Array<'admin' | 'editor' | 'viewer'>) {
    const owner = await w.signIn(uniqueEmail('t-owner'))
    const org = await createOrg(w, owner, 'Transfer', slug('transfer'))
    const people: Person[] = []
    for (const role of roles) {
      const p = await w.signIn(uniqueEmail(`t-${role}`))
      await addMember(w, org.id, p, role)
      people.push(p)
    }
    return { owner, org, people }
  }

  test('transfer makes the member the owner and the previous owner an admin (org.transferred); needs a recent sign-in', async () => {
    const { owner, org, people } = await orgWith(['editor'])
    const to = people[0]!
    const res = await w.call(owner, 'POST', `/api/v1/orgs/${org.id}/transfer`, { toUserId: to.userId })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ownerUserId: to.userId, previousOwnerUserId: owner.userId })
    const roles = await w.t.admin`select user_id, role from memberships where org_id = ${org.id} order by role`
    expect(Object.fromEntries(roles.map((r: { user_id: string; role: string }) => [r.user_id, r.role]))).toEqual({ [owner.userId]: 'admin', [to.userId]: 'owner' })
    expect((await auditRows('org.transferred', to.userId)).at(-1)?.org_id).toBe(org.id)
    // The previous owner, now an admin, cannot transfer any more.
    expect((await w.call(owner, 'POST', `/api/v1/orgs/${org.id}/transfer`, { toUserId: owner.userId })).status).toBe(403)

    w.clock.now += 6 * 60_000
    const stale = await w.call(to, 'POST', `/api/v1/orgs/${org.id}/transfer`, { toUserId: owner.userId })
    expect(stale.status).toBe(401)
    expect(stale.body.error.code).toBe('reauth_required')
  })

  test('transfer to a member only of another organisation, or to nobody, answers 404; to yourself 409; an admin gets 403', async () => {
    const { owner, org, people } = await orgWith(['admin'])
    const elsewhere = await orgWith([])
    for (const id of [elsewhere.owner.userId, '00000000-0000-7000-8000-000000000000']) {
      const res = await w.call(owner, 'POST', `/api/v1/orgs/${org.id}/transfer`, { toUserId: id })
      expect(res.status).toBe(404)
    }
    expect((await w.call(owner, 'POST', `/api/v1/orgs/${org.id}/transfer`, { toUserId: owner.userId })).status).toBe(409)
    expect((await w.call(people[0]!, 'POST', `/api/v1/orgs/${org.id}/transfer`, { toUserId: people[0]!.userId })).status).toBe(403)
    const [row] = await w.t.admin`select role from memberships where org_id = ${org.id} and user_id = ${owner.userId}`
    expect(row.role).toBe('owner')
  })

  test('PUT /api/v1/me/current-org sets the session current organisation; another organisation gives 404 and leaves it unchanged', async () => {
    const { owner, org } = await orgWith([])
    const other = await orgWith([])
    const set = await w.call(owner, 'PUT', '/api/v1/me/current-org', { orgId: org.id })
    expect(set.status).toBe(200)
    expect(set.body).toEqual({ currentOrgId: org.id })
    expect((await w.call(owner, 'GET', '/api/v1/me')).body.currentOrgId).toBe(org.id)
    for (const id of [other.org.id, '00000000-0000-7000-8000-000000000000']) {
      const res = await w.call(owner, 'PUT', '/api/v1/me/current-org', { orgId: id })
      expect(res.status).toBe(404)
    }
    const [session] = await w.t.admin`select current_org_id from user_sessions where id = ${owner.sessionId}`
    expect(session.current_org_id).toBe(org.id)
    expect((await w.call(owner, 'PUT', '/api/v1/me/current-org', { orgId: 'nope' })).status).toBe(400)
  })
})
