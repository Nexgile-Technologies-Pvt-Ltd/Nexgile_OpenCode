/** Starting runs in the running program (RTM-7): over the API, with the real engine, to the end of the run. */
import { packageTest, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { activate, ordersIn } from './orders.ts'
import { ALL_ON } from './all-parts.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const PATH = '/api/v1/areas/finance/workflows/returns/runs'

let t: TestInstallation
let program: Program
let mia: TestCaller
let shop: TestCaller
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start()
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  shop = await addKey(program, 'finance', 'builder')
  await ordersIn(program)
}, 30_000)
afterAll(() => t?.drop())

const start = (caller: TestCaller, input: unknown, more: object = {}, headers: Record<string, string> = {}) => call(program, { ...caller, headers: { ...caller.headers, ...headers } }, 'POST', PATH, { input, ...more })
const run = async (runId: string) => (await call(program, mia, 'GET', `/api/v1/areas/finance/runs/${runId}`)).body
const isDone = (runId: string) => until(`the end of ${runId}`, async () => (await run(runId)).state === 'done')

test('a person starts a run, gets its id before the work begins, and the run comes to its end', async () => {
  const first = await start(mia, { order: 'A-17' }, { inMyName: true })
  const { runId, isNew } = first.body
  expect([first.status, isNew]).toEqual([201, true])
  await isDone(runId)
  expect(await run(runId)).toMatchObject({ caseKey: 'A-17', package: 'orders', workflow: 'returns', startedBy: { kind: 'person', id: mia.id, name: 'Mia' } })
  const { body } = await call(program, mia, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)
  expect(body.events[0]).toMatchObject({ actor: { kind: 'person', id: mia.id }, event: { type: 'run.started', input: { order: 'A-17' } } })
  // A program comes with the same order, and a person once more: the run is there
  for (const caller of [shop, mia]) expect(await start(caller, { order: 'A-17' })).toMatchObject({ status: 200, body: { runId, isNew: false } })
})

test('a program starts runs with its key, and can send a request again', async () => {
  const requests = await Promise.all(Array.from({ length: 10 }, () => start(shop, { order: 'B-1' }, {}, { 'idempotency-key': 'request 1' })))
  expect(new Set(requests.map(({ body }) => body.runId)).size).toBe(1)
  expect(requests.map(({ status }) => status).sort()).toEqual([...Array<number>(9).fill(200), 201])
  await isDone(requests[0]!.body.runId)
  expect((await run(requests[0]!.body.runId)).startedBy).toMatchObject({ kind: 'api', id: shop.id, name: 'builder of finance' })
  expect(await start(shop, { order: 'B-2' }, {}, { 'idempotency-key': 'request 1' })).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'other_input' } } })
})

test('a number with 19 digits keeps all of them, and two that differ in the last one are two cases', async () => {
  const written = (input: string) => call(program, shop, 'POST', PATH, new Blob([`{"input":${input}}`], { type: 'application/json' }))
  const orders = ['1234567890123456789', '1234567890123456788']
  const runs = await Promise.all(orders.map(async (order) => await run((await written(`{"order":${order}}`)).body.runId)))
  expect(runs.map(({ caseKey }) => caseKey)).toEqual(orders)
  expect((await written('{"order":"D-1","pieces":1234567890123456789}')).body.error.fields).toMatchObject([{ field: 'pieces', message: expect.stringContaining('not 1234567890123456789') }])
})

