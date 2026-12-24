/**
 * RPO-6 on PostgreSQL and OPS-01's fake GitHub: a repository of 90,000 files, whose list GitHub cuts at 7 MB, and the
 * folders of it that are indexed first (`specs.codeAreas.*`).
 *
 * - The code coverage counts all 90,000 files but the tests among them: the list is read folder by folder once, also
 *   over GitHub failing in the middle, and kept; a push costs a few calls. Switched off, it is counted as far as one
 *   call goes, and says so. A small repository is read in one call and kept nowhere. An earlier commit, which documents
 *   are compared with, is known whole too.
 * - The list of areas: read by every project role, saved by the project's owners and admins; the files of each, how many
 *   are indexed, and the folders proposed from the documents' links and what changed. Two people who save at once: the
 *   second is told. Folders that are not there, never read, or no folder are refused; one that went since is not.
 * - What a workspace is told: the agent workspace its project's list and the area a Reverse engineering run works on;
 *   another workspace a list only when the projects agree.
 * - No log line and no audit entry names a folder.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { CODE_AREA_LIMITS, CodeAreas, CodeCoverage } from '@nexgile/platform-client'
import { WorkspaceInfo } from '@nexgile/platform-client/internal'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { madeUpFile } from '../../../../../../packages/shared/src/codebase-index/__tests__/made-up-repository.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { workspaceRecord } from '../../../modules/runners/control.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { earlierFiles } from '../../new-code/look.ts'
import type { GitHostClient, RepoRef } from '../../repo-sync/git-host.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { saveWorkflowRun } from '../../workflow-runs.ts'
import { keepContentReport, type ProjectRepository } from '../code-rules.ts'
import { readProject } from '../coverage.ts'
import { startDesignDocs } from '../index.ts'
import { sharedTrees } from '../link-check.ts'
import { coverageEnv, treeReadDeps } from '../routes.ts'
import { treeOf } from '../tree-cache.ts'
import { listOfCommit, registerTreeReadJobs, TREE_READ_JOB } from '../tree-store.ts'

setDefaultTimeout(120_000)

const SMALL = 'octo-org/alpha'
const BIG = 'octo-org/beta'
const FILES = 90_000
/** What the coverage counts: all of them but the 13,512 tests, which are no code that documents describe (DBR-7). */
const COUNTED = 76_488
const CLAIMS = 'systems/claims'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

let gh: FakeGitHub
let w: OrgsWorld
let sctx: SpecsContext
let queue: JobQueue
let stopLinks: () => void
const registry = new JobRegistry()
let A = ''
let small = ''
let big = ''
let paths: string[] = []
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>
const org = () => `/api/v1/orgs/${A}`

/** A commit on main of a repository of the fake, straight into its Git folder; null deletes. */
function commit(repo: string, files: Iterable<readonly [string, string | null]>, first = false): string {
  const dir = gh.state.gitDir(repo)
  const parts = [`commit refs/heads/main\ncommitter Dev <dev@example.test> ${1_798_000_000 + ++commits} +0000\ndata 5\nfiles\n${first ? 'deleteall\n' : 'from refs/heads/main^0\n'}`]
  for (const [path, text] of files) parts.push(text === null ? `D ${path}\n` : `M 100644 inline ${path}\ndata ${Buffer.byteLength(text)}\n${text}\n`)
  const run = spawnSync('git', ['fast-import', '--quiet', '--force'], { cwd: dir, input: `${parts.join('')}\n`, maxBuffer: 1 << 28 })
  if (run.status !== 0) throw new Error(`git fast-import: ${run.stderr.toString()}`)
  return spawnSync('git', ['rev-parse', 'refs/heads/main'], { cwd: dir }).stdout.toString().trim()
}
let commits = 0
const git = (repo: string, ...args: string[]) => spawnSync('git', args, { cwd: gh.state.gitDir(repo) }).stdout.toString().trim()
const headCommit = (repo: string) => git(repo, 'rev-parse', 'refs/heads/main')
const treeOfCommit = (repo: string, commitSha: string) => git(repo, 'rev-parse', `${commitSha}^{tree}`)

