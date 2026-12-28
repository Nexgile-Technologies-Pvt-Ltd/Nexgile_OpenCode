/** A service account that may work in the name of people (CNX-5): only of those on the list, whatever the made-up Google would allow it. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { type AppDescription, AppDescriptionSchema } from '@nexgile/agent-connectors/schema'
import { settingsText } from '@nexgile/agent-connectors/settings'
import { DEV_GOOGLE, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { googleOf } from '../../../../../../infra/dev/__tests__/fake-apps/google-help.ts'
import { type JsonObject, type ToolCall } from '../../../contracts/index.ts'
import { appSettingsProblem, createAppConnector, openApp, rightsLackingIn } from '../index.ts'

const DESK = 'service-desk@fabrikam.test'
const MIA = 'member@acme.test'
const PAGE = 'https://admin.google.com/ac/owl/domainwidedelegation'
const both = (text: string) => ({ en: text, de: text })
const right = (name: string) => `https://www.googleapis.com/auth/${name}`
const person = { type: 'string', format: 'email', title: 'In whose name' }
const labels = { type: 'array', items: { type: 'object', properties: { id: { type: 'string', title: 'Number' } }, required: ['id'] } }
const about = { version: '1', words: { en: [], de: [] }, docs: PAGE }

/** Two questions and a start, as Google has them. */
const MAIL: AppDescription = AppDescriptionSchema.parse({
  id: 'mail', name: 'Made-up Mail', group: 'office', short: both('Mail'), words: { en: [], de: [] }, docs: { url: PAGE, read: '2026-12-28' }, tried_with: 'made_up_service',
  addresses: { api: 'https://gmail.googleapis.com/gmail/v1', people: 'https://openidconnect.googleapis.com/v1' },
  sign_in: {
    key: { as: 'bearer', title: both('Token'), from: PAGE, rights: 'not_told' },
    service_account: { token_url: 'https://oauth2.googleapis.com/token', person: 'person', title: both('Key file'), from: PAGE, page: PAGE },
  },
  rights: { [right('gmail.labels')]: { title: both('Labels') }, [right('gmail.readonly')]: { title: both('Read mail') }, [right('gmail.modify')]: { title: both('Read and change mail'), includes: [right('gmail.readonly'), right('gmail.labels')] } },
  rights_page: 'https://console.cloud.google.com/auth/scopes',
  account: { request: { method: 'GET', at: 'people', path: '/userinfo' }, name: 'email', id: 'sub' },
  actions: {
    'find-labels': { ...about, title: both('Find labels'), changes: false, right: right('gmail.labels'), input: { type: 'object', properties: { person } }, output: labels, request: { method: 'GET', path: '/users/me/labels' }, answer: { list: 'labels' } },
    'find-mails': { ...about, title: both('Find mails'), changes: false, right: right('gmail.readonly'), input: { type: 'object', properties: { person } }, output: labels, request: { method: 'GET', path: '/users/me/messages' }, answer: { list: 'messages' } },
    'take-label': { ...about, title: both('Delete'), changes: true, undo: null, repeat: 'never', right: right('gmail.modify'), input: { type: 'object', properties: { person, label: { type: 'string', title: 'Label' } }, required: ['label'] }, output: { type: 'object', properties: {} }, request: { method: 'DELETE', path: '/users/me/labels/{label}' } },
  },
  starts: {
    'mail-came': {
      ...about, title: both('A mail came'), right: right('gmail.readonly'), input: { type: 'object', properties: { person } }, output: { type: 'object', properties: { id: { type: 'string', title: 'Number' }, at: { type: 'string', format: 'date-time', title: 'At' } }, required: ['id', 'at'] },
      ask: { every: '1m', id: '{id}', time: 'at', request: { method: 'GET', path: '/users/me/messages', query: { q: 'after:2020 ${run.since}' } }, answer: { list: 'messages' } },
    },
  },
})
const ALL = { 'gmail.modify': true, 'gmail.labels': true, 'gmail.readonly': true }

