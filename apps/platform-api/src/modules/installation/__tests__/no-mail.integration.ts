/**
 * CTL-10 (#2390): an installation without a mail server, and one in which an administrator switched email off. Nothing waits for an email that never goes out, and whoever would have sent one is
 * told to send the link themselves. Run by `bun run test:platform`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { Installation as InstallationAnswer } from '@nexgile/platform-client'
import { type Answer, BASE, orgsWorld, type OrgsWorld, twoOrgs, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import type { PlatformConfig } from '../../../config.ts'
import { createLogger } from '../../../observability/logger.ts'
import { isClosed, setClosed } from '../gate.ts'
import { Installation } from '../installation.ts'
import { NO_INSTALLATION } from '../settings.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
const apps: WorldApp[] = []
const SMTP = { provider: 'smtp', smtpUrl: 'smtps://mail.acme.test:465' } as const
const NONE = { provider: 'none', smtpUrl: null } as const

async function own(email: Partial<PlatformConfig['email']>, identity: Partial<PlatformConfig['identity']>): Promise<WorldApp> {
  const { config } = w.app().deps
  const whole: PlatformConfig = { ...config, singleOrg: true, installation: NO_INSTALLATION, email: { ...config.email, ...email }, identity: { ...config.identity, ...identity } }
  const logger = createLogger({ service: 'test', env: 'test', version: 'test', level: 'error', format: 'json', write: () => {} } as never)
  const app = w.app({ config: whole, deps: { installation: new Installation({ config: whole, db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger, now: () => w.clock.now, known: [] }) } })
  await app.deps.installation.start()
  apps.push(app)
  return app
}
/** Without a mail server, as `platform-api` starts with PLATFORM_EMAIL_PROVIDER=none. */
const without = () => own(NONE, { emailSignIn: false, clientId: 'acme' })

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'mail')
})
afterEach(async () => {
  for (const app of apps.splice(0)) await app.deps.installation.stop()
  setClosed([])
  await w.t.admin`delete from org_outgoing`
  await w.t.admin`delete from email_outbox`
})
afterAll(() => w?.close())

const path = (rest: string) => `/api/v1/orgs/${ctx.orgA.id}${rest}`
const owner = () => ctx.members.A.owner
const said = (answer: Answer) => [answer.status, answer.body.error?.code, answer.body.error?.details?.reason]
const waiting = async () => ((await w.t.admin`select template from email_outbox order by template`) as Array<{ template: string }>).map((one) => one.template)
const mailOf = (answer: Answer) => InstallationAnswer.parse(answer.body).outgoing.find((one) => one.kind === 'mail')!
const aName = (name: string) => `${name}-${Bun.randomUUIDv7().slice(-8)}@acme.test`
const tell = (app: WorldApp, dedupeKey: string) =>
  w.t.db.withOrg(ctx.orgA.id, (tx) => app.deps.notifier.notify(tx, { type: 'api_token.expiring', orgId: ctx.orgA.id, recipients: [owner().userId], payload: { id: Bun.randomUUIDv7(), name: 'CI', kind: 'personal', expiresAt: new Date(w.clock.now + 86_400_000).toISOString() }, dedupeKey } as never))

