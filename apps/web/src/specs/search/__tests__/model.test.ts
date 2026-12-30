/**
 * SPC-14 step 6: what the box and the page share. The filter chips add and remove filter words in the query (so the
 * address holds the whole search), in whatever spelling the API reads as that filter; quoted words are never
 * filters; the query is cut at the API's 200 characters; results group by kind in their ranked order.
 */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import type { SpecsSearchNamed } from '@nexgile/platform-client'
import { i18n } from '../../__tests__/fixtures'
import { FILTER_CHIPS, FILTER_SYNTAX, groupResults, hasOnlyFilters, queryFilters, namedTells, queryWords, resultPlace, resultTells, resultTitle, SEARCH_KINDS, searchableQuery, toggleFilter, wordsOf } from '../model'
import { commentResult, documentResult, itemResult, testCaseResult } from './fixtures'

setupI18n()
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('filter words', () => {
  test('a chip adds its word, and takes it away again in any spelling the API reads as it', () => {
    expect(toggleFilter('lockout', 'in:comments')).toBe('lockout in:comments')
    expect(toggleFilter('lockout in:comments', 'in:comments')).toBe('lockout')
    expect(toggleFilter('lockout IN:Comment', 'in:comments')).toBe('lockout')
    expect(toggleFilter('in:docs lockout', 'in:documents')).toBe('lockout')
    expect(toggleFilter('lockout status:in-progress', 'status:in_progress')).toBe('lockout')
    expect(toggleFilter('lockout project:nex', 'project:NEX')).toBe('lockout')
    expect(toggleFilter('', 'assignee:me')).toBe('assignee:me')
  })

  test('words in quotes are words, never filters; a quoted phrase stays whole', () => {
    expect(queryWords('"in:comments lock" the account')).toEqual(['"in:comments lock"', 'the', 'account'])
    expect(queryFilters('"in:comments" lockout')).toEqual([])
    expect(toggleFilter('"in:comments" lockout', 'in:comments')).toBe('"in:comments" lockout in:comments')
  })

  test('the filters a query holds, as the chips name them', () => {
    expect(queryFilters('lockout in:docs in:comment project:nex spec:sign-in kind:system-design status:done assignee:me is:resolved')).toEqual([
      'in:documents',
      'in:comments',
      'project:NEX',
      'spec:sign-in',
      'kind:system_design',
      'status:done',
      'assignee:me',
      'is:resolved',
    ])
    // an unknown key or value is a word
    expect(queryFilters('in:everything colour:red is:maybe')).toEqual([])
  })
})

describe('TST-1: the in:tests filter', () => {
  test('its chip adds and removes it, in any spelling the API reads as it; it is a filter, not a word', () => {
    expect(toggleFilter('lockout', 'in:tests')).toBe('lockout in:tests')
    expect(toggleFilter('lockout in:test', 'in:tests')).toBe('lockout')
    expect(toggleFilter('IN:Tests lockout', 'in:tests')).toBe('lockout')
    expect(queryFilters('lockout in:tests in:items')).toEqual(['in:tests', 'in:items'])
    expect(queryFilters('"in:tests" lockout')).toEqual([])
  })

  test('while test cases or open points are off, neither their chip nor their help word is offered', () => {
    const all = { tests: true, openPoints: true }
    expect(wordsOf(FILTER_CHIPS, all)).toEqual([...FILTER_CHIPS])
    expect(wordsOf(FILTER_SYNTAX, all)).toEqual([...FILTER_SYNTAX])
    for (const [off, token] of [['tests', 'in:tests'], ['openPoints', 'in:points']] as const) {
      expect(wordsOf(FILTER_CHIPS, { ...all, [off]: false }).map(c => c.token)).toEqual(FILTER_CHIPS.map(c => c.token).filter(word => word !== token))
      expect(wordsOf(FILTER_SYNTAX, { ...all, [off]: false })).toEqual(FILTER_SYNTAX.filter(word => word !== token))
    }
  })
})

describe('the query', () => {
  test('trimmed, and cut at 200 characters (emoji count as one), as the API takes it', () => {
    expect(searchableQuery('  lockout  ')).toBe('lockout')
    expect(searchableQuery('   ')).toBe('')
    const emoji = '🔒'.repeat(250)
    expect([...searchableQuery(emoji)]).toHaveLength(200)
  })

  test('filters alone are told apart from words that find nothing', () => {
    for (const q of ['is:open', ' in:docs  assignee:me ']) expect(hasOnlyFilters(q)).toBe(true)
    for (const q of ['', ' ', 'lockout', 'is:open lockout', '"is:open"', 'is:maybe']) expect(hasOnlyFilters(q)).toBe(false)
  })
})

