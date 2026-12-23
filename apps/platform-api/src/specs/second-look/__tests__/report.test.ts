/** RUL-6: what a second look keeps when a report is full, which repository it reads, and what it says in an open point. */
import { describe, expect, test } from 'bun:test'
import { REPORT_MAX_BYTES, reportBytes } from '../../agent-jobs/kinds/report.ts'
import type { ProjectRepository } from '../../design-docs/code-rules.ts'
import { repositoryToRead, type FeatureCode } from '../places.ts'
import { statementOf } from '../points.ts'
import { fitPairs, type SecondLookReport, type StoredPair } from '../store.ts'

const long = 'é'.repeat(1_000)
const pair = (kind: 'same' | 'different' | 'first' | 'second'): StoredPair => ({
  first: kind === 'second' ? null : { ruleId: crypto.randomUUID(), ref: 'REQ-A-001', text: long, key: 'k'.repeat(64) },
  second: kind === 'first' ? null : { section: 'behaviour', text: long, code: [{ path: 'src/a.ts', from: 1, to: 2 }], concluded: null },
  by: null,
  difference: kind === 'different' ? 'number' : null,
  elsewhere: false,
  suggestionId: null,
  point: null,
})
const report = (pairs: StoredPair[]): SecondLookReport => ({ kind: 'feature_second_look', repository: { id: 'r', gitRepositoryId: 'g', fullName: 'acme/shop' }, others: [], counts: {}, commit: 'a'.repeat(40), pairs, left: 2 })
const kindOf = (p: StoredPair) => (p.first === null ? 'second' : p.second === null ? 'first' : p.difference ? 'different' : 'same')

describe('a report that would be too large', () => {
  test('loses the rules that both have first', () => {
    const pairs = Array.from({ length: 72 }, (_, i) => pair((['same', 'different', 'first', 'second'] as const)[i % 4]!))
    expect(reportBytes(report(pairs))).toBeLessThan(REPORT_MAX_BYTES)
    expect(fitPairs(report(pairs))).toMatchObject({ pairs, left: 2 })
    const more = [...pairs, ...Array.from({ length: 40 }, () => pair('same'))]
    const fitted = fitPairs(report(more))
    expect(reportBytes(fitted)).toBeLessThan(REPORT_MAX_BYTES)
    expect(fitted.pairs!.filter((p) => kindOf(p) !== 'same')).toEqual(pairs.filter((p) => kindOf(p) !== 'same'))
    expect(fitted.left! - 2 + fitted.pairs!.length).toBe(112)
  })

  test('then those at the end, and leaves room for what is made of the others', () => {
    const fitted = fitPairs(report(Array.from({ length: 300 }, () => pair('different'))))
    expect(fitted.pairs!.length).toBeGreaterThan(40)
    expect(fitted.left! - 2 + fitted.pairs!.length).toBe(300)
    const full = { ...fitted, pairs: fitted.pairs!.map((p) => ({ ...p, suggestionId: crypto.randomUUID(), point: 12_345 })) }
    expect(reportBytes(full)).toBeLessThanOrEqual(REPORT_MAX_BYTES)
  })
})

describe('the repository that is read', () => {
  const repo = (id: string) => ({ id, gitRepositoryId: `git-${id}`, fullName: `acme/${id}` }) as ProjectRepository
  const [a, b, c] = [repo('a'), repo('b'), repo('c')]
  const code = (weight: Record<string, number>): FeatureCode => ({ repositories: [a, b, c], weight: new Map(Object.entries(weight)), paths: new Map(), exportPaths: [] })
  const all = () => true

  test('is the one with most of the feature, then the first; the others with code of it are named', () => {
    expect(repositoryToRead(code({ b: 2_000, c: 1_000, gone: 9_000 }), all)).toEqual({ repository: b, others: [c] })
    expect(repositoryToRead(code({}), all)).toEqual({ repository: a, others: [] })
    expect(repositoryToRead({ ...code({}), repositories: [] }, all)).toBeNull()
  })

  test('is one that the person can open, and none at all when only the others have code of the feature', () => {
    const only = (...open: ProjectRepository[]) => (r: ProjectRepository) => open.includes(r)
    expect(repositoryToRead(code({ b: 2_000, c: 1_000 }), only(a, c))).toEqual({ repository: c, others: [b] })
    expect(repositoryToRead(code({ b: 2_000 }), only(a, c))).toBeNull()
    expect(repositoryToRead(code({}), only(c))).toEqual({ repository: c, others: [] })
  })
})

test('what an open point says of the other side fits into it, with the whole place', () => {
  const look = { day: '2026-12-23', repository: { id: 'r', gitRepositoryId: 'g', fullName: 'acme/shop' }, commit: 'b'.repeat(40) }
  const second = { section: 'behaviour' as const, text: 'A session ends after 30 minutes.', code: [{ path: 'src/a.ts', from: 3, to: 5 }, { path: 'src/b.ts', from: 7, to: 7 }], concluded: null }
  expect(statementOf(look, second, 1_000)).toBe('A second look at the code on 2026-12-23 says: “A session ends after 30 minutes.” (src/a.ts:3-5, src/b.ts:7 in acme/shop, commit bbbbbbbbbbbb)')
  expect(statementOf(look, { ...second, code: [], concluded: 'Nothing says otherwise.' }, 1_000)).toBe('A second look at the code on 2026-12-23 says: “A session ends after 30 minutes.” (concluded: Nothing says otherwise.)')
  const cut = statementOf(look, { ...second, text: '😀'.repeat(1_000) }, 1_000)
  expect(Array.from(cut).length).toBe(1_000)
  expect(cut).toEndWith('😀…” (src/a.ts:3-5, src/b.ts:7 in acme/shop, commit bbbbbbbbbbbb)')
})
