/**
 * Newer documents count more in a knowledge base (KNW-9): as a setting of the base that is part of its version, with the day of a document, its file or a field,
 * for whom nobody has to guess it; and nothing of a document that somebody may not see is told by its age.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { changedSettings, EARLIER_SETTINGS } from '../../search/index.ts'
import type { AgeSetting } from '@nexgile/agent-spec/documents'
import { dayOf as dayIn } from '../../ledger/index.ts'
import type { SearchSettings } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { pdfFile } from '../../testing/made-up-documents.ts'
import type { Asker, BaseRefused, GivenDocument } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, DAY, EDDIE, OLGA, RULES, SVEN } from './world.ts'

let w: BasesWorld
let count = 0
let base = ''
const AGE: AgeSetting = { days: 90, floor: 0.3, day: 'changed', field: null }
beforeAll(async () => {
  w = await basesWorld({ models: madeUpModels(madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null })) })
})
afterAll(() => w.drop())
beforeEach(() => void (base = `aged-${++count}`))

const signal = new AbortController().signal
async function settle(): Promise<void> {
  await w.read()
  await w.indexer.round(AREA, signal)
  await w.read()
}
const make = (more: Partial<typeof RULES> = {}) => w.bases.make(AREA, ADA, { id: base, ...RULES, ...more })
async function put(...documents: GivenDocument[]): Promise<void> {
  await w.bases.change(AREA, EDDIE, base, { put: documents })
  await settle()
}
const ago = (days: number): Date => new Date(w.clock.now().getTime() - days * DAY)
/** The day where the area is, as the program counts it. Shortly before midnight in UTC it is another one there. */
const dayOf = (date: Date): string => dayIn(date, 'Europe/Berlin')
const lamp = (key: string, euros: number, more: Partial<GivenDocument> = {}): GivenDocument => ({ key, text: `The price of a lamp is ${euros} euros.`, ...more })
const set = (changed: Partial<SearchSettings>, by: Asker = EDDIE) => w.searching.set(AREA, by, base, changed, {})
const found = (more: { version?: number; tries?: Partial<SearchSettings> } = {}, by: Asker = EDDIE) => w.searching.search(AREA, by, base, { question: 'price of a lamp', ...more })
const told = async (...asked: Parameters<typeof found>) => (await found(...asked)).parts.map(({ document, aged }) => [document.name, aged && aged.day, aged && Number(aged.weight.toFixed(2))])
const names = async (...asked: Parameters<typeof found>) => (await found(...asked)).parts.map(({ document }) => document.name)
const about = async (name: string) =>
  JSON.parse(((await w.sql`select d.about::text as about from search_documents d join knowledge_bases b on b.area_id = d.area_id and b.shelf_id = d.shelf_id where b.id = ${base} and d.name = ${name} and upper_inf(d.editions)`) as Array<{ about: string }>)[0]!.about) as Record<string, unknown>
const events = async () => (await w.record()).filter(({ details }) => details.base === base)

