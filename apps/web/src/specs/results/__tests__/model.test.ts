/** SHL-5: the address of Results, the order of its table, its small lines, and the text that is copied. */
import { describe, expect, test } from 'bun:test'
import { RESULT_NUMBERS, type OrgResults, type OrgResultsProject, type ResultNumberName } from '@nexgile/platform-client'
import { resultPeriodFrom, resultPeriodName } from '@nexgile/shared/specs/project-results'
import { en } from '../../__tests__/fixtures'
import { BY_NAME, isHardlyCounted, nearestPoint, neighbours, nextSort, ofKind, pointNames, readResultsView, resultsSearch, resultsText, shownNumbers, sortProjects, trendLines } from '../model'
import { counted, none, numbersOf, project, results } from './made-up'

const NOW = Date.parse('2026-12-28T12:00:00Z')
const words = { t: en, locale: 'en-US' }
const period = (kind: 'month' | 'quarter' | 'year', from: string) => resultPeriodFrom(kind, from)!
const named = (search: string) => {
  const { period: p, sort } = readResultsView(search, NOW)
  return [p.kind, resultPeriodName(p), `${sort.isDown ? '-' : ''}${sort.by}`]
}

describe('the address', () => {
  test('without a word it is the quarter of today, by name', () => expect(named('')).toEqual(['quarter', '2026-10', 'name']))

  test('a period and an order are read, and written the shortest way', () => {
    for (const [search, read] of [
      ['?period=month&from=2026-02&sort=-cost', ['month', '2026-02', '-cost']],
      ['?period=year', ['year', '2026-01', 'name']],
      ['?from=2026-07', ['quarter', '2026-07', 'name']],
      ['?sort=tested', ['quarter', '2026-10', 'tested']],
      ['?sort=-name', ['quarter', '2026-10', '-name']],
    ] as const) {
      expect(named(search)).toEqual([...read])
      expect(resultsSearch(readResultsView(search, NOW), NOW)).toBe(search)
    }
    expect(resultsSearch(readResultsView('?period=quarter&from=2026-10&sort=name', NOW), NOW)).toBe('')
  })

  test('what is no period, has not begun or is no column is the one of a new page', () => {
    for (const search of ['?period=week', '?from=2026-08', '?from=2027-01', '?period=year&from=2026-07', '?from=nonsense', '?sort=people', '?sort=-', '?sort=--cost']) expect([search, ...named(search)]).toEqual([search, search.includes('period=year') ? 'year' : 'quarter', search.includes('period=year') ? '2026-01' : '2026-10', 'name'])
  })

  test('hardly anything is counted while fewer than three numbers have a value; with one that failed nobody knows', () => {
    expect(isHardlyCounted(numbersOf({}))).toBe(true)
    expect(isHardlyCounted(numbersOf({ differences: { ...none('none_found'), leftOut: 4 }, cost: none('no_agent') }))).toBe(true)
    expect(isHardlyCounted(numbersOf({ tested: counted(0), differences: counted(1) }))).toBe(true)
    expect(isHardlyCounted(numbersOf({ tested: counted(0), differences: counted(1), agreed: counted(2) }))).toBe(false)
    expect(isHardlyCounted(numbersOf({ cost: none('failed') }))).toBe(false)
  })

  test('another length ends where the one before ended, and never after today', () => {
    expect(resultPeriodName(ofKind(period('year', '2025-01'), 'quarter', NOW))).toBe('2025-10')
    expect(resultPeriodName(ofKind(period('quarter', '2026-04'), 'month', NOW))).toBe('2026-06')
    expect(resultPeriodName(ofKind(period('month', '2026-02'), 'quarter', NOW))).toBe('2026-01')
    expect(resultPeriodName(ofKind(period('year', '2026-01'), 'month', Date.parse('2026-05-10T00:00:00Z')))).toBe('2026-05')
  })

  test('there is nothing earlier than the project, and nothing later than today', () => {
    const at = (from: string, since: string | null) => {
      const { earlier, later } = neighbours(period('quarter', from), since, NOW)
      return [earlier && resultPeriodName(earlier), later && resultPeriodName(later)]
    }
    expect(at('2026-10', '2026-07-01')).toEqual(['2026-07', null])
    expect(at('2026-07', '2026-07-01')).toEqual([null, '2026-10'])
    expect(at('2026-07', '2026-06-30')).toEqual(['2026-04', '2026-10'])
    expect(at('2020-01', null)).toEqual(['2019-10', '2020-04'])
  })
})

