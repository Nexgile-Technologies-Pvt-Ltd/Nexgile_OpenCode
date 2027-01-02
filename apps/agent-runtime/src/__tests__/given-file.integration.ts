/** A file that a person gave with an answer: who can open it, what a browser gets, and what is left of it when it is lost or its case is deleted (#1656). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { moveRun, sha256, takeRole } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { askApproval, askQuestion, openRun } from './inbox-things.ts'
import { scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ parts: () => [] })
}, 30_000)
afterAll(() => t?.drop())

const AREA = '/api/v1/areas/finance'
const get = (caller: TestCaller, path: string) => call(program, caller, 'GET', `${AREA}${path}`)
const post = (caller: TestCaller, path: string, body?: unknown) => call(program, caller, 'POST', `${AREA}${path}`, body)
const person = (name: string, ...roles: string[]) => addPerson(program, name, { finance: roles })
const newRole = () => `lead-${crypto.randomUUID().slice(0, 8)}`
const open = (caller: TestCaller, file: string) => fetch(`${program.url}${AREA}/files/${file}/content`, { headers: caller.headers })
const statusesOf = (file: string, ...callers: TestCaller[]) => Promise.all(callers.map(async (caller) => [(await get(caller, `/files/${file}`)).status, (await open(caller, file)).status]))
const [SEES, NOTHING] = [[200, 200], [404, 404]]

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0, 0xff, 0x0a])
/** Mia is asked for a letter and gives one. */
async function given({ name = 'Vertrag „Müller“.pdf', type = 'application/pdf', bytes = PDF, isAnswered = true, run }: { name?: string; type?: string; bytes?: Uint8Array; isAnswered?: boolean; run?: string } = {}) {
  const role = newRole()
  const mia = await person('Mia', role)
  run ??= await openRun(program)
  const question = await askQuestion(program, { run, role })
  const { body } = await post(mia, `/questions/${question}/files?${new URLSearchParams({ field: 'letter', name, type })}`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
  const file = body.file.id as string
  if (isAnswered) expect((await post(mia, `/questions/${question}/answer`, { answer: { address: 'new', letter: file } })).body.outcome).toBe('taken')
  return { role, mia, run, question, file }
}

test('whoever sees the answer gets the file as it was given, with its name, and a browser only saves it', async () => {
  const { mia, file, question, role, run } = await given()
  expect((await get(mia, `/files/${file}`)).body).toEqual({ id: file, name: 'Vertrag „Müller“.pdf', type: 'application/pdf', size: PDF.length, givenBy: 'Mia', addedAt: expect.any(String), question, state: 'ready', received: PDF.length, digest: sha256(PDF), problem: null, linked: null, hasPassword: false, lock: null, papersLeft: null, lookedBy: null, madeBy: null, until: null, run, read: null, recognised: null, hasPictures: true, written: null, isShut: false, base: null })
  const response = await open(mia, file)
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF)
  expect(Object.fromEntries(['content-type', 'content-length', 'x-content-type-options', 'cache-control', 'content-security-policy', 'content-disposition'].map((name) => [name, response.headers.get(name)]))).toEqual({
    'content-type': 'application/octet-stream', 'content-length': String(PDF.length), 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'content-disposition': `attachment; filename="Vertrag _M_ller_.pdf"; filename*=UTF-8''Vertrag%20%E2%80%9EM%C3%BCller%E2%80%9C.pdf`,
  })
  // the roles that see every value, and those who could have answered
  expect(await statusesOf(file, await person('Olga', 'operator'), await person('Anna', 'auditor'), await person('Bob', role))).toEqual([SEES, SEES, SEES])
  // nobody else hears that it is there: another role, a role that builds, somebody of another area, and nobody at all
  expect(await statusesOf(file, await person('Bea', 'approver'), await person('Ben', 'builder'), await addPerson(program, 'Otto', { sales: ['operator', role] }))).toEqual([NOTHING, NOTHING, NOTHING])
  expect((await open({ id: '', headers: {} }, file)).status).toBe(401)
})

