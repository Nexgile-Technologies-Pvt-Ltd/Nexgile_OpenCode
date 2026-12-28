/**
 * An administrator connects the account of an area (CNX-3): a browser goes the whole way through the page of this program, the sign-in of the
 * company and the page of the made-up Todoist. A release says before its first run what is missing for it, and a run works with the account.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_TODOIST, type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { startFakeSignIn, type FakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import type { Program } from '../program.ts'
import { TestBrowser, type Visit } from './browser.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const LIST = `${AREA}/connections`
const RIGHTS_PAGE = 'https://app.todoist.com/app/settings/integrations/app-management'

const head = (id: string) => `id: ${id}
title: A task of the team
connection: to-dos
state: approved
source: { kind: service, ref: todoist }
owner: role:shop-lead
valid: { from: 2026-01-01, until: null }
`
/** The package `orders` with a workflow that writes a task down, and nothing that a model does. */
const FILES: Record<string, string> = {
  'workflows/note.yaml': `id: note
title: Write a task down
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }
steps:
  - { id: add, title: Write it down, kind: action, action: add-task, with: { title: "\${input.order}" }, on_failure: stop }
  - { id: done, title: Done, kind: end, result: taken }
deadline: 1d
`,
  'connections.yaml': 'connections:\n  to-dos: { kind: app, app: todoist, title: Tasks of the team, access: itself }\n',
  'ontology/objects/task.yaml': `${head('task').replace('connection: to-dos\n', '')}description: Something to do.
key: [task]
fields: { task: { type: string }, title: { type: string } }
`,
  'ontology/reads/open-tasks.yaml': `${head('open-tasks')}object: task
call: { action: find-tasks, version: "1", values: { filter: "search: \${input.title}" }, limit: 10 }
input: { type: object, properties: { title: { type: string, maxLength: 100 } }, required: [title] }
output: { type: array, items: { type: object, properties: { task: { type: string }, title: { type: string } }, required: [task, title] } }
`,
  'ontology/actions/add-task.yaml': `${head('add-task')}object: task
call: { action: make-task, version: "1" }
input: { type: object, properties: { title: { type: string, maxLength: 100 } }, required: [title] }
output: { type: object, properties: { task: { type: string } }, required: [task] }
effect: final
undo: null
key: ["\${input.title}"]
key_sent_as: connection
check: { read: open-tasks, expect: "len(\${output}) > 0" }
limit: { max: none, reason: The team counts them itself }
approval: { when: never, reason: Everybody may write one down }
`,
  'policies/tasks.cedar': 'permit (principal is Workflow, action, resource);\n',
}

let service: FakeSignIn
let apps: FakeApps
let proxy: ReturnType<typeof Bun.serve>
let t: TestInstallation
let program: Program
let address: string
let sales: TestCaller
/** What the token service answers in place of its own answer. */
let instead: ((ask: Request) => Response | Promise<Response>) | null

beforeAll(async () => {
  let behind = ''
  // what stands before Todoist and before this program, as in a real installation
  proxy = Bun.serve({
    port: 0,
    hostname: 'localhost',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      if (pathname.endsWith('/oauth/access_token') && instead) return instead(request)
      const to = pathname.startsWith('/todoist/') ? `${apps.url}${pathname.slice('/todoist'.length)}` : `${behind}${pathname}`
      return fetch(`${to}${search}`, { method: request.method, headers: request.headers, body: await request.arrayBuffer().then((body) => (body.byteLength ? body : undefined)), redirect: 'manual', decompress: false })
    },
  })
  address = `http://localhost:${proxy.port}/tools/agents`
  const people = ['olivia', 'adam', 'otto', 'mia'].map((name) => ({ email: `${name}@acme.test`, name: `${name[0]!.toUpperCase()}${name.slice(1)}` }))
  ;[service, apps] = await Promise.all([startFakeSignIn({ clientId: 'agents', clientSecret: 'hidden-word', license: null, users: people }), startFakeApps({ port: 0 })])
  const settings = (signIn: string, more = '') => `{ app: todoist, sign_in: ${signIn}, made_up: "http://localhost:${proxy.port}/todoist"${more} }`
  const client = `{ client_id: ${DEV_TODOIST.clientId} }`
  const secret = 'secret: { env: TODOIST_CLIENT }, test: true'
  t = await createInstallation((text) =>
    text
      .replace('https://tools.example.com/agents', address)
      .replace('https://sign-in.example.com', service.issuer)
      .replace(
        '    roles:\n      administrator: { people: [owner@acme.test] }\n',
        `    features: [connections]
    connections:
      to-dos: { kind: app, settings: ${settings(`{ area: ${client} }`)}, ${secret} }
      only-reads: { kind: app, settings: ${settings(`{ area: ${client} }`, ', actions: [find-tasks]')}, ${secret} }
      own-tasks: { kind: app, settings: ${settings(`{ person: ${client} }`)}, ${secret} }
      with-key: { kind: app, settings: ${settings('key')}, secret: { env: TODOIST_KEY }, test: true }
    roles:
      administrator: { people: [olivia@acme.test, adam@acme.test] }
      operator: { people: [otto@acme.test, olivia@acme.test] }
`,
      ),
  )
  program = await t.start({ fetch: (url, init) => fetch(url, init), env: { ...t.env, TODOIST_CLIENT: DEV_TODOIST.clientSecret, TODOIST_KEY: DEV_TODOIST.personalToken('eddie') } })
  behind = program.url
  sales = await addPerson(program, 'Grace', { sales: ['administrator', 'operator'] })
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([proxy?.stop(true), service?.close(), apps?.stop()])
})
beforeEach(() => {
  instead = null
})

