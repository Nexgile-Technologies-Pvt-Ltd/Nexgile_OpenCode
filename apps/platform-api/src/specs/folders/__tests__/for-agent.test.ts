/**
 * DOC-7: the parts of the agent's folders that need no database: the paths of a proposal as a tree, a path in the project's own words,
 * and the index as the start of an answer holds it, within its room.
 */
import { describe, expect, test } from 'bun:test'
import { indexForPrompt, indexLine, knownPath, structureTree, type AgentIndex, type IndexFolder, type IndexPart } from '../for-agent.ts'

const there = [
  { id: 'a', parentId: null, name: 'Shop', position: 'a' },
  { id: 'b', parentId: 'a', name: 'Payments', position: 'a' },
  { id: 'c', parentId: null, name: 'Payments', position: 'b' },
]

describe('structureTree', () => {
  test('a folder above one that is named is there too, before it, and the same path in another case is one folder', () => {
    const given = [{ path: ['Shop', 'Payments'], n: 1 }, { path: ['Accounts'], n: 2 }, { path: ['shop'], n: 3 }, { path: ['SHOP', 'payments'], n: 4 }]
    expect(structureTree(given).map((f) => [f.path.join('/'), f.parent, f.given.map((g) => g.n)])).toEqual([
      ['Shop', null, [3]],
      ['Shop/Payments', 0, [1, 4]],
      ['Accounts', null, [2]],
    ])
  })

  test('the same name under two folders is two folders', () => {
    expect(structureTree([{ path: ['A', 'Rules'] }, { path: ['B', 'Rules'] }]).map((f) => [f.path.join('/'), f.parent])).toEqual([['A', null], ['A/Rules', 0], ['B', null], ['B/Rules', 2]])
    expect(structureTree([])).toEqual([])
  })
})

describe('knownPath', () => {
  test('says how the folders that are there write their names, how many of the path are there, and the folder when all are', () => {
    expect(knownPath(there, ['SHOP', 'payments'])).toEqual({ names: ['Shop', 'Payments'], there: 2, folderId: 'b' })
    expect(knownPath(there, ['payments'])).toEqual({ names: ['Payments'], there: 1, folderId: 'c' })
    expect(knownPath(there, ['shop', 'Cards', 'payments'])).toEqual({ names: ['Shop', 'Cards', 'payments'], there: 1, folderId: null })
    expect(knownPath([], ['New'])).toEqual({ names: ['New'], there: 0, folderId: null })
  })
})

const folder = (number: string, path: string[], description: string | null = null): IndexFolder => ({ id: number, number, path, description })
const part = (number: string, title: string, over: Partial<IndexPart> = {}): IndexPart => ({ number, folder: null, kind: 'spec', id: title, slug: title.toLowerCase(), title, finished: false, documents: [], ...over })
function indexOf(...rows: AgentIndex['rows']): AgentIndex {
  return { rows, folders: rows.flatMap((r) => ('folder' in r ? [r.folder] : [])), parts: rows.flatMap((r) => ('part' in r ? [r.part] : [])) }
}

describe('the index at the start of an answer', () => {
  const small = indexOf(
    { folder: folder('1', ['Shop'], 'What a buyer\ndoes') },
    { part: part('1.1', 'Search', { finished: true }) },
    { folder: folder('1.2', ['Shop', 'Payments']) },
    { part: part('1.2.1', 'Refunds') },
    { part: part('', 'Glossary', { kind: 'steering', name: 'glossary' }) },
  )

  test('one line for each folder, spec and document, indented by its level, on one line whatever its text', () => {
    expect(small.rows.map(indexLine)).toEqual(['1 Shop/ (What a buyer does)', '  1.1 Search (spec search, finished)', '  1.2 Payments/', '    1.2.1 Refunds (spec refunds)', 'Glossary (steering document glossary)'])
    expect(indexForPrompt(small)).toEqual({ folders: 2, rows: small.rows.map(indexLine), left: 0 })
  })

  test('too long: the folders alone, then without what belongs in them, then as many as fit; it says what is left out', () => {
    const only = ['1 Shop/ (What a buyer does)', '  1.2 Payments/']
    expect(indexForPrompt(small, 60)).toEqual({ folders: 2, rows: only, left: 3 })
    expect(indexForPrompt(small, 30)).toEqual({ folders: 2, rows: ['1 Shop/', '  1.2 Payments/'], left: 3 })
    expect(indexForPrompt(small, 10)).toEqual({ folders: 2, rows: ['1 Shop/'], left: 3 })
    const large = indexOf(...Array.from({ length: 300 }, (_, i) => ({ folder: folder(String(i + 1), [`Folder ${i + 1}`], 'x'.repeat(500)) })))
    expect(indexForPrompt(large).rows.join('\n').length).toBeLessThanOrEqual(12_000)
  })

  test('a specification without folders has no rows, and says how much there is', () => {
    expect(indexForPrompt(indexOf({ part: part('', 'Search') }))).toEqual({ folders: 0, rows: [], left: 1 })
  })
})
