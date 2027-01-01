/**
 * RPO-7.1: the areas of a long recovery run and its estimate, without a database.
 */
import { describe, expect, test } from 'bun:test'
import { RECOVERY_LIMITS } from '@nexgile/platform-client'
import { ASSUMED_RULE, estimateOf, timeLeftOf, withChecks, type TimedArea } from '../estimate.ts'
import { parentsFirst } from '../service.ts'
import { planFiles } from '../jobs.ts'
import type { TreeFile } from '../../design-docs/tree-cache.ts'
import { areaFinder, areaName, areasOf, isTestFile, LeftOutFiles, planRepository, type PlanFile } from '../plan.ts'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'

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
    expect(areaName([{ path: '*', files: 5 }], 'acme/shop')).toBe('Files at the root')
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

describe('areas along the code owners (RPO-12)', () => {
  /** Who owns a file by the first folder of this list that holds it. */
  const by = (...of: Array<[folder: string, ...owners: string[]]>) => (path: string) => of.find(([folder]) => path.startsWith(folder))?.slice(1) ?? []
  const said = (areas: ReturnType<typeof areasOf>) => areas.map((a) => [a.name, a.files, a.paths.map((p) => p.owners?.map((o) => `${o.name} ${o.files}`).join(', ') ?? '-').join(' | ')])

  test('a folder of two teams is two areas, although it has room in one', () => {
    const paths = [...files('src/billing/', 40), ...files('src/orders/', 40)]
    expect(said(areasOf(paths, 100, 'acme/shop'))).toEqual([['acme/shop', 80, '-']])
    const areas = areasOf(paths, 100, 'acme/shop', by(['src/billing/', '@acme/billing'], ['src/', '@acme/orders']))
    checkWhole(paths, areas, 100)
    expect(said(areas)).toEqual([
      ['src/billing', 40, '@acme/billing 40'],
      ['src/orders', 40, '@acme/orders 40'],
    ])
  })

  test('the folders of one team come together, also when somebody else has one between them', () => {
    const paths = [...files('src/a/', 15), ...files('src/b/', 30), ...files('src/c/', 15)]
    const areas = areasOf(paths, 100, 'acme/shop', by(['src/b/', '@acme/ops'], ['src/', '@acme/billing']))
    checkWhole(paths, areas, 100)
    expect(said(areas)).toEqual([
      ['src/a, src/c', 30, '@acme/billing 15 | @acme/billing 15'],
      ['src/b', 30, '@acme/ops 30'],
    ])
  })

  test('a few files of somebody else divide nothing and go with their neighbour; the area names both, whoever has the most first', () => {
    const paths = [...files('src/billing/', 40), ...files('src/billing/migrations/', 5, 'sql')]
    const areas = areasOf(paths, 100, 'acme/shop', (path) => (path.endsWith('.sql') ? ['@acme/dba'] : ['@acme/billing', 'dana@acme.test']))
    expect(said(areas)).toEqual([['acme/shop', 45, '@acme/billing 40, dana@acme.test 40, @acme/dba 5']])
    // beside a full area they are one of their own only when they have no room
    const small = [...files('src/a/', 60), ...files('src/b/', 6), ...files('src/c/', 60)]
    expect(said(areasOf(small, 100, 'acme/shop', by(['src/b/', '@b'], ['src/', '@a'])))).toEqual([
      ['src/a +1', 66, '@a 60 | @b 6'],
      ['src/c', 60, '@a 60'],
    ])
  })

  test('code that nobody is named for is not put to a team, and has no owners', () => {
    const paths = [...files('src/billing/', 40), ...files('src/legacy/', 20)]
    expect(said(areasOf(paths, 100, 'acme/shop', by(['src/billing/', '@acme/billing'])))).toEqual([
      ['src/billing', 40, '@acme/billing 40'],
      ['src/legacy', 20, '-'],
    ])
  })

  test('two teams together are not one of them, in whatever order a line names them', () => {
    const paths = [...files('a/', 20), ...files('b/', 20), ...files('c/', 20)]
    const areas = areasOf(paths, 100, 'acme/shop', by(['a/', '@x', '@y'], ['b/', '@y', '@x'], ['c/', '@x']))
    expect(said(areas)).toEqual([
      ['a, b', 40, '@x 20, @y 20 | @x 20, @y 20'],
      ['c', 20, '@x 20'],
    ])
  })

  test('single files and the own files of a folder have their owners; a place names five at most', () => {
    const many = files('gen/', 120)
    const areas = areasOf(many, 100, 'acme/shop', (path) => [path < 'gen/f0060' ? '@first' : '@second'])
    checkWhole(many, areas, 100)
    expect(areas.map((a) => [a.files, a.paths[0]!.owners, a.paths.at(-1)!.owners])).toEqual([
      [60, [{ name: '@first', files: 1 }], [{ name: '@first', files: 1 }]],
      [60, [{ name: '@second', files: 1 }], [{ name: '@second', files: 1 }]],
    ])
    const all = Array.from({ length: 12 }, (_, i) => `@team-${String(i).padStart(2, '0')}`)
    expect(areasOf(['x.ts'], 100, 'acme/shop', () => all)[0]!.paths[0]!.owners).toEqual(all.slice(0, RECOVERY_LIMITS.areaOwners).map((name) => ({ name, files: 1 })))
  })

  test('whatever the owners are, each file is in one area and the numbers add up', () => {
    let seed = 7
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let round = 0; round < 60; round++) {
      const paths = [...new Set(Array.from({ length: 50 + next(700) }, () => `${Array.from({ length: next(4) }, () => `d${next(5)}/`).join('')}f${next(400)}.ts`))]
      const owners = new Map<string, string[]>()
      const ownersOf = (path: string) => {
        const folder = path.slice(0, path.lastIndexOf('/') + 1)
        if (!owners.has(folder)) owners.set(folder, next(4) === 0 ? [] : [`@t${next(4)}`])
        return owners.get(folder)!
      }
      const size = 20 + next(100)
      const areas = areasOf(paths, size, 'acme/shop', ownersOf)
      checkWhole(paths, areas, size)
      for (const a of areas) for (const p of a.paths) for (const o of p.owners ?? []) expect(o.files).toBeLessThanOrEqual(p.files)
    }
  })

  test('90,000 files of 300 teams are planned in a few seconds', () => {
    const paths = Array.from({ length: 300 }, (_, i) => files(`team${i}/`, 300)).flat()
    const named = Array.from({ length: 300 }, (_, i) => [`@acme/team${i}`])
    const start = performance.now()
    const areas = areasOf(paths, 100, 'acme/shop', (path) => named[Number(path.slice(4, path.indexOf('/')))]!)
    expect(performance.now() - start).toBeLessThan(5_000)
    expect(areas).toHaveLength(900)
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

  test('files that are probably never used are left out by name; a test or a described file keeps its own reason (DBR-8)', () => {
    const paths = ['src/a.ts', 'src/old.ts', 'old/x.ts', 'old/w.ts', 'src/a.test.ts', 'src/b.ts']
    const unused = new Set(['src/old.ts', 'old/x.ts', 'old/w.ts', 'src/a.test.ts', 'src/b.ts', 'gone.ts'])
    expect(plan(paths, { unused, covered: (p) => p === 'src/b.ts' })).toMatchObject({
      planned: 1,
      leftOut: [
        { reason: 'unused', files: 3, folders: ['old/', 'src/'], named: ['old/w.ts', 'old/x.ts', 'src/old.ts'] },
        { reason: 'covered', files: 1 },
        { reason: 'tests', files: 1 },
      ],
    })
    // only this reason names its files
    expect(plan(paths, { unused }).leftOut.filter((l) => l.reason !== 'unused').some((l) => 'named' in l)).toBe(false)
    expect(plan(paths, { withTests: true })).toMatchObject({ planned: 6, leftOut: [] })
    // the first by path, and one with a very long name is only counted
    const many = [`a/${'long'.repeat(60)}.ts`, ...files('old/', 40)]
    const [row] = plan(many, { unused: new Set(many) }).leftOut
    expect(row).toMatchObject({ files: 41, named: files('old/', RECOVERY_LIMITS.leftOutNamed) })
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
    // found with Magda: the plan had a rule of its own, and counted 435 tests where the Code coverage panel counted 438
    ['web/.storybook/preview.js', true],
    ['web/src/settings/testUtils/mocks.tsx', true],
    ['web/src/assets/arrow-more-stories.svg', false],
    ['src/spec/price.ts', false],
    ['web/src/Button.stories.tsx', true],
  ])('is %s a test: %p', (path, is) => expect(isTestFile(path)).toBe(is))

  test('the plan calls a test what the code coverage calls one, so that both count the same files', () => {
    const paths = ['src/a.ts', 'src/__tests__/a.ts', 'web/.storybook/preview.js', 'web/src/settings/testUtils/mocks.tsx', 'web/src/assets/arrow-more-stories.svg', 'src/spec/price.ts', 'spec/models/user_spec.rb', 'integ_tests/run.ts', 'src/Fixtures/orders.sql', 'checkout.feature']
    expect(paths.filter(isTestFile)).toEqual(paths.filter(isTestPath))
    const out = new LeftOutFiles()
    const plan = planRepository(paths.map((path) => ({ path, covered: false })), out, { filesPerArea: 100, withCovered: false, withTests: false, repository: 'acme/shop', room: 10 })
    expect(plan.planned).toBe(paths.filter((p) => !isTestPath(p)).length)
    expect(out.rows().find((r) => r.reason === 'tests')?.files).toBe(paths.filter(isTestPath).length)
  })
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
    // three areas show less of the difference than there is, so their range is wider than what they show; what is left is
    // never for nothing: at least half of what a file cost in the cheapest area
    expect(three).toEqual({ lowUsd: 11, highUsd: 49.27, basis: 'measured', areas: 3 })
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

describe('the estimate with the checks of the rules (OLD-3)', () => {
  const none = { rules: 0, costUsd: 0 }
  const area = (files: number, rate: number) => ({ files, costUsd: files * rate })
  const written = estimateOf({ spentUsd: 6, ended: [area(100, 0.02), area(100, 0.02), area(100, 0.02)], left: { areas: 10, files: 1000 } })

  test('a run without rules costs what it cost before', () => {
    expect(withChecks(written, 6, { open: 0, ended: none })).toEqual(written)
  })

  test('before 20 rules are read each one that is left counts with the usual range', () => {
    const nothing = estimateOf({ spentUsd: 0, ended: [], left: { areas: 0, files: 0 } })
    expect(withChecks(nothing, 0, { open: 1000, ended: none, only: true })).toEqual({ lowUsd: 1000 * ASSUMED_RULE.low, highUsd: 1000 * ASSUMED_RULE.high, basis: 'assumed', areas: 0 })
    expect(withChecks({ ...nothing, lowUsd: 0.5, highUsd: 0.5 }, 0.5, { open: 100, ended: { rules: 19, costUsd: 0.5 }, only: true })).toMatchObject({ lowUsd: 0.8, highUsd: 3.5, basis: 'assumed' })
  })

  test('after 20 rules it is what they cost, and no price is no measure', () => {
    const spent = estimateOf({ spentUsd: 2, ended: [], left: { areas: 0, files: 0 } })
    expect(withChecks(spent, 2, { open: 100, ended: { rules: 100, costUsd: 2 }, only: true })).toMatchObject({ lowUsd: 4, highUsd: 7, basis: 'measured' })
    expect(withChecks({ ...spent, lowUsd: 0, highUsd: 0 }, 0, { open: 100, ended: { rules: 100, costUsd: 0 }, only: true })).toMatchObject({ lowUsd: 0.3, highUsd: 3, basis: 'assumed' })
  })

  test('the areas that are left bring rules too: as much more as the checks cost until now', () => {
    // 6 for writing and 3 for checks: each area that is left costs half as much again
    const e = withChecks({ ...written, lowUsd: 9 + 16, highUsd: 9 + 24 }, 9, { open: 10, ended: { rules: 30, costUsd: 3 } })
    expect(e).toMatchObject({ lowUsd: 9 + 16 * 1.5 + 10 * 0.1, highUsd: 9 + 24 * 1.5 + 10 * 0.25, basis: 'measured' })
  })
})

describe('how long a run will take (RPO-7.3)', () => {
  const HOUR = 3_600_000
  const MIDNIGHT = Date.UTC(2026, 11, 20)
  const NOON = MIDNIGHT + 12 * HOUR
  const a = (state: TimedArea['state'], minutes: number, o: Partial<TimedArea> = {}): TimedArea => ({ repositoryId: 'alpha', files: 100, state, workedMs: minutes * 60_000, ...o })
  const cheap = { lowUsd: 1, highUsd: 2, todayUsd: 20, dayUsd: 20, limitUsd: 25 }
  const done = [a('done', 10), a('done', 10), a('done', 10)]
  const left = (count: number, o: Partial<TimedArea> = {}) => Array.from({ length: count }, () => a('waiting', 0, o))

  test('nothing is said before three areas are done, nor when none is left', () => {
    const of = (areas: TimedArea[]) => timeLeftOf({ now: NOON, areas, money: cheap })
    expect(of(left(5))).toBeNull()
    expect(of([a('done', 10), a('done', 10), ...left(5)])).toBeNull()
    // one that failed took time, but it is not an area that is finished with something
    expect(of([a('done', 10), a('done', 10), a('failed', 30), ...left(5)])).toBeNull()
    expect(of(done)).toBeNull()
    expect(of([...done, ...left(1)])).toEqual({ lowMinutes: 8, highMinutes: 12, areas: 3, dailyLimitUsd: null })
  })

  test('rules that wait for their check: beside the areas, and after the last of them', () => {
    const of = (areas: TimedArea[], minutes: number) => timeLeftOf({ now: NOON, areas, checksMs: minutes * 60_000, money: cheap })
    // half of the 8 to 12 minutes goes on beside the checks, which take 0.8 to 1.5 of what they took until now
    expect(of([...done, ...left(1)], 10)).toMatchObject({ lowMinutes: 12, highMinutes: 21 })
    expect(of([...done, ...left(1)], 1)).toMatchObject({ lowMinutes: 8, highMinutes: 12 })
    // all of it is written
    expect(of(done, 10)).toEqual({ lowMinutes: 8, highMinutes: 15, areas: 3, dailyLimitUsd: null })
    expect(of([a('failed', 3)], 0)).toBeNull()
    // too early to say
    expect(of([a('done', 10), ...left(5)], 10)).toBeNull()
  })

  test('one repository is worked on by one at a time, several by two', () => {
    const of = (areas: TimedArea[]) => timeLeftOf({ now: NOON, areas: [...done, ...areas], money: cheap })
    expect(of(left(10))).toMatchObject({ lowMinutes: 80, highMinutes: 120 })
    expect(of([...left(5), ...left(5, { repositoryId: 'beta' })])).toMatchObject({ lowMinutes: 40, highMinutes: 60 })
    // the longest repository decides when it is more than half
    expect(of([...left(8), ...left(1, { repositoryId: 'beta' }), ...left(1, { repositoryId: 'gamma' })])).toMatchObject({ lowMinutes: 64, highMinutes: 96 })
    // the files count, not the areas, and what an area worked already is over
    expect(of(left(1, { files: 300 }))).toMatchObject({ lowMinutes: 24, highMinutes: 36 })
    expect(of([a('running', 5)])).toMatchObject({ lowMinutes: 4, highMinutes: 6 })
    expect(of([a('running', 60)])).toMatchObject({ lowMinutes: 1, highMinutes: 1 })
  })

  test('the range is wide when the areas differ, and tries that failed are part of it', () => {
    const of = (ended: TimedArea[]) => timeLeftOf({ now: NOON, areas: [...ended, ...left(10)], money: cheap })!
    const same = of(done)
    const other = of([a('done', 2), a('done', 10), a('done', 18)])
    expect(other.highMinutes - other.lowMinutes).toBeGreaterThan(same.highMinutes - same.lowMinutes)
    expect(of([...done, a('failed', 30)]).highMinutes).toBeGreaterThan(same.highMinutes)
  })

  test('what a day may cost makes the run wait for the next day, and for as many as it needs', () => {
    const of = (money: Partial<typeof cheap>) => timeLeftOf({ now: NOON, areas: [...done, ...left(6)], money: { ...cheap, ...money } })!
    expect(of({ lowUsd: 20, highUsd: 20 })).toEqual({ lowMinutes: 48, highMinutes: 72, areas: 3, dailyLimitUsd: null })
    // 40 more after the 20 of today: the whole of tomorrow, and all of the day after
    const two = of({ lowUsd: 60, highUsd: 60 })
    expect(two.lowMinutes).toBe(12 * 60 + 24 * 60 + Math.round(48 / 3))
    expect(two.dailyLimitUsd).toBe(25)
    // only the high end needs tomorrow
    const one = of({ lowUsd: 10, highUsd: 30 })
    expect(one).toMatchObject({ lowMinutes: 48, dailyLimitUsd: 25 })
    expect(one.highMinutes).toBe(12 * 60 + 24)
    // nothing left today: it waits for midnight
    expect(of({ lowUsd: 5, highUsd: 5, todayUsd: 0 }).lowMinutes).toBe(12 * 60 + 48)
    // a model without a price costs nothing and waits for no day
    expect(of({ lowUsd: 0, highUsd: 0, todayUsd: 0 })).toMatchObject({ lowMinutes: 48, dailyLimitUsd: null })
  })
})

describe('the order in which documents are created (RPO-7.3)', () => {
  const doc = (name: string, parent: string | null = null, kind: 'feature' | 'system_design' = 'feature') => ({ kind, name, parent })
  const names = (docs: ReturnType<typeof doc>[]) => parentsFirst(docs).map((d) => d.name)

  test('a feature comes after the one it goes under, and the rest stays as it was proposed', () => {
    expect(names([])).toEqual([])
    expect(names([doc('lines', 'invoices'), doc('lines-design', null, 'system_design'), doc('invoices', 'billing'), doc('billing'), doc('fees', 'billing')])).toEqual(['billing', 'invoices', 'lines', 'lines-design', 'fees'])
    // the one above is of another area, or a design has the name
    expect(names([doc('b', 'elsewhere'), doc('a', 'x'), doc('x', null, 'system_design')])).toEqual(['b', 'a', 'x'])
  })

  test('features that go under each other end the search, and each comes once', () => {
    expect(names([doc('a', 'b'), doc('b', 'a'), doc('c', 'c')]).toSorted()).toEqual(['a', 'b', 'c'])
  })
})
