/**
 * RUN-19 step 7 on PostgreSQL: SPC-13's export to a repository of a GitLab connection (PLT-06), through the real
 * connection (created by its route, the token encrypted), `gitlabHost`, `safeFetch` and PLT-06's fake GitLab with a
 * real repository; the follow-up through PLT-06's webhook route, the `gitlab.webhook` job and the Git event bus.
 *
 * - An export makes one commit with every file on a `nexgile/specs/…` branch and one merge request whose description
 *   is SPC-13's body; merging it in the fake and delivering the `Merge Request Hook` sets each file's sync state to
 *   the merge commit, once (the same delivery again, or another one, changes nothing more).
 * - A second export while the merge request is open adds a commit to its branch and updates its description; a push
 *   to that branch meanwhile makes a new branch and merge request.
 * - Refusals before anything is written: a token without the `api` scope (409 `api_scope_missing`, the export
 *   dialog's sentence), a credential, a file someone changed, roots under `.gitlab/`, a connection PLT-06 marked
 *   invalid.
 * - A merged merge request of a branch the export did not make changes nothing; one closed unmerged closes the
 *   export; without a webhook the daily job reads the merge request and sets the sync states.
 * - The routes: a Commenter 403, another organisation 404, the kill switch 403 `feature_disabled`; an editor 202.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { git } from '../../../../../../infra/dev/fake-github/repos.ts'
import { SpecRepoStatusList } from '@nexgile/platform-client'
import { createGitTokenDeps, type GitTokenDeps } from '../../../modules/git/connections.ts'
import { InMemoryGitEventBus } from '../../../modules/git/event-bus.ts'
import { registerGitLabWebhookJob } from '../../../modules/git/gitlab-webhooks.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { startWorker, type WorkerHandle } from '../../../jobs/worker.ts'
import { Lifecycle } from '../../../lifecycle.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { createFakeGitLab, gitlabWebhook, newSigningToken, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { runExport, startExport, type ExportEnv } from '../export.ts'
import { gitBlobSha } from '../git-host.ts'
import { followOpenGitLabExports } from '../jobs.ts'
import { gitlabHost } from '../routes.ts'
import { registerRepoSyncPullRequests } from '../webhook.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let collab: CollabService
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const results: string[] = []
const secrets: string[] = []
const seen: string[] = []
let gitlab: FakeGitLab
let gitTokens: GitTokenDeps
let app: WorldApp
let worker: WorkerHandle | null = null
const bus = new InMemoryGitEventBus()

const env = (): ExportEnv => ({
  db: w.t.db,
  events: { audit: w.deps.auditSink },
  maxDocumentBytes: 524_288,
  host: gitlabHost({ db: w.t.db, gitTokens }),
  publicUrl: 'https://app.nexgile.test',
  now: () => w.clock.now,
  logger: log.logger,
  metrics: { exports: { inc: (labels) => void results.push(`${labels?.result}/${labels?.provider}`) } },
  sleep: async () => {},
})

const REQUIREMENTS = `# Requirements Document

## Introduction

Members sign in.

## Requirements

### Requirement 1: Sign in

**User Story:** As a member, I want to sign in, so that I can work.

#### Acceptance Criteria

1. WHEN a member signs in THEN the system SHALL open the projects page
`
const DESIGN = '# Design Document\n\n## Overview\n\nA sign-in page.\n'
const TASKS = '# Implementation Plan\n\n- [ ] 1. Add the sign-in page\n  - _Requirements: 1.1_\n'

let n = 0
interface Made {
  projectId: string
  key: string
  specId: string
  slug: string
  docs: Record<string, string>
  repositoryId: string
  gitRepositoryId: string
  installationId: string
  gitlabProject: number
  token: string
  dir: string
}

/** A GitLab project with a real repository, its connection made through PLT-06's route, and a spec project connected to it. */
async function newProject(o: { scopes?: string[] } = {}): Promise<Made> {
  const i = ++n
  const gitlabProject = 9300 + i
  gitlab.addProject({ id: gitlabProject, path: `specs-${i}`, groupId: 77 })
  gitlab.seedRepository(gitlabProject, { 'README.md': '# Specs\n' })
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  secrets.push(token)
  gitlab.addToken(token, { kind: 'project', targetId: gitlabProject, scopes: o.scopes ?? ['api', 'read_repository', 'write_repository'] })
  const created = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: `GitLab ${i}` })
  if (created.status !== 201) throw new Error(`the connection answered ${created.status} ${created.text}`)
  const installationId = created.body.installation.id as string
  const gitRepositoryId = created.body.repositories[0].id as string
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const key = `GL${i}`
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `GitLab export ${i}`, key, description: 'RUN-19', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
      const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: 'Login', type: 'feature', flow: 'requirements-first', markdown: { requirements: REQUIREMENTS, design: DESIGN, tasks: TASKS } })
      const connection = await connectRepository(tx, sctx, actor, project.id, { gitRepositoryId })
      return { projectId: project.id, key, specId: spec.id, slug: spec.slug, docs: Object.fromEntries(documents.map((d) => [d.kind, d.id])), repositoryId: connection.id }
    },
    { userId: P.owner.userId },
  )
  return { ...made, gitRepositoryId, installationId, gitlabProject, token, dir: gitlab.repositoryPath(gitlabProject) }
}