const apps = await startFakeApps({ port: 0 })
const google = googleOf(() => apps)
afterAll(() => apps.stop())
let secret: string
const asked: Array<{ path: string; claims?: { sub: string; scope: string; iss: string } }> = []
beforeEach(async () => {
  apps.reset()
  await entered(...Object.keys(ALL))
  secret = JSON.stringify(await google.newKey())
  asked.length = 0
})
const entered = (...names: string[]) => apps.do('google', 'service_account', { delegated_scopes: names })
const to = (more: JsonObject = {}, own: { secret?: string; people?: string[] } = {}) => {
  const settings = { app: 'mail', sign_in: { service_account: { acts_for: own.people ?? [DESK, 'Member@Acme.test'] } }, made_up: apps.url, ...more } as JsonObject
  return createAppConnector({
    apps: { mail: MAIL }, connectionOf: async () => ({ settings, secret: own.secret ?? secret, scope: null }),
    fetch: (async (address: string, init: RequestInit) => {
      const assertion = typeof init.body === 'string' ? new URLSearchParams(init.body).get('assertion') : null
      asked.push({ path: new URL(address).pathname, ...(assertion !== null && { claims: JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()) }) })
      return fetch(address, init)
    }) as unknown as typeof fetch,
  })
}
const callOf = (action: string, input: JsonObject = {}, more: Partial<ToolCall> = {}): ToolCall => ({
  areaId: 'office', connection: 'desk', operation: { app: 'mail', action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000, ...more,
})
const labelOf = async (mail: string) => ((await google.call(await google.asService(mail, 'gmail.labels'), 'POST', 'gmail.googleapis.com/gmail/v1/users/me/labels', { name: `of ${mail}` })).body as { id: string }).id
const ids = (outcome: { kind: string }) => ('output' in outcome ? (outcome.output as Array<{ id: string }>).map(({ id }) => id) : [])

describe('in whose name', () => {
  test('of the first on the list when nobody is named, and of anybody else on it, however the address is written', async () => {
    const [ofDesk, ofMia] = [await labelOf(DESK), await labelOf(MIA)]
    const connector = to()
    const [first, second] = [ids(await connector.read(callOf('find-labels'))), ids(await connector.read(callOf('find-labels', { person: MIA.toUpperCase() })))]
    expect([first.includes(ofDesk), first.includes(ofMia), second.includes(ofDesk), second.includes(ofMia)]).toEqual([true, false, false, true])
    expect(asked.flatMap(({ claims }) => (claims ? [[claims.iss, claims.sub]] : []))).toEqual([[DEV_GOOGLE.serviceAccount, DESK], [DEV_GOOGLE.serviceAccount, 'Member@Acme.test']])
  })

  test('never of somebody who is not on the list, although Google would allow it: nothing leaves', async () => {
    // it is possible over there
    await google.asService('editor@acme.test', 'gmail.modify')
    for (const other of ['editor@acme.test', 'invoices@fabrikam.test', `${DESK},editor@acme.test`, `editor@acme.test ${DESK}`, DEV_GOOGLE.serviceAccount]) {
      expect(await to().read(callOf('find-labels', { person: other }))).toMatchObject({ kind: expect.stringMatching(/^(not_sent|refused)$/), code: expect.stringMatching(/^(value_not_allowed|bad_input)$/) })
      expect(await to().write(callOf('take-label', { person: other, label: 'x' }))).toMatchObject({ kind: 'not_sent', code: expect.stringMatching(/^(value_not_allowed|bad_input)$/) })
    }
    expect(await to().happened({ areaId: 'office', connection: 'desk', app: 'mail', start: 'mail-came', version: '1', since: new Date(), until: new Date(), chosen: { person: 'editor@acme.test' } })).toMatchObject({ ok: false, code: 'value_not_allowed' })
    expect(asked).toEqual([])
  })

  test('two hundred calls for two people at once never mix, and each of them asks once for a token', async () => {
    const [ofDesk, ofMia] = [await labelOf(DESK), await labelOf(MIA)]
    const connector = to()
    const got = await Promise.all(Array.from({ length: 200 }, async (_, index) => [index % 2, ids(await connector.read(callOf('find-labels', { person: index % 2 === 0 ? DESK : MIA })))] as const))
    for (const [isMia, labels] of got) expect([labels.includes(ofDesk), labels.includes(ofMia)]).toEqual(isMia ? [false, true] : [true, false])
    expect(asked.filter(({ claims }) => claims).length).toBe(2)
  }, 20_000)

  test('an account that is no service account works in no other name', async () => {
    const token = await google.asPerson('mia', 'openid', 'userinfo.email', 'gmail.labels')
    const connector = to({ sign_in: 'key' }, { secret: token })
    expect((await connector.read(callOf('find-labels'))).kind).toBe('done')
    expect((await connector.read(callOf('find-labels', { person: MIA }))).kind).toBe('done')
    expect(await connector.read(callOf('find-labels', { person: DESK }))).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed', message: expect.stringContaining('works with one account') })
  })
})

describe('what it may do', () => {
  const PLACE = `An administrator of Made-up Mail gives it here: ${PAGE}`
  test('each action asks for its own right alone, or for the larger one that the connection has in its place', async () => {
    const scopes = async (actions: string[], action: string) => {
      asked.length = 0
      await to({ actions, starts: [] }).read(callOf(action))
      return asked[0]!.claims!.scope
    }
    expect(await scopes(['find-labels', 'find-mails'], 'find-labels')).toBe(right('gmail.labels'))
    // the administrator enters the fewest rights, and Google compares the words
    expect(await scopes(['find-labels', 'find-mails', 'take-label'], 'find-labels')).toBe(right('gmail.modify'))
  })

  test('a right that nobody entered is named, with the page for it, and it is no matter of signing in again', async () => {
    await entered('gmail.labels')
    const connector = to({ actions: ['find-labels', 'find-mails'], starts: [] })
    expect((await connector.read(callOf('find-labels'))).kind).toBe('done')
    expect(await connector.read(callOf('find-mails'))).toEqual({ kind: 'not_sent', code: 'right_missing', message: `The service account of this connection may not do this in Made-up Mail. It needs the right "Read mail" (${right('gmail.readonly')}). ${PLACE}` })
  })

  test('the look at the account says which rights are missing, and a test also for whom there is no access', async () => {
    await entered('gmail.labels')
    const settings = { actions: ['find-labels', 'find-mails'], starts: [] }
    const looked = await to(settings, { people: [DESK, 'nobody@fabrikam.test'] }).account('office', 'desk', null)
    expect(looked).toEqual({ ok: true, name: DESK, id: DESK, granted: right('gmail.labels') })
    const open = openApp({ app: 'mail', sign_in: { service_account: { acts_for: [DESK] } }, ...settings }, { mail: MAIL })!
    expect(rightsLackingIn(open, right('gmail.labels'))).toEqual({ system: 'Made-up Mail', rights: [{ right: right('gmail.readonly'), title: both('Read mail') }], page: PAGE })
    await entered('gmail.labels', 'gmail.readonly')
    const { test: result } = await to(settings, { people: [DESK, 'nobody@fabrikam.test', MIA] }).tested({ areaId: 'office', connection: 'desk', forPerson: null })
    expect(result.steps.find(({ state }) => state === 'no')).toMatchObject({ code: 'people_missing', message: expect.stringContaining('not in the name of "nobody@fabrikam.test".') })
    const { test: good } = await to(settings).tested({ areaId: 'office', connection: 'desk', forPerson: null })
    expect(good.steps.filter(({ state }) => state === 'no')).toEqual([])
  })

  test('a key that was taken back, another file, and a person who has left say what is wrong, and never the key', async () => {
    const wrong = async (own: { secret?: string; people?: string[] } = {}) => {
      const outcome = await to({}, own).read(callOf('find-labels'))
      expect(JSON.stringify(outcome)).not.toContain((JSON.parse(secret) as { private_key: string }).private_key.slice(40, 80))
      return outcome
    }
    expect(await wrong({ people: ['nobody@fabrikam.test'] })).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed', message: expect.stringContaining('no access in the name of "nobody@fabrikam.test" (invalid_grant)') })
    await apps.do('google', 'service_account', { without_keys: true })
    expect(await wrong()).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed', message: expect.stringContaining('its key was taken back') })
    secret = JSON.stringify(await google.newKey())
    expect((await wrong()).kind).toBe('done')
    await apps.do('google', 'service_account', { disabled: true })
    expect(await to().account('office', 'desk', null)).toMatchObject({ ok: false, code: 'sign_in_needed', message: expect.stringContaining('(disabled_client)') })
    for (const file of ['no file', '{}', '{"type":"service_account"}']) expect(await wrong({ secret: file })).toMatchObject({ kind: 'not_sent', code: 'bad_secret' })
  })
})

test('the settings need a list, and the description a field in every action', () => {
  const problem = (sign_in: unknown) => appSettingsProblem({ app: 'mail', sign_in }, { mail: MAIL })
  expect(problem({ service_account: { acts_for: [DESK] } })).toBeNull()
  expect(problem({ service_account: { acts_for: [] } })).toContain('Name at least one person or mailbox.')
  expect(problem({ service_account: {} })).not.toBeNull()
  for (const one of ['*', '@acme.test', 'acme.test', 'a@b@c', 'a b@acme.test', 'a@acme.test, b@acme.test']) expect(problem({ service_account: { acts_for: [one] } })).toContain('Write the address of a person or a mailbox')
  expect(problem({ person: { client_id: 'c' } })).toBe('"sign_in": Made-up Mail does not sign in like this. It takes key or { service_account: { acts_for: [...] } }.')
  expect(settingsText(MAIL, { name: 'desk', way: 'service_account' })).toContain('    sign_in: { service_account: { acts_for: [service-desk@example.com] } }\n  secret: { env: DESK_KEY }')
  const without = structuredClone(MAIL) as unknown as { actions: Record<string, { input: { properties: object; required?: string[] } }> }
  without.actions['find-labels']!.input.properties = {}
  without.actions['take-label']!.input.required = ['label', 'person']
  const said = AppDescriptionSchema.safeParse(without)
  expect(said.error!.issues.map(({ path }) => path.join('.'))).toEqual(['actions.find-labels.input.person', 'actions.take-label.input.person'])
})
