/** A run waits until the pages of a long scan are read (STP-7): it hears of it once, whoever reads them, and a long file holds up no short one. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { systemClock } from '../../clock/index.ts'
import { FileLost } from '../../files/parts.ts'
import { setStopIn } from '../../stops/index.ts'
import { listWaitsFor } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { NoRoomToRead, type OwnerOfFile, type PageAnswer, type PageReader, PageWaits, ReadPages } from '../index.ts'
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
beforeEach(async () => {
  await sql`delete from page_waits`
  owner = await newOwner(t.store)
})

const upTo = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1)
const signal = new AbortController().signal

async function newFile({ runId, caseId }: OwnerOfFile = owner, name = 'plans.pdf'): Promise<string> {
  const id = `file-${crypto.randomUUID()}`
  await sql`insert into files ${sql({ area_id: 'finance', id, state: 'ready', name, type: 'application/pdf', size: 9, received: 9, given_as: 'person', given_by: 'ada', added_at: new Date(), run_id: runId, case_id: caseId })}`
  return id
}

/** One program. `read`: what happens with each page. */
function program(read: (file: number, page: number) => PageAnswer | Promise<PageAnswer> = () => found, { now = () => new Date() } = {}) {
  const [asked, heard, wrong]: [Array<[number, number]>, string[], unknown[]] = [[], [], []]
  const sizes = new Map<string, number>()
  const clock = { ...systemClock, now }
  // the reader knows its file by the number of its bytes
  const reader: PageReader = { read: async (bytes, { page }) => {
    const file = bytes instanceof Uint8Array ? bytes.length : 0
    asked.push([file, page])
    return read(file, page)
  } }
  const pages = new ReadPages({ store: t.store, keys: KEYS, clock, languagesOf: () => ({ codes: ['eng'], folder: null }), reader })
  const state = { opened: async (id: string): Promise<Uint8Array | null> => new Uint8Array(sizes.get(id) ?? 1), signal: async (_name: string): Promise<void> => {} }
  const waits = new PageWaits({
    store: t.store, clock, pages, onError: (_area, _file, error) => void wrong.push(error),
    papers: { of: async () => [{ name: '', inside: null, form: 'pdf', first: 1, count: Infinity, scans: [] }] },
    opened: async (_area, { file }) => state.opened(file.id),
    engine: { signal: async ({ runId, name }) => { await state.signal(name); heard.push(`${runId} ${name}`); return 'taken' } },
  })
  const ask = (fileId: string, count: number, stepKey = 'draft/file-1', by = owner) => waits.ask({ owner: by, runId: by.runId, stepKey, fileId, pages: upTo(count) })
  return { waits, pages, asked, heard, wrong, sizes, state, ask, round: () => waits.round('finance', signal) }
}
const found: PageAnswer = { ok: true, read: { ...pageOf('Sum | 640.00'), isBlank: false } }
const farOf = async ({ runId } = owner) => (await t.store.inArea('finance', (tx) => listWaitsFor(tx, [runId]))).map(({ about, id, name, pages }) => ({ about, id, name, pages }))
const rows = async (): Promise<number> => (await sql`select count(*)::int as count from page_waits`)[0].count

test('a file with few pages is read by its step, and one that is read already too', async () => {
  const [one, file] = [program(), await newFile()]
  expect(await one.ask(file, 4)).toBeNull()
  await one.pages.read(owner, { id: file, form: 'pdf', bytes: new Uint8Array(1) }, upTo(3))
  expect(await one.ask(file, 7)).toBeNull()
  expect(await one.ask(file, 8)).toBeString()
})

test('a long one is read in turns, everybody sees how far it is, and the run hears once that it is done', async () => {
  const [one, file] = [program((_, page) => (page === 9 ? { ok: false, why: 'too_much' } : found)), await newFile()]
  const id = await one.ask(file, 20)
  // the step was done once more, because its program had ended
  expect(await one.ask(file, 20)).toBe(id)
  expect(await farOf()).toEqual([{ about: 'file', id: file, name: 'plans.pdf', pages: { read: 0, of: 20 } }])
  expect([await one.round(), one.heard]).toEqual([true, []])
  expect(await farOf()).toEqual([{ about: 'file', id: file, name: 'plans.pdf', pages: { read: 8, of: 20 } }])
  await one.round()
  expect((await farOf())[0]!.pages).toEqual({ read: 16, of: 20 })
  expect([await one.round(), one.heard]).toEqual([true, [`${owner.runId} pages:${id}`]])
  // a page that nobody could read is done too
  expect([await farOf(), await rows(), await one.round()]).toEqual([[], 0, false])
  expect(one.asked.map(([, page]) => page).toSorted((a, b) => a - b)).toEqual(upTo(20))
  expect(await one.ask(file, 20)).toBeNull()
})

