/**
 * SPC-14 step 6: the search box and the search page, rendered with `react-dom/server`.
 *
 * - The box is a combobox: closed until it has words; then the first five results (kind, project key, title, where,
 *   the snippet with its marks) and "See all results", Up and Down choosing among them (`aria-activedescendant`).
 * - AC13: a search stopped at 3 s says `specs.search.errors.timeout`; PostgreSQL down says
 *   `specs.project.errors.unavailable`, as the issue's failure handling asks.
 * - The page groups the results (Documents, Comments, Work items), offers the box's filters as chips (pressed when the
 *   query holds them) and a chip that removes each other filter of the query.
 * - Ctrl+Shift+F (Cmd+Shift+F on macOS) is the box's shortcut.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { isSearchShortcut, searchProblem } from '../model'
import { SearchBoxView, type SearchBoxViewProps } from '../SearchBox'
import { SearchPageView } from '../SearchPage'
import { IDLE_SEARCH } from '../useSpecsSearch'
import { requirement } from '../everywhere/__tests__/fixtures'
import { DOC_ID, commentResult, documentResult, itemResult, namedThing, searched, testCaseResult } from './fixtures'

const noop = () => {}
const passage = requirement()
function box(props: Partial<SearchBoxViewProps>): string {
  return render(<SearchBoxView value="" open={false} active={-1} state={IDLE_SEARCH} mac={false} onChange={noop} onKeyDown={noop} onFocus={noop} onBlur={noop} onOpen={noop} onOpenNamed={noop} onOpenFound={noop} onSeeAll={noop} onActive={noop} {...props} />)
}
const page = (value: string, state = IDLE_SEARCH, on?: { tests: boolean; openPoints: boolean }) =>
  render(<SearchPageView orgSlug="acme-dev" value={value} state={state} onChange={noop} onOpen={noop} onMore={noop} onRetry={noop} {...(on ? { on } : {})} />)

function apiError(status: number, code: PlatformErrorCode, details?: Record<string, unknown>) {
  return new PlatformApiError({ status, code, message: 'English words a page never shows', ...(details ? { details } : {}), requestId: 'req_1' })
}

describe('the search box', () => {
  test('with the search in full depth it is called "Search everything", as in the bar of a page', () => {
    for (const shortcutBadge of [true, false]) {
      const html = box({ everything: true, shortcutBadge })
      expect(textOf(html)).toContain('Search everything')
      expect(html).toContain('placeholder="Search everything')
      expect(html).not.toContain('Search Specs')
    }
  })

  test('a result says its project only when it is another one than that of the page', () => {
    const state = { ...IDLE_SEARCH, query: 'lantern', status: 'done' as const, found: [passage] }
    expect(box({ value: 'lantern', open: true, state, here: passage.hit.projectKey })).not.toContain('data-project-key')
    for (const here of [undefined, 'OTHER']) expect(box({ value: 'lantern', open: true, state, here })).toContain(`data-project-key="${passage.hit.projectKey}"`)
  })

  test('EAS-5: with nothing in the project of the page, the last line leads to the search of all projects', () => {
    const state = { ...IDLE_SEARCH, query: 'lantern', status: 'done' as const }
    const html = box({ value: 'lantern', open: true, state, widens: true })
    expect(textOf(html)).toContain(en('specs.search.box.none'))
    expect(textOf(html)).toContain(en('specs.search.all.widenProject'))
    expect(textOf(html)).not.toContain(en('specs.search.box.seeAll', { query: 'lantern' }))
    expect(textOf(box({ value: 'lantern', open: true, state }))).toContain(en('specs.search.box.seeAll', { query: 'lantern' }))
  })

  test('closed without words: a labelled combobox with its shortcut, no results', () => {
    const html = box({})
    expect(html).toContain('role="combobox"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('aria-keyshortcuts="Control+Shift+F"')
    expect(html).toContain(`placeholder="${en('specs.search.box.placeholder', { keys: 'Ctrl+Shift+F' })}"`)
    expect(textOf(html)).toContain(en('specs.search.box.label'))
    expect(html).not.toContain('role="option"')
    expect(box({ mac: true })).toContain('aria-keyshortcuts="Meta+Shift+F"')
  })

  test('with words: the first five results with their marks, then "See all results"; the chosen one is the active descendant', () => {
    const items = [documentResult(), commentResult({ anchor: { threadId: '00000000-0000-4000-8000-0000000000c1', resolved: true } }), itemResult(), ...Array.from({ length: 4 }, (_, i) => documentResult({ title: `Design ${i}` }))]
    const html = box({ value: 'lockout', open: true, active: 1, state: searched(items) })
    expect(html).toContain('aria-expanded="true"')
    expect(html.match(/role="option"/g)).toHaveLength(6)
    expect(html.match(/data-search-option="/g)).toHaveLength(5)
    expect(html).toMatch(/aria-activedescendant="[^"]*-option-1"/)
    expect(html).toMatch(/id="[^"]*-option-1" role="option" aria-selected="true"/)
    const text = textOf(html)
    expect(text).toContain('Requirement 2 > Acceptance Criteria')
    expect(text).toContain('NEX-12')
    expect(text).toContain(en('specs.search.result.resolved'))
    expect(text).toContain(en('specs.search.kinds.workItem'))
    expect(text).toContain(en('specs.search.box.seeAll', { query: 'lockout' }))
    expect(text).not.toContain('Design 3')
    expect(html).toContain('<mark')
    expect(text).toContain(en('specs.search.box.count', { count: 5 }))
  })

  test('things found by their name: what is called just so before the results, the others after them, three at most', () => {
    const named = [
      namedThing({ exact: true }),
      namedThing({ kind: 'feedback', objectId: DOC_ID, key: 'FB-7', title: 'Winter release is late' }),
      namedThing({ kind: 'knowledge', projectId: null, projectKey: null, title: 'Winter release plan.pdf' }),
      namedThing({ kind: 'theme', title: 'Winter releases' }),
    ]
    const html = box({ value: 'winter release', open: true, state: searched([documentResult(), itemResult()], { named }) })
    expect([...html.matchAll(/data-search-option="([^"]*)"/g)].map(m => m[1])).toEqual(['release', 'document', 'work_item', 'feedback', 'knowledge'])
    const text = textOf(html)
    expect(text).toContain('FB-7')
    expect(text).toContain(en('specs.search.named.kind.orgKnowledge'))
    expect(text).toContain(en('specs.search.box.count', { count: 5 }))
    expect(text).not.toContain('Winter releases')
    // only by its name: there is a result
    expect(textOf(box({ value: 'winter', open: true, state: searched([], { named }) }))).not.toContain(en('specs.search.box.none'))
  })

  test('a mistyped word: no results, and the search it was probably meant to be as a line to choose', () => {
    const html = box({ value: 'invoise', open: true, state: searched([], { query: 'invoise', instead: 'invoice' }) })
    expect([...html.matchAll(/data-search-option="([^"]*)"/g)].map(m => m[1])).toEqual(['instead'])
    const text = textOf(html)
    expect(text).toContain(en('specs.search.box.none'))
    expect(text).toContain(en('specs.search.instead', { query: 'invoice' }))
    const onPage = page('invoise', searched([], { query: 'invoise', instead: 'invoice' }))
    expect(onPage).toContain('data-search-instead')
    expect(textOf(onPage)).toContain(en('specs.search.instead', { query: 'invoice' }))
    expect(page('quokka', searched([], { query: 'quokka' }))).not.toContain('data-search-instead')
  })

  test('nothing has all of the words: the box and the page say so above what has the most of them, also to a screen reader', () => {
    const some = searched([documentResult(), itemResult()], { query: 'contract nobody pays', partly: true })
    const says = en('specs.search.partly', { count: 2 })
    const html = box({ value: 'contract nobody pays', open: true, state: some })
    expect(html.indexOf('data-search-partly')).toBeGreaterThan(0)
    expect(html.indexOf('data-search-partly')).toBeLessThan(html.indexOf('data-search-option'))
    expect(html).toMatch(new RegExp(`data-search-status="">${says} ${en('specs.search.box.count', { count: 2 })}<`))
    const onPage = page('project:NEX contract nobody pays', searched([documentResult(), itemResult()], { query: 'project:NEX contract nobody pays', partly: true }))
    expect(onPage).toMatch(new RegExp(`data-search-count="2"><span[^>]*data-search-partly="">${says}</span>`))
    expect(textOf(onPage)).toContain(en('specs.search.page.results', { count: 2 }))
    // what stands in Knowledge and feedback may have all of them: the way there comes after the results
    expect(onPage.indexOf('data-search-elsewhere')).toBeGreaterThan(onPage.indexOf('data-search-results'))
    // of one
    expect(textOf(box({ value: 'contract nobody', open: true, state: searched([itemResult()], { query: 'contract nobody', partly: true }) }))).toContain(en('specs.search.partly', { count: 1 }))
    // closed, and with everything found, nothing of it is there
    expect(box({ value: 'contract nobody pays', open: false, state: some })).not.toContain('data-search-partly')
    const all = searched([documentResult()], { query: 'contract' })
    for (const view of [box({ value: 'contract', open: true, state: all }), page('contract', all)]) {
      expect(view).not.toContain('data-search-partly')
      expect(view).not.toContain('data-search-elsewhere')
    }
  })

  test('no results, and while searching', () => {
    expect(textOf(box({ value: 'quokka', open: true, state: searched([]) }))).toContain(en('specs.search.box.none'))
    expect(textOf(box({ value: 'quokka', open: true, state: { ...IDLE_SEARCH, query: 'quokka', status: 'loading' } }))).toContain(en('specs.search.box.searching'))
  })

  test('AC13: a search stopped at 3 s says specs.search.errors.timeout; PostgreSQL down says specs.project.errors.unavailable', () => {
    const timeout = searchProblem(apiError(503, 'unavailable', { reason: 'search_timeout' }))
    expect(timeout.key).toBe('specs.search.errors.timeout')
    const html = box({ value: 'the', open: true, state: { ...IDLE_SEARCH, query: 'the', status: 'error', problem: timeout } })
    expect(textOf(html)).toContain('Search took too long. Try more specific words.')
    expect(html).toContain('data-search-problem="specs.search.errors.timeout"')
    const down = searchProblem(apiError(503, 'unavailable'))
    expect(down.key).toBe('specs.project.errors.unavailable')
    expect(textOf(box({ value: 'the', open: true, state: { ...IDLE_SEARCH, query: 'the', status: 'error', problem: down } }))).toContain(en('specs.project.errors.unavailable'))
    expect(searchProblem(apiError(429, 'rate_limited')).key).toBe('specs.project.errors.rateLimited')
    expect(searchProblem(apiError(403, 'feature_disabled')).key).toBe('specs.project.errors.disabled')
  })

  test('Ctrl+Shift+F, and Cmd+Shift+F on macOS; not with Alt, not without Shift', () => {
    const key = (over: Partial<KeyboardEvent>) => ({ code: 'KeyF', key: 'F', altKey: false, ctrlKey: false, metaKey: false, shiftKey: true, ...over })
    expect(isSearchShortcut(key({ ctrlKey: true }), false)).toBe(true)
    expect(isSearchShortcut(key({ metaKey: true }), true)).toBe(true)
    expect(isSearchShortcut(key({ metaKey: true }), false)).toBe(false)
    expect(isSearchShortcut(key({ ctrlKey: true, altKey: true }), false)).toBe(false)
    expect(isSearchShortcut(key({ ctrlKey: true, shiftKey: false }), false)).toBe(false)
    expect(isSearchShortcut(key({ ctrlKey: true, code: 'KeyG', key: 'G' }), false)).toBe(false)
  })
})

describe('the search page', () => {
  test('results in three groups, each in its ranked order; a comment names its document; a section shows its heading path', () => {
    const html = page('lockout', searched([itemResult(), documentResult(), commentResult(), documentResult({ title: 'Design', headingPath: 'Overview' })]))
    const groups = [...html.matchAll(/data-search-group="([a-z_]+)"/g)].map(m => m[1])
    expect(groups).toEqual(['document', 'comment', 'work_item'])
    const text = textOf(html)
    expect(text).toContain(`${en('specs.search.groups.documents')} (2)`)
    expect(text.indexOf('Requirements')).toBeLessThan(text.indexOf('Design'))
    expect(text).toContain(en('specs.search.result.commentOn', { title: 'Sign in: Requirements' }))
    expect(text).toContain('Sign in: Requirements')
    expect(text).toContain('Requirement 2 > Acceptance Criteria')
    expect(text).not.toContain('sign-in ·')
    expect(text).toContain(en('specs.search.page.results', { count: 4 }))
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-12"')
    expect(html).toContain('<h1')
    expect(html).toContain('role="search"')
  })

  test('QAL-2: a hit whose rule the code does not follow today says so, with the ways to the difference and the work; the whole row is the link', () => {
    const known = { why: 'code_is_wrong', does: 'more than 45 days late', right: null, differences: [3], openPoint: null, at: null, work: [{ key: 'NEX-5', title: 'Lapse on the 61st day' }] } as const
    const html = page('unpaid', searched([documentResult({ codeToday: [{ place: 'REQ-PRL-005', known: [{ ...known, differences: [3], work: [...known.work] }] }] }), documentResult()]))
    expect(html.match(/data-search-code-today="/g)).toEqual(['data-search-code-today="'])
    expect(textOf(html)).toContain('REQ-PRL-005')
    expect(textOf(html)).toContain('more than 45 days late')
    for (const href of ['/o/acme-dev/specs/NEX/differences/3', '/o/acme-dev/specs/NEX/items/NEX-5']) expect(html).toContain(`href="${href}"`)
    // the links of the note lie above the link that covers the row
    expect(html).toMatch(/<div class="relative [^"]*" data-search-code-today=/)
    expect(html).toContain('after:inset-0')
  })

  test('filter chips mirror the box: pressed when the query holds the filter (in any spelling), and one chip removes each other filter', () => {
    const html = page('lockout in:docs is:open project:nex status:in-progress', searched([documentResult()]))
    expect(html).toMatch(/aria-pressed="true"[^>]*data-search-chip="in:documents"/)
    expect(html).toMatch(/aria-pressed="true"[^>]*data-search-chip="is:open"/)
    expect(html).toMatch(/aria-pressed="false"[^>]*data-search-chip="in:comments"/)
    expect(html).toContain('data-search-chip="project:NEX"')
    expect(html).toContain('data-search-chip="status:in_progress"')
    expect(html).toContain(`aria-label="${en('specs.search.filters.remove', { filter: 'project:NEX' })}"`)
  })

  test('before any words, with none found, and a search past 3 s', () => {
    expect(textOf(page(''))).toContain(en('specs.search.page.empty'))
    expect(textOf(page('quokka', searched([], { query: 'quokka' })))).toContain(en('specs.search.page.none', { query: 'quokka' }))
    const html = page('the', { ...IDLE_SEARCH, query: 'the', status: 'error', problem: { key: 'specs.search.errors.timeout', retryable: true } })
    expect(textOf(html)).toContain('Search took too long. Try more specific words.')
  })

  test('things found by their name stand above the groups, three of them until somebody asks for all, and count', () => {
    const named = Array.from({ length: 7 }, (_, i) => namedThing({ title: `Winter release ${i}`, objectId: `00000000-0000-4000-8000-00000000010${i}` }))
    const html = page('winter', searched([documentResult()], { named: [namedThing({ kind: 'change_request', key: 'CR-4', title: 'Winter prices' }), ...named] }))
    expect([...html.matchAll(/data-search-group="([^"]*)"/g)].map(m => m[1])).toEqual(['named', 'document'])
    expect(html.match(/data-search-named="/g)).toHaveLength(3)
    expect(html.match(/data-search-result-link/g)).toHaveLength(4)
    const text = textOf(html)
    expect(text).toContain('CR-4 Winter prices')
    expect(text).toContain(en('specs.search.named.more', { count: 5 }))
    expect(text).toContain(en('specs.search.page.results', { count: 9 }))
    expect(page('lockout', searched([documentResult()]))).not.toContain('data-search-group="named"')
    // a thing with this name and no passage is not nothing
    expect(textOf(page('winter', searched([], { named })))).not.toContain(en('specs.search.page.none', { query: 'winter' }))
  })

  test('with nothing found it says what is not read here, and in one project leads to the searches that read it', () => {
    const html = page('project:NEX "cold room" & more', searched([], { query: 'project:NEX "cold room" & more' }))
    expect(textOf(html)).toContain(en('specs.search.elsewhere.note'))
    expect([...html.matchAll(/<a href="([^"]*)"/g)].map(m => m[1]!.replaceAll('&amp;', '&')).filter(href => href.includes('?q='))).toEqual([
      '/o/acme-dev/specs/NEX/knowledge?q=%22cold%20room%22%20%26%20more',
      '/o/acme-dev/specs/NEX/feedback?q=%22cold+room%22+%26+more',
    ])
    for (const query of ['quokka', 'project:NEX project:SHOP quokka']) {
      const any = page(query, searched([], { query }))
      expect(textOf(any)).toContain(en('specs.search.elsewhere.note'))
      expect(any).not.toContain('/knowledge?q=')
    }
    // filters without a word say what is missing
    expect(textOf(page('project:NEX', searched([], { query: 'project:NEX' })))).not.toContain(en('specs.search.elsewhere.note'))
  })

  test('TST-1: test cases are their own group, last, with the case key below the title and a link to the case', () => {
    const html = page('lockout', searched([testCaseResult(), itemResult()]))
    expect([...html.matchAll(/data-search-group="([a-z_]+)"/g)].map(m => m[1])).toEqual(['work_item', 'test_case'])
    const text = textOf(html)
    expect(text).toContain(`${en('specs.search.groups.tests')} (1)`)
    expect(text).toContain('Five failed sign-ins start a lockout')
    expect(html).toContain('data-search-result="test_case"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/cases/4"')
    expect(html).toMatch(/data-search-place="">TC-4</)
  })

  test('TST-1: the in:tests chip and help word while test cases are on, neither while they are off; a typed in:tests still has its remove chip', () => {
    expect(page('lockout')).toMatch(/aria-pressed="false"[^>]*data-search-chip="in:tests"/)
    expect(page('lockout in:tests')).toMatch(/aria-pressed="true"[^>]*data-search-chip="in:tests"/)
    expect(textOf(page('lockout'))).toContain('in:tests')
    const off = page('lockout', IDLE_SEARCH, { tests: false, openPoints: true })
    expect(off).not.toContain('data-search-chip="in:tests"')
    expect(textOf(off)).not.toContain('in:tests')
    const typed = page('lockout in:tests', IDLE_SEARCH, { tests: false, openPoints: true })
    expect(typed).toContain(`aria-label="${en('specs.search.filters.remove', { filter: 'in:tests' })}"`)
  })

  test('more results: the button while there is a next page', () => {
    expect(page('lockout', searched([documentResult()], { nextCursor: 'abc' }))).toContain('data-search-more=""')
    expect(page('lockout', searched([documentResult()]))).not.toContain('data-search-more')
  })
})