test('what is refused says why, and names each field', async () => {
  expect(await start(shop, { pieces: 'two' })).toMatchObject({
    status: 400, body: { error: { code: 'bad_request', reason: 'input_wrong', fields: [{ field: 'order', message: 'The field "order" is missing.', code: 'missing' }, { field: 'pieces', code: 'wrong_kind', message: 'Here has to be a whole number, not a text.' }] } },
  })
  expect(await start(shop, { order: ' ' })).toMatchObject({ status: 400, body: { error: { reason: 'no_case_key' } } })
  expect(await call(program, shop, 'POST', '/api/v1/areas/finance/workflows/nothing/runs', { input: {} })).toMatchObject({ status: 404, body: { error: { reason: 'no_such_workflow' } } })
  // Odd names find nothing, and break nothing
  for (const id of ['orders.returns', '%00', 'a'.repeat(300), '..%2F..']) expect([400, 404]).toContain((await call(program, shop, 'POST', `/api/v1/areas/finance/workflows/${id}/runs`, { input: {} })).status)
  for (const input of [[], 'x', null, undefined]) expect((await start(shop, input)).status).toBe(400)
  expect((await start(shop, { order: 'C-1' }, { inMyName: true })).status).toBe(400)
  expect((await start(shop, { order: 'C-1' }, { by: 'olga' })).status).toBe(400)
  for (const key of ['', 'k'.repeat(256)]) expect((await start(shop, { order: 'C-1' }, {}, { 'idempotency-key': key })).status).toBe(400)
  // The operators see what a program sent wrong
  const { body } = await call(program, mia, 'GET', '/api/v1/areas/finance/troubles')
  expect((body.troubles as Array<{ code: string; about: object }>).filter(({ code }) => code === 'start.refused').map(({ about }) => about)).toContainEqual({ trigger: 'orders.returns.from-shop', reason: 'input_wrong' })
})

test('a schedule whose time has come starts a run that comes to its end', async () => {
  await activate(program, workflow({ triggers: '- { id: by-hand, kind: manual }\n  - { id: each-minute, kind: schedule, cron: "* * * * *", case_key: "${run.id}", input: { order: "${run.startedAt}" } }' }))
  // As after five minutes in which no program was there
  await t.owner`update triggers set next_at = date_trunc('minute', now()) - interval '5 minutes' where id = 'orders.returns.each-minute'`
  const runs = async () => ((await call(program, mia, 'GET', '/api/v1/areas/finance/runs?limit=200')).body.runs as Array<{ id: string; startedBy: { kind: string; id: string } }>).filter(({ startedBy }) => startedBy.kind === 'schedule')
  await until('the run of the schedule', async () => (await runs()).length > 0)
  const [first] = await runs()
  await isDone(first!.id)
  expect(first!.startedBy).toMatchObject({ kind: 'schedule', id: 'orders.returns.each-minute' })
  // One for the five minutes that were missed, and at most one more when a new minute began just now
  expect((await runs()).length).toBeLessThanOrEqual(2)
})

test('the list shows what starts runs, with the address of its events, its next time and its line', async () => {
  await activate(program, workflow({
    triggers: `- { id: desk, kind: manual, title: Taken back at the desk, limit: { per_hour: 1 } }
  - { id: from-shop, kind: event, proof: signature }
  - { id: from-app, kind: event, proof: access_key }
  - { id: nightly, kind: schedule, cron: "30 2 * * *", case_key: today(), when_missed: never, input: { order: "\${run.startedAt}" } }`,
  }))
  for (const order of ['L-1', 'L-2', 'L-3']) expect((await start(mia, { order })).status).toBe(201)
  const list = () => call(program, mia, 'GET', '/api/v1/areas/finance/starts')
  await until('one of the three has begun', async () => (await list()).body.starts[0].line?.waiting === 2)
  const { status, body } = await list()
  expect(status).toBe(200)
  const none = { workflowTitle: 'Take back an order', openTo: [], isForYou: false, limit: { atOnce: null, perHour: null, perSender: null }, line: null, held: [], app: null, event: null, schedule: null, thanks: null }
  const { address } = program.runtime.settings
  const eventsAt = `${address.origin}${address.path}/api/v1/events/finance`
  expect(body.starts).toEqual([
    { ...none, id: 'orders.returns.desk', package: 'orders', workflow: 'returns', name: 'desk', title: 'Taken back at the desk', kind: 'manual', isForYou: true, limit: { atOnce: null, perHour: 1, perSender: null }, line: { waiting: 2, since: expect.any(String) } },
    { ...none, id: 'orders.returns.from-app', package: 'orders', workflow: 'returns', name: 'from-app', title: null, kind: 'event', event: { address: `${eventsAt}.orders.returns.from-app`, proof: 'access_key', form: null, hasSecret: true } },
    // The settings of this Runtime name no secret for it
    { ...none, id: 'orders.returns.from-shop', package: 'orders', workflow: 'returns', name: 'from-shop', title: null, kind: 'event', event: { address: `${eventsAt}.orders.returns.from-shop`, proof: 'signature', form: null, hasSecret: false } },
    { ...none, id: 'orders.returns.nightly', package: 'orders', workflow: 'returns', name: 'nightly', title: null, kind: 'schedule', schedule: { cron: '30 2 * * *', timeZone: 'Europe/Berlin', isNeverLate: true, nextAt: expect.any(String), lastAt: null, pausedAt: null } },
  ])
})

