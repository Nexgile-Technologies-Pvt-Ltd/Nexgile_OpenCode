/**
 * Everything on the pages of a file (BLD-4): which pages are read, that each of them is read once, for no more money than somebody allows, that a page comes
 * later when nobody answers, and that what a person has put right stays.
 */
import type { ReadingLevel } from '@nexgile/agent-spec/schema'
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Clock } from '../../../contracts/index.ts'
import { systemClock } from '../../../clock/index.ts'
import { dayOf } from '../../../ledger/index.ts'
import { deletePersonalData, StoredRunRecord, verifyRecord } from '../../../record/index.ts'
import { addFile, addFilePart, endLook, giveFilesToRun, listPagePieces, pageMoneyOf } from '../../../store/index.ts'
import { createTestStore, type TestStore } from '../../../store/testing/index.ts'
import { KEYS, newOwner, pageOf } from '../../__tests__/support.ts'
import { AskedPages, linesOfPage, type OwnerOfFile, type PageOfFile, PagePieces, PieceCorrections, type PiecesPlan, ReadPages, textOfPages, WordCorrections } from '../../index.ts'
import type { KeptPage } from '../../words.ts'
import type { PiecesAnswer } from '../reader.ts'
import { answered, at, Finder, hand } from './support.ts'

let t: TestStore
let sql: SQL
let owner: OwnerOfFile
let record: StoredRunRecord
beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  record = new StoredRunRecord({ store: t.store, clock: systemClock, keys: KEYS })
}, 30_000)
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  owner = await newOwner(t.store)
  await sql`delete from page_reading_costs`
  await sql`delete from page_pieces`
})

/** A clock that a test moves, beside which the time of the machine goes on. */
class Moved implements Clock {
  ahead = 0
  now = (): Date => new Date(Date.now() + this.ahead)
  waitUntil = (time: Date, signal?: AbortSignal): Promise<void> => systemClock.waitUntil(new Date(time.getTime() - this.ahead), signal)
}
type Page = KeptPage | 'blank' | 'too_much' | 'broken'
const AREA_SAYS: ReadingLevel = 'everything'
interface Made {
  finder?: Finder
  plan?: Partial<Omit<PiecesPlan, 'level'>>
  /** What the area says, or that nobody is there who could look for more than words. */
  level?: ReadingLevel | null
  clock?: Clock
  leaseMs?: number
  /** What the first reading finds on each page. */
  page?: (number: number) => Page
  isStopped?: () => boolean
}
const marked = (page: KeptPage, marks: number | undefined): KeptPage => ({ ...page, ...(marks !== undefined && { marks }) })
function made({ finder = new Finder(), plan = {}, level = AREA_SAYS, clock = systemClock, leaseMs, page = () => marked(pageOf('Delivery note 7731', 'Total 640.00'), 0), isStopped = () => false }: Made = {}) {
  const pieces = new PagePieces({
    store: t.store, clock, keys: KEYS, record, ...(leaseMs && { leaseMs }), isStopped: async () => isStopped(),
    planOf: async (_area, wished) => {
      const wanted = wished ?? level
      return level === null || wanted === null || wanted === 'text' ? null : { level: wanted, name: 'main', model: 'eu-model sees-2', reader: finder, atOnce: 4, mostPages: 100, money: null, ...plan }
    },
  })
  const asked: number[] = []
  const pages = new ReadPages({
    store: t.store, keys: KEYS, clock, languagesOf: () => ({ codes: ['eng'], folder: null }), pieces, ...(leaseMs && { leaseMs }),
    reader: {
      read: async (...[, { page: number }]) => {
        asked.push(number)
        const found = page(number)
        return found === 'too_much' || found === 'broken' ? { ok: false, why: found } : { ok: true, read: found === 'blank' ? { ...pageOf(), lines: [], isBlank: true } : { ...found, isBlank: false } }
      },
    },
  })
  return { pieces, pages, finder, asked, asks: new AskedPages({ store: t.store, keys: KEYS, clock, record, pages, pieces }) }
}
let count = 0
const newFile = () => ({ id: `file-${++count}-with-pieces`, form: 'pdf' as const, bytes: new Uint8Array(1) })
const upTo = (pages: number) => Array.from({ length: pages }, (_, index) => index + 1)
const said = (pages: readonly PageOfFile[]) => pages.map((page) => `${page.page} ${linesOfPage(page).join(' / ') || page.state}`)
const rowsOf = async (id: string) => (await sql`select page, state, why, tries, due_at, pieces, unsure_pieces, words, unsure, trim_scale(cost_usd)::text as cost, trim_scale(held_usd)::text as held, version, run_id from page_pieces where file_id = ${id} order by page`) as Array<Record<string, unknown>>
const statesOf = async (id: string) => (await rowsOf(id)).map(({ page, state, why }) => `${page} ${state}${why === null ? '' : ` ${why}`}`)
/** The day where the area is, as the money of a day is counted. Shortly before midnight in UTC it is another one there. */
const today = () => dayOf(new Date(), 'Europe/Berlin')
const spent = async () => (await sql`select trim_scale(usd)::text as usd, pages from page_reading_costs where area_id = 'finance'`) as Array<{ usd: string; pages: number }>
const events = async () => (await record.read({ ...owner, after: 0, limit: 100 })).map(({ actor, event }) => ({ by: actor.kind === 'person' ? actor.id : actor.kind, ...event }))

