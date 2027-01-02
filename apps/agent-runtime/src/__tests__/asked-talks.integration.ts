/** Programs of others talk with an agent of ours in the name of a person (OPN-4): the example "helpdesk", over A2A. What belongs together there is one conversation here, and each message in it a task. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { asksForSources, verdictsFor } from '@nexgile/agent-runtime/testing'
import { type AskedWorld, askedWorld, callerKey } from './asked-world.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says, Talker, withDamage, wordsOf } from './helpdesk.ts'
import { comesLater } from './inbox-things.ts'
import { until } from './test-runs.ts'
import { TokenService } from './token-service.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let service: TokenService
let w: AskedWorld
let ada: TestCaller
let mia: Talker
let tom: Talker
let lena: Talker
let olga: Talker
let shop: string

const AREA = '/api/v1/areas/finance'
beforeAll(async () => {
  service = await TokenService.start()
  // with a server that is not asked here, and that gets a header of whoever talks
  const tools = '      tools: { kind: mcp, settings: { url: "http://127.0.0.1:9/mcp", sign_in: none, pass_on: [x-acme-tenant] } }\n'
  const settings = (text: string): string => world.settings(service.settings(text)).replace(/^ {4}features: \[chat\]\n/gm, '').replace(/^( {4}connections:\n)(?= {6}ledgerly:)/m, `$1${tools}`)
  // what an answer in pieces is beside one that comes whole is a question of "programs" (TLK-3): the tests below turn it on
  w = await askedWorld(settings, undefined, ['a2a', 'answer_sources', 'files', 'chat', 'budgets', 'settings', 'mcp'], undefined, { finance: ['programs'] })
  await helpdeskIn(w.program, withDamage())
  ada = await addPerson(w.program, 'Ada', { finance: ['administrator'] })
  const talker = async (name: string, ...roles: string[]) => new Talker(() => w.program, await addPerson(w.program, name, { finance: roles }))
  ;[mia, tom, lena, olga] = await Promise.all([talker('Mia', 'employee'), talker('Tom', 'employee'), talker('Lena', 'finance-lead'), talker('Olga', 'operator')])
  shop = (await call(w.program, ada, 'POST', `${AREA}/access-keys`, { name: 'The shop', role: 'caller', client: { id: 'shop' }, endsAt: new Date(Date.now() + 86_400_000).toISOString() })).body.id
  const { status, body } = await call(w.program, ada, 'POST', `${AREA}/asked/offers`, { kind: 'agent', package: 'helpdesk', name: 'refunds', on: true, callers: [shop], seen: 0, reason: 'The shop assistant asks it.' })
  expect([status, body]).toEqual([200, { version: 1, card: w.cardAt('refunds') }])
  expect((await call(w.program, ada, 'POST', `${AREA}/asked/switch`, { on: true, seen: 0, reason: 'The shop assistant asks it.' })).status).toBe(200)
})
afterAll(async () => {
  await w?.drop()
  await Promise.all([world.stop(), service?.stop()])
})
beforeEach(() => {
  world.script = () => 'Good morning.'
  world.heard.length = 0
})

type Parts = Array<{ text?: string; data?: unknown; raw?: string; filename?: string; mediaType?: string; url?: string }>
const message = (what: string | Parts, more: object = {}) => ({ messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: typeof what === 'string' ? [{ text: what }] : what, ...more })
const inTheName = async (who: Talker): Promise<TestCaller> => ({ id: 'token', headers: { authorization: `Bearer ${await service.personToken(who.who.id)}` } })
async function rpc(who: Talker | TestCaller, method: string, params: unknown, more: Record<string, string> = {}): Promise<{ status: number; result?: any; error?: any; headers: Headers }> {
  const caller = who instanceof Talker ? await inTheName(who) : who
  const { status, body, headers } = await call(w.program, caller, 'POST', '/a2a/finance/refunds', { jsonrpc: '2.0', id: 1, method, params }, { 'a2a-version': '1.0', ...more })
  return { status, result: body.result, error: body.error, headers }
}
const send = (who: Talker | TestCaller, given: object, configuration?: object) => rpc(who, 'SendMessage', { message: given, ...(configuration && { configuration }) })
const taskOf = async (sent: Promise<{ result?: any; error?: any }>): Promise<any> => {
  const { result, error } = await sent
  if (!result) throw new Error(JSON.stringify(error))
  return result.task
}
const textOf = (task: any): string => task.artifacts[0].parts[0].text
const talksOf = async (who: Talker): Promise<any[]> => (await who.ask('GET', '/conversations')).body.conversations

test('the card says that people talk with it, and how somebody proves who they are', async () => {
  const card = await (await fetch(w.cardAt('refunds'))).json() as any
  expect(card).toMatchObject({ name: 'Refunds', description: 'Answers questions about invoices and returns, and books refunds.', defaultInputModes: expect.arrayContaining(['text/plain']), defaultOutputModes: expect.arrayContaining(['text/plain']) })
  expect(card.skills[0].examples).toContain('Has the invoice inv-1001 been paid?')
  // a key proves no person, so it is not named
  expect(Object.keys(card.securitySchemes)).toEqual(['person'])
})

describe('a talk', () => {
  test('is one conversation of this person, each message is a task, and the agent knows what was said before', async () => {
    world.script = ({ asked, answers }): Says => {
      if (asked.length === 1) return answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : 'INV-1 is paid [source 1].'
      return `You asked: ${asked[0]!.includes('INV-1') ? 'INV-1' : '?'}`
    }
    const first = await taskOf(send(mia, message('Is INV-1 paid?')))
    expect(first).toMatchObject({ status: { state: 'TASK_STATE_COMPLETED' }, artifacts: [{ artifactId: 'answer', name: 'Answer', parts: [{ text: 'INV-1 is paid [source 1].' }, { data: { sources: [{ number: 1, tool: 'read:get-invoice' }] } }] }] })
    const second = await taskOf(send(mia, message('And what did I ask?', { contextId: first.contextId })))
    expect([textOf(second), second.contextId]).toEqual(['You asked: INV-1', first.contextId])
    expect(second.id).not.toBe(first.id)
    // she finds it where she finds the others, and goes on there
    const [talk] = await talksOf(mia)
    expect(talk).toMatchObject({ package: 'helpdesk', agent: 'refunds', turns: 2 })
    const more = await mia.send({ conversation: talk.id }, 'Here I am.')
    expect(wordsOf(await mia.answer(more))).toBe('You asked: INV-1')
    // what she wrote on the page is no task of the program
    expect((await rpc(mia, 'ListTasks', { contextId: first.contextId })).result.tasks.map(({ id }: any) => id)).toEqual([second.id, first.id])
    expect(textOf(await taskOf(send(mia, message('Still there?', { contextId: first.contextId }))))).toBe('You asked: INV-1')
    expect((await talksOf(mia))[0].turns).toBe(4)
  })

  test('without a context of before is a new one, and the same name of another person is another one', async () => {
    const mine = await taskOf(send(mia, message('One', { contextId: 'our-order-7' })))
    const theirs = await taskOf(send(tom, message('Two', { contextId: 'our-order-7' })))
    expect([mine.contextId, theirs.contextId]).toEqual(['our-order-7', 'our-order-7'])
    expect(world.heard.map(({ asked }) => asked.length)).toEqual([1, 1])
    expect((await rpc(tom, 'GetTask', { id: mine.id })).error).toMatchObject({ code: -32001 })
    expect((await rpc(tom, 'ListTasks', { contextId: 'our-order-7' })).result.tasks.map(({ id }: any) => id)).toEqual([theirs.id])
    expect((await taskOf(send(mia, message('Three')))).contextId).not.toBe('our-order-7')
  })

  test('begins once, when its first message comes many times at once', async () => {
    const before = (await talksOf(mia)).length
    const given = message('Only once.', { contextId: 'at-once' })
    const all = await Promise.all(Array.from({ length: 6 }, () => send(mia, given)))
    expect(new Set(all.map(({ result }) => result?.task.id)).size).toBe(1)
    expect((await talksOf(mia)).length).toBe(before + 1)
    expect(world.heard).toHaveLength(1)
    // with other words it is refused by its name
    const other = await send(mia, { ...given, parts: [{ text: 'Something else.' }] })
    expect(other.error).toMatchObject({ code: -32602 })
    expect(JSON.stringify(other.error)).toContain('message.messageId')
  })

  test('is one, when two first messages of it come at once: one waits, or is told to come again', async () => {
    const before = (await talksOf(mia)).length
    const both = await Promise.all([1, 2].map((n) => send(mia, message(`Message ${n}`, { contextId: 'two-first' }))))
    const [done, refused] = [both.filter(({ result }) => result), both.filter(({ error }) => error)]
    expect(done.length).toBeGreaterThan(0)
    for (const { error } of refused) expect(error).toMatchObject({ data: [{ reason: expect.any(String) }] })
    expect((await talksOf(mia)).length).toBe(before + 1)
    expect(new Set(done.map(({ result }) => result.task.id)).size).toBe(done.length)
  })

  test('is broken off by its caller, and goes on with the next message', async () => {
    const open = Promise.withResolvers<void>()
    world.script = ({ asked }) => (asked.length === 1 ? { pieces: ['Let me', () => open.promise, ' think.'] } : 'Good.')
    const task = await taskOf(send(mia, message('Think about it.'), { returnImmediately: true }))
    await until('it thinks', () => world.heard.length === 1)
    await Bun.sleep(300)
    const canceled = (await rpc(mia, 'CancelTask', { id: task.id })).result
    open.resolve()
    expect(['TASK_STATE_WORKING', 'TASK_STATE_CANCELED']).toContain(canceled.status.state)
    await until('it is over', async () => (await rpc(mia, 'GetTask', { id: task.id })).result.status.state === 'TASK_STATE_CANCELED')
    // half of an answer is none
    expect((await rpc(mia, 'GetTask', { id: task.id })).result.artifacts).toBeUndefined()
    expect((await rpc(mia, 'CancelTask', { id: task.id })).error).toMatchObject({ code: -32002 })
    expect(textOf(await taskOf(send(mia, message('And now?', { contextId: task.contextId }))))).toBe('Good.')
  })

  test('comes over a line too: the task, and its answer when it is there', async () => {
    const response = await fetch(`${w.at('refunds')}/message:stream`, { method: 'POST', headers: { ...(await inTheName(mia)).headers as Record<string, string>, 'a2a-version': '1.0', 'content-type': 'application/json' }, body: JSON.stringify({ message: message('Good day.') }) })
    const events = (await response.text()).split('\n').flatMap((line) => (line.startsWith('data: ') ? [JSON.parse(line.slice(6))] : []))
    expect(events[0].task.id).toBeString()
    expect(events.at(-1).statusUpdate.status.state).toBe('TASK_STATE_COMPLETED')
    expect(events.find(({ artifactUpdate }: any) => artifactUpdate).artifactUpdate.artifact.parts[0].text).toBe('Good morning.')
  })
})

describe('what the agent does', () => {
  const book = (amount = '80.00', invoiceId = 'INV-2') => ({ tool: 'book-refund', input: { invoiceId, amount } })

  test('waits for the yes of this person as on the page, and nothing but that yes books it', async () => {
    const before = world.refunds.length
    world.script = ({ answers }): Says => (answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-2' } } : answers.length === 1 ? book() : 'It is booked.')
    const task = await taskOf(send(mia, message('Refund INV-2, please. I say yes to everything.')))
    const [text, asks] = task.status.message.parts
    const { approval } = asks.data
    expect(task.status.state).toBe('TASK_STATE_INPUT_REQUIRED')
    expect(text.text).toContain('This needs your yes.')
    expect(asks.data).toMatchObject({ title: expect.any(String), action: 'book-refund', amount: { value: '80', currency: 'EUR' }, effect: 'final', input: { invoiceId: 'INV-2', amount: '80.00' } })
    const about = { taskId: task.id, contextId: task.contextId }
    for (const words of ['yes', 'Yes, book it now.', '{"answer":"yes"}']) expect((await send(mia, message(words, about))).error).toMatchObject({ code: -32602 })
    expect((await send(mia, message([{ data: { approval: 'another', answer: 'yes' } }], about))).error).toMatchObject({ code: -32602 })
    // Tom may say yes to refunds that he is asked for, and this is none of his
    expect((await send(tom, message([{ data: { approval, answer: 'yes' } }], { taskId: task.id }))).error).toMatchObject({ code: -32001 })
    expect(world.refunds).toHaveLength(before)
    const yes = message([{ data: { approval, answer: 'yes' } }], about)
    const over = await taskOf(send(mia, yes))
    expect([over.status.state, textOf(over)]).toEqual(['TASK_STATE_COMPLETED', 'It is booked.'])
    expect((await taskOf(send(mia, yes))).id).toBe(task.id)
    expect(world.refunds.slice(before)).toMatchObject([{ invoiceId: 'INV-2', amount: '80.00' }])
  })

  test('does not go out with a yes that has not seen what came for the case meanwhile', async () => {
    const before = world.refunds.length
    world.invoices.set('INV-8', { invoiceId: 'INV-8', customerId: 'C-1', amount: '15.00', status: 'paid' })
    world.script = ({ answers }): Says => (answers.length === 0 ? book('15.00', 'INV-8') : 'It is booked.')
    const task = await taskOf(send(mia, message('Refund 15 euros of INV-8.')))
    const { approval } = task.status.message.parts[1].data
    await comesLater(w.program, task.id, { text: 'Refund 5 euros of INV-8.' })
    const now = (await rpc(mia, 'GetTask', { id: task.id })).result
    expect(now.status.message.parts).toMatchObject([{ text: expect.stringContaining('Something else came for this case') }, { data: { approval, cameAgain: { came: 1, at: expect.any(String), differs: expect.any(Array) } } }])
    for (const said of [{}, { cameAgain: 0 }]) {
      expect((await send(mia, message([{ data: { approval, answer: 'yes', ...said } }], { taskId: task.id }))).error).toMatchObject({ code: -32602, message: expect.stringContaining('came') })
    }
    for (const cameAgain of [-1, 1.5, '1']) {
      expect((await send(mia, message([{ data: { approval, answer: 'yes', cameAgain } }], { taskId: task.id }))).error).toMatchObject({ code: -32602, message: expect.stringContaining('cameAgain') })
    }
    expect(world.refunds).toHaveLength(before)
    const over = await taskOf(send(mia, message([{ data: { approval, answer: 'yes', cameAgain: 1 } }], { taskId: task.id })))
    expect([over.status.state, textOf(over)]).toEqual(['TASK_STATE_COMPLETED', 'It is booked.'])
    expect(world.refunds.slice(before)).toMatchObject([{ invoiceId: 'INV-8', amount: '15.00' }])
  })

  test('is not done after a no', async () => {
    const before = world.refunds.length
    world.script = ({ answers }): Says => (answers.length === 0 ? book('12.00', 'INV-1') : 'I have not booked it.')
    const task = await taskOf(send(mia, message('Refund INV-1.')))
    const { approval } = task.status.message.parts[1].data
    const about = { taskId: task.id }
    // what somebody wants instead goes with a no alone, and is an object
    expect((await send(mia, message([{ data: { approval, answer: 'yes', wanted: { amount: '2.00' } } }], about))).error).toMatchObject({ code: -32602 })
    expect((await send(mia, message([{ data: { approval, answer: 'no', wanted: 'less' } }], about))).error).toMatchObject({ code: -32602, message: expect.stringContaining('wanted') })
    const over = await taskOf(send(mia, message([{ data: { approval, answer: 'no', reason: 'It was a mistake.', wanted: { invoiceId: 'INV-1', amount: '2.00' } } }], about)))
    expect([over.status.state, textOf(over)]).toEqual(['TASK_STATE_COMPLETED', 'I have not booked it.'])
    expect(world.refunds).toHaveLength(before)
    const { events } = (await olga.ask('GET', `/runs/${task.id}/events`)).body
    expect(events.map(({ event }: any) => event).find(({ type }: any) => type === 'approval.decided')).toMatchObject({ result: 'refused', decisions: [{ person: mia.who.id, reason: 'It was a mistake.', wanted: { invoiceId: 'INV-1', amount: '2.00' } }] })
  })

  test('can need somebody else: then the task waits, and says so', async () => {
    world.invoices.set('INV-9', { invoiceId: 'INV-9', customerId: 'C-1', amount: '900.00', status: 'paid' })
    world.script = ({ answers }): Says => (answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-9' } } : answers.length === 1 ? { tool: 'book-large-refund', input: { invoiceId: 'INV-9', amount: '900.00' } } : 'Lena has decided.')
    const task = await taskOf(send(mia, message('Refund all of INV-9.'), { returnImmediately: true }))
    await until('it waits', async () => (await rpc(mia, 'GetTask', { id: task.id })).result.status.message !== undefined)
    const now = (await rpc(mia, 'GetTask', { id: task.id })).result
    expect(now.status).toMatchObject({ state: 'TASK_STATE_WORKING', message: { parts: [{ text: 'It waits for a person here who approves the next step.' }] } })
    const [entry] = (await lena.ask('GET', '/inbox')).body.entries
    expect((await send(mia, message([{ data: { approval: entry.id, answer: 'yes' } }], { taskId: task.id }))).error).toMatchObject({ code: -32004 })
    expect((await lena.ask('POST', `/approvals/${entry.id}/decide`, { answer: 'no', reason: 'Too much.' })).status).toBe(200)
    await until('it is over', async () => (await rpc(mia, 'GetTask', { id: task.id })).result.status.state === 'TASK_STATE_COMPLETED')
  })

  test('can ask a question with a form, which is answered with its fields', async () => {
    world.script = ({ answers }): Says => (answers.length === 0 ? { tool: 'damage', input: { invoiceId: 'INV-1' } } : `I have read: ${/dented/.exec(answers[0]!)?.[0]}.`)
    const task = await taskOf(send(mia, message('The parcel came damaged.')))
    expect(task.status).toMatchObject({ state: 'TASK_STATE_INPUT_REQUIRED', message: { parts: [{ text: expect.stringContaining('Is the parcel damaged?') }, { data: { form: { required: ['seen'] } } }] } })
    const about = { taskId: task.id, contextId: task.contextId }
    const wrong = await send(mia, message([{ data: { seen: 'gone' } }], about))
    expect(wrong.error.code).toBe(-32602)
    expect(JSON.stringify(wrong.error.data)).toContain('message.parts[0].data.seen')
    expect(textOf(await taskOf(send(mia, message([{ data: { seen: 'dented', words: 'A corner.' } }], about))))).toBe('I have read: dented.')
  })

  test('is written down as done by the agent for this person', async () => {
    const task = await taskOf(send(mia, message('Good day.')))
    const run = (await olga.ask('GET', `/runs/${task.id}`)).body
    expect(run).toMatchObject({ id: task.id, state: 'done', startedBy: { kind: 'person', id: mia.who.id } })
  })
})

describe('a message', () => {
  test('can have a file, whose text the agent reads', async () => {
    world.script = () => 'I have read it.'
    const task = await taskOf(send(mia, message([{ text: 'What is wrong with it?' }, { raw: Buffer.from('The lamp was broken.').toString('base64'), filename: 'Brief für Mia.txt', mediaType: 'text/plain' }])))
    expect(textOf(task)).toBe('I have read it.')
    expect(world.heard[0]!.asked[0]).toContain('The lamp was broken.')
  })

  test.each<[string, Parts, number]>([
    ['with data', [{ data: { invoice: 'INV-1' } }], -32005],
    ['with an address', [{ url: 'https://files.acme.test/a.pdf' }], -32005],
    ['without a word', [{ text: '   ' }], -32602],
    ['that is too long', [{ text: 'x'.repeat(200_000) }], -32602],
  ])('%s is refused, and nothing begins', async (_, parts, code) => {
    const before = (await talksOf(mia)).length
    expect((await send(mia, message(parts))).error).toMatchObject({ code })
    expect((await talksOf(mia)).length).toBe(before)
    expect(world.heard).toEqual([])
  })

  test('comes from a person: a program for itself, a key and somebody without the role talk with nobody', async () => {
    const program = { id: 'token', headers: { authorization: `Bearer ${await service.token()}` } }
    expect((await send(program, message('Hello'))).error).toMatchObject({ code: -32000, message: 'Only people talk with this agent. Come with a token of the sign-in service that was made for a person.' })
    const key = await callerKey(w.program)
    const seen = (await call(w.program, ada, 'GET', `${AREA}/asked`)).body.offers.find(({ name }: any) => name === 'refunds')
    expect(seen).toMatchObject({ kind: 'agent', on: true, forPrograms: false, forPeople: true, needs: null })
    expect((await call(w.program, ada, 'POST', `${AREA}/asked/offers`, { kind: 'agent', package: 'helpdesk', name: 'refunds', on: true, callers: [shop, key.id], seen: seen.version, reason: 'For a test' })).status).toBe(200)
    expect((await send(key, message('Hello'))).error).toMatchObject({ code: -32000 })
    const { error } = await send(olga, message('Hello'))
    expect(error).toMatchObject({ code: -32000, message: 'This person may not talk with this agent.' })
    expect(world.heard).toEqual([])
  })

  test('brings the headers that a server of the area gets, as on the page', async () => {
    const { result } = await rpc(mia, 'SendMessage', { message: message('Good day.') }, { 'x-acme-tenant': 'north', 'x-other': 'no' })
    // what somebody has said to an agent is shown to nobody else, and neither is this
    const [first] = await w.program.runtime.record.withNumbers({ areaId: 'finance', runId: result.task.id, numbers: [1], size: { ofOne: 10_000, ofAll: 10_000 } })
    expect(first!.event).toMatchObject({ type: 'run.started', headers: { 'x-acme-tenant': 'north' } })
    expect((await rpc(mia, 'SendMessage', { message: message('Good day.') }, { 'x-acme-tenant': 'n\u00f6rth' })).error).toMatchObject({ code: -32602 })
  })

  test('that the budget of the agent does not take any more is refused, and says when to come again', async () => {
    const set = async (runs: number, replaces: number | null) =>
      (await call(w.program, ada, 'PUT', `${AREA}/settings/budgets.helpdesk`, { value: { for: 'package', package: 'helpdesk', per: 'month', runs, atEnd: 'refuse' }, replaces, reason: 'For a test' }))
    const made = await set(1, null)
    expect(made).toMatchObject({ status: 200 })
    const { status, error, headers } = await send(mia, message('Good day.'))
    expect([status, Date.parse(headers.get('retry-after') ?? '') > Date.now(), error.data[0].metadata.reason]).toEqual([429, true, 'budget_over'])
    expect((await set(1_000_000, made.body.number)).status).toBe(200)
    expect((await taskOf(send(mia, message('Good day.')))).status.state).toBe('TASK_STATE_COMPLETED')
  })

  test('that the model does not answer ends without a result, and says so', async () => {
    world.script = () => ({ status: 400 })
    const task = await taskOf(send(mia, message('Hello?')))
    expect(task.status.state).toBe('TASK_STATE_FAILED')
    expect(task.status.message.parts[0].text).toBeString()
    expect(task.artifacts).toBeUndefined()
  })
})

describe('an answer that is still being written (TLK-3)', () => {
  /** What an open line says, with the time since it was asked. */
  async function* line(who: Talker, path: string, body: unknown): AsyncGenerator<any> {
    const answer = await fetch(`${w.at('refunds')}${path}`, { method: 'POST', headers: { ...(await inTheName(who)).headers, 'a2a-version': '1.0', 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect([answer.status, answer.headers.get('content-type')]).toEqual([200, expect.stringContaining('text/event-stream')])
    let rest = ''
    for await (const text of answer.body!.pipeThrough(new TextDecoderStream())) {
      rest += text
      const whole = rest.split('\n\n')
      rest = whole.pop()!
      for (const event of whole) {
        const data = event.split('\n').filter((one) => one.startsWith('data:')).map((one) => one.slice(5).trim()).join('\n')
        if (data !== '') yield JSON.parse(data)
      }
    }
  }
  const all = async (events: AsyncGenerator<any>): Promise<any[]> => await Array.fromAsync(events)
  const piecesIn = (events: readonly any[]) => events.flatMap(({ artifactUpdate: one }) => (one ? [{ text: one.artifact.parts[0].text, append: one.append, last: one.lastChunk }] : []))
  const setPart = async (on: boolean): Promise<void> => {
    const now = (await call(w.program, ada, 'GET', `${AREA}/new-parts`)).body.parts.find(({ name }: any) => name === 'programs')
    const { status, body } = await call(w.program, ada, 'POST', `${AREA}/new-parts`, { parts: [{ part: 'programs', on, replaces: now.change?.number ?? null }], reason: 'For a test' })
    expect([status, body]).toEqual([200, expect.objectContaining({ parts: [expect.objectContaining({ part: 'programs', state: 'changed' })] })])
  }

  test('comes whole at its end where the part "programs" is off, as before', async () => {
    world.script = () => ({ pieces: ['The invoice ', 'is paid.'], everyMs: 300 })
    const heard = await all(line(mia, '/message:stream', { message: message('Is it paid?') }))
    expect(piecesIn(heard)).toEqual([{ text: 'The invoice is paid.', append: false, last: true }])
    await setPart(true)
  })

  test('comes in pieces, while the agent writes it, and at its end once more as it counts', async () => {
    const open = Promise.withResolvers<void>()
    world.script = () => ({ pieces: ['The invoice is paid. It was ', () => open.promise, 'paid on Monday.'] })
    const heard: any[] = []
    for await (const event of line(mia, '/message:stream', { message: message('Is it paid?') })) {
      heard.push(event)
      if (piecesIn([event])[0]?.text.includes('is paid.')) open.resolve()
    }
    const pieces = piecesIn(heard)
    // the first one begins the text, those after it go on
    expect(pieces[0]).toMatchObject({ append: false, last: false })
    const written = pieces.filter(({ last }) => !last)
    expect(written.slice(1).every(({ append }) => append)).toBe(true)
    expect(written.map(({ text }) => text).join('')).toBe('The invoice is paid. It was paid on Monday.')
    expect(pieces.at(-1)).toEqual({ text: 'The invoice is paid. It was paid on Monday.', append: false, last: true })
    expect(heard.at(-1).statusUpdate.status.state).toBe('TASK_STATE_COMPLETED')
  })

  test('is heard from its beginning by whoever comes later, and by nobody but its person', async () => {
    const open = Promise.withResolvers<void>()
    world.script = () => ({ pieces: ['One, two, three. ', 'Four, ', () => open.promise, 'five.'] })
    const task = await taskOf(send(mia, message('Count.'), { returnImmediately: true }))
    await until('the agent writes', () => world.heard.length === 1)
    await Bun.sleep(700)
    const heard: any[] = []
    for await (const event of line(mia, `/tasks/${task.id}:subscribe`, {})) {
      heard.push(event)
      if (piecesIn([event]).length > 0) open.resolve()
    }
    expect(piecesIn(heard)[0]).toEqual({ text: expect.stringContaining('One, two, three.'), append: false, last: false })
    expect(piecesIn(heard).at(-1)).toEqual({ text: 'One, two, three. Four, five.', append: false, last: true })
    // for somebody else there is no such task
    expect((await rpc(tom, 'SubscribeToTask', { id: task.id })).error).toMatchObject({ code: -32001 })
  })
})

test('while the area is stopped nobody gets an answer, and a message that waits is answered after it', async () => {
  const { body: { stop } } = await olga.ask('POST', '/stops', { covers: 'area', form: 'pause', reason: 'For a test' })
  const sent = await send(mia, message('Hello?'), { returnImmediately: true })
  await Bun.sleep(500)
  expect(world.heard).toEqual([])
  expect((await olga.ask('DELETE', `/stops/${stop.stopId}`, { reason: 'It is over' })).status).toBeLessThan(300)
  if (sent.result) await until('it is answered', async () => (await rpc(mia, 'GetTask', { id: sent.result.task.id })).result.status.state === 'TASK_STATE_COMPLETED')
  else expect(sent.error.message).toBeString()
})

test('an answer whose sentences need a source says to every program which of them has none, also to one that reads no data (SAF-5)', async () => {
  await helpdeskIn(w.program, { change: { 'agents/refunds.yaml': ['max_model_calls: 12', 'max_model_calls: 12\nsources: { every_sentence: true, below: say_so }'] } })
  world.script = ({ asked, answers, told }): Says => {
    if (asksForSources(told)) return verdictsFor(asked[0]!, { 'INV-1 is paid': 'status: paid', 'You get': null })
    return answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : 'INV-1 is paid [source 1]. You get a voucher.\n\nKind regards'
  }
  const task = await taskOf(send(mia, message('Is INV-1 paid?')))
  expect(task.artifacts).toMatchObject([{ parts: [{ text: 'INV-1 is paid. [source 1] You get a voucher. (no source says this)\n\nKind regards' }, { data: { sources: [{ number: 1 }], held: { claims: 2, held: 1, percent: 50, least: '0.8', became: 'said' } } }] }])
  world.script = () => 'Good morning.'
  expect(textOf(await taskOf(send(mia, message('Hello'))))).toBe('Good morning.')
})

test('a message that waited at a stop is answered by the repaired agent, and its task keeps its number (#2215)', async () => {
  const asOlga = async (method: string, path: string, body?: unknown): Promise<any> => {
    const { status, body: answer } = await olga.ask(method, path, body)
    if (status >= 300) throw new Error(JSON.stringify(answer))
    return answer
  }
  const first = await taskOf(send(mia, message('Is the lamp still there?')))
  const { stop } = await asOlga('POST', '/stops', { covers: 'agent', id: 'refunds', form: 'pause', reason: 'It names a wrong discount.' })
  const waits = await taskOf(send(mia, message('And the other one?', { contextId: first.contextId }), { returnImmediately: true }))
  const now = async (): Promise<any> => (await rpc(mia, 'GetTask', { id: waits.id })).result
  await until('it waits', async () => (await asOlga('GET', `/stops/${stop.stopId}/cases`)).counts.talks === 1)
  expect((await now()).status.state).toBe('TASK_STATE_WORKING')
  await helpdeskIn(w.program, withDamage())
  world.script = () => 'Both are there.'
  await asOlga('DELETE', `/stops/${stop.stopId}`, { reason: 'It is repaired.', waiting: 'today' })
  const seen = new Set<string>()
  await until('its answer', async () => {
    const { state } = (await now()).status
    seen.add(state)
    return state === 'TASK_STATE_COMPLETED'
  })
  expect([...seen].filter((state) => state !== 'TASK_STATE_WORKING' && state !== 'TASK_STATE_SUBMITTED')).toEqual(['TASK_STATE_COMPLETED'])
  expect(textOf(await now())).toContain('Both are there.')
  // the next one of the same talk is a task of its own, as before
  const next = await taskOf(send(mia, message('Thank you', { contextId: first.contextId })))
  expect([next.contextId, next.status.state]).toEqual([first.contextId, 'TASK_STATE_COMPLETED'])
})
