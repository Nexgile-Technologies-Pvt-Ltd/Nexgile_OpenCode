/** The numbers to a collector (CNS-5): each event counts once, how things stand is read when it is sent, and one of several programs sends. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Clock, RunEvent, RunScope } from '../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { addTrouble, listEventCounts, putReceivers } from '../../store/index.ts'
import { addTestRun } from '../../store/testing/index.ts'
import { eventCounter, Follower, LogSender, MetricsSender, NotSent, RANGES } from '../index.ts'
import { startReceiver, type TestReceiver } from '../testing/index.ts'

let w: RecordWorld
let receiver: TestReceiver
let run: RunScope
let since: Date
beforeAll(async () => {
  w = await recordWorld()
})
afterAll(() => w?.drop())
beforeEach(async () => {
  receiver = startReceiver()
  const put = (names: Array<'metrics'>) => w.t.store.asAdministrator((tx) => putReceivers(tx, names, w.clock.now()))
  await put([])
  since = (await put(['metrics'])).get('metrics')!.since
  await w.sql`delete from event_counts`
  await w.sql`update runs set state = 'done', ended_at = now() where ended_at is null`
  run = await w.newRun()
  said.length = 0
})
afterEach(() => receiver.stop())

const said: unknown[] = []
const saying = { onAway: ({ receiver: name, code }: { receiver: string; code: string }) => said.push({ away: name, code }), onBack: () => said.push('back'), onGivenUp: () => {}, onError: (err: unknown) => said.push(String(err)) }
const clock = () => w.clock as unknown as Clock
const counter = (program = 'one') => new Follower({ store: w.t.store, clock: clock(), program, receiver: eventCounter(w.t.store), ...saying })
const sender = (of: { isTaken: boolean } = { isTaken: true }, own: Clock = clock()) => new MetricsSender({ store: w.t.store, clock: own, target: { url: receiver.url, headers: {}, tls: {} }, version: '1.2.3', counter: of, since, ...saying })

type Point = Record<string, any>
/** The points of the last body, by the name of the number. */
function sent(): Record<string, Point[]> {
  const metrics = receiver.lines().at(-1)!.resourceMetrics[0].scopeMetrics[0].metrics as Point[]
  return Object.fromEntries(metrics.map((metric) => [metric.name, (metric.sum ?? metric.histogram ?? metric.gauge).dataPoints]))
}
const labelsOf = (point: Point): Record<string, string> => Object.fromEntries(point.attributes.map(({ key, value }: { key: string; value: { stringValue: string } }) => [key.replace('nexgile.', ''), value.stringValue]))
const values = (name: string) => (sent()[name] ?? []).map((point) => [labelsOf(point), point.asDouble ?? point.sum])

let count = 0
async function then(ms: number, event: RunEvent, scope = run): Promise<void> {
  w.clock.at += ms
  const step = event.type.startsWith('step.') ? `${event.type}:${(event as { step: string }).step}:0` : event.type === 'run.finished' ? 'run.finished:0' : `event ${++count}`
  await w.record.append({ scope, eventKey: step, actor: { kind: 'system' }, event })
}
const asked = (requestKey: string, id = 'book-refund'): RunEvent => ({ type: 'action.asked', v: 1, requestKey, step: 'book', tool: { kind: 'action', id }, agentId: null, forPerson: null, input: {}, undoes: null })
const problem = (code: string) => ({ code, message: 'x' })

