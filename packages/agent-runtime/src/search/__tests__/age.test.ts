/** Which day a document has in a search whose age counts (KNW-9), and what becomes of a part when another document with the same text stands for it. */
import { describe, expect, test } from 'bun:test'
import type { FoundDocumentRow } from '../../store/index.ts'
import { againByAge, type Aged, dayOfDocument, type HowAge, notYetOld, standsFor, weightOf } from '../age.ts'

const BERLIN: HowAge = { day: 'changed', field: null, days: 100, floor: 0.3, today: '2027-01-15', timeZone: 'Europe/Berlin' }
const NEW_YORK: HowAge = { ...BERLIN, timeZone: 'America/New_York' }
const changed = (changedAt: string | null) => ({ about: { notes: [], changedAt } as unknown as FoundDocumentRow['about'], fields: {} })

describe('the day of a document', () => {
  test('a time is the day that it was in the area then, and a day without an hour is that day everywhere', () => {
    expect([BERLIN, NEW_YORK].map((age) => dayOfDocument(changed('2027-01-09T23:30:00.000Z'), age))).toEqual(['2027-01-10', '2027-01-09'])
    expect([BERLIN, NEW_YORK].map((age) => dayOfDocument(changed('2027-01-09T00:00:00.000Z'), age))).toEqual(['2027-01-09', '2027-01-09'])
  })

  test('what somebody has written where it is tomorrow already is as new as can be, and what comes later is not new yet', () => {
    expect(weightOf(changed('2027-01-16T00:00:00.000Z'), NEW_YORK)).toEqual({ day: '2027-01-15', weight: 1, since: '2027-01-15' })
    expect(weightOf(changed('2027-01-17T00:00:00.000Z'), NEW_YORK)).toEqual({ day: '2027-01-17', weight: 0.3, since: '' })
  })

  test('no day, and one that nobody can read, are none', () => {
    for (const at of [null, '', 'soon']) expect(weightOf(changed(at), BERLIN)).toEqual({ day: null, weight: 0.65, since: '' })
  })
})

test('the search beside the first one looks at all that count more than the lowest weight, and at none that is still to come', () => {
  // a fourth after twice the days: 200 of them are the last that count more, and the store compares the day before with midnight of any zone
  const far = { ...BERLIN, floor: 0.25 }
  expect(notYetOld(far)).toEqual([{ field: 'changed', is: 'day_from', values: ['2026-06-28'], orEmpty: false }])
  expect(weightOf(changed('2026-06-29T12:00:00.000Z'), far).weight).toBe(0.25)
  expect(weightOf(changed('2026-06-30T12:00:00.000Z'), far).weight).toBeGreaterThan(0.25)
  expect(notYetOld({ ...far, day: 'field', field: 'Valid from' })).toEqual([
    { field: 'valid from', is: 'at_least', values: ['2026-06-29'], orEmpty: false }, { field: 'valid from', is: 'at_most', values: ['2027-01-15'], orEmpty: false },
  ])
})

describe('a document that stands for another one with the same text', () => {
  const document = (id: string, day: string, weight: number) => ({ id, weighed: { day, weight, since: day } }) as unknown as FoundDocumentRow
  const part = (of: FoundDocumentRow, fits: number, place: number) => ({ of, document: of.id, score: fits * of.weighed!.weight, aged: { ...of.weighed!, fits, place, isFirst: false } satisfies Aged })

  test('counts by its own age, and says nothing of how new the other one was', () => {
    const [newest, older, else_] = [document('new', '2027-01-15', 1), document('old', '2026-10-07', 0.5), document('else', '2026-12-01', 0.75)]
    const [first, second] = [part(newest, 0.8, 1), part(else_, 0.8, 2)]
    const instead = standsFor(first, older)
    expect(instead).toEqual({ of: older, document: 'old', score: 0.4, aged: { day: '2026-10-07', weight: 0.5, since: '2026-10-07', fits: 0.8, place: 1, isFirst: false } })
    expect(JSON.stringify(instead)).not.toContain('2027-01-15')
    // and it goes behind those that are newer now
    expect(againByAge([instead, second]).map(({ document }) => document)).toEqual(['else', 'old'])
    // the same document stays as it is
    expect(standsFor(first, newest)).toEqual(first)
  })
})
