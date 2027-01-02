/**
 * One-click unsubscribe against PostgreSQL (PLT-12 M3, RFC 8058): the List-Unsubscribe headers of the emails the job
 * sends, the one-click POST from a mail client (multipart/form-data and urlencoded, no cookie, no redirect), the
 * page's JSON form, describe, a changed token, an expired one, a previous key, the digest and "all emails" scopes
 * (of one organisation, never a mandatory email), GET 405, the body limit and 30 a minute.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { dbAuthorizer, ResourceGrantRegistry, type Authorizer } from '../src/authz/authorize.ts'
import { workspaceGrantResolver } from '../src/modules/runners/access.ts'
import { insertWorkspace } from '../src/modules/runners/store.ts'
import { MemoryEmailProvider } from '../src/notifications/email/providers/memory.ts'
import { createEmailSender } from '../src/notifications/email/sender.ts'
import { addressHash } from '../src/notifications/email/suppressions.ts'
import { createNotifier, type Notifier } from '../src/notifications/notify.ts'
import { OPTIONAL_TYPES } from '../src/notifications/unsubscribe.ts'
import { signUnsubscribeToken, type UnsubscribeScope } from '../src/notifications/unsubscribe-token.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let notifier: Notifier
let authorizer: Authorizer
const provider = new MemoryEmailProvider()
const HTTPS = 'https://app.nexgile.example'

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'unsub')
  const grants = new ResourceGrantRegistry()
  grants.register(workspaceGrantResolver)
  authorizer = dbAuthorizer(w.t.db, { grants })
  notifier = createNotifier({ authorizer, encryptForOrg: (tx, c, p) => w.deps.keys.encryptForOrg(tx, c, p), now: () => w.clock.now })
})
afterAll(async () => {
  await w?.close()
})
beforeEach(async () => {
  provider.clear()
  await w.t.admin`delete from email_outbox`
  await w.t.admin`delete from email_suppressions`
  await w.t.admin`delete from notification_preferences`
})

const A = () => ctx.orgA.id
const now = () => new Date(w.clock.now)
const key = () => w.config.notifications.unsubscribeKey
const tokenFor = (who: Person, scope: UnsubscribeScope, type: 'thread.finished' | 'thread.needs_you' | null = null, at = now()) =>
  signUnsubscribeToken(key(), { userId: who.userId, orgId: A(), scope, type }, at)
const URL_OF = (t: string) => `${BASE}/api/v1/notifications/unsubscribe?t=${encodeURIComponent(t)}`

/** A mail client's one-click request: POST, multipart/form-data, `List-Unsubscribe=One-Click`, no cookie. */
function oneClick(t: string, form: 'multipart' | 'urlencoded' = 'multipart', ip?: string) {
  const body = form === 'multipart' ? (() => {
    const f = new FormData()
    f.set('List-Unsubscribe', 'One-Click')
    return f
  })() : new URLSearchParams({ 'List-Unsubscribe': 'One-Click' })
  return w.fetch(URL_OF(t), { method: 'POST', body, redirect: 'manual', ...(ip ? { headers: { 'x-test-ip': ip } } : {}) })
}

const emailSwitches = async (who: Person) =>
  (await w.t.admin`select type, enabled from notification_preferences where user_id = ${who.userId} and org_id = ${A()} and channel = 'email' order by type`) as Array<{ type: string; enabled: boolean }>
const unsubscribedAudit = async (who: Person, type?: string) =>
  ((await w.t.admin`select org_id, actor_type, actor_id, details from audit_events where action = 'email.unsubscribed' and actor_id = ${who.userId} order by occurred_at`) as Array<Record<string, unknown>>).filter(
    (r) => type === undefined || (r.details as { type: string | null }).type === type,
  )

