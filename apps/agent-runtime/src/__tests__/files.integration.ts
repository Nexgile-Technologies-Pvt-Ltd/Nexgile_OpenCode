/** Files that begin runs (FIL-1), in the running program: over the API, with a program that looks for viruses, to the end of the run. */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { TEST_VIRUS, testClamd, type TestScanner } from '@nexgile/agent-runtime/files/testing'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { getRun, listOpenInnerRuns, moveRun, sha256 } from '@nexgile/agent-runtime/store'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { askApproval, askQuestion, openRun } from './inbox-things.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const FIELDS = `    invoice: { type: string, format: file, title: Invoice, types: [application/pdf, "image/*"] }
    papers: { type: array, maxItems: 30, items: { type: string, format: file } }
`
const START = '- { id: by-hand, kind: manual, open_to: [role:clerk] }\n  - { id: from-shop, kind: api }\n  - { id: archived, kind: event, proof: access_key }'

let t: TestInstallation
let program: Program
let scanner: TestScanner
/** Another system that has files. */
let archive: ReturnType<typeof Bun.serve>
const asked: Array<{ path: string; key: string | null }> = []
let olga: TestCaller
let clara: TestCaller
let shop: TestCaller
beforeAll(async () => {
  scanner = await testClamd()
  archive = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => {
    const { pathname } = new URL(request.url)
    asked.push({ path: pathname, key: request.headers.get('x-key') })
    if (pathname === '/away.pdf') return new Response('', { status: 503 })
    return pathname.endsWith('.pdf') ? new Response(pdf(pathname) as Uint8Array<ArrayBuffer>) : new Response('', { status: 404 })
  } })
  const archives = `    connections:\n      archive: { kind: http, settings: { url: "http://127.0.0.1:${archive.port}", sign_in: { header: X-Key } }, secret: { env: ARCHIVE_KEY } }\n`
  t = await createInstallation((text) => text.replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin\n    features: [files]\n    files: { from: [archive], viruses: { clamd: "${scanner.address}" } }\n${archives}`), undefined, { off: ['event_addresses'] })
  program = await t.start({ env: { ...t.env, ARCHIVE_KEY: 'made-up-key' } })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  // a role that only the package names
  clara = await addPerson(program, 'Clara', { finance: ['clerk'] })
  shop = await addKey(program, 'finance', 'builder')
  await activate(program, workflow({ more: FIELDS, triggers: START }))
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await scanner?.close()
  await archive?.stop(true)
})

