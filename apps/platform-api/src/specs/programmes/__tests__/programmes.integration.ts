/**
 * SGN-4 on PostgreSQL, through the real routes: programmes, several projects that build one thing.
 *
 * - who may do what, as a table: the people of the programme, of a project in it, and of neither;
 * - being in a programme gives no right on its projects: every route that reads a project answers the programme's Owner as
 *   it answers a stranger, before and after, and no word of the project is in any answer;
 * - a programme's own documents: found by search with its name, approved and versioned like a project's;
 * - the limits, archiving and restoring both, publishing and leaving, the activity, the audit log and the notices;
 * - the kill switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecArchivedProjectsPage, PROGRAMME_LIMITS, Programme, Programmes, ProjectProgramme, ProjectProgrammes, ROUTES, SpecProjectDetail, SpecProjectsPage, SpecsSearchPage, type SpecsRole } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { ensureOrgKnowledgeProject } from '../../org-knowledge-project.ts'
import { indexDocument } from '../../search/indexer.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(60_000)

/** In every text of the project, so that an answer which holds it gave something away. */
const SECRET = 'Zebrafinch'

let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let A = ''
let noon = 0
/**
 * Fay owns the programme, Gus is its Admin, Hal a Viewer. Pia is an Admin of the project, Quin a Viewer of it, and
 * neither is in the programme. Ian is in neither; Lou may only look at the organisation. `owner` and `admin` are the
 * organisation's, who are at least an Admin of every project and programme.
 */
const P = {} as Record<'owner' | 'admin' | 'fay' | 'gus' | 'hal' | 'pia' | 'quin' | 'ian' | 'lou' | 'outsider', Person>
let programme = { id: '', key: '' }
let project = { id: '', key: '' }

beforeAll(async () => {
  w = await orgsWorld()
  noon = w.clock.now
  c = await twoOrgs(w, 'prg')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.outsider = c.members.B.owner
  for (const [who, role] of [['fay', 'editor'], ['gus', 'editor'], ['hal', 'editor'], ['pia', 'editor'], ['quin', 'editor'], ['ian', 'editor'], ['lou', 'viewer']] as const) P[who] = await newMember(who, role)
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  programme = await newProgramme('Bank platform', 'BANK')
  await members(programme.id, P.fay, [[P.gus, 'admin'], [P.hal, 'viewer']])
  project = await newProject('Payments', 'PAY', [[P.pia, 'admin'], [P.quin, 'viewer']], SECRET)
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.programmes', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
}, 120_000)

let tests = 0
beforeEach(async () => {
  // each test has its own minute, which the limits on calls count in
  w.clock.now = noon + ++tests * 61_000
  await w.t.admin`delete from programme_projects where org_id = ${A}`
  await w.t.admin`delete from notifications where org_id = ${A}`
})

afterAll(async () => {
  // names of projects and programmes are in no log line
  const logs = w.lines.join('\n')
  for (const t of ['Bank platform', 'Payments', SECRET]) expect({ t, inLogs: logs.includes(t) }).toEqual({ t, inLogs: false })
  await w?.close()
})

async function newMember(name: string, role: 'editor' | 'viewer'): Promise<Person> {
  const person = await w.signIn(`prg-${name}-${noon.toString(36)}@a.test`)
  await addMember(w, A, person, role)
  await w.t.admin`update users set display_name = ${`${name[0]!.toUpperCase()}${name.slice(1)} Example`} where id = ${person.userId}`
  return person
}

const as = <T>(who: Person, run: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, run, { userId: who.userId })
const actor = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const members = (projectId: string, by: Person, list: Array<[Person, SpecsRole]>) =>
  as(by, async (tx) => {
    for (const [who, role] of list) await putMember(tx, sctx, actor(by), projectId, who.userId, role)
  })

async function newProgramme(name: string, key: string, by = P.fay, visibility: 'private' | 'organisation' = 'private'): Promise<{ id: string; key: string }> {
  const res = await w.call(by, 'POST', orgPath('/programmes'), { name, key, visibility })
  expect({ status: res.status, code: res.body?.error?.code }).toEqual({ status: 201, code: undefined })
  return { id: SpecProjectDetail.parse(res.body).id, key }
}
async function newProject(name: string, key: string, list: Array<[Person, SpecsRole]> = [], description?: string): Promise<{ id: string; key: string }> {
  const made = await as(P.owner, (tx) => createProject(tx, sctx, actor(P.owner), { name, key, visibility: 'private', description }))
  await members(made.id, P.owner, list)
  return { id: made.id, key }
}