test('a start that begins no run with a letter that says nothing but thanks: the other system hears that all is well, and the list counts it', async () => {
  const files = workflow({ triggers: '- { id: letters, kind: event, proof: access_key, thanks: nothing }', more: '    text: { type: string, maxLength: 2000 }\n' })
  await activate(program, files, 'finance', 'letters')
  const comes = async (id: string, input: object) => call(program, { ...shop, headers: { ...shop.headers, 'webhook-id': id } }, 'POST', '/api/v1/events/finance.letters.returns.letters', input)
  const counted = async () => (await call(program, mia, 'GET', '/api/v1/areas/finance/starts')).body.starts.find(({ id }: { id: string }) => id === 'letters.returns.letters').thanks
  expect(await counted()).toEqual({ letters: 0, lastAt: null })
  for (const _ of [1, 2]) expect(await comes('letter-1', { order: 'T-1', text: 'Thank you so much!\n\nAnna' })).toMatchObject({ status: 202, body: { runId: null, isNew: false } })
  expect(await counted()).toEqual({ letters: 1, lastAt: expect.any(String) })
  const asks = await comes('letter-2', { order: 'T-1', text: 'Thank you! And when does it come?' })
  expect(asks).toMatchObject({ status: 202, body: { runId: expect.any(String), isNew: true } })
  expect(await counted()).toMatchObject({ letters: 1 })
  expect((await call(program, mia, 'GET', '/api/v1/areas/finance/troubles')).body.troubles.filter(({ about }: any) => about.trigger === 'letters.returns.letters')).toEqual([])
})

test('above a limit a run waits, visible as queued, until the one before it is over', async () => {
  // The first step waits, so that the first run stays open until it is canceled
  await activate(program, {
    'workflows/returns.yaml': workflow({ triggers: '- { id: by-hand, kind: manual, limit: { at_once: 1 } }' })['workflows/returns.yaml']!.replace('steps:\n', 'steps:\n  - { id: rest, title: Rest, kind: wait, for: 1h }\n'),
  })
  const [first, second] = [(await start(mia, { order: 'D-1' })).body.runId, (await start(mia, { order: 'D-2' })).body.runId]
  await until('the first run waits at its step', async () => (await run(first)).state === 'waiting')
  expect((await run(second)).state).toBe('queued')
  expect((await call(program, mia, 'GET', '/api/v1/areas/finance/runs?state=queued')).body.runs).toMatchObject([{ id: second, workflow: 'returns', workflowTitle: 'Take back an order' }])
  expect(await program.runtime.workflows.cancel({ areaId: 'finance', runId: first, parentRunId: null, reason: 'For the test.' })).toBe(true)
  await until('the second run begins', async () => (await run(second)).state === 'waiting')
  await program.runtime.workflows.cancel({ areaId: 'finance', runId: second, parentRunId: null, reason: 'For the test.' })
})

test('a run that a person cancels in the line never begins', async () => {
  const [first, second] = [(await start(mia, { order: 'E-1' })).body.runId, (await start(mia, { order: 'E-2' })).body.runId]
  await until('the first run waits at its step', async () => (await run(first)).state === 'waiting')
  await program.runtime.workflows.cancel({ areaId: 'finance', runId: second, parentRunId: null, reason: 'Not needed.' })
  await program.runtime.workflows.cancel({ areaId: 'finance', runId: first, parentRunId: null, reason: 'Not needed.' })
  const third = (await start(mia, { order: 'E-3' })).body.runId
  await until('the third run begins', async () => (await run(third)).state === 'waiting')
  expect(await run(second)).toMatchObject({ state: 'canceled', events: 1 })
  expect(await program.runtime.engine.status(second)).toBeNull()
})

