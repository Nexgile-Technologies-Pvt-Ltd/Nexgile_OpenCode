/** Scans and photos in a knowledge base (KBS-10): their text is recognised on this machine, page by page, in a line of their own. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { type PageAnswer, ReadPages } from '../../recognition/index.ts'
import { pageOf } from '../../recognition/__tests__/support.ts'
import { docxFile, paragraph, pdfFile } from '../../testing/made-up-documents.ts'
import type { BaseKeeper, BaseKeeperParts } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, KEYS, RULES, SVEN } from './world.ts'

let w: BasesWorld
let base = ''
let count = 0
/** What the made-up program of the recognition finds on a page, and which pages it was asked for. */
let onPage: (page: number) => PageAnswer | Promise<PageAnswer>
let asked: number[] = []
let keeper: BaseKeeper

const answers = (...lines: string[]): PageAnswer => ({ ok: true, read: { ...pageOf(...lines), isBlank: lines.length === 0 } })
const LANGUAGES = { codes: ['eng', 'deu'], folder: null }
const madeUp = () => new ReadPages({
  store: w.t.store, keys: KEYS, clock: w.clock, languagesOf: () => LANGUAGES,
  reader: { read: async (_bytes, { page, inside }) => { asked.push(inside ? inside.at[0]! * 100 + page : page); return onPage(page) } } as ConstructorParameters<typeof ReadPages>[0]['reader'],
})
const program = (more: Partial<BaseKeeperParts> = {}) => w.program({ readsEveryKind: () => true, pictures: madeUp(), ...more })
const SIGNAL = () => new AbortController().signal

beforeAll(async () => { w = await basesWorld() })
afterAll(() => w.drop())
beforeEach(async () => {
  base = `scans-${++count}`
  asked = []
  onPage = (page) => answers(`Rule number ${page} speaks of the zeppelin${page}`)
  w.stopped.clear()
  w.lines.length = 0
  keeper = program()
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
})

const send = (key: string, name: string, bytes: Uint8Array) => w.bases.put(AREA, EDDIE, base, { key }, { name, size: bytes.length, bytes: (async function* () { yield bytes })() })
const read = (one = keeper) => one.round(AREA, SIGNAL())
const document = async (key: string) => {
  const { about, texts } = await w.bases.document(AREA, EDDIE, base, key)
  return { ...about, texts }
}
const names = async () => (await w.bases.documents(AREA, SVEN, base)).documents.map(({ name }) => name)
const unreadable = async () => (await w.bases.unreadable(AREA, EDDIE, base)).map(({ name, why }) => [name, why])
const find = async (question: string) => (await w.searching.search(AREA, SVEN, base, { question, by: 'words' })).parts[0]
const kept = () => w.sql`select p.page, p.state, p.run_id as run, p.tries from read_pages p join files f on f.area_id = p.area_id and f.id = p.file_id where f.base_id = ${base} order by p.file_id, p.page` as Promise<Array<{ page: number; state: string; run: string | null; tries: number }>>
const item = async (key: string) => (await w.sql`select state, tries, pictures, held_by is not null as held from knowledge_items where base_id = ${base} and name = ${key}`)[0] as { state: string; tries: number; pictures: boolean; held: boolean } | undefined
const scan = (pages: number) => pdfFile(Array.from({ length: pages }, () => ({ isScan: true })))

