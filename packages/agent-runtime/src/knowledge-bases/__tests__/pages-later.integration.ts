/**
 * Everything on the scans of a knowledge base (BLD-4): a note by hand is found by a search, with the page on which it stands. When it was found later than the
 * words, because whoever reads it was away or because somebody wants more now, the documents are read again by themselves, and only those.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ReadingLevel } from '@nexgile/agent-spec/schema'
import { createDocumentReader } from '../../documents/index.ts'
import { LaterPages, type PageAnswer, PagePieces, PapersOfFiles, ReadPages } from '../../recognition/index.ts'
import { pageOf } from '../../recognition/__tests__/support.ts'
import { answered, Finder, hand } from '../../recognition/pieces/__tests__/support.ts'
import type { PiecesAnswer } from '../../recognition/pieces/reader.ts'
import { getFile } from '../../store/index.ts'
import { pdfFile } from '../../testing/made-up-documents.ts'
import type { BaseKeeper } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, KEYS, OLGA, RULES, SVEN } from './world.ts'

let w: BasesWorld
let base = ''
let count = 0
/** What the first reading finds on a page, and what the second one does. */
let onPage: (page: number) => PageAnswer
let finder: Finder
let level: ReadingLevel
let hasReader: boolean
let isStopped: boolean
let keeper: BaseKeeper
let pages: ReadPages
let later: LaterPages

const words = (...lines: string[]): PageAnswer => ({ ok: true, read: { ...pageOf(...lines), marks: 1, isBlank: false } })
const away: PiecesAnswer = { kind: 'failed', why: 'later', message: 'The service does not answer.' }
const note = (page: number): PiecesAnswer => answered([hand(3, `Send it back by courier number ${page}`)])

beforeAll(async () => { w = await basesWorld() })
afterAll(() => w.drop())
beforeEach(async () => {
  base = `later-${++count}`
  onPage = (page) => words(`Rule number ${page} speaks of the zeppelin${page}`)
  finder = new Finder(note)
  level = 'itself'
  hasReader = true
  isStopped = false
  w.lines.length = 0
  const pieces = new PagePieces({
    store: w.t.store, clock: w.clock, keys: KEYS, record: { appendIn: () => { throw new Error('a file of a base belongs to no run') } },
    isStopped: async () => isStopped,
    planOf: async (_area, wished) => {
      const wanted = wished ?? level
      return !hasReader || wanted === 'text' ? null : { level: wanted, name: 'here', model: null, reader: finder, atOnce: 1, mostPages: 100, money: null }
    },
  })
  pages = new ReadPages({ store: w.t.store, keys: KEYS, clock: w.clock, languagesOf: () => ({ codes: ['eng'], folder: null }), pieces, reader: { read: async (_bytes, { page }) => onPage(page) } })
  later = new LaterPages({
    store: w.t.store, pages, pieces, papers: new PapersOfFiles(createDocumentReader()), onError: (_area, _file, error) => { throw error },
    opened: async (area, found) => (found.kind === 'start' ? w.files.opened(area, found.file) : null),
  })
  keeper = w.program({ readsEveryKind: () => true, pictures: pages })
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
})

const SIGNAL = new AbortController().signal
const read = async () => void (await keeper.round(AREA, SIGNAL))
const scan = (count: number) => pdfFile(Array.from({ length: count }, () => ({ isScan: true })))
const send = (key: string, bytes = scan(2)) => w.bases.put(AREA, EDDIE, base, { key }, { name: `${key}.pdf`, size: bytes.length, bytes: (async function* () { yield bytes })() })
const find = async (question: string) => (await w.searching.search(AREA, SVEN, base, { question, by: 'words' })).parts.map(({ document, place, text }) => `${document.name}, ${place}: ${text}`)
const textsOf = async (key: string) => (await w.bases.document(AREA, EDDIE, base, key)).texts?.map(({ place, text }) => `${place}: ${text}`)
const names = async () => (await w.bases.documents(AREA, SVEN, base)).documents.map(({ name }) => name)
const versions = async () => (await w.bases.versions(AREA, EDDIE, base)).toReversed().map(({ number, what, documents, changed, madeBy }) => `${number} ${what} ${documents} ${changed} ${madeBy.kind === 'system' ? madeBy.id : 'somebody'}`)
const changes = async () => (await w.bases.changes(AREA, EDDIE, base)).toReversed().map(({ number, put, waiting, endedAt }) => `${number} ${endedAt === null ? `waits for ${waiting}` : `ended with ${put}`}`)
const HOUR = 3_600_000

test('a note by hand on the second page of a scan is found, and the answer names page 2', async () => {
  await send('letter')
  await read()
  expect(finder.asked.toSorted()).toEqual([1, 2])
  expect(await find('Which courier number 2 brings it back?')).toContain('letter, Page 2: Rule number 2 speaks of the zeppelin2\n[written by hand] Send it back by courier number 2')
  expect((await versions()).at(-1)).toBe('1 change 1 0 somebody')
  // nothing is left to do
  await read()
  expect(await versions()).toHaveLength(1)
})

