import { describe, expect, test } from 'bun:test'
import { otherReadings } from '../other-reading.ts'

const day = { path: ['day'], kind: 'day' as const, written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing' as const, by: null, writtenOn: null }
const weight = { path: ['weight'], kind: 'number' as const, written: '1.234', took: '1234', other: '1.234', tells: 'nothing' as const, by: null, writtenOn: null }
const view = { agent: 'clerk', takesBack: false, input: { id: 'R-1', day: '2027-04-03', weight: '1234' }, twoWays: [day, weight], unread: [] }

test('the other day and the other number, as people read them, with the whole input', () => {
  expect(otherReadings(view, 'en')).toEqual([
    { kind: 'reading', written: '03/04/2027', value: '4 March 2027', wanted: { id: 'R-1', day: '2027-03-04', weight: '1234' } },
    { kind: 'reading', written: '1.234', value: '1.234', wanted: { id: 'R-1', day: '2027-04-03', weight: '1.234' } },
  ])
  expect(otherReadings(view, 'de').map(({ value }) => value)).toEqual(['4. März 2027', '1,234'])
})

test('"tomorrow" in a letter of Friday: the day that the writer meant', () => {
  const tomorrow = { ...day, written: 'tomorrow', took: '2027-01-05', other: '2027-01-02', tells: 'text' as const, writtenOn: '2027-01-01' }
  expect(otherReadings({ ...view, input: { day: '2027-01-05' }, twoWays: [tomorrow] }, 'en')).toEqual([{ kind: 'reading', written: 'tomorrow', value: '2 January 2027', wanted: { day: '2027-01-02' } }])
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

describe('an address that the agent has read nowhere', () => {
  const unread = { path: ['to', '1'], address: 'anna@hill.test', near: ['anna@hil.test'] }
  const mail = { agent: 'clerk', takesBack: false, input: { to: ['ben@hil.test', 'Anna Berg <Anna@hill.test>'], title: 'Hello' }, twoWays: [], unread: [unread] }

  test('gives way to the one that it has read, in its place in the list and with the name before it', () => {
    expect(otherReadings(mail, 'en')).toEqual([
      { kind: 'address', written: 'anna@hill.test', value: 'anna@hil.test', wanted: { to: ['ben@hil.test', 'Anna Berg <anna@hil.test>'], title: 'Hello' } },
    ])
    expect(otherReadings({ ...mail, input: { contact: { email: 'anna@hill.test' } }, unread: [{ ...unread, path: ['contact', 'email'] }] }, 'de')[0]!.wanted).toEqual({ contact: { email: 'anna@hil.test' } })
  })

  test('two that are like it are two buttons, and none where nothing is like it or nobody could take it', () => {
    expect(otherReadings({ ...mail, unread: [{ ...unread, near: ['anna@hil.test', 'anne@hill.test'] }] }, 'en').map(({ value }) => value)).toEqual(['anna@hil.test', 'anne@hill.test'])
    expect(otherReadings({ ...mail, unread: [{ ...unread, near: [] }] }, 'en')).toEqual([])
    expect(otherReadings({ ...mail, agent: null }, 'en')).toEqual([])
    expect(otherReadings({ ...mail, unread: [{ ...unread, path: ['to', '7'] }] }, 'en')).toEqual([])
  })
})