const treeCalls = (repo: string) => gh.requests.filter((r) => r.path.startsWith(`/repos/${repo}/git/trees/`)).length

async function flagsOff(...keys: string[]): Promise<WorldApp> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(keys.map((k) => [k, { enabled: false }]))), logger: w.deps.logger })
  await flags.start()
  return w.app({ deps: { flags } })
}

/** Runs the queued readings of file lists; how many there were. */
async function readLists(): Promise<number> {
  const def = registry.get(TREE_READ_JOB)!
  const jobs = await queue.claim('code-areas-test', [TREE_READ_JOB], 100, 120)
  for (const job of jobs) {
    const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    await def.handler(job.payload, ctx)
    await queue.complete(job.id, 'code-areas-test')
  }
  return jobs.length
}

beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, 'rpo6')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  P.stranger = await w.signIn(`rpo6-stranger-${Date.now().toString(36)}@a.test`)
  P.commenter = await w.signIn(`rpo6-commenter-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  await addMember(w, A, P.commenter, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  stopLinks = startDesignDocs({ db: w.t.db, logger: w.deps.logger, now: () => w.clock.now })
  queue = createJobQueue(w.t.db)
  registerTreeReadJobs(registry, treeReadDeps(w.deps))
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  small = Bun.randomUUIDv7()
  big = Bun.randomUUIDv7()
  for (const [id, fullName, external] of [[small, SMALL, '50001'], [big, BIG, '50002']] as const) {
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${A}, ${installation}, 'github', ${external}, ${fullName}, 'main', true, ${`${gh.webUrl}/${fullName}`}, ${`${gh.webUrl}/${fullName}.git`}, ${now})`
  }
  paths = Array.from({ length: FILES }, (_, i) => madeUpFile(i).path)
  commit(BIG, paths.map((path, i) => [path, `file ${i}\n`] as const), true)
  commit(SMALL, [['src/a.ts', 'a\n'], ['src/deep/b.ts', 'b\n'], ['docs/x.md', 'x\n']], true)
}, 180_000)

afterAll(async () => {
  stopLinks?.()
  const lines = w.logs().map((e) => JSON.stringify(e)).join('\n')
  expect(lines).toContain('specs.code_areas.changed')
  expect(lines).not.toMatch(/systems\/|secret-folder/)
  const audit = (await w.t.admin`select details::text as t from audit_events where action like 'specs.repository.%'`) as Array<{ t: string }>
  expect(audit.length).toBeGreaterThan(0)
  expect(audit.map((r) => r.t).join('\n')).not.toMatch(/systems|secret-folder/)
  await w?.close()
  await gh?.stop()
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  sharedTrees.clear()
  w.clock.now += 61_000
})

let n = 0
interface Project {
  projectId: string
  connections: string[]
}
async function aProject(repos: readonly string[] = [big]): Promise<Project> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Areas', key: `AR${++n}`, description: 'RPO-6', visibility: 'private' })
      for (const role of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[role].userId, role)
      const connections: string[] = []
      for (const gitRepositoryId of repos) connections.push((await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId })).id)
      return { projectId: project.id, connections }
    },
    { userId: P.owner.userId },
  )
}

/** Writes a document as the co-editing service does, and its links. */
async function write(documentId: string, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.owner.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.owner.userId })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, w.deps.logger)
}

