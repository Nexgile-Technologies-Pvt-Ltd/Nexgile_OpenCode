/**
 * SPC-13 M1 on PostgreSQL: an export's steps with the in-memory Git host (step 12), and the routes' answers that come
 * before any call to GitHub, through the API.
 *
 * - An export opens a pull request whose branch holds the spec's files byte for byte, `workflow.json` that parses to
 *   the stored state, and a body naming the approvers; `export` versions and `specs.repo.exported` are written.
 * - A second export while that pull request is open adds a commit to its branch; a push to the branch meanwhile makes
 *   a new branch and pull request instead.
 * - Refusals before anything is written to the repository: a credential, a path outside the folders, a file someone
 *   changed (unless overwritten), a removed installation, the hourly limit, and two exports at once.
 * - An export stopped after its commit resumes from that step and opens one pull request; one left running for 16
 *   minutes is abandoned, by the next export or the hourly sweep.
 * - Archives hold what the export committed; `?download=1` names the file; a Commenter, another organisation, a
 *   signed-out caller and the kill switch get their answers.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL. M3 adds `repo-sync.integration.ts` against OPS-01's fake
 * GitHub (idempotency, merges and imports through it).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { parseWorkflowState } from '@nexgile/spec-model'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { unzipSync } from 'fflate'
import { whileHeld } from '../../../../test/helpers/at-once.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { GitHubRequestError } from '../../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError } from '../../../modules/git/github/tokens.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { createTerm } from '../../terms.ts'
import { isExportedGlossary } from '@nexgile/spec-model/terms'
import { buildArchive } from '../archive.ts'
import { EXPORT_JOB, runExport, startExport, type ExportEnv } from '../export.ts'
import { registerRepoSyncJobs, SWEEP_JOB } from '../jobs.ts'
import { InMemoryGitHostClient } from './memory-host.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let collab: CollabService
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const results: string[] = []
/** The repository of the current test (every connected repository of this file talks to it). */
let host: InMemoryGitHostClient
/** Thrown by `env.host` instead of handing out the host (PLT-05's errors). */
let hostError: Error | null = null

