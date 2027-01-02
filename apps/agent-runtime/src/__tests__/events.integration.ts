/** Events of other systems in the running program (RTM-7): over the network, with the secrets of the settings, to the end of the run. */
import { keyOfSecret, signatureOf } from '@nexgile/agent-runtime/triggers'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const SECRET = 'made up for these tests and nothing else'
const FILES = workflow({ triggers: '- { id: by-hand, kind: manual }\n  - { id: shop, kind: event, proof: signature }\n  - { id: partner, kind: event, proof: access_key }' })
const ADDRESS = '/api/v1/events/finance.orders.returns.shop'

let t: TestInstallation
let program: Program
let mia: TestCaller
beforeAll(async () => {
  t = await createInstallation((text) => text.replace('  sales:\n', '    events:\n      orders.returns.shop: { secret: { file: ./shop-secret } }\n      orders.returns.lost: { secret: { env: LOST } }\n  sales:\n'), undefined, { off: ['files', 'event_addresses'] })
  // An editor ends the last line of a file
  await writeFile(join(t.folder, 'shop-secret'), `${SECRET}\n`)
  program = await t.start()
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  await activate(program, FILES)
}, 30_000)
afterAll(() => t?.drop())

interface Sent {
  path?: string
  secret?: string
  id?: string
  at?: Date
  type?: string | null
  headers?: Record<string, string>
}
/** As another system does it: it knows the address, its secret, and nothing else. */
async function send(value: unknown, { path = ADDRESS, secret = SECRET, id = `evt-${crypto.randomUUID()}`, at = new Date(), type = 'application/json', headers = {} }: Sent = {}): Promise<{ status: number; body: any }> {
  const body = new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
  const timestamp = String(Math.floor(at.getTime() / 1000))
  const signed = { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signatureOf(keyOfSecret(secret)!, { id, timestamp, body }) }
  const response = await fetch(`${program.url}${path}`, { method: 'POST', headers: { ...signed, ...(type === null ? {} : { 'content-type': type }), ...headers }, body })
  return { status: response.status, body: await response.json() }
}
const run = async (runId: string) => (await call(program, mia, 'GET', `/api/v1/areas/finance/runs/${runId}`)).body
const runs = async (): Promise<number> => (await call(program, mia, 'GET', '/api/v1/areas/finance/runs')).body.runs.length

test('a signed event is answered with 202 and the run, and the run comes to its end', async () => {
  const { status, body } = await send({ order: 'A-17', customer: 'Ada Example' }, { id: 'evt-1' })
  expect([status, body.isNew]).toEqual([202, true])
  await until('the end of the run', async () => (await run(body.runId)).state === 'done')
  expect(await run(body.runId)).toMatchObject({ caseKey: 'A-17', startedBy: { kind: 'event', id: 'orders.returns.shop' } })
  expect(await send({ order: 'A-17', customer: 'Ada Example' }, { id: 'evt-1' })).toMatchObject({ status: 202, body: { runId: body.runId, isNew: false } })
  // A person who does the same by hand sees the run of the event
  expect(await call(program, mia, 'POST', '/api/v1/areas/finance/workflows/returns/runs', { input: { order: 'A-17' } })).toMatchObject({ status: 200, body: { runId: body.runId, isNew: false } })
})

test('the same event 100 times at once starts one run, and all 100 get its id', async () => {
  const before = await runs()
  const answers = await Promise.all(Array.from({ length: 100 }, () => send({ order: 'B-1' }, { id: 'evt-b' })))
  expect(new Set(answers.map(({ status, body }) => `${status} ${body.runId}`)).size).toBe(1)
  expect(answers.filter(({ body }) => body.isNew)).toHaveLength(1)
  expect(await runs()).toBe(before + 1)
})

test('whoever cannot prove it gets one and the same 401, and nothing starts', async () => {
  const before = await runs()
  const viewer = await addKey(program, 'sales', 'operator')
  const answers = await Promise.all([
    send({ order: 'C-1' }, { secret: 'another secret with enough bytes' }),
    send({ order: 'C-1' }, { at: new Date(Date.now() - 301_000) }),
    send({ order: 'C-1' }, { headers: { 'webhook-id': 'evt-other' } }),
    send({ order: 'C-1' }, { headers: { 'webhook-signature': '' } }),
    ...['finance.orders.returns.shop-2', 'finance.orders.returns.by-hand', 'finance.orders.returns.partner', 'finance', 'finance.', 'finance..', 'nowhere.orders.returns.shop', 'finance.%00', 'finance.orders.returns.%00', `finance.${'a'.repeat(3000)}`, 'sales.orders.returns.shop'].map((address) => send({ order: 'C-1' }, { path: `/api/v1/events/${address}` })),
    send({ order: 'C-1' }, { headers: viewer.headers }),
  ])
  expect([...new Set(answers.map(({ status, body }) => `${status} ${body.error.code} ${body.error.message}`))]).toEqual([
    '401 not_signed_in This address is not known, or the event does not show who sent it: look at the address, the secret, the time and the way of the proof.',
  ])
  expect(await runs()).toBe(before)
  // The operators see what a stranger does not
  const { body } = await call(program, mia, 'GET', '/api/v1/areas/finance/troubles')
  const reasons = (body.troubles as Array<{ code: string; about: { reason?: string } }>).filter(({ code }) => code === 'event.refused').map(({ about }) => about.reason)
  expect(new Set(reasons)).toEqual(new Set(['wrong_signature', 'old_time', 'needs_access_key']))
})

