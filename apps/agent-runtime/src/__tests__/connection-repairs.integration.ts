/**
 * A key runs out while cases are at work (CNX-1, #2009): with the real program, over its routes, against a shop over HTTP that takes one key at a
 * time. Steps, agents and actions wait, nothing is done twice, and all go on by themselves when somebody gives the new key.
 */
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HTTP_FILES, startHttpShop } from './http-shop.ts'
import { killAll, killProcess, startProcess } from './own-process.ts'
import type { Off } from './all-parts.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { openFilesIn, shopWorkflow } from './worker-shop.ts'

setDefaultTimeout(60_000)

const shop = startHttpShop('key-1')
const ON = 'features: [connections, settings]'
/** The settings file, for a program that is a process of its own. */
let file = ''
let t: TestInstallation
let program: Program
let vendors: MadeUpVendors
let mia: TestCaller
let lea: TestCaller
let ada: TestCaller
let bea: TestCaller

const start = (change: (text: string) => string = (text) => text, off?: Off) => t.start({ fetch: undefined, env: t.env, repairTimes: { roundMs: 200, fineMs: 500 } }, t.settings(change, off))
beforeAll(async () => {
  vendors = await startVendors()
  t = await createInstallation((text) => (file = `${text.replace(/^( {2}finance:\n)/m, `$1    connectionHosts: [127.0.0.1]\n    ${ON}\n`)}models:
  connections: { made-up: { kind: openai-compatible, address: "${vendors.address}/v1", key: none } }
  exchangeRates: { EUR: "1.10" }
  areas:
    finance:
      main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } }
`))
  program = await start()
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  bea = await addPerson(program, 'Bea', { finance: ['builder'] })
  await saveShop()
  await giveKey('key-1')
  await openFilesIn('finance', program, HTTP_FILES, [
    shopWorkflow('returns', ['read', 'agent', 'action'], '{ refund: "${steps.book.output.refundId}" }'),
    shopWorkflow('looks', ['read'], '{ amount: "${steps.order.output.amount}" }'),
    shopWorkflow('asks', ['agent'], '{ reason: "${steps.why.output.reason}" }'),
  ])
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await vendors?.close()
  await shop.stop()
})
beforeEach(() => {
  vendors.reset()
  shop.booked.length = shop.refused = 0
})

