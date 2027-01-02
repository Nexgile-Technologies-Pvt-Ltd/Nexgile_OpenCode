/**
 * SPC-13 M2 on PostgreSQL: imports from the in-memory Git host (step 12), with SPC-02's co-editing service and
 * SPC-10's work item sync running, and the webhook follow-up of a merged export.
 *
 * - After an export's pull request is merged (its `closed` delivery sets the sync states), the Conductor ticks task 2.1
 *   on `main`: the import gives `tasks_status_only`, the item of 2.1 becomes Done, and a colleague's concurrent edit of
 *   task 3's title stays.
 * - Both sides changed the same requirement: `conflict`; apply without a resolution is 422; "Take theirs" gives the
 *   repository's text in that region and keeps the rest merged.
 * - An export refused with `repository_changed` goes through after an import ("Keep ours").
 * - A folder `Bad_Name`, a 600 KB file and a symlink are refused (the 600 KB blob is never read) and the rest is
 *   imported: a new spec with the approvals of its `workflow.json` (source `import`); more than 5,000 files is 422.
 * - A steering file with extra front matter keys round-trips through import and export byte for byte; once imported
 *   its name is locked (`name_locked`, the exported-document check main.ts registers).
 * - SPC-09: a system design document is exported to its own path only; another project imports it as a system design
 *   document (no steering document), and after its front matter loses `kind` the import keeps it one (`kind_from_export`).
 * - LNG-3: a German spec, its requirements with their front matter (`language: de`), comes back from the repository byte
 *   for byte, also into another project whose documents are in English, and an edit made there comes back into it.
 * - A merged pull request of a branch this service did not create changes no sync state.
 * - An apply that stops at a file keeps the files before it, and applying again continues; an applied or discarded
 *   import is 409; an export running is 409 `export_running`; 10 previews an hour.
 * - The routes: a Commenter 403, another organisation 404, the kill switch 403 on preview and apply.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb } from '@nexgile/db'
import { DESIGN_REGISTRY_LIMITS, REPO_SYNC_LIMITS } from '@nexgile/platform-client'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import { DEFAULT_REQUIREMENTS_STANDARD } from '@nexgile/spec-model/requirement-ids'
import { readSkillFrontMatter } from '@nexgile/spec-model/skills'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import type { ApiError } from '../../../http/errors.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { approvalsEnv } from '../../approvals.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createCategory } from '../../design-docs/categories.ts'
import { startDesignDocs } from '../../design-docs/index.ts'
import { registryBlocksOfMarkdown } from '../../design-docs/registry.ts'
import { createProjectDoc, deleteProjectDoc, updateProjectDoc } from '../../project-docs.ts'
import { createRequest, requestWrites } from '../../project-requests/service.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { putWritingStandard } from '../../templates.ts'
import { generateWorkItems } from '../../work-items/generate.ts'
import { reconcileSpec, startWorkItems, workItemsEnv } from '../../work-items/sync.ts'
import { runExport, startExport, type ExportEnv } from '../export.ts'
import { gitBlobSha } from '../git-host.ts'
import { applyImport, discardImport, previewImport, type ImportEnv } from '../import.ts'
import { registerDocumentExportedCheck, trySyncLock } from '../store.ts'
import { followPullRequest } from '../webhook.ts'
import { InMemoryGitHostClient } from './memory-host.ts'

setDefaultTimeout(60_000)

/** The files of the built-in skills every project has (SSK-2's writing rules, SSK-3's catalogue), exported as any skill; these tests are about others. */
const RULES_FILES = new Set(BUILTIN_SKILLS.map((r) => `.nexgile/skills/${r.name}/SKILL.md`))
const notRules = (path: string) => !RULES_FILES.has(path)

let w: OrgsWorld
let c: TwoOrgContext
let collab: CollabService
let stopWorkItems: () => void
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const results: string[] = []
let host: InMemoryGitHostClient

const exportEnv = (): ExportEnv => ({
  db: w.t.db,
  events: { audit: w.deps.auditSink },
  maxDocumentBytes: 524_288,
  host: () => host,
  publicUrl: 'https://app.nexgile.test',
  now: () => w.clock.now,
  logger: log.logger,
  sleep: async () => {},
})

const importEnv = (): ImportEnv => ({
  db: w.t.db,
  specs: sctx,
  approvals: { ...approvalsEnv(w.deps), now: () => w.clock.now },
  host: () => host,
  maxDocumentBytes: 524_288,
  now: () => w.clock.now,
  logger: log.logger,
  imports: { inc: (labels) => void results.push(String(labels?.result)) },
})

const REQUIREMENTS = `# Requirements Document

## Introduction

Members sign in.

## Requirements

### Requirement 1: Sign in

**User Story:** As a member, I want to sign in, so that I can work.

#### Acceptance Criteria

1. WHEN a member signs in THEN the system SHALL open the projects page

### Requirement 2: Sign out

**User Story:** As a member, I want to sign out, so that nobody else uses my session.

#### Acceptance Criteria

1. WHEN a member signs out THEN the system SHALL open the sign-in page
`
const DESIGN = '# Design Document\n\n## Overview\n\nA sign-in page.\n'
const TASKS = `# Implementation Plan

- [x] 1. Set up the project
  - _Requirements: 1.1_

- [ ] 2. Build the sign-in page
  - [ ] 2.1 Add the form
    - _Requirements: 1.1_
  - [ ] 2.2 Add the error message
    - _Requirements: 1.1_

- [ ] 3. Add the projects page
  - _Requirements: 1.1_
`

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

