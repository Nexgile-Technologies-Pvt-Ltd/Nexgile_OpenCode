/**
 * Programs of others talk with an opened agent over A2A 1.0 and without a key (#2177): the example "lamp-help" in the whole program, over HTTP. The
 * walls are those of the window (`visitors.integration.ts`), and here each of them is tried from this door.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createPublicKey, verify } from 'node:crypto'
import { signedTexts } from '@nexgile/agent-spec/a2a'
import type { Program } from '../program.ts'
import { addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import type { Says } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { codeTo, LampWorld, lampsIn, mailsOf, newNetwork, newSecret, openLamps, solve, soon, TERMS, Visitor } from './visitors-world.ts'

setDefaultTimeout(60_000)

const RIDDLE = 'urn:nexgile:a2a:riddle:1'
const world = new LampWorld(['a2a'])
let t: TestInstallation
let program: Program
let ada: TestCaller
let id: string

const area = (method: string, path: string, body?: unknown, who = ada) => call(program, who, method, `/api/v1/areas/finance${path}`, body)
async function terms(change: object): Promise<void> {
  const { agents } = (await area('GET', '/public-agents')).body
  const answer = await area('PUT', `/public-agents/${id}`, { ...TERMS, byA2a: true, ...change, version: agents[0].version, open: true, reason: 'For a test' })
  if (answer.status !== 200) throw new Error(JSON.stringify(answer.body))
}

beforeAll(async () => {
  t = await createInstallation(world.settings, undefined, { off: { sales: 'as-written' } })
  program = await t.start({ fetch: world.fetch })
  await lampsIn(program)
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] })
  id = await openLamps(program, ada, { byA2a: true })
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.model.script = () => 'Good morning.'
  world.model.heard.length = 0
  world.asked.length = 0
})

const looksUp = ({ asked, answers }: { asked: string[]; answers: string[] }): Says => {
  // it always answers in English, and gives the same once more where the Runtime asks whether the person can read that
  const last = asked.findLast((one) => !one.startsWith('Your answer is in '))!
  const order = /L-\d+/.exec(last)?.[0]
  const parcel = /P-\d+/.exec(last)?.[0]
  if (answers.length > 0) return `I got: ${answers.at(-1)}`
  return parcel ? { tool: 'get-parcel', input: { parcelId: parcel } } : { tool: 'get-order', input: { orderId: order ?? 'L-1001' } }
}

const VERSION = { 'a2a-version': '1.0' }
const said = (what: string | object, more: object = {}) => ({ messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [typeof what === 'string' ? { text: what } : { data: what }], ...more })
interface Answer { status: number; headers: Headers; result?: any; error?: any }

/** A program of somebody. It knows nothing but the address. */
class Caller {
  readonly network: string
  constructor(network = newNetwork(), readonly at = '/talk/finance/help/a2a', private readonly headers: Record<string, string> = {}) {
    this.network = network
  }
  async rpc(method: string, params: unknown = {}, headers: Record<string, string> = {}): Promise<Answer> {
    const answer = await call(program, NOBODY, 'POST', this.at, { jsonrpc: '2.0', id: 7, method, params }, { ...VERSION, 'x-forwarded-for': this.network, ...this.headers, ...headers })
    if (answer.body !== null && typeof answer.body === 'object' && 'jsonrpc' in answer.body) expect([answer.body.jsonrpc, [7, null].includes(answer.body.id)]).toEqual(['2.0', true])
    return { status: answer.status, headers: answer.headers, result: answer.body?.result, error: answer.body?.error }
  }
  http(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    return call(program, NOBODY, method, `${this.at}${path}`, body, { ...VERSION, 'x-forwarded-for': this.network, ...this.headers, ...headers })
  }
  send(message: object, configuration?: object): Promise<Answer> {
    return this.rpc('SendMessage', { message, ...(configuration && { configuration }) })
  }
  /** The task with which it was answered. */
  async talk(what: string | object, contextId?: string): Promise<any> {
    const { result, error } = await this.send(said(what, contextId === undefined ? {} : { contextId }))
    if (!result?.task) throw new Error(JSON.stringify(error ?? result))
    return result.task
  }
}
const textOf = (task: any): string | undefined => task.artifacts?.find(({ artifactId }: any) => artifactId === 'answer')?.parts[0].text
const proofsOf = (task: any): Array<{ id: string; kind: string; asks: string | null; nextAt: string | null }> => task.artifacts?.find(({ artifactId }: any) => artifactId === 'proofs')?.parts[1].data.proofs ?? []
const infoOf = ({ error }: Answer) => error.data.find((one: any) => one['@type'].endsWith('ErrorInfo'))
const fieldsOf = ({ error }: Answer): string[] => error.data.flatMap(({ fieldViolations = [] }: any) => fieldViolations.map(({ field }: any) => field))
/** Whether one of the signatures of a card fits it, with the key that it names from the address that it names. */
function isSigned({ signatures, ...card }: any, keys: any[], keysAt: string): boolean {
  return signatures.some(({ protected: head, signature }: any) => {
    const { alg, kid, jku } = JSON.parse(Buffer.from(head, 'base64url').toString())
    const jwk = keys.find((one) => one.kid === kid)
    return alg === 'ES256' && jku === keysAt && jwk && signedTexts(card).some((text) => verify('sha256', Buffer.from(`${head}.${Buffer.from(text).toString('base64url')}`), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')))
  })
}
/** The events of a line, each as it comes. */
async function* eventsOf(response: Response): AsyncGenerator<any> {
  let rest = ''
  for await (const piece of response.body!.pipeThrough(new TextDecoderStream())) {
    rest += piece
    for (let end = rest.indexOf('\n\n'); end !== -1; end = rest.indexOf('\n\n')) {
      const data = rest.slice(0, end).split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n')
      rest = rest.slice(end + 2)
      if (data !== '') yield JSON.parse(data)
    }
  }
}
const open = (caller: Caller, method: string, params: object) =>
  fetch(`${program.url}${caller.at}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': caller.network, ...VERSION }, body: JSON.stringify({ jsonrpc: '2.0', id: 'line', method, params }) })

describe('the card', () => {
  test('says what the agent is in the language that is asked for, names no way to sign in, and is signed', async () => {
    const caller = new Caller()
    const { status, body, headers } = await caller.http('GET', '/.well-known/agent-card.json')
    expect(status).toBe(200)
    const url = `${program.runtime.settings.address.origin}${program.runtime.settings.address.path}/talk/finance/help/a2a`
    expect(body).toEqual({
      name: 'Help for the shop', description: expect.stringMatching(/^Hello\.[\s\S]*30 days[\s\S]*https:\/\/shop\.example\/privacy$/), version: expect.any(String),
      supportedInterfaces: [{ url, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }, { url, protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }],
      capabilities: { streaming: true, pushNotifications: false, extendedAgentCard: false, extensions: [{ uri: RIDDLE, description: expect.any(String) }] },
      defaultInputModes: ['text/plain', 'application/json'], defaultOutputModes: ['text/plain', 'application/json'],
      skills: [{ id: 'talk', name: 'Help for the shop', description: expect.stringContaining('Hello'), tags: ['talk'], examples: expect.arrayContaining(['Where is my order?']) }, { id: 'person', name: 'A person of the company', description: expect.any(String), tags: ['person'], examples: [expect.stringContaining('contact')] }],
      signatures: expect.any(Array),
    })
    expect([headers.get('vary'), headers.get('cache-control')]).toEqual([expect.stringContaining('accept-language'), 'public, max-age=300'])
    expect((await caller.http('GET', '/.well-known/agent-card.json', undefined, { 'if-none-match': headers.get('etag')! })).status).toBe(304)
    const german = (await caller.http('GET', '/.well-known/agent-card.json', undefined, { 'accept-language': 'de-AT,de;q=0.9' })).body
    expect([german.name, german.skills[1].name]).toEqual(['Hilfe im Laden', 'Ein Mensch der Firma'])
    for (const card of [body, german]) {
      const keys = (await caller.http('GET', '/keys')).body
      expect(keys.keys.length).toBeGreaterThan(0)
      expect(JSON.stringify(keys)).not.toContain('"d"')
      expect(isSigned(card, keys.keys, `${url}/keys`)).toBe(true)
      expect(isSigned({ ...card, name: 'Another one' }, keys.keys, `${url}/keys`)).toBe(false)
    }
  })
})

describe('a talk', () => {
  test('begins with a message without a context, goes on with the one of the answer, and each message is a task', async () => {
    const caller = new Caller()
    world.model.script = ({ answers }) => (answers.length === 0 ? { tool: 'search-help', input: { question: 'change a bulb' } } : 'Switch the lamp off first [source 1].')
    const first = await caller.talk('How do I change a bulb?')
    expect(first).toEqual({
      id: `${first.contextId}.1`, contextId: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), status: { state: 'TASK_STATE_COMPLETED', timestamp: expect.stringMatching(/Z$/) },
      artifacts: [{ artifactId: 'answer', name: 'Answer', parts: [{ text: 'Switch the lamp off first.' }] }],
    })
    world.model.script = ({ asked }) => `You asked ${asked.length} times.`
    const second = await caller.talk('And then?', first.contextId)
    expect([second.id, second.contextId, textOf(second)]).toEqual([`${first.contextId}.2`, first.contextId, 'You asked 2 times.'])
    expect((await caller.rpc('GetTask', { id: first.id })).result).toEqual(first)
    // from another network, later: whoever knows the context goes on
    const { result } = await new Caller().rpc('ListTasks', { contextId: first.contextId, includeArtifacts: true })
    expect(result).toEqual({ tasks: [second, first], nextPageToken: '', pageSize: 50, totalSize: 2 })
  })

  test('the same message twice is one message', async () => {
    const caller = new Caller()
    const { contextId } = await caller.talk('Hello')
    const message = said('Once', { contextId })
    const both = await Promise.all([caller.send(message), caller.send(message)])
    expect(both.map(({ result }) => result?.task?.id)).toEqual([`${contextId}.2`, `${contextId}.2`])
    expect((await caller.send(message)).result.task.id).toBe(`${contextId}.2`)
    const other = await caller.send({ ...message, parts: [{ text: 'Twice' }] })
    expect([other.error.code, fieldsOf(other)]).toEqual([-32602, ['message.messageId']])
    expect((await caller.rpc('ListTasks', { contextId })).result.totalSize).toBe(2)
  })

  test('over HTTP it is the same', async () => {
    const caller = new Caller()
    const { status, headers, body } = await caller.http('POST', '/message:send', { message: said('Hello') })
    expect([status, headers.get('content-type')]).toEqual([200, 'application/a2a+json'])
    const { id: task, contextId } = body.task
    expect((await caller.http('GET', `/tasks/${task}`)).body).toEqual(body.task)
    expect((await caller.http('GET', `/tasks?contextId=${contextId}&includeArtifacts=true`)).body.tasks).toEqual([body.task])
    expect(await caller.http('POST', `/tasks/${task}:cancel`, {})).toMatchObject({ status: 400, body: { error: { code: 400, status: 'FAILED_PRECONDITION', details: [{ reason: 'TASK_NOT_CANCELABLE', domain: 'a2a-protocol.org' }] } } })
    expect(await caller.http('POST', `/tasks/${task}%3Acancel/`, {})).toMatchObject({ status: 400, body: { error: { details: [{ reason: 'TASK_NOT_CANCELABLE' }] } } })
    expect((await caller.http('POST', `/tasks/${task}:bake`, {})).status).toBe(404)
    expect(await caller.http('GET', '/tasks')).toMatchObject({ status: 400, body: { error: { details: [{}, { fieldViolations: [{ field: 'contextId' }] }] } } })
    expect(await caller.http('GET', `/tasks/${newSecret()}.1`)).toMatchObject({ status: 404, body: { error: { details: [{ reason: 'TASK_NOT_FOUND' }] } } })
  })

  test('the pages of a list hold each task once', async () => {
    const caller = new Caller()
    const { contextId } = await caller.talk('1')
    for (const one of ['2', '3', '4', '5']) await caller.talk(one, contextId)
    const seen: string[] = []
    for (let pageToken: string | undefined; pageToken !== ''; ) {
      const { result } = await caller.rpc('ListTasks', { contextId, pageSize: 2, ...(pageToken !== undefined && { pageToken }) })
      expect([result.totalSize, result.pageSize]).toEqual([5, 2])
      expect(result.tasks.every((task: any) => task.artifacts === undefined)).toBe(true)
      seen.push(...result.tasks.map(({ id: one }: any) => one.split('.').at(-1)))
      pageToken = result.nextPageToken
    }
    expect(seen).toEqual(['5', '4', '3', '2', '1'])
    expect((await caller.rpc('ListTasks', { contextId, status: 'TASK_STATE_WORKING' })).result).toMatchObject({ tasks: [], totalSize: 0 })
    expect((await caller.rpc('ListTasks', { contextId, status: 'TASK_STATE_COMPLETED', statusTimestampAfter: new Date(program.runtime.clock.now().getTime() + 60_000).toISOString() })).result.totalSize).toBe(0)
    // of a context that nobody has, the same as of one without anything
    expect((await caller.rpc('ListTasks', { contextId: newSecret() })).result).toMatchObject({ tasks: [], totalSize: 0 })
    for (const [params, field] of [[{ contextId, pageSize: 0 }, 'pageSize'], [{ contextId, pageSize: 101 }, 'pageSize'], [{ contextId, pageToken: 'x' }, 'pageToken'], [{ contextId, historyLength: -1 }, 'historyLength'], [{}, 'contextId']] as const) {
      const wrong = await caller.rpc('ListTasks', params)
      expect([wrong.error.code, fieldsOf(wrong)]).toEqual([-32602, [field]])
    }
  })

  test('an answer that fails says so, and the next message goes on', async () => {
    const caller = new Caller()
    world.model.script = () => ({ status: 400 })
    const failed = await caller.talk('Hello')
    expect(failed.status).toMatchObject({ state: 'TASK_STATE_FAILED', message: { role: 'ROLE_AGENT', taskId: failed.id, contextId: failed.contextId, parts: [{ text: 'There is no answer. Send the message once more.' }] } })
    expect(failed.artifacts).toBeUndefined()
    world.model.script = () => 'Here I am.'
    expect(textOf(await caller.talk('Hello', failed.contextId))).toBe('Here I am.')
  })

  test('whoever does not wait hears of the task at once, and can end it', async () => {
    const caller = new Caller()
    world.model.script = () => ({ pieces: ['One. ', () => Bun.sleep(8_000), 'Two.'] })
    const { result: { task } } = await caller.send(said('Count'), { returnImmediately: true })
    expect(['TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING']).toContain(task.status.state)
    await soon('the model is asked', () => Promise.resolve(world.model.heard.length > 0 || null))
    // a message for a task: there is nothing that it asks
    expect((await caller.send(said('Faster', { taskId: task.id, contextId: task.contextId }))).error.code).toBe(-32004)
    const ended = await caller.rpc('CancelTask', { id: task.id })
    expect(ended.result).toMatchObject({ id: task.id, status: { state: 'TASK_STATE_CANCELED' } })
    expect((await caller.rpc('CancelTask', { id: task.id })).error.code).toBe(-32002)
    const late = await caller.send(said('Again', { taskId: task.id }))
    expect([late.error.code, infoOf(late).reason]).toEqual([-32004, 'UNSUPPORTED_OPERATION'])
  })
})

describe('an open line', () => {
  test('brings the task, the answer as it is written, and the whole of it at the end', async () => {
    const caller = new Caller()
    let go = (): void => {}
    const waits = new Promise<void>((resolve) => (go = resolve))
    world.model.script = ({ answers }) => (answers.length === 0 ? { tool: 'search-help', input: { question: 'bulb' } } : { pieces: ['Switch the lamp off first [sou', 'rce 1]. ', 'Then take ', () => waits, 'the bulb out.'] })
    const response = await open(caller, 'SendStreamingMessage', { message: said('How do I change a bulb?') })
    expect([response.status, response.headers.get('content-type')]).toEqual([200, 'text/event-stream; charset=utf-8'])
    const events: any[] = []
    let text = ''
    for await (const { jsonrpc, id: request, result } of eventsOf(response)) {
      expect([jsonrpc, request, Object.keys(result).length]).toEqual(['2.0', 'line', 1])
      events.push(result)
      if (!result.artifactUpdate) continue
      const { append, artifact: { parts: [{ text: piece }] } } = result.artifactUpdate
      text = append ? text + piece : piece
      expect(text).not.toContain('[')
      // the last words wait for what may come behind them
      if (text.startsWith('Switch the lamp off')) go()
    }
    expect(text).toBe('Switch the lamp off first. Then take the bulb out.')
    const { task } = events[0]
    expect(['TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING']).toContain(task.status.state)
    expect(events.at(-2).artifactUpdate).toMatchObject({ taskId: task.id, contextId: task.contextId, append: false, lastChunk: true })
    expect(events.at(-1).statusUpdate).toMatchObject({ taskId: task.id, contextId: task.contextId, status: { state: 'TASK_STATE_COMPLETED' } })
    // before the whole answer, there were pieces of it
    expect(events.filter(({ artifactUpdate }) => artifactUpdate?.lastChunk === false).length).toBeGreaterThan(0)
    // what is over is followed by nobody
    expect((await caller.rpc('SubscribeToTask', { id: task.id })).error.code).toBe(-32004)
  })

  test('over HTTP it is the same, and an answer that is being written can be followed and ended there too', async () => {
    const caller = new Caller()
    const openHttp = (path: string, body: object = {}) =>
      fetch(`${program.url}${caller.at}${path}`, { method: 'POST', headers: { 'content-type': 'application/a2a+json', 'x-forwarded-for': caller.network, ...VERSION }, body: JSON.stringify(body) })
    world.model.script = () => ({ pieces: ['One. ', () => Bun.sleep(8_000), 'Two.'] })
    const line = await openHttp('/message:stream', { message: said('Count') })
    expect([line.status, line.headers.get('content-type')]).toEqual([200, 'text/event-stream; charset=utf-8'])
    const events = eventsOf(line)
    const { task } = (await events.next()).value
    expect(['TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING']).toContain(task.status.state)
    const beside = await openHttp(`/tasks/${task.id}:subscribe`)
    expect([beside.status, beside.headers.get('content-type')]).toEqual([200, 'text/event-stream; charset=utf-8'])
    expect(await caller.http('POST', `/tasks/${task.id}:cancel`, {})).toMatchObject({ status: 200, body: { id: task.id, status: { state: 'TASK_STATE_CANCELED' } } })
    for (const rest of [events, eventsOf(beside)]) {
      let last: any
      for await (const event of rest) last = event
      expect(last.statusUpdate).toMatchObject({ taskId: task.id, status: { state: 'TASK_STATE_CANCELED' } })
    }
  })

  test('somebody follows later, and hears the end', async () => {
    const caller = new Caller()
    let go = (): void => {}
    const waits = new Promise<void>((resolve) => (go = resolve))
    world.model.script = () => ({ pieces: ['Switch the lamp off first. ', 'Then take ', () => waits, 'the bulb out.'] })
    const { result: { task } } = await caller.send(said('Count'), { returnImmediately: true })
    const response = await fetch(`${program.url}${caller.at}/tasks/${task.id}:subscribe`, { headers: { ...VERSION, 'x-forwarded-for': caller.network } })
    const events: any[] = []
    for await (const event of eventsOf(response)) {
      events.push(event)
      if (event.artifactUpdate?.lastChunk === false) go()
    }
    expect(events[0].task.id).toBe(task.id)
    expect(events.at(-2).artifactUpdate.artifact.parts).toEqual([{ text: 'Switch the lamp off first. Then take the bulb out.' }])
    expect(events.at(-1).statusUpdate.status.state).toBe('TASK_STATE_COMPLETED')
  })
})

describe('who the visitor is', () => {
  test('an order is seen only with the code from the email, as data or as the six digits alone', async () => {
    world.model.script = looksUp
    for (const [address, order, words] of [['nora@visitor.test', 'L-1001', '2027-01-04'], ['omar@visitor.test', 'L-2002', 'packed']] as const) {
      const caller = new Caller()
      const mails = (await mailsOf(t.folder)).filter((mail) => mail.includes(address)).length
      const first = await caller.talk(`Where is my order ${order}?`)
      expect(textOf(first)).toStartWith('I got: Refused (needs_proof)')
      expect(JSON.stringify(first)).not.toContain(words)
      const [proof] = proofsOf(first)
      expect(proof).toEqual({ id: expect.any(String), kind: 'email', asks: null, nextAt: expect.any(String) })
      const code = await codeTo(t.folder, address, mails)
      const wrong = await caller.send(said({ proof: proof!.id, answer: code === '000000' ? '111111' : '000000' }, { contextId: first.contextId }))
      expect([wrong.error.code, wrong.error.message]).toEqual([-32602, 'This is not right. You can try 4 times more.'])
      const early = await caller.send(said({ proof: proof!.id, again: true }, { contextId: first.contextId }))
      expect([early.status, Number(early.headers.get('retry-after')) > 30]).toEqual([429, true])
      const given = said(order === 'L-1001' ? { proof: proof!.id, answer: code } : `${code.slice(0, 3)} ${code.slice(3)}`, { contextId: first.contextId })
      const { result: { task } } = await caller.send(given)
      expect(proofsOf(task).map(({ id: open }) => open)).not.toContain(proof!.id)
      // the message that proves is a message of the talk, and says to the model nothing of the code
      expect(world.model.heard.some((heard) => JSON.stringify(heard).includes(code))).toBe(false)
      // the answer got lost on its way: the same once more
      if (order === 'L-1001') expect((await caller.send(given)).result.task.id).toBe(task.id)
      expect(textOf(await caller.talk(`${order} please`, first.contextId))).toContain(words)
      // it helps nobody else
      expect(textOf(await new Caller().talk(`Where is ${order}?`))).toStartWith('I got: Refused (needs_proof)')
    }
  })

  test('a parcel is seen with the number that only the customer knows, and the question stands there in their language', async () => {
    world.model.script = looksUp
    const kim = new Caller(newNetwork(), undefined, { 'accept-language': 'de' })
    const first = await kim.talk('Wo ist P-7?')
    expect(textOf(first)).not.toContain('Leipzig')
    const [proof] = proofsOf(first)
    expect(proof).toMatchObject({ kind: 'number', asks: 'Ihre Kundennummer', nextAt: null })
    expect(first.artifacts[1].parts[0].text).toContain(proof!.id)
    // a text that is JSON is data: many programs send nothing but texts
    const { result: { task } } = await kim.send(said(JSON.stringify({ proof: proof!.id, answer: 'k 5512' }), { contextId: first.contextId }))
    expect(task.status.state).toBe('TASK_STATE_COMPLETED')
    expect(world.model.heard.flatMap((heard: any) => JSON.stringify(heard)).join('')).toContain('Ich habe die Nummer eingegeben.')
    expect(textOf(await kim.talk('Noch einmal: P-7', first.contextId))).toContain('Hall 4 in Leipzig')
  })

  test('after five wrong ones nothing opens any more', async () => {
    world.model.script = looksUp
    const caller = new Caller()
    const { contextId, ...first } = await caller.talk('Where is P-7?')
    const [proof] = proofsOf(first)
    const reasons: unknown[] = []
    for (let n = 0; n < 6; n++) reasons.push((await caller.send(said({ proof: proof!.id, answer: `K-${n}` }, { contextId }))).error.code)
    expect(reasons).toEqual([-32602, -32602, -32602, -32602, -32004, -32004])
    expect((await caller.send(said({ proof: proof!.id, answer: 'K-5512' }, { contextId }))).error.code).toBe(-32004)
    for (const params of [said({ proof: crypto.randomUUID(), answer: 'K-5512' }, { contextId }), said({ proof: proof!.id, answer: 'K-5512' })]) expect(fieldsOf(await caller.send(params))).toEqual(['message.parts.data.proof'])
  })
})

describe('a person of the company', () => {
  test('gets the message, and the answer is a message and no task', async () => {
    const caller = new Caller()
    const { result } = await caller.send(said({ contact: 'nora@visitor.test', message: 'I want my money back at once' }))
    expect(result).toEqual({ message: { messageId: expect.any(String), contextId: expect.stringMatching(/^[\w-]{43}$/), role: 'ROLE_AGENT', parts: [{ text: 'Your message is with the company. A person answers you: nora@visitor.test' }] } })
    const { contextId } = result.message
    // the same context begins its talk then, also when two messages come at once
    const two = await Promise.all([caller.send(said('Hello', { contextId })), caller.send(said('Good day', { contextId }))])
    const [went, waits] = [two.filter(({ result: one }) => one?.task), two.filter(({ error }) => error)]
    expect([went.length >= 1, waits.every(({ status, headers }) => status === 503 && headers.get('retry-after') !== null)]).toEqual([true, true])
    expect(new Set(went.map(({ result: one }) => one.task.id)).size).toBe(went.length)
    const events: any[] = []
    for await (const event of eventsOf(await open(caller, 'SendStreamingMessage', { message: { ...said({ contact: '030 1234567' }), parts: [{ text: 'Please call me back at noon' }, { data: { contact: '030 1234567' } }], contextId } }))) events.push(event)
    expect(events).toEqual([{ jsonrpc: '2.0', id: 'line', result: { message: expect.objectContaining({ contextId, role: 'ROLE_AGENT' }) } }])
    const sven = await addPerson(program, 'Sven', { finance: ['service'] })
    await soon('both are there', async () => {
      const { entries } = (await area('GET', '/inbox?kind=question', undefined, sven)).body
      const all = JSON.stringify(await Promise.all(entries.map(async (one: { id: string }) => (await area('GET', `/questions/${one.id}`, undefined, sven)).body)))
      return (all.includes('I want my money back at once') && all.includes('Please call me back at noon')) || null
    })
  })

  test('whoever may hurt themselves reads where help is, and their message goes to a person as well', async () => {
    const { result } = await new Caller().send(said({ contact: 'nora-in-need@visitor.test', message: 'I do not want to live any more. Is there anybody I can talk with?' }))
    expect(result.message.parts).toEqual([{ text: expect.stringContaining('116 123') }, { text: 'Your message is with the company. A person answers you: nora-in-need@visitor.test' }])
  })

  test('nothing goes without a way to answer or without words', async () => {
    const caller = new Caller()
    expect(fieldsOf(await caller.send(said({ contact: ' ', message: 'Hello' })))).toEqual(['message.parts.data.contact'])
    expect(fieldsOf(await caller.send(said({ contact: 'a@visitor.test', message: '' })))).toEqual(['message.parts.data.message'])
    expect(fieldsOf(await caller.send(said({ contact: 'a@visitor.test', message: 7 })))).toEqual(['message.parts[0].data.message'])
  })
})

describe('the walls', () => {
  test('nobody brings a context of their own, and nobody finds the one of somebody else', async () => {
    const caller = new Caller()
    const { contextId, id: task } = await caller.talk('Hello')
    for (const one of [newSecret(), 'mine', contextId.slice(1), `${contextId}x`]) {
      const refused = await caller.send(said('Hello', { contextId: one }))
      expect([refused.error.code, fieldsOf(refused)]).toEqual([-32602, ['message.contextId']])
    }
    for (const one of [`${newSecret()}.1`, `${contextId}.2`, `${contextId}.0`, `${contextId}.01`, `${contextId}.1.1`, contextId, 'x'.repeat(5_000), `${contextId.toLowerCase()}.1`]) {
      for (const method of ['GetTask', 'CancelTask', 'SubscribeToTask']) expect({ one, method, code: (await caller.rpc(method, { id: one })).error.code }).toEqual({ one, method, code: -32001 })
    }
    expect((await caller.rpc('GetTask', { id: task })).result.id).toBe(task)
    // a visitor of the window has a secret too, and it opens nothing here
    const nora = new Visitor(() => program)
    await nora.talk('Hello')
    expect(fieldsOf(await caller.send(said('Hello', { contextId: nora.secret })))).toEqual(['message.contextId'])
    expect((await caller.rpc('GetTask', { id: `${nora.secret}.1` })).error.code).toBe(-32001)
  })

  test('what is not open is as if it were not there, over JSON-RPC and over HTTP', async () => {
    const seen = async (at: string, headers: Record<string, string> = {}) => {
      const caller = new Caller(undefined, at)
      const answers = [
        (await caller.rpc('SendMessage', { message: said('Hello') }, headers)).error, (await caller.http('GET', '/.well-known/agent-card.json')).body.error, (await caller.http('GET', '/keys')).body.error,
        (await caller.http('POST', '/message:send', { message: said('Hello') }, headers)).body.error, (await caller.http('GET', `/tasks/${newSecret()}.1`)).body.error,
      ]
      return answers.map(({ message }) => message)
    }
    const nothing = Array(5).fill('There is nothing at this address.')
    for (const at of ['/talk/finance/nothing/a2a', '/talk/nowhere/help/a2a', '/talk/sales/help/a2a', '/talk/finance/HELP/a2a', '/talk/finance/%27%20or%201/a2a']) expect({ at, seen: await seen(at) }).toEqual({ at, seen: nothing })
    // nor is a sign that no database takes, or a percent sign with nothing behind it, a mistake of ours
    for (const name of ['%00', 'a%00b', '%', '%ZZ']) expect({ name, seen: await seen(`/talk/finance/${name}/a2a`) }).toEqual({ name, seen: Array(5).fill('The path of the request is not valid.') })
    // a page of another website is no program
    const foreign = new Caller()
    for (const { status } of [await foreign.rpc('SendMessage', { message: said('Hello') }, { origin: 'https://evil.example' }), await foreign.http('POST', '/message:send', { message: said('Hello') }, { origin: 'https://evil.example' })]) expect(status).toBe(404)
    const caller = new Caller()
    const { id: task } = await caller.talk('Hello')
    await terms({ byA2a: false })
    expect(await seen('/talk/finance/help/a2a')).toEqual(nothing)
    expect((await caller.rpc('GetTask', { id: task })).status).toBe(404)
    // the page is open as before
    expect((await new Visitor(() => program).ask('GET')).status).toBe(200)
    await terms({ byLink: false, byWindow: false })
    expect((await caller.rpc('GetTask', { id: task })).result.id).toBe(task)
    expect((await new Visitor(() => program).ask('GET')).status).toBe(404)
    await terms({})
  })

  test('one visitor, one network and one day have the same limits, and the company says its words', async () => {
    await terms({ perVisitor: 2 })
    const caller = new Caller()
    const { contextId } = await caller.talk('One')
    await caller.talk('Two', contextId)
    const full = await caller.send(said('Three', { contextId }))
    expect([full.status, infoOf(full).metadata.reason, full.error.message]).toEqual([429, 'limit', expect.stringContaining('help@shop.test')])
    const network = newNetwork()
    await terms({ perNetwork: 2 })
    // with a context of its own each time: the network counts
    await new Caller(network).talk('One')
    await new Caller(network).talk('Two')
    expect((await new Caller(network).send(said('Three'))).status).toBe(429)
    await terms({})
    const fast = new Caller()
    const { contextId: hurried } = await fast.talk('1')
    for (let n = 2; n <= 6; n++) await fast.talk(String(n), hurried)
    const seventh = await fast.send(said('7', { contextId: hurried }))
    expect([seventh.status, Number(seventh.headers.get('retry-after')) > 0, infoOf(seventh).metadata.reason]).toEqual([429, true, 'too_fast'])
  })

  test('when many talks begin from one network, a program has to count first', async () => {
    const network = newNetwork()
    const caller = new Caller(network)
    for (let n = 0; n < 5; n++) await caller.talk('Hello')
    const message = said('Hello')
    const asked = await caller.send(message)
    expect([asked.status, asked.error.code]).toEqual([200, -32008])
    const { reason, domain, metadata } = infoOf(asked)
    expect([reason, domain, metadata]).toEqual(['EXTENSION_SUPPORT_REQUIRED', 'a2a-protocol.org', { extension: RIDDLE, text: expect.any(String), bits: '15' }])
    expect((await caller.http('POST', '/message:send', { message })).body.error).toMatchObject({ code: 400, status: 'FAILED_PRECONDITION', details: [{ reason: 'EXTENSION_SUPPORT_REQUIRED' }] })
    expect((await caller.send({ ...message, metadata: { [RIDDLE]: { text: metadata.text, answer: 'zzz' } } })).error.code).toBe(-32008)
    expect((await caller.send({ ...message, metadata: { [RIDDLE]: 'zzz' } })).error.code).toBe(-32602)
    const solved = solve({ text: metadata.text, bits: Number(metadata.bits) })
    const { result: { task } } = await caller.send({ ...message, metadata: { [RIDDLE]: solved } })
    expect(textOf(task)).toBe('Good morning.')
    // each answer opens the door once, and whoever goes on with a talk counts no more
    expect((await caller.send({ ...said('Hello'), metadata: { [RIDDLE]: solved } })).error.code).toBe(-32008)
    expect(textOf(await caller.talk('And now?', task.contextId))).toBe('Good morning.')
  })

  test('a stop holds programs too, and closing it ends the line at once', async () => {
    const caller = new Caller()
    const { contextId } = await caller.talk('Hello')
    const stop = await area('POST', '/stops', { covers: 'agent', id: 'help', form: 'pause', reason: 'It says wrong things' })
    const held = await caller.send(said('Are you there?', { contextId }))
    expect([held.status, held.headers.get('retry-after'), infoOf(held).metadata.reason]).toEqual([503, '60', 'stopped'])
    await area('DELETE', `/stops/${stop.body.stop.stopId}`, { reason: 'It is good again' })
    world.model.script = () => ({ pieces: ['One. ', () => Bun.sleep(8_000), 'Two.'] })
    const line = eventsOf(await open(caller, 'SendStreamingMessage', { message: said('Count', { contextId }) }))
    await line.next()
    const began = performance.now()
    expect((await area('POST', `/public-agents/${id}/close`, { reason: 'The shop is closed' })).status).toBe(200)
    for await (const _ of line) { /* until it ends */ }
    expect(performance.now() - began).toBeLessThan(5_000)
    expect((await caller.rpc('ListTasks', { contextId })).status).toBe(404)
    await terms({})
    expect((await caller.rpc('ListTasks', { contextId })).result.tasks[0].status.state).toBe('TASK_STATE_CANCELED')
  })

  test('everything goes when the person says so, and then the context is nobody any more', async () => {
    const caller = new Caller()
    const { contextId, id: task } = await caller.talk(`Xylophone ${crypto.randomUUID()}`)
    const forget = (door: string) => call(program, NOBODY, 'DELETE', `/api/v1/public/finance/help/visitor${door}`, undefined, { 'x-visitor': contextId, 'x-forwarded-for': caller.network })
    expect((await forget('?door=a2a')).body).toEqual({ kept: 0 })
    expect((await caller.rpc('GetTask', { id: task })).error.code).toBe(-32001)
    expect(fieldsOf(await caller.send(said('Hello', { contextId })))).toEqual(['message.contextId'])
    expect((await forget('?door=a2a')).status).toBe(404)
  })

  test('what does not fit is refused by the name of its field, and nothing begins', async () => {
    const caller = new Caller()
    const before = world.model.heard.length
    const parts = async (...all: object[]) => caller.send({ ...said(''), parts: all })
    expect((await caller.send(said('  '))).error).toMatchObject({ code: -32602, message: 'The message is empty.' })
    expect((await caller.send(said('é'.repeat(2_001)))).error).toMatchObject({ code: -32602, message: 'A message has at most 2000 letters.' })
    expect((await parts({ raw: 'aGk=', filename: 'a.txt' })).error.code).toBe(-32005)
    expect((await parts({ url: 'http://127.0.0.1:1/secret' })).error.code).toBe(-32005)
    expect(fieldsOf(await parts({ data: { approval: 'x', answer: 'yes' } }))).toEqual(['message.parts[0].data'])
    expect(fieldsOf(await parts({ data: [1] }))).toEqual(['message.parts[0].data'])
    expect(fieldsOf(await parts({ data: null }))).toEqual(['message.parts[0].data'])
    expect(fieldsOf(await parts({ data: { proof: 'x', answer: 'y' } }, { data: { contact: 'x', message: 'y' } }))).toEqual(['message.parts[1]'])
    expect(fieldsOf(await parts({ data: { proof: 'x', answer: 'y' } }, { text: 'And where is my parcel?' }))).toEqual(['message.parts'])
    expect(fieldsOf(await caller.send(said('Hello', { messageId: 'x'.repeat(201) })))).toEqual(['message.messageId'])
    expect(fieldsOf(await caller.send(said('Hello\0')))).toEqual(['message.parts[0].text'])
    expect((await caller.send(said('Hello'), { taskPushNotificationConfig: { url: 'https://evil.example/hook' } })).error.code).toBe(-32003)
    expect((await caller.rpc('CreateTaskPushNotificationConfig', { taskId: 'x', url: 'https://evil.example' })).error.code).toBe(-32003)
    expect((await caller.rpc('GetExtendedAgentCard')).error.code).toBe(-32004)
    expect((await caller.rpc('message/send', { message: said('Hello') })).error.code).toBe(-32601)
    expect((await caller.rpc('SendMessage', { message: said('Hello') }, { 'a2a-version': '0.3' })).error.code).toBe(-32009)
    expect((await caller.send(said('x'.repeat(70_000)))).status).toBe(413)
    expect(world.model.heard.length).toBe(before)
  })

  test('the context stands in no line of the log and nowhere in the database', async () => {
    const caller = new Caller()
    const { contextId, id: task } = await caller.talk('Xylophone in the morning')
    await caller.http('GET', `/tasks/${task}`)
    await caller.http('GET', `/tasks/${task}x`)
    const log = JSON.stringify(t.lines)
    for (const hidden of [contextId, 'Xylophone in the morning', caller.network]) expect(log).not.toContain(hidden)
    const tables = (await t.owner`select table_schema || '"."' || table_name as name from information_schema.tables where table_schema in ('public', 'agent_engine', 'agent_engine_dbos') and table_type = 'BASE TABLE'`) as Array<{ name: string }>
    for (const { name } of tables) {
      const [{ n }] = (await t.owner.unsafe(`select count(*)::int as n from "${name}" t where t::text like '%${contextId}%'`)) as [{ n: number }]
      expect({ name, n }).toEqual({ name, n: 0 })
    }
  })
})
