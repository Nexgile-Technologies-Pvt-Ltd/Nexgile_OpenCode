/**
 * STU-2 on PostgreSQL through platform-api: each route of Studio's projects for each role and for people of another organisation, and
 * what a page meets there: a place that two people changed, a save that arrives twice, a project deleted in another tab, a right lost a
 * minute ago, a large package. studio-store.integration.ts has the versions themselves.
 * Run by `bun run test:platform studio` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  ORG_ROLES, STUDIO_PROJECT_LIMITS as L, STUDIO_PROJECT_ROUTES, StudioFile, StudioFileList, StudioPackage, StudioProject, StudioProjectList, StudioSaveConflict, StudioSaved, StudioVersionDetail, StudioVersionList,
  type StudioFileInput,
} from '@nexgile/platform-client'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(120_000)

const origin = new URL(BASE).origin
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'stu2http')
  A = c.orgA.id
  B = c.orgB.id
}, 120_000)
// a person may change 60 things in a minute, and these tests are faster than a person
beforeEach(() => {
  w.clock.now += 61_000
})
afterAll(() => w?.close(), 60_000)

const projects = (orgId = A) => `/api/v1/orgs/${orgId}/studio/projects`
const at = (id: string, rest = '', orgId = A) => `${projects(orgId)}/${id}${rest}`
const BILL: StudioFileInput = { path: 'workflows/pay.yaml', content: '# How a bill is paid\nid: pay\ntitle: Pay\nlimit: 100\n' }

async function project(files: StudioFileInput[] = [BILL], who: Person = c.members.A.editor): Promise<string> {
  const made = await w.call(who, 'POST', projects(), { title: 'Bills', files })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return StudioProject.parse(made.body).id
}
const save = (id: string, body: unknown, who: Person = c.members.A.editor, headers?: Record<string, string>) => w.call(who, 'POST', at(id, '/versions'), body, headers)
const versionsOf = async (id: string) => StudioVersionList.parse((await w.call(c.members.A.viewer, 'GET', at(id, '/versions'))).body).versions
const newest = async (id: string) => StudioPackage.parse((await w.call(c.members.A.viewer, 'GET', at(id, `/versions/${(await versionsOf(id))[0]!.version}/package`))).body)

describe('who may do what', () => {
  type Call = { method: string; rest: (id: string) => string; body?: unknown; ok: number; writes?: true; deleted?: true }
  // the file of a version has tests of its own: as-file.integration.ts
  const CALLS: Record<Exclude<keyof typeof STUDIO_PROJECT_ROUTES, 'studio.versions.download'>, Call> = {
    'studio.projects.list': { method: 'GET', rest: () => '', ok: 200 },
    'studio.projects.create': { method: 'POST', rest: () => '', body: { title: 'New' }, ok: 201, writes: true },
    'studio.projects.get': { method: 'GET', rest: (id) => `/${id}`, ok: 200 },
    'studio.projects.update': { method: 'PATCH', rest: (id) => `/${id}`, body: { title: 'Renamed' }, ok: 200, writes: true },
    'studio.projects.delete': { method: 'DELETE', rest: (id) => `/${id}`, ok: 204, writes: true },
    'studio.projects.bringBack': { method: 'POST', rest: (id) => `/${id}/bring-back`, ok: 200, writes: true, deleted: true },
    'studio.versions.list': { method: 'GET', rest: (id) => `/${id}/versions`, ok: 200 },
    'studio.versions.sittings': { method: 'GET', rest: (id) => `/${id}/sittings`, ok: 200 },
    'studio.versions.save': { method: 'POST', rest: (id) => `/${id}/versions`, body: { base: 1, files: [{ path: 'agents/a.yaml', content: 'id: a\n' }] }, ok: 200, writes: true },
    'studio.versions.get': { method: 'GET', rest: (id) => `/${id}/versions/1`, ok: 200 },
    'studio.versions.files': { method: 'GET', rest: (id) => `/${id}/versions/1/files`, ok: 200 },
    'studio.versions.file': { method: 'GET', rest: (id) => `/${id}/versions/1/file?path=${encodeURIComponent(BILL.path)}`, ok: 200 },
    'studio.versions.package': { method: 'GET', rest: (id) => `/${id}/versions/1/package`, ok: 200 },
    'studio.versions.restore': { method: 'POST', rest: (id) => `/${id}/versions/1/restore`, body: { base: 1 }, ok: 200, writes: true },
    'studio.versions.compare': { method: 'GET', rest: (id) => `/${id}/compare?to=1`, ok: 200 },
  }

  for (const [route, call] of Object.entries(CALLS) as Array<[keyof typeof CALLS, Call]>) {
    test(`${route}: each role, another organisation 404, signed out 401`, async () => {
      const definition = STUDIO_PROJECT_ROUTES[route]
      expect(definition.method).toBe(call.method as never)
      const ready = async () => {
        const id = await project()
        if (call.deleted) expect((await w.call(c.members.A.editor, 'DELETE', at(id))).status).toBe(204)
        return id
      }
      const state = async (id: string) => (await w.t.admin`select title, version, deleted_at from studio_projects where id = ${id}`)[0]
      for (const role of ORG_ROLES) {
        const id = await ready()
        const before = await state(id)
        for (const orgId of [A, B]) {
          // a person of B: neither in A nor with A's project in their own organisation
          const foreign = await w.call(c.members.B[role], call.method, `${projects(orgId)}${call.rest(id)}`, call.body)
          if (orgId === A) expect([role, foreign.status]).toEqual([role, 404])
          else if (call.rest(id) === '') expect(foreign.text).not.toContain(id)
          else expect([role, foreign.status]).toEqual([role, call.writes && role === 'viewer' ? 403 : 404])
        }
        expect((await w.call(null, call.method, `${projects()}${call.rest(id)}`, call.body)).status).toBe(401)
        expect(await state(id)).toEqual(before)

        const mayNot = call.writes === true && role === 'viewer'
        const res = await w.call(c.members.A[role], call.method, `${projects()}${call.rest(id)}`, call.body)
        expect([role, res.status]).toEqual([role, mayNot ? 403 : call.ok])
        if (mayNot) expect(await state(id)).toEqual(before)
        else if (call.ok !== 204) definition.response.parse(res.body)
      }
    })
  }
})

describe('two people change the title of one project at the same moment', () => {
  const words = async (id: string) => (await w.t.admin`select title, description from studio_projects where id = ${id}`)[0]

  test('one of them is told what the other wrote, and nothing is overwritten in silence', async () => {
    const { admin, editor } = c.members.A
    const id = await project()
    const first = await words(id)
    const was = { title: first!.title as string }
    const [one, two] = await Promise.all([w.call(editor, 'PATCH', at(id), { title: 'Bills of Lena', was }), w.call(admin, 'PATCH', at(id), { title: 'Bills of Adam', was })])
    expect([one.status, two.status].sort()).toEqual([200, 409])
    const [kept, refused, mine] = one.status === 200 ? [one, two, 'Bills of Adam'] : [two, one, 'Bills of Lena']
    expect(refused.body.error).toMatchObject({ code: 'conflict', details: { reason: 'changed_meanwhile', now: { title: kept.body.title } } })
    expect(await words(id)).toEqual({ ...first, title: kept.body.title })
    // who has seen what stands there now may write over it
    expect((await w.call(admin, 'PATCH', at(id), { title: mine, was: { title: kept.body.title } })).status).toBe(200)
    expect(await words(id)).toMatchObject({ title: mine })
  })

  test('two different fields go together, a request that comes twice is no conflict, and a program that does not say what it saw writes as before', async () => {
    const { admin, editor } = c.members.A
    const id = await project()
    const first = await words(id)
    const title = { title: 'Bills of 2027', was: { title: first!.title as string } }
    const both = await Promise.all([w.call(editor, 'PATCH', at(id), title), w.call(admin, 'PATCH', at(id), { description: 'Who pays what', was: { description: first!.description as string } })])
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect((await w.call(editor, 'PATCH', at(id), title)).status).toBe(200)
    expect(await words(id)).toEqual({ title: 'Bills of 2027', description: 'Who pays what' })
    expect((await w.call(admin, 'PATCH', at(id), { title: 'Bills' })).status).toBe(200)
    expect(await words(id)).toMatchObject({ title: 'Bills' })
  })
})

describe('a project from the first save to the last', () => {
  test('is made, changed, read in each version, set back, deleted and brought back', async () => {
    const { owner, editor, viewer } = c.members.A
    const file = { path: 'skills/rechnung/SKILL.md', content: '\uFEFF---\r\nname: rechnung\r\n---\r\n# Prüfen 🧾\r\n' }
    const id = await project([BILL, file], owner)
    const saved = StudioSaved.parse((await save(id, { base: 1, message: 'Raise the limit', files: [{ ...BILL, content: BILL.content.replace('100', '250') }] })).body)
    expect(saved).toMatchObject({ saved: true, joined: null, version: { version: 2, basedOn: 1, message: 'Raise the limit', author: { id: editor.userId, name: expect.any(String) }, changedFiles: 1, files: 2 } })

    const get = async (rest: string) => (await w.call(viewer, 'GET', at(id, rest))).body
    expect(StudioPackage.parse(await get('/versions/1/package'))).toEqual({ version: 1, files: expect.arrayContaining([expect.objectContaining(BILL), expect.objectContaining(file)]) as never })
    expect(StudioFile.parse(await get(`/versions/2/file?path=${encodeURIComponent(file.path)}`)).content).toBe(file.content)
    expect(StudioFile.parse(await get(`/versions/2/file?path=${encodeURIComponent(BILL.path)}`)).content).toContain('limit: 250')
    expect(StudioFileList.parse(await get('/versions/2/files')).files.map((f) => f.path).sort()).toEqual([file.path, BILL.path].sort())
    expect(StudioVersionDetail.parse(await get('/versions/2')).changes).toEqual([{ path: BILL.path, change: 'changed' }])
    for (const missing of ['/versions/3', '/versions/3/files', '/versions/3/package', '/versions/1/file?path=agents/none.yaml']) expect([missing, (await w.call(viewer, 'GET', at(id, missing))).status]).toEqual([missing, 404])
    for (const odd of ['/versions/0', '/versions/x', '/versions/1.5', '/versions/1000001', '/versions?limit=0', '/versions?limit=501', '/versions?before=-1', '/sittings?limit=101', '/sittings?before=0', '/versions/1/file']) expect([odd, (await w.call(viewer, 'GET', at(id, odd))).status]).toEqual([odd, 400])

    expect(StudioSaved.parse((await w.call(editor, 'POST', at(id, '/versions/1/restore'), { base: 2, message: 'Back' })).body)).toMatchObject({ saved: true, version: { version: 3, restoredFrom: 1 } })
    expect((await newest(id)).files.find((f) => f.path === BILL.path)!.content).toBe(BILL.content)
    // pages of the list
    const first = StudioVersionList.parse(await get('/versions?limit=2'))
    expect([first.versions.map((v) => v.version), first.more]).toEqual([[3, 2], true])
    const second = StudioVersionList.parse(await get('/versions?limit=2&before=2'))
    expect([second.versions.map((v) => v.version), second.more]).toEqual([[1], false])

    expect(StudioProject.parse((await w.call(editor, 'PATCH', at(id), { title: 'Bills of 2027', description: 'Who pays what' })).body)).toMatchObject({ title: 'Bills of 2027', description: 'Who pays what', version: 3 })
    const list = async (query = '') => StudioProjectList.parse((await w.call(viewer, 'GET', `${projects()}${query}`)).body)
    expect(await list()).toMatchObject({ limit: L.projects })
    expect((await list()).projects.find((p) => p.id === id)).toMatchObject({ title: 'Bills of 2027' })
    expect((await w.call(editor, 'DELETE', at(id))).status).toBe(204)
    expect((await list()).projects.some((p) => p.id === id)).toBe(false)
    expect((await list('?deleted=true')).projects.find((p) => p.id === id)).toMatchObject({ deleted: { by: { id: editor.userId } } })
    expect(StudioProject.parse((await w.call(owner, 'POST', at(id, '/bring-back'))).body)).toMatchObject({ version: 3, deleted: null })
    expect((await versionsOf(id)).length).toBe(3)
  })

  test('nobody changes anything with a request that is not one: 400', async () => {
    const id = await project()
    for (const body of [
      {}, { base: 0 }, { base: '1' }, { base: 1, files: [{ path: BILL.path }] }, { base: 1, files: [{ path: '../secret.yaml', content: '' }] }, { base: 1, files: [{ path: '/etc/passwd', content: '' }] },
      { base: 1, files: [BILL, BILL] }, { base: 1, files: [BILL], deleted: [BILL.path] }, { base: 1, message: 'x'.repeat(L.message + 1) }, { base: 1, unknown: true }, { base: 1, files: [{ path: 'policies/a.cedar', content: 'a\u0000b' }] },
      { base: 1, files: [{ path: 'agents/🧾.yaml', content: 'id: a\n' }] }, { base: 1, files: [{ path: BILL.path, content: 'id: pay\n  title: Pay\n' }] },
    ]) {
      const res = await save(id, body)
      expect([JSON.stringify(body).slice(0, 80), res.status, res.body.error.code]).toEqual([JSON.stringify(body).slice(0, 80), 400, 'validation_failed'])
    }
    expect((await versionsOf(id)).length).toBe(1)
    for (const body of [{}, { title: '' }, { title: '   ' }, { title: 'x'.repeat(L.title + 1) }]) expect((await w.call(c.members.A.editor, 'POST', projects(), body)).status).toBe(400)
  })
})

describe('two people', () => {
  test('change the same field: the second gets 409 with both values, chooses, and nothing is lost', async () => {
    const { editor, admin } = c.members.A
    const id = await project()
    const mine = (limit: number, title = 'Pay') => ({ path: BILL.path, content: `# How a bill is paid\nid: pay\ntitle: ${title}\nlimit: ${limit}\n` })
    expect((await save(id, { base: 1, files: [mine(500)] }, admin)).status).toBe(200)
    const refused = await save(id, { base: 1, files: [mine(250, 'Pay a bill')] }, editor)
    expect([refused.status, refused.body.error.code]).toEqual([409, 'conflict'])
    expect(StudioSaveConflict.parse(refused.body.error.details)).toEqual({
      reason: 'same_place_changed', base: 1, currentVersion: 2, total: 1, conflicts: [{ file: BILL.path, path: ['limit'], what: 'value', base: 100, theirs: 500, mine: 250 }],
    })
    // the other field was not saved without the first one
    expect((await newest(id)).files[0]!.content).toBe(mine(500).content)
    // the person looks at version 2, keeps the colleague's limit and saves the title again
    expect((await save(id, { base: 2, files: [mine(500, 'Pay a bill')] }, editor)).status).toBe(200)
    expect((await newest(id)).files[0]!.content).toBe(mine(500, 'Pay a bill').content)
  })

  test('20 at the same moment, over HTTP: each change is in the last version', async () => {
    const steps = Array.from({ length: 20 }, (_, i) => `step-${i}`)
    const flow = (titles: string[]) => ({ path: 'workflows/all.yaml', content: `id: all\nsteps:\n${steps.map((s, i) => `  - id: ${s}\n    title: ${titles[i]}\n`).join('')}` })
    const before = steps.map(() => 'before')
    const id = await project([flow(before)])
    const people = Object.values(c.members.A).filter((p) => p !== c.members.A.viewer)
    const answers = await Promise.all(steps.map((_, i) => save(id, { base: 1, files: [flow(before.map((t, j) => (i === j ? `after ${i}` : t)))] }, people[i % people.length]!)))
    expect(answers.map((a) => a.status)).toEqual(steps.map(() => 200))
    expect((await newest(id)).files[0]!.content).toBe(flow(steps.map((_, i) => `after ${i}`)).content)
    expect((await versionsOf(id)).length).toBe(21)
  })
})

describe('what goes wrong on the way', () => {
  test('a save that arrives twice makes one version, and the second answer is the first one', async () => {
    const id = await project()
    const body = { base: 1, message: 'Once', files: [{ path: 'agents/a.yaml', content: 'id: a\n' }] }
    const key = { 'Idempotency-Key': crypto.randomUUID() }
    const first = await save(id, body, c.members.A.editor, key)
    // somebody else goes on in between
    expect((await save(id, { base: 2, files: [{ path: 'agents/a.yaml', content: 'id: a\ntitle: Later\n' }] }, c.members.A.admin)).status).toBe(200)
    const again = await save(id, body, c.members.A.editor, key)
    expect([first.status, again.status, again.body]).toEqual([200, 200, first.body])
    expect((await versionsOf(id)).map((v) => v.version)).toEqual([3, 2, 1])
    // the same key for another change is a mistake of the page
    const reused = await save(id, { ...body, message: 'Twice' }, c.members.A.editor, key)
    expect([reused.status, reused.body.error.details.reason]).toEqual([409, 'idempotency_key_reused'])
    // both at the same moment, before the first one is answered
    const twice = { base: 3, files: [{ path: 'agents/b.yaml', content: 'id: b\n' }] }
    const sameKey = { 'Idempotency-Key': crypto.randomUUID() }
    const both = await Promise.all([save(id, twice, c.members.A.editor, sameKey), save(id, twice, c.members.A.editor, sameKey)])
    expect(both.filter((answer) => answer.status === 200).length).toBeGreaterThan(0)
    for (const answer of both) if (answer.status === 200) expect(answer.body).toMatchObject({ version: { version: 4 } })
    else expect([answer.status, answer.body.error.details.reason]).toEqual([409, 'idempotency_in_progress'])
    expect((await versionsOf(id)).length).toBe(4)

    const made = { title: 'Clicked twice', files: [BILL] }
    const makeKey = { 'Idempotency-Key': crypto.randomUUID() }
    const [one, two] = [await w.call(c.members.A.editor, 'POST', projects(), made, makeKey), await w.call(c.members.A.editor, 'POST', projects(), made, makeKey)]
    expect([one.status, two.status, two.body.id]).toEqual([201, 201, one.body.id])
  })

  test('the answer never arrived and the page has no key: the same save again finds its change saved', async () => {
    const id = await project()
    const body = { base: 1, files: [{ ...BILL, content: BILL.content.replace('100', '90') }] }
    expect((await save(id, body)).body).toMatchObject({ saved: true, version: { version: 2 } })
    expect((await save(id, body)).body).toMatchObject({ saved: false, version: { version: 2 } })
    expect((await versionsOf(id)).length).toBe(2)
  })

  test('the connection breaks after the save and before the answer: the version is there once, and the page gets its answer the second time', async () => {
    const id = await project()
    const { editor } = c.members.A
    // the app behind a real socket, which holds each answer back until the test lets it go
    let saved = 0
    let release: () => void = () => {}
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(request) {
        const url = new URL(request.url)
        const answer = await w.fetch(`${origin}${url.pathname}`, { method: request.method, headers: request.headers, body: await request.text() })
        saved += 1
        await new Promise<void>((resolve) => (release = resolve))
        return answer
      },
    })
    try {
      const body = JSON.stringify({ base: 1, message: 'Sent once', files: [{ path: 'agents/a.yaml', content: 'id: a\n' }] })
      const key = crypto.randomUUID()
      const headers = { ...authHeaders(editor, origin), 'content-type': 'application/json', 'Idempotency-Key': key }
      const page = new AbortController()
      const lost = fetch(`http://127.0.0.1:${server.port}${at(id, '/versions')}`, { method: 'POST', headers, body, signal: page.signal }).catch((error: Error) => error.name)
      while (saved === 0) await Bun.sleep(5)
      page.abort()
      expect(await lost).toBe('AbortError')
      release()
      expect((await versionsOf(id)).map((v) => v.version)).toEqual([2, 1])
      const again = await save(id, JSON.parse(body), editor, { 'Idempotency-Key': key })
      expect([again.status, again.headers.get('idempotent-replayed'), again.body.version.version, again.body.saved]).toEqual([200, 'true', 2, true])
      expect((await versionsOf(id)).length).toBe(2)
    } finally {
      release()
      await server.stop(true)
    }
  })

  test('the project was deleted in another tab: 404 says so and by whom; brought back, the same save goes through', async () => {
    const id = await project()
    expect((await w.call(c.members.A.admin, 'DELETE', at(id))).status).toBe(204)
    const body = { base: 1, files: [{ path: 'agents/a.yaml', content: 'id: a\n' }] }
    const refused = await save(id, body)
    expect([refused.status, refused.body.error.code]).toEqual([404, 'not_found'])
    expect(refused.body.error.details).toMatchObject({ reason: 'project_deleted', deleted: { by: { id: c.members.A.admin.userId } } })
    for (const rest of ['', '/versions', '/versions/1', '/versions/1/files', '/versions/1/package']) expect([rest, (await w.call(c.members.A.viewer, 'GET', at(id, rest))).status]).toEqual([rest, 404])
    expect((await w.call(c.members.A.admin, 'DELETE', at(id))).status).toBe(404)
    // another organisation learns nothing of it
    const foreign = await w.call(c.members.B.owner, 'GET', at(id, '', B))
    expect([foreign.status, foreign.body.error.details ?? null]).toEqual([404, null])
    expect((await w.call(c.members.A.editor, 'POST', at(id, '/bring-back'))).status).toBe(200)
    expect((await save(id, body)).body).toMatchObject({ saved: true, version: { version: 2 } })
  })

  test('the right was lost a minute ago: 403 as a viewer, 404 as nobody, and the change is not saved', async () => {
    const id = await project()
    const person = await w.signIn(uniqueEmail('stu2-left'))
    await addMember(w, A, person, 'editor')
    const change = (n: number) => ({ base: n, files: [{ path: 'agents/a.yaml', content: `id: a\nn: ${n}\n` }] })
    expect((await save(id, change(1), person)).status).toBe(200)
    expect((await w.call(c.members.A.owner, 'PATCH', `/api/v1/orgs/${A}/members/${person.userId}`, { role: 'viewer' })).status).toBe(200)
    expect((await save(id, change(2), person)).status).toBe(403)
    expect((await w.call(person, 'GET', at(id))).status).toBe(200)
    expect((await w.call(c.members.A.owner, 'DELETE', `/api/v1/orgs/${A}/members/${person.userId}`)).status).toBe(204)
    expect((await save(id, change(2), person)).status).toBe(404)
    // the version stays the person's
    expect((await versionsOf(id)).map((v) => [v.version, v.author?.id])).toEqual([[2, person.userId], [1, c.members.A.editor.userId]])
  })
})

describe('large packages', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `agents/agent-${String(i).padStart(4, '0')}.yaml`, content: `id: agent-${i}\ntitle: Agent ${i}\n${'# a line of a comment\n'.repeat(60)}` }))

  test('200 files, one changed: under 300 ms, over HTTP', async () => {
    const files = many(200)
    const id = await project(files)
    const times: number[] = []
    for (let base = 1; base <= 10; base++) {
      const started = performance.now()
      const res = await save(id, { base, files: [{ path: files[7]!.path, content: `id: agent-7\nround: ${base}\n` }] })
      times.push(performance.now() - started)
      expect(res.body).toMatchObject({ saved: true, version: { version: base + 1, changedFiles: 1, files: 200 } })
    }
    console.log(`[studio] 200 files, one changed: ${times.map((t) => t.toFixed(0)).join(', ')} ms`)
    expect(times.sort((a, b) => a - b)[5]!).toBeLessThan(300)
  })

  test('2,000 files in one save; one more is refused with the limit', async () => {
    const id = await project([])
    const files = many(L.files)
    expect((await save(id, { base: 1, files })).body).toMatchObject({ saved: true, version: { files: 2_000, changedFiles: 2_000 } })
    expect((await newest(id)).files.length).toBe(2_000)
    const more = await save(id, { base: 2, files: [{ path: 'agents/one-more.yaml', content: 'id: one-more\n' }] })
    expect([more.status, more.body.error.code, more.body.error.details.limit]).toEqual([422, 'limit_reached', 'studio_files_per_package'])
    // one goes, one comes
    expect((await save(id, { base: 2, files: [{ path: 'agents/one-more.yaml', content: 'id: one-more\n' }], deleted: [files[0]!.path] })).body).toMatchObject({ saved: true, version: { files: 2_000 } })
  })

  test('a request over the limit of bytes is 413', async () => {
    const res = await save(await project([]), { base: 1, files: Array.from({ length: 34 }, (_, i) => ({ path: `policies/p-${i}.cedar`, content: 'x'.repeat(1024 * 1024) })) })
    expect(res.status).toBe(413)
  })
})