const env = (): ExportEnv => ({
  db: w.t.db,
  events: { audit: w.deps.auditSink },
  maxDocumentBytes: 524_288,
  host: () => {
    if (hostError) throw hostError
    return host
  },
  publicUrl: 'https://app.nexgile.test',
  now: () => w.clock.now,
  logger: log.logger,
  metrics: { exports: { inc: (labels) => void results.push(String(labels?.result)) } },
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
const TASKS = '# Implementation Plan\n\n- [x] 1. Add the sign-in page\n  - _Requirements: 1.1_\n\n- [ ] 2. Add the projects page\n  - _Requirements: 1.1_\n'

let n = 0
interface Made {
  projectId: string
  key: string
  specId: string
  slug: string
  docs: Record<string, string>
  repositoryId: string
  gitRepositoryId: string
}

/** A project with one approved-looking feature spec and a connected repository (rows as PLT-05's sync writes them). */
async function newProject(opts: { steering?: boolean } = {}): Promise<Made> {
  const i = ++n
  const now = new Date(w.clock.now)
  const installationId = Bun.randomUUIDv7()
  const gitRepositoryId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installationId}, ${A}, 'github', ${String(810_000 + i)}, ${`acme-${i}`}, 'organization', 'selected', ${{ contents: 'write', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${gitRepositoryId}, ${A}, ${installationId}, 'github', ${String(910_000 + i)}, ${`acme-${i}/specs`}, 'main', true, ${`https://github.test/acme-${i}/specs`}, ${`https://github.test/acme-${i}/specs.git`}, ${now}, ${now})`
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const key = `RS${i}`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `Repo sync ${i}`, key, description: 'SPC-13', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
      const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: 'Login', type: 'feature', flow: 'requirements-first', markdown: { requirements: REQUIREMENTS, design: DESIGN, tasks: TASKS } })
      if (opts.steering) await createProjectDoc(tx, sctx, actor, project.id, { kind: 'steering', name: 'tech', title: 'Tech' })
      const connection = await connectRepository(tx, sctx, actor, project.id, { gitRepositoryId })
      return { projectId: project.id, key, specId: spec.id, slug: spec.slug, docs: Object.fromEntries(documents.map((d) => [d.kind, d.id])), repositoryId: connection.id, gitRepositoryId }
    },
    { userId: P.owner.userId },
  )
}

const start = (m: Made, body: Record<string, unknown> = {}, who: Person = P.editor) =>
  startExport(env(), { orgId: A, projectId: m.projectId, actor: { userId: who.userId, source: 'person' }, body: { repositoryId: m.repositoryId, ...body } })

async function exportRow(id: string) {
  const [row] = await w.t.admin`select status, step, branch, pr_number as "prNumber", commit_sha as "commitSha", error, error_details as "errorDetails", files from spec_exports where id = ${id}`
  return row as { status: string; step: string; branch: string | null; prNumber: number | null; commitSha: string | null; error: string | null; errorDetails: Record<string, unknown> | null; files: Array<{ path: string; blobSha: string; revision: number | null }> }
}

async function markdownOf(documentId: string): Promise<string> {
  const [row] = await w.t.admin`select markdown from spec_documents where id = ${documentId}`
  return (row as { markdown: string }).markdown
}

/** Changes a document's text as a person's edit would (SPC-02's server change), and waits for its Markdown. */
async function edit(documentId: string, text: string): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'api'))
  const end = Date.now() + 5000
  while ((await markdownOf(documentId)) !== text) {
    if (Date.now() > end) throw new Error('the edit was not materialized')
    await new Promise((r) => setTimeout(r, 20))
  }
}

/** Nothing was written to the repository (no blob, tree, commit, branch or pull request). */
function nothingWritten() {
  expect(['createCommit', 'createBranch', 'updateBranch', 'openPullRequest', 'updatePullRequestBody'].map((op) => host.count(op as never))).toEqual([0, 0, 0, 0, 0])
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rsx')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.commenter = c.members.A.viewer
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
}, 120_000)

afterAll(async () => {
  await collab?.close()
  // no file text or token is ever in a log line of the export
  expect(log.lines.join('\n')).not.toContain('Members sign in')
  await w?.close()
}, 60_000)

beforeEach(() => {
  host = new InMemoryGitHostClient('main', { 'README.md': '# Specs\n' })
  hostError = null
  results.length = 0
})

describe('an export', () => {
  test("opens a pull request whose branch holds the spec's files byte for byte, workflow.json as stored, and the approvers' names", async () => {
    const m = await newProject()
    // an approval of requirements by the owner (as SPC-07 records it)
    const [v] = await w.t.admin`select id from spec_document_versions where document_id = ${m.docs.requirements} order by created_at limit 1`
    await w.t.admin`insert into spec_phase_approvals (id, org_id, project_id, spec_id, phase, user_id, source, version_id, revision) values (${Bun.randomUUIDv7()}, ${A}, ${m.projectId}, ${m.specId}, 'requirements', ${P.owner.userId}, 'person', ${(v as { id: string }).id}, 1)`
    const { exportId } = await start(m)
    expect((await exportRow(exportId)).status).toBe('running')
    nothingWritten()
    await runExport(env(), A, exportId)

    const row = await exportRow(exportId)
    expect(row).toMatchObject({ status: 'opened', step: 'pull_request', prNumber: 1, error: null })
    const dir = `.nexgile/specs/${m.slug}`
    expect(host.pathsAt(row.branch!)).toEqual([`${dir}/design.md`, `${dir}/requirements.md`, `${dir}/tasks.md`, `${dir}/workflow.json`, 'README.md'])
    for (const kind of ['requirements', 'design', 'tasks']) expect(host.fileAt(row.branch!, `${dir}/${kind}.md`)).toBe(await markdownOf(m.docs[kind]!))
    const [spec] = await w.t.admin`select workflow from specs where id = ${m.specId}`
    const stored = parseWorkflowState((spec as { workflow: unknown }).workflow) as unknown as Record<string, unknown>
    const { sessionId: _s, ...withoutSession } = stored
    expect(parseWorkflowState(JSON.parse(host.fileAt(row.branch!, `${dir}/workflow.json`)!))).toEqual(withoutSession as never)
    expect(row.branch).toMatch(new RegExp(`^nexgile/specs/${m.key.toLowerCase()}-\\d{8}-\\d{4}$`))
    // the base branch is untouched until the pull request is merged
    expect(host.pathsAt('main')).toEqual(['README.md'])

    const pr = host.pulls[0]!
    expect(pr).toMatchObject({ head: row.branch, base: 'main', state: 'open', title: `Specs: ${m.slug}` })
    expect(pr.body).toContain(`/o/${c.orgA.slug}/specs/${m.key}`)
    expect(pr.body).toContain('Approved: Requirements by')
    expect(pr.body).not.toContain(P.owner.email)
    expect(row.files.map((f) => f.path)).toEqual([`${dir}/design.md`, `${dir}/requirements.md`, `${dir}/tasks.md`, `${dir}/workflow.json`])

    const versions = await w.t.admin`select kind, created_by as "createdBy" from spec_document_versions where project_id = ${m.projectId} and kind = 'export'`
    expect(versions).toHaveLength(3)
    expect(versions.every((x: { createdBy: string }) => x.createdBy === P.editor.userId)).toBe(true)
    const [audit] = await w.t.admin`select actor_id as "actorId", details from audit_events where org_id = ${A} and action = 'specs.repo.exported' and target_id = ${exportId}`
    expect(audit).toMatchObject({ actorId: P.editor.userId, details: { status: 'opened', files: 4, specs: 1, pr_number: 1 } })
    expect(results).toEqual(['opened'])
  })

  test('a second export while the pull request is open adds a commit to its branch and updates it; a push to the branch makes a new one', async () => {
    const m = await newProject()
    const first = await start(m)
    await runExport(env(), A, first.exportId)
    const branch = (await exportRow(first.exportId)).branch!

    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nA sign-in page with a remember-me box.\n')
    const second = await start(m)
    await runExport(env(), A, second.exportId)
    expect(await exportRow(second.exportId)).toMatchObject({ status: 'updated', branch, prNumber: 1 })
    expect((await exportRow(first.exportId)).status).toBe('closed')
    expect(host.pulls).toHaveLength(1)
    expect(host.fileAt(branch, `.nexgile/specs/${m.slug}/design.md`)).toContain('remember-me')

    // someone pushes to the export branch: the next export does not write over it
    host.push(branch, { 'notes.md': 'a reviewer pushed this\n' })
    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nA sign-in page, third take.\n')
    const third = await start(m)
    await runExport(env(), A, third.exportId)
    const row = await exportRow(third.exportId)
    expect(row.status).toBe('opened')
    expect(row.branch).not.toBe(branch)
    expect(host.pulls).toHaveLength(2)
    expect(host.fileAt(branch, 'notes.md')).toBe('a reviewer pushed this\n')
  })

  test('the pull request was merged and no webhook said so yet: the next export opens another, and none on the merged branch', async () => {
    const m = await newProject()
    const first = await start(m)
    await runExport(env(), A, first.exportId)
    const branch = (await exportRow(first.exportId)).branch!
    const merged = host.branches.get(branch)
    host.merge(1)
    expect((await exportRow(first.exportId)).status).toBe('opened')

    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nWritten after the merge.\n')
    const second = await start(m)
    await runExport(env(), A, second.exportId)
    const row = await exportRow(second.exportId)
    expect(row).toMatchObject({ status: 'opened', prNumber: 2 })
    expect(row.branch).not.toBe(branch)
    expect(host.branches.get(branch)).toBe(merged)
    expect(host.pulls[1]).toMatchObject({ head: row.branch, state: 'open' })
    expect(host.pulls[1]!.body).not.toContain('is still open')
  })

  test('the base branch changed the same file since: the open pull request could not be merged, so a new one from there is opened and names it', async () => {
    const m = await newProject()
    const first = await start(m)
    await runExport(env(), A, first.exportId)
    const branch = (await exportRow(first.exportId)).branch!
    const design = `.nexgile/specs/${m.slug}/design.md`

    // a file of another part of the repository changes nothing for it
    host.push('main', { 'src/app.ts': 'one\n' })
    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nSecond take.\n')
    const second = await start(m)
    await runExport(env(), A, second.exportId)
    expect(await exportRow(second.exportId)).toMatchObject({ status: 'updated', branch, prNumber: 1 })

    host.push('main', { [design]: '# Design Document\n\n## Overview\n\nWritten on main.\n' })
    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nBoth takes in one.\n')
    const third = await start(m, { overwriteRepositoryChanges: true })
    await runExport(env(), A, third.exportId)
    const row = await exportRow(third.exportId)
    expect(row).toMatchObject({ status: 'opened', prNumber: 2 })
    expect(row.branch).not.toBe(branch)
    // it begins at the head of main, so it can be merged
    expect(host.fileAt(row.branch!, 'src/app.ts')).toBe('one\n')
    expect(host.commits.get(row.commitSha!)!.parents).toEqual([host.branches.get('main')!])
    expect(host.pulls[1]!.body).toContain(`The [pull request of the export before](${host.pulls[0]!.url}) is still open.`)
  })

  test('nothing changed since the last export: no empty commit, and no pull request that would change nothing', async () => {
    const m = await newProject()
    const first = await start(m)
    await runExport(env(), A, first.exportId)
    const made = await exportRow(first.exportId)
    expect(host.count('createCommit')).toBe(1)

    // its pull request is open: it stays as it is, with its one commit
    const second = await start(m)
    await runExport(env(), A, second.exportId)
    expect(await exportRow(second.exportId)).toMatchObject({ status: 'updated', branch: made.branch, prNumber: 1, commitSha: made.commitSha })
    expect(host.count('createCommit')).toBe(1)

    // it was merged: the base branch has all of it
    const files = Object.fromEntries(made.files.map((f) => [f.path, host.fileAt(made.branch!, f.path)!]))
    host.push('main', files)
    await w.t.admin`update spec_exports set status = 'merged' where project_id = ${m.projectId}`
    const third = await start(m)
    await runExport(env(), A, third.exportId)
    expect(await exportRow(third.exportId)).toMatchObject({ status: 'failed', error: 'conflict', errorDetails: { reason: 'already_in_repository', branch: 'main' } })
    expect(host.count('createCommit')).toBe(1)
    expect(host.pulls).toHaveLength(1)
  })

  test('an export stopped after its commit resumes from that step and opens one pull request', async () => {
    const m = await newProject()
    const { exportId } = await start(m)
    host.failNext('createBranch', new GitHubRequestError('git.ref.create', 502, 'Bad gateway', true))
    await expect(runExport(env(), A, exportId, { attempt: 1, maxAttempts: 3 })).rejects.toBeInstanceOf(GitHubRequestError)
    expect(await exportRow(exportId)).toMatchObject({ status: 'running', step: 'committed' })
    await runExport(env(), A, exportId, { attempt: 2, maxAttempts: 3 })
    expect(await exportRow(exportId)).toMatchObject({ status: 'opened', step: 'pull_request' })
    expect([host.count('createCommit'), host.count('openPullRequest'), host.pulls.length]).toEqual([1, 1, 1])
    // a third run of a finished export does nothing
    await runExport(env(), A, exportId)
    expect(host.count('createCommit')).toBe(1)
  })

  test('an export while somebody changes two of its pages at once: it takes them by id, so that the two do not wait for each other in a circle', async () => {
    const m = await newProject({ steering: true })
    const actor = { userId: P.owner.userId, source: 'person' as const }
    // made after "tech", and before it in the list of files
    const apples = (await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'steering', name: 'apples', title: 'Apples' }), { userId: P.owner.userId })).id
    const [tech] = (await w.t.admin`select id from spec_documents where project_id = ${m.projectId} and name = 'tech'`) as [{ id: string }]
    const { exportId } = await start(m, { includeProjectDocuments: true })
    await whileHeld(w, tech.id, () => runExport(env(), A, exportId), (tx) => tx`select 1 from spec_documents where id = ${apples} for no key update`)
    expect(await exportRow(exportId)).toMatchObject({ status: 'opened' })
  })

  test("GitHub failing on the last attempt fails the export with GitHub's status", async () => {
    const m = await newProject()
    const { exportId } = await start(m)
    host.failNext('openPullRequest', new GitHubRequestError('pulls.create', 503, 'Service unavailable', true))
    await runExport(env(), A, exportId, { attempt: 3, maxAttempts: 3 })
    expect(await exportRow(exportId)).toMatchObject({ status: 'failed', error: 'unavailable', errorDetails: { reason: 'github_unavailable', githubStatus: 503, step: 'branch' } })
    const [audit] = await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.repo.export_failed' and target_id = ${exportId}`
    expect((audit as { details: Record<string, unknown> }).details).toMatchObject({ step: 'branch', error: 'unavailable', github_status: 503 })
  })
})

