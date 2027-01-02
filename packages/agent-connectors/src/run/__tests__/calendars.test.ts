import { describe, expect, test } from 'bun:test'
import { asPage, askedTimes, freeTimes, looksLikePage } from '../calendars.ts'

const HOUR = 3_600_000
const at = (text: string): number => Date.parse(text)
const asked = (more = {}) => askedTimes({ people: ['a@acme.test'], minutes: 60, from: '2027-03-22T08:00:00Z', until: '2027-03-22T12:00:00Z', ...more }, async () => 'UTC', { calendars: 3, who: 'this calendar' })

describe('free times', () => {
  test('lie between what is busy, however the busy times overlap and in whatever order they come', async () => {
    const { zone, open, length } = await asked()
    const spans = [[10, 11], [9, 9.5], [8.5, 9.25], [10.25, 10.5], [11.5, 20]].map(([from, until]) => [at('2027-03-22T00:00:00Z') + from! * HOUR, at('2027-03-22T00:00:00Z') + until! * HOUR] as const)
    const times = (minutes: number) => freeTimes({ zone, open, length: minutes * 60_000 }, spans, 10).map(({ from, until, minutes: long }) => `${String(from).slice(11, 16)}-${String(until).slice(11, 16)} ${long}`)
    expect(times(30)).toEqual(['08:00-08:30 30', '09:30-10:00 30', '11:00-11:30 30'])
    expect(times(31)).toEqual([])
    expect(freeTimes({ zone, open, length }, [], 10)).toEqual([{ from: '2027-03-22T08:00:00Z', until: '2027-03-22T12:00:00Z', minutes: 240 }])
  })
  test('are asked for in the zone of the calendar when none is named', async () => {
    expect((await askedTimes({ people: ['a@acme.test'], minutes: 5, from: '2027-03-22T08:00:00Z', until: '2027-03-22T12:00:00Z', dayFrom: '10:00' }, async () => 'Europe/Berlin', { calendars: 3, who: 'x' })).open).toEqual([[at('2027-03-22T09:00:00Z'), at('2027-03-22T12:00:00Z')]])
  })
  test('of more calendars, or of more days, than a system looks at are refused with its name', async () => {
    await expect(asked({ people: ['a', 'b', 'c', 'd'].map((name) => `${name}@acme.test`) })).rejects.toThrow('These are 4 calendars, and this calendar looks at 3 at once.')
    await expect(asked({ until: '2027-07-22T12:00:00Z' })).rejects.toThrow('This is a longer time than this calendar looks at: take at most 90 days.')
    await expect(asked({ people: [] })).rejects.toThrow('Say for whom.')
  })
})

test('a text stays what the person wrote where it is shown as a page', () => {
  expect(asPage('1 < 2 & 3 > 2\r\n&amp; <b>')).toBe('1 &lt; 2 &amp; 3 &gt; 2<br>&amp;amp; &lt;b&gt;')
  expect(['a < b', 'R&D', 'x <br> y', '&amp;', '&#39;', '</p>'].map(looksLikePage)).toEqual([false, false, true, true, true, true])
})
