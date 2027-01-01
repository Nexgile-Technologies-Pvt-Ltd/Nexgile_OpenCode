/** The traces of the cases to a collector (CNS-5): which spans come, that each comes once, and how a trace ends that gets too long. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Actor, Clock, RunEvent, RunScope } from '../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { EXAMPLES } from '../../record/__tests__/examples.ts'
import { putReceivers, setTraceContent } from '../../store/index.ts'
import { Follower, NotSent, traces, type TracesOptions } from '../index.ts'
import { startReceiver, testCertificates, type TestReceiver } from '../testing/index.ts'

let w: RecordWorld
let receiver: TestReceiver
let run: RunScope
let salt: Uint8Array
beforeAll(async () => {
  w = await recordWorld()
})
afterAll(() => w?.drop())
beforeEach(async () => {
  receiver = startReceiver()
  const put = (names: Array<'traces'>) => w.t.store.asAdministrator((tx) => putReceivers(tx, names, w.clock.now()))
  await put([])
  salt = (await put(['traces'])).get('traces')!.salt
  run = await w.newRun()
  said.length = 0
})
afterEach(() => receiver.stop())

const said: unknown[] = []
function follower(more: Partial<TracesOptions> = {}): Follower {
  const { store } = w.t
  return new Follower({
    store,
    clock: w.clock as unknown as Clock,
    program: 'program-1',
    receiver: traces({ store, target: { url: receiver.url, headers: { 'x-key': 'made-up' }, tls: {} }, service: { version: '1.2.3', instance: 'program-1' }, keys: w.keys, salt, onRefused: ({ spans }) => said.push({ refused: spans }), ...more }),
    onAway: ({ code }) => said.push({ away: code }),
    onBack: () => said.push('back'),
    onGivenUp: ({ events }) => said.push({ givenUp: events }),
    onError: (err) => said.push({ error: String(err) }),
  })
}
const codeOf = (work: Promise<unknown>) => work.then(() => 'sent', (err: unknown) => (err instanceof NotSent ? err.code : String(err)))

interface Sent {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  kind: number
  startTimeUnixNano: string
  endTimeUnixNano: string
  attributes: Array<{ key: string; value: Record<string, string | number | boolean> }>
  status?: { code: number }
}
const spans = (from = receiver): Sent[] => from.lines().flatMap((body) => body.resourceSpans[0].scopeSpans[0].spans as Sent[])
const said_ = (span: Sent): Record<string, unknown> => Object.fromEntries(span.attributes.map(({ key, value }) => [key, Object.values(value)[0]]))
const lengthMs = (span: Sent) => Number(BigInt(span.endTimeUnixNano) - BigInt(span.startTimeUnixNano)) / 1e6

const SECOND = 1000
const DAY = 86_400_000
/** An event after so long. The names of the events are those that the parts of the Runtime give them. */
async function then(ms: number, event: RunEvent, options: { retries?: number; key?: string; scope?: RunScope; actor?: Actor } = {}): Promise<void> {
  w.clock.at += ms
  const { retries = 0, scope = run } = options
  const about = event as { step?: string; requestKey?: string; approvalId?: string; questionId?: string }
  const name = event.type.startsWith('step.') ? `${event.type}:${about.step}:${retries}` : event.type === 'run.finished' ? `run.finished:${retries}` : `${about.requestKey ?? about.approvalId ?? about.questionId ?? about.step ?? ''}/${event.type}/${w.clock.at}`
  await w.record.append({ scope, eventKey: options.key ?? (event.type === 'run.started' ? 'run.started' : name), actor: options.actor ?? { kind: 'workflow', id: 'refund' }, event })
}
const started = (step: string, kind: string): RunEvent => ({ type: 'step.started', v: 1, step, kind })
const finished = (step: string, result: 'done' | 'failed' | 'skipped' = 'done', code?: string): RunEvent => ({ type: 'step.finished', v: 1, step, result, output: { to: 'Ada Example' }, problem: code ? { code, message: 'Ada Example has no invoice' } : null, observationIds: [] })
const begins: RunEvent = { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: { customer: 'Ada Example' } }
const ends = (result: 'done' | 'failed' = 'done'): RunEvent => ({ type: 'run.finished', v: 1, result, output: null, problem: result === 'done' ? null : { code: 'step_failed', message: 'Ada Example' }, costUsd: '0.0125' })
const called: RunEvent = { type: 'model.called', v: 1, step: 'read', role: 'reasoning', model: { connection: 'models', model: 'model-a', version: 'model-a-2026' }, usage: { input: 100, output: 20, cacheRead: 900, cacheWrite: 50, estimated: false }, costUsd: '0.0042', failure: null }
/** The first two models of the list are away, and a package can call a model as it likes. */
const second = { ...called, v: 2, passedOver: [{ connection: 'house', model: 'model-b', reason: 'away', since: '2027-01-04T08:00:00.000Z' }, { connection: 'models', model: 'of Ada Example', reason: 'limit', since: null }] } as RunEvent
const asked = (requestKey: string, step: string, id: string, kind: 'read' | 'action' = 'action'): RunEvent => ({ type: 'action.asked', v: 1, requestKey, step, tool: { kind, id }, agentId: null, forPerson: null, input: { customer: 'Ada Example' }, undoes: null })
const done = (requestKey: string): RunEvent => ({ type: 'action.done', v: 1, requestKey, receipt: 'R-1', output: { to: 'Ada Example' }, allowedBy: ['small'], saw: null })
const unknown = (requestKey: string): RunEvent => ({ type: 'action.unknown', v: 1, requestKey, attemptId: 'a', problem: { code: 'timeout', message: 'x' } })

