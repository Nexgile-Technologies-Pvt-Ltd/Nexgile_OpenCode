/**
 * SPC-13 M3 on PostgreSQL against OPS-01's fake GitHub (step 11's Git Data routes): the API, the export job and the
 * webhook follow-up with real installation tokens, as the manual check does it.
 *
 * - The repository holds `.nexgile/specs/demo/` that differs from the spec (never synced): the export answers 409
 *   `repository_changed` naming the three files; an import lists them as conflicts, "Keep ours" applies them; the
 *   export then opens a pull request whose branch, cloned from the fake's bare repository, holds the four files byte
 *   for byte (`workflow.json` parses to the stored state).
 * - A second export while the pull request is open adds a commit to its branch and updates its description.
 * - The merge through `_dev/pulls/…/merge` moves `main` and sends `pull_request` `closed` (merged): the webhook job and
 *   the follow-up mark the export merged and set the sync state, and the spec's status says "in sync with main".
 * - A person ticks a task on `main`: the preview says `tasks_status_only`, the status names the file changed there,
 *   and applying writes the tick.
 * - Two exports at once: one 202, one 409 `export_running` naming the first; one branch and one pull request. The
 *   same `Idempotency-Key` twice starts one export. A 401 in the middle of an export (the installation token already
 *   cached) asks for a new token once.
 * - A 600 KB file in a spec folder is refused `too_large` and none of its bytes are read (the fake's request log).
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { SpecExport, SpecImport, SpecRepoStatusList } from '@nexgile/platform-client'
import { parseWorkflowState } from '@nexgile/spec-model'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { git } from '../../../../../../infra/dev/fake-github/repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../../modules/git/github/webhooks.ts'
import { publishFoundPush } from '../../../modules/git/push-look.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { EXPORT_JOB } from '../export.ts'
import { registerRepoSyncJobs } from '../jobs.ts'
import { exportEnv } from '../routes.ts'
import { PUSHED_JOB, registerRepoSyncPushes } from '../pushes.ts'
import { MERGED_JOB, registerRepoSyncPullRequests } from '../webhook.ts'

setDefaultTimeout(60_000)

const REPO = 'octo-org/alpha'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let forwarder: ReturnType<typeof Bun.serve>
let collab: CollabService
let queue: JobQueue
let removePulls: () => void = () => {}
let removePushes: () => void = () => {}
let syncOn = true
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor', Person>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const ids = { project: '', repository: '', spec: '', docs: {} as Record<string, string> }

const REQUIREMENTS = `# Requirements Document

## Introduction

Members sign in with their work email.

## Requirements

### Requirement 1: Sign in

**User Story:** As a member, I want to sign in, so that I can work.

#### Acceptance Criteria

1. WHEN a member signs in THEN the system SHALL open the projects page
`
const DESIGN = '# Design Document\n\n## Overview\n\nA sign-in page and a session cookie.\n'
const TASKS = `# Implementation Plan

- [ ] 1. Build the sign-in page
  - _Requirements: 1.1_
- [ ] 2. Keep the session
  - _Requirements: 1.1_
`

// ---- helpers ----

const org = () => `/api/v1/orgs/${A}`
const scalar = async (q: Promise<unknown>) => Object.values(((await q) as Array<Record<string, unknown>>)[0] ?? {})[0]
const markdownOf = async (kind: string) => (await scalar(w.t.admin`select markdown from spec_documents where id = ${ids.docs[kind]!}`)) as string
const fileAt = (ref: string, path: string) => git(['show', `${ref}:${path}`], { cwd: gh.state.gitDir(REPO) })
const shaOf = (ref: string) => gh.state.sha(REPO, ref)

/** Claim the jobs of `kind` (made due now) and run them as the worker does; each run's error, or null. */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)!
  const out: Array<Error | null> = []
  for (const job of await queue.claim('repo-sync-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'repo-sync-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'repo-sync-test', err)
      out.push(err as Error)
    }
  }
  return out
}

async function startExport(body: Record<string, unknown> = {}, opts: { key?: string; who?: Person } = {}) {
  return w.call(opts.who ?? P.owner, 'POST', `${org()}/spec-projects/${ids.project}/exports`, { repositoryId: ids.repository, ...body }, opts.key ? { 'idempotency-key': opts.key } : undefined)
}

