/**
 * The page of a scan (BLD-4) over HTTP, in the real program: what was found there with its places, who has read it and what that has cost, how much is read
 * of a file, one page once more, and a person who puts right what was found. Who may see it and who may change it, and what two people do at the same time.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { PiecesAnswer } from '@nexgile/agent-runtime/recognition'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { addPerson, type TestCaller } from './callers.ts'
import { type LetterShop, openLetterShop } from './letter-shop.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const NOTE = { kind: 'handwriting', text: 'You can send it back within 14 days.' } as const
const CHART = { kind: 'chart', chart: { form: 'bars', title: 'Lamps', series: [''], scale: 'axis', rows: [{ name: 'Mon', values: [40] }, { name: 'Tue', values: [62] }] } } as const
const FORMULA = { kind: 'formula', latex: 'U = R \\cdot I' } as const

let shop: LetterShop
let ann: TestCaller
let sam: TestCaller
/** How often the small models of this machine have read a page. */
let asked = 0
let says: () => PiecesAnswer | Promise<PiecesAnswer>
const found = (...pieces: Array<{ kind: string }>): PiecesAnswer => ({
  kind: 'read', costUsd: null,
  found: { width: 500, height: 700, angle: 0, lacks: ['formula'], pieces: pieces.map((content, index) => ({ ...content, certainty: index === 0 ? 61.4 : 95, place: { x: 250, y: 100 + index * 50, w: 300, h: 30 } })) as never },
})
beforeAll(async () => {
  shop = await openLetterShop({
    inSettings: (text) => text.replace(/^( {4}timeZone: Europe\/Berlin\n)/m, '$1    features: [files, settings]\n'),
    options: { pageReadingTimes: { everyMs: 3_600_000 }, readsHere: () => ({ read: async () => (asked++, says()) }) },
  })
  // an object of its own: the usual settings are one for all files of tests in this process
  const { files } = shop.settings.areas.find(({ id }) => id === 'finance')!
  files.pictures = { ...files.pictures, readerFolder: '/models/made-up' }
  ann = await addPerson(shop.program, 'Ann', { finance: ['auditor'] })
  sam = await addPerson(shop.program, 'Sam', { sales: ['operator', 'auditor'] })
})
afterAll(() => shop?.close())
beforeEach(() => {
  asked = 0
  says = () => found(NOTE, CHART, FORMULA)
})

let orders = 0
/** A letter that an agent has read, of which only the words were read. */
async function letter(): Promise<{ run: string; pages: string; file: string }> {
  const { run, file, look } = await shop.withLetter('returns', `L-${++orders}`, 'note.webp', await madeUpPicture('scribbles.webp').bytes())
  await until('the run is over', async () => (await look()).state === 'done', 60_000)
  return { run, file: `/files/${file}`, pages: `/files/${file}/pages` }
}
const page = async (pages: string, who = shop.otto) => (await shop.ask('GET', `${pages}/1`, undefined, who)).body
async function read(pages: string) {
  await until('the page is read', async () => (await page(pages)).everything?.state === 'read', 20_000)
  return page(pages)
}
const events = async (run: string, type: string) => ((await shop.ask('GET', `/runs/${run}/events?limit=500`)).body.events as Array<{ actor: { name?: string }; event: { type: string } }>).map(({ event }) => event).filter((event) => event.type === type)