/** An agent that calls a model twice and a tool between, and an action that waits for a person for nine days. */
async function tenDays(): Promise<void> {
  await then(0, begins)
  await then(SECOND, started('read', 'agent'))
  await then(4 * SECOND, called)
  await then(SECOND, asked('read/look/1', 'read', 'get-invoice', 'read'))
  await then(2 * SECOND, done('read/look/1'))
  await then(3 * SECOND, second)
  await then(SECOND, finished('read'))
  await then(SECOND, started('book', 'action'))
  await then(SECOND, asked('book', 'book', 'book-refund'))
  await then(SECOND, { type: 'approval.asked', v: 1, approvalId: 'approval-1', requestKey: 'book', title: 'Pay Ada Example', digest: 'c'.repeat(64), role: 'finance-lead', deadline: '2027-12-31T10:00:00.000Z', askedBy: 'over-250' })
  await then(9 * DAY, { type: 'approval.decided', v: 1, approvalId: 'approval-1', requestKey: 'book', result: 'given', people: ['person-2'], reason: 'Ada Example is right', askedBy: 'over-250', decisions: [], saw: 'Pay Ada Example' })
  await then(2 * SECOND, done('book'))
  await then(SECOND, finished('book'))
  await then(DAY, ends())
}
/** The spans as a tree of names. */
function tree(all: Sent[], parent?: string): unknown {
  const children = all.filter((span) => span.parentSpanId === parent).sort((a, b) => (BigInt(a.startTimeUnixNano) < BigInt(b.startTimeUnixNano) ? -1 : 1))
  return children.map((span) => {
    const below = tree(all, span.spanId) as unknown[]
    return below.length > 0 ? { [span.name]: below } : span.name
  })
}

