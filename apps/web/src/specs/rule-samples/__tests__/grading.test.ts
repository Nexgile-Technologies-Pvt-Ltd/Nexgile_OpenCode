/** OLD-5: which rule a person grades, and what becomes of an answer without a connection. */
import { describe, expect, test } from 'bun:test'
import type { GradedRule, RuleSampleNext } from '@nexgile/platform-client'
import { GradingStore } from '../grading'
import { readKept } from '../model'
import { ANNA, rule, SAMPLE, sample, uid } from './world'

const first = rule()
const second = rule({ id: uid(201), text: 'The second rule.' })
const nextOf = (next: RuleSampleNext['next'], waits: RuleSampleNext['waits'] = null): RuleSampleNext => ({ sample: sample(), next, waits })
const gradedOf = (next: RuleSampleNext['next'], over: Partial<GradedRule> = {}): GradedRule => ({ ...nextOf(next), effect: 'confirmed', point: null, ...over })
const offline = () => Object.assign(new Error('offline'), { code: 'network' })
const refused = (code: string, reason?: string) => Object.assign(new Error(code), { code, details: { reason } })

function world(items: Record<string, string> = {}) {
  const asked: Array<[string, unknown]> = []
  const answers: Array<unknown> = []
  const told = { samples: 0, stale: 0 }
  const storage = { getItem: (k: string) => items[k] ?? null, setItem: (k: string, v: string) => void (items[k] = v), removeItem: (k: string) => void delete items[k] }
  const client = {
    call: async (id: string, args: { params: { ruleId?: string }; body?: unknown }) => {
      asked.push([id.replace('specs.ruleSamples.', ''), ...(args.body ? [{ ruleId: args.params.ruleId, ...(args.body as object) }] : [undefined])] as [string, unknown])
      const answer = answers.shift()
      const value = await (typeof answer === 'function' ? answer() : answer)
      if (value instanceof Error) throw value
      return value
    },
  } as unknown as ConstructorParameters<typeof GradingStore>[0]['client']
  const store = (over: Partial<ConstructorParameters<typeof GradingStore>[0]> = {}) =>
    new GradingStore({ client, params: { orgId: uid(8), projectId: uid(9), sampleId: SAMPLE }, userId: ANNA.id, storage, onSample: () => (told.samples += 1), onStale: () => (told.stale += 1), ...over })
  return { asked, answers, told, storage, items, store }
}

describe('grading', () => {
  test('gets a rule, sends one answer, and has the next rule with it', async () => {
    const w = world()
    const store = w.store()
    expect(store.getSnapshot()).toMatchObject({ status: 'reading', rule: null })
    w.answers.push(nextOf(first), gradedOf(second))
    await store.tryAgain()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', rule: first, last: null })
    await store.grade(first, { answer: 'right' })
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', rule: second, kept: null, problem: null, last: { ruleId: first.id, body: { answer: 'right' }, effect: 'confirmed', point: null, rule: first } })
    expect(w.asked).toEqual([['next', undefined], ['grade', { ruleId: first.id, answer: 'right' }]])
    expect(w.told).toEqual({ samples: 2, stale: 0 })
  })
  test('pressing twice does it once', async () => {
    const w = world()
    const store = w.store()
    let go!: () => void
    w.answers.push(nextOf(first), () => new Promise((done) => (go = () => done(gradedOf(second)))))
    await store.next()
    const one = store.grade(first, { answer: 'wrong' })
    const two = store.grade(first, { answer: 'right' })
    expect(store.getSnapshot()).toMatchObject({ status: 'sending', rule: first })
    // nor does it ask for a rule meanwhile
    const three = store.next()
    go()
    await Promise.all([one, two, three])
    expect(w.asked.map(([id]) => id)).toEqual(['next', 'grade'])
    expect(store.getSnapshot().last?.body).toEqual({ answer: 'wrong' })
  })
  test('nothing is left: why', async () => {
    const w = world()
    const store = w.store()
    w.answers.push(nextOf(null, 'others'))
    await store.next()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', rule: null, waits: 'others' })
  })
  test('a refusal keeps the rule, says why, and has the page read again what is there', async () => {
    const w = world()
    const store = w.store()
    w.answers.push(nextOf(first), refused('conflict', 'sample_ended'), refused('internal'))
    await store.next()
    await store.grade(first, { answer: 'right' })
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', rule: first, last: null, problem: { key: 'specs.ruleSamples.error.sampleEnded' } })
    expect(w.told.stale).toBe(1)
    // the server stumbled: the same answer can be sent again
    await store.grade(first, { answer: 'right' })
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', rule: first })
    expect(w.told.stale).toBe(1)
    expect(w.items).toEqual({})
  })
})

