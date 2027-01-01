/** ACR-9 (#2464): who asks a source next. Without a database: what the line of a source says goes in, and who gets a place comes out. */
import { describe, expect, test } from 'bun:test'
import type { DataPeopleOnly } from '@nexgile/platform-client'
import { beforeIt, hourIsFull, onlyPeopleUntil, placesNow, placesOfPerson, placesOfPrograms, PROGRAM_WAITS_MS, slowerBy, type TurnRow, whoIsNext, withWork, workOfHour } from '../turns-order.ts'
import { decide, NoTurn, type Wants } from '../turns.ts'
import type { Line } from '../turns-store.ts'

const AT = Date.UTC(2026, 11, 7, 9, 30) // a Monday
let asked = 0
/** Each one asked later than the one before it in the file. */
const turn = (id: string, userId: string | null, more: Partial<TurnRow> = {}): TurnRow => ({ id, userId, isProgram: false, askedAt: AT + ++asked, tookAt: null, ...more })
const program = (id: string, more: Partial<TurnRow> = {}): TurnRow => turn(id, null, { isProgram: true, ...more })
const holds = { tookAt: AT - 1_000 }
const next = (turns: readonly TurnRow[], atOnce: number, isSlow = false, only?: number, now = AT): string[] => whoIsNext(turns, { places: placesNow(atOnce, isSlow), isSlow, now }, only).map(({ id }) => id)

