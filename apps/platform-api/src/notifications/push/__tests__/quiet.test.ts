import { describe, expect, test } from 'bun:test'
import { PUSH_DEFAULTS, quietUntil } from '../quiet.ts'

const at = (iso: string) => Date.parse(iso)
const until = (more: Partial<typeof PUSH_DEFAULTS>, iso: string) => {
  const t = quietUntil({ ...PUSH_DEFAULTS, quiet: true, timeZone: 'Europe/Berlin', ...more }, at(iso))
  return t === null ? null : new Date(t).toISOString()
}

describe('quiet hours', () => {
  test('from the evening to the morning, in the time of the person', () => {
    expect(until({}, '2027-01-05T17:59:59.999Z')).toBeNull()
    expect(until({}, '2027-01-05T18:00:00Z')).toBe('2027-01-06T06:30:00.000Z')
    expect(until({}, '2027-01-05T23:30:00Z')).toBe('2027-01-06T06:30:00.000Z')
    expect(until({}, '2027-01-06T06:29:59.999Z')).toBe('2027-01-06T06:30:00.000Z')
    expect(until({}, '2027-01-06T06:30:00Z')).toBeNull()
  })

  test('within one day', () => {
    const lunch = { quietFrom: 12 * 60, quietTo: 13 * 60 }
    expect(until(lunch, '2027-01-05T10:59:00Z')).toBeNull()
    expect(until(lunch, '2027-01-05T11:00:00Z')).toBe('2027-01-05T12:00:00.000Z')
    expect(until(lunch, '2027-01-05T12:00:00Z')).toBeNull()
  })

  test('until midnight, and from midnight', () => {
    expect(until({ quietFrom: 20 * 60, quietTo: 0 }, '2027-01-05T19:00:00Z')).toBe('2027-01-05T23:00:00.000Z')
    expect(until({ quietFrom: 0, quietTo: 6 * 60 }, '2027-01-05T23:00:00Z')).toBe('2027-01-06T05:00:00.000Z')
  })

  test('off, or a time that has no length: never quiet', () => {
    expect(quietUntil({ ...PUSH_DEFAULTS, timeZone: 'UTC' }, at('2027-01-05T23:00:00Z'))).toBeNull()
    expect(until({ quietFrom: 60, quietTo: 60 }, '2027-01-05T00:00:00Z')).toBeNull()
  })

  test('a weekend and the hours around it are one time', () => {
    const w = { quietWeekend: true }
    expect(until(w, '2027-01-08T17:00:00Z')).toBeNull()
    expect(until(w, '2027-01-08T19:00:00Z')).toBe('2027-01-11T06:30:00.000Z')
    expect(until(w, '2027-01-09T10:00:00Z')).toBe('2027-01-11T06:30:00.000Z')
    expect(until(w, '2027-01-10T22:59:00Z')).toBe('2027-01-11T06:30:00.000Z')
    expect(until({}, '2027-01-09T10:00:00Z')).toBeNull()
    // hours that end before the weekend does not begin again
    expect(until({ ...w, quietFrom: 12 * 60, quietTo: 13 * 60 }, '2027-01-09T10:00:00Z')).toBe('2027-01-10T23:00:00.000Z')
  })

  test('the nights in which the clocks change', () => {
    // 28 March 2027, 2:00 becomes 3:00; 31 October 2027, 3:00 becomes 2:00
    expect(until({}, '2027-03-27T20:00:00Z')).toBe('2027-03-28T05:30:00.000Z')
    expect(until({}, '2027-10-30T20:00:00Z')).toBe('2027-10-31T06:30:00.000Z')
    // an end that the clocks jump over is the moment after the jump
    expect(until({ quietTo: 150 }, '2027-03-27T20:00:00Z')).toBe('2027-03-28T01:00:00.000Z')
    // one that comes twice is the first of the two
    expect(until({ quietTo: 150 }, '2027-10-30T20:00:00Z')).toBe('2027-10-31T00:30:00.000Z')
  })

  test('far east and far west', () => {
    expect(until({ timeZone: 'Pacific/Kiritimati' }, '2027-01-05T06:00:00Z')).toBe('2027-01-05T17:30:00.000Z')
    expect(until({ timeZone: 'Pacific/Pago_Pago' }, '2027-01-06T07:00:00Z')).toBe('2027-01-06T18:30:00.000Z')
    expect(until({ timeZone: 'Asia/Kathmandu' }, '2027-01-05T14:00:00Z')).toBe('2027-01-06T01:45:00.000Z')
  })
})
