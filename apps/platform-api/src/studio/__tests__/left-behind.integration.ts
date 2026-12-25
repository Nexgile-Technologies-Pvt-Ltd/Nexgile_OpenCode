/**
 * One Admin did everything in a project, and leaves the organisation in the middle of it: what they approved, started, made and connected
 * goes on without them, and no answer of Studio names them. Run by `bun run test:platform studio/__tests__/left-behind`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_TRIES_ROUTES, type StudioFileInput } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../test/helpers/two-orgs.ts'
import { gitWorld, type GitWorld } from '../git/__tests__/git-world.ts'
import { ENTRIES, releasesWorld, reportOf, type ReleasesWorld } from '../releases/__tests__/releases-world.ts'
import { closeReleaseThreads } from '../releases/threads.ts'
import { MadeUpRuntime, TEST_AREA } from '../runtimes/__tests__/made-up-runtime.ts'

setDefaultTimeout(60_000)

describe('releases, tests, tries and a Runtime', () => {
  let r: ReleasesWorld
  let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
  beforeAll(async () => {
    r = await releasesWorld('behind')
    ;({ A } = r.m.c.members)
  })
  afterAll(async () => {
    closeReleaseThreads()
    await r?.m.w.deps.studioLink.close()
    await r?.m.w.close()
  })

  test('go on without the Admin who made and started all of it', async () => {
    const { w, c } = r.m
    const org = `/api/v1/orgs/${c.orgA.id}`
    const ok = async (who: Person, method: string, path: string, body?: unknown, status = 200) => {
      const answer = await w.call(who, method, `${org}${path}`, body)
      expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
      return answer.body
    }
    const dora = await w.signIn(`dora-${Date.now().toString(36)}@acme.test`)
    await addMember(w, c.orgA.id, dora, 'admin')
    await w.t.admin`update users set display_name = 'Dora Departs' where id = ${dora.userId}`

    // the key, the Runtime, the approvals of the map, a try and the tests: everything is hers
    await ok(dora, 'POST', '/studio/signing/key', { heldBy: 'studio', name: 'Acme releases', instead: null })
    const { pairing } = await ok(dora, 'POST', '/studio/runtimes', { name: 'Test machine' }, 201)
    const runtime = new MadeUpRuntime(w, w.clock)
    expect((await runtime.pair(pairing.code)).status).toBe(200)
    await runtime.news()
    const id = await r.m.project()
    for (const key of ENTRIES) await r.m.approve(id, key, dora)
    await r.m.approve(id, 'action/book-refund', A.owner)
    const { version, files } = await r.files(id)
    const place = { runtimeId: runtime.id, area: TEST_AREA.id }
    await ok(dora, 'POST', `/studio/projects/${id}/test-runs`, { version, ...place }, 201)
    const tries = STUDIO_TRIES_ROUTES['studio.tries.start'].response.parse(await ok(dora, 'POST', `/studio/projects/${id}/tries`, { version, ...place, start: { kind: 'workflow', id: 'refund' }, input: { letter: 'Please' }, models: [null] }, 201)).tries
    const { orders } = await runtime.news()
    expect(orders.map((order) => order.do).sort()).toEqual(['tests', 'try'])

    await ok(A.owner, 'DELETE', `/members/${dora.userId}`, undefined, 204)
    expect((await w.call(dora, 'GET', `${org}/studio/projects/${id}`)).status).toBe(404)

    // the Runtime goes on: it is still known, and what it was told to do counts
    const tests = orders.find((order) => order.do === 'tests')!
    const report = await reportOf(files, { at: new Date(w.clock.now) })
    expect((await runtime.answer(tests.id, { result: { report: new TextDecoder().decode(report) } })).status).toBe(200)
    expect((await r.page(id)).tests.last).toMatchObject({ state: 'done' })
    // her approvals of the map count, and so does her key
    expect(await r.missing(id)).toEqual([])
    const release = await r.ask(id)
    await r.approve(id, release.id, A.admin)
    expect(await r.sign(id, release.id)).toMatchObject({ state: 'published' })
    expect((await runtime.news()).releases ?? null).not.toBeUndefined()

    // nobody reads her name any more
    expect(await r.m.entry(id, 'action/book-refund')).toMatchObject({ approved: { by: { id: A.owner.userId }, others: [{ id: dora.userId, name: null }], note: null } })
    const pages = ['/studio', '/studio/runtimes', '/studio/signing', ...['', '/versions', '/map', '/map/entries/action/book-refund', '/release', '/releases', `/releases/${release.id}`, '/tries', `/tries/${tries[0]!.id}`, '/tests'].map((rest) => `/studio/projects/${id}${rest}`)]
    const read: Array<{ page: string; status: number; names: string[] }> = []
    for (const page of pages) {
      const { status, text } = await w.call(A.admin, 'GET', `${org}${page}`)
      read.push({ page, status, names: ['Dora', dora.email].flatMap((name) => (text.includes(name) ? [text.slice(text.indexOf(name) - 120, text.indexOf(name) + 60)] : [])) })
    }
    expect(read.filter(({ status, names }) => status !== 200 || names.length > 0)).toEqual([])
  })
})

describe('the folder in a repository', () => {
  let g: GitWorld
  beforeAll(async () => { g = await gitWorld('behind-git') }, 180_000)
  afterAll(() => g?.close(), 60_000)

  test('stays in step both ways when whoever connected it has left', async () => {
    const file = (path: string, content: string): StudioFileInput => ({ path, content })
    const id = await g.project([file('agents/reader.yaml', 'id: reader\ntitle: Reader\n')])
    const { admin, owner } = g.c.members.A
    expect((await g.connect(id, { folder: 'agents/behind' }, admin)).status).toBe(200)
    await g.work()
    expect((await g.w.call(owner, 'DELETE', `/api/v1/orgs/${g.A}/members/${admin.userId}`)).status).toBe(204)
    await g.save(id, [file('agents/reader.yaml', 'id: reader\ntitle: Reader of letters\n')])
    await g.work()
    expect(g.folder('agents/behind')['agents/reader.yaml']).toContain('Reader of letters')
    await g.push({ 'agents/behind/agents/reader.yaml': 'id: reader\ntitle: From Git\n' })
    await g.work()
    expect((await g.files(id))['agents/reader.yaml']).toContain('From Git')
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null })
  })
})
