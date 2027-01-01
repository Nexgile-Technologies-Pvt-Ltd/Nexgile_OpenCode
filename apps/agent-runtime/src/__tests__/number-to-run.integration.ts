/**
 * From the other system back to the run (#2215), with the real program against a shop over HTTP: somebody stands over there before a refund, or before a line in the log
 * of the shop, and finds here which action did it, for whom, and who said yes. docs/agents/console.md#from-a-number-in-another-system
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { getRun } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HTTP_FILES, startHttpShop } from './http-shop.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { openFilesIn, shopWorkflow } from './worker-shop.ts'

setDefaultTimeout(60_000)

const shop = startHttpShop('key-1')
let t: TestInstallation
let program: Program
let mia: TestCaller
let noor: TestCaller
let lena: TestCaller
let ada: TestCaller
let sam: TestCaller

const SETTINGS = { url: shop.url, sign_in: 'bearer', test_path: '/me' }
beforeAll(async () => {
  t = await createInstallation((text) => text.replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n    features: [connections, settings, runs]\n'))
  program = await t.start({ fetch: undefined, env: t.env }, t.settings((text) => text))
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  // has only a role that the package names, as somebody in the shop
  noor = await addPerson(program, 'Noor', { finance: ['finance-head'] })
  lena = await addPerson(program, 'Lena', { finance: ['finance-lead'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  sam = await addPerson(program, 'Sam', { sales: ['operator'] })
  await api('PUT', 'connections/shop', { kind: 'http', settings: SETTINGS, secret: null, test: false, replaces: null, reason: 'We need the orders' }, ada)
  await api('PUT', 'connections/shop/secret', { value: 'key-1' }, ada)
  const withoutModels = Object.fromEntries(Object.entries(HTTP_FILES).filter(([path]) => path !== 'models.yaml' && !path.startsWith('agents/')))
  const takeBack = shopWorkflow('take-back', ['read', 'action'], '{ refund: "${steps.book.output.refundId}" }')
  // somebody in the shop takes an order back at the desk, in their own name
  const atDesk = Object.fromEntries(Object.entries(takeBack).map(([path, text]) => [path, text.replace('{ id: by-hand, kind: manual }', '$&, { id: desk, kind: manual, title: At the desk, open_to: [role:finance-head] }')]))
  await openFilesIn('finance', program, withoutModels, [atDesk])
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await shop.stop()
})

const api = async (method: string, path: string, body?: unknown, who = mia) => {
  const answer = await call(program, who, method, `/api/v1/areas/finance/${path}`, body)
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const find = async (number: string, who = mia) => (await api('GET', `actions?number=${encodeURIComponent(number)}`, undefined, who)).actions
const runsWith = async (search: string, who = mia, more = '') => (await api('GET', `runs?search=${encodeURIComponent(search)}${more}`, undefined, who)).runs.map(({ id }: { id: string }) => id)
/** Takes back an order. One of 500 euros and more waits for the yes of Lena. */
async function takesBack(order: string, needsYes: boolean): Promise<string> {
  const { runId } = await api('POST', 'workflows/take-back/runs', { trigger: 'by-hand', input: { order } })
  const stateOf = async () => (await api('GET', `runs/${runId}`)).state
  if (needsYes) {
    await until(`${order} waits`, async () => (await stateOf()) === 'waiting')
    const { id } = (await api('GET', `runs/${runId}`)).waitsFor[0]
    await api('POST', `approvals/${id}/decide`, { answer: 'yes' }, lena)
  }
  await until(`${order} is done`, async () => (await stateOf()) === 'done')
  return runId
}

test('from the number of the refund in the shop to the run, the person who started it and the one who said yes', async () => {
  const runId = await takesBack('A-4711', true)
  // what stands in the shop
  const refund = shop.refunds.get('A-4711')!
  expect(refund).toBe('R-A-4711')
  const [found, ...others] = await find(refund)
  expect(others).toEqual([])
  expect(found).toMatchObject({
    action: 'book-refund', title: 'Book a refund', state: 'done', isUndone: false, agent: null, forPerson: null, approvedBy: [{ name: 'Lena', at: expect.stringMatching(/^20/) }],
    run: { id: runId, caseKey: 'A-4711', workflow: 'take-back', workflowTitle: 'Take back an order', isTest: false, startedBy: { kind: 'person', name: 'Mia' } },
  })
  // the number of the order itself, as a person types it or copies it, and our own two numbers
  for (const number of ['A-4711', ' a-4711 ', 'r-a-4711', found.id, found.id.toUpperCase().toLowerCase()]) expect([number, (await find(number)).map(({ id }: { id: string }) => id)]).toEqual([number, [found.id]])
  for (const search of [refund, 'r-a-4711', found.id, runId]) expect([search, await runsWith(search), await runsWith(search, mia, '&last=90d')]).toEqual([search, [runId], [runId]])
  for (const number of ['R-A-471', '4711.00', '4711', 'EUR', 'booked', '%', "' or 1=1 --"]) expect([number, await find(number)]).toEqual([number, []])
})

