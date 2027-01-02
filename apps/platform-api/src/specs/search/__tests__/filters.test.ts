/** SPC-14: the filters of the search box, the object types they leave, the request rules and the cursor (no database). */
import { describe, expect, test } from 'bun:test'
import { decodeSpecsSearchCursor, encodeSpecsSearchCursor, parseSpecsSearchQuery, SpecsSearchQuery, specsSearchFilterKeys } from '@nexgile/platform-client'
import { namesSpec } from '../names.ts'
import { documentKindsOf, searchTypes } from '../query.ts'

describe('the filters of the box', () => {
  test('in:comments is:open lockout: open comment threads with the word', () => {
    const { text, filters } = parseSpecsSearchQuery('in:comments is:open lockout')
    expect(text).toBe('lockout')
    expect(filters).toEqual({ types: ['comment'], threadStates: ['open'] })
    expect(searchTypes(undefined, filters)).toEqual(['comment'])
  })

  test('every key: values normalised, repeated values are alternatives, the words keep their order', () => {
    const { text, filters } = parseSpecsSearchQuery('reset project:nex project:ops spec:Sign-In kind:system-design status:in-progress status:done assignee:me IN:Items password')
    expect(text).toBe('reset password')
    expect(filters).toEqual({
      projectKeys: ['NEX', 'OPS'],
      specSlugs: ['sign-in'],
      kinds: ['system_design'],
      statuses: ['in_progress', 'done'],
      assigneeMe: true,
      types: ['work_item'],
    })
    expect(specsSearchFilterKeys(filters)).toEqual(['in', 'project', 'spec', 'kind', 'status', 'assignee'])
  })

  test('an unknown key or value, a filter inside quotes and a negated filter stay text', () => {
    expect(parseSpecsSearchQuery('in:everything status:lost assignee:ann is:closed project:toolongkey foo:bar')).toEqual({
      text: 'in:everything status:lost assignee:ann is:closed project:toolongkey foo:bar',
      filters: {},
    })
    expect(parseSpecsSearchQuery('"in:comments lock" -in:items x')).toEqual({ text: '"in:comments lock" -in:items x', filters: {} })
    // an open quote runs to the end, as websearch_to_tsquery reads it
    expect(parseSpecsSearchQuery('a "b in:comments').text).toBe('a "b in:comments')
  })

  test('filters only: no words', () => {
    expect(parseSpecsSearchQuery('  in:documents   kind:requirements ').text).toBe('')
  })

  test('filters that cannot all hold leave no object type', () => {
    expect(searchTypes(undefined, parseSpecsSearchQuery('in:documents status:done x').filters)).toEqual([])
    expect(searchTypes('work_item', parseSpecsSearchQuery('is:resolved x').filters)).toEqual([])
    expect(searchTypes(undefined, parseSpecsSearchQuery('kind:design x').filters)).toEqual(['document', 'comment'])
    expect(searchTypes('comment', {})).toEqual(['comment'])
    expect(searchTypes(undefined, {})).toEqual(['document', 'comment', 'work_item', 'test_case', 'open_point'])
    // TST-1: in:tests keeps test cases; a work item status leaves none of them
    expect(searchTypes(undefined, parseSpecsSearchQuery('in:tests checkout').filters)).toEqual(['test_case'])
    expect(searchTypes(undefined, parseSpecsSearchQuery('in:tests status:done x').filters)).toEqual([])
    // REG-1: in:points keeps open points
    expect(searchTypes(undefined, parseSpecsSearchQuery('in:points refund').filters)).toEqual(['open_point'])
    expect(searchTypes(undefined, parseSpecsSearchQuery('in:point status:done x').filters)).toEqual([])
  })
})

describe('kind:', () => {
  test("kind:design keeps the documents of the Design page too; every other kind keeps itself", () => {
    const kinds = (q: string) => documentKindsOf(parseSpecsSearchQuery(q).filters.kinds ?? [])
    expect(kinds('kind:design throttle')).toEqual(['design', 'system_design'])
    expect(kinds('kind:system-design throttle')).toEqual(['system_design'])
    expect(kinds('kind:system_design kind:design kind:tasks')).toEqual(['system_design', 'design', 'tasks'])
    expect(kinds('kind:feature')).toEqual(['feature'])
  })
})

