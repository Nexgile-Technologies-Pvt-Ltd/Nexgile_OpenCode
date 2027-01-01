/** Documents that an older version of the program has read: how many there are, and one press that has them read again beside the ones that answer (part of #1979). */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { digestOf, putDocument } from '../../search/index.ts'
import { addBase, type AreaTx, deleteDocuments, getBase, holdReread, keepBase, planRereads, READING, rereadDone, type SearchSettings, takeReread } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { type Asker, BaseRefused } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, BRITTA, EDDIE, NILS, OLGA, ROBOT, RULES, SVEN } from './world.ts'

let w: BasesWorld
let count = 0
let base = ''
const model = madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null })
beforeAll(async () => {
  w = await basesWorld({ models: madeUpModels(model) })
})
afterAll(() => w.drop())
beforeEach(() => {
  base = `again-${++count}`
  model.calls.length = 0
  w.lines.length = 0
})

const signal = new AbortController().signal
const make = (more: Partial<typeof RULES> = {}) => w.bases.make(AREA, ADA, { id: base, ...RULES, ...more })
async function settle(): Promise<void> {
  await w.read()
  await w.indexer.round(AREA, signal)
  await w.read()
}
async function bring(documents: Record<string, string>): Promise<void> {
  await w.bases.change(AREA, EDDIE, base, { put: Object.entries(documents).map(([key, text]) => ({ key, text })) })
  await settle()
  model.calls.length = 0
}
/** As an older version of the program has left it: with this text in its first part, where that one made another one of the file. */
async function readBefore(name: string, text?: string): Promise<void> {
  const [{ id }] = (await w.sql`
    update search_documents d set reading = 1 from knowledge_bases b where b.area_id = d.area_id and b.shelf_id = d.shelf_id and b.id = ${base} and d.name = ${name} and upper_inf(d.editions) returning d.id::text as id`) as [{ id: string }]
  if (text === undefined) return
  await w.sql`update search_parts set text = ${text} where document_id = ${id}::uuid and number = 1`
  const parts = (await w.sql`select place, text from search_parts where document_id = ${id}::uuid order by number`) as Array<{ place: string; text: string }>
  await w.sql`update search_documents set digest = ${digestOf({ parts })} where id = ${id}::uuid`
}
const get = (by: Asker = EDDIE) => w.searching.get(AREA, by, base)
const again = (by: Asker = EDDIE) => w.searching.readAgain(AREA, by, base)
const set = (changed: Partial<SearchSettings>, by: Asker = EDDIE) => w.searching.set(AREA, by, base, changed)
const textOf = async (name: string, version?: number) => (await w.bases.document(AREA, EDDIE, base, name, version)).texts?.map(({ text }) => text)
const refused = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (one: unknown) => one)
  if (!(err instanceof BaseRefused)) throw err ?? new Error('It was not refused.')
  return err.code
}
const versions = async () => (await w.bases.versions(AREA, EDDIE, base)).toReversed().map(({ number, what, documents, added, changed, removed, answersFrom }) => ({ number, what, documents, added, changed, removed, answers: answersFrom !== null }))
const events = async () => (await w.record()).filter(({ details }) => details.base === base)
const rows = async () => ((await w.sql`select d.name, d.reading, d.editions::text as editions from search_documents d join knowledge_bases b on b.area_id = d.area_id and b.shelf_id = d.shelf_id where b.id = ${base} order by d.name, d.id`) as Array<{ name: string; reading: number; editions: string }>).map(({ name, reading, editions }) => `${name} ${reading === READING ? 'now' : 'before'} ${editions}`)

const PRICES = { prices: 'The price of a night is 90 EUR.', refund: 'A guest gets a refund within 14 days.', office: 'The office opens at eight.' }

