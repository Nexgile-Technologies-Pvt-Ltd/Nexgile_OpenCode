/**
 * Agents of other platforms ask ours over A2A 1.0 (OPN-4): the whole program over HTTP, with the made-up platform of infra/dev, which is strict
 * about the documents of the protocol.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type AskedWorld, askedWorld, callerKey, serve, tokenOf } from './asked-world.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let w: AskedWorld
let partner: TestCaller
let other: TestCaller
let lead: TestCaller

beforeAll(async () => {
  w = await askedWorld()
  partner = await callerKey(w.program)
  other = await callerKey(w.program)
  lead = await addPerson(w.program, 'Lena', { finance: ['finance-lead', 'operator'] })
  await serve(w.program, ['returns', 'tells', 'asks', 'waits', 'thanks', 'refuses'], [partner, other])
})
afterAll(() => w?.drop())

const VERSION = { 'a2a-version': '1.0' }
let sent = 0
export const message = (data: unknown, more: object = {}) => ({ messageId: `m-${++sent}-${crypto.randomUUID()}`, role: 'ROLE_USER', parts: [{ data }], ...more })
/** Over JSON-RPC. */
async function rpc(address: string, method: string, params: unknown, { who = partner, headers = {} }: { who?: TestCaller; headers?: Record<string, string> } = {}): Promise<{ status: number; result?: any; error?: any }> {
  const { status, body } = await call(w.program, who, 'POST', `/a2a/finance/${address}`, { jsonrpc: '2.0', id: 1, method, params }, { ...VERSION, ...headers })
  return { status, result: body.result, error: body.error }
}
const send = async (address: string, given: object, configuration?: object, who = partner) => await rpc(address, 'SendMessage', { message: given, ...(configuration && { configuration }) }, { who })

describe('the rules of the protocol', () => {
  test('hold for whoever tries them all, in both ways', async () => {
    const result = await w.other('caller_checks', { card: w.cardAt('tells'), sign_in: { token: tokenOf(partner) }, other_sign_in: { token: tokenOf(other) }, finishes: { data: { order: 'A-1', note: 'Sent back' } } })
    expect(result.rules.filter(({ ok }: any) => ok !== true)).toEqual([])
    expect(result.passed).toBeGreaterThan(40)
  })
})

describe('a task', () => {
  test('is a run, with its number, and brings out its result', async () => {
    const { result: { task } } = await send('tells', message({ order: 'A-2', note: 'Broken' }))
    expect(task).toMatchObject({ status: { state: 'TASK_STATE_COMPLETED' }, artifacts: [{ artifactId: 'result', parts: [{ data: { told: 'Broken', order: 'A-2' } }] }] })
    const run = (await call(w.program, lead, 'GET', `/api/v1/areas/finance/runs/${task.id}`)).body
    expect(run).toMatchObject({ id: task.id, workflow: 'tells', state: 'done' })
  })

  test('that somebody here is asked about works on, says so, and takes no answer from a program', async () => {
    const { result: { task } } = await send('asks', message({ order: 'A-3' }), { returnImmediately: true })
    await until('somebody is asked', async () => (await rpc('asks', 'GetTask', { id: task.id })).result.status.message !== undefined)
    const now = (await rpc('asks', 'GetTask', { id: task.id })).result
    expect(now.status).toMatchObject({ state: 'TASK_STATE_WORKING', message: { role: 'ROLE_AGENT', parts: [{ text: 'It waits for the answer of a person here.' }] } })
    expect((await send('asks', message({ note: 'Yes' }, { taskId: task.id }))).error).toMatchObject({ code: -32004 })
    const question = (await call(w.program, lead, 'GET', '/api/v1/areas/finance/inbox')).body.entries.find((one: any) => one.run === task.id).id
    expect((await call(w.program, lead, 'POST', `/api/v1/areas/finance/questions/${question}/answer`, { answer: { note: 'It is broken.' } })).status).toBe(200)
    await until('it is over', async () => (await rpc('asks', 'GetTask', { id: task.id })).result.status.state === 'TASK_STATE_COMPLETED')
    expect((await rpc('asks', 'GetTask', { id: task.id })).result.artifacts).toEqual([{ artifactId: 'result', name: 'Result', parts: [{ text: 'It is broken.' }, { data: { why: 'It is broken.' }, mediaType: 'application/json' }], metadata: { result: 'taken' } }])
  })

  test('says how it ended: the sentence of the workflow, or its word where nothing else came out', async () => {
    const thanks = (await send('thanks', message({ order: 'A-5' }))).result.task
    expect(thanks).toMatchObject({ status: { state: 'TASK_STATE_COMPLETED' }, artifacts: [{ artifactId: 'result', parts: [{ text: 'We took back A-5.' }], metadata: { result: 'taken' } }] })
    expect(thanks.artifacts[0].parts).toHaveLength(1)
    const returns = (await send('returns', message({ order: 'A-5' }))).result.task
    expect(returns.artifacts).toEqual([{ artifactId: 'result', name: 'Result', parts: [{ text: 'taken' }], metadata: { result: 'taken' } }])
    // several fields and no sentence: data alone, and the word beside it
    const tells = (await send('tells', message({ order: 'A-5', note: 'Broken' }))).result.task
    expect(tells.artifacts).toEqual([{ artifactId: 'result', name: 'Result', parts: [{ data: { told: 'Broken', order: 'A-5' }, mediaType: 'application/json' }], metadata: { result: 'taken' } }])
  })

  test('that fails says the sentence of the workflow for it, in every answer', async () => {
    const { result: { task } } = await send('refuses', message({ order: 'A-6' }))
    expect(task).toMatchObject({ status: { state: 'TASK_STATE_FAILED', message: { role: 'ROLE_AGENT', taskId: task.id, parts: [{ text: 'We do not take back A-6.' }] } } })
    expect(task.artifacts).toBeUndefined()
    const [listed] = (await rpc('refuses', 'ListTasks', {})).result.tasks
    expect(listed.status).toEqual(task.status)
  })

  test('is broken off between two steps', async () => {
    const { result: { task } } = await send('waits', message({ order: 'A-4' }), { returnImmediately: true })
    expect((await rpc('waits', 'CancelTask', { id: task.id })).result.status.state).toBe('TASK_STATE_CANCELED')
    expect((await call(w.program, lead, 'GET', `/api/v1/areas/finance/runs/${task.id}`)).body.state).toBe('canceled')
    expect((await rpc('waits', 'CancelTask', { id: task.id })).error).toMatchObject({ code: -32002 })
  })
})

test('a key that only asks does nothing else', async () => {
  for (const [method, path, body] of [['GET', '/api/v1/areas/finance/runs'], ['POST', '/api/v1/areas/finance/workflows/tells/runs', { input: { order: 'A-9' } }], ['GET', '/api/v1/me']] as const) {
    expect([path, (await call(w.program, partner, method, path, body)).status]).toEqual([path, 403])
  }
})
