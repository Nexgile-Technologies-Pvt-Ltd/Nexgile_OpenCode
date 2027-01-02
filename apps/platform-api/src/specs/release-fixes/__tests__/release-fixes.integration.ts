/**
 * RPO-14 on PostgreSQL, OPS-01's fake GitHub and PLT-06's fake GitLab with real repositories: a push on the Git event bus,
 * its job, the rows, the routes and the notice. The same cases run on both hosts:
 *
 * - a fix on a branch that a release names is listed once with its commit, whatever the number of pushes; one that the
 *   default branch has under another commit id is not; a push to another branch, or to the default branch, finds nothing;
 * - it closes when a push brings it to the default branch, and when it is taken back on its release branch;
 * - a merge of the default branch is no change of the release branch, a merge of another branch is one; a forced push, a
 *   branch made anew and a push of many commits;
 * - two pushes close together whose jobs run in the other order;
 * - a branch that was deleted is watched no more, until it is pushed again;
 * - a host that limits calls or fails: the job runs again and goes on where it was;
 * - Make a work item, Not needed and Open again, by role; the notice after a day.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { ReleaseFixes, type ReleaseFix } from '@nexgile/platform-client'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { FakeGitRepository, type FileContent } from '../../../../test/fakes/git-repository.ts'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../../jobs/registry.ts'
import { createGitTokenDeps } from '../../../modules/git/connections.ts'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { catchUp } from '../../open-again.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { releaseFixesEnv } from '../index.ts'
import { COMMITS } from '../look.ts'
import { registerReleaseFixNotices, TELL_JOB } from '../notices.ts'
import { LEAVE_OUT_FROM, LOOK_JOB, RECHECK_JOB, registerReleaseFixJobs, registerReleaseFixPushes } from '../pushes.ts'
import { KEPT_DAYS } from '../store.ts'

setDefaultTimeout(90_000)

type Host = 'github' | 'gitlab'
type Files = Record<string, FileContent>
const GITHUB = 'octo-org/shop'
const GITLAB = 'acme/platform/shop'
const GITLAB_PROJECT = 9714
const HOSTS = ['github', 'gitlab'] as const

let gh: FakeGitHub
let gitlab: FakeGitLab
let w: OrgsWorld
let app: WorldApp
let off: WorldApp
let deps: AppDeps
let queue: JobQueue
let stopPushes: () => void
let sctx: SpecsContext
let A = ''
const on = { watched: true, releases: true, reads: true }
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const git: Record<Host, string> = { github: '', gitlab: '' }
const repo = {} as Record<Host, FakeGitRepository>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const org = () => `/api/v1/orgs/${A}`

const headOf = (host: Host, branch = 'main') => repo[host].head(branch)
let messages = 0
/** One commit on a branch, made from `from` when it is not there. */
function commit(host: Host, branch: string, files: Files, o: { from?: string; merges?: string[] } = {}): string {
  const parent = o.from ?? headOf(host, branch) ?? headOf(host)!
  // a push that rewrites the branch
  if (o.from && headOf(host, branch)) git1(host, 'update-ref', `refs/heads/${branch}`, o.from)
  const sha = repo[host].write(branch, files, { parent, message: `commit ${++messages}`, ...(o.merges ? { merges: o.merges } : {}) })!
  return sha
}
const git1 = (host: Host, ...args: string[]) => {
  const r = Bun.spawnSync(['git', '-C', repo[host].dir, ...args])
  if (r.exitCode !== 0) throw new Error(r.stderr.toString())
}

let deliveries = 0
/** The host's event of a push, as its webhook brings it to the bus. */
const pushEvent = (host: Host, branch: string, before: string | null, after: string | null): GitEvent => {
  const none = '0'.repeat(40)
  const payload = { ref: `refs/heads/${branch}`, before: before ?? none, after: after ?? none, ...(after === null ? { deleted: true } : {}) }
  return {
    provider: host,
    orgId: A,
    repositoryId: git[host],
    event: host === 'github' ? 'push' : 'Push Hook',
    action: null,
    deliveryId: `rf-${++deliveries}`,
    payload: { ...payload, ...(host === 'github' ? { repository: { default_branch: 'main' } } : { object_kind: 'push', project: { default_branch: 'main' } }) },
  } as unknown as GitEvent
}
const publish = (e: GitEvent) => deps.git.bus.publish(e)

/** Runs the queued jobs of a kind; what each failed with, or null. */
async function run(kind: string, at?: number): Promise<Array<Error | null>> {
  if (at === undefined) await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  else await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed') and run_at <= ${new Date(at)}`
  const out: Array<Error | null> = []
  for (const job of await queue.claim('release-fixes-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    const failed = await registry.get(job.kind)!.handler(job.payload, ctx).then(
      () => null,
      (err: unknown) => err as Error,
    )
    await (failed ? queue.fail(job.id, 'release-fixes-test', failed) : queue.complete(job.id, 'release-fixes-test'))
    out.push(failed)
  }
  return out
}
/** The jobs of the bus's pushes. */
async function settle(): Promise<number> {
  const all = [...(await run(LOOK_JOB)), ...(await run(RECHECK_JOB))]
  expect(all.filter(Boolean)).toEqual([])
  return all.length
}