describe('when whoever finds more is away', () => {
  test('the words answer at once, and what was found later comes by itself: only this document is read again', async () => {
    finder.answer = () => away
    await send('letter')
    await read()
    onPage = (page) => words(`Nothing beside the print of page ${page}`)
    level = 'text'
    await send('plain')
    await read()
    level = 'itself'
    const TEXTS = { letter: await textsOf('letter'), plain: await textsOf('plain') }
    expect(TEXTS.letter?.join('\n')).not.toContain('by hand')
    finder.answer = note
    // nobody has come back to it yet
    expect(await later.round(AREA, SIGNAL)).toBe(0)
    w.later(2 * 60_000)
    expect(await later.round(AREA, SIGNAL)).toBeGreaterThanOrEqual(2)
    await read()
    expect(await find('courier number 2')).toContainEqual(expect.stringMatching(/^letter, Page 2: [^]*\[written by hand\] Send it back by courier number 2/))
    expect((await versions()).at(-1)).toBe(`${(await versions()).length} read_again 2 1 pages`)
    const events = (await w.record()).filter(({ details }) => details.base === base)
    expect(events.at(-1)).toMatchObject({ type: 'base.version', by: 'system', details: { what: 'read_again', changed: 1, answers: true } })
    const before = await versions()
    await read()
    expect(await versions()).toEqual(before)
  })

  test('somebody stops the area in the middle of it: the others are not put off, and are read as soon as the area goes on', async () => {
    finder.answer = () => away
    await send('letter', scan(4))
    await read()
    w.later(2 * 60_000)
    finder.asked.length = 0
    finder.answer = (page) => {
      isStopped = true
      return note(page)
    }
    expect(await later.round(AREA, SIGNAL)).toBe(1)
    expect(finder.asked).toHaveLength(1)
    isStopped = false
    finder.answer = note
    expect(await later.round(AREA, SIGNAL)).toBe(3)
    expect(finder.asked.toSorted()).toEqual([1, 2, 3, 4])
  })

  test('a scan that nobody can read without it waits alone: the others of the same change answer meanwhile', async () => {
    finder.answer = () => away
    onPage = () => words('x? y? z?')
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'text', text: 'A balloon needs a basket.' }] })
    const sent = await send('photo')
    await read()
    expect([await names(), (await w.bases.unreadable(AREA, EDDIE, base)).length]).toEqual([['text'], 0])
    // both in one change
    const file = async () => ((await w.sql`select file_id from knowledge_items where base_id = ${base} and name = 'photo'`) as [{ file_id: string }])[0].file_id
    expect(sent.number).toBe(2)
    await w.sql`update knowledge_items set behind = false, held_until = null where base_id = ${base}`
    await w.sql`insert into knowledge_items (area_id, id, base_id, change, name, what, file_id, state, beside, added_at) select area_id, gen_random_uuid(), base_id, change, 'gone', 'remove', null, 'remove', 2, now() from knowledge_items where base_id = ${base} and name = 'photo'`
    await read()
    expect(await changes()).toEqual(['1 ended with 1', '2 ended with 0', '3 waits for 1'])
    expect(await file()).toStartWith('file-')
    finder.answer = note
    w.later(10 * 60_000)
    await read()
    expect(await textsOf('photo')).toEqual(['Page 1: [written by hand] Send it back by courier number 1', 'Page 2: [written by hand] Send it back by courier number 2'])
    expect((await changes()).at(-1)).toBe('3 ended with 1')
  })

  test('a newer scan of the same document does not wait for the older one, which goes with its file', async () => {
    finder.answer = () => away
    onPage = () => words('x? y? z?')
    await send('photo')
    await read()
    const [{ file_id: older }] = (await w.sql`select file_id from knowledge_items where base_id = ${base}`) as [{ file_id: string }]
    onPage = () => words('Everything can be read here')
    finder.answer = note
    await send('photo')
    await read()
    expect((await textsOf('photo'))?.[0]).toContain('Everything can be read here')
    expect(await changes()).toEqual(['1 ended with 0', '2 ended with 1'])
    expect([...(await w.sql`select state from files where id = ${older}`)]).toEqual([{ state: 'gone' }])
    expect(await w.sql`select 1 from page_pieces where file_id = ${older}`).toHaveLength(0)
  })

  test('when nobody comes back to it any more, it is one that nobody can read', async () => {
    finder.answer = () => away
    onPage = () => words('x? y? z?')
    await send('photo')
    for (let i = 0; i < 12; i++) {
      await read()
      w.later(6 * HOUR + 60_000)
    }
    expect(finder.asked.length).toBe(20)
    expect((await w.bases.unreadable(AREA, EDDIE, base)).map(({ name, why }) => [name, why])).toEqual([['photo', 'unclear']])
    // and at once where nobody wants more any more
    await send('second')
    await read()
    expect((await changes()).at(-1)).toContain('waits for 1')
    hasReader = false
    w.later(2 * 60_000)
    await read()
    expect((await w.bases.unreadable(AREA, EDDIE, base)).map(({ name }) => name)).toEqual(['photo', 'second'])
  })
})

