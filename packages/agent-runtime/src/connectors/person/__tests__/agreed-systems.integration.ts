/** The page on which a person agrees, for every ready connection that has one: from the address that we make to the account that the system knows (CNX-7). */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { CLICKUP_WORKSPACE, DEV_ASANA, DEV_CONFLUENCE, DEV_GITHUB, DEV_INSTAGRAM, DEV_JIRA, DEV_LINEAR, DEV_LINKEDIN, DEV_NOTION, DEV_SLACK_APP, DEV_TODOIST, DEV_TRELLO, DEV_X, type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { DEV_BOX } from '../../../../../../infra/dev/fake-apps/box.ts'
import { DEV_CALENDLY } from '../../../../../../infra/dev/fake-apps/calendly.ts'
import { DEV_CLICKUP } from '../../../../../../infra/dev/fake-apps/clickup.ts'
import { DEV_DOCUSIGN } from '../../../../../../infra/dev/fake-apps/docusign.ts'
import { DEV_DROPBOX } from '../../../../../../infra/dev/fake-apps/dropbox.ts'
import { DEV_GOOGLE } from '../../../../../../infra/dev/fake-apps/google/accounts.ts'
import { DEV_WORKDAY } from '../../../../../../infra/dev/fake-apps/workday.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import type { Fetch } from '../../../http/index.ts'
import { peopleWorld, type PeopleWorld } from '../../../people/__tests__/world.ts'
import { putConnection, putSecret } from '../../../store/index.ts'
import type { AppConnector } from '../../app/index.ts'
import { connectorsOf } from '../../index.ts'
import { PersonAccess } from '../index.ts'

type Service = Parameters<FakeApps['state']>[0]
interface System { service: Service; client: { clientId: string; clientSecret: string }; fields?: Record<string, string> }
/** Zendesk, HubSpot, Salesforce, Dynamics, Microsoft and Google Workspace have tests of their own. */
const SYSTEMS: Readonly<Record<string, System>> = {
  asana: { service: 'asana', client: DEV_ASANA, fields: { workspace: DEV_ASANA.workspace } }, clickup: { service: 'clickup', client: DEV_CLICKUP, fields: { workspace: CLICKUP_WORKSPACE } },
  confluence: { service: 'confluence', client: DEV_CONFLUENCE, fields: { site: DEV_CONFLUENCE.site, cloud: DEV_CONFLUENCE.cloud } }, github: { service: 'github', client: DEV_GITHUB }, jira: { service: 'jira', client: DEV_JIRA, fields: { site: DEV_JIRA.site, cloud: DEV_JIRA.cloud } },
  box: { service: 'box', client: DEV_BOX }, calendly: { service: 'calendly', client: DEV_CALENDLY }, dropbox: { service: 'dropbox', client: DEV_DROPBOX }, slack: { service: 'slack', client: DEV_SLACK_APP },
  docusign: { service: 'docusign', client: DEV_DOCUSIGN, fields: { sign_in: DEV_DOCUSIGN.signIn, host: DEV_DOCUSIGN.host, account: DEV_DOCUSIGN.account } },
  instagram: { service: 'instagram', client: DEV_INSTAGRAM }, linear: { service: 'linear', client: DEV_LINEAR }, linkedin: { service: 'linkedin', client: DEV_LINKEDIN }, notion: { service: 'notion', client: DEV_NOTION }, todoist: { service: 'todoist', client: DEV_TODOIST }, trello: { service: 'trello', client: DEV_TRELLO }, x: { service: 'x', client: DEV_X }, youtube: { service: 'google', client: DEV_GOOGLE.client },
  workday: { service: 'workday', client: DEV_WORKDAY, fields: { host: DEV_WORKDAY.host, pages: DEV_WORKDAY.pages, tenant: DEV_WORKDAY.tenant } },
}
const OTHERS = ['dynamics', 'google-workspace', 'hubspot', 'microsoft-365', 'salesforce', 'zendesk']
const DAY = 24 * 60 * 60_000
const VERIFIER = 'the-verifier-of-a-test-that-has-enough-signs'

let w: PeopleWorld
let apps: FakeApps
let access: PersonAccess
/** What went to the services that give tokens, and to the systems. */
let sent: Array<{ url: string; headers: Headers; body: string }>
const send: Fetch = (address, init) => {
  sent.push({ url: String(address), headers: new Headers(init?.headers), body: typeof init?.body === 'string' ? init.body : '' })
  return fetch(address, init)
}

beforeAll(async () => {
  w = await peopleWorld()
  apps = await startFakeApps({ port: 0, now: () => w.clock.now() })
  const clock = { now: () => w.clock.now(), waitUntil: async (time: Date) => void (w.clock.at = Math.max(w.clock.at, time.getTime())) }
  access = new PersonAccess({
    store: w.t.store, questions: w.questions, keys: { current: 'k1', keys: new Map([['k1', new Uint8Array(32).fill(1)]]) }, secretOf: async (_area, name) => ({ value: SYSTEMS[name]!.client.clientSecret, old: null }), fetch: send, clock,
    redirectUri: 'http://127.0.0.1:4150/connect/callback', linkTo: () => 'http://127.0.0.1:4150/connect',
  })
})
afterAll(async () => {
  await apps?.stop()
  await w?.drop()
})

const pageOf = async (app: string): Promise<string> => (await access.begin('finance', app, { state: 's-1', challenge: createHash('sha256').update(VERIFIER).digest('base64url') }))!
/** What the browser brings back when this person has agreed there, or nobody. */
async function answerOf(page: string, as: string): Promise<URLSearchParams> {
  const answered = await fetch(`${page}&as=${as}`, { redirect: 'manual' })
  const to = answered.headers.get('location')
  if (to === null) throw new Error(`${answered.status} ${(await answered.text()).slice(0, 500)}`)
  return new URL(to).searchParams
}

test('every ready connection with such a page is tested here or by itself', () => {
  expect(Object.values(APPS).filter((app) => app.sign_in.consent).map(({ id }) => id).sort()).toEqual([...Object.keys(SYSTEMS), ...OTHERS].sort())
})

for (const [app, { service, client, fields }] of Object.entries(SYSTEMS)) {
  test(`${app}: a person agrees, the system knows them, and the access goes on without them until they take it back`, async () => {
    sent = []
    const consent = APPS[app]!.sign_in.consent!
    await w.t.store.inArea('finance', async (tx) => {
      await putSecret(tx, { name: app, source: 'environment', reference: 'CLIENT', by: 'olivia', at: w.clock.now() })
      await putConnection(tx, { name: app, kind: 'app', settings: { app, sign_in: { person: { client_id: client.clientId } }, made_up: apps.url, ...(fields && { fields }) } as JsonObject, secret: app, by: 'olivia', at: w.clock.now() })
    })
    const page = await pageOf(app)
    const asked = new URL(page).searchParams
    expect([asked.has('code_challenge'), asked.has('scope')]).toEqual([consent.pkce !== false, !['notion', 'clickup', 'workday'].includes(app)])
    // whoever says no is not signed in
    expect(Object.fromEntries(await answerOf(page, ''))).toMatchObject({ error: expect.any(String), state: 's-1' })
    const back = await answerOf(page, 'mia')
    expect(back.get('state')).toBe('s-1')
    expect(await access.complete('finance', app, 'sam', { code: back.get('code')!, verifier: VERIFIER })).toEqual({ kind: 'connected' })
    const [token] = sent.filter(({ body }) => body.includes('authorization_code'))
    expect([token!.headers.get('content-type'), token!.body.includes(VERIFIER)]).toEqual([consent.asks_in === 'json' ? 'application/json' : 'application/x-www-form-urlencoded', consent.pkce !== false])

    const connector = (await connectorsOf({ store: w.t.store, secretOf: async () => ({ value: client.clientSecret, old: null }), people: access, fetch: send }).of('finance', app)) as AppConnector
    const account = () => connector.account('finance', app, 'sam')
    const first = await account()
    expect(first).toMatchObject({ ok: true, name: expect.stringMatching(/Mia Member|^mia(-member)?$|^member@acme\.test$|^fabrikam(_lamps)?$/i) })
    // a day later the token of most of them has ended, others give one without an end and nothing to renew it with, and nobody is asked again
    w.clock.at += DAY
    expect(await account()).toEqual(first)
    expect((await access.list('finance', 'sam')).find(({ connection }) => connection === app)?.state).toBe('ready')
    // nobody else gets in with it
    expect(await connector.account('finance', app, 'ada')).toMatchObject({ ok: false, code: 'no_person_access' })
    // a code counts once, and one with another secret never
    expect(await access.complete('finance', app, 'ben', { code: back.get('code')!, verifier: VERIFIER })).not.toEqual({ kind: 'connected' })
    expect(apps.state(service)).toBeDefined()
  }, 30_000)
}

test('notion: a token that has ended is renewed when the system refuses it, and one that was taken away ends the access', async () => {
  const connector = (await connectorsOf({ store: w.t.store, secretOf: async () => ({ value: DEV_NOTION.clientSecret, old: null }), people: access, fetch: send }).of('finance', 'notion')) as AppConnector
  const code = (await answerOf(await pageOf('notion'), 'mia')).get('code')!
  await access.complete('finance', 'notion', 'sam', { code, verifier: VERIFIER })
  await apps.do('notion', 'expire_tokens', {})
  sent = []
  expect(await connector.account('finance', 'notion', 'sam')).toMatchObject({ ok: true, name: expect.stringContaining('Mia Member') })
  expect(sent.filter(({ url }) => url.endsWith('/oauth/token')).map(({ body }) => JSON.parse(body).grant_type)).toEqual(['refresh_token'])
  await apps.do('notion', 'revoke', { person: 'mia' })
  expect(await connector.account('finance', 'notion', 'sam')).toMatchObject({ ok: false, code: 'no_person_access', message: expect.stringContaining('connect their account again') })
})
