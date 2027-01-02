/**
 * Files to try a draft with (FIL-1), on PostgreSQL through platform-api with a made-up Runtime: who hands one in, how it reaches the Runtime
 * whose order names it and nobody else, and what becomes of it. What the Runtime does with it is
 * apps/agent-runtime/src/__tests__/tries-with-files.integration.ts. Run by `bun run test:platform studio/tries/__tests__/try-files` with TEST_DATABASE_URL.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { TRY_LIMITS } from '@nexgile/agent-spec/studio-link'
import { ORG_ROLES, STUDIO_TRIES_ROUTES, STUDIO_TRY_FILE_LIMITS as L, STUDIO_TRY_FILE_ROUTES, StudioKeptFile, StudioRuntimeMade, StudioTryLook, type StudioTryFile } from '@nexgile/platform-client'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'
import { MadeUpRuntime, madeUpResult, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'

setDefaultTimeout(120_000)
const DAY = 86_400_000
const FLAG = 'studio.gaps.fil'
const PDF = pdfFile([{ width: 1_000, height: 1_600, lines: ['Invoice 4711, sum 120.00 euros'] }])

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let editor: Person
let program: MadeUpRuntime
let projectId = ''
let n = 0

const at = (rest = '', project = projectId, orgId = A) => `/api/v1/orgs/${orgId}/studio/projects/${project}${rest}`
const refusal = (sent: { status: number; body: any }) => [sent.status, sent.body?.error?.code, sent.body?.error?.details?.reason ?? sent.body?.error?.details?.limit ?? sent.body?.error?.details?.flag ?? null]

async function connected(orgId = A, who: Person = c.members.A.admin): Promise<MadeUpRuntime> {
  const { pairing } = StudioRuntimeMade.parse((await w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/runtimes`, { name: `Plant ${++n}` })).body)
  const made = new MadeUpRuntime(w, w.clock)
  made.areas = [REAL_AREA, { ...TEST_AREA, files: true, code: 'on' }, { ...TEST_AREA, id: 'without', files: false, code: 'off' }, { ...TEST_AREA, id: 'older' }]
  expect((await made.pair(pairing.code, {}, `10.8.0.${n}`)).status).toBe(200)
  await made.news()
  return made
}
async function newProject(orgId = A, who = editor): Promise<string> {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/projects`, { title: 'Claims', files: [{ path: 'agents/reader.yaml', content: 'id: reader\n' }] })
  expect(res.status).toBe(201)
  return res.body.id
}
async function flag(on: boolean): Promise<void> {
  await w.t.admin`delete from feature_flags where key = ${FLAG}`
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${FLAG}, ${{ enabled: on, ...(on && { percent: 100 }) }}::jsonb, now(), 'test')`
  await w.deps.flags.refresh()
}
async function handIn(name: string, bytes: Uint8Array | string, { who = editor as Person | null, project = projectId, orgId = A, type = 'application/octet-stream' } = {}) {
  const answer = await w.fetch(`${BASE}${at(`/try-files?name=${encodeURIComponent(name)}`, project, orgId)}`, { method: 'POST', headers: { ...(who && authHeaders(who, new URL(BASE).origin)), 'content-type': type }, body: Buffer.from(bytes as Uint8Array) })
  const text = await answer.text()
  return { status: answer.status, text, body: JSON.parse(text) as any }
}
async function kept(name: string, bytes: Uint8Array | string, project = projectId): Promise<StudioKeptFile> {
  const { status, text, body } = await handIn(name, bytes, { project })
  expect([status, status === 201 ? '' : text]).toEqual([201, ''])
  return StudioKeptFile.parse(body)
}
const list = async (project = projectId) => STUDIO_TRY_FILE_ROUTES['studio.tryFiles.list'].response.parse((await w.call(c.members.A.viewer, 'GET', at('/try-files', project))).body).files
const ask = (over: object = {}, who = editor) => w.call(who, 'POST', at('/tries'), { runtimeId: program.id, area: TEST_AREA.id, version: 1, start: { kind: 'workflow', id: 'claim' }, models: [null], ...(!('from' in over) && { input: { note: 'n' } }), ...over })
async function running(over: object = {}) {
  const res = await ask(over)
  expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
  const id: string = STUDIO_TRIES_ROUTES['studio.tries.start'].response.parse(res.body).tries[0]!.id
  const order = (await program.news()).orders.find((one) => one.id === id)
  if (order?.do !== 'try') throw new Error('the Runtime did not get the try')
  return { id, order }
}
const done = async (id: string) => expect((await program.answer(id, { result: madeUpResult() })).status).toBe(200)
const digestOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const asInput = (file: string, name = 'invoice.pdf'): StudioTryFile => ({ path: ['invoice'], name, file })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'fil1')
  A = c.orgA.id
  editor = c.members.A.editor
  await flag(true)
  program = await connected()
  projectId = await newProject()
}, 120_000)
beforeEach(async () => {
  w.clock.now += 61_000
  await w.t.admin`delete from studio_runtime_orders`
  await program?.news()
})
afterAll(async () => {
  await w?.deps.studioLink.close()
  await w?.close()
}, 60_000)

test('its limits are those of the Runtime and of a test in a package', () => {
  expect([L.fileBytes, L.perInput, L.textChars]).toEqual([TRY_LIMITS.fileBytes, TRY_LIMITS.files, PACKAGE_LIMITS.documentText])
})

describe('who may do what', () => {
  test('whoever may change the package hands files in and deletes them; everybody sees their names; nobody of another organisation anything', async () => {
    const theirs = await newProject(c.orgB.id, c.members.B.editor)
    const mayEdit = (role: string) => role !== 'viewer'
    for (const role of ORG_ROLES) {
      const file = await kept(`secret of ${role}.pdf`, PDF)
      const who = c.members.A[role]
      expect([role, (await handIn('a.txt', 'x', { who })).status]).toEqual([role, mayEdit(role) ? 201 : 403])
      expect([role, (await w.call(who, 'GET', at('/try-files'))).status]).toEqual([role, 200])
      expect([role, (await w.call(who, 'GET', at(`/try-files/${file.id}/text`))).status]).toEqual([role, mayEdit(role) ? 200 : 403])

      const other = c.members.B[role]
      expect((await handIn('a.txt', 'x', { who: other })).status).toBe(404)
      for (const [method, path] of [['GET', at('/try-files')], ['GET', at(`/try-files/${file.id}/text`)], ['DELETE', at(`/try-files/${file.id}`)], ['GET', at(`/try-files/${file.id}/text`, theirs, c.orgB.id)], ['DELETE', at(`/try-files/${file.id}`, theirs, c.orgB.id)]] as const) {
        const answer = await w.call(other, method, path)
        expect([role, method, answer.status]).toEqual([role, method, !mayEdit(role) && path.includes(c.orgB.id) ? 403 : 404])
        expect(answer.text).not.toContain('secret of')
      }
      // in its own organisation, and of another project
      expect((await w.call(c.members.A.owner, 'DELETE', at(`/try-files/${file.id}`, await newProject()))).status).toBe(404)
      expect((await w.call(null, 'GET', at('/try-files'))).status).toBe(401)
      expect((await handIn('a.txt', 'x', { who: null })).status).toBe(401)
      expect([role, (await w.call(who, 'DELETE', at(`/try-files/${file.id}`))).status]).toEqual([role, mayEdit(role) ? 200 : 403])
      expect((await list()).some(({ id }) => id === file.id)).toBe(!mayEdit(role))
      w.clock.now += 61_000
    }
  })

  test('while the switch is off, nobody hands one in and no try takes one; a try without files is as before', async () => {
    const file = await kept('invoice.pdf', PDF)
    const { id } = await running()
    await flag(false)
    try {
      const off = [404, 403, 503]
      for (const answer of [await handIn('a.txt', 'x'), await w.call(editor, 'GET', at('/try-files')), await ask({ files: [asInput(file.id)] }), await ask({ files: [] }), await ask({ from: { tryId: id, step: 'read', files: [] } }), await w.call(editor, 'POST', at(`/tries/${id}/say`), { what: { do: 'answer', ask: 'x', answer: {}, files: [] } })]) {
        expect(off).toContain(answer.status)
        expect(refusal(answer).slice(1)).toEqual(['feature_disabled', FLAG])
      }
      expect((await ask()).status).toBe(201)
    } finally {
      await flag(true)
    }
  })
})

describe('handing in', () => {
  test('its name says what it is, on one line and without folders; the list has the newest first and says until when it is here', async () => {
    const project = await newProject()
    const first = await kept('C:\\Scans\\Rechnung „Müller“\n4711.PDF', PDF, project)
    expect(first).toEqual({ id: first.id, name: 'Rechnung „Müller“ 4711.PDF', type: 'application/pdf', bytes: PDF.length, addedBy: { id: editor.userId, name: expect.any(String) }, addedAt: new Date(w.clock.now).toISOString(), goneAt: new Date(w.clock.now + L.days * DAY).toISOString() })
    const second = await kept('damage.jpg', new Uint8Array([255, 216, 255]), project)
    expect((await list(project)).map(({ id, type }) => [id, type])).toEqual([[second.id, 'image/jpeg'], [first.id, 'application/pdf']])
    // whoever left is not named
    await w.t.admin`update objects set created_by = null where id = ${second.id}`
    expect((await list(project))[0]!.addedBy).toBeNull()
    const audits = await w.t.admin<Array<{ actor: string; class: string }>>`select actor_id as actor, details->>'class' as class from audit_events where action = 'object.uploaded' and target_id = ${first.id}`
    expect([...audits]).toEqual([{ actor: editor.userId, class: 'studio_try_file' }])
    // the log of the project says who put it there and who deleted it, and not what it was called
    expect((await w.call(c.members.A.owner, 'DELETE', at(`/try-files/${first.id}`, project))).status).toBe(200)
    const ofProject = await w.t.admin<Array<{ action: string; actor: string; details: unknown }>>`
      select action, actor_id as actor, details from audit_events where action like 'studio.try_file.%' and target_id = ${project} and details->>'fileId' = ${first.id} order by occurred_at, id`
    expect([...ofProject]).toEqual([
      { action: 'studio.try_file.added', actor: editor.userId, details: { fileId: first.id, sizeBytes: PDF.length } },
      { action: 'studio.try_file.deleted', actor: c.members.A.owner.userId, details: { fileId: first.id } },
    ])
  })

  test('an empty one, a too large one, a wrong type, no name, and one too many: refused, and nothing of it is here', async () => {
    const project = await newProject()
    expect([(await handIn('a.txt', '', { project })).status, (await handIn('a.txt', new Uint8Array(L.fileBytes + 1), { project })).status, (await handIn('a.txt', 'x', { project, type: 'text/plain' })).status, (await handIn('', 'x', { project })).status]).toEqual([400, 413, 415, 400])
    expect(await list(project)).toEqual([])

    const largest = await kept('large.bin', new Uint8Array(L.fileBytes), project)
    await w.t.admin`update objects set size_bytes = ${L.bytes - 3} where id = ${largest.id}`
    await kept('three.txt', 'abc', project)
    expect(refusal(await handIn('one-more.txt', 'x', { project }))).toEqual([422, 'limit_reached', 'studio_try_file_bytes'])
    await w.call(editor, 'DELETE', at(`/try-files/${largest.id}`, project))

    const more = Array.from({ length: L.files - 2 }, () => Bun.randomUUIDv7())
    await w.t.admin`
      insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, state, created_at, ready_at, expires_at)
      select id::uuid, ${A}, 'studio_try_file', 'objects', 'orgs/' || id, ${`studio_project:${project}`}, 'many.txt', 'application/octet-stream', 1, 'ready', now(), now(), now() + interval '30 days' from unnest(${w.t.admin.array(more)}::text[]) as id`
    await kept('last.txt', 'x', project)
    expect(refusal(await handIn('one-more.txt', 'x', { project }))).toEqual([422, 'limit_reached', 'studio_try_files'])
    expect(await list(project)).toHaveLength(L.files)
  })

  test('nobody gets it through the routes of objects', async () => {
    const { id } = await kept('invoice.pdf', PDF)
    for (const rest of ['', '/download-url']) expect((await w.call(editor, 'GET', `/api/v1/orgs/${A}/objects/${id}${rest}`)).status).toBe(404)
  })
})

describe('a try with files', () => {
  test('the Runtime hears of a made-up one all that there is of it, and of the other one its size and digest, and fetches it; the page gets both back', async () => {
    const file = await kept('invoice.pdf', PDF)
    const files: StudioTryFile[] = [asInput(file.id, 'another name.pdf'), { path: ['photos', 0], name: 'note.txt', text: 'A scratch.' }, { path: ['photos', 1], name: 'damage.jpg' }]
    const { id, order } = await running({ files })
    expect(order).toMatchObject({ input: { note: 'n' } })
    expect(order.files).toEqual([{ path: ['invoice'], name: 'invoice.pdf', kept: { id: file.id, bytes: PDF.length, digest: digestOf(PDF) } }, { path: ['photos', 0], name: 'note.txt', text: 'A scratch.' }, { path: ['photos', 1], name: 'damage.jpg' }])
    const got = await program.file(id, file.id)
    expect([got.status, got.headers.get('cache-control'), Buffer.from(got.bytes).equals(Buffer.from(PDF))]).toEqual([200, 'no-store', true])
    const typed = await w.call(c.members.A.viewer, 'GET', at(`/tries/${id}/input`))
    expect(STUDIO_TRIES_ROUTES['studio.tries.input'].response.parse(typed.body)).toEqual({ input: { note: 'n' }, files: [asInput(file.id), ...files.slice(1)] })
  })

  test('only a Runtime that works on this try gets it: not for another file, another try, another Runtime or a wrong signature, and not after the end', async () => {
    const [file, other] = [await kept('invoice.pdf', PDF), await kept('other.pdf', PDF)]
    const { id } = await running({ files: [asInput(file.id)] })
    const { id: without } = await running()
    const second = await connected()
    const stranger = await connected(c.orgB.id, c.members.B.admin)
    expect([
      (await program.file(id, other.id)).status, (await program.file(without, file.id)).status, (await program.file(Bun.randomUUIDv7(), file.id)).status,
      (await second.file(id, file.id)).status, (await stranger.file(id, file.id)).status, (await program.file(id, file.id, { signed: { path: `/orders/${id}/files/${other.id}` } })).status,
    ]).toEqual([404, 404, 404, 404, 404, 401])
    expect((await program.file(id, file.id)).status).toBe(200)
    await done(id)
    expect((await program.file(id, file.id)).status).toBe(404)
  })

  test('an answer to a question can have one, and the Runtime fetches that too', async () => {
    const file = await kept('letter.pdf', PDF)
    const { id } = await running()
    const answer = { do: 'answer', ask: 'q-1', answer: { note: 'from the shop' } }
    expect((await w.call(editor, 'POST', at(`/tries/${id}/say`), { what: { ...answer, files: [{ path: ['letter'], name: 'x', file: file.id }] } })).status).toBe(201)
    const { said } = await program.news({ busy: [id], heard: [] })
    expect(said).toEqual([{ order: id, number: 1, what: { ...answer, files: [{ path: ['letter'], name: 'letter.pdf', kept: { id: file.id, bytes: PDF.length, digest: digestOf(PDF) } }] } } as never])
    expect((await program.file(id, file.id)).status).toBe(200)
    const look = StudioTryLook.parse((await w.call(editor, 'GET', at(`/tries/${id}?after=0`))).body)
    expect(look.said[0]!.what).toEqual({ ...answer, files: [{ path: ['letter'], name: 'letter.pdf', file: file.id }] })
    for (const files of [[{ path: ['letter'], name: 'x', file: file.id, text: 'both' }], [{ path: [], name: 'x' }], 'none', [{ path: ['letter'], name: 'x', kept: { id: file.id, bytes: 1, digest: 'a'.repeat(64) } }]]) {
      expect((await w.call(editor, 'POST', at(`/tries/${id}/say`), { what: { ...answer, files } })).status).toBe(400)
    }
  })

  test('an event that somebody tells in place of the outside can bring one, and a step that only waits for a time none', async () => {
    const file = await kept('letter.pdf', PDF)
    const { id } = await running()
    const told = { do: 'go_on', step: 'news', brings: { note: 'by post' } }
    const say = (what: object) => w.call(editor, 'POST', at(`/tries/${id}/say`), { what })
    expect((await say({ ...told, files: [{ path: ['letter'], name: 'x', file: file.id }, { path: ['photos', 0], name: 'a.jpg' }] })).status).toBe(201)
    const kept1 = { path: ['letter'], name: 'letter.pdf', kept: { id: file.id, bytes: PDF.length, digest: digestOf(PDF) } }
    expect((await program.news({ busy: [id], heard: [] })).said).toEqual([{ order: id, number: 1, what: { ...told, files: [kept1, { path: ['photos', 0], name: 'a.jpg' }] } } as never])
    expect((await program.file(id, file.id)).status).toBe(200)
    expect((await say({ do: 'go_on', step: 'rest' })).status).toBe(201)
    expect((await program.news({ busy: [id], heard: [{ order: id, number: 1 }] })).said).toEqual([{ order: id, number: 2, what: { do: 'go_on', step: 'rest' } }] as never)
  })

  test('one that goes on from a step has the files of the first one, and the step can get another', async () => {
    const [file, better] = [await kept('invoice.pdf', PDF), await kept('better.pdf', PDF)]
    const { id: first } = await running({ files: [asInput(file.id)] })
    await done(first)
    const { id, order } = await running({ from: { tryId: first, step: 'read', input: {}, files: [asInput(better.id)] } })
    expect(order.files?.map(({ kept: one }) => one?.id)).toEqual([file.id])
    expect(order.from).toMatchObject({ order: first, step: 'read', input: {}, files: [{ kept: { id: better.id } }] })
    expect([(await program.file(id, file.id)).status, (await program.file(id, better.id)).status]).toEqual([200, 200])
    expect((await ask({ files: [], from: { tryId: first, step: 'read' } })).status).toBe(400)
  })

  test('an area that takes none, an older Runtime, a file of another project and one that is gone: each refusal says so', async () => {
    const file = await kept('invoice.pdf', PDF)
    const foreign = await kept('invoice.pdf', PDF, await newProject())
    expect(refusal(await ask({ area: 'without', files: [asInput(file.id)] }))).toEqual([409, 'conflict', 'files_not_taken'])
    expect(refusal(await ask({ area: 'older', files: [{ path: ['invoice'], name: 'a.txt', text: 'x' }] }))).toEqual([409, 'conflict', 'files_not_taken'])
    expect(refusal(await ask({ files: [asInput(foreign.id)] }))).toEqual([409, 'conflict', 'file_gone'])
    expect(refusal(await ask({ area: REAL_AREA.id, files: [asInput(file.id)] }))).toEqual([409, 'conflict', 'area_not_for_tests'])
    expect((await ask({ files: Array.from({ length: L.perInput + 1 }, (_, i) => ({ path: ['photos', i], name: 'a.jpg' })) })).status).toBe(400)

    const { id } = await running({ files: [asInput(file.id)] })
    expect((await w.call(editor, 'DELETE', at(`/try-files/${file.id}`))).status).toBe(200)
    // the Runtime says it to the person: the file was deleted between the start and its question for it
    expect((await program.file(id, file.id)).status).toBe(404)
    await done(id)
    expect(refusal(await ask({ from: { tryId: id, step: 'read' } }))).toEqual([409, 'conflict', 'file_gone'])
  })

  test('what a page is told of the areas', async () => {
    const { runtimes } = (await w.call(c.members.A.viewer, 'GET', `/api/v1/orgs/${A}/studio/runtimes`)).body
    const { areas } = runtimes.find(({ id }: { id: string }) => id === program.id)
    expect(areas.map(({ id, files, code }: { id: string; files: boolean; code: string }) => [id, files, code])).toEqual([[REAL_AREA.id, false, 'not_here'], ['try-out', true, 'on'], ['without', false, 'off'], ['older', false, 'not_here']])
  })
})

describe('the text of one, for a test', () => {
  const text = async (name: string, bytes: Uint8Array | string) => w.call(editor, 'GET', at(`/try-files/${(await kept(name, bytes)).id}/text`))
  test('a PDF is read; a table and a data file stay as they are, sign by sign', async () => {
    const pdf = await text('invoice.pdf', PDF)
    expect([pdf.status, pdf.body.name, pdf.body.text.trim()]).toEqual([200, 'invoice.pdf', 'Invoice 4711, sum 120.00 euros'])
    expect((await text('rows.csv', 'a;b\r\n1;2 *x*\r\n')).body.text).toBe('a;b\n1;2 *x*\n')
    expect((await text('one.json', '{ "a": "<b>" }')).body.text).toBe('{ "a": "<b>" }')
    expect((await text('page.html', '<h1>Returns</h1><script>steal()</script>')).body.text).not.toContain('steal')
  })
  test('a photo has none, and one that is too long is no text of a test', async () => {
    expect(refusal(await text('damage.jpg', new Uint8Array([255, 216, 255, 224])))).toEqual([422, 'document_unreadable', 'convert_error'])
    // of a file that is text already, and of one that is read
    for (const [name, page] of [['long.txt', (chars: number) => 'x'.repeat(chars)], ['long.html', (chars: number) => `<p>${'x'.repeat(chars)}</p>`]] as const) {
      expect((await text(name, page(L.textChars))).body.text.trim()).toHaveLength(L.textChars)
      expect(refusal(await text(name, page(L.textChars + 1)))).toEqual([422, 'limit_reached', 'studio_try_file_chars'])
    }
  })
})
