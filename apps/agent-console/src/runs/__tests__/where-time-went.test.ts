/** What the page says about the time of a run (SEE-1): the numbers at the top, the lines of the picture, and the calls of the models. */
import { describe, expect, test } from 'bun:test'
import type { Language } from '../../i18n/index.ts'
import { textsOf } from '../../i18n/all.ts'
import type { RunNames } from '../types.ts'
import { type CallOfModel, linesOfTime, marksOf, NamesAt, numbersAtTop, otherTries, pauseAfter, type RowOfTime, stoppedText, type TimesOfRun, whyText } from '../where-time-went.ts'
import { NAMES, started, views, wordsFor } from './made-up.ts'

const PARTS: TimesOfRun['parts'] = { model: 7400, tool: 1290, person: 5400, queue: 100, wait: 0, rule: 10, rest: 0 }
const TIMES = { ms: 14_200, isOver: true, isCut: false, parts: PARTS, firstWord: { ms: 900, of: 'model' }, models: { calls: 2, notMeasured: 0 }, rows: [], moreRows: 0, calls: [], moreCalls: 0, inner: [] } satisfies TimesOfRun
const top = (more: Partial<TimesOfRun>, language: Language = 'en') => numbersAtTop(textsOf(language), { ...TIMES, ...more }).map(({ value, name }) => `${name}: ${value.replace(/\s/g, ' ')}`)

describe('the numbers at the top', () => {
  test('are the first word, the whole time and its parts', () => {
    expect(top({})).toEqual(['until the first word: 900 ms', 'altogether: 14.2 s', 'model: 7.4 s', 'tools: 1.3 s', 'a person was asked: 5.4 s', 'waited in the queue: 100 ms'])
    expect(top({}, 'de').slice(0, 2)).toEqual(['bis zum ersten Wort: 900 ms', 'insgesamt: 14,2 s'])
  })

  test('say whether the person saw the first word, and that there was none', () => {
    expect(top({ firstWord: { ms: 900, of: 'shown' } })[0]).toBe('until the person saw the first word: 900 ms')
    expect(top({ firstWord: null })[0]).toBe('no word was written: –')
  })

  test('are never 0 for what nobody has measured', () => {
    const before = { firstWord: null, models: { calls: 2, notMeasured: 2 }, parts: { ...PARTS, model: 0, rest: 7400 } }
    expect(top(before)).toEqual(['until the first word: not measured', 'altogether: 14.2 s', 'model: not measured', 'tools: 1.3 s', 'a person was asked: 5.4 s', 'waited in the queue: 100 ms', 'the program itself: 7.4 s'])
    // one of two was measured: its time counts
    expect(top({ ...before, models: { calls: 2, notMeasured: 1 }, parts: { ...PARTS, model: 3000 } })[2]).toBe('model: 3 s')
    // nobody has asked a model
    expect(top({ firstWord: null, models: { calls: 0, notMeasured: 0 }, parts: { ...PARTS, model: 0 } }).slice(0, 3)).toEqual(['no word was written: –', 'altogether: 14.2 s', 'model: 0 s'])
  })

  test('have a wait and the program itself only when they are more than a hundredth, and a run that began just now has no more of them', () => {
    expect(top({ parts: { ...PARTS, wait: 142, rest: 132 } }).slice(6)).toEqual(['waited for a time or an event: 142 ms', 'the program itself: 142 ms'])
    expect(top({ parts: { ...PARTS, wait: 141, rest: 131 } })).toHaveLength(6)
    expect(top({ ms: 0, isOver: false, firstWord: null, models: { calls: 0, notMeasured: 0 }, parts: { model: 0, tool: 0, person: 0, queue: 0, wait: 0, rule: 0, rest: 0 } })).toEqual(['no word was written: –', 'so far: 0 s', 'model: 0 s', 'tools: 0 s', 'a person was asked: 0 s', 'waited in the queue: 0 s'])
  })
})

const RUN = { id: 'run-1', package: 'refund', workflow: 'refund' }
const names: RunNames = { ...NAMES, others: { 'credit-check': { workflows: { check: 'Check the credit' }, agents: {} } } as unknown as RunNames['others'] }
const words = (language: Language = 'en') => wordsFor(language, views([started]), names)
const INNER = [{ id: 'run-2', package: 'refund', workflow: 'refund' }, { id: 'run-3', package: 'credit-check', workflow: 'check' }, { id: 'run-4', package: 'elsewhere', workflow: 'nobody-knows' }]
const row = (more: Partial<RowOfTime>): RowOfTime => ({ part: 'model', run: 'run-1', step: 'read-letter', name: null, spans: [[100, 4500]], firstWords: [], ms: 4400, ...more })
const lines = (rows: RowOfTime[], language: Language = 'en') => linesOfTime(textsOf(language), { rows, ms: 14_200 }, new NamesAt(RUN, words(language), INNER), words(language))
const said = (rows: RowOfTime[], language: Language = 'en') => lines(rows, language).map(({ label, place }) => [label, ...(place === null ? [] : [place])].join(' | '))

