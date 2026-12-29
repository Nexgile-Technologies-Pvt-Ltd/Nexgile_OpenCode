/**
 * SGN-4.2 on PostgreSQL, through the real routes: the release view of a programme, freezing it, and its weekly state.
 *
 * - who may do what, as a table;
 * - eight made-up projects: each number is the one of the project's own list, and the sums are theirs;
 * - somebody with a role on two of eight reads two in full and what the six others publish;
 * - naming a release and saying that it is ready belong to the project's people, and a change of the release asks again;
 * - freezing: every project or none, with each that stops it named; what was frozen stays when a project changes, leaves
 *   or is deleted; two freezes at once;
 * - the CSV file; the weekly page: written, changed, sent, refused, and written again when a project leaves;
 * - thirty large projects are read in under two seconds.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  PROGRAMME_LIMITS,
  PROGRAMME_RELEASE_LIMITS,
  ProgrammeNotReady,
  ProgrammeRelease,
  ProgrammeReleases,
  ProgrammeReleaseView,
  ProgrammeWeek,
  ProgrammeWeeks,
  ProjectProgrammeRelease,
  ProjectProgrammeReleases,
  type ProgrammeNumbers,
  type ProgrammeReleaseProject,
  type SpecsRole,
} from '@nexgile/platform-client'
import { addNumbers, itemsInAll } from '@nexgile/spec-model/programme-week'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { sameTable } from '../../../../test/helpers/spreadsheet-tables.ts'

setDefaultTimeout(120_000)

const SECRET = 'Zebrafinch'
const DAY = 86_400_000

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let A = ''
let start = 0
/** Fay owns the programmes, Hal only looks at them. Pia runs every project; Quin sees two of them; Ian has no role anywhere. */
const P = {} as Record<'owner' | 'fay' | 'hal' | 'pia' | 'quin' | 'ian' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  // the tests move the clock on by an hour and count whole days: too near midnight, they start on the next day
  const left = DAY - (w.clock.now % DAY)
  if (left < 3 * 3_600_000) w.clock.now += left
  start = w.clock.now
  c = await twoOrgs(w, 'prel')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['fay', 'hal', 'pia', 'quin', 'ian'] as const) {
    P[who] = await w.signIn(`prel-${who}-${start.toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${`${who[0]!.toUpperCase()}${who.slice(1)} Example`} where id = ${P[who].userId}`
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
}, 120_000)

let tests = 0
beforeEach(() => {
  // each test has its own minutes, which the limits on calls count in
  w.clock.now = start + ++tests * 122_000
})
const nextMinute = () => {
  w.clock.now += 61_000
}

afterAll(async () => {
  const logs = w.lines.join('\n')
  for (const t of [SECRET, 'Bank platform', 'Payments', ...tokens]) expect({ t, inLogs: logs.includes(t) }).toEqual({ t, inLogs: false })
  await w?.close()
})

// ---- a world of made-up projects ----

const orgPath = (rest: string) => `/api/v1/orgs/${A}${rest}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, orgPath(path), body)
type Res = Awaited<ReturnType<typeof call>>
const refused = (res: Res) => [res.status, res.body?.error?.code]
const ok = (res: Res) => {
  if (res.status >= 300) throw new Error(`answered ${res.status} ${res.text}`)
  return res.body
}
const today = () => new Date(w.clock.now).toISOString().slice(0, 10)
const day = (days: number) => new Date(w.clock.now + days * DAY).toISOString().slice(0, 10)

let keys = 0
const nextKey = (first: string) => `${first}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}${String.fromCharCode(65 + (keys++ % 26))}`

interface Made {
  id: string
  key: string
  name: string
  specId: string
}
async function project(name: string, roles: Array<[Person, SpecsRole]> = []): Promise<Made> {
  const key = nextKey('P')
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const pia = { userId: P.pia.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, pia, { name, key, visibility: 'private' }, { builtinSkills: false })
      for (const [who, role] of roles) await putMember(tx, sctx, pia, p.id, who.userId, role)
      const spec = await createSpec(tx, sctx, pia, p.id, { name: `${SECRET} ${name}`, type: 'feature', description: SECRET })
      return { id: p.id, key, name, specId: spec.spec.id }
    },
    { userId: P.pia.userId },
  )
}

interface Fill {
  approved?: number
  items?: Partial<Record<keyof ProgrammeNumbers['items'], number>>
  /** The results of each case, the oldest first; an empty list for a case that never ran. */
  tests?: Array<Array<'pass' | 'fail' | 'blocked' | 'untested'>>
  points?: number
  late?: number
}
const PHASES = ['requirements', 'design', 'tasks'] as const
const STEPS = [{ action: SECRET, expected: SECRET }]
let numbers = 0

/** Writes work into a project, with what must not be counted beside it: deleted specs and cases, runs that are gone, points that are settled, requests in time or done. */
async function fill(p: Made, f: Fill, to: Made | null = null): Promise<void> {
  const sql = w.t.admin
  if (f.approved !== undefined) {
    const approvals = Object.fromEntries(PHASES.slice(0, f.approved).map((d) => [d, { approvedAt: new Date(start).toISOString() }]))
    await sql`update specs set workflow = jsonb_set(workflow, '{approvals}', ${approvals}::jsonb) where id = ${p.specId}`
  }
  const gone = Bun.randomUUIDv7()
  await sql`insert into specs (select (jsonb_populate_record(null::specs, to_jsonb(s) || jsonb_build_object('id', ${gone}::text, 'slug', ${`gone-${++numbers}`}::text, 'deleted_at', now()))).* from specs s where s.id = ${p.specId})`
  for (const [status, n] of Object.entries(f.items ?? {}))
    await sql`insert into work_items (id, org_id, project_id, number, title, status, blocked_reason, spec_id) select gen_random_uuid(), ${A}, ${p.id}, ${(numbers += n) - n} + g, ${SECRET}, ${status}, ${status === 'blocked' ? SECRET : null}, case when g % 2 = 0 then ${p.specId}::uuid end from generate_series(1, ${n}::int) g`
  await sql`insert into work_items (id, org_id, project_id, number, title, status, spec_id) values (gen_random_uuid(), ${A}, ${p.id}, ${++numbers}, ${SECRET}, 'done', ${gone})`
  const runs: string[] = []
  const deletedRun = Bun.randomUUIDv7()
  await sql`insert into test_runs (id, org_id, project_id, name, deleted_at) values (${deletedRun}, ${A}, ${p.id}, 'gone', now())`
  for (const results of f.tests ?? []) {
    const [test, number] = [Bun.randomUUIDv7(), ++numbers]
    await sql`insert into test_cases (id, org_id, project_id, number, title, steps) values (${test}, ${A}, ${p.id}, ${number}, ${SECRET}, ${STEPS}::jsonb)`
    for (const [i, result] of results.entries()) {
      if (!runs[i]) {
        runs[i] = Bun.randomUUIDv7()
        await sql`insert into test_runs (id, org_id, project_id, name) values (${runs[i]}, ${A}, ${p.id}, ${`run ${i}`})`
      }
      const at = result === 'untested' ? null : new Date(start + i * 1000)
      await sql`insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_steps, result, finished_at)
        values (gen_random_uuid(), ${A}, ${p.id}, ${runs[i]}, ${test}, ${number}, 1, ${SECRET}, ${STEPS}::jsonb, ${result}, ${at})`
    }
    // a later result of a run that was deleted counts for nothing
    await sql`insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_steps, result, finished_at)
      values (gen_random_uuid(), ${A}, ${p.id}, ${deletedRun}, ${test}, ${number}, 1, ${SECRET}, ${STEPS}::jsonb, 'fail', ${new Date(start + DAY)})`
  }
  await sql`insert into test_cases (id, org_id, project_id, number, title, steps, deleted_at) values (gen_random_uuid(), ${A}, ${p.id}, ${++numbers}, ${SECRET}, ${STEPS}::jsonb, now())`
  for (const [state, n] of [['open', f.points ?? 0], ['proposed', 2], ['dismissed', 1]] as const)
    for (let i = 0; i < n; i++)
      await sql`insert into open_points (id, org_id, project_id, number, kind, state, title, source, decided_at) values (gen_random_uuid(), ${A}, ${p.id}, ${++numbers}, 'contradiction', ${state}, ${SECRET}, 'person', ${state === 'dismissed' ? new Date() : null})`
  // an oddity that waits is on a page of its own, and not on the list of open points: this one is new
  await oddity(p, 0)
  const ask = (state: string, needed: string, promised: string | null) =>
    sql`insert into project_requests (id, org_id, project_id, number, spec_id, to_project_id, to_project_name, title, need, needed_by, state, accepted_for, sent_at, updated_at)
      values (gen_random_uuid(), ${A}, ${p.id}, ${++numbers}, ${p.specId}, ${to?.id ?? null}, 'Other', ${SECRET}, ${SECRET}, ${needed}::date, ${state}, ${promised}::date, now(), now())`
  for (let i = 0; i < (f.late ?? 0); i++) await (i % 2 === 0 ? ask('accepted', day(5), day(9)) : ask('sent', day(-1), null))
  await ask('accepted', day(5), day(5))
  await ask('sent', today(), null)
  await ask('done', day(-9), day(-3))
  await ask('withdrawn', day(-9), null)
}

/** An oddity that is open for so many days. */
const oddity = (p: Made, daysOld: number) =>
  w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, created_at) values (gen_random_uuid(), ${A}, ${p.id}, ${++numbers}, 'oddity', 'open', ${SECRET}, 'person', ${new Date(w.clock.now - daysOld * DAY)})`