const pdf = (text = 'made up') => new TextEncoder().encode(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Note (${text}) >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`)
const bytesOf = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' })
const query = (values: object) => new URLSearchParams(Object.entries(values).map(([name, value]): [string, string] => [name, String(value)])).toString()
const handIn = (caller: TestCaller, bytes: Uint8Array, name = 'invoice.pdf', more: object = {}) => call(program, caller, 'POST', `${AREA}/files?${query({ name, ...more })}`, bytesOf(bytes))
const goOn = (caller: TestCaller, id: string, from: number, bytes: Uint8Array) => call(program, caller, 'PATCH', `${AREA}/files/${id}?from=${from}`, bytesOf(bytes))
const get = (caller: TestCaller, id: string) => call(program, caller, 'GET', `${AREA}/files/${id}`)
const open = (caller: TestCaller, id: string) => fetch(`${program.url}${AREA}/files/${id}/content`, { headers: caller.headers })
const start = (caller: TestCaller, input: object, headers: Record<string, string> = {}, more: object = {}) => call(program, caller, 'POST', `${AREA}/workflows/returns/runs`, { input: { order: crypto.randomUUID(), ...input }, ...more }, headers)
const reasonOf = ({ status, body }: { status: number; body: any }) => [status, body.error?.reason ?? body.error?.code]
const eventsOf = async (runId: string) => (await call(program, olga, 'GET', `${AREA}/runs/${runId}/events`)).body.events as Array<{ actor: object; event: Record<string, unknown>; values: string }>
const isDone = (runId: string) => until(`the end of ${runId}`, async () => (await call(program, olga, 'GET', `${AREA}/runs/${runId}`)).body.state === 'done')

describe('a file comes in', () => {
  test('in one request, and the answer says what a look into it has found', async () => {
    const bytes = pdf()
    const { status, body } = await handIn(shop, bytes, 'Rechnung „Müller“.exe')
    expect([status, body]).toEqual([201, {
      id: expect.stringMatching(/^file-[0-9a-f-]{36}$/), name: 'Rechnung „Müller“.exe', type: 'application/pdf', size: bytes.length, received: bytes.length, state: 'ready', digest: sha256(bytes), problem: null, hasPassword: false, isShut: false,
      lookedBy: 'ClamAV', givenBy: 'builder of finance', addedAt: expect.any(String), until: expect.any(String), question: null, run: null, read: null, recognised: null, madeBy: null, hasPictures: true, written: null, linked: null, lock: null, papersLeft: null,
    }])
    expect(Buffer.from(scanner.seen.at(-1)!).equals(Buffer.from(bytes))).toBe(true)
    // a day later it is gone
    expect((new Date(body.until).getTime() - new Date(body.addedAt).getTime()) / 3_600_000).toBeCloseTo(24, 1)
  })

  test('in parts, with a break in the middle: the sender asks how much is here, and goes on behind that', async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(65_000)).fill(65, 0, 100)
    const { body: begun } = await handIn(shop, new Uint8Array(), 'large.txt', { size: bytes.length, digest: sha256(bytes) })
    expect(begun).toMatchObject({ state: 'coming', received: 0, digest: null, lookedBy: null })
    expect((await goOn(shop, begun.id, 0, bytes.subarray(0, 20_000))).body).toMatchObject({ state: 'coming', received: 20_000 })
    // the line breaks after 10,000 more of 40,000 bytes
    await brokenLine(`${AREA}/files/${begun.id}?from=20000`, bytes.subarray(20_000, 30_000), 40_000)
    await until('what came through is kept', async () => (await get(shop, begun.id)).body.received === 30_000)
    expect(reasonOf(await goOn(shop, begun.id, 20_000, bytes.subarray(20_000)))).toEqual([409, 'other_place'])
    const { status, body } = await goOn(shop, begun.id, 30_000, bytes.subarray(30_000))
    expect([status, body.state, body.received, body.digest]).toEqual([200, 'ready', bytes.length, sha256(bytes)])
    const back = await open(shop, begun.id)
    expect([back.status, sha256(new Uint8Array(await back.arrayBuffer()))]).toEqual([200, sha256(bytes)])
    // the last bytes once more, because the answer to them did not arrive
    expect((await goOn(shop, begun.id, 30_000, bytes.subarray(30_000))).status).toBe(200)
    // or only the question whether that was all
    expect((await goOn(shop, begun.id, bytes.length, new Uint8Array())).body).toMatchObject({ id: begun.id, state: 'ready', received: bytes.length })
    expect(reasonOf(await goOn(shop, begun.id, bytes.length + 1, new Uint8Array()))).toEqual([409, 'other_place'])
    // and more than was said at the beginning
    const { body: short } = await handIn(shop, new Uint8Array(), 'short.txt', { size: 10 })
    expect(reasonOf(await goOn(shop, short.id, 0, new Uint8Array(11).fill(65)))).toEqual([400, 'more_than_said'])
  })

  test('what cannot come in is refused with a reason for each', async () => {
    expect(reasonOf(await handIn(shop, new Uint8Array()))).toEqual([400, 'file_empty'])
    expect(reasonOf(await handIn(shop, new Uint8Array(), 'a.pdf', { size: 50 * 1024 * 1024 + 1 }))).toEqual([413, 'file_too_large'])
    expect((await handIn(shop, new Uint8Array(), 'a.pdf', { size: 50 * 1024 * 1024 })).status).toBe(201)
    expect(reasonOf(await handIn(shop, pdf(), '../..//'))).toEqual([400, 'file_name'])
    for (const bad of [{ size: -1 }, { size: 'x' }, { size: 1.5 }, { digest: 'abc' }]) expect((await handIn(shop, pdf(), 'a.pdf', bad)).status).toBe(400)
    expect((await call(program, shop, 'POST', `${AREA}/files`, bytesOf(pdf()))).body.error.fields).toEqual([{ field: 'name', message: expect.any(String) }])
    expect((await call(program, shop, 'POST', `${AREA}/files?name=a.pdf`, { a: 1 })).status).toBe(415)
    expect((await handIn(shop, pdf(), 'a.pdf', { digest: '0'.repeat(64) })).body).toMatchObject({ state: 'refused', digest: null, problem: { code: 'changed' } })
    for (const id of [`file-${crypto.randomUUID()}`, 'nothing', '%00', 'a'.repeat(300)]) expect([400, 404]).toContain((await goOn(shop, id, 0, pdf())).status)
    expect((await call(program, shop, 'PATCH', `${AREA}/files/file-${crypto.randomUUID()}`, bytesOf(pdf()))).status).toBe(400)
  })

  test('who may start nothing hands in nothing, and nobody hears of the file of somebody else', async () => {
    const [ben, anna, sue] = [await addPerson(program, 'Bea', { finance: ['approver'] }), await addPerson(program, 'Anna', { finance: ['auditor'] }), await addPerson(program, 'Sue', { sales: ['operator'] })]
    for (const caller of [ben, anna, await addKey(program, 'finance', 'auditor')]) expect((await handIn(caller, pdf())).status).toBe(403)
    expect([(await handIn(sue, pdf())).status, (await handIn(NOBODY, pdf())).status]).toEqual([404, 401])
    // a role of a package that no start is open to: the answer does not say that others may
    const { status, body } = await handIn(await addPerson(program, 'Rita', { finance: ['cleaner'] }), pdf())
    expect([status, body.error]).toMatchObject([404, { code: 'not_found', message: 'There is no start and no agent here that is open to you.' }])
    // another site makes the browser of Olga send one
    expect((await handIn({ ...olga, headers: { ...olga.headers, origin: 'https://evil.example.com' } }, pdf())).status).toBe(403)

    const { body: file } = await handIn(clara, pdf())
    expect(file).toMatchObject({ state: 'ready', givenBy: 'Clara' })
    for (const caller of [olga, shop, ben, anna, sue]) expect([(await get(caller, file.id)).status, (await open(caller, file.id)).status]).toEqual([404, 404])
    for (const caller of [olga, shop]) expect([(await call(program, caller, 'DELETE', `${AREA}/files/${file.id}`)).status, (await goOn(caller, file.id, 0, pdf())).status]).toEqual([404, 404])
    expect((await call(program, clara, 'DELETE', `${AREA}/files/${file.id}`)).status).toBe(204)
    expect((await get(clara, file.id)).status).toBe(404)
  })

  test('in an area that does not have this part, there is nothing at these addresses, and a start takes any text in the field', async () => {
    const pete = await addPerson(program, 'Pete', { sales: ['operator'] })
    const there = '/api/v1/areas/sales'
    expect([await call(program, pete, 'POST', `${there}/files?name=a.pdf`, bytesOf(pdf())), await call(program, pete, 'PATCH', `${there}/files/x?from=0`, bytesOf(pdf())), await call(program, pete, 'DELETE', `${there}/files/x`)].map(({ status, body }) => [status, body.error.message])).toEqual(Array(3).fill([404, 'There is nothing at this address.']))
    const releaseId = await installedRelease(program, { files: packageOf(workflow({ more: FIELDS })) }, 'sales')
    await program.runtime.releases.activate({ areaId: 'sales', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    expect((await call(program, pete, 'POST', `${there}/workflows/returns/runs`, { input: { order: 'S-1', invoice: 'any text' } })).status).toBe(201)
  })
})

describe('a run begins with files', () => {
  test('with those of the caller, once for the same request; the record names each, and it belongs to the case', async () => {
    const [invoice, letter] = [(await handIn(shop, pdf('one'))).body, (await handIn(shop, new TextEncoder().encode('Dear all'), 'letter.txt')).body]
    const order = crypto.randomUUID()
    const begin = () => start(shop, { order, invoice: invoice.id, papers: [letter.id] }, { 'idempotency-key': `key of ${order}` })
    const answers = await Promise.all([begin(), begin(), begin()])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 201])
    const { runId } = answers[0]!.body
    expect(new Set(answers.map(({ body }) => body.runId))).toEqual(new Set([runId]))
    await isDone(runId)
    const [first, ...rest] = await eventsOf(runId)
    expect(first).toMatchObject({ event: { type: 'run.started', input: { order, invoice: invoice.id, papers: [letter.id] } } })
    expect(rest.filter(({ event }) => event.type === 'file.given').map(({ event }) => event)).toEqual([
      { type: 'file.given', v: 2, file: invoice.id, field: 'invoice', name: 'invoice.pdf', mediaType: 'application/pdf', size: invoice.size, digest: invoice.digest, lookedBy: 'ClamAV', link: null },
      { type: 'file.given', v: 2, file: letter.id, field: 'papers.1', name: 'letter.txt', mediaType: 'text/plain', size: 8, digest: letter.digest, lookedBy: 'ClamAV', link: null },
    ])
    // another run cannot have it, and nobody can take it away
    expect((await start(shop, { invoice: invoice.id })).body.error).toMatchObject({ reason: 'input_wrong', fields: [{ field: 'invoice', code: 'file_used' }] })
    expect(reasonOf(await call(program, shop, 'DELETE', `${AREA}/files/${invoice.id}`))).toEqual([409, 'file_used'])
  })

  test('the form of a start says how large a file can be and who looks for viruses; where the area takes no files, it says that', async () => {
    const formOf = async (caller: TestCaller) => (await call(program, caller, 'GET', `${AREA}/starts/orders.returns.by-hand/form`)).body.files
    expect([await formOf(olga), await formOf(clara)]).toEqual(Array(2).fill({ most: 25 * 1024 * 1024, ofArea: 50 * 1024 * 1024, together: null, lookedBy: 'ClamAV', links: [] }))
    const rolf = await addPerson(program, 'Rolf', { sales: ['operator'] })
    const releaseId = await installedRelease(program, { files: packageOf(workflow({ more: FIELDS })) }, 'sales')
    await program.runtime.releases.activate({ areaId: 'sales', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    expect((await call(program, rolf, 'GET', '/api/v1/areas/sales/starts/orders.returns.by-hand/form')).body.files).toBeNull()
  })

  test('from then on, those open a file who see what the run began with, whoever decides in the run, and whoever is asked something that names it', async () => {
    const { body: file } = await handIn(clara, pdf('of Clara'))
    const { body } = await start(clara, { invoice: file.id })
    await isDone(body.runId)
    const [anna, bob, ada, role] = [await addPerson(program, 'Anna', { finance: ['auditor'] }), await addPerson(program, 'Bob', { finance: ['builder'] }), await addPerson(program, 'Ada', { finance: ['administrator'] }), `lead-${crypto.randomUUID().slice(0, 8)}`]
    const [lena, other] = [await addPerson(program, 'Lena', { finance: [role] }), await addPerson(program, 'Dora', { finance: ['clerk'] })]
    const seen = async (caller: TestCaller) => [(await get(caller, file.id)).status, (await open(caller, file.id)).status]
    // Clara, because the run works in their name
    for (const caller of [olga, anna, clara, await addKey(program, 'finance', 'operator')]) expect(await seen(caller)).toEqual([200, 200])
    for (const caller of [bob, ada, lena, other, shop, await addPerson(program, 'Sue', { sales: ['operator', 'auditor'] })]) expect(await seen(caller)).toEqual([404, 404])
    const { store, clock, settings } = program.runtime
    const caseId = (await store.inArea('finance', (tx) => getRun(tx, body.runId)))!.caseId

    // a question shows its text and nothing that lies behind it
    const reader = await addPerson(program, 'Rita', { finance: [`${role}-2`] })
    await askQuestion(program, { run: body.runId, role: `${role}-2` })
    expect(await seen(reader)).toEqual([404, 404])
    await askQuestion(program, { run: body.runId, role: `${role}-2`, requestKey: 'names', text: `Is ${file.id} the right one?` })
    expect(await seen(reader)).toEqual([200, 200])

    // an approval rests on what the run knew. It shows with which files that began, also when its action does not name them
    const head = await addPerson(program, 'Hana', { finance: [`${role}-head`] })
    // in a run that this one has started: this one is over, so nothing waits in it any more
    // the package decides what a run inside of it gets, and so what its approvers see
    const inside = (input: JsonObject) => openRun(program, { parentRunId: body.runId, subject: 'the letter', input })
    const blind = await addPerson(program, 'Bo', { finance: [`${role}-blind`] })
    const without = await askApproval(program, { run: await inside({ order: 'A-1' }), role: `${role}-blind` })
    expect([await seen(blind), (await call(program, blind, 'GET', `${AREA}/approvals/${without}`)).body.files]).toEqual([[404, 404], []])
    const inner = await inside({ letter: file.id })
    const id = await askApproval(program, { run: inner, role, standIn: `${role}-head` })
    const approval = async (caller: TestCaller) => (await call(program, caller, 'GET', `${AREA}/approvals/${id}`)).body
    expect([await seen(lena), await seen(head), await seen(other)]).toEqual([[200, 200], [404, 404], [404, 404]])
    expect((await approval(lena)).files).toEqual([{ id: file.id, name: 'invoice.pdf', type: 'application/pdf', size: file.size, givenBy: 'Clara', lookedBy: 'ClamAV', read: null, recognised: null, madeBy: null, version: null, newer: null, holds: null, values: 'shown', hasPictures: true, papersLeft: null }])
    expect([(await approval(head)).values, (await approval(head)).files]).toEqual(['not_yet', []])
    const nora = await addPerson(program, 'Nora', { finance: [`${role}-self`] })
    const ofItself = await askApproval(program, { run: body.runId, role: `${role}-self` })
    expect([await seen(nora), (await call(program, nora, 'GET', `${AREA}/approvals/${ofItself}`)).body.files.map(({ id }: { id: string }) => id)]).toEqual([[200, 200], [file.id]])
    // what somebody else began has another file
    const { body: ofShop } = await handIn(shop, pdf('of the shop'))
    await isDone((await start(shop, { invoice: ofShop.id })).body.runId)
    expect((await get(lena, ofShop.id)).status).toBe(404)

    expect((await call(program, lena, 'POST', `${AREA}/approvals/${id}/hand-over`)).body.outcome).toBe('taken')
    expect([await seen(head), (await approval(head)).files.length]).toEqual([[200, 200], 1])
    const { body: said } = await call(program, head, 'POST', `${AREA}/approvals/${id}/decide`, { answer: 'yes' })
    expect(said.approval.decisions[0].saw).toContain(`\nBegan with the file: invoice.pdf, SHA-256 ${file.digest}`)
    expect((await get(olga, file.id)).body).toMatchObject({ run: body.runId, until: null, givenBy: 'Clara', question: null })
    const back = await open(olga, file.id)
    expect(Object.fromEntries(['content-type', 'content-disposition', 'x-content-type-options', 'cache-control'].map((name) => [name, back.headers.get(name)]))).toEqual({
      'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="invoice.pdf"; filename*=UTF-8''invoice.pdf`, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
    })

    // and with the personal data of the case, it is gone for all of them
    await store.inArea('finance', async (tx) => {
      for (const run of await listOpenInnerRuns(tx, body.runId)) await moveRun(tx, run, { from: ['running', 'waiting'], to: 'done', at: clock.now() })
    })
    await deletePersonalData({ store, clock, keys: settings.encryptionKeys, engine: program.runtime.engine }, 'finance', caseId, { actor: { kind: 'person', id: olga.id }, reason: 'Request 4' })
    for (const caller of [olga, anna, clara, lena, head, reader, nora]) expect(await seen(caller)).toEqual([404, 404])
    expect(await approval(head)).toMatchObject({ values: 'deleted', files: [], decisions: [{ person: 'Hana', saw: '' }] })
  })

  test('a file with a virus reaches no run, its bytes are gone, and the area says so', async () => {
    const infected = new Uint8Array([...pdf(), ...TEST_VIRUS])
    const { status, body } = await handIn(shop, infected)
    expect([status, body.state, body.problem.code, body.lookedBy]).toEqual([201, 'refused', 'virus', 'ClamAV'])
    expect(body.problem.message).toContain('Eicar')
    expect(reasonOf({ status: (await open(shop, body.id)).status, body: await (await open(shop, body.id)).json() })).toEqual([409, 'file_not_ready'])
    const refused = await start(shop, { invoice: body.id })
    expect([refused.status, refused.body.error.fields]).toEqual([400, [{ field: 'invoice', code: 'file_refused', message: body.problem.message }]])
    const { body: troubles } = await call(program, olga, 'GET', `${AREA}/troubles`)
    expect(troubles.troubles).toContainEqual(expect.objectContaining({ code: 'files.virus', about: { file: body.id } }))
    expect((await t.owner`select actor_kind, actor_id, details from area_events where type = 'file.refused' and details->>'file' = ${body.id}`)).toEqual([{ actor_kind: 'access_key', actor_id: shop.id, details: expect.objectContaining({ why: 'virus', lookedBy: 'ClamAV' }) }] as never)
  })

  test('while the program for viruses is away, files wait and no run begins with one; then both go on', async () => {
    scanner.says = 'ERROR'
    const { body } = await handIn(shop, pdf('waits'))
    expect([body.state, body.lookedBy]).toEqual(['waiting', null])
    const refused = await start(shop, { invoice: body.id })
    expect([...reasonOf(refused), refused.headers.get('retry-after')]).toEqual([503, 'files_wait', '10'])
    expect((await call(program, olga, 'GET', `${AREA}/troubles`)).body.troubles).toContainEqual(expect.objectContaining({ code: 'files.scanner_away' }))
    scanner.says = null
    expect((await start(shop, { invoice: body.id })).status).toBe(201)
    expect((await call(program, olga, 'GET', `${AREA}/troubles`)).body.troubles).not.toContainEqual(expect.objectContaining({ code: 'files.scanner_away' }))
  })

  test('30 files at once, each whole and in its place', async () => {
    const files = await Promise.all(Array.from({ length: 30 }, (_, n) => handIn(shop, pdf(`paper ${n}`), `paper-${n}.pdf`)))
    expect(files.map(({ body }) => body.state)).toEqual(Array(30).fill('ready'))
    const { status, body } = await start(shop, { papers: files.map(({ body }) => body.id) })
    expect(status).toBe(201)
    await isDone(body.runId)
    const given = (await eventsOf(body.runId)).filter(({ event }) => event.type === 'file.given')
    expect(given.map(({ event }) => [event.field, event.name])).toEqual(Array.from({ length: 30 }, (_, n) => [`papers.${n + 1}`, `paper-${n}.pdf`]))
    expect((await start(shop, { papers: files.map(({ body }) => body.id).concat('x') })).status).toBe(400)
  })
})