describe('a line of the picture', () => {
  test('has the names that people gave to the steps, the tools and the rules', () => {
    expect(said([row({}), row({ part: 'tool', step: 'invoice', name: 'get-invoice' }), row({ part: 'tool', step: 'assess', name: 'cancel-refund' }), row({ part: 'rule', step: 'decide', name: 'rule:refund-allowed' }), row({ part: 'rule', step: 'decide' }), row({ part: 'person', step: 'book', name: 'finance-head' }), row({ part: 'person', step: 'ask' }), row({ part: 'person', step: 'sales', name: 'person:person-1' })]))
      .toEqual(['Model: Read the letter', 'Tool: Invoice', 'Tool: Cancel a refund', 'Rule: When a refund is allowed', 'Rule: Is the refund allowed?', 'Wait for “finance head”', 'Wait for somebody', 'Wait for Mia Member'])
    expect(said([row({}), row({ part: 'tool', step: 'invoice', name: 'get-invoice' })], 'de')).toEqual(['Modell: Read the letter', 'Werkzeug: Invoice'])
  })

  test('of a program that an agent wrote, of its computer, of a queue and of a wait says what it was', () => {
    expect(said([row({ part: 'tool', step: 'assess', name: '@code' }), row({ part: 'tool', step: 'assess', name: '@computer' }), row({ part: 'tool', step: 'assess', name: '@workbench' }), row({ part: 'queue', step: '', ms: 1000 }), row({ part: 'queue', step: 'assess', ms: 1000 }), row({ part: 'wait', step: '' }), row({ part: 'wait', step: 'wait' })]))
      .toEqual(['Tool: a program in the sealed box', 'Tool: the computer of the agent', 'Tool: the workbench of the agent', 'In the queue', 'Waited for a free box: Assess the customer', 'Stopped by a person', 'Waited: Wait a day'])
  })

  test('of a part that is newer than this page has the word of the Runtime', () => {
    expect(said([row({ part: 'from_tomorrow' as never })])).toEqual(['from tomorrow'])
  })

  test('is not there for a queue of some milliseconds', () => {
    expect(said([row({ part: 'queue', step: '', ms: 141 })])).toEqual([])
    expect(said([row({ part: 'queue', step: '', ms: 142 })])).toEqual(['In the queue'])
  })

  test('says in which step it was when the same tool has two, and in which run', () => {
    const tool = { part: 'tool', name: 'get-invoice' } as const
    expect(said([row({ ...tool, step: 'invoice' }), row({ ...tool, step: 'check' }), row({ ...tool, step: 'invoice', run: 'run-2' }), row({ run: 'run-3', step: 'score' }), row({ run: 'run-4', step: 'x' })])).toEqual([
      'Tool: Invoice | in the step “Look at the invoice”', 'Tool: Invoice | in the step “Check the order”', 'Tool: Invoice | in “Refund a customer”', 'Model: score | in “Check the credit”', 'Model: x | in “nobody-knows”',
    ])
  })

  test('of another package has no name of this one, also when the ids are the same', () => {
    expect(said([row({ run: 'run-3' }), row({ run: 'run-3', part: 'tool', name: 'get-invoice' }), row({ run: 'run-3', part: 'rule', name: 'refund-allowed' })])).toEqual(['Model: read-letter | in “Check the credit”', 'Tool: get-invoice | in “Check the credit”', 'Rule: refund-allowed | in “Check the credit”'])
  })

  test('says for whoever does not see it from when to when it was, and has a key of its own', () => {
    const found = lines([row({ firstWords: [900] }), row({ step: 'assess', spans: [[0, 10], [500, 14_200]], ms: 13_710 })])
    expect(found.map((one) => one.said.replace(/\s/g, ' '))).toEqual(['from 100 ms to 4.5 s, once, first word after 900 ms', '2 times between 0 s and 14.2 s'])
    expect(new Set(found.map(({ key }) => key)).size).toBe(2)
  })
})

test('a bar has the mark of each first word, or only of the first one when they have no room', () => {
  expect(marksOf([], 1000)).toEqual([])
  expect(marksOf([500, 100], 1000)).toEqual([100, 500])
  expect(marksOf([100, 120], 1000)).toEqual([100, 120])
  expect(marksOf([100, 119], 1000)).toEqual([100])
  expect(marksOf([0], 0)).toEqual([0])
  const line = lines([row({ firstWords: Array.from({ length: 500 }, (_, n) => n * 20) })])[0]!
  expect([line.marks, line.firstWords.length]).toEqual([[0], 500])
})

