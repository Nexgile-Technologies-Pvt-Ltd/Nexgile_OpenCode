/** RPO-15 step 2: which file of the base is which file of a fork, which side changed it, and what belongs to a feature. */
import { describe, expect, test } from 'bun:test'
import type { TreeFile } from '../../design-docs/tree-cache.ts'
import { areasOf, counterpartsOf, itemsOf, joined, likeness, namesakes, pairFiles, type Files, type ForkFile } from '../files.ts'

/** A tree: each path with a word for its content. */
const tree = (files: Record<string, string>): Files => new Map(Object.entries(files).map(([path, sha]): [string, TreeFile] => [path, { sha, size: 10, type: 'blob' }]))
const NONE = new Map<string, string>()
const said = (files: readonly ForkFile[]) => files.map((f) => `${f.base ?? '-'} ${f.fork ?? '-'} ${f.isSame ? 'same' : (f.cause ?? 'unknown')}`)

describe('pairFiles', () => {
  test('says which side changed, added or took away a file since the two parted', () => {
    const ancestor = tree({ 'src/a.ts': 'a', 'src/b.ts': 'b', 'src/c.ts': 'c', 'src/d.ts': 'd', 'src/e.ts': 'e' })
    const base = tree({ 'src/a.ts': 'a', 'src/b.ts': 'b2', 'src/c.ts': 'c', 'src/d.ts': 'd2', 'src/e.ts': 'e', 'src/later.ts': 'l' })
    const fork = tree({ 'src/a.ts': 'a', 'src/b.ts': 'b', 'src/c.ts': 'c3', 'src/d.ts': 'd3', 'src/extra.ts': 'x' })
    expect(said(pairFiles({ base, fork, ancestor: { files: ancestor, toBase: NONE, toFork: NONE } }))).toEqual([
      'src/a.ts src/a.ts same',
      'src/b.ts src/b.ts base',
      'src/c.ts src/c.ts fork',
      'src/d.ts src/d.ts both',
      // the fork took it away
      'src/e.ts - fork',
      // it came to the base after they parted: the fork never had it
      'src/later.ts - base',
      '- src/extra.ts fork',
    ])
  })

  test('of a file that both changed it keeps the path it had before, and of no other', () => {
    const ancestor = tree({ 'src/a.ts': 'a', 'src/b.ts': 'b' })
    const [base, fork] = [tree({ 'lib/a.ts': 'a2', 'src/b.ts': 'b2', 'src/new.ts': 'n' }), tree({ 'app/a.ts': 'a3', 'src/b.ts': 'b', 'src/new.ts': 'n9' })]
    const files = pairFiles({ base, fork, ancestor: { files: ancestor, toBase: new Map([['lib/a.ts', 'src/a.ts']]), toFork: new Map([['app/a.ts', 'src/a.ts']]) } })
    expect(files.map((f) => [f.base, f.cause, f.was])).toEqual([
      ['lib/a.ts', 'both', 'src/a.ts'],
      ['src/b.ts', 'base', undefined],
      ['src/new.ts', 'both', undefined],
    ])
  })

  test('a file that one side or both moved is still one file', () => {
    const ancestor = tree({ 'src/a.ts': 'a', 'src/b.ts': 'b', 'src/c.ts': 'c' })
    const base = tree({ 'lib/a.ts': 'a', 'lib/b.ts': 'b2', 'src/c.ts': 'c' })
    // the fork moved c with changes, which only its host names
    const fork = tree({ 'app/a.ts': 'a', 'app/b.ts': 'b', 'app/total.ts': 'c3' })
    const files = pairFiles({ base, fork, ancestor: { files: ancestor, toBase: NONE, toFork: new Map([['app/total.ts', 'src/c.ts']]) } })
    expect(said(files)).toEqual(['lib/a.ts app/a.ts same', 'lib/b.ts app/b.ts base', 'src/c.ts app/total.ts fork'])
  })

  test('what both sides added or took over by hand is one file, and what the base removed is only in the fork', () => {
    const ancestor = tree({ 'src/a.ts': 'a', 'src/old.ts': 'o' })
    const base = tree({ 'src/a.ts': 'a', 'src/new.ts': 'n', 'src/taken.ts': 't' })
    const fork = tree({ 'src/a.ts': 'a', 'src/old.ts': 'o', 'src/new.ts': 'n9', 'patches/taken.ts': 't' })
    expect(said(pairFiles({ base, fork, ancestor: { files: ancestor, toBase: NONE, toFork: NONE } }))).toEqual(['src/a.ts src/a.ts same', 'src/new.ts src/new.ts both', 'src/taken.ts patches/taken.ts same', '- src/old.ts base'])
  })

  test('without a common ancestor by path and content, and nobody can say who changed it', () => {
    const base = tree({ 'src/a.ts': 'a', 'src/b.ts': 'b', 'src/c.ts': 'c' })
    const fork = tree({ 'shop/a.ts': 'a', 'shop/b.ts': 'b2', 'shop/x.ts': 'x' })
    expect(said(pairFiles({ base, fork, ancestor: null }))).toEqual(['src/a.ts shop/a.ts same', 'src/b.ts shop/b.ts unknown', 'src/c.ts - unknown', '- shop/x.ts unknown'])
  })

  test('a file whose content is not known is not called the same', () => {
    expect(said(pairFiles({ base: tree({ 'a.ts': '' }), fork: tree({ 'a.ts': '' }), ancestor: null }))).toEqual(['a.ts a.ts unknown'])
  })
})