describe('The setting', () => {
  test('is part of the version of the base: each version searches as it did, and it can be taken back', async () => {
    await make()
    await put(lamp('old', 40, { changedOn: ago(800) }), lamp('new', 45, { changedOn: ago(3) }), lamp('none', 42))
    const before = await found()
    expect(before.parts.every(({ aged }) => aged === null)).toBe(true)
    await set({ age: AGE })
    expect(await told()).toEqual([['new', dayOf(ago(3)), 0.98], ['none', null, 0.65], ['old', dayOf(ago(800)), 0.3]])
    expect((await w.searching.get(AREA, EDDIE, base)).settings.age).toEqual(AGE)
    // the version of before still counts nothing for the age
    expect((await found({ version: 1 })).parts).toEqual(before.parts)
    await w.bases.back(AREA, EDDIE, base, 1)
    await settle()
    expect((await w.searching.get(AREA, EDDIE, base)).settings.age).toBeNull()
    expect((await found()).parts.map(({ document, score }) => [document.name, score])).toEqual(before.parts.map(({ document, score }) => [document.name, score]))
    // whoever has changed it stands in the record, with what it was
    expect((await events()).some(({ details }) => JSON.stringify(details).includes('age'))).toBe(true)
  })

  test('can be tried without being kept, and "not at all" is the search of before', async () => {
    await make()
    await put(lamp('old', 40, { changedOn: ago(800) }), lamp('new', 45, { changedOn: ago(3) }))
    const before = await found()
    expect((await told({ tries: { age: AGE } }))[0]).toEqual(['new', dayOf(ago(3)), 0.98])
    expect((await found()).parts).toEqual(before.parts)
    await set({ age: AGE })
    expect((await found({ tries: { age: null } })).parts).toEqual(before.parts)
  })

  test('is held to what it can be, and only whoever changes the base sets it', async () => {
    await make()
    for (const wrong of [{ days: 0 }, { days: 36_501 }, { days: 1.5 }, { floor: 0 }, { floor: 1 }, { day: 'field' }, { day: 'tomorrow' }, { field: 'valid from' }, { day: 'field', field: '' }]) expect([wrong, changedSettings.safeParse({ age: { ...AGE, ...wrong } }).success]).toEqual([wrong, false])
    for (const right of [null, AGE, { ...AGE, days: 36_500, floor: 0.05 }, { ...AGE, day: 'field', field: 'valid from' }]) expect([right, changedSettings.safeParse({ age: right }).success]).toEqual([right, true])
    expect(await set({ age: AGE }, SVEN).then(() => 'set', (err: unknown) => (err as BaseRefused).code)).not.toBe('set')
  })

  test('is null in a base from before there was one', () => expect(EARLIER_SETTINGS.age).toBeNull())
})

