/**
 * What a step has written, over the API (FIL-4): its pages without a download, its versions, its text, what is different between two versions, and who
 * still has to say yes. The service that prints files of Word is one of this test, so it needs no LibreOffice, and it can be away.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'
import { serveOffice } from '@nexgile/agent-runtime/documents'
import type { OwnProcess } from '@nexgile/agent-runtime/own-process'
import { exportCase } from '@nexgile/agent-runtime/record'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { began, handedIn, handIn, runWith, writeIn } from './handed-in.ts'
import { askApproval } from './inbox-things.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const KEY = 'a-key-of-the-service-for-this-test-0001'
let t: TestInstallation
let program: Program
let office: ReturnType<typeof serveOffice>
let olga: TestCaller
let anna: TestCaller
let lena: TestCaller
let bruno: TestCaller

/** What the service was told to do, and what it answers. */
let printed: string[] = []
let answer: () => Awaited<ReturnType<OwnProcess['run']>> | Promise<Awaited<ReturnType<OwnProcess['run']>>>
const pages = (count: number) => ({ ok: true as const, said: JSON.stringify({ ok: true, pdf: Buffer.from(pdfFile(Array.from({ length: count }, (_, n) => ({ lines: [`Page ${n + 1}`] })))).toString('base64') }) })
beforeEach(() => {
  printed = []
  answer = () => pages(2)
})

beforeAll(async () => {
  office = serveOffice({ key: KEY, atOnce: 1, version: '1.0.0', listen: { host: '127.0.0.1', port: 0 }, onError: () => {}, reader: { run: async (_, { args = [] } = {}) => (printed.push(args.join(' ')), answer()) } })
  t = await createInstallation((text) => `${withFeatures('files')(text)}\noffice: { address: "${office.url}", requireTls: false, key: { file: office-key } }\n`)
  await Bun.write(join(t.folder, 'office-key'), KEY)
  program = await t.start({ parts: () => [], fetch: (url, init) => (url.startsWith(office.url) ? fetch(url, init) : quietSignInService(url)) })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  anna = await addPerson(program, 'Anna', { finance: ['auditor'] })
  lena = await addPerson(program, 'Lena', { finance: ['approver'] })
  bruno = await addKey(program, 'finance', 'builder')
})
afterAll(async () => {
  await t?.drop()
  await office?.stop()
})

const get = (caller: TestCaller, path: string) => call(program, caller, 'GET', `${AREA}${path}`)
const picture = (caller: TestCaller, file: string, page = 1) => fetch(`${program.url}${AREA}/files/${file}/pages/${page}/picture`, { headers: caller.headers })
const aRun = async (): Promise<string> => (await began(program, await runWith(program, await handedIn(program)))).run
const said = ({ status, body }: { status: number; body: any }) => [status, body.error?.reason ?? body.error?.code]
const listed = async (run: string): Promise<any[]> => (await get(olga, `/runs/${run}/files`)).body.files