async function aRun(): Promise<void> {
  await then(0, { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'p' }, input: null })
  await then(0, { type: 'step.started', v: 1, step: 'book', kind: 'agent' })
  await then(3000, { type: 'model.called', v: 1, step: 'book', role: 'reasoning', model: { connection: 'models', model: 'model-a', version: null }, usage: { input: 10, output: 5, cacheRead: 90, cacheWrite: 0, estimated: false }, costUsd: '0.25', failure: null })
  await then(0, asked('book/1'))
  await then(1000, { type: 'approval.asked', v: 1, approvalId: 'a', requestKey: 'book/1', title: 'x', digest: 'x', role: 'finance-lead', deadline: '2027-12-31T10:00:00.000Z', askedBy: 'x' })
  await then(3_600_000, { type: 'approval.decided', v: 1, approvalId: 'a', requestKey: 'book/1', result: 'given', people: ['p'], reason: null, askedBy: 'x', decisions: [], saw: 'x' })
  await then(1000, { type: 'action.done', v: 1, requestKey: 'book/1', receipt: 'R', output: null, allowedBy: [], saw: null })
  await then(0, asked('book/2'))
  await then(0, { type: 'action.refused', v: 1, requestKey: 'book/2', problem: problem('over_limit') })
  await then(0, asked('book/3'))
  await then(200, { type: 'action.unknown', v: 1, requestKey: 'book/3', attemptId: 'x', problem: problem('timeout') })
  await then(9000, { type: 'action.done', v: 1, requestKey: 'book/3', receipt: 'R', output: null, allowedBy: [], saw: 'x' })
  await then(0, { type: 'step.finished', v: 1, step: 'book', result: 'done', output: null, problem: null, observationIds: [] })
  await then(0, { type: 'run.finished', v: 1, result: 'done', output: null, problem: null, costUsd: '0.25' })
}

