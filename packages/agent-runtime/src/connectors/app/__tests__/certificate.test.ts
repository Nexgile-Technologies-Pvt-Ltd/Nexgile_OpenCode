/** A program that shows who it is with a certificate (CNX-8), at the two kinds of systems: Salesforce, where it works as one account, and Microsoft Entra, where it works as itself. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { APPS } from '@nexgile/agent-connectors/all'
import { type AppDescription, AppDescriptionSchema } from '@nexgile/agent-connectors/schema'
import { agreePage, exampleSettings, isKeyMadeThere, setUpPage, settingsText, waysOf } from '@nexgile/agent-connectors/settings'
import { DEV_ENTRA, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { DEV_DOCUSIGN, docusignUser } from '../../../../../../infra/dev/fake-apps/docusign.ts'
import { DEV_SALESFORCE } from '../../../../../../infra/dev/fake-apps/salesforce.ts'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { appSettingsProblem, createAppConnector, openApp } from '../index.ts'

/** A key and its certificate, made with the command that the page for administrators shows. */
function madeUpCertificate(): { certificate: string; privateKey: string } {
  const pem = execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '30', '-subj', '/CN=agents', '-keyout', '-', '-out', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  const [privateKey, certificate] = ['PRIVATE KEY', 'CERTIFICATE'].map((name) => new RegExp(`-----BEGIN ${name}-----[^]*?-----END ${name}-----\\n`).exec(pem.replaceAll('\r\n', '\n'))![0])
  return { certificate: certificate!, privateKey: privateKey! }
}

const both = (text: string) => ({ en: text, de: text })
const PAGE = 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps'
const TOKEN_URL = 'https://login.microsoftonline.com/${settings.tenant}/oauth2/v2.0/token'
/** One question, as Microsoft has it. */
const PEOPLE: AppDescription = AppDescriptionSchema.parse({
  id: 'people', name: 'Made-up People', group: 'office', short: both('People'), words: { en: [], de: [] }, docs: { url: PAGE, read: '2026-12-28' }, tried_with: 'made_up_service',
  settings: { tenant: { title: both('Tenant'), pattern: '^[0-9a-f-]{36}$', example: DEV_ENTRA.tenantId } },
  addresses: { api: 'https://graph.microsoft.com/v1.0' },
  sign_in: { certificate: { token_url: TOKEN_URL, as: 'client', algorithm: 'PS256', certificate_as: 'x5t#S256', scope: 'https://graph.microsoft.com/.default', told_in: 'nowhere', page: PAGE } },
  rights: { 'User.Read.All': { title: both('Read people') } },
  rights_page: 'https://entra.microsoft.com/',
  account: { request: { method: 'GET', path: '/users/member@acme.test' }, name: 'displayName', id: 'id' },
  actions: {
    'read-person': {
      version: '1', title: both('Read a person'), words: { en: [], de: [] }, docs: PAGE, changes: false, right: 'User.Read.All', input: { type: 'object', properties: { person: { type: 'string', title: 'Address' } }, required: ['person'] },
      output: { type: 'object', properties: { displayName: { type: 'string', title: 'Name' } }, required: ['displayName'] }, request: { method: 'GET', path: '/users/{person}' },
    },
  },
})

const apps = await startFakeApps({ port: 0 })
afterAll(() => apps.stop())
let secret: string
let asked: Array<{ path: string; form: URLSearchParams | null }> = []
beforeEach(async () => {
  apps.reset()
  secret = ((await apps.do('salesforce', 'certificate')) as { private_key: string }).private_key
  asked = []
})
const SITE = { site: DEV_SALESFORCE.site }
const MIA = 'member@acme.test'
const signedInAs = (user: string, client_id: string = DEV_SALESFORCE.clientId) => ({ certificate: { client_id, user } })
const to = (settings: JsonObject, held: string | null = secret) =>
  createAppConnector({
    apps: { ...APPS, people: PEOPLE }, connectionOf: async () => ({ settings: { made_up: apps.url, ...settings }, secret: held }),
    fetch: (async (address: string, init: RequestInit) => {
      asked.push({ path: new URL(address).pathname, form: typeof init.body === 'string' && /token$/.test(address) ? new URLSearchParams(init.body) : null })
      return fetch(address, init)
    }) as unknown as typeof fetch,
  })
