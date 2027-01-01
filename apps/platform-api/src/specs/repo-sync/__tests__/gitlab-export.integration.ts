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
 * - RPO-2.2, import from GitLab through its routes: a merged export imports as unchanged; files changed, added and in
 *   conflict on GitLab, a branch, chosen folders; files and images too large (GitLab's listing tells no size) are refused and
 *   the rest goes on; GitLab's limit, a refused token, a removed repository and the switches change nothing.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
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
import { GitLabHostRequestError } from '../gitlab-host-client.ts'
import { createFakeGitLab, gitlabWebhook, newSigningToken, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { png } from '../../__tests__/attachment-fixtures.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { runExport, startExport, type ExportEnv } from '../export.ts'
import { gitBlobSha } from '../git-host.ts'
import { followOpenHostExports } from '../jobs.ts'
import { gitlabHost } from '../hosts.ts'
import { lookAtDefaultBranch } from '../pushes.ts'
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
  registerGitLabWebhookJob(registry, () => ({ ...gitTokens, pushesEnabled: () => true }), () => bus)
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

  test('the commit is there and its answer is lost: the next try goes on with it, on a new branch and on that of an open merge request', async () => {
    const m = await newProject()
    const branches = () => git(['branch', '--list', 'nexgile/*', '--format=%(refname:short)'], { cwd: m.dir }).stdout.trim().split('\n')
    const run = async () => {
      const { exportId } = await start(m)
      const real = env()
      let isLost = false
      const loses: ExportEnv = { ...real, host: (orgId, repo) => {
        const client = real.host(orgId, repo)
        const does = client.createCommit.bind(client)
        client.createCommit = async (...args) => {
          const made = await does(...args)
          if (isLost) return made
          isLost = true
          throw new GitLabHostRequestError('commits.create', null, 'No answer.', true)
        }
        return client
      } }
      for (let attempt = 1; (await exportRow(exportId)).status === 'running' && attempt < 5; attempt += 1, w.clock.now += 60_000) await runExport(loses, A, exportId, { attempt, maxAttempts: 5 } as never).catch(() => {})
      expect(isLost).toBe(true)
      return exportRow(exportId)
    }
    const one = await run()
    expect([one.status, branches(), head(m, one.branch!)]).toEqual(['opened', [one.branch!], one.commitSha!])
    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nA sign-in page with a remember-me box.\n')
    const two = await run()
    expect(two).toMatchObject({ status: 'updated', prNumber: one.prNumber, branch: one.branch })
    expect([branches(), head(m, one.branch!)]).toEqual([[one.branch!], two.commitSha!])
    expect(git(['rev-parse', `${two.commitSha}^`], { cwd: m.dir }).stdout.trim()).toBe(one.commitSha!)
    expect(gitlab.mergeRequests(m.gitlabProject)).toHaveLength(1)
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

  test('a base branch that is not there, a project without a branch, and a project that was deleted at GitLab: each says which it is', async () => {
    const m = await newProject()
    const branch = await refused(m, { baseBranch: 'release/9' })
    expect([branch.code, branch.details]).toEqual(['not_found', { reason: 'base_branch_not_found', branch: 'release/9' }])
    // nobody named a branch, and there was none to know
    await w.t.admin`update repositories set default_branch = null where id = ${m.gitRepositoryId}`
    expect(Bun.spawnSync(['git', '-C', m.dir!, 'update-ref', '-d', 'refs/heads/main']).exitCode).toBe(0)
    const empty = await refused(m)
    expect([empty.code, empty.details]).toEqual(['not_found', { reason: 'base_branch_not_found', branch: 'main', isDefault: true }])
    gitlab.projects.delete(m.gitlabProject)
    for (const body of [{}, { baseBranch: 'main' }]) {
      const gone = await refused(m, body)
      expect([gone.code, gone.details]).toEqual(['conflict', { reason: 'repository_not_there', provider: 'gitlab', gitlabStatus: 404 }])
    }
    const looked = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/imports`, { repositoryId: m.repositoryId })
    expect([looked.status, looked.body.error.details.reason]).toEqual([409, 'repository_not_there'])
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
    expect(await followOpenHostExports(env(), w.t.db, (org) => org !== A, logWarn)).toMatchObject({ merged: 0 })
    expect((await exportRow(exportId)).status).toBe('opened')
    const followed = await followOpenHostExports(env(), w.t.db, () => true, logWarn)
    expect(followed).toMatchObject({ merged: 1, unread: 0 })
    expect((await exportRow(exportId)).status).toBe('merged')
    expect((await syncStates(m)).map((s) => s.commitSha)).toEqual([merge, merge, merge])
    expect(warned).toEqual([])
    // nothing open is left for this repository
    const again = await followOpenHostExports(env(), w.t.db, () => true, logWarn)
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

describe('an import from a GitLab repository (RPO-2.2)', () => {
  // clear of the hourly limits of the routes
  beforeEach(() => {
    w.clock.now += 7_201_000
  })
  const importsPath = (m: Made) => `/api/v1/orgs/${A}/spec-projects/${m.projectId}/imports`
  const preview = (m: Made, body: Record<string, unknown> = {}, who: Person = P.owner, on: WorldApp = app) => on.call(who, 'POST', importsPath(m), { repositoryId: m.repositoryId, ...body })
  const apply = (id: string, resolutions?: Record<string, unknown>, on: WorldApp = app) => on.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-imports/${id}/apply`, resolutions ? { resolutions } : {})
  type File = { path: string; status: string; reason: string | null; chunks: unknown[] }
  const planOf = (files: File[]) => Object.fromEntries(files.map((f) => [f.path, f.reason ? `${f.status}:${f.reason}` : f.status]))
  /** The project's specs exported and merged on GitLab, its sync states set as the merge webhook does. */
  async function merged(m: Made, body: Record<string, unknown> = {}): Promise<string> {
    const { exportId } = await start(m, body)
    await runExport(env(), A, exportId)
    const { branch, prNumber } = await exportRow(exportId)
    expect((await gitlabApi(m, 'PUT', `/merge_requests/${prNumber}/merge`, {})).status).toBe(200)
    await followOpenHostExports(env(), w.t.db, () => true, log.logger)
    expect((await exportRow(exportId)).status).toBe('merged')
    return branch!
  }

  test('specs exported to GitLab are imported again: unchanged; then a file changed there, a new spec, a conflict and a skill', async () => {
    const m = await newProject()
    const dir = `.nexgile/specs/${m.slug}`
    await merged(m)
    gitlab.requests.length = 0
    const same = await preview(m)
    expect(same.status).toBe(201)
    expect(planOf(same.body.files)).toEqual({ [`${dir}/design.md`]: 'unchanged', [`${dir}/requirements.md`]: 'unchanged', [`${dir}/tasks.md`]: 'unchanged', [`${dir}/workflow.json`]: 'unchanged' })
    // one listing for each of the four folders an import reads (specs, steering, skills, features), not the whole repository
    expect(gitlab.requests.filter((r) => r.endsWith('/repository/tree')).length).toBe(4)

    await edit(m.docs.design!, DESIGN.replace('A sign-in page.', 'A sign-in page with a logo.'))
    const other = REQUIREMENTS.replace('Members sign in.', 'Members sign out.')
    const commit = gitlab.commitFiles(
      m.gitlabProject,
      'main',
      {
        [`${dir}/tasks.md`]: TASKS.replace('- [ ] 1.', '- [x] 1.'),
        [`${dir}/design.md`]: DESIGN.replace('A sign-in page.', 'A sign-in dialog.'),
        '.nexgile/specs/sign-out/requirements.md': other,
        '.nexgile/skills/check-orders/SKILL.md': '---\nname: check-orders\ndescription: Checks orders\n---\n\n# Check orders\n\nRead the orders.\n',
        'src/index.ts': 'export {}\n',
      },
      'Specs changed on GitLab',
    )
    const seenPlan = await preview(m)
    expect(seenPlan.status).toBe(201)
    expect(seenPlan.body.commitSha).toBe(commit)
    expect(planOf(seenPlan.body.files)).toEqual({
      '.nexgile/skills/check-orders/SKILL.md': 'new',
      [`${dir}/design.md`]: 'conflict',
      [`${dir}/requirements.md`]: 'unchanged',
      [`${dir}/tasks.md`]: 'tasks_status_only',
      [`${dir}/workflow.json`]: 'unchanged',
      '.nexgile/specs/sign-out/requirements.md': 'new',
    })
    expect((await apply(seenPlan.body.id)).body.error.code).toBe('unresolved_conflicts')
    const done = await apply(seenPlan.body.id, { [`${dir}/design.md`]: { take: 'theirs' } })
    expect([done.status, done.body.status]).toEqual([200, 'applied'])
    expect(await markdownOf(m.docs.design!)).toContain('A sign-in dialog.')
    expect(await markdownOf(m.docs.tasks!)).toContain('- [x] 1. Add the sign-in page')
    const [made] = (await w.t.admin`select s.slug, d.markdown from specs s join spec_documents d on d.spec_id = s.id and d.kind = 'requirements' where s.project_id = ${m.projectId} and s.slug = 'sign-out'`) as Array<{ slug: string; markdown: string }>
    expect(made!.markdown).toBe(other)
    expect(planOf((await preview(m)).body.files)).toEqual(Object.fromEntries(Object.keys(planOf(seenPlan.body.files)).map((p) => [p, 'unchanged'])))
  })

  test('a design with a path of its own, outside the folders of an export: exported again, noticed when somebody changed it there, and imported', async () => {
    const m = await newProject()
    const paths = ['docs/architecture/ledger.md', 'GATEWAY.md']
    const designs = await w.t.db.withOrg(
      A,
      async (tx) => {
        const make = (name: string, exportPath: string) => createProjectDoc(tx, sctx, { userId: P.owner.userId, source: 'person' }, m.projectId, { kind: 'system_design', name, title: name, scope: 'service', exportPath, repositoryId: m.repositoryId })
        return [await make('ledger', paths[0]!), await make('gateway', paths[1]!)]
      },
      { userId: P.owner.userId },
    )
    const [ledger, gateway] = designs.map((d) => d.id) as [string, string]
    const changedThere = async () => (await w.t.admin`select path from spec_sync_states where repository_id = ${m.repositoryId} and changed_there_commit_sha is not null`).map((r: { path: string }) => r.path)
    const mergedAll = async () => {
      w.clock.now += 3_700_000
      await merged(m, { includeProjectDocuments: true })
    }
    await mergedAll()
    expect((await syncStates(m)).map((s) => s.path).filter((p) => paths.includes(p)).sort()).toEqual(['GATEWAY.md', 'docs/architecture/ledger.md'])

    // changed here: the file is changed there, not made a second time
    await edit(ledger, `${await markdownOf(ledger)}\nIt closes every night.\n`)
    await mergedAll()
    expect(show(m, 'main', paths[0]!)).toBe(await markdownOf(ledger))
    // once more without a change: the repository has it all
    w.clock.now += 3_700_000
    const { exportId: again } = await start(m, { includeProjectDocuments: true })
    await runExport(env(), A, again)
    expect((await exportRow(again)).errorDetails).toMatchObject({ reason: 'already_in_repository' })

    // changed there: the next export says so, and the import that it asks for has the file
    const theirs = `${await markdownOf(gateway)}\nIt answers in 200 ms.\n`
    gitlab.commitFiles(m.gitlabProject, 'main', { 'GATEWAY.md': theirs }, 'Changed on GitLab')
    expect(await lookAtDefaultBranch(env(), A, m.projectId, m.repositoryId)).toEqual(['GATEWAY.md'])
    expect(await changedThere()).toEqual(['GATEWAY.md'])
    expect((await refused(m, { includeProjectDocuments: true })).details).toMatchObject({ paths: ['GATEWAY.md'], choices: ['import_first', 'overwrite'] })
    const plan = await preview(m)
    expect(plan.body.files.filter((f: { status: string }) => f.status !== 'unchanged').map((f: { path: string; status: string }) => [f.path, f.status])).toEqual([['GATEWAY.md', 'fast_forward']])
    expect((await apply(plan.body.id)).body.status).toBe('applied')
    expect(await markdownOf(gateway)).toBe(theirs)
    expect(await changedThere()).toEqual([])
  })

  test('a branch, a commit and chosen folders; a repository without specs has nothing to import', async () => {
    const m = await newProject()
    const empty = await preview(m)
    expect([empty.status, empty.body.files]).toEqual([201, []])
    const on = (text: string) => ({ '.nexgile/specs/one/requirements.md': REQUIREMENTS.replace('Members sign in.', text), '.nexgile/specs/two/requirements.md': REQUIREMENTS, '.nexgile/steering/product.md': '# Product\n\nA shop.\n' })
    const commit = gitlab.commitFiles(m.gitlabProject, 'specs/import', on('From a branch.'), 'Specs', 'main')
    expect((await preview(m)).body.files).toEqual([])
    for (const ref of ['specs/import', commit]) {
      const r = await preview(m, { ref, paths: ['.nexgile/specs/one'] })
      expect([r.status, r.body.commitSha, planOf(r.body.files)]).toEqual([201, commit, { '.nexgile/specs/one/requirements.md': 'new' }])
    }
    const gone = await preview(m, { ref: 'no-such-branch' })
    expect([gone.status, gone.body.error.details.reason]).toEqual([404, 'ref_not_found'])
  })

  test('too large, which only shows while reading: the file is refused with its reason, no more of it is read, and the rest is imported', async () => {
    const m = await newProject()
    const dir = '.nexgile/specs/big'
    gitlab.commitFiles(
      m.gitlabProject,
      'main',
      {
        [`${dir}/requirements.md`]: `${REQUIREMENTS}\n![Small](assets/small.png) ![Big](assets/big.png)\n`,
        [`${dir}/design.md`]: `# Design Document\n\n${'x'.repeat(600 * 1024)}\n`,
        [`${dir}/api/orders.yaml`]: `# ${'y'.repeat(2 * 1024 * 1024)}\n`,
        [`${dir}/assets/small.png`]: png(20, 10),
        [`${dir}/assets/big.png`]: png(20, 10, 11 * 1024 * 1024),
        '.nexgile/skills/huge/SKILL.md': `# Huge\n\n${'z'.repeat(300 * 1024)}\n`,
        '.nexgile/steering/binary.md': new Uint8Array([0xff, 0xfe, 0x00, 0x80]),
      },
      'Large files',
    )
    const r = await preview(m)
    expect(r.status).toBe(201)
    expect(planOf(r.body.files)).toEqual({
      [`${dir}/requirements.md`]: 'new',
      [`${dir}/design.md`]: 'refused:too_large',
      [`${dir}/api/orders.yaml`]: 'refused:too_large',
      [`${dir}/assets/small.png`]: 'new',
      [`${dir}/assets/big.png`]: 'refused:asset_too_large',
      '.nexgile/skills/huge/SKILL.md': 'refused:too_large',
      '.nexgile/steering/binary.md': 'refused:invalid_text',
    })
    expect((r.body.files as Array<{ path: string; spec: string | null }>).filter((f) => f.path.startsWith(dir)).every((f) => f.spec === 'big')).toBe(true)
  })

  test("GitLab's limit, a token it refuses, a repository that was removed and the switches: refused with the reason, nothing recorded", async () => {
    const m = await newProject()
    const dir = '.nexgile/specs/one'
    gitlab.commitFiles(m.gitlabProject, 'main', { [`${dir}/requirements.md`]: REQUIREMENTS }, 'Specs')
    const reasonOf = (r: { status: number; body: { error: { code: string; details?: { reason?: string; flag?: string } } } }) => [r.status, r.body.error.code, r.body.error.details?.reason ?? r.body.error.details?.flag]
    gitlab.failNext(1, 429, { retryAfter: '30', path: /blobs/ })
    expect(reasonOf(await preview(m))).toEqual([503, 'unavailable', 'gitlab_rate_limited'])
    gitlab.failNext(1, 502, { path: /tree/ })
    expect(reasonOf(await preview(m))).toEqual([503, 'unavailable', 'gitlab_unavailable'])
    gitlab.failNext(1, 401, { path: /branches/ })
    const refusedToken = await preview(m)
    expect(reasonOf(refusedToken)).toEqual([409, 'conflict', 'gitlab_access_unavailable'])
    expect(await w.t.admin`select 1 from spec_imports where project_id = ${m.projectId}`).toHaveLength(0)

    const ok = await preview(m)
    expect(ok.status).toBe(201)
    for (const [flag, code] of [['specs.gitlab_code', 'feature_disabled'], ['specs.repo_sync', 'feature_disabled']] as const) {
      const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
      await flags.start()
      const off = w.app({ deps: { gitTokens, flags } })
      expect(reasonOf(await preview(m, {}, P.owner, off))).toEqual([403, code, flag])
      expect(reasonOf(await apply(ok.body.id, undefined, off))).toEqual([403, code, flag])
      flags.stop?.()
    }
    await w.t.admin`update repositories set removed_at = ${new Date(w.clock.now)} where id = ${m.gitRepositoryId}`
    const removed = await preview(m)
    expect(reasonOf(removed)).toEqual([409, 'conflict', 'repository_removed'])
    expect(removed.body.error.message).toBe('The repository was removed from the GitLab connection.')
    // an editor of the project imports nothing (as from GitHub), another organisation does not find it
    expect((await preview(m, {}, P.editor)).status).toBe(403)
    expect((await preview(m, {}, P.outsider)).status).toBe(404)
  })
})