describe('what happened', () => {
  test('is counted by package, tool, model, result and code', async () => {
    await aRun()
    await counter().sendAll()
    await sender().sendOnce()
    const of = { area: 'finance', package: 'refunds' }
    const tool = { ...of, 'gen_ai.tool.name': 'book-refund', 'tool.kind': 'action' }
    const model = { ...of, 'gen_ai.provider.name': 'models', 'gen_ai.request.model': 'model-a' }
    expect(values('nexgile.runs.finished')).toEqual([[{ ...of, workflow: 'refund', result: 'done' }, 1]])
    expect(values('nexgile.steps.finished')).toEqual([[{ ...of, workflow: 'refund', 'step.kind': 'agent', result: 'done' }, 1]])
    // what became of an unknown one later is no other call
    expect(values('nexgile.tool.calls')).toEqual([[{ ...tool, result: 'done' }, 1], [{ ...tool, result: 'refused' }, 1], [{ ...tool, result: 'unknown' }, 1]])
    expect(values('nexgile.tool.refusals')).toEqual([[{ ...tool, code: 'over_limit' }, 1]])
    // an hour of it was the wait for a person
    expect(values('nexgile.tool.duration')).toEqual([[tool, 2.2]])
    expect(values('nexgile.approval.duration')).toEqual([[of, 3600]])
    expect(values('nexgile.approvals.ended')).toEqual([[{ ...of, result: 'given' }, 1]])
    expect(values('nexgile.model.tokens')).toEqual([[{ ...model, 'gen_ai.token.type': 'input' }, 100], [{ ...model, 'gen_ai.token.type': 'output' }, 5]])
    expect(values('nexgile.model.cost.usd')).toEqual([[{ ...model, workflow: 'refund' }, 0.25]])
    expect(sent()['nexgile.tool.duration']![0]).toMatchObject({ count: '2', explicitBounds: [...RANGES], bucketCounts: RANGES.map((end) => (end === 0.5 || end === 2.5 ? '1' : '0')).concat('0'), startTimeUnixNano: `${since.getTime()}000000`, timeUnixNano: `${w.clock.at}000000` })
    const metrics = receiver.lines()[0]!.resourceMetrics[0].scopeMetrics[0].metrics as Point[]
    expect(metrics.find(({ name }) => name === 'nexgile.tool.duration')).toMatchObject({ unit: 's', histogram: { aggregationTemporality: 2 } })
    expect(metrics.find(({ name }) => name === 'nexgile.runs.finished')).toMatchObject({ sum: { aggregationTemporality: 2, isMonotonic: true } })
    expect(receiver.got[0]!.path).toBe('/in/v1/metrics')
  })

  test('of a measured call says how long a person waited for the first word, by the ranges of the standard, and nothing of what nobody told', async () => {
    const usage = { input: 10, output: 50, cacheRead: 0, cacheWrite: 0, estimated: false }
    const measured = { beganAt: new Date(w.clock.at).toISOString(), ms: 2_000, sentMs: 4, firstPieceMs: 300, firstWordMs: 1_200, writingMs: 800, words: 40, thinking: 30, thinkingUsd: null, cached: null, savedUsd: null, stopped: 'stop', tries: [{ connection: 'models', model: 'model-a', failure: null }] }
    const called = (more: object): RunEvent => ({ type: 'model.called', v: 5, step: 'book', role: 'reasoning', model: { connection: 'models', model: 'model-a', version: null }, usage, costUsd: '0.25', failure: null, measured: { ...measured, ...more } })
    await then(0, { type: 'step.started', v: 1, step: 'book', kind: 'agent' })
    await then(2_000, called({}))
    // it only called a tool: a piece and no word
    await then(2_000, called({ beganAt: new Date(w.clock.at).toISOString(), firstWordMs: null, writingMs: null, words: 0, thinking: null }))
    await then(2_000, called({ beganAt: new Date(w.clock.at).toISOString(), firstPieceMs: 90_000, firstWordMs: 90_000, thinking: 0 }))
    await counter().sendAll()
    await sender().sendOnce()
    const model = { area: 'finance', package: 'refunds', 'gen_ai.provider.name': 'models', 'gen_ai.request.model': 'model-a' }
    const ends = [0.01, 0.02, 0.04, 0.08, 0.16, 0.32, 0.64, 1.28, 2.56, 5.12, 10.24, 20.48, 40.96, 81.92]
    const buckets = (...of: number[]) => [...ends, Infinity].map((end) => String(of.filter((one) => one === end).length))
    expect(values('nexgile.model.first_word.duration')).toEqual([[model, 91.2]])
    expect(sent()['nexgile.model.first_word.duration']![0]).toMatchObject({ count: '2', explicitBounds: ends, bucketCounts: buckets(1.28, Infinity) })
    expect(values('gen_ai.client.operation.time_to_first_chunk')).toEqual([[{ ...model, 'gen_ai.operation.name': 'chat' }, 90.6]])
    expect(sent()['gen_ai.client.operation.time_to_first_chunk']![0]).toMatchObject({ count: '3', explicitBounds: ends, bucketCounts: buckets(0.32, 0.32, Infinity) })
    expect(values('nexgile.model.thinking_tokens')).toEqual([[model, 30]])
    // the whole time of a call has the ranges that it had before
    expect(sent()['nexgile.model.duration']![0]).toMatchObject({ count: '3', explicitBounds: [...RANGES] })
    const metrics = receiver.lines()[0]!.resourceMetrics[0].scopeMetrics[0].metrics as Point[]
    for (const name of ['nexgile.model.first_word.duration', 'gen_ai.client.operation.time_to_first_chunk']) expect(metrics.find((one) => one.name === name)!.unit).toBe('s')
  })

  test('counts once, also after a stop in the middle, and goes on where it was', async () => {
    await aRun()
    await counter('one').sendAll()
    await counter('one').sendAll()
    run = await w.newRun()
    await aRun()
    // the transaction that counts fails: nothing is counted, and nothing is lost
    await w.sql`alter table event_counts add constraint no check (value < 0) not valid`
    await expect(counter('one').sendAll()).rejects.toThrow()
    await w.sql`alter table event_counts drop constraint no`
    await counter('one').sendAll()
    const [calls] = (await w.t.store.inArea('finance', (tx) => listEventCounts(tx))).filter(({ name }) => name === 'nexgile.tool.duration')
    expect(calls).toMatchObject({ value: 4.4, times: 4 })
    expect(calls!.buckets!.reduce((a, b) => a + b)).toBe(4)
  })

  test('of a test run is not counted', async () => {
    await w.sql`update runs set is_test = true where id = ${run.runId}`
    await aRun()
    await counter().sendAll()
    expect(await w.t.store.inArea('finance', (tx) => listEventCounts(tx))).toEqual([])
  })
})

