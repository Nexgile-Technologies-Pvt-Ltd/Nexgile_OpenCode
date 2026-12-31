/** How a knowledge base is searched (KBS-4): each setting with documents that are made for it, a new index beside the one that answers, and who changes it. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { OutsideIndex, SortingModel, VectorProblemCode } from '../../search/index.ts'
import { EARLIER_SETTINGS, USUAL_SETTINGS, VectorProblem } from '../../search/index.ts'
import { addBase, type SearchSettings } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { type Asker, BaseRefused, BaseSearching, type GivenDocument } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, BRITTA, EDDIE, NILS, OLGA, RULES, SVEN } from './world.ts'

let w: BasesWorld
let count = 0
let base = ''
/** It knows what its numbers mean, so its likeness counts as a score. */
const model = madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null })
const models = madeUpModels(model)
beforeAll(async () => {
  w = await basesWorld({ models })
})
afterAll(() => w.drop())
beforeEach(() => {
  base = `searched-${++count}`
  models.sorter = null
  w.woken.length = 0
  w.drafts.length = 0
})

const signal = new AbortController().signal
const make = (more: Partial<typeof RULES> = {}) => w.bases.make(AREA, ADA, { id: base, ...RULES, ...more })
/** Reads what waits, and makes the vectors. */
async function settle(): Promise<void> {
  await w.read()
  await w.indexer.round(AREA, signal)
  await w.read()
}
async function bring(documents: Record<string, string>, more: Partial<GivenDocument> = {}): Promise<void> {
  await w.bases.change(AREA, EDDIE, base, { put: Object.entries(documents).map(([key, text]) => ({ key, text, ...more })) })
  await settle()
}
const set = (changed: Partial<SearchSettings>, by: Asker = EDDIE, seen?: string) => w.searching.set(AREA, by, base, changed, seen === undefined ? {} : { seen })
const get = (by: Asker = EDDIE) => w.searching.get(AREA, by, base)
const found = (question: string, more: { version?: number; tries?: Partial<SearchSettings>; limit?: number } = {}, by: Asker = EDDIE) => w.searching.search(AREA, by, base, { question, ...more })
const names = async (...asked: Parameters<typeof found>) => (await found(...asked)).parts.map(({ document }) => document.name)
const refused = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (one: unknown) => one)
  if (!(err instanceof BaseRefused)) throw err ?? new Error('It was not refused.')
  return { code: err.code, message: err.message }
}
const versions = async () => (await w.bases.versions(AREA, EDDIE, base)).toReversed().map(({ number, what, documents, answersFrom }) => ({ number, what, documents, answers: answersFrom !== null }))
const events = async () => (await w.record()).filter(({ details }) => details.base === base)
const cuts = async () => ((await w.sql`select d.name, d.cut, d.editions::text as editions from search_documents d join knowledge_bases b on b.area_id = d.area_id and b.shelf_id = d.shelf_id where b.id = ${base} order by d.name, d.id`) as Array<{ name: string; cut: string; editions: string }>).map(({ name, cut, editions }) => `${name} ${cut} ${editions}`)

const REFUND = { refund: '# Refund\n\nA guest gets a refund for a night of the winter season within 14 days.' }

