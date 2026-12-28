/**
 * SYNC-6 (a)'s pure parts: which changed files no document covers (BRN-2's rules: a link to the file or a folder above
 * it; code files only; the project's own documents left out; removed files not listed), the counts, and what GitHub
 * shows of them (a private repository the paths, a public one the count only; paths inert, the list cut).
 */
import { describe, expect, test } from 'bun:test'
import { DRIFT_UNCOVERED_LISTED_MAX } from '@nexgile/platform-client'
import { driftConclusion, driftCounts } from '../conclusion.ts'
import { OUTPUT_MAX_CHARS } from '../github-writes.ts'
import { countsLine, UNCOVERED_HEADING, verdictOutput } from '../summary.ts'
import { isCovered, uncoveredFilesOf, type RepositoryCoverageLinks } from '../uncovered.ts'

const links = (targets: string[], excluded: Partial<RepositoryCoverageLinks['excluded']> = {}): RepositoryCoverageLinks => ({
  targets: new Set(targets),
  excluded: { folders: excluded.folders ?? [], files: excluded.files ?? new Set() },
})
const changed = (...paths: string[]) => paths.map((path) => ({ path, removed: false }))

describe('the changed files no document covers', () => {
  test('a link to the file or to a folder above it covers it; a sibling folder with the same prefix does not', () => {
    const t = new Set(['src/auth', 'src/billing/invoice.ts'])
    expect(isCovered('src/auth/login.ts', t)).toBe(true)
    expect(isCovered('src/auth/deep/a/b.ts', t)).toBe(true)
    expect(isCovered('src/billing/invoice.ts', t)).toBe(true)
    expect(isCovered('src/billing/refund.ts', t)).toBe(false)
    expect(isCovered('src/authz/policy.ts', t)).toBe(false)
    expect(isCovered('README.md', t)).toBe(false)
  })

  test('RPO-11: a link to a whole submodule covers every file of its repository; no link covers none', () => {
    expect(uncoveredFilesOf(changed('src/a.ts', 'b.ts'), links(['']), false).total).toBe(0)
    expect(uncoveredFilesOf(changed('src/a.ts', 'b.ts'), links([]), false).total).toBe(2)
  })

  test('code files only, each once, by name; removed files and the project documents are left out', () => {
    const out = uncoveredFilesOf(
      [
        ...changed('src/z.ts', 'src/auth/login.ts', 'src/a.ts', 'src/a.ts', 'node_modules/x/index.js', 'logo.png', 'specs/lockout/requirements.md', 'docs/design/system.md', '.kiro/steering/product.md'),
        { path: 'src/old.ts', removed: true },
      ],
      links(['src/auth'], { folders: ['specs', '.kiro/steering'], files: new Set(['docs/design/system.md']) }),
      false,
    )
    expect(out).toEqual({ paths: ['src/a.ts', 'src/z.ts'], total: 2, truncated: false })
  })

  test('link targets written with ./ or a trailing slash still cover; paths of other scripts and emoji are kept as they are', () => {
    const out = uncoveredFilesOf(changed('./src/auth/a.ts', 'src/ünïcødé/файл.ts', 'src/🚀/launch.ts', 'src/中文/文件.ts'), links(['src/auth', 'src/中文']), false)
    expect(out.paths).toEqual(['src/ünïcødé/файл.ts', 'src/🚀/launch.ts'])
  })

  test('at most 50 paths, the rest counted; a pull request with more files than read is marked', () => {
    const many = Array.from({ length: 120 }, (_, i) => `src/f${String(i).padStart(3, '0')}.ts`)
    const out = uncoveredFilesOf(changed(...many), links([]), true)
    expect(out.paths.length).toBe(DRIFT_UNCOVERED_LISTED_MAX)
    expect(out.paths[0]).toBe('src/f000.ts')
    expect(out.total).toBe(120)
    expect(out.truncated).toBe(true)
  })

  test('nothing changed, or everything covered: none', () => {
    expect(uncoveredFilesOf([], links([]), false)).toEqual({ paths: [], total: 0, truncated: false })
    expect(uncoveredFilesOf(changed('src/a.ts'), links(['src']), false)).toEqual({ paths: [], total: 0, truncated: false })
  })

  test('a path holding a key-shaped secret is masked before it is kept', () => {
    const out = uncoveredFilesOf(changed('src/ghp_0123456789abcdefghijklmnopqrstuvwxyzAB.ts'), links([]), false)
    expect(out.paths[0]).not.toContain('ghp_0123456789abcdefghijklmnopqrstuvwxyzAB')
  })
})