describe('A scan', () => {
  test('answers a question whose answer stands on its second page, and the answer names page 2: with the real recognition', async () => {
    const jpeg = async (name: string) => {
      const bytes = await new Bun.Image(await madeUpPicture(name).bytes()).jpeg({ quality: 80 }).bytes()
      return { photo: { jpeg: bytes, ...(await new Bun.Image(bytes).metadata()) } }
    }
    await send('delivery', 'delivery.pdf', pdfFile(await Promise.all([jpeg('two-languages.webp'), jpeg('table.webp'), jpeg('columns.webp')])))
    await read(program({ pictures: new ReadPages({ store: w.t.store, keys: KEYS, clock: w.clock, languagesOf: () => LANGUAGES }) }))
    expect(await find('How many hose clamps were delivered?')).toMatchObject({ document: { name: 'delivery' }, place: 'Page 2', text: expect.stringContaining('Hose clamp | 60 | 60') })
    const { notes, noticed, isInPart, recognised } = await document('delivery')
    expect(notes).toEqual([expect.stringMatching(/^The pages 1 to 3 are pictures, and a program has read the text in them: \d+ words, /)])
    expect(noticed![0]).toEqual({ code: 'recognised', count: 3 })
    expect(isInPart).toBe(false)
    expect(recognised!.certainty).toBeGreaterThan(80)
    expect(recognised!.words).toBeGreaterThan(200)
    expect(recognised).toMatchObject({ pages: 3, on: [1, 2, 3] })
  }, 60_000)

  test('between written pages stands in its place: those come from the text, and only the pictures are recognised', async () => {
    onPage = () => answers('The fee is | 640.00? | EUR')
    await send('fees', 'fees.pdf', pdfFile([{ lines: ['A written page'] }, { isScan: true }, { lines: ['The last page'] }]))
    await read()
    expect(asked).toEqual([2])
    const { texts, notes, noticed, isInPart, recognised } = await document('fees')
    expect(texts?.map(({ place, text }) => [place, text])).toEqual([['Page 1', 'A written page'], ['Page 2', 'The fee is | 640.00 | EUR [not sure: 640.00]'], ['Page 3', 'The last page']])
    expect(notes).toEqual([expect.stringMatching(/^Page 2 is a picture, and a program has read the text in it: 5 words, 1 of them not sure\./)])
    expect([noticed, isInPart]).toEqual([[{ code: 'recognised', count: 1 }, { code: 'unsure_words', count: 1 }], false])
    expect(recognised).toEqual({ pages: 1, on: [2], words: 5, unsure: 1, certainty: 90 })
    // its words lie in the database under the key of the file, and belong to no run
    expect(await kept()).toEqual([{ page: 2, state: 'read', run: null, tries: 1 }])
    const [{ content }] = (await w.sql`select content from read_pages where file_id = (select file_id from read_pages order by read_at desc limit 1)`) as [{ content: Uint8Array }]
    expect(new TextDecoder().decode(content)).not.toContain('640')
  })

  test('with a page that nobody can read is there with the others, and names the page', async () => {
    onPage = (page) => (page === 2 ? answers('x?', 'y?', 'z?', 'q?', 'v?') : page === 3 ? { ok: false, why: 'too_much' } : answers('A balloon needs a basket'))
    await send('mixed', 'mixed.pdf', scan(4))
    await read()
    const { texts, notes, noticed, isInPart } = await document('mixed')
    expect(texts?.map(({ place }) => place)).toEqual(['Page 1', 'Page 4'])
    expect(notes.join('\n')).toContain('Page 2 cannot be read for sure')
    expect(notes.join('\n')).toContain('Page 3 is a picture and was not read')
    expect([noticed, isInPart]).toEqual([[{ code: 'recognised', count: 2 }, { code: 'pictures', count: 2 }], true])
  })

  test.each([
    ['nobody can read for sure', () => answers('x?', 'y?', 'z?', 'q?', 'v?'), 'unclear'], ['is empty', () => answers(), 'empty'],
    ['is damaged', (): PageAnswer => ({ ok: false, why: 'broken' }), 'damaged'], ['takes too long', (): PageAnswer => ({ ok: false, why: 'too_much' }), 'too_much'],
  ])('of which every page %s stays among the unreadable ones, and the others come', async (_, page, why) => {
    onPage = page
    await send('scan', 'scan.pdf', scan(2))
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'text', text: 'A balloon needs a basket.' }], remove: [] })
    await read()
    expect([await names(), await unreadable()]).toEqual([['text'], [['scan', why]]])
  })

  test('is cut like every document of the base, and with other settings read again without another recognition', async () => {
    onPage = (page) => answers(...Array.from({ length: 40 }, (_, line) => `Line ${line} of page ${page} speaks of balloons and baskets`))
    await send('long', 'long.pdf', scan(2))
    await read()
    const before = (await document('long')).texts!
    expect(before.every(({ text }) => text.length <= 1_600)).toBe(true)
    await w.searching.set(AREA, ADA, base, { length: 500 })
    await read()
    const { texts, recognised } = await document('long')
    expect(texts!.every(({ text }) => text.length <= 500)).toBe(true)
    expect(texts!.length).toBeGreaterThan(before.length)
    expect([asked.toSorted(), recognised?.pages]).toEqual([[1, 2], 2])
  })
})

test('read again after the area no longer reads every kind of file, a document says what it has now, and a scan stays as it was', async () => {
  await send('both', 'both.pdf', pdfFile([{ lines: ['A written page'] }, { isScan: true }]))
  await send('scan', 'scan.pdf', scan(2))
  await read()
  await w.searching.set(AREA, ADA, base, { length: 500 })
  await read(program({ readsEveryKind: () => false }))
  const [both, whole] = [await document('both'), await document('scan')]
  expect([both.recognised, both.isInPart, both.texts?.map(({ place }) => place)]).toEqual([undefined, true, ['Page 1']])
  expect([whole.recognised?.on, whole.isInPart, whole.texts?.length]).toEqual([[1, 2], false, 2])
})

