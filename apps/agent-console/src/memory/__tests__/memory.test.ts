/** What the page Memory computes for its chart, and who finds which part of it. */
import { describe, expect, test } from 'bun:test'
import { isInNavigation, mayOpen, PAGES } from '../../pages/index.ts'
import { agentsOf, countsOf, type Growth, monthsOf } from '../growth.ts'

const count = (name: string, agent: string, month: number, entries: number, used: number): Growth['counts'][number] => ({ package: name, agent, month, entries, used })
const MONTHS = ['2026-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z']
const COUNTS = [count('travel', 'booker', 0, 3, 1), count('travel', 'booker', 2, 2, 2), count('refund', 'reader', 0, 1, 0), count('refund', 'booker', 1, 5, 0)]

describe('the chart', () => {
  test('adds what came before to each month, also to one in which nothing was written', () => {
    expect(monthsOf({ months: MONTHS, counts: COUNTS })).toEqual([
      { at: MONTHS[0]!, entries: 4, used: 1, added: 4 },
      { at: MONTHS[1]!, entries: 9, used: 1, added: 5 },
      { at: MONTHS[2]!, entries: 11, used: 3, added: 2 },
    ])
    expect(monthsOf({ months: MONTHS, counts: COUNTS.slice(0, 1) }).map(({ entries, added }) => [entries, added])).toEqual([[3, 3], [3, 0], [3, 0]])
    expect(monthsOf({ months: [], counts: [] })).toEqual([])
  })

  test('tells agents with the same name in two packages apart', () => {
    const growth = { months: MONTHS, counts: COUNTS } as Growth
    expect(countsOf(growth, 'refund/booker')).toEqual([COUNTS[3]!])
    expect(countsOf(growth, '')).toBe(COUNTS)
    expect(countsOf(growth, 'refund/nobody')).toEqual([])
  })

  test('the agent with the most entries stands first, and by name when they have as many', () => {
    expect(agentsOf({ counts: COUNTS })).toEqual([{ agent: 'refund/booker', entries: 5, used: 0 }, { agent: 'travel/booker', entries: 5, used: 3 }, { agent: 'refund/reader', entries: 1, used: 0 }])
  })
})

describe('who has the page', () => {
  const page = PAGES.find(({ path }) => path === 'memory')!
  const area = (roles: string[], ...features: Array<'memory' | 'files'>) => ({ roles, features, sees: { runs: true } }) as unknown as Parameters<typeof isInNavigation>[1]

  test('operators and auditors in every area, everybody with a role where the part is on, for what is about themselves', () => {
    for (const roles of [['operator'], ['auditor']]) expect([mayOpen(page, area(roles)), mayOpen(page, area(roles, 'memory'))]).toEqual([true, true])
    for (const roles of [['builder'], ['approver'], ['finance-lead']]) expect([mayOpen(page, area(roles)), mayOpen(page, area(roles, 'files')), mayOpen(page, area(roles, 'memory'))]).toEqual([false, false, true])
    expect(mayOpen(page, area([], 'memory'))).toBe(false)
  })

  test('a page that is not for all stays closed there', () => {
    const overview = PAGES.find(({ forAll, needs }) => forAll === undefined && needs === 'area.get')!
    expect(mayOpen(overview, area(['finance-lead'], 'memory'))).toBe(false)
  })
})
