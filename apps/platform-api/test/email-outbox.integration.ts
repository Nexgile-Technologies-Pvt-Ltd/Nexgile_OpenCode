/**
 * The email outbox against PostgreSQL (PLT-12 M2): the `email.send` job with the `memory` provider (sent, retries
 * with backoff, failed, a bounce that suppresses the address), the checks at send time (a member removed, email
 * turned off, access to the workspace lost, an unverified address, an invitation revoked or resent), the limits
 * (3 invitations an address a day, 20 emails a person an hour into the next digest, the organisation's hourly limit,
 * PLATFORM_EMAIL_MAX_PER_MINUTE), digests (25 thread.finished in 10 minutes: one email), a worker that dies after the
 * provider accepted a message, retention (90 and 30 days, the 7-day data wipe), and the load case (10,000 emails for
 * 1,000 people in 10 organisations, time printed).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { dbAuthorizer, ResourceGrantRegistry, type Authorizer } from '../src/authz/authorize.ts'
import { workspaceGrantResolver } from '../src/modules/runners/access.ts'
import { insertWorkspace } from '../src/modules/runners/store.ts'
import { EmailPermanentError, EmailTransientError } from '../src/notifications/email/provider.ts'
import { MemoryEmailProvider } from '../src/notifications/email/providers/memory.ts'
import { createSmtpProvider } from '../src/notifications/email/providers/smtp.ts'
import { startFakeSmtp } from '../src/notifications/email/__tests__/fake-smtp.ts'
import { createEmailSender, EMAIL_LIMITS, type EmailSenderOptions, retryDelayMs } from '../src/notifications/email/sender.ts'
import { addressHash } from '../src/notifications/email/suppressions.ts'
import { runNotificationRetention } from '../src/notifications/jobs.ts'
import { createNotificationMetrics } from '../src/notifications/metrics.ts'
import { createNotifier, type Notifier } from '../src/notifications/notify.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let notifier: Notifier
let authorizer: Authorizer
const provider = new MemoryEmailProvider()
const capture = createCapturingLogger({ level: 'debug' })
const metrics = createNotificationMetrics(new MetricsRegistry())
const FROM = 'Nexgile <no-reply@nexgile.example>'
// The local stack's Mailpit (bun run cloud:up; SMTP 1025, API 8025). Its case is skipped with a reason when it does not answer.
const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025'
const mailpitUp = await fetch(`${MAILPIT}/readyz`, { signal: AbortSignal.timeout(1000) }).then(
  (r) => r.ok,
  () => false,
)
if (!mailpitUp) console.info(`[email-outbox] Mailpit check skipped: nothing answers at ${MAILPIT} (bun run cloud:up starts it)`)

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'outbox')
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
const minutes = (n: number) => {
  w.clock.now += n * 60_000
}

function sender(o: Partial<EmailSenderOptions> = {}) {
  return createEmailSender({
    db: w.t.db,
    provider,
    authorizer,
    decryptForOrg: (tx, c, v) => w.deps.keys.decryptForOrg(tx, c, v),
    auditSink: w.deps.auditSink,
    log: capture.logger,
    metrics,
    from: FROM,
    replyTo: null,
    publicUrl: w.config.publicUrl,
    maxPerMinute: 600,
    now,
    ...o,
  })
}
const run = (o: Partial<EmailSenderOptions> = {}) => sender(o).run()

let n = 0
async function workspace(owner: Person, others: Array<{ who: Person; role: 'editor' | 'viewer' }> = []): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.db.withOrg(A(), async (tx) => {
    await insertWorkspace(tx, {
      id,
      name: `outbox-${++n}`,
      ownerUserId: owner.userId,
      kind: 'interactive',
      specProjectId: null,
      resourceClass: 'small',
      idleStopMinutes: 30,
      timeZone: 'UTC',
      provider: 'fake',
      repositoryIds: [],
      ownerAccess: true,
      desiredReason: 'created',
      at: now(),
    })
    for (const o of others) await tx.sql`insert into workspace_access (workspace_id, org_id, user_id, role, added_by) values (${id}, ${A()}, ${o.who.userId}, ${o.role}, ${owner.userId})`
  })
  return id
}

/** A thread notification of the workspace to everyone with access (as PLT-15's runner events send it). */
async function thread(ws: string, type: 'thread.needs_you' | 'thread.finished' | 'thread.failed', title = 'Fix the login page', dedupe = Bun.randomUUIDv7()) {
  return w.t.db.withOrg(A(), (tx) =>
    notifier.notify(tx, { type, orgId: A(), recipients: { resource: { type: 'workspace', id: ws, orgId: A() } }, payload: { workspaceId: ws, projectSlug: 'web-app', threadId: 't-1', title }, dedupeKey: dedupe }),
  )
}

const outbox = async () =>
  (await w.t.admin`select id, user_id, to_address::text as to_address, template, status, attempts, last_error, data, data_encrypted, digest, sent_with, send_after, sent_at, provider_message_id from email_outbox order by created_at, id`) as Array<
    Record<string, any>
  >

async function emailOn(who: Person, type: string) {
  await w.t.admin`insert into notification_preferences (user_id, org_id, type, channel, enabled) values (${who.userId}, null, ${type}, 'email', true)`
}