test('says how many there are and does nothing by itself. One press reads only those, and only what comes out in another way is new', async () => {
  await make()
  await bring(PRICES)
  expect((await get()).readBefore).toBe(0)
  // nothing to do, so nothing is noted either
  const before = await events()
  expect(await again()).toMatchObject({ rebuild: null, readBefore: 0 })
  expect(await events()).toEqual(before)

  await readBefore('prices', 'The price of a night is')
  await readBefore('refund')
  expect(await get()).toMatchObject({ rebuild: null, readBefore: 2 })
  await settle()
  expect(await textOf('prices')).toEqual(['The price of a night is'])
  expect(await get()).toMatchObject({ rebuild: null, readBefore: 2 })

  const { settings } = await get()
  expect(await again()).toMatchObject({ settings, rebuild: { what: 'read_again', settings, madeBy: { kind: 'person', id: 'eddie' }, documents: 2, read: 0, waiting: 0 }, readBefore: 2 })
  expect((await events()).at(-1)).toEqual({ type: 'base.search_changed', by: 'eddie', details: { base, before: {}, after: {}, index: 'begun', readAgain: 2 } })
  // a second press, and one of somebody else, change nothing
  const noted = await events()
  expect((await again(OLGA)).rebuild).toMatchObject({ madeBy: { id: 'eddie' } })
  expect(await events()).toEqual(noted)

  await w.read()
  // read, and without its vector yet: whoever searches by meaning must not lose it for a moment
  expect((await get()).rebuild).toMatchObject({ documents: 2, read: 2, waiting: 1 })
  expect(await textOf('prices')).toEqual(['The price of a night is'])
  await w.indexer.round(AREA, signal)
  await w.read()
  expect(await get()).toMatchObject({ settings, rebuild: null, readBefore: 0 })
  expect(await textOf('prices')).toEqual([PRICES.prices])
  expect(await textOf('prices', 1)).toEqual(['The price of a night is'])
  expect(await rows()).toEqual(['office now {[1,)}', 'prices before {[1,2)}', 'prices now {[2,)}', 'refund now {[1,)}'])
  expect((await versions()).at(-1)).toEqual({ number: 2, what: 'read_again', documents: 3, added: 0, changed: 1, removed: 0, answers: true })
  expect((await w.bases.versions(AREA, EDDIE, base))[0]!.named).toEqual([{ name: 'prices', title: 'prices', what: 'changed' }])
  expect((await events()).at(-1)).toMatchObject({ type: 'base.version', by: 'eddie', details: { version: 2, what: 'read_again', changed: 1, answers: true } })
  // a model that is paid by use has got the text of the one, and nothing else
  expect(model.calls.flat()).toEqual([expect.objectContaining({ text: PRICES.prices }) as never])
  expect((await w.sql`select 1 from knowledge_rereads where base_id = ${base}`).length).toBe(0)
})

test('when every file gives what it gave before, there is no new version, and no vector is made', async () => {
  await make()
  await bring(PRICES)
  for (const name of Object.keys(PRICES)) await readBefore(name)
  await again()
  await w.read()
  expect(await get()).toMatchObject({ rebuild: null, readBefore: 0 })
  expect(await versions()).toHaveLength(1)
  expect(await rows()).toEqual(['office now {[1,)}', 'prices now {[1,)}', 'refund now {[1,)}'])
  await w.indexer.round(AREA, signal)
  expect(model.calls).toEqual([])
  expect(w.lines.filter(([event]) => event === 'base_read_again')).toEqual([['base_read_again', { area: AREA, base, documents: 3, changed: 0 }]])
})

test('the same text under another note is another document, and its vectors are those of before', async () => {
  await make()
  await bring(PRICES)
  await readBefore('office')
  await w.sql`update search_documents d set about = jsonb_set(d.about, '{notes}', '["Two pictures were not read."]') from knowledge_bases b where b.shelf_id = d.shelf_id and b.id = ${base} and d.name = 'office'`
  await again()
  await settle()
  expect((await versions()).at(-1)).toMatchObject({ what: 'read_again', changed: 1 })
  expect((await w.bases.document(AREA, EDDIE, base, 'office')).about.notes).toEqual([])
  expect(model.calls).toEqual([])
  expect(await w.searching.search(AREA, EDDIE, base, { question: 'opens', by: 'meaning' })).toMatchObject({ waiting: 0, without: null })
})

test('is for those who change the base, and only they hear the number', async () => {
  await make()
  await bring(PRICES)
  await readBefore('prices')
  for (const by of [SVEN, BRITTA]) {
    expect((await get(by)).readBefore).toBeNull()
    expect(await refused(again(by))).toBe('not_allowed')
  }
  expect(await refused(again(NILS))).toBe('not_there')
  expect(await refused(w.searching.readAgain('sales', ADA, base))).toBe('not_there')
  expect((await get()).rebuild).toBeNull()
  // a program with a key may do it too
  expect((await again(ROBOT)).rebuild).toMatchObject({ what: 'read_again', madeBy: { kind: 'access_key', id: 'key-1' }, documents: 1 })
})

test('settings that are changed meanwhile hold at once, and the reading goes on', async () => {
  await make()
  await bring(PRICES)
  await readBefore('prices', 'The price of a night is')
  await again()
  expect(await set({ limit: 7 })).toMatchObject({ settings: { limit: 7 }, rebuild: { what: 'read_again', settings: { limit: 7 }, documents: 1, read: 0 } })
  expect((await versions()).at(-1)).toMatchObject({ number: 2, what: 'settings', answers: true })
  await settle()
  expect(await get()).toMatchObject({ settings: { limit: 7 }, rebuild: null, readBefore: 0 })
  expect((await versions()).at(-1)).toMatchObject({ number: 3, what: 'read_again', changed: 1 })
  expect(await textOf('prices')).toEqual([PRICES.prices])
})