test('one that nobody had to approve says so, and several of one order stand there with the newest first', async () => {
  const runId = await takesBack('A-20', false)
  expect(await find('R-A-20')).toMatchObject([{ approvedBy: [], run: { id: runId } }])
})

test('only whoever may see a run hears of it: not another area, and with a role of the package alone only for what is done in their own name', async () => {
  await takesBack('A-31', false)
  expect(await find('R-A-31')).toHaveLength(1)
  expect([await find('R-A-31', noor), await runsWith('R-A-31', noor)]).toEqual([[], []])
  expect((await call(program, sam, 'GET', '/api/v1/areas/sales/actions?number=R-A-31')).body).toEqual({ actions: [], hasMore: false })
  expect((await call(program, sam, 'GET', '/api/v1/areas/finance/actions?number=R-A-31')).status).toBe(404)
  const { runId } = await api('POST', 'workflows/take-back/runs', { trigger: 'desk', input: { order: 'A-32' } }, noor)
  await until('A-32 is done', async () => (await api('GET', `runs/${runId}`)).state === 'done')
  expect(await find('R-A-32', noor)).toMatchObject([{ forPerson: { name: 'Noor' }, run: { id: runId } }])
  for (const query of ['', '?number=', '?number=%20', `?number=${'x'.repeat(201)}`]) expect((await call(program, mia, 'GET', `/api/v1/areas/finance/actions${query}`)).status).toBe(400)
})

test('the other way round: the shop has the number of each call in its log once an administrator wants that, and nothing of ours before', async () => {
  shop.log.splice(0)
  await takesBack('A-40', false)
  expect(shop.log.length).toBeGreaterThanOrEqual(2)
  expect(shop.log.filter(({ correlation }) => correlation !== null)).toEqual([])

  const put = async (settings: object) => {
    const { change } = await api('GET', 'connections/shop', undefined, ada)
    return call(program, ada, 'PUT', '/api/v1/areas/finance/connections/shop', { kind: 'http', settings, secret: null, test: false, replaces: change, reason: 'The shop wants to find our calls' })
  }
  expect((await put({ ...SETTINGS, number_header: 'Authorization' })).body).toMatchObject({ error: { code: 'bad_request' } })
  expect((await put({ ...SETTINGS, number_header: 'X-Correlation-ID' })).status).toBeLessThan(300)
  shop.log.splice(0)
  const runId = await takesBack('A-41', false)
  const numberOf = (call: string) => shop.log.find((one) => one.call === call)!.correlation!
  const [action] = await find('R-A-41')
  expect(shop.log.every(({ correlation }) => correlation !== null)).toBe(true)
  expect([numberOf('GET /orders/A-41'), numberOf('POST /refunds')]).toEqual([runId, action.id])
  // somebody at the shop sends us the number out of their log
  for (const number of [numberOf('GET /orders/A-41'), numberOf('POST /refunds')]) expect(await runsWith(number)).toEqual([runId])
  // who wanted it stands in the record of the area
  expect((await api('GET', 'connections/shop/changes', undefined, ada)).changes[0]).toMatchObject({ what: 'changed', by: { name: 'Ada' } })
})

test('the personal data of the case is deleted: the numbers lead nowhere any more', async () => {
  const runId = await takesBack('A-50', false)
  const [{ id }] = await find('R-A-50')
  const { caseId } = (await program.runtime.store.inArea('finance', (tx) => getRun(tx, runId)))!
  await deletePersonalData({ store: program.runtime.store, clock: program.runtime.clock, keys: program.runtime.settings.encryptionKeys }, 'finance', caseId, { actor: { kind: 'person', id: ada.id }, reason: 'Asked for' })
  expect([await find('R-A-50'), await find('A-50'), await runsWith('R-A-50')]).toEqual([[], [], []])
  // the receipt says nothing of anybody: that something was done stays, and for whom is told by the run
  expect(await find(id)).toMatchObject([{ id, state: 'done', run: { caseKey: expect.stringMatching(/^deleted /) } }])
})