describe('sending', () => {
  test('a due email is sent once: the message is rendered at send time, the row ends sent with its data cleared; the log has no address', async () => {
    const m = ctx.members.A
    const ws = await workspace(m.owner)
    await thread(ws, 'thread.needs_you', '<img src=x onerror=alert(1)>')
    const summary = await run()
    expect(summary).toMatchObject({ claimed: 1, sent: 1, retried: 0, failed: 0 })
    expect(provider.messages).toHaveLength(1)
    const msg = provider.messages[0]!
    expect(msg.to).toBe(m.owner.email.toLowerCase())
    expect(msg.from).toBe(FROM)
    expect(msg.subject).toBe('The agent needs you: <img src=x onerror=alert(1)>')
    expect(msg.html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(msg.html).not.toContain('<img')
    expect(msg.html).toContain(`${w.config.publicUrl}/o/${ctx.orgA.slug}/agents/w/${ws}?route=projects%2Fproject%2Fweb-app`)
    expect(msg.headers).toEqual({ 'X-Nexgile-Notification': 'thread.needs_you', 'X-Nexgile-Organisation': ctx.orgA.slug })
    const [row] = await outbox()
    expect(row).toMatchObject({ status: 'sent', attempts: 1, data: null, data_encrypted: null, provider_message_id: 'memory:1', last_error: null })
    expect(msg.idempotencyKey).toBe(row!.id)
    expect((row!.sent_at as Date).getTime()).toBe(w.clock.now)
    const lines = capture.entries().filter((e) => e.event === 'email_send' && e.outbox_id === row!.id)
    expect(lines).toEqual([expect.objectContaining({ template: 'thread.needs_you', provider: 'memory', result: 'sent', attempt: 1 })])
    expect(JSON.stringify(capture.entries())).not.toContain(m.owner.email.toLowerCase())
    // nothing more to send
    expect((await run()).claimed).toBe(0)
  })

  test('EmailTransientError twice, then success: one email after 3 attempts, waiting 20 s and 40 s (PLT-02 backoff)', async () => {
    const ws = await workspace(ctx.members.A.owner)
    await thread(ws, 'thread.failed')
    provider.failWith(() => new EmailTransientError('421 try later'), 2)
    expect((await run()).retried).toBe(1)
    let [row] = await outbox()
    expect(row).toMatchObject({ status: 'pending', attempts: 1, last_error: 'EmailTransientError: 421 try later' })
    expect((row!.send_after as Date).getTime() - w.clock.now).toBe(20_000)
    expect((await run()).claimed).toBe(0) // not due yet
    minutes(1 / 3)
    expect((await run()).retried).toBe(1)
    ;[row] = await outbox()
    expect((row!.send_after as Date).getTime() - w.clock.now).toBe(40_000)
    minutes(1)
    expect((await run()).sent).toBe(1)
    ;[row] = await outbox()
    expect(row).toMatchObject({ status: 'sent', attempts: 3 })
    expect(provider.messages).toHaveLength(1)
    expect(provider.attempts).toBe(3)
  })

  test('a mail server that is away for a night loses nothing; after a day of tries the email ends failed. A permanent rejection fails at once without suppressing', async () => {
    const ws = await workspace(ctx.members.A.owner)
    await thread(ws, 'thread.failed')
    const night = 14 * 60
    const before = w.clock.now
    provider.failWith(() => new EmailTransientError('down'), EMAIL_LIMITS.maxAttempts)
    for (let waited = 0; waited < night; waited += 5) {
      await run()
      minutes(5)
    }
    expect((await outbox())[0]).toMatchObject({ status: 'pending' })
    provider.clear()
    minutes(60)
    expect((await run()).sent).toBe(1)
    await w.t.admin`delete from email_outbox`

    await thread(ws, 'thread.failed')
    provider.failWith(() => new EmailTransientError('down'), EMAIL_LIMITS.maxAttempts)
    for (let i = 0; i < EMAIL_LIMITS.maxAttempts; i += 1) {
      await run()
      minutes(61)
    }
    let [row] = await outbox()
    expect(row).toMatchObject({ status: 'failed', attempts: EMAIL_LIMITS.maxAttempts, data: null })
    const hours = Array.from({ length: EMAIL_LIMITS.maxAttempts - 1 }, (_, index) => retryDelayMs(index + 1)).reduce((sum, ms) => sum + ms, 0) / 3_600_000
    expect(hours).toBeWithin(23, 27)
    // the database writes its own time beside the rows of the tests that come after this one
    w.clock.now = before
    await w.t.admin`delete from email_outbox`
    await thread(ws, 'thread.failed')
    provider.failWith(() => new EmailPermanentError('rejected', 'SMTP 554: refused'))
    expect((await run()).failed).toBe(1)
    ;[row] = await outbox()
    expect(row).toMatchObject({ status: 'failed', attempts: 1, last_error: 'rejected: SMTP 554: refused' })
    expect((await w.t.admin`select count(*)::int as n from email_suppressions`)[0].n).toBe(0)
  })

  test('a bounce suppresses the address (audit email.suppressed with its hash); the next email to it ends suppressed without a send', async () => {
    const owner = ctx.members.A.owner
    const ws = await workspace(owner)
    await thread(ws, 'thread.failed')
    provider.failWith(() => new EmailPermanentError('bounced', 'SMTP 550: mailbox gone'))
    expect((await run()).failed).toBe(1)
    const hash = addressHash(owner.email)
    const [s] = await w.t.admin`select reason from email_suppressions where address_hash = ${hash}`
    expect(s).toEqual({ reason: 'bounce' })
    const audit = await w.t.admin`select org_id, actor_type, target_type, target_id, details from audit_events where action = 'email.suppressed' and target_id = ${Buffer.from(hash).toString('hex')}`
    expect(audit).toEqual([{ org_id: null, actor_type: 'system', target_type: 'email_address', target_id: Buffer.from(hash).toString('hex'), details: { reason: 'bounce', source: 'send' } }])
    await thread(ws, 'thread.needs_you')
    const attempts = provider.attempts
    expect((await run()).suppressed).toBe(1)
    expect(provider.attempts).toBe(attempts)
    const rows = await outbox()
    expect(rows[1]).toMatchObject({ status: 'suppressed', last_error: 'suppressed: bounce', data: null })
  })
})

describe('an email of a newer release', () => {
  const ofNewer = (which: string) => w.t.admin`update email_outbox set template = 'of.tomorrow' where data->>'title' = ${which}`

  test('waits for it a day, without a try that counts, and the release that knows it sends it', async () => {
    await thread(await workspace(ctx.members.A.owner), 'thread.needs_you', 'Later')
    await ofNewer('Later')
    for (let at = 0; at < 3; at++) {
      expect(await run()).toMatchObject({ claimed: 1, deferred: 1, failed: 0, sent: 0 })
      expect((await run()).claimed).toBe(0)
      minutes(5)
    }
    expect(await outbox()).toEqual([expect.objectContaining({ status: 'pending', attempts: 0, data: expect.objectContaining({ title: 'Later' }) })])
    await w.t.admin`update email_outbox set template = 'thread.needs_you'`
    expect((await run()).sent).toBe(1)
    expect(provider.messages.map(({ subject }) => subject)).toEqual(['The agent needs you: Later'])
  })

  test('that nobody knows after a day ends as failed', async () => {
    await thread(await workspace(ctx.members.A.owner), 'thread.needs_you', 'Never')
    await ofNewer('Never')
    await w.t.admin`update email_outbox set created_at = ${new Date(w.clock.now - 24 * 3_600_000)}`
    expect(await run()).toMatchObject({ claimed: 1, deferred: 0, failed: 1 })
    expect(await outbox()).toEqual([expect.objectContaining({ status: 'failed', last_error: 'unknown template of.tomorrow', data: null })])
  })

  test('is not lost in the digest of others', async () => {
    const owner = ctx.members.A.owner
    await emailOn(owner, 'thread.finished')
    const ws = await workspace(owner)
    for (const title of ['One', 'Two', 'Of tomorrow']) await thread(ws, 'thread.finished', title)
    await ofNewer('Of tomorrow')
    minutes(11)
    expect(await run()).toMatchObject({ sent: 1, failed: 0, cancelled: 0 })
    expect(provider.messages.map(({ subject }) => subject)).toEqual([`2 updates in ${ctx.orgA.name}`])
    expect((await outbox()).filter((row) => row.status !== 'sent')).toEqual([expect.objectContaining({ template: 'of.tomorrow', status: 'pending', data: expect.objectContaining({ title: 'Of tomorrow' }) })])
  })
})

describe("a person's personal space (ADR 0014)", () => {
  test('its email says "your personal space": not an organisation, and not the stored name', async () => {
    const owner = ctx.members.A.owner
    const made = await w.call(owner, 'POST', '/api/v1/me/personal-space')
    expect(made.status).toBe(200)
    const space = made.body.org as { id: string; slug: string; name: string }
    expect(space.name).toBe('Personal')
    const payload = { limitKey: 'runner.seconds.monthly', threshold: '80', percent: 80, resetsAt: '2026-12-01T00:00:00.000Z', stopsAt: null } as const
    await w.t.db.withOrg(space.id, (tx) => notifier.notify(tx, { type: 'quota.warning', orgId: space.id, recipients: [owner.userId], payload, dedupeKey: Bun.randomUUIDv7() }))
    // the same notification in the organisation, for the difference
    await w.t.db.withOrg(A(), (tx) => notifier.notify(tx, { type: 'quota.warning', orgId: A(), recipients: [owner.userId], payload, dedupeKey: Bun.randomUUIDv7() }))
    expect(await run()).toMatchObject({ claimed: 2, sent: 2, failed: 0 })

    const mine = provider.messages.find((m) => m.html.includes(`/o/${space.slug}/`))!
    expect(mine.to).toBe(owner.email.toLowerCase())
    expect(mine.subject).toBe('Your personal space has used 80% of its monthly runner time')
    expect(mine.text).toContain('You get this email because of your notification settings in your personal space.')
    for (const part of [mine.subject, mine.text, mine.html]) {
      expect(part).not.toMatch(/organi[sz]ation/i)
      expect(part).not.toMatch(/\bPersonal\b/)
    }
    const theirs = provider.messages.find((m) => m.html.includes(`/o/${ctx.orgA.slug}/`))!
    expect(theirs.subject).toBe(`${ctx.orgA.name} has used 80% of its monthly runner time`)
    expect(theirs.text).toContain('Your organisation has used 80% of its monthly runner time for this period.')
  })
})

describe('whoever works for several organisations', () => {
  const member = () => ctx.members.A.editor
  const say = async () => {
    provider.clear()
    await thread(await workspace(member()), 'thread.needs_you')
    expect(await run()).toMatchObject({ sent: 1, failed: 0 })
    return provider.messages[0]!.from
  }
  const several = () => `"${ctx.orgA.name} via Nexgile" <no-reply@nexgile.example>`

  test('reads in the sender which one it is: as a member of both, and as a guest of one. Whoever has one, or one and a space of their own, gets the emails as before', async () => {
    const [B, userId] = [ctx.orgB.id, member().userId]
    expect(await say()).toBe(FROM)
    expect((await w.call(member(), 'POST', '/api/v1/me/personal-space')).status).toBe(200)
    expect(await say()).toBe(FROM)

    await w.t.admin`insert into memberships (org_id, user_id, role) values (${B}, ${userId}, 'viewer')`
    expect(await say()).toBe(several())
    // it ended yesterday, and the clean-up has not been there yet
    await w.t.admin`update memberships set ends_at = now() - interval '1 day' where org_id = ${B} and user_id = ${userId}`
    expect(await say()).toBe(FROM)
    await w.t.admin`delete from memberships where org_id = ${B} and user_id = ${userId}`

    await w.t.admin`insert into org_guests (id, org_id, user_id, email_domain) values (${Bun.randomUUIDv7()}, ${B}, ${userId}, 'guests.test')`
    expect(await say()).toBe(several())
    await w.t.admin`delete from org_guests where org_id = ${B} and user_id = ${userId}`
    expect(await say()).toBe(FROM)
  })
})

describe('checks at send time', () => {
  test('a recipient removed from the organisation after the email was queued receives nothing; the row ends cancelled', async () => {
    const person = await w.signIn(uniqueEmail('leaver', 'a.test'))
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${person.userId}, 'editor')`
    const ws = await workspace(ctx.members.A.owner, [{ who: person, role: 'editor' }])
    await thread(ws, 'thread.needs_you')
    expect((await outbox()).map((r) => r.user_id).sort()).toEqual([ctx.members.A.owner.userId, person.userId].sort())
    await w.t.admin`delete from workspace_access where user_id = ${person.userId}`
    await w.t.admin`delete from memberships where org_id = ${A()} and user_id = ${person.userId}`
    const summary = await run()
    expect(summary).toMatchObject({ sent: 1, cancelled: 1 })
    expect(provider.to(person.email)).toEqual([])
    const row = (await outbox()).find((r) => r.user_id === person.userId)
    expect(row).toMatchObject({ status: 'cancelled', last_error: 'not_a_member', data: null })
  })

  test('email turned off after queueing, access to the workspace lost, an address no longer verified: cancelled, each with its reason', async () => {
    const m = ctx.members.A
    const ws = await workspace(m.owner, [
      { who: m.editor, role: 'editor' },
      { who: m.viewer, role: 'viewer' },
    ])
    await thread(ws, 'thread.needs_you')
    await w.t.admin`insert into notification_preferences (user_id, org_id, type, channel, enabled) values (${m.owner.userId}, ${A()}, 'thread.needs_you', 'email', false)`
    await w.t.admin`delete from workspace_access where workspace_id = ${ws} and user_id = ${m.editor.userId}`
    await w.t.admin`update users set email_verified = false where id = ${m.viewer.userId}`
    try {
      expect(await run()).toMatchObject({ sent: 0, cancelled: 3 })
      const reasons = Object.fromEntries((await outbox()).map((r) => [r.user_id, r.last_error]))
      expect(reasons).toEqual({ [m.owner.userId]: 'email_turned_off', [m.editor.userId]: 'no_access', [m.viewer.userId]: 'address_not_verified' })
    } finally {
      await w.t.admin`update users set email_verified = true where id = ${m.viewer.userId}`
    }
  })

  test('a recipient whose email_verified is false gets the in-app row and no outbox row', async () => {
    const m = ctx.members.A
    const ws = await workspace(m.owner, [{ who: m.viewer, role: 'viewer' }])
    await w.t.admin`update users set email_verified = false where id = ${m.viewer.userId}`
    try {
      const key = Bun.randomUUIDv7()
      await thread(ws, 'thread.needs_you', 'x', key)
      expect((await w.t.admin`select user_id from notifications where dedupe_key = ${key} order by user_id`).map((r: { user_id: string }) => r.user_id)).toEqual([m.owner.userId, m.viewer.userId].sort())
      expect((await outbox()).map((r) => r.user_id)).toEqual([m.owner.userId])
    } finally {
      await w.t.admin`update users set email_verified = true where id = ${m.viewer.userId}`
    }
  })
})

describe('invitations', () => {
  test('the email carries the accept link from the encrypted data; a resent invitation cancels the old email; a revoked one sends nothing', async () => {
    const owner = ctx.members.A.owner
    const email = uniqueEmail('invited', 'elsewhere.test')
    const created = await w.call(owner, 'POST', `/api/v1/orgs/${A()}/invitations`, { email, role: 'editor' })
    expect(created.status).toBe(201)
    const resent = await w.call(owner, 'POST', `/api/v1/orgs/${A()}/invitations/${created.body.invitation.id}/resend`)
    expect(resent.status).toBe(200)
    expect(await run()).toMatchObject({ sent: 1, cancelled: 1 })
    const rows = await outbox()
    expect(rows.map((r) => [r.status, r.last_error])).toEqual([
      ['cancelled', 'invitation_resent'],
      ['sent', null],
    ])
    expect(rows.every((r) => r.data === null && r.data_encrypted === null)).toBe(true)
    const [msg] = provider.to(email)
    expect(msg!.subject).toContain(ctx.orgA.name)
    expect(msg!.text).toContain(resent.body.acceptUrl)
    expect(msg!.text).not.toContain(created.body.acceptUrl)
    expect(msg!.html).not.toContain('/account/notifications') // not a person's account: no settings link

    const other = uniqueEmail('revoked', 'elsewhere.test')
    const inv = await w.call(owner, 'POST', `/api/v1/orgs/${A()}/invitations`, { email: other, role: 'viewer' })
    expect((await w.call(owner, 'DELETE', `/api/v1/orgs/${A()}/invitations/${inv.body.invitation.id}`)).status).toBe(204)
    expect(await run()).toMatchObject({ sent: 0, cancelled: 1 })
    expect((await outbox()).at(-1)).toMatchObject({ status: 'cancelled', last_error: 'invitation_closed' })
  })

  test('a fourth invitation email to one address in a day ends cancelled with daily_invitation_limit', async () => {
    const owner = ctx.members.A.owner
    const email = uniqueEmail('popular', 'elsewhere.test')
    const created = await w.call(owner, 'POST', `/api/v1/orgs/${A()}/invitations`, { email, role: 'viewer' })
    expect((await run()).sent).toBe(1)
    const emailed = [created.body.emailed]
    for (let i = 0; i < 3; i += 1) {
      minutes(5)
      const resent = await w.call(owner, 'POST', `/api/v1/orgs/${A()}/invitations/${created.body.invitation.id}/resend`)
      expect(resent.status).toBe(200)
      emailed.push(resent.body.emailed)
      await run()
    }
    // Whoever invites is told what the sender does: the fourth link has to reach the person another way.
    expect(emailed).toEqual([true, true, true, false])
    const rows = await outbox()
    expect(rows.map((r) => r.status)).toEqual(['sent', 'sent', 'sent', 'cancelled'])
    expect(rows[3]!.last_error).toBe('daily_invitation_limit')
    expect(provider.to(email)).toHaveLength(3)
  })

  test('inviting an address whose mail came back says that no email goes out', async () => {
    const email = uniqueEmail('bounced', 'elsewhere.test')
    await w.t.admin`insert into email_suppressions (address_hash, reason) values (${addressHash(email)}, 'bounce')`
    const created = await w.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/invitations`, { email, role: 'viewer' })
    expect(created.status).toBe(201)
    expect(created.body.emailed).toBe(false)
    expect(await run()).toMatchObject({ sent: 0, suppressed: 1 })
  })
})