test('another length takes its place, because it reads all documents again. Then a press changes nothing', async () => {
  await make()
  await bring(PRICES)
  await readBefore('prices', 'The price of a night is')
  await again()
  await w.read()
  expect(await set({ length: 400 })).toMatchObject({ rebuild: { what: 'settings', settings: { length: 400 }, documents: 3, read: 0 } })
  expect((await again()).rebuild).toMatchObject({ what: 'settings', settings: { length: 400 } })
  await settle()
  expect(await get()).toMatchObject({ settings: { length: 400 }, rebuild: null, readBefore: 0 })
  expect((await versions()).at(-1)).toMatchObject({ number: 2, what: 'settings' })
  expect(await textOf('prices')).toEqual([PRICES.prices])
  expect((await w.sql`select 1 from search_documents d join knowledge_bases b on b.shelf_id = d.shelf_id where b.id = ${base} and isempty(d.editions)`).length).toBe(0)
})

test('can be given up: what was read again goes, and what came out the same has not to be read any more', async () => {
  await make()
  await bring(PRICES)
  await readBefore('prices', 'The price of a night is')
  await readBefore('refund')
  await again()
  await w.read()
  expect(await w.searching.stopRebuild(AREA, OLGA, base)).toMatchObject({ rebuild: null, readBefore: 1 })
  expect((await events()).at(-1)).toEqual({ type: 'base.search_changed', by: 'olga', details: { base, before: {}, after: {}, index: 'stopped', readAgain: 2 } })
  await settle()
  expect(await versions()).toHaveLength(1)
  expect(await rows()).toEqual(['office now {[1,)}', 'prices before {[1,)}', 'refund now {[1,)}'])
  expect(await textOf('prices')).toEqual(['The price of a night is'])
})

test('given up, cut in another way or taken out in the very moment in which a document is written: one comes after the other, and nothing is left over', async () => {
  const later = new Date('2999-01-01')
  /** One program writes what it has read, and `other` begins between its two halves. */
  const meanwhile = async (other: (of: string) => Promise<unknown>) => {
    const { store } = w.t
    const one = (await store.inArea(AREA, (tx) => takeReread(tx, 'this program', new Date(), later)))!
    const isHeld = Promise.withResolvers<void>()
    const written = store.inArea(AREA, async (tx) => {
      // as the keeper does it: the base first
      expect(await keepBase(tx, base)).toBe(true)
      expect(await holdReread(tx, one.of, 'this program', later)).toBe(true)
      isHeld.resolve()
      while ((await w.sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(2)
      const [{ shelf }] = (await w.sql`select shelf_id::text as shelf from knowledge_bases where id = ${base}`) as [{ shelf: string }]
      const id = await putDocument(tx, shelf, { name: one.name, title: one.title, about: one.about, parts: [{ place: '', text: `Read again ${count}.` }] }, new Date(), { fromEdition: null, fields: {}, cut: '1600/0', isLast: true })
      await rereadDone(tx, one.of, id)
    })
    await isHeld.promise
    await Promise.all([other(one.of), written])
  }
  const begin = async () => {
    base = `again-${++count}`
    await make()
    await bring({ prices: `${PRICES.prices} This is number ${count}.` })
    await readBefore('prices')
    await again()
    expect(await w.t.store.inArea(AREA, async (tx) => planRereads(tx, (await getBase(tx, base, { holds: true }))!, { settings: null, pages: false }, new Date(), 9))).toBe(1)
  }
  await begin()
  await meanwhile(() => w.searching.stopRebuild(AREA, EDDIE, base))
  expect(await rows()).toEqual(['prices before {[1,)}'])

  await begin()
  await meanwhile(() => set({ length: 400, shared: 0 }))
  expect(await rows()).toEqual(['prices before {[1,)}'])
  await settle()
  expect(await rows()).toEqual(['prices before {[1,2)}', 'prices now {[2,)}'])

  await begin()
  await meanwhile((of) => w.t.store.inArea(AREA, async (tx: AreaTx) => (await getBase(tx, base, { holds: true }), deleteDocuments(tx, [of]))))
  // not even what was read again of it
  expect(await rows()).toEqual([])
  expect(await w.sql`select 1 from knowledge_rereads`).toHaveLength(0)
})

test('documents that come, change and go meanwhile are in it', async () => {
  await make()
  await bring({ ...PRICES, goes: 'A rule that goes.' })
  for (const name of ['prices', 'refund', 'goes']) await readBefore(name, 'As it was.')
  await again()
  await w.read()
  await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'refund', text: 'A guest gets a refund within 30 days.' }, { key: 'comes', text: 'A new rule.' }], remove: ['goes'] })
  await settle()
  await settle()
  expect(await get()).toMatchObject({ rebuild: null, readBefore: 0 })
  expect((await versions()).slice(1)).toEqual([
    { number: 2, what: 'change', documents: 4, added: 1, changed: 1, removed: 1, answers: true },
    { number: 3, what: 'read_again', documents: 4, added: 0, changed: 1, removed: 0, answers: true },
  ])
  expect(await textOf('prices')).toEqual([PRICES.prices])
  expect(await textOf('refund')).toEqual(['A guest gets a refund within 30 days.'])
  expect((await w.sql`select 1 from search_documents d join knowledge_bases b on b.shelf_id = d.shelf_id where b.id = ${base} and isempty(d.editions)`).length).toBe(0)
})

