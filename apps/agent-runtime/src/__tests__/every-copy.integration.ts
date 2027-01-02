/**
 * Two copies of the Runtime behind one address, as docs/agents/install.md sets them up: each click of a person goes to the one or to the other. Each copy
 * looks for changed settings every two seconds, and whoever has just changed one opens the next page sooner. So a route that shows a setting, or what comes
 * of one, looks first. Here the second copy never looks by itself: a route that forgets to look shows the old value, and this file says which one it is.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { ROLES } from '@nexgile/agent-runtime/store'
import type { SettingOfPages } from '../area-settings/names.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { SLACK, SLACK_SECRETS } from './made-up-channels.ts'
import { PARTS_IN_FILE, ROUTE_FIXTURES, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { workerConnection } from './worker-calls.ts'

setDefaultTimeout(300_000)

const MODELS = `models:
  connections:
    house: { kind: openai-compatible, address: https://models.example.com/v1, key: none }
  areas:
    finance:
      main: { connection: house, model: large }
      judge: { connection: house, model: large }
`
const FINANCE = '/api/v1/areas/finance'

let t: TestInstallation
let first: Program
let second: Program
let ada: TestCaller
let max: TestCaller
/** Whether the second copy has looked since this was set to false. */
let looked = false
beforeAll(async () => {
  t = await createInstallation((text) => withPeopleInMemory(withFeatures(...PARTS_IN_FILE)(text)).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1, tools.example.com]\n') + MODELS, undefined, { off: 'as-written' })
  first = await t.start({ connectionsIn: 'database' })
  second = await t.start({ connectionsIn: 'database', parts: () => [] })
  ada = await addPerson(first, 'Ada', { finance: [...ROLES, 'finance-lead'] })
  max = await addPerson(first, 'Max', { finance: ['administrator'] })
  await workerConnection(first, 'finance')
  const { areaSettings } = second.runtime
  const look = areaSettings.look.bind(areaSettings)
  areaSettings.look = () => {
    looked = true
    return look()
  }
})
afterAll(() => t?.drop())

