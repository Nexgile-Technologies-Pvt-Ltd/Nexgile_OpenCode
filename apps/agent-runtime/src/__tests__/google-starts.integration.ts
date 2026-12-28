/**
 * A new mail starts a run (CNX-5), through a whole program with the made-up Google Workspace: Gmail tells it through Pub/Sub with a signed token,
 * and is asked. A push that comes twice, that nobody has signed, or that is meant for somebody else starts neither too much nor too little.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_GOOGLE } from '../../../../infra/dev/fake-apps/google/accounts.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const EVENTS = '/api/v1/connection-events'
const MIA = 'member@acme.test'
const FILES = {
  ...workflow({ triggers: `- { id: mail-came, kind: app, connection: mails, start: mail-came, version: "1", with: { person: ${MIA} }, input: { order: "\${output.subject}" } }`, key: '${input.order}' }),
  'connections.yaml': 'connections:\n  mails: { kind: app, app: google-workspace, title: Mails of the team, access: itself }\n',
}

let world: AccountsWorld
let otto: TestBrowser
beforeAll(async () => {
  world = await AccountsWorld.open(
    (_, { url }) => {
      const line = (name: string, more: string) => `      ${name}: { kind: app, settings: { app: google-workspace, sign_in: { service_account: { acts_for: [${MIA}] } }, made_up: "${url}"${more} }, secret: { env: GOOGLE_KEY }, test: true }`
      return [line('mails', `, fields: { mail_topic: projects/${DEV_GOOGLE.project}/topics/mail, push_account: ${DEV_GOOGLE.pushAccount} }`), line('silent', '')].join('\n')
    },
    async (apps) => ({ GOOGLE_KEY: JSON.stringify(((await apps.do('google', 'service_account', { new_key: true, delegated_scopes: ['gmail.readonly', 'gmail.modify'] })) as { file: unknown }).file) }),
  )
  otto = (await world.openAs('otto', '/sign-in')).browser
}, 30_000)
afterAll(() => world?.drop())

const list = async () => (await world.ask(otto, 'GET', `${AREA}/starts`)).body.starts.find(({ id }: { id: string }) => id.endsWith('.mail-came'))
const runs = async (): Promise<string[]> => ((await world.t.owner`select c.key from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id order by r.id`) as Array<{ key: string }>).map(({ key }) => key)
const troubles = async (): Promise<string[]> => (await world.ask(otto, 'GET', `${AREA}/troubles`)).body.troubles.map(({ code }: { code: string }) => code)
const mail = async (subject: string, more: Record<string, unknown> = {}) => {
  // Gmail tells one thing a second about a mailbox, and what comes sooner is found by asking
  await Bun.sleep(1_100)
  await world.apps.do('google', 'mail', { to: 'mia', from: 'otto', subject, text: 'Please have a look.', ...more })
}
const addressOf = (connection: string) => `${world.address}${EVENTS}/finance.${connection}`
const pushTo = (connection: string, more: Record<string, unknown> = {}) => world.apps.do('google', 'topic', { name: 'mail', push_to: addressOf(connection), audience: addressOf(connection), ...more })
/** Its time to be asked has come. */
const askNow = async () => {
  const before = (await list()).app.askedAt
  await world.program.runtime.appAsker.hurryConnection('finance', 'mails')
  await until('Gmail was asked', async () => (await list()).app.askedAt !== before)
}
const started = (subject: string) => until(`a run for ${subject}`, async () => (await runs()).includes(subject))
/** What Pub/Sub sends, by hand. */
const push = (connection: string, token: string | null, mailbox: string = MIA) =>
  fetch(addressOf(connection), { method: 'POST', headers: { 'content-type': 'application/json', ...(token !== null && { authorization: `Bearer ${token}` }) }, body: JSON.stringify({ message: { data: Buffer.from(JSON.stringify({ emailAddress: mailbox, historyId: 1 })).toString('base64'), messageId: '1' }, subscription: 'x' }) })

test('nobody needs a secret, the page says where Google sends its events, and Gmail is asked to tell what is new', async () => {
  await pushTo('mails')
  await mail('before the release')
  await Bun.sleep(1_100)
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  await until('Gmail was asked', async () => (await list()).app.askedAt !== null)
  expect((await list()).app).toMatchObject({ connection: 'mails', system: 'Google Workspace', start: 'mail-came', problem: null, events: { address: addressOf('mails'), page: 'https://console.cloud.google.com/cloudpubsub/subscription/list', hasSecret: true } })
  await until('Gmail tells it', async () => JSON.stringify(world.apps.state('google')).includes('"watch'))
  expect([await runs(), await troubles()]).toEqual([[], []])
}, 60_000)

test('a new mail starts its run at once, once, and only one of this mailbox', async () => {
  await mail('by push')
  await started('by push')
  expect((await list()).app.eventAt).toMatch(/Z$/)
  world.apps.fault({ fault: 'sent_twice', service: 'google' })
  await mail('pushed twice')
  await started('pushed twice')
  await mail('for Eddie', { to: 'eddie' })
  await askNow()
  await askNow()
  expect(await runs()).toEqual(['by push', 'pushed twice'])
}, 60_000)

test('a push without a token, or for another address, starts nothing by itself, and the mail is found by asking', async () => {
  await pushTo('mails', { unsigned: true })
  await mail('not signed')
  await until('the operators read it', async () => (await troubles()).includes('event.refused'))
  await pushTo('mails', { audience: 'https://elsewhere.example.com' })
  await mail('for another')
  await Bun.sleep(500)
  expect(await runs()).toEqual(['by push', 'pushed twice'])
  await askNow()
  await Promise.all([started('not signed'), started('for another')])
  expect((await runs()).length).toBe(4)
}, 60_000)

test('nobody hears more than that their push is not proven', async () => {
  const none = Buffer.from('{"alg":"none"}').toString('base64url')
  for (const [connection, token] of [['mails', null], ['mails', 'x.y.z'], ['mails', `${none}.${Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: addressOf('mails'), email: DEV_GOOGLE.pushAccount, email_verified: true, exp: 4_000_000_000 })).toString('base64url')}.`], ['silent', 'x.y.z'], ['nothing', 'x.y.z']] as const) {
    const answer = await push(connection, token)
    expect([connection, token, answer.status]).toEqual([connection, token, 401])
  }
  expect((await runs()).length).toBe(4)
}, 30_000)