async function programme(projects: Array<{ p: Made; publishes?: boolean }>, name = 'Bank platform'): Promise<{ id: string; key: string }> {
  const key = nextKey('G')
  const made = { id: ok(await call(P.fay, 'POST', '/programmes', { name, key, visibility: 'private' })).id as string, key }
  await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.fay.userId, source: 'person' }, made.id, P.hal.userId, 'viewer'), { userId: P.fay.userId })
  for (const { p, publishes } of projects) await w.t.admin`insert into programme_projects (org_id, programme_id, project_id, publishes) values (${A}, ${made.id}, ${p.id}, ${publishes ?? false})`
  return made
}

const releases = (g: { id: string }, rest = '') => `/programmes/${g.id}/releases${rest}`
const weeks = (g: { id: string }, rest = '') => `/programmes/${g.id}/weeks${rest}`
let names = 0
const plan = async (g: { id: string }, body: Record<string, unknown> = {}): Promise<ProgrammeRelease> => ProgrammeRelease.parse(ok(await call(P.fay, 'POST', releases(g), { name: `June ${++names}`, ...body })))
const viewOf = async (who: Person, g: { id: string }, r: { id: string }): Promise<ProgrammeReleaseView> => ProgrammeReleaseView.parse(ok(await call(who, 'GET', releases(g, `/${r.id}`))))
const lineOf = (v: ProgrammeReleaseView, p: Made): ProgrammeReleaseProject => v.projects.find((x) => x.name === p.name)!
const ownRelease = async (p: Made, body: Record<string, unknown> = {}): Promise<{ id: string; version: number; name: string }> =>
  ok(await call(P.pia, 'POST', `/spec-projects/${p.id}/releases`, { name: `Own ${++names}`, kind: 'release', ...body })).release
const say = (who: Person | null, p: Made, r: { id: string }, own: { id: string; version: number } | null, ready = true) =>
  call(who, 'PUT', `/spec-projects/${p.id}/programme-releases/${r.id}`, { projectReleaseId: own?.id ?? null, readyVersion: own && ready ? own.version : null })
const freeze = (who: Person | null, g: { id: string }, r: { id: string; version: number }) => call(who, 'POST', releases(g, `/${r.id}/freeze`), { version: r.version })
const stops = (res: Res) => {
  expect(refused(res)).toEqual([409, 'programme_not_ready'])
  return ProgrammeNotReady.parse(res.body.error.details).projects.map((p) => [p.name, p.reason])
}
/** Names a release of the project's own and says that it is ready. */
async function ready(p: Made, r: { id: string }): Promise<{ id: string; version: number; name: string }> {
  const own = await ownRelease(p)
  ok(await say(P.pia, p, r, own))
  return own
}

// ---- the numbers ----