const start = (m: Made, body: Record<string, unknown> = {}, who: Person = P.editor) =>
  startExport(env(), { orgId: A, projectId: m.projectId, actor: { userId: who.userId, source: 'person' }, body: { repositoryId: m.repositoryId, ...body } })

/** The export's refusal (an ApiError thrown by the route's part). */
const refused = (m: Made, body: Record<string, unknown> = {}) => start(m, body).then(
  () => {
    throw new Error('not refused')
  },
  (e: { code: string; message: string; details: Record<string, unknown> }) => e,
)

async function exportRow(id: string) {
  const [row] = await w.t.admin`select status, step, branch, pr_number as "prNumber", pr_url as "prUrl", commit_sha as "commitSha", error, error_details as "errorDetails", files from spec_exports where id = ${id}`
  return row as { status: string; step: string; branch: string | null; prNumber: number | null; prUrl: string | null; commitSha: string | null; error: string | null; errorDetails: Record<string, unknown> | null; files: Array<{ path: string; blobSha: string }> }
}

const markdownOf = async (documentId: string): Promise<string> => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`)[0] as { markdown: string }).markdown
const show = (m: Made, ref: string, path: string) => git(['show', `${ref}:${path}`], { cwd: m.dir }).stdout
const head = (m: Made, branch: string) => git(['rev-parse', `refs/heads/${branch}`], { cwd: m.dir }).stdout.trim()
const syncStates = async (m: Made) =>
  (await w.t.admin`select path, base_blob_sha as "blobSha", base_commit_sha as "commitSha" from spec_sync_states where repository_id = ${m.repositoryId} order by path`) as Array<{ path: string; blobSha: string; commitSha: string }>

async function edit(documentId: string, text: string): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'api'))
  const end = Date.now() + 5000
  while ((await markdownOf(documentId)) !== text) {
    if (Date.now() > end) throw new Error('the edit was not materialized')
    await Bun.sleep(20)
  }
}

/** GitLab's own API as a person would use it (the token of the project's connection). */
async function gitlabApi(m: Made, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`http://127.0.0.1:${gitlab.port}/api/v4/projects/${m.gitlabProject}${path}`, { method, headers: { 'private-token': m.token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
}

const nowS = () => Math.floor(w.clock.now / 1000)