describe('which pages', () => {
  test('all of them, and what was found stands between the words, once, also for whoever asks again', async () => {
    const file = newFile()
    const { pages, finder } = made({ finder: new Finder((page) => answered([hand(3, `Note ${page}`), at(1, { kind: 'stamp', text: 'PAID', day: '2026-03-14' }, { x: 800, w: 200 })])) })
    const first = await pages.read(owner, file, [2, 1])
    const lines = (page: number) => `${page} Delivery note 7731 / Total 640.00 / [written by hand] Note ${page} / [stamp, day 2026-03-14] PAID`
    expect(said(first)).toEqual([lines(2), lines(1)])
    expect(first[0]).toMatchObject({ state: 'read', words: 8, unsure: 0, pieces: { state: 'read', why: null, reader: 'main', model: 'eu-model sees-2', costUsd: '0', version: 2 } })
    // it was told what the first reading has found
    expect(finder.first).toEqual([pageOf('Delivery note 7731', 'Total 640.00').lines, pageOf('Delivery note 7731', 'Total 640.00').lines])
    const never = made({ finder: new Finder(() => { throw new Error('nobody reads it again') }) })
    expect(await never.pages.read(owner, file, [1, 2])).toEqual([first[1]!, first[0]!])
    expect(never.asked).toEqual([])
  })

  test('with "By itself": those of which the first reading is not sure, or on which it has seen what is no word', async () => {
    const file = newFile()
    const PAGES: Record<number, Page> = {
      1: marked(pageOf('Everything here is sure'), 0), 2: marked(pageOf('Everything here is sure'), 2), 3: marked(pageOf('Two of the words are uns? ur?'), 0), 4: 'blank', 5: 'too_much', 6: 'broken',
      7: marked(pageOf('a? b? c? d'), 0), 8: marked(pageOf('It was read before somebody counted'), undefined), 9: marked(pageOf('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty 21?'), 0),
    }
    const { pages, finder } = made({ level: 'itself', page: (number) => PAGES[number]! })
    const read = await pages.read(owner, file, upTo(9))
    expect(finder.asked.toSorted()).toEqual([2, 3, 5, 7, 8])
    expect(read.map(({ state }) => state)).toEqual(['read', 'read', 'read', 'blank', 'read', 'failed', 'read', 'read', 'read'])
    // of a page that the first reading could not read, there is what the second one has found
    expect(said([read[4]!])).toEqual(['5 [written by hand] Note 5'])
    // and nobody wants more of the others
    expect([read[0]!.pieces, read[3]!.pieces, read[5]!.pieces]).toEqual([undefined, undefined, undefined])
  })

  test('none, when nobody wants more than the words or nobody could find more: then everything is as before', async () => {
    for (const level of ['text', null] as const) {
      const file = newFile()
      const { pages, finder } = made({ level })
      const read = await pages.read({ ...owner, ...(level === null && { reading: 'everything' as const }) }, file, [1, 2])
      expect(read[0]).toEqual({ page: 1, state: 'read', why: null, words: 5, unsure: 0, certainty: 90, content: { ...marked(pageOf('Delivery note 7731', 'Total 640.00'), 0) } })
      expect([finder.asked, await rowsOf(file.id)]).toEqual([[], []])
    }
  })

  test('a field or a base says it before the area does', async () => {
    const [more, less] = [newFile(), newFile()]
    const area = made({ level: 'text' })
    await area.pages.read({ ...owner, reading: 'everything' }, more, [1])
    expect(area.finder.asked).toEqual([1])
    const other = made({ level: 'everything' })
    await other.pages.read({ ...owner, reading: 'text' }, less, [1])
    expect(other.finder.asked).toEqual([])
  })

  test('of 300 pages with writing on two, two are read', async () => {
    const file = newFile()
    const { pages, finder } = made({ level: 'itself', page: (number) => marked(pageOf(`Page ${number} of the report`), [17, 203].includes(number) ? 3 : 0) })
    const read = await pages.read(owner, file, upTo(300))
    expect([finder.asked.toSorted((a, b) => a - b), read.length, read.filter(({ pieces }) => pieces).map(({ page }) => page)]).toEqual([[17, 203], 300, [17, 203]])
  }, 60_000)

  test('so many of a file as the area allows. The others say it, and an agent hears of it', async () => {
    const file = newFile()
    const { pages, finder } = made({ plan: { mostPages: 3, atOnce: 1 } })
    const read = await pages.read(owner, file, upTo(5))
    expect(finder.asked).toEqual([1, 2, 3])
    expect(await statesOf(file.id)).toEqual(['1 read', '2 read', '3 read', '4 failed too_many', '5 failed too_many'])
    expect(textOfPages(read, false).notes).toEqual([
      'The pages 1 to 5 are pictures, and a program has read the text in them: 31 words, all of them sure.',
      'A program has also read what is written by hand on the pages 1 to 3. Words in brackets say what each of them is.',
      'What is written by hand, or stands in a chart, a formula or a stamp on the pages 4, 5, was not read: the file has more such pages than are read of one file. Say so when you need it, and do not guess it.',
    ])
    expect(said(await pages.read(owner, file, [4]))).toEqual(['4 Delivery note 7731 / Total 640.00'])
  })

  test('as many at the same time as somebody has said', async () => {
    const { pages, finder } = made({ finder: new Finder(async (page) => (await Bun.sleep(30), answered([hand(3, `Note ${page}`)]))), plan: { atOnce: 3 } })
    await pages.read(owner, newFile(), upTo(8))
    expect(finder.mostAtOnce).toBe(3)
  })
})