/** Starts an export, runs its job, and reads it back. */
async function exportNow(body: Record<string, unknown> = {}): Promise<SpecExport> {
  const started = await startExport(body)
  expect({ status: started.status, body: started.body }).toEqual({ status: 202, body: { exportId: expect.any(String) } })
  expect((await run(EXPORT_JOB)).filter(Boolean)).toEqual([])
  const res = await w.call(P.owner, 'GET', `${org()}/spec-exports/${started.body.exportId}`)
  return SpecExport.parse(res.body)
}

async function preview(body: Record<string, unknown> = {}): Promise<SpecImport> {
  const res = await w.call(P.owner, 'POST', `${org()}/spec-projects/${ids.project}/imports`, { repositoryId: ids.repository, ...body })
  expect({ status: res.status, error: res.status === 201 ? null : res.body }).toEqual({ status: 201, error: null })
  return SpecImport.parse(res.body)
}

async function apply(importId: string, resolutions?: Record<string, unknown>): Promise<SpecImport> {
  const res = await w.call(P.owner, 'POST', `${org()}/spec-imports/${importId}/apply`, resolutions ? { resolutions } : {})
  expect({ status: res.status, error: res.status === 200 ? null : res.body }).toEqual({ status: 200, error: null })
  return SpecImport.parse(res.body)
}

async function repoStatus() {
  const res = await w.call(P.editor, 'GET', `${org()}/specs/${ids.spec}/repo-status`)
  expect(res.status).toBe(200)
  return SpecRepoStatusList.parse(res.body).repositories[0]!
}

const byPath = (i: SpecImport) => Object.fromEntries(i.files.map((f) => [f.path.replace(/^\.nexgile\/specs\//, ''), f.reason ? `${f.status}:${f.reason}` : f.status]))

/** A person's commit on `branch` of the fake (through its Git Data routes, as `git push` would leave it). */
async function personCommits(branch: string, files: Record<string, string>, message = 'A person changes the spec'): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const token = ((await t.json()) as { token: string }).token
  const api = async (method: string, path: string, body: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${REPO}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect(res.status).toBeLessThan(300)
    return (await res.json()) as { sha: string; tree: { sha: string } }
  }
  const parent = shaOf(branch)!
  const base = git(['rev-parse', `${parent}^{tree}`], { cwd: gh.state.gitDir(REPO) }).stdout.trim()
  const tree = await api('POST', '/git/trees', { base_tree: base, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) })
  const commit = await api('POST', '/git/commits', { message, tree: tree.sha, parents: [parent] })
  await api('PATCH', `/git/refs/heads/${branch}`, { sha: commit.sha })
  return commit.sha
}

/** Changes a document's text as a person's edit would (SPC-02's server change), and waits for its Markdown. */
async function edit(kind: string, text: string): Promise<void> {
  await applyServerChange(A, ids.docs[kind]!, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind: k }) => adapter.applyMarkdown(doc, text, k, 'api'))
  const end = Date.now() + 5000
  while ((await markdownOf(kind)) !== text) {
    if (Date.now() > end) throw new Error('the edit was not materialized')
    await Bun.sleep(20)
  }
}

const requestsTo = (pattern: RegExp, method = 'POST') => gh.requests.filter((r) => r.method === method && pattern.test(r.path)).length

// ---- the world ----

