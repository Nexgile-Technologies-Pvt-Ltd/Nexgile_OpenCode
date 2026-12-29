/** SHL-5: what the cards and the table of Results say, for each state of a number, with the real strings. */
import { describe, expect, test } from 'bun:test'
import { RESULT_NUMBERS, type OrgResultsProject, type ResultNumber, type ResultNumberName } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { BY_NAME, readResultsView, type ResultSort } from '../model'
import { ResultCards } from '../ResultCards'
import { PeriodLine } from '../ResultsPage'
import { ResultsTable } from '../ResultsTable'
import { counted, none, numbersOf, project, results } from './made-up'

const points = Array.from({ length: 12 }, (_, n) => `Month ${n + 1}`)
const cards = (some: Partial<Record<ResultNumberName, ResultNumber>> | null, isCounting = false) =>
  render(<ResultCards numbers={some && numbersOf(some)} points={points} linkOf={(name, words) => <a href={`#${name}`}>{words}</a>} isCounting={isCounting} onRetry={() => undefined} />)
/** The markup of one card. */
const card = (html: string, name: ResultNumberName) => html.split('<section').find((part) => part.includes(`data-result="${name}"`)) ?? ''

describe('the time that is shown', () => {
  /** On the second day of a year, for a project that is there since `since`. */
  const line = (some: Partial<Record<ResultNumberName, ResultNumber>>, { search = '', since = '2026-05-04' } = {}) => {
    const now = Date.parse('2027-01-02T09:00:00Z')
    const view = readResultsView(search, now)
    return render(<PeriodLine name="Storefront" view={view} results={{ ...results(numbersOf(some)), since }} now={now} isRunning={view.period.end.getTime() > now} onPeriod={() => undefined} />)
  }
  const offered = (html: string) => /data-results-offered="">([^<]*)</.exec(html)?.[1] ?? null

  test('in the first days of a year, with little to count yet, the time that has just ended is offered by its name', () => {
    expect(textOf(line({}))).toContain('Storefront, January to March 2027, compared with the three months before. It is not over yet, and most numbers still have too little to count. Show October to December 2026')
    expect(offered(line({}, { search: '?period=month' }))).toBe('Show December 2026')
    expect(offered(line({}, { search: '?period=year' }))).toBe('Show 2026')
    // a release was frozen on the first working day
    expect(offered(line({ tested: counted(0.4) }))).toBe('Show October to December 2026')
  })

  test('not once half of it is counted, not where nothing was before, and not for a time that is over', () => {
    const counts = line({ agreed: counted(3.5), sentBack: counted(0.1), tested: counted(0.4) })
    expect(offered(counts)).toBeNull()
    expect(textOf(counts)).toContain(en('specs.results.about.running'))
    const isNew = line({}, { since: '2027-01-01' })
    expect(offered(isNew)).toBeNull()
    expect(textOf(isNew)).toContain(en('specs.results.about.running'))
    const over = line({}, { search: '?from=2026-10' })
    expect(offered(over)).toBeNull()
    expect(textOf(over)).not.toContain('It is not over yet')
  })
})

