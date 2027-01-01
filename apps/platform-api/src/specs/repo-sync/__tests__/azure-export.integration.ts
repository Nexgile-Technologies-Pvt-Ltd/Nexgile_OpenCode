/**
 * RPO-3.2 on PostgreSQL: SPC-13's export to a repository on Azure DevOps and the import from one, through the real connection
 * (created by its route with a service principal, the secret encrypted), `azureHost`, `safeFetch` and the made-up Azure DevOps
 * with a real Git repository. The project and the repository have spaces, an ampersand and an umlaut in their names.
 *
 * - An export makes one commit with every file on a `nexgile/specs/…` branch and one pull request with SPC-13's text; a second
 *   one adds a commit to the branch and updates the text; a push to the branch meanwhile makes a new branch and pull request.
 * - Merged by hand (a merge commit, or one squashed commit), the event of the service hook sets each file's sync state, or the
 *   daily job does without one; abandoned, it closes the export.
 * - Refusals before anything is written: a missing permission by its name, a file someone changed, a sign-in that ended, the kill
 *   switch, a removed repository; a branch policy that is met while writing ends the export with its reason.
 * - A repository of 100 MB files is imported from without one of them being read.
 * - The routes: a Commenter 403, another organisation 404.
 *
 * Run by `bun run test:platform azure-export` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecRepoStatusList } from '@nexgile/platform-client'
import { azurePullRequestEvent } from '../../../../test/fakes/azure-webhook.ts'
import { AZURE_PROJECT, AZURE_REPOSITORY, azureDevOpsWorld, type AzureDevOpsWorld, type ConnectedAzureRepository } from '../../../../test/helpers/azure-devops.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createJobQueue } from '@nexgile/db'
import { JobRegistry } from '../../../jobs/registry.ts'
import { AZURE_WEBHOOK_JOB, registerAzureWebhookJob } from '../../../modules/git/azure-devops/webhooks.ts'
import { InMemoryGitEventBus } from '../../../modules/git/event-bus.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { runExport, startExport, type ExportEnv } from '../export.ts'
import { gitBlobSha } from '../git-host.ts'
import { azureHost } from '../hosts.ts'
import { followOpenHostExports } from '../jobs.ts'
import { lookAtDefaultBranch } from '../pushes.ts'
import { registerRepoSyncPullRequests } from '../webhook.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let az: AzureDevOpsWorld
let app: WorldApp
let collab: CollabService
let stopFlags = () => {}
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const results: string[] = []
const answers: string[] = []

const env = (): ExportEnv => ({
  db: w.t.db,
  events: { audit: w.deps.auditSink },
  maxDocumentBytes: 524_288,
  host: azureHost({ db: w.t.db, gitTokens: az.gitTokens }),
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

interface Made extends ConnectedAzureRepository {
  projectId: string
  key: string
  slug: string
  specId: string
  docs: Record<string, string>
  repositoryId: string
}

let n = 0
async function newProject(options: Parameters<AzureDevOpsWorld['connect']>[3] = {}): Promise<Made> {
  const connected = await az.connect(app, P.owner, A, options)
  const key = `AZ${++n}`
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `Azure export ${n}`, key, description: 'RPO-3.2', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
      const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: 'Login', type: 'feature', flow: 'requirements-first', markdown: { requirements: REQUIREMENTS, design: DESIGN, tasks: TASKS } })
      const connection = await connectRepository(tx, sctx, actor, project.id, { gitRepositoryId: connected.gitRepositoryId })
      return { projectId: project.id, key, specId: spec.id, slug: spec.slug, docs: Object.fromEntries(documents.map((d) => [d.kind, d.id])), repositoryId: connection.id }
    },
    { userId: P.owner.userId },
  )
  return { ...connected, ...made }
}

const start = (m: Made, body: Record<string, unknown> = {}) => startExport(env(), { orgId: A, projectId: m.projectId, actor: { userId: P.editor.userId, source: 'person' }, body: { repositoryId: m.repositoryId, ...body } })
const refused = (m: Made, body: Record<string, unknown> = {}) => start(m, body).then(
  () => {
    throw new Error('not refused')
  },
  (e: { code: string; message: string; details: Record<string, unknown> }) => e,
)
async function exported(m: Made, body: Record<string, unknown> = {}) {
  const { exportId } = await start(m, body)
  await runExport(env(), A, exportId)
  return { id: exportId, ...(await exportRow(exportId)) }
}
async function exportRow(id: string) {
  const [row] = await w.t.admin`select status, step, branch, pr_number as "prNumber", pr_url as "prUrl", commit_sha as "commitSha", error, error_details as "errorDetails" from spec_exports where id = ${id}`
  return row as { status: string; step: string; branch: string; prNumber: number; prUrl: string; commitSha: string; error: string | null; errorDetails: Record<string, unknown> | null }
}
const exportsOf = async (m: Made) => (await w.t.admin`select status, error, error_details as "details" from spec_exports where project_id = ${m.projectId} order by created_at, id`) as Array<Record<string, unknown>>
const markdownOf = async (documentId: string): Promise<string> => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`)[0] as { markdown: string }).markdown
const syncStates = async (m: Made) =>
  (await w.t.admin`select path, base_blob_sha as "blobSha", base_commit_sha as "commitSha" from spec_sync_states where repository_id = ${m.repositoryId} order by path`) as Array<{ path: string; blobSha: string; commitSha: string }>
const show = (m: Made, ref: string, path: string) => new TextDecoder().decode(m.repository.git.blob(m.repository.git.entry(m.repository.git.commitOf(ref)!, path)!.sha))
const filesAt = (m: Made, ref: string) => m.repository.git.tree(m.repository.git.commitOf(ref)!, true)!.filter((e) => e.type === 'blob').map((e) => e.path)
const follow = () => followOpenHostExports(env(), w.t.db, () => true, log.logger)

async function edit(documentId: string, text: string): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'api'))
  const end = Date.now() + 5000
  while ((await markdownOf(documentId)) !== text) {
    if (Date.now() > end) throw new Error('the edit was not materialized')
    await Bun.sleep(20)
  }
}

async function call(on: WorldApp, who: Person, method: string, path: string, body?: unknown) {
  const a = await on.call(who, method, `/api/v1/orgs/${A}${path}`, body)
  answers.push(a.text)
  return a
}
/** An instance of the API with these switches off. */
async function appWithout(...flags: string[]): Promise<{ app: WorldApp; stop(): void }> {
  const service = new FlagService({ env: 'test', source: staticFlagSource(new Map(flags.map((f) => [f, { enabled: false }] as const))), logger: w.deps.logger })
  await service.start()
  return { app: w.app({ deps: { gitTokens: az.gitTokens, flags: service } }), stop: () => service.stop?.() }
}
const reasonOf = (r: { status: number; body: { error: { code: string; details?: { reason?: string; flag?: string } } } }) => [r.status, r.body.error.code, r.body.error.details?.reason ?? r.body.error.details?.flag]

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'azx')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.commenter = c.members.A.viewer
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  collab = await startCollab({ db: w.t.db, config: { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  az = await azureDevOpsWorld(w, { auditSink: w.deps.auditSink, logger: log.logger })
  ;({ app, stop: stopFlags } = await appWithout())
}, 120_000)

afterAll(async () => {
  stopFlags()
  await collab?.close()
  await az?.stop()
  if (w) {
    const texts = [...log.lines, ...answers, app.logs().map((e) => JSON.stringify(e)).join('\n'), JSON.stringify(await w.t.admin`select details from audit_events`), JSON.stringify(await w.t.admin`select payload from jobs`)].join('\n')
    expect(az.secrets.length).toBeGreaterThan(0)
    for (const s of az.secrets) expect(texts.includes(s)).toBe(false)
    // an access token of Entra ID, as the fake makes them, is in none of it either
    expect(texts).not.toMatch(/Bearer |eyJ[\w-]{20}/)
    expect(log.lines.join('\n')).not.toContain('Members sign in')
    await w.close()
  }
}, 60_000)

// clear of the hourly limits of the routes and the exports
beforeEach(() => {
  w.clock.now += 7_201_000
})

describe('an export to a repository on Azure DevOps', () => {
  test("one commit with every file on nexgile/specs/…, one pull request with SPC-13's text; merged by hand, the daily job sets each file's sync state", async () => {
    const m = await newProject()
    const base = m.repository.git.head('main')!
    const { exportId } = await start(m)
    expect(m.repository.git.branches()).toEqual({ main: base })
    await runExport(env(), A, exportId)

    const row = await exportRow(exportId)
    expect(row).toMatchObject({ status: 'opened', step: 'pull_request', error: null })
    expect(row.branch).toMatch(new RegExp(`^nexgile/specs/${m.key.toLowerCase()}-\\d{8}-\\d{4}$`))
    expect(row.prUrl).toBe(`https://dev.azure.com/${m.organisationName}/Fabrikam%20Fiber/_git/Web%20%26%20Shop%20%C3%96sterreich/pullrequest/${row.prNumber}`)
    // one commit on the base branch's head, holding every file byte for byte
    expect(m.repository.git.head(row.branch)).toBe(row.commitSha)
    expect(m.repository.git.count('main', row.branch)).toBe(1)
    const dir = `.nexgile/specs/${m.slug}`
    expect(filesAt(m, row.branch)).toEqual([`${dir}/design.md`, `${dir}/requirements.md`, `${dir}/tasks.md`, `${dir}/workflow.json`, 'README.md'])
    for (const kind of ['requirements', 'design', 'tasks']) expect(show(m, row.branch, `${dir}/${kind}.md`)).toBe(await markdownOf(m.docs[kind]!))
    expect(m.repository.git.commit(row.commitSha)!.message.trim()).toBe(`Specs: update ${m.slug} from Nexgile Specs (export ${exportId})`)
    expect(m.repository.git.head('main')).toBe(base)

    expect(m.repository.pullRequests).toHaveLength(1)
    const pr = m.repository.pullRequests[0]!
    expect(pr).toMatchObject({ id: row.prNumber, source: row.branch, target: 'main', status: 'active', draft: false, title: `Specs: ${m.slug}` })
    expect(pr.description).toContain(`Exported from Nexgile Specs: project [Azure export ${n} (${m.key})](https://app.nexgile.test/o/${c.orgA.slug}/specs/${m.key}), export \`${exportId}\`.`)
    expect(pr.description).toContain(`- \`${dir}/requirements.md\` (revision`)
    expect(pr.description).not.toContain(P.owner.email)
    const [audit] = await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.repo.exported' and target_id = ${exportId}`
    expect(audit).toMatchObject({ details: { status: 'opened', files: 4, specs: 1, pr_number: row.prNumber } })
    expect(results.at(-1)).toBe('opened/azure_devops')
    const status = await call(app, P.editor, 'GET', `/specs/${m.specId}/repo-status`)
    expect(SpecRepoStatusList.parse(status.body).repositories[0]).toMatchObject({ repository: `${m.organisationName}/${AZURE_PROJECT}/${AZURE_REPOSITORY}`, provider: 'azure_devops', removed: false, lastExport: { id: exportId, status: 'opened', pullRequest: { number: row.prNumber, url: row.prUrl } } })

    // still open: nothing changes; then a person completes it
    expect(await follow()).toMatchObject({ merged: 0, unread: 0 })
    expect(m.repository.complete(row.prNumber)).toBe(true)
    const merge = m.repository.git.head('main')!
    expect(await follow()).toMatchObject({ merged: 1, unread: 0 })
    expect((await exportRow(exportId)).status).toBe('merged')
    const states = await syncStates(m)
    expect(states.map((s) => s.path)).toEqual([`${dir}/design.md`, `${dir}/requirements.md`, `${dir}/tasks.md`])
    for (const s of states) expect([s.commitSha, s.blobSha]).toEqual([merge, gitBlobSha(show(m, merge, s.path))])
    expect((await follow()).merged).toBe(0)
  })

  test('a second export while the pull request is open adds a commit to its branch and updates it; a push to the branch makes a new one', async () => {
    const m = await newProject()
    const one = await exported(m)
    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nA sign-in page with a remember-me box.\n')
    const two = await exported(m)
    expect(two).toMatchObject({ status: 'updated', prNumber: one.prNumber, prUrl: one.prUrl, branch: one.branch })
    expect(m.repository.git.count(one.commitSha, two.commitSha)).toBe(1)
    expect(m.repository.git.isAncestor(one.commitSha, two.commitSha)).toBe(true)
    expect(show(m, one.branch, `.nexgile/specs/${m.slug}/design.md`)).toContain('remember-me box')
    expect(m.repository.pullRequests).toHaveLength(1)
    expect(m.repository.pullRequests[0]!.description).toContain(two.id)
    expect((await exportRow(one.id)).status).toBe('closed')

    // someone pushes to the export branch: the next export does not write over it
    const theirs = m.repository.write(one.branch, { 'fix.md': 'A fix by someone else\n' })
    await edit(m.docs.tasks!, TASKS.replace('- [ ]', '- [x]'))
    const three = await exported(m)
    expect(three.status).toBe('opened')
    expect([three.branch === one.branch, three.prNumber === one.prNumber]).toEqual([false, false])
    expect(m.repository.git.head(one.branch)).toBe(theirs)
    expect(m.repository.pullRequests.map((p) => [p.source, p.status])).toEqual([[one.branch, 'active'], [three.branch, 'active']])
  })

  test('completed as one squashed commit with its branch deleted: the sync states are of that commit; abandoned: the export is closed', async () => {
    const m = await newProject()
    const row = await exported(m)
    m.repository.write('main', { 'other.txt': 'on main meanwhile\n' })
    expect(m.repository.complete(row.prNumber, { squash: true, deleteSource: true })).toBe(true)
    expect(m.repository.git.head(row.branch)).toBeNull()
    expect(await follow()).toMatchObject({ merged: 1, unread: 0 })
    const head = m.repository.git.head('main')!
    expect((await syncStates(m)).map((s) => s.commitSha)).toEqual([head, head, head])

    const other = await newProject()
    const left = await exported(other)
    other.repository.abandon(left.prNumber)
    expect(await follow()).toMatchObject({ merged: 0, closed: 1 })
    expect((await exportRow(left.id)).status).toBe('closed')
    expect(await syncStates(other)).toEqual([])
  })

  test('with a service hook the event does it at once: completed sets the sync states, abandoned closes the export, and another pull request changes nothing', async () => {
    const bus = new InMemoryGitEventBus()
    const registry = new JobRegistry()
    registerAzureWebhookJob(registry, () => ({ ...az.gitTokens, enabled: () => true }), () => bus)
    const remove = registerRepoSyncPullRequests({ bus, db: w.t.db, logger: log.logger })
    const queue = createJobQueue(w.t.db)
    const work = async () => {
      for (const job of await queue.claim('azure-export-test', [AZURE_WEBHOOK_JOB], 20, 60)) {
        await registry.get(AZURE_WEBHOOK_JOB)!.handler(job.payload, { jobId: job.id, kind: AZURE_WEBHOOK_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) })
        await queue.complete(job.id, 'azure-export-test')
      }
    }
    try {
      const m = await newProject()
      const row = await exported(m)
      const send = await az.hook(app, P.owner, A, m.installationId)
      const pr = m.repository.pullRequests[0]!
      // somebody else's, completed
      m.repository.write('other', { 'other.txt': 'x\n' }, { from: 'main' })
      const other = m.repository.pullRequest({ source: 'other', title: 'Another change' })
      expect(m.repository.complete(other.id)).toBe(true)
      expect(await send(azurePullRequestEvent('updated', m.repository, other))).toBe(202)
      // a vote on the export's own
      expect(await send(azurePullRequestEvent('updated', m.repository, pr))).toBe(202)
      await work()
      expect((await exportRow(row.id)).status).toBe('opened')
      expect(m.repository.complete(pr.id, { squash: true, deleteSource: true })).toBe(true)
      expect(await send(azurePullRequestEvent('updated', m.repository, pr))).toBe(202)
      await work()
      expect((await exportRow(row.id)).status).toBe('merged')
      const head = m.repository.git.head('main')!
      expect((await syncStates(m)).map((s) => s.commitSha)).toEqual([head, head, head])

      const next = await newProject()
      const left = await exported(next)
      const tell = await az.hook(app, P.owner, A, next.installationId)
      next.repository.abandon(left.prNumber)
      expect(await tell(azurePullRequestEvent('updated', next.repository, next.repository.pullRequests[0]!))).toBe(202)
      await work()
      expect((await exportRow(left.id)).status).toBe('closed')
      expect(await syncStates(next)).toEqual([])
    } finally {
      remove()
    }
  })
})

