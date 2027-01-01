import { describe, expect, test } from 'bun:test'
import type { TreeFile } from '../../design-docs/tree-cache.ts'
import { chosenFiles, codeParts, documentParts, READ_LIMITS, sortFiles, type CodeFileToRead } from '../read-parts.ts'

const file = (path: string, bytes: number | null = 1_000): CodeFileToRead => ({ path, bytes })
const blob = (size = 100) => ({ type: 'blob' as const, size })
const NONE = { folders: ['.nexgile'], files: new Set<string>() }

describe('which files are read', () => {
  test('every file has one place, and links and submodules are none', () => {
    const files = new Map<string, Pick<TreeFile, 'size' | 'type' | 'link'>>([
      ['src/cart.ts', blob()],
      ['src/cart.test.ts', blob()],
      ['src/old.ts', blob()],
      ['src/logo.png', blob()],
      ['node_modules/x/index.js', blob()],
      ['package.json', blob()],
      ['package-lock.json', blob()],
      ['README.md', blob()],
      ['.nexgile/specs/a.md', blob()],
      ['vite.config.ts', blob()],
      ['src/huge.ts', blob(50_000_000)],
      ['lib', { type: 'commit', size: null }],
      ['src/link.ts', { type: 'blob', size: 9, link: true }],
    ])
    const out = sortFiles(files, NONE, new Set(['src/old.ts']))
    expect(out.code.map((f) => f.path)).toEqual(['src/cart.ts'])
    expect(Object.fromEntries(out.unread)).toEqual({
      tests: ['src/cart.test.ts'],
      unused: ['src/old.ts'],
      other: ['src/logo.png', 'README.md'],
      dependency: ['node_modules/x/index.js'],
      settings: ['package.json', 'package-lock.json', 'vite.config.ts'],
      project_document: ['.nexgile/specs/a.md'],
      too_large: ['src/huge.ts'],
    })
    expect(out.files).toBe(11)
    expect(out.code.length + [...out.unread.values()].reduce((n, l) => n + l.length, 0)).toBe(out.files)
  })

  test('with the tests they are code like any other; what only helps them stays out, and one of code that nothing uses too', () => {
    const files = new Map(['src/cart.ts', 'src/cart.test.ts', 'src/old.test.ts', 'tests/orders.json', 'tests/logo.png', 'tests/jest.config.ts', 'tests/README.md', 'node_modules/x/test/a.js'].map((path) => [path, blob()] as const))
    const out = sortFiles(files, NONE, new Set(['src/old.test.ts']), true)
    expect(out.code.map((f) => f.path)).toEqual(['src/cart.test.ts', 'src/cart.ts'])
    expect(Object.fromEntries(out.unread)).toEqual({ unused: ['src/old.test.ts'], tests: ['tests/orders.json', 'tests/logo.png', 'tests/jest.config.ts', 'tests/README.md', 'node_modules/x/test/a.js'] })
    expect(sortFiles(files, NONE, new Set()).code.map((f) => f.path)).toEqual(['src/cart.ts'])
  })

  test('a repository with tests alone has nothing to read', () => {
    const out = sortFiles(new Map([['tests/a_test.py', blob()], ['tests/b_test.py', blob()]]), NONE, new Set())
    expect(out.code).toEqual([])
    expect(out.unread.get('tests')).toHaveLength(2)
  })
})

describe('the files that are opened of a very large product', () => {
  test('all when they fit', () => {
    expect(chosenFiles([file('a.ts'), file('b.ts')], 2).size).toBe(2)
  })

  test('one of each folder before a second one of any, the most telling first', () => {
    const files = [file('a/util.ts', 90_000), file('a/Page.tsx'), file('a/order-controller.ts'), file('b/x.ts'), file('b/y.ts', 5_000), file('c/z.ts')]
    expect([...chosenFiles(files, 3)].sort()).toEqual(['a/Page.tsx', 'b/y.ts', 'c/z.ts'])
    expect([...chosenFiles(files, 5)].sort()).toEqual(['a/Page.tsx', 'a/order-controller.ts', 'b/x.ts', 'b/y.ts', 'c/z.ts'])
  })

  test('a test never takes the place of the code beside it', () => {
    expect([...chosenFiles([file('a/Page.test.tsx', 90_000), file('a/util.ts'), file('b/x_test.go', 90_000), file('b/x.go')], 2)].sort()).toEqual(['a/util.ts', 'b/x.go'])
  })
})