describe('digests and limits', () => {
  test('twenty-five thread.finished events for one person within 10 minutes produce one digest email', async () => {
    const owner = ctx.members.A.owner
    await emailOn(owner, 'thread.finished')
    const ws = await workspace(owner)
    for (let i = 0; i < 25; i += 1) {
      await thread(ws, 'thread.finished', `Task ${i + 1}`)
      w.clock.now += 20_000
    }
    expect((await run()).claimed).toBe(0) // the first waits 10 minutes
    // the table holds its rows in no order: these were written again last to first
    for (const row of (await outbox()).reverse()) await w.t.admin`update email_outbox set attempts = attempts where id = ${row.id}`
    minutes(2)
    expect((await run()).sent).toBe(1)
    expect(provider.messages).toHaveLength(1)
    const msg = provider.messages[0]!
    expect(msg.subject).toBe(`25 updates in ${ctx.orgA.name}`)
    expect(msg.headers['X-Nexgile-Notification']).toBe('digest')
    expect(msg.text.split('\n').filter((line) => line.startsWith('- '))).toEqual(Array.from({ length: 20 }, (_, i) => `- The agent finished: Task ${i + 1}`))
    expect(msg.text).toContain('and 5 more')
    const rows = await outbox()
    expect(rows.every((r) => r.status === 'sent' && r.provider_message_id === 'memory:1' && r.data === null)).toBe(true)
    const leader = rows.find((r) => r.sent_with === null)!
    expect(rows.filter((r) => r.sent_with === leader.id)).toHaveLength(24)
    expect(msg.idempotencyKey).toBe(leader.id)
  })

  test('a 21st email to one person within an hour joins their next digest instead of being sent', async () => {
    const owner = ctx.members.A.owner
    const ws = await workspace(owner)
    for (let i = 0; i < 21; i += 1) {
      await thread(ws, 'thread.needs_you', `Question ${i + 1}`)
      await run()
      w.clock.now += 1000
    }
    expect(provider.messages).toHaveLength(20)
    const rows = await outbox()
    const last = rows.at(-1)!
    expect(last).toMatchObject({ status: 'pending', digest: true, attempts: 0 })
    const firstSent = rows[0]!.sent_at as Date
    expect((last.send_after as Date).getTime()).toBe(firstSent.getTime() + 3_600_000)
    // another needs_you meanwhile is held too, and both go out as one digest after the hour
    await thread(ws, 'thread.needs_you', 'Question 22')
    await run()
    w.clock.now = firstSent.getTime() + 3_600_000 + 1000
    expect((await run()).sent).toBe(1)
    expect(provider.messages).toHaveLength(21)
    expect(provider.messages[20]!.subject).toBe(`2 updates in ${ctx.orgA.name}`)
  })

  test("an organisation over its hourly limit waits; PLATFORM_EMAIL_MAX_PER_MINUTE holds the rest for the next minute", async () => {
    const m = ctx.members.A
    const ws = await workspace(m.owner, [
      { who: m.editor, role: 'editor' },
      { who: m.viewer, role: 'viewer' },
    ])
    await thread(ws, 'thread.needs_you')
    expect(await run({ limits: { perOrgPerHour: 2 } })).toMatchObject({ sent: 2, deferred: 1 })
    const waiting = (await outbox()).find((r) => r.status === 'pending')!
    expect(waiting).toMatchObject({ digest: false, attempts: 0 })
    expect((waiting.send_after as Date).getTime()).toBe(w.clock.now + 3_600_000)

    await w.t.admin`delete from email_outbox`
    await thread(ws, 'thread.needs_you')
    expect(await run({ maxPerMinute: 2 })).toMatchObject({ claimed: 2, sent: 2 })
    expect((await run({ maxPerMinute: 2 })).claimed).toBe(0)
    expect(metrics.pending.get()).toBe(1)
    expect(metrics.oldestSeconds.get()).toBe(0)
    // The one held back has waited 45 s past its send time (OPS-08's L9 reads email_outbox_oldest_seconds)
    minutes(0.75)
    expect((await run({ maxPerMinute: 2 })).claimed).toBe(0)
    expect(metrics.oldestSeconds.get()).toBeCloseTo(45, 3)
    minutes(0.26)
    expect(await run({ maxPerMinute: 2 })).toMatchObject({ claimed: 1, sent: 1 })
    expect(metrics.pending.get()).toBe(0)
    expect(metrics.oldestSeconds.get()).toBe(0)
  })
})

