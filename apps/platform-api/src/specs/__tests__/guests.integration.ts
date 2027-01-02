/**
 * SGN-2 on PostgreSQL through a real Bun server and SPC-02's co-editing service: people outside an organisation who
 * read, comment on or approve chosen documents (docs/specs/guests.md, docs/adr/0025-guests.md). Who may invite, the
 * token rules, the limits; what a guest reads and never learns; row-level security of a guest's own transaction;
 * approvals with name and mail domain, with and without steps; comments, mentions, notifications and their emails;
 * the live connection and how it ends; the organisation's settings (off, mail domains, single sign-on); two
 * organisations; becoming a member; a deleted account; the last day; the switch. The walk through every route of the
 * API as a guest is test/guest-routes.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  GUEST_LIMITS,
  GuestDocumentDetail,
  GuestDocuments,
  GuestEntry,
  GuestInvitationLookup,
  GuestOrgs,
  GuestSettings,
  GuestsList,
  InviteGuestResult,
  ProjectGuests,
  SpecActivityPage,
  type GuestRole,
} from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { anEntry, anImpactReport } from '../../../test/helpers/impact.ts'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { dbAuthorizer } from '../../authz/authorize.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createEmailSender } from '../../notifications/email/sender.ts'
import { MemoryEmailProvider } from '../../notifications/email/providers/memory.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../server.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { startApprovals, approvalsEnv } from '../approvals.ts'
import { cleanupGuests, expireGuests, guestExpiryEnv } from '../guests/expiry.ts'
import { guestBlockOf, readGuestSettings, requireGuestAllowed } from '../guests/store.ts'
import { specSummaries } from '../repo-sync/store.ts'
import { archiveProject, createProject, createSpec, deleteSpec, DEFAULT_SPECS_LIMITS, putMember, restoreSpec, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let service: CollabService
let stopApprovals: () => void
let sctx: SpecsContext
let A = ''
let B = ''
let slugA = ''
const ORIGIN = new URL(BASE).origin
/** `lead` is the project's admin, `ed` its editor and `com` its commenter (organisation editors); `outsider` owns organisation B. */
const P = {} as Record<'owner' | 'orgAdmin' | 'lead' | 'ed' | 'com' | 'outsider', Person>
const DAY = 86_400_000

interface Spec {
  id: string
  projectId: string
  key: string
  /** Document ids by kind. */
  docs: Record<string, string>
}

/** Words no answer to a guest may hold that has no business with them, and no log line at all. */
const SECRET = 'Zarquon'
const secretTexts: string[] = []
const kept = (text: string) => (secretTexts.push(text), text)

