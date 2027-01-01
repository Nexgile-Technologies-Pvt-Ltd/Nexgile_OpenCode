/** SRC-10 (#913): which file is which, when files are renamed, moved, replaced and deleted. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileIndex, type Seen } from '../src/files/index-store.ts'

let folder: string
let index: FileIndex
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'relay-index-'))
  index = new FileIndex(join(folder, 'files.sqlite'))
})
afterEach(() => {
  index.close()
  rmSync(folder, { recursive: true, force: true })
})

/** One whole list of the share as it is: path by number. */
async function listed(files: Record<string, string | null>, run: string = crypto.randomUUID(), pages = 1): Promise<Record<string, string>> {
  const seen: Seen[] = Object.entries(files).map(([path, number]) => ({ path, number }))
  // as Windows does it: a name is found in any spelling
  const cameFrom = async (file: Seen, path: string) => {
    const there = Object.keys(files).find((p) => p.toLowerCase() === path.toLowerCase())
    return there === undefined || (there.toLowerCase() === file.path.toLowerCase() && files[there] === file.number)
  }
  const ids: string[] = []
  index.begin('files', run)
  const per = Math.ceil(seen.length / pages) || 1
  for (let i = 0; i < seen.length; i += per) ids.push(...(await index.idsOf('files', seen.slice(i, i + per), cameFrom)))
  index.keepOnly('files', run)
  return Object.fromEntries(seen.map((s, i) => [s.path, ids[i]!]))
}