test('programs in sealed boxes are counted by their language, how they ended, and how long they took', async () => {
  const limits = { seconds: 60, memory: 1, processes: 1, disk: 1, output: 1, files: 1 }
  const program = async (requestKey: string, language: 'python' | 'javascript', ended: Partial<Extract<RunEvent, { type: 'code.ended'; v: 1 }>>) => {
    await then(0, { type: 'code.asked', v: 1, step: 'add-up', requestKey, language, writtenBy: 'agent', program: 'print("Ada Example")', files: [], sites: [] })
    await then(5000, { type: 'code.ended', v: 1, step: 'add-up', requestKey, result: 'done', limit: null, refusal: null, way: 'gvisor', limits, times: { waitedMs: 1000, startMs: 250, tookMs: 2000 }, exit: 0, output: 'Ada Example', errors: '', files: [], ...ended })
  }
  await program('one', 'python', {})
  await program('two', 'python', { result: 'broke_off', limit: 'time', exit: null, times: { waitedMs: 0, startMs: 250, tookMs: 60_000 } })
  await program('three', 'javascript', { result: 'refused', refusal: 'not_allowed', way: null, limits: null, times: null, exit: null })
  await counter().sendAll()
  await sender().sendOnce()
  const [python, javascript] = ['python', 'javascript'].map((language) => ({ area: 'finance', package: 'refunds', 'code.language': language }))
  expect(values('nexgile.code.calls')).toEqual(expect.arrayContaining([[{ ...python, result: 'done' }, 1], [{ ...python, result: 'broke_off', 'error.type': 'time' }, 1], [{ ...javascript, result: 'refused', 'error.type': 'not_allowed' }, 1]]))
  expect(values('nexgile.code.duration')).toEqual([[python, 62]])
  expect(values('nexgile.code.start.duration')).toEqual([[python, 1.5]])
  expect(JSON.stringify(receiver.got)).not.toContain('Ada')
})