/** One change of each kind of setting that a page can change: each of them is another value than before. */
const CHANGES: Record<SettingOfPages, Array<[key: string | null, value: any]>> = {
  alerts: [['one', { when: { kind: 'queue_long', runs: 7 }, tell: [{ by: 'email', roles: ['administrator'] }] }]],
  budgets: [['one', { for: 'area', per: 'day', money: '20.00', atEnd: 'wait' }]],
  channels: [['telegram', { agents: ['helpdesk.refunds'] }]],
  checks: [],
  secrets: [['shop-key', { title: 'Shop key', renewBy: '2027-06-30' }]],
  confirmWithinDays: [[null, 77]],
  takeBackSeconds: [[null, 44]],
  connections: [
    ['made', { kind: 'mcp', settings: { url: 'https://tools.example.com/mcp', sign_in: 'none' }, test: true }],
    ['plans', { kind: 'http', settings: { url: 'https://tools.example.com/plans', sign_in: 'none' }, test: true }],
  ],
  // it leads to the one before, and is for a package that comes later: what an active one has no connection for is refused
  connectionChoices: [['trips_shop', { title: 'Shop', choices: { made: { connection: 'made' } } }]],
  content: [[null, { places: { to_model: { email: 'hide' } }, own: [{ name: 'Project', words: ['Bluebird'], then: 'refuse' }] }]],
  doorRequestsPerMinute: [[null, 77]],
  eventAddresses: [['shop_returns__k3f9a2xy', { title: 'Issues', sign: { form: 'github' } }]],
  fileDays: [[null, 77]],
  fileSizes: [[null, { file: 77, start: 300 }]],
  guards: [['shop', { rules: { data: [{ kinds: ['card'], places: ['input'], then: 'hide' }] } }]],
  improvesIn: [[null, false]],
  // over a connection that is made before
  linkPlaces: [['plans', { title: 'Store · Plans', connection: 'plans' }]],
  memoryServices: [['mem0', { address: 'https://api.mem0.ai', key: 'stored', textsLeaveTheNetwork: true }]],
  modelConnections: [['made', { kind: 'anthropic', key: 'stored' }]],
  modelFacts: [['one', { connection: 'house', model: 'changed', prices: { input: '2.40', output: '12.00' }, ends: '2027-06-30', instead: 'larger' }]],
  models: [['main', { connection: 'house', model: 'changed' }], ['embedding', { connection: 'house', model: 'changed' }]],
  nightRest: [[null, { hours: '08:00-20:00', emails: true }]],
  telephones: [[null, { home: 'DE', costly: 'refuse' }]],
  // only an area for tests has it, and this one is for real work
  testsReach: [],
  filePasswords: [[null, { ask: 'accounts', hours: 8 }]],
  observationDays: [[null, 77]],
  outsidePlaces: [['e2b', { key: { named: 'shop-key' }, uses: 'first', atOnce: 8, leavesTheNetwork: true, template: 'nexgile-box' }]],
  callMakers: [[null, ['administrator', 'it']]],
  pageOwners: [[null, ['it']]],
  pageReading: [[null, { level: 'text', by: 'here', moneyOfDay: '3.00', moneyOfFile: '1.00', pagesOfFile: 50, atOnce: 2, sends: 'checked' }]],
  pageServices: [['azure-document-intelligence', { address: 'https://pages.cognitiveservices.azure.com', key: { named: 'shop-key' }, extras: ['formulas'], priceOf1000: '16.00', pagesLeaveTheNetwork: true }]],
  parts: [['hosted', true]],
  reports: [['one', { what: { time: 'last_week', beside: 'before', by: 'cost_centre', then: 'agent' }, each: 'monday', at: '07:00', to: { by: 'email', roles: ['administrator'], as: 'xlsx', language: 'en' } }]],
  quality: [['one', { package: 'helpdesk', agent: 'refunds', judges: [{ ready: 'tone', version: 1 }], percent: 5, atMost: 20, money: '1.00' }]],
  qualityRounds: [[null, { money: '0.50' }]],
  runQuestions: [[null, { model: 'main', money: '0.50' }]],
  translations: [[null, { model: 'main', money: '0.50' }]],
  schedules: [['nights_returns__k3f9a2xy', { title: 'Each hour', at: ['0 * * * *'], timeZone: 'UTC', catchUp: 'none', whileRunning: 'leave_out', input: { order: { value: 'O-1' } } }]],
  tellsSources: [[null, true]],
  tellsUse: [[null, 'numbers']],
  tellsWhoChanged: [[null, true]],
  testsFromCases: [[null, false]],
  usage: [[null, { months: 2, byPerson: false, costCentres: [{ id: '4711', title: 'Service' }], costCentre: '4711' }]],
  work: [[null, { name: 'Acme agents', colour: '#123abc', sign: 'AG', contact: 'it-help@acme.test' }]],
  workingTime: [[null, { week: { mon: '08:00-16:00', sat: '10:00-12:00' }, holidays: 'de-by', closed: ['2027-12-24'] }]],
  writing: [[null, { days: 'ask' }]],
}

/** What the second copy cannot say here, whatever it knows of the settings. */
const NOT_ASKED: Record<string, string> = {
  'runs.in_trouble': 'it runs no engine', 'runs.failed': 'it runs no engine', 'health.ready': 'it runs no engine',
  'pages.list': 'the pages are made up in the memory of the first', 'pages.read': 'the pages are made up in the memory of the first', 'pages.answers': 'the pages are made up in the memory of the first',
  'approvals.now': 'the time of its own look is in it', 'changes.seal': 'each copy says when it has read the record, and that answer holds for ten minutes',
  'events.follow': 'it never ends', 'conversations.events': 'it never ends', 'sign_in.begin': 'it is for a browser', 'sign_in.complete': 'it is for a browser',
}

/** Where the answers are not the same, and what stands there. */
function differences(a: any, b: any, at = '', found: Record<string, string> = {}): Record<string, string> {
  if (Bun.deepEquals(a, b)) return found
  const isList = Array.isArray(a) && Array.isArray(b)
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || (isList && a.length !== b.length)) found[at] = `${JSON.stringify(a)?.slice(0, 80)} | ${JSON.stringify(b)?.slice(0, 80)}`
  else for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) differences(a[key], b[key], `${at}.${key}`, found)
  return found
}