describe('refusals', () => {
  test('a permission that is missing is named before anything is written: contribute, then contribute to pull requests', async () => {
    const m = await newProject()
    const branches = m.repository.git.branches()
    m.repository.denyPush.add(m.clientId)
    const push = await refused(m)
    expect([push.code, push.details.reason, push.details.scope]).toEqual(['conflict', 'azure_devops_permission_missing', 'Contribute'])
    m.repository.denyPush.clear()
    m.repository.denyPullRequests.add(m.clientId)
    const requests = await refused(m)
    expect([requests.details.reason, requests.details.scope]).toEqual(['azure_devops_permission_missing', 'Contribute to pull requests'])
    expect(m.repository.git.branches()).toEqual(branches)
    expect(m.repository.pullRequests).toEqual([])
    expect((await exportsOf(m)).map((e) => [e.status, e.error, e.details])).toEqual(['Contribute', 'Contribute to pull requests'].map((scope) => ['failed', 'conflict', { reason: 'azure_devops_permission_missing', scope, step: 'queued' }]))
    expect(results.at(-1)).toBe('failed/azure_devops')
    // given: the same export works
    m.repository.denyPullRequests.clear()
    expect((await exported(m)).status).toBe('opened')
  })

  test('a file that someone changed there, a sign-in that ended, the kill switch and a removed repository: refused, nothing written', async () => {
    const m = await newProject()
    const path = `.nexgile/specs/${m.slug}/requirements.md`
    m.repository.write('main', { [path]: '# Theirs\n' })
    const branches = m.repository.git.branches()
    const changed = await refused(m)
    expect([changed.code, changed.details.paths]).toEqual(['repository_changed', [path]])

    const off = await appWithout('cloud.azure_devops')
    az.asked()
    const blocked = await call(off.app, P.editor, 'POST', `/spec-projects/${m.projectId}/exports`, { repositoryId: m.repositoryId, overwriteRepositoryChanges: true })
    expect(reasonOf(blocked)).toEqual([403, 'feature_disabled', 'cloud.azure_devops'])
    off.stop()
    await w.t.admin`update git_token_credentials set state = 'expired' where installation_id = ${m.installationId}`
    const ended = await refused(m, { overwriteRepositoryChanges: true })
    expect([ended.code, ended.details.reason, ended.details.cause]).toEqual(['conflict', 'azure_devops_access_unavailable', 'credential_expired'])
    // neither asked Azure DevOps anything
    expect(az.asked()).toEqual([])
    await w.t.admin`update git_token_credentials set state = 'valid' where installation_id = ${m.installationId}`
    await w.t.admin`update repositories set removed_at = ${new Date(w.clock.now)} where id = ${m.gitRepositoryId}`
    const removed = await refused(m, { overwriteRepositoryChanges: true })
    expect([removed.details.reason, removed.message]).toEqual(['repository_removed', 'The repository was removed from the Azure DevOps connection.'])
    expect(m.repository.git.branches()).toEqual(branches)
    expect(m.repository.pullRequests).toEqual([])
  })

  test('a repository that was deleted at Azure DevOps is said to be gone, for an export and an import, and not to have no branch', async () => {
    const m = await newProject()
    const branch = await refused(m, { baseBranch: 'release/9' })
    expect([branch.code, branch.details]).toEqual(['not_found', { reason: 'base_branch_not_found', branch: 'release/9' }])
    m.organisation.removeRepository(AZURE_PROJECT, AZURE_REPOSITORY)
    const gone = await refused(m)
    expect([gone.code, gone.details]).toEqual(['conflict', { reason: 'repository_not_there', provider: 'azure_devops', hostStatus: 404 }])
    const looked = await call(app, P.owner, 'POST', `/spec-projects/${m.projectId}/imports`, { repositoryId: m.repositoryId })
    expect([looked.status, looked.body.error.details.reason]).toEqual([409, 'repository_not_there'])
  })

  test('the commit is there and its answer is lost: the next try goes on with it, on a new branch and on that of an open pull request', async () => {
    const m = await newProject()
    const branches = () => Object.keys(m.repository.git.branches()).length
    const before = branches()
    const run = async () => {
      const { exportId } = await start(m)
      az.server.fail({ method: 'POST', path: /\/pushes/ }, { kind: 'cut', afterBytes: 0 })
      for (let attempt = 1; (await exportRow(exportId)).status === 'running' && attempt < 5; attempt += 1, w.clock.now += 60_000) await runExport(env(), A, exportId, { attempt, maxAttempts: 5 } as never).catch(() => {})
      az.server.clearFaults()
      return exportRow(exportId)
    }
    const one = await run()
    expect(one.status).toBe('opened')
    expect([branches(), m.repository.git.count('main', one.branch), m.repository.git.head(one.branch)]).toEqual([before + 1, 1, one.commitSha])
    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nA sign-in page with a remember-me box.\n')
    const two = await run()
    expect(two).toMatchObject({ status: 'updated', prNumber: one.prNumber, branch: one.branch })
    expect([branches(), m.repository.git.count('main', one.branch), m.repository.git.head(one.branch)]).toEqual([before + 1, 2, two.commitSha])
    expect(m.repository.pullRequests).toHaveLength(1)
    expect(show(m, one.branch, `.nexgile/specs/${m.slug}/design.md`)).toContain('remember-me box')
  })

  test('Azure DevOps is down or limits calls while the export runs: the job tries again, and one pull request comes out of it', async () => {
    const m = await newProject()
    const { exportId } = await start(m)
    az.server.fail({ method: 'POST', path: /\/pushes/ }, { kind: 'status', status: 503 })
    const jobEnv = env()
    const attempt = (k: number) => runExport(jobEnv, A, exportId, { attempt: k, maxAttempts: 5 } as never)
    expect((await attempt(1).catch((e: unknown) => e as Error))).toBeInstanceOf(Error)
    expect((await exportRow(exportId)).status).toBe('running')
    // a minute later: it did what it was asked, and its answer got lost
    w.clock.now += 60_000
    az.server.fail({ method: 'POST', path: /\/pullrequests\?/ }, { kind: 'cut', afterBytes: 0 })
    await attempt(2).catch(() => {})
    await attempt(3)
    const row = await exportRow(exportId)
    expect(row.status).toBe('opened')
    expect(m.repository.pullRequests.map((p) => p.id)).toEqual([row.prNumber])
    expect(m.repository.git.count('main', row.branch)).toBe(1)
    az.server.clearFaults()
  })
})