const orgPath = (rest: string) => `/api/v1/orgs/${A}${rest}`
const get = (who: Person | null, id = programme.id, app: Pick<WorldApp, 'call'> = w) => app.call(who, 'GET', orgPath(`/programmes/${id}`))
const add = (who: Person | null, projectId = project.id, id = programme.id, app: Pick<WorldApp, 'call'> = w) => app.call(who, 'POST', orgPath(`/programmes/${id}/projects`), { projectId })
const remove = (who: Person | null, projectId = project.id, id = programme.id) => w.call(who, 'DELETE', orgPath(`/programmes/${id}/projects/${projectId}`))
const ofProject = (who: Person | null, projectId = project.id) => w.call(who, 'GET', orgPath(`/spec-projects/${projectId}/programmes`))
const publish = (who: Person | null, publishes: boolean, projectId = project.id, id = programme.id) => w.call(who, 'PATCH', orgPath(`/spec-projects/${projectId}/programmes/${id}`), { publishes })
const leave = (who: Person | null, projectId = project.id, id = programme.id) => w.call(who, 'DELETE', orgPath(`/spec-projects/${projectId}/programmes/${id}`))
const list = async (who: Person) => Programmes.parse((await w.call(who, 'GET', orgPath('/programmes'))).body).items
const projectsOf = async (who: Person, id = programme.id) => Programme.parse((await get(who, id)).body).projects
const archive = (projectId: string) => w.call(P.owner, 'DELETE', orgPath(`/spec-projects/${projectId}`))
const restore = (who: Person, projectId: string) => w.call(who, 'POST', orgPath(`/spec-projects/${projectId}/restore`))
const refused = (res: { status: number; body: { error?: { code?: string; details?: unknown } } }) => [res.status, res.body?.error?.code, res.body?.error?.details]
const ok = (res: { status: number }) => expect(res.status).toBeLessThan(300)