/** A project with one feature spec and a connected repository (rows as PLT-05's sync writes them). */
async function newProject(): Promise<Made> {
  const i = ++n
  const now = new Date(w.clock.now)
  const installationId = Bun.randomUUIDv7()
  const gitRepositoryId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installationId}, ${A}, 'github', ${String(820_000 + i)}, ${`imp-${i}`}, 'organization', 'selected', ${{ contents: 'write', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${gitRepositoryId}, ${A}, ${installationId}, 'github', ${String(920_000 + i)}, ${`imp-${i}/specs`}, 'main', true, ${`https://github.test/imp-${i}/specs`}, ${`https://github.test/imp-${i}/specs.git`}, ${now}, ${now})`
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const key = `IM${i}`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `Import ${i}`, key, description: 'SPC-13', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
      const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: 'Login', type: 'feature', flow: 'requirements-first', markdown: { requirements: REQUIREMENTS, design: DESIGN, tasks: TASKS } })
      const connection = await connectRepository(tx, sctx, actor, project.id, { gitRepositoryId })
      return { projectId: project.id, key, specId: spec.id, slug: spec.slug, docs: Object.fromEntries(documents.map((d) => [d.kind, d.id])), repositoryId: connection.id, gitRepositoryId }
    },
    { userId: P.owner.userId },
  )
}

/** An import, as the project's owner (`repo.import` is for Admins and the Owner). */
const preview = (m: Made, body: Record<string, unknown> = {}, who: Person = P.owner) =>
  previewImport(importEnv(), { orgId: A, projectId: m.projectId, actor: { userId: who.userId, source: 'person' }, body: { repositoryId: m.repositoryId, ...body } as never })
const apply = (importId: string, resolutions?: Record<string, unknown>) => applyImport(importEnv(), { orgId: A, importId, actor: { userId: P.owner.userId, source: 'person' }, ...(resolutions ? { resolutions: resolutions as never } : {}) })

async function markdownOf(documentId: string): Promise<string> {
  const [row] = await w.t.admin`select markdown from spec_documents where id = ${documentId}`
  return (row as { markdown: string }).markdown
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, what: string, ms = 8000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await read()
    if (ok(v)) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(25)
  }
}

/** Changes a document's text as a person's edit would (SPC-02's server change), and waits for its Markdown. */
async function edit(documentId: string, change: (md: string) => string): Promise<string> {
  let text = ''
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => {
    text = change(adapter.toMarkdown(doc, kind))
    return adapter.applyMarkdown(doc, text, kind, 'api')
  })
  await until(() => markdownOf(documentId), (md) => md === text, 'the edit to be materialized')
  return text
}

/** Exports the project, merges the pull request on the host and delivers GitHub's `closed` event; the merge commit. */
async function exportAndMerge(m: Made, body: Record<string, unknown> = {}): Promise<{ branch: string; mergeSha: string }> {
  const { exportId } = await startExport(exportEnv(), { orgId: A, projectId: m.projectId, actor: { userId: P.editor.userId, source: 'person' }, body: { repositoryId: m.repositoryId, ...body } as never })
  await runExport(exportEnv(), A, exportId)
  const [row] = await w.t.admin`select branch, pr_number as "prNumber", status from spec_exports where id = ${exportId}`
  const { branch, prNumber } = row as { branch: string; prNumber: number }
  const mergeSha = host.merge(prNumber)
  const changed = await followPullRequest(
    { db: w.t.db, logger: log.logger },
    { provider: 'github', orgId: A, repositoryId: m.gitRepositoryId, event: 'pull_request', action: 'closed', deliveryId: Bun.randomUUIDv7(), payload: { number: prNumber, pull_request: { number: prNumber, merged: true, merge_commit_sha: mergeSha, head: { ref: branch } } } },
  )
  expect(changed).toBe(1)
  return { branch, mergeSha }
}

const syncStateOf = async (documentId: string) =>
  (await w.t.admin`select path, base_markdown as "baseMarkdown", base_blob_sha as "baseBlobSha", base_commit_sha as "baseCommitSha" from spec_sync_states where document_id = ${documentId}`)[0] as
    | { path: string; baseMarkdown: string; baseBlobSha: string; baseCommitSha: string }
    | undefined

const statusOf = (files: Array<{ path: string; status: string; reason: string | null }>) => Object.fromEntries(files.map((f) => [f.path.replace(/^\.nexgile\//, ''), f.reason ? `${f.status}:${f.reason}` : f.status]))

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rsi')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.commenter = c.members.A.viewer
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  stopWorkItems = startWorkItems(workItemsEnv(w.deps))
}, 120_000)

afterAll(async () => {
  stopWorkItems?.()
  await collab?.close()
  // no file text is ever in a log line of an import
  expect(log.lines.join('\n')).not.toContain('Members sign in')
  await w?.close()
}, 60_000)

beforeEach(() => {
  host = new InMemoryGitHostClient('main', { 'README.md': '# Specs\n' })
  results.length = 0
  // each test starts with the hourly limits unused
  w.clock.now += 3_700_000
})

describe('after a merged export', () => {
  test('a phase that was reopened here is not approved again by the workflow.json of that export; a later approval there is', async () => {
    const m = await newProject()
    const phase = async (action: 'approve' | 'reopen', body: Record<string, unknown>) => expect((await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/specs/${m.specId}/phases/requirements/${action}`, body)).status).toBe(200)
    const [doc] = await w.t.admin`select revision::int as revision from spec_documents where id = ${m.docs.requirements!}`
    await phase('approve', { revision: (doc as { revision: number }).revision })
    await exportAndMerge(m)
    w.clock.now += 60_000
    await phase('reopen', { reason: 'It has to change' })
    const dir = `.nexgile/specs/${m.slug}`
    host.push('main', { [`${dir}/requirements.md`]: REQUIREMENTS.replace('Members sign in.', 'Members and guests sign in.') })
    const approvals = async () => (await w.t.admin`select workflow -> 'approvals' as approvals from specs where id = ${m.specId}`)[0] as { approvals: Record<string, unknown> }

    const echo = await preview(m)
    expect([statusOf(echo.files)[`specs/${m.slug}/requirements.md`], statusOf(echo.files)[`specs/${m.slug}/workflow.json`]]).toEqual(['fast_forward', 'unchanged'])
    await apply(echo.id)
    expect(await markdownOf(m.docs.requirements!)).toContain('Members and guests sign in.')
    expect((await approvals()).approvals).toEqual({})

    // somebody approves it in the repository after that
    const file = JSON.parse(host.fileAt('main', `${dir}/workflow.json`)!) as { approvals: Record<string, { approvedAt: string }> }
    file.approvals.requirements = { approvedAt: new Date(w.clock.now + 60_000).toISOString() }
    host.push('main', { [`${dir}/workflow.json`]: `${JSON.stringify(file, null, 2)}\n` })
    const later = await preview(m)
    expect(later.files.find((f) => f.path.endsWith('workflow.json'))).toMatchObject({ status: 'fast_forward', approvals: ['requirements'] })
    await apply(later.id)
    expect(Object.keys((await approvals()).approvals)).toEqual(['requirements'])
  })

  test("the Conductor's tick on main is tasks_status_only: the item of 2.1 becomes Done and a colleague's title edit stays", async () => {
    const m = await newProject()
    const generated = await generateWorkItems(workItemsEnv(w.deps), A, m.specId, { userId: P.editor.userId, source: 'person' })
    expect(generated.created).toEqual([1, 2, 3, 4, 5].map((i) => `${m.key}-${i}`))
    const withItems = await until(() => markdownOf(m.docs.tasks!), (md) => md.includes(`_Item: ${m.key}-5_`), 'the _Item: lines')
    const { mergeSha } = await exportAndMerge(m)
    const path = `.nexgile/specs/${m.slug}/tasks.md`
    expect(host.fileAt('main', path)).toBe(withItems)
    // the merged export is the sync base of each file, at the merge commit
    expect(await syncStateOf(m.docs.tasks!)).toEqual({ path, baseMarkdown: withItems, baseBlobSha: gitBlobSha(new TextEncoder().encode(withItems)), baseCommitSha: mergeSha })
    expect((await w.t.admin`select status from spec_exports where project_id = ${m.projectId}`).map((r: { status: string }) => r.status)).toEqual(['merged'])

    // on main, the Conductor ticks 2.1 and records its branch; here, a colleague renames task 3 meanwhile
    const ticked = withItems.replace(/- \[ \] 2\.1 Add the form\n((?: {4}- _[^\n]*\n)*)/, (_all, meta: string) => `- [x] 2.1 Add the form\n${meta}    - _Branch: nexgile/task-2-1_\n`)
    expect(ticked).not.toBe(withItems)
    host.push('main', { [path]: ticked }, 'Conductor: task 2.1 done')
    const renamed = await edit(m.docs.tasks!, (md) => md.replace('3. Add the projects page', '3. Add the projects page with search'))

    const imp = await preview(m)
    expect(statusOf(imp.files)).toEqual({
      [`specs/${m.slug}/design.md`]: 'unchanged',
      [`specs/${m.slug}/requirements.md`]: 'unchanged',
      [`specs/${m.slug}/tasks.md`]: 'tasks_status_only',
      [`specs/${m.slug}/workflow.json`]: 'unchanged',
    })
    const done = await apply(imp.id)
    expect(done.status).toBe('applied')
    const md = await markdownOf(m.docs.tasks!)
    expect(md).toContain('3. Add the projects page with search')
    expect(md).toContain('- [x] 2.1 Add the form')
    expect(md).toContain('_Branch: nexgile/task-2-1_')
    expect(md.replace('- [x] 2.1', '- [ ] 2.1').replace('    - _Branch: nexgile/task-2-1_\n', '')).toBe(renamed)
    const item = await until(
      async () => (await w.t.admin`select status, title from work_items where project_id = ${m.projectId} and number = 3`)[0] as { status: string; title: string },
      (r) => r.status === 'done',
      `${m.key}-3 to be Done`,
    )
    expect(item.title).toBe('Add the form')
    expect(await syncStateOf(m.docs.tasks!)).toMatchObject({ baseMarkdown: ticked })
    // the import versions bracket the change, by the importing person
    const versions = await w.t.admin`select created_by as "createdBy" from spec_document_versions where document_id = ${m.docs.tasks!} and kind = 'import'`
    expect(versions.map((v: { createdBy: string }) => v.createdBy)).toEqual([P.owner.userId, P.owner.userId])
    // `files` counts every file the apply went through (the unchanged ones get their sync state too)
    const [audit] = await w.t.admin`select actor_id as "actorId", details from audit_events where org_id = ${A} and action = 'specs.repo.imported' and target_id = ${imp.id}`
    expect(audit).toMatchObject({ actorId: P.owner.userId, details: { repository_id: m.repositoryId, files: 4, specs_created: 0, approvals: 0 } })
    expect(results).toEqual(['previewed', 'applied'])
    // the stored plan of an applied import keeps no text
    const [plan] = await w.t.admin`select plan::text as plan from spec_imports where id = ${imp.id}`
    expect((plan as { plan: string }).plan).not.toContain('Add the form')
    // nothing left to import
    expect(Object.values(statusOf((await preview(m)).files))).toEqual(['unchanged', 'unchanged', 'unchanged', 'unchanged'])
  })

  test("a task's `_Request:` line (SGN-5) goes out byte for byte and stays through an import, also when a second request was sent meanwhile", async () => {
    const m = await newProject()
    const actor = { userId: P.owner.userId, source: 'person' as const }
    await generateWorkItems(workItemsEnv(w.deps), A, m.specId, actor)
    const other = await w.t.db.withOrg(A, (tx) => createProject(tx, sctx, actor, { name: `Answers ${m.key}`, key: `A${m.key.slice(1)}`, description: '', visibility: 'organisation' }), { userId: P.owner.userId })
    const ask = async (title: string) => {
      const body = { toProjectId: other.id, title, need: 'Sign-in for customers.', neededBy: new Date(w.clock.now + 9 * 86_400_000).toISOString().slice(0, 10), item: `${m.key}-3` }
      await w.t.db.withOrg(A, (tx) => createRequest(tx, requestWrites(w.deps), actor, m.projectId, body), { userId: P.owner.userId })
      await reconcileSpec(workItemsEnv(w.deps), A, m.specId)
    }
    await ask('One')
    const lines = [`    - _Item: ${m.key}-3_`, `    - _Request: ${m.key}-R1_`].join('\n')
    const sentOut = await until(() => markdownOf(m.docs.tasks!), (md) => md.includes(lines), 'the _Request: line')
    await exportAndMerge(m)
    const path = `.nexgile/specs/${m.slug}/tasks.md`
    expect(host.fileAt('main', path)).toBe(sentOut)
    // main ticks the task while a second request is sent here
    host.push('main', { [path]: sentOut.replace('- [ ] 2.1 Add the form', '- [x] 2.1 Add the form') }, 'Conductor: task 2.1 done')
    await ask('Two')
    await until(() => markdownOf(m.docs.tasks!), (md) => md.includes(`_Request: ${m.key}-R1, ${m.key}-R2_`), 'the second key')
    const imp = await preview(m)
    expect(statusOf(imp.files)[`specs/${m.slug}/tasks.md`]).toBe('tasks_status_only')
    expect((await apply(imp.id)).status).toBe('applied')
    await reconcileSpec(workItemsEnv(w.deps), A, m.specId)
    const md = await markdownOf(m.docs.tasks!)
    expect(md).toContain('- [x] 2.1 Add the form')
    expect(md.match(/_Request: .*_/g)).toEqual([`_Request: ${m.key}-R1, ${m.key}-R2_`])
  })

  test('both sides changed one requirement: conflict; apply without a resolution is 422; "Take theirs" gives their region and keeps the rest merged', async () => {
    const m = await newProject()
    await exportAndMerge(m)
    const path = `.nexgile/specs/${m.slug}/requirements.md`
    const theirs = REQUIREMENTS.replace('open the projects page', 'open the dashboard').replace('open the sign-in page', 'open the goodbye page')
    host.push('main', { [path]: theirs })
    const mine = await edit(m.docs.requirements!, (md) => md.replace('open the projects page', 'open the last project they used').replace('Members sign in.', 'Members of an organisation sign in.'))

    const imp = await preview(m)
    const file = imp.files.find((f) => f.path === path)!
    expect(file.status).toBe('conflict')
    expect(file.chunks.filter((ch) => ch.kind === 'conflict')).toEqual([
      {
        kind: 'conflict',
        mine: '1. WHEN a member signs in THEN the system SHALL open the last project they used\n',
        theirs: '1. WHEN a member signs in THEN the system SHALL open the dashboard\n',
        base: '1. WHEN a member signs in THEN the system SHALL open the projects page\n',
      },
    ])
    const refused = await apply(imp.id).catch((e) => e)
    expect(refused).toMatchObject({ code: 'unresolved_conflicts', status: 422, details: { paths: [path], reason: 'missing' } })
    expect(await markdownOf(m.docs.requirements!)).toBe(mine)

    await apply(imp.id, { [path]: { take: 'theirs' } })
    // their region exactly, their other change, and our change outside the conflict
    expect(await markdownOf(m.docs.requirements!)).toBe(theirs.replace('Members sign in.', 'Members of an organisation sign in.'))
    expect(await syncStateOf(m.docs.requirements!)).toMatchObject({ baseMarkdown: theirs })
    // applying again: 409
    expect(await apply(imp.id).catch((e) => e)).toMatchObject({ code: 'conflict', status: 409, details: { reason: 'import_applied' } })
  })
})