describe('Each setting', () => {
  test('a new base is searched by words and by meaning, and a base from before as it was', async () => {
    await make()
    expect(await get()).toEqual({ version: 0, settings: USUAL_SETTINGS, isEarlier: false, answering: null, rebuild: null, drafts: { day: expect.any(String) as never, usd: '0', drafts: 0 }, models: { meaning: true, sorts: false, drafts: false }, readBefore: 0, seen: expect.any(String) as never })
    await bring(REFUND)
    const { parts, ...rest } = await found('reimbursement')
    expect(parts).toMatchObject([{ document: { name: 'refund', version: '1' }, by: 'meaning', inWords: null, inMeaning: 1 }])
    expect(rest).toMatchObject({ version: 1, more: false, under: [], underCount: 0, alike: [], without: null, sortedBy: null, notSorted: null, draft: null, notDrafted: null })

    await w.t.store.inArea(AREA, (tx) => addBase(tx, { ...RULES, id: `${base}-old`, madeBy: { kind: 'person', id: 'ada' }, settings: null }, w.clock.now()))
    expect(await w.searching.get(AREA, EDDIE, `${base}-old`)).toMatchObject({ settings: EARLIER_SETTINGS, isEarlier: true })
  })

  test('an area without a model for the meaning says so, but not when the store of the index compares it itself', async () => {
    await make()
    const without = (comparesItself: boolean | null) =>
      new BaseSearching({ store: w.t.store, clock: w.clock, search: w.search, modelsOf: () => ({ meaning: null, sorts: false, drafts: false }), ring: () => {}, outside: { of: () => (comparesItself === null ? null : ({ comparesItself } as OutsideIndex)) } }).get(AREA, EDDIE, base)
    expect((await Promise.all([null, false, true].map(without))).map(({ models }) => models)).toEqual([false, false, true].map((meaning) => ({ meaning, sorts: false, drafts: false })))
  })

  test('the way: words find the word, the meaning finds what says the same', async () => {
    await make()
    await bring(REFUND)
    await set({ by: 'words' })
    expect(await names('reimbursement')).toEqual([])
    expect(await names('refund')).toEqual(['refund'])
    await set({ by: 'meaning' })
    expect(await names('reimbursement')).toEqual(['refund'])
    // what a read says itself wins
    expect((await w.searching.search(AREA, EDDIE, base, { question: 'reimbursement', by: 'words' })).parts).toEqual([])
  })

  test('the weight of the meaning says which of two comes first', async () => {
    await make()
    // one has every word of the question and is about much else, the other says it in other words and is about nothing else
    await bring({ exact: 'Reimbursement, vacation, delivery and price in the winter season.', meant: 'Erstattung.' })
    const question = 'winter season reimbursement'
    const order = async (meaning: number) => (await set({ meaning })) && (await names(question))
    expect((await order(0.1))[0]).toBe('exact')
    expect((await order(0))[0]).toBe('exact')
    expect((await order(1))[0]).toBe('meant')
    expect((await order(0.95))[0]).toBe('meant')
  })

  test('so many parts, unless the read says another number', async () => {
    await make()
    await bring(Object.fromEntries(Array.from({ length: 9 }, (_, at) => [`night-${at}`, `A refund for a night in house ${at}.`])))
    expect(await names('refund for a night')).toHaveLength(5)
    await set({ limit: 2 })
    expect(await found('refund for a night')).toMatchObject({ parts: { length: 2 }, more: true })
    expect(await names('refund for a night', { limit: 7 })).toHaveLength(7)
  })

  test('the lowest score: a question about the weather gets nothing, and hears that something lies under it', async () => {
    await make()
    await bring({ ...REFUND, office: 'The office opens at eight in the winter season.' })
    expect(await names('What will the weather be like in the winter season?')).not.toEqual([])
    await set({ least: 0.4 })
    const weather = await found('Does it snow tomorrow, and is there wind in winter?')
    expect(weather.parts).toEqual([])
    expect(weather.underCount).toBeGreaterThan(0)
    expect(weather.under[0]!.score).toBeLessThan(0.4)
    const { parts, under } = await found('refund for a night')
    expect(parts.map(({ document }) => document.name)).toEqual(['refund'])
    expect(parts[0]!.score).toBeGreaterThanOrEqual(0.4)
    expect(under.map(({ document }) => document.name)).toEqual(['office'])
  })

  test('not twice the same: what says something else comes up, and what makes room is named. A rule with another number is something else', async () => {
    await make()
    await bring({
      'refund-a': 'A guest gets a refund for a night when the heating is broken.',
      'refund-b': 'A guest gets a refund for a night when the heating is broken!',
      'refund-c': 'A guest gets a refund for a night when the heating is broken, please.',
      'refund-other': 'No refund for a breakfast.',
    })
    const question = 'refund for a night when the heating is broken'
    // the digest of the parts is another one for each of them, so the three stand beside each other
    expect(await names(question, { limit: 2 })).toHaveLength(2)
    expect(await names(question, { limit: 2 })).not.toContain('refund-other')
    await set({ alike: 'once', limit: 2 })
    const { parts, alike } = await found(question)
    expect(parts.map(({ document }) => document.name)).toEqual([expect.stringMatching(/^refund-[abc]$/) as never, 'refund-other'])
    expect(alike.map(({ document }) => document.name)).toEqual([expect.stringMatching(/^refund-[abc]$/) as never])
  })

  test('a second sort changes the order, and without its model the first one holds and the answer says so', async () => {
    await make()
    await bring({ one: 'A refund for a night, a refund for a week, a refund for a month.', two: 'A refund for a night is paid by the cashier.', three: 'A refund takes a while.' })
    const first = await names('refund for a night')
    const asked: Array<{ question: string; texts: readonly string[] }> = []
    const sorter = (scores: (texts: readonly string[]) => Promise<number[]>): SortingModel => ({ name: 'made-up-sorter', called: ['made-up-sorter'], isHere: true, labels: [], reads: 10, letters: 380, withinMs: 300, scores: async (question, texts) => (asked.push({ question, texts }), scores(texts)) })
    // it turns the order around, and the two orders count the same: the last one comes before the one in the middle
    models.sorter = sorter(async (texts) => texts.map((_, at) => at))
    expect(await found('refund for a night')).toMatchObject({ sortedBy: null, notSorted: null })
    expect(asked).toEqual([])
    await set({ sort: true })
    const again = await found('refund for a night')
    expect(again).toMatchObject({ sortedBy: 'made-up-sorter', notSorted: null })
    expect(asked[0]).toMatchObject({ question: 'refund for a night', texts: { length: 3 } })
    expect(again.parts.map(({ document }) => document.name)).toEqual([first[0]!, first[2]!, first[1]!])

    const away = (code: VectorProblemCode) => sorter(async () => { throw new VectorProblem(code, 'It is not there.') })
    models.sorter = away('away')
    expect(await found('refund for a night')).toMatchObject({ sortedBy: null, notSorted: 'away', parts: first.map((name) => ({ document: { name } })) })
    models.sorter = sorter(() => new Promise(() => {}))
    expect(await found('refund for a night')).toMatchObject({ notSorted: 'late', parts: first.map((name) => ({ document: { name } })) })
    // whoever tries it waits until the model has come into the memory, and it is woken for the first question of an agent
    models.sorter = sorter(async (texts) => (await Bun.sleep(400), texts.map((_, at) => at)))
    expect(await found('refund for a night')).toMatchObject({ notSorted: 'late' })
    expect(await found('refund for a night', { tries: { sort: true } })).toMatchObject({ sortedBy: 'made-up-sorter', notSorted: null })
    expect(w.woken).toEqual([AREA])
    await set({ limit: 7 })
    expect(w.woken).toEqual([AREA, AREA])
    await set({ sort: false })
    expect(w.woken).toHaveLength(2)
    await set({ sort: true })

    models.sorter = null
    expect(await found('refund for a night')).toMatchObject({ notSorted: 'no_model', parts: first.map((name) => ({ document: { name } })) })
  })

  test('only some documents, by what their own heads say, and never one that says nothing about it', async () => {
    await make()
    await bring({
      de: '---\ncountry: DE\nvalid from: 2020-01-01\n---\nA refund for a night takes 14 days.',
      at: '---\ncountry: [AT, CH]\n---\nA refund for a night takes 30 days.',
      none: 'A refund for a night takes a while.',
      later: '---\ncountry: DE\nvalid from: 2999-01-01\n---\nA refund for a night takes an hour.',
    })
    const condition = { field: 'Country', is: 'equals' as const, values: ['de'], today: false, orEmpty: false }
    expect((await names('refund for a night')).sort()).toEqual(['at', 'de', 'later', 'none'])
    await set({ where: [condition] })
    expect((await names('refund for a night')).sort()).toEqual(['de', 'later'])
    await set({ where: [condition, { field: 'valid from', is: 'at_most', values: [], today: true, orEmpty: false }] })
    expect(await names('refund for a night')).toEqual(['de'])
    await set({ where: [{ ...condition, orEmpty: true }] })
    expect((await names('refund for a night')).sort()).toEqual(['de', 'later', 'none'])
    // by words alone, by meaning alone, and for a document with the same text
    for (const by of ['words', 'meaning'] as const) expect((await w.searching.search(AREA, EDDIE, base, { question: 'refund for a night', by })).parts.map(({ document }) => document.name).sort()).toEqual(['de', 'later', 'none'])
  })

  test('a condition opens no document that is only for others, however it is asked', async () => {
    await make()
    await bring({ open: '---\ncountry: DE\n---\nA refund for a night takes 14 days.' })
    await bring({ closed: '---\ncountry: DE\n---\nA refund for a night of the board takes an hour.' }, { readers: ['person:olga'] })
    await set({ where: [{ field: 'country', is: 'equals', values: ['DE'], today: false, orEmpty: false }] })
    for (const by of ['words', 'meaning', 'both'] as const) {
      const asks = (asker: Asker) => w.searching.search(AREA, asker, base, { question: 'refund for a night', by }).then(({ parts }) => parts.map(({ document }) => document.name).sort())
      expect([await asks(SVEN), await asks(OLGA)]).toEqual([['open'], ['closed', 'open']])
    }
  })

  test('two documents with one text: the one that does not fit is not even named', async () => {
    await make()
    await bring({ de: '---\ncountry: DE\n---\nA refund takes 14 days.', fr: '---\ncountry: FR\n---\nA refund takes 14 days.' })
    expect(await found('refund')).toMatchObject({ parts: [{ document: { name: 'de' }, alsoIn: ['fr'] }] })
    await set({ where: [{ field: 'country', is: 'equals', values: ['FR'], today: false, orEmpty: false }] })
    expect(await found('refund')).toMatchObject({ parts: [{ document: { name: 'fr' }, alsoIn: [] }] })
  })

  test('a try changes nothing, and is for those who may change the base', async () => {
    await make()
    await bring(REFUND)
    const before = await get()
    expect(await names('reimbursement', { tries: { by: 'words' } })).toEqual([])
    expect(await names('reimbursement')).toEqual(['refund'])
    expect(await get()).toEqual(before)
    expect((await refused(found('refund', { tries: { limit: 3 } }, SVEN))).code).toBe('not_allowed')
    // the length is in the index
    expect(await refused(found('refund', { tries: { length: 300 } }))).toMatchObject({ code: 'bad_settings', message: expect.stringContaining('read once more') as never })
    expect(await names('refund', { tries: { length: 1_600, shared: 0 } })).toEqual(['refund'])
    // the money is what somebody has allowed for a day, and whoever tries more of it gets no more
    await set({ draft: true, draftUsd: 0.5 })
    for (const draftUsd of [100, 0.2]) await found('refund', { tries: { draftUsd } })
    expect(w.drafts.map(({ mostUsd }) => mostUsd)).toEqual([0.5, 0.2])
  })
})

