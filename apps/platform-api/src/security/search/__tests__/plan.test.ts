/** SCN-2: how a search is cut into questions, what comes first, and that a limit in dollars holds. */
import { describe, expect, test } from 'bun:test'
import type { Suspicion } from '@nexgile/spec-model/agent-jobs-search'
import { costOf, costOfParts, guessedParts, inQuestions, joinClaims, mostFor, partsOf, PLAN, sampleOf, titleOf, UNKNOWN_PRICE, type PartFile } from '../plan.ts'
import { profileOf } from '../profiles.ts'

const file = (path: string, more: Partial<PartFile> = {}): PartFile => ({ path, lines: 100, bytes: 3_400, ways: [], dangers: { other: [1] }, ...more })
const way = (n = 1): PartFile['ways'] => Array.from({ length: n }, (_, i) => [i + 1, 'http', `GET /${i}`])

describe('parts', () => {
  test('files of a folder go together, what somebody reaches from outside comes first', () => {
    const { parts, left } = partsOf({ files: [file('src/words/a.ts'), file('src/orders/routes.ts', { ways: way(3) }), file('src/orders/store.ts', { dangers: { sql_injection: [4, 9] } }), file('run.sh'), file('lib/pay.ts', { dangers: { command_injection: [1] } })], since: null })
    expect(parts.map((p) => [p.title, p.places])).toEqual([['src/orders/routes.ts, store.ts', 5 + 1], ['lib/pay.ts', 1], ['run.sh', 1], ['src/words/a.ts', 1]])
    expect(left).toEqual([])
  })
  test('no part is too large to be read, and every file is in exactly one', () => {
    const files = [...Array.from({ length: 37 }, (_, i) => file(`src/f${String(i).padStart(2, '0')}.ts`, { lines: 300 })), file('src/large.ts', { lines: 9_000 }), file('src/many.ts', { ways: way(80) })]
    const { parts } = partsOf({ files, since: null })
    expect(parts.flatMap((p) => p.files.map((f) => f.path)).sort()).toEqual(files.map((f) => f.path).sort())
    for (const part of parts) expect(part.files.length === 1 || (part.files.length <= PLAN.files && part.files.reduce((n, f) => n + f.lines, 0) <= PLAN.lines && part.places <= PLAN.places)).toBe(true)
  })
  test('only what changed and what uses it', () => {
    const files = [file('a.ts'), file('b.ts', { ways: way() }), file('c.ts')]
    expect(partsOf({ files, since: { commit: 'x', changed: ['a.ts'], gone: [], users: ['b.ts'], isAll: true } }).parts.flatMap((p) => p.files.map((f) => f.path))).toEqual(['a.ts', 'b.ts'])
    expect(partsOf({ files, since: { commit: 'x', changed: [], gone: [], users: [], isAll: true } }).parts).toEqual([])
  })
  test('more than there is room for is named', () => {
    const { parts, left } = partsOf({ files: Array.from({ length: PLAN.parts + 10 }, (_, i) => file(`d${i}/a.ts`)), since: null })
    expect([parts.length, left.length]).toEqual([PLAN.parts, 10])
  })
  test('titles', () => {
    expect([titleOf([{ path: 'a.ts' }]), titleOf([{ path: 'a.ts' }, { path: 'b/c.ts' }]), titleOf([{ path: 'x/y/a.ts' }, { path: 'x/z/b.ts' }])]).toEqual(['a.ts', 'a.ts, b/c.ts', 'x/y/a.ts, z/b.ts'])
    expect([...titleOf([{ path: '😀'.repeat(3_000) }])]).toHaveLength(1_000)
  })
})