describe('programmes', () => {
  test('making, listing and opening one: a project of its own kind, which no list of projects has', async () => {
    const made = SpecProjectDetail.parse((await w.call(P.fay, 'GET', orgPath(`/spec-projects/${programme.id}`))).body)
    expect(made).toMatchObject({ kind: 'programme', name: 'Bank platform', key: 'BANK', myRole: 'owner' })
    const plain = (await w.call(P.pia, 'GET', orgPath(`/spec-projects/${project.id}`))).body
    expect('kind' in plain).toBe(false)

    ok(await add(P.owner))
    for (const [who, roles] of [[P.fay, ['owner']], [P.gus, ['admin']], [P.hal, ['viewer']], [P.owner, ['admin']], [P.admin, ['admin']], [P.pia, []], [P.ian, []], [P.lou, []]] as const) {
      expect((await list(who)).map((p) => p.myRole)).toEqual([...roles])
    }
    expect((await list(P.hal))[0]).toMatchObject({ id: programme.id, kind: 'programme', projectsCount: 1 })
    const projects = SpecProjectsPage.parse((await w.call(P.owner, 'GET', orgPath('/spec-projects'))).body).items
    expect(projects.map((p) => p.key)).toContain('PAY')
    expect(projects.map((p) => p.key)).not.toContain('BANK')
    // the same answer for a project, one of another organisation and nothing
    for (const id of [project.id, Bun.randomUUIDv7()]) expect(refused(await get(P.owner, id)).slice(0, 2)).toEqual([404, 'not_found'])
    expect((await w.call(P.outsider, 'GET', `/api/v1/orgs/${c.orgB.id}/programmes/${programme.id}`)).status).toBe(404)
  })

  test('one that the whole organisation sees; a name in other scripts; keys are shared with projects', async () => {
    const seen = await newProgramme('Банк 🏦 платформа', 'WIDE', P.gus, 'organisation')
    expect((await list(P.ian)).map((p) => [p.name, p.myRole])).toEqual([['Банк 🏦 платформа', 'viewer']])
    expect((await list(P.lou)).map((p) => p.myRole)).toEqual(['viewer'])
    ok(await get(P.lou, seen.id))
    const make = (body: Record<string, unknown>, who = P.fay) => w.call(who, 'POST', orgPath('/programmes'), { name: 'Second', key: 'SEC', visibility: 'private', ...body })
    expect(refused(await make({ key: 'PAY' })).slice(0, 2)).toEqual([409, 'key_taken'])
    expect(refused(await make({ key: 'x' })).slice(0, 2)).toEqual([422, 'invalid_key'])
    expect(refused(await make({ key: 'OP' })).slice(0, 2)).toEqual([422, 'key_reserved'])
    for (const body of [{ name: '' }, { name: '   ' }, { name: 'x'.repeat(121) }, { visibility: 'public' }, { kind: 'project' }]) expect(refused(await make(body)).slice(0, 2)).toEqual([400, 'validation_failed'])
    expect((await make({}, P.lou)).status).toBe(403)
    expect((await make({}, P.outsider)).status).toBe(404)
    ok(await archive(seen.id))
  })

  test('a project that is archived while it is taken in: it is in, or the answer says that it cannot be', async () => {
    const both = await newProgramme('Archived meanwhile', 'ARCM', P.owner, 'private')
    for (let i = 0; i < 8; i++) {
      const one = await newProject(`Gone soon ${i}`, `GS${i}`, [[P.owner, 'owner']])
      const adding = add(P.owner, one.id, both.id)
      await Bun.sleep(i)
      const [added, archived] = await Promise.all([adding, archive(one.id)])
      ok(archived)
      const isIn = (await projectsOf(P.owner, both.id)).some((p) => p.id === one.id)
      expect([added.status, isIn]).toEqual(added.status < 300 ? [added.status, true] : [400, false])
    }
    ok(await archive(both.id))
  })

  test('who may do what: the people of the programme, of the project, and of neither', async () => {
    const people = ['owner', 'admin', 'fay', 'gus', 'hal', 'pia', 'quin', 'ian', 'lou', 'outsider', null] as const
    // Fay and Gus may see this project, so they can take it in; whoever runs it decides the rest
    const known = await newProject('Known', 'KNOW', [[P.fay, 'viewer'], [P.gus, 'commenter'], [P.pia, 'owner'], [P.quin, 'editor']])
    const table: Array<[string, (who: Person | null) => Promise<{ status: number }>, number[]]> = [
      //                                                        owner admin fay  gus  hal  pia  quin ian  lou  outs  –
      ['read the programme', (who) => get(who), /*          */ [200, 200, 200, 200, 200, 404, 404, 404, 404, 404, 401]],
      ['take a project in', (who) => add(who, known.id), /* */ [200, 200, 200, 200, 403, 404, 404, 404, 404, 404, 401]],
      ['read its programmes', (who) => ofProject(who, known.id), [200, 200, 403, 403, 404, 200, 403, 404, 404, 404, 401]],
      ['publish its numbers', (who) => publish(who, true, known.id), [200, 200, 403, 403, 404, 200, 403, 404, 404, 404, 401]],
      ['stop publishing', (who) => publish(who, false, known.id), [200, 200, 403, 403, 404, 200, 403, 404, 404, 404, 401]],
      ['leave', (who) => leave(who, known.id), /*           */ [204, 204, 403, 403, 404, 204, 403, 404, 404, 404, 401]],
      ['take it out', (who) => remove(who, known.id), /*    */ [204, 204, 204, 204, 403, 404, 404, 404, 404, 404, 401]],
    ]
    for (const [what, run, expected] of table) {
      const got: Record<string, number> = {}
      for (const who of people) {
        await w.t.admin`delete from programme_projects where org_id = ${A}`
        if (what !== 'take a project in') ok(await add(P.owner, known.id))
        got[who ?? 'signed out'] = (await run(who ? P[who] : null)).status
      }
      expect({ what, got }).toEqual({ what, got: Object.fromEntries(people.map((who, i) => [who ?? 'signed out', expected[i]!])) })
    }
  })

  test('taking a project in needs a role on it, and says the same for whatever the caller cannot take', async () => {
    // Fay runs the programme and has no role on Payments
    const told = refused(await add(P.fay))
    expect(told).toEqual([400, 'validation_failed', [{ path: 'body.projectId', message: 'must be a project you have a role on' }]])
    const second = await newProgramme('Another', 'ANOT')
    const gone = await newProject('Gone', 'GONE', [[P.fay, 'owner']])
    ok(await archive(gone.id))
    const knowledge = (await as(P.owner, (tx) => ensureOrgKnowledgeProject(tx, { now: new Date(w.clock.now) }))).id
    for (const id of [Bun.randomUUIDv7(), c.orgB.id, second.id, programme.id, gone.id, knowledge]) expect(refused(await add(P.owner, id))).toEqual(told)
    expect((await add(P.fay, 'not-an-id')).status).toBe(400)
    // twice is once
    ok(await add(P.owner))
    ok(await add(P.owner))
    expect(await projectsOf(P.fay)).toHaveLength(1)
    // a project is in as many programmes as people put it in
    ok(await add(P.owner, project.id, second.id))
    expect(ProjectProgrammes.parse((await ofProject(P.pia)).body).items.map((p) => [p.name, p.key, p.addedByName])).toEqual([['Another', null, expect.any(String)], ['Bank platform', null, expect.any(String)]])
    ok(await archive(second.id))
    expect(ProjectProgrammes.parse((await ofProject(P.pia)).body).items.map((p) => p.name)).toEqual(['Bank platform'])
  })
})