beforeAll(async () => {
  forwarder = Bun.serve({
    port: 0,
    async fetch(req) {
      const headers: Record<string, string> = {}
      for (const h of ['content-type', 'x-github-event', 'x-github-delivery', 'x-hub-signature-256', 'user-agent']) headers[h] = req.headers.get(h) ?? ''
      const res = await w.fetch(`${BASE}/api/v1/webhooks/github`, { method: 'POST', headers, body: await req.text() })
      return new Response(await res.text(), { status: res.status })
    },
  })
  // alpha holds the demo spec's folder (OPS-01's specs-demo fixture), which differs from the spec made below
  const fixtures = testFixtures()
  fixtures.repositories = fixtures.repositories.map((r) => (r.fullName === REPO ? { ...r, source: 'infra/dev/fixtures/specs-demo' } : r))
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true, webhookTarget: `http://127.0.0.1:${forwarder.port}/` })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'rsync')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)

  // PLT-05's rows for the fake's installation 42 (octo-org) and its repository alpha
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  const gitRepository = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${gitRepository}, ${A}, ${installation}, 'github', '50001', ${REPO}, 'main', true, ${`${gh.webUrl}/${REPO}`}, ${`${gh.webUrl}/${REPO}.git`}, ${now})`

  // main.ts: the webhook job, the export job, the follow-up of merged pull requests, the co-editing service
  registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
  registerRepoSyncJobs(registry, { env: () => exportEnv(w.deps), enabled: () => true })
  removePulls = registerRepoSyncPullRequests({ bus: w.deps.git.bus, db: w.t.db, logger: log.logger })
  removePushes = registerRepoSyncPushes({ bus: w.deps.git.bus, db: w.t.db, enabled: () => syncOn })
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })

  const owner = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Specs demo', key: 'NEX', description: 'SPC-13', visibility: 'organisation' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      ids.project = p.id
      ids.repository = (await connectRepository(tx, sctx, owner, p.id, { gitRepositoryId: gitRepository })).id
      const made = await createSpec(tx, sctx, owner, p.id, { name: 'Demo', type: 'feature', description: 'SPC-13', markdown: { requirements: REQUIREMENTS, design: DESIGN, tasks: TASKS } })
      ids.spec = made.spec.id
      for (const d of made.documents) ids.docs[d.kind] = d.id
    },
    { userId: P.owner.userId },
  )
}, 120_000)

afterAll(async () => {
  removePulls()
  removePushes()
  await collab?.close()
  // no file text, and no token, is ever in a log line
  const lines = log.lines.join('\n')
  expect(lines).not.toContain('Members sign in')
  expect(lines).not.toMatch(/ghs_[A-Za-z0-9]{20,}/)
  await w?.close()
  await gh?.stop()
  forwarder?.stop(true)
}, 60_000)

/**
 * The world's clock stands still and the sync state's time is the database's, so a preview has to come after both. Never back: the tests
 * before this one can have set the clock further than they took.
 */
const later = (): void => {
  w.clock.now = Math.max(w.clock.now, Date.now()) + 1_000
}

// ---- the tests, in order: each starts where the one before left the repository ----

describe('export, merge and import through the fake GitHub', () => {
  test('never synced: the export names the three changed files; importing them with "Keep ours" lets it open a pull request with the files byte for byte', async () => {
    expect((await repoStatus()).sync).toBeNull()
    const refused = await startExport()
    expect(refused.status).toBe(409)
    expect(refused.body.error.code).toBe('repository_changed')
    expect([...(refused.body.error.details.paths as string[])].sort()).toEqual(['.nexgile/specs/demo/design.md', '.nexgile/specs/demo/requirements.md', '.nexgile/specs/demo/tasks.md'])
    // the refusal shows on the spec's status line
    expect((await repoStatus()).changedThere).toHaveLength(3)
    expect(requestsTo(/\/git\/(blobs|trees|commits|refs)$/)).toBe(0)

    const plan = await preview()
    expect(byPath(plan)).toEqual({ 'demo/design.md': 'conflict', 'demo/requirements.md': 'conflict', 'demo/tasks.md': 'conflict' })
    const pending = await repoStatus()
    expect(pending.pendingImport).toEqual({ id: plan.id, ref: 'main' })
    const keep = Object.fromEntries(plan.files.map((f) => [f.path, { take: 'mine' }]))
    const applied = await apply(plan.id, keep)
    expect(applied.status).toBe('applied')
    // "Keep ours": the documents are as they were, and both sides now agree on the repository's commit
    expect(await markdownOf('requirements')).toBe(REQUIREMENTS)
    const synced = await repoStatus()
    expect(synced.sync).toMatchObject({ ref: 'main', commitSha: shaOf('main') })
    expect(synced.changedThere).toEqual([])
    // ours differ from the repository's text at that commit
    expect(synced.changedHere).toBe(3)

    const e = await exportNow()
    expect(e).toMatchObject({ status: 'opened', step: 'pull_request', baseBranch: 'main', error: null })
    expect(e.branch).toMatch(/^nexgile\/specs\/nex-\d{8}-\d{4}$/)
    expect(e.pullRequest!.number).toBeGreaterThan(0)
    const pr = gh.state.pull(REPO, e.pullRequest!.number)!
    expect(pr).toMatchObject({ head: e.branch, base: 'main', state: 'open', author: gh.state.botLogin })
    expect(pr.body).toContain('requirements.md')
    // the branch in the bare repository a runner clones
    expect(fileAt(e.branch!, '.nexgile/specs/demo/requirements.md').stdout).toBe(await markdownOf('requirements'))
    expect(fileAt(e.branch!, '.nexgile/specs/demo/design.md').stdout).toBe(await markdownOf('design'))
    expect(fileAt(e.branch!, '.nexgile/specs/demo/tasks.md').stdout).toBe(await markdownOf('tasks'))
    const workflow = JSON.parse(fileAt(e.branch!, '.nexgile/specs/demo/workflow.json').stdout)
    const stored = await scalar(w.t.admin`select workflow from specs where id = ${ids.spec}`)
    expect(parseWorkflowState(workflow)).toEqual(parseWorkflowState(stored))
    // the rest of the repository is untouched, and one commit on main's head
    expect(fileAt(e.branch!, 'README.md').code).toBe(0)
    expect(git(['rev-list', '--count', `main..${e.branch}`], { cwd: gh.state.gitDir(REPO) }).stdout.trim()).toBe('1')
    expect((await repoStatus()).lastExport).toMatchObject({ id: e.id, status: 'opened', pullRequest: { number: e.pullRequest!.number } })
  })

  test('a second export while the pull request is open adds a commit to its branch and updates its description', async () => {
    const before = (await repoStatus()).lastExport!
    const branch = gh.state.pull(REPO, before.pullRequest!.number)!.head
    const head = shaOf(branch)!
    await edit('design', DESIGN + '\nWith a remember-me box.\n')
    const e = await exportNow()
    expect(e).toMatchObject({ status: 'updated', branch, pullRequest: { number: before.pullRequest!.number } })
    expect(git(['rev-parse', `${branch}~1`], { cwd: gh.state.gitDir(REPO) }).stdout.trim()).toBe(head)
    expect(fileAt(branch, '.nexgile/specs/demo/design.md').stdout).toContain('remember-me')
    expect(gh.state.pullsOf(REPO).filter((p) => p.state === 'open')).toHaveLength(1)
    expect(requestsTo(new RegExp(`/pulls/${before.pullRequest!.number}$`), 'PATCH')).toBe(1)
  })

  test('the merge moves main; its webhook marks the export merged and the spec in sync with main at the merge', async () => {
    const e = (await repoStatus()).lastExport!
    const merged = await fetch(`${gh.apiUrl}/_dev/pulls/${REPO}/${e.pullRequest!.number}/merge`, { method: 'POST' })
    expect(merged.status).toBe(200)
    const merge = shaOf('main')!
    expect(gh.state.pull(REPO, e.pullRequest!.number)!.mergeCommitSha).toBe(merge)
    expect(fileAt('main', '.nexgile/specs/demo/design.md').stdout).toContain('remember-me')
    expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    expect(await run(MERGED_JOB)).toEqual([null])
    const status = await repoStatus()
    expect(status.lastExport).toMatchObject({ id: e.id, status: 'merged' })
    expect(status.sync).toMatchObject({ ref: 'main', commitSha: merge })
    expect(status.changedHere).toBe(0)
    expect(status.changedThere).toEqual([])
    const state = (await w.t.admin`select base_commit_sha as sha, base_markdown as text from spec_sync_states where document_id = ${ids.docs.design!}`)[0] as { sha: string; text: string }
    expect(state).toEqual({ sha: merge, text: await markdownOf('design') })
  })

  test('a tick on main is tasks_status_only; the status names the file changed there; applying writes the tick', async () => {
    later()
    const tasks = await markdownOf('tasks')
    await personCommits('main', { '.nexgile/specs/demo/tasks.md': tasks.replace('- [ ] 1. Build the sign-in page', '- [x] 1. Build the sign-in page') }, 'Conductor: task 1 done')
    const plan = await preview({ paths: ['.nexgile/specs/demo'] })
    expect(byPath(plan)).toEqual({ 'demo/design.md': 'unchanged', 'demo/requirements.md': 'unchanged', 'demo/tasks.md': 'tasks_status_only', 'demo/workflow.json': 'unchanged' })
    expect((await repoStatus()).changedThere).toEqual(['.nexgile/specs/demo/tasks.md'])
    expect((await apply(plan.id)).status).toBe('applied')
    expect(await markdownOf('tasks')).toContain('- [x] 1. Build the sign-in page')
    const status = await repoStatus()
    expect(status.sync).toMatchObject({ ref: 'main', commitSha: shaOf('main') })
    expect([status.changedHere, status.changedThere, status.pendingImport]).toEqual([0, [], null])
  })

  test('what a reviewer changed in the pull request before its merge is named as changed there, until it is imported', async () => {
    w.clock.now += 1_000
    await edit('design', `${await markdownOf('design')}\nWith a hint for passkeys.\n`)
    const e = await exportNow()
    const reviewed = `${await markdownOf('tasks')}- [ ] 9. Added by the reviewer\n`
    await personCommits(e.branch!, { '.nexgile/specs/demo/tasks.md': reviewed }, 'Review: one more task')
    expect((await fetch(`${gh.apiUrl}/_dev/pulls/${REPO}/${e.pullRequest!.number}/merge`, { method: 'POST' })).status).toBe(200)
    expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    expect(await run(MERGED_JOB)).toEqual([null])
    const merge = shaOf('main')!
    const status = await repoStatus()
    expect(status.sync).toMatchObject({ ref: 'main', commitSha: merge })
    expect(status.lastExport).toMatchObject({ id: e.id, status: 'merged', error: null, errorDetails: null })
    expect([status.changedHere, status.changedThere, status.pendingImport]).toEqual([0, ['.nexgile/specs/demo/tasks.md'], null])

    later()
    const plan = await preview({ paths: ['.nexgile/specs/demo'] })
    expect(byPath(plan)).toMatchObject({ 'demo/design.md': 'unchanged', 'demo/tasks.md': 'fast_forward' })
    expect((await apply(plan.id)).status).toBe('applied')
    expect(await markdownOf('tasks')).toBe(reviewed)
    expect((await repoStatus()).changedThere).toEqual([])
  })

  test('an import that leaves out an approved document does not say in sync: the file is named until the two sides agree again', async () => {
    const before = shaOf('main')!
    const [requirements, design] = [await markdownOf('requirements'), await markdownOf('design')]
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${ids.docs.requirements!}`
    w.clock.now += 1_000
    await personCommits('main', { '.nexgile/specs/demo/requirements.md': `${requirements}\nChanged there.\n`, '.nexgile/specs/demo/design.md': `${design}\nChanged there.\n` })
    const plan = await preview({ paths: ['.nexgile/specs/demo'] })
    expect(byPath(plan)).toMatchObject({ 'demo/requirements.md': 'refused:document_locked', 'demo/design.md': 'fast_forward' })
    expect((await apply(plan.id)).status).toBe('applied')
    const left = await repoStatus()
    expect([left.changedHere, left.changedThere, left.pendingImport]).toEqual([0, ['.nexgile/specs/demo/requirements.md'], null])
    expect(left.sync).toMatchObject({ ref: 'main', commitSha: before })

    // reopened, and imported again: the two sides agree
    await w.t.admin`update spec_documents set lock = 'none' where id = ${ids.docs.requirements!}`
    w.clock.now += 1_000
    expect((await apply((await preview({ paths: ['.nexgile/specs/demo'] })).id)).status).toBe('applied')
    const agreed = await repoStatus()
    expect(agreed.changedThere).toEqual([])
    expect(agreed.sync).toMatchObject({ ref: 'main', commitSha: shaOf('main') })
  })
})

