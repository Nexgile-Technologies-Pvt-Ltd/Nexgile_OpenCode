/** RUL-3.2: a person's queue without React and requests: what is counted when, what comes back, and what a read may change. */
import { describe, expect, test } from 'bun:test'
import { answered, emptyQueue, gone, kept, loaded, needsCount, needsMore, reopened, returned, stored, type Queue } from '../queue'
import { answer, check, done, page } from './world'

const [one, two, three] = [check(1), check(2), check(3)]
const start = (...items: ReturnType<typeof check>[]): Queue => loaded(emptyQueue, page(items.length ? items : [one, two, three]), 0, null)
const refs = (q: Queue) => q.items.map((c) => c.rule.ref?.slice(-1))
const problem = { key: 'specs.project.errors.offline' }

describe('an answer', () => {
  test('brings the next rule at once, and is counted when the server has it', () => {
    let q = answered(start(), one)
    expect([refs(q), q.counts, q.sending.size]).toEqual([['2', '3'], { waiting: 3, answered: 0 }, 1])
    q = stored(q, one, done(one))
    expect([refs(q), q.counts, q.sending.size]).toEqual([['2', '3'], { waiting: 2, answered: 1 }, 0])
    expect(q.note).toMatchObject({ kind: 'stored', confirmed: true })
  })

  test('that was not stored comes back in front with what the person chose, uncounted; behind the rule they write about', () => {
    const back = { body: { answer: 'wrong' as const, text: one.rule.text, right: 'Something else.' }, problem }
    let q = returned(answered(start(), one), one, back, false)
    expect([refs(q), q.counts]).toEqual([['1', '2', '3'], { waiting: 3, answered: 0 }])
    expect(q.returned.get(one.id)).toEqual(back)
    q = returned(answered(start(), one), one, back, true)
    expect(refs(q)).toEqual(['2', '1', '3'])
    // the last one of the queue comes back though somebody writes: there is nothing to write about
    expect(refs(returned(answered(start(one), one), one, back, true))).toEqual(['1'])
    // sent again, nothing of the first try is left
    expect(answered(q, one).returned.size).toBe(0)
  })

  test('several can be on their way; each comes back or is stored for itself', () => {
    let q = answered(answered(start(), one), two)
    q = returned(q, one, { body: { answer: 'unknown' }, problem }, false)
    q = stored(q, two, done(two))
    expect([refs(q), q.counts, q.sending.size]).toEqual([['1', '3'], { waiting: 2, answered: 1 }, 0])
  })

  test('changed later is not counted twice, and stays when the person keeps it', () => {
    const before = { ...one, answer: answer('confirmed') }
    let q = reopened(start(two, three), before)
    expect(refs(q)).toEqual(['1', '2', '3'])
    expect(refs(kept(q, one.id))).toEqual(['2', '3'])
    // a read in between leaves it on the screen: it is on no list of waiting rules
    q = loaded(q, page([two, three], 2, 5), q.clock, one.id)
    expect(refs(q)).toEqual(['1', '2', '3'])
    q = stored(answered(q, before), before, done(before))
    expect(q.counts).toEqual({ waiting: 2, answered: 5 })
  })

  test('to a rule that is gone is no longer asked', () => {
    const q = gone(answered(start(), one), one)
    expect([refs(q), q.sending.size, q.note?.kind]).toEqual([['2', '3'], 0, 'gone'])
  })
})

describe('a read of the list', () => {
  test('older than an answer does not bring its rule back, nor its number', () => {
    const q = answered(start(), one)
    const since = q.clock
    const later = loaded(stored(q, one, done(one)), page([one, two, three]), since, one.id)
    expect([refs(later), later.counts]).toEqual([['2', '3'], { waiting: 2, answered: 1 }])
  })

  test('that meets an answer on its way does not say whether it has it: its numbers wait until nothing is on its way', () => {
    // the server stored it and put it into the numbers, and this read is here before its answer is
    let q = loaded(answered(start(), one), page([two, three], 2, 1), 0, two.id)
    expect([refs(q), q.counts, needsCount(q)]).toEqual([['2', '3'], { waiting: 3, answered: 0 }, false])
    q = stored(q, one, done(one))
    expect([q.counts, needsCount(q)]).toEqual([{ waiting: 2, answered: 1 }, true])
    q = loaded(q, page([two, three], 2, 1), q.clock, two.id)
    expect([q.counts, needsCount(q)]).toEqual([{ waiting: 2, answered: 1 }, false])
    // one that came back: also then the numbers of others are asked for
    const back = returned(loaded(answered(start(), one), page([one, two, three], 3, 4), 0, two.id), one, { body: { answer: 'right', text: one.rule.text }, problem }, false)
    expect([back.counts, needsCount(back)]).toEqual([{ waiting: 3, answered: 0 }, true])
  })

  test('leaves out what is on its way', () => {
    const q = answered(start(), one)
    expect(refs(loaded(q, page([one, two, three]), q.clock, two.id))).toEqual(['2', '3'])
  })

  test('leaves out a rule that was answered on another device while the server put the list together', () => {
    // the list was made when it waited, its state read a moment later: it is not offered as an answer to change
    const elsewhere = { ...one, answer: answer('confirmed') }
    expect(refs(loaded(start(one), page([elsewhere], 1, 29), 0, one.id))).toEqual([])
    expect(refs(loaded(start(one, two), page([elsewhere, two], 2, 28), 0, one.id))).toEqual(['2'])
    expect(refs(loaded(emptyQueue, page([one, { ...two, answer: answer('confirmed') }, three]), 0, null))).toEqual(['1', '3'])
  })

  test('keeps the rule on the screen where it is, with its new words', () => {
    const reworded = { ...two, rule: { ...two.rule, text: 'Other words.' }, changed: { from: two.rule.text, code: false } }
    const q = loaded(start(two, three), page([one, reworded, three]), 0, two.id)
    expect(refs(q)).toEqual(['2', '1', '3'])
    expect(q.items[0]!.rule.text).toBe('Other words.')
  })

  test('without the rule on the screen takes it away and says so, also when more wait than fit the page', () => {
    for (const waiting of [2, 30]) {
      const away = loaded(start(), page([two, three], waiting), 0, one.id)
      expect([refs(away), away.note]).toEqual([['2', '3'], { kind: 'gone', check: one }])
    }
  })

  test('that began while another rule was on the screen does not take this one away: it may be past the end of the page', () => {
    // 1 was answered while the read was on its way, and others were sent in front of 2
    const q = stored(answered(start(one, two), one), one, done(one))
    const others = [check(4), check(5)]
    const later = loaded(q, page(others, 30), 0, one.id)
    expect([refs(later), later.note?.kind]).toEqual([['2', '4', '5'], 'stored'])
    // the whole list was read, and it is not there
    expect(refs(loaded(q, page(others, 2), 0, one.id))).toEqual(['4', '5'])
  })
})

test('the next rules are read before the last ones are answered', () => {
  const few = [1, 2, 3, 4, 5].map((n) => check(n))
  expect(needsMore(loaded(emptyQueue, page(few, 30), 0, null))).toBe(true)
  expect(needsMore(loaded(emptyQueue, page(few, 5), 0, null))).toBe(false)
  expect(needsMore(loaded(emptyQueue, page([...few, check(6)], 30), 0, null))).toBe(false)
  // those that are on their way are no longer to come
  expect(needsMore(answered(loaded(emptyQueue, page(few, 5), 0, null), few[0]!))).toBe(false)
})
