/**
 * DOC-7: `contents.md` and `contents.json`, the folders of the specification in a repository: what an export writes, what an import reads,
 * and how much of it is new for a project.
 */
import { describe, expect, test } from 'bun:test'
import type { FolderRow, ItemRow } from '../../folders/store.ts'
import { contentsFiles, foldersToPlace, INDEX_MARKER, isExportedContents, parseContentsFile, placesOf, type ContentsInput, type ContentsPaths, type FileFolder } from '../contents-file.ts'
import { layoutOf, type LayoutContents } from '../layout.ts'
import { exportPathAllowed } from '../paths.ts'

const ROOT = '.nexgile/specs'
const folder = (id: string, name: string, parentId: string | null, position: string, description: string | null = null): FolderRow => ({ id, name, parentId, position, description }) as FolderRow
const item = (kind: 'spec' | 'document', id: string, title: string, folderId: string | null, position: string | null, live = true): ItemRow => ({ kind, id, title, folderId, position, live }) as unknown as ItemRow

const CONTENTS: ContentsInput = {
  folders: [folder('shop', 'Shop', null, 'b', 'What a *buyer* sees.'), folder('base', 'Foundations', null, 'a'), folder('money', 'Money', 'shop', 'n')],
  items: [
    item('spec', 'cart', 'Cart [v2]', 'shop', 'a'),
    item('spec', 'pay', 'Payments', 'money', 'a'),
    item('document', 'vision', 'Vision', 'base', 'a'),
    item('document', 'tech', 'Tech', 'base', 'b'),
    item('spec', 'gone', 'Deleted', 'shop', 'b', false),
    item('spec', 'alone', 'Alone', null, null),
  ],
}
const PATHS: ContentsPaths = {
  slugs: new Map([['cart', 'cart'], ['pay', 'payments'], ['alone', 'alone']]),
  specFiles: new Map([
    ['cart', [{ title: 'Requirements', path: `${ROOT}/cart/requirements.md` }, { title: 'Design', path: `${ROOT}/cart/design.md` }]],
    ['alone', [{ title: 'Requirements', path: `${ROOT}/alone/requirements.md` }]],
  ]),
  documents: new Map([['vision', '.nexgile/steering/product/our vision.md']]),
}

describe('what an export writes', () => {
  test('a project without folders has neither file', () => {
    expect(contentsFiles(ROOT, null, PATHS)).toBeNull()
    expect(contentsFiles(ROOT, { folders: [], items: CONTENTS.items }, PATHS)).toBeNull()
  })

  test('contents.md is the numbered index with links from the specs root; what is not in the repository has no link, what is deleted no line', () => {
    expect(contentsFiles(ROOT, CONTENTS, PATHS)!.index).toBe(
      [
        INDEX_MARKER,
        '',
        '# Index of the specification',
        '',
        '- **1 Foundations**',
        '  - [1.1 Vision](../steering/product/our%20vision.md)',
        '  - 1.2 Tech',
        '- **2 Shop**: What a \\*buyer\\* sees.',
        '  - [2.1 Cart \\[v2\\]](cart/requirements.md) ([Design](cart/design.md))',
        '  - **2.2 Money**',
        '    - 2.2.1 Payments',
        '',
        '## Not in a folder',
        '',
        '- [Alone](alone/requirements.md)',
        '',
      ].join('\n'),
    )
  })

  test('contents.json holds the folders in order, a spec by its folder and a document by its path; reading it gives the same back', () => {
    const { json } = contentsFiles(ROOT, CONTENTS, PATHS)!
    expect(JSON.parse(json).version).toBe(1)
    expect(json).not.toContain('alone')
    expect(parseContentsFile(json)).toEqual([
      { name: 'Foundations', description: null, contains: [{ document: '.nexgile/steering/product/our vision.md' }] },
      { name: 'Shop', description: 'What a *buyer* sees.', contains: [{ spec: 'cart' }, { folder: { name: 'Money', description: null, contains: [{ spec: 'payments' }] } }] },
    ])
  })

  test('both are allowed right under the specs root, and nowhere else', () => {
    for (const name of ['contents.md', 'contents.json']) {
      expect(exportPathAllowed(`${ROOT}/${name}`, { specsRoot: ROOT, steeringRoot: '.nexgile/steering' })).toBe(true)
      expect(exportPathAllowed(name, { specsRoot: ROOT, steeringRoot: '.nexgile/steering' })).toBe(false)
    }
  })

  test('the layout links what it writes and what the repository has already', () => {
    const contents: LayoutContents = { ...CONTENTS, slugs: PATHS.slugs, inRepository: [] }
    const files = layoutOf({ specsRoot: ROOT, steeringRoot: '.nexgile/steering' }, [], [], null, null, contents)
    expect(files.map((f) => [f.path, f.contents, f.documentId])).toEqual([[`${ROOT}/contents.json`, true, null], [`${ROOT}/contents.md`, true, null]])
    expect(files[1]!.content).toContain('  - 2.1 Cart')
    expect(layoutOf({ specsRoot: ROOT, steeringRoot: '.nexgile/steering' }, [], [], null, null, { ...contents, folders: [] })).toEqual([])
  })

  test("a file of the team's own with the same name is told apart from the export's, also with the line ends of Windows", () => {
    const { index, json } = contentsFiles(ROOT, CONTENTS, PATHS)!
    expect(isExportedContents(`${ROOT}/contents.md`, index.replaceAll('\n', '\r\n'))).toBe(true)
    expect(isExportedContents(`${ROOT}/contents.md`, '# Our own index\n')).toBe(false)
    expect(isExportedContents(`${ROOT}/contents.json`, json)).toBe(true)
    expect(isExportedContents(`${ROOT}/contents.json`, '{"name": "site"}')).toBe(false)
  })
})