describe('a push to the default branch', () => {
  const paths = { paths: ['.nexgile/specs/demo'] }
  /** GitHub's `push` for the newest commit of a branch; how many looks it queued. */
  const pushed = async (branch = 'main'): Promise<number> => {
    expect((await fetch(`${gh.apiUrl}/_dev/webhooks/push`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repository: REPO, branch }) })).status).toBe(200)
    expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    const looks = await run(PUSHED_JOB)
    expect(looks.filter(Boolean)).toEqual([])
    return looks.length
  }
  const design = '.nexgile/specs/demo/design.md'

  test('that changes a document of a spec is said on its page at once, and an import takes it', async () => {
    const [text, before] = [await markdownOf('design'), shaOf('main')!]
    expect((await repoStatus()).changedThere).toEqual([])
    await personCommits('main', { [design]: `${text}\nWritten in the repository.\n` })
    expect(await pushed()).toBe(1)
    const status = await repoStatus()
    expect([status.changedHere, status.changedThere, status.pendingImport]).toEqual([0, [design], null])
    expect(status.sync).toMatchObject({ commitSha: before })

    later()
    const plan = await preview(paths)
    expect((await repoStatus()).pendingImport).toMatchObject({ id: plan.id })
    expect((await apply(plan.id)).status).toBe('applied')
    expect((await repoStatus()).changedThere).toEqual([])
    // the look at the commit that was imported finds nothing
    expect(await pushed()).toBe(1)
    expect((await repoStatus()).changedThere).toEqual([])
  })

  test('after a preview was made puts that preview away: Import reads the repository again', async () => {
    const text = await markdownOf('design')
    later()
    await personCommits('main', { [design]: `${text}\nFirst.\n` })
    const plan = await preview(paths)
    await personCommits('main', { [design]: `${text}\nSecond.\n` })
    expect(await pushed()).toBe(1)
    expect([(await repoStatus()).changedThere, (await repoStatus()).pendingImport]).toEqual([[design], null])
    // taken back by a third push: nothing is changed there
    expect((await w.call(P.owner, 'DELETE', `${org()}/spec-imports/${plan.id}`)).status).toBe(204)
    await personCommits('main', { [design]: text })
    expect(await pushed()).toBe(1)
    expect((await repoStatus()).changedThere).toEqual([])
  })

  test('comes to a project whose system was switched off: nothing is read or said, and the look goes on when it is open again', async () => {
    const text = await markdownOf('design')
    const open = await switchOff(w.t.admin, A, ids.project)
    try {
      await personCommits('main', { [design]: `${text}\nWhile it was closed.\n` })
      expect(await pushed()).toBe(0)
      const asked = gh.requests.length
      // one that was queued before that day
      await createJobQueue(w.t.db).enqueue({ kind: PUSHED_JOB, orgId: A, payload: { projectId: ids.project, repositoryId: ids.repository }, dedupeKey: `${PUSHED_JOB}:late` })
      expect(await run(PUSHED_JOB)).toEqual([null])
      expect(gh.requests.length).toBe(asked)
      expect((await repoStatus()).changedThere).toEqual([])
    } finally {
      await open()
    }
    // as opening it again does: nobody pushed, and the code is read again
    const [found] = (await w.t.admin`select git_repository_id as id from spec_project_repositories where id = ${ids.repository}`) as [{ id: string }]
    const look = { repository_id: found.id, branch: 'main', before: null, commit: shaOf('main'), delivery_id: 'open-again', again: true }
    expect(await publishFoundPush({ bus: w.deps.git.bus, enabled: () => true }, w.t.db, A, look, { log: log.logger })).toBe(true)
    expect(await run(PUSHED_JOB)).toEqual([null])
    expect((await repoStatus()).changedThere).toEqual([design])
    await personCommits('main', { [design]: text })
    expect(await pushed()).toBe(1)
  })

  test('that touches no document, goes to another branch, or comes while the sync is off queues nothing', async () => {
    await personCommits('main', { 'README.md': '# Not a spec\n' })
    expect(await pushed()).toBe(0)
    const text = await markdownOf('design')
    git(['branch', 'aside', 'main'], { cwd: gh.state.gitDir(REPO) })
    await personCommits('aside', { [design]: `${text}\nAside.\n` })
    expect(await pushed('aside')).toBe(0)
    syncOn = false
    try {
      await personCommits('main', { [design]: `${text}\nWhile off.\n` })
      expect(await pushed()).toBe(0)
    } finally {
      syncOn = true
    }
    await personCommits('main', { [design]: text })
    expect(await pushed()).toBe(1)
    expect((await repoStatus()).changedThere).toEqual([])
  })
})