describe('import before export', () => {
  test('an export refused with repository_changed goes through after an import that keeps ours', async () => {
    const m = await newProject()
    const path = `.nexgile/specs/${m.slug}/requirements.md`
    host.push('main', { [path]: '# Requirements Document\n\nWritten on the desktop.\n' })
    const start = () => startExport(exportEnv(), { orgId: A, projectId: m.projectId, actor: { userId: P.editor.userId, source: 'person' }, body: { repositoryId: m.repositoryId } as never })
    expect(await start().catch((e) => e)).toMatchObject({ code: 'repository_changed', status: 409, details: { paths: [path] } })

    const imp = await preview(m)
    // no sync base yet: the two texts are one conflicting region
    expect(imp.files.map((f) => [f.path, f.status])).toEqual([[path, 'conflict']])
    await apply(imp.id, { [path]: { take: 'mine' } })
    expect(await markdownOf(m.docs.requirements!)).toBe(REQUIREMENTS)
    expect(await syncStateOf(m.docs.requirements!)).toMatchObject({ baseMarkdown: '# Requirements Document\n\nWritten on the desktop.\n' })

    const { exportId } = await start()
    await runExport(exportEnv(), A, exportId)
    const [row] = await w.t.admin`select status, branch from spec_exports where id = ${exportId}`
    expect((row as { status: string }).status).toBe('opened')
    expect(host.fileAt((row as { branch: string }).branch, path)).toBe(REQUIREMENTS)
  })
})

describe('what an import refuses', () => {
  test('a folder Bad_Name, a 600 KB file and a symlink are refused (the big blob is never read); a new spec is made with its approvals', async () => {
    const m = await newProject()
    const big = 'x'.repeat(600 * 1024)
    const workflow = JSON.stringify({ version: 1, flow: 'requirements-first', approvals: { requirements: { approvedAt: '2026-11-30T10:00:00.000Z' } }, createdAt: '2026-11-30T09:00:00.000Z', updatedAt: '2026-11-30T10:00:00.000Z' }, null, 2) + '\n'
    host.push('main', {
      '.nexgile/specs/Bad_Name/requirements.md': '# Requirements Document\n',
      '.nexgile/specs/billing/requirements.md': REQUIREMENTS.replace('Members sign in.', 'Members pay.'),
      '.nexgile/specs/billing/design.md': big,
      '.nexgile/specs/billing/workflow.json': workflow,
      '.nexgile/specs/linked/requirements.md': { mode: '120000', type: 'blob', content: '../billing/requirements.md' },
    })
    const imp = await preview(m)
    expect(statusOf(imp.files)).toEqual({
      'specs/Bad_Name': 'refused:invalid_name',
      'specs/billing/design.md': 'refused:too_large',
      'specs/billing/requirements.md': 'new',
      'specs/billing/workflow.json': 'new',
      'specs/linked/requirements.md': 'refused:not_a_file',
    })
    const bigSha = gitBlobSha(new TextEncoder().encode(big))
    expect(host.blobReads).not.toContain(bigSha)
    expect(imp.files.find((f) => f.path.endsWith('workflow.json'))!.approvals).toEqual(['requirements'])

    const done = await apply(imp.id)
    expect(done.applied.sort()).toEqual(['.nexgile/specs/billing/requirements.md', '.nexgile/specs/billing/workflow.json'])
    expect(host.blobReads).not.toContain(bigSha)
    const [spec] = await w.t.admin`select id, type, workflow from specs where project_id = ${m.projectId} and slug = 'billing' and deleted_at is null`
    const s = spec as { id: string; type: string; workflow: { approvals: Record<string, unknown> } }
    expect([s.type, Object.keys(s.workflow.approvals)]).toEqual(['feature', ['requirements']])
    const [doc] = await w.t.admin`select id, markdown, lock from spec_documents where spec_id = ${s.id} and kind = 'requirements'`
    expect(doc).toMatchObject({ markdown: REQUIREMENTS.replace('Members sign in.', 'Members pay.'), lock: 'approved' })
    const approvals = await w.t.admin`select user_id as "userId", source from spec_phase_approvals where spec_id = ${s.id}`
    expect(approvals).toEqual([{ userId: P.owner.userId, source: 'import' }])
    const [audit] = await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.repo.imported' and target_id = ${imp.id}`
    expect((audit as { details: unknown }).details).toEqual({ repository_id: m.repositoryId, files: 2, specs_created: 1, approvals: 1 })
  })

  test('an approval in workflow.json does not go past the approval settings here: other people, several approvals and named steps are waited for', async () => {
    const workflow = JSON.stringify({ version: 1, flow: 'requirements-first', approvals: { requirements: { approvedAt: '2026-11-30T10:00:00.000Z' }, design: { approvedAt: '2026-11-30T10:00:00.000Z' } }, createdAt: '2026-11-30T09:00:00.000Z', updatedAt: '2026-11-30T10:00:00.000Z' }, null, 2) + '\n'
    const m = await newProject()
    const path = `.nexgile/specs/${m.slug}/workflow.json`
    const step = (approver: string, id: string, order: number) => ({ id, name: id, order, required: 1, approvers: [approver], approverRoles: [] })
    const rule = (over: Record<string, unknown>) => ({ required: 1, approvers: [], approverRoles: ['owner', 'admin'], ...over })
    const owner = P.owner.userId
    const editor = P.editor.userId
    const [stored] = (await w.t.admin`select approval_policy as policy, approval_steps as steps from specs where id = ${m.specId}`) as Array<{ policy: Record<string, unknown>; steps: Record<string, unknown> }>
    const policies: Array<[what: string, phase: Record<string, unknown>]> = [
      ['two approvals', rule({ required: 2 })],
      ['somebody else', rule({ approverRoles: [], approvers: [editor] })],
      ['two steps, the first of which the importing person could take', { required: 2, approverRoles: [], approvers: [owner, editor], steps: [step(owner, 'product', 1), step(editor, 'customer', 2)] }],
    ]
    host.push('main', { [path]: workflow })
    const approvals = () => w.t.admin`select phase, source, step_id as step from spec_phase_approvals where spec_id = ${m.specId} order by phase desc`
    for (const [what, requirements] of policies) {
      await w.t.admin`update specs set approval_steps = ${{ ...stored!.steps, phases: { requirements } }}::jsonb where id = ${m.specId}`
      const imp = await preview(m)
      const file = imp.files.find((f) => f.path === path)!
      expect([what, file.status, file.approvals, file.approvalsHeld]).toEqual([what, 'unchanged', [], ['requirements', 'design']])
      await apply(imp.id)
      expect([what, await approvals()]).toEqual([what, []])
    }
    // the importing person alone may approve the requirements, in a step of its own; the design waits for the editor
    const phases = { requirements: { required: 1, approverRoles: [], approvers: [owner], steps: [step(owner, 'product', 1)] }, design: rule({ approverRoles: [], approvers: [editor] }) }
    await w.t.admin`update specs set approval_steps = ${{ ...stored!.steps, phases }}::jsonb where id = ${m.specId}`
    const imp = await preview(m)
    const file = imp.files.find((f) => f.path === path)!
    expect([file.status, file.approvals, file.approvalsHeld]).toEqual(['fast_forward', ['requirements'], ['design']])
    await apply(imp.id)
    expect(await approvals()).toEqual([{ phase: 'requirements', source: 'import', step: 'product' }])
  })

  test('more than 5,000 files: 422 import_too_large, and nothing is stored or read', async () => {
    const m = await newProject()
    host.push('main', Object.fromEntries(Array.from({ length: REPO_SYNC_LIMITS.filesPerTransfer + 1 }, (_, i) => [`.nexgile/steering/doc-${i}.md`, `# Doc ${i}\n`])))
    expect(await preview(m).catch((e) => e)).toMatchObject({ code: 'import_too_large', status: 422, details: { limit: 'files_per_import', max: REPO_SYNC_LIMITS.filesPerTransfer } })
    expect(host.blobReads).toHaveLength(0)
    expect(await w.t.admin`select 1 from spec_imports where project_id = ${m.projectId}`).toHaveLength(0)
  })

  test('a ref that is neither a branch nor a commit: 404 ref_not_found; a commit sha reads that commit', async () => {
    const m = await newProject()
    const refused = async (ref: string) => ((await preview(m, { ref }).catch((e) => e)) as { details: unknown }).details
    expect(await preview(m, { ref: 'nope' }).catch((e) => e)).toMatchObject({ code: 'not_found', status: 404 })
    expect(await refused('nope')).toEqual({ reason: 'ref_not_found', ref: 'nope' })
    // the default branch of a repository without a commit is named as such
    await w.t.admin`update repositories set default_branch = 'not-born' where id = ${m.gitRepositoryId}`
    expect(await refused('not-born')).toEqual({ reason: 'ref_not_found', ref: 'not-born', isDefault: true })
    const sha = host.push('main', { '.nexgile/steering/tech.md': '# Tech\n' })
    host.push('main', { '.nexgile/steering/tech.md': '# Tech, later\n' })
    const imp = await preview(m, { ref: sha })
    expect([imp.ref, imp.commitSha, imp.files.map((f) => f.status)]).toEqual([sha, sha, ['new']])
  })
})

