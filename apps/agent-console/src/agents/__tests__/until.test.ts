/** The end of a pause, as somebody writes it. */
import { expect, test } from 'bun:test'
import { readUntil } from '../until.ts'

const BERLIN = 'Europe/Berlin'
const NOW = Date.parse('2027-01-04T09:00:00Z')
const read = (wall: string, isSet = true): unknown => readUntil({ isSet, wall }, NOW, BERLIN)

test('without an end it holds until somebody takes it away, whatever stands in the field', () => {
  expect(read('', false)).toEqual({ until: null })
  expect(read('2020-01-01T00:00', false)).toEqual({ until: null })
})

test('a day and a time on the clock of the area', () => {
  expect(read('2027-01-04T10:01')).toEqual({ until: '2027-01-04T09:01:00.000Z' })
  expect(read('2027-07-10T06:00')).toEqual({ until: '2027-07-10T04:00:00.000Z' })
})

test('what the Runtime would refuse is said before', () => {
  expect(read('')).toEqual({ wrong: 'agents.stop.until.missing' })
  expect(read('2027-01-04T10:00')).toEqual({ wrong: 'agents.stop.until.past' })
  expect(read('2028-01-05T10:00')).toEqual({ until: '2028-01-05T09:00:00.000Z' })
  expect(read('2028-01-05T10:01')).toEqual({ wrong: 'agents.stop.until.far' })
})