test('10 MB, a body that is no JSON object, and another type are refused', async () => {
  const before = await runs()
  const large = await send({ order: 'D-1', note: 'x'.repeat(10 * 1024 * 1024) }).catch((error: unknown) => error)
  // The answer comes before the end of the body, so a client may see the closed connection first
  if (!(large instanceof Error)) expect(large).toMatchObject({ status: 413, body: { error: { code: 'too_large' } } })
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonl', null]) expect(await send({ order: 'D-1' }, { type })).toMatchObject({ status: 415, body: { error: { code: 'wrong_type' } } })
  expect(await send({ order: 'D-0' }, { type: 'Application/JSON; charset=utf-8' })).toMatchObject({ status: 202 })
  for (const value of [[{ order: 'D-1' }], '"D-1"', '7', 'null']) expect(await send(value)).toMatchObject({ status: 400, body: { error: { reason: 'input_wrong', fields: [{ field: 'input' }] } } })
  expect(await send('{"order":')).toMatchObject({ status: 400, body: { error: { reason: 'no_json' } } })
  expect(await send('['.repeat(500_000))).toMatchObject({ status: 400 })
  expect(await send({ order: ' ' })).toMatchObject({ status: 400, body: { error: { reason: 'no_case_key' } } })
  expect(await runs()).toBe(before + 1)
})

test('with an access key instead, when the workflow takes one', async () => {
  const path = '/api/v1/events/finance.orders.returns.partner'
  const partner = await addKey(program, 'finance', 'builder')
  const post = (caller: TestCaller, headers: Record<string, string> = {}) => call(program, { ...caller, headers: { ...caller.headers, ...headers } }, 'POST', path, { order: `E-${headers['webhook-id'] ?? '0'}` })
  expect(await post(partner)).toMatchObject({ status: 202, body: { isNew: true } })
  const first = await post(partner, { 'webhook-id': '1' })
  expect(await post(partner, { 'webhook-id': '1' })).toMatchObject({ status: 202, body: { runId: first.body.runId, isNew: false } })
  expect(await post(await addKey(program, 'finance', 'auditor'))).toMatchObject({ status: 403 })
  expect(await post(await addKey(program, 'finance', 'builder', { revoked: true }))).toMatchObject({ status: 401 })
  expect(await post(partner, { 'webhook-id': 'x'.repeat(256) })).toMatchObject({ status: 400 })
  // The session of a person is no key: a page of another site could send it
  expect((await post(mia)).status).toBe(401)
})

test('a secret that is changed in its file holds for the next event, and one that is not there is named at the start', async () => {
  const NEW = 'another one that is long enough for this'
  await writeFile(join(t.folder, 'shop-secret'), NEW)
  expect((await send({ order: 'F-1' })).status).toBe(401)
  expect((await send({ order: 'F-1' }, { secret: NEW })).status).toBe(202)
  await writeFile(join(t.folder, 'shop-secret'), SECRET)
  expect(t.lines.filter(({ event }) => event === 'event_secret_missing')).toMatchObject([{ field: 'areas.finance.events.orders.returns.lost.secret', why: 'The variable "LOST" is not set.' }])
  for (const secret of [SECRET, NEW, 'Ada Example']) expect(JSON.stringify(t.lines)).not.toContain(secret)
})

test('an event for a run that waits reaches its step once, and who tells it hears how many listened', async () => {
  await activate(program, {
    'workflows/returns.yaml': FILES['workflows/returns.yaml']!.replace('steps:\n', `steps:
  - id: parcel
    title: The parcel comes
    kind: wait
    event: parcel-came
    key: \${input.order}
    deadline: 2h
    output: { type: object, properties: { weight: { type: integer }, account: { type: string, maxLength: 22 } }, required: [weight] }
`),
  })
  const { body } = await send({ order: 'G-1' })
  await until('the run waits', async () => (await run(body.runId)).state === 'waiting')
  const shop = await addKey(program, 'finance', 'operator')
  const tell = (key: string, name?: string) => call(program, { ...shop, headers: { ...shop.headers, ...(name && { 'idempotency-key': name }) } }, 'POST', '/api/v1/areas/finance/events', { event: 'parcel-came', key, value: { weight: 3, account: 'DE89370400440532013000', clerk: 'Ada Example' } })
  expect(await tell('G-2', '1')).toMatchObject({ status: 200, body: { heard: 0 } })
  // The same name for another event is another event
  expect(await tell('G-1', '1')).toMatchObject({ status: 200, body: { heard: 1 } })
  await until('the end of the run', async () => (await run(body.runId)).state === 'done')
  // who sends it again got no answer, and hears the same: "nobody waited" would let them send it for ever
  expect(await tell('G-1', '1')).toMatchObject({ status: 200, body: { heard: 1 } })
  expect(await tell('G-1', '2')).toMatchObject({ status: 200, body: { heard: 0 } })
  // once, and with the key of the shop: the record says who let this run go on
  expect([...(await t.owner`select actor_kind as kind, details from area_events where type = 'event.told'`)]).toEqual([{ kind: 'access_key', details: { event: 'parcel-came', count: 1, runs: [{ run: body.runId, step: 'parcel' }] } }])
  // What the area hides, and what the step does not ask for, is not kept
  const { events } = (await call(program, mia, 'GET', `/api/v1/areas/finance/runs/${body.runId}/events`)).body
  expect(events.find(({ event }: { event: { type: string; step?: string } }) => event.type === 'step.finished' && event.step === 'parcel').event.output).toEqual({ weight: 3, account: expect.stringMatching(/^\[iban 1 \w{5}\]$/) })
  const signals = JSON.stringify([...(await t.owner`select value from agent_engine.signals where run_id = ${body.runId}`)])
  expect(signals).toContain('[iban 1')
  for (const word of ['DE8937', 'Ada Example']) expect(signals).not.toContain(word)
})
