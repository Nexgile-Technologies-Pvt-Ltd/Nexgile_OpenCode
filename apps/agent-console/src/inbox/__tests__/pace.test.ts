import { expect, test } from 'bun:test'
import { paceOf } from '../pace.ts'

const times = (count: number, go: () => void): void => {
  for (let at = 0; at < count; at++) go()
}

test('ten in a row within three seconds each are told once', () => {
  const pace = paceOf()
  times(9, () => pace.yes(900))
  expect(pace.tells()).toBe(false)
  pace.yes(2999)
  expect(pace.tells()).toBe(true)
  times(40, () => pace.yes(900))
  expect(pace.tells()).toBe(false)
})

test('whoever looked at one of them, or said something else, begins anew', () => {
  const pace = paceOf()
  times(9, () => pace.yes(900))
  pace.yes(3000)
  times(9, () => pace.yes(900))
  expect(pace.tells()).toBe(false)
  pace.other()
  times(9, () => pace.yes(900))
  expect(pace.tells()).toBe(false)
  pace.yes(900)
  expect(pace.tells()).toBe(true)
})
