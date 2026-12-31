/**
 * A person looks at a page of a scan in a knowledge base (BLD-4): puts a word or a thing right, or wants the page read once more. The document answers with
 * what they have said, the record of the area says who has done it and nothing of what stands there, and only those get the page who may read the document.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ReadingLevel } from '@nexgile/agent-spec/schema'
import { createDocumentReader } from '../../documents/index.ts'
import { AskedPages, contentOf, LaterPages, type OwnerOfBaseFile, type PageAnswer, PagePieces, type PageOfFile, PapersOfFiles, PieceCorrections, ReadPages, WordCorrections } from '../../recognition/index.ts'
import { pageOf } from '../../recognition/__tests__/support.ts'
import { answered, at, Finder, hand } from '../../recognition/pieces/__tests__/support.ts'
import type { PiecesAnswer } from '../../recognition/pieces/reader.ts'
import { getFile } from '../../store/index.ts'
import { pdfFile } from '../../testing/made-up-documents.ts'
import { type Asker, type BaseKeeper, KnowledgeBases } from '../index.ts'
import { ONLY_HERE } from '../there.ts'
import { ADA, AREA, type BasesWorld, basesWorld, BRITTA, EDDIE, KEYS, NILS, OLGA, ROBOT, RULES, SVEN } from './world.ts'

let w: BasesWorld
let base = ''
let count = 0
let finder: Finder
let level: ReadingLevel
let keeper: BaseKeeper
let pages: ReadPages
let later: LaterPages
let words: WordCorrections
let things: PieceCorrections
let asked: AskedPages

const NOTE = 'Send it back by courier number 7'
const STAMP = { kind: 'stamp', text: 'Received', day: '2026-05-04' } as const
const SIGNAL = new AbortController().signal

beforeAll(async () => { w = await basesWorld() })
afterAll(() => w.drop())
beforeEach(async () => {
  base = `person-${++count}`
  finder = new Finder((): PiecesAnswer => answered([hand(3, NOTE), at(5, STAMP)]))
  level = 'everything'
  const { store } = w.t
  const record = { appendIn: () => { throw new Error('a file of a base belongs to no run') } }
  const told = { store, clock: w.clock, keys: KEYS, record }
  const first = (page: number): PageAnswer => ({ ok: true, read: { ...pageOf(`Rule number ${page} speaks of the zeppelin${page}`, 'The deposit is 640.00?'), isBlank: false } })
  const pieces = new PagePieces({
    ...told, isStopped: async () => false, planOf: async (_area, wished) => ((wished ?? level) === 'text' ? null : { level: wished ?? level, name: 'here', model: null, reader: finder, atOnce: 1, mostPages: 100, money: null }),
  })
  pages = new ReadPages({ store, keys: KEYS, clock: w.clock, languagesOf: () => ({ codes: ['eng'], folder: null }), pieces, reader: { read: async (_bytes, { page }) => first(page) } })
  later = new LaterPages({
    store, pages, pieces, papers: new PapersOfFiles(createDocumentReader()), onError: (_area, _file, error) => { throw error },
    opened: async (area, found) => (found.kind === 'start' ? w.files.opened(area, found.file) : null),
  })
  words = new WordCorrections(told)
  things = new PieceCorrections(told)
  asked = new AskedPages({ ...told, pages, pieces })
  keeper = w.program({ readsEveryKind: () => true, pictures: pages })
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
})

const read = async () => void (await keeper.round(AREA, SIGNAL))
const send = async (key = 'letter', scans = 2, into = base) => {
  const bytes = pdfFile(Array.from({ length: scans }, () => ({ isScan: true })))
  await w.bases.put(AREA, EDDIE, into, { key }, { name: `${key}.pdf`, size: bytes.length, bytes: (async function* () { yield bytes })() })
  await read()
}
const fileOf = async (key = 'letter', version?: number) => (await w.bases.file(AREA, EDDIE, base, key, version))!.id
const ownerOf = async (file: string): Promise<OwnerOfBaseFile> => ({ areaId: AREA, file: (await w.t.store.inArea(AREA, (tx) => getFile(tx, file)))! })
const page = async (file: string, number = 1): Promise<PageOfFile> => (await pages.kept(await ownerOf(file), file)).get(number)!
const correct = async (file: string, more: Partial<Parameters<WordCorrections['correct']>[1]> = {}) => words.correct(await ownerOf(file), { fileId: file, page: 1, word: 11, was: '640.00', since: null, now: '64.00', by: 'eddie', ...more })
const put = async (file: string, more: Partial<Parameters<PieceCorrections['correct']>[1]> = {}) =>
  things.correct(await ownerOf(file), { fileId: file, page: 1, piece: 1, was: { kind: 'handwriting', text: NOTE }, since: null, now: { kind: 'handwriting', text: 'Send it back by courier number 9' }, by: 'eddie', ...more })
const find = async (question: string) => (await w.searching.search(AREA, SVEN, base, { question, by: 'words' })).parts.map(({ document, place, text }) => `${document.name}, ${place}: ${text}`)
const versions = async () => (await w.bases.versions(AREA, EDDIE, base)).toReversed().map(({ number, what, documents, changed, madeBy }) => `${number} ${what} ${documents} ${changed} ${madeBy.kind === 'system' ? madeBy.id : 'somebody'}`)
const record = async () => (await w.record()).filter(({ type, details }) => type.startsWith('base.page_') && details.base === base)

describe('puts right', () => {
  test('a word: the document answers with it, the old version stays what it was, and the record says who has looked, not what stands there', async () => {
    await send()
    const file = await fileOf()
    expect(await find('deposit')).toEqual(expect.arrayContaining([expect.stringMatching(/^letter, Page 1: [^]*The deposit is 640\.00 \[not sure: 640\.00\]/)]))
    expect(await correct(file)).toMatchObject({ kind: 'done', page: { page: 1, pieces: { found: { pieces: [{ kind: 'handwriting' }, { kind: 'stamp' }] } } } })
    await read()
    const now = await find('deposit')
    expect(now.find((one) => one.startsWith('letter, Page 1'))).toMatch(/The deposit is 64\.00(\n|$)/)
    // only the page that somebody has looked at
    expect(now.find((one) => one.startsWith('letter, Page 2'))).toContain('The deposit is 640.00 [not sure: 640.00]')
    expect(await versions()).toEqual(['1 change 1 0 somebody', '2 read_again 1 1 pages'])
    expect((await w.bases.document(AREA, EDDIE, base, 'letter', 1)).texts?.[0]?.text).toContain('640.00')
    expect(await record()).toEqual([{ type: 'base.page_corrected', by: 'eddie', details: { base, file, page: 1, word: 11 } }])
    expect(finder.asked).toHaveLength(2)
    // the same answer once more is no change
    expect((await correct(file)).kind).toBe('done')
    await read()
    expect([(await versions()).length, (await record()).length]).toEqual([2, 1])
  })

  test('a word where the owner approves each version: agents get it once the owner has said yes', async () => {
    const into = `${base}-owned`
    await w.bases.make(AREA, ADA, { ...RULES, id: into, needsApproval: true })
    await send('letter', 1, into)
    await w.bases.approve(AREA, OLGA, into, 1, { note: null })
    const file = (await w.bases.file(AREA, EDDIE, into, 'letter'))!.id
    expect((await correct(file)).kind).toBe('done')
    await read()
    const found = async () => (await w.searching.search(AREA, SVEN, into, { question: 'deposit', by: 'words' })).parts.map(({ text }) => /deposit is ([\d.]+)/.exec(text)?.[1])
    expect([(await w.bases.get(AREA, EDDIE, into)).state, await found()]).toEqual(['waits', ['640.00']])
    await w.bases.approve(AREA, OLGA, into, 2, { note: null })
    expect(await found()).toEqual(['64.00'])
  })

  test('a thing, and that something is not there: it stays when the page is read once more', async () => {
    await send()
    const file = await fileOf()
    expect((await put(file)).kind).toBe('done')
    expect((await put(file, { piece: 2, was: STAMP, now: null })).kind).toBe('done')
    await read()
    const [letter] = (await find('courier number 9')).filter((one) => one.includes('number 9'))
    expect(letter).toMatch(/^letter, Page 1: /)
    expect(letter).not.toContain('[stamp')
    expect((await find('Received')).map((one) => one.slice(0, 14))).toEqual(['letter, Page 2'])
    expect((await record()).map(({ details }) => details)).toEqual([{ base, file, page: 1, piece: 1, kind: 'handwriting' }, { base, file, page: 1, piece: 2, kind: 'stamp' }])
    const before = await versions()

    expect(await asked.page(await ownerOf(file), { fileId: file, page: 1, by: 'olga' })).toEqual({ kind: 'done', pages: 1 })
    expect((await record()).at(-1)).toEqual({ type: 'base.page_asked', by: 'olga', details: { base, file, page: 1 } })
    // nothing has changed yet, so no document is made again for it
    await read()
    expect(await versions()).toEqual(before)
    expect(await later.round(AREA, SIGNAL)).toBe(1)
    await read()
    expect(finder.asked).toHaveLength(3)
    const { pieces } = await page(file)
    expect(pieces!.found!.pieces.map((piece) => [contentOf(piece), piece.corrected?.isGone])).toEqual([[{ kind: 'handwriting', text: 'Send it back by courier number 9' }, false], [STAMP, true]])
    expect((await find('courier number 9')).find((one) => one.startsWith('letter, Page 1'))).not.toContain('[stamp')
  })

  test('something while the document is being read: it comes once more, and nothing is lost', async () => {
    let between: (() => Promise<void>) | null = null
    keeper = w.program({ readsEveryKind: () => true, pictures: {
      kept: (...of) => pages.kept(...of),
      read: async (...of) => {
        const known = await pages.read(...of)
        await between?.()
        between = null
        return known
      },
    } })
    for (const change of [(file: string) => correct(file), (file: string) => put(file)]) {
      base = `person-${++count}`
      await w.bases.make(AREA, ADA, { id: base, ...RULES })
      between = async () => {
        const [{ file_id: file }] = (await w.sql`select file_id from knowledge_items where base_id = ${base}`) as [{ file_id: string }]
        expect((await change(file)).kind).toBe('done')
      }
      await send('letter', 1)
      expect(between).toBeNull()
      await read()
      const [text] = (await w.bases.document(AREA, EDDIE, base, 'letter')).texts!.map((one) => one.text)
      expect(/is 64\.00|number 9/.test(text!)).toBe(true)
      expect(await versions()).toEqual(['1 change 1 0 somebody', '2 read_again 1 1 pages'])
    }
  })

  test('ten words and things at once, and one of them twice: none is lost, and the second person is told', async () => {
    await send('letter', 1)
    const file = await fileOf()
    const LINE = ['Rule', 'number', '1', 'speaks', 'of', 'the', 'zeppelin1', 'The', 'deposit']
    const done = await Promise.all([
      ...LINE.map((was, index) => correct(file, { word: index + 1, was, now: `${was}x`, by: index % 2 === 0 ? 'eddie' : 'olga' })),
      put(file), correct(file, { word: 11, was: '640.00', now: 'A' }), correct(file, { word: 11, was: '640.00', now: 'B', by: 'olga' }),
    ])
    expect(done.map(({ kind }): string => kind).toSorted()).toEqual(['changed', ...Array.from({ length: 11 }, () => 'done')])
    await read()
    const [text] = (await w.bases.document(AREA, EDDIE, base, 'letter')).texts!.map((one) => one.text)
    expect(text).toMatch(/^Rulex numberx 1x speaksx ofx thex zeppelin1x\nThex depositx is (A|B)\n\[written by hand\] Send it back by courier number 9/)
    expect(await record()).toHaveLength(11)
  })

  test('nothing in a document that was erased meanwhile, and nothing is told of it', async () => {
    await send()
    const file = await fileOf()
    const owner = await ownerOf(file)
    await w.bases.erase(AREA, OLGA, base, 'letter')
    const word = { fileId: file, page: 1, word: 11, was: '640.00', since: null, now: '64.00', by: 'eddie' }
    expect(await words.correct(owner, word)).toEqual({ kind: 'unknown' })
    expect(await things.correct(owner, { ...word, piece: 1, was: STAMP, now: null })).toEqual({ kind: 'unknown' })
    expect(await asked.page(owner, { fileId: file, page: 1, by: 'eddie' })).toEqual({ kind: 'not_read' })
    expect(await record()).toEqual([])
    for (const table of ['read_pages', 'page_pieces']) expect([table, (await w.sql`select 1 from ${w.sql(table)} where file_id = ${file}`).length]).toEqual([table, 0])
  })
})

describe('who gets a file by its number', () => {
  const seen = async (who: Asker, file: string) => {
    const found = await w.bases.ofFile(AREA, who, file)
    return found && [found.file.id, found.base, found.name, found.document, found.version, found.mayChange]
  }

  test('whoever may read the document, and only the owner, the editors and an administrator may change something in it', async () => {
    await send()
    const file = await fileOf()
    const all = Object.fromEntries(await Promise.all(Object.entries({ OLGA, EDDIE, ROBOT, SVEN, ADA, BRITTA, NILS }).map(async ([name, who]) => [name, await seen(who, file)])))
    const as = (mayChange: boolean) => [file, base, 'letter', 'letter', 1, mayChange]
    expect(all).toEqual({ OLGA: as(true), EDDIE: as(true), ROBOT: as(true), SVEN: as(false), ADA: null, BRITTA: null, NILS: null })
    expect(await w.bases.ofFile('sales', OLGA, file)).toBeNull()
    expect(await seen(OLGA, 'file-of-nobody')).toBeNull()
  })

  test('a document that is closed for now in the system from which it comes, or gone there, has no file for anybody', async () => {
    await send()
    const file = await fileOf()
    const nothing = { closed: new Set<string>(), gone: new Set<string>(), sources: [], isNew: false }
    let there = nothing
    const bases = new KnowledgeBases({ store: w.t.store, clock: w.clock, files: w.files, usersOf: async () => new Map(), ring: () => {}, there: { ...ONLY_HERE, look: async () => there } })
    expect((await bases.ofFile(AREA, OLGA, file))?.name).toBe('letter')
    for (const not of ['closed', 'gone']) {
      there = { ...nothing, [not]: new Set(['letter']) }
      expect([not, await bases.ofFile(AREA, OLGA, file)]).toEqual([not, null])
    }
  })

  test('nobody whom the document is not for, also after it was open to them, and a stranger learns nothing of it', async () => {
    await send()
    await send('other')
    const file = await fileOf()
    expect(await seen(SVEN, file)).not.toBeNull()
    await w.bases.setReaders(AREA, OLGA, base, 'letter', ['role:finance-head'])
    expect([await seen(SVEN, file), (await seen(OLGA, file))?.[2], (await seen(SVEN, await fileOf('other')))?.[2]]).toEqual([null, 'letter', 'other'])
    await w.bases.set(AREA, OLGA, base, { searchers: [] })
    expect(await seen(SVEN, await fileOf('other'))).toBeNull()
  })

  test('of an older version for those who may see it, and of a document that no version has any more nobody', async () => {
    await send()
    const older = await fileOf()
    await send('letter', 1)
    const newer = await fileOf()
    expect(newer).not.toBe(older)
    expect(await seen(EDDIE, older)).toEqual([older, base, 'letter', 'letter', 1, true])
    expect(await seen(EDDIE, newer)).toEqual([newer, base, 'letter', 'letter', 2, true])
    expect((await w.bases.document(AREA, SVEN, base, 'letter', 1).then(() => 'open', () => 'closed')) === 'open').toBe((await seen(SVEN, older)) !== null)
    await w.bases.erase(AREA, OLGA, base, 'letter')
    expect([await seen(EDDIE, older), await seen(EDDIE, newer)]).toEqual([null, null])
  })
})
