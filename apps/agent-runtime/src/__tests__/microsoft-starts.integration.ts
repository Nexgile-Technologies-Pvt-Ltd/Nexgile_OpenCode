/**
 * A new mail of Microsoft 365 starts a run (CNX-4, #2012), through a whole program with the made-up Microsoft: the folder is asked for it, and as soon as an
 * administrator gives a secret for the events, the Runtime tells Microsoft its address by itself. An event without the secret starts nothing.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_ENTRA } from '../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const EVENTS = '/api/v1/connection-events'
const INVOICES = 'invoices@fabrikam.test'
const SECRET = 'made-up-secret-of-an-area-0123456789'
const FILES = {
  ...workflow({ triggers: `- { id: mail-came, kind: app, connection: mails, start: mail-came, version: "1", with: { mailbox: ${INVOICES}, from: northwind.test }, input: { order: "\${output.subject}" } }`, key: '${input.order}' }),
  'connections.yaml': 'connections:\n  mails: { kind: app, app: microsoft-365, title: Mails of the team, access: itself }\n',
}

let world: AccountsWorld
let otto: TestBrowser
let adam: TestBrowser
beforeAll(async () => {
  world = await AccountsWorld.open(
    (_, { url }) => `      mails: { kind: app, settings: { app: microsoft-365, sign_in: { program: { client_id: ${DEV_ENTRA.connections.clientId}, acts_for: [${INVOICES}] } }, made_up: "${url}", fields: { tenant: ${DEV_ENTRA.tenantId} } }, secret: { env: GRAPH_SECRET }, test: true }`,
    async (apps) => {
      await apps.do('microsoft', 'app', { application_permissions: ['Mail.Read'] })
      return { GRAPH_SECRET: DEV_ENTRA.connections.clientSecret }
    },
  )
  ;[otto, adam] = [(await world.openAs('otto', '/sign-in')).browser, (await world.openAs('adam', '/sign-in')).browser]
}, 30_000)
afterAll(() => world?.drop())

const list = async () => (await world.ask(otto, 'GET', `${AREA}/starts`)).body.starts.find(({ id }: { id: string }) => id.endsWith('.mail-came'))
const runs = async (): Promise<string[]> => ((await world.t.owner`select c.key from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id order by r.id`) as Array<{ key: string }>).map(({ key }) => key)
const troubles = async (): Promise<Array<{ code: string; message: string }>> => (await world.ask(otto, 'GET', `${AREA}/troubles`)).body.troubles
const mail = (subject: string, more: Record<string, unknown> = {}) => world.apps.do('microsoft', 'mail', { to: INVOICES, from: 'otto@northwind.test', subject, text: 'Please have a look.', ...more })
const address = () => `${world.address}${EVENTS}/finance.mails`
const subscriptions = (): any[] => (world.apps.state('microsoft') as any).subscriptions
/** Its time to be asked has come. */
const askNow = async () => {
  const before = (await list()).app.askedAt
  await world.program.runtime.appAsker.hurryConnection('finance', 'mails')
  await until('Microsoft was asked', async () => (await list()).app.askedAt !== before)
}
const started = (subject: string) => until(`a run for ${subject}`, async () => (await runs()).includes(subject))
const giveSecret = (value: string, oldUntil: string | null = null) => world.ask(adam, 'PUT', `${AREA}/connections/mails/secret`, { parts: { events: value }, endsAt: null, oldUntil })
const send = (body: unknown, { query = '', type = 'application/json' } = {}) => fetch(`${address()}${query}`, { method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) })

test('without a secret for events the folder is asked, nobody tells Microsoft anything, and the page says what is missing', async () => {
  await mail('before the release')
  await Bun.sleep(1_100)
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  await until('Microsoft was asked', async () => (await list()).app.askedAt !== null)
  expect((await list()).app).toMatchObject({ connection: 'mails', system: 'Microsoft 365', start: 'mail-came', problem: null, events: { address: address(), page: null, hasSecret: false } })
  await mail('by asking')
  await mail('from somebody else', { from: 'mia' })
  await askNow()
  await started('by asking')
  expect([await runs(), subscriptions(), await troubles()]).toEqual([['by asking'], [], []])
  // and nobody answers there to a question
  const asked = await send('', { query: '?validationToken=somebody', type: 'text/plain; charset=utf-8' })
  expect(asked.status).toBe(401)
}, 60_000)

