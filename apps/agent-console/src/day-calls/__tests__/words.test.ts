/** When no run gets a call any more, and why (docs/agents/connections.md#the-calls-of-a-day). */
import { describe, expect, test } from 'bun:test'
import { isUsedUp, stopsAt } from '../words.ts'

const at = '2027-01-10T09:00:00.000Z'
const day = (calls: number, used?: number, all = 1_000) => ({ day: '2027-01-10', calls, company: used === undefined ? null : { used, all, at } })
const of = (days: ReturnType<typeof day>[], { perDay = null, keptForOthers = null }: { perDay?: number | null; keptForOthers?: number | null } = {}) =>
  isUsedUp({ days, perDay, keptForOthers, company: days.find(({ company }) => company !== null)?.company ?? null })

describe('whether the calls of today are used up', () => {
  test('by the own limit, from the last one on', () => {
    expect([9, 10, 11].map((calls) => of([day(calls)], { perDay: 10 }))).toEqual([null, 'own', 'own'])
    expect(of([day(1_000_000)])).toBeNull()
  })

  test('by what the whole company has used, and never by what was said on another day', () => {
    expect([899, 900, 1_000].map((used) => of([day(1, used)], { keptForOthers: 10 }))).toEqual([null, 'others', 'all'])
    expect(of([day(1), day(1, 1_000)], { keptForOthers: 10 })).toBeNull()
    // whoever leaves nothing to the others goes on to the end, and then the system itself says no
    expect([of([day(1, 999)], { keptForOthers: 0 }), of([day(1, 1_000)], { keptForOthers: 0 })]).toEqual([null, 'all'])
    expect(of([day(1, 1_000)])).toBeNull()
  })

  test('both: the own limit is the one that somebody here can change, so the page names it', () => {
    expect(of([day(10, 1_000)], { perDay: 10, keptForOthers: 10 })).toBe('own')
  })

  test('nothing is known: nothing is said', () => {
    expect(of([])).toBeNull()
  })
})

test('from which call of the company on the rest stays for the others', () => {
  expect([stopsAt(100_000, 10), stopsAt(999, 10), stopsAt(15, 50), stopsAt(100, 0)]).toEqual([90_000, 900, 8, 100])
})