/** A push of these commits with its event and its jobs: the branch's new head. */
async function push(host: Host, branch: string, files: Files | Files[], o: { from?: string; merges?: string[] } = {}): Promise<string> {
  const before = headOf(host, branch)
  let after = ''
  for (const [i, f] of [files].flat().entries()) after = commit(host, branch, f, i === 0 ? o : {})
  await publish(pushEvent(host, branch, before, after))
  await settle()
  return after
}

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = [{ fullName: GITHUB, id: 52_140, private: true, defaultBranch: 'main' }]
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: [GITHUB], users: ['octo-owner'] }]
  gh = await startFakeGitHub({ port: 0, fixtures })
  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  gitlab.addGroup({ id: 78, fullPath: 'acme/platform', parentId: 77 })
  gitlab.addProject({ id: GITLAB_PROJECT, path: 'shop', groupId: 78 })
  gitlab.seedRepository(GITLAB_PROJECT, { 'README.md': '# Shop\n' })
  repo.github = new FakeGitRepository(join(gh.gitRoot, `${GITHUB}.git`))
  repo.gitlab = new FakeGitRepository(gitlab.repositoryPath(GITLAB_PROJECT))
  const net = createFakeNetwork()
  net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, 'relfix')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.commenter = await w.signIn('relfix-commenter@a.test')
  await addMember(w, A, P.commenter, 'editor')
  P.outsider = c.members.B.owner
  const gitTokens = {
    ...createGitTokenDeps({ db: w.t.db, config: w.config, auditSink: w.deps.auditSink, logger: log.logger, keys: w.deps.keys, registry: new MetricsRegistry(), now: () => w.clock.now }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  deps = { ...w.deps, gitTokens, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { gitTokens } })
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.release_fixes', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { gitTokens, flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  registerReleaseFixJobs(registry, { env: () => releaseFixesEnv(deps), enabled: () => on.watched })
  registerReleaseFixNotices(registry, () => ({ db: w.t.db, now: () => w.clock.now, notifier: createSpecsNotifier(w.deps.notifier), logger: log.logger, enabled: () => on.watched }))
  stopPushes = registerReleaseFixPushes({ bus: deps.git.bus, db: w.t.db, logger: log.logger, now: () => w.clock.now, watched: () => on.watched, releases: () => on.releases, reads: () => on.reads })
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  git.github = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${git.github}, ${A}, ${installation}, 'github', '52140', ${GITHUB}, 'main', true, ${`${gh.webUrl}/${GITHUB}`}, ${`${gh.webUrl}/${GITHUB}.git`}, ${now})`
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  gitlab.addToken(token, { kind: 'project', targetId: GITLAB_PROJECT, scopes: ['read_api', 'read_repository'] })
  const connected = await app.call(P.owner, 'POST', `${org()}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'shop' })
  expect(connected.status).toBe(201)
  git.gitlab = connected.body.repositories[0].id
}, 120_000)

afterAll(async () => {
  stopPushes?.()
  gitlab?.stop()
  if (w) {
    const lines = [...log.lines, ...w.lines].join('\n')
    // no branch, no file and no reason in a log line
    for (const word of ['release/', 'src/case-', 'written again']) expect(lines.includes(word)).toBe(false)
    await w.close()
  }
  await gh?.stop()
}, 60_000)

beforeEach(async () => {
  gh.clearFaults()
  Object.assign(on, { watched: true, releases: true, reads: true })
  // the pushes of this test are not looked at for the projects of earlier ones
  await w.t.admin`update spec_projects set archived_at = now() where org_id = ${A} and archived_at is null`
  await settle()
  await w.t.admin`delete from jobs where kind = ${TELL_JOB}`
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

let n = 0
interface Scene {
  host: Host
  projectId: string
  key: string
  /** The project's connection. */
  at: string
  /** The release's branch, of this scene alone. */
  release: string
  /** A file of the scene alone, on every branch made of it. */
  file: string
  /** The commit the release branch was made from. */
  cut: string
}

const LINES = Array.from({ length: 30 }, (_, i) => `export const line${i} = ${i}`)
/** The scene's file with lines changed: `{ 5: 'return 3' }`. */
const text = (changed: Record<number, string> = {}, lines: readonly string[] = LINES) => `${lines.map((l, i) => changed[i] ?? l).join('\n')}\n`

const pkg = (version: string) => `${JSON.stringify({ name: 'shop', version, private: true }, null, 2)}\n`

/** A project with a release that names its branch, and an automation that watches it (unless told otherwise). */
async function scene(host: Host, o: { trigger?: Record<string, unknown> | null; named?: boolean; branch?: string } = {}): Promise<Scene> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const key = `RF${++n}`
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Release fixes', key, description: 'RPO-14', visibility: 'private' })
      for (const role of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, actor, project.id, P[role].userId, role)
      return project.id
    },
    { userId: P.owner.userId },
  )
  const connection = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: git[host] })
  expect(connection.status).toBe(201)
  const file = `src/case-${n}/limits.ts`
  const cut = commit(host, 'main', { [file]: text(), 'package.json': pkg('4.0.0') })
  const release = o.branch ?? `release/${n}`
  git1(host, 'update-ref', `refs/heads/${release}`, cut)
  if (o.named !== false) {
    const made = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/releases`, { name: `Version ${n}`, kind: 'release', repositories: [{ repositoryId: connection.body.id, refType: 'branch', ref: release }] })
    expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  }
  const s: Scene = { host, projectId, key, at: connection.body.id, release, file, cut }
  if (o.trigger !== null) await automation(s, o.trigger ?? { releaseBranches: { ofReleases: true, patterns: [] } })
  return s
}

async function automation(s: Pick<Scene, 'projectId' | 'host'>, trigger: Record<string, unknown>): Promise<void> {
  const made = await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/automations`, { name: 'Code drift', trigger: { type: 'code_push', repositoryId: git[s.host], ...trigger }, action: { type: 'agent_job', kind: 'refine', target: 'steering-tech' } })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
}

