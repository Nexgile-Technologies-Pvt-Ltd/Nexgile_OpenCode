/**
 * Agents of other platforms ask ours over A2A 1.0 (OPN-4): the whole program over HTTP, with the made-up platform of infra/dev, which is strict
 * about the documents of the protocol.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type AskedWorld, askedWorld, callerKey, serve, tokenOf } from './asked-world.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { didOutside, until } from './test-runs.ts'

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

test('the id of a question comes back as it was sent, also one with 19 digits', async () => {
  const answered = async (id: string) => {
    const body = `{"jsonrpc":"2.0","id":${id},"method":"ListTasks","params":{}}`
    const response = await fetch(`${w.program.url}/a2a/finance/waits`, { method: 'POST', headers: { ...partner.headers, ...VERSION, 'content-type': 'application/json' }, body })
    return [response.status, /"id":([^,]+),"result"/.exec(await response.text())?.[1]]
  }
  for (const id of ['7', '"7"', '1234567890123456789', '"1234567890123456789"', '-9007199254740993']) expect(await answered(id)).toEqual([200, id])
})

describe('a task', () => {
  test('is a run, with its number, and brings out its result', async () => {
    const { result: { task } } = await send('tells', message({ order: 'A-2', note: 'Broken' }))
    expect(task).toMatchObject({ status: { state: 'TASK_STATE_COMPLETED' }, artifacts: [{ artifactId: 'result', parts: [{ data: { told: 'Broken', order: 'A-2' } }] }] })
    const run = (await call(w.program, lead, 'GET', `/api/v1/areas/finance/runs/${task.id}`)).body
    expect(run).toMatchObject({ id: task.id, workflow: 'tells', state: 'done' })
    expect(w.t.lines.findLast(({ event, route }) => event === 'request' && route === 'a2a.call')).toMatchObject({ caller: 'access_key', callerId: partner.id })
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
    expect((await rpc('waits', 'GetTask', { id: task.id })).result.status.message).toBeUndefined()
  })

  test('that had done something before it was broken off says that this stays there, and not what it was', async () => {
    const { result: { task } } = await send('waits', message({ order: 'A-7' }), { returnImmediately: true })
    await didOutside(w.t.owner, task.id)
    const left = { message: { role: 'ROLE_AGENT', taskId: task.id, parts: [{ text: 'Something that it had done by then in the systems here stays as it is. The people who look after it here can see it.' }] } }
    expect((await rpc('waits', 'GetTask', { id: task.id })).result.status.message?.parts).not.toEqual(left.message.parts)
    const over = (await rpc('waits', 'CancelTask', { id: task.id })).result
    expect(over.status).toMatchObject({ state: 'TASK_STATE_CANCELED', ...left })
    expect((await rpc('waits', 'GetTask', { id: task.id })).result.status).toEqual(over.status)
    expect((await rpc('waits', 'ListTasks', {})).result.tasks.find(({ id }: { id: string }) => id === task.id).status).toEqual(over.status)
  })
})

describe('what does not fit', () => {
  const long = 'x'.repeat(201)
  const violations = ({ details, data }: { details?: any[]; data?: any[] }): string[] => (data ?? details)!.flatMap(({ fieldViolations }) => fieldViolations ?? []).map(({ field }: any) => field)
  test.each<[string, string, () => object, string]>([
    ['a page of nothing', 'ListTasks', () => ({ pageSize: 0 }), 'pageSize'],
    ['a page that is too long', 'ListTasks', () => ({ pageSize: 101 }), 'pageSize'],
    ['a page after none of ours', 'ListTasks', () => ({ pageToken: Buffer.from('["yesterday","x"]').toString('base64url') }), 'pageToken'],
    ['a page after a sign that cannot be saved', 'ListTasks', () => ({ pageToken: Buffer.from('["2027-01-15T10:00:00.000Z","a\\u0000b"]').toString('base64url') }), 'pageToken'],
    ['a page after a year that no database has', 'ListTasks', () => ({ pageToken: Buffer.from('["-271821-04-20T00:00:00.000Z","x"]').toString('base64url') }), 'pageToken'],
    ['a history of less than nothing', 'ListTasks', () => ({ historyLength: -1 }), 'historyLength'],
    ['a context with a name that is too long', 'ListTasks', () => ({ contextId: long }), 'contextId'],
    ['a history of less than nothing for one task', 'GetTask', () => ({ id: task, historyLength: -1 }), 'historyLength'],
    ['a message whose number is too long', 'SendMessage', () => ({ message: message({ order: 'F-1' }, { messageId: long }) }), 'message.messageId'],
    ['a message whose number holds a line break', 'SendMessage', () => ({ message: message({ order: 'F-1' }, { messageId: 'one\ntwo' }) }), 'message.messageId'],
    ['a context with half a sign', 'SendMessage', () => ({ message: message({ order: 'F-1' }, { contextId: 'one \ud83d' }) }), 'message.contextId'],
    ['a task with the context of another one', 'SendMessage', () => ({ message: message({ note: 'x' }, { taskId: task, contextId: 'another' }) }), 'message.contextId'],
  ])('%s is refused by the name of its field, and nothing begins', async (_, method, params, field) => {
    const { result: { totalSize } } = await rpc('tells', 'ListTasks', {})
    const { error } = await rpc('tells', method, params())
    expect([error.code, violations(error)]).toEqual([-32602, [field]])
    expect((await rpc('tells', 'ListTasks', {})).result.totalSize).toBe(totalSize)
  })
  let task = ''
  beforeAll(async () => {
    task = (await send('tells', message({ order: 'F-1', note: 'x' }))).result.task.id
  })

  test('a page that holds the last task says that nothing follows, also when it is just full', async () => {
    const one = await callerKey(w.program)
    await serve(w.program, ['tells'], [partner, other, one])
    const mine = [(await send('tells', message({ order: 'L-1', note: 'x' }), undefined, one)).result.task.id, (await send('tells', message({ order: 'L-2', note: 'x' }), undefined, one)).result.task.id]
    const { result: both } = await rpc('tells', 'ListTasks', { pageSize: 2 }, { who: one })
    expect([both.tasks.map(({ id }: any) => id).sort(), both.nextPageToken, both.totalSize]).toEqual([mine.sort(), '', 2])
    const { result: first } = await rpc('tells', 'ListTasks', { pageSize: 1 }, { who: one })
    const { result: second } = await rpc('tells', 'ListTasks', { pageSize: 1, pageToken: first.nextPageToken }, { who: one })
    expect([[first.tasks[0].id, second.tasks[0].id].sort(), second.nextPageToken]).toEqual([mine, ''])
  })

  test('a message that is larger than an agent without files takes is refused, and one that fits is not', async () => {
    const [large, fits] = [await send('tells', message({ order: 'F-2', note: 'x', more: 'x'.repeat(1_100_000) })), await send('tells', message({ order: 'F-3', note: 'x'.repeat(90_000) }))]
    expect([large.status, large.error.message, fits.status]).toEqual([413, 'The request is larger than 1048576 bytes.', 200])
  })

  test('is refused with 400 in the address too', async () => {
    for (const [query, field] of [['pageSize=0', 'pageSize'], ['pageSize=ten', 'pageSize'], ['historyLength=-1', 'historyLength'], [`contextId=${long}`, 'contextId'], ['pageToken=none', 'pageToken']] as const) {
      const { status, body } = await call(w.program, partner, 'GET', `/a2a/finance/tells/tasks?${query}`, undefined, VERSION)
      expect([query, status, violations(body.error)]).toEqual([query, 400, [field]])
    }
  })

  // a text with a null byte, or with half a sign, is one that the database takes in no question
  test('an agent, a task or a file by a name that cannot be saved is not there, as every other that nobody has', async () => {
    const none = { code: 404, status: 'NOT_FOUND' }
    for (const path of ['tells%00/tasks', 'te%00lls/.well-known/agent-card.json', 'tells/tasks/%00', `tells/tasks/${task}%00`, 'tells/files/%00', 'tells/files/a%00b']) {
      const { status, body } = await call(w.program, partner, 'GET', `/a2a/finance/${path}`, undefined, VERSION)
      expect([path, status, body.error]).toEqual([path, 404, expect.objectContaining(none)])
    }
    for (const id of ['\0', `${task}\0`, 'one \ud83d']) {
      for (const method of ['GetTask', 'CancelTask', 'SubscribeToTask']) expect((await rpc('tells', method, { id })).error).toMatchObject({ code: -32001 })
      expect((await rpc('tells', 'SendMessage', { message: message({ note: 'x' }, { taskId: id }) })).error).toMatchObject({ code: -32001 })
    }
    expect((await rpc('tells%00', 'GetTask', { id: task })).status).toBe(404)
  })
})

test('an open line ends at once when its Runtime ends, whoever waits for an answer gets it, and the task is followed at another one', async () => {
  const { result: { task } } = await send('waits', message({ order: 'A-20' }), { returnImmediately: true })
  const second = await w.start({ goodbyeMs: 0, parts: ({ programs }) => [programs] })
  const follow = (program: AskedWorld['program']) => fetch(`${program.url}/a2a/finance/waits/tasks/${task.id}:subscribe`, { headers: { ...partner.headers, ...VERSION } })
  const line = (await follow(second)).body!.getReader()
  expect(new TextDecoder().decode((await line.read()).value)).toContain(task.id)
  const waiting = call(second, partner, 'POST', '/a2a/finance/waits', { jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message: message({ order: 'A-21' }) } }, VERSION)
  await until('the second one is begun', async () => (await rpc('waits', 'ListTasks', {})).result.tasks[0].id !== task.id)
  const from = performance.now()
  const stopped = second.stop()
  expect((await waiting).body.result.task.status.state).toMatch(/^TASK_STATE_(SUBMITTED|WORKING)$/)
  while (!(await line.read()).done);
  expect(performance.now() - from).toBeLessThan(3_000)
  await stopped
  const other = await follow(w.program)
  expect(other.status).toBe(200)
  await other.body!.cancel()
})

test('a key that only asks does nothing else', async () => {
  for (const [method, path, body] of [['GET', '/api/v1/areas/finance/runs'], ['POST', '/api/v1/areas/finance/workflows/tells/runs', { input: { order: 'A-9' } }], ['GET', '/api/v1/me']] as const) {
    expect([path, (await call(w.program, partner, method, path, body)).status]).toEqual([path, 403])
  }
})