describe('steering documents', () => {
  test('a steering file with extra front matter keys round-trips through import and export byte for byte', async () => {
    const m = await newProject()
    const text = '---\ninclusion: fileMatch\nfileMatchPattern: "apps/web/**/*.tsx"\nowner: web-team\nreviewed: 2026-11-30\n---\n\n# Web conventions\n\nUse the design tokens.\n'
    host.push('main', { '.nexgile/steering/web.md': text })
    const imp = await preview(m)
    expect(imp.files.map((f) => [f.path, f.status, f.kind])).toEqual([['.nexgile/steering/web.md', 'new', 'steering']])
    await apply(imp.id)
    const [doc] = await w.t.admin`select id, kind, name, markdown from spec_documents where project_id = ${m.projectId} and name = 'web' and deleted_at is null`
    expect(doc).toMatchObject({ kind: 'steering', name: 'web', markdown: text })
    // its name is now its file name in the repository: a rename is 409 name_locked (SPC-08), its title can change
    const unregister = registerDocumentExportedCheck()
    try {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const id = (doc as { id: string }).id
      const renamed = await w.t.db.withOrg(A, (tx) => updateProjectDoc(tx, sctx, actor, id, { name: 'web-rules' }), { userId: P.owner.userId }).catch((e: unknown) => e)
      expect((renamed as ApiError).code).toBe('name_locked')
      expect((await w.t.db.withOrg(A, (tx) => updateProjectDoc(tx, sctx, actor, id, { title: 'Web rules' }), { userId: P.owner.userId })).title).toBe('Web rules')
    } finally {
      unregister()
    }

    const { exportId } = await startExport(exportEnv(), { orgId: A, projectId: m.projectId, actor: { userId: P.editor.userId, source: 'person' }, body: { repositoryId: m.repositoryId, includeProjectDocuments: true } as never })
    await runExport(exportEnv(), A, exportId)
    const [row] = await w.t.admin`select branch, status from spec_exports where id = ${exportId}`
    expect((row as { status: string }).status).toBe('opened')
    expect(host.fileAt((row as { branch: string }).branch, '.nexgile/steering/web.md')).toBe(text)
  })
})

describe('the sheets of outside systems (DSI-3)', () => {
  test('a design document with an integration block is exported and imported into another project unchanged, and reads as the same sheet', async () => {
    const m = await newProject()
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const made = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'system_design', name: 'cardway', title: 'Cardway', scope: 'service' }), { userId: P.owner.userId })
    // written as people write YAML: a comment, a blank line, quotes, a list on one line and one on several
    const sheet = "```integration\nname: Cardway   # payments\n\npurpose: \"Charge the card: 💳\"\nlimits: [100 calls a minute,  5 refunds an hour]\npersonal_data:\n    - name on the card\nwhen_down: >\n  The order waits\n  and is charged later\nfound:\n  - {date: 2026-11-02, note: 'A refund shows after two minutes'}\n```"
    const text = await edit(made.id, (md) => `${md.trimEnd()}\n\n${sheet}\n\n\`\`\`component\nname: Checkout\ndepends_on: [cardway]\n\`\`\`\n`)
    expect(text).toContain(sheet)
    const path = '.nexgile/steering/design-cardway.md'
    await exportAndMerge(m, { includeProjectDocuments: true })
    expect(host.fileAt('main', path)).toBe(text)
    const other = await newProject()
    const read = await preview(other)
    expect(read.files.filter((f) => f.path === path).map((f) => [f.status, f.kind])).toEqual([['new', 'system_design']])
    await apply(read.id)
    const [copy] = (await w.t.admin`select markdown from spec_documents where project_id = ${other.projectId} and name = 'cardway' and deleted_at is null`) as Array<{ markdown: string }>
    expect(copy!.markdown).toBe(text)
    expect(registryBlocksOfMarkdown(copy!.markdown)).toEqual(registryBlocksOfMarkdown(text))
    expect(registryBlocksOfMarkdown(text)[0]).toMatchObject({ name: 'Cardway', kind: 'integration', details: { purpose: 'Charge the card: 💳', limits: ['100 calls a minute', '5 refunds an hour'], whenDown: 'The order waits and is charged later' } })
  })
})

describe('links that name their repository (RPO-1)', () => {
  test('export and import keep the form in a design document and a spec, brackets and lines included', async () => {
    const m = await newProject()
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const made = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'system_design', name: 'orders', title: 'Orders', scope: 'service' }), { userId: P.owner.userId })
    const line = 'The API is #[[file:octo-org/api//src/orders.ts#L3-L9]] (its folder: #[[folder:octo-org/api//src]]), the page #[[file:octo-org/web//app/[id]/page.tsx]]; here: #[[file:src/a.ts]].'
    const text = await edit(made.id, (md) => `${md.trimEnd()}\n\n${line}\n`)
    const design = await edit(m.docs.design!, (md) => `${md.trimEnd()}\n\n${line}\n`)
    for (const stored of [text, design]) expect(stored).toContain(line)
    await exportAndMerge(m, { includeProjectDocuments: true })
    const paths = { document: '.nexgile/steering/design-orders.md', design: `.nexgile/specs/${m.slug}/design.md` }
    expect(host.fileAt('main', paths.document)).toBe(text)
    expect(host.fileAt('main', paths.design)).toContain(line)
    const other = await newProject()
    const read = await preview(other)
    // the other project has a spec of this name: its design takes the file's text
    await apply(read.id, Object.fromEntries(read.files.filter((f) => f.status === 'conflict').map((f) => [f.path, { take: 'theirs' }])))
    const copies = (await w.t.admin`
      select d.id, d.markdown from spec_documents d where d.project_id = ${other.projectId} and d.deleted_at is null and d.markdown like ${'%octo-org/api//%'} order by d.kind`) as Array<{ id: string; markdown: string }>
    expect(copies.map((c) => c.markdown.includes(line))).toEqual([true, true])
  })
})

describe('a German spec (LNG-3)', () => {
  test('is exported and imported into another project unchanged, with the line that says its language; an edit in the repository comes back', async () => {
    const m = await newProject()
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const made = await w.t.db.withOrg(
      A,
      async (tx) => {
        await putWritingStandard(tx, sctx, actor, m.projectId, { ...DEFAULT_REQUIREMENTS_STANDARD, language: 'de' })
        return createSpec(tx, sctx, actor, m.projectId, { name: 'Kasse', type: 'feature', flow: 'requirements-first' })
      },
      { userId: P.owner.userId },
    )
    const id = Object.fromEntries(made.documents.map((d) => [d.kind, d.id]))
    const criterion = '1. WENN der Kunde „Bezahlen“ drückt, MUSS die Kasse die Bestellnummer größer als 0 anzeigen 🧾'
    const requirements = await edit(id.requirements!, (md) => `${md.slice(0, md.indexOf('#### Akzeptanzkriterien'))}#### Akzeptanzkriterien\n\n${criterion}\n`)
    expect(requirements).toStartWith('---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\n')
    const texts = { requirements, design: await markdownOf(id.design!), tasks: await markdownOf(id.tasks!) }
    const path = (kind: string) => `.nexgile/specs/kasse/${kind}.md`
    await exportAndMerge(m)
    for (const [kind, text] of Object.entries(texts)) expect(host.fileAt('main', path(kind))).toBe(text)

    // another project, whose documents are in English: the same bytes, still a German document
    const other = await newProject()
    const read = await preview(other)
    expect(read.files.filter((f) => f.path.startsWith('.nexgile/specs/kasse/') && f.path.endsWith('.md')).map((f) => [f.path, f.status])).toEqual(['design', 'requirements', 'tasks'].map((kind) => [path(kind), 'new']))
    await apply(read.id)
    const copies = (await w.t.admin`select d.id, d.kind, d.markdown from spec_documents d join specs s on s.id = d.spec_id where s.project_id = ${other.projectId} and s.slug = 'kasse'`) as Array<{ id: string; kind: string; markdown: string }>
    expect(Object.fromEntries(copies.map((d) => [d.kind, d.markdown]))).toEqual(texts)
    expect(parseRequirementsMd(requirements)).toMatchObject({ language: 'de', requirements: [{ id: '1', criteria: [{ id: '1.1' }] }] })

    // a second import of the same files changes nothing; an edit there comes into the document
    expect((await preview(m)).files.filter((f) => f.path.startsWith('.nexgile/specs/kasse/')).every((f) => f.status === 'unchanged')).toBe(true)
    const edited = requirements.replace('MUSS die Kasse die Bestellnummer größer als 0 anzeigen', 'MUSS die Kasse die Bestellnummer anzeigen')
    host.push('main', { [path('requirements')]: edited })
    await apply((await preview(m)).id)
    expect(await until(() => markdownOf(id.requirements!), (md) => md === edited, 'the repository\'s edit')).toBe(edited)
  })
})

