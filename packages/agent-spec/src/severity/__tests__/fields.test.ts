/** What a person fills in for how bad a finding is (EVA-2): for the pages of Studio and of the Console. What a judge makes of it is tested in ../../judges. */
import { expect, test } from 'bun:test'
import { JudgeSeveritySchema } from '../../schema/index.ts'
import { isSingle, NAMED, notFurther, rangesOf, saysTheSame, severityFrom, severityWith, severityWithin, worseOf } from '../index.ts'

const LEVELS = { least: 1, goodFrom: 4 }
const YES = { least: 0, goodFrom: 1 }
const PERCENT = { least: 0, goodFrom: 90 }

test('whatever nobody named is low, and stands there as low', () => {
  expect(severityFrom({ critical: 2 }, LEVELS)).toEqual({ critical: 2, low: 3 })
  expect(severityFrom({ critical: 1, high: 2, medium: 3 }, LEVELS)).toEqual({ critical: 1, high: 2, medium: 3 })
  expect(severityFrom({}, YES)).toEqual({ low: 0 })
  expect([isSingle(YES), isSingle(LEVELS), isSingle(PERCENT)]).toEqual([true, false, false])
  // everything that comes out of it is what the format takes
  for (const scale of [LEVELS, YES, PERCENT]) expect(JudgeSeveritySchema.safeParse(severityFrom({}, scale)).success).toBe(true)
})

test('one field changes what comes after it, but not while somebody types', () => {
  expect(severityWith({ critical: 1, high: 2, medium: 3 }, 'critical', 2, LEVELS)).toEqual({ critical: 2, medium: 3 })
  expect(severityWith({ critical: 1, high: 2, medium: 3 }, 'high', undefined, LEVELS)).toEqual({ critical: 1, medium: 3 })
  expect(severityWith({ critical: 1, low: 3 }, 'critical', undefined, LEVELS)).toEqual({ low: 3 })
  const typed = severityWith({ high: 49, medium: 89 }, 'high', 95, PERCENT, { isTyped: true })
  expect([typed, notFurther(typed)]).toEqual([{ high: 95, medium: 89 }, 'medium'])
  expect(notFurther({ critical: 1, medium: 2, low: 3 })).toBeNull()
  expect(severityWith(undefined, 'medium', 2, LEVELS)).toEqual({ medium: 2, low: 3 })
})

test('of another scale only what can happen stays', () => {
  expect(severityWithin({ critical: 2, high: 3 }, { least: 1, goodFrom: 3 })).toEqual({ critical: 2 })
  expect(severityWithin({ critical: 49 }, YES)).toEqual({ low: 0 })
  expect(saysTheSame({ critical: 2 }, { critical: 2, low: 3 }, LEVELS)).toBe(true)
  expect(saysTheSame({ critical: 2 }, null, LEVELS)).toBe(false)
})

test('where two say something, the worse one counts for each result', () => {
  expect(worseOf({ critical: 1, medium: 3 }, { high: 2, low: 3 }, LEVELS)).toEqual({ critical: 1, high: 2, medium: 3 })
  expect(worseOf({ low: 3 }, null, LEVELS)).toEqual({ low: 3 })
  expect(worseOf(undefined, null, LEVELS)).toBeUndefined()
  // for whatever two of them: never better than one of the two
  const all = Array.from({ length: 4 ** 3 }, (_, at) => severityFrom(Object.fromEntries(NAMED.flatMap((word, place) => (Math.floor(at / 4 ** place) % 4 === 0 ? [] : [[word, Math.floor(at / 4 ** place) % 4]]))), LEVELS)).filter((one) => notFurther(one) === null)
  const words = (one: (typeof all)[number]) => [1, 2, 3].map((result) => rangesOf(one, LEVELS).find(({ from, to }) => result >= from && result <= to)!.severity)
  const rank = ['critical', 'high', 'medium', 'low']
  for (const a of all) for (const b of all) expect(words(worseOf(a, b, LEVELS)!)).toEqual(words(a).map((word, index) => rank[Math.min(rank.indexOf(word), rank.indexOf(words(b)[index]!))]) as ReturnType<typeof words>)
})
