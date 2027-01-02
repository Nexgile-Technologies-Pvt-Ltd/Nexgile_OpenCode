/** The pages of scans and photos over the API (FIL-2): who sees what was read there, the picture of a page, and a person who says what a word is. */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { createDocumentReader } from '@nexgile/agent-runtime/documents'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { moveRun } from '@nexgile/agent-runtime/store'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import { bombFile, zipFile } from '@nexgile/file-readers/testing/archive-file'
import { FILLED, filledPdf } from '@nexgile/file-readers/testing/filled-pdf'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { began, handIn, handedIn, pageWith, photo, photoOfRun, readBy, readIn, runWith } from './handed-in.ts'
import { askApproval, askQuestion, openRun } from './inbox-things.ts'
import { scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const AREA = '/api/v1/areas/finance'
let t: TestInstallation
let program: Program
let olga: TestCaller
let anna: TestCaller
beforeAll(async () => {
  t = await createInstallation(withFeatures('files'))
  program = await t.start({ parts: () => [] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  anna = await addPerson(program, 'Anna', { finance: ['auditor'] })
}, 30_000)
afterAll(() => t?.drop())

const get = (caller: TestCaller, path: string) => call(program, caller, 'GET', `${AREA}${path}`)
const say = (caller: TestCaller, file: string, word: number, body: object, page = 1) => call(program, caller, 'POST', `${AREA}/files/${file}/pages/${page}/words/${word}`, body)
const picture = (caller: TestCaller, file: string, more = '') => fetch(`${program.url}${AREA}/files/${file}/pages/1/picture${more}`, { headers: caller.headers })
const wordsIn = (body: any): string[] => body.lines.map((cells: any) => cells.map((cell: any) => cell.map(({ text, isSure }: any) => (isSure ? text : `${text}?`)).join(' ')).join(' | '))
const eventsOf = async (run: string) => ((await get(olga, `/runs/${run}/events`)).body.events as any[]).filter(({ event }) => event.type === 'file.corrected')

describe('a photo that was read', () => {
  test('its words with their places, how much is sure, and the picture without anything else of the file', async () => {
    const { file, run } = await photoOfRun(program, ['Pumps | l2?', 'Hoses | 4'])
    expect((await get(olga, `/files/${file}`)).body).toMatchObject({ recognised: { pages: 1, words: 4, unsure: 1, unread: 0 }, hasPictures: true })
    expect((await get(olga, `/runs/${run}/files`)).body.files).toMatchObject([{ id: file, name: 'delivery note.png', recognised: { pages: 1, words: 4, unsure: 1, unread: 0 }, hasPictures: true }])
    expect((await get(anna, `/files/${file}/pages`)).body).toEqual({ pages: [{ page: 1, state: 'read', words: 4, unsure: 1, found: null }], count: 1, papers: [], isAway: false, reading: expect.objectContaining({ level: null, levelOfArea: 'text', read: 0, mayChange: false }) })
    const { body } = await get(olga, `/files/${file}/pages/1`)
    expect(body).toMatchObject({ page: 1, state: 'read', words: 4, unsure: 1, width: 1000, height: 1400, angle: -15, mayCorrect: true })
    expect(body.lines[0][1]).toEqual([{ number: 2, text: 'l2', x: 450, y: 20, w: 90, h: 30, isSure: false, isReplaced: false, corrected: null }])
    expect(body.lines[1][1][0].number).toBe(4)
    const shown = await picture(olga, file)
    expect([shown.status, shown.headers.get('content-type'), shown.headers.get('cache-control'), shown.headers.get('x-content-type-options')]).toEqual([200, 'image/webp', 'no-store', 'nosniff'])
    expect(await new Bun.Image(await shown.bytes()).metadata()).toMatchObject({ width: 10, height: 14, format: 'webp' })
  })

  test('a person says what a word is, and the record says who it was', async () => {
    const { file, run } = await photoOfRun(program, ['Pumps | l2?'])
    const { status, body } = await say(olga, file, 2, { was: 'l2', now: '  12 ' })
    expect([status, wordsIn(body), body.unsure, body.lines[0][1][0].corrected]).toEqual([200, ['Pumps | 12'], 0, { was: 'l2', by: 'Olga', at: expect.any(String) }])
    expect((await get(anna, `/files/${file}/pages/1`)).body).toEqual({ ...body, mayCorrect: false })
    expect((await get(olga, `/files/${file}`)).body.recognised).toEqual({ pages: 1, words: 2, unsure: 0, unread: 0 })
    expect(await eventsOf(run)).toMatchObject([{ actor: { kind: 'person', id: olga.id }, event: { type: 'file.corrected', v: 1, file, page: 1, word: 2, was: 'l2', now: '12' } }])
    // pressed twice
    expect((await say(olga, file, 2, { was: 'l2', now: '12' })).body).toEqual(body)
    // somebody whose page is older
    const otto = await addPerson(program, 'Otto', { finance: ['operator'] })
    expect(await say(otto, file, 2, { was: 'l2', now: '13' })).toMatchObject({ status: 409, body: { error: { reason: 'word_changed' } } })
    expect(await say(otto, file, 2, { was: '12', since: body.lines[0][1][0].corrected.at, now: '13' })).toMatchObject({ status: 200, body: { unsure: 0 } })
    expect((await eventsOf(run)).map(({ event }) => event.now)).toEqual(['12', '13'])
  })

  test('what no page can hold is refused, and nothing is written', async () => {
    const { file, run } = await photoOfRun(program)
    for (const [word, body, page] of [[2, { was: 'l2' }, 1], [2, { was: 'l2', now: 'a\u202eb' }, 1], [2, { was: 'l2', now: 'a'.repeat(201) }, 1], [0, { was: 'l2', now: '12' }, 1], [2, { was: 'l2', now: '12' }, 0]] as const) expect((await say(olga, file, word, body, page)).status).toBe(400)
    for (const [word, page] of [[3, 1], [2, 2]] as const) expect((await say(olga, file, word, { was: 'l2', now: '12' }, page)).status).toBe(404)
    expect((await say(olga, file, 2, { was: 'something else', now: '12' })).status).toBe(409)
    expect(await eventsOf(run)).toEqual([])
    // names in other writings need signs that nobody sees
    expect(wordsIn((await say(olga, file, 2, { was: 'l2', now: 'می‌خواهم' })).body)).toEqual(['Pumps | می‌خواهم'])
  })
})

describe('who', () => {
  test('sees a page: whoever may open the file. Who corrects a word: an operator, and whoever is asked about it', async () => {
    const { file, run } = await began(program, await photoOfRun(program))
    const statuses = async (caller: TestCaller) => [(await get(caller, `/files/${file}/pages`)).status, (await get(caller, `/files/${file}/pages/1`)).status, (await picture(caller, file)).status, (await say(caller, file, 2, { was: 'nothing of that', now: '12' })).status]
    const [ALL, LOOKS, NOTHING] = [[200, 200, 200, 409], [200, 200, 200, 403], [404, 404, 404, 404]]
    const role = `lead-${crypto.randomUUID().slice(0, 8)}`
    const lea = await addPerson(program, 'Lea', { finance: [role] })
    expect(await Promise.all([olga, anna, lea, await addPerson(program, 'Bea', { finance: ['approver'] }), await addPerson(program, 'Ben', { finance: ['builder'] }), await addPerson(program, 'Otto', { sales: ['operator', role] })].map(statuses))).toEqual([ALL, LOOKS, NOTHING, NOTHING, NOTHING, NOTHING])
    // an access key looks for a program, and no program says what stands in a picture
    expect(await statuses(await addKey(program, 'finance', 'operator'))).toEqual(LOOKS)
    // she decides about something in this run
    await askApproval(program, { run, role })
    expect(await statuses(lea)).toEqual(ALL)
    expect((await get(lea, `/runs/${run}/files`)).status).toBe(404)
    // somebody who sees every case and is asked too does not lose what they may
    await askApproval(program, { run, role: 'second' })
    expect(await statuses(await addPerson(program, 'Zoe', { finance: ['auditor', 'second'] }))).toEqual(ALL)
  })

  test('sees which files belong to a case: only those that they may open', async () => {
    const { file, run } = await began(program, await photoOfRun(program))
    const role = `lead-${crypto.randomUUID().slice(0, 8)}`
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const question = await askQuestion(program, { run, role })
    const { body } = await call(program, mia, 'POST', `${AREA}/questions/${question}/files?field=letter&name=letter.pdf&type=application/pdf`, new Blob([pdfFile([{ lines: ['Dear shop'] }]) as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
    const files = async (caller: TestCaller) => {
      const { body } = await get(caller, `/runs/${run}/files`)
      return [...body.files.map(({ id }: { id: string }) => id), body.hidden]
    }
    // she has not answered yet, so it is still hers alone, and nobody else hears of it
    expect(await files(olga)).toEqual([file, 0])
    expect((await call(program, mia, 'POST', `${AREA}/questions/${question}/answer`, { answer: { address: 'new', letter: body.file.id } })).body.outcome).toBe('taken')
    expect(await files(olga)).toEqual([file, body.file.id, 0])
    expect(await files(await addPerson(program, 'Ben', { finance: ['builder'] }))).toEqual([2])
    expect((await get(await addPerson(program, 'Otto', { sales: ['operator'] }), `/runs/${run}/files`)).status).toBe(404)
    // whoever gave it with an answer says what a word in it is, and a PDF has a picture too
    expect([(await picture(mia, body.file.id)).status, (await picture(olga, body.file.id, '?side=300')).headers.get('content-type')]).toEqual([200, 'image/webp'])
    // nobody had to recognise its text, and it has a page to look at all the same
    expect((await get(olga, `/files/${body.file.id}/pages`)).body).toEqual({ pages: [], count: 1, papers: [], isAway: false, reading: null })
  })

  test('says how many pages it has, also those that nobody read as a picture, and says it once more without opening it', async () => {
    const { file } = await runWith(program, await handIn(program, 'three.pdf', pdfFile([{ lines: ['one'] }, { lines: ['two'] }, { lines: ['three'] }])))
    for (const _ of [1, 2]) expect((await get(olga, `/files/${file}/pages`)).body).toEqual({ pages: [], count: 3, papers: [], isAway: false, reading: null })
  })
})

describe('what an agent got of a file (FIL-3)', () => {
  test('stands beside it in the list and at the file, and says nothing about a file of another case', async () => {
    const order = await began(program, await runWith(program, await handIn(program, 'order.csv', new TextEncoder().encode('article,pieces\nlamp,3'))))
    const other = await began(program, await runWith(program, await handedIn(program)))
    const readOf = async (caller: TestCaller, { run }: { run: string }) => (await get(caller, `/runs/${run}/files`)).body.files.map(({ read }: any) => read)
    expect([await readOf(olga, order), await readOf(olga, other)]).toEqual([[null], [null]])
    const scope = await scopeOf(program, order.run)
    const reading = { why: null, holds: [{ what: 'rows', count: 2 }], noticed: [{ code: 'encoding_guessed', count: 1 }] }
    const say = (event: Partial<Extract<RunEvent, { type: 'file.read'; v: 2 }>>, eventKey = `file.read:${order.file}`) =>
      program.runtime.record.append({ scope, eventKey, actor: { kind: 'system' }, event: { type: 'file.read', v: 2, file: order.file, ...reading, recognised: null, ...event } })
    await say({})
    // what is said about another file under a name of its own, or once more, changes nothing
    await say({ file: other.file }, `file.read:${other.file}`)
    await say({ why: 'damaged' })
    expect([await readOf(olga, order), await readOf(anna, order), await readOf(olga, other)]).toEqual([[reading], [reading], [null]])
    expect((await get(olga, `/files/${order.file}`)).body.read).toEqual(reading)
    expect(JSON.stringify((await get(olga, `/runs/${order.run}/events`)).body)).not.toContain('lamp')
  })
})

describe('an archive (FIL-3)', () => {
  const small = (width: number) => new Bun.Image(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')).resize(width, 14, { fit: 'fill' }).png().bytes()
  const claim = async () => zipFile([
    { name: 'letter.pdf', bytes: pdfFile([{ lines: ['one'] }, { lines: ['two'] }]) },
    { name: 'photos/1.png', bytes: await small(10) },
    { name: 'photos/2.png', bytes: await small(20) },
    { name: 'secret.pdf', bytes: pdfFile([{ lines: ['nobody gets it'] }]), hasPassword: true },
    { name: 'prices.csv', bytes: 'article,price\nlamp,3' },
  ])
  const widthOf = async (response: Response) => (await new Bun.Image(await response.bytes()).metadata()).width

  test('has the pages of all photos and PDFs in it, one after the other, and a picture of each', async () => {
    const made = await began(program, await runWith(program, await handIn(program, 'claim.zip', await claim())))
    const { file, run } = made
    const papers = [{ name: 'letter.pdf', first: 1, count: 2 }, { name: 'photos/1.png', first: 3, count: 1 }, { name: 'photos/2.png', first: 4, count: 1 }]
    for (const _ of [1, 2]) expect((await get(olga, `/files/${file}/pages`)).body).toEqual({ pages: [], count: 4, papers, isAway: false, reading: null })
    const shown = (page: number, caller = olga) => fetch(`${program.url}${AREA}/files/${file}/pages/${page}/picture`, { headers: caller.headers })
    expect([await widthOf(await shown(3)), await widthOf(await shown(4)), (await shown(2)).headers.get('content-type')]).toEqual([10, 20, 'image/webp'])
    expect([(await shown(5)).status, (await shown(3, anna)).status, (await shown(3, await addPerson(program, 'Otto', { sales: ['operator'] }))).status]).toEqual([404, 200, 404])
    // the list opens no archive: it says that something in it can be looked at when an agent has read it
    const listed = async () => (await get(olga, `/runs/${run}/files`)).body.files[0]
    expect(await listed()).toMatchObject({ hasPassword: true, hasPictures: false, recognised: null })
    const { caseId } = await scopeOf(program, run)
    await readBy(program, { areaId: 'finance', runId: run, caseId }, { id: file, bytes: await claim(), papers: await createDocumentReader().papers('application/zip', await claim()) }, [3], { read: async () => ({ ok: true, read: { ...pageWith(['Pumps | l2?', 'Hoses | 4']), isBlank: false } }) })
    expect(await listed()).toMatchObject({ hasPictures: true, recognised: { pages: 1, words: 4, unsure: 1, unread: 0 } })
    expect(wordsIn((await say(olga, file, 2, { was: 'l2', now: '12' }, 3)).body)).toEqual(['Pumps | 12', 'Hoses | 4'])
    expect((await get(olga, `/files/${file}/pages`)).body.pages).toEqual([{ page: 3, state: 'read', words: 4, unsure: 0, found: null }])
  })

  test('and a PDF with files: its own pages, and behind them those of the papers that are attached to it', async () => {
    const attached = [{ name: 'photo.png', content: await small(30) }, { name: 'factur-x.xml', content: '<Invoice/>' }, { name: 'offer.pdf', content: pdfFile([{ lines: ['one'] }, { lines: ['two'] }]) }]
    const { file } = await runWith(program, await handIn(program, 'tender.pdf', filledPdf([{ words: [[72, 760, 'Tender']] }, { words: [[72, 760, 'Terms']] }], attached)))
    const papers = [{ name: '', first: 1, count: 2 }, { name: 'photo.png', first: 3, count: 1 }, { name: 'offer.pdf', first: 4, count: 2 }]
    for (const _ of [1, 2]) expect((await get(olga, `/files/${file}/pages`)).body).toEqual({ pages: [], count: 5, papers, isAway: false, reading: null })
    const shown = (page: number) => fetch(`${program.url}${AREA}/files/${file}/pages/${page}/picture`, { headers: olga.headers })
    expect([await widthOf(await shown(3)), (await shown(1)).status, (await shown(5)).status, (await shown(6)).status]).toEqual([30, 200, 200, 404])
    // the data of an invoice has no page, so the PDF stays one paper
    const { file: invoice } = await runWith(program, await handIn(program, 'invoice.pdf', FILLED.invoice()))
    expect((await get(olga, `/files/${invoice}/pages`)).body).toEqual({ pages: [], count: 1, papers: [], isAway: false, reading: null })
  })

  test('without a page, or one that nobody opens: there is nothing to look at', async () => {
    const texts = zipFile([{ name: 'prices.csv', bytes: 'article,price' }])
    const [bomb, out] = [bombFile(20, 60_000_000), zipFile([{ name: '../photo.png', bytes: await small(10) }])]
    for (const [name, bytes] of [['texts.zip', texts], ['bomb.zip', bomb], ['out.zip', out]] as const) {
      const { file } = await runWith(program, await handIn(program, name, bytes))
      expect([name, (await get(olga, `/files/${file}/pages`)).body, (await picture(olga, file)).status]).toEqual([name, { pages: [], count: null, papers: [], isAway: false, reading: null }, 404])
    }
  })
})

describe('no picture', () => {
  test('of a text, of a file that is damaged, and of a page that is not there', async () => {
    const reason = async (file: string, more = '') => ((await (await picture(olga, file, more)).json()) as { error: { reason: string } }).error.reason
    const { file: text } = await runWith(program, await handedIn(program))
    expect([await reason(text), (await get(olga, `/files/${text}`)).body.hasPictures, (await get(olga, `/files/${text}/pages`)).body]).toEqual(['no_picture', false, { pages: [], count: null, papers: [], isAway: false, reading: null }])
    const { file: broken } = await runWith(program, await handIn(program, 'x.pdf', new TextEncoder().encode('%PDF-1.7\nnothing of a PDF\n%%EOF')))
    expect(await reason(broken)).toBe('page_damaged')
    expect((await get(olga, `/files/${broken}/pages`)).body.count).toBeNull()
    const { file } = await photoOfRun(program)
    expect((await picture(olga, file, '?side=100000')).status).toBe(400)
  })

  test('and no word once the personal data of the case is deleted', async () => {
    const { file, run } = await began(program, await photoOfRun(program))
    const { store, clock, settings } = program.runtime
    const { caseId } = await scopeOf(program, run)
    await store.inArea('finance', (tx) => moveRun(tx, run, { from: ['queued', 'running', 'waiting'], to: 'done', at: clock.now() }), 'test')
    await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', caseId, { actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    expect([(await get(olga, `/files/${file}/pages/1`)).status, (await picture(olga, file)).status, (await say(olga, file, 2, { was: 'l2', now: '12' })).status, (await get(olga, `/runs/${run}/files`)).body]).toEqual([404, 404, 404, { files: [], hidden: 0 }])
  })
})

test('an area without this part has none of these addresses', async () => {
  const without = await createInstallation(undefined, undefined, { off: ['files', 'sealed_box', 'workbench'] })
  try {
    const other = await without.start({ parts: () => [] })
    const [olga, mia] = [await addPerson(other, 'Olga', { finance: ['operator'] }), await addPerson(other, 'Mia', { finance: ['lead'] })]
    const run = await openRun(other)
    const question = await askQuestion(other, { run, role: 'lead' })
    const { body } = await call(other, mia, 'POST', `${AREA}/questions/${question}/files?field=letter&name=photo.png&type=image/png`, new Blob([(await photo()) as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
    const file = body.file.id as string
    expect((await call(other, mia, 'POST', `${AREA}/questions/${question}/answer`, { answer: { address: 'new', letter: file } })).body.outcome).toBe('taken')
    await readIn(other, { file, run, caseId: (await scopeOf(other, run)).caseId }, ['Pumps | l2?'])
    for (const path of [`/runs/${run}/files`, `/files/${file}/pages`, `/files/${file}/pages/1`, `/files/${file}/pages/1/picture`]) expect((await call(other, olga, 'GET', `${AREA}${path}`)).status).toBe(404)
    expect((await call(other, olga, 'POST', `${AREA}/files/${file}/pages/1/words/2`, { was: 'l2', now: '12' })).status).toBe(404)
    // and the file is there as before
    expect((await call(other, olga, 'GET', `${AREA}/files/${file}`)).status).toBe(200)
  } finally {
    await without.drop()
  }
}, 30_000)