describe('a programme gives no right on its projects', () => {
  test('without a role: the name alone; with one: its key and the role', async () => {
    ok(await add(P.owner))
    const row = { id: project.id, name: 'Payments', archived: false, publishes: false, addedAt: new Date(w.clock.now).toISOString() }
    expect(await projectsOf(P.fay)).toEqual([{ ...row, key: null, myRole: null }])
    expect(await projectsOf(P.owner)).toEqual([{ ...row, key: 'PAY', myRole: 'owner' }])
    await members(project.id, P.owner, [[P.hal, 'commenter']])
    expect(await projectsOf(P.hal)).toEqual([{ ...row, key: 'PAY', myRole: 'commenter' }])
    ok(await w.call(P.owner, 'DELETE', orgPath(`/spec-projects/${project.id}/members/${P.hal.userId}`)))
    expect(await projectsOf(P.hal)).toEqual([{ ...row, key: null, myRole: null }])
    // and the project's people get nothing of the programme
    expect((await w.call(P.pia, 'GET', orgPath(`/spec-projects/${programme.id}`))).status).toBe(404)
  })

  test('every route that reads a project answers the Owner of the programme as it answers a stranger', async () => {
    const spec = await as(P.owner, async (tx) => {
      const made = await createSpec(tx, sctx, actor(P.owner), project.id, { name: `${SECRET} spec`, type: 'feature', flow: 'requirements-first', description: SECRET })
      for (const d of made.documents) await tx.sql`update spec_documents set markdown = ${`# ${SECRET}\n\n${SECRET} moves money.\n`} where id = ${d.id}`
      for (const d of made.documents) await indexDocument(tx, d.id)
      return { id: made.spec.id, slug: made.spec.slug, documentId: made.documents[0]!.id }
    })
    const ids: Record<string, string> = { orgId: A, projectId: project.id, specId: spec.id, documentId: spec.documentId, key: 'PAY', slug: spec.slug }
    const routes = Object.values(ROUTES).filter((r) => r.method === 'GET' && r.path.startsWith('/api/v1/orgs/:orgId/') && r.auth === 'session')
    const walk = async (who: Person) => {
      const seen: Record<string, number> = {}
      let calls = 0
      for (const r of routes) {
        const names = [...r.path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]!)
        // the routes that name the project, its spec, its document or only the organisation
        if (!names.every((n) => ids[n])) continue
        if (++calls % 100 === 0) w.clock.now += 61_000
        const query = r.id === 'specs.search.query' ? `?q=${SECRET}` : ''
        const res = await w.call(who, 'GET', r.path.replace(/:([A-Za-z]+)/g, (_, n: string) => ids[n]!) + query)
        if (names.length > 1) seen[r.id] = res.status
        expect({ route: r.id, tells: JSON.stringify(res.body ?? null).includes(SECRET) }).toEqual({ route: r.id, tells: false })
      }
      return seen
    }
    const stranger = await walk(P.ian)
    expect(Object.keys(stranger).length).toBeGreaterThan(100)
    expect(await walk(P.fay)).toEqual(stranger)
    ok(await add(P.owner))
    ok(await publish(P.pia, true))
    expect(await walk(P.fay)).toEqual(stranger)
    // the walk reaches the routes: whoever has a role on the project does read it
    const role = await w.call(P.quin, 'GET', orgPath(`/documents/${spec.documentId}`))
    expect(JSON.stringify(role.body)).toContain(SECRET)
  })
})