describe('skills (SSK-1)', () => {
  test('export writes .nexgile/skills/<name>/SKILL.md with its front matter; another project imports it back; a change in the repository comes back; other files of the folder are left alone', async () => {
    const m = await newProject()
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const made = await w.t.db.withOrg(
      A,
      async (tx) => {
        const doc = await createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'skill', name: 'old-name', title: 'Write API errors', category: 'design', description: 'Use when an endpoint returns an error.' })
        // renamed before its first export: the file is named, and names itself, after the new name
        return updateProjectDoc(tx, sctx, actor, doc.id, { name: 'write-api-errors' })
      },
      { userId: P.owner.userId },
    )
    const stored = await markdownOf(made.id)
    expect(readSkillFrontMatter(stored).name).toBe('old-name')
    const path = '.nexgile/skills/write-api-errors/SKILL.md'
    await exportAndMerge(m, { includeProjectDocuments: true })
    const exported = host.fileAt('main', path)!
    expect(exported).toBe(stored.replace('name: old-name', 'name: write-api-errors'))
    expect(readSkillFrontMatter(exported)).toMatchObject({ name: 'write-api-errors', description: 'Use when an endpoint returns an error.', category: 'design', problem: null })
    expect(host.pathsAt('main').filter((p) => !p.startsWith('.nexgile/specs/') && notRules(p))).toEqual([path, 'README.md'])
    // the writing rules are exported as every skill
    for (const file of RULES_FILES) expect(host.fileAt('main', file)).toBeDefined()
    // the merge makes the repository's text the sync base (it differs from the stored text by its name line)
    expect(await syncStateOf(made.id)).toMatchObject({ path, baseMarkdown: exported, baseBlobSha: gitBlobSha(exported) })

    // another project connected to the same repository imports the skill back
    const other = await newProject()
    host.push('main', { '.nexgile/skills/write-api-errors/scripts/check.sh': 'echo ok\n', '.nexgile/skills/README.md': '# Skills\n' })
    const first = await preview(other)
    expect(first.files.filter((f) => !f.path.startsWith('.nexgile/specs/') && notRules(f.path)).map((f) => [f.path, f.status, f.kind])).toEqual([[path, 'new', 'skill']])
    // the other project's own built-in skills have the same names and text: nothing to change
    expect(first.files.filter((f) => RULES_FILES.has(f.path)).map((f) => f.status)).toEqual(BUILTIN_SKILLS.map(() => 'unchanged'))
    await apply(first.id)
    const restored = await w.t.admin`select kind, name, title, markdown from spec_documents where project_id = ${other.projectId} and spec_id is null and deleted_at is null and skill_source is null`
    expect(restored).toEqual([{ kind: 'skill', name: 'write-api-errors', title: 'Write API errors', markdown: exported }])

    // a change made in the repository comes back to the first project as a fast forward; bad folders are refused
    const changed = exported.replace('Use when an endpoint returns an error.', 'Use when an endpoint answers 4xx or 5xx.')
    host.push('main', {
      [path]: changed,
      '.nexgile/skills/Bad_Name/SKILL.md': '---\nname: Bad_Name\n---\n\n# Bad\n',
      '.nexgile/skills/huge/SKILL.md': `---\nname: huge\n---\n\n${'x'.repeat(300 * 1024)}\n`,
    })
    const second = await preview(m)
    expect(statusOf(second.files.filter((f) => f.path.startsWith('.nexgile/skills/') && notRules(f.path)))).toEqual({
      'skills/Bad_Name/SKILL.md': 'refused:invalid_name',
      'skills/huge/SKILL.md': 'refused:too_large',
      'skills/write-api-errors/SKILL.md': 'fast_forward',
    })
    await apply(second.id)
    expect(await markdownOf(made.id)).toBe(changed)
    const listed = await w.t.admin`select name from spec_documents where project_id = ${m.projectId} and kind = 'skill' and deleted_at is null and skill_source is null`
    expect(listed).toEqual([{ name: 'write-api-errors' }])
    // the export writes it back byte for byte (its name is right now): nothing to change
    const { exportId } = await startExport(exportEnv(), { orgId: A, projectId: m.projectId, actor: { userId: P.editor.userId, source: 'person' }, body: { repositoryId: m.repositoryId, includeProjectDocuments: true } as never })
    await runExport(exportEnv(), A, exportId)
    const [row] = await w.t.admin`select status, error, error_details ->> 'reason' as reason from spec_exports where id = ${exportId}`
    expect(row).toEqual({ status: 'failed', error: 'conflict', reason: 'already_in_repository' })
    expect(host.fileAt('main', path)).toBe(changed)
    expect(host.fileAt('main', '.nexgile/skills/write-api-errors/scripts/check.sh')).toBe('echo ok\n')

    // the other project deletes its copy: for its 30 days the name is reserved, so the preview refuses the file
    // (applying it would fail on the name and stop the import there), and the rest of the import still applies
    const [imported] = restored as Array<{ name: string }>
    expect(imported!.name).toBe('write-api-errors')
    const [otherSkill] = await w.t.admin`select id from spec_documents where project_id = ${other.projectId} and kind = 'skill' and skill_source is null`
    await w.t.db.withOrg(A, (tx) => deleteProjectDoc(tx, sctx, actor, (otherSkill as { id: string }).id, { skillOf: other.projectId }), { userId: P.owner.userId })
    host.push('main', { '.nexgile/skills/triage/SKILL.md': '# Triage feedback\n' })
    const third = await preview(other)
    expect(statusOf(third.files.filter((f) => f.path.startsWith('.nexgile/skills/') && notRules(f.path)))).toEqual({
      'skills/Bad_Name/SKILL.md': 'refused:invalid_name',
      'skills/huge/SKILL.md': 'refused:too_large',
      'skills/triage/SKILL.md': 'new',
      'skills/write-api-errors/SKILL.md': 'refused:name_reserved',
    })
    await apply(third.id)
    const live = await w.t.admin`select name, title from spec_documents where project_id = ${other.projectId} and kind = 'skill' and deleted_at is null and skill_source is null`
    expect(live).toEqual([{ name: 'triage', title: 'Triage feedback' }])
  })
})

describe('system design documents (SPC-09)', () => {
  test('export then import gives the same system design document and no steering document; once its front matter loses kind, the import keeps it one', async () => {
    const m = await newProject()
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const [auth, gateway] = await w.t.db.withOrg(
      A,
      async (tx) => [
        await createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'system_design', name: 'auth', title: 'Auth service', scope: 'service' }),
        await createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'system_design', name: 'gateway', title: 'Gateway', scope: 'module', exportPath: 'docs/architecture/gateway.md' }),
      ],
      { userId: P.owner.userId },
    )
    const text = await markdownOf(auth!.id)
    expect(text).toContain('kind: system-design\nscope: service\n')
    await exportAndMerge(m, { includeProjectDocuments: true })
    // each document is written to its own path and nowhere else
    expect(host.fileAt('main', '.nexgile/steering/design-auth.md')).toBe(text)
    expect(host.fileAt('main', 'docs/architecture/gateway.md')).toBe(await markdownOf(gateway!.id))
    expect(host.pathsAt('main').filter((p) => !p.startsWith('.nexgile/specs/') && notRules(p))).toEqual(['.nexgile/steering/design-auth.md', 'README.md', 'docs/architecture/gateway.md'])

    // another project connected to the same repository imports it as a system design document, not a steering one
    const other = await newProject()
    const first = await preview(other)
    expect(first.files.filter((f) => !f.path.startsWith('.nexgile/specs/') && notRules(f.path)).map((f) => [f.path, f.status, f.kind, f.note ?? null])).toEqual([['.nexgile/steering/design-auth.md', 'new', 'system_design', null]])
    await apply(first.id)
    const made = await w.t.admin`select kind, name, design_scope as scope, export_path as "exportPath", repository_id as "repositoryId", markdown from spec_documents where project_id = ${other.projectId} and spec_id is null and deleted_at is null and skill_source is null`
    expect(made).toEqual([{ kind: 'system_design', name: 'auth', scope: 'service', exportPath: '.nexgile/steering/design-auth.md', repositoryId: other.repositoryId, markdown: text }])

    // the desktop's steering editor rewrites the front matter with its own keys only: the sync state keeps the kind
    const rewritten = text.replace('kind: system-design\nscope: service\n', '')
    expect(rewritten).not.toContain('kind:')
    host.push('main', { '.nexgile/steering/design-auth.md': rewritten })
    const second = await preview(m)
    expect(second.files.filter((f) => f.path.startsWith('.nexgile/steering/')).map((f) => [f.path, f.status, f.kind, f.note ?? null])).toEqual([['.nexgile/steering/design-auth.md', 'fast_forward', 'system_design', 'kind_from_export']])
    await apply(second.id)
    const kept = await w.t.admin`select id, kind, design_scope as scope, markdown from spec_documents where project_id = ${m.projectId} and spec_id is null and deleted_at is null and skill_source is null order by name`
    expect(kept).toEqual([
      { id: auth!.id, kind: 'system_design', scope: 'service', markdown: rewritten },
      { id: gateway!.id, kind: 'system_design', scope: 'module', markdown: await markdownOf(gateway!.id) },
    ])
  })

  test("DOC-3: a decision keeps its scope; a category document joins the importing project's category of that name, made when it has none; without room for one more it is an overview", async () => {
    const m = await newProject()
    const actor = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(
      A,
      async (tx) => {
        const cat = await createCategory(tx, sctx, actor, m.projectId, { name: 'Integrations', startingText: '## Systems' })
        await createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'system_design', name: 'stripe', title: 'Stripe', scope: 'category', categoryId: cat.id })
        await createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'system_design', name: 'use-bun', title: 'Use Bun', scope: 'decision' })
      },
      { userId: P.owner.userId },
    )
    await exportAndMerge(m, { includeProjectDocuments: true })
    expect(host.fileAt('main', '.nexgile/steering/design-stripe.md')).toContain('scope: category\ncategory: "Integrations"\n')

    const imported = async (target: Awaited<ReturnType<typeof newProject>>) => {
      await apply((await preview(target)).id)
      return w.t.admin`select name, design_scope as scope, design_category_id as "categoryId" from spec_documents where project_id = ${target.projectId} and kind = 'system_design' and deleted_at is null order by name`
    }
    const withCategory = await newProject()
    const theirs = await w.t.db.withOrg(A, (tx) => createCategory(tx, sctx, actor, withCategory.projectId, { name: 'integrations' }), { userId: P.owner.userId })
    expect(await imported(withCategory)).toEqual([
      { name: 'stripe', scope: 'category', categoryId: theirs.id },
      { name: 'use-bun', scope: 'decision', categoryId: null },
    ])
    const without = await newProject()
    const got = await imported(without)
    const categories = (await w.t.admin`select id, name from spec_design_categories where project_id = ${without.projectId}`) as Array<{ id: string; name: string }>
    expect(categories.map((c) => c.name)).toEqual(['Integrations'])
    expect(got).toEqual([
      { name: 'stripe', scope: 'category', categoryId: categories[0]!.id },
      { name: 'use-bun', scope: 'decision', categoryId: null },
    ])
    const full = await newProject()
    await w.t.db.withOrg(
      A,
      async (tx) => {
        for (let i = 0; i < DESIGN_REGISTRY_LIMITS.categoriesPerProject; i++) await createCategory(tx, sctx, actor, full.projectId, { name: `Category ${i}` })
      },
      { userId: P.owner.userId },
    )
    expect(await imported(full)).toEqual([
      { name: 'stripe', scope: 'overview', categoryId: null },
      { name: 'use-bun', scope: 'decision', categoryId: null },
    ])
  })
})