test('as soon as an administrator gives the secret, Microsoft knows the address, and a mail starts its run at once and once', async () => {
  // nobody waits for the next minute: it is asked at once
  expect((await giveSecret(SECRET)).status).toBeLessThan(300)
  await until('Microsoft tells it', async () => subscriptions().length === 1)
  expect(subscriptions()).toMatchObject([{ resource: `users/${INVOICES}/mailFolders('inbox')/messages`, goes_to: expect.stringContaining(`${address()}?mark=`) }])
  expect((await list()).app.events).toEqual({ address: address(), page: null, hasSecret: true })
  await mail('by event')
  await started('by event')
  expect((await list()).app.eventAt).toMatch(/Z$/)
  world.apps.fault({ fault: 'sent_twice', service: 'microsoft' })
  await mail('told twice')
  await started('told twice')
  // the event says only that there is something, so one that the start does not want begins nothing
  await mail('of a colleague', { from: 'mia' })
  await askNow()
  await askNow()
  expect(await runs()).toEqual(['by asking', 'by event', 'told twice'])
  expect(await troubles()).toEqual([])
}, 60_000)

test('its question is answered with its own words, as a text that no page runs', async () => {
  const words = 'Validation: <script>alert(1)</script> Größe 4 +/='
  const answer = await send('', { query: `?mark=1&validationToken=${encodeURIComponent(words)}`, type: 'text/plain; charset=utf-8' })
  expect([answer.status, await answer.text(), answer.headers.get('content-type'), answer.headers.get('x-content-type-options')]).toEqual([200, words, 'text/plain; charset=utf-8', 'nosniff'])
  expect((await fetch(`${world.address}${EVENTS}/finance.nobody?validationToken=x`, { method: 'POST', headers: { 'content-type': 'text/plain' } })).status).toBe(401)
  expect((await send('', { query: `?validationToken=${'x'.repeat(4_001)}`, type: 'text/plain' })).status).toBe(400)
})

test('an event without the secret starts nothing, says nothing, and the operators read of it without the secret in it', async () => {
  const event = (clientState: unknown) => ({ value: [{ subscriptionId: 'x', clientState, changeType: 'created', resource: 'Users/x/Messages/y' }] })
  const wrong = [event('somebody-tries-0123456789abcdef'), event(null), event([SECRET]), { value: [...event(SECRET).value, ...event('x').value] }, { value: [] }, [], 'no json', '']
  for (const body of wrong) expect([body, (await send(body)).status]).toEqual([body, 401])
  const answer = await (await send(wrong[0])).text()
  expect(answer).not.toContain('secret for')
  const [trouble] = (await troubles()).filter(({ code }) => code === 'event.refused')
  expect(trouble!.message).toContain('does not bring the secret')
  expect(JSON.stringify(await troubles())).not.toContain(SECRET)
  // whoever knows it is heard, and nothing new is there
  const right = await send(event(SECRET))
  expect([right.status, await right.json()]).toEqual([200, { runs: 0 }])
  expect((await runs()).length).toBe(3)
})

test('with a new secret Microsoft gets it by itself, and when it says that it stops, it is asked to go on', async () => {
  const [{ id, goes_to }] = subscriptions()
  expect((await giveSecret('another-secret-of-an-area-0123456789')).status).toBeLessThan(300)
  await until('Microsoft has the new one', async () => subscriptions().length === 1 && subscriptions()[0].id !== id)
  expect(subscriptions()[0].goes_to).not.toBe(goes_to)
  await mail('with the new secret')
  await started('with the new secret')
  await world.apps.do('microsoft', 'lifecycle', { event: 'reauthorizationRequired' })
  await until('it was asked to go on', async () => subscriptions()[0]?.waits_for_a_yes === null)
  await world.apps.do('microsoft', 'lifecycle', { event: 'subscriptionRemoved' })
  await until('there is a new one', async () => subscriptions().length === 1)
  await mail('after it was gone')
  await started('after it was gone')
  expect(await runs()).toEqual(['by asking', 'by event', 'told twice', 'with the new secret', 'after it was gone'])
}, 60_000)

test('what happens while the secret is wrong over there is found by asking, and no value of it stands in the log or the database', async () => {
  world.apps.fault({ fault: 'wrong_signature', service: 'microsoft', times: 1 })
  await mail('not proven')
  await Bun.sleep(300)
  await askNow()
  await started('not proven')
  const kept = JSON.stringify(await world.t.owner`select * from troubles`)
  expect(kept).not.toContain('another-secret-of-an-area')
}, 60_000)