describe('a start that brings its files itself', () => {
  type Part = [name: string, value: string | File]
  const form = (caller: TestCaller, parts: Part[], headers: Record<string, string> = {}, workflowId = 'returns') => {
    const body = new FormData()
    for (const [name, value] of parts) body.append(name, value)
    return fetch(`${program.url}${AREA}/workflows/${workflowId}/runs/with-files`, { method: 'POST', headers: { ...caller.headers, ...headers }, body }).then(async (response) => ({ status: response.status, body: (await response.json()) as any }))
  }
  const paper = (name: string, text = name) => new File([pdf(text) as Uint8Array<ArrayBuffer>], name)
  const input = (values: object = {}): Part => ['input', JSON.stringify({ order: crypto.randomUUID(), ...values })]
  const unused = async () => ((await t.owner`select count(*)::int as count from files where run_id is null and state <> 'refused' and given_by = ${shop.id}`) as Array<{ count: number }>)[0]!.count

  test('in one request, whatever comes first, and the run has them', async () => {
    const { status, body } = await form(shop, [['invoice', paper('Größe „1“.pdf')], ['papers', paper('one.pdf')], input(), ['papers', new File(['Dear all'], 'letter.txt')], ['trigger', 'from-shop'], ['package', 'orders']])
    expect([status, body]).toEqual([201, { runId: expect.any(String), isNew: true }])
    await isDone(body.runId)
    expect((await eventsOf(body.runId)).filter(({ event }) => event.type === 'file.given').map(({ event }) => [event.field, event.name, event.mediaType, event.lookedBy])).toEqual([
      ['invoice', 'Größe „1“.pdf', 'application/pdf', 'ClamAV'], ['papers.1', 'one.pdf', 'application/pdf', 'ClamAV'], ['papers.2', 'letter.txt', 'text/plain', 'ClamAV'],
    ])
    const [first] = await eventsOf(body.runId)
    const { invoice } = (first!.event as { input: { invoice: string } }).input
    expect(sha256(new Uint8Array(await (await open(olga, invoice)).arrayBuffer()))).toBe(sha256(pdf('Größe „1“.pdf')))
  })

  test('keeps each digit of a long number in its input', async () => {
    const { status, body } = await form(shop, [['input', '{"order":1234567890123456789}'], ['invoice', paper('long.pdf')]])
    expect(status).toBe(201)
    await isDone(body.runId)
    expect((await eventsOf(body.runId))[0]!.event).toMatchObject({ input: { order: '1234567890123456789' } })
  })

  test('as curl writes it', async () => {
    const file = join(t.folder, 'invoice from curl.pdf')
    await Bun.write(file, pdf('curl'))
    const child = Bun.spawn(['curl', '-s', '--noproxy', '127.0.0.1', '-H', `Authorization: ${shop.headers.authorization}`, '--form-string', `input={"order":"${crypto.randomUUID()}"}`, '-F', `invoice=@${file}`, `${program.url}${AREA}/workflows/returns/runs/with-files`], { stdout: 'pipe' })
    const body = JSON.parse(await new Response(child.stdout).text())
    expect(body).toEqual({ runId: expect.any(String), isNew: true })
    await isDone(body.runId)
    expect((await eventsOf(body.runId)).find(({ event }) => event.type === 'file.given')!.event).toMatchObject({ name: 'invoice from curl.pdf', digest: sha256(pdf('curl')) })
  })

  test('the same request again, one after the other and at the same moment, is one run, and nothing lies around', async () => {
    const before = await unused()
    const parts: Part[] = [input(), ['invoice', paper('one.pdf')]]
    const headers = { 'idempotency-key': crypto.randomUUID() }
    const all = await Promise.all(Array.from({ length: 4 }, () => form(shop, parts, headers)))
    expect(all.map(({ status }) => status).toSorted()).toEqual([200, 200, 200, 201])
    expect(new Set([...all, await form(shop, parts, headers)].map(({ body }) => body.runId)).size).toBe(1)
    expect((await form(shop, [parts[0]!, ['invoice', paper('two.pdf')]], headers)).body.error).toMatchObject({ code: 'conflict', reason: 'other_input' })
    expect(await unused()).toBe(before)
  })

  test('says what is wrong, starts nothing, and keeps nothing', async () => {
    const before = await unused()
    const said = async (parts: Part[], caller = shop, workflowId?: string) => {
      const { status, body } = await form(caller, parts, {}, workflowId)
      return [status, body.error.reason ?? body.error.code, ...(body.error.fields ?? []).map(({ field, code }: { field: string; code?: string }) => `${field}: ${code}`)]
    }
    const one: Part = ['invoice', paper('one.pdf')]
    expect(await said([input(), one, ['invoice', paper('two.pdf')]])).toEqual([400, 'input_wrong', 'invoice: file_twice'])
    expect(await said([input(), ['order', paper('two.pdf')]])).toEqual([400, 'input_wrong', 'order: file_wrong'])
    expect(await said([input(), ['invoice', new File(['Dear all'], 'a.pdf')]])).toEqual([400, 'input_wrong', 'invoice: file_kind'])
    expect(await said([input(), ['invoice', new File([''], 'a.pdf')]])).toEqual([400, 'file_empty', 'invoice: file_empty'])
    expect(await said([input(), ['invoice', new File([pdf() as Uint8Array<ArrayBuffer>, TEST_VIRUS as Uint8Array<ArrayBuffer>], 'a.pdf')]])).toEqual([400, 'input_wrong', 'invoice: file_refused'])
    expect(await said([one])).toEqual([400, 'input_wrong', 'order: missing'])
    expect(await said([one, ['input', '{']])).toEqual([400, 'bad_request', 'input: undefined'])
    expect(await said([one, ['input', '[]']])).toEqual([400, 'bad_request', 'input: undefined'])
    expect(await said([one, input(), input()])).toEqual([400, 'bad_request', 'input: undefined'])
    expect(await said([one, ['order', 'A-1']])).toEqual([400, 'bad_request', 'order: undefined'])
    expect(await said([one, input(), ['trigger', 'nothing']])).toEqual([409, 'not_started_this_way'])
    expect(await said([one, input(), ['trigger', 'x'.repeat(1000)]])).toEqual([400, 'bad_request', 'trigger: undefined'])
    expect(await said([one, input()], shop, 'nothing')).toEqual([404, 'no_such_workflow'])
    expect(await said([input(), ...Array.from({ length: 51 }, (_, n): Part => ['papers', new File(['x'], `${n}.txt`)])])).toEqual([400, 'too_many_files'])
    expect(await said([one, ['input', JSON.stringify({ order: 'x'.repeat(1024 * 1024) })]])).toEqual([413, 'too_large'])
    expect(await unused()).toBe(before)

    const raw = (body: string, type: string) => call(program, shop, 'POST', `${AREA}/workflows/returns/runs/with-files`, new Blob([body], { type }))
    expect((await raw('{}', 'application/json')).status).toBe(415)
    expect(reasonOf(await raw('--x\r\n', 'multipart/form-data; boundary=x'))).toEqual([400, 'form_broken'])
    expect(reasonOf(await raw('x', 'multipart/form-data'))).toEqual([400, 'form_broken'])
    // a field for a file that nobody chose, as a browser sends it
    expect((await form(shop, [input(), ['invoice', new File([], '')]])).status).toBe(201)
  })

  test('a file larger than any is refused on its way', async () => {
    const huge = new Blob([pdf() as Uint8Array<ArrayBuffer>, new Uint8Array(50 * 1024 * 1024)])
    expect((await form(shop, [input(), ['papers', new File([huge], 'huge.pdf')]])).body.error).toMatchObject({ code: 'too_large', reason: 'file_too_large' })
  })

  test('is for whoever may start the workflow, and a line that breaks begins nothing', async () => {
    const parts = (): Part[] => [input(), ['invoice', paper('one.pdf')]]
    expect((await form(NOBODY, parts())).status).toBe(401)
    expect((await form(await addPerson(program, 'Bea', { finance: ['approver'] }), parts())).status).toBe(403)
    expect((await form(await addPerson(program, 'Sue', { sales: ['operator'] }), parts())).status).toBe(404)
    // the page of another site makes the browser of Olga send one: a form is what it can send without asking
    expect((await form(olga, parts(), { origin: 'https://evil.example.com' })).status).toBe(403)
    expect((await form(clara, parts())).status).toBe(201)

    const before = await unused()
    const { hostname, port } = new URL(program.url)
    await new Promise<void>((resolve, reject) => {
      const socket = connect(Number(port), hostname, () => {
        socket.write(`POST ${AREA}/workflows/returns/runs/with-files HTTP/1.1\r\nhost: ${hostname}\r\nauthorization: ${shop.headers.authorization}\r\ncontent-type: multipart/form-data; boundary=x\r\ncontent-length: 5000\r\n\r\n`)
        socket.write('--x\r\nContent-Disposition: form-data; name="invoice"; filename="a.pdf"\r\n\r\n%PDF-1.7 half of', () => setTimeout(() => socket.destroy(), 100))
      })
      socket.on('close', () => resolve()).on('error', reject)
    })
    await until('nothing of it is left', async () => (await unused()) === before)
  })
})