describe('its own documents', () => {
  test('are found by search with its name, by the people of the programme alone', async () => {
    const doc = await as(P.fay, async (tx) => {
      const made = await createSpec(tx, sctx, actor(P.fay), programme.id, { name: 'Shared rules', type: 'feature', flow: 'requirements-first', description: 'SGN-4' })
      const [first] = made.documents
      await tx.sql`update spec_documents set markdown = ${'# Shared rules\n\nEvery ledger keeps its entries for ten years.\n'} where id = ${first!.id}`
      await indexDocument(tx, first!.id)
      // its skills are indexed too, and are none of what it shares
      const skills = (await tx.sql`select id from spec_documents where project_id = ${programme.id} and kind = 'skill' order by id limit 2`) as Array<{ id: string }>
      expect(skills).toHaveLength(2)
      for (const skill of skills) await indexDocument(tx, skill.id)
      return first!.id
    })
    const search = async (who: Person, q: string) => {
      const res = await w.call(who, 'GET', orgPath(`/specs-search?q=${encodeURIComponent(q)}`))
      expect(res.status).toBe(200)
      return SpecsSearchPage.parse(res.body).items
    }
    for (const q of ['ledger entries', 'ledger project:BANK']) expect((await search(P.hal, q)).map((r) => [r.documentId, r.projectKey, r.programme])).toEqual([[doc, 'BANK', 'Bank platform']])
    // the programme's name alone finds what it has of its own
    for (const q of ['Bank platform', ' bank PLATFORM ']) expect((await search(P.hal, q)).map((r) => r.documentId)).toEqual([doc])
    for (const who of [P.pia, P.ian]) for (const q of ['ledger entries', 'Bank platform']) expect((await search(who, q)).filter((r) => r.projectKey === 'BANK')).toEqual([])
    // renamed: by the new name, not the old one
    ok(await w.call(P.fay, 'PATCH', orgPath(`/spec-projects/${programme.id}`), { name: 'Core banking' }))
    expect((await search(P.hal, 'core banking')).map((r) => r.programme)).toContain('Core banking')
    expect((await search(P.hal, 'Bank platform')).map((r) => r.documentId)).not.toContain(doc)
    ok(await w.call(P.fay, 'PATCH', orgPath(`/spec-projects/${programme.id}`), { name: 'Bank platform' }))
  })

  test('come first and once when its name is searched page by page, also those that say the name (#2538)', async () => {
    const say = await as(P.fay, async (tx) => {
      const made: string[] = []
      for (const nth of ['first', 'second', 'third']) {
        const { documents } = await createSpec(tx, sctx, actor(P.fay), programme.id, { name: `Rules ${nth}`, type: 'feature', flow: 'requirements-first', description: 'SGN-4' })
        await tx.sql`update spec_documents set markdown = ${`# Rules ${nth}\n\nThe bank platform closes at ten.\n`} where id = ${documents[0]!.id}`
        await indexDocument(tx, documents[0]!.id)
        made.push(documents[0]!.id)
      }
      return made
    })
    for (const limit of [1, 2, 3, 50]) {
      const ids: string[] = []
      for (let cursor: string | null = null; ;) {
        const res = await w.call(P.hal, 'GET', orgPath(`/specs-search?${new URLSearchParams({ q: 'Bank platform', limit: String(limit), ...(cursor && { cursor }) })}`))
        ok(res)
        const page = SpecsSearchPage.parse(res.body)
        ids.push(...page.items.map((item) => item.documentId!))
        cursor = page.nextCursor
        if (!cursor) break
      }
      expect({ limit, twice: ids.length - new Set(ids).size, missing: say.filter((id) => !ids.includes(id)) }).toEqual({ limit, twice: 0, missing: [] })
    }
  })
})

