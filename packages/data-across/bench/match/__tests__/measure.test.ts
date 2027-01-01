import { expect, test } from 'bun:test'
import { makeLists, measure } from '../../index.ts'

/** The borders are set from these lists, so they are measured again with each change: 4,000 and 4,000 records of five countries, 3,000 of them in both. */
test.each([1, 2, 3])('list %d: of the sure pairs at least 99 of 100 are right, and at least 95 of 100 are found', (seed) => {
  const { measured } = measure(makeLists({ seed }))
  expect(measured.precision).toBeGreaterThanOrEqual(0.99)
  expect(measured.recall).toBeGreaterThanOrEqual(0.95)
  expect(measured.sure).toBeGreaterThan(measured.truth * 0.9)
  // what somebody has to look at is a morning, and no month
  expect(measured.look).toBeLessThan(measured.truth * 0.06)
  expect(measured.ms).toBeLessThan(10_000)
})
test('people with a day of birth: as sure as it gets', () => {
  const { measured } = measure(makeLists({ seed: 21, people: 1, withBorn: true }))
  expect(measured.precision).toBeGreaterThanOrEqual(0.998)
  expect(measured.recall).toBeGreaterThanOrEqual(0.98)
})
test('the same number makes the same lists, and no key says to which it belongs', () => {
  const [one, two] = [makeLists({ seed: 5, left: 50, right: 50, both: 30 }), makeLists({ seed: 5, left: 50, right: 50, both: 30 })]
  expect(one).toEqual(two)
  expect(one.left.filter(([key]) => one.truth.get(key)?.slice(2) === key.slice(2)).length).toBeLessThan(5)
})
