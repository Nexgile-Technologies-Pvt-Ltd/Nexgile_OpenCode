import { expect, test } from 'bun:test'
import { otherReadings } from '../other-reading.ts'

const day = { path: ['day'], kind: 'day' as const, written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing' as const, by: null, writtenOn: null }
const weight = { path: ['weight'], kind: 'number' as const, written: '1.234', took: '1234', other: '1.234', tells: 'nothing' as const, by: null, writtenOn: null }
const view = { agent: 'clerk', takesBack: false, input: { id: 'R-1', day: '2027-04-03', weight: '1234' }, twoWays: [day, weight] }

test('the other day and the other number, as people read them, with the whole input', () => {
  expect(otherReadings(view, 'en')).toEqual([
    { written: '03/04/2027', value: '4 March 2027', wanted: { id: 'R-1', day: '2027-03-04', weight: '1234' } },
    { written: '1.234', value: '1.234', wanted: { id: 'R-1', day: '2027-04-03', weight: '1.234' } },
  ])
  expect(otherReadings(view, 'de').map(({ value }) => value)).toEqual(['4. März 2027', '1,234'])
})

test('"tomorrow" in a letter of Friday: the day that the writer meant', () => {
  const tomorrow = { ...day, written: 'tomorrow', took: '2027-01-05', other: '2027-01-02', tells: 'text' as const, writtenOn: '2027-01-01' }
  expect(otherReadings({ ...view, input: { day: '2027-01-05' }, twoWays: [tomorrow] }, 'en')).toEqual([{ written: 'tomorrow', value: '2 January 2027', wanted: { day: '2027-01-02' } }])
})

test('a number stays one, and what is taken away stays below nothing', () => {
  expect(otherReadings({ ...view, input: { weight: 1234 }, twoWays: [weight] }, 'en')[0]!.wanted).toEqual({ weight: 1.234 })
  expect(otherReadings({ ...view, input: { weight: '-1234' }, twoWays: [weight] }, 'de')[0]).toMatchObject({ value: '-1,234', wanted: { weight: '-1.234' } })
})

test('none where nobody could take it, in a list, and where the field says more than the day', () => {
  expect(otherReadings({ ...view, agent: null }, 'en')).toEqual([])
  expect(otherReadings({ ...view, takesBack: true }, 'en')).toEqual([])
  expect(otherReadings({ ...view, input: { lines: [{ day: '2027-04-03' }] }, twoWays: [{ ...day, path: ['lines', '0', 'day'] }] }, 'en')).toEqual([])
  expect(otherReadings({ ...view, input: { day: '2027-04-03T10:00:00Z' }, twoWays: [day] }, 'en')).toEqual([])
})