describe('what it costs', () => {
  test('more code costs more, a dearer model too, nothing costs nothing', () => {
    const small = costOf.follow(UNKNOWN_PRICE, { bytes: 1_000 }, 1_000)
    expect(costOf.follow(UNKNOWN_PRICE, { bytes: 40_000 }, 40_000)).toBeGreaterThan(small)
    // an agent looks around in the code beside its part, but never at all of a large repository
    const [some, much, huge] = [20_000, 200_000, 9_000_000].map((inAll) => costOf.follow(UNKNOWN_PRICE, { bytes: 1_000 }, inAll))
    expect(some!).toBeGreaterThan(small)
    expect(much!).toBeGreaterThan(some!)
    expect(huge!).toBe(much!)
    expect(costOfParts({ input: 0.1, output: 0.4, cacheRead: 0.01 }, [{ bytes: 1_000, places: 2 }])).toBeLessThan(costOfParts(UNKNOWN_PRICE, [{ bytes: 1_000, places: 2 }]) / 10)
    expect([costOfParts(UNKNOWN_PRICE, []), costOfParts({ input: 0, output: 0, cacheRead: 0 }, [{ bytes: 9, places: 1 }])]).toEqual([0, 0])
  })
  test('what was measured with a real model: small programs that are nearly all marked, and usual code', () => {
    const price = { input: 0.3, output: 1.2, cacheRead: 0.006 }
    // bytes and marked places of the parts, and what the search cost in US dollars
    const measured: Array<[Array<[number, number]>, number]> = [
      [[[9_869, 26], [7_101, 14]], 0.09], [[[4_713, 32], [6_514, 30], [2_204, 12]], 0.111], [[[11_514, 35], [6_471, 18]], 0.093],
      [[[6_709, 32], [3_205, 19], [1_520, 1], [1_051, 2]], 0.108], [[[5_598, 15], [8_758, 24]], 0.062], [[[3_104, 25], [5_248, 40], [1_753, 8], [1_123, 1]], 0.135],
    ]
    for (const [parts, usd] of measured) {
      const expected = costOfParts(price, parts.map(([bytes, places]) => ({ bytes, places })))
      expect(Math.abs(expected - usd) / usd).toBeLessThan(0.3)
    }
    // every part has rules that no test asks for, and pages with something to miss: the second look costs more than for weaknesses
    const quality: Array<[Array<[number, number]>, number]> = [
      [[[5_450, 9], [680, 1]], 0.066], [[[4_990, 8], [1_030, 1]], 0.068], [[[7_600, 7], [590, 1]], 0.092], [[[4_660, 7], [750, 1]], 0.069],
    ]
    for (const search of ['missing_tests', 'barriers'] as const) for (const [parts, usd] of quality) {
      const [few, usual] = [undefined, profileOf(search).claimsEach].map((each) => costOfParts(price, parts.map(([bytes, places]) => ({ bytes, places })), undefined, each))
      expect(few!).toBeLessThan(usd * 0.7)
      expect(Math.abs(usual! - usd) / usd).toBeLessThan(0.3)
    }
    // files of a larger program: one part costs half or twice as much as another of its size, and all of them together what was expected
    const usual = [[57_246, 0.094], [44_021, 0.078], [44_021, 0.125], [57_246, 0.135], [31_626, 0.054], [34_327, 0.081], [41_772, 0.096]] as const
    const [expected, cost] = [usual.reduce((sum, [bytes]) => sum + costOf.follow(price, { bytes }, 281_000), 0), usual.reduce((sum, [, usd]) => sum + usd, 0)]
    expect(Math.abs(expected - cost) / cost).toBeLessThan(0.2)
  })
})

