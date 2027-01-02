/** Where the time of a run went (SEE-1): every moment belongs to one part, so the parts are always the whole. */
import { describe, expect, test } from 'bun:test'
import type { TimedEvent, TimedRun, TimesOfRecord } from '../../store/run-times.ts'
import { PARTS_OF_TIME, shortened, type TimesOfRun, timesOfRun, withoutPlaces } from '../times.ts'

const ZERO = Date.parse('2027-01-04T09:00:00.000Z')
const at = (ms: number) => new Date(ZERO + ms)
const run = (more: Partial<Record<'created' | 'started' | 'ended', number | null>> & { id?: string; parentId?: string } = {}): TimedRun => {
  const { id = 'run-1', parentId = null, created = 0, started = 100, ended = null } = more
  return { id, parentId, package: 'refunds', workflow: 'refund', createdAt: at(created!), startedAt: started === null ? null : at(started), endedAt: ended === null ? null : at(ended) }
}
/** Events in their order, each with the moment at which it was written. */
const events = (...all: Array<[ms: number, type: string, details: Record<string, unknown> | null, more?: { key?: string; runId?: string }]>): TimedEvent[] =>
  all.map(([ms, type, details, { key = '', runId = 'run-1' } = {}], index) => ({ runId, number: index + 1, key, at: at(ms), type, details }))
const times = (record: Partial<TimesOfRecord>, now = 60_000): TimesOfRun => timesOfRun({ runs: [run()], events: [], isCut: false, shownMs: null, ...record }, at(now))

/** A call of a model that began at `from` and took `ms`. */
const measured = (from: number, ms: number, more: object = {}) => ({ beganAt: at(from).toISOString(), ms, sentMs: 10, firstPieceMs: 200, firstWordMs: 300, writingMs: 500, words: 40, thinking: 412, thinkingUsd: '0.0041', cached: 900, stopped: 'end_turn', tries: [{ connection: 'c', model: 'm', failure: null }], ...more })
const called = (step: string, of: object | null, more: object = {}) => ({
  step, role: 'reasoning', model: { connection: 'c', model: 'm', version: null }, usage: { input: 100, output: 500, cacheRead: 900, cacheWrite: 0, estimated: false }, costUsd: '0.0123', failure: null, ...(of && { measured: of }), ...more,
})
const asked = (requestKey: string, id: string, step = requestKey.split('/')[0]) => ({ requestKey, step, tool: { kind: 'read', id } })
const parts = ({ parts: all }: TimesOfRun) => Object.fromEntries(Object.entries(all).filter(([, ms]) => ms > 0))
const sum = ({ parts: all }: TimesOfRun) => Object.values(all).reduce((a, b) => a + b, 0)
const rows = ({ rows: all }: TimesOfRun) => all.map(({ part, step, name, spans }) => [part, step, name, ...spans.map((span) => span.join('-'))])