describe('results', () => {
  test('grouped by kind, each kind in the order the search ranked it', () => {
    const a = documentResult({ title: 'A' })
    const b = itemResult()
    const c = documentResult({ title: 'C' })
    const d = commentResult()
    const groups = groupResults([a, b, c, d])
    expect(groups.document.map(r => r.title)).toEqual(['A', 'C'])
    expect(groups.work_item).toEqual([b])
    expect(groups.comment).toEqual([d])
    expect(groups.test_case).toEqual([])
  })

  test('TST-1: test cases are a fourth group, and REG-1: open points a fifth; a case shows its key below its title', () => {
    const tc = testCaseResult()
    const groups = groupResults([tc, documentResult()])
    expect(groups.test_case).toEqual([tc])
    expect(SEARCH_KINDS).toEqual(['document', 'comment', 'work_item', 'test_case', 'open_point'])
    expect(resultPlace(tc)).toBe('TC-4')
    expect(resultPlace(testCaseResult({ anchor: {} }))).toBe('')
  })

  test("where a result is: a document's section, an item's key; what it is called: a spec's document with the spec's name, never with its address", () => {
    expect(resultPlace(documentResult())).toBe('Requirement 2 > Acceptance Criteria')
    // the start of a document has no heading, and a comment is beside a place that its words name
    expect(resultPlace(documentResult({ headingPath: undefined }))).toBe('')
    expect(resultPlace(itemResult())).toBe('NEX-12')
    expect(resultPlace(commentResult())).toBe('')
    const t = i18n.getFixedT('en')
    expect(resultTitle(t, documentResult())).toBe('Sign in: Requirements')
    expect(resultTitle(t, commentResult())).toBe('Comment on Sign in: Requirements')
    // a document of the project has no spec
    expect(resultTitle(t, documentResult({ documentKind: 'feature', specSlug: undefined, specTitle: undefined, title: 'Sign-in' }))).toBe('Sign-in')
    expect(resultTitle(t, itemResult())).toBe('Lock the account after five failures')
  })

  test('two of one name: a document by the short name of its spec or its own, also in the title of a comment on it; one document twice is one', () => {
    const t = i18n.getFixedT('en')
    const feature = (n: number, documentName: string, over = {}) => documentResult({ documentId: ID(n), documentKind: 'feature', specSlug: undefined, specTitle: undefined, documentName, title: 'Basket', ...over })
    const found = [feature(1, 'basket'), feature(2, 'basket-2'), feature(2, 'basket-2', { headingPath: 'Rules' }), feature(3, 'basket', { projectKey: 'TILL' }), feature(4, 'till', { title: 'Till' }), documentResult({ documentId: ID(5) }), commentResult({ documentId: ID(6), documentKind: 'requirements', specSlug: 'sign-in-2' }), itemResult(), itemResult()]
    const tells = resultTells(found)
    expect(found.map((result) => resultTitle(t, result, tells.get(result)))).toEqual([
      'Basket (basket)', 'Basket (basket-2)', 'Basket (basket-2)', 'Basket', 'Till', 'Sign in: Requirements (sign-in)', 'Comment on Sign in: Requirements (sign-in-2)', 'Lock the account after five failures', 'Lock the account after five failures',
    ])
  })

  test('two things of one kind and one name go by the day they were changed; whatever has a key, another kind or another project needs none', () => {
    const t = i18n.getFixedT('en')
    const thing = (n: number, over: Partial<SpecsSearchNamed>): SpecsSearchNamed => ({ kind: 'test_run', objectId: ID(n), projectId: ID(99), projectKey: 'SHOP', key: null, title: 'Before the release', exact: true, url: '/o/a', updatedAt: '2026-12-01T10:00:00.000Z', ...over })
    const things = [thing(1, {}), thing(2, { updatedAt: '2026-12-05T10:00:00.000Z' }), thing(3, { kind: 'question_set' }), thing(4, { projectKey: 'TILL' }), thing(5, { kind: 'theme', key: 'THM-1' }), thing(6, { kind: 'theme', key: 'THM-2' }), thing(7, { kind: 'project', projectKey: 'SHOP' }), thing(8, { kind: 'project', projectKey: 'SHOP' })]
    expect([...namedTells(things, t)].map(([{ objectId }, tell]) => [objectId, tell])).toEqual([[ID(1), 'changed Dec 1, 2026'], [ID(2), 'changed Dec 5, 2026']])
  })
})
