/**
 * SPC-14 step 6: what the box and the page share. The filter chips add and remove filter words in the query (so the
 * address holds the whole search), in whatever spelling the API reads as that filter; quoted words are never
 * filters; the query is cut at the API's 200 characters; results group by kind in their ranked order.
 */
import { describe, expect, test } from 'bun:test'
import { groupResults, queryFilters, queryWords, resultPlace, searchableQuery, toggleFilter } from '../model'
import { commentResult, documentResult, itemResult } from './fixtures'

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

describe('the query', () => {
  test('trimmed, and cut at 200 characters (emoji count as one), as the API takes it', () => {
    expect(searchableQuery('  lockout  ')).toBe('lockout')
    expect(searchableQuery('   ')).toBe('')
    const emoji = '🔒'.repeat(250)
    expect([...searchableQuery(emoji)]).toHaveLength(200)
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
  })

  test("where a result is: a section's heading path, an item's key, a comment's document", () => {
    expect(resultPlace(documentResult())).toBe('Requirement 2 > Acceptance Criteria')
    expect(resultPlace(itemResult())).toBe('NEX-12')
    expect(resultPlace(commentResult())).toBe('Requirements')
  })
})
