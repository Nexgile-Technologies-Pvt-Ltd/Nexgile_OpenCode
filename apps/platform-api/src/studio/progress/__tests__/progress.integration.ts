/**
 * The five steps of a project on PostgreSQL through platform-api (docs/agents/projects.md, "The five steps"): what is done after each thing
 * that people do, what a change takes back, and what the release page and the list say about the same project.
 * Run by `bun run test:platform studio/progress` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioProgressList, type StudioProgress } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { DAY, ENTRIES, HEAD, releasesWorld, textOf, type ReleasesWorld } from '../../releases/__tests__/releases-world.ts'
import { doneOf, testsOf } from '../service.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let org = ''
beforeAll(async () => {
  r = await releasesWorld('progress')
  ;({ A } = r.m.c.members)
  org = r.m.c.orgA.id
  await r.haveKey()
}, 120_000)
beforeEach(() => void (r.m.w.clock.now += 61_000))
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
}, 60_000)

/** 32 bytes, as a public key of a Runtime has them. */
const KEY = Buffer.alloc(32, 7).toString('base64url')
let packages = 0
const named = () => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: steps-${++packages}`) } : file))
async function progress(query = '', who: Person = A.viewer): Promise<StudioProgressList> {
  const answer = await r.m.w.call(who, 'GET', `/api/v1/orgs/${org}/studio/progress${query}`)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return StudioProgressList.parse(answer.body)
}
const of = async (id: string): Promise<StudioProgress> => (await progress(`?project=${id}`)).projects[0]!
const touch = async (id: string) => r.m.save(id, [{ path: HEAD, content: `${textOf((await r.files(id)).files, HEAD)}# ${Bun.randomUUIDv7()}\n` }])
/** A Runtime in whose areas these releases are active. */
async function runtime(name: string, areas: Array<{ id: string; isTest: boolean; active: string[] }>): Promise<string> {
  const id = Bun.randomUUIDv7()
  const said = { takes: [], health: { ready: true, parts: [], troubles: [] }, releases: null, areas: areas.map(({ active, ...area }) => ({ ...area, open: 0, active: active.map((digest) => ({ package: 'one', version: '1.0.0', digest })) })) }
  await r.m.w.t.admin`insert into studio_runtimes (id, org_id, name, said, public_key, paired_at, last_seen_at) values (${id}, ${org}, ${name}, ${JSON.stringify(said)}::text::jsonb, ${KEY}, now(), ${new Date(r.m.w.clock.now)})`
  return id
}

describe('one project on its way', () => {
  test('each step is done when what it is about is there, and a change takes back what it changes', async () => {
    const id = await r.m.project([{ path: 'documents/refunds.md', content: '---\nid: refunds\ntitle: Refunds\n---\nWe refund.\n' }])
    expect(await of(id)).toMatchObject({ done: [], rules: { checked: 0, total: 0, waiting: 0 }, tries: 0, tests: 'none', release: null, places: [] })

    const whole = await r.m.project(named())
    expect(await of(whole)).toMatchObject({ project: { id: whole, version: 1 }, createdBy: { id: A.editor.userId }, done: ['procedure'], rules: { checked: 0, total: ENTRIES.length } })
    for (const [index, key] of ENTRIES.entries()) {
      await r.m.approve(whole, key, A.admin)
      // the action cannot be taken back, so it needs a second person
      expect((await of(whole)).rules.checked).toBe(Math.min(index + 1, ENTRIES.length - 1))
    }
    await r.m.approve(whole, 'action/book-refund', A.owner)
    expect(await of(whole)).toMatchObject({ done: ['procedure', 'rules'], rules: { checked: 5, total: 5 } })

    const report = await r.addReport(whole)
    expect(report.reasons).toEqual([])
    expect(await of(whole)).toMatchObject({ done: ['procedure', 'rules', 'try', 'tests'], tests: 'passed' })
    const asked = await r.ask(whole)
    expect(await of(whole)).toMatchObject({ done: ['procedure', 'rules', 'try', 'tests'], release: { id: asked.id, version: '1.0.0', state: 'asked', isNewest: true } })
    A.admin = await r.fresh(A.admin)
    A.owner = await r.fresh(A.owner)
    await r.approve(whole, asked.id)
    expect((await of(whole)).release).toMatchObject({ state: 'approved' })
    await r.sign(whole, asked.id)
    expect(await of(whole)).toMatchObject({ done: ['procedure', 'rules', 'try', 'tests', 'release'], release: { state: 'published', isNewest: true } })

    // one more line in a file: the tests and the release are about the files from before, and the approved entries are not
    await touch(whole)
    expect(await of(whole)).toMatchObject({ done: ['procedure', 'rules'], tests: 'none', release: { id: asked.id, state: 'published', isNewest: false } })
  })

  test('a file of the map that says something else is not checked any more, also before somebody looks at the map', async () => {
    const id = await r.approved(named())
    const { files } = await r.files(id)
    const rule = 'ontology/rules/refund-allowed.yaml'
    await r.m.save(id, [{ path: rule, content: textOf(files, rule).replace(/^title: .*$/m, 'title: Another rule') }])
    expect(await of(id)).toMatchObject({ rules: { checked: 4, total: 5 } })
    // the page of the release takes the new version over into the map, and says the same
    expect((await r.page(id)).needs.find(({ code }) => code === 'map')).toMatchObject({ ok: false, left: 1, total: 5 })
    expect(await of(id)).toMatchObject({ rules: { checked: 4, total: 5 } })
  })

  test('tests that failed, and tests that are too old for the organisation', async () => {
    const id = await r.approved(named())
    await r.addReport(id, { at: new Date(r.m.w.clock.now - 2 * 3_600_000), failed: ['small-refund'] })
    expect(await of(id)).toMatchObject({ tests: 'failed', done: ['procedure', 'rules'] })
    await r.addReport(id)
    expect((await of(id)).tests).toBe('passed')
    expect((await r.signing(A.admin, 'PATCH', '', { reportDays: 2 })).status).toBe(200)
    expect((await of(id)).tests).toBe('passed')
    r.m.w.clock.now += 2 * DAY
    A.viewer = await r.fresh(A.viewer)
    A.admin = await r.fresh(A.admin)
    expect(await of(id)).toMatchObject({ tests: 'too_old', done: ['procedure', 'rules'] })
    expect((await r.page(id)).needs.find(({ code }) => code === 'tests')).toMatchObject({ ok: false })
    expect((await r.signing(A.admin, 'PATCH', '', { reportDays: null })).status).toBe(200)
    A.editor = await r.fresh(A.editor)
    A.owner = await r.fresh(A.owner)
  })
})