describe('The day', () => {
  const bytesOf = (said?: string) => pdfFile([{ lines: ['The price of a lamp is 50 euros.'] }], said === undefined ? {} : { info: said })
  /** Read as in an area with every kind of file, which knows the days that a file says of itself. */
  async function send(key: string, bytes: Uint8Array, more: Partial<GivenDocument> = {}): Promise<void> {
    await w.bases.put(AREA, EDDIE, base, { key, ...more }, { name: `${key}.pdf`, size: bytes.length, bytes: (async function* () { yield bytes })() })
    await w.program({ readsEveryKind: () => true }).round(AREA, signal)
    await settle()
  }
  const days = async (name: string) => (({ changedAt, madeAt }) => [changedAt, madeAt])(await about(name))
  const ofFile = "/CreationDate (D:20210301090000Z) /ModDate (D:20260801090000Z)"

  test('is what somebody says, else what the file says of itself, else none', async () => {
    await make()
    await send('own', bytesOf(ofFile))
    await send('said', bytesOf(ofFile), { changedOn: new Date('2026-10-10T00:00:00Z'), madeOn: new Date('2020-02-02T00:00:00Z') })
    await send('none', bytesOf())
    // the day of the computer that it comes from counts last
    await send('own', bytesOf(ofFile), { fileChangedOn: new Date('2026-12-12T00:00:00Z') })
    await send('copied', bytesOf(`${ofFile} `), { fileChangedOn: new Date('2026-12-12T00:00:00Z') })
    expect([await days('own'), await days('copied'), await days('said'), await days('none')]).toEqual([
      ['2026-08-01T09:00:00.000Z', '2021-03-01T09:00:00.000Z'], ['2026-08-01T09:00:00.000Z', '2021-03-01T09:00:00.000Z'], ['2026-10-10T00:00:00.000Z', '2020-02-02T00:00:00.000Z'], [null, undefined],
    ])
    expect(await w.searching.days(AREA, EDDIE, base)).toMatchObject({ documents: 4, changed: 3, made: 3, fields: [] })
  })

  test('on which it was made stays when its text is written anew, and when only something about it changes', async () => {
    await make()
    await put(lamp('a', 40, { changedOn: ago(100), madeOn: new Date('2020-02-02T00:00:00Z') }))
    await put(lamp('a', 45, { changedOn: ago(1) }))
    expect((await days('a'))[1]).toBe('2020-02-02T00:00:00.000Z')
    await put({ key: 'a', title: 'Prices' })
    expect(await days('a')).toEqual([expect.stringContaining(ago(1).toISOString().slice(0, 10)) as never, '2020-02-02T00:00:00.000Z'])
    // a typing mistake that is put right makes it new for whoever counts the change, and not for whoever counts the making
    await put(lamp('b', 41, { changedOn: ago(30), madeOn: ago(30) }))
    expect((await names({ tries: { age: AGE } }))[0]).toBe('a')
    expect((await names({ tries: { age: { ...AGE, day: 'made' } } }))[0]).toBe('b')
  })

  test('of a file that says nothing is the one on which it was changed where it comes from, and a copy with the same text is nothing new', async () => {
    await make()
    const [old, copied, said, made] = [ago(400), ago(2), ago(9), ago(700)]
    await put(lamp('plain', 40, { fileChangedOn: old }), lamp('said', 41, { changedOn: said, fileChangedOn: old }))
    expect([(await days('plain'))[0], (await days('said'))[0]]).toEqual([old.toISOString(), said.toISOString()])
    const { latest } = await w.bases.get(AREA, EDDIE, base)
    await put(lamp('plain', 40, { fileChangedOn: copied }))
    expect([(await w.bases.get(AREA, EDDIE, base)).latest, (await days('plain'))[0]]).toEqual([latest, old.toISOString()])
    // the day on which it was made is put right with the same text, once
    await put(lamp('plain', 40, { madeOn: made }))
    await put(lamp('plain', 40, { madeOn: made }))
    expect([(await w.bases.get(AREA, EDDIE, base)).latest, (await days('plain'))[1]]).toEqual([latest + 1, made.toISOString()])
  })

  test('of a field counts from that day on, and a version in which no document has it any more says so when it is made', async () => {
    await make()
    const valid = (days: number) => ({ fields: { 'Valid from': [dayOf(ago(days))] } })
    await put(lamp('now', 40, valid(20)), lamp('soon', 45, valid(-30)), lamp('text', 42, { fields: { 'valid from': ['next spring'] } }))
    await set({ age: { ...AGE, day: 'field', field: 'valid from' } })
    expect(await told()).toEqual([['now', dayOf(ago(20)), 0.86], ['text', null, 0.65], ['soon', dayOf(ago(-30)), 0.3]])
    expect(await w.searching.days(AREA, EDDIE, base)).toMatchObject({ documents: 3, fields: [{ name: 'valid from', documents: 2 }] })
    expect((await events()).filter(({ details }) => 'withoutDays' in details)).toEqual([])
    expect((await w.bases.get(AREA, EDDIE, base)).withoutDays).toBeNull()
    await put(lamp('now', 40, { fields: {} }), lamp('soon', 45, { fields: { 'valid until': [dayOf(ago(-30))] } }))
    expect((await events()).filter(({ details }) => 'withoutDays' in details).map(({ type, details }) => [type, details.withoutDays])).toEqual([['base.version', 'valid from']])
    expect([(await w.bases.get(AREA, EDDIE, base)).withoutDays, (await w.bases.get(AREA, SVEN, base)).withoutDays]).toEqual(['valid from', null])
    expect((await told()).map(([, day, weight]) => [day, weight])).toEqual([[null, 0.65], [null, 0.65], [null, 0.65]])
  })

  test('is counted only of documents that somebody may read', async () => {
    await make()
    await put(lamp('open', 40, { changedOn: ago(3) }), lamp('board', 45, { changedOn: ago(3), readers: ['role:finance-head'] }))
    expect([await w.searching.days(AREA, SVEN, base), await w.searching.days(AREA, OLGA, base)]).toMatchObject([{ documents: 1, changed: 1 }, { documents: 2, changed: 2 }])
  })
})

describe('Who may not see the newest one', () => {
  test('hears nothing of its day: the same text counts by the document that they see', async () => {
    await make()
    const text = 'The price of a lamp is 45 euros.'
    await put({ key: 'theirs', text, changedOn: ago(800) }, { key: 'board', text, changedOn: ago(3), readers: ['role:finance-head'] }, lamp('other', 40, { changedOn: ago(60) }))
    await set({ age: AGE })
    expect(await told({}, OLGA)).toEqual([['board', dayOf(ago(3)), 0.98], ['other', dayOf(ago(60)), 0.63]])
    expect(await told({}, SVEN)).toEqual([['other', dayOf(ago(60)), 0.63], ['theirs', dayOf(ago(800)), 0.3]])
    expect(JSON.stringify(await found({}, SVEN))).not.toContain(dayOf(ago(3)))
  })
})