const AREA = '/api/v1/areas/finance'
const api = async (caller: TestCaller, method: string, path: string, body?: unknown) => {
  const answer = await call(program, caller, method, `${AREA}/${path}`, body)
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const saveShop = async () =>
  api(ada, 'PUT', 'connections/shop', { kind: 'http', settings: { url: shop.url, sign_in: 'bearer', test_path: '/me' }, secret: null, test: false, replaces: null, reason: 'We need the orders' })
const giveKey = (value: string) => api(ada, 'PUT', 'connections/shop/secret', { value })
const testNow = (who = mia) => api(who, 'POST', 'connections/shop/test')
const shown = async (who = mia) => (await api(who, 'GET', 'connections')).connections.find((one: { name: string }) => one.name === 'shop')
const troubles = async () => (await api(mia, 'GET', 'troubles')).troubles.filter((one: { code: string }) => one.code === 'connection.refused')
const begin = async (workflow: string, order: string): Promise<string> => (await api(mia, 'POST', `workflows/${workflow}/runs`, { input: { order } })).runId
const run = (runId: string) => api(mia, 'GET', `runs/${runId}`)
const comesTo = (runId: string, state: string) => until(`${runId} is ${state}`, async () => {
  const now = await run(runId)
  if (now.state === 'failed' && state !== 'failed') throw new Error(JSON.stringify(now.error))
  return now.state === state
})
const waitsForShop = (runId: string) => until(`${runId} waits for the shop`, async () => (await run(runId)).waitsFor.some(({ about, name }: { about: string; name: string }) => about === 'connection' && name === 'shop'))
const events = async (runId: string): Promise<Array<Record<string, any>>> => (await api(mia, 'GET', `runs/${runId}/events?limit=200`)).events.map(({ event }: { event: unknown }) => event)
const clerkReads = (order: string) => vendors.plan({ kind: 'tool', name: 'get-order', input: JSON.stringify({ order }) }, { kind: 'text', text: ['{"reason":"broken"}'] })

describe('the key of the shop has run out', () => {
  test('a step, an agent and an action with an approval wait, and all go on when somebody gives the new one', async () => {
    clerkReads('A-700')
    const paid = await begin('returns', 'A-700')
    // it waits for Lea, and its read was done with the old key
    await until('Lea is asked', async () => (await run(paid)).waitsFor.some(({ about }: { about: string }) => about === 'approval'))
    shop.key = 'key-2'
    const looks = await Promise.all(['A-1', 'A-2', 'A-3'].map((order) => begin('looks', order)))
    clerkReads('A-9')
    const asks = await begin('asks', 'A-9')
    const { id } = (await run(paid)).waitsFor.find(({ about }: { about: string }) => about === 'approval')
    await api(lea, 'POST', `approvals/${id}/decide`, { answer: 'yes' })
    for (const runId of [...looks, asks, paid]) await waitsForShop(runId)
    expect((await run(looks[0]!)).state).toBe('waiting')
    expect(shop.booked).toEqual([])
    // whoever looks after the connection reads it, and the shop is left alone meanwhile
    expect(await shown()).toMatchObject({ waiting: 5, lastTest: { ok: false, code: 'sign_in_needed', question: 'sign_in', by: null, refusedSince: expect.any(String), goodAt: null } })
    expect(await troubles()).toMatchObject([{ about: { connection: 'shop' }, message: expect.stringContaining('Runs that need it wait, and go on by themselves when it is repaired.') }])
    const { refused } = shop
    await Bun.sleep(1_000)
    expect(shop.refused).toBe(refused)

    // a wrong one is not enough
    await giveKey('key-3')
    await until('the new key was tried', () => shop.refused > refused)
    await Bun.sleep(400)
    expect((await shown()).waiting).toBe(5)
    await giveKey('key-2')
    await Promise.all([...looks, asks, paid].map((runId) => comesTo(runId, 'done')))
    expect(shop.booked).toEqual(['A-700'])
    expect(await troubles()).toEqual([])
    expect(await shown()).toMatchObject({ waiting: 0, lastTest: { ok: true, by: null, refusedSince: null, goodAt: expect.any(String) } })
    const record = await events(paid)
    expect(record.filter(({ type }) => type === 'approval.asked')).toHaveLength(1)
    expect(record.filter(({ type, tool, actionId }) => type === 'action.done' && JSON.stringify([tool, actionId]).includes('book-refund')).length).toBeLessThanOrEqual(1)
  })

  test('the test of a person lets them go on at once, says who made it, and shows every line', async () => {
    // the account was locked over there and is open again: here nothing was changed
    shop.key = 'locked'
    const runId = await begin('looks', 'A-4')
    await waitsForShop(runId)
    expect(await testNow()).toMatchObject({ ok: false, code: 'sign_in_needed' })
    expect((await run(runId)).state).toBe('waiting')
    shop.key = 'key-2'
    expect(await testNow()).toMatchObject({ ok: true })
    await comesTo(runId, 'done')
    const { lastTest } = await api(ada, 'GET', 'connections/shop')
    expect(lastTest).toMatchObject({ ok: true, by: { id: mia.id, name: 'Mia' }, at: expect.any(String), refusedSince: null })
    expect(lastTest.steps.map(({ question, state }: { question: string; state: string }) => `${question} ${state}`)).toEqual(['reached yes', 'certificate not_tested', 'sign_in yes', 'can_read yes', 'no_write not_tested'])
    // whoever builds sees how it stands, and tests nothing
    expect((await shown(bea)).lastTest).toMatchObject({ ok: true })
    expect((await call(program, bea, 'POST', `${AREA}/connections/shop/test`)).status).toBe(403)
  })

  test('the program ends while they wait: they go on after its next start', async () => {
    shop.key = 'key-4'
    const runId = await begin('looks', 'A-5')
    await waitsForShop(runId)
    await program.stop()
    shop.key = 'key-2'
    program = await start()
    expect((await run(runId)).state).toBe('waiting')
    await testNow()
    await comesTo(runId, 'done')
  })

  test('two programs: whoever waits in one goes on after a test in the other', async () => {
    const second = await startProcess(t, file)
    shop.key = 'key-5'
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => begin('looks', `A-${i + 10}`)))
    for (const runId of all) await waitsForShop(runId)
    // each program has asked with the wrong key at the most as often as calls were on their way at the same time, and one test was made
    expect(shop.refused).toBeLessThanOrEqual(all.length + 2)
    shop.key = 'key-2'
    expect((await call(second as unknown as Program, mia, 'POST', `${AREA}/connections/shop/test`)).body).toMatchObject({ ok: true })
    await Promise.all(all.map((runId) => comesTo(runId, 'done')))
    await killProcess(second, 'SIGTERM')
  })

  test('while a person has stopped the connection, the program asks nothing by itself, also not with a new key', async () => {
    shop.key = 'key-7'
    const runId = await begin('looks', 'A-60')
    await waitsForShop(runId)
    const { stopId } = (await api(mia, 'POST', 'stops', { covers: 'connection', id: 'shop', form: 'pause', reason: 'The shop is moved to another machine' })).stop
    const { refused } = shop
    await giveKey('key-8')
    // it looks every 200 ms at what has changed
    await Bun.sleep(1_500)
    expect(shop.refused).toBe(refused)
    expect((await run(runId)).state).toBe('waiting')
    shop.key = 'key-2'
    await giveKey('key-2')
    await api(mia, 'DELETE', `stops/${stopId}`, { reason: 'It is there again' })
    await comesTo(runId, 'done')
  })

  test('a person ends a run that waits, and nothing of it is left', async () => {
    shop.key = 'key-6'
    const runId = await begin('looks', 'A-6')
    await waitsForShop(runId)
    await api(mia, 'POST', 'stops', { covers: 'run', id: runId, form: 'end', reason: 'Enough' })
    await comesTo(runId, 'canceled')
    await until('nobody waits', async () => (await shown()).waiting === 0)
    shop.key = 'key-2'
    await testNow()
    await until('its wait is gone', async () => (await t.owner`select 1 from connection_waits`).length === 0)
  })
})

