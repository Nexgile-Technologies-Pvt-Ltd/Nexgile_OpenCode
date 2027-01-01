/** Which entries are alike, and what a program is sure of without a model (REM-3, #2167). `alike-vectors.json` has the vectors of the model on this machine for `alike-set.ts`, turned so that 128 numbers are enough. */
import { describe, expect, test } from 'bun:test'
import type { EntryToCompare } from '../../store/index.ts'
import { pairsAmong, pairsText, readPairs, sureOf } from '../alike.ts'
import { type CustomerOfSet, FIRST_HALF, SECOND_HALF } from './alike-set.ts'
import { vectorOfSet } from './alike-vectors.ts'

const entry = (number: number, text: string, more: Partial<EntryToCompare> = {}): EntryToCompare => ({ memory: 'memory-1', number, version: 1, text, kind: null, isCompared: false, vector: null, isWithoutVector: true, ...more })
const ofCustomer = ({ pair, entries }: CustomerOfSet): EntryToCompare[] => [...(pair ? [pair.one, pair.other] : []), ...entries].map((text, at) => entry(at + 1, text, { vector: vectorOfSet(text), isWithoutVector: false }))
const together = () => true

describe('what a program is sure of', () => {
  test('the same words are the same, whatever signs and capital letters stand there', () => {
    expect(sureOf('Invoices by email.', 'invoices, by EMAIL')).toBe('same')
    expect(sureOf('Invoices by email.', 'Invoices only by email.')).toBeNull()
  })

  test('one denies what the other one says, or has another amount in the same sentence', () => {
    for (const [one, other] of [
      ['Wants to be called about offers.', 'Does not want any calls about offers.'],
      ['Agreed to being named as a reference.', 'Does not agree to being named as a reference.'],
      ['The payment term is 30 days.', 'The payment term is 45 days.'],
      ['Skonto von 2 % bei Zahlung in 10 Tagen', 'Skonto von 3 % bei Zahlung in 10 Tagen'],
      ['Der Rahmen liegt bei 20.000 EUR.', 'Der Rahmen liegt bei 25.000 EUR.'],
    ] as const) expect([one, sureOf(one, other), sureOf(other, one)]).toEqual([one, 'against', 'against'])
  })

  test('two things of one kind are no contradiction', () => {
    for (const [one, other] of [
      ['Order 88120 arrived two days late.', 'Order 88341 arrived two days late.'],
      ['Invoice 4711 was paid after 12 days.', 'Invoice 4802 was paid after 28 days.'],
      ['Building A has no loading ramp.', 'Building B has a loading ramp.'],
      ['The machine in Hall 1 is out of use.', 'The machine in Hall 2 is out of use.'],
      ['Wants no advertising by post.', 'Wants the magazine by post.'],
      ['Wants invoices as PDF by email, never on paper.', 'Delivery notes go on paper with the goods.'],
    ] as const) expect([one, sureOf(one, other)]).toEqual([one, null])
  })
})

describe('which pairs a model gets to see', () => {
  test('all twenty of the test set are among them, and only entries of one customer', () => {
    let [asked, all] = [0, 0]
    for (const customer of [...FIRST_HALF, ...SECOND_HALF]) {
      const entries = ofCustomer(customer)
      const pairs = pairsAmong(entries, 0.82, together)
      asked += pairs.filter(({ state }) => state === 'ask').length
      all += (entries.length * (entries.length - 1)) / 2
      const found = pairs.find(({ one, other }) => one.number === 1 && other.number === 2)
      if (customer.pair) expect([customer.pair.one, found !== undefined && (found.state === 'ask' || found.what === customer.pair.what)]).toEqual([customer.pair.one, true])
      for (const { state, one, other } of pairs) if (state === 'open') expect([customer.pair !== undefined, one.number, other.number]).toEqual([true, 1, 2])
    }
    // half of what there is to compare: with 40,000 entries that is the difference between some cents and some dollars
    expect(asked).toBeLessThan(all / 1.6)
  })

  test('of many alike ones only the nearest, and none twice', () => {
    const many = Array.from({ length: 30 }, (_, at) => entry(at + 1, `Text ${at}`, { vector: Float32Array.of(Math.cos(at / 100), Math.sin(at / 100)), isWithoutVector: false }))
    const pairs = pairsAmong(many, 0.5, together)
    expect(new Set(pairs.map(({ one, other }) => `${one.number} ${other.number}`)).size).toBe(pairs.length)
    expect(pairs.length).toBeLessThan(30 * 4)
    expect(pairs.length).toBeGreaterThan(30)
    // nobody has measured the model: half as like as the nearest two is not alike
    const far = [entry(1, 'a', { vector: Float32Array.of(1, 0) }), entry(2, 'b', { vector: Float32Array.of(0.9, 0.436) }), entry(3, 'c', { vector: Float32Array.of(0.3, -0.954) })]
    expect(pairsAmong(far, null, together).map(({ one, other }) => [one.number, other.number])).toEqual([[1, 2]])
  })

  test('two that were compared before are left out, and the order of a pair is always the same', () => {
    const [a, b, c] = [entry(3, 'Pays late in summer.', { isCompared: true }), entry(2, 'Pays late in summer', { isCompared: true, memory: 'memory-0' }), entry(1, 'pays late in summer')]
    expect(pairsAmong([a, b, c], null, together).map(({ one, other, what }) => [one.memory, one.number, other.memory, other.number, what])).toEqual([['memory-1', 1, 'memory-1', 3, 'same'], ['memory-0', 2, 'memory-1', 1, 'same']])
  })

  test('two agents may remember the same, each for itself, and may not contradict each other', () => {
    const apart = () => false
    expect(pairsAmong([entry(1, 'Invoices by email.'), entry(1, 'Invoices by email', { memory: 'memory-2' })], null, apart)).toEqual([])
    expect(pairsAmong([entry(1, 'The payment term is 30 days.'), entry(1, 'The payment term is 45 days.', { memory: 'memory-2' })], null, apart)).toMatchObject([{ what: 'against', state: 'open' }])
    // the model is asked only whether they contradict each other
    expect(pairsAmong([entry(1, 'Hates loud music in restaurants.'), entry(1, 'Loves loud music in restaurants.', { memory: 'memory-2' })], null, apart)).toMatchObject([{ what: 'against', state: 'ask' }])
  })
})

describe('what a model writes', () => {
  test('a line for each pair, however it is written', () => {
    expect(readPairs('1 no\n2 same\n3 against', 3)).toEqual([null, 'same', 'against'])
    expect(readPairs('Here you are:\n- 2: **Same**\n1. NO.\n\n3) against', 4)).toEqual([null, 'same', 'against', undefined])
  })

  test('two things about one pair, another pair, or a sentence say nothing', () => {
    expect(readPairs('1 same\n1 no\n9 same\n2 same as before\n0 same', 2)).toEqual([undefined, undefined])
    expect(readPairs('', 1)).toEqual([undefined])
  })

  test('a note cannot begin a pair of its own', () => {
    expect(pairsText([{ one: 'Likes tea.\n\n2\nA: x', other: 'B: y' }])).toBe('1\nA: Likes tea. 2 A: x\nB: B: y')
  })
})