describe('itemsOf', () => {
  const ALL = { base: () => true, fork: () => true }
  const feature = (documentId: string, targets: string[], evidence: string[] = []) => ({ documentId, targets: new Set(targets), evidence: new Set(evidence) })
  const listed = (items: ReturnType<typeof itemsOf>['items']) => Object.fromEntries(items.map((i) => [i.documentId ?? `/${i.area}`, i.files.map((f) => f.base ?? `+${f.fork}`)]))

  test('files of a feature by its links and its evidence, the rest by folder; tests and settings only where a link names them', () => {
    const base = tree({ 'src/orders/list.ts': '1', 'src/orders/list.test.ts': '2', 'src/fees/fee.ts': '3', 'src/shared/tax.ts': '4', 'config/limits.yml': '5', 'README.md': '6' })
    const files = pairFiles({ base, fork: base, ancestor: null })
    const { items } = itemsOf(files, { base, fork: base }, [feature('orders', ['src/orders'], ['src/shared/tax.ts']), feature('fees', ['src/fees/fee.ts', 'config/limits.yml'])], ALL, [], 20)
    expect(listed(items)).toEqual({ orders: ['src/orders/list.ts', 'src/shared/tax.ts'], fees: ['config/limits.yml', 'src/fees/fee.ts'] })
  })

  test('a file that only the fork has is a feature\'s when it stands beside its files, wherever the fork moved them', () => {
    const base = tree({ 'src/orders/list.ts': '1', 'src/orders/total.ts': '2', 'src/fees/fee.ts': '3' })
    const fork = tree({ 'shop/orders/list.ts': '1', 'shop/orders/total.ts': '2', 'shop/orders/export.ts': '9', 'src/fees/fee.ts': '3', 'src/kiosk/till.ts': '7' })
    const files = pairFiles({ base, fork, ancestor: null })
    const { items, differing } = itemsOf(files, { base, fork }, [feature('orders', ['src/orders'])], ALL, [], 20)
    expect(listed(items)).toEqual({ orders: ['src/orders/list.ts', 'src/orders/total.ts', '+shop/orders/export.ts'], '/src/fees': ['src/fees/fee.ts'], '/src/kiosk': ['+src/kiosk/till.ts'] })
    expect(differing.map((f) => f.fork)).toEqual(['shop/orders/export.ts', 'src/kiosk/till.ts'])
    const where = counterpartsOf(files)
    expect([where.inBase('shop/orders/new/x.ts'), where.inFork('src/orders/y.ts'), where.inFork('other/z.ts')]).toEqual(['src/orders/new/x.ts', 'shop/orders/y.ts', 'other/z.ts'])
  })

  test('a copied library and a link to another place are nobody\'s', () => {
    const base = new Map([...tree({ 'src/a.ts': '1', 'vendor/lib.js': '2' }), ['src/link.ts', { sha: '3', size: 1, type: 'blob', link: true }] as [string, TreeFile]])
    const { items } = itemsOf(pairFiles({ base, fork: base, ancestor: null }), { base, fork: base }, [], { base: (p) => !p.startsWith('vendor/'), fork: (p) => !p.startsWith('vendor/') }, [], 20)
    expect(listed(items)).toEqual({ '/src': ['src/a.ts'] })
  })

  test('what the product knows to be written by a tool is no code of the fork either, although nobody has read the fork yet', () => {
    const base = tree({ 'src/a.ts': '1', 'gen/api.ts': '2' })
    const fork = tree({ 'src/a.ts': '1', 'gen/api.ts': '2', 'src/kiosk.ts': '3' })
    const { items, differing } = itemsOf(pairFiles({ base, fork, ancestor: null }), { base, fork }, [], { base: (p) => !p.startsWith('gen/'), fork: () => true }, [], 20)
    expect(listed(items)).toEqual({ '/src': ['src/a.ts', '+src/kiosk.ts'] })
    expect(differing.map((f) => f.fork)).toEqual(['src/kiosk.ts'])
  })
})