let keys = 0
async function newSpec(orgId = A, by: Person = P.owner): Promise<Spec> {
  const actor = { userId: by.userId, source: 'person' as const }
  return w.t.db.withOrg(
    orgId,
    async (tx) => {
      const key = `GS${(++keys).toString(36).toUpperCase()}`
      const project = await createProject(tx, sctx, actor, { name: `${SECRET} project ${key}`, key, description: 'SGN-2', visibility: 'private' })
      if (orgId === A) {
        await putMember(tx, sctx, actor, project.id, P.lead.userId, 'admin')
        await putMember(tx, sctx, actor, project.id, P.ed.userId, 'editor')
        await putMember(tx, sctx, actor, project.id, P.com.userId, 'commenter')
      }
      const made = await createSpec(tx, sctx, actor, project.id, { name: `Shop ${key}`, type: 'feature', flow: 'requirements-first', description: 'Pay by card', markdown: { requirements: '# Requirements\n\n## Introduction\n\nPay by card.\n', design: '# Design\n\n## Overview\n\nThe card is read by the shop.\n' } })
      return { id: made.spec.id, projectId: project.id, key, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
    },
    { userId: by.userId },
  )
}

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const guestsOf = (s: Spec, orgId = A) => `${org(orgId)}/spec-projects/${s.projectId}/guests`
const dayFrom = (days: number, from = w.clock.now) => new Date(from + days * DAY).toISOString().slice(0, 10)
const tokenOf = (url: string) => new URL(url).hash.replace('#token=', '')

interface What {
  documentIds?: string[]
  specId?: string
  role?: GuestRole
  endsOn?: string
  message?: string
}
const invite = (who: Person, s: Spec, email: string, what: What = {}, orgId = A) =>
  w.call(who, 'POST', guestsOf(s, orgId), { email, role: 'viewer', ...(what.specId || what.documentIds ? {} : { documentIds: [s.docs.requirements] }), ...what })
const accept = (who: Person, token: string) => w.call(who, 'POST', '/api/v1/guest-invitations/accept', { token })

/** Sign a new person in who was invited and accepted: a guest. */
async function newGuest(s: Spec, what: What = {}, o: { name?: string | null; domain?: string; orgId?: string; by?: Person; person?: Person } = {}): Promise<Person> {
  const who = o.person ?? (await w.signIn(uniqueEmail('guest', o.domain ?? 'client.test')))
  if (o.name !== null && !o.person) await w.t.admin`update users set display_name = ${o.name ?? 'Gina Guest'} where id = ${who.userId}`
  const made = await invite(o.by ?? P.lead, s, who.email, what, o.orgId ?? A)
  expect({ status: made.status, text: made.status === 201 ? '' : made.text }).toEqual({ status: 201, text: '' })
  if (made.body.result === 'invited') expect((await accept(who, tokenOf(made.body.acceptUrl))).status).toBe(200)
  return who
}

const mine = async (who: Person, orgId = A) => {
  const res = await w.call(who, 'GET', `${org(orgId)}/guest/documents`)
  return res.status === 200 ? GuestDocuments.parse(res.body) : res.status
}
const one = async (who: Person, documentId: string, orgId = A) => {
  const res = await w.call(who, 'GET', `${org(orgId)}/guest/documents/${documentId}`)
  return res.status === 200 ? GuestDocumentDetail.parse(res.body) : res.status
}
const listed = async (who: Person, s: Spec, query = '') => ProjectGuests.parse((await w.call(who, 'GET', `${guestsOf(s)}${query}`)).body)
const settings = (body: Record<string, unknown>, who = P.owner) => w.call(who, 'PUT', `${org()}/guest-settings`, { enabled: true, allowedDomains: [], allowWithSso: false, ...body })
const newThread = (who: Person, documentId: string, body: string) => w.call(who, 'POST', `${org()}/documents/${documentId}/comment-threads`, { anchor: { type: 'document' }, body })
const mention = (who: Person, text: string) => `@[Gina Guest](user:${who.userId}) ${text}`
const errorOf = (a: Answer) => ({ status: a.status, code: a.body.error?.code, reason: a.body.error?.details?.reason })
const audits = async (action: string, orgId = A) => (await w.t.admin`select actor_type, actor_id::text as actor, target_type, target_id, details from audit_events where org_id = ${orgId} and action = ${action} order by id`) as Array<{ actor_type: string; actor: string | null; target_type: string; target_id: string; details: Record<string, unknown> }>

const providers: CollabProvider[] = []
async function ticketFor(who: Person, documentId: string): Promise<CollabTicket> {
  const res = await w.call(who, 'POST', `${org()}/documents/${documentId}/collab-ticket`)
  if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
  return res.body
}
function connect(who: Person, documentId: string, kind: SpecDocumentKind = 'requirements', getTicket = () => ticketFor(who, documentId)): CollabProvider {
  const p = createCollabProvider({
    documentId,
    doc: new Y.Doc(),
    kind,
    getTicket,
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', `ws://127.0.0.1:${servers.public.port}`), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  return p
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<number> {
  const at = Date.now()
  while (!(await check())) {
    if (Date.now() - at > ms) throw new Error(`timed out waiting for ${what}`)
    await tick(10)
  }
  return Date.now() - at
}
const markdownOf = (p: CollabProvider) => yjsAdapter.toMarkdown(p.doc(), 'requirements')
const type = (p: CollabProvider, text: string) => yjsAdapter.edit(p.doc(), 'requirements', (tr) => tr.insertText(text, Math.max(1, tr.doc.content.size - 2)), 'typing')
/** The live document, open for a guest: they read along. */
async function opened(who: Person, documentId: string): Promise<CollabProvider> {
  const p = connect(who, documentId)
  await until(() => p.status() === 'read-only' && markdownOf(p).trim() !== '', 'the live document')
  return p
}
/** Ms until the page of a guest is closed and says so. */
const closed = (p: CollabProvider) => until(() => p.status() === 'denied', 'the live document to close', 5000)

const mailbox = new MemoryEmailProvider()
/** Send the outbox now and return what went out. */
async function mail(): Promise<Array<{ to: string; subject: string; text: string }>> {
  mailbox.clear()
  // the outbox keeps the database's time of a row, and these tests move the service's clock
  await w.t.admin`update email_outbox set created_at = ${new Date(w.clock.now)} where status = 'pending'`
  await createEmailSender({
    db: w.t.db,
    provider: mailbox,
    authorizer: w.deps.authorizer,
    decryptForOrg: (tx, x, v) => w.deps.keys.decryptForOrg(tx, x, v),
    auditSink: w.deps.auditSink,
    log: w.deps.logger,
    from: 'Nexgile <no-reply@nexgile.test>',
    replyTo: null,
    publicUrl: w.config.publicUrl,
    maxPerMinute: 6000,
    now: () => new Date(w.clock.now + 3_600_000),
  }).run()
  return mailbox.messages.map((m) => ({ to: m.to, subject: m.subject, text: m.text }))
}

beforeAll(async () => {
  // the write limits have a test of their own
  w = await orgsWorld({ config: { rateLimitFactor: 100 } })
  c = await twoOrgs(w, 'gue')
  A = c.orgA.id
  B = c.orgB.id
  slugA = c.orgA.slug
  P.owner = c.members.A.owner
  P.orgAdmin = c.members.A.admin
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const k of ['lead', 'ed', 'com'] as const) {
    P[k] = await w.signIn(`gue-${k}-${run}@a.test`)
    await addMember(w, A, P[k], 'editor')
  }
  await w.t.admin`update users set display_name = 'Lena Lead' where id = ${P.lead.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, allowedOrigins: [ORIGIN], groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets,
    flags: w.deps.flags,
  })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  stopApprovals = startApprovals(approvalsEnv(app.deps))
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  stopApprovals?.()
  await service?.close()
  servers?.forceClose()
  // no title, no message of an invitation, no address of a guest is ever written to a log line, the audit log or the activity
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  const audit = JSON.stringify(await w.t.admin`select details from audit_events`)
  const activity = JSON.stringify(await w.t.admin`select data from spec_activity`)
  for (const t of [...secretTexts, '@client.test']) {
    expect({ t, inLogs: logs.includes(t) }).toEqual({ t, inLogs: false })
    expect({ t, inAudit: audit.includes(t) }).toEqual({ t, inAudit: false })
    expect({ t, inActivity: activity.includes(t) }).toEqual({ t, inActivity: false })
  }
  await w?.close()
}, 60_000)

// every test starts with the organisation's first rules
beforeEach(async () => {
  await w.t.admin`delete from org_guest_settings`
  await w.t.admin`update org_plans set overrides = '{}'::jsonb where org_id = ${A}`
})

describe('inviting', () => {
  test("a project's Owners and Admins invite; an editor gets 403, somebody without a role 404, another organisation 404", async () => {
    const s = await newSpec()
    const email = uniqueEmail('who', 'client.test')
    expect((await invite(P.ed, s, email)).status).toBe(403)
    expect((await invite(P.com, s, email)).status).toBe(403)
    expect((await invite(c.members.A.editor, s, email)).status).toBe(404)
    expect((await invite(P.outsider, s, email)).status).toBe(404)
    expect((await invite(P.outsider, s, email, {}, B)).status).toBe(404)
    for (const [who, method, path, body] of [
      [P.ed, 'GET', guestsOf(s), undefined],
      [P.ed, 'DELETE', `${org()}/spec-projects/${s.projectId}/guest-grants/${crypto.randomUUID()}`, undefined],
      [P.lead, 'GET', `${org()}/guests`, undefined],
      [P.lead, 'GET', `${org()}/guest-settings`, undefined],
      [P.lead, 'POST', `${org()}/guests/end`, { domain: 'client.test' }],
    ] as const) expect({ path, status: (await w.call(who, method, path, body)).status }).toEqual({ path, status: 403 })

    const made = await invite(P.lead, s, email.toUpperCase(), { role: 'commenter', message: kept('Please read this by Friday') })
    expect(made.status).toBe(201)
    expect(made.headers.get('cache-control')).toBe('no-store')
    const result = InviteGuestResult.parse(made.body)
    expect(result.guest).toMatchObject({ state: 'invited', email, domain: 'client.test', userId: null, invitedBy: { userId: P.lead.userId, name: 'Lena Lead' } })
    expect(result.guest.grants).toMatchObject([{ role: 'commenter', endsOn: dayFrom(GUEST_LIMITS.defaultDays), over: false, spec: null, document: { id: s.docs.requirements, kind: 'requirements' } }])
    expect((await invite(P.orgAdmin, s, uniqueEmail('other', 'client.test'))).status).toBe(201)
    expect((await listed(P.lead, s)).items.map((g) => g.state)).toEqual(['invited', 'invited'])

    // the token is stored as its hash alone, and the row says ids and counts, never the address
    const token = tokenOf((made.body as { acceptUrl: string }).acceptUrl)
    const [row] = (await w.t.admin`select row_to_json(i)::text as json from guest_invitations i where id = ${result.guest.id}`) as [{ json: string }]
    expect(row.json).not.toContain(token)
    const invited = await audits('specs.guest.invited')
    expect(invited.find((a) => a.target_id === result.guest.id)?.details).toMatchObject({ project_id: s.projectId, documents: 1, role: 'commenter', ends_on: dayFrom(GUEST_LIMITS.defaultDays), added: false })
  })

  test('what can be given: documents of the project or a spec, live ones, not a skill or a note; never both; a day from today to a year', async () => {
    const [s, other] = [await newSpec(), await newSpec()]
    const email = uniqueEmail('bad', 'client.test')
    const bad = async (body: Record<string, unknown>) => (await w.call(P.lead, 'POST', guestsOf(s), { email, role: 'viewer', ...body })).status
    expect(await bad({})).toBe(400)
    expect(await bad({ specId: s.id, documentIds: [s.docs.requirements] })).toBe(400)
    expect(await bad({ documentIds: [] })).toBe(400)
    expect(await bad({ documentIds: [s.docs.requirements, s.docs.requirements] })).toBe(400)
    expect(await bad({ documentIds: Array.from({ length: GUEST_LIMITS.documentsPerInvitation + 1 }, () => crypto.randomUUID()) })).toBe(400)
    expect(await bad({ specId: s.id, role: 'editor' })).toBe(400)
    expect(await bad({ specId: s.id, email: 'nobody' })).toBe(400)
    expect(await bad({ specId: s.id, message: 'x'.repeat(GUEST_LIMITS.messageChars + 1) })).toBe(400)
    expect(await bad({ specId: s.id, message: 'left \u202E right' })).toBe(400)
    // another project's, one that is not there, one of theirs and one that is not
    expect(await bad({ specId: other.id })).toBe(404)
    expect(await bad({ documentIds: [other.docs.requirements] })).toBe(404)
    expect(await bad({ documentIds: [s.docs.requirements, crypto.randomUUID()] })).toBe(404)
    const [skill] = (await w.t.admin`select id from spec_documents where project_id = ${s.projectId} and kind = 'skill' limit 1`) as [{ id: string }]
    expect(await bad({ documentIds: [skill.id] })).toBe(404)
    // the last day
    expect(await bad({ specId: s.id, endsOn: dayFrom(-1) })).toBe(400)
    expect(await bad({ specId: s.id, endsOn: dayFrom(GUEST_LIMITS.maxDays + 1) })).toBe(400)
    expect(await bad({ specId: s.id, endsOn: 'soon' })).toBe(400)
    expect((await listed(P.lead, s)).items).toEqual([])
    expect(await bad({ specId: s.id, endsOn: dayFrom(GUEST_LIMITS.maxDays) })).toBe(201)
    expect(await bad({ specId: s.id, endsOn: dayFrom(0) })).toBe(201)
    // the same address and spec again: one place, the newest says the day
    const { items } = await listed(P.lead, s)
    expect(items.map((g) => [g.state, g.grants.map((x) => x.endsOn)])).toEqual([['invited', [dayFrom(0)]]])
  })

  test('a member of the organisation is no guest: 409 already_member, when invited and when they accept', async () => {
    const s = await newSpec()
    expect(errorOf(await invite(P.lead, s, P.ed.email.toUpperCase()))).toEqual({ status: 409, code: 'conflict', reason: 'already_member' })
    const who = await w.signIn(uniqueEmail('soon', 'client.test'))
    const made = await invite(P.lead, s, who.email)
    await addMember(w, A, who, 'viewer')
    expect(errorOf(await accept(who, tokenOf(made.body.acceptUrl)))).toEqual({ status: 409, code: 'conflict', reason: 'already_member' })
  })

  test('the link: seven days, one use, the invited verified address only; what it says to somebody else', async () => {
    const s = await newSpec()
    const [gina, eve] = [await w.signIn(uniqueEmail('gina', 'client.test')), await w.signIn(uniqueEmail('eve', 'client.test'))]
    const message = kept('A word only for Gina')
    const made = await invite(P.lead, s, gina.email, { role: 'approver', message, endsOn: dayFrom(10) })
    const token = tokenOf(made.body.acceptUrl)
    expect(made.body.acceptUrl).toBe(`${BASE}/guest-invite#token=${token}`)
    const look = async (who: Person, t = token) => w.call(who, 'POST', '/api/v1/guest-invitations/lookup', { token: t })

    // signed out, a wrong token, a broken one
    expect((await w.call(null, 'POST', '/api/v1/guest-invitations/lookup', { token })).status).toBe(401)
    expect((await look(gina, Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'))).status).toBe(404)
    expect((await accept(gina, 'x'.repeat(43))).status).toBe(404)

    // somebody else with the link: who and where from, not what about
    const seen = GuestInvitationLookup.parse((await look(eve)).body)
    expect(seen).toMatchObject({ orgName: c.orgA.name, inviterName: 'Lena Lead', role: 'approver', endsOn: dayFrom(10), emailMatches: false, message: null, titles: [] })
    const refused = await accept(eve, token)
    expect(errorOf(refused)).toEqual({ status: 403, code: 'forbidden', reason: 'email_mismatch' })
    expect(refused.text).not.toContain(gina.email)
    expect(await mine(eve)).toBe(404)

    // the invited address, but not verified
    await w.t.admin`update users set email_verified = false where id = ${gina.userId}`
    expect(GuestInvitationLookup.parse((await look(gina)).body)).toMatchObject({ emailMatches: false, titles: [] })
    expect(errorOf(await accept(gina, token))).toEqual({ status: 403, code: 'forbidden', reason: 'email_unverified' })
    await w.t.admin`update users set email_verified = true where id = ${gina.userId}`

    const own = GuestInvitationLookup.parse((await look(gina)).body)
    expect(own.emailMatches).toBe(true)
    expect(own.message).toBe(message)
    expect(own.titles).toHaveLength(1)
    const accepted = await accept(gina, token)
    expect(accepted.status).toBe(200)
    expect(accepted.body).toEqual({ orgId: A, orgSlug: slugA, documentId: s.docs.requirements, questionSetId: null })
    // used once
    expect((await accept(gina, token)).status).toBe(404)
    expect((await look(gina)).status).toBe(404)

    // seven days
    const late = await w.signIn(uniqueEmail('late', 'client.test'))
    const again = await invite(P.lead, s, late.email)
    expect(Date.parse(again.body.guest.invitationExpiresAt)).toBe(w.clock.now + 7 * DAY)
    const endsIn = (ms: number) => w.t.admin`update guest_invitations set expires_at = ${new Date(w.clock.now + ms)} where id = ${again.body.guest.id}`
    await endsIn(1000)
    expect((await look(late, tokenOf(again.body.acceptUrl))).status).toBe(200)
    await endsIn(0)
    expect((await look(late, tokenOf(again.body.acceptUrl))).status).toBe(404)
    expect((await accept(late, tokenOf(again.body.acceptUrl))).status).toBe(404)
    expect((await listed(P.lead, s)).items.find((g) => g.email === late.email)?.state).toBe('invitation_over')
    // sent again: a new link, seven more days; withdrawn: nothing
    const resent = await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/guest-invitations/${again.body.guest.id}/resend`)
    expect(resent.status).toBe(200)
    expect((await look(late, tokenOf(again.body.acceptUrl))).status).toBe(404)
    expect((await look(late, tokenOf(resent.body.acceptUrl))).status).toBe(200)
    const revoke = () => w.call(P.lead, 'DELETE', `${org()}/spec-projects/${s.projectId}/guest-invitations/${again.body.guest.id}`)
    expect((await revoke()).status).toBe(204)
    expect((await revoke()).status).toBe(404)
    expect((await accept(late, tokenOf(resent.body.acceptUrl))).status).toBe(404)
  })

  test('two people accept one link at once, and one person twice: one guest', async () => {
    const s = await newSpec()
    const who = await w.signIn(uniqueEmail('twice', 'client.test'))
    const made = await invite(P.lead, s, who.email)
    const all = await Promise.all(Array.from({ length: 5 }, () => accept(who, tokenOf(made.body.acceptUrl))))
    expect(all.map((r) => r.status).sort()).toEqual([200, 404, 404, 404, 404])
    const [{ n }] = (await w.t.admin`select count(*)::int as n from org_guests where org_id = ${A} and user_id = ${who.userId}`) as [{ n: number }]
    expect(n).toBe(1)
  })

  test('accepting one link takes up every open invitation of the address in the organisation; somebody who is a guest gets the next document at once, and hears of it', async () => {
    const [s, second, third] = [await newSpec(), await newSpec(), await newSpec()]
    const who = await w.signIn(uniqueEmail('many', 'client.test'))
    const a = await invite(P.lead, s, who.email)
    await invite(P.lead, second, who.email, { specId: second.id, role: 'commenter' })
    expect((await accept(who, tokenOf(a.body.acceptUrl))).body.documentId).toBe(s.docs.requirements)
    const docs = await mine(who)
    if (typeof docs === 'number') throw new Error(`answered ${docs}`)
    expect(docs.items.map((d) => d.documentId).sort()).toEqual([s.docs.requirements!, ...Object.values(second.docs)].sort())

    await mail()
    const more = await invite(P.lead, third, who.email, { role: 'approver' })
    expect(more.body.result).toBe('added')
    expect('acceptUrl' in more.body).toBe(false)
    expect(await one(who, third.docs.requirements!)).toMatchObject({ role: 'approver' })
    const [told] = (await mail()).filter((m) => m.to === who.email)
    expect(told!.text).toContain(`${BASE}/shared/${slugA}/${third.docs.requirements}`)
    expect(told!.text).not.toContain(SECRET)
    // the same again with another role and day: the same access, changed
    await invite(P.lead, third, who.email, { role: 'viewer', endsOn: dayFrom(3) })
    const entry = (await listed(P.lead, third)).items.find((g) => g.userId === who.userId)!
    expect(entry.grants).toMatchObject([{ role: 'viewer', endsOn: dayFrom(3) }])
    // the project's list shows what of this project they were given, not the rest
    expect(entry.grants).toHaveLength(1)
  })

  test('limits: 50 guests of one document, the number the plan allows, 50 invitations of an organisation in an hour', async () => {
    const s = await newSpec()
    // the document's own limit
    await w.t.admin`
      with i as (insert into guest_invitations (id, org_id, project_id, email, token_hash, created_at, expires_at)
        select gen_random_uuid(), ${A}, ${s.projectId}, 'full-' || n || '@full.test', sha256(('full' || n || ${s.id})::bytea), ${new Date(w.clock.now)}, ${new Date(w.clock.now + 7 * DAY)} from generate_series(1, ${GUEST_LIMITS.perTarget}) n returning id)
      insert into org_guest_grants (id, org_id, invitation_id, project_id, document_id, role, ends_at, created_at)
        select gen_random_uuid(), ${A}, i.id, ${s.projectId}, ${s.docs.requirements}, 'viewer', now() + interval '80 days', now() from i`
    const full = await invite(P.lead, s, uniqueEmail('one-too-many', 'client.test'))
    expect({ status: full.status, details: full.body.error?.details }).toEqual({ status: 422, details: { limit: 'guests_per_document', max: GUEST_LIMITS.perTarget } })
    // the plan's
    await w.t.admin`insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A}, 'default', '{}'::jsonb, 'test') on conflict (org_id) do nothing`
    const list = async () => GuestsList.parse((await w.call(P.owner, 'GET', `${org()}/guests?limit=100`)).body)
    const { used } = await list()
    await w.t.admin`update org_plans set overrides = jsonb_build_object('guests.max', ${used + 1}::int) where org_id = ${A}`
    const other = await newSpec()
    const who = uniqueEmail('last', 'client.test')
    expect((await invite(P.lead, other, who)).status).toBe(201)
    const over = await invite(P.lead, other, uniqueEmail('over', 'client.test'))
    expect({ status: over.status, code: over.body.error?.code, details: over.body.error?.details }).toEqual({ status: 402, code: 'quota_exceeded', details: { limitKey: 'guests.max', limit: used + 1, used: used + 1, resetsAt: null } })
    // the same address takes no second place
    expect((await invite(P.lead, other, who, { specId: other.id })).status).toBe(201)
    expect(await list()).toMatchObject({ used: used + 1, limit: used + 1 })
    await w.t.admin`update org_plans set overrides = '{}'::jsonb where org_id = ${A}`
    // the hour's: 50 of the organisation, whoever sends them
    await w.t.admin`delete from org_guest_grants where document_id = ${s.docs.requirements}`
    const strict = w.app({ config: { rateLimitFactor: 1 } })
    const answered: number[] = []
    for (const [who, n] of [[P.lead, 40], [P.owner, 11]] as const) {
      for (let i = 0; i < n; i++) answered.push((await strict.call(who, 'POST', guestsOf(other), { email: `bulk-${i}@client.test`, role: 'viewer', documentIds: [other.docs.design] })).status)
    }
    expect(answered).toEqual([...Array(50).fill(201), 429])
    await w.t.admin`delete from org_guest_grants where document_id = ${other.docs.design}`
    await w.t.admin`update guest_invitations set revoked_at = now() where email::text like 'bulk-%' or email::text like 'full-%'`
  })
})

describe('what a guest sees, and what they never learn', () => {
  test("one document of a spec: its text, its comments, its images; every other object of the organisation is 404, the same as one that does not exist", async () => {
    const [s, other] = [await newSpec(), await newSpec()]
    const guest = await newGuest(s, { role: 'commenter' })
    const own = s.docs.requirements!
    const list = await mine(guest)
    if (typeof list === 'number') throw new Error(`answered ${list}`)
    expect(list.org).toEqual({ id: A, slug: slugA, name: c.orgA.name })
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ documentId: own, kind: 'requirements', specId: s.id, role: 'commenter', endsOn: dayFrom(GUEST_LIMITS.defaultDays), approval: null })
    const detail = await one(guest, own)
    expect(detail).toMatchObject({ documentId: own, projectId: s.projectId, lock: 'none', allowed: ['document.comment', 'document.read'], signing: null })
    // the project's name and key are not theirs to know
    expect(JSON.stringify([list, detail])).not.toContain(SECRET)
    expect(JSON.stringify([list, detail])).not.toContain(`"${s.key}"`)

    // a comment on the spec's design, to look for
    const hidden = await newThread(P.ed, s.docs.design!, kept('A remark on the design'))
    expect(hidden.status).toBe(201)
    const nobody = crypto.randomUUID()
    const same = async (method: string, path: (id: string) => string, id: string, body?: unknown) => {
      const [there, notThere] = [await w.call(guest, method, path(id), body), await w.call(guest, method, path(nobody), body)]
      const plain = (a: Answer) => ({ status: a.status, error: { ...a.body.error, requestId: undefined } })
      expect({ path: path(':id'), ...plain(there) }).toEqual({ path: path(':id'), ...plain(notThere) })
      expect(there.status).toBe(404)
    }
    for (const id of [s.docs.design!, s.docs.tasks!, other.docs.requirements!]) {
      await same('GET', (x) => `${org()}/guest/documents/${x}`, id)
      await same('POST', (x) => `${org()}/guest/documents/${x}/approve`, id, { revision: 1 })
      await same('POST', (x) => `${org()}/documents/${x}/collab-ticket`, id)
      await same('GET', (x) => `${org()}/documents/${x}/comment-threads`, id)
      await same('POST', (x) => `${org()}/documents/${x}/comment-threads`, id, { anchor: { type: 'document' }, body: 'Hello' })
    }
    await same('POST', (x) => `${org()}/comment-threads/${x}/comments`, hidden.body.id, { body: 'Hello' })
    await same('POST', (x) => `${org()}/comment-threads/${x}/resolve`, hidden.body.id)
    // routes that say nothing of guests, for their own document too
    for (const path of [`/documents/${own}`, `/documents/${own}/markdown`, `/documents/${own}/versions`, `/documents/${own}/suggestions`, `/documents/${own}/shares`, `/specs/${s.id}`, `/specs/${s.id}/approvals`, `/spec-projects/${s.projectId}`, '/spec-projects', '/members', '/guests', '', `/search?q=${SECRET}`])
      expect({ path, status: (await w.call(guest, 'GET', `${org()}${path}`)).status }).toEqual({ path, status: 404 })
    // the organisation is in none of their own lists
    expect((await w.call(guest, 'GET', '/api/v1/orgs')).text).not.toContain(A)
    expect((await w.call(guest, 'PUT', '/api/v1/me/current-org', { orgId: A })).status).toBe(404)
    // an API token is never a guest: none can be made for the organisation
    expect((await w.call(guest, 'POST', `${org()}/me/api-tokens`, { name: 'x', scopes: ['specs:read'] })).status).toBe(404)
  })

  test('a spec with its documents: also those added later; a deleted one, a deleted spec and an archived project give nothing', async () => {
    const s = await newSpec()
    const guest = await newGuest(s, { specId: s.id })
    const kinds = async () => {
      const list = await mine(guest)
      return typeof list === 'number' ? list : list.items.map((d) => d.kind).sort()
    }
    expect(await kinds()).toEqual(['design', 'requirements', 'tasks'])
    const contract = await w.call(P.ed, 'POST', `${org()}/specs/${s.id}/contracts`, { name: 'shop-api.yaml' })
    expect(contract.status).toBe(201)
    expect(await kinds()).toEqual(['contract', 'design', 'requirements', 'tasks'])
    expect(await one(guest, contract.body.id)).toMatchObject({ kind: 'contract', name: 'shop-api.yaml' })

    const actor = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, actor, s.id), { userId: P.owner.userId })
    expect(await one(guest, s.docs.requirements!)).toBe(404)
    expect(await kinds()).toEqual([])
    // the list keeps the access and says that it opens nothing; restored, it counts again
    const said = async () => {
      const list = await w.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/guests`)
      expect(list.status).toBe(200)
      return (list.body.items as GuestEntry[]).flatMap((entry) => entry.grants).filter((given) => given.spec?.id === s.id).map((given) => given.deleted ?? false)
    }
    expect(await said()).toEqual([true])
    await w.t.db.withOrg(A, (tx) => restoreSpec(tx, sctx, actor, s.id), { userId: P.owner.userId })
    expect(await said()).toEqual([false])
    expect(await kinds()).toEqual(['contract', 'design', 'requirements', 'tasks'])
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, actor, s.id), { userId: P.owner.userId })
    const t = await newSpec()
    await newGuest(t, { specId: t.id }, { person: guest })
    expect(await kinds()).toEqual(['design', 'requirements', 'tasks'])
    await w.t.db.withOrg(A, (tx) => archiveProject(tx, sctx, actor, t.projectId), { userId: P.owner.userId })
    expect(await kinds()).toEqual([])
    expect(await one(guest, t.docs.requirements!)).toBe(404)
  })

  test("row-level security: in a guest's own transaction every table, without a filter, answers only what is theirs, and nothing can be written", async () => {
    const [s, other] = [await newSpec(), await newSpec()]
    const guest = await newGuest(s, { role: 'commenter' })
    const second = await newGuest(other, {}, { name: 'Otto Other' })
    const own = s.docs.requirements!
    const mineThread = await newThread(guest, own, kept('Mine to read'))
    expect(mineThread.status).toBe(201)
    await newThread(P.ed, s.docs.design!, kept('Not theirs'))
    expect((await newThread(second, other.docs.requirements!, 'x')).status).toBe(403)
    expect((await w.call(guest, 'POST', `${org()}/comment-threads/${mineThread.body.id}/read`)).status).toBe(204)
    // the phase of their document is approved, and then the next one, which is not theirs
    const approvals: string[] = []
    for (const phase of ['requirements', 'design']) {
      const given = await w.call(P.owner, 'POST', `${org()}/specs/${s.id}/phases/${phase}/approve`, { revision: 1 })
      expect({ phase, status: given.status }).toEqual({ phase, status: 200 })
      approvals.push(((await w.t.admin`select id from spec_phase_approvals where spec_id = ${s.id} and phase = ${phase}`) as [{ id: string }])[0].id)
    }

    const tables = ((await w.t.admin`select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and not a.attisdropped order by 1`) as Array<{ name: string }>).map((r) => r.name)
    expect(tables.length).toBeGreaterThan(150)
    const all = [...tables, 'organizations', 'users']
    const open = await w.t.db.withGuest(A, guest.userId, async (tx) => {
      // every table the service may read at all; `query_to_xml` runs a query about a table named by a parameter
      const rows = await tx.sql<{ name: string; ids: string }>`
        select t.name, array_to_string(xpath('//id/text()', query_to_xml(format('select coalesce(to_jsonb(t) ->> ''id'', to_jsonb(t) ->> ''thread_id'', ''?'') as id from %I t', t.name), true, false, '')), ',') as ids
        from unnest(string_to_array(${all.join(',')}, ',')) t (name) where has_table_privilege(current_user, t.name, 'select')`
      expect(rows.length).toBeGreaterThan(150)
      return Object.fromEntries(rows.filter((r) => r.ids !== '').map((r) => [r.name, r.ids.split(',').sort()]))
    })
    const [stay] = (await w.t.admin`select g.id, gr.id as "grantId" from org_guests g join org_guest_grants gr on gr.guest_id = g.id where g.user_id = ${guest.userId}`) as [{ id: string; grantId: string }]
    expect(open).toEqual({
      org_guest_grants: [stay.grantId],
      org_guests: [stay.id],
      organizations: [A],
      spec_comment_reads: [mineThread.body.id],
      spec_comment_threads: [mineThread.body.id],
      spec_comments: [mineThread.body.comments[0].id],
      spec_documents: [own],
      spec_phase_approvals: [approvals[0]],
      specs: [s.id],
      // themselves, who invited them and who approved their document; not the people of the project
      users: [guest.userId, P.lead.userId, P.owner.userId].sort(),
    })
    // nothing can be written, not even what is theirs: the same role and settings, by hand
    const asGuest = (statement: string) =>
      w.t.admin.begin(async (sql) => {
        await sql`select set_config('app.guest_org_id', ${A}, true), set_config('app.guest_user_id', ${guest.userId}, true), set_config('app.org_id', '', true), set_config('app.user_id', '', true)`
        await sql.unsafe('set local role nexgile_app')
        return { rows: ((await sql.unsafe(statement)) as unknown[]).length }
      })
    expect(await asGuest('select id from spec_documents')).toEqual({ rows: 1 })
    for (const statement of [
      `update spec_documents set title = 'x' returning 1`,
      `update org_guest_grants set role = 'approver' returning 1`,
      `update org_guests set email_domain = 'x.test' returning 1`,
      `delete from spec_comment_threads returning 1`,
      `update organizations set name = 'x' returning 1`,
      `update users set display_name = 'x' returning 1`,
    ])
      expect({ statement, ...(await asGuest(statement)) }).toEqual({ statement, rows: 0 })
    await expect(
      asGuest(`insert into org_guest_grants (id, org_id, guest_id, project_id, document_id, role, ends_at, created_at) values (gen_random_uuid(), '${A}', '${stay.id}', '${other.projectId}', '${other.docs.requirements}', 'approver', now() + interval '1 day', now())`),
    ).rejects.toThrow(/row-level security/)
    // the functions behind the rule answer about nobody else, and the internal ones not at all
    await w.t.db.withGuest(A, guest.userId, async (tx) => {
      expect((await tx.sql<{ id: string }>`select document_id as id from guest_documents(${second.userId}::uuid)`).map((r) => r.id)).toEqual([own])
    })
    await expect(w.t.db.withGuest(A, guest.userId, (tx) => tx.sql`select * from guest_documents_of(${A}::uuid, ${second.userId}::uuid)`)).rejects.toThrow(/permission denied/)
    await expect(w.t.db.withUser(guest.userId, (tx) => tx.sql`select * from guest_stays_of(null, ${second.userId}::uuid)`)).rejects.toThrow(/permission denied/)
    // somebody who is no guest sees nothing in such a transaction
    expect(await w.t.db.withGuest(A, P.outsider.userId, (tx) => tx.sql`select 1 from organizations union all select 1 from spec_documents union all select 1 from users`)).toHaveLength(0)
  })

  test('every read is in the audit log, once a document and day; the last visit shows to the Admins', async () => {
    const s = await newSpec()
    const guest = await newGuest(s, { specId: s.id, role: 'commenter' })
    const reads = async () => (await audits('guest.document_read')).filter((a) => a.actor === guest.userId).map((a) => a.target_id).sort()
    expect(await reads()).toEqual([])
    await one(guest, s.docs.requirements!)
    await one(guest, s.docs.requirements!)
    await w.call(guest, 'GET', `${org()}/documents/${s.docs.requirements}/comment-threads`)
    expect(await reads()).toEqual([s.docs.requirements!])
    await ticketFor(guest, s.docs.design!)
    expect(await reads()).toEqual([s.docs.requirements!, s.docs.design!].sort())
    // a refused read is none
    expect(await one(guest, crypto.randomUUID())).toBe(404)
    // another process that knows nothing of what this one wrote: still one a day
    const elsewhere = w.app()
    await elsewhere.call(guest, 'GET', `${org()}/guest/documents/${s.docs.requirements}`)
    expect(await reads()).toHaveLength(2)
    w.clock.now += DAY
    await one(guest, s.docs.requirements!)
    expect(await reads()).toHaveLength(3)
    const entry = GuestsList.parse((await w.call(P.owner, 'GET', `${org()}/guests?limit=100`)).body).items.find((g) => g.userId === guest.userId)
    expect(Math.abs(Date.parse(entry!.lastSeenAt!) - w.clock.now)).toBeLessThan(61_000)
  })
})

