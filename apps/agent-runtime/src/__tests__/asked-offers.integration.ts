/** Which of our agents others may ask, as administrators say it and as others then find it (OPN-4). */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { listAreaEvents, StoreError } from '@nexgile/agent-runtime/store'
import { ASKED, type AskedWorld, askedWorld, asking, callerKey } from './asked-world.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let w: AskedWorld
let ada: TestCaller
let partner: TestCaller
beforeAll(async () => {
  w = await askedWorld()
  ada = await addPerson(w.program, 'Ada', { finance: ['administrator'] })
  partner = await callerKey(w.program)
})
afterAll(() => w?.drop())

const AREA = '/api/v1/areas/finance/asked'
const WHY = 'The carrier asks for it.'
const list = async (who = ada) => (await call(w.program, who, 'GET', AREA)).body
const offer = async (name: string) => (await list()).offers.find((one: any) => one.name === name)
const change = async (name: string, more: object) => call(w.program, ada, 'POST', `${AREA}/offers`, { kind: 'workflow', package: 'orders', name, on: true, callers: [partner.id], seen: (await offer(name))?.version ?? 0, reason: WHY, ...more })
const switched = async (on: boolean) => call(w.program, ada, 'POST', `${AREA}/switch`, { on, seen: (await list()).version, reason: WHY })
const card = (name: string) => fetch(w.cardAt(name))
const ask = async (name: string, who = partner) =>
  await call(w.program, who, 'POST', `/a2a/finance/${name}`, { jsonrpc: '2.0', id: 1, method: 'ListTasks', params: {} }, { 'a2a-version': '1.0' })
/** What this caller finds in the list of all cards. */
const listed = async (who = partner) => (await call(w.program, who, 'GET', '/a2a/finance/agents')).body.agents.map(({ url }: any) => url)
/** The same words at each address that is none, so that nobody learns what is behind it. */
const nothingThere = async (name: string, who = partner) => {
  const [found, asked] = [await card(name), await ask(name, who)]
  return [found.status, await found.json().then((body: any) => body.error.message), asked.status, asked.body.error.message]
}
const NOT_THERE = [404, 'There is no agent at this address.', 404, 'There is no agent at this address.']

test('at first nothing is there for others, and the list has everything that could be', async () => {
  expect(await list()).toMatchObject({ on: false, version: 0, changed: null, days: 30, timeZone: 'Europe/Berlin' })
  expect((await list()).offers.map(({ name, on, card: at, version, release, forPrograms, forPeople, callers, refused }: any) => [name, on, at, version, release, forPrograms, forPeople, callers, refused])).toEqual(
    ['asks', 'inner', 'refuses', 'returns', 'tells', 'thanks', 'waits'].map((name) => [name, false, null, 0, expect.any(String), true, true, [], []]),
  )
  for (const who of [partner, NOBODY]) expect(await nothingThere('tells', who)).toEqual(NOT_THERE)
})

test('one is there when it and its area are switched on, and is gone for everybody when one of them is not', async () => {
  const { status, body } = await change('tells', {})
  expect([status, body]).toEqual([200, { version: 1, card: w.cardAt('tells') }])
  expect(await nothingThere('tells')).toEqual(NOT_THERE)
  expect((await switched(true)).body).toEqual({ version: 1 })
  expect([(await card('tells')).status, (await ask('tells')).status]).toEqual([200, 200])
  // its neighbour is not there
  expect(await nothingThere('returns')).toEqual(NOT_THERE)
  expect((await switched(false)).body).toEqual({ version: 2 })
  expect(await nothingThere('tells')).toEqual(NOT_THERE)
  await switched(true)
  expect((await change('tells', { on: false })).body.version).toBe(2)
  expect(await nothingThere('tells')).toEqual(NOT_THERE)
  expect((await change('tells', {})).body).toEqual({ version: 3, card: w.cardAt('tells') })
})

