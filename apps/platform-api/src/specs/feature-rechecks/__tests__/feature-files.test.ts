/** RUL-7: the files of a feature at two commits, and which have to be read (feature-files.ts). */
import { describe, expect, test } from 'bun:test'
import type { TreeFile } from '../../design-docs/tree-cache.ts'
import { changesOfTrees } from '../../new-code/changes.ts'
import { filesOfFeature, otherPairs, type FeatureCode, type TwoTrees } from '../feature-files.ts'

const tree = (files: Record<string, string>) => new Map<string, TreeFile>(Object.entries(files).map(([path, sha]) => [path, { sha, size: 10, type: 'blob' }]))
const trees = (before: Record<string, string>, now: Record<string, string>): TwoTrees => {
  const [a, b] = [tree(before), tree(now)]
  return { before: a, now: b, moved: changesOfTrees(a, b).moved, isCode: (path) => !path.startsWith('vendor/') }
}
const feature = (targets: string[], now: string[] = [], gone: string[] = []): FeatureCode => ({ targets: new Set(targets), evidence: { now, gone } })

describe('filesOfFeature', () => {
  test('two hundred files under another folder: nothing to read, though the link names the old one', () => {
    const before = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`lib/pay/f${i}.ts`, `s${i}`]))
    const now = Object.fromEntries(Object.entries(before).map(([p, sha]) => [p.replace('lib/', 'src/'), sha]))
    const f = filesOfFeature(feature(['lib/pay']), trees(before, now))
    expect(f).toMatchObject({ before: 200, moved: 200, pairs: [] })
    expect(f.now).toHaveLength(200)
  })

  test('a file that moved and changed is read with itself of before, one that changed in its place too', () => {
    const f = filesOfFeature(feature(['lib/pay']), trees({ 'lib/pay/a.ts': '1', 'lib/pay/b.ts': '2', 'lib/pay/c.ts': '3' }, { 'src/pay/a.ts': '1', 'src/pay/b.ts': '9', 'lib/pay/c.ts': '4' }))
    expect(f.pairs).toEqual([
      { path: 'lib/pay/c.ts', previousPath: 'lib/pay/c.ts' },
      { path: 'src/pay/b.ts', previousPath: 'lib/pay/b.ts' },
    ])
    expect(f.moved).toBe(1)
  })

  test('new files in a linked folder, files that are gone, and nothing at all', () => {
    const f = filesOfFeature(feature(['src/pay']), trees({ 'src/pay/a.ts': '1', 'src/other.ts': '5' }, { 'src/pay/new.ts': '7', 'src/other.ts': '6' }))
    expect(f.pairs).toEqual([
      { path: 'src/pay/new.ts', previousPath: null },
      { path: null, previousPath: 'src/pay/a.ts' },
    ])
    expect(filesOfFeature(feature(['src/pay']), trees({ 'src/pay/a.ts': '1' }, { 'src/other.ts': '6' }))).toEqual({ now: [], before: 1, moved: 0, pairs: [{ path: null, previousPath: 'src/pay/a.ts' }] })
    expect(filesOfFeature(feature(['src/pay']), trees({ 'src/pay/a.ts': '1' }, { 'src/pay/a.ts': '1' }))).toEqual({ now: ['src/pay/a.ts'], before: 1, moved: 0, pairs: [] })
  })

  test('evidence counts wherever it is, tests and settings only when a link names them or evidence is in them', () => {
    const before = { 'src/pay/a.test.ts': '1', 'src/pay/limits.yml': '1', 'vendor/x.ts': '1', 'src/log.ts': '1', 'src/old.ts': '1' }
    const now = { 'src/pay/a.test.ts': '2', 'src/pay/limits.yml': '2', 'vendor/x.ts': '2', 'src/log.ts': '2' }
    expect(filesOfFeature(feature(['src/pay', 'vendor']), trees(before, now)).pairs).toEqual([])
    expect(filesOfFeature(feature(['src/pay', 'vendor/x.ts'], ['src/pay/limits.yml', 'src/log.ts'], ['src/old.ts']), trees(before, now)).pairs).toEqual([
      // no link names it: it may be somebody else's file that lines of the feature went into
      { path: 'src/log.ts', previousPath: 'src/log.ts', unsure: true },
      { path: 'src/pay/limits.yml', previousPath: 'src/pay/limits.yml' },
      { path: 'vendor/x.ts', previousPath: 'vendor/x.ts' },
      { path: null, previousPath: 'src/old.ts' },
    ])
  })

  test('a file whose changed lines a person said are still right was the feature\'s before', () => {
    const files = trees({ 'src/log.ts': '1' }, { 'src/log.ts': '2' })
    expect(filesOfFeature(feature([], ['src/log.ts']), files).pairs).toEqual([{ path: 'src/log.ts', previousPath: 'src/log.ts', unsure: true }])
    expect(filesOfFeature({ ...feature([], ['src/log.ts']), keptIn: ['src/log.ts'] }, files).pairs).toEqual([{ path: 'src/log.ts', previousPath: 'src/log.ts' }])
  })

  test('a file whose blob is not known is read, and a link to the whole repository covers all of it', () => {
    expect(filesOfFeature(feature(['']), trees({ 'a.ts': '', 'b.ts': '2' }, { 'a.ts': '1', 'b.ts': '2' })).pairs).toEqual([{ path: 'a.ts', previousPath: 'a.ts' }])
  })
})

describe('otherPairs', () => {
  test('what changed elsewhere, the files most like the ones of the feature first', () => {
    const t = trees({ 'src/pay/a.ts': '1', 'src/z.ts': '1', 'lib/x.py': '1', 'src/pay/same.ts': '1' }, { 'src/pay/a.ts': '2', 'src/z.ts': '2', 'src/pay/new.ts': '1', 'lib/x.py': '3', 'src/pay/same.ts': '1', 'src/pay/a.test.ts': '9' })
    const all = otherPairs([{ path: 'src/pay/a.ts', previousPath: 'src/pay/a.ts' }], t, 10)
    expect(all).toEqual([
      { path: 'src/pay/new.ts', previousPath: null },
      { path: 'src/z.ts', previousPath: 'src/z.ts' },
      { path: 'lib/x.py', previousPath: 'lib/x.py' },
    ])
    expect(otherPairs([{ path: 'src/pay/a.ts', previousPath: 'src/pay/a.ts' }], t, 1)).toHaveLength(1)
  })
})