describe('A photo', () => {
  test('and an archive with a photo, a letter and a scan have their text', async () => {
    const photo = await madeUpPicture('photo.heic').bytes()
    await send('photo', 'pump.heic', photo)
    await send('case', 'case.zip', zipFile([{ name: 'photos/1.heic', bytes: photo }, { name: 'letter.docx', bytes: docxFile(paragraph('Two pumps are missing.')) }, { name: 'scan.pdf', bytes: pdfFile([{ isScan: true }, { lines: ['A written page'] }]) }]))
    await read()
    expect((await document('photo')).texts).toMatchObject([{ place: '', text: 'Rule number 1 speaks of the zeppelin1' }])
    expect((await document('photo')).recognised).toEqual({ pages: 1, on: [], words: 7, unsure: 0, certainty: 90 })
    const { texts, recognised, isInPart } = await document('case')
    expect(texts?.map(({ place }) => place)).toEqual(['photos/1.heic', 'letter.docx', 'scan.pdf, Page 1', 'scan.pdf, Page 2'])
    expect([recognised, isInPart]).toEqual([{ pages: 2, on: [], words: 14, unsure: 0, certainty: 90 }, false])
  })
  test('with several pages, as a fax machine makes it, names them', async () => {
    await send('fax', 'fax.tif', await madeUpPicture('two-pages.tif').bytes())
    await read()
    const { texts, recognised } = await document('fax')
    expect([texts?.map(({ place }) => place), recognised?.on]).toEqual([['Page 1', 'Page 2'], [1, 2]])
  })
  test('that is damaged says so', async () => {
    onPage = () => ({ ok: false, why: 'broken' })
    await send('photo', 'fax.tif', new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]))
    await read()
    expect(await names()).toEqual([])
    expect(await unreadable()).toEqual([['photo', 'damaged']])
  })
})

test('where the area does not read every kind of file, everything is as before: the reason, the note, and no page is recognised', async () => {
  await send('scan', 'scan.pdf', scan(2))
  await send('both', 'both.pdf', pdfFile([{ lines: ['A written page'] }, { isScan: true }]))
  await send('photo', 'pump.heic', await madeUpPicture('photo.heic').bytes())
  await read(program({ readsEveryKind: () => false }))
  expect([await names(), (await unreadable()).toSorted()]).toEqual([['both'], [['photo', 'other_kind'], ['scan', 'scan']]])
  const { notes, recognised, texts } = await document('both')
  expect([notes, recognised, texts?.length]).toEqual([['Page 2 of 2 is a picture without a text. What stands there is not known.'], undefined, 1])
  expect([asked, await kept()]).toEqual([[], []])
})

describe('A long scan', () => {
  test('holds up no other document: 20 others are found while its pages are read', async () => {
    const gate = Promise.withResolvers<void>()
    onPage = async (page) => { if (page > 2) await gate.promise; return answers(`Page ${page} speaks of a zeppelin`) }
    const over = new AbortController()
    const running = keeper.run(over.signal)
    try {
      for (const key of ['first', 'second', 'third']) await send(key, `${key}.pdf`, scan(5))
      keeper.ring()
      for (const until = performance.now() + 10_000; asked.length < 4 && performance.now() < until;) await Bun.sleep(10)
      for (let at = 0; at < 20; at++) await w.bases.change(AREA, EDDIE, base, { put: [{ key: `note-${at}`, text: `A balloon needs basket ${at}.` }], remove: [] })
      keeper.ring()
      for (const until = performance.now() + 10_000; (await names()).length < 20 && performance.now() < until;) await Bun.sleep(20)
      expect((await names()).length).toBe(20)
      // one of the three is read, page by page, and the others wait and hold nothing
      expect((await Promise.all(['first', 'second', 'third'].map(item))).map((one) => [one!.state, one!.pictures, one!.held, one!.tries].join(' ')).toSorted()).toEqual(['waiting true false 0', 'waiting true false 0', 'waiting true true 1'])
      gate.resolve()
      for (const until = performance.now() + 15_000; (await names()).length < 23 && performance.now() < until;) await Bun.sleep(20)
      expect((await names()).length).toBe(23)
    } finally {
      gate.resolve()
      over.abort()
      await running
    }
  }, 40_000)

  test('goes on after the area was stopped, and after no memory was left, and no page is read twice', async () => {
    let isFull = true
    onPage = (page) => {
      if (page === 20) w.stopped.add(AREA)
      if (page === 30 && isFull) { isFull = false; asked.pop(); return { ok: false, why: 'no_room' } as PageAnswer }
      return answers(`Page ${page} speaks of a zeppelin`)
    }
    await send('long', 'long.pdf', scan(45))
    await read()
    expect([await item('long'), (await kept()).length]).toEqual([{ state: 'waiting', tries: 0, pictures: true, held: false }, 20])
    w.stopped.clear()
    w.later(31_000)
    await read()
    expect((await item('long'))?.state).toBe('waiting')
    w.later(31_000)
    await read()
    expect((await document('long')).recognised?.pages).toBe(45)
    expect(asked.toSorted((a, b) => a - b).filter((page, at, all) => all.indexOf(page) !== at)).toEqual([])
  })
})