describe('the parts of the code', () => {
  const many = (n: number, bytes: number, folder = (i: number) => `src/f${Math.floor(i / 10)}`) => Array.from({ length: n }, (_, i) => file(`${folder(i)}/file${String(i).padStart(5, '0')}.ts`, bytes)).sort((a, b) => (a.path < b.path ? -1 : 1))
  const all = (parts: ReturnType<typeof codeParts>['parts']) => parts.flatMap((p) => [...p.files, ...p.rest])

  test('one file is one part, and nothing is none', () => {
    expect(codeParts([{ id: 'r', code: [file('main.ts')] }])).toEqual({ parts: [{ repositoryId: 'r', files: ['main.ts'], rest: [] }], isWhole: true, opened: 1 })
    expect(codeParts([{ id: 'r', code: [] }])).toEqual({ parts: [], isWhole: true, opened: 0 })
  })

  test('a small product is read whole, in as few parts as it needs, each repository by itself', () => {
    const { parts, isWhole } = codeParts([{ id: 'a', code: many(100, 4_000) }, { id: 'b', code: many(3, 500) }])
    expect(isWhole).toBe(true)
    expect(parts.map((p) => p.repositoryId)).toEqual(['a', 'a', 'a', 'a', 'b'])
    expect(all(parts)).toHaveLength(103)
  })

  test('a last small file in a folder of its own is no part of its own', () => {
    const code = ['src/a/one.ts', 'src/b/two.ts', 'src/c/three.ts', 'tools/fill.ts'].map((path) => file(path, 80))
    expect(codeParts([{ id: 'a', code }]).parts.map((p) => p.files)).toEqual([code.map((f) => f.path)])
    // nor behind parts that are full
    const { parts } = codeParts([{ id: 'a', code: [...many(100, 4_000), file('tools/fill.ts', 80)] }])
    expect(parts.map((p) => p.files.length > 10)).toEqual([true, true, true, true])
  })

  test('3,000 files are outlines in a few dozen parts, and each file is in one of them', () => {
    const code = many(3_000, 6_000)
    const { parts, isWhole, opened } = codeParts([{ id: 'a', code }])
    expect(isWhole).toBe(false)
    expect(opened).toBe(3_000)
    expect(parts.length).toBeLessThanOrEqual(30)
    expect(Math.max(...parts.map((p) => p.files.length))).toBeLessThanOrEqual(READ_LIMITS.partFiles)
    expect(all(parts).join() === code.map((f) => f.path).join()).toBe(true)
  })

  test('parts end with their folders only as long as no more parts are needed for it', () => {
    const code = many(1_000, 40)
    const { parts } = codeParts([{ id: 'a', code }])
    expect(parts).toHaveLength(7)
    expect(all(parts)).toHaveLength(1_000)
  })

  test('90,000 files: at most 3,000 are opened, and none is forgotten', () => {
    const code = many(90_000, 6_000)
    const { parts, opened } = codeParts([{ id: 'a', code }, { id: 'b', code: many(50, 100) }])
    expect(opened).toBeLessThanOrEqual(READ_LIMITS.files + 20)
    expect(parts.filter((p) => p.repositoryId === 'b').flatMap((p) => p.files).length).toBeGreaterThanOrEqual(20)
    expect(new Set(all(parts.filter((p) => p.repositoryId === 'a'))).size).toBe(90_000)
    expect(parts.every((p) => p.files.length > 0)).toBe(true)
  })

  test('a part that is about full ends with its folder, and no part is a leftover of a few files', () => {
    const code = many(100, 1_000, (i) => (i < 95 ? `a/b${Math.floor(i / 5)}` : 'z'))
    const { parts } = codeParts([{ id: 'a', code }], { ...READ_LIMITS, partChars: 40_000 })
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts.slice(0, -1)) expect(p.files.length).toBeGreaterThan(20)
    expect(parts.at(-1)!.files.length).toBeGreaterThan(5)
    for (const [i, p] of parts.slice(1).entries()) expect(p.files[0]!.split('/').slice(0, 2)).not.toEqual(parts[i]!.files.at(-1)!.split('/').slice(0, 2))
  })
})

describe('the parts of the documents', () => {
  const doc = (id: string, chars: number) => ({ kind: 'knowledge' as const, id, title: `Document ${id}`, chars })
  const limits = { ...READ_LIMITS, partChars: 1_000, documentChars: 5_000 }

  test('short ones go together, and an empty one is not read', () => {
    const { parts, read } = documentParts([doc('a', 300), doc('b', 0), doc('c', 400)], limits)
    expect(read).toBe(2)
    expect(parts).toEqual([[{ kind: 'knowledge', id: 'a', title: 'Document a', from: 0, to: 300, isLast: true }, { kind: 'knowledge', id: 'c', title: 'Document c', from: 0, to: 400, isLast: true }]])
  })

  test('a long one is cut into pieces without a gap', () => {
    const { parts } = documentParts([doc('a', 300), doc('b', 2_500)], limits)
    const b = parts.flat().filter((p) => p.id === 'b')
    expect(b.map((p) => [p.from, p.to])).toEqual([[0, 700], [700, 1_700], [1_700, 2_500]])
  })

  test('a document that fits into one part is not cut', () => {
    const { parts } = documentParts([doc('a', 600), doc('b', 800)], limits)
    expect(parts.map((p) => p.map((d) => [d.id, d.from, d.to]))).toEqual([[['a', 0, 600]], [['b', 0, 800]]])
  })

  test('no more than a run reads', () => {
    const { parts, read } = documentParts([doc('a', 3_000), doc('b', 4_000), doc('c', 10)], limits)
    expect(read).toBe(2)
    expect(parts.flat().reduce((n, p) => n + p.to - p.from, 0)).toBe(5_000)
  })
})