describe('Settings are a part of a version', () => {
  test('a change is a new version at once, names what is different in the record, and leaves the rest as it is', async () => {
    await make()
    await bring(REFUND)
    expect(await set({ limit: 8, least: 0.2 })).toMatchObject({ settings: { ...USUAL_SETTINGS, limit: 8, least: 0.2 }, isEarlier: false, answering: null, rebuild: null })
    expect(await versions()).toEqual([{ number: 1, what: 'change', documents: 1, answers: true }, { number: 2, what: 'settings', documents: 1, answers: true }])
    expect((await events()).at(-1)).toEqual({ type: 'base.version', by: 'eddie', details: { base, version: 2, what: 'settings', added: 0, changed: 0, removed: 0, documents: 1, change: null, answers: true, settings: { before: { limit: 5, least: 0 }, after: { limit: 8, least: 0.2 } } } })
    // the same once more is nothing new
    expect(await set({ limit: 8 })).toEqual(await get())
    expect(await versions()).toHaveLength(2)
    // the next document keeps them
    await bring({ more: 'A refund for a week.' })
    expect(await get()).toMatchObject({ settings: { limit: 8, least: 0.2 } })
    expect((await w.bases.versions(AREA, EDDIE, base)).map(({ number, settings }) => [number, settings?.limit])).toEqual([[3, 8], [2, 8], [1, 5]])
  })

  test('for an empty base they wait for the first document, and make no version', async () => {
    await make()
    expect(await set({ length: 300, by: 'words' })).toMatchObject({ settings: { length: 300, by: 'words' }, rebuild: null })
    expect(await versions()).toEqual([])
    expect((await events()).at(-1)).toMatchObject({ type: 'base.search_changed', details: { before: { by: 'both', length: 1600 }, after: { by: 'words', length: 300 }, index: 'none' } })
    await bring({ long: 'A refund is paid. '.repeat(40) })
    expect(await cuts()).toEqual(['long 300/0 {[1,)}'])
    expect((await w.bases.document(AREA, EDDIE, base, 'long')).texts?.length).toBeGreaterThan(2)
  })

  test('going back brings the settings back, too', async () => {
    await make()
    await bring(REFUND)
    await set({ by: 'words' })
    expect(await names('reimbursement')).toEqual([])
    expect(await names('reimbursement', { version: 1 })).toEqual(['refund'])
    expect(await w.bases.back(AREA, EDDIE, base, 1)).toMatchObject({ number: 3, what: 'back', backTo: 1, settings: { by: 'both' } })
    expect(await names('reimbursement')).toEqual(['refund'])
    expect((await get()).settings.by).toBe('both')
    // and with the same settings and documents there is nothing to go back to
    expect((await refused(w.bases.back(AREA, EDDIE, base, 1))).code).toBe('no_difference')
  })

  test('where the owner approves, those of an editor wait, those of the owner answer, and the approval of the documents goes on', async () => {
    await make({ needsApproval: true })
    await bring(REFUND)
    await w.bases.approve(AREA, OLGA, base, 1, { until: '2999-12-31', note: 'Read.' })
    await set({ by: 'words' })
    expect(await get()).toMatchObject({ settings: { by: 'words' }, answering: { version: 1, settings: { by: 'both' } } })
    expect(await names('reimbursement')).toEqual(['refund'])
    // not even the owner lets something else in with it by accident
    await set({ limit: 3 }, OLGA)
    expect(await get()).toMatchObject({ settings: { by: 'words', limit: 3 }, answering: { version: 1 } })
    await w.bases.refuse(AREA, OLGA, base, 'Not by words.')
    expect(await get()).toMatchObject({ settings: { by: 'both', limit: 5 }, answering: null })
    expect((await versions()).at(-1)).toEqual({ number: 4, what: 'refused', documents: 1, answers: true })

    await set({ limit: 4 }, OLGA)
    expect(await get()).toMatchObject({ settings: { limit: 4 }, answering: null })
    expect((await w.bases.versions(AREA, OLGA, base))[0]).toMatchObject({ number: 5, what: 'settings', approvedUntil: '2999-12-31', decidedBy: 'olga', note: 'Read.' })
  })

  test('two people at once: the second one hears that somebody was faster, and nothing of theirs is written', async () => {
    await make()
    await bring(REFUND)
    const { seen } = await get()
    // documents that come meanwhile are nothing that they have to look at again
    await bring({ more: 'A refund for a week.' })
    await set({ limit: 8 }, EDDIE, seen)
    expect(await refused(set({ limit: 3, least: 0.3 }, OLGA, seen))).toMatchObject({ code: 'changed', message: expect.stringContaining('Somebody else') as never })
    expect((await get()).settings).toMatchObject({ limit: 8, least: 0 })
    // the same request once more, because its answer got lost, is done already: no new version, and no refusal
    const now = await get()
    expect(await set({ limit: 8 }, EDDIE, seen)).toEqual(now)
    const all = await Promise.allSettled([4, 6, 7].map(async (limit) => set({ limit }, EDDIE, (await get()).seen)))
    expect(all.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
  })

  test('is for those who change the base. Who may see it, sees them', async () => {
    await make()
    for (const by of [SVEN, BRITTA]) {
      expect((await get(by)).settings).toEqual(USUAL_SETTINGS)
      expect((await refused(set({ limit: 3 }, by))).code).toBe('not_allowed')
      expect((await refused(w.searching.stopRebuild(AREA, by, base))).code).toBe('not_allowed')
    }
    expect([(await refused(get(NILS))).code, (await refused(set({ limit: 3 }, NILS))).code, (await refused(found('refund', {}, NILS))).code]).toEqual(['not_there', 'not_there', 'not_there'])
    expect((await refused(w.searching.get('sales', ADA, base))).code).toBe('not_there')
  })
})

const LONG = { long: Array.from({ length: 12 }, (_, at) => `## Rule ${at}\n\nA refund for a night in house ${at} is paid by the cashier of the house. ${'More about it stands in the brochure. '.repeat(4)}`).join('\n\n'), short: 'A refund for a week.' }

describe('Another length of the parts', () => {
  test('reads everything once more. Until that is done, all find what they found before, and the page shows how far it is', async () => {
    await make()
    await bring(LONG)
    const before = await found('refund for a night in house 7')
    const view = await set({ length: 300, shared: 60, limit: 9 })
    expect(view).toMatchObject({ settings: USUAL_SETTINGS, rebuild: { settings: { length: 300, shared: 60, limit: 9 }, madeBy: { kind: 'person', id: 'eddie' }, documents: 2, read: 0, waiting: 0 } })
    expect((await events()).at(-1)).toMatchObject({ type: 'base.search_changed', details: { index: 'begun', after: { length: 300, shared: 60, limit: 9 } } })
    const same = ({ ms: _, ...rest }: Awaited<ReturnType<typeof found>>) => rest
    expect(same(await found('refund for a night in house 7'))).toEqual(same(before))
    await w.read()
    // read, and without vectors yet: whoever searches by meaning must not lose them for a moment
    expect((await get()).rebuild).toMatchObject({ documents: 2, read: 2, waiting: 2 })
    expect(same(await found('refund for a night in house 7'))).toEqual(same(before))
    expect((await w.bases.get(AREA, EDDIE, base)).inUse).toBe(1)
    await w.indexer.round(AREA, signal)
    await w.read()
    expect(await get()).toMatchObject({ settings: { length: 300, shared: 60, limit: 9 }, rebuild: null })
    expect(await cuts()).toEqual(['long 1600/0 {[1,2)}', 'long 300/60 {[2,)}', 'short 1600/0 {[1,2)}', 'short 300/60 {[2,)}'])
    expect((await versions()).at(-1)).toEqual({ number: 2, what: 'settings', documents: 2, answers: true })
    const after = await found('refund for a night in house 7')
    expect(after).toMatchObject({ version: 2, without: null })
    expect(after.parts.some(({ text }) => text.includes('house 7'))).toBe(true)
    expect(Math.max(...after.parts.map(({ text }) => text.length))).toBeLessThanOrEqual(300)
    // what comes now is cut in the new way
    await bring({ next: 'A refund for a month. '.repeat(30) })
    expect((await cuts()).filter((one) => one.startsWith('next'))).toEqual(['next 300/60 {[3,)}'])
    // and the version before is as it was, with its long parts
    expect(same(await found('refund for a night in house 7', { version: 1 }))).toEqual(same(before))
  })

  test('what is known about a document stays, whoever has said it', async () => {
    await make()
    await bring({ rule: '---\ncountry: DE\nlanguage: de\n---\nA refund takes 14 days.' })
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'rule', fields: { country: ['AT'] } }] })
    await settle()
    await set({ length: 300 })
    await settle()
    expect(await cuts()).toContain('rule 300/0 {[3,)}')
    expect((await w.bases.document(AREA, EDDIE, base, 'rule')).about).toMatchObject({ fields: { country: ['AT'], language: ['de'] }, set: { country: ['AT'] } })
    expect((await w.searching.search(AREA, EDDIE, base, { question: 'refund', tries: { where: [{ field: 'country', is: 'equals', values: ['AT'], today: false, orEmpty: false }] } })).parts).toHaveLength(1)
  })

  test('documents that come, change and go meanwhile are in it', async () => {
    await make()
    await bring({ stays: 'A refund for a night.', changes: 'A refund for a week.', goes: 'A refund for a month.' })
    await set({ length: 400 })
    await w.read()
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'changes', text: 'A refund for a year.' }, { key: 'comes', text: 'A refund for a day.' }], remove: ['goes'] })
    await settle()
    await settle()
    expect(await get()).toMatchObject({ settings: { length: 400 }, rebuild: null })
    expect((await cuts()).filter((one) => one.includes('400'))).toEqual(['changes 400/0 {[3,)}', 'comes 400/0 {[3,)}', 'stays 400/0 {[3,)}'])
    expect((await w.bases.document(AREA, EDDIE, base, 'changes')).texts?.[0]?.text).toBe('A refund for a year.')
    // nothing lies about
    expect((await w.sql`select 1 from knowledge_rereads r where r.base_id = ${base}`).length).toBe(0)
    expect((await w.sql`select 1 from search_documents d join knowledge_bases b on b.shelf_id = d.shelf_id where b.id = ${base} and isempty(d.editions)`).length).toBe(0)
  })

  test('can be given up, and changed once more before it is there', async () => {
    await make()
    await bring(LONG)
    await set({ length: 300 })
    await w.read()
    expect(await w.searching.stopRebuild(AREA, EDDIE, base)).toMatchObject({ settings: USUAL_SETTINGS, rebuild: null })
    expect((await events()).at(-1)).toMatchObject({ type: 'base.search_changed', details: { index: 'stopped' } })
    expect(await cuts()).toEqual(['long 1600/0 {[1,)}', 'short 1600/0 {[1,)}'])
    // twice is no trouble
    await w.searching.stopRebuild(AREA, EDDIE, base)

    await set({ length: 300 })
    await w.read()
    // the same cut: what was read stays read
    expect((await set({ limit: 7 })).rebuild).toMatchObject({ settings: { length: 300, limit: 7 }, read: 2 })
    expect((await set({ length: 500 })).rebuild).toMatchObject({ settings: { length: 500, limit: 7 }, read: 0 })
    // back to the length that answers: nothing has to be read, and the rest of the wishes hold at once
    expect(await set({ length: 1_600 })).toMatchObject({ settings: { ...USUAL_SETTINGS, limit: 7 }, rebuild: null })
    expect(await cuts()).toEqual(['long 1600/0 {[1,)}', 'short 1600/0 {[1,)}'])
    await settle()
    expect((await versions()).at(-1)).toEqual({ number: 2, what: 'settings', documents: 2, answers: true })
  })

  test('a document whose file is gone keeps its parts, and says so', async () => {
    await make()
    await bring(LONG)
    await w.sql`update files set state = 'gone' where id in (select d.about->>'file' from search_documents d join knowledge_bases b on b.shelf_id = d.shelf_id where b.id = ${base} and d.name = 'short')`
    await set({ length: 300 })
    await settle()
    expect((await get()).rebuild).toBeNull()
    const { texts, about } = await w.bases.document(AREA, EDDIE, base, 'short')
    expect(texts?.map(({ text }) => text)).toEqual(['A refund for a week.'])
    expect(about.notes).toEqual([expect.stringContaining('could not be read again') as never])
  })

  test('who may read a document, and what is taken out for ever, holds for the new index, too', async () => {
    await make()
    await bring({ secret: 'A refund for Mia Muster.', open: 'A refund for a week.', pay: 'A refund for the boss.' })
    await w.bases.setReaders(AREA, EDDIE, base, 'pay', ['role:finance-head'])
    await set({ length: 300 })
    await w.read()
    await w.bases.setReaders(AREA, EDDIE, base, 'open', ['person:olga'])
    await w.bases.erase(AREA, OLGA, base, 'secret')
    await settle()
    await settle()
    expect(await get()).toMatchObject({ settings: { length: 300 }, rebuild: null })
    expect(await names('refund', {}, SVEN)).toEqual([])
    expect((await names('refund', {}, OLGA)).sort()).toEqual(['open', 'pay'])
    expect((await w.sql`select 1 from search_parts where text like '%Muster%'`).length).toBe(0)
  })

  test('where the owner approves, the index of an editor waits for them once it is there', async () => {
    await make({ needsApproval: true })
    await bring(LONG)
    await w.bases.approve(AREA, OLGA, base, 1, { note: null })
    await set({ length: 300 })
    await settle()
    expect(await get()).toMatchObject({ settings: { length: 300 }, answering: { version: 1, settings: { length: 1600 } }, rebuild: null })
    await w.bases.approve(AREA, OLGA, base, 2, { note: null })
    expect(await get()).toMatchObject({ settings: { length: 300 }, answering: null })
    // the owner's own answers at once
    await set({ length: 500 }, OLGA)
    await settle()
    expect(await get()).toMatchObject({ settings: { length: 500 }, answering: null })
  })

  test('two parts share the end of the one, and a share as long as the part is refused with a sentence', async () => {
    await make()
    const { code, message } = await refused(set({ length: 200, shared: 200 }))
    expect({ code, message }).toEqual({ code: 'bad_settings', message: 'Two parts cannot share 200 letters, because a part has only 200. Take at most half of its length.' })
    expect((await refused(set({ length: 200, shared: 101 }))).message).toBe('Two parts would share 101 of their 200 letters, so most of the text would stand in the index twice. Take at most half of the length.')
    expect((await refused(set({ shared: 1_700 }))).code).toBe('bad_settings')
    await set({ length: 200, shared: 100 })
    await bring({ long: Array.from({ length: 40 }, (_, at) => `Sentence number ${at} is here.`).join(' ') })
    const texts = (await w.bases.document(AREA, EDDIE, base, 'long')).texts!
    expect(texts.length).toBeGreaterThan(5)
    for (let i = 1; i < texts.length; i++) expect(texts[i - 1]!.text).toContain(texts[i]!.text.slice(0, 25))
  })
})

