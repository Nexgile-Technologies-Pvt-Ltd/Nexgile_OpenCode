/**
 * RPO-7.1: the areas of a long recovery run and its estimate, without a database.
 */
import { describe, expect, test } from 'bun:test'
import { RECOVERY_LIMITS } from '@nexgile/platform-client'
import { estimateOf } from '../estimate.ts'
import { planFiles } from '../jobs.ts'
import type { TreeFile } from '../../design-docs/tree-cache.ts'
import { areaFinder, areaName, areasOf, isTestFile, LeftOutFiles, planRepository, type PlanFile } from '../plan.ts'

const files = (folder: string, n: number, ext = 'ts') => Array.from({ length: n }, (_, i) => `${folder}f${String(i).padStart(4, '0')}.${ext}`)
const plan = (paths: readonly string[], opts: Partial<Parameters<typeof planRepository>[2]> & { covered?: (path: string) => boolean } = {}) => {
  const out = new LeftOutFiles()
  const { covered, ...rest } = opts
  const planned = planRepository(paths.map((path): PlanFile => ({ path, covered: covered?.(path) ?? false })), out, { filesPerArea: 100, withCovered: false, withTests: false, repository: 'acme/shop', room: 2000, ...rest })
  return { ...planned, leftOut: out.rows() }
}
/** Which area each file is in: every file of `paths` is in exactly one, and the areas' numbers add up. */
function checkWhole(paths: readonly string[], areas: ReturnType<typeof areasOf>, size: number) {
  const areaOf = areaFinder(areas)
  const count = new Map<unknown, number>()
  for (const path of paths) {
    // exactly one: the finder answers one, and no other area has a place that holds the file
    const holders = areas.filter((a) => areaFinder([a])(path) !== null)
    expect(holders).toHaveLength(1)
    expect(areaOf(path)).toBe(holders[0]!)
    count.set(holders[0], (count.get(holders[0]) ?? 0) + 1)
  }
  for (const a of areas) {
    expect(a.files).toBe(count.get(a) ?? 0)
    expect(a.files).toBeGreaterThan(0)
    expect(a.files).toBeLessThanOrEqual(size)
    expect(a.paths.reduce((n, p) => n + p.files, 0)).toBe(a.files)
  }
}