describe('A program that dies again and again', () => {
  /** As after `kill -9`: it lets nothing go, and another one takes the document and the page when their time is over. */
  const dies = async (): Promise<never> => {
    asked.pop()
    await w.sql`update knowledge_items set held_by = 'dead', held_until = ${w.clock.now()} where base_id = ${base} and state = 'waiting'`
    await w.sql`update read_pages set busy_until = ${w.clock.now()} where area_id = ${AREA} and state = 'reading' and file_id in (select id from files where base_id = ${base})`
    throw new Error('The program is dead.')
  }
  /** One program after the other, until nothing waits any more. How many there were. */
  const untilRead = async (key: string): Promise<number> => {
    for (let programs = 1; ; programs++) {
      await read(program()).catch(() => {})
      if ((await item(key))?.state !== 'waiting' || programs === 60) return programs
    }
  }

  test.each([['after 20 pages', 150, 20], ['after three pages, 15 times', 45, 3], ['after each page', 12, 1]])('%s: nothing is given up, and no page is read twice', async (_, pages, every) => {
    const deadly = new Set(Array.from({ length: Math.floor(pages / every) }, (_, at) => (at + 1) * every))
    const deaths = deadly.size
    onPage = (page) => (deadly.delete(page) ? dies() : answers(`Page ${page} speaks of a zeppelin`))
    await send('long', 'long.pdf', scan(pages))
    expect(await untilRead('long')).toBeGreaterThan(deaths / 2)
    expect(await unreadable()).toEqual([])
    expect((await document('long')).recognised).toMatchObject({ pages })
    expect(asked.toSorted((a, b) => a - b)).toEqual(Array.from({ length: pages }, (_, at) => at + 1))
  }, 40_000)

  test.each([['the first one', [1]], ['one in the middle', [3]], ['the last one', [5]], ['three of them', [1, 2, 4]]])('over the same page, %s: the document is there without it, and says so', async (_, deadly) => {
    onPage = (page) => (deadly.includes(page) ? dies() : answers(`Page ${page} speaks of a zeppelin`))
    await send('scan', 'scan.pdf', scan(5))
    await untilRead('scan')
    expect(await unreadable()).toEqual([])
    const { recognised, noticed, isInPart, texts } = await document('scan')
    expect(recognised?.pages).toBe(5 - deadly.length)
    expect([noticed, isInPart]).toEqual([[{ code: 'recognised', count: 5 - deadly.length }, { code: 'pictures', count: deadly.length }], true])
    expect(texts?.map(({ place }) => place)).toEqual([1, 2, 3, 4, 5].filter((page) => !deadly.includes(page)).map((page) => `Page ${page}`))
  }, 40_000)

  test('before it has read any page: the document is given up, and says that it is too much', async () => {
    const kept = async () => { await dies(); return new Map() }
    await send('scan', 'scan.pdf', scan(2))
    for (let programs = 0; programs < 60 && (await item('scan'))?.state === 'waiting'; programs++) await read(program({ pictures: { kept, read: async () => [] } })).catch(() => {})
    expect(await unreadable()).toEqual([['scan', 'too_much']])
  }, 40_000)
})

test('what was read on its pages goes with the file: when it is replaced, taken out, or its base is deleted', async () => {
  await send('scan', 'scan.pdf', scan(2))
  await read()
  expect(await kept()).toHaveLength(2)
  await send('scan', 'scan.pdf', pdfFile([{ lines: ['A written page'] }]))
  await send('other', 'other.pdf', scan(3))
  await read()
  const all = async () => (await w.sql`select count(*)::int as n from read_pages where area_id = ${AREA} and run_id is null and file_id in (select id from files where base_id = ${base})`)[0].n as number
  // the old version of the base still has the first file, so its pages stay as long as that one
  expect(await all()).toBe(5)
  await w.bases.remove(AREA, ADA, base)
  expect(await all()).toBe(0)
})
