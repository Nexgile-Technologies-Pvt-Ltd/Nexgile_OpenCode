/** Which fields of an answer have something in them, and when that has come to an end (#2215). */
import { describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/index.ts'
import { cameIn, type Count, counted, isGone, isOver, together } from '../came.ts'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
/** A Monday. */
const FROM = Date.parse('2027-01-04T00:00:00Z')
const came = (schema: unknown, value: Json) => Object.fromEntries(cameIn(schema as DataSchema, value))

describe('what came', () => {
  const ORDER = {
    type: 'object', required: ['id', 'state', 'pieces', 'lines', 'place'],
    properties: {
      id: { type: 'string' }, state: { type: 'string', enum: ['open'] }, pieces: { type: 'integer' }, note: { type: 'string' }, urgent: { type: 'boolean' }, due: { type: 'string', format: 'date', nullable: true },
      lines: { type: 'array', items: { type: 'object', required: ['sku'], properties: { sku: { type: 'string', minLength: 1 }, price: { type: 'string', format: 'decimal' }, tags: { type: 'array', items: { type: 'string' } } } } },
      place: { type: 'object', properties: { city: { type: 'string' } } }, buyer: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
    },
  }
  const all = { id: 'a', state: 'open', pieces: 0, note: 'x', urgent: false, due: '2027-01-31', lines: [{ sku: 's', price: '0', tags: ['t'] }], place: { city: 'Jena' }, buyer: { name: 'Ada' } }

  test('each field that can be empty, and none that is always there when the answer fits', () => {
    expect(came(ORDER, all)).toEqual({ id: true, note: true, urgent: true, due: true, lines: true, 'lines[].price': true, 'lines[].tags': true, 'place.city': true, buyer: true, 'buyer.name': true })
  })

  test('nothing is: no field, null, a text without a letter, an empty list. What belongs to something that is not there says nothing', () => {
    expect(came(ORDER, { id: ' ', state: 'open', pieces: 1, due: null, lines: [], place: {} })).toEqual({ id: false, note: false, urgent: false, due: false, lines: false, 'place.city': false, buyer: false })
  })

  test('one row of a list is enough', () => {
    expect(came(ORDER, { ...all, lines: [{ sku: 's' }, { sku: 't', price: '1' }] })).toMatchObject({ 'lines[].price': true, 'lines[].tags': false })
  })

  test('an answer that is a list, or one row or nothing', () => {
    const row = { type: 'object', properties: { name: { type: 'string' } } }
    expect([came({ type: 'array', items: row }, []), came({ type: 'array', items: row }, [{}])]).toEqual([{ '': false }, { '': true, '[].name': false }])
    expect([came({ ...row, nullable: true }, null), came({ ...row, nullable: true }, { name: 'x' })]).toEqual([{ '': false }, { '': true, name: true }])
    expect(came({ type: 'array', items: { type: 'string' } }, ['', 'x'])).toEqual({ '': true })
  })
})

/** One answer each `everyMs`, and whether the field is in it. */
function history(days: number, everyMs: number, isThere: (at: Date) => boolean, before?: Count, from = FROM): Count {
  let count = before
  for (let at = from; at < from + days * DAY; at += everyMs) count = counted(count, isThere(new Date(at)), new Date(at))
  return count!
}
/** After how many hours without the field it is told, when there is an answer each `everyMs`. Null: not within a week. */
function toldAfter(count: Count, everyMs: number, isList = false, from = FROM + 14 * DAY): number | null {
  let now = count
  for (let ms = 0; ms < 7 * DAY; ms += everyMs) {
    const at = new Date(from + ms)
    now = counted(now, false, at)
    if (isGone(now, at, isList)) return ms / HOUR
  }
  return null
}

describe('a field does not come any more', () => {
  const always = history(14, 10 * 60_000, () => true)

  test('after thirty answers and two hours, when it came in each one before', () => {
    expect(always).toMatchObject({ days: 14, missed: 0, since: null })
    expect(toldAfter(always, 10 * 60_000)).toBeCloseTo(29 / 6, 5)
    // many answers in a few minutes can be one load of another kind
    expect(toldAfter(always, 1_000)).toBe(2)
  })

  test('not in the first days, when nobody knows yet what is usual', () => {
    expect(toldAfter(history(2, 10 * 60_000, () => true), 10 * 60_000)).toBeNull()
    expect(toldAfter(history(3, 10 * 60_000, () => true), 10 * 60_000)).not.toBeNull()
  })

  test('the seldomer it came, the longer it takes: never by chance', () => {
    let at = 0
    const third = history(14, 10 * 60_000, () => at++ % 3 === 0)
    const hours = toldAfter(third, 10 * 60_000)!
    expect(hours).toBeGreaterThan(7)
    let seed = 7
    const random = () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647)
    let count: Count | undefined
    for (let i = 0; i < 200_000; i++) {
      const now = new Date(FROM + i * 60_000)
      count = counted(count, random() < 0.3, now)
      if (isGone(count, now, false)) throw new Error(`told after ${i} answers, and it is only seldom there`)
    }
  })

  test('a night and a weekend are usual: it has to be away twice as long as ever before', () => {
    const isOpen = (at: Date) => at.getUTCDay() % 6 !== 0 && at.getUTCHours() >= 8 && at.getUTCHours() < 18
    const office = history(14, 10 * 60_000, isOpen)
    expect(history(15, 10 * 60_000, isOpen).longestMs).toBe(62 * HOUR)
    let count = office
    for (let ms = 0; ms < 28 * DAY; ms += 10 * 60_000) {
      const at = new Date(FROM + 14 * DAY + ms)
      count = counted(count, isOpen(at), at)
      expect(isGone(count, at, true)).toBe(false)
    }
    // from the evening of a Friday
    const friday = FROM + 4 * DAY + 18 * HOUR + 14 * DAY
    expect(toldAfter(history(4.75, 10 * 60_000, isOpen, office, FROM + 14 * DAY), 10 * 60_000, true, friday)).toBeCloseTo(124, 5)
  })

  test('an empty list is no news in the first week', () => {
    const five = history(5, 10 * 60_000, () => true)
    expect([toldAfter(five, 10 * 60_000, true), toldAfter(five, 10 * 60_000, false)]).toEqual([null, expect.any(Number)])
  })

  test('it comes again: nothing is left of it, but the time that it was away', () => {
    const back = counted(history(1, 10 * 60_000, () => false, always, FROM + 14 * DAY), true, new Date(FROM + 15 * DAY))
    expect(back).toMatchObject({ missed: 0, since: null, mostMissed: 144, longestMs: DAY })
    expect(isGone(back, new Date(FROM + 15 * DAY), false)).toBe(false)
  })
})