const url = (p: Project, i = 0) => `${org()}/spec-projects/${p.projectId}/repositories/${p.connections[i]}/code-areas`
async function areas(who: Person | null, p: Project, via: WorldApp = w, i = 0) {
  const res = await via.call(who, 'GET', url(p, i))
  return { status: res.status, body: res.status === 200 ? CodeAreas.parse(res.body) : (res.body as CodeAreas) }
}
async function save(who: Person | null, p: Project, folders: string[], previous: string[] = [], via: WorldApp = w, i = 0) {
  const res = await via.call(who, 'PUT', url(p, i), { folders, previous })
  return { status: res.status, body: res.status === 200 ? CodeAreas.parse(res.body) : (res.body as CodeAreas), code: res.body?.error?.code, details: res.body?.error?.details }
}
async function counted(p: Project, via: WorldApp = w) {
  const res = await via.call(P.viewer, 'GET', `${org()}/spec-projects/${p.projectId}/code-coverage`)
  expect(res.status).toBe(200)
  const r = CodeCoverage.parse(res.body).repositories[0]!
  return { files: r.files, truncated: r.truncated, error: r.error, commitSha: r.commitSha }
}
/** The coverage once the list is read, by the request itself or by the job after it. */
async function countedWhole(p: Project) {
  let r = await counted(p)
  for (let i = 0; i < 5 && r.error === 'reading_files'; i++) {
    expect(await readLists()).toBeGreaterThan(0)
    r = await counted(p)
  }
  return r
}

/** The host of a project's only repository, as the looks at its code use it. */
async function connected(p: Project): Promise<[GitHostClient, RepoRef, ProjectRepository]> {
  const [repo] = (await w.t.db.withOrg(A, (tx) => readProject(tx, p.projectId))).repositories
  return [coverageEnv(w.deps).host(A, repo!), { orgId: A, repositoryId: repo!.id, owner: repo!.owner, name: repo!.name }, repo!]
}

