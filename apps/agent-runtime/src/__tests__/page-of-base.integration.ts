/**
 * A scan in a knowledge base (BLD-4) over HTTP, in the real program: how much is read of its documents, where a source of an answer stands on the picture of
 * its page, and an editor who puts right what was read there. Who may see it and who may change it.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { PiecesAnswer } from '@nexgile/agent-runtime/recognition'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import { madeUpModels, madeUpVectorModel, pdfFile } from '@nexgile/agent-runtime/testing'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import type { Program } from '../program.ts'
import type { Settings } from '../settings.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const NOTE = { kind: 'handwriting', text: 'Bring it back within 14 days' } as const
const STAMP = { kind: 'stamp', text: 'RECEIVED', day: '2026-05-04' } as const

let t: TestInstallation
let program: Program
let settings: Settings
/** Olga owns the bases, Eddie brings documents, Sven only searches, Ada is the administrator, and Nora works in another area. */
let people: Record<'olga' | 'eddie' | 'sven' | 'ada' | 'nora', TestCaller>
let asked = 0
let says: () => PiecesAnswer
const found = (...pieces: Array<{ kind: string }>): PiecesAnswer => ({
  kind: 'read', costUsd: null,
  found: { width: 500, height: 700, angle: 0, pieces: pieces.map((content, index) => ({ ...content, certainty: 95, place: { x: 250, y: 600 + index * 40, w: 300, h: 30 } })) } as Extract<PiecesAnswer, { kind: 'read' }>['found'],
})

beforeAll(async () => {
  t = await createInstallation()
  const given = t.settings()
  settings = { ...given, areas: given.areas.map((area) => ({ ...area, features: ['knowledge', 'files'], files: { ...area.files, pictures: { ...area.files.pictures, readerFolder: '/models/made-up' } } })) }
  program = await t.start({
    search: { models: madeUpModels(madeUpVectorModel()) }, pageReadingTimes: { everyMs: 3_600_000 }, readsHere: () => ({ read: async () => (asked++, says()) }),
  }, settings)
  people = {
    olga: await addPerson(program, 'Olga', { finance: ['finance-head'] }), eddie: await addPerson(program, 'Eddie', { finance: ['editors'] }), sven: await addPerson(program, 'Sven', { finance: ['clerk'] }),
    ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), nora: await addPerson(program, 'Nora', { sales: ['administrator', 'operator'] }),
  }
})
afterAll(() => t?.drop())
beforeEach(() => {
  asked = 0
  says = () => found(NOTE, STAMP)
})

type Who = keyof typeof people
const as = (who: Who, method: string, path: string, body?: unknown) => call(program, people[who], method, `${AREA}${path}`, body)
async function good(answer: ReturnType<typeof call>, status = 200): Promise<any> {
  const { status: is, body } = await answer
  expect([is, body.error]).toEqual([status, undefined])
  return body
}
let count = 0
async function newBase(more: object = {}): Promise<string> {
  const id = `scans-${++count}`
  await good(as('ada', 'POST', '/knowledge-bases', { id, title: 'Refund rules', owner: 'finance-head', editors: ['editors'], searchers: ['clerk'], agents: ['*'], ...more }), 201)
  return `/knowledge-bases/${id}`
}
const jpeg = async () => new Bun.Image(await madeUpPicture('table.webp').bytes()).jpeg({ quality: 80 }).bytes()
/** A page of print, and the photo of a delivery note behind it. */
const scan = async (): Promise<Uint8Array> => {
  const photo = await jpeg()
  return pdfFile([{ lines: ['Delivery notes of May'] }, { photo: { jpeg: photo, ...(await new Bun.Image(photo).metadata()) } }])
}
const send = async (base: string, name: string, bytes: Uint8Array) =>
  good(as('eddie', 'PUT', `${base}/documents?name=${name}&file=${name}&wait=30`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' })))
const document = (base: string, name: string, who: Who = 'eddie') => good(as(who, 'GET', `${base}/document?name=${name}`))
const place = (base: string, name: string, more: string, who: Who = 'sven') => as(who, 'GET', `${base}/document/place?name=${name}&${more}`)
const find = async (base: string, question: string) => (await good(as('sven', 'POST', `${base}/search`, { question, by: 'words' }))).parts as Array<{ number: number; text: string; place: string; document: { name: string; version: number } }>
const events = (type: string) => program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: [type], limit: 1000 }), 'test')