/** Sets up the connection's webhook with a signing token; returns its key. */
async function webhookFor(m: Made): Promise<Uint8Array> {
  const signing = newSigningToken()
  secrets.push(signing.text)
  const a = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/git/connections/${m.installationId}/webhook`, { signingToken: signing.text })
  if (a.status !== 200) throw new Error(`the webhook setup answered ${a.status}`)
  return signing.key
}

/** A `Merge Request Hook` delivery as GitLab sends it, through PLT-06's route. */
async function mergeRequestHook(m: Made, key: Uint8Array, attributes: Record<string, unknown>, again?: { headers: Record<string, string>; body: string }) {
  const d = again ?? gitlabWebhook({ event: 'Merge Request Hook', body: { object_kind: 'merge_request', event_type: 'merge_request', project: { id: m.gitlabProject, path_with_namespace: gitlab.fullPath(m.gitlabProject) }, object_attributes: attributes }, signingKey: key, timestamp: nowS() })
  const res = await app.fetch(`${BASE}/api/v1/webhooks/gitlab/${m.installationId}`, { method: 'POST', headers: d.headers, body: d.body })
  seen.push(await res.text())
  return { status: res.status, delivery: d }
}

async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 10_000): Promise<T> {
  const started = performance.now()
  let v = await fn()
  while (!ok(v) && performance.now() - started < ms) {
    await Bun.sleep(25)
    v = await fn()
  }
  return v
}
const deliveries = async (m: Made) => (await w.t.admin`select status from webhook_deliveries where provider = 'gitlab' and installation_external_id = ${m.installationId} order by received_at`) as Array<{ status: string }>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'glx')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.commenter = c.members.A.viewer
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  const net = createFakeNetwork()
  net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  gitTokens = {
    ...createGitTokenDeps({ db: w.t.db, config: w.config, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: log.logger, keys: w.deps.keys, registry: new MetricsRegistry(), now: () => w.clock.now }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  app = w.app({ deps: { gitTokens } })
  // the worker side of a delivery: the gitlab.webhook job publishes on the bus, where SPC-13's follow-up listens
  registerRepoSyncPullRequests({ bus, db: w.t.db, logger: log.logger })
  const registry = new JobRegistry()
  registerGitLabWebhookJob(registry, () => gitTokens, () => bus)
  worker = startWorker({ logger: log.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 25, concurrency: 2, lockSeconds: 30 }, registry })
}, 120_000)

afterAll(async () => {
  await worker?.stop()
  await collab?.close()
  gitlab?.stop()
  if (w) {
    // no token or signing token in a log line, an answer, an audit row or a job payload; no file text in a log line
    const texts = [...log.lines, ...seen, app.logs().map((e) => JSON.stringify(e)).join('\n'), JSON.stringify(await w.t.admin`select details from audit_events`), JSON.stringify(await w.t.admin`select payload from jobs`)].join('\n')
    expect(secrets.length).toBeGreaterThan(3)
    for (const s of secrets) expect(texts.includes(s)).toBe(false)
    expect(log.lines.join('\n')).not.toContain('Members sign in')
    await w.close()
  }
}, 60_000)

describe('an export to a GitLab repository', () => {
  test("one commit with every file on nexgile/specs/…, one merge request with SPC-13's body; the merge webhook sets each file's sync state, once", async () => {
    const m = await newProject()
    const key = await webhookFor(m)
    const base = head(m, 'main')
    const { exportId } = await start(m)
    expect(gitlab.writes).toEqual([])
    await runExport(env(), A, exportId)

    const row = await exportRow(exportId)
    expect(row).toMatchObject({ status: 'opened', step: 'pull_request', prNumber: 1, error: null, prUrl: `https://gitlab.test/${gitlab.fullPath(m.gitlabProject)}/-/merge_requests/1` })
    const branch = row.branch!
    expect(branch).toMatch(new RegExp(`^nexgile/specs/${m.key.toLowerCase()}-\\d{8}-\\d{4}$`))
    expect(gitlab.writes).toEqual([`commit ${branch}`])
    // one commit on the base branch's head, holding every file byte for byte
    expect(git(['rev-list', `${base}..${branch}`], { cwd: m.dir }).stdout.trim().split('\n')).toEqual([row.commitSha!])
    const dir = `.nexgile/specs/${m.slug}`
    expect(git(['ls-tree', '-r', '--name-only', branch], { cwd: m.dir }).stdout.trim().split('\n')).toEqual([`${dir}/design.md`, `${dir}/requirements.md`, `${dir}/tasks.md`, `${dir}/workflow.json`, 'README.md'])
    for (const kind of ['requirements', 'design', 'tasks']) expect(show(m, branch, `${dir}/${kind}.md`)).toBe(await markdownOf(m.docs[kind]!))
    expect(git(['log', '-1', '--format=%s', branch], { cwd: m.dir }).stdout.trim()).toBe(`Specs: update ${m.slug} from Nexgile Specs (export ${exportId})`)
    expect(head(m, 'main')).toBe(base)

    const mr = gitlab.mergeRequest(m.gitlabProject, 1)
    expect(mr).toMatchObject({ sourceBranch: branch, targetBranch: 'main', state: 'opened', title: `Specs: ${m.slug}` })
    expect(mr.description).toContain(`Exported from Nexgile Specs: project [GitLab export ${n} (${m.key})](https://app.nexgile.test/o/${c.orgA.slug}/specs/${m.key}), export \`${exportId}\`.`)
    expect(mr.description).toContain(`- \`${dir}/requirements.md\` (revision`)
    expect(mr.description).not.toContain(P.owner.email)
    const [audit] = await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.repo.exported' and target_id = ${exportId}`
    expect(audit).toMatchObject({ details: { status: 'opened', files: 4, specs: 1, pr_number: 1 } })
    expect(results.at(-1)).toBe('opened/gitlab')
    // the spec page's status line: a GitLab repository with its merge request
    const status = await app.call(P.editor, 'GET', `/api/v1/orgs/${A}/specs/${m.specId}/repo-status`)
    expect(status.status).toBe(200)
    const line = SpecRepoStatusList.parse(status.body).repositories[0]!
    expect(line).toMatchObject({ repository: gitlab.fullPath(m.gitlabProject), provider: 'gitlab', removed: false, lastExport: { id: exportId, status: 'opened', pullRequest: { number: 1, url: row.prUrl } } })

    // merged in GitLab, then its webhook: each exported file's sync state is the merge commit's
    expect((await gitlabApi(m, 'PUT', '/merge_requests/1/merge', {})).status).toBe(200)
    const merge = head(m, 'main')
    const hook = await mergeRequestHook(m, key, { iid: 1, action: 'merge', state: 'merged', source_branch: branch, target_branch: 'main', merge_commit_sha: merge, last_commit: { id: row.commitSha } })
    expect(hook.status).toBe(202)
    expect((await until(() => exportRow(exportId), (r) => r.status === 'merged')).status).toBe('merged')
    const states = await syncStates(m)
    expect(states.map((s) => s.path)).toEqual([`${dir}/design.md`, `${dir}/requirements.md`, `${dir}/tasks.md`])
    for (const s of states) {
      expect(s.commitSha).toBe(merge)
      expect(s.blobSha).toBe(gitBlobSha(show(m, merge, s.path)))
    }
    // the same delivery again is a duplicate (200); another delivery of the same merge changes nothing more
    expect((await mergeRequestHook(m, key, {}, hook.delivery)).status).toBe(200)
    await mergeRequestHook(m, key, { iid: 1, action: 'merge', state: 'merged', source_branch: branch, target_branch: 'main', merge_commit_sha: 'a'.repeat(40) })
    const done = await until(() => deliveries(m), (rows) => rows.length === 2 && rows.every((r) => r.status === 'done'))
    expect(done.map((r) => r.status)).toEqual(['done', 'done'])
    expect((await syncStates(m)).map((s) => s.commitSha)).toEqual([merge, merge, merge])
  })

  test('a second export while the merge request is open adds a commit to its branch and updates it; a push to the branch makes a new one', async () => {
    const m = await newProject()
    const first = await start(m)
    await runExport(env(), A, first.exportId)
    const one = await exportRow(first.exportId)

    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nA sign-in page with a remember-me box.\n')
    const second = await start(m)
    await runExport(env(), A, second.exportId)
    const two = await exportRow(second.exportId)
    expect(two).toMatchObject({ status: 'updated', prNumber: 1, branch: one.branch })
    expect(git(['rev-parse', `${two.commitSha}^`], { cwd: m.dir }).stdout.trim()).toBe(one.commitSha!)
    expect(show(m, one.branch!, `.nexgile/specs/${m.slug}/design.md`)).toContain('remember-me box')
    expect(gitlab.mergeRequests(m.gitlabProject)).toHaveLength(1)
    expect(gitlab.mergeRequest(m.gitlabProject, 1).description).toContain(second.exportId)
    expect((await exportRow(first.exportId)).status).toBe('closed')
    expect(results.slice(-2)).toEqual(['opened/gitlab', 'updated/gitlab'])

    // someone pushes to the export branch: the next export does not write over it
    gitlab.commitOnBranch(m.gitlabProject, one.branch!, 'A fix by someone else')
    const theirs = head(m, one.branch!)
    await edit(m.docs.tasks!, '# Implementation Plan\n\n- [x] 1. Add the sign-in page\n  - _Requirements: 1.1_\n')
    const third = await start(m)
    await runExport(env(), A, third.exportId)
    const three = await exportRow(third.exportId)
    expect(three).toMatchObject({ status: 'opened', prNumber: 2 })
    expect(three.branch).not.toBe(one.branch)
    expect(head(m, one.branch!)).toBe(theirs)
    expect(gitlab.mergeRequest(m.gitlabProject, 2)).toMatchObject({ sourceBranch: three.branch, state: 'opened' })
  })
})

