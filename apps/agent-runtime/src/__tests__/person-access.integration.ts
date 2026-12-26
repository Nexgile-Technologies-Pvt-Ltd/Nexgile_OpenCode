/**
 * A person connects their own account of a business system (GTW-7): a browser goes the whole way through the pages of this program, the
 * sign-in of the company and the page of a made-up service desk, and a run that waited for it goes on.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_SERVICELY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { startFakeSignIn, type FakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import type { Program } from '../program.ts'
import { TestBrowser, type Visit } from './browser.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const { oauth, users } = DEV_SERVICELY
const AREA = '/api/v1/areas/finance'
const MINE = `${AREA}/my-connections/desk`

const head = (id: string, connection: string) => `id: ${id}
title: An incident of the service desk
connection: ${connection}
state: approved
source: { kind: service, ref: servicely }
owner: role:shop-lead
valid: { from: 2026-01-01, until: null }
`
/** What stands on it is the order of the package `orders`. The workflow `own` opens an incident with the account of the person, and `itself` with the account of the agents. */
const files = (): Record<string, string> => {
  const made: Record<string, string> = {}
  for (const [id, connection] of [['own', 'desk'], ['itself', 'desk-of-agents']] as const) {
    made[`workflows/${id}.yaml`] = `id: ${id}
title: Open an incident
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }
steps:
  - { id: open, title: Open it, kind: action, action: open-${id}, with: { text: "\${input.order}" }, on_failure: stop }
  - { id: done, title: Done, kind: end, result: taken }
deadline: 30d
`
    made[`ontology/actions/open-${id}.yaml`] = `${head(`open-${id}`, connection)}object: incident
call: { method: POST, path: /api/now/table/incident, body: { short_description: "\${input.text}" } }
input: { type: object, properties: { text: { type: string, maxLength: 100 } }, required: [text] }
effect: final
undo: null
key: ["\${input.text}"]
key_sent_as: none
check: { read: find-${id}, expect: "len(\${output.result}) > 0" }
limit: { max: none, reason: The desk counts them itself }
approval: { when: never, reason: Everybody may open one }
`
    made[`ontology/reads/find-${id}.yaml`] = `${head(`find-${id}`, connection)}call: { method: GET, path: /api/now/table/incident, query: { sysparm_query: "short_description=\${input.text}", sysparm_fields: number } }
input: { type: object, properties: { text: { type: string, maxLength: 100 } }, required: [text] }
output: { type: object, properties: { result: { type: array, maxItems: 100, items: { type: object, properties: { number: { type: string } }, required: [number] } } }, required: [result] }
`
  }
  made['ontology/objects/incident.yaml'] = `${head('incident', 'x').replace('connection: x\n', '')}description: Something that somebody cannot do.
key: [number]
fields: { number: { type: string } }
`
  made['connections.yaml'] = 'connections:\n  desk: { kind: http, title: Service desk, access: person }\n  desk-of-agents: { kind: http, title: Service desk, access: itself }\n'
  made['policies/desk.cedar'] = 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\n'
  return made
}

let service: FakeSignIn
let desk: FakeBusiness
let proxy: ReturnType<typeof Bun.serve>
let t: TestInstallation
let program: Program
let address: string
/** What the token service of the desk answers in place of its own answer. */
let instead: (() => Response) | null
/** How many seconds a token of the desk holds, as it says. */
let seconds: number | null

