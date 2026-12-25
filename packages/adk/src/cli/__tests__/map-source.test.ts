import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'
import { saySteps } from '../map-source.ts'

const NAMES = { read: 'Reading the tables', compare: 'Comparing values' }
let said: string[]
const around = { tell: (line: string) => void said.push(line) }
beforeEach(() => {
  said = []
  setSystemTime(new Date('2027-01-04T09:00:00Z'))
})
afterEach(() => void setSystemTime())
const later = (ms: number) => setSystemTime(new Date(Date.now() + ms))

test('a work that is over soon says nothing, and a long one how far it is, in one line each time', () => {
  const report = saySteps(NAMES, around, { everyMs: 5_000 })
  report('read', 0, 3_000)
  later(4_000)
  report('compare', 0, 12)
  expect(said).toEqual([])
  later(1_000)
  report('compare', 50, 58_835)
  report('compare', 100, 58_835)
  later(4_999)
  report('compare', 150, 58_835)
  later(1)
  report('compare', 1_200, 58_835)
  expect(said).toEqual(['Comparing values: 50 of 58,835', 'Comparing values: 1,200 of 58,835'])
})

test('one that is long in any case also says each step', () => {
  const report = saySteps(NAMES, around, { everyMs: 10_000, eachStep: true })
  report('read', 0, 2)
  report('read', 1, 2)
  report('compare', 0, 1)
  expect(said).toEqual(['Reading the tables: 0 of 2', 'Comparing values: 0 of 1'])
})

test('with --json nobody hears it', () => {
  const report = saySteps(NAMES, {}, { everyMs: 0, eachStep: true })
  expect(() => report('read', 0, 2)).not.toThrow()
})