const policy = (s: Spec, body: Record<string, unknown>, who = P.lead) => w.call(who, 'PATCH', `${org()}/specs/${s.id}/approval-policy`, body)
const approvalsOf = async (s: Spec, who = P.ed) => (await w.call(who, 'GET', `${org()}/specs/${s.id}/approvals`)).body
const approveAs = (who: Person, documentId: string, body: Record<string, unknown> = {}) => w.call(who, 'POST', `${org()}/guest/documents/${documentId}/approve`, { revision: 1, ...body })
const step = (id: string, name: string, order: number, ...who: Person[]) => ({ id, name, order, required: 1, approverRoles: [], approvers: who.map((p) => p.userId) })

/** Steps for the requirements alone: the guests of these tests are given nothing else. */
const stepsFor = (...steps: Array<ReturnType<typeof step>>) => ({ phases: { requirements: { approverRoles: [], approvers: steps.flatMap((x) => x.approvers), required: 1, steps } } })

describe('approving', () => {
  test("a guest Approver approves a phase: the approval shows the name, the mail domain and that a guest gave it; a Commenter and a Viewer cannot", async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const [guest, commenter] = [await newGuest(s, { role: 'approver' }, { name: 'Gina Customer' }), await newGuest(s, { role: 'commenter' })]
    expect((await policy(s, { required: 2 })).status).toBe(200)
    expect(await one(guest, doc)).toMatchObject({ approval: 'turn', signing: { phase: 'requirements', state: 'turn', revision: 1, contracts: [], steps: [], maySendBack: false, mayWithdraw: false, approvals: [], count: 0, required: 2 } })
    expect((await mine(guest)) as GuestDocuments).toMatchObject({ items: [{ approval: 'turn' }] })
    expect(await one(commenter, doc)).toMatchObject({ approval: null, signing: null })
    expect((await approveAs(commenter, doc)).status).toBe(403)

    expect(errorOf(await approveAs(guest, doc, { revision: 99 }))).toMatchObject({ status: 409, code: 'stale_revision' })
    const done = await approveAs(guest, doc, { note: 'Agreed' })
    expect(done.status).toBe(200)
    const after = GuestDocumentDetail.parse(done.body)
    expect(after).toMatchObject({ approval: 'given', signing: { state: 'given', mayWithdraw: true, count: 1, required: 2 } })
    expect(after.signing!.approvals).toMatchObject([{ name: 'Gina Customer', guestDomain: 'client.test', mine: true, outdated: false }])

    // the members see who it was, and that it was a guest
    const phase = (await approvalsOf(s)).phases.find((p: { phase: string }) => p.phase === 'requirements')
    expect(phase.approvals[0]).toMatchObject({ userId: guest.userId, displayName: 'Gina Customer', guest: { domain: 'client.test' }, note: 'Agreed' })
    // the second approval is a member's: the phase is approved
    expect((await w.call(P.lead, 'POST', `${org()}/specs/${s.id}/phases/requirements/approve`, { revision: 1 })).status).toBe(200)
    expect(await one(guest, doc)).toMatchObject({ approval: 'approved', lock: 'approved', signing: { state: 'approved', mayWithdraw: false } })
    const entry = (await audits('specs.phase.approval_added')).find((a) => a.actor === guest.userId)
    expect(entry?.details.guest_id ?? entry?.details.guestId).toBeString()
    // and the project's activity names them: they are in no list of its people (its times are the database's, not these tests' clock)
    await w.t.admin`update org_guests set created_at = created_at - interval '1 year' where user_id = ${guest.userId}`
    const { items } = SpecActivityPage.parse((await w.call(P.ed, 'GET', `${org()}/spec-projects/${s.projectId}/activity`)).body)
    expect(items.filter((e) => e.verb === 'specs.phase.approval_added').map((e) => [e.actorName, e.guest])).toEqual([[(await w.t.admin`select display_name as name from users where id = ${P.lead.userId}`)[0]!.name, undefined], ['Gina Customer', { domain: 'client.test' }]])
    // which spec each is about, for the page to name it; what is of the project alone has none
    expect(new Set(items.filter((e) => e.verb.startsWith('specs.phase.')).map((e) => e.specId))).toEqual(new Set([s.id]))
    expect(items.find((e) => e.verb === 'specs.project.created')).not.toHaveProperty('specId')
  })

  test('RPL-9: of a project whose system was switched off a guest reads what they were invited to, and neither approves nor comments', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { role: 'approver' })
    expect((await newThread(guest, doc, 'Before')).status).toBe(201)
    const turnOn = await switchOff(w.t.admin, A, s.projectId)
    expect(await one(guest, doc)).toMatchObject({ role: 'viewer', approval: null, signing: null })
    expect((await approveAs(guest, doc)).status).toBe(403)
    expect((await w.call(guest, 'POST', `${org()}/guest/documents/${doc}/send-back`, { reason: 'No' })).status).toBe(403)
    expect((await newThread(guest, doc, 'After')).status).toBe(403)
    expect((await w.call(guest, 'GET', `${org()}/documents/${doc}/comment-threads`)).status).toBe(200)
    await turnOn()
    expect((await approveAs(guest, doc)).status).toBe(200)
  })

  test('RPL-9: what a guest approved stays as it is while the system of the project is switched off: they neither take it back nor approve again', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { role: 'approver' })
    // two are asked for, so theirs can still be taken back
    expect((await policy(s, { required: 2 })).status).toBe(200)
    expect((await approveAs(guest, doc)).status).toBe(200)
    const turnOn = await switchOff(w.t.admin, A, s.projectId)
    for (const [path, body] of [['withdraw-approval', undefined], ['send-back', { reason: 'No' }], ['approve', { revision: 1 }]] as const) {
      expect([path, (await w.call(guest, 'POST', `${org()}/guest/documents/${doc}/${path}`, body)).status]).toEqual([path, 403])
    }
    expect(await w.t.admin`select 1 from spec_phase_approvals where spec_id = ${s.id} and withdrawn_at is null`).toHaveLength(1)
    await turnOn()
    expect((await w.call(guest, 'POST', `${org()}/guest/documents/${doc}/withdraw-approval`)).status).toBe(200)
  })

  test('REG-1.3: an open point about the spec keeps a guest from approving too: they are told how many there are, never what they are about', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { specId: s.id, role: 'approver' }, { name: 'Gina Customer' })
    const title = 'Which discount do we hide from the customer?'
    const said = (statement: string) => ({ target: { kind: 'statement', statement } })
    const point = await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/open-points`, { title, sides: [said('Ten percent for them'), said('Five percent for them')], links: [{ specId: s.id }] })
    expect(point.status).toBe(201)
    const seen = await one(guest, doc)
    expect(seen).toMatchObject({ approval: 'turn', signing: { blockedBy: { comments: 0, suggestions: 0, openPoints: 1 } } })
    const refused = await approveAs(guest, doc)
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([409, 'open_points', { count: 1 }])
    expect(JSON.stringify([seen, refused.body])).not.toContain('percent')
    expect(JSON.stringify([seen, refused.body])).not.toContain('discount')
    const { number, updatedAt } = point.body.point
    expect((await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/open-points/${number}/decisions`, { outcome: 'decided', decision: 'Five', reason: 'Agreed', updatedAt })).status).toBe(200)
    expect((await approveAs(guest, doc)).body).toMatchObject({ approval: 'approved' })
  })

  test('IMP-1: a design whose impact nobody looked at keeps a guest from approving, where the policy asks for it: they are told so, never what it touches', async () => {
    const s = await newSpec()
    const guest = await newGuest(s, { specId: s.id, role: 'approver' }, { name: 'Gina Customer' })
    expect((await policy(s, { requireImpactLookedAt: true })).status).toBe(200)
    expect((await approveAs(guest, s.docs.requirements!)).body).toMatchObject({ approval: 'approved' })
    const doc = s.docs.design!
    const blocked = { approval: 'turn', signing: { blockedBy: { comments: 0, suggestions: 0, openPoints: 0, impact: true } } }
    const name = 'pay_the_hidden_raise'
    const looked = () => w.t.db.withOrg(A, (tx) => anImpactReport(tx, { projectId: s.projectId, specId: s.id, askedBy: P.lead.userId, name, now: w.clock.now, groups: { rules: [anEntry(name)] } }), { userId: P.lead.userId })

    expect(await one(guest, doc)).toMatchObject(blocked)
    const none = await approveAs(guest, doc)
    expect([none.status, none.body.error.code, none.body.error.details]).toEqual([409, 'impact_not_looked_at', { reason: 'no_report' }])
    const mark = { reportId: await looked(), keys: [anEntry(name).key], mark: 'looked_at' }
    const seen = await one(guest, doc)
    expect(seen).toMatchObject(blocked)
    const refused = await approveAs(guest, doc)
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([409, 'impact_not_looked_at', { count: 1 }])
    expect(JSON.stringify([seen, refused.body])).not.toContain(name)
    // the report and its marks are not a guest's
    expect((await w.call(guest, 'GET', `${org()}/specs/${s.id}/impact`)).status).toBe(404)
    expect((await w.call(guest, 'PUT', `${org()}/specs/${s.id}/impact/marks`, mark)).status).toBe(404)

    expect((await w.call(P.lead, 'PUT', `${org()}/specs/${s.id}/impact/marks`, mark)).status).toBe(200)
    expect(JSON.stringify(await one(guest, doc))).not.toContain('impact')
    expect((await approveAs(guest, doc)).body).toMatchObject({ approval: 'approved' })
    const phase = (await approvalsOf(s)).phases.find((p: { phase: string }) => p.phase === 'design')
    expect(phase.approvals[0]).toMatchObject({ guest: { domain: 'client.test' }, impact: { open: 0, isOld: false } })
  })

  test('one guest approval is enough where one is asked for; taking it back; a new name later changes nothing on what was signed', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { specId: s.id, role: 'approver' }, { name: 'First Name' })
    await policy(s, { required: 2 })
    expect((await approveAs(guest, doc)).status).toBe(200)
    const back = await w.call(guest, 'POST', `${org()}/guest/documents/${doc}/withdraw-approval`)
    expect(back.status).toBe(200)
    expect(back.body.signing).toMatchObject({ state: 'turn', approvals: [], count: 0 })
    await policy(s, { required: 1 })
    expect((await approveAs(guest, doc)).body).toMatchObject({ approval: 'approved', lock: 'approved' })
    await w.t.admin`update users set display_name = 'Second Name' where id = ${guest.userId}`
    const phase = (await approvalsOf(s)).phases.find((p: { phase: string }) => p.phase === 'requirements')
    expect(phase.approvals[0]).toMatchObject({ displayName: 'First Name', guest: { domain: 'client.test' } })
    // the next phase is theirs too, for its own document
    expect(await one(guest, s.docs.design!)).toMatchObject({ approval: 'turn' })
    expect(await one(guest, s.docs.tasks!)).toMatchObject({ approval: 'later' })
  })

  test('a document nobody has written yet, which holds its template: not ready, and not theirs to approve; written, it is', async () => {
    const s = await newSpec()
    const doc = s.docs.tasks!
    const guest = await newGuest(s, { specId: s.id, role: 'approver' }, { name: 'Gina Customer' })
    await policy(s, { required: 1 })
    for (const kind of ['requirements', 'design']) expect((await approveAs(guest, s.docs[kind]!)).status).toBe(200)
    expect(await one(guest, doc)).toMatchObject({ approval: 'later', signing: { state: 'later' } })
    expect(errorOf(await approveAs(guest, doc))).toEqual({ status: 409, code: 'conflict', reason: 'not_written' })
    expect((await approvalsOf(s)).phases.find((p: { phase: string }) => p.phase === 'tasks')).toMatchObject({ approvals: [] })

    const editor = connect(P.ed, doc, 'tasks')
    await until(() => editor.status() === 'synced', 'the editor')
    yjsAdapter.edit(editor.doc(), 'tasks', (tr) => tr.insertText('Read the card.', 1), 'typing')
    await until(async () => (await one(guest, doc) as GuestDocumentDetail).approval === 'turn', 'the written tasks')
    const { signing } = (await one(guest, doc)) as GuestDocumentDetail
    expect((await approveAs(guest, doc, { revision: signing!.revision })).body).toMatchObject({ approval: 'approved' })
  })

  test('where open comments block it, those for members only do too: the guest is told how many are theirs, and that the members have some', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { role: 'approver' }, { name: 'Gina Customer' })
    await policy(s, { required: 1, blockOnOpenComments: true })
    const ours = await w.call(P.lead, 'POST', `${org()}/documents/${doc}/comment-threads`, { anchor: { type: 'document' }, body: 'Do we want this?', membersOnly: true })
    const open = await newThread(P.lead, doc, 'Which carrier?')
    const blockedBy = async () => ((await one(guest, doc)) as GuestDocumentDetail).signing!.blockedBy
    const resolve = async (t: Answer) => expect((await w.call(P.lead, 'POST', `${org()}/comment-threads/${t.body.id}/resolve`)).status).toBe(200)
    expect(await blockedBy()).toMatchObject({ comments: 1, membersOnly: 1 })
    expect(errorOf(await approveAs(guest, doc))).toMatchObject({ status: 409, code: 'open_comments' })
    await resolve(open)
    expect(await blockedBy()).toMatchObject({ comments: 0, membersOnly: 1 })
    expect(errorOf(await approveAs(guest, doc))).toMatchObject({ status: 409, code: 'open_comments' })
    await resolve(ours)
    expect('membersOnly' in (await blockedBy())).toBe(false)
    expect((await approveAs(guest, doc)).status).toBe(200)
  })

  test('without a name to sign with: 409 name_missing', async () => {
    const s = await newSpec()
    const guest = await newGuest(s, { role: 'approver' }, { name: null })
    await w.t.admin`update users set display_name = null where id = ${guest.userId}`
    expect(errorOf(await approveAs(guest, s.docs.requirements!))).toEqual({ status: 409, code: 'conflict', reason: 'name_missing' })
    expect((await w.call(guest, 'PATCH', '/api/v1/me', { displayName: 'Now Named' })).status).toBe(200)
    expect((await approveAs(guest, s.docs.requirements!)).status).toBe(200)
  })

  test('a guest who is named in the approval settings and whose access is over is still named there, as one who may not approve', async () => {
    const s = await newSpec()
    const guest = await newGuest(s, { role: 'approver' }, { name: 'Gone Customer' })
    expect((await policy(s, stepsFor(step('customer', 'Customer', 1, guest)))).status).toBe(200)
    const candidates = async () => (await w.call(P.lead, 'GET', `${org()}/specs/${s.id}/approval-candidates`)).body as { items: Array<{ userId: string }>; gone?: unknown }
    expect((await candidates()).gone).toBeUndefined()
    await w.t.admin`update org_guest_grants set ended_at = now(), ends_at = least(ends_at, now()) where guest_id in (select id from org_guests where user_id = ${guest.userId})`
    const after = await candidates()
    expect(after.items.some((p) => p.userId === guest.userId)).toBe(false)
    expect(after.gone).toEqual([{ userId: guest.userId, displayName: 'Gone Customer', guestDomain: 'client.test' }])
    // the settings can still be changed: the guest stays named, counts for nobody, and cannot be named anywhere else
    const both = (required: number) => stepsFor({ ...step('customer', 'Customer', 1, guest, P.lead), required })
    expect((await policy(s, both(1))).status).toBe(200)
    expect(errorOf(await policy(s, both(2)))).toMatchObject({ status: 422, code: 'not_enough_approvers' })
    expect((await policy(s, stepsFor(step('product', 'Product', 1, P.lead)))).status).toBe(200)
    expect(errorOf(await policy(s, both(1)))).toMatchObject({ status: 422, code: 'not_org_member' })
  })

  test('named in a step: only that step, only on this spec, in its turn; a step nobody named them in is not theirs; sending back', async () => {
    const [s, other] = [await newSpec(), await newSpec()]
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { role: 'approver' }, { name: 'Gina Customer' })
    const reader = await newGuest(s, { role: 'viewer' })
    // a guest who may not approve, and one of another spec, cannot be named
    expect((await policy(s, stepsFor(step('customer', 'Customer', 1, reader)))).status).toBe(422)
    expect((await policy(other, stepsFor(step('customer', 'Customer', 1, guest)))).status).toBe(422)
    expect((await policy(s, { ...stepsFor(step('product', 'Product', 1, P.lead), step('customer', 'Customer', 2, guest)), earlierApprovals: 'withdraw' })).status).toBe(200)
    // they are offered among the people who can be named
    const people = (await w.call(P.lead, 'GET', `${org()}/specs/${s.id}/approval-candidates`)).body.items as Array<Record<string, unknown>>
    expect(people.find((p) => p.userId === guest.userId)).toMatchObject({ role: 'guest', guest: { domain: 'client.test', phases: ['requirements'] } })
    expect(people.find((p) => p.userId === reader.userId)).toBeUndefined()

    expect(await one(guest, doc)).toMatchObject({ approval: 'waiting', signing: { state: 'waiting', waitingFor: ['Product'], steps: [{ id: 'customer', name: 'Customer' }], maySendBack: false, earlierApprovals: 'withdraw' } })
    expect((await approveAs(guest, doc)).status).toBe(409)
    expect((await w.call(P.lead, 'POST', `${org()}/specs/${s.id}/phases/requirements/approve`, { revision: 1 })).status).toBe(200)
    expect(await one(guest, doc)).toMatchObject({ approval: 'turn', signing: { maySendBack: true } })
    const sent = await w.call(guest, 'POST', `${org()}/guest/documents/${doc}/send-back`, { reason: kept('The price is missing') })
    expect(sent.status).toBe(200)
    expect(sent.body.signing).toMatchObject({ state: 'waiting', approvals: [], waitingFor: ['Product'], sentBackAt: expect.stringMatching(/^20\d\d-/) })
    // the reason is a comment of theirs on the document
    const threads = (await w.call(P.ed, 'GET', `${org()}/documents/${doc}/comment-threads`)).body.items as Array<{ comments: Array<{ author: { userId: string }; body: string }> }>
    expect(threads.some((t) => t.comments.some((x) => x.body.includes('The price is missing')))).toBe(true)
    // a member's step is refused to them, and theirs to a member
    w.clock.now += 1000
    await w.call(P.lead, 'POST', `${org()}/specs/${s.id}/phases/requirements/approve`, { revision: 1 })
    // and with an approval after it the document is no longer one that was sent back
    expect(await one(guest, doc)).not.toMatchObject({ signing: { sentBackAt: expect.anything() } })
    expect((await approveAs(guest, doc, { stepId: 'product' })).status).toBeGreaterThanOrEqual(403)
    expect((await approveAs(guest, doc)).body).toMatchObject({ approval: 'approved' })
  })

  test('a role on the whole project beside it takes nothing from an Approver: approve, take back, send back', async () => {
    for (const role of ['viewer', 'commenter', 'editor'] as const) {
      const s = await newSpec()
      const doc = s.docs.requirements!
      const guest = await newGuest(s, { specId: s.id, role: 'approver' }, { name: 'Tom Two' })
      const both = await w.call(P.lead, 'POST', guestsOf(s), { email: guest.email, role, wholeProject: true, endsOn: new Date(w.clock.now + 30 * DAY).toISOString().slice(0, 10) })
      expect({ status: both.status, text: both.status === 201 ? '' : both.text }).toEqual({ status: 201, text: '' })
      // without steps
      expect((await policy(s, { required: 2 })).status).toBe(200)
      expect(await one(guest, doc)).toMatchObject({ approval: 'turn' })
      expect(errorOf(await approveAs(guest, doc))).toMatchObject({ status: 200 })
      expect(errorOf(await w.call(guest, 'POST', `${org()}/guest/documents/${doc}/withdraw-approval`))).toMatchObject({ status: 200 })
      // and in a step that names them
      expect((await policy(s, stepsFor(step('customer', 'Customer', 1, guest), step('product', 'Product', 2, P.lead)))).status).toBe(200)
      expect(await one(guest, doc)).toMatchObject({ approval: 'turn', signing: { steps: [{ id: 'customer' }], maySendBack: true } })
      expect(errorOf(await w.call(guest, 'POST', `${org()}/guest/documents/${doc}/send-back`, { reason: 'The price is missing' }))).toMatchObject({ status: 200 })
      expect((await approvalsOf(s)).history).toMatchObject({ sendBacks: [{ sentByName: 'Tom Two', guest: { domain: 'client.test' } }] })
    }
  })

  test('a deputy approved before them: the guest reads both names, and no id of either', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { role: 'approver' })
    await w.t.admin`update users set display_name = 'Ed Away' where id = ${P.ed.userId}`
    expect((await policy(s, stepsFor(step('product', 'Product', 1, P.ed), step('customer', 'Customer', 2, guest)))).status).toBe(200)
    const made = await w.call(P.ed, 'POST', `${org()}/spec-deputies`, { deputyUserId: P.lead.userId, from: dayFrom(0), until: dayFrom(3), timeZone: 'UTC', projectIds: [s.projectId] })
    expect(made.status).toBe(201)
    expect((await w.call(P.lead, 'POST', `${org()}/specs/${s.id}/phases/requirements/approve`, { revision: 1 })).status).toBe(200)
    const seen = await w.call(guest, 'GET', `${org()}/guest/documents/${doc}`)
    expect(GuestDocumentDetail.parse(seen.body)).toMatchObject({ approval: 'turn', signing: { approvals: [{ name: 'Lena Lead', standingInFor: { name: 'Ed Away' }, stepName: 'Product', mine: false }] } })
    expect([P.lead.userId, P.ed.userId].filter((id) => seen.text.includes(id))).toEqual([])
  })

  test('the design with API contracts: only a guest who may read every contract approves it', async () => {
    const s = await newSpec()
    const [whole, part] = [await newGuest(s, { specId: s.id, role: 'approver' }, { name: 'Whole' }), await newGuest(s, { documentIds: [s.docs.design!], role: 'approver' }, { name: 'Part' })]
    await policy(s, { required: 1 })
    expect((await approveAs(whole, s.docs.requirements!)).status).toBe(200)
    expect(await one(part, s.docs.design!)).toMatchObject({ approval: 'turn' })
    const contract = (await w.call(P.ed, 'POST', `${org()}/specs/${s.id}/contracts`, { name: 'hidden-api.yaml' })).body
    const now = await w.call(part, 'GET', `${org()}/guest/documents/${s.docs.design}`)
    expect(now.body).toMatchObject({ approval: null, signing: null })
    // and is not told that there is one
    expect(now.text).not.toContain('hidden-api')
    const refused = await approveAs(part, s.docs.design!)
    expect(refused.status).toBe(403)
    expect(refused.text).not.toMatch(/contract|hidden/i)
    const seen = await one(whole, s.docs.design!)
    expect(seen).toMatchObject({ approval: 'turn', signing: { contracts: [{ documentId: contract.id, name: 'hidden-api.yaml' }] } })
    if (typeof seen === 'number') throw new Error('gone')
    const given = await approveAs(whole, s.docs.design!, { revision: seen.signing!.revision, contracts: seen.signing!.contracts.map((x) => ({ documentId: x.documentId, revision: x.revision })) })
    expect({ status: given.status, approval: given.body.approval }).toEqual({ status: 200, approval: 'approved' })
  })

  test('an approval stays when the access ends, the person becomes a member or deletes their account; with the name it was signed with', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const [ended, joins, deletes] = [await newGuest(s, { role: 'approver' }, { name: 'Erin Ended' }), await newGuest(s, { role: 'approver' }, { name: 'Jo Joins' }), await newGuest(s, { role: 'approver' }, { name: 'Dana Deletes' })]
    expect((await policy(s, { phases: { requirements: { approverRoles: ['owner', 'admin'], approvers: [], required: 5 } } })).status).toBe(200)
    for (const who of [ended, joins, deletes]) expect((await approveAs(who, doc)).status).toBe(200)
    expect((await newThread(joins, doc, 'Before I joined')).status).toBe(201)
    const names = async () => {
      const phase = (await approvalsOf(s)).phases.find((p: { phase: string }) => p.phase === 'requirements')
      return (phase.approvals as Array<{ displayName: string; guest?: { domain: string }; userId: string | null }>).map((a) => [a.displayName, a.guest?.domain, a.userId === null]).sort()
    }
    const all = [
      ['Dana Deletes', 'client.test', false],
      ['Erin Ended', 'client.test', false],
      ['Jo Joins', 'client.test', false],
    ]
    expect(await names()).toEqual(all)
    expect((await w.call(P.owner, 'POST', `${org()}/guests/end`, { guestIds: [(await listed(P.lead, s)).items.find((g) => g.userId === ended.userId)!.id] })).body).toEqual({ ended: 1, invitations: 0 })
    expect(await one(ended, doc)).toBe(404)

    // by an invitation as any member, not through this test's own insert
    const asMember = await w.call(P.owner, 'POST', `${org()}/invitations`, { email: joins.email, role: 'editor' })
    expect(asMember.status).toBe(201)
    expect((await w.call(joins, 'POST', '/api/v1/invitations/accept', { token: tokenOf(asMember.body.acceptUrl) })).status).toBe(200)
    expect(await one(joins, doc)).toBe(404)
    expect(((await w.call(joins, 'GET', '/api/v1/me/guest-orgs')).body as GuestOrgs).items).toEqual([])
    const [stay] = (await w.t.admin`select g.end_reason as reason, g.ended_at is not null as ended, (select count(*)::int from org_guest_grants gr where gr.guest_id = g.id and gr.ended_at is null) as open from org_guests g where g.org_id = ${A} and g.user_id = ${joins.userId}`) as unknown[]
    expect(stay).toEqual({ reason: 'member', ended: true, open: 0 })
    // and if an access were left over by whatever way they came in, it would give a member nothing
    await w.t.admin`update org_guests set ended_at = null, end_reason = null where org_id = ${A} and user_id = ${joins.userId}`
    await w.t.admin`update org_guest_grants gr set ended_at = null from org_guests g where g.id = gr.guest_id and g.user_id = ${joins.userId}`
    expect([await mine(joins), await one(joins, doc)]).toEqual([404, 404])
    expect((await w.call(joins, 'GET', '/api/v1/me/guest-orgs')).body).toEqual({ items: [] })
    await w.t.admin`update org_guests set ended_at = now(), end_reason = 'member' where org_id = ${A} and user_id = ${joins.userId}`
    // their comment is still theirs, once they may read the project
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, s.projectId, joins.userId, 'editor'), { userId: P.owner.userId })
    const thread = (await w.call(joins, 'GET', `${org()}/documents/${doc}/comment-threads`)).body.items[0]
    expect((await w.call(joins, 'PATCH', `${org()}/comments/${thread.comments[0].id}`, { body: 'After I joined' })).status).toBe(200)

    // the account goes: at once no guest any more, and after the deletion the name stands alone
    await w.t.admin`update users set deleted_at = now() where id = ${deletes.userId}`
    expect((await w.t.db.withOrg(A, (tx) => tx.sql`select * from guest_stay(${deletes.userId}::uuid)`)).length).toBe(0)
    await w.t.admin`delete from users where id = ${deletes.userId}`
    expect(await names()).toEqual([['Dana Deletes', 'client.test', true], all[1]!, all[2]!])
    // all three still count: with the number at three, the next look at the spec finds the phase ready to finish
    expect((await policy(s, { phases: { requirements: { approverRoles: ['owner', 'admin'], approvers: [], required: 3 } } })).status).toBe(200)
    expect((await approvalsOf(s, P.owner)).phases.find((p: { phase: string }) => p.phase === 'requirements')).toMatchObject({ mayFinish: true })
  })

  test("everywhere an approval, a request or a step's answer names somebody, a guest reads as a guest with their mail domain", async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { role: 'approver' }, { name: 'Nora Named' })
    const mark = { guest: { domain: 'client.test' } }
    const person = { userId: guest.userId, displayName: 'Nora Named', ...mark }
    expect((await policy(s, { ...stepsFor(step('customer', 'Customer', 1, guest)), earlierApprovals: 'withdraw' })).status).toBe(200)
    expect((await approvalsOf(s)).approvers).toEqual([person])
    const asked = await w.call(P.ed, 'POST', `${org()}/specs/${s.id}/phases/requirements/review-requests`, { userIds: [guest.userId] })
    expect({ status: asked.status, of: asked.body.requestedOf }).toEqual({ status: 201, of: [person] })
    expect((await w.call(guest, 'POST', `${org()}/guest/documents/${doc}/send-back`, { reason: kept('Not yet') })).status).toBe(200)
    expect((await approvalsOf(s)).history).toMatchObject({ sendBacks: [{ sentByName: 'Nora Named', ...mark }], reviewRequests: [{ requestedOf: [person] }] })

    // approved, held by a release, and named in the summary a pull request carries: always the name it was signed with
    expect((await approveAs(guest, doc)).status).toBe(200)
    await w.t.admin`update users set display_name = 'Nora Renamed' where id = ${guest.userId}`
    const summary = (await w.t.db.withOrg(A, (tx) => specSummaries(tx, [s.id]))).get(s.id)
    expect(summary?.approvals).toEqual([{ phase: 'requirements', by: ['Nora Named (guest, client.test)'] }])
    const made = await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/releases`, { name: 'With a guest', kind: 'baseline', freeze: true })
    expect(made.status).toBe(201)
    const contents = await w.call(P.lead, 'GET', `${org()}/spec-releases/${made.body.release.id}/contents`)
    expect({ status: contents.status, approvals: contents.body.approvals }).toMatchObject({ status: 200, approvals: [{ specId: s.id, phase: 'requirements', step: 'Customer', name: 'Nora Named', ...mark }] })

    // and when they are a member later, what they did as a guest still says so, and what they do now does not
    expect((await w.call(P.owner, 'POST', `${org()}/guests/end`, { guestIds: [(await listed(P.lead, s)).items.find((g) => g.userId === guest.userId)!.id] })).status).toBe(200)
    expect((await approvalsOf(s)).history).toMatchObject({ approvals: [{ displayName: 'Nora Named', ...mark }], sendBacks: [mark], reviewRequests: [{ requestedOf: [mark] }] })

    // a changed policy names whose approval it no longer counts
    const t = await newSpec()
    const other = await newGuest(t, { role: 'approver' }, { name: 'Olga Other' })
    expect((await policy(t, { ...stepsFor(step('customer', 'Customer', 1, other), step('product', 'Product', 1, P.lead)) })).status).toBe(200)
    expect((await approveAs(other, t.docs.requirements!)).status).toBe(200)
    const changed = await policy(t, stepsFor(step('product', 'Product', 1, P.lead)))
    expect(changed.body.dropped).toEqual([{ approvalId: expect.any(String), phase: 'requirements', userId: other.userId, displayName: 'Olga Other', ...mark, stepName: 'Customer' }])
  })
})

describe('comments, mentions, notifications', () => {
  test('a Commenter writes, answers and corrects their own; resolves only what they began; a Viewer reads', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const [guest, viewer] = [await newGuest(s, { role: 'commenter' }, { name: 'Gina Customer' }), await newGuest(s, { role: 'viewer' })]
    const mineToo = await newThread(guest, doc, kept('From the customer'))
    const theirs = await newThread(P.ed, doc, kept('From the team'))
    expect([mineToo.status, theirs.status]).toEqual([201, 201])
    const seen = await w.call(guest, 'GET', `${org()}/documents/${doc}/comment-threads`)
    expect(seen.body.items).toHaveLength(2)
    expect((await w.call(P.ed, 'GET', `${org()}/documents/${doc}/comment-threads`)).text).toContain('Gina Customer')
    const on = (t: Answer, path: string) => `${org()}/comment-threads/${t.body.id}/${path}`
    expect((await w.call(guest, 'POST', on(theirs, 'comments'), { body: 'An answer' })).status).toBe(201)
    expect((await w.call(guest, 'POST', on(theirs, 'resolve'))).status).toBe(403)
    expect((await w.call(guest, 'POST', on(mineToo, 'resolve'))).status).toBe(200)
    expect((await w.call(guest, 'POST', on(mineToo, 'reopen'))).status).toBe(200)
    const own = mineToo.body.comments[0].id
    expect((await w.call(guest, 'PATCH', `${org()}/comments/${own}`, { body: 'Corrected' })).status).toBe(200)
    expect((await w.call(guest, 'PATCH', `${org()}/comments/${theirs.body.comments[0].id}`, { body: 'Mine now' })).status).toBe(403)
    expect((await w.call(guest, 'DELETE', `${org()}/comments/${theirs.body.comments[0].id}`)).status).toBe(403)

    expect((await w.call(viewer, 'GET', `${org()}/documents/${doc}/comment-threads`)).body.items).toHaveLength(2)
    expect((await newThread(viewer, doc, 'x')).status).toBe(403)
    expect((await w.call(viewer, 'POST', on(theirs, 'comments'), { body: 'x' })).status).toBe(403)
  })

  test('mentioned where they may read, and only there; notified of their documents alone, in the app and by an email that opens their page', async () => {
    const s = await newSpec()
    const [doc, hidden] = [s.docs.requirements!, s.docs.design!]
    const guest = await newGuest(s, { role: 'commenter' })
    await mail()
    const refused = await newThread(P.ed, hidden, mention(guest, 'look'))
    expect({ status: refused.status, code: refused.body.error?.code }).toEqual({ status: 422, code: 'mention_not_member' })
    const text = kept('What about the price')
    const made = await newThread(P.ed, doc, mention(guest, text))
    expect(made.status).toBe(201)
    const inbox = async (who: Person) => (await w.call(who, 'GET', `/api/v1/me/notifications?orgId=${A}&limit=100`)).body.items as Array<{ id: string; type: string; resource: { type: string; id: string } }>
    expect((await inbox(guest)).map((n) => [n.type, n.resource.id])).toEqual([['specs.comment.mentioned', doc]])
    expect((await w.call(guest, 'GET', `/api/v1/me/notifications/unread-count?orgId=${A}`)).body.count).toBe(1)
    const [sent] = (await mail()).filter((m) => m.to === guest.email)
    expect(sent!.text).toContain(`${BASE}/shared/${slugA}/${doc}`)
    // nothing of the organisation's inside: not the project, not the words
    for (const t of [SECRET, text, '/o/', 'specs/GS']) expect({ t, inMail: `${sent!.subject}\n${sent!.text}`.includes(t) }).toEqual({ t, inMail: false })
    // they answer, and the thread's people hear; a member is told of a guest's words like of anybody's
    await w.call(guest, 'POST', `${org()}/comment-threads/${made.body.id}/comments`, { body: 'It is fine' })
    expect((await inbox(P.ed)).map((n) => n.type)).toContain('specs.comment.replied')

    // an email that waits is not sent once the access is over, and what the inbox held is gone from it
    const again = await newThread(P.ed, doc, mention(guest, 'Once more'))
    expect(again.status).toBe(201)
    const [entry] = (await listed(P.lead, s)).items.filter((g) => g.userId === guest.userId)
    expect((await w.call(P.lead, 'DELETE', `${org()}/spec-projects/${s.projectId}/guest-grants/${entry!.grants[0]!.id}`)).status).toBe(204)
    expect((await mail()).filter((m) => m.to === guest.email)).toEqual([])
    expect(await inbox(guest)).toEqual([])
    expect((await w.call(guest, 'GET', '/api/v1/me/notifications/unread-count')).body.count).toBe(0)
    expect((await newThread(P.ed, doc, mention(guest, 'And now'))).status).toBe(422)
  })

  test('whoever writes a comment finds the guests of that document among the people to mention, and those of no other', async () => {
    const s = await newSpec()
    const [doc, hidden] = [s.docs.requirements!, s.docs.design!]
    const one = await newGuest(s, { role: 'viewer' })
    const whole = await newGuest(s, { specId: s.id, role: 'approver' })
    const people = async (who: Person, documentId?: string) => {
      const res = await w.call(who, 'GET', `${org()}/spec-projects/${s.projectId}/members?limit=100${documentId ? `&documentId=${documentId}` : ''}`)
      return { status: res.status, guests: ((res.body.documentGuests ?? []) as Array<{ userId: string; displayName: string | null; domain: string }>).map((g) => g.userId).sort() }
    }
    const both = [one.userId, whole.userId].sort()
    expect(await people(P.ed, doc)).toEqual({ status: 200, guests: both })
    expect(await people(P.ed, hidden)).toEqual({ status: 200, guests: [whole.userId] })
    // not asked about a document, or about one of another project: nobody from outside
    expect(await people(P.ed)).toEqual({ status: 200, guests: [] })
    expect(await people(P.ed, (await newSpec()).docs.requirements!)).toEqual({ status: 200, guests: [] })
    expect((await people(one, doc)).status).toBe(404)
    // each of them can be mentioned, and nobody after their access is over
    for (const who of [one, whole]) expect((await newThread(P.ed, doc, mention(who, 'Please look'))).status).toBe(201)
    const [entry] = (await listed(P.lead, s)).items.filter((g) => g.userId === one.userId)
    expect((await w.call(P.lead, 'DELETE', `${org()}/spec-projects/${s.projectId}/guest-grants/${entry!.grants[0]!.id}`)).status).toBe(204)
    expect(await people(P.ed, doc)).toEqual({ status: 200, guests: [whole.userId] })
  })

  test('asked for a review, they hear of it; their own switch for the organisation turns the email off', async () => {
    const s = await newSpec()
    const guest = await newGuest(s, { role: 'approver' })
    await mail()
    const ask = () => w.call(P.ed, 'POST', `${org()}/specs/${s.id}/phases/requirements/review-requests`, { userIds: [guest.userId] })
    expect((await ask()).status).toBe(201)
    expect((await mail()).filter((m) => m.to === guest.email).map((m) => m.text.includes(`/shared/${slugA}/${s.docs.requirements}`))).toEqual([true])
    const off = await w.call(guest, 'PUT', '/api/v1/me/notification-preferences', { items: [{ orgId: A, type: 'specs.review.requested', channel: 'email', enabled: false }] })
    expect(off.status).toBe(200)
    w.clock.now += DAY
    expect((await ask()).status).toBe(201)
    expect((await mail()).filter((m) => m.to === guest.email)).toEqual([])
    // somebody who is no guest of the organisation keeps no switch for it
    expect((await w.call(P.outsider, 'PUT', '/api/v1/me/notification-preferences', { items: [{ orgId: A, type: 'specs.review.requested', channel: 'email', enabled: false }] })).status).toBe(404)
  })

  test('the invitation email: who, the organisation, the role and the day; not the document, the message or the project; three a day for an address', async () => {
    const s = await newSpec()
    await mail()
    const email = uniqueEmail('mailed', 'client.test')
    const made = await invite(P.lead, s, email, { role: 'approver', message: kept('Between us only') })
    const [sent] = (await mail()).filter((m) => m.to === email)
    expect(sent!.text).toContain(made.body.acceptUrl)
    expect(sent!.text).toContain('Lena Lead')
    expect(sent!.text).toContain(c.orgA.name)
    for (const t of ['Between us only', SECRET, 'Shop ', s.key]) expect({ t, inMail: `${sent!.subject}\n${sent!.text}`.includes(t) }).toEqual({ t, inMail: false })
    const emailed = [made.body.emailed]
    for (let i = 0; i < 3; i++) {
      const resent = await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/guest-invitations/${made.body.guest.id}/resend`)
      expect(resent.status).toBe(200)
      emailed.push(resent.body.emailed)
      await mail()
    }
    expect(emailed).toEqual([true, true, true, false]) // who invites is told to send the fourth link themselves
    const [{ n }] = (await w.t.admin`select count(*)::int as n from email_outbox where to_address = ${email} and status = 'sent'`) as [{ n: number }]
    expect(n).toBe(3)
    // who invited hears that they came
    const who = await w.signIn(email)
    await w.t.admin`update users set display_name = 'Mia Mailed' where id = ${who.userId}`
    const [{ url }] = [{ url: (await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/guest-invitations/${made.body.guest.id}/resend`)).body.acceptUrl as string }]
    expect((await accept(who, tokenOf(url))).status).toBe(200)
    const told = (await w.call(P.lead, 'GET', `/api/v1/me/notifications?orgId=${A}&limit=100`)).body.items.find((x: { type: string; payload: { guestName: string } }) => x.type === 'guest.invitation_accepted' && x.payload.guestName === 'Mia Mailed')
    expect(told.payload).toMatchObject({ domain: 'client.test', projectId: s.projectId })
  })
})

describe('the live connection', () => {
  test('a guest reads along and never writes; what is typed reaches them; a changed role is asked again and does not cut them off', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { role: 'approver' })
    const ticket = await w.call(guest, 'POST', `${org()}/documents/${doc}/collab-ticket`)
    expect(ticket.body).toMatchObject({ access: 'read' })
    // only for the session it was made for: another guest cannot open the document with it
    const other = await newGuest(s, { documentIds: [s.docs.design!] })
    const foreign = connect(other, doc, 'requirements', async () => ticket.body)
    const codes: number[] = []
    const socket = new WebSocket(`${ticket.body.url.replace('ws://localhost:8080', `ws://127.0.0.1:${servers.public.port}`)}?ticket=${(await w.call(guest, 'POST', `${org()}/documents/${doc}/collab-ticket`)).body.ticket}&documentId=${doc}`, { headers: { origin: ORIGIN, cookie: other.cookie } } as unknown as string[])
    socket.onclose = (e) => codes.push(e.code)
    await until(() => codes.length > 0, 'the refusal')
    expect(codes).toEqual([4401])
    expect(foreign.status()).not.toBe('read-only')
    expect(markdownOf(foreign)).not.toContain('Pay by card')
    foreign.destroy()

    const live = await opened(guest, doc)
    const editor = connect(P.ed, doc)
    await until(() => editor.status() === 'synced', 'the editor')
    // what a changed page of a guest would send never reaches the document
    type(live, ' Written by a guest.')
    type(editor, ' Written by the team.')
    await until(() => markdownOf(live).includes('Written by the team.'), 'the edit at the guest')
    const third = await opened(await newGuest(s), doc)
    expect(markdownOf(third)).toContain('Written by the team.')
    expect(markdownOf(third)).not.toContain('Written by a guest.')
    expect(markdownOf(editor)).not.toContain('Written by a guest.')

    const [entry] = (await listed(P.lead, s)).items.filter((g) => g.userId === guest.userId)
    const changed = await w.call(P.lead, 'PATCH', `${org()}/spec-projects/${s.projectId}/guest-grants/${entry!.grants[0]!.id}`, { role: 'viewer' })
    expect(changed.body).toMatchObject({ role: 'viewer' })
    await tick(500)
    expect(live.status()).toBe('read-only')
    expect((await newThread(guest, doc, 'No longer mine to say')).status).toBe(403)
  })

  test('the open page closes within seconds when the access is taken back, and only that one; a new ticket is 404', async () => {
    const s = await newSpec()
    const [first, second] = [await newGuest(s, { documentIds: [s.docs.requirements!, s.docs.design!] }), await newGuest(s)]
    const [a, b, c2] = [await opened(first, s.docs.requirements!), await opened(second, s.docs.requirements!), connect(first, s.docs.design!, 'design')]
    await until(() => c2.status() === 'read-only', 'the second document')
    const grants = (await listed(P.lead, s)).items.find((g) => g.userId === first.userId)!.grants
    const one = grants.find((g) => g.document?.id === s.docs.requirements)!
    expect((await w.call(P.lead, 'DELETE', `${org()}/spec-projects/${s.projectId}/guest-grants/${one.id}`)).status).toBe(204)
    expect(await closed(a)).toBeLessThan(5000)
    await tick(300)
    expect([b.status(), c2.status()]).toEqual(['read-only', 'read-only'])
    expect((await w.call(first, 'POST', `${org()}/documents/${s.docs.requirements}/collab-ticket`)).status).toBe(404)
    // twice is 404: it is over already
    expect((await w.call(P.lead, 'DELETE', `${org()}/spec-projects/${s.projectId}/guest-grants/${one.id}`)).status).toBe(404)
  })

  test('and when the stay is ended, a mail domain, guests are turned off, the document goes, or the person signs out', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const end = async (o: { domain?: string }, act: (who: Person) => Promise<unknown>) => {
      const who = await newGuest(s, {}, o)
      const p = await opened(who, doc)
      await act(who)
      return closed(p)
    }
    const took = [
      await end({}, async (who) => w.call(P.owner, 'POST', `${org()}/guests/end`, { guestIds: [(await listed(P.lead, s)).items.find((g) => g.userId === who.userId)!.id] })),
      await end({ domain: 'closing.test' }, () => w.call(P.owner, 'POST', `${org()}/guests/end`, { domain: 'closing.test' })),
      await end({}, () => settings({ enabled: false }).then(async (r) => expect(r.status).toBe(200))),
    ]
    expect((await settings({})).status).toBe(200)
    took.push(await end({ domain: 'left-out.test' }, () => settings({ allowedDomains: ['client.test'] })))
    expect((await settings({})).status).toBe(200)
    took.push(await end({}, () => w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, s.id), { userId: P.owner.userId })))
    for (const ms of took) expect(ms).toBeLessThan(5000)
  })
})

describe("the organisation's rules", () => {
  test('turned off: nobody is invited, every access is over at once, the list stays; turned on again it counts again', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { role: 'approver' })
    const waiting = await w.signIn(uniqueEmail('waiting', 'client.test'))
    const invited = await invite(P.lead, s, waiting.email)
    expect(GuestSettings.parse((await w.call(P.owner, 'GET', `${org()}/guest-settings`)).body)).toEqual({ enabled: true, allowedDomains: [], allowWithSso: false, ssoEnforced: false, reviewMonths: 3, agent: false, agentAnswers: 100 })
    expect((await settings({ enabled: false }, P.lead)).status).toBe(403)
    expect(GuestSettings.parse((await settings({ enabled: false }, P.orgAdmin)).body)).toMatchObject({ enabled: false })
    expect((await audits('guest.settings_changed')).at(-1)).toMatchObject({ actor: P.orgAdmin.userId, details: { enabled: false, domains: 0, allow_with_sso: false, review_months: 3, agent: false, agent_answers: 100 } })

    expect([await mine(guest), await one(guest, doc)]).toEqual([404, 404])
    expect((await w.call(guest, 'GET', '/api/v1/me/guest-orgs')).body).toEqual({ items: [] })
    expect((await w.call(guest, 'GET', `${org()}/documents/${doc}/comment-threads`)).status).toBe(404)
    expect((await approveAs(guest, doc, { revision: 1 })).status).toBe(404)
    expect(errorOf(await invite(P.lead, s, uniqueEmail('off', 'client.test')))).toEqual({ status: 403, code: 'guest_not_allowed', reason: 'off' })
    expect(errorOf(await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/guest-invitations/${invited.body.guest.id}/resend`))).toEqual({ status: 403, code: 'guest_not_allowed', reason: 'off' })
    expect(errorOf(await accept(waiting, tokenOf(invited.body.acceptUrl)))).toEqual({ status: 403, code: 'guest_not_allowed', reason: 'off' })
    const kept = await listed(P.lead, s)
    expect(kept).toMatchObject({ blocked: 'off' })
    expect(kept.items.map((g) => g.state).sort()).toEqual(['active', 'invited'])

    expect((await settings({ enabled: true })).status).toBe(200)
    expect(await one(guest, doc)).toMatchObject({ role: 'approver', approval: 'turn' })
    expect((await accept(waiting, tokenOf(invited.body.acceptUrl))).status).toBe(200)
  })

  test('two admins at once: the second one is told, with the rules as they are, and nothing is lost (#1148)', async () => {
    const read = GuestSettings.parse((await w.call(P.owner, 'GET', `${org()}/guest-settings`)).body)
    const { ssoEnforced: _, ...expected } = read
    const first = await settings({ ...expected, allowedDomains: ['client.test', 'audit.test'], expected })
    expect(first.status).toBe(200)
    const { ssoEnforced: __, ...current } = GuestSettings.parse(first.body)
    const late = await settings({ ...expected, allowedDomains: ['client.test', 'law.test'], expected }, P.orgAdmin)
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current } } } })
    // the order of the domains says nothing
    const again = await settings({ ...current, allowedDomains: [...current.allowedDomains, 'law.test'], expected: { ...current, allowedDomains: [...current.allowedDomains].reverse() } }, P.orgAdmin)
    expect(GuestSettings.parse(again.body).allowedDomains).toEqual(['audit.test', 'client.test', 'law.test'])
    // a program that says nothing about what it read replaces them, as before
    expect((await settings({ ...expected })).status).toBe(200)
  })

  test('only guests of the listed mail domains, for new ones and for those who are here; what is no domain is 400', async () => {
    const s = await newSpec()
    const [stays, goes] = [await newGuest(s, {}, { domain: 'partner.test' }), await newGuest(s, {}, { domain: 'client.test' })]
    expect((await settings({ allowedDomains: ['Partner.test', 'agency.test'] })).body).toMatchObject({ allowedDomains: ['agency.test', 'partner.test'] })
    expect((await mine(stays) as GuestDocuments).items).toHaveLength(1)
    expect(await mine(goes)).toBe(404)
    const refused = await invite(P.lead, s, uniqueEmail('x', 'client.test'))
    expect(errorOf(refused)).toEqual({ status: 403, code: 'guest_not_allowed', reason: 'domain' })
    expect(refused.body.error.details.domains).toEqual(['agency.test', 'partner.test'])
    // a subdomain, or a name that only ends the same, is another domain
    for (const domain of ['mail.partner.test', 'notpartner.test']) expect((await invite(P.lead, s, uniqueEmail('x', domain))).status).toBe(403)
    expect((await invite(P.lead, s, uniqueEmail('x', 'agency.test'))).status).toBe(201)
    expect((await listed(P.lead, s)).allowedDomains).toEqual(['agency.test', 'partner.test'])
    for (const bad of [['partner'], ['@partner.test'], ['a b.test'], ['partner.test', 'PARTNER.test'], ['*.partner.test'], Array.from({ length: GUEST_LIMITS.domains + 1 }, (_, i) => `d${i}.test`)])
      expect({ bad, status: (await settings({ allowedDomains: bad })).status }).toEqual({ bad, status: 400 })
  })

  test('beside an enforced sign-in of the organisation guests need its word; without it nobody comes in', async () => {
    const s = await newSpec()
    const guest = await newGuest(s)
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into org_identity_providers (id, org_id, kind, display_name, state, enforced, oidc_issuer, oidc_client_id, oidc_client_secret_enc, created_by, created_at)
      values (${id}, ${A}, 'oidc', 'Acme sign-in', 'active', true, 'https://idp.a.test', 'client-a', ${crypto.getRandomValues(new Uint8Array(64))}, ${P.owner.userId}, ${new Date(w.clock.now)})`
    try {
      expect(await mine(guest)).toBe(404)
      // the organisation's own people sign in through the provider now: these ask as the service does for them
      const asked = await w.t.db.withOrg(A, async (tx) => ({ settings: await readGuestSettings(tx), block: await guestBlockOf(tx, await readGuestSettings(tx)) }))
      expect(asked).toMatchObject({ settings: { ssoEnforced: true, allowWithSso: false }, block: 'sso' })
      await expect(w.t.db.withOrg(A, (tx) => requireGuestAllowed(tx, 'x@client.test'))).rejects.toMatchObject({ code: 'guest_not_allowed', details: { reason: 'sso' } })
      await w.t.admin`insert into org_guest_settings (org_id, enabled, allowed_domains, allow_with_sso, updated_at) values (${A}, true, '{}', true, now())`
      // guests sign in with their own account and are not asked for the organisation's provider
      expect((await mine(guest) as GuestDocuments).items).toHaveLength(1)
      await w.t.db.withOrg(A, (tx) => requireGuestAllowed(tx, 'x@client.test'))
    } finally {
      await w.t.admin`delete from org_identity_providers where id = ${id}`
    }
  })

  test('a personal space has no guests', async () => {
    const who = await w.signIn(uniqueEmail('alone', 'client.test'))
    const made = await w.call(who, 'POST', '/api/v1/me/personal-space')
    expect({ status: made.status, personal: made.body.org.personal }).toEqual({ status: 200, personal: true })
    const s = await newSpec(made.body.org.id, who)
    expect(errorOf(await invite(who, s, uniqueEmail('x', 'client.test'), {}, made.body.org.id))).toEqual({ status: 403, code: 'guest_not_allowed', reason: 'personal_space' })
  })

  test('the switch specs.guests off: nobody is invited or let in, no link opens; lists, taking access back and settings go on', async () => {
    const s = await newSpec()
    const doc = s.docs.requirements!
    const guest = await newGuest(s, { role: 'approver' })
    const waiting = await w.signIn(uniqueEmail('switch', 'client.test'))
    const token = tokenOf((await invite(P.lead, s, waiting.email)).body.acceptUrl)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.guests', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags, authorizer: dbAuthorizer(w.t.db, { grants: w.workspaces.grants, guestsOn: (orgId, userId) => flags.isEnabled('specs.guests', { orgId, userId }) }) } })
    try {
      const say = async (who: Person, method: string, path: string, body?: unknown) => {
        const res = await off.call(who, method, path, body)
        return [res.status, res.body.error?.code ?? null]
      }
      expect(await say(P.lead, 'POST', guestsOf(s), { email: 'x@client.test', role: 'viewer', specId: s.id })).toEqual([403, 'feature_disabled'])
      expect(await say(guest, 'GET', `${org()}/guest/documents`)).toEqual([404, 'not_found'])
      expect(await say(guest, 'GET', `${org()}/documents/${doc}/comment-threads`)).toEqual([404, 'not_found'])
      expect(await say(guest, 'POST', `${org()}/documents/${doc}/collab-ticket`)).toEqual([404, 'not_found'])
      expect((await say(waiting, 'POST', '/api/v1/guest-invitations/accept', { token }))[0]).toBeGreaterThanOrEqual(400)
      expect((await off.call(guest, 'GET', '/api/v1/me/guest-orgs')).body).toEqual({ items: [] })
      const list = await off.call(P.lead, 'GET', guestsOf(s))
      expect(list.body.items).toHaveLength(2)
      expect((await off.call(P.owner, 'GET', `${org()}/guests`)).status).toBe(200)
      expect((await off.call(P.owner, 'GET', `${org()}/guest-settings`)).status).toBe(200)
      const grant = (list.body as ProjectGuests).items.find((g) => g.userId === guest.userId)!.grants[0]!
      expect((await off.call(P.lead, 'DELETE', `${org()}/spec-projects/${s.projectId}/guest-grants/${grant.id}`)).status).toBe(204)
    } finally {
      flags.stop()
    }
  })
})

describe('more than one organisation, and what ends', () => {
  test('a guest of two organisations sees each apart; a member of one can be a guest of the other', async () => {
    const [a, b] = [await newSpec(), await newSpec(B, P.outsider)]
    const guest = await newGuest(a, { specId: a.id, role: 'commenter' })
    await newGuest(b, { documentIds: [b.docs.requirements!], role: 'viewer' }, { orgId: B, by: P.outsider, person: guest })
    expect(((await w.call(guest, 'GET', '/api/v1/me/guest-orgs')).body as GuestOrgs).items.map((o) => o.orgId).sort()).toEqual([A, B].sort())
    const [inA, inB] = [(await mine(guest)) as GuestDocuments, (await mine(guest, B)) as GuestDocuments]
    expect(inA.items.map((d) => d.documentId).sort()).toEqual(Object.values(a.docs).sort())
    expect(inB.items.map((d) => d.documentId)).toEqual([b.docs.requirements!])
    expect(inB.org.id).toBe(B)
    // the document of one, asked for in the other
    for (const [orgId, documentId] of [[A, b.docs.requirements!], [B, a.docs.requirements!]] as const) {
      expect(await one(guest, documentId, orgId)).toBe(404)
      expect((await w.call(guest, 'GET', `${org(orgId)}/documents/${documentId}/comment-threads`)).status).toBe(404)
      expect((await w.call(guest, 'POST', `${org(orgId)}/documents/${documentId}/collab-ticket`)).status).toBe(404)
    }
    // ended in one, they stay in the other
    const [entry] = (await listed(P.lead, a)).items
    expect((await w.call(P.owner, 'POST', `${org()}/guests/end`, { guestIds: [entry!.id] })).body).toEqual({ ended: 1, invitations: 0 })
    expect([await mine(guest), ((await mine(guest, B)) as GuestDocuments).items.length]).toEqual([404, 1])

    const c2 = await newSpec()
    await newGuest(c2, {}, { person: c.members.B.editor })
    expect((await one(c.members.B.editor, c2.docs.requirements!)) as GuestDocumentDetail).toMatchObject({ role: 'viewer' })
    expect((await w.call(c.members.B.editor, 'GET', `${org()}/members`)).status).toBe(404)
    // a browser session only: their API token is a member's key to their own organisation, never a guest's
    expect((await w.deps.authorizer.inOrg({ kind: 'api_token', orgId: A, userId: c.members.B.editor.userId, tokenId: Bun.randomUUIDv7(), scopes: ['specs:read'] } as never, 'org.read', { orgId: A }, async () => 1, { guests: 'read' })).allowed).toBe(false)
  })

  test("a guest reaches no workspace, whose WebSocket the walk through the API cannot call", async () => {
    const s = await newSpec()
    const guest = await newGuest(s, { specId: s.id, role: 'approver' })
    const workspaceId = Bun.randomUUIDv7()
    const asked = await w.deps.authorizer.inOrg({ kind: 'user', userId: guest.userId, sessionId: 'x' } as never, 'workspace.connect', { orgId: A, resource: { type: 'workspace', id: workspaceId, orgId: A } }, async () => 'connected')
    expect(asked).toMatchObject({ allowed: false, decision: { allow: false, status: 404 } })
    // the same call is the gateway's: it never says that guests are let in
    const gateway = await Bun.file(new URL('../../modules/gateway/index.ts', import.meta.url)).text()
    expect(gateway).toContain("'workspace.connect',")
    expect(gateway).not.toContain('guests:')
  })

  test('nobody becomes an Approver of pages that nobody approves: refused with the reason, and nothing is sent or given', async () => {
    const s = await newSpec()
    const product = (await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/documents`, { kind: 'product', name: 'summary', title: 'One-page summary' })).body.id as string
    const contract = (await w.call(P.ed, 'POST', `${org()}/specs/${s.id}/contracts`, { name: 'shop-api.yaml' })).body.id as string
    const email = uniqueEmail('mara', 'client.test')
    await mail()
    for (const documentIds of [[product], [contract], [product, contract]]) {
      const refused = await invite(P.lead, s, email, { documentIds, role: 'approver' })
      expect({ status: refused.status, code: refused.body.error?.code, at: refused.body.error?.details?.map((d: { path: string }) => d.path) }).toEqual({ status: 400, code: 'validation_failed', at: ['body.role'] })
    }
    expect((await listed(P.lead, s)).items).toEqual([])
    expect((await mail()).filter((m) => m.to === email)).toEqual([])

    // with a phase among them the pages come along; alone they are given to comment on
    expect((await invite(P.lead, s, email, { documentIds: [contract, s.docs.design!], role: 'approver' })).status).toBe(201)
    const other = uniqueEmail('mara', 'client.test')
    const made = await invite(P.lead, s, other, { documentIds: [product], role: 'commenter' })
    expect(made.status).toBe(201)
    expect((await mail()).find((m) => m.to === other)!.text).not.toMatch(/approv/i)

    const change = (id: string, body: unknown) => w.call(P.lead, 'PATCH', `${org()}/spec-projects/${s.projectId}/guest-grants/${id}`, body)
    const id = made.body.guest.grants[0].id as string
    expect((await change(id, { role: 'approver' })).status).toBe(400)
    expect((await change(id, { role: 'viewer' })).body).toMatchObject({ role: 'viewer' })
    // an access from before this rule keeps its role, and its day can still be changed
    await w.t.admin`update org_guest_grants set role = 'approver' where id = ${id}`
    expect((await change(id, { endsOn: dayFrom(7) })).body).toMatchObject({ role: 'approver', endsOn: dayFrom(7) })
    expect((await change(id, { role: 'approver', endsOn: dayFrom(8) })).body).toMatchObject({ role: 'approver', endsOn: dayFrom(8) })
  })

  test('changing what somebody was given: the role and the day, before and after they accept; an invitation whose day is over is not sent again', async () => {
    const s = await newSpec()
    const grantOf = async (email: string) => (await listed(P.lead, s)).items.find((g) => g.email === email)!
    const change = (id: string, body: unknown, who = P.lead) => w.call(who, 'PATCH', `${org()}/spec-projects/${s.projectId}/guest-grants/${id}`, body)
    const who = await w.signIn(uniqueEmail('later', 'client.test'))
    const made = await invite(P.lead, s, who.email, { endsOn: dayFrom(5) })
    const id = made.body.guest.grants[0].id as string
    expect((await change(id, { role: 'commenter', endsOn: dayFrom(40) })).body).toMatchObject({ id, role: 'commenter', endsOn: dayFrom(40), over: false })
    expect((await accept(who, tokenOf(made.body.acceptUrl))).status).toBe(200)
    expect((await grantOf(who.email)).grants).toMatchObject([{ id, role: 'commenter', endsOn: dayFrom(40) }])
    expect((await change(id, { role: 'approver' })).body).toMatchObject({ role: 'approver', endsOn: dayFrom(40) })
    expect(await one(who, s.docs.requirements!)).toMatchObject({ role: 'approver', endsOn: dayFrom(40) })
    expect((await audits('specs.guest.access_changed')).at(-1)!.details).toMatchObject({ project_id: s.projectId, grant_id: id, from: 'commenter', to: 'approver', ends_on: dayFrom(40) })
    // the same again writes nothing
    const before = (await audits('specs.guest.access_changed')).length
    expect((await change(id, { role: 'approver' })).status).toBe(200)
    expect((await audits('specs.guest.access_changed')).length).toBe(before)
    for (const [body, status] of [[{}, 400], [{ role: 'editor' }, 400], [{ endsOn: dayFrom(-1) }, 400], [{ endsOn: dayFrom(GUEST_LIMITS.maxDays + 2) }, 400], [{ endsOn: 'soon' }, 400]] as const) expect({ body, status: (await change(id, body)).status }).toEqual({ body, status })
    expect((await change(id, { role: 'viewer' }, P.ed)).status).toBe(403)
    // of another project of the same organisation: not there
    const other = await newSpec()
    expect((await w.call(P.lead, 'PATCH', `${org()}/spec-projects/${other.projectId}/guest-grants/${id}`, { role: 'viewer' })).status).toBe(404)
    expect((await w.call(P.lead, 'DELETE', `${org()}/spec-projects/${other.projectId}/guest-grants/${id}`)).status).toBe(404)

    const short = await invite(P.lead, s, uniqueEmail('short', 'client.test'), { endsOn: dayFrom(0) })
    const at = w.clock.now
    try {
      w.clock.now += DAY
      const again = await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/guest-invitations/${short.body.guest.id}/resend`)
      expect(errorOf(again)).toEqual({ status: 409, code: 'conflict', reason: 'access_over' })
    } finally {
      w.clock.now = at
    }
    // taking back all that an invitation gives withdraws it
    expect((await w.call(P.lead, 'DELETE', `${org()}/spec-projects/${s.projectId}/guest-grants/${short.body.guest.grants[0].id}`)).status).toBe(204)
    expect((await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/guest-invitations/${short.body.guest.id}/resend`)).status).toBe(404)
  })

  test('the last day: until its end the access holds, then it gives nothing at once and the open page closes; the stay ends with its last access', async () => {
    const s = await newSpec()
    const [d1, d2] = [s.docs.requirements!, s.docs.design!]
    const guest = await newGuest(s, { documentIds: [d1], endsOn: dayFrom(0) })
    const longer = await newGuest(s, { documentIds: [d1], endsOn: dayFrom(0) })
    expect((await invite(P.lead, s, longer.email, { documentIds: [d2], endsOn: dayFrom(9) })).body.result).toBe('added')
    const [p1, p2] = [await opened(guest, d1), await opened(longer, d1)]
    const env = guestExpiryEnv(w.deps)
    expect(await expireGuests(env)).toEqual({ ended: 0, failed: 0 })
    expect([(await one(guest, d1)) !== 404, (await one(longer, d1)) !== 404]).toEqual([true, true])
    // the last day is over by both clocks: this service's and the database's
    await w.t.admin`update org_guest_grants set ends_at = ${new Date(Math.min(w.clock.now, Date.now()) - 60_000)} where document_id = ${d1} and ended_at is null`
    expect(await one(guest, d1)).toBe(404)
    expect((await expireGuests({ ...env, now: () => w.clock.now + 60_000 })).ended).toBe(2)
    expect([await closed(p1), await closed(p2)].every((ms) => ms < 5000)).toBe(true)
    const rows = (await w.call(P.owner, 'GET', `${org()}/guests?state=ended&limit=100`)).body as GuestsList
    expect(rows.items.find((g) => g.userId === guest.userId)).toMatchObject({ state: 'ended', end: 'expired', grants: [{ document: { id: d1 }, over: true }] })
    expect((await listed(P.lead, s)).items.map((g) => [g.userId, g.state, g.grants.map((x) => x.document?.id)])).toEqual([[longer.userId, 'active', [d2]]])
    const [event] = (await audits('specs.guest.access_ended')).filter((e) => e.details.reason === 'expired' && e.details.project_id === s.projectId)
    expect(event).toMatchObject({ actor_type: 'system' })
    // again: nothing is left to end
    expect((await expireGuests({ ...env, now: () => w.clock.now + 120_000 })).ended).toBe(0)
  })

  test('tidying up: invitations 7 days after their link stopped working, and the notes of who read what; guests and what they were given stay', async () => {
    const s = await newSpec()
    const guest = await newGuest(s)
    expect(await one(guest, s.docs.requirements!)).not.toBe(404)
    const open = await invite(P.lead, s, uniqueEmail('old', 'client.test'))
    const count = async () => (await w.t.admin`
      select (select count(*)::int from guest_invitations where project_id = ${s.projectId}) as invitations, (select count(*)::int from org_guest_grants where project_id = ${s.projectId}) as grants,
        (select count(*)::int from org_guest_reads r where r.document_id = ${s.docs.requirements}) as reads`) as Array<{ invitations: number; grants: number; reads: number }>
    expect(await count()).toEqual([{ invitations: 2, grants: 2, reads: 1 }])
    const env = guestExpiryEnv(w.deps)
    await cleanupGuests({ ...env, now: () => w.clock.now + 13 * DAY })
    expect(await count()).toEqual([{ invitations: 2, grants: 2, reads: 0 }])
    await cleanupGuests({ ...env, now: () => w.clock.now + 14 * DAY + 60_000 })
    expect(await count()).toEqual([{ invitations: 0, grants: 1, reads: 0 }])
    expect((await w.call(P.lead, 'POST', `${org()}/spec-projects/${s.projectId}/guest-invitations/${open.body.guest.id}/resend`)).status).toBe(404)
    expect(await one(guest, s.docs.requirements!)).not.toBe(404)
  })
})