describe('what an import reads', () => {
  const file = (contains: unknown, version: unknown = 1) => JSON.stringify({ version, contains })
  const nested = (levels: number): unknown => (levels === 0 ? { spec: 'x' } : { folder: `Level ${levels}`, contains: [nested(levels - 1)] })

  test('text that is no such file is refused', () => {
    for (const text of [null, '', 'no JSON', '[]', '{}', file([], 2), file('x'), file([{ folder: '', contains: [] }]), file([{ folder: 'a\u0007b', contains: [] }]), file([{ folder: 'x'.repeat(121), contains: [] }]), file([{ folder: 'A', about: 'x'.repeat(1_001), contains: [] }])]) {
      expect([text, parseContentsFile(text)]).toEqual([text, null])
    }
    expect(parseContentsFile(file([]))).toEqual([])
  })

  test('no more and no deeper folders than a project can have; brackets without an end do not stop the service', () => {
    expect(parseContentsFile(file([nested(5)]))).toHaveLength(1)
    expect(parseContentsFile(file([nested(6)]))).toBeNull()
    const many = (n: number) => file(Array.from({ length: n }, (_, i) => ({ folder: `F${i}`, contains: [] })))
    expect(parseContentsFile(many(300))).toHaveLength(300)
    expect(parseContentsFile(many(301))).toBeNull()
    expect(parseContentsFile(`{"version":1,"contains":${'['.repeat(20_000)}${']'.repeat(20_000)}}`)).toBeNull()
  })

  test('a spec or document at the top, outside every folder, has no place to go to', () => {
    expect(parseContentsFile(file([{ spec: 'loose' }, { folder: 'A', contains: [] }]))).toEqual([{ name: 'A', description: null, contains: [] }])
  })
})

describe('what is new for a project', () => {
  const file: FileFolder[] = parseContentsFile(contentsFiles(ROOT, CONTENTS, { ...PATHS, documents: new Map([['vision', 'v.md'], ['tech', 't.md']]) })!.json)!
  const find = (entry: { spec: string } | { document: string }) => ('spec' in entry ? ({ cart: 'cart', payments: 'pay' }[entry.spec] ?? null) : ({ 'v.md': 'vision', 't.md': 'tech' }[entry.document] ?? null))

  test('nothing for the project that wrote it', () => {
    expect(placesOf(file, CONTENTS, find)).toEqual({ folders: 0, entries: 0 })
  })

  test('for an empty project every folder, and what the same import makes', () => {
    expect(placesOf(file, { folders: [], items: [] }, () => null)).toEqual({ folders: 3, entries: 0 })
    expect(placesOf(file, { folders: [], items: [] }, (e) => ('spec' in e ? 'new' : null))).toEqual({ folders: 3, entries: 2 })
  })

  test('a folder is known by its name whatever the case, and what has a place here keeps it', () => {
    const here: ContentsInput = {
      folders: [folder('s', 'SHOP', null, 'a'), folder('mine', 'Mine', null, 'b')],
      items: [item('spec', 'cart', 'Cart', 'mine', 'a'), item('spec', 'pay', 'Payments', null, null), item('document', 'vision', 'Vision', 'deleted folder', 'a')],
    }
    // new: Foundations and Money; placed: Payments and Vision (its folder is not here any more); Cart stays in Mine, Tech is not here
    expect(placesOf(file, here, (e) => (find(e) === 'tech' ? null : find(e)))).toEqual({ folders: 2, entries: 2 })
  })

  test('named twice, a spec goes to its first place', () => {
    const twice: FileFolder[] = [{ name: 'A', description: null, contains: [{ spec: 'cart' }] }, { name: 'B', description: null, contains: [{ spec: 'cart' }] }]
    expect(placesOf(twice, { folders: [], items: [item('spec', 'cart', 'Cart', null, null)] }, find)).toEqual({ folders: 2, entries: 1 })
  })

  test('foldersToPlace leaves out what is not here and keeps the order', () => {
    expect(foldersToPlace(file, (e) => (find(e) === 'cart' ? null : find(e)))).toEqual([
      { name: 'Foundations', description: null, contains: [{ entry: { kind: 'document', id: 'vision' } }, { entry: { kind: 'document', id: 'tech' } }] },
      { name: 'Shop', description: 'What a *buyer* sees.', contains: [{ folder: { name: 'Money', description: null, contains: [{ entry: { kind: 'spec', id: 'pay' } }] } }] },
    ])
  })
})