describe('refusals before anything is written', () => {
  test("a token without the api scope: 409 api_scope_missing with the export dialog's sentence; no commit, branch or merge request", async () => {
    const m = await newProject({ scopes: ['read_api', 'read_repository', 'write_repository'] })
    const before = gitlab.writes.length
    const err = await refused(m)
    expect([err.code, err.message, err.details.reason]).toEqual(['conflict', 'This GitLab token cannot open merge requests (needs the api scope).', 'api_scope_missing'])
    expect(gitlab.writes.length).toBe(before)
    expect(gitlab.mergeRequests(m.gitlabProject)).toEqual([])
    const [row] = await w.t.admin`select status, error, error_details as "details" from spec_exports where project_id = ${m.projectId}`
    expect(row).toMatchObject({ status: 'failed', error: 'conflict', details: { reason: 'api_scope_missing', step: 'queued' } })
    expect(results.at(-1)).toBe('failed/gitlab')
  })

  test('a credential in a document, roots under .gitlab/, a file someone changed, a connection PLT-06 marked invalid: refused, nothing written', async () => {
    const m = await newProject()
    const before = gitlab.writes.length
    // a credential (built from parts)
    await edit(m.docs.design!, `# Design Document\n\naws_access_key_id = ${['AKIA', 'IOSFODNN7', 'EXAMPLE'].join('')}\n`)
    expect((await refused(m)).code).toBe('secret_in_export')
    await edit(m.docs.design!, DESIGN)
    // GitLab's .gitlab/ folder (CI includes, templates, CODEOWNERS)
    await w.t.admin`update spec_project_repositories set specs_root = '.gitlab/specs' where id = ${m.repositoryId}`
    expect((await refused(m)).code).toBe('path_not_allowed')
    await w.t.admin`update spec_project_repositories set specs_root = '.nexgile/specs' where id = ${m.repositoryId}`
    expect(gitlab.writes.length).toBe(before)
    // someone wrote the file in the repository since the last sync
    const path = `.nexgile/specs/${m.slug}/requirements.md`
    expect((await gitlabApi(m, 'POST', '/repository/commits', { branch: 'main', commit_message: 'Their requirements', actions: [{ action: 'create', file_path: path, content: '# Theirs\n' }] })).status).toBe(201)
    const changed = await refused(m)
    expect([changed.code, changed.details.paths]).toEqual(['repository_changed', [path]])
    // PLT-06 found the token invalid: no call to GitLab at all
    await w.t.admin`update git_token_credentials set state = 'invalid' where installation_id = ${m.installationId}`
    const calls = gitlab.requests.length
    const invalid = await refused(m, { overwriteRepositoryChanges: true })
    expect([invalid.code, invalid.details.reason, invalid.details.cause]).toEqual(['conflict', 'gitlab_access_unavailable', 'credential_invalid'])
    expect(gitlab.requests.length).toBe(calls)
    expect(gitlab.writes.length).toBe(before + 1) // only their own commit
  })
})