test('a base says how much is read: from "only the words" to everything and back, its documents are made again by themselves', async () => {
  const base = await newBase()
  expect((await good(as('eddie', 'GET', base))).reading).toBeNull()
  await send(base, 'may.pdf', await scan())
  expect(asked).toBe(0)
  const before = await good(as('olga', 'GET', `${base}/scans`))
  expect(before).toMatchObject({ level: null, mayChange: true, documents: 1, pages: 1, next: 1 })
  expect((await as('eddie', 'PATCH', base, { reading: 'all' })).status).toBe(400)
  await good(as('olga', 'PATCH', base, { reading: 'everything', seen: before.seen }))
  // somebody else has looked at it before that
  expect((await as('ada', 'PATCH', base, { reading: 'itself', seen: before.seen })).body.error).toMatchObject({ code: 'conflict', reason: 'changed' })
  expect((await good(as('eddie', 'GET', base))).reading).toBe('everything')
  // whoever looks after it sees before what it means, and whoever only searches changes nothing
  expect(await good(as('sven', 'GET', `${base}/scans`))).toMatchObject({ level: 'everything', levelOfArea: 'text', mayChange: false, reader: { kind: 'here' }, why: null, usdOfPage: null, documents: 1, pages: 1 })
  expect((await as('sven', 'PATCH', base, { reading: 'text' })).status).toBe(403)
  expect((await as('nora', 'GET', `${base}/scans`)).status).toBe(404)
  await until('the note is found', async () => (await find(base, 'bring back days')).length > 0)
  const [part] = await find(base, 'bring back days')
  expect(part).toMatchObject({ place: 'Page 2', document: { name: 'may.pdf' } })
  expect(part!.text).toContain(`[written by hand] ${NOTE.text}`)
  await good(as('ada', 'PATCH', base, { reading: 'text' }))
  await until('only the words are there', async () => (await find(base, 'bring back days')).length === 0)
  expect(asked).toBe(1)
  // it is known, so nobody reads it again when somebody wants it back
  expect(await good(as('olga', 'GET', `${base}/scans`))).toMatchObject({ level: 'text', documents: 1, pages: 1, next: 0 })
  // of a new base it is said at once
  const all = await newBase({ reading: 'everything' })
  await send(all, 'note.webp', await madeUpPicture('table.webp').bytes())
  expect(await find(all, 'bring back days')).toHaveLength(1)
})

test('a source of an answer shows its place on the page: the words of a line, a note by hand, a photo without a page number', async () => {
  const base = await newBase({ reading: 'everything' })
  await send(base, 'may.pdf', await scan())
  await send(base, 'note.webp', await madeUpPicture('table.webp').bytes())
  for (const [name, page] of [['may.pdf', 2], ['note.webp', 1]] as const) {
    const { texts } = await document(base, name)
    const number = texts.findIndex(({ text }: any) => text.includes(NOTE.text)) + 1
    const { text } = texts[number - 1]
    const at = (words: string) => `${text.indexOf(words)}-${text.indexOf(words) + words.length}`
    const note = await good(place(base, name, `part=${number}&at=${at('within 14 days')}`))
    const { view, file } = note
    expect(note).toMatchObject({ page, view: { page, mayCorrect: false, everything: { pieces: [{ content: NOTE }, { content: STAMP }] } } })
    const scale = view.width / 500
    expect(note.places).toEqual([{ x: 250 * scale, y: 600 * scale, w: 300 * scale, h: 30 * scale }])
    // a word of print, as it stands in the list of the page
    const [word] = view.lines.flat(2).filter((one: any) => one.text === 'clamp')
    const [there] = (await good(place(base, name, `part=${number}&at=${at('clamp')}`))).places
    for (const side of ['x', 'y', 'w', 'h']) expect([name, side, there[side]]).toEqual([name, side, expect.closeTo(word[side], 1)])
    // two places in one question, and all of the part
    expect((await good(place(base, name, `part=${number}&at=${at('clamp')},${at('RECEIVED')}`))).places).toHaveLength(2)
    const [whole] = (await good(place(base, name, `part=${number}`))).places
    expect(whole.h).toBeGreaterThan(there.h * 3)
    // the picture of it, for whoever may only search
    const picture = await as('sven', 'GET', `/files/${file}/pages/${page}/picture`)
    expect([name, picture.status, picture.body.error]).toEqual([name, 200, undefined])
  }
  // print stands in the file itself, and nobody has to look at a picture of it
  expect(await good(place(base, 'may.pdf', 'part=1'))).toMatchObject({ page: 1, places: [], view: null })
})

test('what has no page says so, and what nobody can ask for is refused', async () => {
  const base = await newBase()
  await good(as('eddie', 'PUT', `${base}/documents?name=limits&file=limits.md&wait=30`, new Blob(['# Limits\n\nWe refund 80 euros.'], { type: 'application/octet-stream' })))
  expect((await place(base, 'limits', 'part=1')).body.error).toMatchObject({ code: 'not_found', reason: 'no_picture' })
  await send(base, 'may.pdf', await scan())
  for (const more of ['part=99', 'part=1&version=77']) expect([more, (await place(base, 'may.pdf', more)).status]).toEqual([more, 404])
  for (const more of ['part=0', 'part=x', 'part=1&at=5', 'part=1&at=5-', `part=1&at=${'1-2,'.repeat(400)}1-2`, '']) expect([more, (await place(base, 'may.pdf', more)).status]).toEqual([more, 400])
  // the end before its beginning marks nothing
  expect((await good(place(base, 'may.pdf', 'part=2&at=9-3'))).places).toEqual([])
})