describe("the Admins' overview", () => {
  test('every guest of the organisation with what they may see, page by page, by mail domain; ended together with their open invitations', async () => {
    const [s, other] = [await newSpec(), await newSpec()]
    const domain = `overview-${Date.now().toString(36)}.test`
    const people = [await newGuest(s, { specId: s.id, role: 'approver' }, { domain, name: 'One' }), await newGuest(other, {}, { domain, name: 'Two' }), await newGuest(s, {}, { domain, name: 'Three' })]
    // one of them in two projects: one row, two accesses
    await newGuest(other, { documentIds: [other.docs.tasks!] }, { person: people[0]!, domain })
    const open = await invite(P.lead, s, uniqueEmail('open', domain))
    const page = async (query: string) => GuestsList.parse((await w.call(P.owner, 'GET', `${org()}/guests?domain=${domain}${query}`)).body)
    const all = await page('&limit=100')
    expect(all.items.map((g) => [g.name, g.state, g.grants.length])).toEqual([[null, 'invited', 1], ['Three', 'active', 1], ['Two', 'active', 1], ['One', 'active', 2]])
    expect(all.domains.find((d) => d.domain === domain)).toEqual({ domain, guests: 4 })
    // a domain with nothing but an open invitation can be chosen, and ended, too
    const invitedOnly = `invited-${Date.now().toString(36)}.test`
    await invite(P.lead, other, uniqueEmail('only', invitedOnly))
    expect((await page('')).domains.find((d) => d.domain === invitedOnly)).toEqual({ domain: invitedOnly, guests: 1 })
    expect(all.items[3]!.grants.map((g) => g.projectId).sort()).toEqual([s.projectId, other.projectId].sort())
    const seen: string[] = []
    let cursor: string | null = ''
    for (let i = 0; i < 9 && cursor !== null; i++) {
      const next: GuestsList = await page(`&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      seen.push(...next.items.map((g) => g.id))
      cursor = next.nextCursor
    }
    expect(seen).toEqual(all.items.map((g) => g.id))
    // the project's own list says what they may see in that project alone
    expect((await listed(P.lead, s)).items.find((g) => g.name === 'One')!.grants).toHaveLength(1)
    expect((await listed(P.lead, s, `?documentId=${s.docs.tasks}`)).items.map((g) => g.name)).toEqual(['One'])
    expect((await listed(P.lead, s, `?specId=${s.id}`)).items.map((g) => g.name)).toEqual([null, 'Three', 'One'])

    // ids of nobody here, or of the other organisation's guests, end nothing
    const b = await newSpec(B, P.outsider)
    const theirs = await newGuest(b, {}, { orgId: B, by: P.outsider })
    const [foreign] = (await w.t.admin`select id::text as id from org_guests where org_id = ${B} and user_id = ${theirs.userId}`) as [{ id: string }]
    expect((await w.call(P.owner, 'POST', `${org()}/guests/end`, { guestIds: [foreign.id, crypto.randomUUID()] })).body).toEqual({ ended: 0, invitations: 0 })
    expect(((await mine(theirs, B)) as GuestDocuments).items).toHaveLength(1)
    for (const bad of [{}, { guestIds: [] }, { guestIds: ['x'] }, { domain: 'client.test', guestIds: [foreign.id] }]) expect({ bad, status: (await w.call(P.owner, 'POST', `${org()}/guests/end`, bad)).status }).toEqual({ bad, status: 400 })

    expect((await w.call(P.owner, 'POST', `${org()}/guests/end`, { domain })).body).toEqual({ ended: 3, invitations: 1 })
    expect(await Promise.all(people.map((who) => mine(who)))).toEqual([404, 404, 404])
    expect((await page('&limit=100')).items).toEqual([])
    const over = await page('&state=ended&limit=100')
    expect(over.items.map((g) => [g.name, g.end, g.grants.length])).toEqual([['Three', 'ended', 1], ['Two', 'ended', 1], ['One', 'ended', 2]])
    expect((await audits('guest.invitation_withdrawn')).at(-1)!.target_id).toBe(open.body.guest.id)
    expect((await audits('guest.ended')).filter((e) => over.items.some((g) => g.id === e.target_id)).map((e) => [e.actor, e.details.reason])).toEqual(Array(3).fill([P.owner.userId, 'ended']))
    // invited again they are guests again, in a stay of its own
    await newGuest(s, {}, { person: people[1]!, domain })
    expect((await page('&limit=100')).items).toHaveLength(1)
    expect((await page('&state=ended&limit=100')).items).toHaveLength(3)
  })
})