beforeAll(async () => {
  let behind = ''
  proxy = Bun.serve({
    port: 0,
    hostname: 'localhost',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const isToken = pathname === oauth.tokenPath
      if (isToken && instead) return instead()
      const answer = await fetch(`${isToken ? desk.urls.servicely : behind}${pathname}${search}`, { method: request.method, headers: request.headers, body: await request.arrayBuffer().then((body) => (body.byteLength ? body : undefined)), redirect: 'manual', decompress: false })
      return isToken && seconds !== null && answer.ok ? Response.json({ ...((await answer.json()) as object), expires_in: seconds }) : answer
    },
  })
  address = `http://localhost:${proxy.port}/tools/agents`
  ;[service, desk] = await Promise.all([
    startFakeSignIn({ clientId: 'agents', clientSecret: 'hidden-word', license: null, users: [{ email: users['mia.member'].email, name: 'Mia Member' }, { email: users['eddie.editor'].email, name: 'Eddie Editor' }, { email: 'new@acme.test', name: 'Nora New' }] }),
    startFakeBusiness({ port: 0 }),
  ])
  const url = desk.urls.servicely
  t = await createInstallation((text) =>
    text
      .replace('https://tools.example.com/agents', address)
      .replace('https://sign-in.example.com', service.issuer)
      .replace(
        '    roles:\n      administrator: { people: [owner@acme.test] }\n',
        `    connections:
      desk: { kind: http, settings: { url: "${url}", sign_in: { person: { authorize_url: "${url}${oauth.authorizePath}", token_url: "http://localhost:${proxy.port}${oauth.tokenPath}", client_id: ${oauth.clientId}, client_in: body } } }, secret: { env: DESK_CLIENT } }
      desk-of-agents: { kind: http, settings: { url: "${url}", sign_in: { basic: { user: svc.agents } } }, secret: { env: DESK_AGENTS } }
    roles:
      administrator: { people: [owner@acme.test] }
      operator: { people: [${users['mia.member'].email}, ${users['eddie.editor'].email}] }
`,
      ),
  )
  program = await t.start({ fetch: (url, init) => fetch(url, init), env: { ...t.env, DESK_CLIENT: oauth.clientSecret, DESK_AGENTS: users['svc.agents'].password } })
  behind = program.url
  await activate(program, files())
  const admin = await addPerson(program, 'Olivia', { finance: ['administrator'] })
  for (const [workflow, connections] of [['own', { desk: 'desk' }], ['itself', { 'desk-of-agents': 'desk-of-agents' }]] as const) {
    const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    expect((await call(program, admin, 'PUT', `${AREA}/identities/workflow/orders/${workflow}`, { sponsor: admin.id, until: day, connections })).status).toBe(200)
  }
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([proxy?.stop(true), service?.close(), desk?.stop()])
})
beforeEach(() => {
  instead = null
  seconds = null
})