describe('the parts of the time', () => {
  // the run of the picture: a letter is read, an order is looked up, a rule decides, a person says yes, and the letter back is written
  const story = events(
    [100, 'step.started', { step: 'read-letter', kind: 'agent' }],
    [3_600, 'model.called', called('read-letter', measured(100, 3_500))],
    [3_600, 'action.asked', asked('read-letter/look/1', 'get-order', 'read-letter')],
    [4_400, 'action.done', { requestKey: 'read-letter/look/1' }],
    [4_400, 'step.started', { step: 'decide', kind: 'rule' }],
    [4_410, 'rule.decided', { step: 'decide', rule: 'refund-allowed' }],
    [4_420, 'step.finished', { step: 'decide' }],
    [4_420, 'action.asked', { ...asked('pay', 'pay-back'), tool: { kind: 'action', id: 'pay-back' } }],
    [4_500, 'approval.asked', { approvalId: 'a-1', requestKey: 'pay', role: 'role:finance-head' }],
    [9_900, 'approval.decided', { approvalId: 'a-1', requestKey: 'pay', result: 'given' }],
    [10_400, 'action.done', { requestKey: 'pay' }],
    [14_200, 'model.called', called('write-letter', measured(10_400, 3_800))],
  )

  test('are the whole time, and each moment belongs to one of them', () => {
    const found = times({ runs: [run({ ended: 14_200 })], events: story })
    expect(found).toMatchObject({ ms: 14_200, isOver: true, isCut: false, firstWord: { ms: 410, of: 'model' }, models: { calls: 2, notMeasured: 0 } })
    expect(parts(found)).toEqual({ model: 7_300, tool: 800 + 80 + 500, person: 5_400, queue: 100, rule: 20 })
    expect(sum(found)).toBe(14_200)
    expect(rows(found)).toEqual([
      ['queue', '', null, '0-100'], ['model', 'read-letter', null, '100-3600'], ['tool', 'read-letter', 'get-order', '3600-4400'], ['rule', 'decide', 'refund-allowed', '4400-4420'],
      ['tool', 'pay', 'pay-back', '4420-4500', '9900-10400'], ['person', 'pay', 'role:finance-head', '4500-9900'], ['model', 'write-letter', null, '10400-14200'],
    ])
    expect(found.rows.map(({ firstWords }) => firstWords).filter((words) => words.length > 0)).toEqual([[410], [10_710]])
  })

  test('what waits for the morning is no time of the tool, until it goes out or the rule changes', () => {
    const story = (until: number, done: number) => times({
      runs: [run({ started: 0, ended: done + 200 })],
      events: events(
        [100, 'action.asked', { ...asked('text', 'send-text'), tool: { kind: 'action', id: 'send-text' } }], [300, 'action.put_off', { requestKey: 'text', until: at(until).toISOString(), because: 'late', clock: 'Asia/Tokyo', clocks: ['Asia/Tokyo'] }],
        [done, 'action.done', { requestKey: 'text' }],
      ),
    }, 60_000)
    // it goes out at its time, and the tool takes half a second
    expect(rows(story(40_000, 40_500)).filter(([part]) => part !== 'other')).toEqual([['tool', 'text', 'send-text', '100-300', '40000-40500'], ['wait', 'text', null, '300-40000']])
    // somebody has let it out of the rule before
    expect(rows(story(40_000, 5_000)).filter(([part]) => part !== 'other')).toEqual([['tool', 'text', 'send-text', '100-300'], ['wait', 'text', null, '300-5000']])
  })

  test('two things at once count once: a model before a tool, a tool before a person, and all of it stays in its lines', () => {
    const found = times({
      runs: [run({ started: 0, ended: 10_000 })],
      events: events(
        [0, 'action.asked', asked('list/1/look', 'get-order', 'list/1')], [0, 'question.asked', { questionId: 'q', step: 'ask', role: 'clerk' }],
        [4_000, 'model.called', called('list/2', measured(1_000, 3_000))], [5_000, 'model.called', called('list/3', measured(2_000, 3_000))],
        [6_000, 'action.done', { requestKey: 'list/1/look' }], [8_000, 'question.answered', { questionId: 'q' }],
      ),
    })
    expect(parts(found)).toEqual({ model: 4_000, tool: 2_000, person: 2_000, rest: 2_000 })
    // the items of a list are one line, and what touches each other is one span
    expect(rows(found)).toEqual([['tool', 'list', 'get-order', '0-6000'], ['person', 'ask', 'clerk', '0-8000'], ['model', 'list', null, '1000-5000']])
    expect(found.rows[2]!.ms).toBe(4_000)
  })

  test('are the whole for any mixture of events, also when they come in a strange order or are missing', () => {
    let seed = 7
    const next = (most: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % most
    for (let round = 0; round < 300; round++) {
      const ended = 1 + next(5_000)
      const all = Array.from({ length: next(40) }, (): Parameters<typeof events>[number] => {
        const [when, id] = [next(6_000), String(next(4))]
        return ([
          [when, 'step.started', { step: id, kind: ['wait', 'rule', 'agent'][next(3)] }], [when, 'step.finished', { step: id }], [when, 'model.called', called(id, next(4) === 0 ? null : measured(next(6_000) - 500, next(3_000)), { failure: next(3) === 0 ? 'rate_limited' : null })],
          [when, 'action.asked', asked(id, 'x')], [when, 'action.done', { requestKey: id }], [when, 'approval.asked', { approvalId: id, requestKey: id, role: 'r' }], [when, 'approval.decided', { approvalId: id, requestKey: id }],
          [when, 'code.asked', { requestKey: id, step: id }], [when, 'code.ended', { requestKey: id, step: id, times: { waitedMs: next(9_000), startMs: 1, tookMs: 1 } }], [when, 'computer.acted', { step: id, ms: next(9_000) }],
          [when, 'run.stopped', { stopId: id, form: 'pause' }], [when, 'run.continued', { stopId: id }], [when, 'something.new', { anything: true }], [when, 'action.done', null, { key: `${id}/done/x` }],
        ] as Array<Parameters<typeof events>[number]>)[next(14)]!
      })
      const found = times({ runs: [run({ started: next(2) === 0 ? null : next(ended), ended: next(5) === 0 ? null : ended })], events: events(...all) }, 5_500)
      expect(Math.abs(sum(found) - found.ms)).toBeLessThan(1)
      for (const part of PARTS_OF_TIME) expect(found.parts[part]).toBeGreaterThanOrEqual(0)
      for (const { spans } of found.rows) for (const [from, to] of spans) expect([from >= 0, to <= found.ms, from < to]).toEqual([true, true, true])
    }
  })

  test('a run that goes on is told until now, with what is still open', () => {
    const found = times({ events: events([100, 'action.asked', asked('pay', 'pay-back')], [300, 'approval.asked', { approvalId: 'a', requestKey: 'pay', role: 'lead' }]) }, 5_300)
    expect(found).toMatchObject({ ms: 5_300, isOver: false, firstWord: null })
    expect(parts(found)).toEqual({ tool: 200, person: 5_000, queue: 100 })
    // nobody has begun with it
    expect(parts(times({ runs: [run({ started: null })] }, 700))).toEqual({ queue: 700 })
    // and one that was ended in the queue
    expect(parts(times({ runs: [run({ started: null, ended: 300 })] }))).toEqual({ queue: 300 })
  })

  test('a step that waits, and a run that a person held, waited', () => {
    const found = times({
      runs: [run({ started: 0, ended: 10_000 })],
      events: events([1_000, 'step.started', { step: 'later', kind: 'wait' }], [4_000, 'step.finished', { step: 'later' }], [5_000, 'run.stopped', { stopId: 's', form: 'pause' }], [7_000, 'run.continued', { stopId: 's' }], [9_000, 'run.stopped', { stopId: 't', form: 'end' }]),
    })
    expect(parts(found)).toEqual({ wait: 5_000, rest: 5_000 })
  })

  test('a program waits for a free box in the queue, and what a computer does is a tool until a person takes it', () => {
    const found = times({
      runs: [run({ started: 0, ended: 10_000 })],
      events: events(
        [0, 'code.asked', { requestKey: 'sum', step: 'sum' }], [3_000, 'code.ended', { requestKey: 'sum', step: 'sum', times: { waitedMs: 1_000, startMs: 500, tookMs: 1_500 } }],
        [5_000, 'computer.acted', { step: 'fill', number: 1, ms: 1_500 }], [5_000, 'computer.taken', { step: 'fill', person: 'person-2', for: 'sign_in' }], [9_000, 'computer.given_back', { step: 'fill', person: 'person-2' }],
      ),
    })
    expect(parts(found)).toEqual({ tool: 2_000 + 1_500, person: 4_000, queue: 1_000, rest: 1_500 })
    expect(rows(found)).toEqual([['queue', 'sum', '@code', '0-1000'], ['tool', 'sum', '@code', '1000-3000'], ['tool', 'fill', '@computer', '3500-5000'], ['person', 'fill', 'person:person-2', '5000-9000']])
  })

  test('the runs that a run has started lie on its line of time', () => {
    const found = times({
      runs: [run({ started: 0, ended: 10_000 }), run({ id: 'inner', parentId: 'run-1', created: 1_000, started: 1_200, ended: 9_000 })],
      events: [...events([1_000, 'step.started', { step: 'other', kind: 'workflow' }], [9_000, 'step.finished', { step: 'other' }]), ...events([6_200, 'model.called', called('assess', measured(1_200, 5_000)), { runId: 'inner' }])],
    })
    expect(parts(found)).toEqual({ model: 5_000, queue: 200, rest: 4_800 })
    expect(found.rows.map(({ runId, part }) => [runId, part])).toEqual([['inner', 'queue'], ['inner', 'model']])
    expect(found.firstWord).toEqual({ ms: 1_510, of: 'model' })
  })
})

describe('the calls of the models', () => {
  test('say what was measured, and null where nobody said anything', () => {
    const [call] = times({ events: events([3_600, 'model.called', called('read/2', measured(100, 3_500))], [3_600, 'model.thought', { step: 'read/2' }]) }).calls
    expect(call).toEqual({
      runId: 'run-1', number: 1, step: 'read/2', role: 'reasoning', model: { connection: 'c', model: 'm' }, failure: null, isMeasured: true, fromMs: 100, ms: 3_500, firstWordMs: 300, wordsInSecond: 80,
      tokens: { input: 1_000, cached: 900, output: 500, thinking: 412, estimated: false }, thinkingUsd: '0.0041', costUsd: '0.0123', stopped: 'end_turn', tries: [{ connection: 'c', model: 'm', failure: null }], passedOver: [], thought: 2,
    })
    const nothing = measured(100, 50, { sentMs: null, firstPieceMs: null, firstWordMs: null, writingMs: null, words: 0, thinking: null, thinkingUsd: null, cached: null, stopped: null, tries: [] })
    const found = times({ events: events([200, 'model.called', called('read', nothing, { usage: null, costUsd: null, model: null, failure: 'no_model' })]) })
    expect(found.calls[0]).toMatchObject({ isMeasured: true, model: null, failure: 'no_model', firstWordMs: null, wordsInSecond: null, tokens: null, thinkingUsd: null, costUsd: null, stopped: null, tries: [], thought: null })
    expect(found.firstWord).toBeNull()
  })

  test('from before they were measured are counted and have no time', () => {
    const passedOver = [{ connection: 'house', model: 'a', reason: 'limit', since: null }]
    const found = times({ runs: [run({ ended: 5_000 })], events: events([2_000, 'model.called', called('read', null, { passedOver })], [4_000, 'model.called', called('read', measured(3_000, 1_000))]) })
    expect(found.models).toEqual({ calls: 2, notMeasured: 1 })
    expect(found.calls[0]).toMatchObject({ isMeasured: false, fromMs: 2_000, ms: null, firstWordMs: null, tokens: { input: 1_000, cached: null, output: 500, thinking: null }, passedOver: [{ connection: 'house', model: 'a', reason: 'limit' }] })
    expect(parts(found)).toEqual({ model: 1_000, queue: 100, rest: 3_900 })
  })

  test('the pause after a call that failed is time of the model, until the next one of the same step', () => {
    const failed = { failure: 'rate_limited' }
    const found = times({
      runs: [run({ started: 0, ended: 9_000 })],
      events: events([1_000, 'model.called', called('read', measured(0, 1_000, { firstWordMs: null }), failed)], [6_000, 'model.called', called('read', measured(4_000, 2_000))], [8_000, 'model.called', called('write', measured(7_000, 1_000))]),
    })
    expect(parts(found)).toEqual({ model: 7_000, rest: 2_000 })
    expect(rows(found)).toEqual([['model', 'read', null, '0-6000'], ['model', 'write', null, '7000-8000']])
  })

  test('a clock that was set does not move a call out of its run', () => {
    // it began an hour "later" than it ended, and long before the run began
    for (const from of [3_600_000, -3_600_000]) {
      const found = times({ runs: [run({ started: 0, ended: 5_000 })], events: events([4_000, 'model.called', called('read', measured(from, 1_000))]) })
      expect([parts(found), found.calls[0]!.fromMs, found.firstWord]).toEqual([{ model: 1_000, rest: 4_000 }, 3_000, { ms: 3_310, of: 'model' }])
    }
  })
})

test('the first word of an answer in a chat is the one that the person saw', () => {
  const [call] = events([3_600, 'model.called', called('answer', measured(100, 3_500))])
  expect(times({ events: [call!], shownMs: 1_234.56 }).firstWord).toEqual({ ms: 1_234.6, of: 'shown' })
  expect(times({ events: [], shownMs: 900 }).firstWord).toEqual({ ms: 900, of: 'shown' })
})

test('a record that is too long is told until its last event', () => {
  const found = times({ runs: [run({ started: 0, ended: 50_000 })], isCut: true, events: events([1_000, 'model.called', called('read', measured(0, 1_000))], [2_000, 'action.asked', asked('pay', 'pay-back')], [3_000, 'action.done', { requestKey: 'pay' }]) })
  expect(found).toMatchObject({ ms: 3_000, isOver: true, isCut: true })
  expect(parts(found)).toEqual({ model: 1_000, tool: 1_000, rest: 1_000 })
})

test('an event whose details lie in the object store still ends what it ends', () => {
  const found = times({
    runs: [run({ started: 0, ended: 10_000 })],
    events: events(
      [0, 'action.asked', asked('pay/2', 'get-order', 'pay/2')], [1_000, 'action.done', null, { key: 'pay/2/done/attempt-1' }],
      [2_000, 'step.started', { step: 'check/2', kind: 'rule' }], [3_000, 'step.finished', null, { key: 'step.finished:check/2:0' }],
      [4_000, 'question.asked', { questionId: 'q-1', step: 'ask', role: 'clerk' }], [6_000, 'question.answered', null, { key: 'question.answered:q-1' }],
      [7_000, 'approval.asked', { approvalId: 'a-1', requestKey: 'x', role: 'lead' }], [8_000, 'approval.decided', null, { key: 'approval.decided:a-1:given' }],
    ),
  })
  expect(parts(found)).toEqual({ tool: 1_000, person: 3_000, rule: 1_000, rest: 5_000 })
})

test('a step has one name, however often it was done', () => {
  expect(['pay', 'pay/2', 'assess/2/attempt-2/payments/3', 'check/back-1', 'book@approval-1', 'attempt-2/3', ''].map(withoutPlaces)).toEqual(['pay', 'pay', 'assess/payments', 'check', 'book', 'attempt-2', ''])
})

describe('what of it goes to a page', () => {
  const long = (count: number, step: (n: number) => string, gap = 100) =>
    times({ runs: [run({ started: 0, ended: count * gap })], events: events(...Array.from({ length: count }, (_, n) => [(n + 1) * gap - 40, 'model.called', called(step(n), measured(n * gap, gap - 40, { sentMs: 0, firstWordMs: 10 }))] as [number, string, Record<string, unknown>])) })

  test('is all of a usual run', () => {
    const found = long(20, (n) => `step-${n}`)
    expect(shortened(found)).toEqual({ ...found, moreRows: 0, moreCalls: 0 })
  })

  test('is of many lines the longest ones, in their order, and of many calls the first', () => {
    const found = long(30, (n) => `step-${n}`)
    found.rows[7]!.ms = 500
    found.rows[3]!.ms = 400
    const short = shortened(found, { rows: 2, calls: 5 })
    expect(short.rows.map(({ step }) => step)).toEqual(['step-3', 'step-7'])
    expect([short.moreRows, short.calls.map(({ number }) => number), short.moreCalls]).toEqual([28, [1, 2, 3, 4, 5], 25])
    // the sums are those of the whole run
    expect([short.parts, short.models, short.ms]).toEqual([found.parts, found.models, found.ms])
  })

  test('has no more signs than somebody can see, and each line still begins and ends where it did', () => {
    const found = long(3000, () => 'loop')
    const { rows: [line] } = shortened(found, { spans: 500 })
    expect(line!.spans.length + line!.firstWords.length).toBeLessThanOrEqual(500)
    expect([line!.spans[0]![0], line!.spans.at(-1)![1], line!.ms]).toEqual([0, 299_960, 180_000])
    // as many lines as signs: it comes to an end all the same
    expect(shortened(long(100, (n) => `step-${n}`), { spans: 1 }).rows).toHaveLength(100)
  })
})