test('a document whose file is gone keeps its parts and says so, and nobody is asked for it again', async () => {
  await make()
  await bring(PRICES)
  await readBefore('prices', 'The price of a night is')
  await w.sql`update files set state = 'gone' where id in (select d.about->>'file' from search_documents d join knowledge_bases b on b.shelf_id = d.shelf_id where b.id = ${base} and d.name = 'prices')`
  await again()
  await settle()
  expect(await get()).toMatchObject({ rebuild: null, readBefore: 0 })
  const { texts, about } = await w.bases.document(AREA, EDDIE, base, 'prices')
  expect(texts?.map(({ text }) => text)).toEqual(['The price of a night is'])
  expect(about.notes).toEqual(['It could not be read again, so its parts are as an older version of the program has made them.'])
})

test('what was recognised in pictures does not go when the area recognises none any more', async () => {
  await make()
  await bring(PRICES)
  await readBefore('office', 'From a picture: closed on Monday.')
  await w.sql`update search_documents d set about = d.about || ${JSON.stringify({ recognised: { pages: 1, on: [1], words: 5, unsure: 0, certainty: 95 } })}::text::jsonb from knowledge_bases b where b.shelf_id = d.shelf_id and b.id = ${base} and d.name = 'office'`
  await again()
  await settle()
  const { texts, about } = await w.bases.document(AREA, EDDIE, base, 'office')
  expect(texts?.map(({ text }) => text)).toEqual(['From a picture: closed on Monday.'])
  expect(about.recognised).toMatchObject({ pages: 1, words: 5 })
})

test('where the owner approves, what an editor has read again waits for them. What the owner has read again answers at once', async () => {
  await make({ needsApproval: true })
  await bring(PRICES)
  await w.bases.approve(AREA, OLGA, base, 1, { note: null })
  await readBefore('prices', 'The price of a night is')
  await again()
  await settle()
  expect((await versions()).at(-1)).toMatchObject({ number: 2, what: 'read_again', answers: false })
  const found = async () => (await w.searching.search(AREA, SVEN, base, { question: 'price of a night' })).parts[0]?.text
  expect(await found()).toBe('The price of a night is')
  await w.bases.approve(AREA, OLGA, base, 2, { note: null })
  expect(await found()).toBe(PRICES.prices)

  await readBefore('refund', 'A guest gets')
  await again(OLGA)
  await settle()
  expect((await versions()).at(-1)).toMatchObject({ number: 3, what: 'read_again', answers: true })
})

test('a base from before there were settings stays one', async () => {
  await w.t.store.inArea(AREA, (tx) => addBase(tx, { ...RULES, id: base, madeBy: { kind: 'person', id: 'ada' }, settings: null }, w.clock.now()))
  await bring(PRICES)
  await readBefore('prices', 'The price of a night is')
  expect(await again()).toMatchObject({ isEarlier: true, rebuild: { what: 'read_again', settings: { length: 1_600, shared: 0 } } })
  await settle()
  expect(await get()).toMatchObject({ isEarlier: true, rebuild: null, readBefore: 0 })
  expect((await w.bases.versions(AREA, EDDIE, base))[0]).toMatchObject({ number: 2, what: 'read_again', settings: null })
  expect(await textOf('prices')).toEqual([PRICES.prices])
})

test('back to the version of before: it has the documents of the older reading, and says so', async () => {
  await make()
  await bring(PRICES)
  await readBefore('prices', 'The price of a night is')
  await again()
  await settle()
  await w.bases.back(AREA, EDDIE, base, 1)
  expect(await get()).toMatchObject({ readBefore: 1 })
  expect(await textOf('prices')).toEqual(['The price of a night is'])
})

test('a file that is brought once more and gives the same text is one that was read now', async () => {
  await make()
  await bring(PRICES)
  for (const name of Object.keys(PRICES)) await readBefore(name)
  await bring({ prices: PRICES.prices })
  expect(await get()).toMatchObject({ readBefore: 2 })
  expect(await versions()).toHaveLength(1)
})