describe('what was found', () => {
  test('lies there so that nobody reads it who has the database, is seen from no other area, and goes with the personal data of the case', async () => {
    const file = newFile()
    await made().pages.read(owner, file, [1])
    const dump = JSON.stringify(await sql`select encode(content, 'escape') as lies, reader, model, why from page_pieces where file_id = ${file.id}`)
    for (const word of ['Note', 'handwriting', 'certainty']) expect(dump).not.toContain(word)
    expect(await t.store.inArea('sales', (tx) => listPagePieces(tx, file.id))).toEqual([])
    await sql`update runs set state = 'done', ended_at = now() where id = ${owner.runId}`
    await deletePersonalData({ store: t.store, clock: systemClock, keys: KEYS }, 'finance', owner.caseId, { actor: { kind: 'person', id: 'mia' }, reason: 'asked for it' })
    expect(await rowsOf(file.id)).toEqual([])
  })

  test('stands in the record of the run: who has read which page, and what it has cost', async () => {
    const file = newFile()
    await made({ finder: new Finder((page) => (page === 1 ? answered([hand(3, 'Note'), hand(4, 'nobody knows', { certainty: 40 })], '0.004') : { kind: 'failed', why: 'not_allowed', message: 'No.' })) }).pages.read(owner, file, [1, 2])
    expect((await events()).toSorted((a, b) => (a as { page: number }).page - (b as { page: number }).page)).toEqual([
      { by: 'system', type: 'file.page_read', v: 1, file: file.id, page: 1, reader: 'main', model: 'eu-model sees-2', pieces: 2, unsure: 1, why: null, costUsd: '0.004' },
      { by: 'system', type: 'file.page_read', v: 1, file: file.id, page: 2, reader: 'main', model: 'eu-model sees-2', pieces: 0, unsure: 0, why: 'not_allowed', costUsd: '0' },
    ])
    expect(await verifyRecord({ store: t.store }, owner)).toMatchObject({ events: 2, problem: null })
  })
})