async function change(name: string, value: any): Promise<void> {
  const [{ settingsDesk, areaSettings }, reason] = [first.runtime, 'For a test']
  const made = await settingsDesk.change('finance', { name, value, replaces: areaSettings.stored('finance').get(name)?.row.number ?? null, by: ada.id, reason })
  if (made.kind === 'refused') throw new Error(`${name}: ${JSON.stringify(made)}`)
  if (made.kind === 'changed') return
  const { digest } = (await call(first, max, 'GET', `${FINANCE}/settings/proposals`)).body.proposals.find(({ id }: { id: string }) => id === made.proposal)
  expect((await call(first, max, 'POST', `${FINANCE}/settings/proposals/${made.proposal}/approve`, { digest })).status).toBe(200)
}

test('every page says what holds now, whichever copy is asked, right after a setting was changed at the other one', async () => {
  const pages: Array<{ id: string; path: string }> = []
  for (const { id, method } of ROUTES) {
    const { who, status, request } = ROUTE_FIXTURES[id]!
    if (method !== 'GET' || status !== 200 || who === 'worker' || Object.hasOwn(NOT_ASKED, id)) continue
    const { path, headers } = await request(first, [...ROLES], ada)
    // what a browser of somebody outside sees has no setting in it
    if (!headers && (await call(first, ada, 'GET', path)).status === 200) pages.push({ id, path })
  }
  expect(pages.length).toBeGreaterThan(150)

  await second.runtime.areaSettings.look()
  const [look, trust]: Array<typeof pages> = [[], []]
  for (const page of pages) {
    looked = false
    await call(second, ada, 'GET', page.path)
    ;(looked ? trust : look)!.push(page)
  }
  for (const [kind, all] of Object.entries(CHANGES)) for (const [key, value] of all) await change(key === null ? kind : `${kind}.${key}`, value)

  const old: Record<string, Record<string, string>> = {}
  for (const { id, path } of look!) {
    const [there, here, again] = [await call(second, ada, 'GET', path), await call(first, ada, 'GET', path), await call(first, ada, 'GET', path)]
    // what is another one each time, such as the time of the answer
    const moving = differences(here.body, again.body)
    const found = Object.entries(differences(there.body, here.body)).filter(([at]) => !Object.hasOwn(moving, at))
    if (found.length > 0) old[id] = Object.fromEntries(found)
  }
  // a route that stands here shows a setting and does not look first: `await runtime.areaSettings.look()`
  expect(old).toEqual({})
  // none of them has looked, or the ones after it would not have been asked with the old settings
  expect(second.runtime.areaSettings.of('finance', 'observationDays')).not.toBe(77)
  expect(trust!.length).toBeGreaterThan(30)
})

test('what somebody has just made at the one can be used at the other', async () => {
  const more = await ROUTE_FIXTURES['budgets.give']!.request(first, [...ROLES], ada)
  expect(await call(second, ada, 'POST', more.path, more.body)).toMatchObject({ status: 200, body: { isNew: true } })

  expect(await call(first, ada, 'PUT', `${FINANCE}/channels/slack`, { settings: SLACK, secrets: SLACK_SECRETS, replaces: null, reason: 'For a test' })).toMatchObject({ status: 200 })
  const said = JSON.stringify({ type: 'event_callback', event_id: 'Ev1', team_id: 'T1', event: { type: 'message', channel_type: 'im', channel: 'D1', user: 'U1', text: 'Hello', ts: '1.1' } })
  const time = String(Math.floor(Date.now() / 1000))
  const says = async (secret: string) => (await fetch(`${second.url}/api/v1/channels/slack/finance`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-slack-request-timestamp': time, 'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${time}:${said}`).digest('hex')}` }, body: said })).status
  expect([await says(SLACK_SECRETS.signingSecret), await says('another one')]).toEqual([200, 401])
  expect(await call(second, ada, 'POST', `${FINANCE}/channels/slack/test`, { language: 'en' })).toMatchObject({ status: 200, body: { outcome: 'not_linked' } })

  await change('connections.newest', { kind: 'mcp', settings: { url: 'https://tools.example.com/mcp', sign_in: 'none' } })
  expect(await call(second, ada, 'POST', `${FINANCE}/stops`, { covers: 'connection', id: 'newest', form: 'pause', reason: 'Not yet' })).toMatchObject({ status: 201, body: { covered: true, message: null } })
})