describe('limits', () => {
  test('100 programmes that are not archived, beside the projects', async () => {
    const [{ n }] = (await w.t.admin`select count(*)::int as n from spec_projects where org_id = ${A} and kind = 'programme' and archived_at is null`) as [{ n: number }]
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by, created_at, updated_at, kind)
        select gen_random_uuid(), ${A}, 'Z' || i, 'Filler ' || i, 'private', ${P.fay.userId}, now(), now(), 'programme' from generate_series(1, ${PROGRAMME_LIMITS.perOrg - 1 - n}) i`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role) select org_id, id, ${P.fay.userId}, 'owner' from spec_projects where org_id = ${A} and name like 'Filler %'`
    })
    // two at once: one place is left
    const both = await Promise.all(['LAST', 'OVER'].map((key) => w.call(P.fay, 'POST', orgPath('/programmes'), { name: `Filler ${key}`, key, visibility: 'private' })))
    expect(both.map((r) => r.status).sort()).toEqual([201, 422])
    expect(refused(both.find((r) => r.status === 422)!)).toEqual([422, 'limit_reached', { limit: 'programmes_per_org', max: PROGRAMME_LIMITS.perOrg }])
    expect(await list(P.fay)).toHaveLength(PROGRAMME_LIMITS.perOrg)
    // projects have a limit of their own, and one that is archived makes room, which restoring it needs again
    const [filler] = (await w.t.admin`select id from spec_projects where org_id = ${A} and name = 'Filler 1'`) as [{ id: string }]
    ok(await archive(filler.id))
    await newProgramme('Filler again', 'AGAIN')
    expect(refused(await restore(P.fay, filler.id))).toEqual([422, 'limit_reached', { limit: 'programmes_per_org', max: PROGRAMME_LIMITS.perOrg }])
    ok(await w.call(P.fay, 'POST', orgPath('/spec-projects'), { name: 'Plain', key: 'PLAIN', visibility: 'private' }))
    await w.t.admin`delete from spec_projects where org_id = ${A} and name like 'Filler %'`
  })

  test('100 projects in a programme, archived ones too', async () => {
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by, created_at, updated_at) select gen_random_uuid(), ${A}, 'Y' || i, 'Many ' || i, 'private', ${P.owner.userId}, now(), now() from generate_series(1, ${PROGRAMME_LIMITS.projects - 1}) i`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role) select org_id, id, ${P.owner.userId}, 'owner' from spec_projects where org_id = ${A} and name like 'Many %'`
      await tx`insert into programme_projects (org_id, programme_id, project_id) select org_id, ${programme.id}, id from spec_projects where org_id = ${A} and name like 'Many %'`
    })
    const more = [project.id, (await newProject('Late', 'LATE')).id]
    const both = await Promise.all(more.map((id) => add(P.owner, id)))
    expect(both.map((r) => r.status).sort()).toEqual([200, 422])
    expect(refused(both.find((r) => r.status === 422)!)).toEqual([422, 'limit_reached', { limit: 'projects_per_programme', max: PROGRAMME_LIMITS.projects }])
    expect(await projectsOf(P.hal)).toHaveLength(PROGRAMME_LIMITS.projects)
    await w.t.admin`delete from spec_projects where org_id = ${A} and name like 'Many %'`
  })
})

describe('archiving', () => {
  test('a project stays in the programme as archived, without a way in, and comes back; for good it is gone', async () => {
    const own = await newProject('Cards', 'CARD', [[P.pia, 'owner']])
    ok(await add(P.owner, own.id))
    ok(await publish(P.pia, true, own.id))
    ok(await archive(own.id))
    for (const who of [P.owner, P.hal]) expect(await projectsOf(who)).toMatchObject([{ name: 'Cards', archived: true, key: null, myRole: null }])
    expect((await ofProject(P.pia, own.id)).status).toBe(404)
    ok(await restore(P.pia, own.id))
    expect(await projectsOf(P.owner)).toMatchObject([{ name: 'Cards', archived: false, key: 'CARD', publishes: true }])
    // an archived one can be taken out
    ok(await archive(own.id))
    ok(await remove(P.fay, own.id))
    expect(await projectsOf(P.fay)).toEqual([])
    ok(await restore(P.pia, own.id))
    ok(await add(P.owner, own.id))
    await w.t.admin`delete from spec_projects where id = ${own.id}`
    expect(await projectsOf(P.fay)).toEqual([])
  })

  test('an archived programme is in the list of what can be restored, and comes back with its projects', async () => {
    ok(await add(P.owner))
    ok(await archive(programme.id))
    expect(await list(P.fay)).toEqual([])
    expect((await get(P.fay)).status).toBe(404)
    expect(ProjectProgrammes.parse((await ofProject(P.pia)).body).items).toEqual([])
    const archived = SpecArchivedProjectsPage.parse((await w.call(P.fay, 'GET', orgPath('/archived-spec-projects'))).body).items
    expect(archived.find((p) => p.id === programme.id)).toMatchObject({ kind: 'programme', name: 'Bank platform' })
    ok(await restore(P.fay, programme.id))
    expect(await projectsOf(P.hal)).toMatchObject([{ name: 'Payments' }])
  })
})