describe('two programs', () => {
  test('that need the same file at the same time share its pages, and both get all of them', async () => {
    const file = newFile()
    const slow = () => new Finder(async (page) => (await Bun.sleep(30), answered([hand(3, `Note ${page}`)], '0.01')))
    const both = [made({ finder: slow() }), made({ finder: slow() })]
    const [one, two] = await Promise.all(both.map(({ pages }) => pages.read(owner, file, upTo(12))))
    expect(two).toEqual(one!)
    expect(both.flatMap(({ finder }) => finder.asked).toSorted((a, b) => a - b)).toEqual(upTo(12))
    expect((await events()).length).toBe(12)
  })

  test('one stood still for longer than its time: the other one reads the page, and what the first one says later changes nothing', async () => {
    const file = newFile()
    const [going, goesOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const money = { ofPage: '0.05', aDay: '5', aFile: '1' }
    const first = made({
      leaseMs: 3_600_000, plan: { money },
      finder: new Finder(async () => {
        going.resolve()
        await goesOn.promise
        return answered([hand(3, 'from the first one')], '0.02')
      }),
    }).pages.read(owner, file, [1])
    await going.promise
    await sql`update page_pieces set busy_until = now() - interval '1 second' where file_id = ${file.id}`
    const lines = ['1 Delivery note 7731 / Total 640.00 / [written by hand] from the second one']
    expect(said(await made({ plan: { money }, finder: new Finder(() => answered([hand(3, 'from the second one')], '0.03')) }).pages.read(owner, file, [1]))).toEqual(lines)
    goesOn.resolve()
    expect(said(await first)).toEqual(lines)
    // nobody has heard the end of the first one when it was taken over, so it counts with its highest price
    expect((await rowsOf(file.id))[0]).toMatchObject({ tries: 2, cost: '0.08', held: '0', version: 2 })
    expect([await spent(), (await events()).length]).toEqual([[{ usd: '0.08', pages: 2 }], 1])
  })

  test('a page that takes longer than its time stays with the program that reads it', async () => {
    const file = newFile()
    const slow = made({ leaseMs: 300, finder: new Finder(async () => (await Bun.sleep(900), answered([hand(3, 'slowly')]))) })
    const other = made({ leaseMs: 300 })
    const first = slow.pages.read(owner, file, [1])
    while (slow.finder.asked.length === 0) await Bun.sleep(5)
    expect(said(await other.pages.read(owner, file, [1]))).toEqual(['1 Delivery note 7731 / Total 640.00 / [written by hand] slowly'])
    await first
    expect(other.finder.asked).toEqual([])
  })
})

describe('money', () => {
  const money = { ofPage: '0.10', aDay: '0.35', aFile: '1' }
  test('is set aside before a page is sent, and what it did cost takes its place', async () => {
    const file = newFile()
    const seen: unknown[] = []
    const { pages } = made({ plan: { money, atOnce: 1 }, finder: new Finder(async () => (seen.push((await spent())[0]!.usd), answered([], '0.03'))) })
    const read = await pages.read(owner, file, [1, 2])
    expect(seen).toEqual(['0.1', '0.13'])
    expect([await spent(), read.map(({ pieces }) => pieces!.costUsd)]).toEqual([[{ usd: '0.06', pages: 2 }], ['0.03', '0.03']])
    expect(await t.store.inArea('finance', async (tx) => pageMoneyOf(tx, today()))).toEqual({ usd: '0.06', pages: 2 })
  })

  test('of the day is spent: nothing is sent, the page says it, and it is read on the next day without counting as a try', async () => {
    const [file, clock] = [newFile(), new Moved()]
    const { pages, pieces, finder } = made({ clock, plan: { money, atOnce: 4 }, finder: new Finder(async (page) => (await Bun.sleep(20), answered([hand(3, `Note ${page}`)], '0.10'))) })
    const read = await pages.read(owner, file, upTo(5))
    expect([finder.asked.length, (await spent())[0]]).toEqual([3, { usd: '0.3', pages: 3 }])
    const waiting = read.filter(({ pieces: of }) => of!.state === 'waiting')
    expect(waiting.map(({ pieces: of }) => of!.why)).toEqual(['no_money', 'no_money'])
    expect(textOfPages(waiting, false).notes[1]).toContain('was not read: the limit of money for it is reached.')
    expect(await pieces.due('finance')).toEqual([])
    // midnight of the area
    const dueAt = waiting[0]!.pieces!.dueAt!
    expect(dueAt.getTime() - Date.now()).toBeLessThanOrEqual(86_400_000)
    clock.ahead = dueAt.getTime() - Date.now() + 1_000
    expect(await pieces.due('finance')).toEqual([{ fileId: file.id, runId: owner.runId, pages: waiting.map(({ page }) => page) }])
    expect((await pages.read(owner, file, upTo(5))).map(({ pieces: of }) => of!.state)).toEqual(Array(5).fill('read'))
    expect((await rowsOf(file.id)).map(({ tries }) => tries)).toEqual(upTo(5).map((page) => (waiting.some((of) => of.page === page) ? 2 : 1)))
    expect((await spent()).map(({ usd }) => usd).toSorted()).toEqual(['0.2', '0.3'])
  })

  test('of the file is spent: the rest of its pages are not sent, also with many at the same time, and another file goes on', async () => {
    const [file, other] = [newFile(), newFile()]
    const { pages, finder } = made({ plan: { money: { ofPage: '0.10', aDay: '100', aFile: '0.25' }, atOnce: 8 }, finder: new Finder(async () => (await Bun.sleep(20), answered([], '0.10'))) })
    await pages.read(owner, file, upTo(6))
    expect(finder.asked.length).toBe(2)
    expect((await statesOf(file.id)).filter((state) => state.endsWith('failed no_money'))).toHaveLength(4)
    await pages.read(owner, other, [1])
    expect(await statesOf(other.id)).toEqual(['1 read'])
  })

  test('was paid for an answer that nobody could use: it counts', async () => {
    const file = newFile()
    await made({ plan: { money }, finder: new Finder(() => ({ kind: 'failed', why: 'later', message: 'It stopped in the middle.', costUsd: '0.02' })) }).pages.read(owner, file, [1])
    expect([(await rowsOf(file.id))[0], (await spent())[0]]).toMatchObject([{ state: 'waiting', why: 'away', cost: '0.02', held: '0' }, { usd: '0.02', pages: 1 }])
    expect(await events()).toMatchObject([{ type: 'file.page_read', page: 1, why: 'away', costUsd: '0.02' }])
  })
})

describe('when it does not go well', () => {
  test('who reads them is away for page 7 of 20: the others are there, an agent hears of the one, and it comes later', async () => {
    const [file, clock] = [newFile(), new Moved()]
    let isAway = true
    const { pages, pieces, finder } = made({ clock, finder: new Finder((page) => (page === 7 && isAway ? { kind: 'failed', why: 'later', message: 'It does not answer.' } : answered([hand(3, `Note ${page}`)]))) })
    const read = await pages.read(owner, file, upTo(20))
    expect(read.filter(({ pieces: of }) => of!.found === null).map(({ page }) => page)).toEqual([7])
    expect(textOfPages(read, false).notes.at(-1)).toBe('What is written by hand, or stands in a chart, a formula or a stamp on page 7, was not read: who reads it does not answer now, and is asked again later. Say so when you need it, and do not guess it.')
    // the words of the page are there
    expect(said([read[6]!])).toEqual(['7 Delivery note 7731 / Total 640.00'])
    const asked = finder.asked.length
    await pages.read(owner, file, upTo(20))
    expect([finder.asked.length, await pieces.due('finance')]).toEqual([asked, []])
    clock.ahead = 61_000
    expect(await pieces.due('finance')).toEqual([{ fileId: file.id, runId: owner.runId, pages: [7] }])
    // still away: it waits longer each time
    await pages.read(owner, file, [7])
    clock.ahead += 61_000
    expect(await pieces.due('finance')).toEqual([])
    clock.ahead += 5 * 60_000
    isAway = false
    expect(said(await pages.read(owner, file, [7]))).toEqual(['7 Delivery note 7731 / Total 640.00 / [written by hand] Note 7'])
    expect((await rowsOf(file.id))[6]).toMatchObject({ state: 'read', tries: 3 })
  })

  test('nobody asks for ever: after ten times the page says that nobody could read it', async () => {
    const [file, clock] = [newFile(), new Moved()]
    const { pages, finder } = made({ clock, finder: new Finder(() => ({ kind: 'failed', why: 'later', message: 'It does not answer.' })) })
    for (let i = 0; i < 12; i++) {
      await pages.read(owner, file, [1])
      clock.ahead += 6 * 3_600_000 + 1_000
    }
    expect([finder.asked.length, await statesOf(file.id)]).toEqual([10, ['1 failed away']])
  })

  test('whoever ends the step ends the reading, the pages before it stay, and whoever goes on reads the others', async () => {
    const file = newFile()
    const stop = new AbortController()
    const { pages, pieces, finder } = made({ finder: new Finder((page, signal) => (page < 3 ? answered([hand(3, `Note ${page}`)]) : new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error))))) })
    const reading = pages.read(owner, file, upTo(5), stop.signal)
    while (finder.asked.length < 5) await Bun.sleep(5)
    stop.abort(new Error('The run was canceled'))
    await expect(reading).rejects.toThrow('The run was canceled')
    // nobody reads them for a run that has ended
    expect([await statesOf(file.id), await pieces.due('finance')]).toEqual([['1 read', '2 read'], []])
    const next = made()
    expect((await next.pages.read(owner, file, upTo(5))).every(({ pieces: of }) => of?.state === 'read')).toBe(true)
    expect([next.finder.asked.toSorted(), next.asked]).toEqual([[3, 4, 5], []])
  })

  test('somebody stops the area in the middle: the page that was begun is read, no other one is sent or paid, and those are the first ones once it goes on', async () => {
    const file = newFile()
    let isStopped = false
    const note = answered([hand(3, 'Note')], '0.01')
    const { pages, pieces, finder } = made({ plan: { atOnce: 1, mostPages: 4, money: { ofPage: '0.05', aDay: '1', aFile: '1' } }, isStopped: () => isStopped, finder: new Finder(() => { isStopped = true; return note }) })
    const read = await pages.read(owner, file, upTo(5))
    expect([finder.asked, await spent()]).toEqual([[1], [{ usd: '0.01', pages: 1 }]])
    expect(await statesOf(file.id)).toEqual(['1 read', '2 waiting stopped', '3 waiting stopped', '4 waiting stopped', '5 failed too_many'])
    // whoever needs the file meanwhile has the words
    expect(said(read)[1]).toBe('2 Delivery note 7731 / Total 640.00')
    for (let i = 0; i < 3; i++) await pages.read(owner, file, upTo(5))
    expect(finder.asked).toEqual([1])
    isStopped = false
    finder.answer = () => note
    expect(await pieces.due('finance')).toEqual([{ fileId: file.id, runId: owner.runId, pages: [2, 3, 4] }])
    expect((await pages.read(owner, file, upTo(5))).map(({ pieces: of }) => of?.state)).toEqual(['read', 'read', 'read', 'read', 'failed'])
    expect(finder.asked).toEqual([1, 2, 3, 4])
    // however often somebody has come to them while the area stood still, that is no try
    expect((await rowsOf(file.id)).map(({ tries }) => tries)).toEqual([1, 2, 2, 2, 1])
  })

  test('the only run that waits for the pages is paused in the middle: no other one is sent or paid, and each is open as before', async () => {
    const file = newFile()
    let isWanted = true
    const note = answered([hand(3, 'Note')], '0.01')
    const { pages, finder, asked } = made({ plan: { atOnce: 1, money: { ofPage: '0.05', aDay: '1', aFile: '1' } }, finder: new Finder(() => { isWanted = false; return note }) })
    const mayBegin = async (): Promise<boolean> => isWanted
    const read = await pages.read(owner, file, upTo(4), undefined, { mayBegin })
    expect([asked.toSorted(), finder.asked, await spent(), await statesOf(file.id)]).toEqual([[1, 2, 3, 4], [1], [{ usd: '0.01', pages: 1 }], ['1 read']])
    expect(read.map(({ pieces: of }) => of?.state)).toEqual(['read', 'open', 'open', 'open'])
    // not even the words of a page that nobody has begun
    expect((await pages.read(owner, file, upTo(6), undefined, { mayBegin })).map(({ page }) => page)).toEqual([1, 2, 3, 4])
    expect(asked).toHaveLength(4)
    isWanted = true
    finder.answer = () => note
    expect((await pages.read(owner, file, upTo(6), undefined, { mayBegin })).map(({ pieces: of }) => of?.state)).toEqual(Array(6).fill('read'))
    expect([asked.length, finder.asked]).toEqual([6, upTo(6)])
  })

  test('a program was killed in the middle: a minute later the page is read, and what was set aside counts as spent', async () => {
    const file = newFile()
    await made({ level: 'text' }).pages.read(owner, file, [1])
    // as it lies there after `kill -9`
    await sql`insert into page_reading_costs (area_id, day, usd, pages) values ('finance', ${today()}::text::date, 0.05, 1)`
    await sql`insert into page_pieces (area_id, file_id, page, run_id, state, busy_until, reader, held_usd) values ('finance', ${file.id}, 1, ${owner.runId}, 'reading', now() - interval '1 second', 'main', 0.05)`
    const { pages, pieces } = made({ plan: { money: { ofPage: '0.05', aDay: '1', aFile: '1' } }, finder: new Finder(() => answered([hand(3, 'Note')], '0.01')) })
    expect(await pieces.due('finance')).toEqual([{ fileId: file.id, runId: owner.runId, pages: [1] }])
    await pages.read(owner, file, [1])
    expect([(await rowsOf(file.id))[0], (await spent())[0]]).toMatchObject([{ state: 'read', tries: 2, cost: '0.06', held: '0' }, { usd: '0.06', pages: 2 }])
  })

  test('a page that cannot be read is not tried again, and its words stay', async () => {
    for (const why of ['too_much', 'broken', 'not_allowed'] as const) {
      const file = newFile()
      const { pages, finder } = made({ finder: new Finder(() => ({ kind: 'failed', why, message: 'No.' })) })
      const [page] = await pages.read(owner, file, [1])
      await pages.read(owner, file, [1])
      expect([finder.asked, await statesOf(file.id), said([page!])]).toEqual([[1], [`1 failed ${why}`], ['1 Delivery note 7731 / Total 640.00']])
    }
  })
})