test('why a model stopped is the same word for every vendor, and one that nobody knows stands as it came', () => {
  const said = (word: string) => stoppedText(textsOf('en'), word)
  expect(['stop', 'end_turn', 'STOP', 'completed'].map(said)).toEqual(Array(4).fill('it was done'))
  expect(['tool_calls', 'tool_use', 'toolUse'].map(said)).toEqual(Array(3).fill('it called a tool'))
  expect(['length', 'MAX_TOKENS', 'max_output_tokens'].map(said)).toEqual(Array(3).fill('it may not write more'))
  expect(['content_filter', 'SAFETY', 'refusal'].map(said)).toEqual(Array(3).fill('the filter of the vendor held it back'))
  // no word of a vendor reaches what every object has
  expect(['something_new', 'constructor', '__proto__'].map(said)).toEqual(['something_new', 'constructor', '__proto__'])
  expect([whyText(textsOf('en'), 'rate_limited'), whyText(textsOf('en'), 'of_tomorrow')]).toEqual(['it took no more requests for now', 'of_tomorrow'])
})

describe('the sentences about other tries', () => {
  const A = { connection: 'own', model: 'large' }
  const B = { connection: 'own', model: 'small' }
  const call = (more: Partial<CallOfModel>): CallOfModel => ({ run: 'run-1', number: 1, step: 'read-letter', role: 'main', model: A, failure: null, isMeasured: true, fromMs: 0, ms: 1, firstWordMs: null, wordsInSecond: null, tokens: null, thinkingUsd: null, costUsd: null, stopped: null, tries: [], passedOver: [], thought: null, ...more }) as CallOfModel
  const sentences = (...calls: CallOfModel[]) => otherTries(textsOf('en'), calls, new NamesAt(RUN, words(), INNER))

  test('is none when the first model answered at once, or when there was only one and it failed', () => {
    expect(sentences(call({}), call({ tries: [{ ...A, failure: null }] }), call({ failure: 'away', tries: [{ ...A, failure: 'away' }] }), call({ failure: 'rate_limited', tries: [{ ...A, failure: 'rate_limited' }, { ...A, failure: 'rate_limited' }] }))).toEqual([])
    // two reasons are more than its line says
    expect(sentences(call({ failure: 'away', tries: [{ ...A, failure: 'rate_limited' }, { ...A, failure: 'away' }] }))).toEqual(['“Read the letter” was answered by nobody: large: it took no more requests for now, large: it was away.'])
  })

  test('name the models before, each once with why', () => {
    expect(sentences(call({ model: B, step: 'orders/2.check', tries: [{ ...A, failure: 'slow' }, { ...A, failure: 'slow' }, { ...B, failure: null }], passedOver: [{ ...A, reason: 'away' }, { connection: 'own', model: 'middle', reason: 'not_tested' }] }))).toEqual([
      expect.stringMatching(/was answered by small\. Before that: middle: it has not passed a test, large: it was too slow\.$/),
    ])
    // the same model, at its second try
    expect(sentences(call({ tries: [{ ...A, failure: 'no_connection' }, { ...A, failure: null }] }))).toEqual(['“Read the letter” was answered by large. Before that: large: there was no connection.'])
  })

  test('say that nobody answered', () => {
    expect(sentences(call({ model: null, failure: 'away', passedOver: [{ ...A, reason: 'away' }, { ...B, reason: 'price_unknown' }] }))).toEqual(['“Read the letter” was answered by nobody: large: it was away, small: nobody has set its price.'])
  })
})

describe('the pause until a model was asked again', () => {
  const call = (number: number, fromMs: number, more: Partial<CallOfModel> = {}): CallOfModel => ({ run: 'run-1', number, step: 'read', fromMs, ms: 50, failure: 'rate_limited', ...more }) as CallOfModel

  test('goes from the end of a call without an answer to the next one of its step, in its run', () => {
    const calls = [call(1, 0), call(2, 1000, { step: 'write' }), call(3, 2000, { run: 'run-2' }), call(4, 3050), call(5, 9100, { failure: null })]
    expect(calls.map((one) => pauseAfter(calls, one))).toEqual([3000, null, null, 6000, null])
  })

  test('is none when it was broken off, when nobody measured it, when nobody asked again, and when nobody would notice it', () => {
    const next = call(2, 5000, { failure: null })
    expect([{ failure: 'canceled' }, { ms: null }, { step: 'write' }, { fromMs: 4851 }].map((more) => pauseAfter([call(1, 0, more as Partial<CallOfModel>), next], call(1, 0, more as Partial<CallOfModel>)))).toEqual([null, null, null, null])
    expect(pauseAfter([call(1, 4850), next], call(1, 4850))).toBe(100)
  })
})