describe('how things stand', () => {
  test('is read when it is sent: open runs, what waits and for how long, unknown results, troubles, late schedules and the watch', async () => {
    const now = w.clock.now()
    const before = (seconds: number) => new Date(now.getTime() - seconds * 1000)
    await w.sql`update runs set state = 'waiting' where id = ${run.runId}`
    await w.sql`insert into approvals (area_id, id, run_id, request_key, digest, request, role, title, effect, rule, created_at, ends_at, next_at) values ('finance', 'a', ${run.runId}, 'k', 'd', '{}', 'finance-lead', 'x', 'final', 'r', ${before(500)}, ${now}, ${now})`
    await w.sql`insert into action_attempts (area_id, id, run_id, case_id, release_digest, request_key, action, key, key_fields, input, input_canonical, input_digest, state, claimed_at) select 'finance', 'u', ${run.runId}, ${run.caseId}, 'x', 'k', 'book-refund', 'k', '[]', '{}', '{}', 'x', 'claimed', ${before(900)}`
    await w.sql`update action_attempts set state = 'sent', sent_at = ${before(900)}, sends = 1 where id = 'u'`
    await w.sql`update action_attempts set state = 'unknown' where id = 'u'`
    await w.sql`insert into triggers (area_id, id, package, workflow, kind, next_at, created_at) values ('finance', 't', 'refunds', 'refund', 'schedule', ${before(1200)}, ${now}), ('sales', 'later', 'refunds', 'refund', 'schedule', ${before(-60)}, ${now})`
    await w.sql`insert into triggers (area_id, id, package, workflow, kind, next_at, paused_at, created_at) values ('sales', 'paused', 'refunds', 'refund', 'schedule', ${before(9999)}, ${now}, ${now})`
    const [{ id: releaseId }] = await w.sql`select id from releases where area_id = 'finance'`
    await w.sql`insert into active_releases (area_id, package, release_id, activated_by, activated_at, reason) values ('finance', 'refunds', ${releaseId}, 'p', ${now}, 'x')`
    await w.sql`insert into connections (area_id, name, kind, changed_by, changed_at) values ('finance', 'service-desk', 'mcp', 'x', ${now}), ('finance', 'gone', 'mcp', 'x', ${now}), ('finance', 'ledgerly', 'http', 'x', ${now})`
    await w.sql`insert into tool_looks (area_id, connection, started_at) values ('finance', 'service-desk', ${before(7200)}), ('finance', 'gone', ${before(5)}), ('sales', 'service-desk', ${before(5)})`
    await w.t.store.inArea('finance', (tx) => addTrouble(tx, { code: 'model.gone', about: { model: 'm' }, message: 'x', at: now }))

    await sender().sendOnce()
    const only = (name: string, area = 'finance') => values(name).filter(([labels]) => (labels as { area?: string }).area === area).map(([, value]) => value)
    expect(values('nexgile.runs.open')).toContainEqual([{ area: 'finance', state: 'waiting' }, 1])
    expect(values('nexgile.runs.open')).toContainEqual([{ area: 'finance', state: 'running' }, 0])
    expect([only('nexgile.approvals.waiting'), only('nexgile.approvals.oldest_age')]).toEqual([[1], [500]])
    expect([only('nexgile.actions.unknown'), only('nexgile.actions.unknown_oldest_age')]).toEqual([[1], [900]])
    expect([only('nexgile.questions.waiting'), only('nexgile.questions.oldest_age')]).toEqual([[0], [0]])
    expect([only('nexgile.schedules.late'), only('nexgile.schedules.late', 'sales')]).toEqual([[1200], [0]])
    // a connection that no active package needs is not watched
    expect([only('nexgile.watch.last_look_age'), only('nexgile.watch.last_look_age', 'sales')]).toEqual([[7200], []])
    expect(values('nexgile.troubles.open')).toEqual([[{ area: 'finance', code: 'model.gone' }, 1]])

    // of two systems the one that waits longest counts, and without any look the time since the package is active
    await w.sql`insert into connections (area_id, name, kind, changed_by, changed_at) values ('finance', 'letters', 'a2a', 'x', ${now})`
    await w.sql`update releases set needs_connections = '{service-desk, ledgerly, letters}' where area_id = 'finance'`
    await w.sql`update active_releases set activated_at = ${before(9000)} where area_id = 'finance'`
    await sender().sendOnce()
    expect(only('nexgile.watch.last_look_age')).toEqual([9000])
    expect(values('nexgile.telemetry.waiting')).toEqual([[{ receiver: 'metrics' }, 0]])
  })

  test('says how long events wait for a receiver', async () => {
    await then(0, { type: 'step.started', v: 1, step: 'x', kind: 'read' })
    w.clock.at += 60_000
    await sender().sendOnce()
    expect([values('nexgile.telemetry.waiting'), values('nexgile.telemetry.oldest_age')]).toEqual([[[{ receiver: 'metrics' }, 1]], [[{ receiver: 'metrics' }, 60]]])
  })
})

describe('the sender', () => {
  test('sends once a minute while its program counts, soon after another one ends, and says once that the collector is away and once that it is back', async () => {
    // At each wait: the seconds so far, and how many the collector got
    const waits: Array<[number, number]> = []
    const over = Promise.withResolvers<void>()
    const of = { isTaken: false }
    const start = w.clock.at
    const seconds = () => (w.clock.at - start) / 1000
    const own: Clock = {
      now: () => w.clock.now(),
      async waitUntil(time, signal) {
        signal?.throwIfAborted()
        waits.push([seconds(), receiver.got.length])
        w.clock.at = time.getTime()
        if (seconds() === 2) of.isTaken = true
        receiver.does.answer = seconds() > 100 && seconds() < 300 ? 503 : 200
        if (waits.length === 8) over.resolve()
        await Bun.sleep(0)
      },
    }
    const s = sender(of, own)
    s.start()
    await over.promise
    await s.stop()
    expect(waits.slice(0, 8)).toEqual([[0, 0], [1, 0], [2, 1], [62, 2], [122, 2], [182, 2], [242, 2], [302, 3]])
    expect(said).toEqual([{ away: 'metrics', code: 'http_503' }, 'back'])
  })
})