describe('refusals before anything is written', () => {
  test('a credential (built from parts) in a document: 422 secret_in_export naming the file and line, and no branch', async () => {
    const m = await newProject()
    const key = ['ghp_', 'a1B2c3D4e5F6g7H8i9J0', 'kLmNoPqRsTuVwXyZ12'].join('')
    await edit(m.docs.design!, `# Design Document\n\nThe token is ${key}\n`)
    const err = await start(m).catch((e) => e)
    expect(err).toMatchObject({ code: 'secret_in_export', details: { path: `.nexgile/specs/${m.slug}/design.md`, line: 3 } })
    expect(JSON.stringify(err.details) + err.message).not.toContain(key)
    nothingWritten()
    expect(host.branches.size).toBe(1)
    const [row] = await w.t.admin`select status, error from spec_exports where project_id = ${m.projectId}`
    expect(row).toEqual({ status: 'failed', error: 'secret_in_export' })
  })

  test('roots that would write under .github/: 422 path_not_allowed and no blob, tree or branch', async () => {
    const m = await newProject({ steering: true })
    // written into the database past SPC-01's checks (the column's check allows them; the export does not)
    await w.t.admin`update spec_project_repositories set steering_root = '.github' where id = ${m.repositoryId}`
    expect(await start(m, { includeProjectDocuments: true }).catch((e) => e)).toMatchObject({ code: 'path_not_allowed', details: { path: '.github/tech.md', reason: 'is under .github/' } })
    await w.t.admin`update spec_project_repositories set specs_root = '.github/workflows', steering_root = '.nexgile/steering' where id = ${m.repositoryId}`
    expect(await start(m).catch((e) => e)).toMatchObject({ code: 'path_not_allowed', details: { path: `.github/workflows/${m.slug}/design.md` } })
    nothingWritten()
    expect(host.blobReads).toEqual([])
  })

  test('a file someone changed in the repository: 409 repository_changed with its path; overwriting exports anyway', async () => {
    const m = await newProject()
    const path = `.nexgile/specs/${m.slug}/requirements.md`
    host.push('main', { [path]: '# Requirements\n\nWritten on the desktop.\n' })
    const err = await start(m).catch((e) => e)
    expect(err).toMatchObject({ code: 'repository_changed', status: 409, details: { paths: [path], choices: ['import_first', 'overwrite'] } })
    nothingWritten()
    const { exportId } = await start(m, { overwriteRepositoryChanges: true })
    await runExport(env(), A, exportId)
    expect((await exportRow(exportId)).status).toBe('opened')
  })

  test('after a merge, the merged files are not "changed": the next export goes through', async () => {
    const m = await newProject()
    const first = await start(m)
    await runExport(env(), A, first.exportId)
    host.merge(1)
    await w.t.admin`update spec_exports set status = 'merged' where id = ${first.exportId}`
    await edit(m.docs.tasks!, TASKS.replace('- [ ] 2.', '- [x] 2.'))
    const second = await start(m)
    await runExport(env(), A, second.exportId)
    expect(await exportRow(second.exportId)).toMatchObject({ status: 'opened', prNumber: 2 })
  })

  test('a removed installation: 409 conflict installation_removed, and nothing is written', async () => {
    const m = await newProject()
    hostError = new GitHubInstallationUnavailableError('removed')
    expect(await start(m).catch((e) => e)).toMatchObject({ code: 'conflict', details: { reason: 'installation_removed' } })
    hostError = null
    host.failNext('getBranchHead', new GitHubInstallationUnavailableError('suspended'))
    expect(await start(m).catch((e) => e)).toMatchObject({ code: 'conflict', details: { reason: 'installation_suspended' } })
    nothingWritten()
  })

  test('two people press Export at the same moment: one 202, the other 409 export_running naming the first; one branch and one pull request', async () => {
    const m = await newProject()
    const [a, b] = await Promise.allSettled([start(m, {}, P.editor), start(m, {}, P.owner)])
    const ok = [a, b].filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ exportId: string }>[]
    const refused = [a, b].filter((r) => r.status === 'rejected') as PromiseRejectedResult[]
    expect([ok.length, refused.length]).toEqual([1, 1])
    const winner = a.status === 'fulfilled' ? P.editor : P.owner
    expect(refused[0]!.reason).toMatchObject({ code: 'export_running', details: { exportId: ok[0]!.value.exportId, startedBy: { userId: winner.userId } } })
    await runExport(env(), A, ok[0]!.value.exportId)
    expect([host.count('createBranch'), host.pulls.length]).toEqual([1, 1])
  })

  test('10 exports an hour per project: the 11th answers 429 with Retry-After; those that were refused at once do not count', async () => {
    const m = await newProject()
    const ten = async (step: string) => {
      for (let i = 0; i < 10; i++) {
        await w.t.admin`insert into spec_exports (id, org_id, project_id, repository_id, base_branch, status, step, error, finished_at, created_at)
          values (${Bun.randomUUIDv7()}, ${A}, ${m.projectId}, ${m.repositoryId}, 'main', 'failed', ${step}, 'conflict', now(), ${new Date(w.clock.now - 60_000)})`
      }
    }
    await ten('queued')
    await runExport(env(), A, (await start(m)).exportId)
    await ten('checked')
    const err = await start(m).catch((e) => e)
    expect(err).toMatchObject({ code: 'rate_limited', details: { limit: 'exports_per_hour' } })
    expect(Number(err.headers?.['Retry-After'])).toBeGreaterThan(3000)
  })

  test('an export left running for 16 minutes is abandoned by the next export, and by the hourly sweep', async () => {
    const m = await newProject()
    const stuck = await start(m)
    expect(await start(m).catch((e) => e)).toMatchObject({ code: 'export_running' })
    await w.t.admin`update spec_exports set updated_at = now() - interval '16 minutes' where id = ${stuck.exportId}`
    const next = await start(m)
    expect(await exportRow(stuck.exportId)).toMatchObject({ status: 'failed', error: 'abandoned' })
    expect(results).toContain('abandoned')

    // the sweep, for a project nobody exports again
    await w.t.admin`update spec_exports set updated_at = now() - interval '16 minutes' where id = ${next.exportId}`
    const registry = new JobRegistry()
    registerRepoSyncJobs(registry, { env, enabled: () => true })
    const ctx = { jobId: 'j', kind: SWEEP_JOB, orgId: null, attempt: 1, maxAttempts: 3, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue: null as never, now: () => new Date(w.clock.now) } as JobContext
    await registry.get(SWEEP_JOB)!.handler({}, ctx)
    expect(await exportRow(next.exportId)).toMatchObject({ status: 'failed', error: 'abandoned' })
    await start(m)
  })

  test('with the kill switch off, a queued export fails with feature_disabled before it calls GitHub', async () => {
    const m = await newProject()
    const { exportId } = await start(m)
    const registry = new JobRegistry()
    registerRepoSyncJobs(registry, { env, enabled: () => false })
    const ctx = { jobId: 'j', kind: EXPORT_JOB, orgId: A, attempt: 1, maxAttempts: 3, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue: null as never, now: () => new Date(w.clock.now) } as JobContext
    const calls = [...host.calls.values()].reduce((a, b) => a + b, 0)
    await registry.get(EXPORT_JOB)!.handler({ orgId: A, exportId }, ctx)
    expect(await exportRow(exportId)).toMatchObject({ status: 'failed', error: 'feature_disabled' })
    expect([...host.calls.values()].reduce((a, b) => a + b, 0)).toBe(calls)
  })
})