/** The project's numbers read off its own lists, as somebody who opens its pages counts them. */
async function ownNumbers(p: Made): Promise<ProgrammeNumbers> {
  const get = async (path: string) => ok(await call(P.pia, 'GET', `/spec-projects/${p.id}${path}`))
  const total = async (path: string) => (await get(`${path}${path.includes('?') ? '&' : '?'}limit=1`)).total as number
  const items = {} as ProgrammeNumbers['items']
  for (const s of ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled'] as const) items[s] = (await get(`/work-items/groups?groupBy=status&status=${s}`)).total
  const specs = (await get('/specs?limit=100')).items as Array<{ id: string }>
  let phases = { approved: 0, total: 0 }
  for (const s of specs) {
    const detail = ok(await call(P.pia, 'GET', `/specs/${s.id}`))
    const approved = Object.keys(detail.workflow.approvals ?? {}).length
    phases = { approved: phases.approved + approved, total: phases.total + PHASES.length }
  }
  return {
    phases,
    openPoints: (await get('/open-points?state=open')).counts.open,
    items,
    tests: { failed: await total('/test-cases?result=fail'), total: await total('/test-cases') },
    lateRequests: ((await get('/requests?side=asked&show=late&limit=100')).items as unknown[]).length,
  }
}

describe('the release view', () => {
  test('eight projects: each number is the one of its own list, the sums are theirs, and a role on two shows two in full', async () => {
    const made: Made[] = []
    for (let i = 0; i < 8; i++) made.push(await project(`Part ${i}`, i < 2 ? [[P.quin, 'viewer']] : []))
    for (const [i, p] of made.entries())
      await fill(p, {
        approved: i % 4,
        items: { backlog: i, ready: 1, blocked: i % 3, in_progress: 2, in_review: i % 2, done: 3 * i, canceled: 1 },
        tests: [['fail'], ['fail', 'pass'], ['pass', 'fail'], ['fail', 'untested'], [], ...Array.from({ length: i }, () => ['pass' as const])],
        points: i % 5,
        late: i % 4,
      }, made[(i + 1) % 8]!)
    // nobody decided it for so long that it is on the list of open points now
    await oddity(made[5]!, 31)
    // three of the six Quin has no role on publish
    const g = await programme(made.map((p, i) => ({ p, publishes: i >= 5 })))
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.fay.userId, source: 'person' }, g.id, P.quin.userId, 'viewer'), { userId: P.fay.userId })
    const r = await plan(g, { date: day(30), note: 'Everything for June.' })
    const own = await ownRelease(made[2]!)
    ok(await say(P.pia, made[2]!, r, own, false))

    const expected = new Map<string, ProgrammeNumbers>()
    for (const p of made) {
      nextMinute()
      expected.set(p.name, await ownNumbers(p))
    }
    expect(expected.get('Part 3')).toEqual({ phases: { approved: 3, total: 3 }, openPoints: 3, items: { backlog: 3, ready: 1, blocked: 0, in_progress: 2, in_review: 1, done: 9, canceled: 1 }, tests: { failed: 3, total: 8 }, lateRequests: 3 })

    // the organisation's owner may open every project
    const all = await viewOf(P.owner, g, r)
    for (const p of made) expect({ p: p.name, n: lineOf(all, p).numbers }).toEqual({ p: p.name, n: expected.get(p.name)! })
    expect(all.projects.map((p) => p.name)).toEqual(made.map((p) => p.name))
    expect(all).toMatchObject({ counted: 8, totals: addNumbers([...expected.values()]), mayManage: true, at: new Date(w.clock.now).toISOString() })
    expect(itemsInAll(all.totals)).toBeGreaterThan(100)

    const quin = await viewOf(P.quin, g, r)
    expect(quin.projects.map((p): unknown[] => [p.key !== null, p.myRole, p.numbers !== null, p.readiness, p.mayName])).toEqual([
      ...[0, 1].map(() => [true, 'viewer', true, 'none', false]),
      [false, null, false, 'named', false],
      ...[3, 4].map(() => [false, null, false, 'none', false]),
      ...[5, 6, 7].map(() => [false, null, true, 'none', false]),
    ])
    expect(quin).toMatchObject({ counted: 5, totals: addNumbers([0, 1, 5, 6, 7].map((i) => expected.get(`Part ${i}`)!)), mayManage: false })
    // that a release is named is told; which one only while the project publishes
    expect(lineOf(quin, made[2]!).release).toBeNull()
    expect(lineOf(all, made[2]!).release).toMatchObject({ id: own.id, name: own.name })
    // no word of a project's work, and no key of one they may not open
    const text = JSON.stringify(quin)
    expect(text).not.toContain(SECRET)
    for (const p of made.slice(2)) expect(text).not.toContain(`"${p.key}"`)

    // publishing shows at once, and so does its end; leaving takes the line away
    ok(await call(P.pia, 'PATCH', `/spec-projects/${made[2]!.id}/programmes/${g.id}`, { publishes: true }))
    expect(lineOf(await viewOf(P.hal, g, r), made[2]!)).toMatchObject({ numbers: expected.get('Part 2')!, release: { id: null, name: own.name }, key: null })
    ok(await call(P.pia, 'PATCH', `/spec-projects/${made[2]!.id}/programmes/${g.id}`, { publishes: false }))
    expect(lineOf(await viewOf(P.hal, g, r), made[2]!)).toMatchObject({ numbers: null, release: null, readiness: 'named' })
    ok(await call(P.fay, 'DELETE', `/programmes/${g.id}/projects/${made[2]!.id}`))
    expect((await viewOf(P.owner, g, r)).projects.map((p) => p.name)).not.toContain('Part 2')
    // it comes back without the release its people named
    ok(await call(P.owner, 'POST', `/programmes/${g.id}/projects`, { projectId: made[2]!.id }))
    expect(lineOf(await viewOf(P.owner, g, r), made[2]!).readiness).toBe('none')
  })

  test('a request answered for today is not late today, and is tomorrow; the tests filter knows every result', async () => {
    const p = await project('Dates')
    await fill(p, { tests: [['fail'], ['pass'], ['blocked'], ['pass', 'untested'], []] })
    const g = await programme([{ p }])
    const r = await plan(g)
    const late = async () => lineOf(await viewOf(P.owner, g, r), p).numbers!.lateRequests
    expect(await late()).toBe(0)
    w.clock.now += DAY
    expect(await late()).toBe(1)
    const count = async (q: string) => ok(await call(P.pia, 'GET', `/spec-projects/${p.id}/test-cases?${q}`)).total
    expect([await count('result=pass'), await count('result=fail'), await count('result=blocked'), await count('result=untested'), await count('result=skipped')]).toEqual([2, 1, 1, 1, 0])
    expect(ok(await call(P.pia, 'GET', `/spec-projects/${p.id}/test-cases?result=pass&groupBy=status`)).groups).toEqual([{ value: 'draft', count: 2 }])
    expect((await call(P.pia, 'GET', `/spec-projects/${p.id}/test-cases?result=good`)).status).toBe(400)
  })

  test('nothing in it, and a project of nothing: zeros, never an error', async () => {
    const empty = await programme([])
    const r = await plan(empty)
    expect(await viewOf(P.hal, empty, r)).toMatchObject({ projects: [], counted: 0, totals: addNumbers([]), release: { projects: 0, ready: 0 } })
    const p = await project('Nothing yet')
    await w.t.admin`update specs set deleted_at = now() where project_id = ${p.id}`
    const g = await programme([{ p, publishes: true }])
    expect(lineOf(await viewOf(P.hal, g, await plan(g)), p).numbers).toEqual(addNumbers([]))
  })

  test('an archived project and one that is left out have no numbers; a private one published before is told no more', async () => {
    const [p, q] = [await project('Archived one'), await project('Left out one')]
    await fill(p, { points: 2 })
    await fill(q, { points: 3 })
    const g = await programme([{ p, publishes: true }, { p: q, publishes: true }])
    const r = await plan(g)
    expect((await viewOf(P.hal, g, r)).totals.openPoints).toBe(5)
    ok(await call(P.owner, 'DELETE', `/spec-projects/${p.id}`))
    const left = ProgrammeReleaseView.parse(ok(await call(P.fay, 'PUT', releases(g, `/${r.id}/projects/${q.id}`), { leftOut: true })))
    expect(left.projects.map((x) => [x.name, x.archived, x.leftOut, x.numbers])).toEqual([['Archived one', true, false, null], ['Left out one', false, true, null]])
    expect(left).toMatchObject({ counted: 0, release: { projects: 1, ready: 0 } })
    ok(await call(P.fay, 'PUT', releases(g, `/${r.id}/projects/${q.id}`), { leftOut: false }))
    expect((await viewOf(P.hal, g, r)).totals.openPoints).toBe(3)
  })

  test('the CSV file: a line for each project, words for what is not told, and no formula runs', async () => {
    const [p, q, z] = [await project('=HYPERLINK("http://x.test","Pay, now")'), await project('Quiet'), await project('Zoë 🏦')]
    await fill(p, { approved: 2, items: { done: 4, blocked: 1 }, tests: [['fail'], ['pass']], points: 3, late: 1 })
    const g = await programme([{ p, publishes: true }, { p: q }, { p: z }])
    const r = await plan(g, { name: 'Größe / June: "2027"' })
    ok(await call(P.fay, 'PUT', releases(g, `/${r.id}/projects/${z.id}`), { leftOut: true }))
    const res = await call(P.hal, 'GET', releases(g, `/${r.id}/export.csv`))
    expect([res.status, res.headers.get('content-type'), res.headers.get('cache-control')]).toEqual([200, 'text/csv; charset=utf-8', 'private, no-store'])
    expect(res.headers.get('content-disposition')).toContain(`${g.key}-release-Gro%C3%9Fe-June-2027.csv`)
    const lines = res.text.replace(/^\ufeff/, '').trimEnd().split('\r\n')
    expect(lines).toHaveLength(4)
    expect(lines[0]!.split(',')).toHaveLength(17)
    const at = `${new Date(w.clock.now).toISOString().slice(0, 16).replace('T', ' ')} UTC`
    expect(lines[1]).toBe(`"'=HYPERLINK(""http://x.test"",""Pay, now"")",No release named,,2,3,3,0,0,1,0,0,4,0,1,2,1,${at}`)
    expect(lines[2]).toBe(`Quiet,No release named,${','.repeat(13)},Not published`)
    expect(lines[3]).toBe(`Zoë 🏦,Left out,${','.repeat(14)}`)
    expect(sameTable((await call(P.hal, 'GET', releases(g, `/${r.id}/export.csv?separator=semicolon`))).text, res.text)[1]!.slice(0, 2)).toEqual([`'=HYPERLINK("http://x.test","Pay, now")`, 'No release named'])
    expect(refused(await call(P.ian, 'GET', releases(g, `/${r.id}/export.csv`)))).toEqual([404, 'not_found'])
  })
})

// ---- rights ----

