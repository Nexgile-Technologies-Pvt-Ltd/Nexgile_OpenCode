/** What is different between two runs: twenty pairs whose first difference somebody named before, and how steps of two releases are matched. */
import { describe, expect, test } from 'bun:test'
import type { Picture } from '@nexgile/agent-picture'
import { textsOf } from '../../../i18n/all.ts'
import { timesIn } from '../../times.ts'
import { Words } from '../../words.ts'
import { type Comparison, compareRuns, type Difference, sameJson } from '../compare.ts'
import { differencesInWords, fieldsOf, startThatDiffers } from '../compare-words.ts'
import { NAMES, picture, type Told, toCompare, type ToldRun } from './told.ts'

const READ = { id: 'read', title: 'Read the letter', kind: 'agent' }
const INVOICE = { id: 'invoice', title: 'Look at the invoice', kind: 'read' }
const RULE = { id: 'decide', title: 'Is the refund allowed?', kind: 'rule' }
const CHOICE = {
  id: 'allowed', title: 'Allowed or not', kind: 'choose',
  branches: [{ id: 'yes', title: 'The refund is allowed', when: '${steps.decide.output.allowed}', steps: [{ id: 'book', title: 'Book the refund', kind: 'action' }, { id: 'booked', title: 'Booked', kind: 'end' }] }],
  otherwise: { steps: [{ id: 'tell', title: 'Say no', kind: 'action' }] },
}
const LINES = { id: 'lines', title: 'For each line', kind: 'each', steps: [{ id: 'check', title: 'Check the line', kind: 'read' }, { id: 'keep', title: 'Keep it', kind: 'data' }] }
const REFUND = picture([READ, INVOICE, RULE, CHOICE, LINES])

const read = (more: Partial<Told> = {}): Told => ({ key: 'read', kind: 'agent', ms: 3000, calls: ['model-a'], output: { amount: '480.00', invoiceId: 'inv-1' }, ...more })
const invoice = (more: Partial<Told> = {}): Told => ({ key: 'invoice', kind: 'read', ms: 100, output: { status: 'paid' }, ...more })
const rule = (more: Partial<Told> = {}): Told => ({ key: 'decide', kind: 'rule', output: { allowed: true }, ...more })
const book = (more: Partial<Told> = {}): Told => ({ key: 'book', kind: 'action', ms: 200, output: { refundId: 'R-1' }, ...more })
const booked: Told = { key: 'booked', kind: 'end' }
const choice = (inside: Told[], more: Partial<Told> = {}): Told => ({ key: 'allowed', kind: 'choose', inside, ...more })
const check = (round: number, more: Partial<Told> = {}): Told => ({ key: `check/${round}`, kind: 'read', output: { ok: true }, ...more })
const keep = (round: number, more: Partial<Told> = {}): Told => ({ key: `keep/${round}`, kind: 'data', ...more })
const lines = (rounds: Told[][], more: Partial<Told> = {}): Told => ({ key: 'lines', kind: 'each', inside: rounds.flat(), ...more })
const two = lines([[check(1), keep(1)], [check(2), keep(2)]])
const USUAL: ToldRun = { steps: [read(), invoice(), rule(), choice([book(), booked]), two] }
const refusal: ToldRun = { steps: [read(), invoice(), rule({ output: { allowed: false } }), choice([{ key: 'tell', kind: 'action' }]), two] }
const withSteps = (...steps: Told[]): ToldRun => ({ steps })

const words = new Words(textsOf('en'), NAMES, timesIn('en', 'UTC', '2026-12-04T09:00:00Z', '2026-12-04T09:00:00Z'))
const ABOUT = { names: ['one', 'other'], releases: ['refund 1.8.0', 'refund 1.7.2'], words: [words, words] } as const
const said = ({ first }: Comparison) => (first ? `${first.title}: ${differencesInWords(ABOUT, first, 1)}` : null)

interface Pair {
  what: string
  one?: ToldRun
  other: ToldRun
  pictures?: [Picture, Picture]
  /** The first difference: the step, the kind, the round. Null: there is none. */
  first: [string, Difference, number[]?] | null
  /** The step at which they part. */
  parts?: string | null
  said: string | null
}