const crm = (user = MIA, held: string | null = secret) => to({ app: 'salesforce', sign_in: signedInAs(user), fields: SITE }, held)
const call = (app: string, action: string, input: JsonObject): ToolCall => ({ areaId: 'finance', connection: 'crm', operation: { app, action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000 })
const cases = call('salesforce', 'find-cases', { status: 'New' })
const claimsIn = (form: URLSearchParams, name: string) => { const [head, body] = form.get(name)!.split('.').map((part) => { try { return JSON.parse(Buffer.from(part, 'base64url').toString()) as JsonObject } catch { return {} } }); return { head: head!, body: body! } }
const tokensAsked = () => asked.flatMap(({ form }) => (form === null ? [] : [form]))

describe('as one account that an administrator has allowed', () => {
  test('the token is the permission, holds for three minutes, and one access serves many calls', async () => {
    const connector = crm()
    const [one, two] = [await connector.read(cases), await connector.read(cases)]
    expect([one.kind, two.kind]).toEqual(['done', 'done'])
    expect(tokensAsked()).toHaveLength(1)
    const [form] = tokensAsked()
    expect([...form!.keys()].sort()).toEqual(['assertion', 'grant_type'])
    expect(form!.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    const { head, body } = claimsIn(form!, 'assertion')
    expect(head.alg).toBe('RS256')
    expect(body).toMatchObject({ iss: DEV_SALESFORCE.clientId, sub: MIA, aud: `https://${DEV_SALESFORCE.site}.my.salesforce.com` })
    expect(Number(body.exp) - Number(body.iat)).toBe(180)
    expect(JSON.stringify([one, two])).not.toContain('PRIVATE KEY')
  })
  test('it works with the rights of this account and no others', async () => {
    const made = await crm('viewer@acme.test').write({ ...call('salesforce', 'make-case', { subject: 'A new one' }), attemptId: 'r/make', key: 'r/make' })
    expect(made).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect((apps.state('salesforce') as { cases: Array<{ Subject: string }> }).cases.some(({ Subject }) => Subject === 'A new one')).toBe(false)
  })
  test('an access that has ended is renewed with another token, without anybody', async () => {
    const connector = crm()
    await connector.read(cases)
    apps.fault({ fault: 'token_ended', service: 'salesforce' })
    expect((await connector.read(cases)).kind).toBe('done')
    const numbers = tokensAsked().map((form) => claimsIn(form, 'assertion').body.jti)
    expect(numbers).toHaveLength(2)
    expect(new Set(numbers).size).toBe(2)
  })
  test('the test of the connection says whose account it is, and what is wrong with a key or an account', async () => {
    const tested = async (user?: string, held?: string | null) => {
      const { test: { ok, steps }, account } = await crm(user, held === undefined ? secret : held).tested({ areaId: 'finance', connection: 'crm', forPerson: null })
      return { ok, states: steps.map(({ state, code }) => code ?? state), account, words: JSON.stringify(steps) }
    }
    expect(await tested()).toMatchObject({ ok: true, account: { ok: true, name: MIA } })
    // nobody has allowed this account to the program over there
    expect(await tested('nobody@acme.test')).toMatchObject({ ok: false, account: { ok: false, code: 'sign_in_needed' } })
    const other = ((await apps.openWorld({}).do('salesforce', 'certificate')) as { private_key: string }).private_key
    const wrong = await tested(MIA, other)
    expect(wrong).toMatchObject({ ok: false, account: { ok: false, code: 'sign_in_needed' } })
    expect(wrong.words).not.toContain(other.slice(40, 100))
    // in the words of the page, where nothing is called "signed"
    expect(wrong.account).toMatchObject({ message: expect.stringContaining('The client, its key, or the account as which it works in the settings of the connection may be wrong.') })
    for (const held of ['no key', '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----', madeUpCertificate().certificate]) expect(await tested(MIA, held)).toMatchObject({ ok: false, account: { ok: false, code: 'bad_secret' } })
    expect((await tested(MIA, null)).ok).toBe(false)
  })
})

describe('as the program itself', () => {
  const mine = madeUpCertificate()
  const settings = { app: 'people', sign_in: { certificate: { client_id: DEV_ENTRA.connections.clientId } }, fields: { tenant: DEV_ENTRA.tenantId } }
  const person = call('people', 'read-person', { person: MIA })
  test('the token stands for the secret and names the certificate, from one text with both or from two', async () => {
    await apps.do('microsoft', 'certificate', { pem: mine.certificate })
    for (const held of [`${mine.privateKey}\n${mine.certificate}`, JSON.stringify({ certificate: mine.certificate, key: mine.privateKey })]) {
      asked = []
      expect(await to(settings, held).read(person)).toMatchObject({ kind: 'done', output: { displayName: expect.any(String) } })
      const [form] = tokensAsked()
      expect([form!.get('grant_type'), form!.get('client_id'), form!.has('client_secret'), form!.get('scope')]).toEqual(['client_credentials', DEV_ENTRA.connections.clientId, false, 'https://graph.microsoft.com/.default'])
      const { head, body } = claimsIn(form!, 'client_assertion')
      expect([head.alg, typeof head['x5t#S256'], body.iss, body.sub]).toEqual(['PS256', 'string', DEV_ENTRA.connections.clientId, DEV_ENTRA.connections.clientId])
      // the address as the real system has it, not the one of the made-up copy
      expect(body.aud).toBe(TOKEN_URL.replace('${settings.tenant}', DEV_ENTRA.tenantId))
    }
  })
  test('a certificate that the system does not know is refused, and a key alone names none', async () => {
    expect(await to(settings, `${mine.privateKey}\n${mine.certificate}`).read(person)).toMatchObject({ code: 'sign_in_needed', message: expect.stringContaining('The client or its key in the settings of the connection may be wrong.') })
    expect(await to(settings, mine.privateKey).read(person)).toMatchObject({ kind: 'not_sent', code: 'bad_secret' })
  })
})

test('the settings name the account where there is one, and nowhere else', () => {
  const problem = (app: string, sign_in: unknown, fields: JsonObject) => appSettingsProblem({ app, sign_in, fields }, { ...APPS, people: PEOPLE })
  expect(problem('salesforce', signedInAs(MIA), SITE)).toBeNull()
  expect(problem('salesforce', { certificate: { client_id: 'c' } }, SITE)).toContain('"sign_in.certificate.user": is missing: User name of the account')
  const tenant = { tenant: DEV_ENTRA.tenantId }
  expect(problem('people', { certificate: { client_id: 'c' } }, tenant)).toBeNull()
  expect(problem('people', signedInAs(MIA), tenant)).toContain('works as itself')
  expect(problem('people', 'key', tenant)).toContain('It takes { certificate: { client_id: ... } }.')
  expect(problem('salesforce', 'key', SITE)).toContain('{ certificate: { client_id: ..., user: ... } }')
  expect(problem('todoist', { certificate: { client_id: 'c' } }, {})).toContain('does not sign in like this')
  expect(openApp({ app: 'people', sign_in: { certificate: { client_id: 'c' } }, fields: tenant }, { people: PEOPLE })?.sign_in).toMatchObject({ oauth: { signed: { as: 'client' } } })
  // where the rights stand in the signed text, they stand nowhere else
  const { oauth } = openApp({ app: 'docusign', sign_in: signedInAs(docusignUser('mia'), DEV_DOCUSIGN.clientId), fields: { host: DEV_DOCUSIGN.host, sign_in: DEV_DOCUSIGN.signIn, account: DEV_DOCUSIGN.account } }, APPS)!.sign_in as { oauth: { scope?: string; signed: { claims?: object } } }
  expect([oauth.scope, oauth.signed.claims]).toEqual([undefined, { scope: 'signature impersonation' }])
})
test('the lines to copy and the page to go to', () => {
  expect(waysOf(PEOPLE)).toEqual(['certificate'])
  expect(exampleSettings(PEOPLE).sign_in).toEqual({ certificate: { client_id: 'the-id-of-your-program' } })
  expect(settingsText(APPS.salesforce!, { name: 'crm', way: 'certificate' })).toContain('    sign_in: { certificate: { client_id: the-id-of-your-program, user: agents@example.com } }\n')
  expect(settingsText(APPS.salesforce!, { name: 'crm', way: 'certificate' })).toEndWith('  secret: { env: CRM_KEY }')
  expect(setUpPage(PEOPLE, 'certificate').address).toBe(PAGE)
  expect(setUpPage(APPS.salesforce!, 'certificate')).toEqual(setUpPage(APPS.salesforce!, 'program'))
})
test('Docusign makes the key itself, and its user agrees at an address that the page can make', () => {
  const { docusign, salesforce, github } = APPS
  expect([docusign!, salesforce!, github!].map((app) => isKeyMadeThere(app, 'certificate'))).toEqual([true, false, true])
  expect(isKeyMadeThere(docusign!, 'area')).toBeFalse()
  const own = { host: 'na3.docusign.net', sign_in: 'account.docusign.com', account: '7f09961a-a22e-4ea2-8395-aaaaaaaaaaaa' }
  const callback = 'https://agents.example.com/runtime/connect/callback'
  const ofPage = (more: { own?: Record<string, string>; client?: string; madeUp?: string }) => agreePage(docusign!, { own, client: 'a b&scope=all', callback, ...more })
  // https://developers.docusign.com/platform/auth/jwt-get-token, step 1
  const { address, isExample } = ofPage({})!
  expect(isExample).toBeFalse()
  expect(new URL(address).origin + new URL(address).pathname).toBe('https://account.docusign.com/oauth/auth')
  // what somebody types as the client stays the client
  expect([...new URL(address).searchParams]).toEqual([['response_type', 'code'], ['scope', 'signature impersonation'], ['client_id', 'a b&scope=all'], ['redirect_uri', callback]])
  expect(ofPage({ madeUp: 'http://127.0.0.1:4154/' })!.address).toStartWith('http://127.0.0.1:4154/account.docusign.com/oauth/auth?')
  // nobody is sent to an address before it is whole and leads to the host of the sign-in
  for (const wrong of [{ client: '' }, { own: {} }, { own: { ...own, sign_in: '' } }, { own: { ...own, sign_in: 'docusign.example/x?y=' } }]) {
    const example = ofPage(wrong)!
    expect(example.isExample).toBeTrue()
    expect(example.address).toStartWith('https://account.docusign.com/oauth/auth?')
    expect(example.address).toContain('client_id=the-id-of-your-program&')
  }
  // the number of the account does not stand in it
  expect(ofPage({ own: { ...own, account: '' } })!.isExample).toBeFalse()
  expect(agreePage(salesforce!, { client: 'x', callback })).toBeNull()
})