test('two steps that wait for the same file hear of it each when their pages are done, and nobody reads a page twice', async () => {
  const [one, file, other] = [program(), await newFile(), await newOwner(t.store)]
  const [short, long, ofOther] = [await one.ask(file, 6, 'a/file-1'), await one.ask(file, 12, 'b/file-1'), await one.ask(file, 12, 'a/file-1', other)]
  await one.round()
  expect(one.heard).toEqual([`${owner.runId} pages:${short}`])
  await one.round()
  expect(one.heard.slice(1).toSorted()).toEqual([`${owner.runId} pages:${long}`, `${other.runId} pages:${ofOther}`].toSorted())
  expect(one.asked).toHaveLength(12)
})

test('a long file holds up no short one that comes after it', async () => {
  const one = program()
  const files = [await newFile(owner, 'long'), await newFile(owner, 'longer'), await newFile(owner, 'short')]
  for (const [index, file] of files.entries()) one.sizes.set(file, index + 1)
  await one.ask(files[0]!, 60, '1')
  await one.ask(files[1]!, 60, '2')
  const short = await one.ask(files[2]!, 6, '3')
  await one.round()
  expect(one.heard).toEqual([`${owner.runId} pages:${short}`])
  expect([1, 2, 3].map((size) => one.asked.filter(([file]) => file === size).length)).toEqual([8, 8, 6])
})

test('for a run that has ended nothing is read', async () => {
  const [one, file] = [program(), await newFile()]
  await one.ask(file, 20)
  await sql`update runs set state = 'canceled', ended_at = now() where id = ${owner.runId}`
  expect([await one.round(), one.asked, one.heard, await rows()]).toEqual([false, [], [], 0])
})

const stop = async (covers: 'run' | 'workflow' | 'area', id: string | null): Promise<() => Promise<void>> => {
  const set = await t.store.inArea('finance', (tx) => setStopIn(tx, systemClock, { covers, id, form: 'pause', reason: 'Wait for the new plans.' }, { kind: 'person', id: 'ada' }))
  if (set.kind !== 'set') throw new Error('It was not set.')
  return async () => void (await sql`update stops set ended_at = now(), ended_by = 'ada', end_reason = 'They are there.' where id = ${set.stop.stopId}`)
}

test('while a run is paused no page is begun for it, and what is read stays when it goes on', async () => {
  const file = await newFile()
  let goOn: Promise<() => Promise<void>> | null = null
  // somebody presses Pause while the third page is read, and the one beside it lasts longer
  const one = program(async (_, page) => {
    if (page >= 3) await (goOn ??= stop('run', owner.runId))
    return found
  })
  const id = await one.ask(file, 20)
  await one.round()
  // what was read already comes to its end
  expect(one.asked.length).toBeLessThanOrEqual(4)
  const before = one.asked.length
  expect([await one.round(), one.asked.length, one.heard]).toEqual([false, before, []])
  expect((await farOf())[0]!.pages).toEqual({ read: before, of: 20 })
  await (await goOn!)()
  while (await one.round());
  expect(one.heard).toEqual([`${owner.runId} pages:${id}`])
  expect(one.asked.map(([, page]) => page).toSorted((a, b) => a - b)).toEqual(upTo(20))
})

test('the pages that another run wants too are read all the same, and only that one hears of them', async () => {
  const [one, file, other] = [program(), await newFile(), await newOwner(t.store)]
  const ofPaused = await one.ask(file, 20)
  const ofOther = await one.ask(file, 6, 'draft/file-1', other)
  const goOn = await stop('run', owner.runId)
  while (await one.round());
  expect([one.asked.map(([, page]) => page).toSorted((a, b) => a - b), one.heard]).toEqual([upTo(6), [`${other.runId} pages:${ofOther}`]])
  await goOn()
  while (await one.round());
  expect([one.asked.length, one.heard.slice(1)]).toEqual([20, [`${owner.runId} pages:${ofPaused}`]])
})