describe('who may ask', () => {
  test('is whoever stands on its list, and nobody else, whatever their key can do over REST', async () => {
    const operator = await addKey(w.program, 'finance', 'operator')
    expect([(await ask('tells', operator)).status, (await ask('tells', NOBODY)).status]).toEqual([403, 401])
    // nor does it learn from the list what it cannot ask
    expect([await listed(), await listed(operator), (await call(w.program, NOBODY, 'GET', '/a2a/finance/agents')).status]).toEqual([[w.cardAt('tells')], [], 401])
    await change('tells', { callers: [partner.id, operator.id] })
    expect((await ask('tells', operator)).status).toBe(200)
    expect((await offer('tells')).callers.map(({ key, hasEnded }: any) => [key, hasEnded]).sort()).toEqual([[partner.id, false], [operator.id, false]].sort())
    await change('tells', { callers: [partner.id] })
    expect((await ask('tells', operator)).status).toBe(403)
  })

  test('is a program that may ask agents or start runs: none of another area, none that only reads, and none that has ended', async () => {
    const wrong = [await addKey(w.program, 'finance', 'auditor'), await addKey(w.program, 'sales', 'caller'), await addKey(w.program, 'finance', 'caller', { revoked: true }), await addKey(w.program, 'finance', 'caller', { endsAt: new Date(Date.now() - 1000) })]
    const possible = (await call(w.program, ada, 'GET', `${AREA}/callers`)).body.callers.map(({ key }: any) => key)
    expect(possible).toContain(partner.id)
    for (const one of [...wrong, { id: 'nobody' }]) {
      expect(possible).not.toContain(one.id)
      const { status, body } = await change('returns', { callers: [partner.id, one.id] })
      expect([status, body.error.fields]).toEqual([400, [{ field: 'callers.1', message: 'is no program that can ask' }]])
    }
    expect((await offer('returns')).version).toBe(0)
    // and a key of another area is as unknown at an address here as one that nobody has made
    expect((await ask('tells', wrong[1])).status).toBe(401)
  })

  test('a key that ends is refused at once, and stands in the list as ended', async () => {
    const short = await callerKey(w.program)
    await change('tells', { callers: [partner.id, short.id] })
    expect((await ask('tells', short)).status).toBe(200)
    expect((await call(w.program, ada, 'DELETE', `/api/v1/areas/finance/access-keys/${short.id}`)).status).toBe(204)
    expect((await ask('tells', short)).status).toBe(401)
    expect((await offer('tells')).callers.find(({ key }: any) => key === short.id).hasEnded).toBe(true)
    // whoever saves the list as it is may keep it there
    expect((await change('tells', { on: false, callers: [partner.id, short.id] })).status).toBe(200)
    await change('tells', { callers: [partner.id] })
  })
})

test('only an administrator changes it, with a reason, and from what is true now', async () => {
  const body = { kind: 'workflow', package: 'orders', name: 'tells', on: false, callers: [], seen: (await offer('tells')).version, reason: WHY }
  for (const role of ['builder', 'operator', 'auditor', 'approver']) {
    const who = await addPerson(w.program, role, { finance: [role] })
    expect([role, (await call(w.program, who, 'POST', `${AREA}/offers`, body)).status, (await call(w.program, who, 'POST', `${AREA}/switch`, { on: false, seen: 3, reason: WHY })).status]).toEqual([role, 403, 403])
  }
  expect((await call(w.program, await addPerson(w.program, 'Grace', { sales: ['administrator'] }), 'GET', AREA)).status).toBe(404)
  expect((await call(w.program, ada, 'POST', `${AREA}/offers`, { ...body, reason: '  ' })).body.error.fields).toEqual([{ field: 'reason', message: 'says why: it stands in the record of the area' }])
  expect((await call(w.program, ada, 'POST', `${AREA}/offers`, { ...body, seen: body.seen - 1 })).body.error).toMatchObject({ code: 'conflict', reason: 'changed_meanwhile' })
  // two people at the same moment: one of them hears that the other was faster
  const both = await Promise.all([false, false].map(() => call(w.program, ada, 'POST', `${AREA}/offers`, body)))
  expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
  const first = await Promise.all([0, 1].map(() => call(w.program, ada, 'POST', `${AREA}/offers`, { ...body, name: 'waits', on: true, seen: 0 })))
  expect(first.map(({ status }) => status).sort()).toEqual([200, 409])
  await change('tells', {})
})

