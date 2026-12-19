/**
 * WI-5: the phase filters that follow the calendar (`relativePhaseIds`, `resolvePhaseFilter`) and today in the viewer's
 * time zone (`dateInTimeZone`): phases back to back, overlapping, with one date or none, in an order that disagrees
 * with their dates, of several projects, and a day that differs by time zone around midnight.
 */
import { describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { dateInTimeZone } from '@nexgile/platform-client'
import { isRelativePhase, relativePhaseIds, resolvePhaseFilter, type DatedPhase } from '../phase-filters.ts'
import type { QueryScope } from '../query.ts'

const P1 = 'p1'
const P2 = 'p2'

function phase(id: string, position: number, startDate: string | null, targetDate: string | null, projectId = P1): DatedPhase {
  return { id, projectId, position, startDate, targetDate }
}

/** Three phases of two weeks each, back to back: A (1 to 14 March), B (15 to 28 March), C (29 March to 11 April). */
const SPRINTS = [phase('a', 0, '2027-03-01', '2027-03-14'), phase('b', 1, '2027-03-15', '2027-03-28'), phase('c', 2, '2027-03-29', '2027-04-11')]

describe('relativePhaseIds', () => {
  test('current, previous, next, past and upcoming within one project', () => {
    expect(relativePhaseIds(SPRINTS, '2027-03-20', ['current'])).toEqual(['b'])
    expect(relativePhaseIds(SPRINTS, '2027-03-20', ['previous'])).toEqual(['a'])
    expect(relativePhaseIds(SPRINTS, '2027-03-20', ['next'])).toEqual(['c'])
    expect(relativePhaseIds(SPRINTS, '2027-03-20', ['past'])).toEqual(['a'])
    expect(relativePhaseIds(SPRINTS, '2027-03-20', ['upcoming'])).toEqual(['c'])
  })

  test('the current phase moves on when its target date passes (the start and target days are inside it)', () => {
    expect(relativePhaseIds(SPRINTS, '2027-03-14', ['current'])).toEqual(['a'])
    expect(relativePhaseIds(SPRINTS, '2027-03-15', ['current'])).toEqual(['b'])
    expect(relativePhaseIds(SPRINTS, '2027-03-28', ['current'])).toEqual(['b'])
    expect(relativePhaseIds(SPRINTS, '2027-03-29', ['current'])).toEqual(['c'])
    expect(relativePhaseIds(SPRINTS, '2027-04-12', ['current'])).toEqual([])
  })

  test('before the first phase and after the last', () => {
    expect(relativePhaseIds(SPRINTS, '2027-02-01', ['current', 'previous', 'past'])).toEqual([])
    expect(relativePhaseIds(SPRINTS, '2027-02-01', ['next'])).toEqual(['a'])
    expect(relativePhaseIds(SPRINTS, '2027-02-01', ['upcoming'])).toEqual(['a', 'b', 'c'])
    expect(relativePhaseIds(SPRINTS, '2027-05-01', ['current', 'next', 'upcoming'])).toEqual([])
    expect(relativePhaseIds(SPRINTS, '2027-05-01', ['previous'])).toEqual(['c'])
    expect(relativePhaseIds(SPRINTS, '2027-05-01', ['past'])).toEqual(['a', 'b', 'c'])
  })

  test('between two phases: no current one, previous and next are the ones either side', () => {
    const gap = [phase('a', 0, '2027-03-01', '2027-03-10'), phase('b', 1, '2027-03-20', '2027-03-30')]
    expect(relativePhaseIds(gap, '2027-03-15', ['current'])).toEqual([])
    expect(relativePhaseIds(gap, '2027-03-15', ['previous'])).toEqual(['a'])
    expect(relativePhaseIds(gap, '2027-03-15', ['next'])).toEqual(['b'])
  })

  test('overlapping phases are all current; previous and next skip them', () => {
    const overlap = [phase('a', 0, '2027-03-01', '2027-03-05'), phase('b', 1, '2027-03-03', '2027-03-20'), phase('c', 2, '2027-03-10', '2027-03-25'), phase('d', 3, '2027-04-01', '2027-04-10')]
    expect(relativePhaseIds(overlap, '2027-03-12', ['current'])).toEqual(['b', 'c'])
    expect(relativePhaseIds(overlap, '2027-03-12', ['previous'])).toEqual(['a'])
    expect(relativePhaseIds(overlap, '2027-03-12', ['next'])).toEqual(['d'])
  })

  test('a phase with one date lasts that day; a phase without dates is never matched', () => {
    const odd = [phase('none', 0, null, null), phase('start', 1, '2027-03-10', null), phase('target', 2, null, '2027-03-20')]
    expect(relativePhaseIds(odd, '2027-03-10', ['current'])).toEqual(['start'])
    expect(relativePhaseIds(odd, '2027-03-11', ['current'])).toEqual([])
    expect(relativePhaseIds(odd, '2027-03-11', ['previous', 'next'])).toEqual(['start', 'target'])
    expect(relativePhaseIds(odd, '2027-03-20', ['current'])).toEqual(['target'])
    expect(relativePhaseIds(odd, '2027-04-01', ['past'])).toEqual(['start', 'target'])
    expect(relativePhaseIds(odd, '2027-01-01', ['upcoming'])).toEqual(['start', 'target'])
    expect(relativePhaseIds([phase('none', 0, null, null)], '2027-03-10', ['current', 'previous', 'next', 'past', 'upcoming'])).toEqual([])
  })

  test("previous and next follow the project's order of phases (position, then id), not their dates", () => {
    // the project lists "late" before "early": of the two past phases, the last in that order is "early"
    const swapped = [phase('late', 0, '2027-02-10', '2027-02-20'), phase('early', 1, '2027-01-01', '2027-01-10'), phase('soon', 3, '2027-05-01', '2027-05-10'), phase('later', 2, '2027-06-01', '2027-06-10')]
    expect(relativePhaseIds(swapped, '2027-03-01', ['previous'])).toEqual(['early'])
    expect(relativePhaseIds(swapped, '2027-03-01', ['next'])).toEqual(['later'])
    // the same position: by id
    const tie = [phase('y', 0, '2027-01-01', '2027-01-02'), phase('x', 0, '2027-01-03', '2027-01-04')]
    expect(relativePhaseIds(tie, '2027-02-01', ['previous'])).toEqual(['y'])
    expect(relativePhaseIds(tie, '2027-01-01', ['next'])).toEqual(['x'])
  })

  test('each project has its own current, previous and next phase ("My work")', () => {
    const two = [...SPRINTS, phase('q1', 0, '2027-01-01', '2027-03-31', P2), phase('q2', 1, '2027-04-01', '2027-06-30', P2)]
    expect(relativePhaseIds(two, '2027-03-20', ['current']).sort()).toEqual(['b', 'q1'])
    expect(relativePhaseIds(two, '2027-03-20', ['next']).sort()).toEqual(['c', 'q2'])
    expect(relativePhaseIds(two, '2027-03-20', ['previous'])).toEqual(['a'])
  })

  test('several values together: each id once', () => {
    expect(relativePhaseIds(SPRINTS, '2027-03-20', ['current', 'previous', 'past', 'next', 'upcoming']).sort()).toEqual(['a', 'b', 'c'])
    expect(relativePhaseIds(SPRINTS, '2027-03-20', [])).toEqual([])
    expect(relativePhaseIds([], '2027-03-20', ['current'])).toEqual([])
  })

  test('isRelativePhase', () => {
    for (const v of ['current', 'previous', 'next', 'past', 'upcoming']) expect(isRelativePhase(v)).toBe(true)
    for (const v of ['none', 'Current', 'today', '', '01a2273d-97a2-7000-9e62-0000000000b1']) expect(isRelativePhase(v)).toBe(false)
  })
})

describe('resolvePhaseFilter', () => {
  /** A transaction that answers the dated phases query with `rows` and records the project it was asked for. */
  function fakeTx(rows: DatedPhase[]) {
    const asked: unknown[][] = []
    const tx = {
      orgId: 'org',
      named: () => (_strings: TemplateStringsArray, ...values: unknown[]) => {
        asked.push(values)
        return Promise.resolve(rows)
      },
    } as unknown as OrgTx
    return { tx, asked }
  }
  const scope = (over: Partial<QueryScope> = {}): QueryScope => ({ projectId: P1, viewer: { userId: 'u', orgRole: 'member' as never }, today: '2027-03-14', ...over })

  test('a filter without a relative value is returned as it is, and reads nothing', async () => {
    const { tx, asked } = fakeTx(SPRINTS)
    const f = { phase: ['none', 'b'], status: ['ready' as const] }
    expect(await resolvePhaseFilter(tx, scope(), f)).toBe(f)
    expect(await resolvePhaseFilter(tx, scope(), {})).toEqual({})
    expect(asked).toEqual([])
  })

  test("relative values become ids for the viewer's today; ids and none beside them are kept", async () => {
    const { tx, asked } = fakeTx(SPRINTS)
    expect(await resolvePhaseFilter(tx, scope({ localToday: '2027-03-15' }), { phase: ['current'], status: ['ready' as const] })).toEqual({ phase: ['b'], status: ['ready'] })
    expect(await resolvePhaseFilter(tx, scope(), { phase: ['current'] })).toEqual({ phase: ['a'] })
    expect(await resolvePhaseFilter(tx, scope(), { phase: ['none', 'c', 'current', 'next'] })).toEqual({ phase: ['none', 'c', 'a', 'b'] })
    expect(asked.every((values) => values.includes(P1))).toBe(true)
  })

  test('a relative value nothing matches keeps no items (an empty list, never no filter)', async () => {
    const { tx } = fakeTx(SPRINTS)
    expect(await resolvePhaseFilter(tx, scope({ localToday: '2030-01-01' }), { phase: ['current'] })).toEqual({ phase: [] })
  })

  test('"My work" reads the phases of every project', async () => {
    const { tx, asked } = fakeTx(SPRINTS)
    await resolvePhaseFilter(tx, scope({ projectId: null }), { phase: ['current'] })
    expect(asked[0]).toContain(null)
  })
})

describe('dateInTimeZone', () => {
  // 2027-03-14 23:30 UTC: still the 14th in London, already the 15th in Kolkata and Auckland, the 14th in Los Angeles
  const lateUtc = Date.UTC(2027, 2, 14, 23, 30)
  test('the same instant is a different day in different time zones', () => {
    expect(dateInTimeZone(lateUtc, 'UTC')).toBe('2027-03-14')
    expect(dateInTimeZone(lateUtc, 'Europe/London')).toBe('2027-03-14')
    expect(dateInTimeZone(lateUtc, 'Asia/Kolkata')).toBe('2027-03-15')
    expect(dateInTimeZone(lateUtc, 'Pacific/Auckland')).toBe('2027-03-15')
    expect(dateInTimeZone(lateUtc, 'America/Los_Angeles')).toBe('2027-03-14')
  })

  test('early in the UTC day is the day before west of Greenwich', () => {
    const earlyUtc = Date.UTC(2027, 2, 15, 2, 0)
    expect(dateInTimeZone(earlyUtc, 'America/Los_Angeles')).toBe('2027-03-14')
    expect(dateInTimeZone(earlyUtc, 'Pacific/Honolulu')).toBe('2027-03-14')
    expect(dateInTimeZone(earlyUtc, 'Asia/Tokyo')).toBe('2027-03-15')
  })

  test('the turn of a year, a leap day and a half-hour offset', () => {
    expect(dateInTimeZone(Date.UTC(2026, 11, 31, 20, 0), 'Asia/Tokyo')).toBe('2027-01-01')
    expect(dateInTimeZone(Date.UTC(2028, 1, 29, 12, 0), 'UTC')).toBe('2028-02-29')
    expect(dateInTimeZone(Date.UTC(2027, 2, 14, 18, 29), 'Asia/Kolkata')).toBe('2027-03-14')
    expect(dateInTimeZone(Date.UTC(2027, 2, 14, 18, 30), 'Asia/Kolkata')).toBe('2027-03-15')
  })

  test('the current phase for the same instant depends on the time zone', () => {
    expect(relativePhaseIds(SPRINTS, dateInTimeZone(lateUtc, 'UTC'), ['current'])).toEqual(['a'])
    expect(relativePhaseIds(SPRINTS, dateInTimeZone(lateUtc, 'Asia/Kolkata'), ['current'])).toEqual(['b'])
  })
})