describe('a rule that changes while it is read (QAL-1)', () => {
  const later = rule({ now: 'code' })
  test('the same rule comes as it is now, and nothing else takes its place', async () => {
    const w = world()
    const store = w.store()
    // nothing is read before there is a rule
    await store.again()
    w.answers.push(nextOf(first), nextOf(later), nextOf(second), refused('internal'), nextOf(null, 'others'))
    await store.next()
    await store.again()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', rule: later, problem: null })
    // its 15 minutes were over and somebody else got it, a read that fails, and none left: what the person reads stays
    for (let i = 0; i < 3; i++) await store.again()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', rule: later, waits: null, problem: null })
    expect(w.told).toEqual({ samples: 1, stale: 0 })
    expect(w.asked.map(([id]) => id)).toEqual(Array(5).fill('next'))
  })
  test('an answer goes out while it is read again, and the next rule stays', async () => {
    const w = world()
    const store = w.store()
    let come!: () => void
    w.answers.push(nextOf(first), () => new Promise((done) => (come = () => done(nextOf(later)))), gradedOf(second))
    await store.next()
    const again = store.again()
    await store.grade(first, { answer: 'right' })
    expect(store.getSnapshot()).toMatchObject({ rule: second, last: { ruleId: first.id } })
    come()
    await again
    expect(store.getSnapshot()).toMatchObject({ rule: second, status: 'ready' })
  })
  test('nothing is read while an answer is on its way, nor put under it', async () => {
    const w = world()
    const store = w.store()
    let come!: () => void
    let go!: () => void
    w.answers.push(nextOf(first), () => new Promise((done) => (come = () => done(nextOf(later)))), () => new Promise((done) => (go = () => done(gradedOf(second)))))
    await store.next()
    const again = store.again()
    const sent = store.grade(first, { answer: 'right' })
    await store.again()
    come()
    await again
    expect(store.getSnapshot()).toMatchObject({ rule: first, status: 'sending' })
    go()
    await sent
    expect(w.asked.map(([id]) => id)).toEqual(['next', 'next', 'grade'])
  })
})

describe('without a connection', () => {
  test('the answer is kept, sent later, and brings the next rule', async () => {
    const w = world()
    const store = w.store()
    w.answers.push(nextOf(first), offline(), offline(), gradedOf(second, { effect: 'suggested' }))
    await store.next()
    await store.grade(first, { answer: 'nearly', right: 'What is right.' })
    expect(store.getSnapshot()).toMatchObject({ status: 'kept', rule: first, kept: { ruleId: first.id, text: first.text, body: { answer: 'nearly', right: 'What is right.' } }, problem: null })
    await store.tryAgain()
    expect(store.getSnapshot().status).toBe('kept')
    await store.tryAgain()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', rule: second, kept: null, last: { ruleId: first.id, effect: 'suggested', rule: null } })
    expect(w.asked.slice(1).map(([, body]) => body)).toEqual(Array(3).fill({ ruleId: first.id, answer: 'nearly', right: 'What is right.' }))
    expect(w.items).toEqual({})
  })
  test('a page that is opened again sends it before anything else', async () => {
    const w = world()
    const before = w.store()
    w.answers.push(nextOf(first), offline())
    await before.next()
    before.open(false)
    await before.grade(first, { answer: 'right' })
    expect(readKept(ANNA.id, SAMPLE, w.storage)).toMatchObject({ ruleId: first.id })
    const after = w.store()
    expect(after.getSnapshot()).toMatchObject({ status: 'kept', rule: null, kept: { body: { answer: 'right' } } })
    w.answers.push(gradedOf(second))
    await after.tryAgain()
    expect(after.getSnapshot()).toMatchObject({ status: 'ready', rule: second })
    expect(w.asked.map(([id]) => id)).toEqual(['next', 'grade', 'grade'])
  })
  test('one that is refused later is not sent for ever: the page says it beside the next rule', async () => {
    const w = world()
    const store = w.store()
    w.answers.push(nextOf(first), offline(), refused('conflict', 'rule_not_given'), nextOf(second))
    await store.next()
    await store.grade(first, { answer: 'right' })
    await store.tryAgain()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', rule: second, kept: null, problem: { key: 'specs.ruleSamples.error.notGiven' } })
    expect(w.items).toEqual({})
  })
  test('another tab sent it meanwhile: this one only asks for the next rule', async () => {
    const w = world()
    const store = w.store()
    w.answers.push(nextOf(first), offline(), nextOf(second))
    await store.next()
    await store.grade(first, { answer: 'right' })
    for (const key of Object.keys(w.items)) delete w.items[key]
    await store.tryAgain()
    expect(w.asked.map(([id]) => id)).toEqual(['next', 'grade', 'next'])
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', rule: second, kept: null })
  })
  test('a browser that keeps nothing holds it as long as the page is open', async () => {
    const w = world()
    const store = w.store({ storage: null })
    w.answers.push(nextOf(first), offline(), gradedOf(second))
    await store.next()
    await store.grade(first, { answer: 'wrong' })
    // the page asks to be left open: a closed one loses the answer
    expect(store.getSnapshot()).toMatchObject({ status: 'kept', isStored: false })
    await store.tryAgain()
    expect(w.asked.at(-1)).toEqual(['grade', { ruleId: first.id, answer: 'wrong' }])
  })
})

test('a page that was left is told nothing', async () => {
  const w = world()
  const store = w.store()
  let told = 0
  store.subscribe(() => (told += 1))
  store.open(false)
  w.answers.push(nextOf(first))
  await store.next()
  expect([told, w.told.samples, store.getSnapshot().rule]).toEqual([0, 0, null])
})