test('each change stands in the record of the area, with what was before, and one that changes nothing does not', async () => {
  const before = await offer('tells')
  await change('tells', { on: false })
  await change('tells', { on: false })
  const events = await w.program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['asked.changed'], limit: 2 }))
  const details = JSON.parse(JSON.stringify(events[0])).details
  expect(details).toMatchObject({ address: 'tells', kind: 'workflow', package: 'orders', name: 'tells', on: false, callers: [partner.id], before: { on: true, callers: [partner.id] }, reason: WHY })
  expect((await offer('tells')).version).toBe(before.version + 1)
  await change('tells', {})
  // the switch of the area too, and whoever has an old page before them hears so even then
  const { on, version } = await list()
  expect([on, (await switched(true)).body.version, (await list()).version]).toEqual([true, version, version])
  expect((await call(w.program, ada, 'POST', `${AREA}/switch`, { on: true, seen: version - 1, reason: WHY })).body.error).toMatchObject({ code: 'conflict', reason: 'changed_meanwhile' })
  await switched(false)
  await switched(true)
  const both = await w.program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['asked.switched_on', 'asked.switched_off'], limit: 2 }))
  expect(both.map(({ type, details }) => [type, (details as any).reason])).toEqual([['asked.switched_on', WHY], ['asked.switched_off', WHY]])
  // what nobody has ever offered cannot be switched off either
  for (const on of [true, false]) expect([(await change('none', { on })).status, (await change('tells', { on, package: 'none' })).status]).toEqual([404, 404])
})

test('without the switch in the settings nothing is there, whatever an administrator has said before, and everything as before with it', async () => {
  const without = await w.start({}, (text) => text.replaceAll('features: [a2a, ', 'features: ['), ['a2a'])
  const at = async (who: TestCaller, method: string, path: string, body?: object) => {
    const { status, body: said } = await call(without, who, method, path, body, { 'a2a-version': '1.0' })
    return [status, said.error?.message]
  }
  const none = [404, 'There is no agent at this address.']
  expect((await ask('tells')).status).toBe(200)
  for (const who of [partner, NOBODY]) {
    expect(await at(who, 'GET', '/a2a/finance/tells/.well-known/agent-card.json')).toEqual(none)
    expect(await at(who, 'POST', '/a2a/finance/tells', { jsonrpc: '2.0', id: 1, method: 'ListTasks', params: {} })).toEqual(none)
    expect(await at(who, 'GET', '/a2a/finance/tells/tasks')).toEqual(none)
    expect([(await at(who, 'GET', '/a2a/finance/agents'))[0], (await at(who, 'GET', '/a2a/keys'))[0]]).toEqual([404, 404])
  }
  for (const [method, path, body] of [['GET', ''], ['GET', '/callers'], ['GET', '/card?kind=workflow&package=orders&name=tells'], ['POST', '/switch', { on: false, seen: 0, reason: WHY }], ['POST', '/offers', { kind: 'workflow', package: 'orders', name: 'tells', on: false, callers: [], seen: 0, reason: WHY }]] as const) {
    expect([path, (await at(ada, method, `${AREA}${path}`, body))[0]]).toEqual([path, 404])
  }
  // the runs that others have begun are runs, and the area works as it did
  expect((await at(ada, 'GET', '/api/v1/areas/finance/runs'))[0]).toBe(200)
})

test('the card is the one of the active release, before it is switched on too', async () => {
  const shown = (await call(w.program, ada, 'GET', `${AREA}/card?kind=workflow&package=orders&name=returns`)).body
  expect(shown).toMatchObject({ url: w.cardAt('returns'), card: { name: 'Take back an order', skills: [{ id: 'returns', tags: ['finance', 'orders'] }], supportedInterfaces: [{ url: w.at('returns') }, { url: w.at('returns') }] } })
  expect((await call(w.program, ada, 'GET', `${AREA}/card?kind=workflow&package=orders&name=tells`)).body.card).toEqual(await (await card('tells')).json())
  expect((await call(w.program, ada, 'GET', `${AREA}/card?kind=workflow&package=orders&name=none`)).status).toBe(404)
})

