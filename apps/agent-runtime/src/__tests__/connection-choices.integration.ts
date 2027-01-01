/**
 * One agent and several accounts at the same system (TOL-2, #2151) in the running program, over HTTP: which account a run works with, however it begins, who may
 * choose which one, and that it stays the same until the run is over. What a start gets is tested alone in packages/agent-runtime/src/connection-choices.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { type Account, ACCOUNTS, ChoicesWorld, CHOICES, openAccounts, ORDER_FILES, reads, returns } from './choices-world.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const AREA = '/api/v1/areas/finance'
const world = new ChoicesWorld()
/** `returns`, whose first step tries again for some seconds when the shop does not answer. */
const PATIENT = Object.fromEntries(Object.entries(returns('patient')).map(([path, text]) => [path, text.replace('kind: read, ', 'kind: read, retry: { attempts: 5, wait: 1s, errors: any_error }, ')]))
let t: TestInstallation
let program: Program
/** Administrator, operator, purchasing head, approver and auditor. */
let ada: TestCaller
let otto: TestCaller
let paula: TestCaller
let lea: TestCaller
let aldo: TestCaller
let shop: TestCaller

beforeAll(async () => {
  t = await createInstallation(world.settings({ features: ['connections', 'settings', 'runs', 'schedules', 'event_addresses', 'flows', 'usage'] }))
  Object.assign(t.env, world.env)
  program = await t.start({ fetch: undefined, env: t.env })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  paula = await addPerson(program, 'Paula', { finance: ['operator', 'purchasing-head'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  aldo = await addPerson(program, 'Aldo', { finance: ['auditor'] })
  shop = await addKey(program, 'finance', 'operator')
  await openAccounts(program, returns(), reads('look'), PATIENT)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => world.forget())

const ask = (who: TestCaller, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => call(program, who, method, path.startsWith('/api') ? path : `${AREA}${path}`, body, headers)
const get = async (who: TestCaller, path: string) => (await ask(who, 'GET', path)).body
const start = (who: TestCaller, order: string, connections?: unknown, { workflow = 'returns', headers = {} as Record<string, string>, ...more } = {}) => ask(who, 'POST', `/workflows/${workflow}/runs`, { input: { order }, ...(connections !== undefined && { connections }), ...more }, headers)
async function ended(runId: string): Promise<any> {
  let run: any
  await until(`the run ${runId} is over`, async () => ['done', 'failed', 'canceled', 'rejected'].includes((run = await get(otto, `/runs/${runId}`)).state)).catch(async (error: Error) => { throw new Error(`${error.message}: ${JSON.stringify([run.state, run.waitsFor, run.waits, (await get(otto, '/troubles')).troubles, t.lines.filter(({ level }) => level !== 'info').slice(-6)])}`) })
  const { events } = await get(otto, `/runs/${runId}/events`)
  return { ...run, output: events.find(({ event }: any) => event.type === 'run.finished')?.event.output }
}
const refusal = ({ status, body }: { status: number; body: any }) => ({ status, reason: body.error?.reason, fields: body.error?.fields?.map(({ field, message }: any) => ({ field, message })) })

describe('a start by a person or a program', () => {
  test('works with the account that it names, and says so in the run, in its record and in its result', async () => {
    for (const [who, order, key] of [[otto, 'A-1', 'south'], [shop, 'A-2', 'north'], [paula, 'A-3', 'west']] as Array<[TestCaller, string, Account]>) {
      const begun = await start(who, order, { shop: key })
      expect([order, begun.status]).toEqual([order, 201])
      const run = await ended(begun.body.runId)
      expect(run).toMatchObject({ state: 'done', connections: [{ name: 'shop', key, nameTitle: 'Shop', title: CHOICES.choices[key].title }], output: { refund: `${key} ${order}` } })
      expect([world.who('read', order), world.who('booked', order)]).toEqual([[key], [key]])
      const { events } = await get(aldo, `/runs/${begun.body.runId}/events`)
      expect(events[0].event).toMatchObject({ type: 'run.started', connections: { shop: key } })
    }
    expect(Object.values(world.shops).map(({ refused }) => refused)).toEqual([0, 0, 0])
    // the filter of the list, with and without the package, beside others, and the numbers above it
    const found = async (query: string) => (await get(otto, `/runs?${query}`)).runs.map(({ connections }: any) => connections[0].key)
    expect([await found('choice=shop:west'), await found('choice=orders/shop:west'), await found('choice=shop:west&state=done&workflow=returns'), await found('choice=other/shop:west'), await found('choice=shop:east')]).toEqual([['west'], ['west'], ['west'], [], []])
    expect((await get(otto, '/runs/numbers?choice=shop:west')).runs).toBe(1)
  })

  test('gets the usual one when it names none, also in an old program that knows nothing of it', async () => {
    const { body } = await start(shop, 'B-1')
    expect((await ended(body.runId)).output).toEqual({ refund: 'north B-1' })
    expect(world.who('booked', 'B-1')).toEqual(['north'])
  })

  test('is refused before anything runs: a choice that is not there, or that is for others, with the same words and only its own choices', async () => {
    const [gone, others] = [await start(otto, 'C-1', { shop: 'nowhere' }), await start(otto, 'C-1', { shop: 'west' })]
    expect(refusal(others)).toEqual({ status: 400, reason: 'choice_wrong', fields: [{ field: 'connections.shop', message: 'This choice is not there for you. You may use "north", "south".' }] })
    expect({ ...gone.body.error, requestId: null }).toEqual({ ...others.body.error, requestId: null })
    expect(refusal(await start(shop, 'C-1', { shop: 'west' }))).toEqual(refusal(others))
    expect(await start(otto, 'C-1', { bank: 'south' })).toMatchObject({ status: 400, body: { error: { reason: 'choice_wrong', message: expect.not.stringContaining('bank') } } })
    // something that is no choice at all, such as an address, does not even get there
    for (const odd of [{ shop: 'https://shop.example.test' }, { shop: { url: 'https://shop.example.test' } }, { shop: 3 }, 'south', ['south'], { 'a b': 'c' }]) expect([odd, (await start(otto, 'C-1', odd)).status]).toEqual([odd, 400])
    expect(await t.owner`select 1 from cases where key = 'C-1'`).toHaveLength(0)
    expect(ACCOUNTS.flatMap((account) => world.shops[account].did)).toEqual([])
  })

  test('for a case that is open names the account of its run, or none: another one is told, and starts nothing', async () => {
    world.shops.south.slowMs = 1_500
    const first = await start(otto, 'D-1', { shop: 'south' })
    expect(await start(otto, 'D-1')).toMatchObject({ status: 200, body: { runId: first.body.runId, isNew: false } })
    expect(await start(otto, 'D-1', { shop: 'south' })).toMatchObject({ status: 200, body: { runId: first.body.runId } })
    expect(await start(otto, 'D-1', { shop: 'north' })).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'other_choice' } } })
    await ended(first.body.runId)
    expect(world.who('booked', 'D-1')).toEqual(['south'])
  })

  test('that is sent again with its key gives the same run, and with another account it is another request', async () => {
    const key = { 'idempotency-key': 'request E-1' }
    const first = await start(shop, 'E-1', { shop: 'south' }, { headers: key })
    expect(await start(shop, 'E-1', { shop: 'south' }, { headers: key })).toMatchObject({ status: 200, body: { runId: first.body.runId } })
    expect(await start(shop, 'E-1', { shop: 'north' }, { headers: key })).toMatchObject({ status: 409, body: { error: { reason: 'other_input' } } })
    await ended(first.body.runId)
  })
})

describe('a run', () => {
  test('that waits for a yes goes on with its account, also when the choice leads elsewhere or is gone meanwhile', async () => {
    const { runId } = (await start(otto, 'F-600', { shop: 'south' })).body
    await until('it waits', async () => (await get(otto, `/runs/${runId}`)).state === 'waiting')
    const setting = 'connectionChoices.orders_shop'
    const save = async (value: unknown, by = ada) => {
      const [{ n }] = await t.owner`select max(number) as n from area_settings where area_id = 'finance' and name = ${setting}`
      return ask(by, 'PUT', `/settings/${setting}`, { value, replaces: n, reason: 'The south is closed' })
    }
    const { south: _south, ...left } = CHOICES.choices
    expect((await save({ ...CHOICES, choices: left })).status).toBe(200)
    expect(refusal(await start(otto, 'F-1', { shop: 'south' }))).toMatchObject({ status: 400, reason: 'choice_wrong', fields: [{ message: 'This choice is not there for you. You may use "north".' }] })
    const [{ id }] = await t.owner`select id from approvals where run_id = ${runId}`
    expect((await ask(lea, 'POST', `/approvals/${id}/decide`, { answer: 'yes' })).status).toBeLessThan(300)
    const run = await ended(runId)
    // the page has no words for it any more, and shows the key
    expect(run).toMatchObject({ state: 'done', output: { refund: 'south F-600' }, connections: [{ name: 'shop', key: 'south', title: null }] })
    expect(world.who('booked', 'F-600')).toEqual(['south'])
    const [{ n }] = await t.owner`select max(number) as n from area_settings where area_id = 'finance' and name = ${setting}`
    expect((await ask(ada, 'POST', `/settings/${setting}/back`, { to: 0, replaces: n, reason: 'The south is open again' })).status).toBeLessThan(300)
  })

  test('that is repeated from a step, and one that is tried again, works with the account of before', async () => {
    const first = (await start(otto, 'G-1', { shop: 'south' }, { workflow: 'look' })).body
    await ended(first.runId)
    const again = await ask(otto, 'POST', `/runs/${first.runId}/repeat`, { step: 'order', reason: 'Once more' })
    expect(again.status).toBeLessThan(300)
    const run = await ended(again.body.runId)
    expect(run.connections).toMatchObject([{ name: 'shop', key: 'south' }])
    expect([world.shops.south.did, world.shops.north.did]).toEqual([['read G-1', 'read G-1'], []])
  })

  test('waits for its account when this one does not answer, and never takes another one that does', async () => {
    world.shops.south.isAway = true
    const [south, north] = [(await start(otto, 'K-1', { shop: 'south' }, { workflow: 'patient' })).body.runId, (await start(otto, 'K-2', { shop: 'north' }, { workflow: 'patient' })).body.runId]
    expect(await ended(north)).toMatchObject({ state: 'done', output: { refund: 'north K-2' } })
    // longer than the other one needed for everything
    await Bun.sleep(1_500)
    expect(['done', 'failed', 'canceled']).not.toContain((await get(otto, `/runs/${south}`)).state)
    expect(ACCOUNTS.map((account) => world.shops[account].did.filter((did) => did.endsWith('K-1')))).toEqual([[], [], []])
    world.shops.south.isAway = false
    expect(await ended(south)).toMatchObject({ state: 'done', output: { refund: 'south K-1' }, connections: [{ name: 'shop', key: 'south' }] })
    expect([world.who('read', 'K-1'), world.who('booked', 'K-1')]).toEqual([['south'], ['south']])
    // a step that does not try again: the run fails, and repeated by a person it asks the same one
    world.shops.south.isAway = true
    const { runId } = (await start(otto, 'K-3', { shop: 'south' })).body
    expect((await ended(runId)).state).toBe('failed')
    world.shops.south.isAway = false
    const again = await ask(otto, 'POST', `/runs/${runId}/repeat`, { step: 'order', reason: 'It answers again' })
    expect(await ended(again.body.runId)).toMatchObject({ state: 'done', output: { refund: 'south K-3' } })
    expect([new Set(world.who('read', 'K-3')), world.who('booked', 'K-3')]).toEqual([new Set(['south']), ['south']])
  })

  test('that is held by Stop in the middle goes on with its account, and one that is stopped for good books nowhere', async () => {
    for (const shop of Object.values(world.shops)) shop.slowMs = 700
    const orders = ['L-1', 'L-2', 'L-3']
    const ids = await Promise.all(orders.map(async (order, n) => (await start(otto, order, { shop: n === 1 ? 'north' : 'south' })).body.runId as string))
    await Bun.sleep(300)
    const { status, body } = await ask(otto, 'POST', '/stops', { covers: 'area', form: 'pause', reason: 'Odd amounts' })
    expect(status).toBe(201)
    expect((await ask(otto, 'POST', '/stops', { covers: 'run', id: ids[2], form: 'end', reason: 'A mistake' })).status).toBe(201)
    // what was under way comes to its end, and nothing new begins
    await Bun.sleep(1_500)
    const during = ACCOUNTS.map((account) => world.shops[account].did.length)
    await Bun.sleep(1_000)
    expect(ACCOUNTS.map((account) => world.shops[account].did.length)).toEqual(during)
    expect((await ask(otto, 'DELETE', `/stops/${body.stop.stopId}`, { reason: 'All is well' })).status).toBe(204)
    expect(await ended(ids[0]!)).toMatchObject({ state: 'done', output: { refund: 'south L-1' } })
    expect(await ended(ids[1]!)).toMatchObject({ state: 'done', output: { refund: 'north L-2' } })
    expect((await ended(ids[2]!)).state).toBe('canceled')
    expect(orders.map((order) => world.who('booked', order))).toEqual([['south'], ['north'], []])
  })
})

describe('who sees what', () => {
  test('the form of a start has the choices for whoever fills it in, and those of others only for whoever looks after the area', async () => {
    const form = async (who: TestCaller) => (await get(who, '/starts/orders.returns.by-hand/form')).connections
    const forOtto = await form(otto)
    expect([forOtto.length, forOtto[0].name, forOtto[0].title, forOtto[0].usual, forOtto[0].choices.map(({ key, isForYou, leadsTo }: any) => [key, isForYou, leadsTo?.connection])]).toEqual([1, 'shop', 'Shop', 'north', [['north', true, 'shop-north'], ['south', true, 'shop-south']]])
    expect((await form(paula))[0].choices.map(({ key }: { key: string }) => key)).toEqual(['north', 'south', 'west'])
    const both = await addPerson(program, 'Bea', { finance: ['administrator', 'operator'] })
    expect((await form(both))[0].choices).toContainEqual(expect.objectContaining({ key: 'west', isForYou: false, for: { roles: ['purchasing-head'], keys: [] } }))
  })

  test('the list of all choices is for those who see connections, and says nothing of keys to whoever does not make them', async () => {
    const body = await get(ada, '/connection-choices')
    expect(body).toMatchObject({ mayChange: true, names: [{ package: 'orders', connection: 'shop', usual: 'north', isUnused: false }] })
    expect(body.names[0].choices.map(({ key, leadsTo, for: who }: any) => [key, leadsTo.connection, leadsTo.kind, who])).toEqual([['north', 'shop-north', 'http', null], ['south', 'shop-south', 'http', null], ['west', 'shop-west', 'http', { roles: ['purchasing-head'], keys: [] }]])
    for (const who of [otto, aldo]) expect(await get(who, '/connection-choices')).toMatchObject({ mayChange: false })
    expect((await ask(lea, 'GET', '/connection-choices')).status).toBe(403)
    // the page for people offers the role, and says what it may choose
    expect((await get(ada, '/roles')).roles).toContainEqual({ role: 'purchasing-head', people: expect.any(Number), asks: [{ package: 'orders', title: expect.any(String), steps: ['Shop: West'] }] })
    expect(JSON.stringify(body)).not.toContain('the-key-of')
    const sven = await addPerson(program, 'Sven', { sales: ['administrator', 'operator'] })
    for (const path of ['/connection-choices', '/starts/orders.returns.by-hand/form', '/runs?choice=shop:south']) expect([path, (await ask(sven, 'GET', path)).status]).toEqual([path, 404])
    // an area without the part has no such page
    expect((await ask(sven, 'GET', '/api/v1/areas/sales/connection-choices')).status).toBe(404)
  })
})

describe('a release that is installed and needs one of several accounts', () => {
  /** The files of the shop, as a package that calls its connection otherwise. */
  const files = (connection: string) =>
    packageOf(Object.fromEntries(Object.entries({ ...reads('look'), ...ORDER_FILES }).map(([path, text]) => [path, text.replace(/^connection: shop$/m, `connection: ${connection}`).replace('  shop: {', `  ${connection}: {`)])), 'spares')
  const seen = async () => {
    const { names, possible } = await get(ada, '/connection-choices')
    return [...names, ...possible].filter((one: any) => one.package !== 'orders').map(({ package: name, connection, isWaiting, isUnused = null }: any) => `${name}.${connection} ${isWaiting ? 'waits' : 'active'}${isUnused === null ? ', none yet' : isUnused ? ', unused' : ''}`)
  }
  const activate = (id: string) => ask(otto, 'POST', `/releases/${id}/activate`, { reason: 'For a test' })

  test('is on the page of the choices before it is active, because it cannot be activated without them', async () => {
    const first = await installedRelease(program, { files: files('depot') }, 'finance')
    expect(await seen()).toEqual(['spares.depot waits, none yet'])
    expect(refusal(await activate(first))).toMatchObject({ status: 409, reason: 'missing_connections' })

    const setting = '/settings/connectionChoices.spares_depot'
    expect((await ask(ada, 'PUT', setting, { value: { choices: { north: { connection: 'shop-north' }, south: { connection: 'shop-south' } } }, replaces: null, reason: 'Two depots' })).status).toBe(200)
    expect(await seen()).toEqual(['spares.depot waits'])
    expect((await activate(first)).status).toBe(200)
    expect(await seen()).toEqual(['spares.depot active'])

    // the next version calls it otherwise, and an older one that is still there says nothing
    await installedRelease(program, { files: files('store') }, 'finance')
    expect(await seen()).toEqual(['spares.depot active', 'spares.store waits, none yet'])
  })
})