describe('the name of a spec', () => {
  test('holds every typed word from the beginning of a word on', () => {
    expect(namesSpec('Zirconium scheduler', 'zirconium')).toBe(true)
    expect(namesSpec('Zirconium scheduler', 'sched zirconium')).toBe(true)
    expect(namesSpec('Zirconium  Scheduler', 'zirconium scheduler')).toBe(true)
    expect(namesSpec('Design review', 'sign')).toBe(false)
    expect(namesSpec('Sign-in design', 'sign')).toBe(true)
    expect(namesSpec('Sign in', 'sign up')).toBe(false)
    expect(namesSpec('請求書の送信', '送信')).toBe(true)
    expect(namesSpec('Ärzte', 'ärzte')).toBe(true)
    expect(namesSpec('Sign in', '')).toBe(false)
  })
})

describe('the request rules', () => {
  const parse = (query: Record<string, string>) => SpecsSearchQuery.safeParse(query)
  const field = (query: Record<string, string>) => {
    const r = parse(query)
    return r.success ? null : r.error.issues.map((i) => i.path.join('.'))
  }

  test('q: 1 to 200 characters after trimming, counted in code points', () => {
    expect(field({ q: '' })).toEqual(['q'])
    expect(field({ q: '    ' })).toEqual(['q'])
    expect(field({ q: 'x'.repeat(201) })).toEqual(['q'])
    expect(parse({ q: `  ${'x'.repeat(200)}  ` }).success).toBe(true)
    expect(parse({ q: '😀'.repeat(200) }).success).toBe(true)
    expect(field({ q: '😀'.repeat(201) })).toEqual(['q'])
  })

  test('limit 1 to 50, 20 by default; type one of three; projectId an id', () => {
    expect(field({ q: 'a', limit: '51' })).toEqual(['limit'])
    expect(field({ q: 'a', limit: '0' })).toEqual(['limit'])
    expect(parse({ q: 'a' }).data?.limit).toBe(20)
    expect(field({ q: 'a', type: 'spec' })).toEqual(['type'])
    expect(field({ q: 'a', projectId: 'NEX' })).toEqual(['projectId'])
    expect(field({ q: 'a', other: 'x' })).not.toBeNull()
  })

  test('a cursor decodes to pages 2 to 10 only', () => {
    const second = encodeSpecsSearchCursor({ page: 2, offset: 20 })
    expect(decodeSpecsSearchCursor(second)).toEqual({ page: 2, offset: 20 })
    expect(parse({ q: 'a', cursor: encodeSpecsSearchCursor({ page: 10, offset: 450 }) }).success).toBe(true)
    // after a first page that had room for nothing but what the words are the name of
    expect(decodeSpecsSearchCursor(encodeSpecsSearchCursor({ page: 2, offset: 0 }))).toEqual({ page: 2, offset: 0 })
    expect(field({ q: 'a', cursor: encodeSpecsSearchCursor({ page: 4, offset: 1 }) })).toEqual(['cursor'])
    // the eleventh page, a first page, an offset no pages could reach, junk
    expect(field({ q: 'a', cursor: encodeSpecsSearchCursor({ page: 11, offset: 500 }) })).toEqual(['cursor'])
    expect(field({ q: 'a', cursor: encodeSpecsSearchCursor({ page: 1, offset: 0 }) })).toEqual(['cursor'])
    expect(field({ q: 'a', cursor: encodeSpecsSearchCursor({ page: 3, offset: 101 }) })).toEqual(['cursor'])
    for (const junk of ['x', 'eyJ2IjoxfQ', '!!!', Buffer.from('{"v":1,"p":"2","o":20}').toString('base64url')]) expect(field({ q: 'a', cursor: junk })).toEqual(['cursor'])
  })
})