const with2FA = picture([READ, INVOICE, RULE, { id: 'ask', title: 'Ask the customer', kind: 'ask' }, CHOICE, LINES])
const PAIRS: Pair[] = [
  { what: 'the same run twice', other: USUAL, first: null, said: null },
  { what: 'only slower', other: withSteps(read({ ms: 9000 }), invoice(), rule(), choice([book(), booked]), two), first: null, said: null },
  { what: 'other values came out of the first step', other: withSteps(read({ output: { amount: '500.01', invoiceId: 'inv-2' } }), invoice(), rule(), choice([book(), booked]), two), first: ['read', 'values'], parts: null, said: 'Read the letter: Other values: amount and invoiceId' },
  { what: 'the same values in another order of their fields', other: withSteps(read({ output: { invoiceId: 'inv-1', amount: '480.00' } }), invoice(), rule(), choice([book(), booked]), two), first: null, said: null },
  { what: 'another model answered', other: withSteps(read({ calls: ['model-b'] }), invoice(), rule(), choice([book(), booked]), two), first: ['read', 'model'], said: 'Read the letter: Another model' },
  { what: 'one had to try the lookup three times', other: withSteps(read(), invoice({ failed: ['timeout', 'timeout'] }), rule(), choice([book(), booked]), two), first: ['invoice', 'tries'], said: 'Look at the invoice: Tries: 1 and 3' },
  { what: 'the lookup failed, and nothing came after it', other: { steps: [read(), invoice({ result: 'failed', failed: ['timeout'], problem: { code: 'timeout', message: '' }, output: null })], end: 'failed' }, first: ['invoice', 'state'], parts: 'invoice', said: 'Look at the invoice: Failed only in other' },
  { what: 'the rule said no, so they took different branches', other: refusal, first: ['decide', 'values'], parts: 'book', said: 'Is the refund allowed?: Other values: allowed' },
  { what: 'different branches after the same values', other: { steps: [read(), invoice(), rule(), choice([{ key: 'tell', kind: 'action' }]), two] }, first: ['book', 'way'], parts: 'book', said: 'Book the refund: Only one came to it' },
  { what: 'a person was asked in one of them', other: withSteps(read(), invoice(), rule(), choice([book({ asks: 'finance' }), booked]), two), first: ['book', 'asked'], parts: 'book', said: 'Book the refund: A person is asked only in other' },
  { what: 'one still waits for the person', other: { steps: [read(), invoice(), rule(), choice([book({ asks: 'finance', isOpen: true })], { isOpen: true })], end: null }, first: ['book', 'asked'], parts: 'book', said: 'Book the refund: A person is asked only in other' },
  { what: 'one goes on in the second step', other: { steps: [read(), invoice({ isOpen: true })], end: null }, first: ['invoice', 'state'], parts: 'invoice', said: 'Look at the invoice: Another state' },
  { what: 'a step was skipped', other: withSteps(read(), invoice({ result: 'skipped' }), rule(), choice([book(), booked]), two), first: ['invoice', 'way'], parts: 'invoice', said: 'Look at the invoice: Only one came to it' },
  { what: 'the second round had other values', other: withSteps(read(), invoice(), rule(), choice([book(), booked]), lines([[check(1), keep(1)], [check(2, { output: { ok: false } }), keep(2)]])), first: ['check', 'values', [2]], said: 'Check the line: Round 2: Other values: ok' },
  { what: 'one had a round more', other: withSteps(read(), invoice(), rule(), choice([book(), booked]), lines([[check(1), keep(1)], [check(2), keep(2)], [check(3), keep(3)]])), first: ['check', 'way', [3]], parts: 'check', said: 'Check the line: Round 3: Only other came to it' },
  { what: 'the eleventh round failed, not the second', one: { steps: [lines(Array.from({ length: 12 }, (_, at) => [check(at + 1)]))] }, other: { steps: [lines(Array.from({ length: 12 }, (_, at) => [check(at + 1, at === 10 ? { result: 'failed', output: null } : {})]))] }, first: ['check', 'state', [11]], parts: 'check', said: 'Check the line: Round 11: Failed only in other' },
  { what: 'the list was empty', other: withSteps(read(), invoice(), rule(), choice([book(), booked]), lines([])), first: ['check', 'way', [1]], parts: 'check', said: 'Check the line: Round 1: Only one came to it' },
  { what: 'only the other release has the step', other: withSteps(read(), invoice(), rule(), { key: 'ask', kind: 'ask' }, choice([book(), booked]), two), pictures: [REFUND, with2FA], first: ['ask', 'only_there'], parts: 'ask', said: 'Ask the customer: Only in refund 1.7.2' },
  { what: 'only this release has the step', one: withSteps(read(), invoice(), rule(), { key: 'ask', kind: 'ask' }, choice([book(), booked]), two), other: USUAL, pictures: [with2FA, REFUND], first: ['ask', 'only_here'], parts: 'ask', said: 'Ask the customer: Only in refund 1.8.0' },
  { what: 'only the other release has the step, and its run did not come to it', other: USUAL, pictures: [REFUND, picture([READ, INVOICE, RULE, CHOICE, LINES, { id: 'thanks', title: 'Say thanks', kind: 'action' }])], first: null, said: null },
  { what: 'the values are not shown to this person', one: { ...USUAL, values: 'hidden' }, other: { ...withSteps(read({ output: { amount: '1.00' } }), invoice({ failed: ['timeout'] }), rule(), choice([book(), booked]), two), values: 'hidden' }, first: ['invoice', 'tries'], said: 'Look at the invoice: Tries: 1 and 2' },
]