describe('the smtp provider through the job', () => {
  test('a mail server that says yes after eleven seconds: one email, and not one more for each try', async () => {
    const smtp = startFakeSmtp()
    smtp.thinksMs = 11_000
    const p = createSmtpProvider({ url: smtp.url, requireTls: false })
    try {
      await thread(await workspace(ctx.members.A.owner), 'thread.failed')
      expect(await run({ provider: p })).toMatchObject({ claimed: 1, sent: 1, retried: 0 })
      minutes(5)
      await run({ provider: p })
      expect(smtp.messages).toHaveLength(1)
    } finally {
      await p.close?.()
      smtp.stop()
    }
  }, 30_000)

  test('a slow mail server and two runs at once: what waits behind the slow ones goes out with the other run, and nobody gets an email twice', async () => {
    const smtp = startFakeSmtp()
    smtp.thinksMs = 120
    const p = createSmtpProvider({ url: smtp.url, requireTls: false })
    const began = performance.now()
    const clock = { now: () => new Date(w.clock.now + performance.now() - began), limits: { leaseMs: 400, batch: 50 } }
    try {
      const ws = await workspace(ctx.members.A.owner)
      for (let i = 0; i < 12; i += 1) await thread(ws, 'thread.failed')
      const slow = run({ provider: p, ...clock })
      await Bun.sleep(600)
      const other = run({ provider: p, ...clock })
      const [first, second] = await Promise.all([slow, other])
      expect(first.sent + second.sent).toBe(12)
      expect(second.sent).toBeGreaterThan(0)
      const ids = smtp.messages.map(({ data }) => /Message-ID: <([^@]+)@/.exec(data)![1]!)
      expect(ids.toSorted()).toEqual((await outbox()).map(({ id }) => id).toSorted())
      expect((await outbox()).every(({ status }) => status === 'sent')).toBe(true)
    } finally {
      await p.close?.()
      smtp.stop()
    }
  })

  test('an SMTP server answering 451 leads to a retry, one answering 550 to failed', async () => {
    const smtp = startFakeSmtp()
    const p = createSmtpProvider({ url: smtp.url, requireTls: false })
    try {
      const ws = await workspace(ctx.members.A.owner)
      await thread(ws, 'thread.failed')
      smtp.replyToData.push('451 4.3.0 try again later')
      expect(await run({ provider: p })).toMatchObject({ retried: 1 })
      expect((await outbox())[0]).toMatchObject({ status: 'pending', attempts: 1, last_error: 'EmailTransientError: SMTP 451: 451 4.3.0 try again later' })
      minutes(1)
      expect(await run({ provider: p })).toMatchObject({ sent: 1 })
      expect(smtp.messages).toHaveLength(1)
      expect(smtp.messages[0]!.data).toContain(`Message-ID: <${(await outbox())[0]!.id}@nexgile.example>`)

      await w.t.admin`delete from email_outbox`
      await thread(ws, 'thread.failed')
      smtp.replyToRcpt.push(`550 5.1.1 <${ctx.members.A.owner.email}>: no such user`)
      expect(await run({ provider: p })).toMatchObject({ failed: 1 })
      const [row] = await outbox()
      expect(row).toMatchObject({ status: 'failed', attempts: 1 })
      expect(row!.last_error).toContain('invalid_address: SMTP 550')
      expect(row!.last_error).not.toContain(ctx.members.A.owner.email)
    } finally {
      await p.close?.()
      smtp.stop()
    }
  })

  test.skipIf(!mailpitUp)('in the local stack, an invitation email appears in Mailpit with the accept link', async () => {
    const p = createSmtpProvider({ url: process.env.MAILPIT_SMTP_URL ?? 'smtp://127.0.0.1:1025', requireTls: false })
    try {
      const owner = ctx.members.A.owner
      const email = uniqueEmail('mailpit', 'elsewhere.test')
      const created = await w.call(owner, 'POST', `/api/v1/orgs/${A()}/invitations`, { email, role: 'editor' })
      expect(await run({ provider: p })).toMatchObject({ sent: 1 })
      const search = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`).then((r) => r.json() as Promise<{ messages: Array<{ ID: string; Subject: string }> }>)
      expect(search.messages).toHaveLength(1)
      const message = await fetch(`${MAILPIT}/api/v1/message/${search.messages[0]!.ID}`).then((r) => r.json() as Promise<{ Text: string; HTML: string; Subject: string; MessageID: string }>)
      expect(message.Subject).toContain(ctx.orgA.name)
      expect(message.Text).toContain(created.body.acceptUrl)
      expect(message.MessageID).toBe(`${(await outbox())[0]!.id}@nexgile.example`)
      console.log(`[email-outbox] Mailpit has the invitation: "${message.Subject}" (${search.messages[0]!.ID})`)
    } finally {
      await p.close?.()
    }
  })
})

describe('a worker that dies', () => {
  test('a send whose job throws after the provider accepted the message is retried with the same idempotency key: one delivered message', async () => {
    const ws = await workspace(ctx.members.A.owner)
    await thread(ws, 'thread.failed')
    let crashes = 1
    provider.onAfterSend(() => {
      if (crashes-- > 0) throw new Error('worker lost its connection after sending')
    })
    expect((await run()).retried).toBe(1)
    expect(provider.messages).toHaveLength(1)
    minutes(1)
    expect((await run()).sent).toBe(1)
    expect(provider.messages).toHaveLength(1)
    expect(provider.attempts).toBe(2)
    expect((await outbox())[0]).toMatchObject({ status: 'sent', attempts: 2 })
  })

  test('a row left `sending` by a dead worker is claimed again once its lease ends', async () => {
    const ws = await workspace(ctx.members.A.owner)
    await thread(ws, 'thread.failed')
    await w.t.admin`update email_outbox set status = 'sending', attempts = 1, locked_until = ${new Date(w.clock.now + 30_000)}`
    expect((await run()).claimed).toBe(0)
    w.clock.now += EMAIL_LIMITS.leaseMs
    expect(await run()).toMatchObject({ claimed: 1, sent: 1 })
    expect((await outbox())[0]).toMatchObject({ status: 'sent', attempts: 2 })
  })
})

describe('retention', () => {
  test('an outbox row left unsent for 7 days loses its data and ends cancelled; finished rows go after 30 days, notifications after 90', async () => {
    const owner = ctx.members.A.owner
    const email = uniqueEmail('slow', 'elsewhere.test')
    await w.call(owner, 'POST', `/api/v1/orgs/${A()}/invitations`, { email, role: 'viewer' })
    const ws = await workspace(owner)
    const key = Bun.randomUUIDv7()
    await thread(ws, 'thread.failed', 'old', key)
    await w.t.admin`update email_outbox set status = 'sent', sent_at = ${now()} where template = 'thread.failed'`
    const [inv] = await outbox()
    expect(inv!.data_encrypted).not.toBeNull()

    let r = await runNotificationRetention(w.t.db, new Date(w.clock.now + 6 * 86_400_000))
    expect(r).toMatchObject({ expired: 0, outboxRows: 0, notifications: 0 })
    r = await runNotificationRetention(w.t.db, new Date(w.clock.now + 7 * 86_400_000 + 1000))
    expect(r.expired).toBe(1)
    const rows = await outbox()
    expect(rows.find((x) => x.template === 'invitation.received')).toMatchObject({ status: 'cancelled', last_error: 'expired', data: null, data_encrypted: null })
    expect(rows.find((x) => x.template === 'thread.failed')).toMatchObject({ data: null, data_encrypted: null })

    r = await runNotificationRetention(w.t.db, new Date(w.clock.now + 30 * 86_400_000 + 1000))
    expect(r.outboxRows).toBe(2)
    expect(await outbox()).toEqual([])
    expect((await w.t.admin`select count(*)::int as n from notifications where dedupe_key = ${key}`)[0].n).toBe(1)
    r = await runNotificationRetention(w.t.db, new Date(w.clock.now + 90 * 86_400_000 + 1000))
    expect(r.notifications).toBeGreaterThanOrEqual(1)
    expect((await w.t.admin`select count(*)::int as n from notifications where dedupe_key = ${key}`)[0].n).toBe(0)
  })
})

describe('load', () => {
  test('10,000 queued emails for 1,000 people in 10 organisations drain with the memory provider in under 2 minutes at the default limits', async () => {
    const orgs: string[] = []
    const people: Array<{ id: string; email: string; org: string }> = []
    for (let o = 0; o < 10; o += 1) {
      const id = Bun.randomUUIDv7()
      orgs.push(id)
      await w.t.admin`insert into organizations (id, slug, name) values (${id}, ${`load-${o}-${id.slice(-8)}`}, ${`Load ${o}`})`
    }
    const users = Array.from({ length: 1000 }, (_, i) => ({ id: Bun.randomUUIDv7(), email: `load-${i}-${Date.now().toString(36)}@load.test`, org: orgs[i % 10]! }))
    people.push(...users)
    await w.t.admin`insert into users ${w.t.admin(users.map((u) => ({ id: u.id, primary_email: u.email, email_verified: true, display_name: 'Load' })))}`
    await w.t.admin`insert into memberships ${w.t.admin(users.map((u) => ({ org_id: u.org, user_id: u.id, role: 'viewer' })))}`
    // 10 workspace.failed emails per person (no resource check), queued now
    const rows = people.flatMap((p) =>
      Array.from({ length: 10 }, (_, k) => ({
        id: Bun.randomUUIDv7(),
        org_id: p.org,
        user_id: p.id,
        to_address: p.email,
        template: 'workspace.failed',
        data: { workspaceId: Bun.randomUUIDv7(), workspaceName: `ws-${k}`, reason: 'crash_loop' },
        send_after: now(),
      })),
    )
    for (let i = 0; i < rows.length; i += 1000) await w.t.admin`insert into email_outbox ${w.t.admin(rows.slice(i, i + 1000))}`
    const started = performance.now()
    let sent = 0
    for (let minute = 0; minute < 40 && sent < rows.length; minute += 1) {
      sent += (await run()).sent
      minutes(1)
    }
    const seconds = (performance.now() - started) / 1000
    console.log(`[email-outbox] 10,000 emails for 1,000 people in 10 organisations: ${sent} sent in ${seconds.toFixed(1)} s (memory provider, default limits, the fake clock one minute a run)`)
    expect(sent).toBe(10_000)
    expect(provider.messages).toHaveLength(10_000)
    expect(seconds).toBeLessThan(120)
    await w.t.admin`delete from email_outbox`
    await w.t.admin`delete from memberships where org_id = any(${`{${orgs.join(',')}}`}::uuid[])`
  }, 300_000)
})

describe('the language of an email (EVR-5)', () => {
  const says = async (who: Person, over: Partial<EmailSenderOptions> = {}) => {
    provider.clear()
    await thread(await workspace(who), 'thread.needs_you', 'Fix the login page')
    expect((await run({ speaks: () => true, ...over })).sent).toBe(1)
    return provider.messages[0]!
  }
  const store = (who: Person, language: string | null, browser: string | null) => w.t.admin`update users set language = ${language}, browser_language = ${browser} where id = ${who.userId}`
  const standard = (language: string | null) => w.t.admin`update organizations set settings = ${language ? w.t.admin`settings || ${{ language }}` : w.t.admin`settings - 'language'`} where id = ${A()}`

  test('is what the person chose, then the standard of the organisation, then that of their browser; English while the switch is off', async () => {
    const owner = ctx.members.A.owner
    try {
      expect((await says(owner)).subject).toBe('The agent needs you: Fix the login page')
      await store(owner, null, 'fr')
      expect((await says(owner)).html).toContain('<html lang="fr">')
      await standard('de')
      const german = await says(owner)
      expect(german.subject).toContain('Fix the login page')
      expect(german.subject).not.toContain('needs you')
      expect(german.html).toContain('<html lang="de">')
      expect(german.html).toContain(`${w.config.publicUrl}/o/${ctx.orgA.slug}/agents/w/`)
      await store(owner, 'en', 'fr')
      expect((await says(owner)).subject).toBe('The agent needs you: Fix the login page')
      await store(owner, 'de', null)
      const asked: Array<{ orgId?: string; userId?: string }> = []
      expect((await says(owner, { speaks: (who) => { asked.push(who); return false } })).subject).toBe('The agent needs you: Fix the login page')
      expect(asked).toEqual([{ orgId: A(), userId: owner.userId }])
      // a sender without the switch
      expect((await says(owner, { speaks: undefined })).html).toContain('<html lang="en">')
    } finally {
      await store(owner, null, null)
      await standard(null)
    }
  })
})