const pageOf = (connection = 'to-dos', more: Record<string, string> = { for: 'area' }) => `/connect?${new URLSearchParams({ area: 'finance', connection, ...more })}`
/** The person is known to the sign-in service of the company: there they pick who they are. */
async function openAs(name: string, page = pageOf(), browser = new TestBrowser()): Promise<{ browser: TestBrowser; visit: Visit }> {
  const atService = (url: string) => url.startsWith(`${service.issuer}/authorize`)
  const { url } = await browser.open(`${address}${page}`, atService)
  return { browser, visit: await browser.open(atService(url) ? `${url}&login_hint=${name}%40acme.test` : url) }
}
async function press(browser: TestBrowser, visit: Visit, headers: Record<string, string> = { origin: new URL(address).origin }): Promise<{ status: number; to: string }> {
  const form = /<form method="post" action="([^"]+)">/.exec(visit.text)![1]!.replaceAll('&#38;', '&')
  const response = await browser.send(new URL(form, address).href, { method: 'POST', headers })
  return { status: response.status, to: response.headers.get('location') ?? '' }
}
/** The whole way of an administrator who agrees with this account of Todoist. */
async function connect(browser: TestBrowser, visit: Visit, account: string): Promise<Visit> {
  const { status, to } = await press(browser, visit)
  expect([status, to.startsWith(`http://localhost:${proxy.port}/todoist/app.todoist.com/oauth/authorize?`)]).toEqual([303, true])
  return browser.open(`${to}&as=${account}`)
}
async function ask(browser: TestBrowser, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await browser.send(`${address}${path}`, { method, headers: { origin: new URL(address).origin, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const text = await response.text()
  return { status: response.status, body: text === '' ? null : JSON.parse(text) }
}
const titleOf = ({ text }: Visit) => /<h1>(.*?)<\/h1>/.exec(text)?.[1]
const readyOf = async (browser: TestBrowser, name = 'to-dos') => (await ask(browser, 'GET', LIST)).body.connections.find((one: { name: string }) => one.name === name).ready
const testOf = (browser: TestBrowser, name = 'to-dos') => ask(browser, 'POST', `${LIST}/${name}/test`)
const troubles = async (browser: TestBrowser) => (await ask(browser, 'GET', `${AREA}/troubles`)).body.troubles.filter(({ code }: { code: string }) => code === 'connection.account')
const written = (title: string) => (apps.state('todoist').tasks as Array<{ content: string }>).filter(({ content }) => content === title).length

test('from a release that says what is missing, over the pages, to a run that works with the account, and back', async () => {
  const release = await installedRelease(program, { files: packageOf(FILES) })
  const { browser: otto } = await openAs('otto', '/sign-in')
  const { browser: olivia, visit } = await openAs('olivia')
  const missing = async () => (await ask(otto, 'GET', `${AREA}/releases/${release}`)).body.missingAccounts
  // before anybody has run it: what is missing, and where an administrator of Todoist gives it
  expect(await missing()).toEqual([{ connection: 'to-dos', system: 'Todoist', state: 'none', rights: [], page: RIGHTS_PAGE }])
  const activated = await ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })
  expect([activated.status, activated.body.missingAccounts]).toEqual([200, [expect.objectContaining({ connection: 'to-dos', state: 'none' })]])

  // the way over the sign-in and back to the same page, which says for whom this account is
  expect(visit).toMatchObject({ status: 200, url: `${address}${pageOf()}` })
  expect(titleOf(visit)).toBe('Connect an account for the area “Finance”')
  expect(visit.text).toContain('take an account that belongs to this work, and not your own')
  const { id: oliviaId } = (await ask(olivia, 'GET', '/api/v1/me')).body
  expect(await readyOf(olivia)).toEqual({ app: 'todoist', system: 'Todoist', way: 'area', account: { state: 'none', agreedBy: null, connectedAt: null }, look: null, lacks: null })

  const end = await connect(olivia, visit, 'nora')
  expect([end.status, titleOf(end), end.url.startsWith(`${address}/connect/callback?`)]).toEqual([200, 'The account is connected', true])
  expect(end.text).not.toContain('lacks rights')
  expect(await readyOf(olivia)).toEqual({
    app: 'todoist', system: 'Todoist', way: 'area', account: { state: 'ready', agreedBy: { id: oliviaId, name: 'Olivia' }, connectedAt: expect.stringMatching(/Z$/) },
    look: { at: expect.stringMatching(/Z$/), account: { id: expect.any(String), name: 'Nora Nobody' }, problem: null }, lacks: null,
  })
  expect(await missing()).toBeUndefined()
  expect((await olivia.open(`${address}${pageOf()}`)).text).toContain('An account is connected since')

  // an administrator gives the workflow the access, and a run writes the task down with this account
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect((await ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/note`, { sponsor: oliviaId, until: day, connections: { 'to-dos': 'to-dos' } })).status).toBe(200)
  const start = async (order: string, state: string) => {
    const { status, body } = await ask(otto, 'POST', `${AREA}/workflows/note/runs`, { input: { order } })
    expect([status, body.error]).toEqual([201, undefined])
    let run: any
    await until(`the run is ${state}`, async () => (run = (await ask(otto, 'GET', `${AREA}/runs/${body.runId}`)).body).state === state, 15_000)
    return run
  }
  await start('Order the chairs', 'done')
  expect(written('Order the chairs')).toBe(1)

  // taken back: nothing leaves any more, the operators read it at once, and the release says it too
  expect((await ask(olivia, 'DELETE', `${LIST}/to-dos/account`)).status).toBe(204)
  expect((await ask(olivia, 'DELETE', `${LIST}/to-dos/account`)).status).toBe(404)
  expect(await troubles(otto)).toMatchObject([{ about: { connection: 'to-dos' }, message: expect.stringContaining('An administrator has taken back the account of Todoist') }])
  expect(await missing()).toMatchObject([{ state: 'taken_back' }])
  expect((await start('Nobody writes this down', 'failed')).error).toMatchObject({ code: 'no_secret', step: 'add' })
  expect(written('Nobody writes this down')).toBe(0)
  await connect(olivia, await olivia.open(`${address}${pageOf()}`), 'nora')
  expect([await troubles(otto), await missing()]).toEqual([[], undefined])

  // no token, no code and no secret of the client is in the log, and the record of the area has who did it
  const log = JSON.stringify(t.lines)
  for (const word of ['made-up-todoist', new URL(end.url).searchParams.get('code')!, new URL(end.url).searchParams.get('state')!]) expect(log).not.toContain(word)
  const recorded = (await t.owner`select type, actor_id from area_events where type like 'connection.account%' order by number`) as Array<{ type: string; actor_id: string }>
  expect(recorded.map(({ type, actor_id }) => [type, actor_id])).toEqual([['connection.account_connected', oliviaId], ['connection.account_taken_back', oliviaId], ['connection.account_connected', oliviaId]])
}, 90_000)

test('only an administrator of the area comes in, and nobody of another area hears that there is something', async () => {
  const { visit: none, browser: otto } = await openAs('otto')
  expect([none.status, titleOf(none)]).toEqual([404, 'There is nothing to connect here'])
  expect(none.text).toContain('you are no administrator of its area')
  expect((await ask(otto, 'POST', `${LIST}/to-dos/connect`)).status).toBe(403)
  expect((await ask(otto, 'DELETE', `${LIST}/to-dos/account`)).status).toBe(403)
  const { visit: stranger, browser: mia } = await openAs('mia')
  expect(stranger.status).toBe(404)
  for (const [method, path] of [['GET', LIST], ['POST', `${LIST}/to-dos/connect`], ['POST', `${LIST}/to-dos/test`], ['DELETE', `${LIST}/to-dos/account`]] as const) {
    expect([path, (await ask(mia, method, path)).status, (await call(program, sales, method, path)).status]).toEqual([path, 404, 404])
  }
  // her own area has the part switched off: there is nothing at these addresses, and its list says nothing of it
  for (const [method, path] of [['POST', 'to-dos/connect'], ['POST', 'to-dos/test'], ['DELETE', 'to-dos/account']] as const) expect((await call(program, sales, method, `/api/v1/areas/sales/connections/${path}`)).status).toBe(404)
  // each kind of account has a page of its own
  const { browser: olivia } = await openAs('olivia', '/sign-in')
  for (const page of [pageOf('own-tasks'), pageOf('with-key'), pageOf('<b>x</b>'), pageOf('to-dos', {})]) {
    const visit = await olivia.open(`${address}${page}`)
    expect([page, visit.status, visit.text.includes('<b>x')]).toEqual([page, 404, false])
  }
  expect(titleOf(await olivia.open(`${address}${pageOf('own-tasks', {})}`))).toBe('Connect your account')
  for (const name of ['own-tasks', 'with-key', 'nothing']) expect((await ask(olivia, 'POST', `${LIST}/${name}/connect`)).status).toBe(404)
  expect((await ask(olivia, 'GET', `${AREA}/my-connections`)).body.connections.map(({ connection }: { connection: string }) => connection)).toEqual(['own-tasks'])
})

test('the page: the button of another page does nothing, and the words are those of the browser', async () => {
  const { visit, browser } = await openAs('olivia')
  expect(visit.headers.get('content-security-policy')).toContain(`form-action 'self' https: http://localhost:${proxy.port}`)
  for (const headers of [{}, { origin: 'https://evil.example' }] as Array<Record<string, string>>) expect(await press(browser, visit, headers)).toEqual({ status: 403, to: '' })
  const asked = new URL((await press(browser, visit)).to).searchParams
  expect(Object.fromEntries(asked)).toMatchObject({ response_type: 'code', client_id: DEV_TODOIST.clientId, redirect_uri: `${address}/connect/callback`, code_challenge_method: 'S256', scope: 'data:delete,data:read_write' })
  const german = await openAs('olivia', pageOf(), new TestBrowser({ 'accept-language': 'de-AT,de;q=0.9' }))
  expect(titleOf(german.visit)).toBe('Ein Konto für den Bereich „Finance“ verbinden')
  // the way back goes to a page of this program and nowhere else
  for (const [to, end] of [['/areas/finance/connections?name=to-dos', '/areas/finance/connections?name=to-dos'], ['https://evil.example/', '/']] as const) {
    const from = await openAs('olivia', pageOf('to-dos', { for: 'area', to }))
    expect((await connect(from.browser, from.visit, 'nora')).url).toBe(`${address}${end}`)
  }
})

test('what comes back counts once, for the browser and the administrator that began it', async () => {
  const { browser, visit } = await openAs('olivia')
  await ask(browser, 'DELETE', `${LIST}/to-dos/account`)
  const comeBack = async (account = 'nora'): Promise<string> => (await browser.open(`${(await press(browser, visit)).to}&as=${account}`, (url) => url.includes('/connect/callback'))).url
  const back = await comeBack()
  // a link that somebody sends to another administrator does nothing for them, and a state that nobody has given neither
  const { browser: adam } = await openAs('adam')
  for (const one of [new TestBrowser(), adam]) expect((await one.open(back)).status).toBe(400)
  expect((await browser.open(back.replace(/state=[^&]+/, `state=${'x'.repeat(43)}`))).status).toBe(400)
  expect((await readyOf(browser)).account.state).not.toBe('ready')
  expect((await browser.open(back)).status).toBe(200)
  const again = await browser.open(back)
  expect([again.status, titleOf(again)]).toEqual([400, 'This took too long'])

  // whoever has lost the role in the meantime connects nothing any more
  await ask(browser, 'DELETE', `${LIST}/to-dos/account`)
  const second = await comeBack()
  const { id } = (await ask(browser, 'GET', '/api/v1/me')).body
  await t.owner`update area_roles set role = 'auditor' where person_id = ${id} and role = 'administrator'`
  try {
    expect((await browser.open(second)).status).toBe(400)
    expect(await t.owner`select state from area_access where connection = 'to-dos'`).toEqual([{ state: 'taken_back' }] as never)
  } finally {
    await t.owner`update area_roles set role = 'administrator' where person_id = ${id} and role = 'auditor'`
  }
  // somebody who breaks off at Todoist has changed nothing, and can begin again
  const denied = await browser.open(`${(await press(browser, visit)).to}&as=`)
  expect([denied.status, titleOf(denied)]).toEqual([403, 'No account is connected'])
  expect(titleOf(await browser.open(new URL(/href="([^"]*connect[^"]*)"/.exec(denied.text)![1]!.replaceAll('&#38;', '&'), address).href))).toBe('Connect an account for the area “Finance”')
})

test('the service is away or set up wrongly: a page says which, and the log has the number', async () => {
  const { browser, visit } = await openAs('olivia')
  for (const [answer, status, title] of [
    [() => new Response('down', { status: 503 }), 503, 'The sign-in service does not answer'],
    [() => Response.json({ error: 'incorrect_application_credentials' }, { status: 400 }), 502, 'This connection is not set up correctly'],
    [() => Response.json({ error: 'invalid_grant' }, { status: 400 }), 400, 'This took too long'],
  ] as const) {
    instead = answer
    t.lines.length = 0
    const page = await connect(browser, visit, 'nora')
    expect([page.status, titleOf(page)]).toEqual([status, title])
    const number = /Number: ([\w-]+)/.exec(page.text)![1]
    expect(t.lines.filter(({ event }) => event === 'account_not_connected')).toMatchObject([{ request: number, area: 'finance', connection: 'to-dos', for: 'area', reason: expect.any(String) }])
  }
})

test('an account with fewer rights: connected, and the page, the list and the test name what is missing', async () => {
  const { browser, visit } = await openAs('olivia')
  const lessThanAsked = async (request: Request) => {
    const answer = await fetch(`${apps.url}/api.todoist.com/oauth/access_token`, { method: 'POST', headers: { 'content-type': request.headers.get('content-type')! }, body: await request.arrayBuffer() })
    return Response.json({ ...((await answer.json()) as object), scope: 'data:read' }, { status: answer.status })
  }
  instead = lessThanAsked
  const end = await connect(browser, visit, 'nora')
  instead = null
  expect([end.status, titleOf(end)]).toEqual([200, 'The account is connected'])
  for (const words of ['This account lacks rights', 'Read and change tasks and projects', '<code>data:read_write</code>', '<code>data:delete</code>', `href="${RIGHTS_PAGE}"`, 'Somebody who looks after Todoist']) expect(end.text).toContain(words)
  const lacks = { rights: [expect.objectContaining({ right: 'data:delete' }), expect.objectContaining({ right: 'data:read_write' })], page: RIGHTS_PAGE }
  expect(await readyOf(browser)).toMatchObject({ account: { state: 'ready' }, look: { problem: null }, lacks })
  const tested = (await testOf(browser)).body
  expect(tested).toMatchObject({ ok: false, code: 'rights_missing', steps: [], ready: { lacks } })
  expect(tested.message).toBe('The account works, but it lacks rights that the connection allows: data:delete, data:read_write. An administrator of Todoist gives them.')

  // a person whose account may do less connects nothing: nobody would hear of it before their work stops
  const { visit: own } = await openAs('olivia', pageOf('own-tasks', {}), browser)
  instead = lessThanAsked
  const refused = await connect(browser, own, 'mia')
  expect([refused.status, titleOf(refused)]).toEqual([403, 'Your account may not do enough'])
  for (const words of ['Nothing was connected', '<code>data:read_write</code>', `href="${RIGHTS_PAGE}"`, 'Try again']) expect(refused.text).toContain(words)
  expect((await ask(browser, 'GET', `${AREA}/my-connections`)).body.connections).toMatchObject([{ connection: 'own-tasks', state: 'none' }])
})

test('the test of a connection: whose account it is, why it does not work, and what cannot be tested', async () => {
  const { browser, visit } = await openAs('olivia')
  await connect(browser, visit, 'nora')
  expect((await testOf(browser)).body).toMatchObject({ ok: true, version: null, steps: [], warnings: [], ready: { look: { account: { name: 'Nora Nobody' }, problem: null } } })
  expect((await testOf(browser, 'with-key')).body).toMatchObject({ ok: true, ready: { way: 'key', account: null, look: { account: { name: 'Eddie Editor' } } } })
  expect((await testOf(browser, 'only-reads')).body).toMatchObject({ ok: false, code: 'no_secret', ready: { account: { state: 'none' } } })
  expect(await testOf(browser, 'own-tasks')).toMatchObject({ status: 409, body: { error: { reason: 'of_people' } } })
  expect((await testOf(browser, 'nothing')).status).toBe(404)
  await apps.do('todoist', 'revoke', { person: 'nora' })
  const over = (await testOf(browser)).body
  expect(over).toMatchObject({ ok: false, code: 'sign_in_needed', ready: { account: { state: 'over' }, look: { account: null } } })
  expect(over.message).not.toContain('made-up-todoist')
  // nothing was changed over there by all these questions
  expect(t.lines.some(({ event }) => event === 'connection_tested')).toBe(true)
})