let n = 0
async function workspace(owner: Person): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.db.withOrg(A(), (tx) =>
    insertWorkspace(tx, { id, name: `unsub-${++n}`, ownerUserId: owner.userId, kind: 'interactive', specProjectId: null, resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC', provider: 'fake', repositoryIds: [], ownerAccess: true, desiredReason: 'created', at: now() }),
  )
  return id
}

const send = (publicUrl: string) =>
  createEmailSender({ db: w.t.db, provider, authorizer, decryptForOrg: (tx, c, v) => w.deps.keys.decryptForOrg(tx, c, v), auditSink: w.deps.auditSink, log: createCapturingLogger().logger, from: 'n@nexgile.example', replyTo: null, publicUrl, maxPerMinute: 600, now, unsubscribeKey: key() }).run()

describe('the headers of the emails', () => {
  test('a non-mandatory email has one https List-Unsubscribe URI and List-Unsubscribe-Post; the invitation has neither; an http public URL gives footer links only', async () => {
    const owner = ctx.members.A.owner
    const ws = await workspace(owner)
    await w.t.db.withOrg(A(), (tx) =>
      notifier.notify(tx, { type: 'thread.needs_you', orgId: A(), recipients: { resource: { type: 'workspace', id: ws, orgId: A() } }, payload: { workspaceId: ws, projectSlug: null, threadId: 't', title: 'Hi' }, dedupeKey: Bun.randomUUIDv7() }),
    )
    await w.t.db.withOrg(A(), (tx) =>
      notifier.notify(tx, {
        type: 'invitation.received',
        orgId: A(),
        recipients: { email: 'someone@elsewhere.test' },
        payload: { invitationId: Bun.randomUUIDv7(), orgName: 'A', inviterName: null, role: 'viewer', acceptUrl: `${HTTPS}/invite#token=${'b'.repeat(43)}`, expiresAt: now().toISOString() },
        dedupeKey: Bun.randomUUIDv7(),
      }),
    )
    // the invitation row is not checked against a real invitation here: render only what the headers need
    await w.t.admin`update email_outbox set status = 'cancelled' where template = 'invitation.received'`
    expect((await send(HTTPS)).sent).toBe(1)
    const msg = provider.messages[0]!
    expect(msg.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    const header = msg.headers['List-Unsubscribe']!
    expect(header).toMatch(/^<https:\/\/app\.nexgile\.example\/api\/v1\/notifications\/unsubscribe\?t=[A-Za-z0-9_.%-]+>$/)
    expect(header.split(',')).toHaveLength(1)
    expect(msg.text).toMatch(/Unsubscribe from these emails: https:\/\/app\.nexgile\.example\/unsubscribe#t=/)
    expect(msg.text).toMatch(/Unsubscribe from all emails: https:\/\/app\.nexgile\.example\/unsubscribe#t=/)
    // the header's token is a one-click token for this type and organisation
    const t = decodeURIComponent(header.slice(header.indexOf('?t=') + 3, -1))
    const res = await oneClick(t)
    expect(res.status).toBe(200)
    expect(await emailSwitches(owner)).toEqual([{ type: 'thread.needs_you', enabled: false }])

    await w.t.admin`delete from email_outbox`
    await w.t.admin`delete from notification_preferences`
    provider.clear()
    await w.t.db.withOrg(A(), (tx) =>
      notifier.notify(tx, { type: 'thread.failed', orgId: A(), recipients: { resource: { type: 'workspace', id: ws, orgId: A() } }, payload: { workspaceId: ws, projectSlug: null, threadId: 't', title: 'Hi' }, dedupeKey: Bun.randomUUIDv7() }),
    )
    expect((await send('http://localhost:8080')).sent).toBe(1)
    expect(provider.messages[0]!.headers['List-Unsubscribe']).toBeUndefined()
    expect(provider.messages[0]!.text).toContain('Unsubscribe from these emails: http://localhost:8080/unsubscribe#t=')
  })
})

describe('notifications.unsubscribe', () => {
  test('one-click multipart POST with a valid t: 200 {"ok":true}, no redirect, no cookie; the switch is off; audited once, a repeat changes nothing', async () => {
    const owner = ctx.members.A.owner
    const t = tokenFor(owner, 'type', 'thread.finished')
    const res = await oneClick(t)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('{"ok":true}')
    expect(res.headers.get('location')).toBeNull()
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(await emailSwitches(owner)).toEqual([{ type: 'thread.finished', enabled: false }])
    expect(await unsubscribedAudit(owner, 'thread.finished')).toEqual([{ org_id: A(), actor_type: 'user', actor_id: owner.userId, details: { scope: 'type', type: 'thread.finished', via: 'one_click' } }])
    expect((await oneClick(t, 'urlencoded')).status).toBe(200)
    expect(await unsubscribedAudit(owner, 'thread.finished')).toHaveLength(1)
  })

  test('a changed t answers 400 and changes nothing; GET answers 405; JSON { t } from the page works', async () => {
    const editor = ctx.members.A.editor
    const t = tokenFor(editor, 'type', 'thread.needs_you')
    const changed = t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA')
    const bad = await oneClick(changed)
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('validation_failed')
    expect((await w.fetch(URL_OF(t), { method: 'GET' })).status).toBe(405)
    expect(await emailSwitches(editor)).toEqual([])
    const page = await w.fetch(`${BASE}/api/v1/notifications/unsubscribe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t }) })
    expect(page.status).toBe(200)
    expect(await emailSwitches(editor)).toEqual([{ type: 'thread.needs_you', enabled: false }])
    expect((await unsubscribedAudit(editor)).map((r) => (r.details as { via: string }).via)).toEqual(['page'])
  })

  test('a token 91 days old answers 400; describe says expired; a token signed with a key now in PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS is accepted', async () => {
    const viewer = ctx.members.A.viewer
    const old = tokenFor(viewer, 'type', 'thread.finished', new Date(w.clock.now - 91 * 86_400_000))
    expect((await oneClick(old)).status).toBe(400)
    const d = await w.call(null, 'POST', '/api/v1/notifications/unsubscribe/describe', { t: old })
    expect(d.status).toBe(200)
    expect(d.body).toEqual({ orgName: ctx.orgA.name, type: 'thread.finished', typeTitleKey: 'web.notifications.types.thread.finished.title', scope: 'type', expired: true })
    const fresh = await w.call(null, 'POST', '/api/v1/notifications/unsubscribe/describe', { t: tokenFor(viewer, 'all') })
    expect(fresh.body).toEqual({ orgName: ctx.orgA.name, type: null, typeTitleKey: null, scope: 'all', expired: false })
    expect((await w.call(null, 'POST', '/api/v1/notifications/unsubscribe/describe', { t: 'nonsense' })).status).toBe(400)
    expect(await emailSwitches(viewer)).toEqual([])

    // a rotated key: the app has a new current key and the world's key as a previous one
    const rotated = w.app({ config: { notifications: { ...w.config.notifications, unsubscribeKey: new Uint8Array(32).fill(3), previousUnsubscribeKeys: [key()] } } })
    const previous = tokenFor(viewer, 'type', 'thread.finished')
    const f = new FormData()
    f.set('List-Unsubscribe', 'One-Click')
    expect((await rotated.fetch(URL_OF(previous), { method: 'POST', body: f })).status).toBe(200)
    expect(await emailSwitches(viewer)).toEqual([{ type: 'thread.finished', enabled: false }])
  })

  test('describe marks a personal space, so the page words its question for one instead of showing its stored name', async () => {
    const ada = await w.signIn(uniqueEmail('unsub-ada'))
    const made = await w.call(ada, 'POST', '/api/v1/me/personal-space')
    expect(made.status).toBe(200)
    const space = made.body.org as { id: string; name: string }
    const t = signUnsubscribeToken(key(), { userId: ada.userId, orgId: space.id, scope: 'all', type: null }, now())
    const d = await w.call(null, 'POST', '/api/v1/notifications/unsubscribe/describe', { t })
    expect(d.status).toBe(200)
    expect(d.body).toEqual({ orgName: 'Personal', personal: true, type: null, typeTitleKey: null, scope: 'all', expired: false })
  })

  test('digest scope turns off every batched type; all scope every type that has a switch, in that organisation only', async () => {
    const admin = ctx.members.A.admin
    expect((await oneClick(tokenFor(admin, 'digest'))).status).toBe(200)
    expect((await emailSwitches(admin)).map((r) => r.type)).toEqual(['automations.run_waits', 'company_map.watch_stopped', 'join_request.made', 'member.joined', 'role_request.made', 'specs.comment.replied', 'specs.open_point.assigned', 'specs.suggestion.decided', 'specs.suggestion.proposed', 'specs.test_bug.assigned', 'specs.test_case.assigned', 'specs.work_item.assigned', 'studio.agents.nobody', 'studio.answer.not_right', 'studio.finding.given', 'studio.library.decided', 'studio.note.named', 'studio.promotion.decided', 'studio.proposal.decided', 'studio.release.decided', 'studio.rules.decided', 'studio.unit.no_administrator', 'thread.finished', 'thread.turn_finished'])
    expect((await oneClick(tokenFor(admin, 'all'))).status).toBe(200)
    const off = await w.t.admin`select org_id, type from notification_preferences where user_id = ${admin.userId} and channel = 'email' and not enabled order by type collate "C"`
    expect(off.map((r: { type: string }) => r.type)).toEqual([...OPTIONAL_TYPES].sort())
    expect(new Set(off.map((r: { org_id: string }) => r.org_id))).toEqual(new Set([A()]))
    // the address itself is not held back: another organisation, and the emails the account needs, still reach it
    expect((await w.t.admin`select reason from email_suppressions where address_hash = ${addressHash(admin.email)}`) as unknown).toEqual([])
    expect((await unsubscribedAudit(admin)).map((r) => (r.details as { scope: string }).scope)).toEqual(['digest', 'all'])
    expect((await oneClick(tokenFor(admin, 'all'))).status).toBe(200)
    expect(await unsubscribedAudit(admin)).toHaveLength(2)
  })

  test('an address suppressed by an earlier "all emails" still gets the emails its account needs, and turning one on lifts it', async () => {
    const admin = ctx.members.A.admin
    const hash = addressHash(admin.email)
    await w.t.admin`insert into email_suppressions (address_hash, reason) values (${hash}, 'unsubscribed_all')`
    const ws = await workspace(admin)
    await w.t.db.withOrg(A(), async (tx) => {
      await notifier.notify(tx, { type: 'api_token.expiring', orgId: A(), recipients: [admin.userId], payload: { id: Bun.randomUUIDv7(), name: 'CI', kind: 'personal', expiresAt: now().toISOString() }, dedupeKey: Bun.randomUUIDv7() })
      await notifier.notify(tx, { type: 'workspace.failed', orgId: A(), recipients: [admin.userId], payload: { workspaceId: ws, workspaceName: 'ws', reason: 'crashed' }, dedupeKey: Bun.randomUUIDv7() })
    })
    expect(await send(HTTPS)).toMatchObject({ sent: 1, suppressed: 1 })
    expect(provider.messages.map((m) => m.to)).toEqual([admin.email])
    const put = await w.call(admin, 'PUT', '/api/v1/me/notification-preferences', { items: [{ orgId: A(), type: 'thread.finished', channel: 'email', enabled: true }] })
    expect(put.status).toBe(200)
    expect((await w.t.admin`select reason from email_suppressions where address_hash = ${hash}`) as unknown).toEqual([])
    const lifted = await w.t.admin`select details from audit_events where action = 'email.unsuppressed' and target_id = ${Buffer.from(hash).toString('hex')}`
    expect(lifted).toEqual([{ details: { reason: 'unsubscribed_all', source: 'preferences' } }])
  })

  test('a body over 4 KiB answers 413; the 31st POST from one address within a minute answers 429', async () => {
    w.clock.now += 61_000 // a new rate-limit window for this test
    const owner = ctx.members.A.owner
    const t = tokenFor(owner, 'type', 'thread.finished')
    const big = await w.fetch(URL_OF(t), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `List-Unsubscribe=One-Click&x=${'y'.repeat(5000)}` })
    expect(big.status).toBe(413)
    const statuses: number[] = []
    // one mail client's address (the world gives every request its own unless x-test-ip names one)
    for (let i = 0; i < 31; i += 1) statuses.push((await oneClick(t, 'multipart', '10.200.0.7')).status)
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true)
    expect(statuses.at(-1)).toBe(429)
  })
})