describe('the list', () => {
  test('the projects that changed last come first, with the areas where they work, and nobody sees another organisation', async () => {
    const first = await r.ready(named())
    const second = await r.m.project(named())
    A.admin = await r.fresh(A.admin)
    A.owner = await r.fresh(A.owner)
    const asked = await r.ask(first)
    await r.approve(first, asked.id)
    const { digest } = await r.sign(first, asked.id)
    await runtime('Main server', [{ id: 'trial', isTest: true, active: [digest] }, { id: 'finance', isTest: false, active: [digest] }])
    const all = await progress()
    expect(all.projects.length).toBeLessThanOrEqual(5)
    expect(all.total).toBeGreaterThanOrEqual(2)
    expect(all.projects.map(({ project }) => project.id).slice(0, 2).sort()).toEqual([first, second].sort())
    expect(all.projects.find(({ project }) => project.id === first)!.places).toEqual([
      { runtime: { id: expect.any(String), name: 'Main server' }, area: 'finance', isTest: false, version: '1.0.0' }, { runtime: { id: expect.any(String), name: 'Main server' }, area: 'trial', isTest: true, version: '1.0.0' },
    ])
    expect((await progress('?limit=1')).projects).toHaveLength(1)
    // the page of a release names the area with real work, and not the one for tests
    expect((await r.page(first)).places).toEqual([{ runtimeId: expect.any(String), name: 'Main server', area: 'finance', isThere: true }])

    const { B } = r.m.c.members
    expect((await r.m.w.call(B.owner, 'GET', `/api/v1/orgs/${org}/studio/progress`)).status).toBe(404)
    const theirs = StudioProgressList.parse((await r.m.w.call(B.owner, 'GET', `/api/v1/orgs/${r.m.c.orgB.id}/studio/progress?project=${first}`)).body)
    expect(theirs.projects).toEqual([])
    expect((await r.m.w.call(A.viewer, 'GET', `/api/v1/orgs/${org}/studio/progress?limit=13`)).status).toBe(400)
  })

  test('a deleted project is not in it', async () => {
    const id = await r.m.project(named())
    const { total } = await progress()
    expect((await r.m.w.call(A.editor, 'DELETE', `/api/v1/orgs/${org}/studio/projects/${id}`)).status).toBe(204)
    expect(await progress(`?project=${id}`)).toEqual({ projects: [], total: total - 1 })
  })
})

describe('the rules, without a database', () => {
  const report = (more: object = {}) => ({ result: 'passed', testedAt: '2026-01-01T00:00:00Z', days: null, ...more })
  const now = Date.parse('2026-01-11T00:00:00Z')
  test('how long tests count', () => {
    expect(testsOf(null, null, now)).toBe('none')
    expect(testsOf(report(), null, now)).toBe('passed')
    expect(testsOf(report({ result: 'passed_with_exception' }), null, now)).toBe('passed')
    expect(testsOf(report({ result: 'failed' }), null, now)).toBe('failed')
    expect(testsOf(report({ days: 10 }), null, now)).toBe('passed')
    expect(testsOf(report({ days: 9 }), null, now)).toBe('too_old')
    expect(testsOf(report(), 10, now)).toBe('too_old')
    expect(testsOf(report(), 11, now)).toBe('passed')
  })
  test('which steps are done', () => {
    const nothing = { parts: 0, rules: { checked: 0, total: 0, waiting: 0 }, tries: 0, tests: 'none' as const, release: null }
    expect(doneOf(nothing)).toEqual([])
    expect(doneOf({ ...nothing, parts: 1 })).toEqual(['procedure', 'rules'])
    expect(doneOf({ ...nothing, parts: 1, rules: { checked: 1, total: 2, waiting: 0 }, tries: 1 })).toEqual(['procedure', 'try'])
    const release = { id: 'x', version: '1.0.0', state: 'published' as const, isNewest: true }
    expect(doneOf({ ...nothing, parts: 1, tests: 'passed', release })).toEqual(['procedure', 'rules', 'try', 'tests', 'release'])
    expect(doneOf({ ...nothing, parts: 1, release: { ...release, isNewest: false } })).toEqual(['procedure', 'rules'])
    expect(doneOf({ ...nothing, parts: 1, release: { ...release, state: 'approved' } })).toEqual(['procedure', 'rules'])
  })
})