test('a page that is read while its document is being read is not lost: the document comes once more', async () => {
  finder.answer = () => away
  let isBetween = false
  keeper = w.program({ readsEveryKind: () => true, pictures: {
    kept: async (...asked) => {
      const known = await pages.kept(...asked)
      if (isBetween) return known
      isBetween = true
      return known
    },
    read: async (...asked) => {
      const known = await pages.read(...asked)
      // its pages come back exactly now, before the text of the document is written
      finder.answer = note
      w.later(2 * 60_000)
      await later.round(AREA, SIGNAL)
      return known
    },
  } })
  await send('letter', scan(1))
  await read()
  await read()
  expect((await textsOf('letter'))?.join()).toContain('[written by hand] Send it back by courier number 1')
  expect(await versions()).toEqual(['1 change 1 0 somebody', '2 read_again 1 1 pages'])
})

describe('the base says how much is read', () => {
  test('more than the area: its scans are read again by themselves, its texts are not, and the record says who has changed it', async () => {
    level = 'text'
    await send('letter')
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'text', text: 'A balloon needs a basket.' }] })
    await read()
    expect(finder.asked).toEqual([])
    const before = await versions()
    await w.bases.set(AREA, OLGA, base, { reading: 'everything' })
    expect((await w.bases.get(AREA, OLGA, base)).reading).toBe('everything')
    await read()
    await read()
    expect(finder.asked.toSorted()).toEqual([1, 2])
    expect((await find('courier number 1')).filter((found) => found.includes('written by hand'))).toHaveLength(2)
    expect(await versions()).toEqual([...before, `${before.length + 1} read_again 2 1 pages`])
    expect((await w.record()).filter(({ type, details }) => type === 'base.changed' && details.base === base).at(-1)).toMatchObject({ by: 'olga', details: { after: { reading: 'everything' } } })
  })

  test('less than the area: its scans have their words alone from now on, and what was found is not looked for again when somebody wants it back', async () => {
    await send('letter')
    await read()
    await w.bases.set(AREA, OLGA, base, { reading: 'text' })
    await send('second')
    await read()
    await read()
    const byHand = async () => Promise.all(['letter', 'second'].map(async (key) => (await textsOf(key))!.join().includes('by hand')))
    expect(await byHand()).toEqual([false, false])
    expect(finder.asked).toHaveLength(2)
    // it is read again once and not for ever, although more is known of its pages than it says
    const once = await versions()
    await read()
    expect(await versions()).toEqual(once)
    // as the area says once more, and that wants more than this base did
    await w.bases.set(AREA, OLGA, base, { reading: null })
    expect((await w.bases.get(AREA, OLGA, base)).reading).toBeNull()
    await read()
    await read()
    expect([await byHand(), finder.asked.length]).toEqual([[true, true], 4])
    expect((await versions()).at(-1)).toMatch(/ read_again 2 [12] pages$/)
  })
})

test('the scans of a base are read again one after another, and none waits for longer than for the others', async () => {
  level = 'text'
  for (let i = 0; i < 12; i++) await send(`scan-${i}`, scan(1))
  await read()
  await read()
  await w.bases.set(AREA, OLGA, base, { reading: 'everything' })
  let [now, most] = [0, 0]
  finder.answer = async (page) => {
    most = Math.max(most, ++now)
    await Bun.sleep(5)
    now--
    return note(page)
  }
  await read()
  expect([most, finder.asked.length, (await versions()).at(-1)]).toEqual([1, 12, expect.stringMatching(/ read_again 12 12 pages$/)])
}, 60_000)

test('a base with thirty scans of which one has more: one is read again', async () => {
  level = 'text'
  for (let i = 0; i < 30; i++) await send(`scan-${i}`, scan(1))
  await read()
  await read()
  level = 'itself'
  const [{ file }] = (await w.sql`select d.about->>'file' as file from search_documents d join knowledge_bases b on b.shelf_id = d.shelf_id where b.id = ${base} and d.name = 'scan-7'`) as [{ file: string }]
  const row = (await w.t.store.inArea(AREA, (tx) => getFile(tx, file)))!
  const papers = await new PapersOfFiles(createDocumentReader()).of(AREA, row, () => Promise.resolve(scan(1)), SIGNAL)
  await pages.read({ areaId: AREA, file: row, reading: row.reading }, { id: file, bytes: scan(1), papers }, [1], SIGNAL)
  await read()
  expect((await versions()).at(-1)).toMatch(/ read_again 30 1 pages$/)
  expect((await find('courier number 1')).filter((found) => found.includes('written by hand'))).toEqual([expect.stringMatching(/^scan-7, Page 1/)])
}, 60_000)