describe('the id of a file', () => {
  test('is the same in each list, and another for each file', async () => {
    const first = await listed({ 'a.txt': '1', 'b/a.txt': '2', 'c.txt': null })
    expect(new Set(Object.values(first)).size).toBe(3)
    expect(await listed({ 'a.txt': '1', 'b/a.txt': '2', 'c.txt': null })).toEqual(first)
    expect(index.pathOf('files', first['b/a.txt']!)).toBe('b/a.txt')
    expect(index.pathOf('other', first['b/a.txt']!)).toBeNull()
    expect(index.count('files')).toBe(3)
  })

  test('goes with it when it is renamed or moved', async () => {
    const first = await listed({ 'a.txt': '1', 'b.txt': '2' })
    const second = await listed({ 'z/plan.txt': '1', 'b.txt': '2' })
    expect(second['z/plan.txt']).toBe(first['a.txt']!)
    expect(index.pathOf('files', first['a.txt']!)).toBe('z/plan.txt')
    // the old name is free, and is a new file's
    const third = await listed({ 'z/plan.txt': '1', 'b.txt': '2', 'a.txt': '3' })
    expect(third['z/plan.txt']).toBe(first['a.txt']!)
    expect(third['a.txt']).not.toBe(first['a.txt']!)
    expect(await listed({ 'z/plan.txt': '1', 'b.txt': '2', 'a.txt': '3' })).toEqual(third)
  })

  test('stays with the path when the file is replaced there, as Word does with each save', async () => {
    const first = await listed({ 'plan.docx': '1' })
    expect(await listed({ 'plan.docx': '7' })).toEqual(first)
    // and the old one kept beside it is a new file
    const kept = await listed({ 'plan (old).docx': '7', 'plan.docx': '8' })
    expect(kept['plan.docx']).toBe(first['plan.docx']!)
    expect(kept['plan (old).docx']).not.toBe(first['plan.docx']!)
  })

  test('goes with it when only the spelling of its name or of its folder changes', async () => {
    const first = await listed({ 'plans/ulm.txt': '1', 'x.txt': '2' })
    expect(await listed({ 'Plans/Ulm.txt': '1', 'x.txt': '2' })).toEqual({ 'Plans/Ulm.txt': first['plans/ulm.txt']!, 'x.txt': first['x.txt']! })
  })

  test('is given once, in whatever order files that changed places come', async () => {
    const first = await listed({ 'm.txt': '1' })
    for (const [other, run] of [['a.txt', 'one'], ['z.txt', 'two']] as const) for (const pages of [1, 2]) {
      const now = await listed({ [other]: '1', 'm.txt': `${run}-${pages}` }, `${run}-${pages}`, pages)
      expect(new Set(Object.values(now)).size).toBe(2)
      expect(now['m.txt']).toBe(first['m.txt']!)
      await listed({ 'm.txt': '1' })
    }
  })

  test('is not that of another file with the same number that is still there (a hard link)', async () => {
    const first = await listed({ 'a.txt': '1' })
    const second = await listed({ 'a.txt': '1', 'b.txt': '1', 'c.txt': '1' })
    expect(second['a.txt']).toBe(first['a.txt']!)
    expect(new Set(Object.values(second)).size).toBe(3)
  })

  test('two files that change places keep the ids of their places', async () => {
    const first = await listed({ 'a.txt': '1', 'b.txt': '2' })
    expect(await listed({ 'a.txt': '2', 'b.txt': '1' })).toEqual(first)
  })

  test('is the same again when the database was lost, for a file that was never renamed', async () => {
    const first = await listed({ 'a.txt': '1', 'b.txt': '2' })
    index.close()
    rmSync(folder, { recursive: true })
    folder = mkdtempSync(join(tmpdir(), 'relay-index-'))
    index = new FileIndex(join(folder, 'files.sqlite'))
    expect(await listed({ 'a.txt': '1', 'b.txt': '2' })).toEqual(first)
  })

  test('is remembered after a restart, a renamed file too', async () => {
    const first = await listed({ 'a.txt': '1' })
    await listed({ 'b.txt': '1' })
    index.close()
    index = new FileIndex(join(folder, 'files.sqlite'))
    expect(await listed({ 'b.txt': '1' })).toEqual({ 'b.txt': first['a.txt']! })
  })

  test('what is in no list any more is forgotten, once the list is complete', async () => {
    const first = await listed({ 'a.txt': '1', 'b.txt': '2', 'c.txt': '3' }, 'one', 3)
    index.begin('files', 'two')
    await index.idsOf('files', [{ path: 'a.txt', number: '1' }], async () => false)
    expect(index.count('files')).toBe(3)
    index.keepOnly('files', 'two')
    expect(index.count('files')).toBe(1)
    expect(index.pathOf('files', first['b.txt']!)).toBeNull()
  })

  test('is kept while two lists of the same folder are under way, whichever ends first', async () => {
    const gone = async () => true
    const files = [{ path: 'a.txt', number: '1' }, { path: 'b.txt', number: '2' }]
    const first = await listed({ 'a.txt': '1', 'b.txt': '2', 'old.txt': '3' })
    index.begin('files', 'one')
    await index.idsOf('files', files.slice(0, 1), gone)
    index.begin('files', 'two')
    await index.idsOf('files', files.slice(0, 1), gone)
    await index.idsOf('files', files.slice(1), gone)
    index.keepOnly('files', 'one')
    expect([first['a.txt'], first['b.txt'], first['old.txt']].map((id) => index.pathOf('files', id!))).toEqual(['a.txt', 'b.txt', null])
    await index.idsOf('files', files.slice(1), gone)
    index.keepOnly('files', 'two')
    expect([first['a.txt'], first['b.txt']].map((id) => index.pathOf('files', id!))).toEqual(['a.txt', 'b.txt'])
    // one that nobody began says nothing about what is gone
    index.keepOnly('files', 'unknown')
    expect(index.count('files')).toBe(2)
  })

  test('lists that never ended are let go', async () => {
    index.begin('files', 'first')
    for (let i = 0; i < 25; i++) index.begin('files', `run-${i}`)
    await index.idsOf('files', [{ path: 'a.txt', number: '1' }], async () => true)
    index.begin('files', 'last')
    index.keepOnly('files', 'first')
    expect(index.count('files')).toBe(1)
    index.keepOnly('files', 'last')
    expect(index.count('files')).toBe(0)
  })

  test('nothing is written when the server does not say whether the old one is gone', async () => {
    const first = await listed({ 'a.txt': '1' })
    await expect(index.idsOf('files', [{ path: 'b.txt', number: '1' }], async () => Promise.reject(new Error('away')))).rejects.toThrow('away')
    expect(index.count('files')).toBe(1)
    expect(index.pathOf('files', first['a.txt']!)).toBe('a.txt')
  })
})

test('a group without others has the same id for the same definition', () => {
  const but = { of: 'company', but: ['S-1-5-21-1-2-3-4'] }
  const id = index.lists.idOf(but)
  expect(index.lists.idOf(but)).toBe(id)
  expect(index.lists.idOf({ of: 'company', but: ['S-1-5-21-1-2-3-5'] })).not.toBe(id)
  expect(index.lists.find(id)).toEqual(but)
})
