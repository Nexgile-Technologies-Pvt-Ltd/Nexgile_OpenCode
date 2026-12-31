/** SCN-5: what makes one search differ from another, and the lists that several packages keep of the same thing. No database. */
import { describe, expect, test } from 'bun:test'
import { CODE_AMOUNT_UNITS, CODE_QUALITY_AREAS, CODE_SEARCH_AREAS, CODE_SEARCH_STAGES, CODE_SEARCHES } from '@nexgile/platform-client'
import { MEASURE_UNITS } from '@nexgile/shared/security-scan/measure'
import { QUALITY_AREAS, QUALITY_KINDS, type QualityArea } from '@nexgile/shared/security-scan/quality-kinds'
import { SEARCH_UNITS } from '@nexgile/spec-model/agent-jobs-search'
import { profileOf, readsParts, searchOfArea } from '../profiles.ts'
import { signOf, unusedClaims } from '../unused.ts'

const QUALITY = CODE_SEARCHES.filter((search) => search !== 'weaknesses')

test('the packages mean the same areas and units', () => {
  expect<readonly string[]>(CODE_QUALITY_AREAS).toEqual(QUALITY_AREAS)
  expect<readonly string[]>(QUALITY.map((search) => CODE_SEARCH_AREAS[search])).toEqual(QUALITY_AREAS)
  expect<readonly string[]>(CODE_AMOUNT_UNITS).toEqual(MEASURE_UNITS)
  expect<readonly string[]>(SEARCH_UNITS).toEqual(MEASURE_UNITS)
  expect([...QUALITY_AREAS, 'security', 'x'].map(searchOfArea)).toEqual([...QUALITY, 'weaknesses', null])
})

describe.each(QUALITY)('%s', (search) => {
  const profile = profileOf(search)
  const kinds: readonly string[] = QUALITY_KINDS[CODE_SEARCH_AREAS[search] as QualityArea]
  test('has words for each of its kinds, a weight for each that a program marks, and a stage of the page for each step', () => {
    expect(profile.kinds.map((kind) => kind.id)).toEqual([...kinds])
    expect(profile.kinds.filter((kind) => kind.what.length < 10)).toEqual([])
    if (readsParts(profile)) expect(Object.keys(profile.harm).sort()).toEqual([...kinds].sort())
    expect(CODE_SEARCH_STAGES[search]).toHaveLength(profile.steps.length)
  })
  test('what an agent calls it becomes one of its kinds, never one of another search', () => {
    for (const said of [...kinds, 'n_plus_one', 'missing_label', 'untested_branch', 'sql_injection', 'constructor', '']) expect(kinds).toContain(profile.kindOf(said)!)
    for (const kind of kinds) expect(profile.kindOf(kind)).toBe(kind)
  })
})
test('words of agents for the same thing', () => {
  expect([profileOf('slow_places').kindOf('n_plus_one'), profileOf('barriers').kindOf('missing_label'), profileOf('missing_tests').kindOf('untested_permission')]).toEqual(['query_in_loop', 'field_without_label', 'untested_access'])
})
test('each language brings its own hints, and only when there is code of it', () => {
  const { hintsFor } = profileOf('slow_places')
  expect(hintsFor(['a.py']).join()).toStartWith('Python')
  expect(hintsFor(['a.py', 'b.sql']).map((hint) => hint.split(':')[0])).toEqual(['Python', 'SQL'])
  expect(hintsFor(['a.cob'])).toEqual([])
  expect(profileOf('barriers').hintsFor(['a.html']).join()).toStartWith('Templates')
})
test('the coverage of a file is the number of a missing test', () => {
  const { amountOf } = profileOf('missing_tests')
  expect([amountOf!({ covered: [1, 3] }), amountOf!({}), amountOf!({ covered: [0, 0] })]).toEqual([{ value: 33.3, unit: 'percent', of: null }, null, null])
})

describe('claims out of what the code graph lists', () => {
  const thing = (over: Record<string, unknown>) => ({ name: 'a', in: null, kind: 'function', file: 'src/a.ts', line: 3, lines: 10, whole: false, why: 'nothing_uses', by: null, ...over })
  const claims = (found: unknown[], used?: ReadonlySet<string>) => unusedClaims({ found, files: 1 } as never, used).map((claim) => [claim.kind, claim.title, claim.amount!.value])
  test('one for each piece, the largest first, and one for a whole file', () => {
    expect(claims([thing({}), thing({ name: 'b', lines: 30, line: 20 })])).toEqual([['unused_code', 'Nobody uses `b`', 30], ['unused_code', 'Nobody uses `a`', 10]])
    expect(claims([thing({ whole: true }), thing({ name: 'b', lines: 30, whole: true })])).toEqual([['unused_file', 'Nobody uses what is in `src/a.ts`', 40]])
    expect(claims([thing({ whole: true, why: 'only_tests' }), thing({ name: 'b', whole: true, why: 'only_tests' })])).toEqual([['only_tests_use', 'Only tests use what is in `src/a.ts`', 20]])
    expect(claims([thing({ why: 'never_sent' })])).toEqual([['never_sent', 'Nothing sends what `a` waits for', 10]])
  })
  test('what is inside something that goes, goes with it', () => {
    expect(claims([thing({ name: 'Old', lines: 40 }), thing({ name: 'run', in: 'Old', line: 9 })]).map(([, title]) => title)).toEqual(['Nobody uses `Old`'])
  })
  test('a claim about a whole file knows its pieces, and a file with a piece that is known already is looked at piece by piece', () => {
    const all = [thing({ whole: true }), thing({ name: 'Old', line: 20, lines: 9, whole: true, why: 'only_tests' }), thing({ name: 'run', in: 'Old', line: 22, whole: true })]
    expect(unusedClaims({ found: all, files: 1 } as never)).toMatchObject([
      { title: 'Nobody uses what is in `src/a.ts`', pieces: [{ name: 'a', line: 3, lines: 10, kind: 'unused_code', title: 'Nobody uses `a`' }, { name: 'Old', line: 20, kind: 'only_tests_use', title: 'Only tests use `Old`' }] },
    ])
    const known = new Set([signOf({ path: 'src/a.ts', title: 'Nobody uses `a`' })])
    expect(unusedClaims({ found: all, files: 1 } as never, new Set(), known).map((claim) => [claim.title, claim.pieces])).toEqual([['Nobody uses `a`', undefined], ['Only tests use `Old`', undefined]])
    // a file that nothing reaches is one thing, and has no pieces to tell apart
    expect(unusedClaims({ found: [thing({ name: 'a.ts', whole: true, why: 'file_alone' })], files: 1 } as never)[0]).not.toHaveProperty('pieces')
  })
  test('nothing to say about nothing', () => expect(claims([])).toEqual([]))
})