describe('the follow-up', () => {
  test('a merged merge request of a branch the export did not make changes nothing; one closed unmerged closes the export', async () => {
    const m = await newProject()
    const key = await webhookFor(m)
    const { exportId } = await start(m)
    await runExport(env(), A, exportId)
    const row = await exportRow(exportId)
    await mergeRequestHook(m, key, { iid: 7, action: 'merge', state: 'merged', source_branch: 'feature/login', target_branch: 'main', merge_commit_sha: 'b'.repeat(40) })
    await mergeRequestHook(m, key, { iid: 9, action: 'merge', state: 'merged', source_branch: row.branch, target_branch: 'main', merge_commit_sha: 'c'.repeat(40) })
    await until(() => deliveries(m), (rows) => rows.length === 2 && rows.every((r) => r.status === 'done'))
    expect((await exportRow(exportId)).status).toBe('opened')
    expect(await syncStates(m)).toEqual([])
    // closed in GitLab without merging
    expect((await gitlabApi(m, 'PUT', '/merge_requests/1', { state_event: 'close' })).status).toBe(200)
    await mergeRequestHook(m, key, { iid: 1, action: 'close', state: 'closed', source_branch: row.branch, target_branch: 'main', merge_commit_sha: null })
    expect((await until(() => exportRow(exportId), (r) => r.status === 'closed')).status).toBe('closed')
    expect(await syncStates(m)).toEqual([])
  })

  test('without a webhook, the daily job reads the merge request: merged sets the sync states; an organisation with the kill switch off is left', async () => {
    const m = await newProject()
    const { exportId } = await start(m)
    await runExport(env(), A, exportId)
    expect((await gitlabApi(m, 'PUT', '/merge_requests/1/merge', {})).status).toBe(200)
    const merge = head(m, 'main')
    const warned: string[] = []
    const logWarn = { warn: (msg: string) => void warned.push(msg) }
    expect(await followOpenGitLabExports(env(), w.t.db, (org) => org !== A, logWarn)).toMatchObject({ merged: 0 })
    expect((await exportRow(exportId)).status).toBe('opened')
    const followed = await followOpenGitLabExports(env(), w.t.db, () => true, logWarn)
    expect(followed).toMatchObject({ merged: 1, unread: 0 })
    expect((await exportRow(exportId)).status).toBe('merged')
    expect((await syncStates(m)).map((s) => s.commitSha)).toEqual([merge, merge, merge])
    expect(warned).toEqual([])
    // nothing open is left for this repository
    const again = await followOpenGitLabExports(env(), w.t.db, () => true, logWarn)
    expect(again.merged).toBe(0)
  })
})

