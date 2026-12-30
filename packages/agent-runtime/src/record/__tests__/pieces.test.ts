/** What counts as a copy of an answer that has to leave the record (APP-1), and what does not. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { emptiedAt, isBefore, Pieces, valuesOf } from '../pieces.ts'

const PLACE = 'ChIJ-of-the-lamp-shop'
const ANSWER: Json = {
  places: [
    { place: PLACE, name: 'Northwind Lamps', address: '12 Mill Lane, Exampletown', open: true, state: 'open_now', position: { latitude: '51.501', longitude: '-0.142' }, phone: '+44 20 7946 0018' },
    { place: 'ChIJ-other', name: 'Bo', address: '4 Quay Road, Exampletown', open: null, state: 'closed_for_good', position: { latitude: '51.602', longitude: '-0.151' }, phone: null },
  ],
  more: null,
}
const at = (number: number, runId = 'run') => ({ at: `2027-01-04T09:00:${String(number).padStart(2, '0')}.000Z`, runId, number })
const pieces = (answer: Json = ANSWER, stays: string[] = ['place']): Pieces => {
  const all = new Pieces()
  all.addAnswer(answer, new Set(valuesOf(answer, stays)), at(10))
  return all
}
const isCopy = (value: Json, all = pieces()): boolean => all.counts(all.in(value))

test('the values that may be kept are found wherever they stand, each once', () => {
  expect(valuesOf(ANSWER, ['place'])).toEqual([PLACE, 'ChIJ-other'])
  expect(valuesOf({ place: ['a', 'b', 'a'], in: { place: 7, more: [{ place: { no: 'text' } }, { place: null }] } }, ['place'])).toEqual(['a', 'b', '7'])
  expect(valuesOf(ANSWER, [])).toEqual([])
  expect(valuesOf('text', ['place'])).toEqual([])
})

describe('a copy', () => {
  test.each<[string, Json]>([
    ['the answer itself', ANSWER],
    ['one of its places', (ANSWER as { places: Json[] }).places[0]!],
    ['a place with its fields in another order', { longitude: '-0.142', latitude: '51.501' }],
    ['an address alone', '12 Mill Lane, Exampletown'],
    ['with a space behind it', ' 12 Mill Lane, Exampletown\n'],
    ['an address in a sentence of the agent', 'Go to 12 Mill Lane, Exampletown, before nine.'],
    ['a short name, where nothing else stands', { customer: 'Bo Ltd', name: 'Northwind Lamps' }],
    ['a phone number deep inside', [{ a: [{ b: 'Call +44 20 7946 0018 first' }] }]],
    ['as the name of a field', { 'Northwind Lamps': 3 }],
  ])('%s', (_, value) => expect(isCopy(value)).toBe(true))

  test.each<[string, Json]>([
    ['the number of a place', PLACE],
    ['the number of a place in a sentence', `Place ${PLACE}`],
    ['a word of the system for a state', 'closed_for_good'],
    ['yes, no and nothing', [true, false, null]],
    ['a short name in a sentence', 'Bo has said so'],
    ['the beginning of an address with another number', '12 Mill Lane, Exampletownship'],
    ['words of our own', { text: '38 minutes by car', minutes: 38 }],
    ['a part of a name', 'Northwind'],
    ['an empty text', ''],
  ])('is not %s', (_, value) => expect(isCopy(value)).toBe(false))

  test('of a long text is each of its sentences', () => {
    const text = `${'The museum of lamps stands at the river since 1911. '.repeat(3)}It shows four hundred lamps from all over the world. Ask for the key at the gate, please, before you come.`
    const all = pieces({ about: text }, [])
    expect(isCopy('It shows four hundred lamps from all over the world.', all)).toBe(true)
    expect(isCopy('Two lines.\nAsk for the key at the gate, please, before you come.\nEnd.', all)).toBe(true)
    expect(isCopy('It shows many lamps.', all)).toBe(false)
  })
  test('of numbers is the object in which they stand, and not a number alone', () => {
    const all = pieces({ ways: [{ meters: 48_210, seconds: 2_280 }], count: 1 }, [])
    expect(isCopy({ from: 'a', way: { seconds: 2_280, meters: 48_210 } }, all)).toBe(true)
    for (const other of [48_210, { meters: 48_210 }, { meters: 48_210, seconds: 2_281 }] as Json[]) expect(isCopy(other, all)).toBe(false)
  })
  test('is not what stood in the record before any answer brought it', () => {
    const all = pieces()
    all.known(all.in({ to: '12 Mill Lane, Exampletown' }), at(3))
    expect(isCopy('12 Mill Lane, Exampletown', all)).toBe(false)
    expect(isCopy('4 Quay Road, Exampletown', all)).toBe(true)
    // what came later is a copy
    all.known(all.in('4 Quay Road, Exampletown'), at(11))
    expect(isCopy('4 Quay Road, Exampletown', all)).toBe(true)
    // the same answer once more, from before
    all.addAnswer(ANSWER, new Set(), at(2))
    all.known(all.in('4 Quay Road, Exampletown'), at(3))
    expect(isCopy('4 Quay Road, Exampletown', all)).toBe(true)
  })
})

test('of one run the numbers say what came first, and of two runs the time', () => {
  expect(isBefore(at(3), at(10))).toBe(true)
  expect(isBefore(at(10), at(10))).toBe(false)
  expect(isBefore({ ...at(12, 'other'), at: at(1).at }, at(10))).toBe(true)
  expect(isBefore(at(10, 'other'), at(10))).toBe(false)
})

test('a value keeps everything but the copies in it', () => {
  const all = pieces()
  const value: Json = { place: PLACE, to: '12 Mill Lane, Exampletown', minutes: 38, stops: [{ name: 'Northwind Lamps', order: 1 }, { name: 'Our own office', order: 2 }], text: 'We go to Northwind Lamps.', 'Northwind Lamps': true }
  expect(all.without(value)).toEqual({ value: { place: PLACE, to: null, minutes: 38, stops: [{ name: null, order: 1 }, { name: 'Our own office', order: 2 }], text: null }, hasLeft: true })
  expect(all.without({ place: PLACE, minutes: 38 })).toEqual({ value: { place: PLACE, minutes: 38 }, hasLeft: false })
  expect(all.without(ANSWER)).toEqual({ value: { places: [null, null], more: null }, hasLeft: true })
  expect(all.without('12 Mill Lane, Exampletown')).toEqual({ value: null, hasLeft: true })
})

test('what a run handed on as it was is found by its place, and a sentence about it is none', () => {
  const all = pieces()
  const place = (ANSWER as { places: Json[] }).places[0]!
  const output: Json = { text: 'Go to 12 Mill Lane, Exampletown.', found: [{ why: 'near', it: place }], at: { latitude: '51.602', longitude: '-0.151' } }
  const places = all.copiesIn(output)
  expect(places).toEqual([['found', 0, 'it'], ['at']])
  expect(emptiedAt(output, places)).toEqual({ text: 'Go to 12 Mill Lane, Exampletown.', found: [{ why: 'near', it: null }], at: null })
  expect(output).toMatchObject({ found: [{ it: place }] })
  expect(emptiedAt(output, [[]])).toBeNull()
  expect(emptiedAt(output, [['gone', 0, 'it'], ['text', 'x']])).toEqual(output)
  expect(all.copiesIn('Northwind Lamps')).toEqual([])
})

test('nothing is a copy when no answer has anything', () => {
  for (const answer of [null, {}, [], { a: null, b: true }, 7] as Json[]) {
    const all = pieces(answer, [])
    expect([all.size, isCopy(ANSWER, all), all.without(ANSWER).hasLeft]).toEqual([0, false, false])
  }
})

test('a table of a hundred ways against a hundred thousand signs takes less than a second', () => {
  const rows = Array.from({ length: 625 }, (_, n) => ({ from: `Street ${n} of the first town`, to: `Road ${n * 7} of the second town`, meters: n * 100, seconds: n * 60 }))
  const all = pieces({ rows }, [])
  const text = 'The road goes on, and nobody knows Street of it. '.repeat(2_000)
  const began = performance.now()
  expect(all.counts(all.in({ text, last: 'Street 624 of the first town' }))).toBe(true)
  expect(performance.now() - began).toBeLessThan(1_000)
})