test('who may do what: the programme’s people, the projects’, and nobody else', async () => {
  const p = await project('Rights', [[P.quin, 'editor']])
  const g = await programme([{ p }])
  const r = await plan(g)
  const own = await ownRelease(p)
  const week = ProgrammeWeek.parse(ok(await call(P.fay, 'POST', weeks(g))))
  const at = releases(g, `/${r.id}`)
  // [call, Fay who owns the programme, Hal who views it, Pia who runs the project, Quin who edits it, Ian]
  const table: Array<[string, string, unknown, number[]]> = [
    ['GET', releases(g), undefined, [200, 200, 404, 404, 404]],
    ['GET', at, undefined, [200, 200, 404, 404, 404]],
    ['GET', `${at}/export.csv`, undefined, [200, 200, 404, 404, 404]],
    ['GET', weeks(g), undefined, [200, 200, 404, 404, 404]],
    ['GET', weeks(g, `/${week.id}`), undefined, [200, 200, 404, 404, 404]],
    ['GET', `/spec-projects/${p.id}/programme-releases`, undefined, [404, 404, 200, 403, 404]],
    ['PUT', `/spec-projects/${p.id}/programme-releases/${r.id}`, { projectReleaseId: own.id, readyVersion: null }, [404, 404, 200, 403, 404]],
    ['PUT', `${at}/projects/${p.id}`, { leftOut: false }, [200, 403, 404, 404, 404]],
    ['PATCH', at, { version: 1, note: '' }, [200, 403, 404, 404, 404]],
    ['POST', `${at}/freeze`, { version: 1 }, [409, 403, 404, 404, 404]],
    ['PATCH', weeks(g, `/${week.id}`), { version: 1, markdown: week.markdown }, [200, 403, 404, 404, 404]],
    ['POST', weeks(g, `/${week.id}/send`), { version: 99 }, [409, 403, 404, 404, 404]],
    ['POST', releases(g), { name: `Rights ${++names}` }, [201, 403, 404, 404, 404]],
    ['POST', weeks(g), undefined, [200, 403, 404, 404, 404]],
    // last: they end what the others look at
    ['DELETE', weeks(g, `/${week.id}`), undefined, [204, 403, 404, 404, 404]],
    ['DELETE', at, undefined, [204, 403, 404, 404, 404]],
  ]
  for (const [method, path, body, want] of table) {
    const got: number[] = []
    // from the one with the fewest rights, so that nobody meets what somebody else ended
    for (const who of [P.ian, P.quin, P.pia, P.hal, P.fay]) got.unshift((await call(who, method, path, body)).status)
    expect({ method, path, got }).toEqual({ method, path, got: want })
    expect((await call(null, method, path, body)).status).toBe(401)
    expect((await w.call(P.outsider, method, `/api/v1/orgs/${c.orgB.id}${path}`, body)).status).toBe(404)
    nextMinute()
  }
  // a release or a week of another programme is not found under this one, and a project is no programme
  const other = await programme([{ p }])
  const theirs = await plan(other)
  expect(refused(await call(P.fay, 'GET', releases(g, `/${theirs.id}`)))).toEqual([404, 'not_found'])
  expect(refused(await freeze(P.fay, g, theirs))).toEqual([404, 'not_found'])
  expect(refused(await call(P.pia, 'GET', releases(p)))).toEqual([404, 'not_found'])
  const page = ok(await call(P.fay, 'POST', weeks(other)))
  expect(refused(await call(P.fay, 'GET', weeks(g, `/${page.id}`)))).toEqual([404, 'not_found'])
})

test('planning: names, dates, versions and the limit', async () => {
  const g = await programme([])
  const june = await plan(g, { name: 'Июнь 🏦 2027', date: '2027-06-01', note: 'Line one\nline two' })
  expect(june).toMatchObject({ name: 'Июнь 🏦 2027', date: '2027-06-01', state: 'planned', version: 1, createdByName: 'Fay Example', frozenAt: null })
  expect(refused(await call(P.fay, 'POST', releases(g), { name: 'июнь 🏦 2027' }))).toEqual([409, 'release_name_taken'])
  for (const body of [{ name: '' }, { name: 'x'.repeat(101) }, { name: 'a\nb' }, { name: 'ok', date: '2027-02-30' }, { name: 'ok', note: 'x'.repeat(2001) }, { name: 'ok', kind: 'release' }]) expect(refused(await call(P.fay, 'POST', releases(g), body))).toEqual([400, 'validation_failed'])
  const patch = (body: Record<string, unknown>) => call(P.fay, 'PATCH', releases(g, `/${june.id}`), body)
  expect(ok(await patch({ version: 1, date: null, name: 'June' }))).toMatchObject({ name: 'June', date: null, version: 2, note: 'Line one\nline two' })
  const stale = await patch({ version: 1, name: 'July' })
  expect(refused(stale)).toEqual([409, 'version_conflict'])
  expect(stale.body.error.details.current).toMatchObject({ name: 'June', version: 2 })
  // the same again is no change
  expect(ok(await patch({ version: 2, name: 'June' })).version).toBe(2)
  await plan(g, { name: 'July', date: '2027-07-01' })
  await plan(g, { name: 'May', date: '2027-05-01' })
  expect(refused(await patch({ version: 2, name: 'JULY' }))).toEqual([409, 'release_name_taken'])
  const list = ProgrammeReleases.parse(ok(await call(P.hal, 'GET', releases(g))))
  expect([list.items.map((r) => r.name), list.mayManage]).toEqual([['May', 'July', 'June'], false])
  await w.t.admin`insert into programme_releases (id, org_id, programme_id, name) select gen_random_uuid(), ${A}, ${g.id}, 'Filler ' || n from generate_series(1, ${PROGRAMME_RELEASE_LIMITS.perProgramme - 3}::int) n`
  const full = await call(P.fay, 'POST', releases(g), { name: 'One more' })
  expect([refused(full), full.body.error.details]).toEqual([[422, 'limit_reached'], { limit: 'programme_releases_per_programme', max: 200 }])
  ProgrammeReleases.parse(ok(await call(P.fay, 'GET', releases(g))))
})

test('naming a release and saying that it is ready: only a live one of the project, and a change of it asks again', async () => {
  const [p, q] = [await project('Naming'), await project('Another')]
  const g = await programme([{ p }, { p: q }])
  const r = await plan(g, { date: '2027-06-01' })
  const own = await ownRelease(p)
  const foreign = await ownRelease(q)
  const listed = async () => ProjectProgrammeReleases.parse(ok(await call(P.pia, 'GET', `/spec-projects/${p.id}/programme-releases`))).items
  expect(await listed()).toEqual([{ id: r.id, programmeId: g.id, name: r.name, date: '2027-06-01', leftOut: false, readiness: 'none', projectRelease: null }])
  expect(ProjectProgrammeRelease.parse(ok(await say(P.pia, p, r, own, false)))).toMatchObject({ readiness: 'named', projectRelease: { id: own.id, name: own.name, version: 1 } })
  expect(ok(await say(P.pia, p, r, own))).toMatchObject({ readiness: 'ready' })
  expect((await viewOf(P.hal, g, r)).release).toMatchObject({ projects: 2, ready: 1 })
  // the release is changed: what they said was of another one
  const changed = ok(await call(P.pia, 'PATCH', `/spec-releases/${own.id}`, { version: 1, note: 'More.' })).release
  expect((await listed())[0]).toMatchObject({ readiness: 'named', projectRelease: { version: changed.version } })
  expect(refused(await say(P.pia, p, r, own))).toEqual([409, 'version_conflict'])
  ok(await say(P.pia, p, r, changed))
  // another project's, one that is gone, and "ready" without a release
  expect(refused(await say(P.pia, p, r, foreign))).toEqual([400, 'validation_failed'])
  expect(refused(await say(P.pia, p, r, { id: Bun.randomUUIDv7(), version: 1 }))).toEqual([400, 'validation_failed'])
  expect(refused(await call(P.pia, 'PUT', `/spec-projects/${p.id}/programme-releases/${r.id}`, { projectReleaseId: null, readyVersion: 1 }))).toEqual([400, 'validation_failed'])
  nextMinute()
  ok(await call(P.pia, 'DELETE', `/spec-releases/${own.id}`, { reason: 'not this one' }))
  expect((await listed())[0]).toMatchObject({ readiness: 'none', projectRelease: null })
  ok(await say(P.pia, p, r, null))
  // of a programme the project is not in, or one that is archived, there is nothing to name
  const elsewhere = await programme([{ p: q }])
  const theirs = await plan(elsewhere)
  expect(refused(await say(P.pia, p, theirs, null))).toEqual([404, 'not_found'])
  ok(await call(P.owner, 'DELETE', `/spec-projects/${g.id}`))
  expect(await listed()).toEqual([])
  expect(refused(await say(P.pia, p, r, null))).toEqual([404, 'not_found'])
})