describe('the counts and the conclusion', () => {
  const verdict = { items: [{ key: 'NEX-1', verdict: 'matches' as const, evidence: 'ok' }], unexpected: [], specUpdates: [], differences: [], differencesLeft: 0 }

  test('the count when the files were read; none when they were not (older checks too)', () => {
    expect(driftCounts(verdict, 0, { total: 4 }).uncovered).toBe(4)
    expect('uncovered' in driftCounts(verdict, 0, null)).toBe(false)
    expect('uncovered' in driftCounts(verdict, 0)).toBe(false)
  })

  test('information only: uncovered files never change a clean success', () => {
    expect(driftConclusion(verdict, 'failure')).toBe('success')
  })

  test('the counts line names them only when they were read', () => {
    const c = { items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0 }
    expect(countsLine(c)).toBe('1 of 1 work item matches the spec: 1 match, 0 partial, 0 differ, 0 not addressed. 0 spec sections would change; 0 changes no linked item covers.')
    expect(countsLine({ ...c, uncovered: 1 })).toBe('1 of 1 work item matches the spec: 1 match, 0 partial, 0 differ, 0 not addressed. 0 spec sections would change; 0 changes no linked item covers; 1 changed file no document covers.')
    expect(countsLine({ ...c, uncovered: 3 })).toContain('; 3 changed files no document covers.')
  })
})

describe('what GitHub shows of them', () => {
  const counts = { items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0, uncovered: 2 }
  const verdict = {
    items: [{ key: 'NEX-1', verdict: 'matches' as const, evidence: 'ok' }],
    unexpected: [],
    specUpdates: [],
    uncovered: { paths: ['src/a.ts', 'src/`b` | @octocat [x](https://evil.test).ts'], total: 2, truncated: false },
  }
  const base = { counts, verdict, detailsUrl: 'https://app.test/d', itemUrl: (k: string) => `https://app.test/i/${k}`, reviewUrl: null }

  test('a private repository: under "Not covered by any document", each path as an inert code span', () => {
    const out = verdictOutput({ ...base, repositoryPrivate: true })
    const lines = out.summary.split('\n')
    const at = lines.findIndex((l) => l.startsWith(UNCOVERED_HEADING))
    expect(at).toBeGreaterThan(0)
    expect(lines[at]).toContain('information only')
    expect(lines.slice(at + 1, at + 3)).toEqual(['- `src/a.ts`', "- `src/'b' \\| @octocat [x](https://evil.test).ts`"])
    expect(out.summary.endsWith('[Details in Nexgile](https://app.test/d)')).toBe(true)
  })

  test('more than listed: "and N more"; more changed files than read: said so', () => {
    const out = verdictOutput({ ...base, repositoryPrivate: true, verdict: { ...verdict, uncovered: { paths: ['src/a.ts'], total: 75, truncated: true } } })
    expect(out.summary).toContain('- `src/a.ts`\n- and 74 more\n- (only the first 300 changed files were read)')
  })

  test('none uncovered, or not read: no heading', () => {
    expect(verdictOutput({ ...base, repositoryPrivate: true, verdict: { ...verdict, uncovered: { paths: [], total: 0, truncated: false } } }).summary).not.toContain(UNCOVERED_HEADING)
    const { uncovered: _u, ...without } = verdict
    expect(verdictOutput({ ...base, repositoryPrivate: true, verdict: without }).summary).not.toContain(UNCOVERED_HEADING)
  })

  test('a public repository: the count only, never a path', () => {
    const out = verdictOutput({ ...base, repositoryPrivate: false })
    expect(out.summary).toContain('2 changed files no document covers')
    expect(out.summary).not.toContain(UNCOVERED_HEADING)
    expect(out.summary).not.toContain('src/')
  })

  test('the longest list stays under GitHub\'s limit', () => {
    const paths = Array.from({ length: 50 }, (_, i) => `${'d'.repeat(900)}/${i}.ts`)
    const items = Array.from({ length: 50 }, (_, i) => ({ key: `NEX-${i + 1}`, verdict: 'partial' as const, evidence: 'e'.repeat(500) }))
    const out = verdictOutput({ ...base, repositoryPrivate: true, counts: { ...counts, items: 50, uncovered: 3000 }, verdict: { ...verdict, items, uncovered: { paths, total: 3000, truncated: true } } })
    expect(out.summary.length).toBeLessThanOrEqual(OUTPUT_MAX_CHARS)
    expect(out.summary).toContain('more')
  })
})
