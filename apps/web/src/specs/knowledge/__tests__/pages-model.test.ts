/** KNW-2: where a page with others below it stands, the places that something can go to, and the words for what is deleted, copied or refused. */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_COPY_MAX_ITEMS, PlatformApiError, type KnowledgeFile, type KnowledgeFolder } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { countOf, countsWords, downloadProblem, foldersFor, pagesFor, standsIn, takesPage, treeProblem, withoutItself, wouldOpen, type TreeSpot } from '../pages-model'

const folder = (id: string, parentId: string | null, pageId?: string) => ({ id, name: id, parentId, fileCount: pageId ? 1 : 0, folderCount: 0, ...(pageId ? { pageId } : {}) }) as KnowledgeFolder
const file = (id: string, folderId: string | null = null, over: object = {}) => ({ id, name: `${id}.md`, kind: 'note', folderId, source: null, ...over }) as unknown as KnowledgeFile
const chain = ['1', '2', '3', '4', '5'].map((id, i) => folder(id, i === 0 ? null : `${i}`))
const aFile = { fileId: 'f', folderId: null }
const told = (spots: TreeSpot[]) => spots.map((one) => `${'  '.repeat(one.level - 1)}${one.name}${one.isPage ? ' (page)' : ''}${one.refused ? ` - ${one.refused}` : ''}`)

describe('where something stands', () => {
  const folders = [folder('box', null), folder('of-guide', 'box', 'guide')]
  test('a page with others below it is beside the folder that holds them', () => {
    expect(standsIn(folders, file('guide', 'of-guide'))).toBe('box')
    expect(standsIn(folders, file('chapter', 'of-guide'))).toBe('of-guide')
    expect(standsIn(folders, file('alone'))).toBeNull()
    expect(standsIn([folder('of-guide', null, 'guide')], file('guide', 'of-guide'))).toBeNull()
  })
  test('a page takes one below it down to the fifth level', () => {
    // a page in the folder of the fourth level is on the fifth
    expect(takesPage(chain, { own: null, folderId: '3' })).toBe(true)
    expect(takesPage(chain, { own: null, folderId: '4' })).toBe(false)
    expect(takesPage(chain, { own: null, folderId: null })).toBe(true)
    expect(takesPage(chain, { own: '4', folderId: null })).toBe(true)
    // the folder of the fifth level takes pages as it takes files; as a page itself it holds nothing
    expect(takesPage(chain, { own: '5', folderId: null })).toBe(true)
    expect(takesPage([...chain.slice(0, 4), folder('5', '4', 'last')], { own: '5', folderId: null })).toBe(false)
  })
})

describe('where something can go', () => {
  test('a file into every folder, each level by name', () => {
    expect(told(foldersFor([folder('b', null), ...chain, folder('a', null), folder('z', '1'), folder('C', '1')], aFile))).toEqual(['1', '  2', '    3', '      4', '        5', '  C', '  z', 'a', 'b'])
  })
  test('a folder neither into itself, nor below itself, nor deeper than five levels', () => {
    const own = { fileId: null, folderId: 'own' }
    expect(told(foldersFor([...chain, folder('own', null), folder('below', 'own')], own))).toEqual(['1', '  2', '    3', '      4 - too_deep', '        5 - too_deep'])
    expect(told(foldersFor([...chain, folder('own', null)], own))).toEqual(['1', '  2', '    3', '      4', '        5 - too_deep'])
    expect(told(foldersFor(chain, { fileId: null, folderId: '3' }))).toEqual(['1', '  2'])
  })
  test('a page with others below it is a place too, and says so; it takes what is below it along', () => {
    const folders = [folder('of-guide', null, 'guide'), folder('of-chapter', 'of-guide', 'chapter'), folder('box', null)]
    expect(told(foldersFor(folders, aFile))).toEqual(['box', 'of-guide (page)', '  of-chapter (page)'])
    expect(told(foldersFor(folders, { fileId: 'guide', folderId: 'of-guide' }))).toEqual(['box'])
  })
  test('of what was found, the pages with nothing below them yet, with where they are', () => {
    const folders = [...chain, folder('of-guide', null, 'guide')]
    const found = [file('plain'), file('deep', '3'), file('deepest', '4'), file('guide', 'of-guide'), file('f'), file('price', null, { kind: 'file' }), file('wiki', null, { source: { id: 's', name: 'Wiki', kind: 'confluence', state: 'current', url: null } })]
    const spots = pagesFor(folders, aFile, found)
    expect(spots.map(({ under, path, refused, isPage }) => [under, path, refused, isPage])).toEqual([
      [{ fileId: 'plain' }, [], null, true],
      [{ fileId: 'deep' }, ['1', '2', '3'], null, true],
      [{ fileId: 'deepest' }, ['1', '2', '3', '4'], 'too_deep', true],
    ])
  })
  test('a page goes not below one that is below it', () => {
    const folders = [folder('of-guide', null, 'guide')]
    expect(pagesFor(folders, { fileId: 'guide', folderId: 'of-guide' }, [file('chapter', 'of-guide')])[0]!.refused).toBe('cycle')
  })
})

