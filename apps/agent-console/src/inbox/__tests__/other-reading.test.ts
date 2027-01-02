import { describe, expect, test } from 'bun:test'
import { otherReadings } from '../other-reading.ts'

const day = { path: ['day'], kind: 'day' as const, written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing' as const, by: null, writtenOn: null, timeZone: null }
const weight = { path: ['weight'], kind: 'number' as const, written: '1.234', took: '1234', other: '1.234', tells: 'nothing' as const, by: null, writtenOn: null, timeZone: null }
const view = { agent: 'clerk', takesBack: false, input: { id: 'R-1', day: '2027-04-03', weight: '1234' }, twoWays: [day, weight], unread: [], cameIn: null, nobodyReads: [] }

test('the other day and the other number, as people read them, with the whole input', () => {
  expect(otherReadings(view, 'en')).toEqual([
    { kind: 'reading', written: '03/04/2027', value: '4 March 2027', along: [], wanted: { id: 'R-1', day: '2027-03-04', weight: '1234' } },
    { kind: 'reading', written: '1.234', value: '1.234', along: [], wanted: { id: 'R-1', day: '2027-04-03', weight: '1.234' } },
  ])
  expect(otherReadings(view, 'de').map(({ value }) => value)).toEqual(['4. März 2027', '1,234'])
})

test('"tomorrow" in a letter of Friday: the day that the writer meant', () => {
  const tomorrow = { ...day, written: 'tomorrow', took: '2027-01-05', other: '2027-01-02', tells: 'text' as const, writtenOn: '2027-01-01' }
  expect(otherReadings({ ...view, input: { day: '2027-01-05' }, twoWays: [tomorrow] }, 'en')).toEqual([{ kind: 'reading', written: 'tomorrow', value: '2 January 2027', along: [], wanted: { day: '2027-01-02' } }])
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
  const unread = { path: ['to', '1'], address: 'anna@hill.test', near: ['anna@hil.test'], phone: null }
  const mail = { agent: 'clerk', takesBack: false, input: { to: ['ben@hil.test', 'Anna Berg <Anna@hill.test>'], title: 'Hello' }, twoWays: [], cameIn: null, nobodyReads: [], unread: [unread] }

  test('gives way to the one that it has read, in its place in the list and with the name before it', () => {
    expect(otherReadings(mail, 'en')).toEqual([
      { kind: 'address', written: 'anna@hill.test', value: 'anna@hil.test', along: [], wanted: { to: ['ben@hil.test', 'Anna Berg <anna@hil.test>'], title: 'Hello' } },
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

const from = { path: ['from'], kind: 'moment' as const, written: '3 pm', took: '2027-01-08T16:00:00+01:00', other: '2027-01-08T15:00:00+01:00', tells: 'text' as const, by: null, writtenOn: null, timeZone: 'Europe/Berlin' }
const THREE = '2027-01-08T15:00:00+01:00'
const timesOf = (input: Record<string, unknown>, twoWays = [from]) => otherReadings({ ...view, input, twoWays }, 'en').map(({ value, along, wanted }) => [value, along, wanted])

test('"at 3 pm" by the clock of Greenwich: the hour that the writer meant, and the end goes along', () => {
  expect(otherReadings({ ...view, input: { id: 'R-1', from: '2027-01-08T15:00:00Z' }, twoWays: [from] }, 'en')).toEqual([{ kind: 'reading', written: '3 pm', value: '8 January 2027 at 15:00', along: [], wanted: { id: 'R-1', from: THREE } }])
  expect(otherReadings({ ...view, input: { from: '2027-01-08T15:00:00Z' }, twoWays: [from] }, 'de')[0]!.value).toBe('8. Januar 2027 um 15:00')
  // what was before it, and what is another day, was not counted from it
  expect(timesOf({ made: '2027-01-08T08:00:00Z', from: '2027-01-08T15:00:00Z', until: '2027-01-08T15:45:00.000Z', next: '2027-01-15T15:00:00Z', day: '2027-01-08' })).toEqual([
    ['8 January 2027 at 15:00', [['until']], { made: '2027-01-08T08:00:00Z', from: THREE, until: '2027-01-08T15:45:00+01:00', next: '2027-01-15T15:00:00Z', day: '2027-01-08' }],
  ])
})

test('one button for all that are wrong by the same hours, in lists too, and one of its own for each other mistake', () => {
  const until = { ...from, path: ['parts', '0', 'until'], written: '4 pm', took: '2027-01-08T17:00:00+01:00', other: '2027-01-08T16:00:00+01:00' }
  const input = { from: '2027-01-08T15:00:00Z', parts: [{ until: '2027-01-08T16:00:00Z' }] }
  expect(timesOf(input, [from, until])).toEqual([['8 January 2027 at 15:00', [['parts', '0', 'until']], { from: THREE, parts: [{ until: '2027-01-08T16:00:00+01:00' }] }]])
  expect(timesOf(input, [from, { ...until, other: '2027-01-08T22:00:00+01:00' }])).toEqual([
    ['8 January 2027 at 15:00', [], { from: THREE, parts: input.parts }],
    ['8 January 2027 at 22:00', [], { from: input.from, parts: [{ until: '2027-01-08T22:00:00+01:00' }] }],
  ])
})

test('no button where nobody knows the right hour, and none where the field has another value now', () => {
  expect(timesOf({ from: THREE }, [{ ...from, took: THREE }])).toEqual([])
  expect(timesOf({ from: '2027-01-08T12:00:00Z' })).toEqual([])
  expect(timesOf({ from: '●●●' })).toEqual([])
})
