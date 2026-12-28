/** Each page is recognised once and kept with its case, also with two programs, with a program that stood still, and when nothing goes well. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { systemClock } from '../../clock/index.ts'
import { findCases } from '../../record/find.ts'
import { deletePersonalData, exportCase } from '../../record/index.ts'
import { personText } from '../../record/person-text.ts'
import { listReadPages } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { linesOf, NoRoomToRead, type OwnerOfFile, type PageAnswer, type PageOfFile, type PageReader, ReadPages } from '../index.ts'
import { KEYS, newOwner, pageOf } from './support.ts'

let t: TestStore
let sql: SQL
let owner: OwnerOfFile
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  sql = new SQL(t.ownerUrl, { max: 2 })
}, 30_000)
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => void (owner = await newOwner(t.store)))

/** Answers as somebody wants, and counts. */
class Reader implements PageReader {
  readonly asked: number[] = []
  mostAtOnce = 0
  private now = 0
  constructor(private readonly answer: (page: number, signal: AbortSignal) => Promise<PageAnswer> | PageAnswer = (page) => found(`Page ${page} of a secret letter`)) {}
  async read(...[, { page }, signal]: Parameters<PageReader['read']>): Promise<PageAnswer> {
    this.asked.push(page)
    this.mostAtOnce = Math.max(this.mostAtOnce, ++this.now)
    try {
      return await this.answer(page, signal!)
    } finally {
      this.now--
    }
  }
}
const found = (...lines: string[]): PageAnswer => ({ ok: true, read: { ...pageOf(...lines), isBlank: false } })
const service = (reader: PageReader, change: { leaseMs?: number; clock?: typeof systemClock } = {}) => new ReadPages({ store: t.store, keys: KEYS, clock: systemClock, languagesOf: () => ({ codes: ['eng'], folder: null }), reader, ...change })
const FILE = { id: 'file-1', form: 'pdf' as const, bytes: new Uint8Array(1) }
let count = 0
const newFile = () => ({ ...FILE, id: `file-${++count}-of-test` })
const said = (pages: readonly PageOfFile[]) => pages.map(({ page, state, content }) => `${page} ${content ? linesOf(content).join('/') : state}`)
const rowsOf = async (id: string) => (await sql`select page, state, busy_until, why, words, unsure, certainty::float8 as certainty, tries, run_id from read_pages where file_id = ${id} order by page`) as Array<Record<string, unknown>>

describe('a page', () => {
  test('is recognised once, and whoever asks again gets what was kept', async () => {
    const file = newFile()
    const reader = new Reader(async (page) => (await Bun.sleep(20), page === 2 ? { ok: true, read: { ...pageOf(), lines: [], isBlank: true } } : page === 3 ? { ok: false, why: 'too_much' } : found('Sum 640.00?')))
    const first = await service(reader).read(owner, file, [4, 1, 2, 3])
    expect(said(first)).toEqual(['4 Sum 640.00 [not sure: 640.00]', '1 Sum 640.00 [not sure: 640.00]', '2 blank', '3 failed'])
    expect(await service(new Reader(() => { throw new Error('nobody reads it again') })).read(owner, file, [1, 2, 3])).toEqual([first[1]!, first[2]!, first[3]!])
    expect([reader.asked.toSorted(), reader.mostAtOnce]).toEqual([[1, 2, 3, 4], 2])
    expect((await rowsOf(file.id)).map(({ page, state, busy_until, why, words, unsure, certainty, run_id }) => [page, state, busy_until, why, words, unsure, certainty, run_id])).toEqual([[1, 'read', null, null, 2, 1, 90, owner.runId], [2, 'blank', null, null, 0, 0, 0, owner.runId], [3, 'failed', null, 'too_much', 0, 0, 0, owner.runId], [4, 'read', null, null, 2, 1, 90, owner.runId]])
  })

  test('lies there so that nobody reads it who has the database, and it opens at no other place', async () => {
    const [file, other] = [newFile(), newFile()]
    await service(new Reader()).read(owner, file, [1, 2])
    const dump = JSON.stringify(await sql`select encode(content, 'escape') as content, r.* from read_pages r where file_id = ${file.id}`)
    for (const word of ['secret', 'letter', 'text']) expect(dump).not.toContain(word)
    await sql`insert into read_pages (area_id, file_id, page, run_id, state, words, content, read_at) select area_id, ${other.id}, page, run_id, state, words, content, read_at from read_pages where file_id = ${file.id} and page = 1`
    await expect(service(new Reader()).kept(owner, other.id)).rejects.toThrow('belong to another place')
  })

  test('is not seen from another area, whatever number somebody names', async () => {
    const file = newFile()
    await service(new Reader()).read(owner, file, [1])
    expect(await t.store.inArea('sales', (tx) => listReadPages(tx, file.id))).toEqual([])
    expect(await t.store.inArea('finance', (tx) => listReadPages(tx, file.id))).toHaveLength(1)
  })
})

