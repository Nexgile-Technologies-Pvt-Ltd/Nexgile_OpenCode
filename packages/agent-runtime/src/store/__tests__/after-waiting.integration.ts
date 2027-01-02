/**
 * Whoever waits for a row decides by what is there after the wait. A statement that waits sees the row itself as it is then, and every other table as it was before the wait: so whoever decides by
 * another table holds the row by a statement of its own first.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import * as store from '../index.ts'
import { addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let owner: SQL
const at = new Date('2026-12-05T09:00:00Z')
const inMinutes = (minutes: number) => new Date(at.getTime() + minutes * 60_000)
const SHELF = '01950000-0000-7000-8000-000000000001'
const SOURCE = '01950000-0000-7000-8000-000000000002'
const DOCUMENT = '01950000-0000-7000-8000-000000000004'
const ANN = { kind: 'person', id: 'ann' } as const
const BASE: store.BaseRow = {
  id: 'rules', title: 'Rules', about: '', owner: 'builder', editors: [], searchers: [], agents: ['*'], writers: [], labels: [], examples: [], reading: null, needsApproval: false, forTests: false, keepDays: 365,
  told: null, messageId: null, startsAfter: 0, shelf: SHELF, latest: 1, inUse: 1, madeBy: ANN, madeAt: at, changedAt: at, settings: null,
}
beforeAll(async () => {
  t = await createTestStore({ connections: 4 })
  owner = new SQL(t.ownerUrl, { max: 2 })
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const inFinance = <T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)

/** `second` comes when `first` has done its work and not ended yet. It goes on when it waits for `first`, or has come to its end without that. */
async function atOnce<F, S>(first: (tx: store.AreaTx) => Promise<F>, second: (tx: store.AreaTx) => Promise<S>): Promise<[F, S]> {
  const [done, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const one = inFinance(async (tx) => {
    const answer = await first(tx)
    done.resolve()
    await goOn.promise
    return { answer }
  })
  await Promise.race([done.promise, one])
  let isOver = false
  const other = inFinance(async (tx) => ({ answer: await second(tx) })).finally(() => (isOver = true))
  for (let look = 0; !isOver; look++) {
    const [{ waits }] = (await owner`select count(*)::int as waits from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ waits: number }]
    if (waits > 0) break
    if (look > 500) throw new Error('It neither waits nor ends')
    await Bun.sleep(10)
  }
  goOn.resolve()
  return [(await one).answer, (await other).answer]
}

const memoryOf = (subject: string): store.MemoryOwner => ({ package: 'refunds', agent: 'refund-agent', field: 'customer', subjects: [subject], tryCase: null })
/** A memory in which nothing stands, as it is when everything in it was deleted. */
async function emptyMemory(subject: string): Promise<string> {
  return (await inFinance((tx) => store.holdMemory(tx, memoryOf(subject), `memory-of-${subject}`)))!.id
}
const remember = (id: string) => (tx: store.AreaTx) => store.addMemoryEntry(tx, id, { text: 'Has a dog.', by: { person: 'ann', reason: null }, at, until: inMinutes(1000) }, null)
const textsOf = async (id: string) => (await inFinance((tx) => store.listMemoryEntries(tx, id, at))).map(({ text }) => text)

test('something new is remembered while the nightly cleaning takes memories away in which nothing stands', async () => {
  const [id, other] = [await emptyMemory('c-1'), await emptyMemory('c-2')]
  await atOnce(remember(id), (tx) => store.deleteOldMemory(tx, at))
  expect([await textsOf(id), await inFinance((tx) => store.getMemory(tx, other))]).toEqual([['Has a dog.'], null])
})

test('something new is remembered while the last entry of somebody goes because they have asked for it', async () => {
  const id = await emptyMemory('c-3')
  await atOnce(remember(id), (tx) => store.dropEmptyMemory(tx, id))
  expect(await textsOf(id)).toEqual(['Has a dog.'])
  const empty = await emptyMemory('c-4')
  await inFinance((tx) => store.dropEmptyMemory(tx, empty))
  expect(await inFinance((tx) => store.getMemory(tx, empty))).toBeNull()
})

/** Two cases of the same day, and the first one alone is in the group. */
async function groupOfOne(name: string) {
  const runs = [await addTestRun(t.store, 'finance'), await addTestRun(t.store, 'finance')] as const
  const cases = [crypto.randomUUID(), crypto.randomUUID()] as const
  for (const nth of [0, 1] as const) await owner`insert into wrong_cases (area_id, id, package, kind, run_id, at) values ('finance', ${cases[nth]}, 'refunds', 'mark', ${runs[nth]}, ${at})`
  const put = (tx: store.AreaTx, id: string) => store.putInGroups(tx, 'refunds', [{ name, cause: 'rule', kind: null, cases: [id] }], at)
  await inFinance((tx) => put(tx, cases[0]))
  const groupOf = async (id: string) => ((await owner`select g.name from wrong_cases w left join wrong_groups g on g.id = w.group_id where w.id = ${id}`) as Array<{ name: string | null }>)[0]?.name
  return { runs, cases, put, groupOf }
}

test('a case is put into a group at the moment in which the record of the only case in it is deleted', async () => {
  const { runs, cases, put, groupOf } = await groupOfOne('Forgets the day')
  await atOnce((tx) => put(tx, cases[1]), (tx) => store.deleteWrongCases(tx, [runs[0]]))
  expect(await Promise.all(cases.map(groupOf))).toEqual([undefined, 'Forgets the day'] as never)
})

test('the same while the record of the case that is put into it is deleted, too: none waits for the other', async () => {
  const { runs, cases, put } = await groupOfOne('Forgets the year')
  // as `putInGroups` holds the group first, and then the case
  const [held, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const puts = inFinance(async (tx) => {
    await store.putInGroups(tx, 'refunds', [{ name: 'Forgets the year', cause: 'rule', kind: null, cases: [] }], at)
    held.resolve()
    await goOn.promise
    await put(tx, cases[1])
  })
  await held.promise
  const deletes = inFinance((tx) => store.deleteWrongCases(tx, runs))
  await Promise.race([deletes, Bun.sleep(300)])
  goOn.resolve()
  expect(await Promise.allSettled([puts, deletes])).toMatchObject([{ status: 'fulfilled' }, { status: 'fulfilled' }])
})

test('a system stops to send notices at the moment in which a look at the source has found nothing new', async () => {
  const watch = await inFinance(async (tx) => {
    await store.takeShelf(tx, 'base', 'rules', { id: SHELF, at })
    await store.addBase(tx, BASE, at)
    await store.addSource(tx, { id: SOURCE, base: 'rules', kind: 'sharepoint', title: 'Guides', settings: { connection: 'documents', place: 'here' }, repeats: '0 2 * * *', timeZone: 'UTC', nextAt: inMinutes(600), madeBy: ANN }, at)
    await store.addMissingNews(tx, at)
    const id = await store.watchOf(tx, { system: 'sharepoint', connection: 'documents', place: 'here' }, at)
    await store.setWatchOfSource(tx, SOURCE, { watch: id, why: null, again: null }, at)
    await store.setWatchState(tx, id, { state: 'arrive' }, at)
    return id
  })
  const nextLook = async () => ((await owner`select look_at as at from knowledge_source_news where source_id = ${SOURCE}`) as [{ at: Date | null }])[0].at
  const nothingNew = (tx: store.AreaTx) => store.endNewsLook(tx, SOURCE, { claimed: 0, isDone: true, next: 'usual' }, at)
  await inFinance(nothingNew)
  // where notices arrive nobody asks by themselves
  expect(await nextLook()).toBeNull()
  await atOnce((tx) => store.setWatchState(tx, watch, { state: 'none', why: 'refused' }, at), nothingNew)
  expect(await nextLook()).toEqual(inMinutes(5))
})

test('a source chooses a watch at the moment in which it is taken away because nobody wanted it any more', async () => {
  const place = { system: 'sharepoint', connection: 'documents', place: 'there' }
  const watch = await inFinance((tx) => store.watchOf(tx, place, at))
  const choose = async (tx: store.AreaTx) => store.setWatchOfSource(tx, SOURCE, { watch: await store.watchOf(tx, place, at), why: null, again: null }, at)
  expect((await atOnce(choose, (tx) => store.dropWatch(tx, watch)))[1]).toBe(false)
  expect(((await owner`select watch_id::text as id from knowledge_source_news where source_id = ${SOURCE}`) as [{ id: string | null }])[0].id).toBe(watch)
  await inFinance((tx) => store.setWatchOfSource(tx, SOURCE, { watch: null, why: 'off', again: null }, at))
  expect(await inFinance((tx) => store.dropWatch(tx, watch))).toBe(true)
})

test('somebody says who may read a document at the moment in which an index outside is found to be whole', async () => {
  const INDEX = { id: '01950000-0000-7000-8000-000000000003', base: 'rules', shelf: SHELF, connection: 'vectors', place: 'p', whose: 'A store', name: 'nexgile-finance', model: 'm', size: 384, texts: false }
  const write = (tx: store.AreaTx) => store.documentsToWrite(tx, INDEX, 10).then((documents) => store.documentsAreWritten(tx, INDEX.id, documents).then(() => documents.length))
  await inFinance(async (tx) => {
    await store.addSearchDocument(tx, SHELF, { id: DOCUMENT, name: 'guide', title: 'Guide', digest: 'd', about: { address: null, file: null }, parts: [{ place: '', text: 'Send it back.', length: 13, words: ['back'] }], fromEdition: 1 }, at)
    await store.addOwnIndex(tx, INDEX, { holder: 'me', at, until: inMinutes(5) })
    await store.setOwnIndexState(tx, INDEX.id, 'ready', at)
  })
  await owner`update knowledge_bases set latest = 1`
  const wholeTo = async () => ((await owner`select whole_to as whole from outside_indexes`) as [{ whole: number }])[0].whole
  const isWhole = (tx: store.AreaTx) => store.ownIndexIsWhole(tx, INDEX)
  for (const readers of [['role:builder'], ['role:operator']]) {
    expect(await inFinance(write)).toBe(1)
    // once while it is whole, and once while it is not
    if (readers[0] === 'role:builder') expect(await inFinance(isWhole)).toBe(1)
    const [, found] = await atOnce((tx) => store.setReaders(tx, SHELF, 'guide', readers), isWhole)
    expect([readers, found, await wholeTo()]).toEqual([readers, null, 0])
  }
})