describe('downloads', () => {
  test("DSI-4: with the project documents, the agreed terms go to glossary.md, in the pull request and the download; an import leaves it alone; none with specs.terms off", async () => {
    const m = await newProject({ steering: true })
    const actor = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(
      A,
      async (tx) => {
        const add = (projectOf: string | null, term: string, state: 'agreed' | 'proposed', codeName: string | null = null) =>
          createTerm(tx, sctx, actor, projectOf, { term, meaning: `What ${term} means | here.`, allowed: [], avoid: [`not ${term}`], exceptions: [], codeName, language: 'en', state, ownerUserId: null })
        await add(m.projectId, 'customer', 'agreed', 'Customer')
        await add(m.projectId, 'shopper', 'proposed')
        await add(null, `account-${m.key.toLowerCase()}`, 'agreed')
      },
      { userId: P.owner.userId },
    )
    const flag = { on: true }
    const withTerms = (): ExportEnv => ({ ...env(), terms: { flagEnabled: () => flag.on } })
    const exported = async () => {
      const { exportId } = await startExport(withTerms(), { orgId: A, projectId: m.projectId, actor: { userId: P.editor.userId, source: 'person' }, body: { repositoryId: m.repositoryId, includeProjectDocuments: true, overwriteRepositoryChanges: true } })
      await runExport(withTerms(), A, exportId)
      const row = await exportRow(exportId)
      expect(row.status).toBe('opened')
      return row
    }
    const path = '.nexgile/steering/glossary.md'
    const row = await exported()
    const text = host.fileAt(row.branch!, path)!
    expect(text).toContain('inclusion: always')
    expect(text).toContain('| customer | What customer means \\| here. |  | not customer | `Customer` |')
    expect(text).toContain(`account-${m.key.toLowerCase()}`)
    expect(text).not.toContain('shopper')
    expect(isExportedGlossary(text)).toBe(true)
    expect((row.files as unknown as Array<{ path: string; documentId: string | null }>).find((f) => f.path === path)).toMatchObject({ documentId: null, specId: null })
    // the download of the project holds the same file; a spec's alone does not
    const archive = (of: { projectId: string } | { specId: string }) => buildArchive({ db: w.t.db, events: { audit: w.deps.auditSink }, terms: { flagEnabled: () => flag.on } }, A, { userId: P.owner.userId, source: 'person' }, of)
    expect(new TextDecoder().decode(unzipSync((await archive({ projectId: m.projectId })).bytes)[path])).toBe(text)
    expect(Object.keys(unzipSync((await archive({ specId: m.specId })).bytes))).not.toContain(path)
    // switched off: neither
    flag.on = false
    expect(Object.keys(unzipSync((await archive({ projectId: m.projectId })).bytes))).not.toContain(path)
    // the organisation's word would be in every later project of this file
    await w.t.admin`delete from spec_terms where org_id = ${A} and project_id is null`
  })

  test("a spec's archive holds exactly what the export committed: same paths, same bytes", async () => {
    const m = await newProject()
    const { exportId } = await start(m)
    await runExport(env(), A, exportId)
    const branch = (await exportRow(exportId)).branch!
    const archive = await buildArchive({ db: w.t.db, events: { audit: w.deps.auditSink } }, A, { userId: P.commenter.userId, source: 'person' }, { specId: m.specId })
    expect(archive.fileName).toBe(`${m.slug}.zip`)
    const entries = unzipSync(archive.bytes)
    expect(Object.keys(entries).sort()).toEqual(host.pathsAt(branch).filter((p) => p !== 'README.md'))
    for (const [path, bytes] of Object.entries(entries)) expect(new TextDecoder().decode(bytes)).toBe(host.fileAt(branch, path)!)
    const [audit] = await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.repo.downloaded' and actor_id = ${P.commenter.userId}`
    expect((audit as { details: unknown }).details).toEqual({ what: 'spec', files: 4, bytes: archive.bytes.byteLength })
  })
})