test('an editor puts right what was read on the page, the document answers with it, and the record says who', async () => {
  const base = await newBase({ reading: 'everything' })
  await send(base, 'may.pdf', await scan())
  const { file } = await good(place(base, 'may.pdf', 'part=2'))
  const pages = `/files/${file}/pages`
  expect((await good(as('eddie', 'GET', `/files/${file}`))).base).toEqual({ id: base.split('/').at(-1)!, title: 'Refund rules', document: { name: 'may.pdf', title: 'may', version: 1, isNow: true } })
  const list = await good(as('eddie', 'GET', pages))
  expect(list).toMatchObject({ pages: [{ page: 2 }], reading: { level: 'everything', base: { id: base.split('/').at(-1), title: 'Refund rules' }, mayChange: true } })
  const seen = await good(as('eddie', 'GET', `${pages}/2`))
  expect(seen.mayCorrect).toBe(true)
  const word = seen.lines.flat(2).find((one: any) => one.text === 'clamp')

  // whoever only searches looks, and puts nothing right. Who is not told of the base is not told of its files
  const tries = async (who: Who) => Promise.all([
    as(who, 'POST', `${pages}/2/words/${word.number}`, { was: word.text, now: 'clamps' }), as(who, 'POST', `${pages}/2/pieces/1`, { was: NOTE, now: null }), as(who, 'POST', `${pages}/2/read`), as(who, 'PUT', `/files/${file}/reading`, { level: 'text', was: 'everything' }),
  ]).then((all) => all.map(({ status }) => status))
  expect(await tries('sven')).toEqual([403, 403, 403, 403])
  expect(await tries('nora')).toEqual([404, 404, 404, 404])
  for (const who of ['ada', 'nora'] as const) for (const path of [pages, `${pages}/2`, `${pages}/2/picture`]) expect([who, path, (await as(who, 'GET', path)).status]).toEqual([who, path, 404])
  expect((await good(as('sven', 'GET', pages))).reading.mayChange).toBe(false)

  const right = await good(as('eddie', 'POST', `${pages}/2/pieces/1`, { was: NOTE, now: { ...NOTE, text: 'Bring it back within 40 days' } }))
  expect(right.everything.pieces[0]).toMatchObject({ corrected: { by: 'Eddie', isGone: false } })
  await until('the document answers with it', async () => (await find(base, 'bring back days'))[0]?.text.includes('within 40 days') === true)
  // how much is read is said for the base, and not for one of its files
  expect((await as('eddie', 'PUT', `/files/${file}/reading`, { level: 'text', was: 'everything' })).body.error).toMatchObject({ code: 'conflict', reason: 'of_base' })
  const other = { ...NOTE, text: 'something else' }
  says = () => found(other, STAMP)
  expect(await good(as('olga', 'POST', `${pages}/2/read`))).toEqual({ pages: 1 })
  await until('it was read once more', async () => asked === 2 && (await good(as('eddie', 'GET', `${pages}/2`))).everything.state === 'read')
  expect((await good(as('eddie', 'GET', `${pages}/2`))).everything.pieces.find((piece: any) => piece.content.kind === 'handwriting').content.text).toBe('Bring it back within 40 days')

  const told = [...(await events('base.page_corrected')), ...(await events('base.page_asked'))].filter(({ details }) => (details as { file?: string }).file === file)
  const id = base.split('/').at(-1)!
  expect(told.map(({ actor, details }) => ({ actor, details }))).toEqual([
    { actor: { kind: 'person', id: people.eddie.id }, details: { base: id, file, page: 2, piece: 1, kind: 'handwriting' } }, { actor: { kind: 'person', id: people.olga.id }, details: { base: id, file, page: 2 } },
  ])
})

test('a document that is not for somebody has no file for them either, by no address', async () => {
  const base = await newBase({ reading: 'everything' })
  await send(base, 'may.pdf', await scan())
  const { file } = await good(place(base, 'may.pdf', 'part=2'))
  await good(as('olga', 'PUT', `${base}/document/readers?name=may.pdf`, { readers: ['role:finance-head'] }), 204)
  for (const path of [`${base}/document/place?name=may.pdf&part=2`, `/files/${file}`, `/files/${file}/pages`, `/files/${file}/pages/2`, `/files/${file}/pages/2/picture`]) {
    expect([path, (await as('sven', 'GET', path)).status]).toEqual([path, 404])
    expect([path, (await as('olga', 'GET', path)).status]).toEqual([path, 200])
  }
  // the files of a base go with it when the area has no knowledge bases any more
  const area = program.runtime.settings.areas.find(({ id }) => id === 'finance')!
  const { features } = area
  Object.assign(area, { features: ['files'] })
  expect((await as('olga', 'GET', `/files/${file}/pages/2`)).status).toBe(404)
  // and nobody reads its scans where the files are off
  Object.assign(area, { features: ['knowledge'] })
  expect((await as('olga', 'GET', `${base}/scans`)).body.error).toMatchObject({ code: 'not_found', reason: 'no_files' })
  Object.assign(area, { features })
  await good(as('olga', 'DELETE', `${base}/document?name=may.pdf`), 204)
  for (const path of [`/files/${file}`, `/files/${file}/pages`, `/files/${file}/pages/2`]) expect([path, (await as('olga', 'GET', path)).status]).toEqual([path, 404])
})