describe('an event that brings a file', () => {
  const send = (body: unknown, headers: Record<string, string> = {}) => call(program, shop, 'POST', '/api/v1/events/finance.orders.returns.archived', body, headers)
  const address = (path: string) => `http://127.0.0.1:${archive.port}${path}`

  test('by its address, with the sign-in of the connection that the area names, or in its own body', async () => {
    asked.length = 0
    const id = crypto.randomUUID()
    const event = { order: crypto.randomUUID(), invoice: address('/2026/A-17.pdf'), papers: [{ base64: Buffer.from('Dear all').toString('base64'), name: 'letter.txt' }] }
    const { status, body } = await send(event, { 'webhook-id': id })
    expect([status, body.isNew]).toEqual([202, true])
    await isDone(body.runId)
    expect((await eventsOf(body.runId)).filter(({ event }) => event.type === 'file.given').map(({ event }) => [event.field, event.name, event.digest, event.lookedBy])).toEqual([
      ['invoice', 'A-17.pdf', sha256(pdf('/2026/A-17.pdf')), 'ClamAV'], ['papers.1', 'letter.txt', sha256('Dear all'), 'ClamAV'],
    ])
    expect(asked).toEqual([{ path: '/2026/A-17.pdf', key: 'made-up-key' }])
    expect((await send(event, { 'webhook-id': id })).body).toEqual({ runId: body.runId, isNew: false })
    expect(asked).toHaveLength(1)
  })

  test('from anywhere else is refused, and nobody is asked', async () => {
    asked.length = 0
    for (const elsewhere of ['file:///etc/passwd', `http://localhost:${archive.port}/a.pdf`, 'http://127.0.0.1:1/a.pdf', `${program.url}/api/v1/areas/finance/runs`, 'http://169.254.169.254/latest/meta-data/']) {
      expect((await send({ order: 'A-1', invoice: elsewhere })).body.error).toMatchObject({ code: 'bad_request', reason: 'input_wrong', fields: [{ field: 'invoice', code: 'file_not_allowed' }] })
    }
    expect(asked).toEqual([])
    expect(reasonOf(await send({ order: 'A-1', invoice: address('/nothing') }))).toEqual([400, 'input_wrong'])
    const away = await send({ order: 'A-1', invoice: address('/away.pdf') })
    expect([...reasonOf(away), away.headers.get('retry-after')]).toEqual([503, 'files_wait', '10'])
    const { body } = await call(program, olga, 'GET', `${AREA}/troubles`)
    const said = body.troubles.filter(({ code, about }: any) => code === 'start.refused' && about.trigger === 'orders.returns.archived').map(({ message }: any) => message).join('\n')
    expect(said).toContain('"invoice": There is no file at this address. (not_found)')
    // an address can hold a key of its own, so it stands nowhere
    expect(said).not.toContain('127.0.0.1')
  })

  test('of 5 MB in its own body, and one byte more', async () => {
    const sized = (size: number) => ({ order: crypto.randomUUID(), papers: [{ base64: Buffer.concat([pdf(), Buffer.alloc(size - pdf().length)]).toString('base64'), name: 'large.pdf' }] })
    expect((await send(sized(5 * 1024 * 1024))).status).toBe(202)
    expect((await send(sized(5 * 1024 * 1024 + 1))).body.error).toMatchObject({ fields: [{ field: 'papers.0', code: 'file_too_large' }] })
    expect((await send({ order: 'A-1', note: 'x'.repeat(9 * 1024 * 1024) })).status).toBe(413)
    // where no files are taken, an event is as large as before
    expect((await call(program, NOBODY, 'POST', '/api/v1/events/sales.orders.returns.archived', { note: 'x'.repeat(1024 * 1024) })).status).toBe(413)
    expect((await call(program, NOBODY, 'POST', '/api/v1/events/finance.orders.returns.archived', { note: 'x'.repeat(1024 * 1024) })).status).toBe(401)
  })
})