test('a run whose time is over in the line ends as overdue, also when no place is free for an hour, and its steps for that case are done', async () => {
  const file = workflow({ triggers: '- { id: one-an-hour, kind: manual, limit: { per_hour: 1 } }' })['workflows/returns.yaml']!
  await activate(program, { 'workflows/returns.yaml': `${file.replace('deadline: 1d', 'deadline: 2s')}on_failure:\n  steps:\n    - { id: told, title: Told, kind: end, result: told, state: failed }\n` })
  const runs: string[] = []
  for (const order of ['F-1', 'F-2', 'F-3']) runs.push((await start(mia, { order })).body.runId)
  await isDone(runs[0]!)
  expect((await run(runs[1]!)).state).toBe('queued')
  for (const id of runs.slice(1)) {
    await until(`the end of ${id}`, async () => (await run(id)).state === 'overdue')
    const { body } = await call(program, mia, 'GET', `/api/v1/areas/finance/runs/${id}/events`)
    const steps = (body.events as Array<{ event: { type: string; result?: string } }>).filter(({ event }) => event.type === 'step.finished').map(({ event }) => event.result)
    // The step of the workflow never began, and the one for this case did
    expect(steps).toEqual(['canceled', 'done'])
  }
})

test('a program that asks again after a new release gets the run of its first request', async () => {
  await activate(program, workflow())
  const first = await start(shop, { order: 'G-1' }, {}, { 'idempotency-key': 'request G' })
  expect(first.status).toBe(201)
  await activate(program, { ...workflow({ needs: 'order, pieces', triggers: '- { id: by-shop, kind: api }' }), ...packageTest('returns', '{ order: "A-1", pieces: 1 }') })
  expect(await start(shop, { order: 'G-1' }, {}, { 'idempotency-key': 'request G' })).toMatchObject({ status: 200, body: { runId: first.body.runId, isNew: false } })
  expect(await start(shop, { order: 'G-1' })).toMatchObject({ status: 400, body: { error: { reason: 'input_wrong' } } })
  await activate(program, workflow())
})

test('the form of a start: what its workflow wants to know, for whoever may start it', async () => {
  const form = (caller: TestCaller, id = 'orders.returns.by-hand') => call(program, caller, 'GET', `/api/v1/areas/finance/starts/${id}/form`)
  const { status, body } = await form(mia)
  expect([status, body]).toEqual([200, {
    id: 'orders.returns.by-hand', kind: 'manual', title: null, package: 'orders', packageTitle: 'Orders', workflow: 'returns', workflowTitle: 'Take back an order', description: null,
    input: { type: 'object', properties: { order: { type: 'string', maxLength: 2000 }, pieces: { type: 'integer', minimum: 1 }, note: { type: 'string', maxLength: 100000 } }, required: ['order'] },
    needsPerson: null, isInYourName: false, connections: [], realSystems: [], stopped: null,
    // the area takes no files, and only a Runtime for a trial shows the tests of a package as examples
    classes: [], ...(ALL_ON ? { examples: [{ id: 'comes-back', title: 'An order comes back', input: { order: 'A-1' } }], files: { most: 26_214_400, ofArea: 52_428_800, together: null, lookedBy: null, links: [] } } : { examples: [], files: null }),
  }])
  expect(await form(mia, 'orders.returns.nothing')).toMatchObject({ status: 404, body: { error: { reason: 'no_such_workflow' } } })
  for (const role of ['approver', 'auditor', 'administrator']) expect((await form(await addPerson(program, role, { finance: [role] }))).status).toBe(403)

  await program.stop()
  program = await t.start({}, t.settings(withFeatures('hosted')))
  expect((await form(mia)).body.examples).toEqual([{ id: 'comes-back', title: 'An order comes back', input: { order: 'A-1' } }])
})