describe('the log', () => {
  const logs = () => receiver.lines().flatMap((body) => (body.resourceLogs[0].scopeLogs[0].logRecords as Point[]).map((record) => record.body.stringValue as string))
  const logSender = () => new LogSender({ target: { url: receiver.url, headers: {}, tls: {} }, service: { version: '1', instance: 'one' }, clock: clock() })
  test('goes out with its level and its fields', async () => {
    const s = logSender()
    s.add({ at: w.clock.now(), level: 'warn', event: 'receiver_away', fields: { receiver: 'record', times: 3, isLast: true, nothing: null } })
    await s.sendAll()
    expect(receiver.got[0]!.path).toBe('/in/v1/logs')
    expect(receiver.lines()[0]!.resourceLogs[0].scopeLogs[0].logRecords).toEqual([
      { timeUnixNano: `${w.clock.at}000000`, severityNumber: 13, severityText: 'warn', body: { stringValue: 'receiver_away' }, attributes: [{ key: 'receiver', value: { stringValue: 'record' } }, { key: 'times', value: { intValue: '3' } }, { key: 'isLast', value: { boolValue: true } }] },
    ])
  })

  test('waits in memory while the collector is away, and says how many lines were given up', async () => {
    const s = logSender()
    const add = (from: number, to: number) => { for (let i = from; i < to; i++) s.add({ at: w.clock.now(), level: 'info', event: `line ${i}`, fields: {} }) }
    receiver.does.answer = 503
    add(0, 5200)
    await expect(s.sendAll()).rejects.toBeInstanceOf(NotSent)
    receiver.does.answer = 200
    await s.sendAll()
    expect(logs()).toEqual(['log_lines_given_up', ...Array.from({ length: 5000 }, (_, i) => `line ${i + 200}`)])
    // the last lines go out at the end
    s.add({ at: w.clock.now(), level: 'info', event: 'stopped', fields: {} })
    await s.stop()
    expect(logs().at(-1)).toBe('stopped')
  })
})

test('questions over several sources are counted by how they ended, with their time and the reason of a refusal (#2471)', async () => {
  const question = async (requestKey: string, code: string | null, ms: number) => {
    await then(0, { type: 'database.put_together', v: 1, requestKey, things: [], sources: [{ id: 'p0', connection: 'erp', title: 'Invoices of Ada', tables: ['invoice'], rows: 3, bytes: 40, readBytes: null, times: 1, keys: null, ms: 5 }], rows: code === null ? 1 : null, ms, together: code === null ? { ms: 3, memoryBytes: 1 } : null, code })
  }
  await question('one', null, 1500)
  await question('two', null, 500)
  await question('three', 'too_expensive', 20)
  await question('four', 'too_expensive', 20)
  await question('five', 'not_reachable', 900)
  await counter().sendAll()
  await sender().sendOnce()
  const ours = { area: 'finance', package: 'refunds' }
  expect(values('nexgile.across.questions')).toEqual(expect.arrayContaining([[{ ...ours, result: 'done' }, 2], [{ ...ours, result: 'no_answer' }, 3]]))
  expect(values('nexgile.across.duration')).toEqual([[ours, 2]])
  expect(values('nexgile.across.refusals')).toEqual(expect.arrayContaining([[{ ...ours, code: 'too_expensive' }, 2], [{ ...ours, code: 'not_reachable' }, 1]]))
  expect(JSON.stringify(receiver.got)).not.toMatch(/Ada|erp/)
})