test('the file that a person gives with an answer is looked into as well', async () => {
  const question = await askQuestion(program, { role: 'clerk' })
  const give = async (bytes: Uint8Array, type = 'application/pdf') => (await call(program, clara, 'POST', `${AREA}/questions/${question}/files?${query({ field: 'letter', name: 'letter.pdf', type })}`, bytesOf(bytes))).body
  const taken = await give(pdf('letter'), 'text/plain')
  expect([taken.outcome, taken.file.type]).toEqual(['taken', 'application/pdf'])
  const infected = await give(new Uint8Array([...pdf(), ...TEST_VIRUS]))
  expect([infected.outcome, infected.problem.code, infected.file]).toEqual(['refused', 'file_refused', null])
  scanner.says = 'ERROR'
  expect((await give(pdf())).problem.code).toBe('file_not_looked_at')
  scanner.says = null
})

test('a file whose later part is lost breaks the connection: nobody takes the beginning for the whole', async () => {
  const bytes = crypto.getRandomValues(new Uint8Array(2_500_000)).fill(65, 0, 100)
  const { body: file } = await handIn(shop, bytes, 'large.txt')
  expect(file).toMatchObject({ state: 'ready', received: bytes.length })
  const [row] = (await t.owner`select parts from files where id = ${file.id}`) as Array<{ parts: Array<[string, number]> }>
  expect(row!.parts.map(([, size]) => size)).toEqual([1_048_576, 1_048_576, 402_848])
  await rm(join(t.folder, 'objects', 'finance', 'files', file.id, row!.parts[1]![0]))
  expect(await open(shop, file.id).then(async (response) => (await response.arrayBuffer()).byteLength).catch(() => 'broken')).toBe('broken')
  await rm(join(t.folder, 'objects', 'finance', 'files', file.id), { recursive: true })
  expect(reasonOf({ status: (await open(shop, file.id)).status, body: await (await open(shop, file.id)).json() })).toEqual([404, 'file_lost'])
})

/** Sends a request that promises `length` bytes, and is gone after `bytes`. */
async function brokenLine(path: string, bytes: Uint8Array, length: number): Promise<void> {
  const { hostname, port } = new URL(program.url)
  await new Promise<void>((resolve, reject) => {
    const socket = connect(Number(port), hostname, () => {
      socket.write(`PATCH ${path} HTTP/1.1\r\nhost: ${hostname}\r\nauthorization: ${shop.headers.authorization}\r\ncontent-type: application/octet-stream\r\ncontent-length: ${length}\r\n\r\n`)
      socket.write(bytes, () => setTimeout(() => socket.destroy(), 100))
    })
    socket.on('close', () => resolve())
    socket.on('error', reject)
  })
}