describe('the cards', () => {
  test('six, in the order of the picture, each with its name, its value and one sentence that says how it is counted', () => {
    const html = cards({ agreed: counted(3.5), merged: counted(6), sentBack: { ...counted(0.09), part: 2, from: 22 }, tested: { ...counted(0.82), part: 31, from: 38 }, differences: { ...counted(0.875), part: 7, from: 8 }, cost: { ...counted(4.1), totalUsd: 57 } })
    expect([...html.matchAll(/data-result="([^"]+)"/g)].map((m) => m[1])).toEqual([...RESULT_NUMBERS])
    for (const [name, value] of [['agreed', '3.5 days'], ['merged', '6 days'], ['sentBack', '9%'], ['tested', '82%'], ['differences', '7 of 8'], ['cost', '$4.10']] as const) {
      const text = textOf(card(html, name))
      expect(text).toContain(en(`specs.results.${name}.name`))
      expect(text).toContain(value)
      expect(text).toContain(en(`specs.results.${name}.how`))
    }
  })

  test('five where no AI is used: neither a card nor a column speaks of agents', () => {
    const shown = RESULT_NUMBERS.filter((name) => name !== 'cost')
    const some = { agreed: counted(3.5), cost: none('no_agent') }
    const html = render(<ResultCards shown={shown} numbers={numbersOf(some)} points={points} linkOf={(name, words) => <a href={`#${name}`}>{words}</a>} isCounting={false} onRetry={() => undefined} />)
    expect([...html.matchAll(/data-result="([^"]+)"/g)].map((m) => m[1])).toEqual(shown)
    const table = render(<ResultsTable shown={shown} results={{ projects: [project('Shop', some), project('New', {})], moreProjects: 0 }} problem={null} isRetrying={false} onRetry={() => undefined} current={null} sort={BY_NAME} onSort={() => undefined} hrefOf={(p) => `/${p.key}`} />)
    expect([...table.matchAll(/data-results-cell="([^"]+)"/g)].map((m) => m[1])).toEqual(shown)
    expect(table.match(/role="columnheader"/g)).toHaveLength(6)
    expect(table).toContain('aria-colspan="5"')
    expect(textOf(table)).not.toContain(en('specs.results.table.cost'))
  })

  test('better and worse are said, not only coloured', () => {
    const before = (value: number) => ({ value, from: 9, part: 3 })
    const html = cards({ agreed: { ...counted(3), before: before(5) }, sentBack: { ...counted(0.3), before: before(0.2) }, tested: { ...counted(0.5), before: before(0.5) } })
    expect(card(html, 'agreed')).toContain('data-result-change="good"')
    expect(textOf(card(html, 'agreed'))).toMatch(/2 days faster\s*Better than before/)
    expect(card(html, 'sentBack')).toContain('data-result-change="bad"')
    expect(textOf(card(html, 'sentBack'))).toMatch(/was 20%\s*Worse than before/)
    expect(card(html, 'tested')).toContain('data-result-change="same"')
    expect(textOf(card(html, 'tested'))).toContain('as before')
    expect(textOf(card(html, 'tested'))).not.toMatch(/Better|Worse/)
  })

  test('without data there is a sentence and no number, and no line', () => {
    const html = cards({})
    for (const name of RESULT_NUMBERS) {
      const value = /data-result-value="">([^<]*)</.exec(card(html, name))![1]!
      expect(value).not.toMatch(/%|\$|\b0\b/)
      expect(card(html, name)).not.toContain('data-result-trend')
      expect(card(html, name)).not.toContain('data-result-change')
    }
    expect(textOf(card(html, 'merged'))).toContain('Not enough yet, from 5 finished items on')
  })

  test('"None found" is not said while differences from old documents wait', () => {
    const html = card(cards({ differences: { ...none('none_found'), leftOut: 96 } }), 'differences')
    expect(textOf(html)).toContain('96 from old documents wait for a decision today, and do not count here.')
    expect(textOf(html)).not.toContain('None found')
    expect(textOf(card(cards({ differences: none('none_found') }), 'differences'))).toContain('None found')
  })

  test('a number that could not be counted has a button to try again, and nothing to open', () => {
    const html = cards({ agreed: counted(2), cost: none('failed') })
    expect(card(html, 'cost')).toContain('data-result-retry')
    expect(card(html, 'cost')).not.toContain('href="#cost"')
    expect(textOf(card(html, 'cost'))).toContain('Could not be counted just now')
    expect(card(html, 'agreed')).toContain('href="#agreed"')
    expect(card(cards({ cost: none('failed') }, true), 'cost')).toContain('aria-disabled="true"')
  })

  test('the line stands from two values on, with its end marked', () => {
    const trend = [...Array.from({ length: 9 }, () => null), 4, null, 3]
    const html = cards({ agreed: { ...counted(3), trend }, merged: { ...counted(3), trend: trend.with(9, null) } })
    expect(card(html, 'agreed')).toContain('data-result-trend="2"')
    expect(card(html, 'agreed')).toContain('data-result-dot="11"')
    expect(card(html, 'merged')).not.toContain('data-result-trend')
  })

  test('while it is counted there are six empty cards that nobody reads out', () => {
    const html = cards(null)
    expect(html).toContain('data-results-cards="loading"')
    expect(html.match(/<li/g)).toHaveLength(6)
    expect(textOf(html).trim()).toBe('')
  })
})

describe('the table', () => {
  const projects: OrgResultsProject[] = [
    project('Storefront checkout', { agreed: counted(3.5), merged: counted(6), sentBack: { ...counted(0.09), part: 2 }, cost: none('cost_unknown') }),
    project('Customer portal', {}),
    project('Warehouse app', { agreed: counted(5) }),
  ]
  const table = (over: { sort?: ResultSort; current?: string | null; list?: OrgResultsProject[]; more?: number } = {}) =>
    render(<ResultsTable results={{ projects: over.list ?? projects, moreProjects: over.more ?? 0 }} problem={null} isRetrying={false} onRetry={() => undefined} current={over.current ?? null} sort={over.sort ?? BY_NAME} onSort={() => undefined} hrefOf={(p) => `/at/${p.key}`} />)
  const names = (html: string) => [...html.matchAll(/data-results-project="([^"]+)"/g)].map((m) => m[1])

  test('a line for each project with a link to its results; one with nothing to count says so across its line', () => {
    const html = table()
    expect(names(html)).toEqual(['CUSTOM', 'STOREF', 'WAREHO'])
    expect(html).toContain('href="/at/STOREF"')
    expect(html.match(/data-results-none/g)).toHaveLength(1)
    expect(textOf(html)).toContain('Not enough yet, from 5 finished items on')
    // a reason with few words stands in its cell; a dash has its reason for the pointer, and what it means below the table
    expect(html).toContain('>Cost not known</span>')
    expect(html).toContain('title="Not enough yet, from 5 finished items on"')
    expect(textOf(html)).toContain('– means nothing to count, or too little.')
  })

  test('every column can be sorted by, and the one that is says which way', () => {
    const html = table({ sort: { by: 'agreed', isDown: true } })
    expect([...html.matchAll(/data-results-sort-by="([^"]+)"/g)].map((m) => m[1])).toEqual(['name', ...RESULT_NUMBERS])
    expect(html.match(/aria-sort="descending"/g)).toHaveLength(1)
    expect(html.match(/aria-sort="none"/g)).toHaveLength(6)
    expect(names(html)).toEqual(['WAREHO', 'STOREF', 'CUSTOM'])
    // the same on a phone, where the heads of the columns do not show
    expect(html).toContain('<option value="-agreed" selected="">To agreed, the most first</option>')
    expect(html.match(/<option/g)).toHaveLength(14)
  })

  test('the project of the page is marked, and what the list leaves out is said', () => {
    expect(table({ current: projects[0]!.id }).match(/aria-current="page"/g)).toHaveLength(1)
    expect(textOf(table({ more: 1 }))).toContain('1 more project is not in this list. The six numbers count it too.')
  })

  test('a number that failed is no "not enough"', () => {
    const html = table({ list: [project('Broken', { cost: none('failed') })] })
    expect(html).not.toContain('data-results-none')
    expect(html).toContain('>Could not be counted just now</span>')
  })
})
