import { describe, expect, test } from 'bun:test'
import type { ActorDay } from '../../store/index.ts'
import { type GivenRight, givenRights, manyRefused, stopsIn, unusualNights, unusualRequests, unusualSaves } from '../unusual.ts'

const at = (day: string, hour = 12): Date => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00Z`)
const day = (day: string, count: number, id = 'ada', kind: ActorDay['kind'] = 'person'): ActorDay => ({ kind, id, day, count, from: at(day), until: at(day, 13) })
const days = (found: ReadonlyArray<{ day: string }>): string[] => found.map((one) => one.day)

describe('what is worth a look', () => {
  test('refused requests: ten on a day and more than three times the worst day of the four weeks before, for each caller by themselves', () => {
    expect(unusualRequests([day('2026-12-20', 9)])).toEqual([])
    expect(unusualRequests([day('2026-12-20', 10)])).toMatchObject([{ day: '2026-12-20', count: 10, usual: 0 }])
    expect(unusualRequests([day('2026-12-01', 4), day('2026-12-20', 12)])).toEqual([])
    expect(unusualRequests([day('2026-12-01', 4), day('2026-12-20', 13)])).toMatchObject([{ day: '2026-12-20', usual: 4 }])
    // the worst day lies longer ago than four weeks, or was of somebody else, or of a key with the same id
    expect(unusualRequests([day('2026-11-21', 100), day('2026-12-20', 13)])).toMatchObject([{ day: '2026-11-21' }, { day: '2026-12-20', usual: 0 }])
    expect(unusualRequests([day('2026-11-22', 100), day('2026-12-20', 13)])).toMatchObject([{ day: '2026-11-22' }])
    expect(unusualRequests([day('2026-12-19', 5, 'max'), day('2026-12-19', 6, 'ada', 'access_key'), day('2026-12-20', 13)])).toMatchObject([{ day: '2026-12-20', usual: 0 }])
  })

  test('three changes of somebody that others refused on one day', () => {
    expect(days(manyRefused([day('2026-12-01', 2), day('2026-12-02', 3)]))).toEqual(['2026-12-02'])
  })

  test('work at night: not for somebody who has worked in three nights of the four weeks before, and not in the first week of an area', () => {
    const made = at('2026-11-01', 0)
    const nights = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map((one) => day(one, 1))
    expect(days(unusualNights(nights, made))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
    expect(days(unusualNights([...nights, day('2027-01-20', 1)], made))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2027-01-20'])
    expect(days(unusualNights([day('2026-11-07', 1), day('2026-11-08', 1)], made))).toEqual(['2026-11-08'])
  })

  test('runs taken out as files: the first day in four weeks', () => {
    expect(days(unusualSaves(['2026-11-01', '2026-11-29', '2026-12-27', '2027-01-25'].map((one) => day(one, 1))))).toEqual(['2026-11-01', '2027-01-25'])
  })

  test('five rights of one kind that somebody gave on a day are five lines, and six are one', () => {
    const given = (number: number, more: Partial<GivenRight> = {}): GivenRight => (
      { number, at: at('2026-12-01'), day: '2026-12-01', right: 'role', what: 'approver', to: { kind: 'person', id: `p${number}` }, by: { kind: 'person', id: 'ada' }, ...more }
    )
    const five = [1, 2, 3, 4, 5].map((number) => given(number))
    expect(givenRights(five)).toHaveLength(5)
    expect(givenRights([given(6), ...five])).toEqual([{ ...given(1), to: null, count: 6 }])
    // another role, another day, somebody else: each for itself
    expect(givenRights([...five, given(6, { what: 'auditor' }), given(7, { day: '2026-12-02' }), given(8, { by: null })])).toHaveLength(8)
    // of settings the name is no kind
    const settings = [1, 2, 3, 4, 5, 6].map((number) => given(number, { right: 'setting', what: `setting-${number}`, to: null }))
    expect(givenRights(settings)).toMatchObject([{ right: 'setting', what: null, count: 6 }])
  })

  test('what goes out by itself: from the first stop to the next time that it went on, for each by itself', () => {
    const turn = (id: string, on: string, isOn: boolean) => ({ id, name: id, at: at(on), isOn })
    expect(stopsIn([turn('a', '2026-12-05', true), turn('a', '2026-12-02', false), turn('b', '2026-12-03', false), turn('a', '2026-12-03', false), turn('a', '2026-12-09', false), turn('c', '2026-12-01', true)])).toEqual([
      { id: 'a', name: 'a', at: at('2026-12-02'), until: at('2026-12-05'), count: 2 }, { id: 'a', name: 'a', at: at('2026-12-09'), until: null, count: 1 }, { id: 'b', name: 'b', at: at('2026-12-03'), until: null, count: 1 },
    ])
  })
})
