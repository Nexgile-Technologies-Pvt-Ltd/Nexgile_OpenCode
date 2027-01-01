import { describe, expect, test } from 'bun:test'
import { pathsIn } from '../paths.ts'

const PATHS = ['README.md', 'docs/refund.md', 'src/a.ts', 'src/orders/confirm.ts', 'src/orders/refund/deep/down/index.test.ts', 'src/orders/refund.ts', 'srcs/b.ts', 'Über uns/größe.md']
const all: [string[], number[]] = [PATHS, PATHS.map((_, i) => i * 10)]

describe('what stands in a folder', () => {
  test('the top, and a folder however it is written', () => {
    expect(pathsIn(all, { limit: 10 })).toEqual({
      folders: [{ path: 'docs', files: 1 }, { path: 'src', files: 4 }, { path: 'srcs', files: 1 }, { path: 'Über uns', files: 1 }], files: [{ path: 'README.md', size: 0 }], total: 5,
    })
    const src = pathsIn(all, { folder: 'src', limit: 10 })
    expect(src).toEqual({ folders: [{ path: 'src/orders', files: 3 }], files: [{ path: 'src/a.ts', size: 20 }], total: 2 })
    for (const folder of ['src/', '/src', './src', 'src//', '\\src\\']) expect(pathsIn(all, { folder, limit: 10 })).toEqual(src)
    for (const folder of ['', '.', '/', './']) expect(pathsIn(all, { folder, limit: 10 }).total).toBe(5)
  })

  test('nothing above it, nothing of one that begins alike, nothing where nothing is', () => {
    expect(pathsIn(all, { folder: '../src', limit: 10 }).total).toBe(0)
    expect(pathsIn(all, { folder: 'sr', limit: 10 }).total).toBe(0)
    expect(pathsIn([[], []], { limit: 10 })).toEqual({ folders: [], files: [], total: 0 })
  })

  test('with fewer places than there is: folders first, and the whole number', () => {
    expect(pathsIn(all, { limit: 4 })).toMatchObject({ folders: { length: 4 }, files: [], total: 5 })
    expect(pathsIn(all, { limit: 5 })).toMatchObject({ folders: { length: 4 }, files: [{ path: 'README.md' }], total: 5 })
  })
})

describe('files with some words in their path', () => {
  const found = (contains: string, folder?: string) => pathsIn(all, { contains, ...(folder && { folder }), limit: 10 }).files.map((f) => f.path)

  test('each word, whatever its case, and the short paths first', () => {
    expect(found('refund')).toEqual(['docs/refund.md', 'src/orders/refund.ts', 'src/orders/refund/deep/down/index.test.ts'])
    expect(found('REFUND ts')).toEqual(['src/orders/refund.ts', 'src/orders/refund/deep/down/index.test.ts'])
    expect(found('größe über')).toEqual(['Über uns/größe.md'])
    expect(found('refund', 'docs')).toEqual(['docs/refund.md'])
    expect(found('nothing of this')).toEqual([])
  })

  test('words alone are looked for, not signs that would mean something', () => {
    expect(found('.*')).toEqual([])
    expect(found('index.test')).toHaveLength(1)
  })
})
