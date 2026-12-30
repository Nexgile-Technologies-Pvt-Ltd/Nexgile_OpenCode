import { describe, expect, test } from 'bun:test'
import { edgesOf, type FinderQuery, periodFor, timesOf } from '../finder.ts'
import { type Against, edgesBefore, stepBackOf } from '../time-before.ts'

const BERLIN = 'Europe/Berlin'
type Asked = Pick<FinderQuery, 'last' | 'from' | 'to'>

/** As the route does it. A time without an end ends with today. */
function before(asked: Asked, now: string, { against = 'before', zone = BERLIN }: { against?: Against; zone?: string } = {}) {
  const at = new Date(now)
  const { from = new Date('2020-01-01T00:00:00Z'), to = timesOf({ last: '7d' }, zone, at).to! } = timesOf(asked, zone, at)
  const per = periodFor(from, to)
  const own = edgesOf(from, to, per, zone)
  const step = stepBackOf(against, asked, { start: from, end: to }, zone, at)
  return { step, own, edges: step && edgesBefore(step, own, per, zone, at) }
}
/** From when until when, in the words of the clock on the wall. */
const span = (asked: Asked, now: string, more: { against?: Against; zone?: string } = {}): string | null => {
  const { edges } = before(asked, now, more)
  const wall = (at: Date): string => new Intl.DateTimeFormat('sv-SE', { timeZone: more.zone ?? BERLIN, dateStyle: 'short', timeStyle: 'short' }).format(at)
  return edges && `${wall(edges[0]!)} – ${wall(edges.at(-1)!)}`
}

describe('the time before', () => {
  // it is 10:14 on a Wednesday
  const now = '2026-12-30T09:14:00Z'

  test('is as long, and ends at the same time of the clock', () => {
    expect(span({ last: '7d' }, now)).toBe('2026-12-17 00:00 – 2026-12-23 10:14')
    expect(span({ last: '30d' }, now)).toBe('2026-11-01 00:00 – 2026-11-30 10:14')
    expect(span({ last: '90d' }, now)).toBe('2026-07-04 00:00 – 2026-10-01 10:14')
    expect(span({ last: '24h' }, now)).toBe('2026-12-28 11:00 – 2026-12-29 10:14')
    // today until 10:14 beside yesterday until 10:14
    expect(span({ from: '2026-12-30' }, now)).toBe('2026-12-29 00:00 – 2026-12-29 10:14')
    expect(span({ from: '2026-12-30', to: '2026-12-30' }, now)).toBe('2026-12-29 00:00 – 2026-12-29 10:14')
    expect(span({ from: '2026-12-28', to: '2026-12-29' }, now)).toBe('2026-12-26 00:00 – 2026-12-28 00:00')
  })

  test('of a time that reaches into the future is only as long as what has gone by, and one that has not begun has none', () => {
    expect(span({ from: '2026-12-28', to: '2027-01-03' }, now)).toBe('2026-12-21 00:00 – 2026-12-23 10:14')
    expect(span({ from: '2026-12-31', to: '2027-01-03' }, now)).toBeNull()
    expect(span({ from: '2027-01-03' }, now, { against: 'year_ago' })).toBeNull()
    // and one without a beginning has none either
    expect(span({}, now)).toBeNull()
    expect(span({ to: '2026-12-29' }, now)).toBeNull()
    expect(span({ to: '2026-12-29' }, now, { against: 'year_ago' })).toBeNull()
  })

  test('of a month is the month before it, whole or until the same day', () => {
    expect(before({ from: '2026-11-01', to: '2026-11-30' }, now).step).toEqual({ months: 1 })
    expect(span({ from: '2026-11-01', to: '2026-11-30' }, now)).toBe('2026-10-01 00:00 – 2026-11-01 00:00')
    expect(span({ from: '2026-12-01' }, now)).toBe('2026-11-01 00:00 – 2026-11-30 10:14')
    expect(span({ from: '2026-12-01', to: '2026-12-31' }, now)).toBe('2026-11-01 00:00 – 2026-11-30 10:14')
    // the 31st has no day beside it in November
    expect(span({ from: '2026-12-01' }, '2026-12-31T09:14:00Z')).toBe('2026-11-01 00:00 – 2026-12-01 00:00')
    expect(span({ from: '2027-01-01' }, '2027-01-30T09:14:00Z')).toBe('2026-12-01 00:00 – 2026-12-30 10:14')
    expect(span({ from: '2026-01-01', to: '2026-12-31' }, now)).toBe('2025-01-01 00:00 – 2025-12-30 10:14')
    expect(span({ from: '2026-04-01', to: '2026-06-30' }, now)).toBe('2026-01-01 00:00 – 2026-04-01 00:00')
    // the first of a month alone is a day, and a part of a month that is over is so many days
    expect(span({ from: '2026-12-01' }, '2026-12-01T09:14:00Z')).toBe('2026-11-30 00:00 – 2026-11-30 10:14')
    expect(span({ from: '2026-12-01', to: '2026-12-10' }, now)).toBe('2026-11-21 00:00 – 2026-12-01 00:00')
  })

  test('of a bar that somebody has pressed in a chart is the bar before it', () => {
    const bar = (from: string, to: string) => ({ from: new Date(from).toISOString(), to: new Date(to).toISOString() })
    expect(span(bar('2026-12-24T09:00:00+01:00', '2026-12-24T10:00:00+01:00'), now)).toBe('2026-12-24 08:00 – 2026-12-24 09:00')
    // a day and a month as moments are a day and a month, whatever they have as hours
    expect(span(bar('2026-10-26T00:00:00+01:00', '2026-10-27T00:00:00+01:00'), now)).toBe('2026-10-25 00:00 – 2026-10-26 00:00')
    expect(span(bar('2026-11-01T00:00:00+01:00', '2026-12-01T00:00:00+01:00'), now)).toBe('2026-10-01 00:00 – 2026-11-01 00:00')
    // since 9:30 until now
    expect(span(bar('2026-12-30T09:30:00+01:00', '2026-12-30T12:00:00+01:00'), now)).toBe('2026-12-30 08:46 – 2026-12-30 09:30')
  })

  test('a year ago has the same days', () => {
    expect(span({ last: '7d' }, now, { against: 'year_ago' })).toBe('2025-12-24 00:00 – 2025-12-30 10:14')
    expect(span({ from: '2026-03-01', to: '2026-03-31' }, now, { against: 'year_ago' })).toBe('2025-03-01 00:00 – 2025-04-01 00:00')
    expect(span({ last: '24h' }, now, { against: 'year_ago' })).toBe('2025-12-29 11:00 – 2025-12-30 10:14')
    // the 29th of February has none
    expect(span({ from: '2028-02-29', to: '2028-02-29' }, '2028-03-05T09:14:00Z', { against: 'year_ago' })).toBe('2027-03-01 00:00 – 2027-03-01 00:00')
  })

  test('on the days on which the clocks change has the same hours of the clock', () => {
    // the 28th of March 2027 has 23 hours, and the 31st of October has 25
    expect(span({ from: '2027-03-28' }, '2027-03-28T08:14:00Z')).toBe('2027-03-27 00:00 – 2027-03-27 10:14')
    expect(span({ from: '2027-03-29' }, '2027-03-29T08:14:00Z')).toBe('2027-03-28 00:00 – 2027-03-28 10:14')
    expect(span({ from: '2027-10-31' }, '2027-10-31T09:14:00Z')).toBe('2027-10-30 00:00 – 2027-10-30 10:14')
    expect(span({ from: '2027-11-01' }, '2027-11-01T09:14:00Z')).toBe('2027-10-31 00:00 – 2027-10-31 10:14')
    expect(span({ last: '24h' }, '2027-03-28T08:14:00Z')).toBe('2027-03-26 10:00 – 2027-03-27 10:14')
    expect(span({ last: '7d' }, '2027-03-30T08:14:00Z')).toBe('2027-03-17 00:00 – 2027-03-23 10:14')
    // in a zone that puts the clock forward by half an hour, and in one that never changes it
    expect(span({ from: '2027-10-04' }, '2027-10-03T23:14:00Z', { zone: 'Australia/Lord_Howe' })).toBe('2027-10-03 00:00 – 2027-10-03 10:14')
    expect(span({ last: '7d' }, now, { zone: 'Asia/Kathmandu' })).toBe('2026-12-17 00:00 – 2026-12-23 14:59')
  })
})

