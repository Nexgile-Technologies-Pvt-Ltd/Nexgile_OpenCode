/**
 * One sender with very many starts (#2215, docs/agents/starts.md#one-sender-with-very-many), with the whole program and its real engine, over HTTP: nothing waits behind them, and an operator
 * sees what they have sent before they let it go on or cancel it. The line itself is in `packages/agent-runtime/src/triggers/__tests__/senders.integration.ts`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let t: TestInstallation
let program: Program
const who = {} as Record<'olga' | 'otto' | 'aud' | 'ada' | 'key', TestCaller>
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start()
  who.olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  who.otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  who.aud = await addPerson(program, 'Aud', { finance: ['auditor'] })
  who.ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  who.key = await addKey(program, 'finance', 'operator')
  const triggers = '- { id: from-shop, kind: api, from: "${input.email}", limit: { per_sender: 2 } }\n  - { id: by-event, kind: event, proof: access_key, from: "${input.email}", limit: { per_sender: 1 } }'
  await activate(program, workflow({ triggers, more: '    email: { type: string, title: Who has sent it, maxLength: 200 }\n' }))
})
afterAll(() => t?.drop())

const ask = (by: TestCaller, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => call(program, by, method, `/api/v1/areas/finance/${path}`, body) as never
const get = async (path: string, by = who.olga) => {
  const answer = await ask(by, 'GET', path)
  if (answer.status !== 200) throw new Error(`${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
let count = 0
const SHOP = 'orders.returns.from-shop'
async function come(email: string, times: number): Promise<string[]> {
  const runs: string[] = []
  for (let i = 0; i < times; i++) {
    const { status, body } = await ask(who.key, 'POST', 'workflows/returns/runs', { input: { order: `O-${++count}`, email } })
    expect(status).toBe(201)
    runs.push(body.runId)
  }
  return runs
}
const state = async (run: string) => (await get(`runs/${run}`)).state
const held = async (by = who.olga) => (await get('starts', by)).starts.find(({ id }: { id: string }) => id === SHOP).held

test('an operator sees who has sent so much and what, lets it go on, and it stands in the record with their name', async () => {
  const camera = await come('camera@warehouse.test', 4)
  const [anna] = await come('anna@example.test', 1)
  for (const run of [camera[0]!, camera[1]!, anna!]) await until('it is done', async () => (await state(run)) === 'done')
  expect([await state(camera[2]!), await state(camera[3]!)]).toEqual(['queued', 'queued'])
  expect(await held()).toEqual([{ runId: camera[3]!, runs: 2, since: expect.any(String) }])
  expect([(await get(`runs/${camera[3]}`)).heldAt, (await get(`runs/${anna}`)).heldAt]).toEqual([SHOP, undefined])
  const brought = { input: { order: 'O-4', email: 'camera@warehouse.test' }, fields: { titles: { email: 'Who has sent it' }, forms: {} } }
  expect(await get(`runs/${camera[3]}/brought`)).toEqual(brought)
  // an administrator looks after the area, and not after what its cases say
  expect(await get(`runs/${camera[3]}/brought`, who.ada)).toEqual({ ...brought, input: null })
  expect((await ask(who.olga, 'GET', 'runs/nobody/brought')).status).toBe(404)

  const path = `starts/${SHOP}/held/${camera[2]}/go-on`
  for (const [by, body, status] of [[who.aud, { reason: 'x' }, 403], [who.key, { reason: 'x' }, 403], [who.olga, {}, 400], [who.olga, { reason: '  ' }, 400]] as const) expect((await ask(by, 'POST', path, body)).status).toBe(status)
  // two of them press it in the same moment
  const answers = await Promise.all([who.olga, who.otto].map((by) => ask(by, 'POST', path, { reason: 'All four are real' })))
  expect(answers.map(({ status, body }) => [status, body.runs]).sort()).toEqual([[200, 0], [200, 2]])
  for (const run of camera.slice(2)) await until('it is done', async () => (await state(run)) === 'done')
  expect(await held()).toEqual([])
  const lines = (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { limit: 50 }))).filter(({ type }) => type === 'start.sender_goes_on')
  expect(lines).toHaveLength(1)
  expect(lines[0]).toMatchObject({ actor: { kind: 'person' }, details: { trigger: SHOP, runs: 2, why: 'All four are real' } })
})

test('all of them are canceled at once, and none of them has done anything', async () => {
  const printer = await come('printer@office.test', 14)
  expect(await held()).toMatchObject([{ runs: 12 }])
  expect((await ask(who.olga, 'POST', `starts/${SHOP}/held/${printer[13]}/cancel`, { reason: 'It is set up badly' })).body).toEqual({ ended: 12, left: 0 })
  expect(await Promise.all(printer.slice(2).map(state))).toEqual(Array(12).fill('canceled'))
  expect(await held()).toEqual([])
  expect((await ask(who.olga, 'POST', `starts/${SHOP}/held/${printer[13]}/cancel`, { reason: 'Once more' })).body).toEqual({ ended: 0, left: 0 })
  // a run that this area does not have is no "nothing waits any more"
  for (const what of ['go-on', 'cancel']) expect((await ask(who.olga, 'POST', `starts/${SHOP}/held/${crypto.randomUUID()}/${what}`, { reason: 'For a test' })).status).toBe(404)
  expect((await get(`runs/${printer[13]}`)).error).toMatchObject({ code: expect.any(String) })
})

test('the events of another system are counted by the same rule', async () => {
  const send = async (email: string) => {
    const response = await call(program, who.key, 'POST', '/api/v1/events/finance.orders.returns.by-event', { order: `E-${++count}`, email })
    expect(response.status).toBe(202)
    return (response.body as { runId: string }).runId
  }
  const [first, second] = [await send('Camera 4 <camera@warehouse.test>'), await send('camera@warehouse.test')]
  await until('the first one is done', async () => (await state(first)) === 'done')
  expect([await state(second), (await get(`runs/${second}`)).heldAt]).toEqual(['queued', 'orders.returns.by-event'])
})
