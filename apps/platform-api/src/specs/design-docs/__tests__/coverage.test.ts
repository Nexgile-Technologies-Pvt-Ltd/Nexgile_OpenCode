/**
 * BRN-2.1: code coverage from code links and a repository's files (coverage.ts' `coverageOf`): files and folders,
 * nested paths, links to folders, what is not code, the two levels of folders and the uncovered folders by name.
 */
import { describe, expect, test } from 'bun:test'
import { CODE_COVERAGE_LIMITS, coveredPercent } from '@nexgile/platform-client'
import { coverageOf, isCodeFile, type CoverageLink } from '../coverage.ts'
import { treeOf } from '../tree-cache.ts'

/** A tree of these paths (blobs of 100 bytes unless a size is given; `commit:` makes a submodule). */
function tree(paths: ReadonlyArray<string | [string, number]>, truncated = false) {
  return treeOf(
    'repo',
    'c'.repeat(40),
    {
      entries: paths.map((p) => {
        const [path, size] = typeof p === 'string' ? [p, 100] : p
        return path.startsWith('commit:') ? { path: path.slice(7), type: 'commit' as const, sha: 's', mode: '160000' } : { path, type: 'blob' as const, sha: `sha-${path}`, size, mode: '100644' }
      }),
      truncated,
    },
  )
}

const link = (documentId: string, targetPath: string): CoverageLink => ({ documentId, targetPath })

// three areas of one service, a library, root files, and things that are not code
const SHOP = tree([
  'README.md',
  'package.json',
  'bun.lock',
  'src/index.ts',
  'src/billing/invoice.ts',
  'src/billing/tax.ts',
  'src/billing/deep/rounding.ts',
  'src/auth/login.ts',
  'src/auth/session.ts',
  'src/catalog/items.ts',
  'lib/util.ts',
  'assets/logo.png',
  'node_modules/left-pad/index.js',
  '.nexgile/specs/shop/requirements.md',
])