describe('two programs', () => {
  test('that need the same file at the same time share its pages, and both get all of them', async () => {
    const file = newFile()
    const readers = [new Reader(async (page) => (await Bun.sleep(30), found(`Page ${page}`))), new Reader(async (page) => (await Bun.sleep(30), found(`Page ${page}`)))]
    const pages = [1, 2, 3, 4, 5, 6, 7, 8]
    const [one, two] = await Promise.all(readers.map((reader) => service(reader).read(owner, file, pages)))
    expect(said(one!)).toEqual(pages.map((page) => `${page} Page ${page}`))
    expect(two).toEqual(one!)
    expect(readers.flatMap(({ asked }) => asked).toSorted()).toEqual(pages)
    expect(readers.every(({ asked }) => asked.length > 0)).toBe(true)
  })

  test('one stood still for longer than its time: the other one reads the page, and what the first one says later changes nothing', async () => {
    const file = newFile()
    const [going, goesOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const first = service(new Reader(async () => {
      going.resolve()
      await goesOn.promise
      return found('from the first one')
    }), { leaseMs: 3_600_000 }).read(owner, file, [1])
    await going.promise
    await sql`update read_pages set busy_until = now() - interval '1 second' where file_id = ${file.id}`
    expect(said(await service(new Reader(() => found('from the second one'))).read(owner, file, [1]))).toEqual(['1 from the second one'])
    goesOn.resolve()
    expect(said(await first)).toEqual(['1 from the second one'])
    expect((await rowsOf(file.id))[0]).toMatchObject({ tries: 2 })
  })

  test('a page that takes longer than its time stays with the program that reads it', async () => {
    const file = newFile()
    const slow = new Reader(async () => (await Bun.sleep(900), found('slowly')))
    const other = new Reader()
    const first = service(slow, { leaseMs: 300 }).read(owner, file, [1])
    await Bun.sleep(100)
    expect(said(await service(other, { leaseMs: 300 }).read(owner, file, [1]))).toEqual(['1 slowly'])
    await first
    expect(other.asked).toEqual([])
  })

  test('when somebody else has taken the page, the reading of the first one ends at once', async () => {
    const file = newFile()
    let ended = false
    const first = service(new Reader((_page, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => ((ended = true), reject(signal.reason as Error))))), { leaseMs: 200 }).read(owner, file, [1])
    while ((await rowsOf(file.id)).length === 0) await Bun.sleep(5)
    await sql`update read_pages set state = 'blank', busy_until = null, read_at = now() where file_id = ${file.id}`
    expect(said(await first)).toEqual(['1 blank'])
    expect(ended).toBe(true)
  })
})