describe('who is next', () => {
  test('people come before programs, whoever asked first', () => {
    expect(next([program('p1'), program('p2'), turn('a', 'anna'), turn('b', 'ben')], 2)).toEqual(['a', 'b'])
    expect(next([program('p1'), turn('a', 'anna'), program('p2')], 6)).toEqual(['a', 'p1', 'p2'])
  })

  test('somebody who asks ten things at once stands behind somebody who asks one', () => {
    const ten = Array.from({ length: 10 }, (_, n) => turn(`a${n}`, 'anna'))
    const line = [...ten, turn('b', 'ben'), turn('c', 'cleo')]
    expect(next(line, 4)).toEqual(['a0', 'b', 'c', 'a1'])
    expect(beforeIt(line, 'b')).toBe(1)
    expect(beforeIt(line, 'a9')).toBe(11)
  })

  test('what somebody runs already counts for the place of their next question', () => {
    expect(next([turn('a0', 'anna', holds), turn('a1', 'anna'), turn('b', 'ben')], 2)).toEqual(['b'])
  })

  test('nobody has all places, and a person never more than three', () => {
    const ten = Array.from({ length: 10 }, (_, n) => turn(`a${n}`, 'anna'))
    for (const [places, most] of [[1, 1], [2, 1], [3, 2], [4, 3], [6, 3], [50, 3]] as const) {
      expect(placesOfPerson(places)).toBe(most)
      expect(next(ten, places)).toHaveLength(most)
    }
  })

  test('programs leave one place for people, and never stop for ever where there is one place alone', () => {
    const many = Array.from({ length: 20 }, (_, n) => program(`p${n}`))
    expect(next(many, 6)).toHaveLength(5)
    expect(next(many, 2)).toHaveLength(1)
    expect(next(many, 1)).toHaveLength(1)
    expect(next([...many, turn('a', 'anna')], 1)).toEqual(['a'])
    // five of them run, and somebody comes: the sixth place is there for them at once
    expect(next([...many.slice(0, 5).map((one) => ({ ...one, ...holds })), ...many.slice(5), turn('a', 'anna')], 6)).toEqual(['a'])
  })

  test('a program that has waited for ten seconds gets one place, also while people ask without a pause', () => {
    const people = Array.from({ length: 50 }, (_, n) => turn(`a${n}`, `person-${n}`))
    const due = Array.from({ length: 20 }, (_, n) => program(`p${n}`))
    const first = due[0]!.askedAt
    const at = (now: number, all: readonly TurnRow[] = [...people, ...due], places = 4, isSlow = false): string[] => next(all, places, isSlow, undefined, now)
    expect(at(first + PROGRAM_WAITS_MS - 1)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(at(first + PROGRAM_WAITS_MS)).toEqual(['p0', 'a0', 'a1', 'a2'])
    // never a second one beside it, so 200 that are due do not stand before people
    expect(at(first + 60_000)).toEqual(['p0', 'a0', 'a1', 'a2'])
    const runs = [{ ...due[0]!, ...holds }, ...people.slice(0, 2).map((one) => ({ ...one, ...holds })), ...people.slice(2), ...due.slice(1)]
    expect(at(first + 60_000, runs)).toEqual(['a2'])
    // the one place of a source is for people as long as they ask
    expect(at(first + 60_000, undefined, 1)).toEqual(['a0'])
    expect(at(first + 60_000, undefined, 2, true)).toEqual(['a0'])
    expect(at(first + 60_000, undefined, 4, true)).toEqual(['p0', 'a0'])
  })

  test('two people who may have been given other rights have a line of their own each, and the orders of one person are one', () => {
    const own = (id: string, userId: string) => turn(id, userId, { isProgram: true })
    expect(next([own('a0', 'anna'), own('a1', 'anna'), own('b0', 'ben')], 3)).toEqual(['a0', 'b0'])
  })

  test('a source that is slower gets half, and one program at most', () => {
    expect([placesNow(6, true), placesNow(3, true), placesNow(1, true)]).toEqual([3, 1, 1])
    expect(placesOfPrograms(3, true)).toBe(1)
    const line = [program('p1'), program('p2'), turn('a', 'anna'), turn('b', 'ben')]
    expect(next(line, 6, true)).toEqual(['a', 'b', 'p1'])
    // nothing that runs is stopped: nobody new comes until it is below the half
    expect(next([...['x', 'y', 'z'].map((id) => turn(id, id, holds)), turn('a', 'anna')], 6, true)).toEqual([])
  })

  test('the order does not depend on how the rows come', () => {
    const line = [...Array.from({ length: 12 }, (_, n) => turn(`t${n}`, `u${n % 4}`, n % 5 === 0 ? holds : {})), program('p')]
    const wanted = next(line, 8)
    for (let n = 1; n < line.length; n++) expect(next([...line.slice(n), ...line.slice(0, n)], 8)).toEqual(wanted)
  })

  test('two that asked in the same moment have an order all the same', () => {
    const [a, b] = [turn('b', 'ben', { askedAt: AT }), turn('a', 'anna', { askedAt: AT })]
    expect([next([a, b], 1), next([b, a], 1)]).toEqual([['a'], ['a']])
  })

  test('whoever has a place, or is not there, does not wait', () => {
    expect(beforeIt([turn('a', 'anna', holds)], 'a')).toBeNull()
    expect(beforeIt([], 'a')).toBeNull()
  })
})

describe('the work of an hour', () => {
  const MINUTE = 60_000
  test('two questions of a minute at the same time are two minutes', () => {
    const work = withWork(withWork({}, AT, MINUTE), AT, MINUTE)
    expect(workOfHour(work, AT)).toBe(2 * MINUTE)
    expect(Object.keys(work)).toHaveLength(1)
  })
  test('what is older than an hour is left out, and goes', () => {
    const work = withWork({}, AT, MINUTE)
    expect(workOfHour(work, AT + 59 * MINUTE)).toBe(MINUTE)
    expect(workOfHour(work, AT + 60 * MINUTE)).toBe(0)
    expect(Object.keys(withWork(work, AT + 61 * MINUTE, 5))).toHaveLength(1)
  })
  test('people get all of it and programs three quarters', () => {
    const at = (ms: number, isProgram: boolean, runningMs = 0) => hourIsFull(withWork({}, AT, ms), { hourMinutes: 10, isProgram, runningMs, at: AT })
    expect([at(7 * MINUTE, true), at(7 * MINUTE, false)]).toEqual([null, null])
    expect([at(7.5 * MINUTE, true) === null, at(7.5 * MINUTE, false)]).toEqual([false, null])
    expect(at(10 * MINUTE, false)).not.toBeNull()
    // what runs now counts as well
    expect(at(6 * MINUTE, false, 4 * MINUTE)).not.toBeNull()
  })
  test('says when the first of it is older than an hour', () => {
    const work = withWork(withWork({}, AT - 30 * MINUTE, 6 * MINUTE), AT, 5 * MINUTE)
    expect(hourIsFull(work, { hourMinutes: 10, isProgram: false, runningMs: 0, at: AT })).toBe(AT + 30 * MINUTE)
    expect(hourIsFull(work, { hourMinutes: 4, isProgram: false, runningMs: 0, at: AT })).toBe(AT + 60 * MINUTE)
  })
  test('without a limit it is never full', () => {
    expect(hourIsFull(withWork({}, AT, 1e9), { hourMinutes: null, isProgram: true, runningMs: 1e9, at: AT })).toBeNull()
  })
})

describe('whether it is slow', () => {
  const some = (count: number, ms: number, usualMs: number) => Array.from({ length: count }, () => ({ ms, usualMs }))
  test('three times slower and more than two seconds, of at least five questions', () => {
    expect(slowerBy(some(5, 6_000, 1_000), false)).toBe(6)
    expect(slowerBy(some(4, 6_000, 1_000), false)).toBeNull()
    expect(slowerBy(some(5, 2_900, 1_000), false)).toBeNull()
    // five times slower than five thousandths of a second is nothing that somebody notices
    expect(slowerBy(some(9, 25, 5), false)).toBeNull()
  })
  test('is over when it is twice as slow at most, so it does not go to and fro', () => {
    expect(slowerBy(some(5, 2_500, 1_000), true)).toBe(2.5)
    expect(slowerBy(some(5, 2_500, 1_000), false)).toBeNull()
    expect(slowerBy(some(5, 1_900, 1_000), true)).toBeNull()
  })
  test('one large question is not a slow source', () => {
    expect(slowerBy([...some(4, 900, 1_000), { ms: 90_000, usualMs: 1_000 }], false)).toBeNull()
  })
  test('a source whose usual time is nothing divides by nothing', () => {
    expect(slowerBy(some(5, 3_000, 0), false)).toBe(3_000)
  })
})

describe('hours for people alone', () => {
  const hours = (more: Partial<DataPeopleOnly> = {}): DataPeopleOnly => ({ days: [1, 2, 3, 4, 5], from: '08:00', to: '12:00', timeZone: 'Europe/Berlin', ...more })
  const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 11, day, hour, minute)
  test('hold from the first minute to the last one, in the zone of the company', () => {
    // 09:30 UTC is 10:30 in Berlin
    expect(onlyPeopleUntil(hours(), AT)).toBe(at(7, 11))
    expect(onlyPeopleUntil(hours(), at(7, 7))).toBe(at(7, 11))
    expect(onlyPeopleUntil(hours(), at(7, 6, 59))).toBeNull()
    expect(onlyPeopleUntil(hours(), at(7, 11))).toBeNull()
    // a Saturday
    expect(onlyPeopleUntil(hours(), at(12, 9))).toBeNull()
  })
  test('go over midnight, and belong to the day on which they begin', () => {
    const night = hours({ days: [5], from: '22:00', to: '03:00', timeZone: 'UTC' })
    expect(onlyPeopleUntil(night, at(11, 23))).toBe(at(12, 3))
    expect(onlyPeopleUntil(night, at(12, 2, 59))).toBe(at(12, 3))
    expect(onlyPeopleUntil(night, at(12, 3))).toBeNull()
    expect(onlyPeopleUntil(night, at(12, 23))).toBeNull()
  })
  test('the same time twice is the whole day', () => {
    const whole = hours({ days: [1], from: '00:00', to: '00:00', timeZone: 'UTC' })
    expect(onlyPeopleUntil(whole, at(7, 0))).toBe(at(8, 0))
    expect(onlyPeopleUntil(whole, at(7, 23, 59))).toBe(at(8, 0))
    expect(onlyPeopleUntil(whole, at(8, 0))).toBeNull()
  })
  test('there are none', () => expect(onlyPeopleUntil(null, AT)).toBeNull())
})