test('only the words were read: a person chooses that everything is, hears before how many pages that are, and sees each thing in its place', async () => {
  const { run, file, pages } = await letter()
  const before = (await shop.ask('GET', pages)).body
  expect(before).toMatchObject({ pages: [{ page: 1, found: null }], reading: {
    level: null, levelOfArea: 'text', reader: { kind: 'here', name: 'here', title: null, model: null, goesTo: null }, why: null, read: 0, coming: 0, costUsd: '0', next: { everything: 1, itself: 1 }, usdOfPage: null, usdOfFile: null, usdOfDay: null, pagesOfFile: 100, mayChange: true,
  } })
  expect(await page(pages)).toMatchObject({ everything: null })
  expect(asked).toBe(0)

  const goesOn = Promise.withResolvers<void>()
  says = async () => (await goesOn.promise, found(NOTE, CHART, FORMULA))
  const chosen = await shop.ask('PUT', `${file}/reading`, { level: 'everything', was: null })
  expect([chosen.status, chosen.body]).toEqual([200, { pages: 1 }])
  await until('somebody reads it', async () => (await page(pages)).everything?.state === 'reading', 20_000)
  expect((await shop.ask('GET', pages)).body).toMatchObject({ pages: [{ found: { state: 'reading', pieces: 0, unsure: 0 } }], reading: { read: 0, coming: 1 } })
  goesOn.resolve()
  // nobody waits for the next look of the program, which comes after an hour here
  const now = await read(pages)
  expect(now.everything).toMatchObject({ why: null, dueAt: null, isWanted: true, readBy: { kind: 'here', goesTo: null }, costUsd: '0', lacks: ['formula'] })
  const [note, chart, formula] = now.everything.pieces
  const scale = now.width / 500
  expect(note).toEqual({ number: 1, content: NOTE, x: 250 * scale, y: 100 * scale, w: 300 * scale, h: 30 * scale, certainty: 61, isSure: false, isUsed: true, inWords: null, corrected: null })
  // what the first reading took for words under the note is not worth a look any more
  const under = now.lines.flat(2).filter(({ x, y, w }: { x: number; y: number; w: number }) => w > 0 && Math.abs(x - note.x) <= note.w / 2 && Math.abs(y - note.y) <= note.h / 2)
  expect(under.every(({ isReplaced }: { isReplaced: boolean }) => isReplaced)).toBe(true)
  expect([chart.content, formula.inWords]).toEqual([CHART, { en: 'U equals R times I.', de: 'U ist gleich R mal I.' }])
  expect(now.text).toEqual(expect.arrayContaining([`[written by hand] ${NOTE.text} [not sure]`, 'Mon | about 40 [read from a picture]']))
  expect((await shop.ask('GET', pages)).body).toMatchObject({ pages: [{ found: { state: 'read', pieces: 3, unsure: 1 } }], reading: { level: 'everything', read: 1, coming: 0, next: { everything: 0, itself: 0 } } })
  expect(await events(run, 'file.reading_asked')).toMatchObject([{ level: 'everything', page: null, pages: 1 }])

  // the words alone again: what was found is not gone
  expect((await shop.ask('PUT', `${file}/reading`, { level: 'text', was: 'everything' })).body).toEqual({ pages: 0 })
  expect(await page(pages)).toMatchObject({ everything: null })
  // it is known already, so nothing has to be read for more, and the page says so before
  expect((await shop.ask('GET', pages)).body.reading).toMatchObject({ level: 'text', read: 0, coming: 0, next: { everything: 0, itself: 0 } })
  expect((await shop.ask('PUT', `${file}/reading`, { level: 'itself', was: 'text' })).body).toEqual({ pages: 0 })
  expect((await page(pages)).everything.pieces).toHaveLength(3)
  expect(asked).toBe(1)
})

test('a person puts right what was found, or says that nothing stands there; it stays when the page is read once more', async () => {
  const { run, file, pages } = await letter()
  const inList = async () => (await shop.ask('GET', file)).body.recognised
  // too much of it is scribble: an agent hears that it cannot be read, and the list says so
  expect(await inList()).toEqual({ pages: 0, words: 0, unsure: 0, unread: 1 })
  expect((await shop.ask('POST', `${pages}/1/read`)).body).toEqual({ pages: 1 })
  await read(pages)
  const RIGHT = { kind: 'handwriting', text: 'You can send it back within 40 days.' }
  const done = await shop.ask('POST', `${pages}/1/pieces/1`, { was: NOTE, now: { ...RIGHT, text: `  ${RIGHT.text}\r\n` } })
  expect(done.status).toBe(200)
  expect(done.body.everything.pieces[0]).toMatchObject({ content: RIGHT, certainty: 100, isSure: true, corrected: { was: NOTE, by: 'Otto', isGone: false } })
  expect(done.body.text).toContain(`[written by hand] ${RIGHT.text}`)
  const chart = await shop.ask('POST', `${pages}/1/pieces/2`, { was: CHART, now: null })
  expect(chart.body.everything.pieces[1]).toMatchObject({ content: CHART, corrected: { isGone: true } })
  // what is not there does not count
  expect((await shop.ask('GET', pages)).body.pages[0].found).toEqual({ state: 'read', pieces: 2, unsure: 0 })
  expect(chart.body.text.join('\n')).not.toContain('Mon')
  // both readings count together: the note of eight words is certain now
  const both = await inList()
  expect(both).toMatchObject({ pages: 1, unread: 0 })
  expect(both.words).toBeGreaterThanOrEqual(8)
  // the words alone again: the list says what an agent gets now
  await shop.ask('PUT', `${file}/reading`, { level: 'text', was: null })
  expect(await inList()).toMatchObject({ pages: 0, unread: 1 })
  await shop.ask('PUT', `${file}/reading`, { level: 'itself', was: 'text' })
  expect(await inList()).toEqual(both)

  says = () => found({ ...NOTE, text: 'You can sand it back' } as never, CHART, { kind: 'tick', isOn: true, text: 'Paid' } as never)
  await shop.ask('POST', `${pages}/1/read`)
  await until('it was read once more', async () => asked === 2 && (await page(pages)).everything.state === 'read', 20_000)
  const again = await page(pages)
  expect(again.text).toContain(`[written by hand] ${RIGHT.text}`)
  expect(again.text.join('\n')).not.toMatch(/sand|Mon/)
  expect(again.text).toContain('[x] Paid')
  expect(await events(run, 'file.reading_asked')).toMatchObject([{ level: null, page: 1 }, { level: 'text' }, { level: 'itself' }, { level: null, page: 1 }])
  expect(await events(run, 'file.piece_corrected')).toMatchObject([{ piece: 1, now: RIGHT }, { piece: 2, now: null }])
})