describe('project documents wherever their files are', () => {
  const actor = () => ({ userId: P.owner.userId, source: 'person' as const })
  const on = <T>(run: (tx: Parameters<Parameters<OrgsWorld['t']['db']['withOrg']>[1]>[0]) => Promise<T>): Promise<T> => w.t.db.withOrg(A, run, { userId: P.owner.userId })
  const documents = (m: Made) =>
    w.t.admin`select kind, name, title, export_path as path from spec_documents where project_id = ${m.projectId} and spec_id is null and deleted_at is null and skill_source is null order by kind, name` as unknown as Promise<Array<{ kind: string; name: string; title: string; path: string | null }>>
  const planned = (files: Awaited<ReturnType<typeof preview>>['files']) => files.filter((f) => f.status !== 'unchanged' && !f.path.startsWith('.nexgile/specs/') && notRules(f.path)).map((f) => [f.path, f.status, f.reason, f.kind])
  const DESIGN_OF = (title: string) => `---\nkind: system-design\nscope: service\n---\n\n# ${title}\n\nWhat it does.\n`

  test('a design with an export path of its own that was changed in the repository: the import that the export asks for brings it, and the export goes again', async () => {
    const m = await newProject()
    const paths = ['.nexgile/steering/design/payments.md', 'docs/architecture/ledger.md', 'GATEWAY.md']
    const ids = await on(async (tx) => {
      const made: string[] = []
      for (const [i, name] of ['payments', 'ledger', 'gateway'].entries()) made.push((await createProjectDoc(tx, sctx, actor(), m.projectId, { kind: 'system_design', name, title: name, scope: 'service', exportPath: paths[i]! })).id)
      return made
    })
    await exportAndMerge(m, { includeProjectDocuments: true })
    const theirs = paths.map((path) => `${host.fileAt('main', path)!}\nChanged there.\n`)
    host.push('main', Object.fromEntries(paths.map((path, i) => [path, theirs[i]!])))
    w.clock.now += 3_700_000
    const refused = await startExport(exportEnv(), { orgId: A, projectId: m.projectId, actor: actor(), body: { repositoryId: m.repositoryId, includeProjectDocuments: true } }).catch((e: ApiError) => e)
    expect(refused).toMatchObject({ code: 'repository_changed', details: { paths: expect.arrayContaining(paths), choices: ['import_first', 'overwrite'] } })

    // one of them alone, by its folder; then all
    expect(planned((await preview(m, { paths: ['/docs/architecture/'] })).files)).toEqual([['docs/architecture/ledger.md', 'fast_forward', null, 'system_design']])
    const plan = await preview(m)
    expect(planned(plan.files)).toEqual([...paths].sort().map((path) => [path, 'fast_forward', null, 'system_design']))
    expect((await apply(plan.id)).status).toBe('applied')
    expect(await Promise.all(ids.map(markdownOf))).toEqual(theirs)
    await edit(ids[1]!, (md) => `${md}\nChanged here.\n`)
    await exportAndMerge(m, { includeProjectDocuments: true })
    expect(host.fileAt('main', paths[1]!)).toBe(await markdownOf(ids[1]!))
  })

  test('another project finds a design below the steering folder by itself, and one elsewhere when its folder is named; each is titled by its heading', async () => {
    host.push('main', {
      '.nexgile/steering/design/payments.md': DESIGN_OF('How we are paid'),
      '.nexgile/steering/design/notes.md': '# Only notes\n',
      '.nexgile/steering/design-search.md': DESIGN_OF('Finding things'),
      '.nexgile/steering/problem.md': '# Why we exist\n\nFor lenders.\n',
      '.nexgile/steering/house-rules.md': 'No heading at all.\n',
      'docs/architecture/payments.md': DESIGN_OF('Payments, the other half'),
      'docs/readme.md': '# Read me\n',
    })
    const m = await newProject()
    const first = await preview(m)
    expect(planned(first.files)).toEqual([
      ['.nexgile/steering/design-search.md', 'new', null, 'system_design'],
      ['.nexgile/steering/design/payments.md', 'new', null, 'system_design'],
      ['.nexgile/steering/house-rules.md', 'new', null, 'steering'],
      ['.nexgile/steering/problem.md', 'new', null, 'product'],
    ])
    expect((await apply(first.id)).status).toBe('applied')
    const second = await preview(m, { paths: ['docs'] })
    expect(planned(second.files)).toEqual([['docs/architecture/payments.md', 'new', null, 'system_design']])
    expect((await apply(second.id)).status).toBe('applied')
    expect(await documents(m)).toEqual([
      { kind: 'product', name: 'problem', title: 'Why we exist', path: null },
      { kind: 'steering', name: 'house-rules', title: 'house-rules', path: null },
      { kind: 'system_design', name: 'payments', title: 'How we are paid', path: '.nexgile/steering/design/payments.md' },
      { kind: 'system_design', name: 'payments-2', title: 'Payments, the other half', path: 'docs/architecture/payments.md' },
      { kind: 'system_design', name: 'search', title: 'Finding things', path: '.nexgile/steering/design-search.md' },
    ])
    // the project has them now: nothing is new, also without the folder's name
    expect(planned((await preview(m)).files)).toEqual([])
    host.push('main', { 'docs/architecture/payments.md': `${DESIGN_OF('Payments, the other half')}\nMore.\n` })
    expect(planned((await preview(m)).files)).toEqual([['docs/architecture/payments.md', 'fast_forward', null, 'system_design']])
  })

  test('files that link to each other lead to each other at once, whichever of them came first (#2531)', async () => {
    const all = ['../features/basket.md', '../features/checkout.md', '../steering/problem.md', '../steering/tone.md', '../steering/design-orders.md', '../skills/count-twice/SKILL.md', '../specs/empty-it/requirements.md', '../specs/fill-it/design.md']
    const links = `${all.map((href) => `- [there](${href})`).join('\n')}\n`
    const files = {
      '.nexgile/features/basket.md': `# Basket\n\n${links}`,
      '.nexgile/features/checkout.md': `# Checkout\n\n${links}`,
      '.nexgile/steering/problem.md': `# Problem\n\n${links}`,
      '.nexgile/steering/tone.md': `# Tone\n\n${links}`,
      '.nexgile/steering/design-orders.md': `${DESIGN_OF('Orders')}\n${links}`,
      '.nexgile/skills/count-twice/SKILL.md': `---\nname: count-twice\ndescription: Use when something is counted.\n---\n\n${links.replaceAll('../', '../../')}`,
      '.nexgile/specs/empty-it/requirements.md': `# Requirements Document\n\n${links.replaceAll('../', '../../')}`,
      '.nexgile/specs/fill-it/requirements.md': '# Requirements Document\n',
      '.nexgile/specs/fill-it/design.md': `# Design Document\n\n${links.replaceAll('../', '../../')}`,
    }
    host.push('main', files)
    const m = await newProject()
    const first = await preview(m)
    const stop = startDesignDocs({ db: w.t.db, logger: w.deps.logger, now: () => w.clock.now })
    // a page that names itself has no link there
    const unfound = async () => (await w.t.admin`
      select d.kind || ' ' || coalesce(d.name, s.slug) as "from", l.target_path as "to"
      from spec_document_links l join spec_documents d on d.id = l.document_id left join specs s on s.id = d.spec_id
      where d.project_id = ${m.projectId} and l.target_path like '.nexgile/%' and (l.kind <> 'document' or l.status <> 'ok') order by 1, 2`) as Array<{ from: string; to: string }>
    const themselves = [
      { from: 'design fill-it', to: '.nexgile/specs/fill-it/design.md' },
      { from: 'feature basket', to: '.nexgile/features/basket.md' },
      { from: 'feature checkout', to: '.nexgile/features/checkout.md' },
      { from: 'product problem', to: '.nexgile/steering/problem.md' },
      { from: 'requirements empty-it', to: '.nexgile/specs/empty-it/requirements.md' },
      { from: 'skill count-twice', to: '.nexgile/skills/count-twice/SKILL.md' },
      { from: 'steering tone', to: '.nexgile/steering/tone.md' },
      { from: 'system_design orders', to: '.nexgile/steering/design-orders.md' },
    ]
    try {
      expect((await apply(first.id)).status).toBe('applied')
      // the room of the last page may still be storing its links
      for (let n = 0; n < 100 && (await unfound()).length !== themselves.length; n++) await Bun.sleep(50)
    } finally {
      stop()
    }
    expect(await unfound()).toEqual(themselves)
    const [found] = (await w.t.admin`select count(*)::int as n from spec_document_links where project_id = ${m.projectId} and kind = 'document'`) as Array<{ n: number }>
    expect(found!.n).toBe(all.length * (all.length - 1))
  })

  test('the file of a document that was deleted here, and one that is too long, are left out with their reason; everything else is imported', async () => {
    const m = await newProject()
    const ids = await on(async (tx) => [
      (await createProjectDoc(tx, sctx, actor(), m.projectId, { kind: 'system_design', name: 'plain', title: 'Plain', scope: 'service' })).id,
      (await createProjectDoc(tx, sctx, actor(), m.projectId, { kind: 'system_design', name: 'ledger', title: 'Ledger', scope: 'service', exportPath: 'docs/ledger.md' })).id,
      (await createProjectDoc(tx, sctx, actor(), m.projectId, { kind: 'steering', name: 'tech', title: 'Tech' })).id,
      (await createProjectDoc(tx, sctx, actor(), m.projectId, { kind: 'product', name: 'vision', title: 'Vision' })).id,
    ])
    await exportAndMerge(m, { includeProjectDocuments: true })
    await on(async (tx) => {
      for (const id of ids) await deleteProjectDoc(tx, sctx, actor(), id)
    })
    host.push('main', { '.nexgile/steering/big.md': `# Big\n\n${'A long line of text.\n\n'.repeat(15_000)}`, '.nexgile/steering/zeta.md': '# Zeta\n' })
    const plan = await preview(m, { paths: ['.nexgile/steering', 'docs'] })
    expect(planned(plan.files)).toEqual([
      ['.nexgile/steering/big.md', 'refused', 'too_large', 'steering'],
      ['.nexgile/steering/design-plain.md', 'refused', 'name_reserved', 'system_design'],
      ['.nexgile/steering/tech.md', 'refused', 'name_reserved', 'steering'],
      ['.nexgile/steering/vision.md', 'refused', 'name_reserved', 'steering'],
      ['.nexgile/steering/zeta.md', 'new', null, 'steering'],
      ['docs/ledger.md', 'refused', 'name_reserved', 'system_design'],
    ])
    expect((await apply(plan.id)).status).toBe('applied')
    expect((await documents(m)).map((d) => [d.name, d.title])).toEqual([['zeta', 'Zeta']])
  })

  test("a design that goes to another repository's steering folder stands in the way of a steering document of its file: said, and nothing stops", async () => {
    const [m, second] = [await newProject(), await newProject()]
    await on(async (tx) => {
      const { gitRepositoryId } = second
      const theirs = await connectRepository(tx, sctx, actor(), m.projectId, { gitRepositoryId })
      await createProjectDoc(tx, sctx, actor(), m.projectId, { kind: 'system_design', name: 'auth', title: 'Auth', scope: 'service', exportPath: '.nexgile/steering/auth.md', repositoryId: theirs.id })
    })
    host.push('main', { '.nexgile/steering/auth.md': '# How we sign in\n', '.nexgile/steering/zeta.md': '# Zeta\n' })
    const plan = await preview(m)
    expect(planned(plan.files)).toEqual([['.nexgile/steering/auth.md', 'refused', 'name_taken', 'steering'], ['.nexgile/steering/zeta.md', 'new', null, 'steering']])
    expect((await apply(plan.id)).status).toBe('applied')
  })
})