describe('the table', () => {
  const list: OrgResultsProject[] = [
    project('Zoo', { cost: counted(2) }),
    project('alpha 10', { cost: counted(5), merged: counted(3) }),
    project('Alpha 2', { cost: none('cost_unknown') }),
    project('Bee', { cost: counted(2), merged: none('few') }),
  ]
  const order = (by: 'name' | ResultNumberName, isDown: boolean) => sortProjects(list, { by, isDown }, 'en').map((p) => p.name)

  test('by name, as people count', () => {
    expect(order('name', false)).toEqual(['Alpha 2', 'alpha 10', 'Bee', 'Zoo'])
    expect(order('name', true)).toEqual(['Zoo', 'Bee', 'alpha 10', 'Alpha 2'])
  })

  test('by a number both ways, equal ones by name, and those without one last both times', () => {
    expect(order('cost', true)).toEqual(['alpha 10', 'Bee', 'Zoo', 'Alpha 2'])
    expect(order('cost', false)).toEqual(['Bee', 'Zoo', 'alpha 10', 'Alpha 2'])
    expect(order('merged', true)).toEqual(['alpha 10', 'Alpha 2', 'Bee', 'Zoo'])
    expect(list.map((p) => p.name)).toEqual(['Zoo', 'alpha 10', 'Alpha 2', 'Bee'])
  })

  test('two of one name have their key beside it', () => {
    const twins = [{ ...project('Shop', {}), id: 'a', key: 'SHOP' }, { ...project('shop', {}), id: 'b', key: 'SHOPB' }, { ...project('Bee', {}), id: 'c' }]
    expect(sortProjects(twins, { by: 'name', isDown: false }, 'en').map((p) => p.name)).toEqual(['Bee', 'Shop (SHOP)', 'shop (SHOPB)'])
  })

  test('the first press shows the largest numbers, the next one turns it round', () => {
    expect(nextSort(BY_NAME, 'cost')).toEqual({ by: 'cost', isDown: true })
    expect(nextSort({ by: 'cost', isDown: true }, 'cost')).toEqual({ by: 'cost', isDown: false })
    expect(nextSort({ by: 'cost', isDown: true }, 'name')).toEqual(BY_NAME)
  })
})

describe('the small line', () => {
  const box = { width: 110, height: 40, edge: 5 }

  test('it is broken where there was too little, and one point alone is a dot', () => {
    const pieces = trendLines([null, 1, 2, null, 5, null, null, 3, 3, 4, null, 2], box)
    expect(pieces.map((p) => p.map((d) => d.at))).toEqual([[1, 2], [4], [7, 8, 9], [11]])
    const all = pieces.flat()
    expect(Math.min(...all.map((d) => d.y))).toBe(5)
    expect(Math.max(...all.map((d) => d.y))).toBe(35)
    expect(all.find((d) => d.at === 4)!.y).toBe(5)
    expect(all.at(-1)!.x).toBeCloseTo(105)
  })

  test('values that do not change lie in the middle; without a value there is no line', () => {
    expect(trendLines([2, 2, 2], box)).toEqual([[{ at: 0, x: 5, y: 20 }, { at: 1, x: 55, y: 20 }, { at: 2, x: 105, y: 20 }]])
    expect(trendLines([0, 0], box).flat().every((d) => d.y === 20)).toBe(true)
    expect(trendLines([null, null], box)).toEqual([])
  })

  test('the pointer finds the nearest point that has a value', () => {
    const values = [null, 1, null, null, 2]
    expect([-1, 0, 0.4, 0.8, 2].map((x) => nearestPoint(values, x))).toEqual([1, 1, 1, 4, 4])
    expect(nearestPoint([null, null], 0.5)).toBeNull()
  })

  test('each point says which months it is of', () => {
    expect(pointNames(period('month', '2026-02'), words).slice(-3)).toEqual(['December 2025', 'January 2026', 'February 2026'])
    expect(pointNames(period('quarter', '2026-01'), words).slice(-3)).toEqual(['November 2025 to January 2026', 'December 2025 to February 2026', 'January to March 2026'])
    expect(pointNames(period('year', '2026-01'), words).slice(-3)).toEqual(['November 2025 to October 2026', 'December 2025 to November 2026', '2026'])
  })
})