test('two people at the same time: the second one is told, for a thing on the page and for how much is read', async () => {
  const { file, pages } = await letter()
  await shop.ask('PUT', `${file}/reading`, { level: 'everything', was: null })
  await read(pages)
  const both = await Promise.all(['20', '30'].map((days) => shop.ask('POST', `${pages}/1/pieces/1`, { was: NOTE, now: { ...NOTE, text: `within ${days} days` } })))
  expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
  expect(both.find(({ status }) => status === 409)!.body.error.reason).toBe('piece_changed')
  const late = await shop.ask('PUT', `${file}/reading`, { level: 'text', was: null })
  expect([late.status, late.body.error.reason]).toEqual([409, 'reading_changed'])
})

test('what nobody can write into a page: another kind of thing, an empty note, signs that nobody sees, a day that is none, a value too many', async () => {
  const { pages } = await letter()
  says = () => found(NOTE, CHART, { kind: 'stamp', text: 'PAID', day: null } as never)
  await shop.ask('POST', `${pages}/1/read`)
  await read(pages)
  const wrong = async (piece: number, was: unknown, now: unknown) => {
    const { status, body } = await shop.ask('POST', `${pages}/1/pieces/${piece}`, { was, now })
    return [status, ...(body.error?.fields ?? []).map(({ field }: { field: string }) => field)]
  }
  expect(await wrong(1, NOTE, { kind: 'signature', isThere: true })).toEqual([400, 'now.kind'])
  expect(await wrong(1, NOTE, { ...NOTE, text: ' \n ' })).toEqual([400, 'now.text'])
  expect(await wrong(1, NOTE, { ...NOTE, text: 'a\u202Eb' })).toEqual([400, 'now.text'])
  const STAMP = { kind: 'stamp', text: 'PAID', day: null }
  expect(await wrong(3, STAMP, { ...STAMP, day: '2026-02-31' })).toEqual([400, 'now.day'])
  expect(await wrong(2, CHART, { kind: 'chart', chart: { ...CHART.chart, rows: [{ name: 'Mon', values: [40, 41] }] } })).toEqual([400, 'now.chart.rows.0.values'])
  expect(await wrong(9, NOTE, NOTE)).toEqual([404])
  expect(await wrong(1, NOTE, { ...NOTE, isCrossedOut: true })).toEqual([200])
})

test('who may: an auditor looks and changes nothing, somebody of another area is not told that it exists, and whoever gave the letter puts it right', async () => {
  const { file, pages } = await letter()
  await shop.ask('PUT', `${file}/reading`, { level: 'everything', was: null })
  await read(pages)
  expect((await page(pages, ann)).everything.pieces).toHaveLength(3)
  expect((await page(pages, ann)).mayCorrect).toBe(false)
  expect((await shop.ask('GET', pages, undefined, ann)).body.reading.mayChange).toBe(false)
  const tries = (who: TestCaller) => Promise.all([
    shop.ask('PUT', `${file}/reading`, { level: 'text', was: 'everything' }, who), shop.ask('POST', `${pages}/1/read`, undefined, who), shop.ask('POST', `${pages}/1/pieces/1`, { was: NOTE, now: null }, who),
  ])
  expect((await tries(ann)).map(({ status }) => status)).toEqual([403, 403, 403])
  expect((await tries(sam)).map(({ status }) => status)).toEqual([404, 404, 404])
  expect(asked).toBe(1)
  expect((await shop.ask('POST', `${pages}/1/pieces/1`, { was: NOTE, now: NOTE }, shop.lea)).status).toBe(200)
})

test('nobody is there who could read more, and a page that nobody has opened: it is said, and nothing is changed', async () => {
  const { run, file, pages } = await letter()
  expect((await shop.ask('POST', `${pages}/7/read`)).body.error).toMatchObject({ code: 'conflict', reason: 'not_read' })
  const { files } = shop.settings.areas.find(({ id }) => id === 'finance')!
  files.pictures.readerFolder = null
  shop.program.runtime.pageReaders.forget('finance')
  try {
    expect((await shop.ask('GET', pages)).body.reading).toMatchObject({ reader: null, why: 'no_folder' })
    expect((await shop.ask('PUT', `${file}/reading`, { level: 'everything', was: null })).body.error).toMatchObject({ code: 'conflict', reason: 'no_reader' })
    expect((await shop.ask('POST', `${pages}/1/read`)).body.error).toMatchObject({ code: 'conflict', reason: 'no_reader' })
    expect(await events(run, 'file.reading_asked')).toEqual([])
  } finally {
    files.pictures.readerFolder = '/models/made-up'
    shop.program.runtime.pageReaders.forget('finance')
  }
})