describe('an import from a repository on Azure DevOps', () => {
  type File = { path: string; status: string; reason: string | null }
  const planOf = (files: File[]) => Object.fromEntries(files.map((f) => [f.path, f.reason ? `${f.status}:${f.reason}` : f.status]))
  const preview = (m: Made, body: Record<string, unknown> = {}, who: Person = P.owner, on: WorldApp = app) => call(on, who, 'POST', `/spec-projects/${m.projectId}/imports`, { repositoryId: m.repositoryId, ...body })

  test('exported specs come back unchanged; then a file changed there, a new spec and a conflict', async () => {
    const m = await newProject()
    const dir = `.nexgile/specs/${m.slug}`
    m.repository.complete((await exported(m)).prNumber)
    await follow()
    const same = await preview(m)
    expect(same.status).toBe(201)
    expect(planOf(same.body.files)).toEqual({ [`${dir}/design.md`]: 'unchanged', [`${dir}/requirements.md`]: 'unchanged', [`${dir}/tasks.md`]: 'unchanged', [`${dir}/workflow.json`]: 'unchanged' })

    await edit(m.docs.design!, DESIGN.replace('A sign-in page.', 'A sign-in page with a logo.'))
    const commit = m.repository.write('main', {
      [`${dir}/tasks.md`]: TASKS.replace('- [ ] 1.', '- [x] 1.'),
      [`${dir}/design.md`]: DESIGN.replace('A sign-in page.', 'A sign-in dialog.'),
      '.nexgile/specs/sign-out/requirements.md': REQUIREMENTS.replace('Members sign in.', 'Members sign out.'),
      'src/index.ts': 'export {}\n',
    })
    const plan = await preview(m)
    expect([plan.status, plan.body.commitSha]).toEqual([201, commit])
    expect(planOf(plan.body.files)).toEqual({ [`${dir}/design.md`]: 'conflict', [`${dir}/requirements.md`]: 'unchanged', [`${dir}/tasks.md`]: 'tasks_status_only', [`${dir}/workflow.json`]: 'unchanged', '.nexgile/specs/sign-out/requirements.md': 'new' })
    const done = await call(app, P.owner, 'POST', `/spec-imports/${plan.body.id}/apply`, { resolutions: { [`${dir}/design.md`]: { take: 'theirs' } } })
    expect([done.status, done.body.status]).toEqual([200, 'applied'])
    expect(await markdownOf(m.docs.design!)).toContain('A sign-in dialog.')
    expect(await markdownOf(m.docs.tasks!)).toContain('- [x] 1. Add the sign-in page')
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
      const row = await exported(m, { includeProjectDocuments: true })
      expect([row.status, row.error]).toEqual(['opened', null])
      m.repository.complete(row.prNumber)
      await follow()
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
    m.repository.write('main', { 'GATEWAY.md': theirs })
    expect(await lookAtDefaultBranch(env(), A, m.projectId, m.repositoryId)).toEqual(['GATEWAY.md'])
    expect(await changedThere()).toEqual(['GATEWAY.md'])
    expect((await refused(m, { includeProjectDocuments: true })).details).toMatchObject({ paths: ['GATEWAY.md'], choices: ['import_first', 'overwrite'] })
    const plan = await preview(m)
    expect(plan.body.files.filter((f: { status: string }) => f.status !== 'unchanged').map((f: { path: string; status: string }) => [f.path, f.status])).toEqual([['GATEWAY.md', 'fast_forward']])
    expect((await call(app, P.owner, 'POST', `/spec-imports/${plan.body.id}/apply`, {})).body.status).toBe('applied')
    expect(await markdownOf(gateway)).toBe(theirs)
    expect(await changedThere()).toEqual([])
  })

  test('a branch and a commit are read by their names; one that is not there is said', async () => {
    const m = await newProject()
    const commit = m.repository.write('specs/import&Öl', { '.nexgile/specs/one/requirements.md': REQUIREMENTS })
    expect((await preview(m)).body.files).toEqual([])
    for (const ref of ['specs/import&Öl', commit]) {
      const r = await preview(m, { ref })
      expect([r.status, r.body.commitSha, planOf(r.body.files)]).toEqual([201, commit, { '.nexgile/specs/one/requirements.md': 'new' }])
    }
    expect(reasonOf(await preview(m, { ref: 'no-such-branch' }))).toEqual([404, 'not_found', 'ref_not_found'])
  })

  test('files that are too large are refused by their size, and none of them is read; the rest is imported', async () => {
    const m = await newProject()
    const dir = '.nexgile/specs/big'
    m.repository.write('main', {
      [`${dir}/requirements.md`]: REQUIREMENTS,
      [`${dir}/design.md`]: `# Design Document\n\n${'x'.repeat(100 * 1024 * 1024)}\n`,
      'assets/film.bin': 'y'.repeat(100 * 1024 * 1024),
    })
    const [design, film] = [`${dir}/design.md`, 'assets/film.bin'].map((p) => m.repository.git.entry(m.repository.git.head('main')!, p)!.sha)
    az.asked()
    const r = await preview(m)
    expect([r.status, planOf(r.body.files)]).toEqual([201, { [`${dir}/requirements.md`]: 'new', [`${dir}/design.md`]: 'refused:too_large' }])
    const asked = az.asked()
    expect(asked.length).toBeGreaterThan(1)
    for (const one of asked) for (const big of [design!, film!, 'film.bin', 'design.md']) expect(one).not.toContain(big)
  })

  test('a limit, no answer, a refused sign-in and the switches: refused with the reason, nothing recorded; roles', async () => {
    const m = await newProject()
    m.repository.write('main', { '.nexgile/specs/one/requirements.md': REQUIREMENTS })
    const devops = { host: 'dev.azure.com', times: Number.POSITIVE_INFINITY }
    az.server.fail(devops, { kind: 'status', status: 429, retryAfter: 120 })
    expect(reasonOf(await preview(m))).toEqual([503, 'unavailable', 'azure_devops_rate_limited'])
    az.server.clearFaults()
    // the wait that it asked for holds for the whole process
    az.asked()
    expect(reasonOf(await preview(m))).toEqual([503, 'unavailable', 'azure_devops_rate_limited'])
    expect(az.asked()).toEqual([])
    w.clock.now += 121_000
    az.server.fail(devops, { kind: 'status', status: 500 })
    expect(reasonOf(await preview(m))).toEqual([503, 'unavailable', 'azure_devops_unavailable'])
    az.server.clearFaults()
    m.organisation.removeUser(m.clientId)
    expect(reasonOf(await preview(m))).toEqual([409, 'conflict', 'azure_devops_access_unavailable'])
    m.organisation.user(m.clientId, { projects: { [AZURE_PROJECT]: 'contributor' } })
    expect(await w.t.admin`select 1 from spec_imports where project_id = ${m.projectId}`).toHaveLength(0)

    const ok = await preview(m)
    expect(ok.status).toBe(201)
    for (const flag of ['cloud.azure_devops', 'specs.repo_sync']) {
      const off = await appWithout(flag)
      expect(reasonOf(await preview(m, {}, P.owner, off.app))).toEqual([403, 'feature_disabled', flag])
      expect(reasonOf(await call(off.app, P.owner, 'POST', `/spec-imports/${ok.body.id}/apply`, {}))).toEqual([403, 'feature_disabled', flag])
      off.stop()
    }
    expect((await preview(m, {}, P.editor)).status).toBe(403)
    expect((await preview(m, {}, P.outsider)).status).toBe(404)
    const exports = `/spec-projects/${m.projectId}/exports`
    expect((await call(app, P.commenter, 'POST', exports, { repositoryId: m.repositoryId })).status).toBe(403)
    expect((await call(app, P.outsider, 'POST', exports, { repositoryId: m.repositoryId })).status).toBe(404)
    // this world has no GitHub App: an export to Azure DevOps does not need one
    expect((await call(app, P.editor, 'POST', exports, { repositoryId: m.repositoryId })).status).toBe(202)
  })
})