describe('the first difference of two runs', () => {
  test('there are twenty pairs and more', () => expect(PAIRS.length).toBeGreaterThanOrEqual(20))

  for (const { what, one = USUAL, other, pictures = [REFUND, REFUND], first, parts = null, said: sentence } of PAIRS) {
    test(what, () => {
      const found = compareRuns(toCompare(pictures[0], one), toCompare(pictures[1], other))
      expect(found.first && [found.first.id, found.first.differences[0]!, found.first.rounds]).toEqual(first && [first[0], first[1], first[2] ?? []])
      if (parts !== null || first === null) expect(found.parts?.id ?? null).toBe(parts)
      expect(said(found)).toBe(sentence)
      // the other way around it is the same step
      const back = compareRuns(toCompare(pictures[1], other), toCompare(pictures[0], one))
      expect(back.first?.id ?? null).toBe(first?.[0] ?? null)
    })
  }
})

describe('what else differs', () => {
  test('of a run that waits for a yes, only that a person was asked: the waiting is not a second difference', () => {
    const waits: ToldRun = { steps: [read(), invoice(), rule(), choice([book({ asks: 'finance', isOpen: true })], { isOpen: true })], end: null }
    expect(compareRuns(toCompare(REFUND, waits), toCompare(REFUND, USUAL)).first!.differences).toEqual(['asked'])
  })

  test('the first round counts, also when a later one came first because they ran side by side', () => {
    const other = check(1, { output: { ok: 'one' } })
    const [one, crossed] = [[check(1), check(2)], [check(2, { output: { ok: 'two' } }), other]].map((inside) => toCompare(REFUND, withSteps(lines([inside]))))
    for (const found of [compareRuns(one!, crossed!), compareRuns(crossed!, one!)]) expect([found.first!.id, found.first!.rounds]).toEqual(['check', [1]])
  })

  test('the step whose time at work differs the most, and how many more calls of models there were', () => {
    const slow = withSteps(read({ ms: 4000, calls: ['model-a', 'model-a'] }), invoice({ ms: 11_200 }), rule(), choice([book({ asks: 'finance' }), booked]), two)
    const found = compareRuns(toCompare(REFUND, slow), toCompare(REFUND, USUAL))
    // the minute in which the person thought about it is nobody's work
    expect([found.time?.step.id, found.time?.ms, found.calls]).toEqual(['invoice', 11_100, 1])
    const back = compareRuns(toCompare(REFUND, USUAL), toCompare(REFUND, slow))
    expect([back.time?.step.id, back.time?.ms, back.calls]).toEqual(['invoice', -11_100, -1])
  })

  test('a step in which the quicker run was the slower one explains nothing', () => {
    const quicker = withSteps(read({ ms: 4000 }), invoice({ ms: 100 }), rule(), choice([book({ ms: 100 }), booked]), two)
    const slower = withSteps(read({ ms: 100 }), invoice({ ms: 3000 }), rule(), choice([book({ ms: 2500 }), booked]), two)
    const { time } = compareRuns(toCompare(REFUND, quicker), toCompare(REFUND, slower))
    expect([time?.step.id, time?.ms]).toEqual(['invoice', -2_900])
  })

  test('nothing takes longer in the same run', () => expect(compareRuns(toCompare(REFUND, USUAL), toCompare(REFUND, USUAL)).time).toBeNull())

  test('the fields with which they began', () => {
    const began = (input: object) => ({ ...USUAL, input: input as never })
    const [one, other] = [toCompare(REFUND, began({ invoiceId: 'inv-1', from: { name: 'Mia' }, same: 1 })), toCompare(REFUND, began({ invoiceId: 'inv-2', from: { name: 'Gus' }, same: 1 }))]
    expect(compareRuns(one, other).start).toEqual(['invoiceId', 'from'])
    expect(startThatDiffers([words, words], one.run.input, other.run.input).map(({ name, said: both }) => [name, ...both])).toEqual([['invoiceId', 'inv-1', 'inv-2'], ['from.name', 'Mia', 'Gus']])
  })

  test('nobody is told of a start that is hidden', () => {
    const hidden = toCompare(REFUND, { ...USUAL, input: { invoiceId: 'inv-1' }, values: 'hidden' })
    expect(hidden.run.input).toBeNull()
    expect(startThatDiffers([words, words], hidden.run.input, { invoiceId: 'inv-2' })).toEqual([])
  })
})