describe('in words', () => {
  const counts = { pages: 12, files: 1, folders: 0 }
  test('how much is below something, without the thing itself', () => {
    expect(countsWords(en, counts)).toBe('12 pages, 1 file')
    expect(countsWords(en, { pages: 1, files: 0, folders: 2 })).toBe('1 page, 2 folders')
    expect(countOf(counts)).toBe(13)
    expect(withoutItself({ kind: 'page' }, counts)).toEqual({ pages: 11, files: 1, folders: 0 })
    expect(withoutItself({ kind: 'file' }, counts)).toEqual({ pages: 12, files: 0, folders: 0 })
    // a folder that was made while it was asked for is not one less than none
    expect(withoutItself({ kind: 'folder' }, counts)).toEqual(counts)
  })

  const refusal = (code: string, details: object = {}) => new PlatformApiError({ status: 409, code, message: 'the words of the server', requestId: 'r', details } as never)
  const words = (error: unknown) => {
    const { key, values } = treeProblem(error)
    return en(key, values)
  }
  test('why something stays where it is: each reason of the server has a sentence', () => {
    expect(words(refusal('tree_invalid', { reason: 'cycle' }))).toBe('A page or folder cannot go below itself.')
    expect(words(refusal('tree_invalid', { reason: 'too_deep' }))).toBe('Pages and folders go at most 5 levels deep.')
    const said = ['connected', 'neighbour_moved', 'limited', 'not_ready', 'hidden', 'changed'].map((reason) => words(refusal('conflict', { reason })))
    expect(new Set(said).size).toBe(6)
    for (const sentence of said) expect(sentence).not.toContain('specs.knowledge')
    expect(words(refusal('file_is_proof'))).toBe('A file in it proves an earlier version of a document, so it stays.')
    expect(words(refusal('limit_reached', { limit: 'knowledge_copy_items' }))).toContain(`${KNOWLEDGE_COPY_MAX_ITEMS} pages, files and folders`)
    expect(words(refusal('limit_reached', { limit: 'knowledge_copy_bytes' }))).toContain('at most 200 MB')
  })
  test('anything else has the words of Knowledge', () => {
    expect(words(refusal('name_taken'))).not.toContain('the words of the server')
    expect(words(refusal('conflict', { reason: 'something_new' }))).not.toContain('undefined')
    expect(words(new TypeError('Failed to fetch'))).not.toContain('undefined')
  })
  test('a download that is too large, or has a secret in it, says what to do', () => {
    const said = (error: unknown) => en(downloadProblem(error).key, downloadProblem(error).values)
    expect(said(refusal('limit_reached', { limit: 'archive_bytes' }))).toContain('50 MB or 5,000 files')
    expect(said(refusal('secret_in_export', { path: 'knowledge/keys.md', line: 3 }))).toContain('knowledge/keys.md')
  })
  test('that others could open it is a question and not a refusal', () => {
    expect(wouldOpen(refusal('conflict', { reason: 'would_open' }))).toBe(true)
    for (const other of [refusal('conflict', { reason: 'hidden' }), refusal('tree_invalid', { reason: 'would_open' }), new Error('would_open'), null]) expect(wouldOpen(other)).toBe(false)
  })
})