test('the connection is not there any more while a case is open: it waits, and goes on when there is one with this name again', async () => {
  // no page takes away what a release needs. Whoever runs the Runtime can
  const { change } = await api(ada, 'GET', 'connections/shop')
  expect((await call(program, ada, 'POST', `${AREA}/settings/connections.shop/back`, { to: 0, replaces: change, reason: 'Not needed' })).body.error).toMatchObject({ reason: 'in_use' })
  await program.stop()
  program = await start((text) => text.replace(ON, 'features: [connections]'), 'as-written')
  const runId = await begin('looks', 'A-7')
  await waitsForShop(runId)
  expect((await run(runId)).waitsFor).toMatchObject([{ about: 'connection', name: 'shop', key: 'http' }])
  await program.stop()
  program = await start()
  await comesTo(runId, 'done')
})

test('where the part "connections" is off, a step fails as before', async () => {
  await program.stop()
  t.env.SHOP_KEY = 'key-2'
  program = await start((text) => text.replace(ON, `connections:\n      shop: { kind: http, settings: { url: "${shop.url}", sign_in: bearer, test_path: /me }, secret: { env: SHOP_KEY } }`), 'as-written')
  await comesTo(await begin('looks', 'A-80'), 'done')
  shop.key = 'key-7'
  const runId = await begin('looks', 'A-8')
  await comesTo(runId, 'failed')
  expect((await run(runId)).error).toMatchObject({ code: 'sign_in_needed' })
  expect((await troubles())[0].message).toContain('so steps that need it fail')
})