test('a call that does not work: the better it went before, the fewer are enough', () => {
  const least = (good: number, bad: number) => {
    let count: Count | undefined
    for (let i = 0; i < good + bad; i++) count = counted(count, i % Math.round((good + bad) / (bad || 1)) !== 0 || bad === 0, new Date(FROM + i * 1_000))
    for (let missed = 1; missed < 200; missed++) if (isOver((count = counted(count, false, new Date(FROM + DAY))), 3)) return missed
    return null
  }
  expect([least(1_000, 0), least(30, 0), least(5, 0)]).toEqual([3, 6, 11])
  // one record of ten is odd anyway
  expect(least(900, 100)).toBeGreaterThan(8)
})

test('what several programs have counted comes together, in any parts', () => {
  const said = [true, true, false, false, true, false, false, false, true, true, false, false]
  const whole = said.reduce<Count | undefined>((count, one, i) => counted(count, one, new Date(FROM + i * HOUR)), undefined)!
  for (let cut = 1; cut < said.length; cut++) {
    const part = (from: number, to: number) => said.slice(from, to).reduce<Count | undefined>((count, one, i) => counted(count, one, new Date(FROM + (from + i) * HOUR)), undefined)!
    const { longestMs, mostMissed, ...both } = together(part(0, cut), part(cut, said.length), new Date(FROM + said.length * HOUR))
    const { longestMs: longest, mostMissed: most, ...one } = whole
    expect({ cut, both }).toEqual({ cut, both: one })
    // when it came again is known only within the time between two looks, so it is never taken for less
    expect(longestMs).toBeGreaterThanOrEqual(longest)
    expect(mostMissed).toBeGreaterThanOrEqual(most)
  }
})

test('what was long ago counts less and less, and its share stays', () => {
  let count: Count | undefined
  for (let i = 0; i < 20_000; i++) count = together(count, counted(undefined, i % 4 !== 0, new Date(FROM + i * 60_000)), new Date(FROM + i * 60_000))
  expect(count!.answers).toBeLessThanOrEqual(2_001)
  expect(count!.came / count!.answers).toBeCloseTo(0.75, 1)
})