test('a name can hold anything, and none of it leaves the header', async () => {
  for (const [name, plain, whole] of [
    ['a"; filename="x.html', 'a_ filename_x.html', "a%3B%20filename%3Dx.html"],
    ['<img src=x>\r\nSet-Cookie: a=b.svg', '_img src_x_Set-Cookie_ a_b.svg', '%3Cimg%20src%3Dx%3ESet-Cookie%3A%20a%3Db.svg'],
    ['契約書.pdf', '___.pdf', '%E5%A5%91%E7%B4%84%E6%9B%B8.pdf'],
    ["it's (1)*.pdf", 'it_s _1__.pdf', 'it%27s%20%281%29%2A.pdf'],
  ] as const) {
    const { mia, file } = await given({ name, type: 'text/html', bytes: new TextEncoder().encode('<script>alert(1)</script>') })
    const response = await open(mia, file)
    expect([response.headers.get('content-disposition'), response.headers.get('content-type'), response.headers.get('set-cookie')]).toEqual([`attachment; filename="${plain}"; filename*=UTF-8''${whole}`, 'application/octet-stream', null])
  }
})

test('before the answer only the person who gave it opens it, and what did not get into the answer is nobody\'s business', async () => {
  const { mia, question, file, role } = await given({ isAnswered: false })
  const [olga, bob] = [await person('Olga', 'operator'), await person('Bob', role)]
  expect(await statusesOf(file, mia, bob, olga)).toEqual([SEES, NOTHING, NOTHING])
  // she had chosen the wrong one
  const { body } = await post(mia, `/questions/${question}/files?field=letter&name=right.pdf`, new Blob([PDF], { type: 'application/octet-stream' }))
  expect((await get(mia, `/questions/${question}`)).body.files).toMatchObject([{ id: file }, { id: body.file.id }])
  expect((await post(mia, `/questions/${question}/answer`, { answer: { address: 'new', letter: body.file.id } })).body.outcome).toBe('taken')
  for (const caller of [mia, bob, olga]) {
    expect(await statusesOf(body.file.id, caller)).toEqual([SEES])
    expect(await statusesOf(file, caller)).toEqual([NOTHING])
    expect((await get(caller, `/questions/${question}`)).body.files).toMatchObject([{ id: body.file.id }])
  }
  // somebody else was faster, without a file
  const other = await given({ isAnswered: false })
  const ben = await person('Ben', other.role)
  expect((await post(ben, `/questions/${other.question}/answer`, { answer: { address: 'old' } })).body.outcome).toBe('taken')
  expect(await statusesOf(other.file, other.mia, ben, olga)).toEqual([NOTHING, NOTHING, NOTHING])
})

test('whoever has to approve what is done with it opens it, and whoever is asked about it, also in a run inside of the first one', async () => {
  const { run, file } = await given()
  const inner = await openRun(program, { parentRunId: run, subject: 'the letter' })
  for (const where of [run, inner]) {
    const [approves, answers, neither] = [newRole(), newRole(), newRole()]
    const input = { invoice_id: 'INV-1', amount: '800.00', letter: file }
    await askApproval(program, { run: where, role: approves, requestKey: `book-${where}`, input })
    await askQuestion(program, { run: where, role: answers, requestKey: `check-${where}`, text: `Is this letter right? ${file}` })
    // it has nothing to do with the file
    await askApproval(program, { run: where, role: neither, requestKey: `other-${where}` })
    await askQuestion(program, { run: where, role: neither, requestKey: `else-${where}` })
    expect(await statusesOf(file, await person('Ada', approves), await person('Alf', answers), await person('Nia', neither))).toEqual([SEES, SEES, NOTHING])
  }
  // a case of its own that names the file opens nothing: anybody can write its number somewhere
  const elsewhere = newRole()
  await askApproval(program, { role: elsewhere, input: { invoice_id: file } })
  await askQuestion(program, { role: elsewhere, text: file })
  expect(await statusesOf(file, await person('Eve', elsewhere))).toEqual([NOTHING])
})