async function list(s: Pick<Scene, 'projectId'>, who = P.viewer, through = app): Promise<ReleaseFixes> {
  const res = await through.call(who, 'GET', `${org()}/spec-projects/${s.projectId}/release-fixes`)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return ReleaseFixes.parse(res.body)
}
const change = (s: Pick<Scene, 'projectId'>, who: Person, fixId: string, what: 'work-item' | 'close' | 'open', body?: unknown, through = app) =>
  through.call(who, 'POST', `${org()}/spec-projects/${s.projectId}/release-fixes/${fixId}/${what}`, body)
/** `abc1234 release/5 missing` of each open fix. */
const said = (fixes: readonly ReleaseFix[]) => fixes.map((f) => [f.commit, f.branch, f.answer])
const open = async (s: Scene) => said((await list(s)).open)
/** What the project's activity says about the fixes of a scene: the last word of the verb, and by whom. */
const activity = async (s: Scene) =>
  ((await w.t.admin`select verb, source from spec_activity where project_id = ${s.projectId} and verb like 'specs.release_fixes.%' order by id`) as Array<{ verb: string; source: string }>).map((a) => [a.verb.split('.').at(-1), a.source])
const closed = async (s: Scene) => (await list(s)).closed.map((f) => [f.commit, f.closed!.outcome, f.closed!.commit])
const jobs = async (kind: string) => Number(((await w.t.admin`select count(*)::int as n from jobs where kind = ${kind}`) as Array<{ n: number }>)[0]!.n)