describe('the routes', () => {
  /** An app whose GitHub App counts as configured (no call reaches GitHub in these tests). */
  const appWith = (deps: Record<string, unknown> = {}) => w.app({ deps: { git: { ...w.deps.git, app: { slug: 'nexgile-test' } as never }, ...deps } })
  const exportsPath = (m: Made) => `/api/v1/orgs/${A}/spec-projects/${m.projectId}/exports`

  test('a Commenter gets 403, another organisation 404, a signed-out caller 401; nothing is started', async () => {
    const m = await newProject()
    const app = appWith()
    expect((await app.call(P.commenter, 'POST', exportsPath(m), { repositoryId: m.repositoryId })).status).toBe(403)
    expect((await app.call(P.outsider, 'POST', exportsPath(m), { repositoryId: m.repositoryId })).status).toBe(404)
    expect((await app.call(null, 'POST', exportsPath(m), { repositoryId: m.repositoryId })).status).toBe(401)
    expect(await w.t.admin`select 1 from spec_exports where project_id = ${m.projectId}`).toHaveLength(0)
  })

  test('a running export: 409 export_running with its id and who started it; the export reads back for a viewer of the project', async () => {
    const m = await newProject()
    const { exportId } = await start(m, {}, P.owner)
    const res = await appWith().call(P.editor, 'POST', exportsPath(m), { repositoryId: m.repositoryId })
    expect([res.status, res.body.error.code, res.body.error.details.exportId, res.body.error.details.startedBy.userId]).toEqual([409, 'export_running', exportId, P.owner.userId])
    const got = await w.call(P.commenter, 'GET', `/api/v1/orgs/${A}/spec-exports/${exportId}`)
    expect(got.status).toBe(200)
    expect(got.body).toMatchObject({ id: exportId, status: 'running', step: 'queued', repository: `acme-${n}/specs`, baseBranch: 'main', pullRequest: null })
    expect((await w.call(P.outsider, 'GET', `/api/v1/orgs/${A}/spec-exports/${exportId}`)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `/api/v1/orgs/${c.orgB.id}/spec-exports/${exportId}`)).status).toBe(404)
  })

  test("a repository of another project, or a spec that is not the project's: 404", async () => {
    const m = await newProject()
    const other = await newProject()
    const app = appWith()
    expect((await app.call(P.owner, 'POST', exportsPath(m), { repositoryId: other.repositoryId })).status).toBe(404)
    const res = await app.call(P.owner, 'POST', exportsPath(m), { repositoryId: m.repositoryId, specIds: [other.specId] })
    expect([res.status, res.body.error.details.missing]).toEqual([404, [other.specId]])
  })

  test('a file says what it is about, also where the app could make no folder name of a title', async () => {
    const m = await newProject({ steering: true })
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const spec = (title: string) => w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, actor, m.projectId, { name: title, type: 'feature', flow: 'requirements-first', markdown: { requirements: REQUIREMENTS, design: DESIGN, tasks: TASKS } }), { userId: P.owner.userId })
    const [login, cart, second] = [await spec('登录 v2'), await spec('عربة/التسوق'), await spec('登录')]
    expect([login.spec.slug, cart.spec.slug, second.spec.slug]).toEqual(['v2', 'spec', 'spec-2'])
    const skill = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'skill', name: 'our-words', title: 'Our words' }), { userId: P.owner.userId })
    const [tech] = (await w.t.admin`select id from spec_documents where project_id = ${m.projectId} and kind = 'steering' and name = 'tech'`) as Array<{ id: string }>
    const nameOf = async (path: string) => {
      const res = await appWith({}).fetch(`http://localhost:8080/api/v1/orgs/${A}${path}`, { headers: { cookie: P.commenter.cookie } })
      expect([path, res.status]).toEqual([path, 200])
      await res.arrayBuffer()
      return decodeURIComponent(/filename\*=UTF-8''(.+)$/.exec(res.headers.get('content-disposition')!)![1]!)
    }
    const markdown = (id: string) => nameOf(`/documents/${id}/markdown?download=1`)
    const design = (made: typeof cart) => made.documents.find((d) => d.kind === 'design')!.id
    expect([await markdown(design(login)), await markdown(design(cart)), await markdown(design(second))]).toEqual(['登录-v2-design.md', 'عربة-التسوق-design.md', '登录-design.md'])
    expect([await nameOf(`/specs/${m.specId}/archive.zip`), await nameOf(`/specs/${cart.spec.id}/archive.zip`)]).toEqual(['login.zip', 'عربة-التسوق.zip'])
    // a document of the project has a name of its own, and a skill's file is always called so
    expect([await markdown(tech!.id), await markdown(skill.id)]).toEqual(['tech.md', 'SKILL.md'])
  })

  test('with specs.repo_sync off: export 403 feature_disabled; downloads still work, ?download=1 names the file', async () => {
    const m = await newProject()
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.repo_sync', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = appWith({ flags })
    const res = await off.call(P.editor, 'POST', exportsPath(m), { repositoryId: m.repositoryId })
    expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    const md = await off.call(P.commenter, 'GET', `/api/v1/orgs/${A}/documents/${m.docs.requirements}/markdown?download=1`)
    expect([md.status, md.headers.get('content-disposition'), md.text]).toEqual([200, `attachment; filename="login-requirements.md"; filename*=UTF-8''login-requirements.md`, await markdownOf(m.docs.requirements!)])
    expect((await off.call(P.commenter, 'GET', `/api/v1/orgs/${A}/documents/${m.docs.requirements}/markdown`)).headers.get('content-disposition')).toBeNull()
    const zip = await off.fetch(`http://localhost:8080/api/v1/orgs/${A}/spec-projects/${m.projectId}/archive.zip`, { headers: { cookie: P.commenter.cookie } })
    expect([zip.status, zip.headers.get('content-type'), zip.headers.get('content-disposition')]).toEqual([200, 'application/zip', `attachment; filename="${m.key.toLowerCase()}.zip"; filename*=UTF-8''${m.key.toLowerCase()}.zip`])
    // the spec's files, and the project's built-in skills (SSK-2's writing rules, SSK-3's catalogue) as every skill
    expect(Object.keys(unzipSync(new Uint8Array(await zip.arrayBuffer()))).sort()).toEqual([
      ...BUILTIN_SKILLS.map((s) => `.nexgile/skills/${s.name}/SKILL.md`).sort(),
      ...['design.md', 'requirements.md', 'tasks.md', 'workflow.json'].map((f) => `.nexgile/specs/${m.slug}/${f}`),
    ])
    expect((await off.call(P.outsider, 'GET', `/api/v1/orgs/${A}/specs/${m.specId}/archive.zip`)).status).toBe(404)
    flags.stop?.()
  })
})
