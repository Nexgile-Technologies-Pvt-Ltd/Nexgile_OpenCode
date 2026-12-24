/**
 * BRN-2.1: code coverage from code links and a repository's files (coverage.ts' `coverageOf`): files and folders,
 * nested paths, links to folders, what is not code, the two levels of folders and the uncovered folders by name.
 * CIX-1: every other file with one reason why it is not counted, and the files of each of those rows by name.
 */
import { describe, expect, test } from 'bun:test'
import { CODE_COVERAGE_LIMITS, coveredPercent } from '@nexgile/platform-client'
import { coverageOf, isCodeFile, leftOutFiles, leftOutOf, type CoverageLink } from '../coverage.ts'
import { treeOf } from '../tree-cache.ts'

/** A tree of these paths (blobs of 100 bytes unless a size is given; `commit:` makes a submodule, `link:` a symbolic link). */
function tree(paths: ReadonlyArray<string | [string, number]>, truncated = false) {
  return treeOf(
    'repo',
    'c'.repeat(40),
    {
      entries: paths.map((p) => {
        const [path, size] = typeof p === 'string' ? [p, 100] : p
        if (path.startsWith('link:')) return { path: path.slice(5), type: 'blob' as const, sha: 'l', size: 9, mode: '120000' }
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
  test('an older .NET system (CIX-2): pages, their code, settings and projects count, a link to Order.aspx covers it alone', () => {
    const shop = tree([
      'Shop.sln', 'Shop.Web/Shop.Web.vbproj', 'Shop.Web/Web.config', 'Shop.Web/Global.asax', 'Shop.Web/Site.Master', 'Shop.Web/Orders/Order.aspx', 'Shop.Web/Orders/Order.aspx.vb',
      'Shop.Web/Controls/Lines.ascx', 'Shop.Web/Services/Prices.asmx', 'Shop.Web/Services/Orders.svc', 'Shop.Web/Handlers/Invoice.ashx',
      'Shop.Web/Texts.resx', 'Shop.Web/My Project/Settings.settings', 'Shop.Data/ShopModel.edmx', 'Shop.Data/Shop.Data.csproj', 'Shop.Portal/Details.cshtml', 'Shop.Portal/Old.vbhtml',
      'Shop.Portal/Returns.razor', 'Shop.Desktop/Packing.xaml', 'Shop.Web/logo.png',
    ])
    const n = coverageOf(shop, [link('d1', 'Shop.Web/Orders/Order.aspx')])
    expect(n.files).toBe(19)
    expect(n.covered).toBe(1)
    expect(n.folders.find((f) => f.path === 'Shop.Web/Orders')).toEqual({ path: 'Shop.Web/Orders', depth: 2, files: 2, covered: 1 })
    expect(n.leftOut.groups).toEqual([{ reason: 'binary', label: null, files: 1 }])
    expect(coverageOf(shop, [link('d1', 'Shop.Web')]).covered).toBe(12)
  })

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

  test('RPO-11: a link to the whole folder of a submodule covers all files of its repository, not the ones left out', () => {
    const n = coverageOf(SHOP, [link('d', '')])
    expect([n.covered, n.files, n.rootFiles.covered, n.uncovered]).toEqual([10, 10, 2, []])
    expect([...n.documents]).toEqual(['d'])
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

  test('DBR-7: tests are not counted, linked or not, and are a row of their own; other callers count them as code', () => {
    const t = tree(['src/pay.ts', 'src/pay.test.ts', 'src/__tests__/fee.ts', 'tests/e2e/login.py', 'src/contest.ts', 'tests/logo.png', ['tests/big.json', 600 * 1024]])
    const excluded = { folders: [], files: new Set<string>(), tests: true }
    const n = coverageOf(t, [link('d', 'src/pay.ts'), link('t', 'tests')], excluded)
    expect([n.files, n.covered, [...n.documents], n.uncovered]).toEqual([2, 1, ['d'], []])
    expect(n.folders.map((f) => [f.path, f.files])).toEqual([['src', 2]])
    // what the index does not take keeps that reason, also in a folder of tests
    expect(n.leftOut.groups).toEqual([{ reason: 'tests', label: null, files: 3 }, { reason: 'binary', label: null, files: 1 }, { reason: 'too_large', label: null, files: 1 }].map((g) => expect.objectContaining(g)))
    expect(leftOutFiles(t, { reason: 'tests' }, excluded)).toEqual({ files: 3, items: ['src/__tests__/fee.ts', 'src/pay.test.ts', 'tests/e2e/login.py'].map((path) => ({ path, size: 100 })) })
    expect(coverageOf(t, []).files).toBe(5)
    expect(isCodeFile('src/pay.test.ts', { size: 1, type: 'blob' })).toBe(true)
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
    // go.mod says what the program is built from, as package.json does; go.sum is written by the tool
    expect(root).toMatchObject({ files: 2, covered: 1, folders: [], uncovered: [], rootFiles: { files: 2, covered: 1 } })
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

describe('what is not counted (CIX-1)', () => {
  const MIXED = tree([
    'README.md', 'src/app.ts', 'rules/a.xyz', 'rules/b.xyz', 'rules/deep/c.XYZ', 'bin/run', 'src/payroll.pas', 'assets/logo.png', 'bun.lock',
    'node_modules/x/index.js', 'web/node_modules/y/a.xyz', '.gitignore', 'web/app.min.js', '.next/server.js', ['data/big.json', 600 * 1024],
    'docs/specs/shop/requirements.md', 'docs/specs/shop/drawing.png', 'docs/design.md', 'commit:libs/shared', 'link:AGENTS.md', 'link:rules/link.xyz',
  ])
  const EXCLUDED = { folders: ['docs/specs'], files: new Set(['docs/design.md']) }

  test('every file has one reason, and with the counted files they are all of the tree but submodules and links', () => {
    const n = coverageOf(MIXED, [], EXCLUDED)
    expect(n.files).toBe(2)
    expect(n.leftOut).toEqual({
      files: 16,
      groups: [
        { reason: 'project_document', label: null, files: 3 },
        { reason: 'unknown_type', label: '.xyz', files: 3 },
        { reason: 'dependency', label: 'node_modules', files: 2 },
        { reason: 'binary', label: null, files: 1 },
        { reason: 'generated', label: null, files: 1 },
        { reason: 'generated', label: '.next', files: 1 },
        { reason: 'ignored', label: null, files: 1 },
        { reason: 'lock_file', label: null, files: 1 },
        { reason: 'too_large', label: null, files: 1 },
        { reason: 'unknown_type', label: '', files: 1 },
        { reason: 'unknown_type', label: '.pas', files: 1 },
      ],
    })
    expect(n.files + n.leftOut.files).toBe([...MIXED.files.values()].filter((f) => f.type === 'blob' && !f.link).length)
    // a link is no file: what it points at is counted where it is
    expect(isCodeFile('AGENTS.md', MIXED.files.get('AGENTS.md')!)).toBe(false)
  })

  test('a damaged process counts, is said to be searched as plain text only, and is named under its type (CIX-8)', () => {
    const t = tree(['p/a.bpmn', 'p/b.bpmn', 'p/c.dmn', 'p/d.bpmn', 'src/app.ts', 'rules/a.xyz', 'docs/specs/shop/old.bpmn'])
    const code = (path: string) => (path.endsWith('.xyz') ? { verdict: 'unknown_type' as const, label: '.xyz', cause: 'type' as const } : { verdict: 'indexed' as const, label: null, cause: null, ...(/[ab]\.bpmn$|c\.dmn$|old/.test(path) ? { asText: true as const } : {}) })
    const excluded = { folders: ['docs/specs'], files: new Set<string>(), code }
    const n = coverageOf(t, [link('d1', 'p')], excluded)
    expect(n).toMatchObject({ files: 5, covered: 4 })
    // the project's own document is none of the code, damaged or not
    expect(n.leftOut).toEqual({ files: 2, groups: [{ reason: 'project_document', label: null, files: 1 }, { reason: 'unknown_type', label: '.xyz', files: 1 }], asText: [{ label: 'BPMN', files: 2 }, { label: 'DMN', files: 1 }] })
    expect(leftOutFiles(t, { reason: 'as_text', label: 'BPMN' }, excluded)).toEqual({ items: [{ path: 'p/a.bpmn', size: expect.anything() }, { path: 'p/b.bpmn', size: expect.anything() }], files: 2 })
    expect(leftOutFiles(t, { reason: 'as_text', label: 'COBOL' }, excluded)).toEqual({ items: [], files: 0 })
    for (const path of ['p/a.bpmn', 'p/d.bpmn']) expect([path, isCodeFile(path, t.files.get(path)!, excluded), leftOutOf(path, t.files.get(path)!, excluded)]).toEqual([path, true, null])
    expect(leftOutOf('rules/a.xyz', t.files.get('rules/a.xyz')!, excluded)).toEqual({ reason: 'unknown_type', label: '.xyz' })
  })

  test('a repository of only .xyz files: no file counted, 40 of unknown type', () => {
    const n = coverageOf(tree(Array.from({ length: 40 }, (_, i) => `rules/r${i}.xyz`)), [link('d', 'rules')])
    expect(n).toMatchObject({ files: 0, covered: 0, folders: [], uncovered: [], leftOut: { files: 40, groups: [{ reason: 'unknown_type', label: '.xyz', files: 40 }] } })
    expect(n.documents.size).toBe(0)
  })

  test('the files of each row are as many as the row says, by path, and every file left out is in exactly one row', () => {
    const n = coverageOf(MIXED, [], EXCLUDED)
    const seen: string[] = []
    for (const g of n.leftOut.groups) {
      const found = leftOutFiles(MIXED, g, EXCLUDED)
      expect([g.reason, g.label, found.files, found.items.length]).toEqual([g.reason, g.label, g.files, g.files])
      expect(found.items.map((f) => f.path)).toEqual(found.items.map((f) => f.path).sort())
      seen.push(...found.items.map((f) => f.path))
    }
    expect(new Set(seen).size).toBe(n.leftOut.files)
    expect(leftOutFiles(MIXED, { reason: 'unknown_type', label: '.xyz' }, EXCLUDED).items).toEqual([
      { path: 'rules/a.xyz', size: 100 },
      { path: 'rules/b.xyz', size: 100 },
      { path: 'rules/deep/c.XYZ', size: 100 },
    ])
    // a row that is not there names nothing
    expect(leftOutFiles(MIXED, { reason: 'unknown_type', label: '.nope' }, EXCLUDED)).toEqual({ items: [], files: 0 })
    expect(leftOutFiles(MIXED, { reason: 'over_limit' }, EXCLUDED)).toEqual({ items: [], files: 0 })
  })

  test('over 40 rows: the rest of a reason lists what no other row names; over 200 files: the first 200 and how many there are', () => {
    const paths: string[] = []
    for (let i = 0; i < 60; i++) for (let k = 0; k <= i; k++) paths.push(`f/${k}.t${i}`)
    for (let i = 0; i < 250; i++) paths.push(`x/${String(i).padStart(3, '0')}.xyz`)
    const t = tree(paths)
    const { leftOut } = coverageOf(t, [])
    expect(leftOut.groups).toHaveLength(40)
    const rest = leftOut.groups.find((g) => g.label === null)!
    const found = leftOutFiles(t, { reason: 'unknown_type' })
    expect(found.files).toBe(rest.files)
    const named = new Set(leftOut.groups.map((g) => g.label))
    expect(found.items.some((f) => named.has(`.${f.path.split('.').at(-1)}`))).toBe(false)
    const many = leftOutFiles(t, { reason: 'unknown_type', label: '.xyz' })
    expect([many.files, many.items.length, many.items[0]!.path, many.items.at(-1)!.path]).toEqual([250, CODE_COVERAGE_LIMITS.leftOutFiles, 'x/000.xyz', 'x/199.xyz'])
  })
})