describe('areas (RPO-7.1)', () => {
  test('a small repository is one area, named after it; an empty one has none', () => {
    expect(areasOf(['a.ts', 'src/b.ts'], 100, 'acme/shop')).toEqual([{ name: 'acme/shop', paths: [{ path: '/', files: 2 }], files: 2 }])
    expect(areasOf([], 100, 'acme/shop')).toEqual([])
  })

  test('a folder that fits is one area; a larger one is divided into its folders and its own files', () => {
    const paths = [...files('src/billing/', 60), ...files('src/orders/', 80), ...files('src/', 30), ...files('src/billing/tax/', 20), 'README.ts']
    const areas = areasOf(paths, 100, 'acme/shop')
    checkWhole(paths, areas, 100)
    // the file at the root is small, so it goes with its neighbour; two folders of a fair size stay two areas
    expect(areas.map((a) => [a.name, a.files])).toEqual([
      ['src/* +1', 31],
      ['src/billing', 80],
      ['src/orders', 80],
    ])
  })

  test('folders of a fair size stay apart, also when two of them would fit in one area', () => {
    const paths = [...files('src/billing/', 40), ...files('src/orders/', 40), ...files('src/stock/', 40), ...files('src/tax/', 20)]
    expect(areasOf(paths, 100, 'acme/shop').map((a) => [a.name, a.files])).toEqual([
      ['src/billing', 40],
      ['src/orders', 40],
      ['src/stock, src/tax', 60],
    ])
  })

  test('many small neighbours are put together, and the name says how many more there are', () => {
    const paths = Array.from({ length: 60 }, (_, i) => files(`mod/m${String(i).padStart(2, '0')}/`, 5)).flat()
    const areas = areasOf(paths, 100, 'acme/shop')
    checkWhole(paths, areas, 100)
    expect(areas).toHaveLength(3)
    expect(areas[0]!.name).toBe('mod/m00, mod/m01 +18')
  })

  test('a folder with more own files than an area takes is divided by name, into parts of one size', () => {
    const paths = files('gen/', 250)
    const areas = areasOf(paths, 100, 'acme/shop')
    checkWhole(paths, areas, 100)
    expect(areas.map((a) => a.files)).toEqual([84, 84, 82])
    expect(areas[1]!.paths[0]).toEqual({ path: 'gen/f0084.ts', files: 1 })
    expect(areas[1]!.name).toBe('gen/f0084.ts … f0167.ts')
  })

  test('a name leads with the largest place, and names a second one only when it is of a similar size', () => {
    const of = (...sizes: number[]) => sizes.map((n, i) => ({ path: `p${i}/`, files: n }))
    expect(areaName(of(4, 60, 3), 'acme/shop')).toBe('p1 +2')
    expect(areaName(of(20, 60), 'acme/shop')).toBe('p1, p0')
    expect(areaName([{ path: 'a.ts', files: 1 }, { path: 'b/c.ts', files: 1 }, { path: '*', files: 1 }], 'acme/shop')).toBe('a.ts, b/c.ts +1')
  })

  test('names stay within their limit, from the end, where the folder itself is', () => {
    const deep = `${'verylongfoldername/'.repeat(30)}`
    const name = areaName([{ path: deep, files: 3 }], 'acme/shop')
    expect(name).toHaveLength(RECOVERY_LIMITS.nameChars)
    expect(name).toStartWith('…')
    expect(name).toEndWith('verylongfoldername')
  })

  test('other scripts, spaces, dots and a name that starts like another folder', () => {
    const paths = ['src/請求/税.ts', 'src/請求書/x.ts', 'src/a b/c.ts', 'src/a/c.ts', 'src/a.b/c.ts', 'src/a.ts', '.github/x.yml', ...files('src/z/', 95)]
    checkWhole(paths, areasOf(paths, 20, 'acme/shop'), 20)
    checkWhole(paths, areasOf(paths, 100, 'acme/shop'), 100)
  })

  test('a made-up tree of any form: every file is in exactly one area', () => {
    let seed = 7
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
    for (let round = 0; round < 20; round++) {
      const paths = [...new Set(Array.from({ length: 400 }, () => `${Array.from({ length: next(5) }, () => `d${next(4)}`).join('/')}/f${next(90)}.ts`.replace(/^\//, '')))]
      const size = 20 + next(80)
      checkWhole(paths, areasOf(paths, size, 'acme/shop'), size)
    }
  })
})

describe('what is planned and what is left out (RPO-7.1)', () => {
  test('tests and files that a document describes are left out with the reason, unless the run takes them', () => {
    const paths = ['src/a.ts', 'src/b.ts', 'src/a.test.ts', 'tests/c.ts', 'tests/d.ts']
    const covered = (p: string) => p === 'src/b.ts'
    const usual = plan(paths, { covered })
    expect(usual).toMatchObject({ planned: 1, leftOut: [{ reason: 'tests', files: 3, folders: ['tests/', 'src/'] }, { reason: 'covered', files: 1, folders: ['src/'] }] })
    expect(plan(paths, { covered, withTests: true })).toMatchObject({ planned: 4, leftOut: [{ reason: 'covered', files: 1 }] })
    expect(plan(paths, { covered, withTests: true, withCovered: true })).toMatchObject({ planned: 5, leftOut: [] })
  })

  test('more areas than the run takes: their files are left out as such, and nothing is lost', () => {
    const paths = Array.from({ length: 5 }, (_, i) => files(`p${i}/`, 100)).flat()
    const { areas, planned, leftOut } = plan(paths, { room: 3 })
    expect(areas.map((a) => a.name)).toEqual(['p0', 'p1', 'p2'])
    expect(planned).toBe(300)
    expect(leftOut).toEqual([{ reason: 'plan_full', files: 200, folders: ['p3/', 'p4/'] }])
    expect(plan(paths, { room: 0 })).toMatchObject({ areas: [], planned: 0, leftOut: [{ reason: 'plan_full', files: 500 }] })
  })

  test('the folders with the most files are named, a very long one is not, and each file is counted', () => {
    const out = new LeftOutFiles()
    for (let i = 0; i < 30; i++) for (let n = 0; n <= i; n++) out.add('unknown_type', `d${String(i).padStart(2, '0')}/${n}.bin`)
    for (let n = 0; n < 100; n++) out.add('unknown_type', `${'long/'.repeat(60)}${n}.bin`)
    out.add('unknown_type', 'root.bin')
    const [row] = out.rows()
    expect(row!.files).toBe(465 + 100 + 1)
    expect(row!.folders).toEqual(Array.from({ length: RECOVERY_LIMITS.leftOutFolders }, (_, i) => `d${29 - i}/`))
  })

  test('the files of a tree: what is no code keeps the reason of the code coverage, links and submodules are no files', () => {
    const blob = (size = 100): TreeFile => ({ sha: 'a'.repeat(40), size, type: 'blob' })
    const out = new LeftOutFiles()
    const tree = new Map<string, TreeFile>([
      ['src/a.ts', blob()],
      ['src/big.ts', blob(5 * 1024 * 1024)],
      ['src/linked/deep/b.ts', blob()],
      ['logo.png', blob()],
      ['specs/x/design.ts', blob()],
      ['lib', { ...blob(), type: 'commit' }],
      ['link.ts', { ...blob(), link: true }],
    ])
    const found = planFiles({ files: tree }, new Set(['src/linked']), { folders: ['specs'], files: new Set() }, out)
    expect(found).toEqual([
      { path: 'src/a.ts', covered: false },
      { path: 'src/linked/deep/b.ts', covered: true },
    ])
    const rows = out.rows()
    expect(rows.reduce((n, r) => n + r.files, 0)).toBe(3)
    expect(rows.map((r) => r.reason)).toContain('project_document')
  })

  test.each([
    ['src/__tests__/a.ts', true],
    ['a.test.tsx', true],
    ['pkg/foo_test.go', true],
    ['tests/test_api.py', true],
    ['conftest.py', true],
    ['src/test/java/com/acme/InvoiceTest.java', true],
    ['src/main/java/com/acme/InvoiceTest.java', true],
    ['spec/models/user_spec.rb', true],
    ['e2e/login.ts', true],
    ['src/contest.ts', false],
    ['src/latest/index.ts', false],
    ['src/specs/index.ts', false],
    ['src/main/java/com/acme/Latest.java', false],
    ['src/testing.ts', false],
  ])('is %s a test: %p', (path, is) => expect(isTestFile(path)).toBe(is))
})

describe('the estimate (RPO-7.1)', () => {
  const area = (n: number, rate: number) => ({ files: n, costUsd: n * rate })

  test('assumed until three areas ended, with a least for each area and with what is spent', () => {
    expect(estimateOf({ spentUsd: 0, ended: [], left: { areas: 40, files: 4000 } })).toEqual({ lowUsd: 40, highUsd: 200, basis: 'assumed', areas: 0 })
    expect(estimateOf({ spentUsd: 0, ended: [], left: { areas: 40, files: 40 } })).toEqual({ lowUsd: 4, highUsd: 20, basis: 'assumed', areas: 0 })
    expect(estimateOf({ spentUsd: 3, ended: [area(50, 0.02), area(50, 0.04)], left: { areas: 1, files: 100 } })).toEqual({ lowUsd: 4, highUsd: 8, basis: 'assumed', areas: 2 })
  })

  test('measured from the third: around what a file cost, wider the more the areas differ, narrower the more there are', () => {
    const even = estimateOf({ spentUsd: 6, ended: [area(100, 0.02), area(100, 0.02), area(100, 0.02)], left: { areas: 10, files: 1000 } })
    expect(even).toEqual({ lowUsd: 22, highUsd: 30, basis: 'measured', areas: 3 })
    const uneven = [area(100, 0.01), area(100, 0.02), area(100, 0.03)]
    const three = estimateOf({ spentUsd: 6, ended: uneven, left: { areas: 10, files: 1000 } })
    const twelve = estimateOf({ spentUsd: 24, ended: [...uneven, ...uneven, ...uneven, ...uneven], left: { areas: 10, files: 1000 } })
    // three areas show less of the difference than there is, so their range is wider than what they show
    expect(three).toEqual({ lowUsd: 6, highUsd: 49.27, basis: 'measured', areas: 3 })
    expect(three.highUsd - three.lowUsd).toBeGreaterThan(twelve.highUsd - twelve.lowUsd)
  })

  test('never below what is spent; an area without a cost says nothing; at the end it is what was spent', () => {
    const wild = estimateOf({ spentUsd: 12, ended: [area(10, 0.001), area(10, 1), area(10, 0.001)], left: { areas: 5, files: 500 } })
    expect(wild.lowUsd).toBeGreaterThanOrEqual(12)
    expect(estimateOf({ spentUsd: 0, ended: [area(10, 0), area(10, 0), area(10, 0)], left: { areas: 1, files: 10 } }).basis).toBe('assumed')
    expect(estimateOf({ spentUsd: 7.5, ended: [area(10, 0.2), area(10, 0.2), area(10, 0.2)], left: { areas: 0, files: 0 } })).toEqual({ lowUsd: 7.5, highUsd: 7.5, basis: 'measured', areas: 3 })
  })

  test('the range holds the final cost in made-up systems of 40 areas, asked after every area from the third', () => {
    let seed = 11
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    let asked = 0
    let held = 0
    for (let system = 0; system < 50; system++) {
      const all = Array.from({ length: 40 }, () => area(20 + Math.floor(next() * 80), 0.01 + next() * 0.03))
      const total = all.reduce((n, a) => n + a.costUsd, 0)
      for (let n = 3; n < 40; n++) {
        const ended = all.slice(0, n)
        const left = all.slice(n)
        const e = estimateOf({ spentUsd: ended.reduce((s, a) => s + a.costUsd, 0), ended, left: { areas: left.length, files: left.reduce((s, a) => s + a.files, 0) } })
        asked++
        if (e.lowUsd <= total + 0.01 && total - 0.01 <= e.highUsd) held++
      }
    }
    expect(held / asked).toBeGreaterThan(0.95)
  })
})