// ---- freezing ----

const stateOf = async (releaseId: string) => ((await w.t.admin`select state from spec_releases where id = ${releaseId}`) as Array<{ state: string }>)[0]!.state

describe('freezing', () => {
  test('one project not ready freezes none and names it, then every project in one go; what was frozen stays', async () => {
    const [p, q, z] = [await project('Payments'), await project('Ledger'), await project('Zeta')]
    await fill(p, { approved: 3, items: { done: 5, blocked: 1, in_review: 2 }, tests: [['fail'], ['pass']], points: 2, late: 2 })
    await fill(q, { approved: 1, items: { done: 2 }, tests: [['pass']], points: 1 })
    const g = await programme([{ p, publishes: true }, { p: q }, { p: z }])
    const r = await plan(g)
    const mine = await ready(p, r)
    expect(stops(await freeze(P.fay, g, r))).toEqual([['Ledger', 'no_release'], ['Zeta', 'no_release']])
    const theirs = await ownRelease(q)
    ok(await say(P.pia, q, r, theirs, false))
    ok(await call(P.fay, 'PUT', releases(g, `/${r.id}/projects/${z.id}`), { leftOut: true }))
    expect(stops(await freeze(P.fay, g, r))).toEqual([['Ledger', 'not_ready']])
    expect([await stateOf(mine.id), await stateOf(theirs.id)]).toEqual(['planned', 'planned'])
    ok(await say(P.pia, q, r, theirs))
    const live = await viewOf(P.owner, g, r)
    nextMinute()

    const done = ProgrammeReleaseView.parse(ok(await freeze(P.fay, g, r)))
    expect(done.release).toMatchObject({ state: 'frozen', version: 2, frozenByName: 'Fay Example', projects: 2, ready: 2, frozenAt: new Date(w.clock.now).toISOString() })
    expect([await stateOf(mine.id), await stateOf(theirs.id)]).toEqual(['frozen', 'frozen'])
    const before = await viewOf(P.owner, g, r)
    expect(before.at).toBe(done.release.frozenAt!)
    expect(before.projects.map((x) => [x.name, x.readiness, x.leftOut, x.mayName])).toEqual([['Ledger', 'frozen', false, false], ['Payments', 'frozen', false, false], ['Zeta', 'none', true, false]])
    for (const x of [p, q]) expect(lineOf(before, x).numbers).toEqual(lineOf(live, x).numbers)
    expect(lineOf(before, p).listed!.openPoints).toHaveLength(2)
    expect(lineOf(before, p).listed!.lateRequests.map((x) => x.key.startsWith(`${p.key}-R`))).toEqual([true, true])
    expect(lineOf(before, p).release).toMatchObject({ id: mine.id, name: mine.name })
    // Fay has no role on either: what Payments published, and that Ledger was ready
    expect([lineOf(done, p).numbers, lineOf(done, p).listed, lineOf(done, q).numbers, lineOf(done, q).release]).toEqual([lineOf(live, p).numbers, undefined, null, null])

    // twice, changing it, deleting it, naming for it
    nextMinute()
    for (const res of [await freeze(P.fay, g, { ...r, version: 2 }), await call(P.fay, 'PATCH', releases(g, `/${r.id}`), { version: 2, name: 'x' }), await call(P.fay, 'DELETE', releases(g, `/${r.id}`)), await call(P.fay, 'PUT', releases(g, `/${r.id}/projects/${p.id}`), { leftOut: true })])
      expect(refused(res)).toEqual([409, 'release_frozen'])
    expect(refused(await say(P.pia, p, r, null))).toEqual([404, 'not_found'])

    // work goes on, the project is renamed, publishes no more, leaves, and is deleted for good
    await fill(p, { points: 4, items: { done: 9 } })
    ok(await call(P.pia, 'PATCH', `/spec-projects/${p.id}`, { name: 'Payments 2' }))
    ok(await call(P.pia, 'PATCH', `/spec-projects/${p.id}/programmes/${g.id}`, { publishes: false }))
    ok(await call(P.fay, 'DELETE', `/programmes/${g.id}/projects/${p.id}`))
    expect(await viewOf(P.owner, g, r)).toEqual(before)
    await w.t.admin`delete from spec_projects where id = ${p.id}`
    const after = lineOf(await viewOf(P.hal, g, r), p)
    expect(after).toMatchObject({ id: null, name: 'Payments', key: null, myRole: null, readiness: 'frozen', numbers: lineOf(before, p).numbers, release: { id: null, name: mine.name } })
    expect((await call(P.hal, 'GET', releases(g, `/${r.id}/export.csv`))).text).toContain('\r\nPayments,Frozen,')
  })

  test('each reason a project can stop it with, all at once, and nothing is written', async () => {
    const g0: Array<{ p: Made }> = []
    const of = async (name: string) => {
      const p = await project(name)
      g0.push({ p })
      return p
    }
    const [archived, blocked, empty, gone, fine, full] = [await of('A archived'), await of('B blocked'), await of('C empty'), await of('D gone'), await of('E fine'), await of('F full')]
    const g = await programme(g0)
    const r = await plan(g)
    const own = await ready(fine, r)
    await ready(archived, r)
    ok(await call(P.pia, 'PUT', `/spec-projects/${blocked.id}/release-policy`, { pendingSuggestions: 'warn', openPoints: 'warn', unapprovedPhases: 'stop' }))
    await ready(blocked, r)
    await ready(empty, r)
    await w.t.admin`update spec_documents set deleted_at = now() where project_id = ${empty.id}`
    await w.t.admin`update specs set deleted_at = now() where project_id = ${empty.id}`
    const scoped = await ownRelease(gone, { scope: { type: 'specs', specIds: [gone.specId] } })
    ok(await say(P.pia, gone, r, scoped))
    await w.t.admin`update specs set deleted_at = now() where id = ${gone.specId}`
    nextMinute()
    ok(await call(P.owner, 'DELETE', `/spec-projects/${archived.id}`))
    await ready(full, r)
    expect(stops(await freeze(P.fay, g, r))).toEqual([['A archived', 'archived'], ['B blocked', 'blocked'], ['C empty', 'empty'], ['D gone', 'empty']])
    for (const p of [archived, blocked, empty, gone]) ok(await call(P.fay, 'PUT', releases(g, `/${r.id}/projects/${p.id}`), { leftOut: true }))
    // the last project meets a limit after the one before it was frozen in the same transaction
    await w.t.admin`insert into spec_releases (id, org_id, project_id, name, kind, state, scope, frozen_at, counts, specs_root, steering_root) select gen_random_uuid(), ${A}, ${full.id}, 'Old ' || n, 'baseline', 'frozen', '{"type":"project"}'::jsonb, now(), '{}'::jsonb, 'specs', 'steering' from generate_series(1, 200) n`
    expect(stops(await freeze(P.fay, g, r))).toEqual([['F full', 'limit']])
    expect(await stateOf(own.id)).toBe('planned')
    expect((await w.t.admin`select 1 from spec_release_documents where release_id = ${own.id}`).length).toBe(0)
    ok(await call(P.fay, 'PUT', releases(g, `/${r.id}/projects/${full.id}`), { leftOut: true }))
    nextMinute()
    ok(await freeze(P.fay, g, r))
    // none left in
    const none = await plan(g)
    for (const { p } of g0.filter((x) => x.p !== archived)) ok(await call(P.fay, 'PUT', releases(g, `/${none.id}/projects/${p.id}`), { leftOut: true }))
    ok(await call(P.fay, 'PUT', releases(g, `/${none.id}/projects/${archived.id}`), { leftOut: true }))
    expect(refused(await freeze(P.fay, g, none))).toEqual([422, 'release_scope_invalid'])
  })

  test('two freezes at once make one; a stale version is refused; one the project froze itself counts', async () => {
    const [p, q] = [await project('Twice'), await project('Froze itself')]
    const g = await programme([{ p }, { p: q }])
    const r = await plan(g)
    await ready(p, r)
    const own = await ownRelease(q)
    ok(await call(P.pia, 'POST', `/spec-releases/${own.id}/freeze`, { version: 1 }))
    expect(ok(await say(P.pia, q, r, own, false))).toMatchObject({ readiness: 'frozen' })
    expect((await viewOf(P.hal, g, r)).release).toMatchObject({ projects: 2, ready: 2 })
    expect(refused(await freeze(P.fay, g, { ...r, version: 7 }))).toEqual([409, 'version_conflict'])
    const both = await Promise.all([freeze(P.fay, g, r), freeze(P.owner, g, r)])
    expect(both.map((x) => x.status).sort()).toEqual([200, 409])
    expect(refused(both.find((x) => x.status === 409)!)).toEqual([409, 'release_frozen'])
    expect(((await w.t.admin`select count(*)::int as n from spec_activity where project_id = ${p.id} and verb = 'specs.release.frozen'`) as Array<{ n: number }>)[0]!.n).toBe(1)
    // the project's own record says who froze it
    expect(ok(await call(P.pia, 'GET', `/spec-projects/${p.id}/releases`)).items[0]).toMatchObject({ state: 'frozen', frozenBy: (both[0]!.status === 200 ? P.fay : P.owner).userId })
  })
})