describe('the pages of a file of Word', () => {
  test('are shown as pictures without a download. It is printed once, however many look, and the list says from then on how many there are', async () => {
    const run = await aRun()
    const { id } = await writeIn(program, run, '# Claim')
    expect((await listed(run)).find((file) => file.id === id)).toMatchObject({ hasPictures: true, written: { version: 1, newer: null, madeFrom: null, holds: null, standsIn: false } })
    const all = await Promise.all([get(olga, `/files/${id}/pages`), get(anna, `/files/${id}/pages`), picture(olga, id, 2)])
    expect(all.slice(0, 2).map((one) => (one as { body: unknown }).body)).toEqual(Array(2).fill({ pages: [], count: 2, papers: [], isAway: false }))
    const shown = all[2] as Response
    expect([shown.status, shown.headers.get('content-type'), shown.headers.get('cache-control')]).toEqual([200, 'image/webp', 'no-store'])
    expect(printed).toHaveLength(1)
    expect(printed[0]).toStartWith('print application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect((await picture(olga, id, 3)).status).toBe(404)
    expect((await listed(run)).find((file) => file.id === id)).toMatchObject({ written: { holds: [{ what: 'pages', count: 2 }] } })
    expect(printed).toHaveLength(1)
  })

  test('are those of the PDF that was made of it, because that one goes out', async () => {
    const run = await aRun()
    answer = () => pages(3)
    const pdf = await writeIn(program, run, 'Dear all', { pdf: true })
    expect((await listed(run)).filter((file) => file.written)).toMatchObject([{ name: 'Letter.docx', written: { holds: [{ what: 'pages', count: 3 }] } }, { name: 'Letter.pdf', written: { madeFrom: pdf.madeFrom, holds: [{ what: 'pages', count: 3 }] } }])
    answer = () => pages(9)
    expect((await get(olga, `/files/${pdf.madeFrom}/pages`)).body.count).toBe(3)
    expect(printed).toHaveLength(1)
  })

  test('are there for a file that came in too, and for one with a password or without a printer there are none', async () => {
    const file = await handIn(program, 'contract.docx', wordFile({ body: p('Dear all') }))
    const run = (await runWith(program, file)).run
    expect(await listed(run)).toMatchObject([{ id: file.id, hasPictures: true, written: null }])
    expect((await get(olga, `/files/${file.id}/pages`)).body.count).toBe(2)
    answer = () => ({ ok: true, said: JSON.stringify({ ok: false, why: 'broken' }) })
    const broken = await writeIn(program, run, 'Another text', { name: 'Broken' })
    expect((await get(olga, `/files/${broken.id}/pages`)).body).toEqual({ pages: [], count: null, papers: [], isAway: false })
    const answered = await picture(olga, broken.id)
    expect(said({ status: answered.status, body: await answered.json() })).toEqual([404, 'no_picture'])
    // it is not tried again with each look
    expect(printed).toHaveLength(2)
    expect((await get(olga, `/files/${broken.id}/lines`)).body).toEqual({ lines: ['Another text'], isWhole: true })
  })

  test('while the service is away, the page says so and the text is there. When it is back, so are the pages', async () => {
    const run = await aRun()
    const { id } = await writeIn(program, run, 'While it is away')
    answer = () => { throw new Error('It is being started anew.') }
    // the Runtime itself is there, so this is no answer that says that it is not
    expect(await get(olga, `/files/${id}/pages`)).toMatchObject({ status: 200, body: { pages: [], count: null, papers: [], isAway: true } })
    const away = await picture(olga, id)
    expect([said({ status: away.status, body: await away.json() }), away.headers.get('retry-after')]).toEqual([[503, 'no_printer'], '15'])
    expect((await get(olga, `/files/${id}/lines`)).body.lines).toEqual(['While it is away'])
    answer = () => pages(2)
    expect((await get(olga, `/files/${id}/pages`)).body.count).toBe(2)
  })
})

describe('versions', () => {
  test('of a letter: the list has the last one, each is there with its number, and two of them are compared line by line', async () => {
    const run = await aRun()
    const letter = (days: number, more = '') => `# Claim 4711\n\nDear Ms Example,\n\nplease send the parts within ${days} days.\n${more}\n| Part | Count |\n| --- | --- |\n| Pump | 12 |\n\nKind regards`
    const first = await writeIn(program, run, letter(30))
    const second = await writeIn(program, run, letter(14, '\nWithout them we stop.\n'))
    expect((await listed(run)).filter((file) => file.written)).toMatchObject([{ id: second.id, written: { version: 2 } }])
    const versions = { versions: [{ id: second.id, version: 2, size: second.size, addedAt: expect.any(String), run }, { id: first.id, version: 1, size: first.size, addedAt: expect.any(String), run }], asked: [] }
    for (const { id } of [first, second]) expect((await get(olga, `/files/${id}/versions`)).body).toEqual(versions)
    // the older one says that there is a newer one, and it is still what it was
    expect((await get(olga, `/files/${first.id}`)).body.written).toMatchObject({ version: 1, newer: second.id })
    const compared = {
      before: { id: first.id, version: 1 }, after: { id: second.id, version: 2 }, changes: 1, more: 0, isOther: false, isWhole: true,
      parts: [
        { kind: 'same', lines: ['Claim 4711', 'Dear Ms Example,'] },
        { kind: 'changed', before: ['please send the parts within 30 days.'], after: ['please send the parts within 14 days.', 'Without them we stop.'], leftOut: 0 },
        { kind: 'same', lines: ['Part | Count', 'Pump | 12', 'Kind regards'] },
      ],
    }
    expect((await get(olga, `/files/${second.id}/compare?with=${first.id}`)).body).toEqual(compared)
    expect((await get(anna, `/files/${first.id}/compare?with=${second.id}`)).body).toEqual(compared)
  })

  test('two files that are no versions of each other are not compared, and one that somebody handed in has none', async () => {
    const [run, other] = [await aRun(), await aRun()]
    const { id } = await writeIn(program, run, 'One', { as: 'md' })
    const [beside, elsewhere] = [await writeIn(program, run, 'One', { as: 'md', name: 'Note' }), await writeIn(program, other, 'One', { as: 'md' })]
    for (const { id: with_ } of [beside, elsewhere]) expect(said(await get(olga, `/files/${id}/compare?with=${with_}`))).toEqual([400, 'other_file'])
    const [came] = await listed(run)
    expect((await get(olga, `/files/${came.id}/versions`)).body).toEqual({ versions: [], asked: [] })
    expect(said(await get(olga, `/files/${came.id}/compare?with=${came.id}`))).toEqual([400, 'other_file'])
    expect((await get(olga, `/files/${came.id}/lines`)).body).toEqual({ lines: ['Dear all'], isWhole: true })
  })

  test('the copy of a case has every version, with the one before', async () => {
    const run = await aRun()
    const files = [await writeIn(program, run, 'One', { as: 'txt' }), await writeIn(program, run, 'Two', { as: 'txt' })]
    const lines: any[] = []
    const { store, settings } = program.runtime
    await exportCase({ store, keys: settings.encryptionKeys }, { areaId: 'finance', caseId: files[0]!.caseId! }, (line) => void lines.push(JSON.parse(line)), async ({ id }, bytes) => `${id} ${Buffer.from(bytes)}`)
    expect(lines.filter(({ kind, version }) => kind === 'file' && version !== undefined)).toMatchObject(files.map(({ id }, n) => ({ id, version: n + 1, template: null, madeFrom: null, savedAs: `${id} ${['One', 'Two'][n]}\n` })))
  })
})

describe('who may see it', () => {
  test('whoever is asked to approve what is done with exactly this version sees it, its pages and the version before; the page says who is asked', async () => {
    const run = await aRun()
    const first = await writeIn(program, run, 'Within 30 days')
    const second = await writeIn(program, run, 'Within 14 days')
    for (const path of ['', '/versions', '/lines', '/pages', `/compare?with=${first.id}`]) expect(said(await get(lena, `/files/${second.id}${path}`))).toEqual([404, 'not_found'])
    const approval = await askApproval(program, { run, input: { letter: second.id } })
    expect((await get(lena, `/files/${second.id}/versions`)).body).toMatchObject({ versions: [{ version: 2 }, { version: 1 }], asked: [{ approval, role: 'approver' }] })
    // nobody is asked about the first one
    expect((await get(lena, `/files/${first.id}/versions`)).body.asked).toEqual([])
    expect((await get(lena, `/files/${second.id}/compare?with=${first.id}`)).body.changes).toBe(1)
    expect((await get(lena, `/files/${second.id}/pages`)).body.count).toBe(2)
    expect((await get(lena, `/approvals/${approval}`)).body.files).toMatchObject([{ name: 'letter.txt' }, { id: second.id, version: 2, newer: null, holds: [{ what: 'pages', count: 2 }], hasPictures: true }])
    await call(program, lena, 'POST', `${AREA}/approvals/${approval}/decide`, { answer: 'no', reason: 'Too early' })
    expect((await get(olga, `/files/${second.id}/versions`)).body.asked).toEqual([])
  })

  test('an approval that names the PDF is told at the file of Word too', async () => {
    const run = await aRun()
    const pdf = await writeIn(program, run, 'As a PDF', { pdf: true })
    const approval = await askApproval(program, { run, input: { letter: pdf.id } })
    for (const id of [pdf.id, pdf.madeFrom]) expect((await get(olga, `/files/${id}/versions`)).body.asked).toEqual([{ approval, role: 'approver' }])
  })

  test('nobody else hears that it is there, on none of the routes, and not in another area', async () => {
    const run = await aRun()
    const [first, second] = [await writeIn(program, run, 'One'), await writeIn(program, run, 'Two')]
    const nadia = await addPerson(program, 'Nadia', { finance: ['administrator'] })
    const outside = await addPerson(program, 'Omar', { sales: ['operator'] })
    for (const path of ['/versions', '/lines', '/pages', `/compare?with=${first.id}`]) {
      for (const caller of [nadia, bruno]) expect([path, ...said(await get(caller, `/files/${second.id}${path}`))]).toEqual([path, 404, 'not_found'])
      expect((await call(program, outside, 'GET', `/api/v1/areas/sales/files/${second.id}${path}`)).status).toBe(404)
      expect((await get(outside, `/files/${second.id}${path}`)).status).toBe(404)
    }
    expect(printed).toEqual([])
  })
})

describe('the text of a file', () => {
  test('is cut where a person would save the file, and nothing of it is a page of ours', async () => {
    const run = await aRun()
    const { id } = await writeIn(program, run, Array.from({ length: 2_500 }, (_, n) => `Line ${n}`).join('\n\n'), { as: 'txt' })
    const { body } = await get(olga, `/files/${id}/lines`)
    expect([body.lines.length, body.lines.at(-1), body.isWhole]).toEqual([2_000, 'Line 1999', false])
    const { id: page } = await writeIn(program, run, 'See <script>alert(1)</script>', { as: 'txt', name: 'Page' })
    const shown = await fetch(`${program.url}${AREA}/files/${page}/lines`, { headers: olga.headers })
    expect([shown.headers.get('content-type'), (await shown.json() as { lines: string[] }).lines]).toEqual([expect.stringContaining('application/json'), ['See <script>alert(1)</script>']])
  })

  test('of an archive there is none', async () => {
    const claim = await runWith(program, await handIn(program, 'claim.zip', zipFile([{ name: 'a.txt', bytes: 'Dear all' }])))
    expect(said(await get(olga, `/files/${claim.file}/lines`))).toEqual([404, 'not_readable'])
    expect(said(await get(olga, `/files/${claim.file}/versions`))).toEqual([200, undefined])
  })
})