describe('the text that is copied', () => {
  const org: OrgResults = {
    ...results(numbersOf({ agreed: { ...counted(3.5), from: 11, before: { value: 5.5, from: 9, part: null } }, tested: none('no_release') })),
    projects: [project('Storefront', { agreed: counted(3.5), sentBack: { ...counted(0.09), part: 2 } }), project('Customer portal', {})],
    moreProjects: 2,
  }

  test('it says the period, when it was counted, each number with what it was counted from and how, and the projects', () => {
    const text = resultsText({ name: 'Acme', results: org }, org.projects, org.moreProjects, words)
    const lines = text.split('\n')
    expect(lines.slice(0, 6)).toEqual([
      'Results of Acme',
      'October to December 2026, compared with July to September 2026',
      'Made on December 28, 2026 at 12:00 PM (UTC) with Nexgile. This time is not over yet, so the numbers can still change',
      '',
      'From the first text to agreed: 3.5 days (2 days faster)',
      '  Middle value of 11 requirements documents. From the day a requirements document or a bug report was begun to the first time it was agreed. Half took less, half took more.',
    ])
    expect(text).toContain('Criteria with a passed test at release: No release yet\n  No release was frozen in this time. Acceptance criteria whose')
    expect(text).toContain('- Storefront: To agreed: 3.5 days, Sent back: 9%')
    expect(text).toContain('- Customer portal: Not enough yet, from 5 finished items on')
    expect(text).toContain('2 more projects are not in this list.')
    expect(lines.at(-1)).toBe('People are not measured. No name of a person appears here.')
    expect(text).not.toMatch(/specs\.results|\{\{|undefined|null|NaN|\.\./)
  })

  test('of a project alone there is no list of projects', () => {
    const text = resultsText({ name: 'Storefront', results: org }, [], 0, words)
    expect(text).not.toContain('All projects you can see')
    expect(RESULT_NUMBERS.every((n) => text.includes(en(`specs.results.${n}.name`)))).toBe(true)
  })
})


describe('an organisation that uses no AI', () => {
  test('is not told what agents cost, unless they worked before', () => {
    const others = RESULT_NUMBERS.filter((name) => name !== 'cost')
    expect(shownNumbers(null, true)).toEqual(RESULT_NUMBERS)
    expect(shownNumbers(null, false)).toEqual(others)
    expect(shownNumbers(numbersOf({ cost: none('no_agent') }), false)).toEqual(others)
    expect(shownNumbers(numbersOf({ cost: none('no_agent') }), true)).toEqual(RESULT_NUMBERS)
    expect(shownNumbers(numbersOf({ cost: counted(3) }), false)).toEqual(RESULT_NUMBERS)
  })

  test('and the text that is copied leaves it out too', () => {
    const made = results(numbersOf({ cost: none('no_agent') }))
    const text = (usesAi: boolean) => resultsText({ name: 'Shop', results: made }, [], 0, words, shownNumbers(made.numbers, usesAi))
    expect(text(true)).toContain(en('specs.results.cost.name'))
    expect(text(false)).not.toContain(en('specs.results.cost.name'))
    expect(text(false)).toContain(en('specs.results.agreed.name'))
  })
})
