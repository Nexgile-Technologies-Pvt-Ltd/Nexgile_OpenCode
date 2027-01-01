/** AUT-3 (#2350): the filters of a trigger against an event of a repository, one check for each row, and patterns that nobody can hold a server up with. */
import { describe, expect, test } from 'bun:test'
import { FIELD_VALUES, FIELDS_OF_EVENT, filterProblem, REPOSITORY_EVENT_TYPES, REPOSITORY_FILTER_OPS, type FieldValues, type RepositoryFilter } from '@nexgile/platform-client'
import { isIn, matchRepository, patternProblem } from '../match.ts'

const values: FieldValues = { author: 'Mia', title: 'Fix the TOTAL', text: 'a\nb', base: 'main', head: 'fix/total', labels: ['bug', 'Shop', 'shop-api'], draft: 'no', result: 'failed' }
const fits = (field: RepositoryFilter['field'], op: RepositoryFilter['op'], value: string, of = values) => matchRepository([{ field, op, value }], of).matched.length === 1

describe('a filter', () => {
  test('compares without regard to capital letters and spaces around it', () => {
    expect([fits('author', 'equals', ' mia '), fits('author', 'equals', 'mi'), fits('title', 'contains', 'the total'), fits('title', 'starts_with', 'fix'), fits('title', 'starts_with', 'the')]).toEqual([true, false, true, true, false])
    expect([fits('base', 'one_of', 'develop, MAIN'), fits('base', 'not_one_of', 'develop,main'), fits('base', 'not_one_of', 'develop')]).toEqual([true, false, true])
  })
  test('of labels: one of them is enough, and `not one of` needs none of them', () => {
    expect([fits('labels', 'equals', 'shop'), fits('labels', 'one_of', 'late, bug'), fits('labels', 'not_one_of', 'late'), fits('labels', 'not_one_of', 'late, BUG')]).toEqual([true, true, true, false])
    expect(matchRepository([{ field: 'labels', op: 'starts_with', value: 'shop' }], values).matched).toEqual([{ filter: 'labels', found: ['Shop', 'shop-api'] }])
    expect(matchRepository([{ field: 'labels', op: 'equals', value: 'late' }], values).missed).toEqual([{ filter: 'labels', found: ['bug', 'Shop', 'shop-api'] }])
    expect(matchRepository([{ field: 'labels', op: 'equals', value: 'late' }], { ...values, labels: [] }).missed).toEqual([{ filter: 'labels', found: [] }])
  })
  test('of something that the event does not have: only `not one of` fits', () => {
    expect(REPOSITORY_FILTER_OPS.filter((op) => fits('branch', op, 'main'))).toEqual(['not_one_of'])
  })
  test('every row has to fit, two of the same field too', () => {
    const { matched, missed } = matchRepository([{ field: 'title', op: 'contains', value: 'fix' }, { field: 'title', op: 'contains', value: 'price' }, { field: 'result', op: 'one_of', value: 'failed' }], values)
    expect([matched.map((c) => c.filter), missed]).toEqual([['title', 'result'], [{ filter: 'title', found: ['Fix the TOTAL'] }]])
    expect(matchRepository([], values)).toEqual({ matched: [], missed: [] })
  })
  test('what can be asked is what the event has: each field, each comparison, each value', () => {
    for (const type of REPOSITORY_EVENT_TYPES) {
      for (const field of FIELDS_OF_EVENT[type]) {
        const few = FIELD_VALUES[type]?.[field]
        expect([type, field, REPOSITORY_FILTER_OPS.map((op) => filterProblem(type, { field, op, value: few?.[0] ?? 'x' }))]).toEqual([type, field, REPOSITORY_FILTER_OPS.map((op) => (few && !op.endsWith('one_of') ? 'op' : null))])
        expect(filterProblem(type, { field, op: 'one_of', value: ' , ' })).toBe('value')
        if (few) expect(filterProblem(type, { field, op: 'one_of', value: `${few[0]}, never` })).toBe('value')
      }
    }
    expect(filterProblem('release_published', { field: 'branch', op: 'equals', value: 'x' })).toBe('field')
  })
})

describe('a pattern', () => {
  test('is looked for anywhere in the text, as it is written', () => {
    expect([fits('title', 'pattern', '^Fix .*TOTAL$'), fits('title', 'pattern', 'total'), fits('head', 'pattern', '^(fix|feat)/'), fits('labels', 'pattern', '-api$')]).toEqual([true, false, true, true])
  })
  test('that cannot be read is said when it is saved, and fits nothing if it is there all the same', () => {
    expect([patternProblem('^a+$'), patternProblem('('), patternProblem('[z-a]')]).toEqual([null, expect.any(String), expect.any(String)])
    expect(fits('title', 'pattern', '(')).toBe(false)
  })
  test('that takes other programs hours is done in a moment', () => {
    const began = performance.now()
    expect(isIn('^(a+)+$', `${'a'.repeat(9_000)}!`)).toBe(false)
    expect(isIn('(x+x+)+y', 'x'.repeat(10_000))).toBe(false)
    // and is given up when it takes too many steps
    expect(isIn(`${'a?'.repeat(400)}${'a'.repeat(400)}`, 'a'.repeat(10_000))).toBeBoolean()
    expect(performance.now() - began).toBeLessThan(5_000)
  })
  test('is looked for in the first 10,000 characters, also where one is cut in two', () => {
    expect([isIn('end$', `${'x'.repeat(9_997)}end`), isIn('end', `${'x'.repeat(10_000)}end`), isIn('x', `x${'😀'.repeat(6_000)}`)]).toEqual([true, false, true])
  })
})