describe('the routes', () => {
  const exportsPath = (m: Made) => `/api/v1/orgs/${A}/spec-projects/${m.projectId}/exports`

  test('a Commenter 403, another organisation 404, the kill switch 403 feature_disabled; an editor 202 without a GitHub App', async () => {
    const m = await newProject()
    expect((await app.call(P.commenter, 'POST', exportsPath(m), { repositoryId: m.repositoryId })).status).toBe(403)
    expect((await app.call(P.outsider, 'POST', exportsPath(m), { repositoryId: m.repositoryId })).status).toBe(404)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.repo_sync', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = await w.app({ deps: { gitTokens, flags } }).call(P.editor, 'POST', exportsPath(m), { repositoryId: m.repositoryId })
    expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
    flags.stop?.()
    expect(await w.t.admin`select 1 from spec_exports where project_id = ${m.projectId}`).toHaveLength(0)
    // this world has no GitHub App: a GitLab export does not need one
    const ok = await app.call(P.editor, 'POST', exportsPath(m), { repositoryId: m.repositoryId })
    expect(ok.status).toBe(202)
    await runExport(env(), A, ok.body.exportId as string)
    expect((await exportRow(ok.body.exportId as string)).status).toBe('opened')
  })

  test('without a GitHub App, a GitHub repository and an id no repository has still answer 503 github_app_not_configured, as before RUN-19; nothing recorded', async () => {
    const m = await newProject()
    const inst = Bun.randomUUIDv7()
    const gitRepositoryId = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
      values (${inst}, ${A}, 'github', ${`gh-${inst}`}, 'acme-gh', 'Organization', 'selected', ${now}, ${now})`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${gitRepositoryId}, ${A}, ${inst}, 'github', ${`gh-${gitRepositoryId}`}, 'acme-gh/specs', 'main', true,
        'https://github.com/acme-gh/specs', 'https://github.com/acme-gh/specs.git', ${now})`
    const github = await w.t.db.withOrg(A, (tx) => connectRepository(tx, sctx, { userId: P.owner.userId, source: 'person' }, m.projectId, { gitRepositoryId }), { userId: P.owner.userId })
    for (const repositoryId of [github.id, crypto.randomUUID()]) {
      const r = await app.call(P.editor, 'POST', exportsPath(m), { repositoryId })
      expect([r.status, r.body.error.code, r.body.error.details.reason]).toEqual([503, 'unavailable', 'github_app_not_configured'])
    }
    expect(await w.t.admin`select 1 from spec_exports where project_id = ${m.projectId}`).toHaveLength(0)
  })
})