describe('what becomes of those that wait here', () => {
  const line = (more: Partial<Line> = {}): Line => ({ budget: { atOnce: 2, hourMinutes: null, peopleOnly: null }, turns: [], work: {}, awaySince: null, triedAt: null, slowSince: null, slowTimes: null, lookedAt: null, now: AT, ...more })
  const wants = (id: string, more: Partial<Wants> = {}): Wants => ({ orgId: 'o', connectionId: 'c', id, userId: id, isProgram: false, limitMs: 60_000, waitMs: 60_000, ...more })
  const whyOf = (found: ReturnType<typeof decide>) => found.refused.map(({ id, why }) => [id, why.why, why.until])

  test('a copy takes places for its own alone, and leaves those of the others free', () => {
    const turns = [turn('theirs', 'x'), turn('mine', 'y'), turn('mine2', 'z')]
    expect(decide(line({ turns }), [wants('mine', { userId: 'y' }), wants('mine2', { userId: 'z' })], AT).next).toEqual(['mine'])
  })
  test('one whose place was taken with a look that got lost has it', () => {
    const turns = [turn('mine', 'y', holds)]
    expect(decide(line({ turns }), [wants('mine')], AT).next).toEqual(['mine'])
  })
  test('a source that is away is tried by one question in half a minute, and everybody else hears when that is', () => {
    const turns = [turn('a', 'a'), turn('b', 'b'), program('p')]
    const all = [wants('a'), wants('b'), wants('p', { userId: null, isProgram: true })]
    const early = decide(line({ turns, awaySince: AT - 90_000, triedAt: AT - 10_000 }), all, AT)
    expect([early.next, whyOf(early)]).toEqual([[], ['a', 'b', 'p'].map((id) => [id, 'away', AT + 20_000])])
    // the others wait for what comes of the try
    const tried = decide(line({ turns, awaySince: AT - 90_000, triedAt: AT - 30_000 }), all, AT)
    expect([tried.next, tried.isTry, whyOf(tried)]).toEqual([['a'], true, []])
  })
  test('the others wait for a try of any copy for 5 seconds at most, and hear it when it found nothing', () => {
    const at = (ms: number, tookAt: number | null = AT - ms) => decide(line({ turns: [turn('theirs', 'x', { tookAt }), turn('b', 'b')], awaySince: AT - 90_000, triedAt: AT - ms }), [wants('b')], AT)
    expect([at(1_000).next, at(1_000).refused]).toEqual([[], []])
    expect(whyOf(at(5_000))).toEqual([['b', 'away', AT + 25_000]])
    // what runs since before is no try
    expect(whyOf(at(1_000, AT - 2_000))).toEqual([['b', 'away', AT + 29_000]])
    const over = decide(line({ turns: [turn('b', 'b')], awaySince: AT - 90_000, triedAt: AT - 1_000 }), [wants('b')], AT)
    expect(whyOf(over)).toEqual([['b', 'away', AT + 29_000]])
  })
  test('a check waits for the next try, and is not refused', () => {
    const turns = [turn('a', 'a')]
    const found = decide(line({ turns, awaySince: AT - 90_000, triedAt: AT - 10_000 }), [wants('a', { waitsWhileAway: true })], AT)
    expect([found.next, found.refused]).toEqual([[], []])
  })
  test('programs are refused in the hours of the people, with the time when these are over, and people are not', () => {
    const budget = { atOnce: 2, hourMinutes: null, peopleOnly: { days: [1], from: '08:00', to: '12:00', timeZone: 'UTC' } }
    const turns = [program('p'), turn('a', 'a')]
    const found = decide(line({ budget, turns }), [wants('p', { userId: null, isProgram: true }), wants('a')], AT)
    expect([found.next, whyOf(found)]).toEqual([['a'], [['p', 'people_only', Date.UTC(2026, 11, 7, 12)]]])
  })
  test('a program of another copy that may not ask now takes no place from a person here', () => {
    const budget = { atOnce: 1, hourMinutes: 10, peopleOnly: null }
    const turns = [turn('a', 'a')]
    expect(decide(line({ budget, turns: [program('p'), ...turns], work: withWork({}, AT, 8 * 60_000) }), [wants('a')], AT).next).toEqual(['a'])
  })
  test('a full hour is said with the time when there is some left', () => {
    const budget = { atOnce: 2, hourMinutes: 1, peopleOnly: null }
    const found = decide(line({ budget, turns: [turn('a', 'a')], work: withWork({}, AT, 60_000) }), [wants('a')], AT)
    expect([found.next, whyOf(found)]).toEqual([[], [['a', 'hour', AT + 3_600_000]]])
    expect(found.refused[0]!.why).toBeInstanceOf(NoTurn)
  })
  test('one that has its place is not refused any more, whatever changed', () => {
    const budget = { atOnce: 1, hourMinutes: 1, peopleOnly: null }
    const found = decide(line({ budget, turns: [turn('a', 'a', holds)], work: withWork({}, AT, 60_000), awaySince: AT }), [wants('a')], AT)
    expect([found.next, found.refused]).toEqual([['a'], []])
  })
  test('what was found out long ago about a slow source says nothing any more', () => {
    const turns = ['a', 'b', 'c', 'd'].map((id) => turn(id, id))
    const mine = turns.map(({ id }) => wants(id))
    const budget = { atOnce: 4, hourMinutes: null, peopleOnly: null }
    expect(decide(line({ budget, turns, slowSince: AT - 60_000, slowTimes: 4, lookedAt: AT - 30_000 }), mine, AT).next).toHaveLength(2)
    expect(decide(line({ budget, turns, slowSince: AT - 3_600_000, slowTimes: 4, lookedAt: AT - 16 * 60_000 }), mine, AT).next).toHaveLength(4)
  })
})