describe('What is known about a document', () => {
  test('comes from its head and from people, and what people say wins', async () => {
    await make()
    await bring({ rule: '---\ntitle: The rule\ncountry: DE\nlanguage: de\n---\nA refund takes 14 days.' })
    expect((await w.bases.document(AREA, EDDIE, base, 'rule')).about).toMatchObject({ fields: { country: ['DE'], language: ['de'] }, set: {} })
    // the same text, about which something else is said now
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'rule', fields: { country: ['AT', 'CH'] } }] })
    await settle()
    const { about, title, inVersion } = await w.bases.document(AREA, EDDIE, base, 'rule')
    expect({ title, inVersion, fields: about.fields, set: about.set }).toEqual({ title: 'The rule', inVersion: 2, fields: { country: ['AT', 'CH'], language: ['de'] }, set: { country: ['AT', 'CH'] } })
    expect((await w.bases.file(AREA, EDDIE, base, 'rule'))?.state).toBe('ready')
    // the next text keeps what was said, and nothing said takes it away
    await bring({ rule: '---\ncountry: DE\n---\nA refund takes 30 days.' })
    expect((await w.bases.document(AREA, EDDIE, base, 'rule')).about.fields).toEqual({ country: ['AT', 'CH'] })
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'rule', fields: {} }] })
    await settle()
    expect((await w.bases.document(AREA, EDDIE, base, 'rule')).about.fields).toEqual({ country: ['DE'] })
    expect((await versions()).length).toBe(4)
    // the same once more is no new version
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'rule', fields: {} }] })
    await settle()
    expect((await versions()).length).toBe(4)
    expect((await w.bases.file(AREA, EDDIE, base, 'rule'))?.state).toBe('ready')
    expect(await names('refund', { version: 1 })).toEqual(['rule'])
  })

  test('without a text and a file, a document has to be there already', async () => {
    await make()
    expect(await refused(w.bases.change(AREA, EDDIE, base, { put: [{ key: 'nothing', fields: { country: ['DE'] } }] }))).toMatchObject({ code: 'bad_file', message: expect.stringContaining('There is no document "nothing"') as never })
  })
})