describe('before anybody read the repository', () => {
  const none: ReadonlySet<string> = new Set()
  const many = Array.from({ length: 900 }, (_, i) => ({ path: `src/m${i % 60}/f${i}.ts`, bytes: 500 + (i % 9) * 1_500 }))
  const sizes = (files: ReadonlyArray<{ bytes: number }>) => files.reduce((sum, file) => sum + file.bytes, 0)

  test('all of a small repository is read, of a large one 48 files of every size and from everywhere', () => {
    expect(sampleOf(many.slice(0, 48))).toHaveLength(48)
    const sample = sampleOf(many)
    expect(sample.length).toBeGreaterThan(40)
    expect(sample.length).toBeLessThanOrEqual(48)
    expect(new Set(sample.map((file) => file.path)).size).toBe(sample.length)
    expect(new Set(sample.map((file) => file.path.split('/')[1])).size).toBeGreaterThan(25)
    expect(new Set(sample.map((file) => file.bytes)).size).toBeGreaterThan(6)
    // one that is as large as all others together does not take their places
    expect(sampleOf([...many, { path: 'large.ts', bytes: sizes(many) }]).length).toBeGreaterThan(20)
    expect(sampleOf([])).toEqual([])
  })
  test('what was read counts as it is: a small repository has the parts that the search will have', () => {
    const files = Array.from({ length: 30 }, (_, i) => file(`src/m${i % 4}/f${i}.ts`, { ways: way(i % 5) }))
    const quiet = Array.from({ length: 10 }, (_, i) => ({ path: `src/q/f${i}.ts`, bytes: 9_000 }))
    const all = [...files, ...quiet]
    expect(guessedParts(all, new Set(all.map((f) => f.path)), new Map(files.map((f) => [f.path, f])))).toEqual(partsOf({ files, since: null }).parts)
  })
  test('the others are like those that were read', () => {
    const sample = sampleOf(many)
    const read = new Set(sample.map((f) => f.path))
    const markedIn = (share: number) => new Map(sample.filter((_, i) => (i * share) % 1 < share).map((f) => [f.path, file(f.path, { bytes: f.bytes, lines: Math.ceil(f.bytes / 40) })]))
    const [few, half, all] = [0.1, 0.5, 1].map((share) => sizes(guessedParts(many, read, markedIn(share))) / sizes(many))
    expect(few!).toBeLessThan(0.25)
    expect(half!).toBeGreaterThan(0.35)
    expect(half!).toBeLessThan(0.65)
    expect(all!).toBeGreaterThan(0.85)
  })
  test('without a file that was read, what is usual counts; nothing has no parts', () => {
    const guessed = guessedParts(many, none, new Map())
    expect(sizes(guessed) / sizes(many)).toBeGreaterThan(0.3)
    expect(sizes(guessed) / sizes(many)).toBeLessThan(0.7)
    for (const part of guessed) expect(part.files.length <= PLAN.files && part.places <= PLAN.places).toBe(true)
    expect(guessedParts([], none, new Map())).toEqual([])
  })
})

const claim = (file: string, line: number, more: Partial<Suspicion> = {}): Suspicion => ({ kind: 'sql_injection', cwe: [89], severity: 'medium', certainty: 'sure', title: 't', why: 'w', steps: [{ file, line, code: 'x', what: 'y' }], proposal: '', ...more })

describe('the second look', () => {
  test('one place is one claim, as bad as the worst who saw it', () => {
    const long = claim('a.ts', 3, { cwe: [564], severity: 'low', steps: [{ file: 'b.ts', line: 1, code: '', what: '' }, { file: 'a.ts', line: 3, code: 'x', what: 'y' }] })
    expect(joinClaims([claim('a.ts', 3, { severity: 'high' }), long, claim('a.ts', 4), claim('a.ts', 3, { kind: 'path_traversal' })])).toMatchObject([{ severity: 'high', steps: [{ file: 'b.ts' }, { file: 'a.ts' }], cwe: [89, 564] }, { steps: [{ line: 4 }] }, { kind: 'path_traversal' }])
  })
  test('at most four in a question, one file with one agent, the worst first, and none is lost', () => {
    const claims = [...Array.from({ length: 6 }, (_, i) => claim('a.ts', i + 1)), claim('b.ts', 1), claim('c.ts', 1, { severity: 'critical' })]
    const questions = inQuestions(claims)
    expect(questions.map((q) => q.map((c) => c.steps[0]!.file))).toEqual([['c.ts', 'a.ts', 'a.ts', 'b.ts'], ['a.ts', 'a.ts', 'a.ts', 'a.ts']])
    expect(new Set(questions.flat())).toEqual(new Set(claims))
    expect(inQuestions([])).toEqual([])
  })
})

describe('the limit', () => {
  test('a question begins only when it fits, and never goes beyond the limit', () => {
    expect(mostFor(0.1, { limit: 1, spent: 0.2, kept: 0.2 })).toBe(0.3)
    expect(mostFor(0.1, { limit: 1, spent: 0.6, kept: 0.2 })).toBe(0.2)
    expect(mostFor(0.1, { limit: 1, spent: 0.75, kept: 0.2 })).toBeNull()
    expect(mostFor(0.0001, { limit: 1, spent: 0, kept: 0 })).toBe(0.05)
    expect(mostFor(0, { limit: 1, spent: 0.995, kept: 0 })).toBeNull()
  })
})