test('what was asked and what was refused stands beside it, with no word of what came', async () => {
  const send = (...data: object[]) => call(w.program, partner, 'POST', '/a2a/finance/tells', { jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message: { messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: data.map((one) => ({ data: one })) } } }, { 'a2a-version': '1.0' })
  const before = (await offer('tells')).asked.tasks
  expect((await send({ order: 'A-1', note: 'x' })).body.result.task.status.state).toBe('TASK_STATE_COMPLETED')
  // the sentence for the caller says what was wrong with its own word, and the one that stays does not
  expect((await send({ order: 'A-2', 'secret of Olivia': 1 }, { 'secret of Olivia': 2 })).body.error).toMatchObject({ code: -32602, message: expect.stringContaining('secret of Olivia') })
  await ask('tells', NOBODY)
  await until('it was counted', async () => (await offer('tells')).refused.some(({ code, key }: any) => code === 'INVALID_PARAMS' && key === partner.id))
  const { asked, refused } = await offer('tells')
  expect(asked).toMatchObject({ tasks: before + 1, failed: 0, lastAt: expect.any(String), by: [{ key: partner.id, tasks: before + 1 }] })
  expect(JSON.stringify(refused)).not.toContain('Olivia')
  expect(refused.find(({ code }: any) => code === 'NOT_SIGNED_IN')).toMatchObject({ key: null, name: null, count: expect.any(Number) })
  // many in one moment are written down together, and each of them counts
  const count = async () => (await offer('tells')).refused.find(({ code, key }: any) => code === 'METHOD_NOT_FOUND' && key === partner.id)?.count ?? 0
  expect(await count()).toBe(0)
  await Promise.all(Array.from({ length: 7 }, () => call(w.program, partner, 'POST', '/a2a/finance/tells', { jsonrpc: '2.0', id: 1, method: 'None', params: {} }, { 'a2a-version': '1.0' })))
  await until('all of them were counted', async () => (await count()) === 7)
})

test('whoever comes while the database can take nothing hears when to come again', async () => {
  const { store } = w.program.runtime
  const inArea = store.inArea
  store.inArea = async () => {
    throw new StoreError('full', 'made up for a test')
  }
  try {
    const { status, headers, body } = await ask('tells')
    expect([status, headers.get('retry-after'), body.error.message]).toEqual([503, '5', 'The disk of the database of the Runtime is full, so this was not done, or not to its end. An operator makes room there. Then look at what holds, and do it again.'])
  } finally {
    store.inArea = inArea
  }
})

test('a workflow with the name of the list of all cards gets another address', async () => {
  await activate(w.program, { ...ASKED, ...asking('agents') })
  try {
    expect((await change('agents', {})).body.card).toBe(w.cardAt('orders-agents'))
    expect((await card('orders-agents')).status).toBe(200)
    expect(await nothingThere('agents')).toEqual(NOT_THERE)
    expect(await listed()).toEqual([w.cardAt('orders-agents'), w.cardAt('tells')])
    await change('agents', { on: false })
  } finally {
    await activate(w.program, ASKED)
  }
})

test('an agent whose workflow goes with the next release is not there any more, and is again with the one after', async () => {
  const { 'workflows/tells.yaml': _, ...without } = ASKED
  await activate(w.program, without)
  expect(await nothingThere('tells')).toEqual(NOT_THERE)
  expect(await listed()).toEqual([])
  expect(await offer('tells')).toMatchObject({ release: null, on: true, title: 'tells' })
  // what is in no release can be switched off, and not on
  expect((await change('tells', { on: false })).status).toBe(200)
  expect((await change('tells', {})).status).toBe(400)
  await activate(w.program, ASKED)
  expect((await change('tells', {})).body.card).toBe(w.cardAt('tells'))
  expect((await card('tells')).status).toBe(200)
  expect(await listed()).toEqual([w.cardAt('tells')])
})