describe('the trace of a case', () => {
  test('that runs for ten days has a span for each step, model call and action, and the slow one is found', async () => {
    await tenDays()
    expect(await follower().sendAll()).toBe(true)
    const all = spans()
    expect(tree(all)).toEqual([{ 'run refund': [{ 'step read': ['chat model-a', 'execute_tool get-invoice', 'chat model-a'] }, { 'step book': [{ 'execute_tool book-refund': ['approval'] }] }] }])
    expect(new Set(all.map(({ traceId }) => traceId)).size).toBe(1)
    expect(all.every(({ traceId, spanId }) => /^[0-9a-f]{32}$/.test(traceId) && /^[0-9a-f]{16}$/.test(spanId))).toBe(true)
    expect(new Set(all.map(({ spanId }) => spanId)).size).toBe(all.length)
    expect(Object.fromEntries(all.map((span) => [span.name, lengthMs(span)]))).toEqual({
      'step read': 11 * SECOND,
      'execute_tool get-invoice': 2 * SECOND,
      'chat model-a': 3 * SECOND, // the second one. The first took four
      approval: 9 * DAY,
      'execute_tool book-refund': 9 * DAY + 3 * SECOND,
      'step book': 9 * DAY + 5 * SECOND,
      'run refund': 10 * DAY + 18 * SECOND,
    })
    expect(all.filter((span) => span.name === 'chat model-a').map(lengthMs)).toEqual([4 * SECOND, 3 * SECOND])

    expect(said_(all.find((span) => span.name === 'chat model-a')!)).toEqual({
      'nexgile.area': 'finance', 'nexgile.package': 'refunds', 'nexgile.workflow': 'refund', 'nexgile.case.id': run.caseId, 'nexgile.run.id': run.runId, 'nexgile.event.number': '3', 'nexgile.step': 'read', 'nexgile.role': 'reasoning', 'nexgile.cost.usd': 0.0042,
      'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': 'models', 'gen_ai.request.model': 'model-a', 'gen_ai.response.model': 'model-a-2026',
      'gen_ai.usage.input_tokens': '1050', 'gen_ai.usage.output_tokens': '20', 'gen_ai.usage.cache_read.input_tokens': '900', 'gen_ai.usage.cache_creation.input_tokens': '50',
    })
    expect(all.filter((span) => span.name === 'chat model-a').map((span) => said_(span)['nexgile.model.passed_over'])).toEqual([undefined, 'house/model-b:away models/_OTHER:limit'])
    expect(said_(all.find((span) => span.name === 'execute_tool book-refund')!)).toMatchObject({ 'nexgile.waited': String((9 * DAY) / SECOND) })
    expect(said_(all.find((span) => span.name === 'approval')!)).toMatchObject({ 'nexgile.result': 'given', 'nexgile.role': 'finance-lead' })
    expect(said_(all.at(-1)!)).toMatchObject({ 'nexgile.result': 'done', 'nexgile.run.started_by': 'person', 'nexgile.cost.usd': 0.0125, 'nexgile.release': run.releaseDigest })
    expect(JSON.stringify(receiver.got)).not.toMatch(/Ada|Example|person-[12]/)
    expect(receiver.got[0]).toMatchObject({ path: '/in/v1/traces', headers: { 'content-type': 'application/json', 'x-key': 'made-up' } })
    expect(receiver.lines()[0]!.resourceSpans[0]).toMatchObject({ resource: { attributes: expect.arrayContaining([{ key: 'service.name', value: { stringValue: 'nexgile-agent-runtime' } }]) }, scopeSpans: [{ scope: { name: 'nexgile.agent-runtime', version: '1.2.0' } }] })
  })

  test('says of a measured call when its first word was there and what it thought, and leaves out what the vendor does not tell', async () => {
    await then(0, begins)
    await then(SECOND, started('read', 'agent'))
    const beganAt = new Date(w.clock.at + 500).toISOString()
    const measured = { beganAt, ms: 2_345.6, sentMs: 12, firstPieceMs: 610, firstWordMs: 1_000.4, writingMs: 1_250, words: 45, thinking: 12, thinkingUsd: '0.0002', cached: 900, savedUsd: '0.0024', stopped: 'end_turn', tries: [{ connection: 'house', model: 'model-b', failure: 'rate_limited' }, { connection: 'models', model: 'model-a', failure: null }] }
    // the answer of the runtime was written late, as after a restart: the span has the time that was measured
    await then(20 * SECOND, { ...called, v: 5, measured } as unknown as RunEvent)
    await then(SECOND, { ...called, v: 5, measured: { ...measured, beganAt: new Date(w.clock.at).toISOString(), ms: 400, sentMs: null, firstPieceMs: null, firstWordMs: null, writingMs: null, words: 0, thinking: null, thinkingUsd: null, cached: null, stopped: null, tries: [] } } as unknown as RunEvent)
    // by a clock that was set back in between, the call would have begun before its step
    await then(SECOND, { ...called, v: 5, measured: { ...measured, beganAt: '2020-01-01T00:00:00.000Z', ms: 700, stopped: 'Ada Example said so' } } as unknown as RunEvent)
    expect(await follower().sendAll()).toBe(true)
    const [first, second, third] = spans().filter((span) => span.name === 'chat model-a')
    expect([first, second, third].map((span) => lengthMs(span!))).toEqual([2_346, 400, 700])
    expect(BigInt(first!.startTimeUnixNano)).toBe(BigInt(Date.parse(beganAt)) * 1_000_000n)
    expect(said_(first!)).toMatchObject({
      'gen_ai.usage.reasoning.output_tokens': '12', 'gen_ai.usage.cache_read.input_tokens': '900', 'gen_ai.response.time_to_first_chunk': 0.61, 'gen_ai.response.finish_reasons': { values: [{ stringValue: 'end_turn' }] },
      'nexgile.model.first_word': 1.0004, 'nexgile.model.words_per_second': 36, 'nexgile.model.tries': '2',
    })
    const names = Object.keys(said_(second!))
    for (const name of ['gen_ai.usage.reasoning.output_tokens', 'gen_ai.usage.cache_read.input_tokens', 'gen_ai.response.time_to_first_chunk', 'gen_ai.response.finish_reasons', 'nexgile.model.first_word', 'nexgile.model.words_per_second', 'nexgile.model.tries']) expect([name, names.includes(name)]).toEqual([name, false])
    expect(said_(third!)['gen_ai.response.finish_reasons']).toEqual({ values: [{ stringValue: '_OTHER' }] })
    expect(JSON.stringify(receiver.got)).not.toMatch(/Ada|Example/)
  })

  test('says that one person was asked, and not who', async () => {
    const [role, deadline] = ['person:person-7', '2027-12-31T10:00:00.000Z']
    await then(0, begins)
    await then(SECOND, started('ask', 'ask'))
    await then(SECOND, { type: 'question.asked', v: 1, questionId: 'q-1', step: 'ask', title: 'Connect your account', role, deadline })
    await then(SECOND, { type: 'question.answered', v: 1, questionId: 'q-1', result: 'answered', answer: null, person: 'person-7' })
    await then(SECOND, { type: 'approval.asked', v: 1, approvalId: 'a-1', requestKey: 'ask', title: 'Refund', digest: 'c'.repeat(64), role, deadline, askedBy: 'over-250' } as RunEvent)
    await then(SECOND, { type: 'approval.decided', v: 1, approvalId: 'a-1', requestKey: 'ask', result: 'given', people: ['person-7'], reason: null, askedBy: 'over-250', decisions: [], saw: 'Refund' } as unknown as RunEvent)
    await then(SECOND, finished('ask'))
    await then(SECOND, ends())
    expect(await follower().sendAll()).toBe(true)
    for (const name of ['question', 'approval']) expect(said_(spans().find((span) => span.name === name)!)).toMatchObject({ 'nexgile.role': 'person' })
    expect(JSON.stringify(receiver.got)).not.toContain('person-7')
  })

  test('of an agent that asks helpers has them within its step, with who asked them, also after it began anew', async () => {
    const lead = { actor: { kind: 'agent', id: 'lead' } } as const
    const clerk = { actor: { kind: 'agent', id: 'clerk', calledBy: 'lead' } } as const
    await then(0, begins)
    await then(SECOND, started('read', 'agent'))
    await then(SECOND, { ...called, step: 'read/attempt-2' } as RunEvent, lead)
    for (const step of ['read/clerk/1', 'read/attempt-2/clerk/1']) {
      await then(SECOND, { type: 'helper.asked', v: 1, step, helper: 'clerk', input: { customer: 'Ada Example' }, handsOver: ['invoice'] }, lead)
      await then(SECOND, started(step, 'helper'), clerk)
      await then(2 * SECOND, { ...called, step } as RunEvent, clerk)
      await then(SECOND, { ...asked(`${step}/look/1`, step, 'get-invoice', 'read'), agentId: 'clerk' } as RunEvent, clerk)
      await then(SECOND, done(`${step}/look/1`), clerk)
      await then(SECOND, finished(step, step.includes('attempt') ? 'done' : 'failed', step.includes('attempt') ? undefined : 'max_turns'), clerk)
    }
    await then(SECOND, finished('read'))
    await then(SECOND, ends())
    expect(await follower().sendAll()).toBe(true)
    const all = spans()
    const helper = { 'invoke_agent clerk': ['chat model-a', 'execute_tool get-invoice'] }
    expect(tree(all)).toEqual([{ 'run refund': [{ 'step read': ['chat model-a', helper, helper] }] }])
    const [first, second] = all.filter((span) => span.name === 'invoke_agent clerk').map(said_)
    expect(first).toMatchObject({ 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': 'clerk', 'nexgile.agent.called_by': 'lead', 'nexgile.step': 'read/clerk/1', 'nexgile.step.kind': 'helper', 'nexgile.result': 'failed', 'error.type': 'max_turns' })
    expect(second).toMatchObject({ 'nexgile.step': 'read/attempt-2/clerk/1', 'nexgile.result': 'done' })
    expect(all.filter((span) => 'nexgile.agent.called_by' in said_(span)).map(({ name }) => name).sort()).toEqual(['chat model-a', 'chat model-a', 'execute_tool get-invoice', 'execute_tool get-invoice', 'invoke_agent clerk', 'invoke_agent clerk'])
    expect(JSON.stringify(all)).not.toContain('Ada')
  })

  test('has the program that a step let run in a sealed box, without what it is and what it said', async () => {
    await then(0, begins)
    await then(SECOND, started('read', 'agent'))
    await then(SECOND, { type: 'code.asked', v: 1, step: 'read', requestKey: 'read/code/1', language: 'python', writtenBy: 'agent', program: 'print("Ada Example")', files: [], sites: [] })
    await then(5 * SECOND, { type: 'code.ended', v: 1, step: 'read', requestKey: 'read/code/1', result: 'broke_off', limit: 'time', refusal: null, way: 'gvisor', limits: null, times: { waitedMs: 0, startMs: 250, tookMs: 4000 }, exit: null, output: 'Ada Example', errors: '', files: [] })
    await then(SECOND, finished('read'))
    await then(SECOND, ends())
    await follower().sendAll()
    const all = spans()
    expect(tree(all)).toEqual([{ 'run refund': [{ 'step read': ['code python'] }] }])
    const code = all.find(({ name }) => name === 'code python')!
    expect(lengthMs(code)).toBe(5 * SECOND)
    expect(said_(code)).toMatchObject({ 'nexgile.code.language': 'python', 'nexgile.step': 'read', 'nexgile.result': 'broke_off', 'error.type': 'time', 'nexgile.code.waited': '0', 'nexgile.code.started': 0.25, 'nexgile.code.took': '4' })
    expect(JSON.stringify(receiver.got)).not.toContain('Ada')
    // an administrator has let the traces hold what goes in and out: then the program is what went in
    const { at } = w.clock
    await w.t.store.inArea('finance', (tx) => setTraceContent(tx, { from: new Date(at), until: new Date(at + DAY) }))
    await then(SECOND, { type: 'code.asked', v: 1, step: 'read', requestKey: 'read/code/2', language: 'python', writtenBy: 'agent', program: 'print("Ada Example")', files: [], sites: [] })
    await then(SECOND, { type: 'code.ended', v: 1, step: 'read', requestKey: 'read/code/2', result: 'done', limit: null, refusal: null, way: 'gvisor', limits: null, times: { waitedMs: 0, startMs: 250, tookMs: 400 }, exit: 0, output: 'Ada Example', errors: '', files: [] })
    await follower().sendAll()
    expect(said_(spans().at(-1)!)).toMatchObject({ 'nexgile.input': 'print("Ada Example")', 'nexgile.output': 'Ada Example' })
    await w.t.store.inArea('finance', (tx) => setTraceContent(tx, null))
  })

  test('says of a question to a database how long it took and how much it has read, and neither the query nor a line', async () => {
    await then(0, begins)
    await then(0, asked('ask', 'read', 'ask-figures'))
    await then(0, {
      type: 'database.asked', v: 1, requestKey: 'ask', connection: 'warehouse', system: 'postgresql', sql: 'select name from customers where name = $1', values: ['Ada Example'], tables: ['customer'], links: [], numbers: [],
      person: 'person-1', today: '2027-01-04', limits: { rows: 1000, bytes: 500_000_000 },
    })
    await then(2 * SECOND, { type: 'action.done', v: 5, requestKey: 'ask', receipt: 'ask', output: { columns: [], rows: [['Ada Example']] }, allowedBy: [], saw: null, notes: [], documents: [], used: { ms: 1250, statedBytes: 90_000, readBytes: null }, before: false })
    await follower().sendAll()
    const [span, ...others] = spans()
    expect(others).toEqual([])
    expect(said_(span!)).toMatchObject({ 'nexgile.database.took': 1.25, 'nexgile.database.stated_bytes': '90000' })
    // this one does not say how much it has read
    expect(said_(span!)).not.toHaveProperty('nexgile.database.read_bytes')
    expect(JSON.stringify(receiver.got)).not.toMatch(/Ada|customer|select/)
  })

  test('says of a question over several sources how many there were and how long it took, and nothing of what was in them (#2471)', async () => {
    const source = { bytes: 40, readBytes: null, keys: null, ms: 300 }
    const sources = [{ ...source, id: 'p0', connection: 'crm', title: 'Complaints', tables: ['complaint'], rows: 12, times: 1 }, { ...source, id: 'p1', connection: 'erp', title: 'Invoices of Ada', tables: ['invoice'], rows: 3, times: 2 }, { ...source, id: 'p2', connection: 'shop', title: 'Orders', tables: ['order'], rows: 0, times: 0 }]
    await then(0, begins)
    await then(0, asked('ask', 'read', 'ask-figures'))
    await then(SECOND, { type: 'database.put_together', v: 1, requestKey: 'ask', things: ['customer'], sources, rows: null, ms: 900, together: null, code: 'not_reachable' })
    await then(2 * SECOND, { type: 'database.put_together', v: 2, requestKey: 'ask', things: ['customer'], sources, rows: 2, ms: 1500, together: { ms: 40, memoryBytes: 1 }, code: null, map: [{ entry: 'thing/customer', title: 'Ada', from: null }], partners: null })
    await then(2 * SECOND, { type: 'action.done', v: 5, requestKey: 'ask', receipt: 'ask', output: { columns: [], rows: [['Ada Example']] }, allowedBy: [], saw: null, notes: [], documents: [], used: { ms: 1500, statedBytes: null, readBytes: null }, before: false })
    await follower().sendAll()
    const all = spans()
    const tool = all.find(({ name }) => name.startsWith('execute_tool'))!
    const [failed, done, ...others] = all.filter(({ name }) => name === 'question over sources')
    expect(others).toEqual([])
    expect([failed!.parentSpanId, done!.parentSpanId]).toEqual([tool.spanId, tool.spanId])
    expect(failed!.spanId).not.toBe(done!.spanId)
    expect(said_(failed!)).toMatchObject({ 'nexgile.result': 'no_answer', 'error.type': 'not_reachable', 'nexgile.across.sources': '2' })
    expect(said_(done!)).toMatchObject({ 'nexgile.result': 'done', 'nexgile.across.sources': '2', 'nexgile.across.together': 0.04 })
    expect(Number(BigInt(done!.endTimeUnixNano) - BigInt(done!.startTimeUnixNano)) / 1e9).toBe(1.5)
    expect(JSON.stringify(receiver.got)).not.toMatch(/Ada|Complaints|erp|shop/)
  })

  test('is the same when every event is sent alone, by a program that knows nothing of those before', async () => {
    // the same events twice: once with a send after each, and once more in one go
    const each: Sent[] = []
    const steps = [begins, started('read', 'agent'), called, asked('read/look/1', 'read', 'get-invoice', 'read'), done('read/look/1'), finished('read'), ends()]
    for (const event of steps) {
      await then(SECOND, event)
      await follower().sendAll()
    }
    each.push(...spans())
    expect(each.map(({ name }) => name)).toEqual(['chat model-a', 'execute_tool get-invoice', 'step read', 'run refund'])
    await w.sql`insert into unsent_events (area_id, receiver, run_id, number, at) select area_id, 'traces', run_id, number, at from run_events where run_id = ${run.runId} order by number`
    receiver.got.length = 0
    await follower().sendAll()
    expect(receiver.got).toHaveLength(1)
    expect(spans()).toEqual(each)
  })

  test('with a run that a person let go on after it had failed: a second span for the run, and its steps below that one', async () => {
    await then(0, begins)
    await then(SECOND, started('book', 'action'))
    await then(SECOND, finished('book', 'failed', 'bank_away'))
    await then(SECOND, ends('failed'))
    await then(DAY, { type: 'step.retried', v: 1, step: 'book', person: 'person-4', reason: 'Ada Example' }, { retries: 1 })
    await then(SECOND, started('book', 'action'), { retries: 1 })
    await then(SECOND, called)
    await then(SECOND, finished('book'), { retries: 1 })
    await then(SECOND, { ...ends(), result: 'canceled' } as RunEvent, { key: 'run.finished:canceled' })
    await follower().sendAll()
    const all = spans()
    expect(tree(all)).toEqual([{ 'run refund': ['step book'] }, { 'run refund': ['step book', 'chat model-a'] }])
    expect(all.filter((span) => span.name === 'run refund').map(lengthMs)).toEqual([3 * SECOND, 4 * SECOND])
    expect(all.find((span) => span.name === 'step book')).toMatchObject({ status: { code: 2 }, attributes: expect.arrayContaining([{ key: 'error.type', value: { stringValue: 'bank_away' } }]) })
  })

  test('with an action that nobody knows the end of, and what became of it days later', async () => {
    await then(0, begins)
    await then(SECOND, started('book', 'action'))
    await then(SECOND, asked('book', 'book', 'book-refund'))
    await then(SECOND, unknown('book'))
    await then(DAY, { type: 'action.failed', v: 1, requestKey: 'book', attemptId: 'a', problem: { code: 'person_saw_nothing', message: 'x' }, saw: 'nothing of Ada Example' })
    await then(SECOND, finished('skip', 'skipped'))
    await follower().sendAll()
    const [first, second, third] = spans()
    expect([first!.name, lengthMs(first!), said_(first!)['nexgile.result']]).toEqual(['execute_tool book-refund', SECOND, 'unknown'])
    expect([second!.name, lengthMs(second!), said_(second!)['nexgile.result'], second!.parentSpanId]).toEqual(['settled', DAY, 'failed', first!.spanId])
    expect([third!.name, lengthMs(third!), third!.status]).toEqual(['step skip', 0, undefined])
  })

  test('with a read that failed twice before it went well: each try is a span of its own', async () => {
    const fail = (nth: number): Promise<void> => then(2 * SECOND, { type: 'action.failed', v: 2, requestKey: 'look', attemptId: null, problem: { code: 'http_503', by: null, message: 'Away.' }, saw: null, allowedBy: [] }, { key: `action:look:failed/${nth}` })
    await then(0, begins)
    await then(SECOND, started('look', 'read'))
    await then(0, asked('look', 'look', 'get-invoice', 'read'))
    await fail(1)
    await fail(2)
    await then(3 * SECOND, done('look'))
    await follower().sendAll()
    const tries = spans().filter(({ name }) => name === 'execute_tool get-invoice')
    expect(tries.map((span) => [said_(span)['nexgile.result'], lengthMs(span)])).toEqual([['failed', 2000], ['failed', 2000], ['done', 3000]])
    expect(new Set(tries.map(({ spanId }) => spanId)).size).toBe(3)
    expect(new Set(tries.map(({ parentSpanId }) => parentSpanId)).size).toBe(1)
  })

  test('of several cases are several traces, and no id says what it was made of', async () => {
    const other = await w.newRun()
    for (const scope of [run, other]) {
      await then(0, begins, { scope })
      await then(SECOND, ends(), { scope })
    }
    await follower().sendAll()
    const [one, two] = spans()
    expect(one!.traceId).not.toBe(two!.traceId)
    // another installation, with another salt, has other ids for the same case
    await w.sql`insert into unsent_events (area_id, receiver, run_id, number, at) values ('finance', 'traces', ${run.runId}, 2, now())`
    await follower({ salt: new Uint8Array(32) }).sendAll()
    expect(spans()[2]!.traceId).not.toBe(one!.traceId)
  })
})

describe('names that are not names', () => {
  test('a tool that a model made up, a code that is a sentence and a step like an address are not sent', async () => {
    await then(0, begins)
    await then(0, asked('x', 'read', 'ada-example-of-berlin'))
    await then(0, { type: 'action.refused', v: 1, requestKey: 'x', problem: { code: 'not_named', message: 'x' } })
    await then(0, asked('y', 'read', 'book-refund'))
    await then(0, { type: 'action.refused', v: 1, requestKey: 'y', problem: { code: 'Ada Example has no invoice', message: 'x' } })
    await then(0, finished('ada@example.com'))
    await follower().sendAll()
    expect(spans().map((span) => [span.name, said_(span)['error.type'] ?? null])).toEqual([['execute_tool _OTHER', 'not_named'], ['execute_tool book-refund', '_OTHER'], ['step _OTHER', null]])
    expect(JSON.stringify(receiver.got)).not.toMatch(/ada[-@ ]|example/i)
  })
})

describe('nothing of a person', () => {
  test('is in the span of any event, of every type and version that there is', async () => {
    for (const [index, event] of EXAMPLES.entries()) await w.record.append({ scope: run, eventKey: `example ${index}`, actor: { kind: 'person', id: 'ada@example.com' }, event })
    await follower().sendAll()
    expect(spans().length).toBeGreaterThan(8)
    const text = JSON.stringify(receiver.got)
    expect(text).not.toMatch(/Ada|Example|INV-1|300\.00|4711|refund-88|limit of the day/)
    for (const person of ['person-1', 'person-2', 'person-4', 'ada@']) expect(text).not.toContain(person)
    expect(said).toEqual([])
  })
})

describe('what goes in and out', () => {
  test('is in the spans of one area for the time that an administrator says, and nowhere else', async () => {
    const other = await w.newRun('sales')
    const window = { from: new Date(w.clock.at + DAY), until: new Date(w.clock.at + 2 * DAY) }
    const all = async (scope: RunScope) => {
      await then(0, begins, { scope })
      await then(0, asked('book', 'book', 'book-refund'), { scope })
      await then(0, done('book'), { scope })
      const at = w.clock.at
      w.clock.at = window.from.getTime()
      await then(0, asked('later', 'book', 'book-refund'), { scope })
      await then(0, done('later'), { scope })
      await then(0, ends(), { scope })
      w.clock.at = window.until.getTime()
      await then(0, finished('last'), { scope })
      w.clock.at = at
    }
    await all(run)
    await all(other)
    await w.t.store.inArea('finance', (tx) => setTraceContent(tx, window))
    await follower().sendAll()
    const sent = spans().map((span) => said_(span)).map((has) => [has['nexgile.area'], has['nexgile.event.number'], has['gen_ai.tool.call.arguments'] ?? has['nexgile.input'] ?? null, has['gen_ai.tool.call.result'] ?? has['nexgile.output'] ?? null])
    expect(sent.filter(([area]) => area === 'finance')).toEqual([
      ['finance', '3', null, null],
      ['finance', '5', '{"customer":"Ada Example"}', '{"to":"Ada Example"}'],
      ['finance', '6', '{"customer":"Ada Example"}', null],
      ['finance', '7', null, null],
    ])
    expect(sent.filter(([area]) => area === 'sales').every(([, , input, output]) => input === null && output === null)).toBe(true)
    await w.t.store.inArea('finance', (tx) => setTraceContent(tx, null))
  })
})

describe('a trace that is too long', () => {
  test('is cut with a mark, and the run says how much is missing', async () => {
    await then(0, begins)
    for (let i = 1; i <= 7; i++) await then(SECOND, finished(`s/${i}`))
    await follower({ mostSpans: 5 }).sendAll()
    await then(SECOND, finished('s/8'))
    await then(SECOND, ends())
    await follower({ mostSpans: 5 }).sendAll()
    expect(spans().map((span) => [span.name, said_(span)['nexgile.trace.left_out'] ?? null])).toEqual([...Array.from({ length: 5 }, () => ['step s', null]), ['more is left out', '1'], ['run refund', '3']])
  })

  test('10,000 spans go out, and those after them do not', async () => {
    await then(0, begins)
    await w.sql`
      insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, previous_digest, digest)
      select 'finance', ${run.runId}, n, case when n % 2 = 0 then 'step.started:' else 'step.finished:' end || 's/' || n / 2 || ':0', now(), case when n % 2 = 0 then 'step.started' else 'step.finished' end, 1, 'system', ${run.releaseDigest},
        jsonb_build_object('step', 's/' || n / 2, 'kind', 'read', 'result', 'done'), repeat('a', 64), md5(n::text) || md5(n::text)
      from generate_series(2, 21001) n`
    await w.sql`update runs set event_count = 21001 where id = ${run.runId}`
    // PostgreSQL does this by itself within a minute, and until then it may take a slower way to each event
    await w.sql`analyze run_events, unsent_events`
    await then(SECOND, ends())
    await follower().sendAll()
    const all = spans()
    expect(all).toHaveLength(10_002)
    expect(all.at(-2)!.name).toBe('more is left out')
    expect(said_(all.at(-1)!)).toMatchObject({ 'nexgile.result': 'done', 'nexgile.trace.left_out': '500' })
    expect(Math.max(...receiver.got.map(({ body }) => (JSON.parse(body).resourceSpans[0].scopeSpans[0].spans as unknown[]).length))).toBeLessThanOrEqual(512)
  }, 60_000)
})

describe('a collector that does not take it', () => {
  test('away, or with a certificate that nobody signed: the spans come later, each once', async () => {
    const { ca, server } = await testCertificates()
    const strict = startReceiver(server)
    try {
      for (const event of [begins, started('read', 'agent'), called, finished('read'), ends()]) await then(SECOND, event)
      receiver.does.answer = 503
      expect(await codeOf(follower().sendAll())).toBe('http_503')
      const to = (tls: { ca?: string }) => follower({ target: { url: strict.url, headers: {}, tls } })
      expect(await codeOf(to({}).sendAll())).toBe('certificate')
      expect(said).toEqual([{ away: 'http_503' }, { away: 'certificate' }])
      expect(await codeOf(to({ ca }).sendAll())).toBe('sent')
      expect(spans(strict).map(({ name }) => name)).toEqual(['chat model-a', 'step read', 'run refund'])
    } finally {
      await strict.stop()
    }
  })

  test('that cannot read one span gets the others, and one that refuses some in a good answer is believed', async () => {
    await tenDays()
    const send = async (url: string, init: BunFetchRequestInit) => (new TextDecoder().decode(Bun.gunzipSync(init.body as Uint8Array<ArrayBuffer>)).includes('"approval"') ? new Response('bad', { status: 400 }) : fetch(url, init))
    await follower({ send }).sendAll()
    expect(spans().map(({ name }) => name)).not.toContain('approval')
    expect(spans()).toHaveLength(7)
    expect(said).toEqual([{ refused: 1 }])
    said.length = 0
    receiver.does.text = JSON.stringify({ partialSuccess: { rejectedSpans: '2', errorMessage: 'too old' } })
    await then(SECOND, finished('late'))
    await follower().sendAll()
    expect(said).toEqual([{ refused: 2 }])
    const before = receiver.got.length
    await follower().sendAll()
    expect(receiver.got).toHaveLength(before)
  })

  test('for more than a week: what is older is given up, and what is newer waits', async () => {
    await then(0, begins)
    await then(8 * DAY, ends())
    receiver.does.answer = 503
    expect(await codeOf(follower().sendAll())).toBe('http_503')
    expect(said).toEqual([{ away: 'http_503' }, { givenUp: 1 }])
    receiver.does.answer = 200
    await follower().sendAll()
    expect(spans().map((span) => [span.name, lengthMs(span)])).toEqual([['run refund', 8 * DAY]])
  })
})