describe.each([...HOSTS])('pushes on %s', (host) => {
  test('a fix on the branch of a release is listed once with its commit; other branches and the default branch find nothing', async () => {
    const s = await scene(host)
    expect(await list(s)).toMatchObject({ state: 'ready', watched: true, open: [], closed: [], branches: [{ repositoryId: s.at, gitRepositoryId: git[host], branch: s.release, releases: [`Version ${n}`], gone: false, watched: true }] })
    const fix = await push(host, s.release, { [s.file]: text({ 5: 'export const line5 = 3' }), [`src/case-${n}/__tests__/limits.test.ts`]: 'test\n', 'CHANGELOG.md': `# ${n}\n` })
    const [found, ...more] = (await list(s)).open
    expect(more).toEqual([])
    expect(found).toEqual({
      id: expect.any(String),
      repositoryId: s.at,
      repository: host === 'github' ? GITHUB : GITLAB,
      provider: host,
      branch: s.release,
      alsoOn: [],
      releases: [`Version ${n}`],
      branchGone: false,
      mainBranch: 'main',
      commit: fix,
      commitUrl: host === 'github' ? `${gh.webUrl}/${GITHUB}/commit/${fix}` : `https://gitlab.test/${GITLAB}/-/commit/${fix}`,
      answer: 'missing',
      files: [{ path: s.file, line: expect.any(Number), url: expect.stringContaining(`${fix}/${s.file}#L`), answer: 'missing' }],
      moreFiles: 0,
      foundAt: new Date(w.clock.now).toISOString(),
      item: null,
      closed: null,
    })

    // the next pushes say nothing new about it, and what only documents or tests changed is no fix
    await push(host, s.release, { 'README.md': `# Version ${n}\n`, 'package.json': pkg(`5.0.${n}`) })
    expect(await open(s)).toEqual([[fix, s.release, 'missing']])
    // a push to a branch nobody watches, and to the default branch
    const looks = await jobs(LOOK_JOB)
    await push(host, `feature/${n}`, { [s.file]: text({ 9: 'export const line9 = 1' }) }, { from: s.cut })
    await push(host, 'main', { [s.file]: text({ 20: 'export const line20 = 2' }) })
    expect(await jobs(LOOK_JOB)).toBe(looks)
    expect(await open(s)).toEqual([[fix, s.release, 'missing']])
  })

  test('a fix that the default branch has under another commit id is not listed; one that comes there later closes', async () => {
    const s = await scene(host)
    const fixed = { 5: 'export const line5 = 3' }
    // picked to the default branch first, beside other changes there
    commit(host, 'main', { [s.file]: text({ ...fixed, 25: 'export const line25 = 1' }) })
    await push(host, s.release, { [s.file]: text(fixed) })
    expect(await list(s)).toMatchObject({ open: [], closed: [] })

    const second = await push(host, s.release, { [s.file]: text({ ...fixed, 12: 'export const line12 = 4' }) })
    expect(await open(s)).toEqual([[second, s.release, 'missing']])
    // an unrelated push to the default branch, then the fix, in a file that moved meanwhile
    await push(host, 'main', { [`src/case-${n}/other.ts`]: 'export {}\n' })
    expect(await open(s)).toEqual([[second, s.release, 'missing']])
    const moved = `lib/case-${n}/limits.ts`
    await push(host, 'main', { [s.file]: null, [moved]: text({ ...fixed, 25: 'export const line25 = 1' }) })
    expect(await open(s)).toEqual([[second, s.release, 'missing']])
    const picked = await push(host, 'main', { [moved]: text({ ...fixed, 12: 'export const line12 = 4', 25: 'export const line25 = 1' }) })
    expect(await open(s)).toEqual([])
    expect((await list(s)).closed).toMatchObject([{ commit: second, closed: { outcome: 'on_main', commit: picked, by: null, reason: null } }])
    expect((await activity(s)).at(-1)).toEqual(['on_main', 'system'])
  })

  test('a file that a fix brings counts as being there in another folder of the default branch, but only with its lines', async () => {
    const s = await scene(host)
    const guard = (tries: number) => `export function locked(tries: number, since: number): boolean {\n  return tries >= ${tries} && since < ${n * 1000} * 60\n}\n`
    const made = await push(host, s.release, { [`src/case-${n}/lock-guard.ts`]: guard(5) })
    expect(await open(s)).toEqual([[made, s.release, 'missing']])
    // another file of this name says something else
    await push(host, 'main', { [`src/other-${n}/lock-guard.ts`]: `export const guards = [${n}]\n` })
    expect(await open(s)).toEqual([[made, s.release, 'missing']])
    // the fix, picked where its folder has another name
    const picked = await push(host, 'main', { [`lib/moved-${n}/lock-guard.ts`]: guard(5) })
    expect(await open(s)).toEqual([])
    expect((await list(s)).closed).toMatchObject([{ commit: made, closed: { outcome: 'on_main', commit: picked } }])
    // the next one was on the default branch before
    await push(host, 'main', { [`lib/moved-${n}/told.ts`]: guard(7) })
    await push(host, s.release, { [`src/case-${n}/told.ts`]: guard(7) })
    expect(await open(s)).toEqual([])
  })

  test('two release branches with the same change make one fix; it closes when both took it back', async () => {
    const s = await scene(host, { trigger: { releaseBranches: { ofReleases: true, patterns: [`support/${n + 1}-*`] } } })
    const fixed = { 5: 'export const line5 = 3' }
    const first = await push(host, s.release, { [s.file]: text(fixed) })
    const other = `support/${n}-old`
    git1(host, 'update-ref', `refs/heads/${other}`, s.cut)
    await push(host, other, { [s.file]: text(fixed) })
    expect((await list(s)).open).toMatchObject([{ commit: first, branch: s.release, alsoOn: [other] }])
    await push(host, s.release, { [s.file]: text() })
    expect((await list(s)).open).toMatchObject([{ commit: first, branch: other, alsoOn: [], releases: [] }])
    await push(host, other, { [s.file]: text() })
    expect(await open(s)).toEqual([])
    expect(await closed(s)).toEqual([[first, 'taken_back', null]])
    // the project's activity says each once, as Nexgile's own: an open page reads its list again on it
    expect(await activity(s)).toEqual([['found', 'system'], ['taken_back', 'system']])
    // the same change once more is found again, in the same entry
    const again = await push(host, s.release, { [s.file]: text(fixed) })
    expect(await open(s)).toEqual([[again, s.release, 'missing']])
    expect(await closed(s)).toEqual([])

    // found on the other branch first: the release whose branch has it as well is named all the same
    const both = { ...fixed, 9: 'export const line9 = 3' }
    const early = await push(host, other, { [s.file]: text({ 9: 'export const line9 = 3' }) })
    await push(host, s.release, { [s.file]: text(both) })
    expect((await list(s)).open.find((f) => f.commit === early)).toMatchObject({ branch: other, alsoOn: [s.release], releases: [`Version ${n}`] })
  })

  test('a merge of the default branch is no change of the release branch; a merge of another branch is one, and a forced push is looked at from where it left', async () => {
    const s = await scene(host)
    const onMain = commit(host, 'main', { [s.file]: text({ 20: 'export const line20 = 7' }) })
    await push(host, s.release, { [s.file]: text({ 20: 'export const line20 = 7' }) }, { merges: [onMain] })
    expect(await open(s)).toEqual([])

    const branch = `fix/${n}`
    commit(host, branch, { [s.file]: text({ 2: 'export const line2 = 9', 20: 'export const line20 = 7' }) }, { from: headOf(host, s.release)! })
    const tip = commit(host, branch, { [s.file]: text({ 2: 'export const line2 = 8', 20: 'export const line20 = 7' }) })
    const merged = await push(host, s.release, { [s.file]: text({ 2: 'export const line2 = 8', 20: 'export const line20 = 7' }) }, { merges: [tip] })
    expect(await open(s)).toEqual([[merged, s.release, 'missing']])

    // the branch is pushed anew from its start, with another fix
    const forced = await push(host, s.release, { [s.file]: text({ 27: 'export const line27 = 0' }) }, { from: s.cut })
    expect(await open(s)).toEqual([[forced, s.release, 'missing']])
    expect(await closed(s)).toEqual([[merged, 'taken_back', null]])
  })

  test('code that is another on the default branch cannot be told', async () => {
    const s = await scene(host)
    commit(host, 'main', { [s.file]: text({}, LINES.map((l, i) => (i > 1 && i < 12 ? `${l} // again` : l))) })
    const fix = await push(host, s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    expect(await open(s)).toEqual([[fix, s.release, 'unclear']])
    // and the first ones on the list are the ones that are missing
    const second = await push(host, s.release, { [s.file]: text({ 5: 'export const line5 = 3', 25: 'export const line25 = 3' }) })
    expect(await open(s)).toEqual([[second, s.release, 'missing'], [fix, s.release, 'unclear']])
  })

  test('a branch that was deleted is watched no more until it is pushed again; its fixes stay and close', async () => {
    const s = await scene(host)
    const fix = await push(host, s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    git1(host, 'update-ref', '-d', `refs/heads/${s.release}`)
    await publish(pushEvent(host, s.release, fix, null))
    const looks = await jobs(LOOK_JOB)
    expect(await list(s)).toMatchObject({ branches: [{ branch: s.release, gone: true }], open: [{ commit: fix, branchGone: true }] })
    await settle()
    expect(await jobs(LOOK_JOB)).toBe(looks)
    await push(host, 'main', { [s.file]: text({ 5: 'export const line5 = 3' }) })
    expect(await closed(s)).toMatchObject([[fix, 'on_main', expect.any(String)]])
    // made again from the default branch, with a fix of its own
    const again = await push(host, s.release, { [s.file]: text({ 5: 'export const line5 = 3', 8: 'export const line8 = 0' }) }, { from: headOf(host)! })
    expect(await list(s)).toMatchObject({ branches: [{ gone: false }], open: [{ commit: again, branchGone: false }] })
  })

  test('of two pushes close together the second is looked at first: the change of the first is listed too, once', async () => {
    const s = await scene(host)
    const one = commit(host, s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    const two = commit(host, s.release, { [s.file]: text({ 5: 'export const line5 = 3', 20: 'export const line20 = 2' }) })
    await publish(pushEvent(host, s.release, one, two))
    await settle()
    expect(await open(s)).toEqual([[two, s.release, 'missing']])
    await publish(pushEvent(host, s.release, s.cut, one))
    await settle()
    expect((await open(s)).map(([c]) => c).sort()).toEqual([one, two].sort())
    // told again, and the next push: nothing more, and what a person closed stays closed
    const fixOne = (await list(s)).open.find((f) => f.commit === one)!
    expect((await change(s, P.editor, fixOne.id, 'close', { reason: 'Only version 5 has it' })).status).toBe(200)
    await publish(pushEvent(host, s.release, s.cut, one))
    await settle()
    await push(host, s.release, { 'README.md': `# Version ${n}\n` })
    expect(await open(s)).toEqual([[two, s.release, 'missing']])
  })

  test('a push that made the branch is looked at after the next one: what the branch was made with is listed', async () => {
    const s = await scene(host, { branch: `made/${++n}` })
    const one = commit(host, s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    const two = commit(host, s.release, { [s.file]: text({ 5: 'export const line5 = 3', 20: 'export const line20 = 2' }) })
    await publish(pushEvent(host, s.release, one, two))
    await publish(pushEvent(host, s.release, null, one))
    await settle()
    expect((await open(s)).map(([c]) => c).sort()).toEqual([one, two].sort())
  })

  test('a change of the first push that the second took back, or pushed off the branch, is not listed', async () => {
    const back = await scene(host)
    const one = commit(host, back.release, { [back.file]: text({ 5: 'export const line5 = 3' }) })
    const two = commit(host, back.release, { [back.file]: text() })
    await publish(pushEvent(host, back.release, one, two))
    await settle()
    await publish(pushEvent(host, back.release, back.cut, one))
    await settle()
    expect(await open(back)).toEqual([])

    const forced = await scene(host)
    const gone = commit(host, forced.release, { [forced.file]: text({ 5: 'export const line5 = 3' }) })
    const now = commit(host, forced.release, { [forced.file]: text({ 20: 'export const line20 = 2' }) }, { from: forced.cut })
    await publish(pushEvent(host, forced.release, gone, now))
    await settle()
    await publish(pushEvent(host, forced.release, forced.cut, gone))
    await settle()
    expect(await open(forced)).toEqual([[now, forced.release, 'missing']])
  })

  test('a push of many commits: the newest one by one, the older ones together; a new branch with that many says nothing of them', async () => {
    const s = await scene(host)
    const lines = [...LINES]
    const pushes = Array.from({ length: COMMITS + 3 }, (_, i) => {
      lines.push('', '', '', '', `export const more${i} = ${i}`)
      return { [s.file]: text({}, lines) }
    })
    await push(host, s.release, { [s.file]: text({ 0: 'export const line0 = 9' }) })
    await push(host, s.release, pushes.map((p) => ({ [s.file]: (p[s.file] as string).replace('line0 = 0', 'line0 = 9') })))
    expect((await list(s)).open).toHaveLength(COMMITS + 2)

    const large = `release/large-${n}`
    const made = await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/releases`, { name: `Large ${n}`, kind: 'release', repositories: [{ repositoryId: s.at, refType: 'branch', ref: large }] })
    expect(made.status).toBe(201)
    await push(host, large, Array.from({ length: COMMITS + 1 }, (_, i) => ({ [`src/case-${n}/large-${i}.ts`]: `export const large${i} = ${i}\n` })), { from: s.cut })
    expect((await list(s)).open.filter((f) => f.branch === large)).toEqual([])
    const next = await push(host, large, { [`src/case-${n}/next.ts`]: 'export const next = 1\n' })
    expect((await list(s)).open.filter((f) => f.branch === large).map((f) => f.commit)).toEqual([next])
  })
})

describe('what starts a look', () => {
  test('a push told twice is looked at once, and a job that ran twice adds nothing', async () => {
    const s = await scene('github')
    const before = headOf('github', s.release)
    const after = commit('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    const looks = await jobs(LOOK_JOB)
    const told = pushEvent('github', s.release, before, after)
    await publish(told)
    await publish(told)
    expect((await jobs(LOOK_JOB)) - looks).toBe(1)
    await settle()
    await publish(pushEvent('github', s.release, null, after))
    expect(await settle()).toBe(1)
    expect(await open(s)).toEqual([[after, s.release, 'missing']])
  })

  test('a pattern works without a release; the default branch is never a release branch; without a trigger nothing is watched', async () => {
    const s = await scene('github', { named: false, trigger: { releaseBranches: { ofReleases: false, patterns: ['release/*', '*'] } } })
    const looks = await jobs(LOOK_JOB)
    await push('github', 'main', { [s.file]: text({ 3: 'export const line3 = 0' }) })
    expect(await jobs(LOOK_JOB)).toBe(looks)
    const fix = await push('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    expect(await list(s)).toMatchObject({ watched: true, branches: [], open: [{ commit: fix, releases: [] }] })

    const plain = await scene('github', { trigger: { branches: ['release/*'] } })
    await push('github', plain.release, { [plain.file]: text({ 5: 'export const line5 = 3' }) })
    expect(await list(plain)).toMatchObject({ watched: false, open: [], branches: [{ branch: plain.release, watched: false }] })

    // a pattern for others: the release's branch is said to be watched by none
    const others = await scene('github', { trigger: { releaseBranches: { ofReleases: false, patterns: ['hotfix/*'] } } })
    expect(await list(others)).toMatchObject({ watched: true, branches: [{ branch: others.release, watched: false }] })
  })

  test('a branch with the longest name is watched, and two that differ at the end are two; a longer one does not hold up the push', async () => {
    const s = await scene('github', { named: false, trigger: { releaseBranches: { ofReleases: false, patterns: ['hotfix/**'] } } })
    const long = (end: string) => `hotfix/${'a'.repeat(123)}/${'b'.repeat(123)}${end}`
    expect(long('1')).toHaveLength(255)
    const first = await push('github', long('1'), { [s.file]: text({ 5: 'export const line5 = 3' }) })
    const second = await push('github', long('2'), { [s.file]: text({ 9: 'export const line9 = 3' }) })
    expect((await open(s)).sort()).toEqual([[first, long('1'), 'missing'], [second, long('2'), 'missing']].sort())
    const looks = await jobs(LOOK_JOB)
    // the same commit on two branches at the same time
    const at = headOf('github', long('1'))
    await publish(pushEvent('github', long('1'), second, at))
    await publish(pushEvent('github', long('2'), second, at))
    expect(await jobs(LOOK_JOB)).toBe(looks + 2)
    await publish(pushEvent('github', long('12'), first, second))
    await publish(pushEvent('github', long('12'), first, null))
    expect(await jobs(LOOK_JOB)).toBe(looks + 2)
    await settle()
  })

  test('nothing is queued or done while the switch is off, repositories are not read, or releases name no code', async () => {
    const s = await scene('github')
    const looks = await jobs(LOOK_JOB)
    for (const key of ['watched', 'reads', 'releases'] as const) {
      on[key] = false
      await push('github', s.release, { [s.file]: text({ 5: `export const line5 = '${key}'` }) })
      expect(await jobs(LOOK_JOB)).toBe(looks)
      on[key] = true
    }
    // queued, and turned off before it ran
    const before = headOf('github', s.release)
    const after = commit('github', s.release, { [s.file]: text({ 5: 'export const line5 = 4' }) })
    await publish(pushEvent('github', s.release, before, after))
    on.watched = false
    expect(await run(LOOK_JOB)).toEqual([null])
    on.watched = true
    expect(await open(s)).toEqual([])
    // turned on again: the next push is looked at from the commit before it
    const next = await push('github', s.release, { [s.file]: text({ 5: 'export const line5 = 4', 9: 'export const line9 = 4' }) })
    expect(await open(s)).toEqual([[next, s.release, 'missing']])
  })

  test('a project whose system was switched off: no fix is looked for and none is closed; opened again, the branch is looked at from where the list stood, without another push', async () => {
    const s = await scene('github')
    const first = await push('github', s.release, { [s.file]: text({ 5: 'export const line5 = 1' }) })
    expect(await open(s)).toEqual([[first, s.release, 'missing']])
    const before = headOf('github', s.release)
    const openAgain = await switchOff(w.t.admin, A, s.projectId)
    const [looks, rechecks, asked] = [await jobs(LOOK_JOB), await jobs(RECHECK_JOB), gh.requests.length]
    const after = commit('github', s.release, { [s.file]: text({ 5: 'export const line5 = 1', 9: 'export const line9 = 1' }) })
    await publish(pushEvent('github', s.release, before, after))
    // the fix comes to the default branch too
    await push('github', 'main', { [s.file]: text({ 5: 'export const line5 = 1' }) })
    expect([await jobs(LOOK_JOB), await jobs(RECHECK_JOB)]).toEqual([looks, rechecks])
    // jobs that were queued before that day
    const at = { projectId: s.projectId, repositoryId: s.at }
    await queue.enqueue({ kind: LOOK_JOB, orgId: A, payload: { ...at, branch: s.release, before, after, made: false }, dedupeKey: `late-look-${n}` })
    await queue.enqueue({ kind: RECHECK_JOB, orgId: A, payload: at, dedupeKey: `late-recheck-${n}` })
    expect([await run(LOOK_JOB), await run(RECHECK_JOB)]).toEqual([[null], [null]])
    expect(gh.requests.length).toBe(asked)
    expect([await open(s), await closed(s)]).toEqual([[[first, s.release, 'missing']], []])
    const again = () => w.t.db.withOrg(A, (tx) => catchUp(w.t.db, tx, s.projectId, new Date(w.clock.now)))
    await again()
    expect(await jobs(LOOK_JOB)).toBe(looks + 1)
    await openAgain()
    await again()
    await again()
    expect(await run(LOOK_JOB)).toEqual([null])
    expect((await open(s)).map(([commit]) => commit).sort()).toEqual([first, after].sort())
    const last = await push('github', s.release, { [s.file]: text({ 5: 'export const line5 = 1', 9: 'export const line9 = 1', 12: 'export const line12 = 1' }) })
    await push('github', 'main', { 'package.json': pkg('4.0.1') })
    expect((await open(s)).map(([commit]) => commit).sort()).toEqual([after, last].sort())
    expect((await closed(s)).map(([commit, outcome]) => [commit, outcome])).toEqual([[first, 'on_main']])
  })

  test('a host that limits calls or fails: the job runs again and goes on where it was', async () => {
    const s = await scene('github')
    const before = headOf('github', s.release)
    const first = commit('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    const second = commit('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3', 25: 'export const line25 = 3' }) })
    await publish(pushEvent('github', s.release, before, second))
    const reset = Math.floor(Date.now() / 1000) + 120
    gh.fault({ method: 'GET', path: /\/compare\//, status: 403, times: 1, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }, body: { message: 'API rate limit exceeded' } })
    expect(await run(LOOK_JOB)).toEqual([expect.any(RetryJobAt)])
    gh.fault({ method: 'GET', path: new RegExp(`/compare/${first}\\.\\.\\.${second}`), status: 502, times: 5 })
    const [failed] = await run(LOOK_JOB)
    expect(failed).toBeInstanceOf(Error)
    expect(await open(s)).toEqual([[first, s.release, 'missing']])
    gh.clearFaults()
    expect(await run(LOOK_JOB)).toEqual([null])
    expect(await open(s)).toEqual([[first, s.release, 'missing'], [second, s.release, 'missing']])
  })

  test('a comparison that is too large for the host is left out after some tries, and the commits after it are looked at', async () => {
    const s = await scene('github')
    const before = headOf('github', s.release)
    const large = commit('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    const after = commit('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3', 25: 'export const line25 = 3' }) })
    await publish(pushEvent('github', s.release, before, after))
    gh.fault({ method: 'GET', path: new RegExp(`/compare/${before}\\.\\.\\.${large}`), status: 502, times: 100 })
    for (let i = 1; i < LEAVE_OUT_FROM; i++) expect(await run(LOOK_JOB)).toEqual([expect.any(Error)])
    expect(await open(s)).toEqual([])
    expect(await run(LOOK_JOB)).toEqual([null])
    expect(await open(s)).toEqual([[after, s.release, 'missing']])
  })

  test('a name that changes at ten places in each of two hundred files is listed, and the pushes after it are looked at', async () => {
    const s = await scene('github')
    const code = (i: number, name: string) =>
      Array.from({ length: 80 }, (_, l) => (l % 8 === 3 ? `    final var total${l} = ${name}(orders${i}, customer, ${l});` : `    logger.info("Module ${i} came to its line ${l}");`)).join('\n')
    const files = Array.from({ length: 200 }, (_, i) => `services/case-${n}/orders/src/main/java/com/example/shop/orders/checkout/service/impl/OrderTotalServiceImpl${i}.java`)
    const brought = await push('github', s.release, Object.fromEntries(files.map((f, i) => [f, code(i, 'sumOf')])))
    const renamed = await push('github', s.release, Object.fromEntries(files.map((f, i) => [f, code(i, 'totalOf')])))
    const after = await push('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    expect(new Set((await open(s)).map((f) => f[0]))).toEqual(new Set([brought, renamed, after]))
  })

  test('a disconnected repository takes its rows with it', async () => {
    const s = await scene('github')
    await push('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    const res = await app.call(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/repositories/${s.at}`)
    expect(res.status).toBeLessThan(300)
    expect(await list(s)).toMatchObject({ open: [], branches: [] })
    expect(await w.t.admin`select 1 from release_branches where project_id = ${s.projectId}`).toHaveLength(0)
  })
})

describe('what people do with a fix', () => {
  test('Make a work item: one bug with what was found, however often it is asked for; it stays when the fix reaches the default branch', async () => {
    const s = await scene('github')
    const fix = await push('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    const id = (await list(s)).open[0]!.id
    for (const who of [P.commenter, P.viewer]) expect((await change(s, who, id, 'work-item')).status).toBe(403)
    expect((await change(s, P.outsider, id, 'work-item')).status).toBe(404)
    const answers = await Promise.all([change(s, P.editor, id, 'work-item'), change(s, P.owner, id, 'work-item')])
    expect(answers.map((a) => a.status)).toEqual([200, 200])
    const item = ReleaseFixes.parse(answers[0]!.body).open[0]!.item!
    expect(ReleaseFixes.parse(answers[1]!.body).open[0]!.item).toEqual(item)
    expect(item).toEqual({ key: `${s.key}-1`, title: `Bring fix ${fix.slice(0, 7)} from ${s.release} to main`, status: expect.any(String) })
    const rows = (await w.t.admin`select type, purpose as d from work_items where project_id = ${s.projectId}`) as Array<{ type: string; d: string }>
    expect(rows).toHaveLength(1)
    expect(rows[0]!.type).toBe('bug')
    expect(rows[0]!.d).toContain(`${s.file}\``)
    expect(rows[0]!.d).toContain('not there')
    expect((await w.t.admin`select data from spec_activity where project_id = ${s.projectId} and verb = 'specs.release_fixes.item_made'`)).toHaveLength(1)

    await push('github', 'main', { [s.file]: text({ 5: 'export const line5 = 3' }) })
    expect((await list(s)).closed).toMatchObject([{ item: { key: item.key }, closed: { outcome: 'on_main' } }])
    expect((await change(s, P.editor, id, 'open')).status).toBe(409)
  })

  test('Make a work item, while the notice of the fixes that wait holds the project: neither waits for the other', async () => {
    const s = await scene('github')
    await push('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    const id = (await list(s)).open[0]!.id
    let made: Promise<Answer> | undefined
    await w.t.admin.begin(async (theirs) => {
      await theirs`select 1 from spec_projects where id = ${s.projectId} for no key update`
      made = change(s, P.editor, id, 'work-item')
      expect(await answeredOrWaiting(w, made)).toBe('waiting')
      await theirs`set local lock_timeout = '2s'`
      await theirs`select 1 from release_fixes where id = ${id} for update`
    })
    expect(ReleaseFixes.parse((await made!).body).open[0]!.item!.key).toBe(`${s.key}-1`)
  })

  test('Not needed: with a reason, not reported again, and Open again', async () => {
    const s = await scene('github')
    const fixed = { 5: 'export const line5 = 3' }
    const fix = await push('github', s.release, { [s.file]: text(fixed) })
    const id = (await list(s)).open[0]!.id
    const reason = 'That code was written again after the release'
    for (const who of [P.commenter, P.viewer]) expect((await change(s, who, id, 'close', { reason })).status).toBe(403)
    expect((await change(s, P.editor, id, 'close', { reason: '  ' })).status).toBe(400)
    expect((await change(s, P.editor, id, 'close', { reason: 'x'.repeat(501) })).status).toBe(400)
    expect((await change(s, P.editor, crypto.randomUUID(), 'close', { reason })).status).toBe(404)
    const res = await change(s, P.editor, id, 'close', { reason })
    expect(ReleaseFixes.parse(res.body)).toMatchObject({ open: [], closed: [{ commit: fix, closed: { outcome: 'not_needed', by: expect.any(String), reason, commit: null } }] })
    // a second person with another reason: the first one stays
    expect((await change(s, P.owner, id, 'close', { reason: 'Another' })).body.closed[0].closed.reason).toBe(reason)

    // the same change, picked to another release branch: nobody is asked again
    await push('github', s.release, [{ [s.file]: text() }, { [s.file]: text(fixed) }])
    expect(await open(s)).toEqual([])
    for (const who of [P.commenter, P.viewer]) expect((await change(s, who, id, 'open')).status).toBe(403)
    expect(ReleaseFixes.parse((await change(s, P.editor, id, 'open')).body)).toMatchObject({ open: [{ commit: fix, closed: null }], closed: [] })
    expect((await change(s, P.editor, id, 'open')).status).toBe(200)
    const audit = (await w.t.admin`select action, details::text as m from audit_events where org_id = ${A} and action like 'specs.release_fixes.%' order by occurred_at, id`) as Array<{ action: string; m: string }>
    expect(audit.slice(-2).map((a) => a.action)).toEqual(['specs.release_fixes.not_needed', 'specs.release_fixes.opened'])
    for (const a of audit) for (const word of [reason, s.release, s.file]) expect(a.m).not.toContain(word)
  })

  test('with the switch off the list says so and nothing can be changed', async () => {
    const s = await scene('github')
    await push('github', s.release, { [s.file]: text({ 5: 'export const line5 = 3' }) })
    const id = (await list(s)).open[0]!.id
    expect(await list(s, P.editor, off)).toEqual({ state: 'off', watched: false, branches: [], open: [], closed: [] })
    for (const [what, body] of [['work-item'], ['close', { reason: 'x' }], ['open']] as const) {
      const res = await change(s, P.editor, id, what, body, off)
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    }
  })
})

describe('the notice', () => {
  const notices = async (s: Scene) =>
    ((await w.t.admin`select user_id as "userId", payload from notifications where type = 'specs.release_fixes.missing' and payload->>'projectId' = ${s.projectId} order by created_at, user_id`) as Array<{ userId: string; payload: Record<string, unknown> }>).map((r) => [r.userId, r.payload.fixes, r.payload.projectKey])

  test('the admins are told about a fix that is still missing after a day, once, and never of one with a work item or that closed', async () => {
    const s = await scene('github')
    const fixes = [5, 10, 15].map((line) => ({ [line]: `export const line${line} = 'fixed'` }))
    let now: Record<number, string> = {}
    for (const f of fixes) await push('github', s.release, { [s.file]: text((now = { ...now, ...f })) })
    const found = (await list(s)).open
    expect(found).toHaveLength(3)
    await change(s, P.editor, found[0]!.id, 'work-item')
    await change(s, P.editor, found[1]!.id, 'close', { reason: 'Only this version has it' })
    // not on the same day
    w.clock.now += 20 * 3_600_000
    expect(await run(TELL_JOB, w.clock.now)).toEqual([])
    w.clock.now += 30 * 3_600_000
    expect(await run(TELL_JOB, w.clock.now)).toEqual([null])
    expect(await notices(s)).toEqual([[P.owner.userId, 1, s.key]])
    // a fix that is new by then waits for a day of its own, and the first is not told about again
    await push('github', s.release, { [s.file]: text((now = { ...now, 20: "export const line20 = 'fixed'" })) })
    w.clock.now += 50 * 3_600_000
    expect(await run(TELL_JOB, w.clock.now)).toEqual([null])
    expect(await notices(s)).toEqual([[P.owner.userId, 1, s.key], [P.owner.userId, 1, s.key]])
  })
})

test('closed fixes and branches that are gone are kept for half a year; what a person closed stays', async () => {
  const s = await scene('github')
  const first = { 5: 'export const line5 = 3' }
  await push('github', s.release, { [s.file]: text(first) })
  await push('github', s.release, { [s.file]: text({ ...first, 15: 'export const line15 = 3' }) })
  const [a, b] = (await list(s)).open
  await change(s, P.editor, b!.id, 'close', { reason: 'Only this version has it' })
  await push('github', 'main', { [s.file]: text(first) })
  expect((await list(s)).closed.map((f) => f.id).sort()).toEqual([a!.id, b!.id].sort())
  await w.t.admin`update release_fixes set closed_at = closed_at - make_interval(days => ${KEPT_DAYS + 1}) where project_id = ${s.projectId}`
  await push('github', s.release, { [s.file]: text({ ...first, 15: 'export const line15 = 3', 28: 'export const line28 = 1' }) })
  expect((await list(s)).closed.map((f) => f.id)).toEqual([b!.id])
})