describe('coverageOf', () => {
  test('a link to a file covers it; a link to a folder covers every file under it, at any depth', () => {
    const n = coverageOf(SHOP, [link('d1', 'src/billing'), link('d2', 'lib/util.ts')])
    // README.md, package.json, src/index.ts, 3 billing, 2 auth, 1 catalog, lib/util.ts: 10 code files
    expect(n.files).toBe(10)
    expect(n.covered).toBe(4)
    expect([...n.documents].sort()).toEqual(['d1', 'd2'])
    expect(n.rootFiles).toEqual({ files: 2, covered: 0 })
    expect(n.folders).toEqual([
      { path: 'lib', depth: 1, files: 1, covered: 1 },
      { path: 'src', depth: 1, files: 7, covered: 3 },
      { path: 'src/auth', depth: 2, files: 2, covered: 0 },
      { path: 'src/billing', depth: 2, files: 3, covered: 3 },
      { path: 'src/catalog', depth: 2, files: 1, covered: 0 },
    ])
    // src has some coverage: its empty folders are named, not src itself
    expect(n.uncovered).toEqual(['src/auth', 'src/catalog'])
    expect(n.foldersTruncated).toBe(false)
    expect(n.uncoveredTruncated).toBe(false)
  })

  test('the three-area fixture: links into area A leave B and C uncovered by name, with counts that match the links', () => {
    const areas = tree(['src/a/one.ts', 'src/a/two.ts', 'src/b/one.ts', 'src/b/two.ts', 'src/b/three.ts', 'src/c/one.ts'])
    const first = coverageOf(areas, [link('a-overview', 'src/a'), link('a-detail', 'src/a/one.ts')])
    expect({ files: first.files, covered: first.covered, documents: first.documents.size }).toEqual({ files: 6, covered: 2, documents: 2 })
    expect(first.uncovered).toEqual(['src/b', 'src/c'])
    // a second run on area B adds its documents: only C is left
    const second = coverageOf(areas, [link('a-overview', 'src/a'), link('b', 'src/b/one.ts'), link('b', 'src/b/two.ts'), link('b', 'src/b/three.ts')])
    expect({ covered: second.covered, documents: second.documents.size, uncovered: second.uncovered }).toEqual({ covered: 5, documents: 2, uncovered: ['src/c'] })
    expect(coveredPercent(second.covered, second.files)).toBe(83)
  })

  test('nothing linked: every top-level folder is uncovered, and its folders are not listed again', () => {
    const n = coverageOf(SHOP, [])
    expect(n.covered).toBe(0)
    expect(n.documents.size).toBe(0)
    expect(n.uncovered).toEqual(['lib', 'src'])
  })

  test('a link to a path that is not on the branch, or is not code, covers nothing and its document is not counted', () => {
    const n = coverageOf(SHOP, [link('gone', 'src/gone.ts'), link('image', 'assets/logo.png'), link('assets', 'assets'), link('deps', 'node_modules/left-pad'), link('lock', 'bun.lock')])
    expect(n.covered).toBe(0)
    expect(n.documents.size).toBe(0)
  })

  test('a folder link does not cover a sibling whose name starts the same, and paths are case-sensitive', () => {
    const t = tree(['src/a/x.ts', 'src/ab/y.ts', 'src/A/z.ts'])
    const n = coverageOf(t, [link('d', 'src/a')])
    expect(n.covered).toBe(1)
    expect(n.uncovered).toEqual(['src/A', 'src/ab'])
  })

  test('the same file linked by many documents and line anchors counts once; every document that covers it is counted', () => {
    const n = coverageOf(SHOP, [link('d1', 'src/auth/login.ts'), link('d1', 'src/auth/login.ts'), link('d2', 'src/auth/login.ts'), link('d3', 'src/auth')])
    expect(n.covered).toBe(2)
    expect([...n.documents].sort()).toEqual(['d1', 'd2', 'd3'])
  })

  test('a link to a top-level folder covers all of it', () => {
    const n = coverageOf(SHOP, [link('d', 'src')])
    expect(n.covered).toBe(7)
    expect(n.uncovered).toEqual(['lib'])
  })

  test("the project's document folders and files, submodules and files over 512 KB are not code", () => {
    const t = tree(['docs/specs/x/requirements.md', 'docs/steering/product.md', 'docs/architecture.md', 'docs/guide.md', 'commit:vendor/lib', ['src/big.json', 600 * 1024], ['src/ok.json', 512 * 1024]])
    const excluded = { folders: ['docs/specs', 'docs/steering'], files: new Set(['docs/architecture.md']) }
    const n = coverageOf(t, [link('d', 'docs'), link('v', 'vendor/lib')], excluded)
    expect(n.files).toBe(2)
    expect(n.folders.map((f) => f.path)).toEqual(['docs', 'src'])
    expect(n.covered).toBe(1)
    expect([...n.documents]).toEqual(['d'])
    expect(isCodeFile('docs/specs/x/requirements.md', { size: 1, type: 'blob' }, excluded)).toBe(false)
    expect(isCodeFile('docs/specs-old/x.md', { size: 1, type: 'blob' }, excluded)).toBe(true)
    expect(isCodeFile('src/a.ts', { size: null, type: 'blob' })).toBe(true)
  })

  test('other scripts and emoji in paths', () => {
    const t = tree(['src/日本語/ファイル.ts', 'src/emoji-🙂/a.ts', 'src/ünï/b.py'])
    const n = coverageOf(t, [link('d', 'src/日本語'), link('e', 'src/emoji-🙂/a.ts')])
    expect(n.covered).toBe(2)
    expect(n.uncovered).toEqual(['src/ünï'])
  })

  test('folders are grouped under their parent even when a sibling name sorts between them', () => {
    const t = tree(['src-old/a.ts', 'src/a/x.ts', 'src/b/y.ts', 'src.d/z.ts'])
    const n = coverageOf(t, [])
    expect(n.folders.map((f) => [f.path, f.depth])).toEqual([
      ['src', 1],
      ['src/a', 2],
      ['src/b', 2],
      ['src-old', 1],
      ['src.d', 1],
    ])
  })

  test('an empty repository, and one with only files at its root', () => {
    expect(coverageOf(tree([]), [link('d', 'src')])).toMatchObject({ files: 0, covered: 0, folders: [], uncovered: [], rootFiles: { files: 0, covered: 0 } })
    const root = coverageOf(tree(['main.go', 'go.sum', 'go.mod']), [link('d', 'main.go')])
    expect(root).toMatchObject({ files: 1, covered: 1, folders: [], uncovered: [], rootFiles: { files: 1, covered: 1 } })
  })

  test('over the limits: every top-level folder first, then their folders; the uncovered names are cut too', () => {
    const paths: string[] = []
    for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) paths.push(`t${i}/s${j}/f.ts`)
    const n = coverageOf(tree(paths), [link('d', 't0/s0')], undefined, { folders: 10, uncovered: 3 })
    expect(n.folders).toHaveLength(10)
    expect(n.folders.filter((f) => f.depth === 1).map((f) => f.path)).toEqual(['t0', 't1', 't2', 't3'])
    expect(n.folders.slice(0, 7).map((f) => f.path)).toEqual(['t0', 't0/s0', 't0/s1', 't0/s2', 't0/s3', 't0/s4', 't1'])
    expect(n.foldersTruncated).toBe(true)
    // t0 has some: its four empty folders, then t1, t2, t3: 7, cut to 3
    expect(n.uncovered).toEqual(['t0/s1', 't0/s2', 't0/s3'])
    expect(n.uncoveredTruncated).toBe(true)
    // the default limits are the schema's
    expect(CODE_COVERAGE_LIMITS).toMatchObject({ folders: 500, uncovered: 200 })
  })

  test('a 100,000-file repository is counted quickly', () => {
    const paths: string[] = []
    for (let i = 0; i < 100_000; i++) paths.push(`pkg${i % 50}/mod${i % 400}/deep/er/file${i}.ts`)
    const big = tree(paths, true)
    const links = Array.from({ length: 2000 }, (_, i) => link(`d${i % 100}`, i % 2 ? `pkg${i % 50}/mod${i % 400}` : `pkg${i % 50}/mod${i % 400}/deep/er/file${i}.ts`))
    const started = performance.now()
    const n = coverageOf(big, links)
    const ms = performance.now() - started
    expect(n.files).toBe(100_000)
    expect(n.covered).toBeGreaterThan(0)
    expect(n.folders.length).toBeLessThanOrEqual(500)
    expect(ms).toBeLessThan(2000)
  })
})