describe('areasOf', () => {
  const many = (folder: string, count: number) => Array.from({ length: count }, (_, i) => `${folder}/f${i}.java`)

  test('looks into the folders that hold most of the files', () => {
    const paths = [...many('src/main/java/com/acme/shop/orders', 30), ...many('src/main/java/com/acme/shop/fees', 20), ...many('src/main/java/com/acme/shop/export', 25), ...many('src/main/java/com/acme/shop', 3), ...many('tools', 4), 'Build.java']
    expect(areasOf(paths, [], 60)).toEqual(['src/main/java/com/acme/shop', 'src/main/java/com/acme/shop/export', 'src/main/java/com/acme/shop/fees', 'src/main/java/com/acme/shop/orders', 'tools', ''])
  })

  test('starts below the folder that all files are in', () => {
    expect(areasOf(['src/session/a.ts', 'src/shared/b.ts', 'src/shared/deep/c.ts'], [], 60)).toEqual(['src/session', 'src/shared', ''])
    expect(areasOf(['src/session/a.ts'], [], 60)).toEqual(['src/session', ''])
    expect(areasOf(['a.ts', 'src/b.ts'], [], 60)).toEqual(['src', ''])
    expect(areasOf([], ['src'], 60)).toEqual(['src', ''])
  })

  test('keeps the folders of the forks before, and never makes more than it may', () => {
    expect(areasOf(['src/orders/deep/a.ts', 'lib/b.ts'], ['src/orders'], 60)).toEqual(['lib', 'src/orders', ''])
    const paths = Array.from({ length: 50 }, (_, i) => many(`mod${i}`, 3)).flat()
    expect(areasOf(paths, [], 10)).toHaveLength(10)
  })
})