describe('when it does not go well', () => {
  test('whoever ends the step ends the reading, the page is free at once, and the pages before it stay', async () => {
    const file = newFile()
    const stop = new AbortController()
    const reader = new Reader((page, signal) => (page < 3 ? found(`Page ${page}`) : new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)))))
    const reading = service(reader).read(owner, file, [1, 2, 3, 4, 5], stop.signal)
    while (reader.asked.length < 4) await Bun.sleep(5)
    stop.abort(new Error('The run was canceled'))
    await expect(reading).rejects.toThrow('The run was canceled')
    expect((await rowsOf(file.id)).map(({ page, state }) => [page, state])).toEqual([[1, 'read'], [2, 'read']])
    const next = new Reader()
    await service(next).read(owner, file, [1, 2, 3, 4, 5])
    expect(next.asked.toSorted()).toEqual([3, 4, 5])
    await expect(service(new Reader()).read(owner, newFile(), [1], AbortSignal.abort(new Error('before it began')))).rejects.toThrow('before it began')
  })

  test('a machine without memory says nothing about the page: the step tries it again', async () => {
    const file = newFile()
    let isFull = true
    const reader = new Reader((page) => (page === 2 && isFull ? { ok: false, why: 'no_room' } : found(`Page ${page}`)))
    await expect(service(reader).read(owner, file, [1, 2])).rejects.toThrow(NoRoomToRead)
    expect((await rowsOf(file.id)).map(({ page }) => page)).toEqual([1])
    isFull = false
    expect(said(await service(reader).read(owner, file, [1, 2]))).toEqual(['1 Page 1', '2 Page 2'])
  })

  test('a page that ends the whole program again and again gets no sixth try, and the others go on', async () => {
    const file = newFile()
    // as five programs leave it that were ended with it
    await sql`insert into read_pages (area_id, file_id, page, run_id, state, busy_until, tries) values ('finance', ${file.id}, 1, ${owner.runId}, 'reading', now() - interval '1 second', 5)`
    const reader = new Reader()
    expect(said(await service(reader).read(owner, file, [1, 2]))).toEqual(['1 failed', '2 Page 2 of a secret letter'])
    expect(reader.asked).toEqual([2])
  })

  test('a reader that breaks for a reason that nobody knows leaves the page free', async () => {
    const file = newFile()
    await expect(service(new Reader(() => Promise.reject(new Error('unheard of')))).read(owner, file, [1])).rejects.toThrow('unheard of')
    expect(await rowsOf(file.id)).toEqual([])
  })
})

test('the words go with the personal data of the case', async () => {
  const [file, other] = [newFile(), newFile()]
  await service(new Reader()).read(owner, file, [1, 2])
  const stays = await newOwner(t.store)
  await service(new Reader()).read(stays, other, [1])
  await sql`update runs set state = 'done', ended_at = now() where id = ${owner.runId}`
  const by = { actor: { kind: 'person', id: 'person-1' } as const, reason: 'asked for it' }
  expect(await deletePersonalData({ store: t.store, clock: systemClock, keys: KEYS }, 'finance', owner.caseId, by)).toEqual([owner.runId])
  expect([await rowsOf(file.id), (await rowsOf(other.id)).length]).toEqual([[], 1])
  // and nothing new is kept for it
  await expect(service(new Reader()).read(owner, file, [1])).rejects.toThrow('was deleted')
  expect(await rowsOf(file.id)).toEqual([])
})

test('a search for a person finds the name in a scan, and the copy of the case has the text of each page', async () => {
  const [id, options] = [`file-${crypto.randomUUID()}`, { store: t.store, keys: KEYS }]
  await sql`insert into files (area_id, id, state, name, type, size, received, digest, given_as, given_by, added_at, run_id, case_id, field) values ('finance', ${id}, 'ready', 'scan.pdf', 'application/pdf', 1, 1, ${'a'.repeat(64)}, 'person', 'ada', now(), ${owner.runId}, ${owner.caseId}, 'paper')`
  await service(new Reader((page) => found(page === 1 ? 'Dear | Quentin Marlowe?' : 'nothing else'))).read(owner, { ...FILE, id }, [1, 2])
  const cases: Array<{ caseId: string; places: unknown[] }> = []
  await findCases(options, 'finance', [personText('Quentin Marlowe')], { found: ({ caseId, places }) => void cases.push({ caseId, places }), notRead: () => {} })
  expect(cases).toEqual([{ caseId: owner.caseId, places: [{ in: 'row', runId: owner.runId, what: 'scan', name: `${id}, page 1` }] }])
  const lines: Array<Record<string, unknown>> = []
  await exportCase(options, owner, (line) => void lines.push(JSON.parse(line) as Record<string, unknown>))
  expect(lines.filter(({ kind }) => kind === 'file-text')).toEqual([{ kind: 'file-text', file: id, page: 1, text: 'Dear | Quentin Marlowe', corrected: [] }, { kind: 'file-text', file: id, page: 2, text: 'nothing else', corrected: [] }])
})
