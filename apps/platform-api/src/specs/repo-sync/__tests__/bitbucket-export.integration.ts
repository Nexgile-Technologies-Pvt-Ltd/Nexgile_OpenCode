/**
 * RPO-4 on PostgreSQL: SPC-13's export to a repository on Bitbucket Cloud and the import from one, through the real connection
 * (created by its route with an access token, encrypted), `bitbucketHost`, `safeFetch` and the made-up Bitbucket with a real
 * Git repository.
 *
 * - An export makes one commit with every file on a `nexgile/specs/…` branch and one pull request with SPC-13's text; a second
 *   one adds a commit to the branch and updates the text; a push to the branch meanwhile makes a new branch and pull request.
 * - Merged by hand (a merge commit, or one squashed commit), the daily job sets each file's sync state; declined, it closes the
 *   export.
 * - Refusals before anything is written: a missing scope by its name, a file someone changed, a token that ended, the kill
 *   switch, a removed repository; a branch that takes no push ends the export with Bitbucket's reason.
 * - A limit: a short wait is waited out, a long one is said, and nothing is asked until it is over.
 * - A file of 100 MB beside the specs is never asked for, and one among them is refused by its size.
 * - The routes: a Commenter 403, another organisation 404.
 *
 * Run by `bun run test:platform bitbucket-export` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecRepoStatusList } from '@nexgile/platform-client'
import { bitbucketWorld, type BitbucketWorld, type ConnectedBitbucketRepository, type ConnectedServerRepository } from '../../../../test/helpers/bitbucket.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { runExport, startExport, type ExportEnv } from '../export.ts'
import { gitBlobSha } from '../git-host.ts'
import { bitbucketHost } from '../hosts.ts'
import { followOpenHostExports } from '../jobs.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let bb: BitbucketWorld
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
  host: bitbucketHost({ db: w.t.db, gitTokens: bb.gitTokens }),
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

interface OfProject {
  projectId: string
  key: string
  slug: string
  specId: string
  docs: Record<string, string>
  repositoryId: string
}
type Made = ConnectedBitbucketRepository & OfProject
type MadeOnServer = ConnectedServerRepository & OfProject

let n = 0
const newProject = async (options: Parameters<BitbucketWorld['connect']>[3] = {}): Promise<Made> => projectWith(await bb.connect(app, P.owner, A, options))
const newProjectOnServer = async (options: Parameters<BitbucketWorld['connectServer']>[3] = {}): Promise<MadeOnServer> => projectWith(await bb.connectServer(app, P.owner, A, options))

async function projectWith<T extends ConnectedBitbucketRepository | ConnectedServerRepository>(connected: T): Promise<T & OfProject> {
  const key = `BB${++n}`
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `Bitbucket export ${n}`, key, description: 'RPO-4', visibility: 'private' })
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

const start = (m: Made | MadeOnServer, body: Record<string, unknown> = {}) => startExport(env(), { orgId: A, projectId: m.projectId, actor: { userId: P.editor.userId, source: 'person' }, body: { repositoryId: m.repositoryId, ...body } })
const refused = (m: Made | MadeOnServer, body: Record<string, unknown> = {}) => start(m, body).then(
  () => {
    throw new Error('not refused')
  },
  (e: { code: string; message: string; details: Record<string, unknown> }) => e,
)
async function exported(m: Made | MadeOnServer, body: Record<string, unknown> = {}) {
  const { exportId } = await start(m, body)
  await runExport(env(), A, exportId)
  return { id: exportId, ...(await exportRow(exportId)) }
}
async function exportRow(id: string) {
  const [row] = await w.t.admin`select status, step, branch, pr_number as "prNumber", pr_url as "prUrl", commit_sha as "commitSha", error, error_details as "errorDetails" from spec_exports where id = ${id}`
  return row as { status: string; step: string; branch: string; prNumber: number; prUrl: string; commitSha: string; error: string | null; errorDetails: Record<string, unknown> | null }
}
const exportsOf = async (m: Made | MadeOnServer) => (await w.t.admin`select status, error, error_details as "details" from spec_exports where project_id = ${m.projectId} order by created_at, id`) as Array<Record<string, unknown>>
const markdownOf = async (documentId: string): Promise<string> => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`)[0] as { markdown: string }).markdown
const syncStates = async (m: Made | MadeOnServer) =>
  (await w.t.admin`select path, base_blob_sha as "blobSha", base_commit_sha as "commitSha" from spec_sync_states where repository_id = ${m.repositoryId} order by path`) as Array<{ path: string; blobSha: string; commitSha: string }>
const show = (m: Made | MadeOnServer, ref: string, path: string) => new TextDecoder().decode(m.repository.git.blob(m.repository.git.entry(m.repository.git.commitOf(ref)!, path)!.sha))
const filesAt = (m: Made | MadeOnServer, ref: string) => m.repository.git.tree(m.repository.git.commitOf(ref)!, true)!.filter((e) => e.type === 'blob').map((e) => e.path)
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
  const service = new FlagService({ env: 'test', source: staticFlagSource(new Map<string, { enabled: boolean; percent?: number }>([['cloud.bitbucket', { enabled: true, percent: 100 }], ...flags.map((f) => [f, { enabled: false }] as const)])), logger: w.deps.logger })
  await service.start()
  return { app: w.app({ deps: { gitTokens: bb.gitTokens, flags: service } }), stop: () => service.stop?.() }
}
const reasonOf = (r: { status: number; body: { error: { code: string; details?: { reason?: string; flag?: string } } } }) => [r.status, r.body.error.code, r.body.error.details?.reason ?? r.body.error.details?.flag]

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'bbx')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.commenter = c.members.A.viewer
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  collab = await startCollab({ db: w.t.db, config: { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  bb = await bitbucketWorld(w, { auditSink: w.deps.auditSink, logger: log.logger })
  ;({ app, stop: stopFlags } = await appWithout())
}, 120_000)

afterAll(async () => {
  stopFlags()
  await collab?.close()
  await bb?.stop()
  if (w) {
    const texts = [...log.lines, ...answers, app.logs().map((e) => JSON.stringify(e)).join('\n'), JSON.stringify(await w.t.admin`select details from audit_events`), JSON.stringify(await w.t.admin`select payload from jobs`)].join('\n')
    expect(bb.secrets.length).toBeGreaterThan(0)
    for (const s of bb.secrets) expect(texts.includes(s)).toBe(false)
    expect(texts).not.toMatch(/Bearer |x-token-auth:/)
    expect(log.lines.join('\n')).not.toContain('Members sign in')
    await w.close()
  }
}, 60_000)

// clear of the hourly limits of the routes and the exports
beforeEach(() => {
  w.clock.now += 7_201_000
})

describe('an export to a repository on Bitbucket Cloud', () => {
  test("one commit with every file on nexgile/specs/…, one pull request with SPC-13's text; merged by hand, the daily job sets each file's sync state", async () => {
    const m = await newProject()
    const base = m.repository.git.head('main')!
    const { exportId } = await start(m)
    expect(m.repository.git.branches()).toEqual({ main: base })
    await runExport(env(), A, exportId)

    const row = await exportRow(exportId)
    expect(row).toMatchObject({ status: 'opened', step: 'pull_request', error: null })
    expect(row.branch).toMatch(new RegExp(`^nexgile/specs/${m.key.toLowerCase()}-\\d{8}-\\d{4}$`))
    expect(row.prUrl).toBe(`https://bitbucket.org/${m.fullName}/pull-requests/${row.prNumber}`)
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
    expect(pr).toMatchObject({ id: row.prNumber, source: row.branch, destination: 'main', state: 'OPEN', draft: false, title: `Specs: ${m.slug}` })
    expect(pr.description).toContain(`Exported from Nexgile Specs: project [Bitbucket export ${n} (${m.key})](https://app.nexgile.test/o/${c.orgA.slug}/specs/${m.key}), export \`${exportId}\`.`)
    expect(pr.description).toContain(`- \`${dir}/requirements.md\` (revision`)
    expect(pr.description).not.toContain(P.owner.email)
    const [audit] = await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.repo.exported' and target_id = ${exportId}`
    expect(audit).toMatchObject({ details: { status: 'opened', files: 4, specs: 1, pr_number: row.prNumber } })
    expect(results.at(-1)).toBe('opened/bitbucket')
    const status = await call(app, P.editor, 'GET', `/specs/${m.specId}/repo-status`)
    expect(SpecRepoStatusList.parse(status.body).repositories[0]).toMatchObject({ repository: m.fullName, provider: 'bitbucket', removed: false, lastExport: { id: exportId, status: 'opened', pullRequest: { number: row.prNumber, url: row.prUrl } } })

    // still open: nothing changes; then a person merges it
    expect(await follow()).toMatchObject({ merged: 0, unread: 0 })
    expect(m.repository.merge(row.prNumber)).toBe(true)
    const merge = m.repository.git.head('main')!
    expect(await follow()).toMatchObject({ merged: 1, unread: 0 })
    expect((await exportRow(exportId)).status).toBe('merged')
    const states = await syncStates(m)
    expect(states.map((s) => s.path)).toEqual([`${dir}/design.md`, `${dir}/requirements.md`, `${dir}/tasks.md`])
    for (const s of states) expect([s.commitSha, s.blobSha]).toEqual([merge, gitBlobSha(show(m, merge, s.path))])
    expect((await follow()).merged).toBe(0)
  })

  test('a second export while the pull request is open adds a commit to its branch, updates it and keeps its reviewers; a push to the branch makes a new one', async () => {
    const m = await newProject()
    const one = await exported(m)
    const reviewer = bb.fake.person('Rita Example')
    m.repository.pullRequests[0]!.reviewers.push(reviewer)
    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nA sign-in page with a remember-me box.\n')
    const two = await exported(m)
    expect(two).toMatchObject({ status: 'updated', prNumber: one.prNumber, prUrl: one.prUrl, branch: one.branch })
    expect(m.repository.git.count(one.commitSha, two.commitSha)).toBe(1)
    expect(m.repository.git.isAncestor(one.commitSha, two.commitSha)).toBe(true)
    expect(show(m, one.branch, `.nexgile/specs/${m.slug}/design.md`)).toContain('remember-me box')
    expect(m.repository.pullRequests).toHaveLength(1)
    expect(m.repository.pullRequests[0]!.description).toContain(two.id)
    expect(m.repository.pullRequests[0]!.reviewers).toEqual([reviewer])
    expect((await exportRow(one.id)).status).toBe('closed')

    // someone pushes to the export branch: the next export does not write over it
    const theirs = m.repository.write(one.branch, { 'fix.md': 'A fix by someone else\n' })
    await edit(m.docs.tasks!, TASKS.replace('- [ ]', '- [x]'))
    const three = await exported(m)
    expect(three.status).toBe('opened')
    expect([three.branch === one.branch, three.prNumber === one.prNumber]).toEqual([false, false])
    expect(m.repository.git.head(one.branch)).toBe(theirs)
    expect(m.repository.pullRequests.map((p) => [p.source, p.state])).toEqual([[one.branch, 'OPEN'], [three.branch, 'OPEN']])
  })

  test('merged as one squashed commit with its branch deleted: the sync states are of that commit; declined: the export is closed', async () => {
    const m = await newProject()
    const row = await exported(m)
    m.repository.write('main', { 'other.txt': 'on main meanwhile\n' })
    expect(m.repository.merge(row.prNumber, { squash: true })).toBe(true)
    m.repository.git.setRef(`refs/heads/${row.branch}`, null, row.commitSha)
    expect(m.repository.git.head(row.branch)).toBeNull()
    expect(await follow()).toMatchObject({ merged: 1, unread: 0 })
    const head = m.repository.git.head('main')!
    expect((await syncStates(m)).map((s) => s.commitSha)).toEqual([head, head, head])

    const other = await newProject()
    const left = await exported(other)
    other.repository.decline(left.prNumber)
    expect(await follow()).toMatchObject({ merged: 0, closed: 1 })
    expect((await exportRow(left.id)).status).toBe('closed')
    expect(await syncStates(other)).toEqual([])
  })
})

describe('refusals', () => {
  test('a scope that is missing is named before anything is written: to write, then to open pull requests', async () => {
    const m = await newProject({ scopes: ['repository', 'pullrequest'] })
    const branches = m.repository.git.branches()
    const push = await refused(m)
    expect([push.code, push.details.reason, push.details.scope]).toEqual(['conflict', 'bitbucket_scope_missing', 'repository:write'])
    bb.fake.token(m.token, { kind: 'workspace', target: m.workspace.slug, scopes: ['repository:write', 'pullrequest'] })
    const requests = await refused(m)
    expect([requests.details.reason, requests.details.scope]).toEqual(['bitbucket_scope_missing', 'pullrequest:write'])
    expect(m.repository.git.branches()).toEqual(branches)
    expect(m.repository.pullRequests).toEqual([])
    expect((await exportsOf(m)).map((e) => [e.status, e.error, e.details])).toEqual(['repository:write', 'pullrequest:write'].map((scope) => ['failed', 'conflict', { reason: 'bitbucket_scope_missing', scope, step: 'queued' }]))
    expect(results.at(-1)).toBe('failed/bitbucket')
    // given: the same export works
    bb.fake.token(m.token, { kind: 'workspace', target: m.workspace.slug, scopes: ['repository:write', 'pullrequest:write'] })
    expect((await exported(m)).status).toBe('opened')
  })

  test('a file that someone changed there, a token that ended or was revoked, the kill switch and a removed repository: refused, nothing written', async () => {
    const m = await newProject()
    const path = `.nexgile/specs/${m.slug}/requirements.md`
    m.repository.write('main', { [path]: '# Theirs\n' })
    const branches = m.repository.git.branches()
    const changed = await refused(m)
    expect([changed.code, changed.details.paths]).toEqual(['repository_changed', [path]])

    const off = await appWithout('cloud.bitbucket')
    bb.asked()
    const blocked = await call(off.app, P.editor, 'POST', `/spec-projects/${m.projectId}/exports`, { repositoryId: m.repositoryId, overwriteRepositoryChanges: true })
    expect(reasonOf(blocked)).toEqual([403, 'feature_disabled', 'cloud.bitbucket'])
    off.stop()
    await w.t.admin`update git_token_credentials set state = 'expired' where installation_id = ${m.installationId}`
    const ended = await refused(m, { overwriteRepositoryChanges: true })
    expect([ended.code, ended.details.reason, ended.details.cause]).toEqual(['conflict', 'bitbucket_access_unavailable', 'credential_expired'])
    // neither asked Bitbucket anything
    expect(bb.asked()).toEqual([])
    await w.t.admin`update git_token_credentials set state = 'valid' where installation_id = ${m.installationId}`
    bb.fake.revoke(m.token)
    const revoked = await refused(m, { overwriteRepositoryChanges: true })
    expect([revoked.code, revoked.details.reason, revoked.details.cause]).toEqual(['conflict', 'bitbucket_access_unavailable', 'token_refused'])
    await w.t.admin`update repositories set removed_at = ${new Date(w.clock.now)} where id = ${m.gitRepositoryId}`
    const removed = await refused(m, { overwriteRepositoryChanges: true })
    expect([removed.details.reason, removed.message]).toEqual(['repository_removed', 'The repository was removed from the Bitbucket connection.'])
    expect(m.repository.git.branches()).toEqual(branches)
    expect(m.repository.pullRequests).toEqual([])
  })

  test('a repository that was deleted at Bitbucket is said to be gone, and not that a rule refuses the change', async () => {
    const m = await newProject()
    m.workspace.removeRepository(m.repository.slug)
    const gone = await refused(m)
    expect([gone.code, gone.details]).toEqual(['conflict', { reason: 'repository_not_there', provider: 'bitbucket', hostStatus: 404 }])
  })

  test('the commit is there and its answer is lost: the next try goes on with it, on a new branch and on that of an open pull request', async () => {
    const m = await newProject()
    const branches = () => Object.keys(m.repository.git.branches()).length
    const before = branches()
    const run = async () => {
      const { exportId } = await start(m)
      bb.server.fail({ method: 'POST', path: /\/src$/ }, { kind: 'cut', afterBytes: 0 })
      for (let attempt = 1; (await exportRow(exportId)).status === 'running' && attempt < 5; attempt += 1, w.clock.now += 60_000) await runExport(env(), A, exportId, { attempt, maxAttempts: 5 } as never).catch(() => {})
      bb.server.clearFaults()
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

  test('Bitbucket is down or limits calls while the export runs: the job tries again, and one pull request comes out of it', async () => {
    const m = await newProject()
    const { exportId } = await start(m)
    bb.server.fail({ method: 'POST', path: /\/src$/ }, { kind: 'status', status: 503 })
    const jobEnv = env()
    const attempt = (k: number) => runExport(jobEnv, A, exportId, { attempt: k, maxAttempts: 5 } as never)
    expect((await attempt(1).catch((e: unknown) => e as Error))).toBeInstanceOf(Error)
    expect((await exportRow(exportId)).status).toBe('running')
    // a minute later: it did what it was asked, and its answer got lost
    w.clock.now += 60_000
    bb.server.fail({ method: 'POST', path: /\/pullrequests$/ }, { kind: 'cut', afterBytes: 0 })
    await attempt(2).catch(() => {})
    await attempt(3)
    const row = await exportRow(exportId)
    expect(row.status).toBe('opened')
    expect(m.repository.pullRequests.map((p) => p.id)).toEqual([row.prNumber])
    expect(m.repository.git.count('main', row.branch)).toBe(1)
    bb.server.clearFaults()
  })
})

describe('an import from a repository on Bitbucket Cloud', () => {
  type File = { path: string; status: string; reason: string | null }
  const planOf = (files: File[]) => Object.fromEntries(files.map((f) => [f.path, f.reason ? `${f.status}:${f.reason}` : f.status]))
  const preview = (m: Made | MadeOnServer, body: Record<string, unknown> = {}, who: Person = P.owner, on: WorldApp = app) => call(on, who, 'POST', `/spec-projects/${m.projectId}/imports`, { repositoryId: m.repositoryId, ...body })

  test('exported specs come back unchanged; then a file changed there, a new spec and a conflict', async () => {
    const m = await newProject()
    const dir = `.nexgile/specs/${m.slug}`
    m.repository.merge((await exported(m)).prNumber)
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

  test('a file that is too large is refused by its size, and one that is no spec is never asked for; the rest is imported', async () => {
    const m = await newProject()
    const dir = '.nexgile/specs/big'
    m.repository.write('main', {
      [`${dir}/requirements.md`]: REQUIREMENTS,
      [`${dir}/design.md`]: `# Design Document\n\n${'x'.repeat(100 * 1024 * 1024)}\n`,
      'assets/film.bin': 'y'.repeat(100 * 1024 * 1024),
    })
    const [requirements, film] = [`${dir}/requirements.md`, 'assets/film.bin'].map((p) => m.repository.git.entry(m.repository.git.head('main')!, p)!.sha)
    bb.asked()
    const r = await preview(m)
    expect([r.status, planOf(r.body.files)]).toEqual([201, { [`${dir}/requirements.md`]: 'new', [`${dir}/design.md`]: 'refused:too_large' }])
    const asked = bb.asked().join('\n')
    expect(asked).toContain(requirements!)
    expect(asked).not.toContain(film!)
  })

  test('a limit, no answer, a refused sign-in and the switches: refused with the reason, nothing recorded; roles', async () => {
    const m = await newProject()
    m.repository.write('main', { '.nexgile/specs/one/requirements.md': REQUIREMENTS })
    const everything = { times: Number.POSITIVE_INFINITY }
    bb.server.fail(everything, { kind: 'status', status: 429, retryAfter: 120 })
    expect(reasonOf(await preview(m))).toEqual([503, 'unavailable', 'bitbucket_rate_limited'])
    bb.server.clearFaults()
    // the wait that it asked for holds for the whole process
    bb.asked()
    expect(reasonOf(await preview(m))).toEqual([503, 'unavailable', 'bitbucket_rate_limited'])
    expect(bb.asked()).toEqual([])
    w.clock.now += 121_000
    bb.server.fail(everything, { kind: 'status', status: 500 })
    expect(reasonOf(await preview(m))).toEqual([503, 'unavailable', 'bitbucket_unavailable'])
    bb.server.clearFaults()
    bb.fake.revoke(m.token)
    expect(reasonOf(await preview(m))).toEqual([409, 'conflict', 'bitbucket_access_unavailable'])
    bb.fake.token(m.token, { kind: 'workspace', target: m.workspace.slug, scopes: ['repository:write', 'pullrequest:write'] })
    expect(await w.t.admin`select 1 from spec_imports where project_id = ${m.projectId}`).toHaveLength(0)

    const ok = await preview(m)
    expect(ok.status).toBe(201)
    for (const flag of ['cloud.bitbucket', 'specs.repo_sync']) {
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
    // this world has no GitHub App: an export to Bitbucket does not need one
    expect((await call(app, P.editor, 'POST', exports, { repositoryId: m.repositoryId })).status).toBe(202)
  })
})

describe('on a Bitbucket Data Center server', () => {
  test("an export with a person's token: one commit pushed over Git in their name, one pull request; a second one adds to it and keeps the reviewers; merged, the sync states are set", async () => {
    const m = await newProjectOnServer({ person: 'Ada Example' })
    const base = m.repository.git.head('main')!
    const one = await exported(m)
    expect(one).toMatchObject({ status: 'opened', error: null, prUrl: `https://bitbucket.contoso.test/git/projects/${m.fullName.replace('/', '/repos/')}/pull-requests/${one.prNumber}` })
    const dir = `.nexgile/specs/${m.slug}`
    expect([m.repository.git.head(one.branch), m.repository.git.count('main', one.branch), m.repository.git.head('main')]).toEqual([one.commitSha, 1, base])
    expect(filesAt(m, one.branch)).toEqual([`${dir}/design.md`, `${dir}/requirements.md`, `${dir}/tasks.md`, `${dir}/workflow.json`, 'README.md'])
    for (const kind of ['requirements', 'design', 'tasks']) expect(show(m, one.branch, `${dir}/${kind}.md`)).toBe(await markdownOf(m.docs[kind]!))
    expect(m.repository.git.commit(one.commitSha)).toMatchObject({ parents: [base], author: { name: 'Ada Example', email: 'ada.example@contoso.test' }, message: expect.stringContaining(`Specs: update ${m.slug} from Nexgile Specs`) })
    const pr = m.repository.pullRequests[0]!
    expect(pr).toMatchObject({ id: one.prNumber, source: one.branch, target: 'main', state: 'OPEN', title: `Specs: ${m.slug}`, description: expect.stringContaining(one.id) })

    const reviewer = { user: bb.dataCenter.user('rita', 'Rita Example'), status: 'APPROVED' as const }
    pr.reviewers.push(reviewer)
    await edit(m.docs.design!, '# Design Document\n\n## Overview\n\nA sign-in page with a remember-me box.\n')
    const two = await exported(m)
    expect(two).toMatchObject({ status: 'updated', prNumber: one.prNumber, branch: one.branch })
    expect([m.repository.git.count(one.commitSha, two.commitSha), m.repository.pullRequests.length]).toEqual([1, 1])
    expect(pr).toMatchObject({ description: expect.stringContaining(two.id), reviewers: [reviewer] })

    expect(m.repository.merge(one.prNumber)).toBe(true)
    expect(await follow()).toMatchObject({ merged: 1, unread: 0 })
    const merge = m.repository.git.head('main')!
    expect((await syncStates(m)).map((s) => [s.path, s.commitSha])).toEqual(['design', 'requirements', 'tasks'].map((k) => [`${dir}/${k}.md`, merge]))
    const status = await call(app, P.editor, 'GET', `/specs/${m.specId}/repo-status`)
    expect(SpecRepoStatusList.parse(status.body).repositories[0]).toMatchObject({ repository: m.fullName, provider: 'bitbucket', lastExport: { status: 'merged', pullRequest: { number: one.prNumber } } })

    // and back: what was changed there
    m.repository.write('main', { [`${dir}/tasks.md`]: TASKS.replace('- [ ] 1.', '- [x] 1.') })
    const plan = await call(app, P.owner, 'POST', `/spec-projects/${m.projectId}/imports`, { repositoryId: m.repositoryId })
    expect([plan.status, plan.body.files.filter((f: { status: string }) => f.status !== 'unchanged').map((f: { path: string; status: string }) => [f.path, f.status])]).toEqual([201, [[`${dir}/tasks.md`, 'tasks_status_only']]])
    expect((await call(app, P.owner, 'POST', `/spec-imports/${plan.body.id}/apply`, {})).body.status).toBe('applied')
    expect(await markdownOf(m.docs.tasks!)).toContain('- [x] 1. Add the sign-in page')
  })

  test("the token of a project: the commit is Nexgile's; one that only reads is refused before anything is written, with the permission that it needs", async () => {
    const m = await newProjectOnServer()
    const one = await exported(m)
    expect(one).toMatchObject({ status: 'opened', error: null })
    expect(m.repository.git.commit(one.commitSha)).toMatchObject({ author: { name: 'Nexgile', email: 'specs@nexgile.invalid' } })
    const reads = await newProjectOnServer({ permission: 'read' })
    const before = reads.repository.git.branches()
    expect(await exported(reads).then((x) => [x.status, x.error, x.errorDetails], (e: { code: string; details: unknown }) => ['refused', e.code, e.details])).toEqual(expect.arrayContaining([expect.objectContaining({ reason: 'bitbucket_scope_missing', scope: 'Repository write' })]))
    expect([reads.repository.git.branches(), reads.repository.pullRequests]).toEqual([before, []])
  })

  test('a branch that takes changes through pull requests only: refused, and not told as a server that does not answer', async () => {
    const m = await newProjectOnServer()
    m.repository.guarded.add('nexgile/*')
    const { exportId } = await start(m)
    await runExport(env(), A, exportId).catch(() => {})
    const row = await exportRow(exportId)
    expect([row.status, m.repository.git.branches(), m.repository.pullRequests]).toEqual(['failed', { main: m.repository.git.head('main')! }, []])
    expect([row.error, row.errorDetails]).toMatchObject(['conflict', { reason: 'bitbucket_refused', endpoint: 'git.push' }])
  })

  test('the push arrived and its answer is lost: the next try goes on with its commit, and there is no second branch', async () => {
    const m = await newProjectOnServer()
    const before = Object.keys(m.repository.git.branches()).length
    const { exportId } = await start(m)
    bb.server.fail({ method: 'POST', path: '/git-receive-pack' }, { kind: 'cut', afterBytes: 0 })
    for (let attempt = 1; (await exportRow(exportId)).status === 'running' && attempt < 5; attempt += 1, w.clock.now += 60_000) await runExport(env(), A, exportId, { attempt, maxAttempts: 5 } as never).catch(() => {})
    bb.server.clearFaults()
    const one = await exportRow(exportId)
    expect([one.status, Object.keys(m.repository.git.branches()).length, m.repository.git.head(one.branch)]).toEqual(['opened', before + 1, one.commitSha])
  })

  test('a server that is down or asks to wait while the export runs: the job tries again, and one pull request comes out of it', async () => {
    const m = await newProjectOnServer()
    const { exportId } = await start(m)
    const jobEnv = env()
    const attempt = (k: number) => runExport(jobEnv, A, exportId, { attempt: k, maxAttempts: 5 } as never)
    bb.server.fail({ method: 'POST', path: '/git-receive-pack' }, { kind: 'status', status: 503 })
    expect(await attempt(1).catch((e: unknown) => e as Error)).toBeInstanceOf(Error)
    expect([(await exportRow(exportId)).status, Object.keys(m.repository.git.branches())]).toEqual(['running', ['main']])
    // the push was done and its answer got lost, and then the same with the pull request
    w.clock.now += 60_000
    bb.server.fail({ method: 'POST', path: '/git-receive-pack' }, { kind: 'cut', afterBytes: 0 })
    await attempt(2).catch(() => {})
    bb.server.fail({ method: 'POST', path: /\/pull-requests$/ }, { kind: 'cut', afterBytes: 0 })
    await attempt(3).catch(() => {})
    await attempt(4)
    bb.server.clearFaults()
    expect(await exportRow(exportId)).toMatchObject({ status: 'opened', error: null })
    expect(m.repository.pullRequests).toHaveLength(1)
    expect(m.repository.git.count('main', (await exportRow(exportId)).branch)).toBe(1)
  })
})