/** A workspace that has the repositories, the project's agent workspace or a person's; what its runner said of the index. */
async function workspace(repos: readonly string[], o: { projectId?: string; status?: Record<string, unknown>; heard?: Date } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, kind, state, provider, owner_user_id, spec_project_id, created_at)
    values (${id}, ${A}, ${`w${++n}`}, ${o.projectId ? 'specs_agent' : 'interactive'}, 'stopped', 'fake', ${P.owner.userId}, ${o.projectId ?? null}, ${now})`
  for (const [position, repositoryId] of repos.entries()) {
    await w.t.admin`
      insert into workspace_repositories (org_id, workspace_id, repository_id, position, index_status, index_commit, index_updated_at)
      values (${A}, ${id}, ${repositoryId}, ${position}, ${o.status ? JSON.stringify(o.status) : null}::text::jsonb, ${o.status ? 'c'.repeat(40) : null}, ${o.status ? (o.heard ?? now) : null})`
  }
  return id
}
const indexed = (fileCount: number, o: Record<string, unknown> = {}) => ({ state: 'ready', fileCount, chunkCount: 1, symbolCount: 1, fileTotal: FILES, truncated: true, commit: 'c'.repeat(40), updatedAt: 1, ...o })
const told = async (workspaceId: string) => {
  const info = (await w.t.db.withOrg(A, (tx) => workspaceRecord(tx, workspaceId, null, w.deps.config, new Date(w.clock.now))))!.info
  // what a runner reads must fit its schema
  expect(WorkspaceInfo.safeParse(info).error).toBeUndefined()
  return { version: info.repositoriesVersion, repositories: info.repositories.map((r) => ({ first: r.codeAreas, open: r.openAreas })) }
}

describe('the list of a repository that GitHub cuts', () => {
  test('all 90,000 files are read, and all but the tests are counted; the list is read once, also over a failure, and a push costs a few calls', async () => {
    const p = await aProject()
    // GitHub fails after some folders: what was read stays
    gh.fault({ path: /\/repos\/octo-org\/beta\/git\/trees\//, status: 502, body: { message: 'Bad Gateway' }, times: 3 } as Parameters<FakeGitHub['fault']>[0])
    expect((await counted(p)).error).toBe('github_unavailable')
    gh.clearFaults()
    const before = treeCalls(BIG)
    const first = await countedWhole(p)
    expect(first).toMatchObject({ files: COUNTED, truncated: false, error: null })
    expect(treeCalls(BIG) - before).toBeLessThan(40)

    // a new instance: nothing is asked again
    sharedTrees.clear()
    const calls = treeCalls(BIG)
    expect(await countedWhole(p)).toEqual(first)
    expect(treeCalls(BIG)).toBe(calls)

    const head = commit(BIG, [[paths[5]!, 'changed\n'], [`${CLAIMS}/new/file.ts`, 'new\n'], [paths[7]!, null]])
    sharedTrees.clear()
    w.clock.now += 61_000
    expect(await countedWhole(p)).toMatchObject({ files: COUNTED, truncated: false, error: null, commitSha: head })
    expect(treeCalls(BIG) - calls).toBeLessThan(12)
    commit(BIG, [[paths[5]!, 'file 5\n'], [`${CLAIMS}/new/file.ts`, null], [paths[7]!, 'file 7\n']])
  })

  test('switched off: as far as GitHub goes in one call, and it says so', async () => {
    const p = await aProject()
    const off = await flagsOff('specs.code_areas')
    const calls = treeCalls(BIG)
    const r = await counted(p, off)
    expect(r).toMatchObject({ truncated: true, error: null })
    expect(r.files).toBeGreaterThan(10_000)
    expect(r.files).toBeLessThan(COUNTED)
    expect(treeCalls(BIG)).toBe(calls + 1)
  })

  test('a commit before the head is known whole too: folder by folder, and only the folders that are others by now', async () => {
    const p = await aProject()
    await countedWhole(p)
    const old = headCommit(BIG)
    const head = commit(BIG, [[paths[5]!, 'changed\n'], [`${CLAIMS}/new/file.ts`, 'new\n'], [paths[7]!, null]])
    const [host, ref, repo] = await connected(p)
    const env = coverageEnv(w.deps)
    const at = (commitSha: string) => ({ commitSha, treeSha: treeOfCommit(BIG, commitSha) })
    const files = async (commitSha: string) => {
      const list = await listOfCommit(w.t.db, host, ref, big, at(commitSha))
      expect(list.truncated).toBe(false)
      return new Map(list.entries.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]))
    }
    // the head of before is kept: nothing is asked
    let calls = treeCalls(BIG)
    const before = await files(old)
    expect(before.size).toBe(FILES)
    expect(treeCalls(BIG)).toBe(calls)
    // the one of now is not kept yet: what differs is read
    const after = await files(head)
    expect(treeCalls(BIG) - calls).toBeLessThan(12)
    expect([...before].filter(([path, sha]) => after.get(path) !== sha).map(([path]) => path).sort()).toEqual([paths[5]!, paths[7]!].sort())
    expect([...after.keys()].filter((path) => !before.has(path))).toEqual([`${CLAIMS}/new/file.ts`])
    // with no list kept at all, as "What changed?" asks for the commit a feature was read at
    await w.t.admin`delete from repository_trees where repository_id = ${big}`
    calls = treeCalls(BIG)
    const now = treeOf(p.connections[0]!, head, { entries: [], truncated: false })
    const earlier = await earlierFiles(host, ref, env, repo, old, now)
    expect(earlier).toMatchObject({ commitSha: old, truncated: false })
    expect(earlier!.files.size).toBe(FILES)
    expect(treeCalls(BIG) - calls).toBeLessThan(40)
    // no more folders than allowed, and it says so
    expect((await listOfCommit(w.t.db, host, ref, big, at(old), 2)).truncated).toBe(true)
    commit(BIG, [[paths[5]!, 'file 5\n'], [`${CLAIMS}/new/file.ts`, null], [paths[7]!, 'file 7\n']])
  })

  test('a small repository is read in one call, and its list is kept nowhere', async () => {
    const p = await aProject([small])
    const calls = treeCalls(SMALL)
    expect(await counted(p)).toMatchObject({ files: 3, truncated: false, error: null })
    expect(treeCalls(SMALL)).toBe(calls + 1)
    expect(await w.t.admin`select 1 from repository_trees where repository_id = ${small}`).toHaveLength(0)
  })
})

describe('the folders that are indexed first', () => {
  const claims = () => paths.filter((x) => x.startsWith(`${CLAIMS}/`)).length

  test('every project role reads them; owners and admins of the project save; nobody else sees the project', async () => {
    const p = await aProject()
    await countedWhole(p)
    const { body } = await areas(P.owner, p)
    expect(body).toMatchObject({ repositoryId: p.connections[0], enabled: true, files: FILES, areas: [], proposed: [], index: null, truncated: false, error: null })
    for (const who of [P.admin, P.editor, P.commenter, P.viewer]) expect(await areas(who, p)).toEqual({ status: 200, body })
    for (const who of [P.stranger, P.outsider]) expect((await areas(who, p)).status).toBe(404)
    expect((await areas(null, p)).status).toBe(401)
    const other = await aProject()
    expect((await areas(P.owner, { projectId: p.projectId, connections: other.connections })).status).toBe(404)

    for (const who of [P.editor, P.commenter, P.viewer]) expect(await save(who, p, [CLAIMS])).toMatchObject({ status: 403, code: 'forbidden' })
    for (const who of [P.stranger, P.outsider]) expect((await save(who, p, [CLAIMS])).status).toBe(404)
    expect((await save(null, p, [CLAIMS])).status).toBe(401)
    expect((await areas(P.owner, p)).body.areas).toEqual([])

    expect((await save(P.owner, p, [CLAIMS])).body.areas).toEqual([{ path: CLAIMS, files: claims(), indexed: null }])
    // in another order, as people write folders, each once
    const saved = await save(P.admin, p, ['./docs/', ` ${CLAIMS} `, 'docs'], [CLAIMS])
    expect(saved.body.areas.map((a) => a.path)).toEqual(['docs', CLAIMS])
    expect((await areas(P.viewer, p)).body).toEqual(saved.body)
    // another project with the same repository has its own
    expect((await areas(P.owner, other)).body.areas).toEqual([])
    expect((await save(P.admin, p, [], ['docs', CLAIMS])).body.areas).toEqual([])

    const rows = (await w.t.admin`select details as d, actor_id as actor from audit_events where action = 'specs.repository.code_areas_changed' and target_id = ${p.connections[0]!} order by occurred_at, id`) as Array<{ d: Record<string, unknown>; actor: string }>
    expect(rows.map((r) => [r.d.folders, r.actor])).toEqual([[1, P.owner.userId], [2, P.admin.userId], [0, P.admin.userId]])
    expect(((await w.t.admin`select data from spec_activity where project_id = ${p.projectId} and verb = 'specs.repository.code_areas_changed'`) as unknown[]).length).toBe(3)
  })

  test('what cannot be is refused, and nothing is saved', async () => {
    const p = await aProject()
    await countedWhole(p)
    expect(await save(P.owner, p, ['docs', 'secret-folder'])).toMatchObject({ status: 409, code: 'conflict', details: { reason: 'folder_not_found', folder: 'secret-folder' } })
    // a file is no folder, and a folder's name is as Git has it
    expect((await save(P.owner, p, [paths.find((x) => x.startsWith('docs/'))!])).details).toMatchObject({ reason: 'folder_not_found' })
    expect((await save(P.owner, p, ['DOCS'])).details).toMatchObject({ reason: 'folder_not_found' })
    expect((await save(P.owner, p, ['node_modules/react'])).details).toMatchObject({ reason: 'never_counted', folder: 'node_modules/react' })
    for (const bad of ['', '/', '..', 'docs/../systems', '/etc', 'a\u0000b', 'x'.repeat(1001)]) expect([bad.slice(0, 12), (await save(P.owner, p, ['docs', bad])).status]).toEqual([bad.slice(0, 12), 400])
    expect((await save(P.owner, p, Array.from({ length: CODE_AREA_LIMITS.areas + 1 }, (_, i) => `docs/${i}`))).status).toBe(400)
    expect((await w.call(P.owner, 'PUT', url(p), { folders: ['docs'] })).status).toBe(400)
    expect((await areas(P.owner, p)).body.areas).toEqual([])
  })

  test('two people who save at once: the second is told, nothing is overwritten; the same list twice is one change', async () => {
    const p = await aProject()
    await countedWhole(p)
    const both = await Promise.all([save(P.owner, p, ['docs']), save(P.admin, p, [CLAIMS])])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(both.find((r) => r.status === 409)!.details).toEqual({ reason: 'changed' })
    const now = (await areas(P.owner, p)).body.areas.map((a) => a.path)
    expect(now).toHaveLength(1)
    // a double click sends the same twice
    const twice = await Promise.all([save(P.owner, p, [...now, 'systems/ledger'], now), save(P.owner, p, [...now, 'systems/ledger'], now)])
    expect(twice.map((r) => r.status)).toEqual([200, 200])
    expect((await w.t.admin`select 1 from audit_events where action = 'specs.repository.code_areas_changed' and target_id = ${p.connections[0]!}`) as unknown[]).toHaveLength(2)
  })

  test('a folder that went from the repository since stays until it is taken away, and stops no other change', async () => {
    const p = await aProject()
    await countedWhole(p)
    await save(P.owner, p, ['docs'])
    await w.t.admin`update spec_project_repositories set code_areas = '["gone/since","docs"]'::jsonb where id = ${p.connections[0]!}`
    expect((await areas(P.owner, p)).body.areas).toMatchObject([{ path: 'gone/since', files: 0 }, { path: 'docs' }])
    expect((await save(P.owner, p, ['gone/since', 'docs', CLAIMS], ['gone/since', 'docs'])).status).toBe(200)
    expect((await save(P.owner, p, ['docs', CLAIMS], ['gone/since', 'docs', CLAIMS])).status).toBe(200)
  })

  test("the index's numbers are the agent workspace's, else the last heard; the folders are proposed from links and changes", async () => {
    const p = await aProject()
    await countedWhole(p)
    await save(P.owner, p, [CLAIMS])
    // a person's workspace: it was not told of the list
    const mine = await workspace([big], { status: indexed(48_000) })
    let { body } = await areas(P.viewer, p)
    expect(body).toMatchObject({ index: { files: 48_000, truncated: true }, areas: [{ path: CLAIMS, files: claims(), indexed: null }] })
    const agent = await workspace([big], { projectId: p.projectId, heard: new Date(w.clock.now - 3_600_000), status: indexed(42_000, { areas: [{ folder: CLAIMS, files: claims() + 1, indexed: 4_000 }, { folder: 'docs', open: true, files: 3, indexed: 3 }] }) })
    ;({ body } = await areas(P.viewer, p))
    expect(body).toMatchObject({ index: { files: 42_000, truncated: true }, areas: [{ path: CLAIMS, files: claims(), indexed: 4_000 }], proposed: [] })
    // the coverage of the Design page and the agent says the same, beside its own count of all files
    const coverage = CodeCoverage.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${p.projectId}/code-coverage`)).body).repositories[0]!
    expect(coverage).toMatchObject({ files: COUNTED, partlyIndexed: { files: 42_000, total: FILES, areas: [{ folder: CLAIMS, open: false, files: claims() + 1, indexed: 4_000 }, { folder: 'docs', open: true, files: 3, indexed: 3 }] } })

    // a document links to two files, and a runner counted the changes
    const folderOf = (x: string) => x.slice(0, x.lastIndexOf('/'))
    const one = paths.find((x) => x.startsWith('systems/ledger/'))!
    const ledger = paths.filter((x) => folderOf(x) === folderOf(one)).slice(0, 2)
    expect(ledger).toHaveLength(2)
    const doc = await w.call(P.owner, 'POST', `${org()}/spec-projects/${p.projectId}/documents`, {
      kind: 'system_design',
      name: `ledger-${n}`,
      title: 'Ledger',
      scope: 'module',
    })
    expect(doc.status).toBe(201)
    await write(doc.body.id, `# Ledger\n\n${ledger.map((x) => `#[[file:${x}]]`).join(' and ')}\n`)
    const report = { repositoryId: big, commit: 'c'.repeat(40), generated: [], binary: [], tooLarge: [], cut: false }
    const keep = (changes?: Array<{ folder: string; changes: number }>) => w.t.db.withOrg(A, (tx) => keepContentReport(tx, agent, { ...report, ...(changes ? { changes } : {}) }, new Date(w.clock.now)))
    const payroll = paths.find((x) => x.startsWith('systems/payroll/'))!
    expect(await keep([{ folder: folderOf(payroll), changes: 41 }, { folder: `${CLAIMS}/x`, changes: 90 }, { folder: '', changes: 7 }])).toBe(true)
    // the reports of the rest of the day are without the changes: they stay
    expect(await keep()).toBe(true)
    ;({ body } = await areas(P.viewer, p))
    expect(body.proposed.map((x) => [x.path.split('/').slice(0, 2).join('/'), x.reason, x.linked, x.changes])).toEqual([['systems/ledger', 'documents', 2, 0], ['systems/payroll', 'changes', 0, 41]])
    for (const x of body.proposed) expect(x.files).toBeGreaterThan(0)

    // choosing one takes it from the proposal; an index with room for all proposes nothing, and has all of each folder
    const chosen = [CLAIMS, body.proposed[0]!.path]
    expect((await save(P.owner, p, chosen, [CLAIMS])).body).toMatchObject({ proposed: [{ reason: 'changes' }], areas: [{ indexed: null }, { indexed: null }] })
    await w.t.admin`update workspace_repositories set index_status = ${JSON.stringify(indexed(FILES, { truncated: false }))}::text::jsonb where workspace_id = ${agent}`
    ;({ body } = await areas(P.viewer, p))
    expect(body.proposed).toEqual([])
    expect(body.areas.map((a) => a.indexed)).toEqual(body.areas.map((a) => a.files))
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${p.projectId}/code-coverage`)).body.repositories[0].partlyIndexed).toBeNull()
    await w.t.admin`update workspaces set state = 'deleted', deleted_at = now() where id in (${agent}, ${mine})`
    expect((await areas(P.viewer, p)).body.index).toBeNull()
  })

  test('switched off: a save is 403, the list is kept and shown, nothing is proposed', async () => {
    const p = await aProject()
    await countedWhole(p)
    await save(P.owner, p, ['docs'])
    const off = await flagsOff('specs.code_areas')
    expect(await save(P.owner, p, [], ['docs'], off)).toMatchObject({ status: 403, code: 'feature_disabled' })
    sharedTrees.clear()
    expect((await areas(P.owner, p, off)).body).toMatchObject({ enabled: false, areas: [{ path: 'docs', indexed: null }], proposed: [], truncated: true })
    expect((await areas(P.owner, p)).body).toMatchObject({ enabled: true, areas: [{ path: 'docs' }] })
  })

  test('GitHub failing or switched off: the list is there without numbers; a new folder is not saved, one taken away is', async () => {
    const p = await aProject([small])
    await save(P.owner, p, ['src', 'docs'])
    sharedTrees.clear()
    gh.fault({ path: /\/repos\/octo-org\/alpha\//, status: 502, body: { message: 'Bad Gateway' } })
    expect((await areas(P.owner, p)).body).toMatchObject({ error: 'github_unavailable', files: null, areas: [{ path: 'src', files: null, indexed: null }, { path: 'docs' }] })
    expect((await save(P.owner, p, ['src', 'docs', 'src/deep'], ['src', 'docs'])).status).toBe(503)
    expect((await save(P.owner, p, ['docs'], ['src', 'docs'])).status).toBe(200)
    gh.clearFaults()
    const paused = await flagsOff('specs.repo_sync')
    expect((await areas(P.owner, p, paused)).body).toMatchObject({ error: 'paused', areas: [{ path: 'docs' }] })
    expect((await save(P.owner, p, ['anything/here'], ['docs'], paused)).status).toBe(200)
  })

  test('the 31st read of a minute is 429 with Retry-After', async () => {
    const p = await aProject([small])
    let last = await w.call(P.viewer, 'GET', url(p))
    for (let i = 1; i < CODE_AREA_LIMITS.requestsPerMinute + 1; i++) last = await w.call(P.viewer, 'GET', url(p))
    expect([last.status, last.body.error.code]).toEqual([429, 'rate_limited'])
    expect(Number(last.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

describe('what a workspace is told', () => {
  const setAreas = (p: Project, i: number, list: string[]) => w.t.admin`update spec_project_repositories set code_areas = ${JSON.stringify(list)}::text::jsonb where id = ${p.connections[i]!}`

  test("the agent workspace has its project's list; another one a list only when the projects that have one agree", async () => {
    const [p, q] = [await aProject([big, small]), await aProject([big])]
    const agent = await workspace([big, small], { projectId: p.projectId })
    const mine = await workspace([big])
    const before = await told(agent)
    expect(before.repositories).toEqual([{ first: undefined, open: undefined }, { first: undefined, open: undefined }])
    await setAreas(p, 0, [CLAIMS, 'docs'])
    const after = await told(agent)
    expect(after.repositories).toEqual([{ first: [CLAIMS, 'docs'], open: undefined }, { first: undefined, open: undefined }])
    // the runner looks again when the version changes
    expect(after.version).not.toBe(before.version)
    await w.t.admin`update spec_project_repositories set code_areas = '[]'::jsonb where git_repository_id = ${big} and id not in (${p.connections[0]!}, ${q.connections[0]!})`
    expect((await told(mine)).repositories).toEqual([{ first: [CLAIMS, 'docs'], open: undefined }])
    await setAreas(q, 0, ['docs', CLAIMS])
    expect((await told(mine)).repositories).toEqual([{ first: undefined, open: undefined }])
    await setAreas(q, 0, [CLAIMS, 'docs'])
    expect((await told(mine)).repositories).toEqual([{ first: [CLAIMS, 'docs'], open: undefined }])
    await w.t.admin`update spec_projects set archived_at = now() where id = ${q.projectId}`
    await setAreas(p, 0, [])
    expect((await told(mine)).repositories).toEqual([{ first: undefined, open: undefined }])
  })

  test('the area of a Reverse engineering run is open in the agent workspace from its confirmed scope until the run is done or left for a day', async () => {
    const p = await aProject([big, small])
    const agent = await workspace([big, small], { projectId: p.projectId })
    const mine = await workspace([big])
    const run = (state: Record<string, unknown>) => w.t.db.withOrg(A, (tx) => saveWorkflowRun(tx, p.projectId, 'reverse_engineering', state as never, P.owner.userId))
    const scope = (confirmed: boolean, areaPaths?: string[]) => ({ areas: [{ name: 'Claims', ...(areaPaths ? { paths: areaPaths } : {}) }], confirmed })
    const none = [{ first: undefined, open: undefined }, { first: undefined, open: undefined }]
    await run({ step: 'scope', mode: 'cooperative', scope: scope(false, [CLAIMS]) })
    expect((await told(agent)).repositories).toEqual(none)
    await run({ step: 'feature_tree', mode: 'cooperative', scope: scope(true, [`${BIG}//${CLAIMS}/**`, `${SMALL}//src/`, 'shared', 'other/repo//x', '../bad']) })
    expect((await told(agent)).repositories).toEqual([{ first: undefined, open: [CLAIMS, 'shared'] }, { first: undefined, open: ['src', 'shared'] }])
    // the list of the project and the run's area are two things
    await setAreas(p, 0, ['docs'])
    expect((await told(agent)).repositories[0]).toEqual({ first: ['docs'], open: [CLAIMS, 'shared'] })
    expect((await told(mine)).repositories[0]!.open).toBeUndefined()
    await setAreas(p, 0, [])
    await run({ step: 'feature_tree', mode: 'cooperative', scope: scope(true) })
    expect((await told(agent)).repositories).toEqual(none)

    await run({ step: 'steering', mode: 'cooperative', scope: scope(true, [CLAIMS]), featureTreeConfirmed: true })
    expect((await told(agent)).repositories[0]!.open).toEqual([CLAIMS])
    await w.t.admin`update spec_workflow_runs set updated_at = ${new Date(w.clock.now - 25 * 3_600_000)} where project_id = ${p.projectId}`
    expect((await told(agent)).repositories).toEqual(none)
    await run({ step: 'done', mode: 'cooperative', scope: scope(true, [CLAIMS]), featureTreeConfirmed: true })
    expect((await told(agent)).repositories).toEqual(none)
  })
})