describe('the webhook follow-up', () => {
  test('a merged pull request of a branch this service did not create changes no sync state; a closed export pull request is closed', async () => {
    const m = await newProject()
    const deliver = (branch: string, number: number, merged: boolean) =>
      followPullRequest(
        { db: w.t.db, logger: log.logger },
        { provider: 'github', orgId: A, repositoryId: m.gitRepositoryId, event: 'pull_request', action: 'closed', deliveryId: Bun.randomUUIDv7(), payload: { number, pull_request: { number, merged, merge_commit_sha: merged ? 'e'.repeat(40) : null, head: { ref: branch } } } },
      )
    expect(await deliver('feature/login', 1, true)).toBe(0)
    expect(await deliver('nexgile/specs/im-20261203-0900', 99, true)).toBe(0)
    expect(await w.t.admin`select 1 from spec_sync_states where repository_id = ${m.repositoryId}`).toHaveLength(0)

    const { exportId } = await startExport(exportEnv(), { orgId: A, projectId: m.projectId, actor: { userId: P.editor.userId, source: 'person' }, body: { repositoryId: m.repositoryId } as never })
    await runExport(exportEnv(), A, exportId)
    const [row] = await w.t.admin`select branch, pr_number as "prNumber" from spec_exports where id = ${exportId}`
    const { branch, prNumber } = row as { branch: string; prNumber: number }
    // the export's branch with another number is not this export's pull request
    expect(await deliver(branch, prNumber + 1, true)).toBe(0)
    expect(await deliver(branch, prNumber, false)).toBe(1)
    expect((await w.t.admin`select status from spec_exports where id = ${exportId}`)[0]).toEqual({ status: 'closed' })
    expect(await w.t.admin`select 1 from spec_sync_states where repository_id = ${m.repositoryId}`).toHaveLength(0)
    // a redelivery changes nothing more
    expect(await deliver(branch, prNumber, true)).toBe(0)
  })
})

describe('applying', () => {
  test('an apply that stops at a file keeps the files before it; applying again continues', async () => {
    const m = await newProject()
    await exportAndMerge(m)
    const dir = `.nexgile/specs/${m.slug}`
    host.push('main', { [`${dir}/design.md`]: DESIGN.replace('A sign-in page.', 'A sign-in page with a logo.'), [`${dir}/requirements.md`]: REQUIREMENTS.replace('Members sign in.', 'Members sign in daily.') })
    const imp = await preview(m)
    expect(statusOf(imp.files)).toMatchObject({ [`specs/${m.slug}/design.md`]: 'fast_forward', [`specs/${m.slug}/requirements.md`]: 'fast_forward' })
    // requirements is approved after the preview: its file is refused at apply; design (before it) stays applied
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${m.docs.requirements!}`
    const err = await apply(imp.id).catch((e) => e)
    expect(err).toMatchObject({ code: 'document_locked', details: { paths: [`${dir}/requirements.md`] } })
    const [failed] = await w.t.admin`select status, applied, error from spec_imports where id = ${imp.id}`
    expect(failed).toEqual({ status: 'failed', applied: [`${dir}/design.md`], error: 'document_locked' })
    expect(await markdownOf(m.docs.design!)).toContain('with a logo')
    const [audit] = await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.repo.import_failed' and target_id = ${imp.id}`
    expect((audit as { details: unknown }).details).toEqual({ repository_id: m.repositoryId, error: 'document_locked', applied: 1 })

    await w.t.admin`update spec_documents set lock = 'none' where id = ${m.docs.requirements!}`
    const done = await apply(imp.id)
    expect([done.status, done.applied]).toEqual(['applied', [`${dir}/design.md`, `${dir}/requirements.md`, `${dir}/tasks.md`, `${dir}/workflow.json`]])
    expect(await markdownOf(m.docs.requirements!)).toContain('Members sign in daily.')
    // the design document was applied once
    expect(await w.t.admin`select 1 from spec_document_versions where document_id = ${m.docs.design!} and kind = 'import'`).toHaveLength(2)
  })

  test('an apply that takes longer than the database waits for a silent transaction keeps its lock and ends well', async () => {
    const m = await newProject()
    host.push('main', { '.nexgile/steering/tech.md': '# Tech\n' })
    const imp = await preview(m)
    const impatient = await createDb({ url: w.t.url, env: 'test', poolMax: 4, letGoMs: 1_000 })
    const other: unknown[] = []
    const slow = Object.assign(Object.create(host) as InMemoryGitHostClient, {
      readBlob: async (...asked: Parameters<InMemoryGitHostClient['readBlob']>) => {
        await Bun.sleep(1_500)
        // somebody else presses the same button after the second in which the server would have given the lock away
        other.push(await apply(imp.id).catch((e) => e))
        return host.readBlob(...asked)
      },
    })
    try {
      const done = await applyImport({ ...importEnv(), db: impatient, host: () => slow }, { orgId: A, importId: imp.id, actor: { userId: P.owner.userId, source: 'person' } })
      expect([done.status, done.applied]).toEqual(['applied', ['.nexgile/steering/tech.md']])
      expect(other).toMatchObject([{ code: 'export_running', details: { reason: 'import_running' } }])
    } finally {
      await impatient.close()
    }
  })

  test('an export running: 409 export_running; a discarded import: 409, and it keeps no conflict text', async () => {
    const m = await newProject()
    const path = `.nexgile/specs/${m.slug}/requirements.md`
    host.push('main', { [path]: '# Requirements Document\n\nWritten on the desktop, secretly.\n' })
    const imp = await preview(m)
    const { exportId } = await startExport(exportEnv(), { orgId: A, projectId: m.projectId, actor: { userId: P.owner.userId, source: 'person' }, body: { repositoryId: m.repositoryId, overwriteRepositoryChanges: true } as never })
    const running = await apply(imp.id, { [path]: { take: 'theirs' } }).catch((e) => e)
    expect(running).toMatchObject({ code: 'export_running', status: 409, details: { exportId, startedBy: { userId: P.owner.userId } } })
    expect(await markdownOf(m.docs.requirements!)).toBe(REQUIREMENTS)

    await discardImport(importEnv(), A, imp.id, { userId: P.owner.userId, source: 'person' })
    const [row] = await w.t.admin`select status, plan::text as plan from spec_imports where id = ${imp.id}`
    expect((row as { status: string }).status).toBe('discarded')
    expect((row as { plan: string }).plan).not.toContain('secretly')
    expect(await apply(imp.id, { [path]: { take: 'theirs' } }).catch((e) => e)).toMatchObject({ code: 'conflict', details: { reason: 'import_discarded' } })
  })

  test('an export cannot start while an import is applied, nor an apply while an export starts: 409 export_running (import_running)', async () => {
    const m = await newProject()
    host.push('main', { '.nexgile/steering/tech.md': '# Tech\n' })
    const imp = await preview(m)
    // the apply's lock, held by another transaction
    const exportRefused = await w.t.db.withOrg(A, async (tx) => {
      expect(await trySyncLock(tx, m.projectId, m.repositoryId, 'exclusive')).toBe(true)
      return startExport(exportEnv(), { orgId: A, projectId: m.projectId, actor: { userId: P.owner.userId, source: 'person' }, body: { repositoryId: m.repositoryId } as never }).catch((e) => e)
    })
    expect(exportRefused).toMatchObject({ code: 'export_running', status: 409, details: { reason: 'import_running' } })
    expect(await w.t.admin`select 1 from spec_exports where project_id = ${m.projectId}`).toHaveLength(0)
    // an export's start sharing it
    const applyRefused = await w.t.db.withOrg(A, async (tx) => {
      expect(await trySyncLock(tx, m.projectId, m.repositoryId, 'shared')).toBe(true)
      return apply(imp.id).catch((e) => e)
    })
    expect(applyRefused).toMatchObject({ code: 'export_running', status: 409, details: { reason: 'import_running' } })
    expect((await apply(imp.id)).status).toBe('applied')
  })

  test('10 previews an hour per project: the 11th answers 429 with Retry-After', async () => {
    const m = await newProject()
    for (let i = 0; i < 10; i++) await preview(m)
    const err = await preview(m).catch((e) => e)
    expect(err).toMatchObject({ code: 'rate_limited', status: 429, details: { limit: 'imports_per_hour' } })
    expect(Number(err.headers['Retry-After'])).toBeGreaterThan(0)
  })
})