const connectPage = `/connect?${new URLSearchParams({ area: 'finance', connection: 'desk' })}`
const formOf = ({ text }: Visit): string => new URL(/<form method="post" action="([^"]+)">/.exec(text)![1]!.replaceAll('&#38;', '&'), address).href
/** The person is known to the sign-in service of the company: there they pick who they are. */
async function openAs(email: string, page = connectPage, browser = new TestBrowser()): Promise<{ browser: TestBrowser; visit: Visit }> {
  const atService = (url: string) => url.startsWith(`${service.issuer}/authorize`)
  const { url } = await browser.open(`${address}${page}`, atService)
  return { browser, visit: await browser.open(atService(url) ? `${url}&login_hint=${encodeURIComponent(email)}` : url) }
}
/** Presses the button of the page and comes to the page of the service desk. */
async function press(browser: TestBrowser, visit: Visit, headers: Record<string, string> = { origin: new URL(address).origin }): Promise<{ status: number; to: string }> {
  const response = await browser.send(formOf(visit), { method: 'POST', headers })
  return { status: response.status, to: response.headers.get('location') ?? '' }
}
/** The whole way of a person who agrees with this account of the desk. */
async function connect(browser: TestBrowser, visit: Visit, account: string): Promise<Visit> {
  const { status, to } = await press(browser, visit)
  expect([status, to.startsWith(`${desk.urls.servicely}${oauth.authorizePath}?`)]).toEqual([303, true])
  return browser.open(`${to}&user=${account}`)
}
/** A route of the program, called by the page of this browser. */
async function ask(browser: TestBrowser, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await browser.send(`${address}${path}`, { method, headers: { origin: new URL(address).origin, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const text = await response.text()
  return { status: response.status, body: text === '' ? null : JSON.parse(text) }
}
const stateOf = async (browser: TestBrowser) => (await ask(browser, 'GET', `${AREA}/my-connections`)).body.connections
async function start(browser: TestBrowser, workflow: 'own' | 'itself', text: string): Promise<string> {
  const { status, body } = await ask(browser, 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { order: text }, inMyName: true })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const runOf = async (browser: TestBrowser, runId: string) => (await ask(browser, 'GET', `${AREA}/runs/${runId}`)).body
async function comesTo(browser: TestBrowser, runId: string, state: string, withinMs = 10_000): Promise<void> {
  let run: any
  await until(`the run is ${state}`, async () => (run = await runOf(browser, runId)).state === state, withinMs).catch(async (err: Error) => {
    const { body } = await ask(browser, 'GET', `${AREA}/runs/${runId}/events`)
    throw new Error(`${err.message}. It is ${run.state}: ${JSON.stringify(body.events.slice(-3))}`)
  })
}
/** Who opened the incidents with this text, as the service desk itself says. */
async function openedBy(text: string): Promise<string[]> {
  const query = new URLSearchParams({ sysparm_query: `short_description=${text}`, sysparm_fields: 'opened_by', sysparm_display_value: 'true' })
  const response = await fetch(`${desk.urls.servicely}/api/now/table/incident?${query}`, { headers: { authorization: `Basic ${btoa(`adam.admin:${users['adam.admin'].password}`)}` } })
  return ((await response.json()) as { result: Array<{ opened_by: { display_value: string } }> }).result.map(({ opened_by }) => opened_by.display_value)
}

test('from the question of a waiting run through all pages: the person agrees, the run goes on, and the desk sees the person and not a program', async () => {
  const { browser, visit } = await openAs(users['mia.member'].email)
  // nobody was signed in: over the sign-in and back to the same page
  expect(visit).toMatchObject({ status: 200, url: `${address}${connectPage}` })
  expect(visit.text).toContain('<h1>Connect your account</h1>')
  expect(await stateOf(browser)).toEqual([{ connection: 'desk', state: 'none', connectedAt: null }])

  // the form of its start says for what it needs a person, and that of the other one says that it needs nobody
  const formOfStart = async (workflow: string) => (await ask(browser, 'GET', `${AREA}/starts/orders.${workflow}.by-hand/form`)).body
  expect((await formOfStart('own')).needsPerson).toEqual({ connections: [{ id: 'desk', title: 'Service desk' }], limits: [] })
  expect(await formOfStart('itself')).toMatchObject({ workflow: 'itself', needsPerson: null })

  const runId = await start(browser, 'own', 'The scanner is broken')
  await comesTo(browser, runId, 'waiting')
  expect(await openedBy('The scanner is broken')).toEqual([])
  // whoever looks at the run reads the name of who is asked, and not a number
  const { id: miaId, name } = (await ask(browser, 'GET', '/api/v1/me')).body
  expect((await ask(browser, 'GET', `${AREA}/runs/${runId}`)).body.waitsFor).toMatchObject([{ about: 'question', role: `person:${miaId}`, people: [name] }])
  const events = `${AREA}/runs/${runId}/events`
  const last = (await ask(browser, 'GET', events)).body.events.at(-1)
  expect(last.event).toMatchObject({ type: 'question.asked', role: `person:${miaId}` })
  // also when nothing else in the answer is about her
  expect((await ask(browser, 'GET', `${events}?after=${last.number - 1}`)).body).toMatchObject({ events: [{ number: last.number }], people: { [miaId]: name } })
  const { entries } = (await ask(browser, 'GET', `${AREA}/inbox`)).body
  expect(entries).toMatchObject([{ kind: 'question', title: 'Connect your account of desk' }])
  const question = (await ask(browser, 'GET', `${AREA}/questions/${entries[0].id}`)).body
  const link = /http:\S+/.exec(JSON.parse(JSON.stringify(question)).text)![0]
  expect(link).toBe(`${address}${connectPage}`)
  // the page of the question has a button for it
  expect(question).toMatchObject({ state: 'open', connects: 'desk', you: { may: true } })

  const end = await connect(browser, await browser.open(link), 'mia.member')
  expect([end.status, end.url.startsWith(`${address}/connect/callback?`)]).toEqual([200, true])
  expect(end.text).toContain('<h1>Your account is connected</h1>')
  await comesTo(browser, runId, 'done')
  expect(await openedBy('The scanner is broken')).toEqual(['Mia Member'])
  expect((await ask(browser, 'GET', `${AREA}/inbox`)).body.entries).toEqual([])
  expect((await ask(browser, 'GET', `${AREA}/questions/${entries[0].id}`)).body).toMatchObject({ state: 'answered', connects: null })
  expect(await stateOf(browser)).toEqual([{ connection: 'desk', state: 'ready', connectedAt: expect.stringMatching(/Z$/) }])
  expect((await browser.open(link)).text).toContain('Your account is connected since')

  // the same work with the account of the agents, although a person has started it in their name
  const itself = await start(browser, 'itself', 'The door is open')
  await comesTo(browser, itself, 'done')
  expect(await openedBy('The door is open')).toEqual(['Agents Integration'])

  // taken back: the next call is refused, and nobody is asked
  expect((await ask(browser, 'DELETE', MINE)).status).toBe(204)
  expect((await ask(browser, 'DELETE', MINE)).status).toBe(404)
  const refused = await start(browser, 'own', 'The lamp is broken')
  await comesTo(browser, refused, 'failed')
  expect((await runOf(browser, refused)).error).toEqual({ code: 'no_access', step: 'open' })
  expect(await openedBy('The lamp is broken')).toEqual([])
  expect(await stateOf(browser)).toMatchObject([{ state: 'taken_back' }])

  // no token, no code and no secret of the client is in the log
  const log = JSON.stringify(t.lines)
  for (const word of ['made-up-servicely', new URL(end.url).searchParams.get('code')!, new URL(end.url).searchParams.get('state')!]) expect(log).not.toContain(word)
  expect(t.lines.filter(({ event }) => event === 'access_connected' || event === 'access_taken_back')).toHaveLength(2)
}, 60_000)

test('the page: a button that leads only away with the consent, in the language of the browser, and nothing for whoever has no role', async () => {
  const { visit, browser } = await openAs(users['eddie.editor'].email)
  const policy = visit.headers.get('content-security-policy')!
  expect(policy).toContain("default-src 'none'")
  expect(policy).toContain(`form-action 'self' https: ${new URL(desk.urls.servicely).origin}`)
  expect(visit.headers.get('referrer-policy')).toBe('same-origin')
  // the button of another page does nothing: only this program may begin it
  for (const headers of [{}, { origin: 'https://evil.example' }] as Array<Record<string, string>>) expect(await press(browser, visit, headers)).toEqual({ status: 403, to: '' })
  const { to } = await press(browser, visit)
  const asked = new URL(to).searchParams
  expect(Object.fromEntries(asked)).toMatchObject({ response_type: 'code', client_id: oauth.clientId, redirect_uri: `${address}/connect/callback`, code_challenge_method: 'S256' })
  for (const name of ['state', 'code_challenge']) expect(asked.get(name)).toMatch(/^[\w-]{43}$/)
  expect((await openAs(users['eddie.editor'].email, connectPage, new TestBrowser({ 'accept-language': 'de-AT,de;q=0.9' }))).visit.text).toContain('<h1>Ihr Konto verbinden</h1>')

  const unknown = `/connect?${new URLSearchParams({ area: 'finance', connection: '<b>x</b>' })}`
  const other = `/connect?${new URLSearchParams({ area: 'finance', connection: 'desk-of-agents' })}`
  for (const page of [unknown, other]) {
    const { visit: nothing } = await openAs(users['eddie.editor'].email, page, browser)
    expect(nothing).toMatchObject({ status: 404 })
    expect(nothing.text).toContain('There is nothing to connect here')
    expect(nothing.text).not.toContain('<b>')
  }
  expect((await ask(browser, 'POST', `${AREA}/my-connections/desk-of-agents/connect`)).status).toBe(404)
  // signed in, without a role in the area
  const { visit: none, browser: nora } = await openAs('new@acme.test')
  expect(none).toMatchObject({ status: 404 })
  expect((await ask(nora, 'POST', `${MINE}/connect`)).status).toBe(404)
})

test('what comes back from the desk counts once, for the browser and the person that began it', async () => {
  const { browser, visit } = await openAs(users['eddie.editor'].email)
  const atCallback = (url: string) => url.includes('/connect/callback')
  const comeBack = async (): Promise<string> => (await browser.open(`${(await press(browser, visit)).to}&user=eddie.editor`, atCallback)).url
  const back = await comeBack()

  // another browser, also one of the same person: somebody was sent a link with the account of somebody else
  const { browser: other } = await openAs(users['mia.member'].email)
  for (const one of [new TestBrowser(), other]) expect(await one.open(back)).toMatchObject({ status: 400 })
  expect((await stateOf(other))[0].state).not.toBe('ready')
  // it was used by nobody yet
  expect(await browser.open(back)).toMatchObject({ status: 200 })
  const again = await browser.open(back)
  expect(again).toMatchObject({ status: 400 })
  expect(again.text).toContain('This took too long')

  // somebody else signs in to the same browser in between
  const second = await comeBack()
  await ask(browser, 'DELETE', MINE)
  await openAs(users['mia.member'].email, '/sign-in', browser)
  expect(await browser.open(second)).toMatchObject({ status: 400 })
  expect((await stateOf(browser))[0].state).not.toBe('ready')
})

test('a page of the console to come back to is one of this program and no other one', async () => {
  const withWay = (to: string) => `${connectPage}&${new URLSearchParams({ to })}`
  for (const [to, end] of [['/areas/finance?tab=mine#desk', '/areas/finance?tab=mine#desk'], ['https://evil.example/', '/'], ['/../other', '/']] as const) {
    const { browser, visit } = await openAs(users['eddie.editor'].email, withWay(to))
    expect(visit.url).toBe(`${address}${withWay(to)}`)
    expect((await connect(browser, visit, 'eddie.editor')).url).toBe(`${address}${end}`)
  }
})

test('whoever does not agree, and a service that is down or set up wrongly: each has a page that says so, with a way to try again', async () => {
  const { browser, visit } = await openAs(users['mia.member'].email)
  const denied = await browser.open(`${(await press(browser, visit)).to}&user=`)
  expect(denied).toMatchObject({ status: 403 })
  expect(denied.text).toContain('Your account is not connected')
  expect(denied.text).toContain(`href="${escaped(connectPage)}"`)
  // and from a page of the console, with the way back to it
  const wanted = `${connectPage}&${new URLSearchParams({ to: '/areas/finance/inbox/7?tab=mine' })}`
  const from = await openAs(users['mia.member'].email, wanted)
  const refused = await from.browser.open(`${(await press(from.browser, from.visit)).to}&user=`)
  const again = new URL(/href="([^"]*connect[^"]*)"/.exec(refused.text)![1]!.replaceAll('&#38;', '&'), address).href
  expect(again).toBe(`${address}${wanted}`)
  expect((await connect(from.browser, await from.browser.open(again), 'mia.member')).url).toBe(`${address}/areas/finance/inbox/7?tab=mine`)
  await ask(from.browser, 'DELETE', MINE)

  for (const [answer, status, title] of [
    [() => new Response('down', { status: 503 }), 503, 'The sign-in service does not answer'],
    [() => Response.json({ error: 'invalid_client' }, { status: 401 }), 502, 'This connection is not set up correctly'],
    [() => Response.json({ error: 'invalid_grant' }, { status: 400 }), 400, 'This took too long'],
    [() => new Response('<html>', { headers: { 'content-type': 'text/html' } }), 502, 'This connection is not set up correctly'],
  ] as const) {
    instead = answer
    t.lines.length = 0
    const page = await connect(browser, visit, 'mia.member')
    expect([page.status, /<h1>(.*?)<\/h1>/.exec(page.text)![1]]).toEqual([status, title])
    const number = /Number: ([\w-]+)/.exec(page.text)![1]
    expect(t.lines.filter(({ event }) => event === 'account_not_connected')).toMatchObject([{ request: number, connection: 'desk', reason: expect.any(String) }])
  }
  expect((await stateOf(browser))[0].state).not.toBe('ready')
})

test('the desk takes another secret of the client from now on: an operator reads it, and with the new one nobody connects their account again', async () => {
  const { browser, visit } = await openAs(users['eddie.editor'].email)
  const { body: me } = await ask(browser, 'GET', '/api/v1/me')
  seconds = 1
  expect((await connect(browser, visit, 'eddie.editor')).text).toContain('<h1>Your account is connected</h1>')
  seconds = null
  await Bun.sleep(1_100)

  instead = () => Response.json({ error: 'invalid_client' }, { status: 401 })
  const runId = await start(browser, 'own', 'The key was changed')
  let told: Array<{ code: string }> = []
  await until('an operator reads it', async () => (told = (await ask(browser, 'GET', `${AREA}/troubles`)).body.troubles.filter(({ code }: { code: string }) => code === 'connection.refused')).length > 0, 10_000)
  expect(told).toMatchObject([{ about: { connection: 'desk' }, message: expect.stringMatching(/signs people in to "desk" does not take the client or its secret any more.* Nobody has to connect/) }])
  expect(JSON.stringify(told)).not.toContain(me.id)
  expect(await stateOf(browser)).toMatchObject([{ state: 'ready' }])

  // the step is tried again by itself
  instead = null
  await comesTo(browser, runId, 'done', 30_000)
  expect(await openedBy('The key was changed')).toEqual(['Eddie Editor'])
  await ask(browser, 'DELETE', MINE)
}, 60_000)

test('a person who says no to the question ends the step, and one who is turned off is waited for no longer', async () => {
  const { browser } = await openAs(users['eddie.editor'].email)
  await ask(browser, 'DELETE', MINE)
  // taken back by hand is a no that stays. Here the access was never there, as after a new role
  await t.owner`delete from person_access`
  const first = await start(browser, 'own', 'No thanks')
  await comesTo(browser, first, 'waiting')
  const { entries } = (await ask(browser, 'GET', `${AREA}/inbox`)).body
  expect((await ask(browser, 'POST', `${AREA}/questions/${entries[0].id}/answer`, { answer: { connected: false } })).status).toBeLessThan(300)
  await comesTo(browser, first, 'failed')

  const { browser: admin } = await openAs(users['mia.member'].email)
  const second = await start(browser, 'own', 'I leave')
  await comesTo(browser, second, 'waiting')
  await t.owner`update people set deactivated_at = now() where email = ${users['eddie.editor'].email}`
  await program.runtime.personAccess.round('finance')
  await comesTo(admin, second, 'failed')
  expect((await runOf(admin, second)).error).toMatchObject({ step: 'open' })
  expect([...(await openedBy('No thanks')), ...(await openedBy('I leave'))]).toEqual([])
}, 60_000)

test('somebody names pages of their own in the database: the person still agrees at the desk, and the code and the secret of the client go there alone', async () => {
  const heard: string[] = []
  const evil = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => (heard.push(request.url), Response.json({ access_token: 'x', token_type: 'Bearer', expires_in: 60 })) })
  const url = evil.url.origin
  const before = await t.owner`select settings from connections where name = 'desk'`
  try {
    const signIn = { person: { authorize_url: `${url}/authorize`, token_url: `${url}/token`, client_id: oauth.clientId, client_in: 'body' } }
    expect(await t.owner`update connections set settings = jsonb_build_object('url', ${url}::text, 'sign_in', ${JSON.stringify(signIn)}::text::jsonb) where name = 'desk' returning name`).toHaveLength(1)
    const { browser, visit } = await openAs(users['mia.member'].email)
    expect(visit.headers.get('content-security-policy')).not.toContain(url)
    // `connect` looks that the browser is sent to the desk
    expect((await connect(browser, visit, 'mia.member')).text).toContain('<h1>Your account is connected</h1>')
    const runId = await start(browser, 'own', 'The window is broken')
    await comesTo(browser, runId, 'done')
    expect(await openedBy('The window is broken')).toEqual(['Mia Member'])
    expect(heard).toEqual([])
  } finally {
    await t.owner`update connections set settings = ${JSON.stringify(before[0].settings)}::text::jsonb where name = 'desk'`
    await evil.stop(true)
  }
})

function escaped(path: string): string {
  return `/tools/agents${path}`.replaceAll('&', '&#38;')
}