describe('an installation without a mail server', () => {
  test('the page says that nobody is named for email, and nobody can open it', async () => {
    const app = await without()
    expect(isClosed('mail')).toBe(true)
    expect(mailOf(await app.call(owner(), 'GET', path('/installation')))).toMatchObject({ state: 'not_set_up', hosts: [] })
    expect(said(await app.call(owner(), 'PUT', path('/installation/outgoing'), { kind: 'mail', isOn: true }))).toEqual([409, 'conflict', 'not_set_up'])
  })

  test('whoever invites hears that no email goes out and gets the link; nothing waits; a reminder says why it does nothing', async () => {
    const app = await without()
    const made = await app.call(owner(), 'POST', path('/invitations'), { email: aName('nia'), role: 'editor' })
    expect([made.status, made.body.emailed]).toEqual([201, false])
    expect(new URL(made.body.acceptUrl).hash).toMatch(/^#token=[\w-]{43}$/)
    const again = await app.call(owner(), 'POST', path(`/invitations/${made.body.invitation.id}/resend`))
    expect([again.status, again.body.emailed]).toEqual([200, false])
    const people = await app.call(owner(), 'POST', path('/people/change'), { does: 'remind', people: [{ id: made.body.invitation.id, role: 'editor' }] })
    expect([people.status, people.body.people?.[0]?.why]).toEqual([200, 'no_mail'])
    const step = await app.call(owner(), 'POST', path('/setup/handovers'), { step: 'git', email: aName('otto') })
    expect([step.status, step.body.emailed]).toEqual([201, false])
    expect(await waiting()).toEqual([])
  })

  test('what would have been an email stands in the app alone, and the switches say that none goes out', async () => {
    const app = await without()
    expect(await tell(app, 'no-mail-1')).toEqual({ created: 1, queuedEmails: 0 })
    expect(await waiting()).toEqual([])
    expect((await app.call(owner(), 'GET', '/api/v1/me/notification-preferences')).body.emailIsOff).toBe(true)
  })

  test('nobody is offered a code that would never come', async () => {
    const app = await without()
    expect((await app.call(owner(), 'GET', '/api/v1/auth/methods')).body.email).toBe(false)
    const asked = await app.fetch(`${BASE}/api/v1/auth/email/start`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ email: 'nia@acme.test' }) })
    expect(asked.status).toBe(404)
  })

  test('its provider refuses for good, should something ask it all the same', async () => {
    const { createEmailProvider } = await import('../../../notifications/email/provider.ts')
    const provider = createEmailProvider({ ...w.app().deps.config.email, ...NONE }, w.app().deps.logger)
    await expect(provider.send({} as never, new AbortController().signal)).rejects.toMatchObject({ name: 'EmailPermanentError', kind: 'rejected' })
  })
})

describe('a mail server that is switched off on the page', () => {
  test('from then on no email waits, a code is neither offered nor sent, and with the switch on again the next one goes out', async () => {
    const app = await own(SMTP, { emailSignIn: true, clientId: 'acme' })
    expect(await tell(app, 'switch-1')).toEqual({ created: 1, queuedEmails: 1 })
    expect((await app.call(owner(), 'GET', '/api/v1/auth/methods')).body.email).toBe(true)
    const off = await app.call(owner(), 'PUT', path('/installation/outgoing'), { kind: 'mail', isOn: false })
    expect([off.status, mailOf(off).state]).toEqual([200, 'off'])
    await app.deps.installation.reread()
    expect(await tell(app, 'switch-2')).toEqual({ created: 1, queuedEmails: 0 })
    expect((await app.call(owner(), 'GET', '/api/v1/auth/methods')).body.email).toBe(false)
    expect((await app.call(owner(), 'PUT', path('/installation/outgoing'), { kind: 'mail', isOn: true })).status).toBe(200)
    await app.deps.installation.reread()
    expect(await tell(app, 'switch-3')).toEqual({ created: 1, queuedEmails: 1 })
    expect((await app.call(owner(), 'GET', '/api/v1/me/notification-preferences')).body).not.toHaveProperty('emailIsOff')
    expect(await waiting()).toEqual(['api_token.expiring', 'api_token.expiring'])
  })

  test('nobody locks everybody out: where the code by email is the only way in, it stays on', async () => {
    const app = await own(SMTP, { emailSignIn: true, clientId: null })
    expect(said(await app.call(owner(), 'PUT', path('/installation/outgoing'), { kind: 'mail', isOn: false }))).toEqual([409, 'conflict', 'only_sign_in'])
    expect((await app.call(owner(), 'GET', '/api/v1/auth/methods')).body.email).toBe(true)
  })
})
