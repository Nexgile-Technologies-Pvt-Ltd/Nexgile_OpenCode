/** When the Owners hear that a hosted Runtime comes near its limits (RDY-8): once at 80 and once at 100 of a hundred, and not each time that a number goes up and down around the line. */
import { expect, test } from 'bun:test'
import type { StudioHostedUse } from '@nexgile/platform-client'
import { crossings } from '../used.ts'

const HOUR = 3_600_000
const NONE = { runs: null, storage: null, people: null, calls: null } satisfies Record<StudioHostedUse, null>

/** What people hear of the storage, look by look. `null`: nobody could say how much there is. */
function heard(looks: ReadonlyArray<[atHour: number, percent: number | null]>): Array<number | null> {
  let told: Parameters<typeof crossings>[0] = {}
  return looks.map(([at, storage]) => {
    const { told: next, news } = crossings(told, { ...NONE, storage }, Date.UTC(2027, 0, 1) + at * HOUR)
    told = next
    expect(news.length).toBeLessThan(2)
    return news[0]?.level ?? null
  })
}

test('once at 80 and once at 100, however often it is looked at', () => {
  expect(heard([[0, 79], [1, 80], [2, 80], [3, 95], [4, 99], [5, 100], [6, 100], [7, 130]])).toEqual([null, 80, null, null, null, 100, null, null])
})

test('at once at 100 when it was never at 80 before, and then nothing at 80', () => {
  expect(heard([[0, 10], [1, 101], [2, 85], [3, 100]])).toEqual([null, 100, null, null])
})

test('around the line it is no news, also not days later, and well below it for a day it is', () => {
  expect(heard([[0, 80], [30, 79], [60, 81], [90, 70], [120, 80]])).toEqual([80, null, null, null, null])
  expect(heard([[0, 80], [5, 20], [10, 80]])).toEqual([80, null, null])
  expect(heard([[0, 80], [25, 69], [26, 80]])).toEqual([80, null, 80])
})

test('that nobody can say it is no reason to say it again', () => {
  expect(heard([[0, 90], [40, null], [80, 90]])).toEqual([80, null, null])
})

test('each limit for itself', () => {
  const { told, news } = crossings({}, { runs: 100, storage: 12, people: 82, calls: null }, Date.UTC(2027, 0, 1))
  expect(news).toEqual([{ what: 'runs', level: 100 }, { what: 'people', level: 80 }])
  expect(Object.keys(told).sort()).toEqual(['people', 'runs'])
})