describe('what is written down, and who is told', () => {
  const events = async (projectId: string) =>
    ((await w.t.admin`select verb, actor_user_id as "actor", object_id as "object", data from spec_activity where org_id = ${A} and project_id = ${projectId} and verb like 'specs.programme.%' order by id`) as Array<{ verb: string; actor: string | null; object: string; data: Record<string, unknown> }>).map((e) => ({ ...e, verb: e.verb.replace('specs.programme.', '') }))
  const notices = async (who: Person) => (await w.t.admin`select type, payload from notifications where org_id = ${A} and user_id = ${who.userId} order by created_at`) as Array<{ type: string; payload: Record<string, unknown> }>

  test('in both, with the person in their own; the project hears that it is in', async () => {
    await w.t.admin`delete from spec_activity where org_id = ${A}`
    ok(await add(P.owner))
    ok(await publish(P.pia, true))
    // the same again changes nothing
    ok(await publish(P.pia, true))
    ok(await publish(P.pia, false))
    ok(await leave(P.pia))
    expect((await leave(P.pia)).status).toBe(404)
    const lines = [
      ['project_added', 'programme', P.owner.userId, {}],
      ['publishing_changed', 'project', P.pia.userId, { publishes: true }],
      ['publishing_changed', 'project', P.pia.userId, { publishes: false }],
      ['project_removed', 'project', P.pia.userId, {}],
    ] as const
    for (const [side, here, other] of [['programme', programme.id, project.id], ['project', project.id, programme.id]] as const) {
      expect(await events(here)).toEqual(lines.map(([verb, by, person, extra]) => ({ verb, actor: by === side ? person : null, object: other, data: { project_id: here, other_project_id: other, side, ...extra } })))
    }
    const audit = (await w.t.admin`select action, actor_id::text as actor, details from audit_events where org_id = ${A} and action like 'specs.programme.%' order by occurred_at, id`) as Array<{ action: string; actor: string; details: Record<string, unknown> }>
    // `specs`: nobody of the project did it
    expect(audit.filter((a) => a.details.project_id === project.id).slice(-4).map((a) => [a.action, a.actor])).toEqual([
      ['specs.programme.project_added', 'specs'],
      ['specs.programme.publishing_changed', P.pia.userId],
      ['specs.programme.publishing_changed', P.pia.userId],
      ['specs.programme.project_removed', P.pia.userId],
    ])
    expect(JSON.stringify(audit)).not.toContain('Payments')

    // its Admin is told once; not its Viewer, nor who did it, nor the people of the programme
    expect(await notices(P.pia)).toEqual([{ type: 'specs.programme.joined', payload: { projectId: project.id, projectKey: 'PAY', programmeId: programme.id, programme: 'Bank platform' } }])
    for (const who of [P.owner, P.quin, P.fay, P.gus]) expect(await notices(who)).toEqual([])
  })

  test('who publishes and leaves: only what is in, only in a programme', async () => {
    expect((await publish(P.pia, true)).status).toBe(404)
    ok(await add(P.owner))
    expect(ProjectProgramme.parse((await publish(P.pia, true)).body)).toMatchObject({ id: programme.id, name: 'Bank platform', key: null, publishes: true })
    expect((await publish(P.pia, true, project.id, Bun.randomUUIDv7())).status).toBe(404)
    expect((await w.call(P.pia, 'PATCH', orgPath(`/spec-projects/${project.id}/programmes/${programme.id}`), { publishes: 'yes' })).status).toBe(400)
    // taken out and in again: nothing is published until its people say so again
    ok(await remove(P.fay))
    ok(await add(P.owner))
    expect(await projectsOf(P.fay)).toMatchObject([{ publishes: false }])
  })
})

test('the kill switch: no route of programmes answers, its documents stay open', async () => {
  for (const res of [await off.call(P.fay, 'GET', orgPath('/programmes')), await get(P.fay, programme.id, off), await add(P.owner, project.id, programme.id, off)]) expect(refused(res).slice(0, 2)).toEqual([403, 'feature_disabled'])
  expect((await off.call(P.fay, 'GET', orgPath(`/spec-projects/${programme.id}`))).status).toBe(200)
})