describe('the bars of the time before', () => {
  test('lie before those of this time, each at the same time of the clock', () => {
    const { own, edges } = before({ last: '7d' }, '2027-03-30T08:14:00Z')
    expect(edges).toHaveLength(own.length)
    expect(edges!.slice(0, 7).map((at) => at.toISOString())).toEqual(own.slice(0, 7).map((at) => new Date(at.getTime() - 7 * 86_400_000 + (at.toISOString().slice(11, 13) === '22' ? 3_600_000 : 0)).toISOString()))
    // of a time that has not come yet there is no bar before
    const ahead = before({ from: '2027-03-29', to: '2027-04-04' }, '2027-03-30T08:14:00Z')
    expect([ahead.own.length - 1, ahead.edges!.length - 1]).toEqual([7, 2])
  })

  test('of a longer month are more, and of a shorter one the last ones are empty', () => {
    const february = before({ from: '2027-02-01', to: '2027-02-28' }, '2027-03-20T08:14:00Z')
    expect([february.own.length - 1, february.edges!.length - 1]).toEqual([28, 31])
    const march = before({ from: '2027-03-01', to: '2027-03-31' }, '2027-04-20T08:14:00Z')
    expect([march.own.length - 1, march.edges!.length - 1]).toEqual([31, 31])
    expect(march.edges!.slice(28).map((at) => at.toISOString())).toEqual(Array(4).fill('2027-02-28T23:00:00.000Z'))
  })

  test('of the hours of a night in which the clocks change are never in the wrong order', () => {
    for (const now of ['2027-03-28T10:14:00Z', '2027-03-29T10:14:00Z', '2027-10-31T10:14:00Z', '2027-11-01T10:14:00Z']) {
      const { own, edges } = before({ last: '24h' }, now)
      expect([own.length, edges!.length]).toEqual([25, 25])
      expect(edges).toEqual(edges!.toSorted((a, b) => a.getTime() - b.getTime()))
    }
  })
})