// ---- the weekly state ----

describe('the weekly state', () => {
  test('written from the numbers, sent by a person, and the next one says what changed', async () => {
    const [p, q] = [await project('Payments'), await project('Quiet')]
    await fill(p, { approved: 1, items: { done: 2, ready: 3 }, tests: [['fail'], ['pass']], points: 4, late: 1 })
    const g = await programme([{ p, publishes: true }, { p: q }])
    const r = await plan(g, { name: 'June [1]', date: '2027-06-01' })
    const first = ProgrammeWeek.parse(ok(await call(P.fay, 'POST', weeks(g))))
    expect(first).toMatchObject({ day: today(), writtenBy: 'numbers', sentAt: null, since: null, version: 1, unknownNumbers: [], mayManage: true })
    expect(first.markdown).toContain(`- [Payments](../../programme#project-${p.id}): 1 of 3 phases approved, 4 open points, 2 of 5 work items done, 0 blocked, 1 of 2 tests failed, 1 late dependency.`)
    expect(first.markdown).toContain('1 project keeps its numbers to itself and is not counted.')
    expect(first.markdown).toContain(`- [June \\[1\\]](../releases/${r.id}), planned for 2027-06-01: 0 of 2 projects are ready.`)
    for (const hidden of [SECRET, 'Quiet', p.key, q.key]) expect(first.markdown).not.toContain(hidden)

    // written again it is the same page, a version on
    expect(ok(await call(P.fay, 'POST', weeks(g)))).toMatchObject({ id: first.id, version: 2 })
    const edit = (markdown: string, version: number) => call(P.fay, 'PATCH', weeks(g, `/${first.id}`), { version, markdown })
    const unproven = await edit('4 points are open. All is well!\n\n- We are on track.', 2)
    expect([refused(unproven), unproven.body.error.details]).toEqual([[422, 'week_sentence_unproven'], { sentences: ['All is well!', 'We are on track.'] }])
    expect(refused(await edit('4 points are open.', 1))).toEqual([409, 'version_conflict'])
    for (const bad of ['', '  \n ', 'x'.repeat(PROGRAMME_RELEASE_LIMITS.weekChars + 1), 'a\u0000b 1']) expect(refused(await edit(bad, 2))).toEqual([400, 'validation_failed'])
    const edited = ProgrammeWeek.parse(ok(await edit('4 points are open, and 77 more. See [Payments](../../programme).', 2)))
    expect(edited).toMatchObject({ writtenBy: 'person', version: 3, unknownNumbers: ['77'] })
    expect(ok(await call(P.hal, 'GET', weeks(g, `/${first.id}`)))).toMatchObject({ unknownNumbers: [], mayManage: false })

    expect(refused(await call(P.fay, 'POST', weeks(g, `/${first.id}/send`), { version: 2 }))).toEqual([409, 'version_conflict'])
    const sent = ProgrammeWeek.parse(ok(await call(P.fay, 'POST', weeks(g, `/${first.id}/send`), { version: 3 })))
    expect(sent).toMatchObject({ sentAt: new Date(w.clock.now).toISOString(), sentByName: 'Fay Example', unknownNumbers: [] })
    const notes = (await w.t.admin`select user_id, type, payload from notifications where org_id = ${A} and type = 'specs.programme.week_sent'`) as Array<{ user_id: string; payload: Record<string, unknown> }>
    expect(notes.map((n) => [n.user_id, n.payload.weekId, n.payload.day])).toEqual([[P.hal.userId, first.id, first.day]])
    nextMinute()
    for (const res of [await edit('5 points.', 4), await call(P.fay, 'POST', weeks(g, `/${first.id}/send`), { version: 4 }), await call(P.fay, 'DELETE', weeks(g, `/${first.id}`))]) expect(refused(res)).toEqual([409, 'week_sent'])

    // days later, and before the sign-ins end that nobody used
    w.clock.now += 6 * DAY
    await w.t.admin`update specs set workflow = jsonb_set(workflow, '{approvals,design}', '{"approvedAt":"2027-01-01T00:00:00.000Z"}'::jsonb) where id = ${p.specId}`
    await fill(p, { items: { done: 2, blocked: 1 } })
    const second = ProgrammeWeek.parse(ok(await call(P.fay, 'POST', weeks(g))))
    expect(second).toMatchObject({ since: first.day, version: 1 })
    expect(second.markdown).toContain('2 of 3 phases approved (+1), 4 open points, 4 of 8 work items done (+2), 1 blocked (+1)')
    const list = ProgrammeWeeks.parse(ok(await call(P.hal, 'GET', weeks(g))))
    expect(list.items.map((x) => [x.id, x.sentAt === null])).toEqual([[second.id, true], [first.id, false]])
    // what was sent says what it said
    expect(ok(await call(P.hal, 'GET', weeks(g, `/${first.id}`))).markdown).toBe(edited.markdown)
  })

  test('a project that leaves or publishes no more is written out of the page that waits, not out of those that were sent', async () => {
    const [p, q] = [await project('Leaves'), await project('Stops')]
    const g = await programme([{ p, publishes: true }, { p: q, publishes: true }])
    const old = ok(await call(P.fay, 'POST', weeks(g)))
    ok(await call(P.fay, 'POST', weeks(g, `/${old.id}/send`), { version: 1 }))
    const draft = ok(await call(P.fay, 'POST', weeks(g)))
    ok(await call(P.fay, 'PATCH', weeks(g, `/${draft.id}`), { version: 1, markdown: '2 projects: Leaves and Stops.' }))
    ok(await call(P.pia, 'PATCH', `/spec-projects/${q.id}/programmes/${g.id}`, { publishes: false }))
    const once = ProgrammeWeek.parse(ok(await call(P.hal, 'GET', weeks(g, `/${draft.id}`))))
    expect(once).toMatchObject({ writtenBy: 'numbers', version: 3 })
    expect([once.markdown.includes('Leaves'), once.markdown.includes('Stops')]).toEqual([true, false])
    ok(await call(P.pia, 'DELETE', `/spec-projects/${p.id}/programmes/${g.id}`))
    expect(ok(await call(P.hal, 'GET', weeks(g, `/${draft.id}`))).markdown).not.toContain('Leaves')
    expect(ok(await call(P.hal, 'GET', weeks(g, `/${old.id}`))).markdown).toContain('Leaves')
    // nobody is named for it
    const [event] = (await w.t.admin`select actor_user_id, source from spec_activity where project_id = ${g.id} and verb = 'specs.programme_week.written' order by id desc limit 1`) as Array<{ actor_user_id: string | null; source: string }>
    expect(event).toEqual({ actor_user_id: null, source: 'system' })
    // deleting the one that waits leaves the sent one, and the next starts anew
    expect((await call(P.fay, 'DELETE', weeks(g, `/${draft.id}`))).status).toBe(204)
    expect(ok(await call(P.hal, 'GET', weeks(g))).items.map((x: { id: string }) => x.id)).toEqual([old.id])
  })

  test('as many projects and releases as a programme takes, with the longest names: the page is written, changed and sent whole', async () => {
    const long = (n: number, max: number) => `${n} `.padEnd(max, '_')
    const made: Made[] = []
    for (let i = 0; i < PROGRAMME_LIMITS.projects; i++) made.push(await project(long(i, 120)))
    const g = await programme(made.map((p) => ({ p, publishes: true })))
    const first = await plan(g, { name: long(0, 100), date: '2027-06-01' })
    await w.t.admin`insert into programme_releases (select (jsonb_populate_record(null::programme_releases, to_jsonb(r) || jsonb_build_object('id', gen_random_uuid(), 'name', rpad(n || ' ', 100, '_')))).* from programme_releases r, generate_series(1, ${PROGRAMME_RELEASE_LIMITS.perProgramme - 1}::int) n where r.id = ${first.id})`
    const page = ProgrammeWeek.parse(ok(await call(P.fay, 'POST', weeks(g))))
    expect([page.markdown.match(/#project-/g)?.length, page.markdown.match(/\/releases\//g)?.length]).toEqual([PROGRAMME_LIMITS.projects, PROGRAMME_RELEASE_LIMITS.perProgramme])
    const changed = ok(await call(P.fay, 'PATCH', weeks(g, `/${page.id}`), { version: 1, markdown: `${page.markdown}\n\n2 projects need help.` }))
    // one that publishes no more is written out of it
    ok(await call(P.pia, 'PATCH', `/spec-projects/${made[0]!.id}/programmes/${g.id}`, { publishes: false }))
    expect(changed.version).toBe(2)
    const sent = ProgrammeWeek.parse(ok(await call(P.fay, 'POST', weeks(g, `/${page.id}/send`), { version: 3 })))
    expect(sent.markdown.match(/#project-/g)).toHaveLength(PROGRAMME_LIMITS.projects - 1)
  })

  test('two people ask for it at once: one page; sent pages come in pages', async () => {
    const g = await programme([])
    const both = await Promise.all([call(P.fay, 'POST', weeks(g)), call(P.owner, 'POST', weeks(g))])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(both[0]!.body.id).toBe(both[1]!.body.id)
    await w.t.admin`insert into programme_weeks (id, org_id, programme_id, day, numbers, markdown, written_by, sent_at) select gen_random_uuid(), ${A}, ${g.id}, '2026-01-01'::date + n, '{"projects":[],"silent":0,"releases":[]}'::jsonb, '1', 'numbers', '2026-01-01'::timestamptz + n * interval '1 day' from generate_series(1, 60) n`
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page = ProgrammeWeeks.parse(ok(await call(P.hal, 'GET', weeks(g, `?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`))))
      seen.push(...page.items.map((x) => x.id))
      cursor = page.nextCursor
    } while (cursor)
    expect([seen.length, new Set(seen).size]).toEqual([61, 61])
  })
})

// ---- the agent's two tools ----

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of the answer
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}
const tokens: string[] = []
/** Calls a tool as an answer of Ask the agent in `projectId`, for `who`. */
async function asAgent(projectId: string, who: Person, tool: 'read_programme_state' | 'write_programme_week', args: Record<string, unknown> = {}, scopes = ['specs:read', 'specs:write']): Promise<ToolResult & { listed: boolean }> {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes, ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  tokens.push(issued.accessToken)
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost:5180/mcp'), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
  try {
    const r = (await client.callTool({ name: tool, arguments: args })) as ToolResult
    if (!r.isError) SPECS_MCP_TOOLS[tool].output.parse(r.structuredContent)
    // after the call: a client that knows the tool's output would hold a refusal against it
    return { ...r, listed: (await client.listTools()).tools.some((t) => t.name === tool) }
  } finally {
    await client.close()
  }
}
const codeOf = (r: ToolResult): string | null => (r.isError ? r.structuredContent.code : null)
const said = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')

describe('the agent writes the weekly state', () => {
  test('from the numbers that are published, whatever the person may open; the page waits for a person', async () => {
    const [p, q] = [await project('Payments', [[P.fay, 'viewer']]), await project('Quiet', [[P.fay, 'viewer']])]
    await fill(p, { approved: 1, items: { done: 2, ready: 3 }, tests: [['fail'], ['pass']], points: 4, late: 1 })
    await fill(q, { points: 9 })
    const g = await programme([{ p, publishes: true }, { p: q }])
    // an empty list alone reads as if no project had named its release
    const planned = 'No release of the programme is planned'
    expect(said(await asAgent(g.id, P.fay, 'read_programme_state'))).toContain(planned)
    const r = await plan(g, { name: 'June', date: '2027-06-01' })
    const read = await asAgent(g.id, P.fay, 'read_programme_state')
    expect(said(read)).not.toContain(planned)
    expect(read.structuredContent).toMatchObject({
      programme: { id: g.id, key: g.key, name: 'Bank platform', url: expect.stringContaining(`/specs/${g.key}/programme`) },
      day: today(),
      since: null,
      projects: [{ name: 'Payments', link: `../../programme#project-${p.id}`, now: { openPoints: 4, lateRequests: 1, tests: { failed: 1, total: 2 } }, before: null }],
      silent: 1,
      releases: [{ name: 'June', link: `../releases/${r.id}`, date: '2027-06-01', ready: 0, projects: 2 }],
      waiting: null,
    })
    // Fay has a role on the other one too: what it does not publish is not told
    expect(said(read)).not.toContain('Quiet')
    expect(JSON.stringify(read.structuredContent)).not.toContain('Quiet')

    const write = (markdown: string, who = P.fay) => asAgent(g.id, who, 'write_programme_week', { markdown })
    const unproven = await write('[Payments](../../programme) has 4 open points.\n\nThe team did well. 1 test failed.')
    expect([codeOf(unproven), unproven.structuredContent.details]).toEqual(['invalid_input', { sentences: ['The team did well.'] }])
    expect(said(unproven)).toContain('- The team did well.')
    const madeUp = await write('Payments has 4 open points and 37 bugs.')
    expect([codeOf(madeUp), madeUp.structuredContent.details]).toEqual(['invalid_input', { numbers: ['37'] }])
    expect(ok(await call(P.hal, 'GET', weeks(g))).items).toEqual([])

    const page = '[June](../releases/' + r.id + ') has 0 of 2 projects ready.\n\n- Payments has 4 open points and 1 failed test.\n- 1 project keeps its numbers to itself.'
    const written = await write(page)
    expect([written.isError ?? false, written.listed]).toEqual([false, true])
    const [week] = ok(await call(P.hal, 'GET', weeks(g))).items as Array<{ id: string }>
    expect(written.structuredContent).toEqual({ day: today(), url: expect.stringMatching(new RegExp(`/specs/${g.key}/programme/weeks/${week!.id}$`)) })
    expect(ok(await call(P.hal, 'GET', weeks(g, `/${week!.id}`)))).toMatchObject({ writtenBy: 'agent', markdown: page, sentAt: null, version: 1 })
    // nobody was told: only a person sends it
    expect(await w.t.admin`select 1 from notifications where org_id = ${A} and payload->>'weekId' = ${week!.id}`).toHaveLength(0)

    // its next page takes the place of its own, never of one that a person changed
    expect(codeOf(await write('4 points are open.'))).toBeNull()
    ok(await call(P.fay, 'PATCH', weeks(g, `/${week!.id}`), { version: 2, markdown: '4 points are open, as I see it.' }))
    expect(said(await asAgent(g.id, P.fay, 'read_programme_state'))).toContain('write none')
    const late = await write('4 points are open.')
    expect([codeOf(late), late.structuredContent.details]).toEqual(['version_conflict', { reason: 'person_wrote', day: today() }])
    expect(ok(await call(P.hal, 'GET', weeks(g, `/${week!.id}`))).markdown).toBe('4 points are open, as I see it.')
    // the record says who had it written, and that it was the agent
    const [event] = (await w.t.admin`select actor_user_id as who, source from spec_activity where project_id = ${g.id} and verb = 'specs.programme_week.written' order by id limit 1`) as Array<{ who: string; source: string }>
    expect(event).toEqual({ who: P.fay.userId, source: 'agent' })
  })

  test('only its Owners and Admins have it written, only in a chat of the programme, only in a turn that may write', async () => {
    const p = await project('Payments')
    const g = await programme([{ p, publishes: true }])
    expect(codeOf(await asAgent(g.id, P.hal, 'read_programme_state'))).toBeNull()
    expect(codeOf(await asAgent(g.id, P.hal, 'write_programme_week', { markdown: '0 points are open.' }))).toBe('forbidden')
    expect(await asAgent(g.id, P.fay, 'write_programme_week', { markdown: '0 points are open.' }, ['specs:read'])).toMatchObject({ listed: false, isError: true, structuredContent: { code: 'forbidden' } })
    expect(codeOf(await asAgent(g.id, P.fay, 'read_programme_state', {}, ['specs:read']))).toBeNull()
    for (const tool of ['read_programme_state', 'write_programme_week'] as const) {
      const r = await asAgent(p.id, P.pia, tool, tool === 'write_programme_week' ? { markdown: '1.' } : {})
      expect([codeOf(r), said(r)]).toEqual(['invalid_input', `invalid_input: ${p.key} is a project, not a programme: it has no weekly state.`])
      expect(codeOf(await asAgent(g.id, P.ian, tool, tool === 'write_programme_week' ? { markdown: '1.' } : {}))).toBe('not_found')
    }
    expect(ok(await call(P.fay, 'GET', weeks(g))).items).toEqual([])
  })
})

test('what the logs of both say: ids and counts, the person on their own side only', async () => {
  const p = await project('Audited')
  const g = await programme([{ p, publishes: true }])
  const r = await plan(g, { note: SECRET })
  ok(await call(P.fay, 'PUT', releases(g, `/${r.id}/projects/${p.id}`), { leftOut: true }))
  ok(await call(P.fay, 'PUT', releases(g, `/${r.id}/projects/${p.id}`), { leftOut: true }))
  ok(await call(P.fay, 'PUT', releases(g, `/${r.id}/projects/${p.id}`), { leftOut: false }))
  await ready(p, r)
  ok(await freeze(P.fay, g, r))
  const rows = async (projectId: string) =>
    (await w.t.admin`select verb, actor_user_id as who, data from spec_activity where project_id = ${projectId} and verb like 'specs.programme_release.%' order by id`) as Array<{ verb: string; who: string | null; data: Record<string, unknown> }>
  const verbs = (list: Awaited<ReturnType<typeof rows>>) => list.map((x) => [x.verb.split('.').at(-1), x.who])
  const [fay, pia] = [P.fay.userId, P.pia.userId]
  expect(verbs(await rows(g.id))).toEqual([['created', fay], ['left_out', fay], ['left_out', fay], ['named', null], ['frozen', fay]])
  expect(verbs(await rows(p.id))).toEqual([['left_out', null], ['left_out', null], ['named', pia]])
  const audit = (await w.t.admin`select action, details from audit_events where org_id = ${A} and action like 'specs.programme_%'`) as Array<{ action: string; details: unknown }>
  expect(audit.some((a) => a.action === 'specs.programme_release.frozen')).toBe(true)
  expect(JSON.stringify(audit)).not.toContain(SECRET)
})

test('thirty large projects are read in under two seconds', async () => {
  const made: Made[] = []
  for (let i = 0; i < 30; i++) made.push(await project(`Large ${i}`))
  const g = await programme(made.map((p) => ({ p, publishes: true })))
  const sql = w.t.admin
  const all = made.map((p) => p.id)
  // 40 specs, 1,000 work items, 200 test cases with five runs, 100 open points each
  for (const id of all) {
    await sql`insert into specs (select (jsonb_populate_record(null::specs, to_jsonb(s) || jsonb_build_object('id', gen_random_uuid(), 'slug', 'more-' || n))).* from specs s, generate_series(1, 39) n where s.project_id = ${id})`
    await sql`insert into work_items (id, org_id, project_id, number, title, status, blocked_reason, spec_id) select gen_random_uuid(), ${A}, ${id}, 100000 + n, 'x', (array['backlog','ready','blocked','in_progress','in_review','done','canceled'])[1 + n % 7], case when n % 7 = 2 then 'x' end, (select s.id from specs s where s.project_id = ${id} limit 1) from generate_series(1, 1000) n`
    await sql`insert into test_cases (id, org_id, project_id, number, title, steps) select gen_random_uuid(), ${A}, ${id}, 100000 + n, 'x', ${STEPS}::jsonb from generate_series(1, 200) n`
    await sql`insert into test_runs (id, org_id, project_id, name) select gen_random_uuid(), ${A}, ${id}, 'run ' || n from generate_series(1, 5) n`
    await sql`insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_steps, result, finished_at)
      select gen_random_uuid(), ${A}, ${id}, r.id, c.id, c.number, 1, 'x', ${STEPS}::jsonb, case when c.number % 4 = 0 then 'fail' else 'pass' end, now() from test_runs r join test_cases c on c.project_id = r.project_id where r.project_id = ${id}`
    await sql`insert into open_points (id, org_id, project_id, number, kind, state, title, source) select gen_random_uuid(), ${A}, ${id}, 100000 + n, 'contradiction', 'open', 'x', 'person' from generate_series(1, 100) n`
  }
  await sql`analyze`
  const r = await plan(g)
  await viewOf(P.hal, g, r)
  const from = performance.now()
  const v = await viewOf(P.hal, g, r)
  const ms = performance.now() - from
  expect(v).toMatchObject({ counted: 30, totals: { openPoints: 3000, tests: { failed: 1500, total: 6000 }, phases: { total: 3600 } } })
  expect(itemsInAll(v.totals) + v.totals.items.canceled).toBe(30_000)
  expect(ms).toBeLessThan(2000)
  w.deps.logger.info('programme view read', { event: 'test.programme_view', ms: Math.round(ms) })
})