describe('files that moved and changed', () => {
  const missing = (base: string, cause: ForkFile['cause'] = 'fork'): ForkFile => ({ base, fork: null, isSame: false, cause })
  const only = (fork: string, cause: ForkFile['cause'] = 'fork'): ForkFile => ({ base: null, fork, isSame: false, cause })

  test('are looked for by their name, the nearest folder first', () => {
    const files = [missing('src/pay/index.ts'), missing('src/pay/card.ts'), only('lib/pay/index.ts'), only('lib/a/index.ts'), only('lib/b/index.ts'), only('lib/c/index.ts'), only('lib/new.ts')]
    expect(namesakes(files, () => true, 10).map((c) => `${c.base.base} ${c.fork.fork}`)).toEqual(['src/pay/index.ts lib/pay/index.ts', 'src/pay/index.ts lib/a/index.ts', 'src/pay/index.ts lib/b/index.ts'])
    expect(namesakes(files, () => true, 1)).toHaveLength(1)
    expect(namesakes(files, (f) => f.fork !== 'lib/pay/index.ts', 10)).toHaveLength(3)
  })

  test('are two files when both sides had them and each took another one away', () => {
    // src/media: the fork took it away; src/hotel: the base took it away since they parted
    expect(namesakes([missing('src/media/zap.sh', 'fork'), only('src/hotel/zap.sh', 'base')], () => true, 10)).toEqual([])
    expect(namesakes([missing('src/media/zap.sh', 'fork'), only('src/hotel/zap.sh', 'fork')], () => true, 10)).toHaveLength(1)
    expect(namesakes([missing('src/media/zap.sh', 'base'), only('src/hotel/zap.sh', 'base')], () => true, 10)).toHaveLength(1)
    expect(namesakes([missing('src/media/zap.sh', null), only('src/hotel/zap.sh', null)], () => true, 10)).toHaveLength(1)
  })

  test('are one file when their text says so, each used once', () => {
    const [a, b, x, y] = [missing('src/a/index.ts'), missing('src/b/index.ts'), only('lib/a/index.ts'), only('lib/b/index.ts', null)]
    const said = joined([a, b, x, y], [{ base: a, fork: x, alike: 0.6 }, { base: a, fork: y, alike: 0.9 }, { base: b, fork: y, alike: 0.8 }, { base: b, fork: x, alike: 0.2 }])
    // y goes to a, which it is most like; b and x have too little in common
    expect(said).toEqual([{ base: 'src/a/index.ts', fork: 'lib/b/index.ts', isSame: false, cause: null }, b, x])
    expect(joined([a, x], [{ base: a, fork: x, alike: 0.5 }])).toEqual([{ base: 'src/a/index.ts', fork: 'lib/a/index.ts', isSame: false, cause: 'fork' }])
    expect(joined([missing('src/a/index.ts', 'base'), x], [])).toHaveLength(2)
  })

  test('that one side moved is changed by both when the other one changed it too', () => {
    const ancestor = { files: tree({ 'src/a.ts': 'a', 'src/b.ts': 'b' }), toBase: NONE, toFork: NONE }
    const one = (base: Record<string, string>, fork: Record<string, string>) => {
      const files = pairFiles({ base: tree(base), fork: tree(fork), ancestor })
      return joined(files, [{ base: files.find((f) => f.fork === null)!, fork: files.find((f) => f.base === null)!, alike: 0.9 }])
    }
    // the fork moved it with changes: only the content of the base says whether the base changed it as well
    expect(one({ 'src/a.ts': 'a' }, { 'app/a.ts': 'a2' })).toEqual([{ base: 'src/a.ts', fork: 'app/a.ts', isSame: false, cause: 'fork' }])
    expect(one({ 'src/a.ts': 'a3' }, { 'app/a.ts': 'a2' })).toEqual([{ base: 'src/a.ts', fork: 'app/a.ts', isSame: false, cause: 'both', was: 'src/a.ts' }])
    // the other way round
    expect(one({ 'lib/a.ts': 'a2' }, { 'src/a.ts': 'a' })).toEqual([{ base: 'lib/a.ts', fork: 'src/a.ts', isSame: false, cause: 'base' }])
    expect(one({ 'lib/a.ts': 'a2' }, { 'src/a.ts': 'a3' })).toEqual([{ base: 'lib/a.ts', fork: 'src/a.ts', isSame: false, cause: 'both', was: 'src/a.ts' }])
  })

  test('likeness counts lines that say something', () => {
    expect(likeness(['a', 'b', '}', ''], ['b', '{', 'a'])).toBe(1)
    expect(likeness(['a', 'a', 'b', 'c'], ['a', 'x'])).toBe(0.25)
    expect(likeness([], ['a'])).toBe(0)
    expect(likeness(['}'], ['}'])).toBe(0)
  })
})