describe('a repository that is archived on GitHub', () => {
  test('is said on the page and in the settings; an export is refused before anything is written, an import reads it; and after it was taken out all is as before', async () => {
    const connection = async () => (await w.call(P.owner, 'GET', `${org()}/spec-projects/${ids.project}/repositories`)).body.items.find((r: { id: string }) => r.id === ids.repository)
    expect(await connection()).not.toHaveProperty('archived')
    expect(await repoStatus()).not.toHaveProperty('archived')
    await w.t.admin`update repositories set archived = true where id = ${(await connection()).gitRepositoryId}`
    try {
      expect(await connection()).toMatchObject({ archived: true, removed: false, unread: null })
      expect(await repoStatus()).toMatchObject({ archived: true, removed: false })
      const branches = gh.state.branches(REPO).length
      const refused = await startExport()
      expect([refused.status, refused.body.error.code, refused.body.error.details.reason]).toEqual([409, 'conflict', 'repository_archived'])
      expect(gh.state.branches(REPO).length).toBe(branches)
      const plan = await w.call(P.owner, 'POST', `${org()}/spec-projects/${ids.project}/imports`, { repositoryId: ids.repository })
      expect(plan.status, plan.text).toBe(201)
      expect((await w.call(P.owner, 'DELETE', `${org()}/spec-imports/${plan.body.id}`)).status).toBe(204)
    } finally {
      await w.t.admin`update repositories set archived = false where org_id = ${A}`
    }
    expect(await repoStatus()).not.toHaveProperty('archived')
  })
})