describe('the routes', () => {
  const appWith = (deps: Record<string, unknown> = {}) => w.app({ deps: { git: { ...w.deps.git, app: { slug: 'nexgile-test' } as never }, ...deps } })
  const importsPath = (m: Made) => `/api/v1/orgs/${A}/spec-projects/${m.projectId}/imports`

  test('an Editor or Commenter gets 403, another organisation 404, a signed-out caller 401; an import reads back for a Commenter and the Owner discards it', async () => {
    const m = await newProject()
    const app = appWith()
    expect((await app.call(P.commenter, 'POST', importsPath(m), { repositoryId: m.repositoryId })).status).toBe(403)
    expect((await app.call(P.editor, 'POST', importsPath(m), { repositoryId: m.repositoryId })).status).toBe(403)
    expect((await app.call(P.outsider, 'POST', importsPath(m), { repositoryId: m.repositoryId })).status).toBe(404)
    expect((await app.call(null, 'POST', importsPath(m), { repositoryId: m.repositoryId })).status).toBe(401)
    expect(await w.t.admin`select 1 from spec_imports where project_id = ${m.projectId}`).toHaveLength(0)

    host.push('main', { '.nexgile/steering/tech.md': '# Tech\n' })
    const imp = await preview(m)
    const got = await app.call(P.commenter, 'GET', `/api/v1/orgs/${A}/spec-imports/${imp.id}`)
    expect([got.status, got.body.status, got.body.repository, got.body.files.length]).toEqual([200, 'previewed', `imp-${n}/specs`, 1])
    expect((await app.call(P.outsider, 'GET', `/api/v1/orgs/${A}/spec-imports/${imp.id}`)).status).toBe(404)
    expect((await app.call(P.commenter, 'POST', `/api/v1/orgs/${A}/spec-imports/${imp.id}/apply`, {})).status).toBe(403)
    expect((await app.call(P.editor, 'DELETE', `/api/v1/orgs/${A}/spec-imports/${imp.id}`)).status).toBe(403)
    expect((await app.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/spec-imports/${imp.id}`)).status).toBe(204)
    const again = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-imports/${imp.id}/apply`, {})
    expect([again.status, again.body.error.details.reason]).toEqual([409, 'import_discarded'])
  })

  test('with specs.repo_sync off: preview and apply 403 feature_disabled', async () => {
    const m = await newProject()
    host.push('main', { '.nexgile/steering/tech.md': '# Tech\n' })
    const imp = await preview(m)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.repo_sync', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = appWith({ flags })
    const create = await off.call(P.owner, 'POST', importsPath(m), { repositoryId: m.repositoryId })
    expect([create.status, create.body.error.code]).toEqual([403, 'feature_disabled'])
    const applied = await off.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-imports/${imp.id}/apply`, {})
    expect([applied.status, applied.body.error.code]).toEqual([403, 'feature_disabled'])
    // reading the preview still works
    expect((await off.call(P.commenter, 'GET', `/api/v1/orgs/${A}/spec-imports/${imp.id}`)).status).toBe(200)
    flags.stop?.()
  })
})

describe('features (DOC-1.3)', () => {
  test('export writes .nexgile/features/<name>.md as stored; a change in the repository comes back to the same feature; another project imports it as a new feature; a deleted feature keeps its name', async () => {
    const m = await newProject()
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const made = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'feature', name: 'checkout', title: 'Checkout 💳 チェックアウト' }), { userId: P.owner.userId })
    const stored = await markdownOf(made.id)
    expect(stored.startsWith('# Checkout 💳 チェックアウト\n')).toBe(true)
    const path = '.nexgile/features/checkout.md'
    await exportAndMerge(m, { includeProjectDocuments: true })
    expect(host.fileAt('main', path)).toBe(stored)
    expect(host.pathsAt('main').filter((p) => p.startsWith('.nexgile/features/'))).toEqual([path])
    expect(await syncStateOf(made.id)).toMatchObject({ path, baseMarkdown: stored, baseBlobSha: gitBlobSha(stored) })

    // a change made in the repository comes back to the same document; bad names, big files and deeper folders do not
    const changed = stored.replace('## Requirements\n', '## Requirements\n\n- A person pays with a saved card.\n')
    host.push('main', {
      [path]: changed,
      '.nexgile/features/Bad_Name.md': '# Bad\n',
      '.nexgile/features/huge.md': `# Huge\n${'x'.repeat(300 * 1024)}\n`,
      '.nexgile/features/web/checkout.md': '# Nested, for DOC-2\n',
    })
    const back = await preview(m)
    expect(statusOf(back.files.filter((f) => f.path.startsWith('.nexgile/features/')))).toEqual({
      'features/Bad_Name.md': 'refused:invalid_name',
      'features/checkout.md': 'fast_forward',
      'features/huge.md': 'refused:too_large',
    })
    expect(back.files.find((f) => f.path === path)).toMatchObject({ kind: 'feature', documentId: made.id })
    await apply(back.id)
    expect(await markdownOf(made.id)).toBe(changed)
    const features = await w.t.admin`select id, name from spec_documents where project_id = ${m.projectId} and kind = 'feature' and deleted_at is null`
    expect(features).toEqual([{ id: made.id, name: 'checkout' }])

    // another project connected to the same repository imports it as a new feature, titled by its heading
    const other = await newProject()
    const first = await preview(other)
    expect(first.files.filter((f) => f.path.startsWith('.nexgile/features/') && f.status !== 'refused').map((f) => [f.path, f.status, f.kind])).toEqual([[path, 'new', 'feature']])
    await apply(first.id)
    const imported = await w.t.admin`select id, kind, name, title, markdown from spec_documents where project_id = ${other.projectId} and kind = 'feature' and deleted_at is null`
    expect(imported.map(({ id: _id, ...r }: Record<string, unknown>) => r)).toEqual([{ kind: 'feature', name: 'checkout', title: 'Checkout 💳 チェックアウト', markdown: changed }])
    // its sync state makes the next preview of the same commit unchanged
    const again = await preview(other)
    expect(statusOf(again.files.filter((f) => f.path === path))).toEqual({ 'features/checkout.md': 'unchanged' })
    await discardImport(importEnv(), A, again.id, { userId: P.owner.userId, source: 'person' })

    // deleted there: for its 30 days the name is reserved, so the preview refuses the file and the rest still applies
    await w.t.db.withOrg(A, (tx) => deleteProjectDoc(tx, sctx, actor, (imported[0] as { id: string }).id), { userId: P.owner.userId })
    host.push('main', { '.nexgile/features/search.md': '# Search\n' })
    const third = await preview(other)
    expect(statusOf(third.files.filter((f) => f.path.startsWith('.nexgile/features/')))).toEqual({
      'features/Bad_Name.md': 'refused:invalid_name',
      'features/checkout.md': 'refused:name_reserved',
      'features/huge.md': 'refused:too_large',
      'features/search.md': 'new',
    })
    await apply(third.id)
    const live = await w.t.admin`select name, title from spec_documents where project_id = ${other.projectId} and kind = 'feature' and deleted_at is null`
    expect(live).toEqual([{ name: 'search', title: 'Search' }])
  })
})
