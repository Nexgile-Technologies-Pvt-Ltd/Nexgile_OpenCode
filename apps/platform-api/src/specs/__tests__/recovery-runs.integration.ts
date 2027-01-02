/**
 * RPO-7.1 on PostgreSQL and OPS-01's fake GitHub: a long recovery run, its plan and its states, through the real routes
 * and the two jobs that read the Git host.
 *
 * - The plan holds every file that counts as code exactly once, or says why not; the same numbers as the code coverage.
 *   90,000 files of one repository are planned in under ten seconds.
 * - One run of a project that has not ended, also when two people ask at once. States, the budget, an agent that cannot work.
 * - What is probably never used is left out by name, unless a person put it back or the run takes it (DBR-8).
 * - Areas are changed while the run is active as long as they have not started: named, ordered, left out, divided, put
 *   together; two people at once; bad input.
 * - A host that is slow, fails or is gone; a run stopped, deleted or switched off while it is planned.
 * - Once a run ended: which areas' files changed since.
 * - Roles, another organisation, another project, signed out, the kill switch.
 * - What `get_code_coverage` tells a chat of long runs (RPO-7.3).
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { RECOVERY_LIMITS, SPECS_RECOVERY_ROUTES, type CodeCoverage, type RecoveryArea, type RecoveryAreaPage, type RecoveryRun, type RecoveryRunList } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { shareAiConnection, setDefaultAiConnection, type SharedAiConnection } from '../../../test/helpers/ai-connection.ts'
import { githubConfigOf } from '../../../test/helpers/github.ts'
import { testFixtures } from '../../../test/helpers/github-world.ts'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { projectRepositories } from '../design-docs/coverage.ts'
import { sharedTrees } from '../design-docs/link-check.ts'
import { TreeReadingError } from '../design-docs/tree-store.ts'
import { compareRun, planRun, registerRecoveryJobs, type RecoveryPlanEnv } from '../recovery/jobs.ts'
import { comparesForPush } from '../recovery/pushes.ts'
import { areaFinder } from '../recovery/plan.ts'
import { recoveryPlanEnv } from '../recovery/routes.ts'
import { endRun, RECOVERY_COMPARE_JOB, RECOVERY_PLAN_JOB } from '../recovery/service.ts'
import { readRun } from '../recovery/store.ts'
import type { GitEvent } from '../../modules/git/event-bus.ts'
import type { GitHostClient, GitTreeEntry } from '../repo-sync/git-host.ts'
import { saysUnused } from '../unused-code/__tests__/known.ts'
import { putBack } from '../unused-code/store.ts'
import { archiveProject, connectRepository, createProject, DEFAULT_SPECS_LIMITS, disconnectRepository, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

const ALPHA = 'octo-org/alpha'
const BETA = 'octo-org/beta'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }
type Who = 'owner' | 'admin' | 'editor' | 'second' | 'commenter' | 'viewer' | 'stranger' | 'outsider'

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let env: RecoveryPlanEnv
let ai: SharedAiConnection
let A = ''
const git = { alpha: '', beta: '' }
const P = {} as Record<Who, Person>

/** A commit of `files` (null: deleted) on main of `repo`, as a push would leave it. */
async function push(repo: string, files: Record<string, string | null>): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const token = ((await t.json()) as { token: string }).token
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${repo}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (res.status >= 300) throw new Error(`${method} ${path} answered ${res.status} ${await res.text()}`)
    return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } } }
  }
  const head = await api('GET', '/branches/main')
  const tree = await api('POST', '/git/trees', { base_tree: head.commit.commit.tree.sha, tree: Object.entries(files).map(([path, content]) => (content === null ? { path, mode: '100644', type: 'blob', sha: null } : { path, mode: '100644', type: 'blob', content })) })
  const commit = await api('POST', '/git/commits', { message: 'code', tree: tree.sha, parents: [head.commit.sha] })
  await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
  // the head is kept for half a minute
  sharedTrees.clear()
  return commit.sha
}

