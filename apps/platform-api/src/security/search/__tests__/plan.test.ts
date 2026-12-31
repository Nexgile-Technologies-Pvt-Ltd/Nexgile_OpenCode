/** SCN-2: how a search is cut into questions, what comes first, and that a limit in dollars holds. */
import { describe, expect, test } from 'bun:test'
import type { Suspicion } from '@nexgile/spec-model/agent-jobs-search'
import { costOf, costOfParts, guessedParts, inQuestions, joinClaims, mostFor, partsOf, PLAN, titleOf, UNKNOWN_PRICE, type PartFile } from '../plan.ts'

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
    const small = costOf.follow(UNKNOWN_PRICE, { bytes: 1_000, places: 2 })
    expect(costOf.follow(UNKNOWN_PRICE, { bytes: 40_000, places: 20 })).toBeGreaterThan(small)
    expect(costOfParts({ input: 0.1, output: 0.4, cacheRead: 0.01 }, [{ bytes: 1_000, places: 2 }])).toBeLessThan(costOfParts(UNKNOWN_PRICE, [{ bytes: 1_000, places: 2 }]) / 10)
    expect([costOfParts(UNKNOWN_PRICE, []), costOfParts({ input: 0, output: 0, cacheRead: 0 }, [{ bytes: 9, places: 1 }])]).toEqual([0, 0])
  })
  test('a guess from the sizes alone has parts of the same shape', () => {
    const files = Array.from({ length: 300 }, (_, i) => ({ path: `src/m${i % 20}/f${i}.ts`, bytes: 6_000 }))
    const guessed = guessedParts(files)
    expect(guessed.length).toBeGreaterThan(20)
    expect(guessed.length).toBeLessThan(100)
    expect(Math.round(guessed.reduce((n, p) => n + p.bytes, 0))).toBe(300 * 6_000 * 0.6)
    expect(guessedParts([])).toEqual([])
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
    expect(mostFor(0.1, { limit: 1, spent: 0.2, kept: 0.2 })).toBe(0.4)
    expect(mostFor(0.1, { limit: 1, spent: 0.6, kept: 0.2 })).toBe(0.2)
    expect(mostFor(0.1, { limit: 1, spent: 0.75, kept: 0.2 })).toBeNull()
    expect(mostFor(0.0001, { limit: 1, spent: 0, kept: 0 })).toBe(0.05)
    expect(mostFor(0, { limit: 1, spent: 0.995, kept: 0 })).toBeNull()
  })
})