test('a case that asks 130 times about one list: whoever was asked first opens it too, and so does their stand-in and whoever has a question about it', async () => {
  const { run, file } = await given()
  const [first, standIn, asked, rest, neither] = [newRole(), newRole(), newRole(), newRole(), newRole()]
  await askApproval(program, { run, role: first, requestKey: 'first', input: { invoice_id: 'INV-0', list: file } })
  await askApproval(program, { run, role: newRole(), standIn, requestKey: 'second', input: { invoice_id: 'INV-00', list: file } })
  await t.owner`update approvals set stand_in_asked_at = now() where stand_in_role = ${standIn}`
  await askQuestion(program, { run, role: asked, requestKey: 'third', text: `Is this list right? ${file}` })
  for (let n = 1; n <= 130; n++) await askApproval(program, { run, role: rest, requestKey: `book-${n}`, input: { invoice_id: `INV-${n}`, list: file } })
  expect(await statusesOf(file, await person('Ada', first), await person('Sam', standIn), await person('Alf', asked), await person('Rob', rest), await person('Nia', neither))).toEqual([SEES, SEES, SEES, SEES, NOTHING])
}, 60_000)

test('the stand-in opens it when it is their turn, and a role that was taken away opens nothing any more', async () => {
  const { run, file } = await given()
  const [role, standIn] = [newRole(), newRole()]
  await askApproval(program, { run, role, standIn, input: { invoice_id: 'INV-1', letter: file } })
  const [ada, sam] = [await person('Ada', role), await person('Sam', standIn)]
  expect(await statusesOf(file, ada, sam)).toEqual([SEES, NOTHING])
  await program.runtime.store.inArea('finance', (tx) => takeRole(tx, { personId: ada.id, role }))
  expect(await statusesOf(file, ada)).toEqual([NOTHING])
})

test('a request so large that it lies in the object store opens the file when it names it, and only then', async () => {
  const { run, file } = await given()
  const [names, neither] = [newRole(), newRole()]
  const note = 'x'.repeat(300_000)
  await askApproval(program, { run, role: names, input: { note, letter: file } })
  await askQuestion(program, { run, role: names, text: `${note.slice(0, 19_000)} ${file}` })
  await askApproval(program, { run, role: neither, requestKey: 'other', input: { note } })
  // its title is not what the person has to look at
  await askApproval(program, { run, role: neither, requestKey: 'title', title: `Book ${file}` })
  expect(await statusesOf(file, await person('Ada', names), await person('Nia', neither))).toEqual([SEES, NOTHING])
})

test('a file that is lost, or is another one by now, says so and is never given out', async () => {
  const { mia, run, file } = await given({ bytes: new TextEncoder().encode(`only this one ${crypto.randomUUID()}`) })
  const { objects } = program.runtime.store
  const [row] = await t.owner<Array<{ digest: string }>>`select digest from question_files where id = ${file}`
  const key = `finance/runs/${run}/${row!.digest}`
  const lost = async () => {
    const response = await open(mia, file)
    expect([response.status, await response.json()]).toEqual([404, { error: { code: 'not_found', reason: 'file_lost', message: expect.stringContaining('not there any more as it was given'), requestId: expect.any(String) } }])
    // what it was is still known
    expect((await get(mia, `/files/${file}`)).status).toBe(200)
  }
  await objects.put(key, new TextEncoder().encode('another one'))
  await lost()
  expect(await objects.deleteUnder(`finance/runs/${run}/`)).toBe(1)
  await lost()
})

test('with the case, the file is gone', async () => {
  const { mia, run, file } = await given({ bytes: new TextEncoder().encode(`of this case ${crypto.randomUUID()}`) })
  const { store, clock, settings } = program.runtime
  const [row] = await t.owner<Array<{ digest: string }>>`select digest from question_files where id = ${file}`
  await store.inArea('finance', (tx) => moveRun(tx, run, { from: ['running'], to: 'done', at: new Date(), output: { inline: null } }))
  await deletePersonalData({ store, clock, keys: settings.encryptionKeys, engine: { forget: () => Promise.resolve(true) } }, 'finance', (await scopeOf(program, run)).caseId, { actor: { kind: 'system' }, reason: 'asked for' })
  expect(await statusesOf(file, mia, await person('Olga', 'operator'))).toEqual([NOTHING, NOTHING])
  expect(await store.objects.get(`finance/runs/${run}/${row!.digest}`)).toBeNull()
})

test('50 MB arrive as they were given', async () => {
  const bytes = new Uint8Array(50 * 1024 * 1024)
  for (let at = 0; at < bytes.length; at += 65_536) crypto.getRandomValues(bytes.subarray(at, at + 65_536))
  const { mia, file } = await given({ bytes })
  expect(sha256(new Uint8Array(await (await open(mia, file)).arrayBuffer()))).toBe(sha256(bytes))
}, 30_000)
