/**
 * An administrator connects the account of an area (CNX-3): a browser goes the whole way through the page of this program, the sign-in of the
 * company and the page of the made-up Todoist. A release says before its first run what is missing for it, and a run works with the account.
 */
import { APPS } from '@nexgile/agent-connectors/all'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_TODOIST, type FakeApps } from '../../../../infra/dev/fake-apps.ts'
import type { Program } from '../program.ts'
import { AccountsWorld, pageOf } from './accounts-world.ts'
import { TestBrowser, type Visit } from './browser.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { TASK_FILES } from './task-files.ts'
import type { TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const LIST = `${AREA}/connections`
const RIGHTS_PAGE = 'https://app.todoist.com/app/settings/integrations/app-management'

let world: AccountsWorld
let apps: FakeApps
let proxy: AccountsWorld['proxy']
let t: TestInstallation
let program: Program
let address: string
let sales: TestCaller
beforeAll(async () => {
  const client = `{ client_id: ${DEV_TODOIST.clientId} }`
  const secret = 'secret: { env: TODOIST_CLIENT }, test: true'
  world = await AccountsWorld.open((settings) => `      to-dos: { kind: app, settings: ${settings(`{ area: ${client} }`)}, ${secret} }
      only-reads: { kind: app, settings: ${settings(`{ area: ${client} }`, ', actions: [find-tasks]')}, ${secret} }
      own-tasks: { kind: app, settings: ${settings(`{ person: ${client} }`)}, ${secret} }
      with-key: { kind: app, settings: ${settings('key')}, secret: { env: TODOIST_KEY }, test: true }`, { TODOIST_KEY: DEV_TODOIST.personalToken('eddie') })
  ;({ apps, proxy, t, program, address } = world)
  sales = await addPerson(program, 'Grace', { sales: ['administrator', 'operator'] })
}, 30_000)
afterAll(() => world?.drop())
beforeEach(() => {
  world.instead = null
})

const openAs = (name: string, page = pageOf(), browser?: TestBrowser) => world.openAs(name, page, browser)
const press = (...of: Parameters<AccountsWorld['press']>) => world.press(...of)
const connect = (...of: Parameters<AccountsWorld['connect']>) => world.connect(...of)
const ask = (...of: Parameters<AccountsWorld['ask']>) => world.ask(...of)
const titleOf = ({ text }: Visit) => /<h1>(.*?)<\/h1>/.exec(text)?.[1]
const readyOf = async (browser: TestBrowser, name = 'to-dos') => (await ask(browser, 'GET', LIST)).body.connections.find((one: { name: string }) => one.name === name).ready
const usesOf = async (browser: TestBrowser, name: string) => (await ask(browser, 'GET', `${LIST}/${name}/uses`)).body.packages
const changesOf = async (browser: TestBrowser, name: string, before?: number) => (await ask(browser, 'GET', `${LIST}/${name}/changes${before === undefined ? '' : `?before=${before}`}`)).body
/** Of a connection that nobody has used, whose settings allow everything. */
const ALL = { isInstalled: false, allows: { actions: null, starts: null, only: {} }, actsFor: null, people: null, usedAt: null, fields: {}, isMadeUp: true }
const testOf = (browser: TestBrowser, name = 'to-dos') => ask(browser, 'POST', `${LIST}/${name}/test`)
const troubles = async (browser: TestBrowser) => (await ask(browser, 'GET', `${AREA}/troubles`)).body.troubles.filter(({ code }: { code: string }) => code === 'connection.account')
const written = (title: string) => (apps.state('todoist').tasks as Array<{ content: string }>).filter(({ content }) => content === title).length

test('from a release that says what is missing, over the pages, to a run that works with the account, and back', async () => {
  const release = await installedRelease(program, { files: packageOf(TASK_FILES) })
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
  expect(await readyOf(olivia)).toEqual({ app: 'todoist', system: 'Todoist', way: 'area', account: { state: 'none', agreedBy: null, connectedAt: null }, look: null, lacks: null, ...ALL })
  expect(await usesOf(olivia, 'to-dos')).toMatchObject([{ package: 'orders', isActive: true, who: [{ kind: 'workflow', id: 'note', hasAccess: false }], calls: [{ part: 'actions', id: 'add-task', calls: { action: 'make-task', version: '1' }, asks: 'never' }, { part: 'reads', id: 'open-tasks', calls: { action: 'find-tasks', version: '1' } }], starts: [] }])
  expect(await changesOf(olivia, 'to-dos')).toEqual({ changes: [], more: false })

  const end = await connect(olivia, visit, 'nora')
  expect([end.status, titleOf(end), end.url.startsWith(`${address}/connect/callback?`)]).toEqual([200, 'The account is connected', true])
  expect(end.text).not.toContain('lacks rights')
  expect(await readyOf(olivia)).toEqual({
    app: 'todoist', system: 'Todoist', way: 'area', account: { state: 'ready', agreedBy: { id: oliviaId, name: 'Olivia' }, connectedAt: expect.stringMatching(/Z$/) },
    look: { at: expect.stringMatching(/Z$/), account: { id: expect.any(String), name: 'Nora Nobody' }, problem: null }, lacks: null, ...ALL,
  })
  expect(await missing()).toBeUndefined()
  expect((await olivia.open(`${address}${pageOf()}`)).text).toContain('An account is connected since')

  // an administrator gives the workflow the access, and a run writes the task down with this account
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect((await ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/note`, { sponsor: oliviaId, until: day, connections: { 'to-dos': 'to-dos' } })).status).toBe(200)
  const runOf = async (id: string) => (await ask(otto, 'GET', `${AREA}/runs/${id}`)).body
  const start = async (order: string): Promise<string> => {
    const { status, body } = await ask(otto, 'POST', `${AREA}/workflows/note/runs`, { input: { order } })
    expect([status, body.error]).toEqual([201, undefined])
    return body.runId
  }
  const comesTo = (id: string, state: string) => until(`the run is ${state}`, async () => (await runOf(id)).state === state, 15_000)
  await comesTo(await start('Order the chairs'), 'done')
  expect(written('Order the chairs')).toBe(1)
  await until('the use of it is noted', async () => (await readyOf(olivia)).usedAt !== null)
  expect(await usesOf(otto, 'to-dos')).toMatchObject([{ who: [{ id: 'note', hasAccess: true }] }])
  expect(await usesOf(otto, 'with-key')).toEqual([])

  // taken back: nothing leaves any more, the operators read it at once, and the release says it too
  expect((await ask(olivia, 'DELETE', `${LIST}/to-dos/account`)).status).toBe(204)
  expect((await ask(olivia, 'DELETE', `${LIST}/to-dos/account`)).status).toBe(404)
  expect(await troubles(otto)).toMatchObject([{ about: { connection: 'to-dos' }, message: expect.stringContaining('An administrator has taken back the account of Todoist') }])
  expect(await missing()).toMatchObject([{ state: 'taken_back' }])
  // whoever needs it waits, and the operators read the same thing once
  const waits = await start('Order the desks')
  await comesTo(waits, 'waiting')
  expect((await runOf(waits)).waitsFor).toMatchObject([{ about: 'connection', name: 'to-dos' }])
  const all = (await ask(otto, 'GET', `${AREA}/troubles`)).body.troubles.filter(({ about }: any) => about.connection === 'to-dos')
  expect([written('Order the desks'), all.map(({ code }: any) => code)]).toEqual([0, ['connection.account']])
  await connect(olivia, await olivia.open(`${address}${pageOf()}`), 'nora')
  expect([await troubles(otto), await missing()]).toEqual([[], undefined])
  await comesTo(waits, 'done')
  expect(written('Order the desks')).toBe(1)

  // who did it, the newest first, with the name and not only the number
  const { changes, more } = await changesOf(otto, 'to-dos')
  expect(changes.map(({ what, by }: any) => [what, by])).toEqual(['account_connected', 'account_taken_back', 'account_connected'].map((what) => [what, { id: oliviaId, name: 'Olivia' }]))
  expect([more, (await changesOf(otto, 'to-dos', changes[1].number)).changes.map(({ what }: any) => what)]).toEqual([false, ['account_connected']])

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
  for (const [method, path] of [['GET', LIST], ['POST', `${LIST}/to-dos/connect`], ['POST', `${LIST}/to-dos/test`], ['DELETE', `${LIST}/to-dos/account`], ['GET', `${LIST}/to-dos/uses`], ['GET', `${LIST}/to-dos/changes`]] as const) {
    expect([path, (await ask(mia, method, path)).status, (await call(program, sales, method, path)).status]).toEqual([path, 404, 404])
  }
  // her own area has the part switched off: there is nothing at these addresses, and its list says nothing of it
  for (const [method, path] of [['POST', 'to-dos/connect'], ['POST', 'to-dos/test'], ['DELETE', 'to-dos/account'], ['GET', 'to-dos/uses'], ['GET', 'to-dos/changes']] as const) expect((await call(program, sales, method, `/api/v1/areas/sales/connections/${path}`)).status).toBe(404)
  // each kind of account has a page of its own
  const { browser: olivia } = await openAs('olivia', '/sign-in')
  for (const page of [pageOf('own-tasks'), pageOf('with-key'), pageOf('<b>x</b>'), pageOf('to-dos', {})]) {
    const visit = await olivia.open(`${address}${page}`)
    expect([page, visit.status, visit.text.includes('<b>x')]).toEqual([page, 404, false])
  }
  const ofOneself = await olivia.open(`${address}${pageOf('own-tasks', {})}`)
  expect(titleOf(ofOneself)).toBe('Connect your account')
  // the system by its own name: nobody outside the area knows what an administrator called the connection
  expect(ofOneself.text).toContain('Todoist (own-tasks)')
  for (const page of ['uses', 'changes']) expect((await ask(olivia, 'GET', `${LIST}/nothing/${page}`)).status).toBe(404)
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
  // a right to which only an administrator over there may agree: the page says who has to do what, and nothing of what stood in the address (#2211)
  const backWith = async (error: string, description: string) => {
    const state = new URL((await press(browser, visit)).to).searchParams.get('state')!
    return browser.open(`${address}/connect/callback?${new URLSearchParams({ state, error, error_description: description })}`)
  }
  for (const code of ['AADSTS90094', 'AADSTS90095']) {
    const first = await backWith('access_denied', `${code}: Administrator consent is required: call 0800 evil.\r\nTrace ID: 1`)
    expect([first.status, titleOf(first), first.text.includes('Grant admin consent'), first.text.includes('evil')]).toEqual([403, 'An administrator has to agree first', true, false])
  }
  expect(titleOf(await backWith('access_denied', 'AADSTS65004: The user declined, not AADSTS90094.'))).toBe('No account is connected')
})

test('the service is away or set up wrongly: a page says which, and the log has the number', async () => {
  const { browser, visit } = await openAs('olivia')
  for (const [answer, status, title] of [
    [() => new Response('down', { status: 503 }), 503, 'The sign-in service does not answer'],
    [() => Response.json({ error: 'incorrect_application_credentials' }, { status: 400 }), 502, 'This connection is not set up correctly'],
    [() => Response.json({ error: 'invalid_grant' }, { status: 400 }), 400, 'This took too long'],
  ] as const) {
    world.instead = answer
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
  world.instead = lessThanAsked
  const end = await connect(browser, visit, 'nora')
  world.instead = null
  expect([end.status, titleOf(end)]).toEqual([200, 'The account is connected'])
  for (const words of ['This account lacks rights', 'Read and change tasks and projects', '<code>data:read_write</code>', '<code>data:delete</code>', `href="${RIGHTS_PAGE}"`, 'Somebody who looks after Todoist']) expect(end.text).toContain(words)
  const lacks = { rights: [expect.objectContaining({ right: 'data:delete' }), expect.objectContaining({ right: 'data:read_write' })], page: RIGHTS_PAGE }
  expect(await readyOf(browser)).toMatchObject({ account: { state: 'ready' }, look: { problem: null }, lacks })
  const tested = (await testOf(browser)).body
  expect(tested).toMatchObject({ ok: false, code: 'rights_missing', steps: [{ state: 'yes' }, {}, { state: 'yes' }, { question: 'can_read', state: 'no' }, {}], ready: { lacks } })
  expect(tested.message).toBe(`The account works, but it lacks rights that the connection allows: data:delete, data:read_write. An administrator of Todoist gives them here: ${RIGHTS_PAGE}`)

  // a person whose account may do less connects nothing: nobody would hear of it before their work stops
  const { visit: own } = await openAs('olivia', pageOf('own-tasks', {}), browser)
  world.instead = lessThanAsked
  const refused = await connect(browser, own, 'mia')
  expect([refused.status, titleOf(refused)]).toEqual([403, 'Your account may not do enough'])
  for (const words of ['Nothing was connected', '<code>data:read_write</code>', `href="${RIGHTS_PAGE}"`, 'Try again']) expect(refused.text).toContain(words)
  expect((await ask(browser, 'GET', `${AREA}/my-connections`)).body.connections).toMatchObject([{ connection: 'own-tasks', state: 'none' }])
})

test('the test of a connection: whose account it is, why it does not work, and whose account is tried where each person has one', async () => {
  const { browser, visit } = await openAs('olivia')
  await connect(browser, visit, 'nora')
  expect((await testOf(browser)).body).toMatchObject({ ok: true, version: null, steps: [{ state: 'yes' }, {}, { state: 'yes' }, { state: 'yes' }, { state: 'not_tested' }], warnings: [], ready: { look: { account: { name: 'Nora Nobody' }, problem: null } } })
  expect((await testOf(browser, 'with-key')).body).toMatchObject({ ok: true, ready: { way: 'key', account: null, look: { account: { name: 'Eddie Editor' } } } })
  expect((await testOf(browser, 'only-reads')).body).toMatchObject({ ok: false, code: 'no_secret', ready: { account: { state: 'none' } } })
  const own = await openAs('olivia', pageOf('own-tasks', {}), browser)
  expect((await testOf(browser, 'own-tasks')).body).toMatchObject({ ok: true, steps: [{ state: 'yes' }, {}, { state: 'not_tested', code: 'no_person_access' }, {}, {}] })
  await connect(browser, own.visit, 'mia')
  const ofOlivia = (await testOf(browser, 'own-tasks')).body
  expect([ofOlivia.ok, ofOlivia.steps[2].message, ofOlivia.ready]).toEqual([true, expect.stringContaining('It is "Mia Member"'), undefined])
  expect((await testOf(browser, 'nothing')).status).toBe(404)
  await apps.do('todoist', 'revoke', { person: 'nora' })
  const over = (await testOf(browser)).body
  expect(over).toMatchObject({ ok: false, code: 'sign_in_needed', ready: { account: { state: 'over' }, look: { account: null } } })
  expect(over.message).not.toContain('made-up-todoist')
  // nothing was changed over there by all these questions
  expect(t.lines.some(({ event }) => event === 'connection_tested')).toBe(true)
})

test('what the settings of a connection leave out: the release says so when it is installed and activated, and the connection says which of its calls fail', async () => {
  const files = Object.fromEntries(Object.entries(TASK_FILES).map(([path, text]) => [path, text.replaceAll('to-dos', 'only-reads')]))
  const { browser: otto } = await openAs('otto', '/sign-in')
  const notAllowed = [{ id: 'make-task', title: { en: 'Make a task', de: 'Eine Aufgabe anlegen' } }]
  const release = await installedRelease(program, { files: packageOf(files), version: '1.9.0' })
  const missing = [{ connection: 'only-reads', system: 'Todoist', state: 'none', rights: [], page: RIGHTS_PAGE, notAllowed }]
  expect((await ask(otto, 'GET', `${AREA}/releases/${release}`)).body.missingAccounts).toEqual(missing)
  const activated = await ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test', instead: (await ask(otto, 'GET', `${AREA}/releases`)).body.releases.find(({ isActive }: { isActive: boolean }) => isActive)?.id ?? null })
  expect([activated.status, activated.body.missingAccounts]).toEqual([200, missing])
  const [used] = await usesOf(otto, 'only-reads')
  expect(used.calls.map(({ id, isAllowed }: { id: string; isAllowed: boolean }) => [id, isAllowed])).toEqual([['add-task', false], ['open-tasks', true]])
})

test('“Check everything” with the own account of a person: it looks at everything there, and says of each start that it needs an account of the area, which is no difference', async () => {
  const { browser: adam, visit } = await openAs('adam', pageOf('own-tasks', {}))
  await connect(adam, visit, 'adam')
  const path = `${LIST}/own-tasks/check`
  expect((await ask(adam, 'POST', path, { id: crypto.randomUUID(), what: 'reads' })).status).toBe(200)
  let last: any
  await until('the check is over', async () => ((last = (await ask(adam, 'GET', path)).body.last), !['open', 'leaving'].includes(last.state)))
  expect(last.state).toBe('done')
  const { starts = {} } = APPS.todoist!
  expect(Object.keys(starts).length).toBeGreaterThan(0)
  expect(last.now.results.filter(({ kind }: any) => kind === 'start').map(({ name, state, why }: any) => [name, state, why])).toEqual(Object.keys(starts).map((name) => [name, 'refused', 'other_sign_in']))
  expect(last.now.results.filter(({ state }: any) => state === 'differs')).toEqual([])
  expect(last.now.results.find(({ name }: any) => name === 'find-tasks').state).toBe('works')
}, 60_000)

test('after all of this no code, no token and no secret of the client stands in a table, in the log or in an answer', async () => {
  const secrets = [...world.secrets, DEV_TODOIST.clientSecret, DEV_TODOIST.personalToken('eddie')]
  expect(world.secrets.size).toBeGreaterThan(10)
  const { browser: olivia } = await openAs('olivia', '/sign-in')
  const answers = JSON.stringify(await Promise.all([LIST, `${LIST}/to-dos/uses`, `${LIST}/to-dos/changes`, `${AREA}/my-connections`, `${AREA}/troubles`].map((path) => ask(olivia, 'GET', path))))
  const log = JSON.stringify(t.lines)
  const tables = (await t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  expect(tables.length).toBeGreaterThan(50)
  expect(secrets.filter((secret) => log.includes(secret) || answers.includes(secret))).toEqual([])
  for (const { s, n } of tables) expect([n, (await t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like any ($1)`, [t.owner.array(secrets.map((secret) => `%${secret}%`), 'TEXT')]))[0].n]).toEqual([n, 0])
})