const many = (folder: string, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${folder}/f${String(i).padStart(3, '0')}.ts`, `export const n = ${i}\n`]))

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = fixtures.repositories.map((r) => (r.fullName === ALPHA || r.fullName === BETA ? { ...r, source: 'infra/dev/fixtures/hello-world' } : r))
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) }, closed: ['specs.full_depth'] })
  c = await twoOrgs(w, 'rec')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'second', 'commenter', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`rec-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  ai = await shareAiConnection(w, P.owner, A)
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  env = recoveryPlanEnv(w.deps)
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.recovery_runs', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const [key, fullName, external] of [['alpha', ALPHA, '50001'], ['beta', BETA, '50002']] as const) {
    git[key] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[key]}, ${A}, ${installation}, 'github', ${external}, ${fullName}, 'main', true, ${`${gh.webUrl}/${fullName}`}, ${`${gh.webUrl}/${fullName}.git`}, ${now})`
  }
  // Billing and Orders of a fair size, a large folder, small ones, tests, a picture and a copied library
  await push(ALPHA, { ...many('src/billing', 30), ...many('src/orders', 25), ...many('src/generic', 45), ...many('src/tiny', 2), ...many('src/small', 3), ...many('lib', 12), ...many('tests', 4), 'src/billing/f000.test.ts': 'x', 'logo.png': 'no picture', 'node_modules/left-pad/index.js': 'x' })
}, 120_000)

/** What must never be in a log line, an audit entry or an activity row: paths, names and reasons of a plan. */
const SECRETS = ['src/billing', 'src/orders', 'Rechnungen und Steuern', 'nobody uses this any more']
afterAll(async () => {
  const kept = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.recovery%' union all select data::text from spec_activity where verb like 'specs.recovery%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...(w?.lines ?? []), ...(off?.lines ?? [])].join('\n')
  await w?.close()
  await gh?.stop()
  expect(kept.length).toBeGreaterThan(0)
  for (const secret of SECRETS) {
    expect(kept).not.toContain(secret)
    expect(logs).not.toContain(secret)
  }
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  sharedTrees.clear()
  // a fresh minute of rate limits for each test
  w.clock.now += 61_000
})

// ---- helpers ----

type RouteName = keyof typeof SPECS_RECOVERY_ROUTES
type Ids = { projectId: string; runId: string }
type Params = { orgId?: string; projectId: string; runId?: string; areaId?: string }
/** Calls the route and holds a good answer against its schema. */
async function call(who: Person | null, name: RouteName, params: Params, body?: unknown, via: WorldApp = w, query = ''): Promise<Answer> {
  const r = SPECS_RECOVERY_ROUTES[name]
  const path = r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? (params.orgId ?? A) : (params as unknown as Record<string, string>)[k]!))
  const a = await via.call(who, r.method, path + query, body)
  if (a.status < 300) r.response.parse(a.body)
  return a
}
function ok<T = RecoveryRun>(a: Answer, status = 200): T {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const reasonOf = (a: Answer): [number, string] => [a.status, a.body.error?.details?.reason ?? a.body.error?.code]
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], who = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId })
const by = (who: Person) => ({ userId: who.userId, source: 'person' as const })

let n = 0
async function aProject(repos: readonly string[] = [git.alpha]): Promise<{ projectId: string; connections: string[] }> {
  return inOrg(async (tx) => {
    const project = await createProject(tx, sctx, by(P.owner), { name: 'Recovery', key: `RC${++n}`, description: 'RPO-7', visibility: 'private' })
    for (const [who, role] of [['admin', 'admin'], ['editor', 'editor'], ['second', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, by(P.owner), project.id, P[who].userId, role)
    const connections: string[] = []
    for (const gitRepositoryId of repos) connections.push((await connectRepository(tx, sctx, by(P.owner), project.id, { gitRepositoryId })).id)
    return { projectId: project.id, connections }
  })
}
const FIRST = { attempt: 1, maxAttempts: 60 }
/** The host with some answers of its own. */
const withOwn = (host: GitHostClient, own: Partial<GitHostClient>): GitHostClient => Object.assign(Object.create(host) as GitHostClient, own)
/** A run whose areas are listed. */
async function aPlan(body: Record<string, unknown> = {}, repos?: readonly string[]): Promise<Ids & { connections: string[]; run: RecoveryRun }> {
  const p = await aProject(repos)
  const { id } = ok(await call(P.editor, 'specs.recovery.create', p, body), 201)
  await planRun(env, A, id, FIRST)
  return { ...p, runId: id, run: await get({ ...p, runId: id }) }
}
const get = async (ids: Ids, who = P.editor) => ok(await call(who, 'specs.recovery.get', ids))
const areas = async (ids: Ids, query = '', who = P.editor) => ok<RecoveryAreaPage>(await call(who, 'specs.recovery.areas', ids, undefined, w, query)).items
const names = (list: readonly RecoveryArea[]) => list.map((a) => a.name)
/** A started run with a budget. */
async function started(body: Record<string, unknown> = {}): Promise<Awaited<ReturnType<typeof aPlan>>> {
  const ids = await aPlan(body)
  ok(await call(P.admin, 'specs.recovery.setBudget', ids, { budgetUsd: 50 }))
  return { ...ids, run: ok(await call(P.editor, 'specs.recovery.start', ids)) }
}
const change = (ids: Ids, area: RecoveryArea, body: Record<string, unknown>, who = P.editor) => call(who, 'specs.recovery.updateArea', { ...ids, areaId: area.id }, { version: area.version, ...body })
const holding = (list: readonly RecoveryArea[], place: string) => list.find((a) => a.paths.some((p) => p.path === place))!
/** What the work on an area will write (RPO-7.2). */
const work = (area: RecoveryArea, state: string, costUsd = 0) => w.t.admin`update recovery_areas set state = ${state}, cost_usd = ${costUsd}, version = version + 1 where id = ${area.id}`
const jobsOf = async (kind: string, runId: string) => (await w.t.admin`select max_attempts as max from jobs where kind = ${kind} and payload->>'runId' = ${runId}`) as Array<{ max: number }>

// ---- tests ----

describe('the plan (RPO-7.1)', () => {
  test('every file that counts as code is in exactly one area or left out with its reason, as the coverage counts them', async () => {
    const m = await aPlan({ filesPerArea: 40 }, [git.alpha, git.beta])
    expect(m.run).toMatchObject({ state: 'planned', filesPerArea: 40, spentUsd: 0, budgetUsd: null, createdBy: { id: P.editor.userId }, startedBy: null })
    const cov = ok<CodeCoverage>(await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/code-coverage`))
    const list = await areas(m)
    for (const [i, repo] of m.run.repositories.entries()) {
      const counted = cov.repositories[i]!
      // DBR-7: the coverage counts no tests; a run can be asked to take them, so they are code here
      const tests = counted.leftOut!.groups.find((g) => g.reason === 'tests')?.files ?? 0
      expect(repo).toMatchObject({ id: m.connections[i]!, fullName: counted.fullName, commitSha: counted.commitSha, files: counted.files! + tests, error: null, truncated: false })
      const own = list.filter((a) => a.repository.id === repo.id)
      expect(own.reduce((s, a) => s + a.files, 0)).toBe(repo.planned!)
      const codeLeftOut = repo.leftOut.filter((l) => l.reason === 'tests' || l.reason === 'covered').reduce((s, l) => s + l.files, 0)
      expect(repo.planned! + codeLeftOut).toBe(counted.files! + tests)
      expect(repo.leftOut.filter((l) => l.reason !== 'tests' && l.reason !== 'covered').reduce((s, l) => s + l.files, 0)).toBe(counted.leftOut!.files - tests)
      expect(own.every((a) => a.commitSha === counted.commitSha && a.state === 'waiting' && a.files <= 40)).toBe(true)
    }
    expect(m.run.areas).toEqual({ waiting: list.length, running: 0, done: 0, failed: 0, left_out: 0 })
    expect(m.run.files).toBe(list.reduce((s, a) => s + a.files, 0))
    expect(list.map((a) => a.position)).toEqual(list.map((_, i) => i + 1))
    // the folders of a fair size are areas of their own, the small ones are together, the large one is divided
    expect(names(list.filter((a) => a.repository.fullName === ALPHA))).toEqual(['lib, Files at the root', 'src/billing +1', 'src/generic/f000.ts … f022.ts', 'src/generic/f023.ts … f044.ts', 'src/orders +2'])
    // the four files under tests/, the one beside its code, and hello-world's own
    expect(m.run.repositories[0]!.leftOut.find((l) => l.reason === 'tests')).toMatchObject({ files: expect.any(Number), folders: expect.arrayContaining(['tests/', 'src/billing/']) })
  })

  test('the paths of the areas hold each file of the tree once', async () => {
    const m = await aPlan({ filesPerArea: 20, withTests: true })
    const list = await areas(m)
    const [repo] = await inOrg((tx) => projectRepositories(tx, m.projectId))
    const ref = { orgId: A, repositoryId: repo!.id, owner: 'octo-org', name: 'alpha' }
    const host = env.host(A, repo!)
    const { entries } = await host.readTreeListing(ref, (await host.getBranchHead(ref, 'main'))!.treeSha)
    const seen = new Map<string, number>()
    for (const e of entries) {
      if (e.type !== 'blob') continue
      const holders = list.filter((a) => areaFinder([a])(e.path) !== null)
      expect(holders.length).toBeLessThanOrEqual(1)
      if (holders[0] && /\.(ts|js|md|json)$/.test(e.path)) seen.set(holders[0].id, (seen.get(holders[0].id) ?? 0) + 1)
    }
    for (const a of list) expect(seen.get(a.id) ?? 0).toBeGreaterThanOrEqual(a.files)
    expect(m.run.repositories[0]!.leftOut.some((l) => l.reason === 'tests')).toBe(false)
  })

  test('only the repositories somebody chose; one that is not of this project is refused', async () => {
    const p = await aProject([git.alpha, git.beta])
    const other = await aProject([git.beta])
    const bad = await call(P.editor, 'specs.recovery.create', p, { repositoryIds: [p.connections[0], other.connections[0]] })
    expect([bad.status, bad.body.error.details[0]?.path ?? bad.body.error.details.fields?.[0]?.path]).toEqual([400, 'body.repositoryIds'])
    const { id } = ok(await call(P.editor, 'specs.recovery.create', p, { repositoryIds: [p.connections[1]!.toUpperCase()] }), 201)
    await planRun(env, A, id, FIRST)
    expect((await get({ ...p, runId: id })).repositories.map((r) => r.fullName)).toEqual([BETA])
  })

  test('files that a document describes are left out as described, unless the run takes them again', async () => {
    const p = await aProject()
    const doc = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${p.projectId}/documents`, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' })
    expect(doc.status).toBe(201)
    await w.t.admin`insert into spec_document_links (id, org_id, project_id, document_id, kind, href, target_path, position) values (${Bun.randomUUIDv7()}, ${A}, ${p.projectId}, ${doc.body.id}, 'code', 'src/billing', 'src/billing', 0)`
    const { id } = ok(await call(P.editor, 'specs.recovery.create', p, {}), 201)
    await planRun(env, A, id, FIRST)
    const ids = { ...p, runId: id }
    expect((await get(ids)).repositories[0]!.leftOut.find((l) => l.reason === 'covered')).toEqual({ reason: 'covered', files: 30, folders: ['src/billing/'] })
    ok(await call(P.editor, 'specs.recovery.stop', ids))
    const again = ok(await call(P.editor, 'specs.recovery.create', p, { withCovered: true }), 201)
    await planRun(env, A, again.id, FIRST)
    const whole = await get({ ...p, runId: again.id })
    expect(whole).toMatchObject({ withCovered: true })
    expect(whole.repositories[0]!.leftOut.some((l) => l.reason === 'covered')).toBe(false)
  })

  test('files with nothing but probably unused code are left out by name, unless somebody put them back, the run takes them, or the switch is off (DBR-8)', async () => {
    const p = await aProject()
    const known = { projectId: p.projectId, connectionId: p.connections[0]!, userId: P.editor.userId, at: new Date(w.clock.now) }
    await inOrg((tx) => saysUnused(tx, known, ['src/small/f000.ts', 'src/small/f001.ts', 'src/orders/f007.ts', 'src/gone.ts']))
    const unusedOf = async (body: Record<string, unknown>, e = env) => {
      const { id } = ok(await call(P.editor, 'specs.recovery.create', p, body), 201)
      await planRun(e, A, id, FIRST)
      const run = await get({ ...p, runId: id })
      const [repo] = run.repositories
      // every file is in an area or has a reason, whichever it is
      expect(repo!.planned! + repo!.leftOut.filter((l) => ['tests', 'covered', 'unused', 'plan_full'].includes(l.reason)).reduce((sum, l) => sum + l.files, 0)).toBe(repo!.files!)
      ok(await call(P.editor, 'specs.recovery.stop', { ...p, runId: id }))
      return { withUnused: run.withUnused, unused: repo!.leftOut.find((l) => l.reason === 'unused') }
    }
    const all = { reason: 'unused' as const, files: 3, folders: ['src/small/', 'src/orders/'], named: ['src/orders/f007.ts', 'src/small/f000.ts', 'src/small/f001.ts'] }
    expect(await unusedOf({})).toEqual({ withUnused: false, unused: all })
    expect(await unusedOf({ withUnused: true })).toEqual({ withUnused: true, unused: undefined })
    expect(await unusedOf({}, { ...env, unusedEnabled: () => false })).toEqual({ withUnused: false, unused: undefined })
    await inOrg((tx) => putBack(tx, p.projectId, known.connectionId, { file: 'src/small/f001.ts', in: null, name: 'f001' }, { userId: P.editor.userId, at: known.at }))
    expect((await unusedOf({})).unused).toEqual({ ...all, files: 2, folders: ['src/orders/', 'src/small/'], named: ['src/orders/f007.ts', 'src/small/f000.ts'] })
  })

  test('90,000 files are planned in under ten seconds, and every one of them is planned', async () => {
    const p = await aProject()
    const { id } = ok(await call(P.editor, 'specs.recovery.create', p, {}), 201)
    const entries: GitTreeEntry[] = Array.from({ length: 90_000 }, (_, i) => ({ path: `apps/a${i % 30}/m${i % 290}/part${i % 7}/File${i}.java`, sha: 'b'.repeat(40), size: 4_000, type: 'blob', mode: '100644' }))
    const host = { getBranchHead: async () => ({ commitSha: 'c'.repeat(40), treeSha: 'd'.repeat(40) }), readTreeListing: async () => ({ entries, truncated: false }) } as unknown as GitHostClient
    const at = performance.now()
    await planRun({ ...env, host: () => host }, A, id, FIRST)
    const took = performance.now() - at
    const run = await get({ ...p, runId: id })
    expect(run).toMatchObject({ state: 'planned', files: 90_000 })
    expect(run.repositories[0]).toMatchObject({ files: 90_000, planned: 90_000, leftOut: [] })
    expect(run.areas.waiting).toBeGreaterThanOrEqual(900)
    expect(took).toBeLessThan(10_000)
    // pages of at most 200, in the order of the run, until there is no next one
    const all: RecoveryArea[] = []
    for (let after: number | null = 0; after !== null; ) {
      const page: RecoveryAreaPage = ok(await call(P.viewer, 'specs.recovery.areas', { ...p, runId: id }, undefined, w, `?after=${after}`))
      expect(page.items.length).toBeLessThanOrEqual(RECOVERY_LIMITS.areasPage)
      all.push(...page.items)
      after = page.next
    }
    expect(new Set(all.map((a) => a.id)).size).toBe(run.areas.waiting)
  })

  test('all repositories of a project are planned, also those after the fifty that the coverage reads', async () => {
    const p = await aProject([])
    const [{ installation }] = (await w.t.admin`select installation_id as installation from repositories where id = ${git.alpha}`) as [{ installation: string }]
    for (let i = 0; i < 55; i++) {
      const id = Bun.randomUUIDv7()
      const name = `octo-org/service-${n}-${i}`
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${id}, ${A}, ${installation}, 'github', ${`9${n}${1000 + i}`}, ${name}, 'main', true, ${`${gh.webUrl}/${name}`}, ${`${gh.webUrl}/${name}.git`}, now())`
      await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_by) values (${Bun.randomUUIDv7()}, ${A}, ${p.projectId}, ${id}, ${P.owner.userId})`
    }
    const { id } = ok(await call(P.editor, 'specs.recovery.create', p, {}), 201)
    const host = { getBranchHead: async () => ({ commitSha: 'c'.repeat(40), treeSha: 'd'.repeat(40) }), readTreeListing: async () => ({ entries: [{ path: 'src/main.ts', sha: 'b'.repeat(40), size: 10, type: 'blob', mode: '100644' }], truncated: false }) } as unknown as GitHostClient
    await planRun({ ...env, host: () => host }, A, id, FIRST)
    expect(await get({ ...p, runId: id })).toMatchObject({ files: 55, areas: { waiting: 55 } })
  })
})

describe('one run of a project (RPO-7.1)', () => {
  test('a second one is refused with the active one, also when two people ask at once, and allowed once it ended', async () => {
    const p = await aProject()
    const both = await Promise.all([call(P.editor, 'specs.recovery.create', p, {}), call(P.second, 'specs.recovery.create', p, {})])
    expect(both.map((a) => a.status).sort()).toEqual([201, 409])
    const run = both.find((a) => a.status === 201)!.body as RecoveryRun
    const refused = both.find((a) => a.status === 409)!
    expect(refused.body.error).toMatchObject({ code: 'conflict', details: { reason: 'recovery_active', runId: run.id, state: 'planning' } })
    expect(await jobsOf(RECOVERY_PLAN_JOB, run.id)).toHaveLength(1)
    await planRun(env, A, run.id, FIRST)
    expect((await call(P.editor, 'specs.recovery.create', p, {})).body.error.details).toMatchObject({ reason: 'recovery_active', runId: run.id, state: 'planned' })
    ok(await call(P.editor, 'specs.recovery.stop', { ...p, runId: run.id }))
    const next = ok(await call(P.second, 'specs.recovery.create', p, {}), 201)
    const list = ok<RecoveryRunList>(await call(P.viewer, 'specs.recovery.list', p))
    expect(list.items.map((r) => [r.id, r.state])).toEqual([[next.id, 'planning'], [run.id, 'stopped']])
  })

  test('without a repository there is nothing to plan; one that was disconnected while it was planned ends the run', async () => {
    const none = await aProject([])
    expect(reasonOf(await call(P.editor, 'specs.recovery.create', none, {}))).toEqual([409, 'recovery_no_repository'])
    const p = await aProject()
    const { id } = ok(await call(P.editor, 'specs.recovery.create', p, {}), 201)
    await inOrg((tx) => disconnectRepository(tx, sctx, by(P.owner), p.projectId, p.connections[0]!))
    await planRun(env, A, id, FIRST)
    expect(await get({ ...p, runId: id })).toMatchObject({ state: 'failed', error: 'repository_removed', allowed: [], estimate: null })
  })

  test('a repository that is disconnected while its files are read is planned with its name only', async () => {
    const p = await aProject([git.alpha, git.beta])
    const { id } = ok(await call(P.editor, 'specs.recovery.create', p, {}), 201)
    const during: RecoveryPlanEnv = {
      ...env,
      host: (orgId, repo) => {
        const host = env.host(orgId, repo)
        if (repo.id !== p.connections[1]) return host
        return withOwn(host, {
          getBranchHead: async (ref, branch) => {
            await inOrg((tx) => disconnectRepository(tx, sctx, by(P.owner), p.projectId, p.connections[1]!))
            return host.getBranchHead(ref, branch)
          },
        })
      },
    }
    await planRun(during, A, id, FIRST)
    const list = await areas({ ...p, runId: id })
    expect(new Set(list.filter((a) => a.repository.fullName === BETA).map((a) => a.repository.id))).toEqual(new Set([null]))
    expect(new Set(list.filter((a) => a.repository.fullName === ALPHA).map((a) => a.repository.id))).toEqual(new Set([p.connections[0]!]))
  })

  test('a repository that is disconnected later leaves its areas readable, with its name', async () => {
    const m = await aPlan({}, [git.alpha, git.beta])
    const before = await areas(m)
    await inOrg((tx) => disconnectRepository(tx, sctx, by(P.owner), m.projectId, m.connections[1]!))
    const after = await areas(m)
    expect(after).toHaveLength(before.length)
    expect(after.filter((a) => a.repository.id === null).every((a) => a.repository.fullName === BETA)).toBe(true)
  })
})

describe('starting, pausing and what it may cost (RPO-7.1)', () => {
  test('a run starts with a budget only; the states follow each other and say what is allowed next', async () => {
    const m = await aPlan()
    expect(m.run.allowed).toEqual(['plan', 'start', 'stop'])
    expect(m.run.estimate).toMatchObject({ basis: 'assumed', areas: 0 })
    expect(reasonOf(await call(P.editor, 'specs.recovery.start', m))).toEqual([409, 'recovery_no_budget'])
    expect(reasonOf(await call(P.editor, 'specs.recovery.pause', m))).toEqual([409, 'recovery_state'])
    expect(ok(await call(P.admin, 'specs.recovery.setBudget', m, { budgetUsd: 12.5 }))).toMatchObject({ budgetUsd: 12.5, allowed: ['plan', 'start', 'stop', 'budget'] })
    expect(ok(await call(P.editor, 'specs.recovery.start', m))).toMatchObject({ state: 'running', startedBy: { id: P.editor.userId }, allowed: ['plan', 'pause', 'stop'] })
    expect((await call(P.second, 'specs.recovery.start', m)).body.error.details).toEqual({ reason: 'recovery_state', state: 'running' })
    expect(ok(await call(P.second, 'specs.recovery.pause', m))).toMatchObject({ state: 'paused', pause: 'person', allowed: ['plan', 'continue', 'stop'] })
    expect(ok(await call(P.editor, 'specs.recovery.continue', m))).toMatchObject({ state: 'running', pause: null })
    expect(ok(await call(P.editor, 'specs.recovery.stop', m))).toMatchObject({ state: 'stopped', allowed: [], estimate: null, endedAt: expect.any(String) })
    for (const name of ['start', 'pause', 'continue', 'stop'] as const) expect(reasonOf(await call(P.editor, `specs.recovery.${name}`, m))).toEqual([409, 'recovery_state'])
    expect(reasonOf(await call(P.admin, 'specs.recovery.setBudget', m, { budgetUsd: 20 }))).toEqual([409, 'recovery_state'])
    const [first] = await areas(m)
    expect(reasonOf(await change(m, first!, { leftOut: true }))).toEqual([409, 'recovery_state'])
    const said = (await w.t.admin`select data->>'change' as change from spec_activity where object_id = ${m.runId} order by id`) as Array<{ change: string }>
    expect(said.map((s) => s.change)).toEqual(['created', 'planned', 'budget', 'started', 'paused', 'continued', 'stopped'])
  })

  test('the budget: not less than what is spent, whole cents within the limits; a spent one stops the start', async () => {
    const m = await started()
    await w.t.admin`update recovery_runs set spent_usd = 20.004 where id = ${m.runId}`
    expect((await call(P.owner, 'specs.recovery.setBudget', m, { budgetUsd: 20 })).body.error.details).toEqual({ reason: 'recovery_budget_below_spent', spentUsd: 20.004 })
    ok(await call(P.owner, 'specs.recovery.setBudget', m, { budgetUsd: 20.01 }))
    await w.t.admin`update recovery_runs set spent_usd = 20.01, state = 'paused', pause = 'budget' where id = ${m.runId}`
    expect(reasonOf(await call(P.editor, 'specs.recovery.continue', m))).toEqual([409, 'recovery_budget_spent'])
    ok(await call(P.owner, 'specs.recovery.setBudget', m, { budgetUsd: 30 }))
    expect(ok(await call(P.editor, 'specs.recovery.continue', m)).state).toBe('running')
    for (const budgetUsd of [0, 0.5, -1, 10.005, 10_001, '20', null]) expect((await call(P.owner, 'specs.recovery.setBudget', m, { budgetUsd })).status).toBe(400)
  })

  test('nothing starts while no area waits, or while the agent has no AI connection', async () => {
    const m = await aPlan({ filesPerArea: 300 })
    ok(await call(P.admin, 'specs.recovery.setBudget', m, { budgetUsd: 10 }))
    await setDefaultAiConnection(w, P.owner, A, null)
    try {
      expect((await call(P.editor, 'specs.recovery.start', m)).body.error).toMatchObject({ code: 'agent_not_ready', details: { reason: 'no_default_connection' } })
    } finally {
      await setDefaultAiConnection(w, P.owner, A, ai.slug)
    }
    for (const a of await areas(m)) ok(await change(m, a, { leftOut: true }))
    expect(reasonOf(await call(P.editor, 'specs.recovery.start', m))).toEqual([409, 'recovery_no_areas'])
    expect((await get(m)).files).toBe(0)
  })
})

describe('changing the plan (RPO-7.1)', () => {
  test('while the run is active, only areas that have not started change', async () => {
    const m = await started({ filesPerArea: 40 })
    const [working, done, waiting, failed] = await areas(m)
    await work(working!, 'running')
    await work(done!, 'done', 0.8)
    await work(failed!, 'failed', 0.4)
    const now = await areas(m)
    for (const i of [0, 1]) {
      for (const body of [{ leftOut: true }, { name: 'Other' }, { after: null }]) expect(reasonOf(await change(m, now[i]!, body))).toEqual([409, 'recovery_area_started'])
      expect(reasonOf(await call(P.editor, 'specs.recovery.mergeAreas', { ...m, areaId: waiting!.id }, { version: waiting!.version, areaId: now[i]!.id, areaVersion: now[i]!.version }))).toEqual([409, 'recovery_area_started'])
      expect(reasonOf(await call(P.editor, 'specs.recovery.splitArea', { ...m, areaId: now[i]!.id }, { version: now[i]!.version, paths: ['x'] }))).toEqual([409, 'recovery_area_started'])
    }
    expect(ok<RecoveryArea>(await change(m, waiting!, { leftOut: true, reason: 'nobody uses this any more' }))).toMatchObject({ state: 'left_out', reason: 'nobody uses this any more' })
    // one that failed is tried again, and what it cost stays
    await w.t.admin`update recovery_areas set tries = 3, last_error = 'turn_failed' where id = ${failed!.id}`
    expect(ok<RecoveryArea>(await change(m, now[3]!, { leftOut: false }))).toMatchObject({ state: 'waiting', tries: 0, lastError: null, costUsd: 0.4 })
    expect((await get(m)).areas).toMatchObject({ running: 1, done: 1, failed: 0, left_out: 1 })
  })

  test('order: after another area, or first of those that have not started; positions stay without a gap', async () => {
    const m = await started({ filesPerArea: 20 })
    const list = await areas(m)
    expect(list.length).toBeGreaterThanOrEqual(5)
    await work(list[0]!, 'done')
    ok(await change(m, list[4]!, { after: null }))
    ok(await change(m, list[1]!, { after: list[3]!.id }))
    const now = await areas(m)
    expect(now.slice(0, 5).map((a) => a.id)).toEqual([list[0]!.id, list[4]!.id, list[2]!.id, list[3]!.id, list[1]!.id])
    expect(now.map((a) => a.position)).toEqual(now.map((_, i) => i + 1))
    for (const after of [list[1]!.id, Bun.randomUUIDv7()]) expect((await change(m, now[4]!, { after })).status).toBe(400)
  })

  test('divided between its places and put together again: no file is lost, and a name a person gave stays', async () => {
    const m = await aPlan({ filesPerArea: 100 })
    const list = await areas(m)
    const total = list.reduce((s, a) => s + a.files, 0)
    const whole = list.find((a) => a.paths.length >= 2)!
    const place = whole.paths[0]!
    const part = ok<RecoveryArea>(await call(P.editor, 'specs.recovery.splitArea', { ...m, areaId: whole.id }, { version: whole.version, paths: [place.path] }), 200)
    expect(part).toMatchObject({ paths: [place], files: place.files, state: 'waiting', position: whole.position + 1, commitSha: whole.commitSha })
    const [rest] = (await areas(m)).filter((a) => a.id === whole.id)
    expect(rest).toMatchObject({ files: whole.files - place.files, paths: whole.paths.slice(1) })
    expect(rest!.name).not.toBe(whole.name)
    const named = ok<RecoveryArea>(await change(m, rest!, { name: '  Rechnungen und Steuern 🧾 ' }))
    expect(named.name).toBe('Rechnungen und Steuern 🧾')
    const one = ok<RecoveryArea>(await call(P.second, 'specs.recovery.mergeAreas', { ...m, areaId: named.id }, { version: named.version, areaId: part.id, areaVersion: part.version }))
    expect(one).toMatchObject({ files: whole.files, name: 'Rechnungen und Steuern 🧾' })
    const after = await areas(m)
    expect(after.reduce((s, a) => s + a.files, 0)).toBe(total)
    expect(after.map((a) => a.position)).toEqual(after.map((_, i) => i + 1))
    // what an area cannot give away
    for (const paths of [['not/there/'], one.paths.map((p) => p.path), []]) expect((await call(P.editor, 'specs.recovery.splitArea', { ...m, areaId: one.id }, { version: one.version, paths })).status).toBe(400)
  })

  test('two areas of different repositories, with too many files, or the same one twice are not put together', async () => {
    const m = await aPlan({ filesPerArea: 300 }, [git.alpha, git.beta])
    const list = await areas(m)
    const [x, y] = [list[0]!, list.at(-1)!]
    const merge = (a: RecoveryArea, b: RecoveryArea) => call(P.editor, 'specs.recovery.mergeAreas', { ...m, areaId: a.id }, { version: a.version, areaId: b.id, areaVersion: b.version })
    expect(reasonOf(await merge(x, y))).toEqual([409, 'recovery_other_repository'])
    expect((await merge(x, x)).status).toBe(400)
    const small = await aPlan({ filesPerArea: 40 })
    const [a, b] = await areas(small)
    await w.t.admin`update recovery_areas set files = 290 where id = ${a!.id}`
    expect((await call(P.editor, 'specs.recovery.mergeAreas', { ...small, areaId: a!.id }, { version: a!.version, areaId: b!.id, areaVersion: b!.version })).body.error.details).toMatchObject({ reason: 'recovery_area_too_large', max: 300 })
  })

  test('two people change one area: the second is told that it changed, and nothing is lost', async () => {
    const m = await aPlan()
    const [first] = await areas(m)
    const both = await Promise.all([change(m, first!, { name: 'One' }), change(m, first!, { name: 'Two' }, P.second)])
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    expect(both.find((a) => a.status === 409)!.body.error).toMatchObject({ code: 'version_conflict', details: { version: first!.version + 1 } })
    // the same change again changes nothing, so it is no new version
    const [now] = await areas(m)
    expect(ok<RecoveryArea>(await change(m, now!, { name: now!.name, leftOut: false })).version).toBe(now!.version)
  })

  test('bad input: nothing to change, a reason without leaving out, a name of two lines, one too long, hidden direction marks', async () => {
    const m = await aPlan()
    const [first] = await areas(m)
    const bad = [{}, { reason: 'x' }, { leftOut: false, reason: 'x' }, { name: '' }, { name: '   ' }, { name: 'a\nb' }, { name: 'x'.repeat(201) }, { name: 'a\u202eb' }, { leftOut: true, reason: 'x'.repeat(501) }, { state: 'done' }]
    for (const body of bad) expect([JSON.stringify(body).slice(0, 40), (await change(m, first!, body)).status]).toEqual([JSON.stringify(body).slice(0, 40), 400])
    expect((await change(m, first!, { name: '東'.repeat(200) })).status).toBe(200)
    for (const body of [{ filesPerArea: 19 }, { filesPerArea: 301 }, { filesPerArea: 50.5 }, { repositoryIds: [] }, { budgetUsd: 0 }, { other: 1 }]) expect((await call(P.owner, 'specs.recovery.create', await aProject(), body)).status).toBe(400)
  })
})

describe('the Git host (RPO-7.1)', () => {
  const stuck = (error: () => Error): GitHostClient => ({ getBranchHead: async () => { throw error() } }) as unknown as GitHostClient
  const planning = async () => {
    const p = await aProject([git.alpha, git.beta])
    const { id } = ok(await call(P.editor, 'specs.recovery.create', p, {}), 201)
    return { ...p, runId: id }
  }

  test('a list that is still being read makes the plan wait; after the last try the repository is in it with the reason', async () => {
    const ids = await planning()
    const reading: RecoveryPlanEnv = { ...env, host: (orgId, repo) => (repo.id === ids.connections[1] ? stuck(() => new TreeReadingError(5, null)) : env.host(orgId, repo)) }
    const wait = await planRun(reading, A, ids.runId, { attempt: 59, maxAttempts: 60 }).catch((e: unknown) => e)
    expect(wait).toBeInstanceOf(RetryJobAt)
    expect((await get(ids)).state).toBe('planning')
    await planRun(reading, A, ids.runId, { attempt: 60, maxAttempts: 60 })
    const run = await get(ids)
    expect(run).toMatchObject({ state: 'planned', error: null })
    expect(run.repositories[1]).toMatchObject({ fullName: BETA, error: 'reading_files', files: null, planned: null, commitSha: null })
    expect((await areas(ids)).every((a) => a.repository.fullName === ALPHA)).toBe(true)
  })

  test('a host that does not answer is asked again a few times, then the run fails when nothing could be read', async () => {
    const ids = await planning()
    gh.fault({ method: 'GET', path: /\/repos\//, status: 502 } as never)
    await expect(planRun(env, A, ids.runId, FIRST)).rejects.toThrow()
    expect((await get(ids)).state).toBe('planning')
    await planRun(env, A, ids.runId, { attempt: 5, maxAttempts: 60 })
    expect(await get(ids)).toMatchObject({ state: 'failed', error: 'github_unavailable', allowed: [] })
    // and the project can have another run
    gh.clearFaults()
    ok(await call(P.editor, 'specs.recovery.create', ids, {}), 201)
  })

  test('a run that is stopped while it is planned stays stopped, and its plan is not written', async () => {
    const ids = await planning()
    const slow: RecoveryPlanEnv = {
      ...env,
      host: (orgId, repo) => {
        const host = env.host(orgId, repo)
        return withOwn(host, {
          getBranchHead: async (ref, branch) => {
            await call(P.editor, 'specs.recovery.stop', ids)
            return host.getBranchHead(ref, branch)
          },
        })
      },
    }
    await planRun(slow, A, ids.runId, FIRST)
    expect((await get(ids)).state).toBe('stopped')
    expect(await areas(ids)).toEqual([])
    // and a job that comes twice does nothing the second time
    await planRun(env, A, ids.runId, FIRST)
    expect(await areas(ids)).toEqual([])
  })

  test('the job: a run is never left waiting for a plan nobody makes, and one that is switched off ends', async () => {
    const jobs = new JobRegistry()
    let e: RecoveryPlanEnv = env
    registerRecoveryJobs(jobs, () => e)
    registerRecoveryJobs(jobs, () => e)
    const run = (kind: string, runId: string, attempt: number, orgId: string | null = A) => jobs.get(kind)!.handler({ runId }, { orgId, attempt, maxAttempts: jobs.get(kind)!.maxAttempts! } as JobContext)
    const broken = await planning()
    e = { ...env, now: () => { throw new Error('broken') } }
    await expect(run(RECOVERY_PLAN_JOB, broken.runId, 1)).rejects.toThrow()
    e = { ...env, codeRules: () => { throw new Error('broken') } }
    await expect(run(RECOVERY_PLAN_JOB, broken.runId, 1)).rejects.toThrow('broken')
    e = { ...env, recoveryEnabled: () => { throw new Error('broken') } }
    await expect(run(RECOVERY_PLAN_JOB, broken.runId, 59)).rejects.toThrow('broken')
    expect((await get(broken)).state).toBe('planning')
    await expect(run(RECOVERY_PLAN_JOB, broken.runId, 60)).rejects.toThrow('broken')
    expect(await get(broken)).toMatchObject({ state: 'failed', error: 'internal' })
    const switchedOff = await planning()
    e = { ...env, recoveryEnabled: () => false }
    await run(RECOVERY_PLAN_JOB, switchedOff.runId, 1)
    expect(await get(switchedOff)).toMatchObject({ state: 'failed', error: 'paused' })
    e = env
    await run(RECOVERY_PLAN_JOB, Bun.randomUUIDv7(), 1)
    await run(RECOVERY_PLAN_JOB, switchedOff.runId, 1, null)
  })
})

describe('what changed since (RPO-7.1, step 9)', () => {
  test('once the run ended, each area that is done says how many of its files changed, came or went', async () => {
    const m = await started({ filesPerArea: 30 })
    const list = await areas(m)
    const billing = holding(list, 'src/billing/')
    const orders = holding(list, 'src/orders/')
    await work(billing, 'done', 1)
    await work(orders, 'done', 1)
    await push(ALPHA, { 'src/billing/f001.ts': 'export const changed = 1\n', 'src/billing/f002.ts': null, 'src/billing/new.ts': 'export const fresh = 1\n', 'src/billing/picture.png': 'no code', 'src/generic/f001.ts': 'changed\n' })
    ok(await call(P.editor, 'specs.recovery.stop', m))
    expect(await jobsOf(RECOVERY_COMPARE_JOB, m.runId)).toHaveLength(1)
    // the first try finds the host down, and the job comes again
    gh.fault({ method: 'GET', path: /\/repos\//, status: 502 } as never)
    await expect(compareRun(env, A, m.runId, { attempt: 1, maxAttempts: 20 })).rejects.toThrow()
    gh.clearFaults()
    sharedTrees.clear()
    await compareRun(env, A, m.runId, { attempt: 2, maxAttempts: 20 })
    const now = await areas(m)
    expect(now.find((a) => a.id === billing.id)!.changedFiles).toBe(3)
    expect(now.find((a) => a.id === orders.id)!.changedFiles).toBe(0)
    // one that nobody worked on says nothing
    expect(now.filter((a) => a.state === 'waiting').every((a) => a.changedFiles === null)).toBe(true)
    await push(ALPHA, { 'src/billing/f002.ts': 'export const n = 2\n', 'src/billing/new.ts': null, 'src/billing/picture.png': null })
  })

  test('a host that tells the difference is asked for it; a list that was cut or a commit that is gone says "not known"', async () => {
    const m = await started({ filesPerArea: 30 })
    const orders = holding(await areas(m), 'src/orders/')
    await work(orders, 'done', 1)
    ok(await call(P.editor, 'specs.recovery.stop', m))
    const path = 'src/orders/zz.ts'
    const withDifference = (answer: Awaited<ReturnType<NonNullable<GitHostClient['changedFiles']>>>): RecoveryPlanEnv => ({ ...env, host: (orgId, repo) => withOwn(env.host(orgId, repo), { changedFiles: async () => answer }) })
    await push(ALPHA, { [path]: 'export const z = 1\n' })
    const changed = async () => holding(await areas(m), 'src/orders/').changedFiles
    for (const unknown of [null, { files: [{ path, mode: '100644' }], truncated: true }]) {
      await compareRun(withDifference(unknown), A, m.runId, FIRST)
      expect(await changed()).toBeNull()
    }
    await compareRun({ ...env, host: (orgId, repo) => withOwn(env.host(orgId, repo), { getCommit: async () => null }) }, A, m.runId, FIRST)
    expect(await changed()).toBeNull()
    await compareRun(withDifference({ files: [{ path, mode: '100644' }, { path, mode: '100644' }], truncated: false }), A, m.runId, FIRST)
    expect(await changed()).toBe(1)
    await push(ALPHA, { [path]: null })
  })

  test('WLK-2: a push after the run counts them again, once however often the host sends it; no other branch, no older run, not while it is off', async () => {
    const older = await started({ filesPerArea: 30 })
    await work(holding(await areas(older), 'src/orders/'), 'done', 1)
    ok(await call(P.editor, 'specs.recovery.stop', older))
    w.clock.now += 61_000
    // another run of the same project
    const { id } = ok(await call(P.editor, 'specs.recovery.create', older, { filesPerArea: 30, withCovered: true }), 201)
    await planRun(env, A, id, FIRST)
    const m = { projectId: older.projectId, runId: id }
    ok(await call(P.admin, 'specs.recovery.setBudget', m, { budgetUsd: 50 }))
    ok(await call(P.editor, 'specs.recovery.start', m))
    await work(holding(await areas(m), 'src/orders/'), 'done', 1)
    ok(await call(P.editor, 'specs.recovery.stop', m))
    await compareRun(env, A, m.runId, FIRST)
    const changed = async () => holding(await areas(m), 'src/orders/').changedFiles
    expect(await changed()).toBe(0)

    await push(ALPHA, { 'src/orders/later.ts': 'export const later = 1\n' })
    const event = (deliveryId: string, ref = 'refs/heads/main', repositoryId = git.alpha) =>
      ({ provider: 'github', orgId: A, repositoryId, event: 'push', action: null, deliveryId, payload: { ref, before: '1'.repeat(40), after: '2'.repeat(40), repository: { default_branch: 'main' } } }) as unknown as GitEvent
    const on = { db: w.t.db, enabled: () => true }
    expect(await comparesForPush({ ...on, enabled: () => false }, event('d-1'))).toEqual([])
    expect(await comparesForPush(on, event('d-1', 'refs/heads/topic'))).toEqual([])
    expect(await comparesForPush(on, event('d-1', 'refs/tags/v1'))).toEqual([])
    expect(await comparesForPush(on, event('d-1', undefined, Bun.randomUUIDv7()))).toEqual([])
    const before = (await jobsOf(RECOVERY_COMPARE_JOB, m.runId)).length
    const olderBefore = (await jobsOf(RECOVERY_COMPARE_JOB, older.runId)).length
    for (const _ of [1, 2]) expect(await comparesForPush(on, event('d-2'))).toContain(m.runId)
    expect(await comparesForPush(on, event('d-2'))).not.toContain(older.runId)
    expect((await jobsOf(RECOVERY_COMPARE_JOB, m.runId)).length).toBe(before + 1)
    expect((await jobsOf(RECOVERY_COMPARE_JOB, older.runId)).length).toBe(olderBefore)
    sharedTrees.clear()
    // whoever has the page of the run open reads the areas again when their mark is another one
    const mark = async () => ok(await call(P.editor, 'specs.recovery.get', m)).areasMark
    const marks = [await mark(), await mark()]
    await compareRun(env, A, m.runId, FIRST)
    expect(await changed()).toBe(1)
    marks.push(await mark(), await mark())
    expect([marks[0] === marks[1], marks[1] === marks[2], marks[2] === marks[3]]).toEqual([true, false, true])
    await push(ALPHA, { 'src/orders/later.ts': null })
  })

  test('a project whose system was switched off: a push does not count its areas again, also not one that waited; opened again, the next push does', async () => {
    const m = await started({ filesPerArea: 30 })
    await work(holding(await areas(m), 'src/orders/'), 'done', 1)
    ok(await call(P.editor, 'specs.recovery.stop', m))
    await compareRun(env, A, m.runId, FIRST)
    const changed = async () => holding(await areas(m), 'src/orders/').changedFiles
    const event = (deliveryId: string) =>
      ({ provider: 'github', orgId: A, repositoryId: git.alpha, event: 'push', action: null, deliveryId, payload: { ref: 'refs/heads/main', before: '1'.repeat(40), after: '3'.repeat(40), repository: { default_branch: 'main' } } }) as unknown as GitEvent
    const on = { db: w.t.db, enabled: () => true }
    await push(ALPHA, { 'src/orders/closed.ts': 'export const closed = 1\n' })
    sharedTrees.clear()
    const open = await switchOff(w.t.admin, A, m.projectId)
    try {
      expect(await comparesForPush(on, event('closed-1'))).not.toContain(m.runId)
      // one that was queued before that day
      await compareRun(env, A, m.runId, FIRST)
      expect(await changed()).toBe(0)
    } finally {
      await open()
    }
    expect(await comparesForPush(on, event('closed-2'))).toContain(m.runId)
    await compareRun(env, A, m.runId, FIRST)
    expect(await changed()).toBe(1)
    await push(ALPHA, { 'src/orders/closed.ts': null })
  })

  test('a run that has not ended is not compared, and one that ends without a finished area queues nothing', async () => {
    const m = await started()
    ok(await call(P.editor, 'specs.recovery.stop', m))
    expect(await jobsOf(RECOVERY_COMPARE_JOB, m.runId)).toHaveLength(0)
    // the work itself ends a run too, with nobody's name on it (RPO-7.2)
    const next = await started()
    await work((await areas(next))[0]!, 'done', 1)
    await compareRun(env, A, next.runId, FIRST)
    expect((await areas(next)).every((a) => a.changedFiles === null)).toBe(true)
    await inOrg(async (tx) => endRun(w.t.db, tx, { audit: w.deps.auditSink }, null, (await readRun(tx, next.runId, { lock: true }))!, 'done', new Date(w.clock.now)))
    expect(await get(next)).toMatchObject({ state: 'done' })
    expect((await w.t.admin`select source, actor_user_id as who from spec_activity where object_id = ${next.runId} and data->>'change' = 'done'`)[0]).toEqual({ source: 'system', who: null })
  })
})

describe('who may do what (RPO-7.1)', () => {
  test('editors and above plan and start, an admin of the project says what it may cost, everybody with a role reads', async () => {
    const p = await aProject()
    for (const who of ['viewer', 'commenter'] as const) expect((await call(P[who], 'specs.recovery.create', p, {})).status).toBe(403)
    expect((await call(P.editor, 'specs.recovery.create', p, { budgetUsd: 5 })).body.error.code).toBe('forbidden')
    expect(ok<RecoveryRunList>(await call(P.viewer, 'specs.recovery.list', p))).toEqual({ items: [], enabled: true, mayPlan: false, maySetBudget: false })
    const { id } = ok(await call(P.admin, 'specs.recovery.create', p, { budgetUsd: 5 }), 201)
    await planRun(env, A, id, FIRST)
    const ids = { ...p, runId: id }
    const [area] = await areas(ids, '', P.viewer)
    const writes: Array<[RouteName, unknown]> = [
      ['specs.recovery.start', undefined],
      ['specs.recovery.pause', undefined],
      ['specs.recovery.continue', undefined],
      ['specs.recovery.stop', undefined],
      ['specs.recovery.updateArea', { version: 1, leftOut: true }],
      ['specs.recovery.splitArea', { version: 1, paths: ['x'] }],
      ['specs.recovery.mergeAreas', { version: 1, areaId: area!.id, areaVersion: 1 }],
    ]
    for (const [name, body] of writes) for (const who of ['viewer', 'commenter'] as const) expect([name, (await call(P[who], name, { ...ids, areaId: area!.id }, body)).status]).toEqual([name, 403])
    for (const who of ['viewer', 'commenter', 'editor'] as const) expect((await call(P[who], 'specs.recovery.setBudget', ids, { budgetUsd: 9 })).status).toBe(403)
    expect((await get(ids, P.viewer)).allowed).toEqual([])
    expect(ok(await call(P.editor, 'specs.recovery.start', ids)).state).toBe('running')
    expect(ok(await call(P.owner, 'specs.recovery.setBudget', ids, { budgetUsd: 9 })).budgetUsd).toBe(9)
    expect(ok<RecoveryRunList>(await call(P.admin, 'specs.recovery.list', p))).toMatchObject({ mayPlan: true, maySetBudget: true })
  })

  test('somebody without a role, another organisation, another project and a stranger to the site see nothing', async () => {
    const m = await aPlan()
    const [area] = await areas(m)
    const other = await aProject()
    const at = { ...m, areaId: area!.id }
    const all: Array<[RouteName, unknown]> = [
      ['specs.recovery.get', undefined],
      ['specs.recovery.areas', undefined],
      ['specs.recovery.start', undefined],
      ['specs.recovery.pause', undefined],
      ['specs.recovery.continue', undefined],
      ['specs.recovery.stop', undefined],
      ['specs.recovery.setBudget', { budgetUsd: 5 }],
      ['specs.recovery.updateArea', { version: 1, leftOut: true }],
      ['specs.recovery.splitArea', { version: 1, paths: ['src/orders/'] }],
      ['specs.recovery.mergeAreas', { version: 1, areaId: area!.id, areaVersion: 1 }],
    ]
    for (const [name, body] of all) {
      expect([name, (await call(P.stranger, name, at, body)).status]).toEqual([name, 404])
      expect([name, (await call(P.outsider, name, at, body)).status]).toEqual([name, 404])
      expect([name, (await call(P.outsider, name, { ...at, orgId: c.orgB.id }, body)).status]).toEqual([name, 404])
      expect([name, (await call(P.owner, name, { ...at, projectId: other.projectId }, body)).status]).toEqual([name, 404])
      expect([name, (await call(null, name, at, body)).status]).toEqual([name, 401])
    }
    // an area of another run of the same person
    const second = await aPlan()
    expect((await call(P.owner, 'specs.recovery.updateArea', { ...second, areaId: area!.id }, { version: 1, leftOut: true })).status).toBe(404)
    expect((await get(m)).areas.left_out).toBe(0)
  })

  test('switched off: everything can be read and says so, nothing can be changed', async () => {
    const m = await aPlan()
    const [area] = await areas(m)
    for (const [name, body] of [['specs.recovery.create', {}], ['specs.recovery.start', undefined], ['specs.recovery.stop', undefined], ['specs.recovery.setBudget', { budgetUsd: 5 }], ['specs.recovery.updateArea', { version: 1, leftOut: true }]] as const) {
      const a = await call(P.owner, name, { ...m, areaId: area!.id }, body, off)
      expect([name, a.status, a.body.error.code]).toEqual([name, 403, 'feature_disabled'])
    }
    expect(ok(await call(P.owner, 'specs.recovery.get', m, undefined, off))).toMatchObject({ enabled: false, allowed: [] })
    expect(ok<RecoveryRunList>(await call(P.owner, 'specs.recovery.list', m, undefined, off))).toMatchObject({ enabled: false, mayPlan: false, maySetBudget: false })
  })

  test('an archived project answers nothing, and a run goes with its project', async () => {
    const m = await aPlan()
    await inOrg((tx) => archiveProject(tx, sctx, by(P.owner), m.projectId))
    expect((await call(P.owner, 'specs.recovery.get', m)).status).toBe(404)
    await w.t.admin`delete from spec_projects where id = ${m.projectId}`
    expect((await w.t.admin`select (select count(*) from recovery_runs where id = ${m.runId})::int + (select count(*) from recovery_areas where run_id = ${m.runId})::int as n`)[0].n).toBe(0)
  })
})

describe('a chat hears of long runs (RPO-7.3)', () => {
  async function coverageFor(who: Person, projectId: string, via: WorldApp = w) {
    const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = new Client({ name: 'Recovery test', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => via.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
    try {
      const out = (await client.callTool({ name: 'get_code_coverage', arguments: { project: projectId } })) as { isError?: boolean; structuredContent: { longRun?: { url: string; state: string | null } }; content: Array<{ text: string }> }
      expect(out.isError).toBeUndefined()
      return { longRun: out.structuredContent.longRun, text: out.content[0]!.text }
    } finally {
      await client.close()
    }
  }

  test('with many files that no document covers it names the page to plan one on, to who may; while one goes on it says so', async () => {
    const ids = await aProject([git.alpha, git.beta])
    const [{ key }] = (await w.t.admin`select key from spec_projects where id = ${ids.projectId}`) as [{ key: string }]
    // a small product is one for a chat
    expect((await coverageFor(P.editor, ids.projectId)).longRun).toBeUndefined()
    const large = many('large', 500)
    await push(BETA, large)
    try {
      const offer = await coverageFor(P.editor, ids.projectId)
      expect(offer.longRun).toEqual({ url: expect.stringMatching(new RegExp(`/o/${c.orgA.slug}/specs/${key}/recovery$`)), state: null })
      expect(offer.text).toMatch(/This is much for a chat: \d{3} files that no document covers\./)
      expect(offer.text.split('\n').at(-1)).toEndWith(offer.longRun!.url)
      expect((await coverageFor(P.viewer, ids.projectId)).longRun).toBeUndefined()
      expect((await coverageFor(P.editor, ids.projectId, off)).longRun).toBeUndefined()
    } finally {
      await push(BETA, Object.fromEntries(Object.keys(large).map((path) => [path, null])))
    }
    const { id: runId } = ok(await call(P.editor, 'specs.recovery.create', ids, {}), 201)
    const going = await coverageFor(P.editor, ids.projectId)
    expect(going.longRun!.state).toBe('planning')
    expect(going.text).toContain('A long recovery run of this project has not ended (planning)')
    ok(await call(P.editor, 'specs.recovery.stop', { ...ids, runId }))
    expect((await coverageFor(P.editor, ids.projectId)).longRun).toBeUndefined()
  })
})
