import { describe, expect, test } from 'bun:test'
import { averageOf, type DayOfAgent, isUnder, type QualityWarning, scoreOn, warningsOf } from '../numbers.ts'

const day = (number: number): string => new Date(Date.UTC(2026, 10, 1 + number)).toISOString().slice(0, 10)
/** A day with these scores of single runs. */
const dayWith = (number: number, scores: number[], version = '1.0.0', more: Partial<DayOfAgent> = {}): DayOfAgent => ({
  day: day(number), version, judged: scores.length, sum: scores.reduce((sum, one) => sum + one, 0), squares: scores.reduce((sum, one) => sum + one * one, 0), waits: 0, installedAt: null, ...more,
})
const good = [5, 4, 5, 4, 5]
const bad = [2, 3, 2, 3, 2]
/** The same numbers in each run of the tests. */
function dice(seed: number): () => number {
  let state = seed
  return () => (state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32
}

describe('the scale that all judges share', () => {
  test('goes from 1 to 5, whatever the judge counts', () => {
    expect([[0, 0, 1], [1, 0, 1], [0, 0, 100], [90, 0, 100], [1, 1, 5], [4, 1, 5], [3, 0, 4]].map(([result, least, most]) => scoreOn(result!, { least: least!, most: most! }))).toEqual([1, 5, 1, 4.6, 1, 4, 4])
  })
  test('an average says how far it may lie from the truth by chance, and less so with more runs', () => {
    expect(averageOf([])).toBeNull()
    expect(averageOf([dayWith(0, []), dayWith(1, [])])).toBeNull()
    expect(averageOf([dayWith(0, [3])])).toEqual({ judged: 1, mean: 3, error: 0.5 })
    // four alike are still only four
    expect(averageOf([dayWith(0, [4, 4]), dayWith(1, [4, 4])])).toEqual({ judged: 4, mean: 4, error: 0.25 })
    const [few, many] = [averageOf([dayWith(0, [1, 5, 1, 5])])!, averageOf([dayWith(0, Array.from({ length: 400 }, (_, index) => (index % 2 === 0 ? 1 : 5)))])!]
    expect([few.mean, many.mean]).toEqual([3, 3])
    expect(few.error).toBeCloseTo(1.155, 3)
    expect(many.error).toBeCloseTo(0.1, 2)
  })
})

describe('the limit of the settings', () => {
  const said = (rows: DayOfAgent[], warnUnder?: number) => warningsOf(rows, { warnUnder }).map(({ why, day }) => [why, day])
  test('two bad days are enough, one of them is not, and without a limit nobody is warned', () => {
    const days = [dayWith(0, good), dayWith(1, good), dayWith(2, bad), dayWith(3, bad)]
    expect(said(days.slice(0, 2), 4)).toEqual([])
    expect(said(days.slice(0, 3), 4)).toEqual([])
    expect(warningsOf(days, { warnUnder: 4 })).toEqual([{ why: 'under', day: day(3), version: '1.0.0', days: 2, judged: 10, average: 2.4, limit: 4 }])
    expect(said(days)).toEqual([])
    expect(said(days, 2)).toEqual([])
  })
  test('an agent that was repaired is not told of any more, though the days before still weigh', () => {
    const days = [dayWith(0, bad), dayWith(1, bad), dayWith(2, good), dayWith(3, good)]
    expect(isUnder(days.slice(0, 2), 4)).not.toBeNull()
    expect(isUnder(days, 4)).toBeNull()
  })
  test('with three runs a day it looks at more days, and fewer than five runs say nothing', () => {
    expect(said([dayWith(0, [1, 1]), dayWith(1, [1, 1])], 4)).toEqual([])
    expect(said([dayWith(0, [1, 1]), dayWith(1, [1, 1]), dayWith(2, [1])], 4)).toEqual([['under', day(2)]])
    // a weekend without work lies between them
    expect(said([dayWith(0, [2, 2, 1]), dayWith(3, [2, 1, 2])], 4)).toEqual([['under', day(3)]])
    // runs of a month ago say nothing about today
    expect(said([dayWith(0, bad), dayWith(30, [1])], 4)).toEqual([])
    // nor does one day alone, however many of its runs were judged
    expect(said([dayWith(0, [...bad, ...bad])], 4)).toEqual([])
  })
  test('a little under the limit is told as soon as it cannot be chance', () => {
    const nearly = (count: number) => Array.from({ length: count }, (_, index) => (index % 10 < 9 ? 4 : 3))
    expect(said([dayWith(0, nearly(10)), dayWith(1, nearly(10))], 4)).toEqual([])
    expect(said([dayWith(0, nearly(100)), dayWith(1, nearly(100))], 4)).toEqual([['under', day(1)]])
  })
  test('a day on which the judges are not through yet says nothing', () => {
    expect(said([dayWith(0, bad), dayWith(1, bad, '1.0.0', { waits: 1 })], 4)).toEqual([])
    expect(said([dayWith(0, bad), dayWith(1, bad), dayWith(2, [], '1.0.0', { waits: 3 })], 4)).toEqual([['under', day(1)]])
  })
})

describe('a release', () => {
  const before = Array.from({ length: 7 }, (_, number) => dayWith(number, good))
  const fell = (rows: DayOfAgent[]) => warningsOf(rows, {}).map((one) => (one as Extract<QualityWarning, { why: 'fell' }>)).map(({ why, version, since, beforeVersion }) => [why, version, since, beforeVersion])
  test('that makes the work worse is told of within two days, with what it was before', () => {
    const rows = [...before, dayWith(7, bad, '1.1.0'), dayWith(8, bad, '1.1.0')]
    expect(warningsOf(rows, {})).toMatchObject([{ why: 'fell', day: day(8), version: '1.1.0', since: day(7), judged: 10, average: 2.4, before: 4.6, beforeVersion: '1.0.0' }])
    expect(warningsOf(rows, { warnUnder: 4 }).map(({ why }) => why)).toEqual(['under', 'fell'])
  })
  test('that changes nothing, or makes it a little worse or better, is not', () => {
    // of so many runs it is no chance that the last one is 0.4 lower, and still nobody has to get up for it
    const many = Array.from({ length: 100 }, (_, index) => (index % 10 < 6 ? 5 : 4))
    const lower = many.map((one) => one - 0.4)
    expect(fell([...before.map((_, number) => dayWith(number, many)), dayWith(7, lower, '1.1.0'), dayWith(8, lower, '1.1.0')])).toEqual([])
    for (const scores of [good, [5, 5, 5, 5, 5], [4, 4, 5, 4, 4]]) expect(fell([...before, dayWith(7, scores, '1.1.0'), dayWith(8, scores, '1.1.0')])).toEqual([])
  })
  test('is no matter any more when another one took its place, or after two weeks', () => {
    const worse = Array.from({ length: 5 }, (_, number) => dayWith(7 + number, bad, '1.1.0'))
    expect(fell([...before, ...worse])).toEqual([['fell', '1.1.0', day(7), '1.0.0']])
    expect(fell([...before, ...worse, dayWith(12, good, '1.2.0'), dayWith(13, good, '1.2.0')])).toEqual([])
    // back to the one before
    expect(fell([...before, ...worse, dayWith(12, good), dayWith(13, good)])).toEqual([])
    const long = Array.from({ length: 14 }, (_, number) => dayWith(7 + number, bad, '1.1.0'))
    expect(fell([...before, ...long])).toHaveLength(1)
    expect(fell([...before, ...long, dayWith(21, bad, '1.1.0')])).toEqual([])
  })
  test('three on one day are told apart by when they came', () => {
    const at = (hour: number) => ({ installedAt: new Date(Date.UTC(2026, 10, 8, hour)) })
    const three = [dayWith(7, good, '1.3.0', at(8)), dayWith(7, [4, 5], '1.1.0', at(10)), dayWith(7, bad, '1.2.0', at(12))]
    // the last one that came is the bad one, though its number is not the highest
    expect(fell([...before, ...three])).toEqual([['fell', '1.2.0', day(7), '1.1.0']])
    expect(fell([...before, ...three, dayWith(8, good, '1.2.0', at(12)), dayWith(9, good, '1.2.0', at(12))])).toEqual([])
  })
  test('the first one of an agent has nothing to be compared with', () => {
    expect(fell([dayWith(0, bad), dayWith(1, bad)])).toEqual([])
    expect(fell([dayWith(0, good.slice(0, 3)), dayWith(1, bad, '1.1.0')])).toEqual([])
    expect(warningsOf([], { warnUnder: 4 })).toEqual([])
  })
})

describe('30 made-up days', () => {
  const MONTHS = 200
  /** The day of the month on which somebody is warned first, or null. A release comes each week, and from the 21st on one can be worse. */
  function month(random: () => number, perDay: number, { usual = 4.6, worse = usual }: { usual?: number; worse?: number } = {}): number | null {
    const rows: DayOfAgent[] = []
    for (let number = 0; number < 44; number++) {
      const level = number >= 35 ? worse : usual
      const score = () => Math.min(5, Math.max(1, Math.round(level + 0.8 * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()))))
      rows.push(dayWith(number, Array.from({ length: perDay }, score), `1.${Math.floor(number / 7)}.0`))
      // two weeks were there before somebody switched it on
      if (number >= 14 && warningsOf(rows, { warnUnder: 4 }).length > 0) return number - 35
    }
    return null
  }
  test('an agent that stays as it is gives no warning: fewer than one month in a hundred has one, also with three runs a day', () => {
    for (const perDay of [3, 10, 50]) {
      const random = dice(perDay)
      const wrong = Array.from({ length: MONTHS }, () => month(random, perDay)).filter((one) => one !== null)
      expect({ perDay, wrong: wrong.length / MONTHS }).toEqual({ perDay, wrong: expect.any(Number) })
      expect(wrong.length / MONTHS).toBeLessThan(0.01 + 1e-9)
    }
  })
  test('one that is made worse on purpose gives it within two days', () => {
    for (const [perDay, share] of [[5, 0.97], [10, 0.99], [50, 0.99]] as const) {
      const random = dice(perDay + 7)
      const days = Array.from({ length: MONTHS }, () => month(random, perDay, { worse: 2.6 }))
      expect(days.filter((one) => one !== null && one >= 0 && one <= 1).length / MONTHS).toBeGreaterThanOrEqual(share)
    }
  })
})