test('a stop of the workflow holds the pages of its runs, and however many wait there, a run beside them has its turn', async () => {
  const [one, file, other] = [program(), await newFile(), await newOwner(t.store)]
  await sql`update runs set workflow = 'other' where id = ${other.runId}`
  const [{ workflow }] = await sql`select workflow from runs where id = ${owner.runId}`
  for (let step = 0; step < 205; step++) await one.ask(file, 9, `step-${step}`)
  const ofOther = await one.ask(file, 6, 'draft/file-1', other)
  const goOn = await stop('workflow', workflow)
  while (await one.round());
  expect([one.asked.length, one.heard]).toEqual([6, [`${other.runId} pages:${ofOther}`]])
  await goOn()
  while (await one.round());
  expect([one.asked.length, one.heard.length, await rows()]).toEqual([9, 206, 0])
})

test('a file that is gone, or whose bytes are lost, keeps nobody waiting', async () => {
  const one = program((file) => { if (file === 2) throw new FileLost(); return found })
  const [deleted, noBytes, broken] = [await newFile(), await newFile(), await newFile()]
  one.sizes.set(broken, 2)
  one.state.opened = async (id) => (id === noBytes ? null : new Uint8Array(id === broken ? 2 : 1))
  const ids = [await one.ask(deleted, 9, '1'), await one.ask(noBytes, 9, '2'), await one.ask(broken, 9, '3')]
  await sql`delete from files where id = ${deleted}`
  await one.round()
  expect(one.heard.toSorted()).toEqual(ids.map((id) => `${owner.runId} pages:${id}`).toSorted())
  expect([one.wrong, await rows()]).toEqual([[], 0])
})

test('a machine without memory for it now goes on later, with the pages that are missing', async () => {
  let isFull = true
  const [one, file] = [program((_, page) => { if (isFull && page > 2) return { ok: false, why: 'no_room' }; return found }), await newFile()]
  await one.ask(file, 6)
  // the first two are done, and the round says that nothing more can be done at once
  await one.round()
  expect(await one.round()).toBe(false)
  expect([one.wrong.every((error) => error instanceof NoRoomToRead), one.heard]).toEqual([true, []])
  isFull = false
  await one.round()
  expect(one.heard).toHaveLength(1)
  expect(one.asked.filter(([, page]) => page <= 2)).toHaveLength(2)
})

test('a program that ended while it told a run is made up for by the next one, a minute later', async () => {
  let now = Date.now()
  const [ended, next, file] = [program(undefined, { now: () => new Date(now) }), program(undefined, { now: () => new Date(now) }), await newFile()]
  ended.state.signal = () => Promise.reject(new Error('The program has ended.'))
  const id = await ended.ask(file, 6)
  await ended.round()
  expect([ended.heard, await next.round(), next.heard]).toEqual([[], false, []])
  now += 61_000
  await next.round()
  expect([next.heard, await rows()]).toEqual([[`${owner.runId} pages:${id}`], 0])
})

test('two programs read the pages of one file together, each page once, and the run hears it once', async () => {
  const slowly = async (): Promise<PageAnswer> => (await Bun.sleep(5), found)
  const [one, two, file] = [program(slowly), program(slowly), await newFile()]
  const id = await one.ask(file, 40)
  const all = async ({ round }: typeof one): Promise<void> => { while (await round()); }
  await Promise.all([all(one), all(two)])
  expect([...one.heard, ...two.heard]).toEqual([`${owner.runId} pages:${id}`])
  expect([...one.asked, ...two.asked].map(([, page]) => page).toSorted((a, b) => a - b)).toEqual(upTo(40))
  expect(Math.min(one.asked.length, two.asked.length)).toBeGreaterThan(0)
})

test('where files were switched off meanwhile, the runs look themselves what there is', async () => {
  const [one, file] = [program(), await newFile()]
  const id = await one.ask(file, 9)
  await one.waits.letGo('finance')
  expect([one.heard, one.asked, await rows()]).toEqual([[`${owner.runId} pages:${id}`], [], 0])
})

test('whoever reads looks at once when somebody asks', async () => {
  const [one, file] = [program(), await newFile()]
  const rung: string[] = []
  one.waits.onAsk((area) => void rung.push(area))
  await one.ask(file, 3)
  await one.ask(file, 9)
  expect(rung).toEqual(['finance'])
})