describe('a person puts it right', () => {
  const corrections = () => new PieceCorrections({ store: t.store, keys: KEYS, record, clock: systemClock })
  const NOTE = { kind: 'handwriting', text: '2 pieces nissing' } as const
  const RIGHT = { kind: 'handwriting', text: '2 pieces missing' } as const
  async function read(...pieces: Parameters<typeof answered>[0]): Promise<{ fileId: string; page: 1 }> {
    const file = newFile()
    await made({ finder: new Finder(() => answered(pieces)) }).pages.read(owner, file, [1])
    return { fileId: file.id, page: 1 }
  }
  const now = async (fileId: string) => (await made().pages.kept(owner, fileId)).get(1)!

  test('and it is so for everybody after it, certain, with what was read before, and the record says who', async () => {
    const place = await read(hand(3, NOTE.text, { certainty: 55 }), at(5, { kind: 'tick', isOn: true, text: 'Checked' }))
    expect(said([await now(place.fileId)])).toEqual(['1 Delivery note 7731 / Total 640.00 / [written by hand] 2 pieces nissing [not sure] / [x] Checked'])
    const done = await corrections().correct(owner, { ...place, piece: 1, was: NOTE, since: null, now: RIGHT, by: 'mia' })
    const page = await now(place.fileId)
    expect(done).toEqual({ kind: 'done', page: { ...page, certainty: expect.closeTo(page.certainty, 1) as unknown as number } })
    expect([said([page]), page.unsure]).toEqual([['1 Delivery note 7731 / Total 640.00 / [written by hand] 2 pieces missing / [x] Checked'], 0])
    expect(page.pieces!.found!.pieces[0]).toMatchObject({ certainty: 100, corrected: { was: NOTE, by: 'mia', isGone: false }, place: { y: 120 } })
    expect((await events()).at(-1)).toEqual({ by: 'mia', type: 'file.piece_corrected', v: 1, file: place.fileId, page: 1, piece: 1, kind: 'handwriting', was: NOTE, now: RIGHT })
    expect(JSON.stringify(await sql`select private, details from run_events where run_id = ${owner.runId}`)).not.toContain('missing')
    expect(await verifyRecord({ store: t.store }, owner)).toMatchObject({ problem: null })
    // the same once more changes nothing
    expect(await corrections().correct(owner, { ...place, piece: 1, was: NOTE, since: null, now: RIGHT, by: 'tom' })).toMatchObject({ kind: 'done' })
    expect((await events()).filter(({ type }) => type === 'file.piece_corrected')).toHaveLength(1)
  })

  test('and it stays when the page is read again, by whoever and however often, also that nothing stands there', async () => {
    const place = await read(hand(3, NOTE.text), hand(6, 'only a stain'))
    await corrections().correct(owner, { ...place, piece: 1, was: NOTE, since: null, now: RIGHT, by: 'mia' })
    await corrections().correct(owner, { ...place, piece: 2, was: { kind: 'handwriting', text: 'only a stain' }, since: null, now: null, by: 'mia' })
    const text = ['1 Delivery note 7731 / Total 640.00 / [written by hand] 2 pieces missing']
    expect(said([await now(place.fileId)])).toEqual(text)
    const again = made({ finder: new Finder(() => ({ kind: 'read', costUsd: null, found: { width: 2000, height: 2800, angle: 0, pieces: [{ kind: 'handwriting', text: '2 pieces kissing', certainty: 99, place: { x: 610, y: 238, w: 1180, h: 80 } }, { kind: 'handwriting', text: 'a stain', certainty: 90, place: { x: 600, y: 480, w: 1200, h: 76 } }, { kind: 'stamp', text: 'NEW', day: null, certainty: 90, place: { x: 600, y: 2000, w: 400, h: 200 } }] } })) })
    for (let i = 0; i < 2; i++) {
      expect(await again.asks.page(owner, { ...place, by: 'mia' })).toEqual({ kind: 'done', pages: 1 })
      await again.pages.read(owner, { ...newFile(), id: place.fileId }, [1])
    }
    expect(said([await now(place.fileId)])).toEqual([`${text[0]} / [stamp] NEW`])
  })

  test('two at the same moment: for one thing the second one is told, and two things do not get into each other\'s way', async () => {
    const place = await read(hand(3, NOTE.text), hand(4, 'Meler'), hand(5, 'Hall 4'))
    const one = corrections()
    const both = await Promise.all([one.correct(owner, { ...place, piece: 1, was: NOTE, since: null, now: RIGHT, by: 'mia' }), one.correct(owner, { ...place, piece: 1, was: NOTE, since: null, now: { ...NOTE, text: '3 pieces missing' }, by: 'tom' })])
    expect(both.map(({ kind }) => kind).toSorted()).toEqual(['changed', 'done'])
    const told = both.find(({ kind }) => kind === 'changed') as { is: unknown; by: string }
    expect([{ is: RIGHT, by: 'mia' }, { is: { ...NOTE, text: '3 pieces missing' }, by: 'tom' }]).toContainEqual({ is: told.is as never, by: told.by })
    const others = await Promise.all([one.correct(owner, { ...place, piece: 2, was: { kind: 'handwriting', text: 'Meler' }, since: null, now: { kind: 'handwriting', text: 'Meier' }, by: 'mia' }), one.correct(owner, { ...place, piece: 3, was: { kind: 'handwriting', text: 'Hall 4' }, since: null, now: { kind: 'print', text: 'Hall 4' }, by: 'tom' })])
    expect(others.map(({ kind }) => kind)).toEqual(['done', 'done'])
    expect(said([await now(place.fileId)])[0]).toEndWith('[written by hand] Meier / Hall 4')
  })

  test('there is no such thing, or it is one of another case, or somebody makes another kind of it', async () => {
    const place = await read(hand(3, NOTE.text))
    const change = { ...place, piece: 1, was: NOTE, since: null, now: RIGHT, by: 'mia' }
    expect(await corrections().correct(owner, { ...change, piece: 2 })).toEqual({ kind: 'unknown' })
    expect(await corrections().correct(await newOwner(t.store), change)).toEqual({ kind: 'unknown' })
    expect(await corrections().correct({ ...(await newOwner(t.store, 'sales')) }, change)).toEqual({ kind: 'unknown' })
    await expect(corrections().correct(owner, { ...change, now: { kind: 'signature', isThere: true } })).rejects.toThrow('stays of its kind')
  })

  test('a word of the first reading, and the numbers of the page are those of both', async () => {
    const file = newFile()
    await made({ page: () => marked(pageOf('Total 64O.00? of the order'), 1) }).pages.read(owner, file, [1])
    expect(await now(file.id)).toMatchObject({ words: 7, unsure: 1 })
    const answer = await new WordCorrections({ store: t.store, keys: KEYS, record, clock: systemClock }).correct(owner, { fileId: file.id, page: 1, word: 2, was: '64O.00', since: null, now: '640.00', by: 'mia' })
    expect(answer).toMatchObject({ kind: 'done', page: { words: 7, unsure: 0, pieces: { state: 'read' } } })
    expect(await now(file.id)).toMatchObject({ words: 7, unsure: 0 })
  })
})