describe('at the same moment, twice, and with a token that expires', () => {
  test('two people press Export at once: one 202, one 409 export_running naming the first; one branch and one pull request', async () => {
    w.clock.now += 3_700_000
    await edit('design', DESIGN + '\nTwo at once.\n')
    const branches = gh.state.branches(REPO).length
    const pulls = gh.state.pullsOf(REPO).length
    const [a, b] = await Promise.all([startExport(), startExport({}, { who: P.editor })])
    expect([a.status, b.status].sort()).toEqual([202, 409])
    const refused = a.status === 409 ? a : b
    expect(refused.body.error.code).toBe('export_running')
    expect(refused.body.error.details.exportId).toBe((a.status === 202 ? a : b).body.exportId)
    expect((await run(EXPORT_JOB)).filter(Boolean)).toEqual([])
    expect(gh.state.branches(REPO).length).toBe(branches + 1)
    expect(gh.state.pullsOf(REPO).length).toBe(pulls + 1)
  })

  test('the same Idempotency-Key twice starts one export', async () => {
    w.clock.now += 3_700_000
    const key = `export-${Bun.randomUUIDv7()}`
    const first = await startExport({}, { key })
    const second = await startExport({}, { key })
    expect(first.status).toBe(202)
    expect(second.status).toBe(202)
    expect(second.body.exportId).toBe(first.body.exportId)
    expect((await run(EXPORT_JOB)).filter(Boolean)).toEqual([])
  })

  test('a 401 in the middle of an export asks for a new token once and finishes', async () => {
    w.clock.now += 3_700_000
    await edit('design', DESIGN + '\nAfter a 401.\n')
    const tokens = () => gh.requests.filter((r) => r.method === 'POST' && /\/app\/installations\/42\/access_tokens$/.test(r.path)).length
    const before = tokens()
    const trees = () => gh.requests.filter((r) => r.method === 'POST' && r.path === `/repos/${REPO}/git/trees`).map((r) => r.status)
    const treesBefore = trees().length
    const remove = gh.fault({ method: 'POST', path: new RegExp(`^/repos/${REPO}/git/trees$`), status: 401, body: { message: 'Bad credentials' }, times: 1 })
    try {
      const e = await exportNow()
      expect(e.status === 'opened' || e.status === 'updated').toBe(true)
      expect(fileAt(e.branch!, '.nexgile/specs/demo/design.md').stdout).toContain('After a 401.')
    } finally {
      remove()
    }
    // the tree was refused once with 401, a new token was asked for, and the tree written with it
    expect(trees().slice(treesBefore)).toEqual([401, 201])
    expect(tokens() - before).toBe(1)
  })
})

describe('what an import does not read', () => {
  test('a 600 KB file in a spec folder is refused too_large, and none of its bytes are read', async () => {
    w.clock.now += 3_700_000
    const big = `# Requirements Document\n\n${'x'.repeat(600 * 1024)}\n`
    await personCommits('main', { '.nexgile/specs/big/requirements.md': big, '.nexgile/specs/Bad_Name/requirements.md': '# Requirements Document\n' })
    const blob = git(['rev-parse', 'main:.nexgile/specs/big/requirements.md'], { cwd: gh.state.gitDir(REPO) }).stdout.trim()
    const plan = await preview()
    expect(byPath(plan)).toMatchObject({ 'big/requirements.md': 'refused:too_large', 'Bad_Name': 'refused:invalid_name' })
    expect(gh.requests.filter((r) => r.method === 'GET' && r.path.endsWith(`/git/blobs/${blob}`))).toEqual([])
    const res = await w.call(P.owner, 'DELETE', `${org()}/spec-imports/${plan.id}`)
    expect(res.status).toBe(204)
  })
})