describe('a run that repeats another one', () => {
  const taken = [read(), invoice(), rule()].map(({ key, kind }) => ({ key, kind }))
  const failed: ToldRun = { steps: [read(), invoice({ failed: ['timeout'] }), rule(), choice([book({ result: 'failed', output: null, problem: { code: 'timeout', message: '' } })], { result: 'failed', output: null })], end: 'failed' }

  test('is the same up to the step from which it goes on, although it says nothing of values, tries and models there', () => {
    const { steps, first, time } = compareRuns(toCompare(REFUND, { taken, steps: [choice([book({ ms: 900 }), booked])] }), toCompare(REFUND, failed))
    expect(steps.filter(({ differences }) => differences.length > 0).map(({ id }) => id)).toEqual(['allowed', 'book', 'booked'])
    expect([first?.id, first?.differences]).toEqual(['book', ['state', 'values']])
    // what it took over took it no time, and that is not faster
    expect(time?.step.id).toBe('book')
  })

  test('says of a loop that it took over how it ended, and nothing about its rounds', () => {
    const whole: ToldRun = { taken: [...taken, { key: 'allowed', kind: 'choose' }, { key: 'book', kind: 'action' }, { key: 'booked', kind: 'end' }, { key: 'lines', kind: 'each' }], steps: [] }
    expect(compareRuns(toCompare(REFUND, whole), toCompare(REFUND, USUAL)).first).toBeNull()
    const other = compareRuns(toCompare(REFUND, whole), toCompare(REFUND, withSteps(read(), invoice(), rule(), choice([book(), booked]), lines([[check(1, { result: 'failed', output: null })]], { result: 'failed', output: null }))))
    expect([other.first?.id, other.first?.differences]).toEqual(['lines', ['state']])
  })
})

describe('steps of two releases', () => {
  test('a step is the same by its id, also with another title and at another place, and those of the other release stand where they are there', () => {
    const older = picture([INVOICE, { ...READ, title: 'Read what they wrote' }, { id: 'ask', title: 'Ask', kind: 'ask' }, RULE])
    const newer = picture([{ id: 'greet', title: 'Greet', kind: 'action' }, READ, INVOICE, RULE])
    const { steps } = compareRuns(toCompare(older, { steps: [] }), toCompare(newer, { steps: [] }))
    expect(steps.map(({ id, steps: [here, there] }) => [id, here !== null, there !== null])).toEqual([['greet', false, true], ['invoice', true, true], ['read', true, true], ['ask', true, false], ['decide', true, true]])
    expect(steps.find(({ id }) => id === 'ask')!.differences).toEqual(['only_here'])
  })
})

test('values are the same whatever the order of their fields, and a list is not an object', () => {
  expect(sameJson({ a: [1, { b: null }], c: 'x' }, { c: 'x', a: [1, { b: null }] })).toBe(true)
  for (const [one, other] of [[{ a: 1 }, { a: 1, b: null }], [[1, 2], [2, 1]], [[], {}], [null, {}], ['1', 1], [{ toString: 1 }, { a: 1 }]] as const) expect(sameJson(one as never, other as never)).toBe(false)
})

test('the fields of two values stand beside each other, and one that is missing has nothing', () => {
  expect(fieldsOf([words, words], [{ a: 'x', b: 1 }, { b: 1, c: true }])).toEqual([
    { name: 'a', said: ['x', null], isSame: false },
    { name: 'b', said: ['1', '1'], isSame: true },
    { name: 'c', said: [null, 'yes'], isSame: false },
  ])
})