describe('a person asks', () => {
  /** A file that is in the store, with what the field of the package says for it. */
  async function stored(reading: ReadingLevel | null = null): Promise<string> {
    const id = `file-${crypto.randomUUID()}`
    const at = new Date()
    await t.store.inArea('finance', async (tx) => {
      await addFile(tx, { id, name: 'note.pdf', type: 'application/pdf', size: 1, digest: null, givenBy: { kind: 'person', id: 'mia' }, addedAt: at, dataKey: { ciphertext: new Uint8Array(8), keyId: 'k' }, until: new Date(Date.now() + 60_000) }, { files: 1000, bytes: 1e9 })
      await addFilePart(tx, { id, from: 0, part: { name: '1', size: 1 }, until: new Date(Date.now() + 60_000) })
      await endLook(tx, id, { state: 'ready', digest: 'a'.repeat(64), type: 'application/pdf', hasPassword: false, lookedBy: null, at })
      expect(await giveFilesToRun(tx, [{ id, field: 'note', ...(reading && { reading }) }], owner)).toBe(true)
    }, 'test')
    return id
  }
  const bytes = (id: string) => ({ ...newFile(), id })
  const readingOf = async (id: string) => ((await sql`select reading from files where id = ${id}`) as Array<{ reading: ReadingLevel | null }>)[0]!.reading
  const asksOf = async () => (await events()).filter(({ type }) => type === 'file.reading_asked')

  test('for everything in a file of which only the words were read, then for the words alone, and what was found comes back with the next one', async () => {
    const id = await stored()
    const { pages, asks, finder, pieces } = made({ level: 'text', page: (number) => (number === 3 ? 'blank' : marked(pageOf('Delivery note 7731'), 0)) })
    await pages.read(owner, bytes(id), [1, 2, 3])
    expect(finder.asked).toEqual([])
    const words = said([...(await pages.kept(owner, id)).values()])

    expect(await asks.level(owner, { fileId: id, was: null, level: 'everything', by: 'mia' })).toEqual({ kind: 'done', pages: 2 })
    expect([await readingOf(id), await statesOf(id)]).toEqual(['everything', ['1 waiting', '2 waiting']])
    expect(await pieces.due('finance')).toEqual([{ fileId: id, runId: owner.runId, pages: [1, 2] }])
    const more = { ...owner, reading: 'everything' as const }
    expect([...(await pages.kept(more, id)).values()].map((page) => page.pieces?.state)).toEqual(['open', 'open', undefined])
    const whole = ['1 Delivery note 7731 / [written by hand] Note 1', '2 Delivery note 7731 / [written by hand] Note 2', '3 blank']
    expect(said(await pages.read(more, bytes(id), [1, 2, 3]))).toEqual(whole)
    // a page that was asked for a second time is asked for once
    expect(await asks.level(owner, { fileId: id, was: null, level: 'everything', by: 'tom' })).toEqual({ kind: 'done', pages: 0 })

    expect(await asks.level(more, { fileId: id, was: 'everything', level: 'text', by: 'tom' })).toEqual({ kind: 'done', pages: 0 })
    const less = { ...owner, reading: 'text' as const }
    expect(said([...(await pages.kept(less, id)).values()])).toEqual(words)
    expect(said(await pages.read(less, bytes(id), [1, 2, 3]))).toEqual(words)
    expect(await asks.level(less, { fileId: id, was: 'text', level: 'everything', by: 'mia' })).toEqual({ kind: 'done', pages: 0 })
    expect(said([...(await pages.kept(more, id)).values()])).toEqual(whole)
    expect(finder.asked.toSorted()).toEqual([1, 2])
    expect(await asksOf()).toEqual([['mia', 'everything', 2], ['tom', 'text', 0], ['mia', 'everything', 0]].map(([by, level, count]) => ({ by: by as string, type: 'file.reading_asked', v: 1, file: id, level: level as string, page: null, pages: count as number })))
    expect(await verifyRecord({ store: t.store }, owner)).toMatchObject({ problem: null })
  })

  test('with "By itself" only the pages are read that need it, and those that nobody could read are tried again', async () => {
    const id = await stored('text')
    const clock = new Moved()
    const { pages, asks, finder } = made({ clock, page: (number) => marked(pageOf('Everything here is sure'), number === 2 || number === 4 ? 1 : 0) })
    await pages.read({ ...owner, reading: 'text' }, bytes(id), upTo(4))
    expect(await asks.level(owner, { fileId: id, was: 'text', level: 'itself', by: 'mia' })).toEqual({ kind: 'done', pages: 2 })
    finder.answer = (page) => (page === 2 ? { kind: 'failed', why: 'too_much', message: 'No.' } : { kind: 'failed', why: 'later', message: 'Away.' })
    await pages.read({ ...owner, reading: 'itself' }, bytes(id), upTo(4))
    expect(await statesOf(id)).toEqual(['2 failed too_much', '4 waiting away'])
    expect(await asks.level(owner, { fileId: id, was: 'itself', level: 'everything', by: 'mia' })).toEqual({ kind: 'done', pages: 4 })
    expect(await statesOf(id)).toEqual(['1 waiting', '2 waiting', '3 waiting', '4 waiting'])
  })

  test('for one page alone: that one is read, whatever the file and the area say, and no other one', async () => {
    const id = await stored('text')
    const { pages, asks, finder, pieces } = made({ level: 'text' })
    const less = { ...owner, reading: 'text' as const }
    await pages.read(less, bytes(id), [1, 2])
    expect(await asks.page(less, { fileId: id, page: 2, by: 'mia' })).toEqual({ kind: 'done', pages: 1 })
    expect(await asks.page(less, { fileId: id, page: 2, by: 'tom' })).toEqual({ kind: 'done', pages: 1 })
    expect((await pieces.due('finance')).map(({ pages }) => pages)).toEqual([[2]])
    const lines = ['1 Delivery note 7731 / Total 640.00', '2 Delivery note 7731 / Total 640.00 / [written by hand] Note 2']
    expect(said(await pages.read(less, bytes(id), [1, 2]))).toEqual(lines)
    expect([finder.asked, said([...(await pages.kept(less, id)).values()])]).toEqual([[2], lines])
    expect(await asksOf()).toMatchObject([{ by: 'mia', level: null, page: 2, pages: 1 }])
    // whoever wants only the words of the whole file then, means this page too
    await asks.level(less, { fileId: id, was: 'text', level: 'everything', by: 'mia' })
    await asks.level({ ...owner, reading: 'everything' }, { fileId: id, was: 'everything', level: 'text', by: 'mia' })
    expect(said([...(await pages.kept(less, id)).values()])).toEqual([lines[0]!, '2 Delivery note 7731 / Total 640.00'])
  })

  test('for no more pages of one file than the area allows, and hears it', async () => {
    const id = await stored()
    const { pages, asks } = made({ plan: { mostPages: 2 } })
    await pages.read({ ...owner, reading: 'text' }, bytes(id), upTo(4))
    expect(await asks.level(owner, { fileId: id, was: null, level: 'everything', by: 'mia' })).toEqual({ kind: 'done', pages: 2 })
    expect(await statesOf(id)).toEqual(['1 waiting', '2 waiting', '3 failed too_many', '4 failed too_many'])
    expect(await asks.page(owner, { fileId: id, page: 4, by: 'mia' })).toEqual({ kind: 'too_many', most: 2 })
    expect(await asks.page(owner, { fileId: id, page: 1, by: 'mia' })).toEqual({ kind: 'done', pages: 1 })
  })

  test('at the moment in which the run writes down a page it has read: nobody waits for the other one', async () => {
    const id = await stored('text')
    const { pages, asks } = made({ level: 'text' })
    const less = { ...owner, reading: 'text' as const }
    await pages.read(less, bytes(id), [1, 2])
    const { all } = await sql.begin(async (tx) => {
      // the run first, and then its pages, as whoever reads them does it
      await tx`select 1 from runs where id = ${owner.runId} for no key update`
      const all = asks.level(less, { fileId: id, was: 'text', level: 'everything', by: 'mia' })
      while ((await tx`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(2)
      await tx`select 1 from page_pieces where file_id = ${id} for update`
      return { all }
    })
    expect(await all).toMatchObject({ kind: 'done' })
  })

  test('two at the same moment: the second one is told, and nobody asks where nobody could read, for a page nobody has opened, or in another area', async () => {
    const id = await stored()
    const { pages, asks } = made({ level: 'text' })
    await pages.read(owner, bytes(id), [1])
    const both = await Promise.all([asks.level(owner, { fileId: id, was: null, level: 'everything', by: 'mia' }), asks.level(owner, { fileId: id, was: null, level: 'text', by: 'tom' })])
    expect(both.map(({ kind }) => kind).toSorted()).toEqual(['changed', 'done'])
    expect(await asksOf()).toHaveLength(1)
    const nobody = made({ level: null })
    expect(await nobody.asks.level(owner, { fileId: id, was: await readingOf(id), level: 'itself', by: 'mia' })).toEqual({ kind: 'no_reader' })
    expect(await nobody.asks.page(owner, { fileId: id, page: 1, by: 'mia' })).toEqual({ kind: 'no_reader' })
    expect(await asks.page(owner, { fileId: id, page: 9, by: 'mia' })).toEqual({ kind: 'not_read' })
    const sales = await newOwner(t.store, 'sales')
    expect(await asks.level(sales, { fileId: id, was: null, level: 'everything', by: 'mia' })).toEqual({ kind: 'unknown' })
    expect(await asks.page(sales, { fileId: id, page: 1, by: 'mia' })).toEqual({ kind: 'not_read' })
  })

  test('and the program ends before the page is read: it is still asked for, and its first try is not counted', async () => {
    const id = await stored('text')
    const less = { ...owner, reading: 'text' as const }
    const { pages, asks, finder, pieces } = made()
    await pages.read(less, bytes(id), [1])
    await asks.page(less, { fileId: id, page: 1, by: 'mia' })
    const stop = new AbortController()
    finder.answer = () => { stop.abort(new Error('It stops.')); throw new Error('It stops.') }
    await expect(pages.read(less, bytes(id), [1], stop.signal)).rejects.toThrow('It stops.')
    expect([await statesOf(id), (await rowsOf(id))[0]!.tries, (await pieces.due('finance')).length]).toEqual([['1 waiting away'], 1, 1])
    await sql`delete from page_pieces`
  })
})

test('an answer that nobody could keep, for the database was away, is asked for once more and never twice at the same time', async () => {
  const file = newFile()
  const { pages, finder } = made({ finder: new Finder((): PiecesAnswer => ({ kind: 'read', costUsd: null, found: null as never })) })
  // what comes back is no list of things: the page is let go, and nothing of it is kept
  await expect(pages.read(owner, file, [1])).rejects.toThrow()
  expect(await rowsOf(file.id)).toEqual([])
  finder.answer = () => answered([hand(3, 'Note')])
  expect(said(await pages.read(owner, file, [1]))).toEqual(['1 Delivery note 7731 / Total 640.00 / [written by hand] Note'])
})
