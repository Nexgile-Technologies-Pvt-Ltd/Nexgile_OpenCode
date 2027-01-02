/**
 * RUL-1.2 on PostgreSQL, OPS-01's fake GitHub, PLT-06's fake GitLab and the made-up Azure DevOps (RPO-3.2) with real
 * repositories: evidence follows its code through pushes. Each case runs on every host.
 *
 * - The push: one job for each project that has evidence in the repository, once for a push; none for another branch, a
 *   tag, a deleted branch, a project without evidence, or while the switch is off.
 * - Only files the push changed are read. Lines that moved in their file or to another one keep their evidence; a file that
 *   was split keeps what can be found; a change of the limit marks the rules that rest on that line and no other; what a
 *   later push brings back is right again.
 * - A forced push that takes the commit away; a commit of a branch that is not merged yet; credentials; two runs at once; a
 *   host that is silent; a repository that was connected again.
 * - The numbers of a mainframe's cards are no code, and what was said of a rule holds while its code only moves.
 * - "Still right": who may say it, what it takes over, a push in between.
 * - The files of a document: how many of those its links cover hold evidence.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { DocumentCodeFiles, FeatureRetirement, RequirementSource, RequirementSourceList } from '@nexgile/platform-client'
import { CONDITION, idOf, LABELS, MANDATORY, PURCHASING_SOLUTION, REASON_RULE, REQUEST_TABLE, solution, updateSet } from '../../../../../../packages/shared/src/codebase-index/__tests__/made-up-exports.ts'
import { DISCOUNT_TABLE } from '../../../../../../packages/shared/src/codebase-index/__tests__/made-up-rules.ts'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { azureDevOpsWorld, type AzureDevOpsWorld, type ConnectedAzureRepository } from '../../../../test/helpers/azure-devops.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../../jobs/registry.ts'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { rebuildDocumentLinks } from '../../design-docs/store.ts'
import { syncProjectRules } from '../../feature-rules.ts'
import { saysKey } from '../../open-points/behaviour-rows.ts'
import { codeSource, insertSources } from '../../requirement-sources.ts'
import { codeKey, decidingLines, rulesWithCode } from '../../rule-verdicts/evidence.ts'
import { codeChecksOf } from '../../rule-verdicts/marks.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { codeFileText } from '../file-text.ts'
import { codeCheckEnv } from '../env.ts'
import { rulesInWords } from '../in-words.ts'
import { checkWaitingEvidence, EVIDENCE_CHECK_JOB } from '../jobs.ts'
import { EVIDENCE_PUSH_JOB, evidenceJobsForPush, evidencePushDedupeKey, followEvidence, registerEvidencePushes, registerEvidencePushJobs, type FollowCounts } from '../pushes.ts'

setDefaultTimeout(90_000)

type Host = 'github' | 'gitlab' | 'azure_devops'
const HOSTS: Host[] = ['github', 'gitlab', 'azure_devops']
const GITHUB = 'octo-org/shop'
const GITLAB = 'acme/platform/shop'
const GITLAB_PROJECT = 9700

const REFUND = [
  "import { log } from './log'",
  '',
  'export function refund(amount: number): string {',
  '  const limit = 500',
  '  if (amount > limit) {',
  "    log('a second person has to say yes')",
  "    return 'approval'",
  '  }',
  "  return 'paid'",
  '}',
  '',
  'export function lateFee(days: number): number {',
  '  const freeDays = 14',
  '  return days > freeDays ? (days - freeDays) * 2 : 0',
  '}',
  '',
].join('\n')

/** A program of a mainframe, and the same with numbers on its cards: behind the code, and `front` before it. */
const PROGRAM = ['       IDENTIFICATION DIVISION.', '       PROGRAM-ID. PRMDUE.', '       PROCEDURE DIVISION.', '           IF WS-DAYS-LATE > 14 AND POL-REMINDERS = 0', '              MOVE 5 TO WS-FEE', '           END-IF.', '           MOVE WS-FEE TO POL-FEE.', '           GOBACK.']
const numbered = (lines: readonly string[], front = '') => `${lines.map((l, i) => `${front && l[6] !== '*' ? front + l.slice(6) : l}`.padEnd(72) + String((i + 1) * 100).padStart(8, '0')).join('\n')}\n`

let gh: FakeGitHub
let gitlab: FakeGitLab
let az: AzureDevOpsWorld
let azure: ConnectedAzureRepository
let w: OrgsWorld
let app: WorldApp
let deps: AppDeps
let queue: JobQueue
let collab: CollabService
let stopPushes: () => void
let sctx: SpecsContext
let A = ''
let enabled = true
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const git: Record<Host, string> = { github: '', gitlab: '', azure_devops: '' }
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const org = () => `/api/v1/orgs/${A}`

let ghToken = ''
/** One call of the fake GitHub's API as its App. */
async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!ghToken) {
    const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
    ghToken = ((await (await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })).json()) as { token: string }).token
  }
  const res = await fetch(`${gh.apiUrl}/repos/${GITHUB}${path}`, { method, headers: { authorization: `token ${ghToken}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}

const headOf = async (host: Host, branch = 'main'): Promise<string> =>
  host === 'azure_devops' ? azure.repository.git.head(branch)!
    : host === 'github' ? (await api<{ commit: { sha: string } }>('GET', `/branches/${branch}`)).commit.sha : Bun.spawnSync(['git', '-C', gitlab.repositoryPath(GITLAB_PROJECT), 'rev-parse', `refs/heads/${branch}`]).stdout.toString().trim()

/** Commits files (null takes one away; none: no commit; bytes on GitHub only) on a branch; `onto`: a commit the branch is moved to first (a forced push). */
async function commit(host: Host, given: Record<string, string | Uint8Array | null>, o: { branch?: string; onto?: string } = {}): Promise<string> {
  const branch = o.branch ?? 'main'
  const files = given as Record<string, string | null>
  if (host === 'azure_devops') {
    const { repository } = azure
    if (o.onto) expect(repository.git.setRef(`refs/heads/${branch}`, o.onto, repository.git.head(branch))).toBe(true)
    return Object.keys(files).length === 0 ? o.onto! : repository.write(branch, files, { from: 'main' })
  }
  if (o.onto && Object.keys(files).length === 0) {
    if (host === 'gitlab') gitlab.resetBranch(GITLAB_PROJECT, branch, o.onto)
    else await api('PATCH', `/git/refs/heads/${branch}`, { sha: o.onto, force: true })
    return o.onto
  }
  if (host === 'gitlab') {
    if (o.onto) gitlab.resetBranch(GITLAB_PROJECT, branch, o.onto)
    return gitlab.commitFiles(GITLAB_PROJECT, branch, files, 'a push', 'main')
  }
  const parent = o.onto ?? (await headOf(host, branch))
  const base = await api<{ tree: { sha: string } }>('GET', `/git/commits/${parent}`)
  const entries: unknown[] = []
  for (const [path, content] of Object.entries(given)) {
    // a package goes in as a blob of its own
    const blob = content instanceof Uint8Array ? (await api<{ sha: string }>('POST', '/git/blobs', { content: Buffer.from(content).toString('base64'), encoding: 'base64' })).sha : null
    entries.push({ path, mode: '100644', type: 'blob', ...(blob !== null || content === null ? { sha: blob } : { content }) })
  }
  const tree = await api<{ sha: string }>('POST', '/git/trees', { base_tree: base.tree.sha, tree: entries })
  const made = await api<{ sha: string }>('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [parent] })
  await api('PATCH', `/git/refs/heads/${branch}`, { sha: made.sha, ...(o.onto ? { force: true } : {}) })
  return made.sha
}

/** The lines of what an export says in words. */
const exportWords = (path: string, file: string | Uint8Array): string[] => codeFileText(path, typeof file === 'string' ? new TextEncoder().encode(file) : file)!.split('\n')

let deliveries = 0
/** The host's event of a push, as its webhook brings it to the bus. */
const pushEvent = (host: Host, after: string, before: string, over: { ref?: string; payload?: Record<string, unknown> } = {}): GitEvent => {
  const at = { orgId: A, repositoryId: git[host], action: null, deliveryId: `d-${++deliveries}` }
  // RPO-3.2: a push that the look found, as the job that looks passes it on
  if (host === 'azure_devops') {
    const [, kind, name] = /^refs\/(heads|tags)\/(.+)$/.exec(over.ref ?? 'refs/heads/main')!
    const deleted = /^0+$/.test(after)
    return { ...at, provider: host, event: 'push', payload: null, push: { branch: kind === 'heads' ? name! : null, tag: kind === 'tags' ? name! : null, change: deleted ? 'deleted' : 'updated', forced: null, before, after: deleted ? null : after, files: [], complete: false, defaultBranch: 'main' } } as unknown as GitEvent
  }
  return {
    ...at,
    provider: host,
    event: host === 'github' ? 'push' : 'Push Hook',
    payload: { ref: over.ref ?? 'refs/heads/main', before, after, ...(host === 'github' ? { repository: { default_branch: 'main' } } : { object_kind: 'push', project: { default_branch: 'main' } }), ...over.payload },
  } as unknown as GitEvent
}

/** Comes back when `n` transactions of this database wait for a lock. */
async function waitingFor(n: number): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const [row] = await w.t.admin<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`
    if (row!.n >= n) return
    await Bun.sleep(25)
  }
  throw new Error(`not ${n} transactions wait for a lock`)
}

/** Runs the queued jobs of evidence that are due; what each failed with, or null. */
async function run(): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${EVIDENCE_PUSH_JOB} and status in ('queued', 'failed')`
  const out: Array<Error | null> = []
  for (const job of await queue.claim('evidence-test', [EVIDENCE_PUSH_JOB], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    const failed = await registry.get(job.kind)!.handler(job.payload, ctx).then(
      () => null,
      (err: unknown) => err as Error,
    )
    await (failed ? queue.fail(job.id, 'evidence-test', failed) : queue.complete(job.id, 'evidence-test'))
    out.push(failed)
  }
  return out
}

/** A push with its event and its jobs: the new head. */
async function push(host: Host, files: Record<string, string | Uint8Array | null>, o: { onto?: string } = {}): Promise<string> {
  const before = await headOf(host)
  const after = await commit(host, files, o)
  await deps.git.bus.publish(pushEvent(host, after, before))
  expect((await run()).filter(Boolean)).toEqual([])
  return after
}

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = [{ fullName: GITHUB, id: 52_000, private: true, defaultBranch: 'main' }]
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: [GITHUB], users: ['octo-owner'] }]
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  gitlab.addGroup({ id: 78, fullPath: 'acme/platform', parentId: 77 })
  gitlab.addProject({ id: GITLAB_PROJECT, path: 'shop', groupId: 78 })
  gitlab.seedRepository(GITLAB_PROJECT, { 'README.md': '# Shop\n' })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, 'evpush')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.commenter = await w.signIn('evpush-commenter@a.test')
  await addMember(w, A, P.commenter, 'editor')
  P.outsider = c.members.B.owner
  az = await azureDevOpsWorld(w, { auditSink: w.deps.auditSink, logger: log.logger })
  az.net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  const { gitTokens } = az
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.azure_devops', { enabled: true, percent: 100 }]])), logger: w.deps.logger })
  await flags.start()
  deps = { ...w.deps, gitTokens, flags, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { gitTokens, flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  registerEvidencePushJobs(registry, { env: () => codeCheckEnv(deps), enabled: () => enabled })
  stopPushes = registerEvidencePushes({ bus: deps.git.bus, db: w.t.db, enabled: () => enabled })
  const collabConfig = { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 }
  collab = await startCollab({ db: w.t.db, config: collabConfig, logger: log.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, flags: w.deps.flags })
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  git.github = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${git.github}, ${A}, ${installation}, 'github', '52000', ${GITHUB}, 'main', true, ${`${gh.webUrl}/${GITHUB}`}, ${`${gh.webUrl}/${GITHUB}.git`}, ${now})`
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  gitlab.addToken(token, { kind: 'project', targetId: GITLAB_PROJECT, scopes: ['read_api', 'read_repository'] })
  const connected = await app.call(P.owner, 'POST', `${org()}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'shop' })
  expect(connected.status).toBe(201)
  git.gitlab = connected.body.repositories[0].id
  azure = await az.connect(app, P.owner, A, { files: { 'README.md': '# Shop\n' } })
  git.azure_devops = azure.gitRepositoryId
}, 120_000)

afterAll(async () => {
  stopPushes?.()
  await collab?.close()
  gitlab?.stop()
  await az?.stop()
  if (w) {
    const lines = [...log.lines, ...w.lines].join('\n')
    // no path and no code in a log line
    for (const word of ['refund.ts', 'freeDays', 'lateFee', 'second person']) expect(lines.includes(word)).toBe(false)
    await w.close()
  }
  await gh?.stop()
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  az.server.clearFaults()
  enabled = true
  // a fresh hour of rate limits for each test
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

let n = 0
/** A project connected to the host's repository, with a feature of `rules` rules; `dir`: a folder of its own in the repository. */
async function aFeature(host: Host, rules = 6): Promise<{ projectId: string; repositoryId: string; documentId: string; dir: string }> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Followed', key: `FO${++n}`, description: 'RUL-1.2', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
      return project.id
    },
    { userId: P.owner.userId },
  )
  const connection = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: git[host] })
  expect(connection.status).toBe(201)
  const res = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name: `feature-${n}`, title: 'Billing' })
  expect(res.status).toBe(201)
  const markdown = `# Billing\n\n## Overview\n\nInvoices.\n\n## Requirements\n\n${Array.from({ length: rules }, (_, i) => `- REQ-BIL-00${i + 1}: Rule number ${i + 1}.`).join('\n')}\n`
  await applyServerChange(A, res.body.id, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
  return { projectId, repositoryId: connection.body.id, documentId: res.body.id, dir: `src/case-${n}` }
}

/** Evidence of rule `rule` through the route; the source's id. */
async function name(documentId: string, rule: number, path: string, from: number, to = from, over: Record<string, unknown> = {}): Promise<string> {
  w.clock.now += 2_000
  const res = await app.call(P.editor, 'POST', `${org()}/documents/${documentId}/sources`, { anchor: `REQ-BIL-00${rule}`, target: { kind: 'code', path, lineFrom: from, lineTo: to, ...over } })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return res.body.id
}

async function sources(documentId: string, who = P.viewer): Promise<Map<string, RequirementSource>> {
  const res = await app.call(who, 'GET', `${org()}/documents/${documentId}/sources`)
  expect(res.status).toBe(200)
  return new Map(RequirementSourceList.parse(res.body).items.map((s) => [s.id, s]))
}
/** What each piece says, short: its state and place, and what stands there now. */
async function states(documentId: string, ids: readonly string[]): Promise<string[]> {
  const all = await sources(documentId)
  return ids.map((id) => {
    const c = all.get(id)!.code!
    const place = (p: { path: string; lineFrom: number; lineTo: number }) => `${p.path.replace(/^src\/case-\d+\//, '')}:${p.lineFrom}${p.lineTo > p.lineFrom ? `-${p.lineTo}` : ''}`
    return `${c.state} ${place(c)}${c.now ? ` now ${place(c.now)}` : ''}${c.commitGone ? ' commit gone' : ''}`
  })
}
/** What the project's open pages were told of the document's evidence: how many places each time. */
const told = async (documentId: string): Promise<number[]> =>
  ((await w.t.admin`select (data->>'count')::int as count from spec_activity where document_id = ${documentId} and verb = 'specs.source.changed' order by id`) as Array<{ count: number }>).map((r) => r.count)
const lastCounts = (): FollowCounts => {
  const e = log.lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === 'specs.rule_evidence.followed').at(-1)!
  return { looked: e.looked, here: e.here, changed: e.changed, gone: e.gone } as FollowCounts
}
/** The paths that were asked for. */
const requestsOf = (host: Host): string[] => (host === 'azure_devops' ? az.server.seen : host === 'github' ? gh.requests : gitlab.requests).map((r) => (typeof r === 'string' ? r : r.path))
/** The files of the repository's folder that were read since `at` requests. */
const reads = (host: Host, at: number): string[] =>
  requestsOf(host)
    .slice(at)
    .map((p) => decodeURIComponent(p))
    .flatMap((p) => /\/(?:contents|repository\/files|items\?path=)\/(src\/case-\d+\/[^?&]*?)(?:\/raw)?(?:[?&]|$)/.exec(p)?.[1] ?? [])
const asked = (host: Host) => requestsOf(host).length

describe.each(HOSTS)('a push on %s', (host) => {
  test('only evidence in changed files is looked at; lines that moved take their evidence along, silently', async () => {
    const f = await aFeature(host)
    const other = Object.fromEntries([1, 2, 3].map((i) => [`${f.dir}/other-${i}.ts`, `export const other${i} = ${i}00\n`]))
    const first = await commit(host, { [`${f.dir}/refund.ts`]: REFUND, ...other })
    const ids = [await name(f.documentId, 1, `${f.dir}/refund.ts`, 4, 5), await name(f.documentId, 2, `${f.dir}/refund.ts`, 13), await name(f.documentId, 3, `${f.dir}/other-1.ts`, 1), await name(f.documentId, 4, `${f.dir}/other-2.ts`, 1)]
    const at = asked(host)
    const head = await push(host, { [`${f.dir}/refund.ts`]: `// Billing\n// of the shop\n${REFUND}`, [`${f.dir}/new.ts`]: 'export const x = 1\n', 'README.md': `# Shop ${n}\n` })
    expect(await states(f.documentId, ids)).toEqual(['checked refund.ts:6-7', 'checked refund.ts:15', 'checked other-1.ts:1', 'checked other-2.ts:1'])
    expect(lastCounts()).toEqual({ looked: 2, here: 2, changed: 0, gone: 0 })
    expect(await told(f.documentId)).toEqual([])
    // the one file, before and after
    expect([...new Set(reads(host, at))]).toEqual([`${f.dir}/refund.ts`])
    expect(reads(host, at).length).toBe(2)
    const all = await sources(f.documentId)
    // the new place has the new commit and address; what nobody touched keeps the commit it was read at
    expect(all.get(ids[0]!)).toMatchObject({ name: `${f.dir}/refund.ts:6-7`, code: { commit: head, text: '  const limit = 500\n  if (amount > limit) {', changedAt: null, now: null } })
    expect(all.get(ids[0]!)!.code!.url).toMatch(host === 'github' ? new RegExp(`/${GITHUB}/blob/${head}/${f.dir}/refund.ts#L6-L7$`) : host === 'azure_devops' ? `${azure.url}?path=/${f.dir}/refund.ts&version=GC${head}&line=6&lineEnd=8&` : new RegExp(`/${GITLAB}/-/blob/${head}/${f.dir}/refund.ts#L6-7$`))
    expect(all.get(ids[2]!)!.code!.commit).toBe(first)

    // the next push compares with that head, not with the commit the evidence was read at
    const from = asked(host)
    await push(host, { [`${f.dir}/other-2.ts`]: '\nexport const other2 = 200\n' })
    expect(await states(f.documentId, ids)).toEqual(['checked refund.ts:6-7', 'checked refund.ts:15', 'checked other-1.ts:1', 'checked other-2.ts:2'])
    expect([...new Set(reads(host, from))]).toEqual([`${f.dir}/other-2.ts`])
    const compares = requestsOf(host).slice(from).filter((p) => /\/(?:compare|diffs\/commits)/.test(p)).length
    expect(compares).toBe(1)
  })

  test('another limit marks exactly the rules that rest on that line, with old and new side by side; taken back, all is right again', async () => {
    const f = await aFeature(host)
    const first = await commit(host, { [`${f.dir}/refund.ts`]: REFUND })
    const path = `${f.dir}/refund.ts`
    const ids = [await name(f.documentId, 1, path, 4), await name(f.documentId, 2, path, 5, 7), await name(f.documentId, 3, path, 13), await name(f.documentId, 4, path, 4, 5), await name(f.documentId, 5, path, 14)]
    w.clock.now += 60_000
    const head = await push(host, { [path]: REFUND.replace('limit = 500', 'limit = 300') })
    expect(await states(f.documentId, ids)).toEqual(['changed refund.ts:4 now refund.ts:4', 'checked refund.ts:5-7', 'checked refund.ts:13', 'changed refund.ts:4-5 now refund.ts:4-5', 'checked refund.ts:14'])
    // open pages are told, so that they show the marks without being loaded again
    expect(await told(f.documentId)).toEqual([2])
    const changed = (await sources(f.documentId)).get(ids[0]!)!
    expect(changed.code).toMatchObject({ commit: first, text: '  const limit = 500', changedAt: new Date(w.clock.now).toISOString(), commitGone: false, now: { path, commit: head, text: '  const limit = 300' } })
    expect(changed.code!.url).toContain(first)
    expect(changed.code!.now!.url).toContain(head)
    // and where the host says who changed them, for the hosts whose page of it is known
    if (host === 'github' || host === 'gitlab') expect(changed.code!.now!.authorsUrl).toEndWith(`/blame/${head}/${path}#L4`)
    else expect(changed.code!.now!.authorsUrl).toBeUndefined()

    // the changed lines are followed as well, and a push that leaves them alone is no new change
    const when = changed.code!.changedAt
    w.clock.now += 60_000
    await push(host, { [path]: `// moved\n${REFUND.replace('limit = 500', 'limit = 300')}` })
    expect((await states(f.documentId, ids))[0]).toBe('changed refund.ts:4 now refund.ts:5')
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.changedAt).toBe(when)
    expect(await told(f.documentId)).toEqual([2])
    await push(host, { [path]: `// moved\n${REFUND.replace('limit = 500', 'limit = 200')}` })
    expect((await sources(f.documentId)).get(ids[0]!)!.code).toMatchObject({ text: '  const limit = 500', now: { text: '  const limit = 200' } })
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.changedAt).not.toBe(when)
    expect(await told(f.documentId)).toEqual([2, 2])

    await push(host, { [path]: REFUND })
    expect(await told(f.documentId)).toEqual([2, 2, 2])
    expect(await states(f.documentId, ids)).toEqual(['checked refund.ts:4', 'checked refund.ts:5-7', 'checked refund.ts:13', 'checked refund.ts:4-5', 'checked refund.ts:14'])
  })

  test('a renamed file, a function moved to another file, a file split into two: what can be found stays, the rest is marked', async () => {
    const f = await aFeature(host)
    const [refund, fee] = [REFUND.split('\n').slice(0, 10).join('\n'), REFUND.split('\n').slice(11).join('\n')]
    await commit(host, { [`${f.dir}/billing.ts`]: REFUND, [`${f.dir}/existing.ts`]: 'export const nothing = 0\n' })
    const ids = [await name(f.documentId, 1, `${f.dir}/billing.ts`, 4, 7), await name(f.documentId, 2, `${f.dir}/billing.ts`, 13), await name(f.documentId, 3, `${f.dir}/billing.ts`, 14)]
    // renamed, with a change
    await push(host, { [`${f.dir}/billing.ts`]: null, [`${f.dir}/money.ts`]: `// Money\n${REFUND}` })
    expect(await states(f.documentId, ids)).toEqual(['checked money.ts:5-8', 'checked money.ts:14', 'checked money.ts:15'])
    // one function goes to a file that is there already
    await push(host, { [`${f.dir}/money.ts`]: `// Money\n${refund}\n`, [`${f.dir}/existing.ts`]: `export const nothing = 0\n\n${fee}` })
    expect(await states(f.documentId, ids)).toEqual(['checked money.ts:5-8', 'checked existing.ts:4', 'checked existing.ts:5'])
    // split into two new files, and the days are other ones there
    await push(host, { [`${f.dir}/existing.ts`]: null, [`${f.dir}/money.ts`]: null, [`${f.dir}/parts/refund.ts`]: `${refund}\n`, [`${f.dir}/parts/fee.ts`]: fee.replace('freeDays = 14', 'freeDays = 30') })
    const after = await states(f.documentId, ids)
    expect([after[0], after[2]]).toEqual(['checked parts/refund.ts:4-7', 'checked parts/fee.ts:3'])
    // git may call one of the new files the old one's new name: then the new days stand beside the old ones, else they are gone
    expect(['gone existing.ts:4', 'changed existing.ts:4 now parts/fee.ts:2']).toContain(after[1]!)
    const lost = (await sources(f.documentId)).get(ids[1]!)!.code!
    expect(lost.text).toBe('  const freeDays = 14')
    expect(lost.changedAt).not.toBeNull()
    // the lines come back somewhere else
    await push(host, { [`${f.dir}/parts/fee.ts`]: fee })
    expect(await states(f.documentId, ids)).toEqual(['checked parts/refund.ts:4-7', 'checked parts/fee.ts:2', 'checked parts/fee.ts:3'])
  })

  test('a file that was deleted takes nothing with it: the lines are kept, and right again when it is back', async () => {
    const f = await aFeature(host)
    const first = await commit(host, { [`${f.dir}/refund.ts`]: REFUND })
    const ids = [await name(f.documentId, 1, `${f.dir}/refund.ts`, 4), await name(f.documentId, 2, `${f.dir}/refund.ts`, 9)]
    await push(host, { [`${f.dir}/refund.ts`]: null })
    expect(await states(f.documentId, ids)).toEqual(['gone refund.ts:4', 'gone refund.ts:9'])
    expect((await sources(f.documentId)).get(ids[0]!)!.code).toMatchObject({ text: '  const limit = 500', commit: first, now: null, commitGone: false, url: expect.stringContaining(first) })
    await push(host, { 'README.md': `# Shop again ${n}\n` })
    expect(await states(f.documentId, ids)).toEqual(['gone refund.ts:4', 'gone refund.ts:9'])
    await push(host, { [`${f.dir}/refund.ts`]: REFUND })
    expect(await states(f.documentId, ids)).toEqual(['checked refund.ts:4', 'checked refund.ts:9'])
  })

  test('a forced push that takes the commit away: what is still right gets the new commit, of the rest the stored lines stay and the commit is said to be gone', async () => {
    const f = await aFeature(host)
    const base = await commit(host, { [`${f.dir}/refund.ts`]: 'export const later = true\n', [`${f.dir}/kept.ts`]: 'export const kept = 100\n' })
    const dropped = await commit(host, { [`${f.dir}/refund.ts`]: REFUND, [`${f.dir}/extra.ts`]: 'export const extraFeeInCents = 250\n' })
    const ids = [await name(f.documentId, 1, `${f.dir}/refund.ts`, 4), await name(f.documentId, 2, `${f.dir}/refund.ts`, 13), await name(f.documentId, 3, `${f.dir}/kept.ts`, 1), await name(f.documentId, 4, `${f.dir}/extra.ts`, 1)]
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.commit).toBe(dropped)
    const head = await push(host, { [`${f.dir}/refund.ts`]: REFUND.replace('limit = 500', 'limit = 800') }, { onto: base })
    expect(await states(f.documentId, ids)).toEqual(['changed refund.ts:4 now refund.ts:4 commit gone', 'checked refund.ts:13', 'checked kept.ts:1', 'gone extra.ts:1 commit gone'])
    const all = await sources(f.documentId)
    expect(all.get(ids[0]!)!.code).toMatchObject({ text: '  const limit = 500', commit: dropped, url: null, now: { text: '  const limit = 800', commit: head } })
    expect(all.get(ids[3]!)!.code).toMatchObject({ text: 'export const extraFeeInCents = 250', commit: dropped, url: null })
    for (const i of [1, 2]) expect(all.get(ids[i]!)!.code).toMatchObject({ commit: head, commitGone: false, url: expect.stringContaining(head) })
    // reset to an earlier commit: nothing was added, and everything after it is gone
    await push(host, {}, { onto: base })
    expect(await states(f.documentId, ids)).toEqual(['changed refund.ts:4 now refund.ts:1 commit gone', expect.stringContaining('refund.ts:13'), 'checked kept.ts:1', 'gone extra.ts:1 commit gone'])
  })

  test('evidence from a branch that is not merged yet waits for it', async () => {
    const f = await aFeature(host)
    await commit(host, { [`${f.dir}/refund.ts`]: 'export const later = true\n' })
    if (host === 'github') await api('POST', '/git/refs', { ref: `refs/heads/work-${f.projectId}`, sha: await headOf(host) })
    const work = await commit(host, { [`${f.dir}/refund.ts`]: REFUND }, { branch: `work-${f.projectId}` })
    const ids = [await name(f.documentId, 1, `${f.dir}/refund.ts`, 4, 4, { commit: work }), await name(f.documentId, 2, `${f.dir}/refund.ts`, 13, 13, { commit: work })]
    await push(host, { 'README.md': `# Shop, not merged ${n}\n` })
    expect(await states(f.documentId, ids)).toEqual(['checked refund.ts:4', 'checked refund.ts:13'])
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.commit).toBe(work)
    // merged as one commit of its own, with another limit
    const head = await push(host, { [`${f.dir}/refund.ts`]: `\n${REFUND.replace('limit = 500', 'limit = 450')}` })
    expect(await states(f.documentId, ids)).toEqual(['checked refund.ts:4', 'checked refund.ts:14'])
    expect((await sources(f.documentId)).get(ids[1]!)!.code!.commit).toBe(head)
  })

  test('a row of a decision table, named by its words (CIX-8): another row above it moves it, another value marks it alone', async () => {
    const f = await aFeature(host)
    const path = `${f.dir}/discount.dmn`
    await commit(host, { [path]: DISCOUNT_TABLE })
    const row = (n: number, text = DISCOUNT_TABLE) => rulesInWords('discount.dmn', text)!.lines.filter((l) => l.rule)[n - 1]!
    const ids = [await name(f.documentId, 1, path, row(3).from, row(3).to, { quote: row(3).text }), await name(f.documentId, 2, path, row(10).from, row(10).to, { quote: row(10).text })]
    const lines = row(1).to - row(1).from + 1
    const first = DISCOUNT_TABLE.split('\n').slice(row(1).from - 1, row(1).to).join('\n')
    const more = DISCOUNT_TABLE.replace(first, `${first}\n${first.replaceAll('100', '50')}`)
    await push(host, { [path]: more })
    expect(await states(f.documentId, ids)).toEqual([3, 10].map((n) => `checked discount.dmn:${row(n).from + lines}-${row(n).to + lines}`))
    await push(host, { [path]: more.replace('<text>9.5</text>', '<text>11</text>') })
    const at = `discount.dmn:${row(10).from + lines}-${row(10).to + lines}`
    const [third, tenth] = await states(f.documentId, ids)
    expect(third).toBe(`checked discount.dmn:${row(3).from + lines}-${row(3).to + lines}`)
    expect(tenth).toMatch(new RegExp(`^changed discount\\.dmn:\\d+-\\d+ now ${at.replace('.', '\\.')}$`))
    const code = (await sources(f.documentId)).get(ids[1]!)!.code!
    expect([code.text!.includes('9.5'), code.now!.text.includes('<text>11</text>')]).toEqual([true, true])
  })
  test('an export of a platform (DBR-9): a new one under another name takes its evidence along with its day; another condition marks that rule alone', async () => {
    const f = await aFeature(host)
    const old = `${f.dir}/sys_remote_update_set_0a.xml`
    const now = `${f.dir}/sys_remote_update_set_0b.xml`
    const export1 = updateSet('Purchasing 4.2', [CONDITION, MANDATORY, ...LABELS])
    const lineIn = (text: string, said: string) => exportWords(old, text).findIndex((l) => l.includes(said)) + 1
    await commit(host, { [old]: export1, [`${f.dir}/settings.xml`]: '<settings/>\n' })
    const LIMIT = 'Amount (u_amount) > 10000'
    const FIELD = 'Then: Cost center (u_cost_center) must be filled in'
    const ids = [await name(f.documentId, 1, old, lineIn(export1, LIMIT)), await name(f.documentId, 2, old, lineIn(export1, FIELD), undefined, { quote: FIELD })]
    const objects = async () => {
      const all = await sources(f.documentId)
      return ids.map((id) => all.get(id)!.code!.routine)
    }
    expect(await objects()).toEqual([expect.stringMatching(/^Business rule "Stop large .*export of 2026-11-03\)$/), expect.stringMatching(/^Mandatory field "Cost center" \(sys_dictionary [0-9a-f]{32}, export of 2026-11-03\)$/)])
    // exported again a month later, with one rule more before them, and its lines at other places
    const more = updateSet('Purchasing 4.3', [CONDITION.replace('Stop large requests', 'Stop small requests').replaceAll(idOf('amount limit'), idOf('other limit')).replace('u_amount&gt;10000', 'u_amount&lt;5'), CONDITION, MANDATORY, ...LABELS], '2026-12-01 08:00:00')
    await push(host, { [old]: null, [now]: more, [`${f.dir}/settings.xml`]: '<settings new="yes"/>\n' })
    const at = [LIMIT, FIELD].map((said) => lineIn(more, said))
    expect(at[0]).toBeGreaterThan(lineIn(export1, LIMIT))
    expect(await states(f.documentId, ids)).toEqual(at.map((line) => `checked sys_remote_update_set_0b.xml:${line}`))
    expect(await objects()).toEqual([expect.stringMatching(/^Business rule .*export of 2026-12-01\)$/), expect.stringMatching(/^Mandatory field .*export of 2026-12-01\)$/)])
    // the link goes to the file alone: it has other lines
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.url).toMatch(/sys_remote_update_set_0b\.xml[^#]*$/)
    // the limit is another one: that rule alone is marked, and the old day stays with the old lines
    const raised = more.replace('u_amount&gt;10000', 'u_amount&gt;25000').replace('2026-12-01', '2027-01-15')
    await push(host, { [now]: raised })
    expect(await states(f.documentId, ids)).toEqual([`changed sys_remote_update_set_0b.xml:${at[0]} now sys_remote_update_set_0b.xml:${at[0]}`, `checked sys_remote_update_set_0b.xml:${at[1]}`])
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.now!.text).toContain('Amount (u_amount) > 25000')
    expect(await objects()).toEqual([expect.stringMatching(/2026-12-01\)$/), expect.stringMatching(/2027-01-15\)$/)])
    // a damaged export says nothing: the lines are kept, and right again with the next one
    await push(host, { [now]: more.slice(0, -40) })
    expect((await states(f.documentId, ids)).every((s) => !s.startsWith('checked'))).toBe(true)
    await push(host, { [now]: more })
    expect(await states(f.documentId, ids)).toEqual(at.map((line) => `checked sys_remote_update_set_0b.xml:${line}`))
    // OSS test (#1121): an export with a name of its own, in which the limit is another one, says what the rule is now
    const third = `${f.dir}/sys_remote_update_set_0c.xml`
    const later = updateSet('Purchasing 4.4', [CONDITION.replace('u_amount&gt;10000', 'u_amount&gt;25000'), MANDATORY, ...LABELS], '2027-02-15 08:00:00')
    await push(host, { [now]: null, [third]: later })
    const [limit, field] = ['Amount (u_amount) > 25000', FIELD].map((said) => lineIn(later, said))
    expect(await states(f.documentId, ids)).toEqual([`changed sys_remote_update_set_0b.xml:${at[0]} now sys_remote_update_set_0c.xml:${limit}`, `checked sys_remote_update_set_0c.xml:${field}`])
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.now!.text).toBe(exportWords(third, later)[limit! - 1]!)
    // the rule was deleted, and another one stands where it was: that one is not what became of it
    const other = CONDITION.replace('Stop large requests', 'Ask for an offer').replaceAll(idOf('amount limit'), idOf('offer limit')).replace('u_amount&gt;10000', 'u_amount&gt;500')
    await push(host, { [third]: updateSet('Purchasing 4.5', [other, MANDATORY, ...LABELS], '2027-03-15 08:00:00') })
    expect((await states(f.documentId, ids))[0]).toBe(`gone sys_remote_update_set_0b.xml:${at[0]}`)
    // it is set up again, with a limit of its own
    await push(host, { [third]: null, [`${f.dir}/sys_remote_update_set_0d.xml`]: updateSet('Purchasing 4.6', [CONDITION.replace('u_amount&gt;10000', 'u_amount&gt;30000'), MANDATORY, ...LABELS], '2027-04-15 08:00:00') })
    expect((await states(f.documentId, ids))[0]).toStartWith(`changed sys_remote_update_set_0b.xml:${at[0]} now sys_remote_update_set_0d.xml:`)
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.now!.text).toContain('Amount (u_amount) > 30000')
  })
  test('the numbers of the cards of a mainframe are no code: numbered, numbered anew or taken off, a rule rests on the same lines', async () => {
    const f = await aFeature(host)
    const [program, job] = [`${f.dir}/PRMDUE.cbl`, `${f.dir}/DUNNING.jcl`]
    const jcl = ["//DUNNING  JOB (ACCT),'DUNNING',CLASS=A", '//SORT     EXEC PGM=SORT', '//SYSIN    DD *', '  INCLUDE COND=(21,3,ZD,GT,14)', '/*']
    await commit(host, { [program]: `${PROGRAM.join('\n')}\n`, [job]: `${jcl.join('\n')}\n` })
    const ids = [await name(f.documentId, 1, program, 4, 5), await name(f.documentId, 2, program, 7), await name(f.documentId, 3, job, 4)]
    await push(host, { [program]: numbered(PROGRAM), [job]: numbered(jcl) })
    expect(await states(f.documentId, ids)).toEqual(['checked PRMDUE.cbl:4-5', 'checked PRMDUE.cbl:7', 'checked DUNNING.jcl:4'])
    // a line more above, and every card below it has another number; marks of who changed one, in front
    const longer = [...PROGRAM.slice(0, 2), '      * T4711 THE THIRD REMINDER', ...PROGRAM.slice(2)]
    await push(host, { [program]: numbered(longer, 'T4711 ') })
    expect(await states(f.documentId, ids)).toEqual(['checked PRMDUE.cbl:5-6', 'checked PRMDUE.cbl:8', 'checked DUNNING.jcl:4'])
    expect(await told(f.documentId)).toEqual([])
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.text).toBe(PROGRAM.slice(3, 5).join('\n'))
    // another value on a card that got another number with it marks its rule alone, and says the value and no number
    const later = longer.map((l) => l.replace('> 14', '> 21'))
    await push(host, { [program]: numbered(['      * T4712', ...later]) })
    expect(await states(f.documentId, ids)).toEqual(['changed PRMDUE.cbl:5-6 now PRMDUE.cbl:6-7', 'checked PRMDUE.cbl:9', 'checked DUNNING.jcl:4'])
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.now!.text).toBe(later.slice(4, 6).join('\n'))
    // no news in the numbers of what is marked already
    const { changedAt } = (await sources(f.documentId)).get(ids[0]!)!.code!
    await push(host, { [program]: `${later.join('\n')}\n` })
    expect(await states(f.documentId, ids)).toEqual(['changed PRMDUE.cbl:5-6 now PRMDUE.cbl:5-6', 'checked PRMDUE.cbl:8', 'checked DUNNING.jcl:4'])
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.changedAt).toBe(changedAt)
    // a check goes to a program of its own, which has numbers of its own
    const fee = ['       IDENTIFICATION DIVISION.', '       PROGRAM-ID. DUEFEE.', '       PROCEDURE DIVISION.', ...PROGRAM.slice(3, 5), '           GOBACK.']
    await push(host, { [program]: numbered([...PROGRAM.slice(0, 3), "           CALL 'DUEFEE'.", ...PROGRAM.slice(5)]), [`${f.dir}/DUEFEE.cbl`]: numbered(fee) })
    expect(await states(f.documentId, ids)).toEqual(['checked DUEFEE.cbl:4-5', 'checked PRMDUE.cbl:6', 'checked DUNNING.jcl:4'])
  })

  test('evidence that was kept with the numbers of its cards is followed as well, and its words can be copied with them or without', async () => {
    const f = await aFeature(host)
    const program = `${f.dir}/PRMDUE.cbl`
    await commit(host, { [program]: numbered(PROGRAM) })
    const written = numbered(PROGRAM).split('\n').slice(3, 5).join('\n')
    const ids = [await name(f.documentId, 1, program, 4, 5, { quote: written }), await name(f.documentId, 2, program, 4, 5, { quote: PROGRAM.slice(3, 5).join('\n') })]
    expect([...(await sources(f.documentId)).values()].map((s) => s.code!.text)).toEqual([PROGRAM.slice(3, 5).join('\n'), PROGRAM.slice(3, 5).join('\n')])
    const wrong = await app.call(P.editor, 'POST', `${org()}/documents/${f.documentId}/sources`, { anchor: 'REQ-BIL-003', target: { kind: 'code', path: program, lineFrom: 1, lineTo: 2, quote: written } })
    expect([wrong.status, JSON.stringify(wrong.body)]).toEqual([422, expect.stringContaining('4-5')])
    // as they were kept before the numbers were left out
    await w.t.admin`update requirement_source_code set lines = ${written} where source_id = ${ids[0]!}`
    await push(host, { [program]: numbered(['      * T4711', ...PROGRAM]) })
    expect(await states(f.documentId, ids)).toEqual(['checked PRMDUE.cbl:5-6', 'checked PRMDUE.cbl:5-6'])
    expect(await told(f.documentId)).toEqual([])
    // the words that others know it by are the same until the code is another one
    expect((await sources(f.documentId)).get(ids[0]!)!.code!.text).toBe(written)
    await push(host, { [program]: numbered(PROGRAM.map((l) => l.replace('> 14', '> 21'))) })
    expect(await states(f.documentId, ids)).toEqual(['changed PRMDUE.cbl:5-6 now PRMDUE.cbl:4-5', 'changed PRMDUE.cbl:5-6 now PRMDUE.cbl:4-5'])
    await push(host, { [program]: `${PROGRAM.join('\n')}\n` })
    expect(await states(f.documentId, ids)).toEqual(['checked PRMDUE.cbl:4-5', 'checked PRMDUE.cbl:4-5'])
  })

  test('what an agent found and what was decided holds when the code only moves, and no longer when it says something else', async () => {
    const f = await aFeature(host, 3)
    const [program, java] = [`${f.dir}/cobol/PRMDUE.cbl`, `${f.dir}/Fee.java`]
    const lines = ['class Fee {', '  int fee(int days) {', '    if (days > 14) {', '      return 5;', '    }', '    return 0;', '  }', '}', '']
    await commit(host, { [program]: `${PROGRAM.join('\n')}\n`, [java]: lines.join('\n') })
    await name(f.documentId, 1, program, 4, 5)
    await name(f.documentId, 2, java, 3)
    await name(f.documentId, 2, java, 4)
    await name(f.documentId, 3, java, 6)
    await w.t.db.withOrg(A, (tx) => syncProjectRules(tx, f.projectId, new Date(w.clock.now)))
    const rules = () => w.t.db.withOrg(A, (tx) => rulesWithCode(tx, f.projectId))
    const run = Bun.randomUUIDv7()
    await w.t.admin`insert into recovery_runs (id, org_id, project_id, state, files_per_area, kind, repository_ids, ended_at) values (${run}, ${A}, ${f.projectId}, 'done', 10, 'check', array[${f.repositoryId}]::uuid[], now())`
    for (const [i, r] of (await rules()).entries())
      await w.t.admin`
        insert into rule_verdicts (id, org_id, project_id, run_id, document_id, rule_id, position, anchor, under, rule_text, before_key, wording_key, code_key, state, verdict, checked_at, versions)
        values (${Bun.randomUUIDv7()}, ${A}, ${f.projectId}, ${run}, ${f.documentId}, ${r.id}, ${i}, ${r.anchor}, 'Requirements', ${r.text}, ${r.textKey}, ${r.textKey}, ${codeKey(decidingLines(r.evidence))}, 'agrees', 'agrees', now(),
          ${{ v: [{ text: r.text, verdict: 'agrees', says: 'It does.', why: null, at: new Date().toISOString() }] }}::jsonb -> 'v')`
    const point = Bun.randomUUIDv7()
    const second = (await rules())[1]!
    await w.t.admin`
      insert into open_points (id, org_id, project_id, number, kind, state, title, rule_id, rule_ref, rule_text, rule_key, evidence_keys, verdict, decision, decided_by, decided_at, source, created_by)
      values (${point}, ${A}, ${f.projectId}, 900, 'behaviour', 'decided', 'Is five right?', ${second.id}, 'REQ-BIL-002', ${second.text}, ${second.textKey}, ${`{${second.evidence.map((e) => saysKey(e.text!)).toSorted().join(',')}}`}::text[], 'keep', 'It stays.', ${P.owner.userId}, now(), 'person', ${P.owner.userId})`
    /** Of each rule: whether its code is another one than was checked; and whether the decision is still about this code. */
    const holds = async () => {
      const checks = await w.t.db.withOrg(A, (tx) => codeChecksOf(tx, f.projectId, f.documentId))
      const now = await rules()
      const [{ keys }] = (await w.t.admin`select evidence_keys as keys from open_points where id = ${point}`) as [{ keys: string[] }]
      return [...now.map((r) => checks.get(r.id)!.codeChanged), keys.every((k) => now[1]!.evidence.some((e) => saysKey(e.text!) === k))]
    }
    expect(await holds()).toEqual([false, false, false, true])
    // to another folder, with numbers
    await push(host, { [program]: null, [`${f.dir}/batch/src/PRMDUE.cbl`]: numbered(PROGRAM) })
    expect(await holds()).toEqual([false, false, false, true])
    // a formatter puts three lines into one
    await push(host, { [java]: null, [`${f.dir}/src/Fee.java`]: ['class Fee {', '  int fee(int days) {', '    if (days > 14) { return 5; }', '    return 0;', '  }', '}', ''].join('\n') })
    expect(await holds()).toEqual([false, false, false, true])
    // another value is another code, and its rule alone
    await push(host, { [`${f.dir}/src/Fee.java`]: null, [`${f.dir}/Fee.java`]: lines.join('\n').replace('return 5', 'return 6') })
    expect(await holds()).toEqual([false, true, false, false])
    await push(host, { [`${f.dir}/Fee.java`]: lines.join('\n') })
    expect(await holds()).toEqual([false, false, false, true])
  })

  test('lines with a credential, and a file in another encoding', async () => {
    const f = await aFeature(host)
    const key = `ghp_${'a1B2'.repeat(9)}`
    const file = (extra = '', limit = 500) => `${extra}export const limit = ${limit}\nexport const token = '${key}'\nexport const end = 1\n`
    await commit(host, { [`${f.dir}/key.ts`]: file() })
    const id = await name(f.documentId, 1, `${f.dir}/key.ts`, 1, 2)
    await push(host, { [`${f.dir}/key.ts`]: file('// first\n') })
    expect(await states(f.documentId, [id])).toEqual(['checked key.ts:2-3'])
    await push(host, { [`${f.dir}/key.ts`]: file('// first\n', 700) })
    const code = (await sources(f.documentId)).get(id)!.code!
    expect(code.state).toBe('changed')
    for (const text of [code.text!, code.now!.text]) expect(text).not.toContain(key)
    expect(code.now!.text).toContain('limit = 700')
    await push(host, { [`${f.dir}/key.ts`]: null, [`${f.dir}/moved.ts`]: file('// second\n// third\n') })
    expect(await states(f.documentId, [id])).toEqual(['checked moved.ts:3-4'])
  })

  test('IMP-11: the code of a retired feature is a leftover until a push takes it away', async () => {
    const f = await aFeature(host)
    const keep = `${f.dir}/keep.ts`
    await commit(host, { [`${f.dir}/refund.ts`]: REFUND, [keep]: REFUND })
    const ids = [await name(f.documentId, 1, `${f.dir}/refund.ts`, 4), await name(f.documentId, 2, keep, 4)]
    await w.t.admin`update spec_documents set retired_at = ${new Date(w.clock.now)}, lock = 'approved' where id = ${f.documentId}`
    const leftovers = async () => {
      const res = await app.call(P.viewer, 'GET', `${org()}/documents/${f.documentId}/retirement`)
      expect(res.status).toBe(200)
      const { code, counts } = FeatureRetirement.parse(res.body)
      expect(counts.code).toBe(code.length)
      return code.map((c) => c.path).sort()
    }
    expect(await leftovers()).toEqual([keep, `${f.dir}/refund.ts`])
    // the lines move: still there
    await push(host, { [`${f.dir}/refund.ts`]: `// Billing\n${REFUND}` })
    expect([await states(f.documentId, ids), await leftovers()]).toEqual([['checked refund.ts:5', 'checked keep.ts:4'], [keep, `${f.dir}/refund.ts`]])
    // one file goes, then the other
    await push(host, { [`${f.dir}/refund.ts`]: null })
    expect([await states(f.documentId, ids), await leftovers()]).toEqual([['gone refund.ts:5', 'checked keep.ts:4'], [keep]])
    await push(host, { [keep]: null })
    expect(await leftovers()).toEqual([])
    // it comes back with a push that is taken back
    await push(host, { [keep]: REFUND })
    expect(await leftovers()).toEqual([keep])
  })

  test('a project whose system was switched off: its evidence stays as it was on that day, also for a push that waited; opened again, the next push goes on from there', async () => {
    const f = await aFeature(host)
    const first = await commit(host, { [`${f.dir}/refund.ts`]: REFUND })
    const ids = [await name(f.documentId, 1, `${f.dir}/refund.ts`, 4, 5)]
    const waits = await commit(host, { [`${f.dir}/refund.ts`]: REFUND.replace('500', '750') })
    await deps.git.bus.publish(pushEvent(host, waits, first))
    const open = await switchOff(w.t.admin, A, f.projectId)
    expect((await run()).filter(Boolean)).toEqual([])
    await push(host, { [`${f.dir}/refund.ts`]: `// Billing\n${REFUND.replace('500', '750')}` })
    // the other projects of this repository follow it
    expect(log.lines.filter((line) => line.includes('specs.rule_evidence.followed') && line.includes(f.projectId))).toEqual([])
    expect(await states(f.documentId, ids)).toEqual(['checked refund.ts:4-5'])
    expect(await told(f.documentId)).toEqual([])
    await open()
    await push(host, { [`${f.dir}/other.ts`]: 'export const other = 1\n' })
    expect(log.lines.filter((line) => line.includes('specs.rule_evidence.followed') && line.includes(f.projectId))).toHaveLength(1)
    expect(await states(f.documentId, ids)).toEqual(['changed refund.ts:4-5 now refund.ts:5-6'])
    expect(await told(f.documentId)).toHaveLength(1)
  })

  // OSS test (#1111): a merge took two files out and the next one brought them back; of 62 pieces the two shortest stayed gone
  test('a file that comes back as it was has all its evidence again, also lines that are too short to be looked for', async () => {
    const f = await aFeature(host)
    const path = `${f.dir}/groups.ts`
    const file = (min = 0) => `export function empty(group: Group) {\n  group.min = 0\n}\nexport function start(group: Group) {\n  group.max = 10\n  group.min = ${min}\n}\n`
    await commit(host, { [path]: file() })
    const ids = [await name(f.documentId, 1, path, 6, 6), await name(f.documentId, 2, path, 5, 5)]
    await push(host, { [path]: null })
    expect(await states(f.documentId, ids)).toEqual(['gone groups.ts:6', 'gone groups.ts:5'])
    // with another line in it is not the file that was read: such a line could stand anywhere
    await push(host, { [path]: `// Groups\n${file()}` })
    expect((await states(f.documentId, ids))[0]).toBe('gone groups.ts:6')
    await push(host, { [path]: file() })
    expect(await states(f.documentId, ids)).toEqual(['checked groups.ts:6', 'checked groups.ts:5'])
    // a change that is taken back
    await push(host, { [path]: file(2) })
    expect((await states(f.documentId, ids))[0]).toStartWith('changed')
    await push(host, { [path]: file() })
    expect(await states(f.documentId, ids)).toEqual(['checked groups.ts:6', 'checked groups.ts:5'])
  })

  test('DBR-7: a push that switches a test off, moves it, and switches it on again: its lines stay, and count only while it runs', async () => {
    const f = await aFeature(host)
    const path = `${f.dir}/coupons.test.ts`
    const file = (mark: string, above = '') => `${above}describe${mark}('coupons', () => {\n  it('takes at most three', () => {\n    expect(() => redeem(4)).toThrow()\n  })\n})\n`
    await commit(host, { [path]: file('') })
    const id = await name(f.documentId, 1, path, 2, 3)
    const now = async () => {
      const code = (await sources(f.documentId)).get(id)!.code!
      const rule = (await app.call(P.viewer, 'GET', `${org()}/documents/${f.documentId}/rules`)).body.items[0].certainty
      return [code.state, code.lineFrom, code.test, rule.state, rule.evidence.testsOff]
    }
    expect(await now()).toEqual(['checked', 2, 'on', 'read', 0])
    // the mark is on the group, two lines above what the rule names
    await push(host, { [path]: file('.skip', '// slow\n') })
    expect(await now()).toEqual(['checked', 3, 'off', 'without_evidence', 1])
    await push(host, { [path]: file('') })
    expect(await now()).toEqual(['checked', 2, 'on', 'read', 0])
    // other words in a test that is switched off: changed, and still no evidence
    await push(host, { [path]: file('.skip').replace('redeem(4)', 'redeem(6)') })
    expect(await now()).toEqual(['changed', 2, 'off', 'without_evidence', 1])
  })

  test('a host that is silent: the job comes back, and what was done stays done', async () => {
    const f = await aFeature(host)
    await commit(host, { [`${f.dir}/refund.ts`]: REFUND })
    const ids = [await name(f.documentId, 1, `${f.dir}/refund.ts`, 4)]
    const before = await headOf(host)
    const after = await commit(host, { [`${f.dir}/refund.ts`]: `\n${REFUND}` })
    await deps.git.bus.publish(pushEvent(host, after, before))
    // silent for the jobs of every project with evidence in this repository, however often each asks
    if (host === 'github') gh.fault({ method: 'GET', path: /\/compare\//, status: 503, times: 1000 })
    else if (host === 'gitlab') gitlab.failNext(1000, 503, { path: /\/repository\/compare/ })
    else az.server.fail({ path: /\/diffs\/commits/, times: 1000 }, { kind: 'status', status: 500 })
    const failed = await run()
    expect(failed.length).toBeGreaterThan(0)
    expect(failed.every((f) => f instanceof Error)).toBe(true)
    expect(await states(f.documentId, ids)).toEqual(['checked refund.ts:4'])
    gh.clearFaults()
    gitlab.clearFailures()
    az.server.clearFaults()
    for (let i = 0; i < 5 && (await run()).some(Boolean); i++);
    expect(await states(f.documentId, ids)).toEqual(['checked refund.ts:5'])
  })
})

const jobsOf = async (repositoryId: string): Promise<Array<{ status: string; payload: unknown }>> => await w.t.admin<Array<{ status: string; payload: unknown }>>`select status, payload from jobs where kind = ${EVIDENCE_PUSH_JOB} and payload ->> 'repositoryId' = ${repositoryId}`
const ZEROS = '0'.repeat(40)

describe('which pushes are followed', () => {
  const followed = (e: GitEvent) => evidenceJobsForPush({ db: w.t.db, enabled: () => enabled }, e)

  test.each(HOSTS)('one job for each project with evidence there, once for a push; none for another branch, a tag, a deleted branch or another event (%s)', async (host) => {
    const [f, second, empty] = [await aFeature(host), await aFeature(host), await aFeature(host)]
    const first = await commit(host, { [`${f.dir}/a.ts`]: 'export const first = 100\n' })
    await name(f.documentId, 1, `${f.dir}/a.ts`, 1)
    await name(second.documentId, 1, `${f.dir}/a.ts`, 1)
    const head = await commit(host, { [`${f.dir}/b.ts`]: 'export const second = 200\n' })
    const mine = async (e: GitEvent) => (await followed(e)).filter((id) => [f, second, empty].some((x) => x.projectId === id)).sort()
    const both = [f.projectId, second.projectId].sort()
    const told = pushEvent(host, head, first)
    expect(await mine(told)).toEqual(both)
    // the host sends it again, and a second worker hears it
    expect(await mine(told)).toEqual(both)
    expect((await jobsOf(f.repositoryId)).length).toBe(1)
    // RPO-2.2: a GitLab repository without a webhook: the look finds the same push, which has no message
    if (host === 'gitlab') {
      const found = { ...told, payload: null, push: { branch: 'main', tag: null, change: 'updated', forced: null, before: first, after: head, files: [], complete: false, defaultBranch: 'main' } } as GitEvent
      expect(await mine(found)).toEqual(both)
      expect((await jobsOf(f.repositoryId)).map((j) => j.payload)).toEqual([{ projectId: f.projectId, repositoryId: f.repositoryId, commit: head, before: first }])
    }
    for (const e of [
      pushEvent(host, head, first, { ref: 'refs/heads/work' }),
      pushEvent(host, head, first, { ref: 'refs/tags/v1' }),
      pushEvent(host, ZEROS, first, { payload: { deleted: true } }),
      { ...pushEvent(host, head, first), event: host === 'github' ? 'pull_request' : 'Merge Request Hook' } as GitEvent,
      { ...pushEvent(host, head, first), repositoryId: null } as GitEvent,
      { ...pushEvent(host, head, first), repositoryId: Bun.randomUUIDv7() } as GitEvent,
    ]) {
      expect(await followed(e)).toEqual([])
    }
    enabled = false
    expect(await followed(pushEvent(host, head, first))).toEqual([])
    // turned off after it was queued: the job does nothing
    const lines = log.lines.length
    expect((await run()).filter(Boolean)).toEqual([])
    expect(log.lines.slice(lines).filter((l) => l.includes('specs.rule_evidence.followed'))).toEqual([])
    expect(evidencePushDedupeKey('r', 'c')).toBe('specs-evidence-push:r:c')
  })

  test.each(HOSTS)('#1265: a forced push back to a commit the branch had, and the push that puts it right, are each followed (%s)', async (host) => {
    const f = await aFeature(host)
    const base = await commit(host, { [`${f.dir}/fees.ts`]: 'export const lateFeeInCents = 100\n' })
    const id = await name(f.documentId, 1, `${f.dir}/fees.ts`, 1)
    const next = await push(host, { [`${f.dir}/fees.ts`]: 'export const lateFeeInCents = 250\n' })
    expect(await states(f.documentId, [id])).toEqual(['changed fees.ts:1 now fees.ts:1'])
    await push(host, {}, { onto: base })
    expect(await states(f.documentId, [id])).toEqual(['checked fees.ts:1'])
    // both commits were pushed before: what their jobs found then does not hold any more
    await push(host, {}, { onto: next })
    expect(await states(f.documentId, [id])).toEqual(['changed fees.ts:1 now fees.ts:1'])
    await push(host, {}, { onto: base })
    expect(await states(f.documentId, [id])).toEqual(['checked fees.ts:1'])
    await push(host, {}, { onto: next })
    expect(await states(f.documentId, [id])).toEqual(['changed fees.ts:1 now fees.ts:1'])
  })

  test('two runs at once, and a push while one runs, end at the newest head', async () => {
    const f = await aFeature('github')
    await commit('github', Object.fromEntries([1, 2, 3, 4].map((i) => [`${f.dir}/file-${i}.ts`, REFUND])))
    const ids: string[] = []
    for (const i of [1, 2, 3, 4]) ids.push(await name(f.documentId, i, `${f.dir}/file-${i}.ts`, 4))
    const before = await headOf('github')
    await commit('github', { [`${f.dir}/file-1.ts`]: `\n${REFUND}`, [`${f.dir}/file-2.ts`]: REFUND.replace('500', '900') })
    const env = codeCheckEnv(deps)
    const go = () => followEvidence(env, A, { projectId: f.projectId, repositoryId: f.repositoryId, before })
    const [a, b] = await Promise.all([go(), go()])
    const newest = await commit('github', { [`${f.dir}/file-3.ts`]: `\n\n${REFUND}` })
    await Promise.all([go(), go(), go()])
    expect(await states(f.documentId, ids)).toEqual(['checked file-1.ts:5', 'changed file-2.ts:4 now file-2.ts:4', 'checked file-3.ts:6', 'checked file-4.ts:4'])
    expect(a.here + b.here).toBe(1)
    expect(a.changed + b.changed).toBe(1)
    const seen = await w.t.admin<{ commit: string }[]>`select distinct seen_commit_sha as commit from requirement_source_code where project_id = ${f.projectId}`
    expect(seen.map((r) => r.commit)).toEqual([newest])
    // nothing is left to do: nothing is read
    const at = asked('github')
    expect(await go()).toEqual({ looked: 0, here: 0, changed: 0, gone: 0 })
    expect(reads('github', at)).toEqual([])
  })

  test('evidence that waits for its first check gets one; evidence that waits with a suggestion is followed, what was removed is not', async () => {
    const f = await aFeature('github')
    const path = `${f.dir}/refund.ts`
    await commit('github', { [path]: REFUND })
    const suggestion = await app.call(P.editor, 'POST', `${org()}/documents/${f.documentId}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'Rule number 2.' } }, text: 'Refunds over 500 need approval.' })
    expect(suggestion.status).toBe(201)
    const waiting = await name(f.documentId, 1, path, 4)
    const removed = await name(f.documentId, 3, path, 4)
    const w1 = await app.call(P.editor, 'POST', `${org()}/documents/${f.documentId}/sources`, { anchor: 'REQ-BIL-002', suggestionId: suggestion.body.id, target: { kind: 'code', path, lineFrom: 13, lineTo: 13 } })
    expect(w1.status).toBe(201)
    expect((await app.call(P.editor, 'DELETE', `${org()}/documents/${f.documentId}/sources/${removed}`)).status).toBe(204)
    await w.t.admin`update requirement_source_code set state = 'unchecked', checked_at = null, seen_commit_sha = null where source_id = ${waiting}`
    await w.t.admin`delete from jobs where kind = ${EVIDENCE_CHECK_JOB}`
    await push('github', { [path]: `\n${REFUND}` })
    const rows = await w.t.admin<{ id: string; line: number; state: string }[]>`select source_id as id, line_from as line, state from requirement_source_code where project_id = ${f.projectId}`
    expect(new Map(rows.map((r) => [r.id, `${r.state} ${r.line}`]))).toEqual(new Map([[waiting, 'unchecked 4'], [removed, 'checked 4'], [w1.body.id, 'checked 14']]))
    expect((await w.t.admin<{ documentId: string }[]>`select payload ->> 'documentId' as "documentId" from jobs where kind = ${EVIDENCE_CHECK_JOB}`).map((r) => r.documentId)).toEqual([f.documentId])
  })

  test('QAL-1: evidence that was read before a push and named after it is followed at the next full minute, once for all of it', async () => {
    const f = await aFeature('github')
    const other = await aFeature('github')
    const path = `${f.dir}/refund.ts`
    const before = await commit('github', { [path]: REFUND })
    /** What the webhook keeps of a push (modules/git/repository-heads.ts). */
    const told = (commitSha: string | null, branch = 'main') => w.t.admin`update repositories set head_branch = ${commitSha && branch}, head_commit = ${commitSha}, head_source = ${commitSha && 'd-test'}, head_checked_at = ${commitSha && new Date()} where id = ${git.github}`
    const waiting = async () => (await jobsOf(f.repositoryId)).filter((j) => j.status === 'queued').length
    try {
      // nothing is known of a push, and then the last one is the commit that was read, or is of another branch
      const ids = [await name(f.documentId, 1, path, 4, 4, { commit: before })]
      await told(before)
      ids.push(await name(f.documentId, 2, path, 13, 13, { commit: before }))
      await told('a'.repeat(40), 'another')
      ids.push(await name(f.documentId, 3, path, 9, 9, { commit: before }))
      expect(await waiting()).toBe(0)

      const after = await commit('github', { [path]: `// refunds\n${REFUND.replace('500', '900')}` })
      await told(after)
      // read at the head itself: that is of now
      ids.push(await name(f.documentId, 4, path, 14))
      expect(await waiting()).toBe(0)
      w.clock.now = Math.ceil(w.clock.now / 60_000) * 60_000
      ids.push(await name(f.documentId, 5, path, 5, 7, { commit: before }), await name(f.documentId, 6, path, 4, 5, { commit: before }))
      const [job, ...more] = (await w.t.admin`select payload, run_at as "runAt" from jobs where kind = ${EVIDENCE_PUSH_JOB} and status = 'queued' and payload ->> 'repositoryId' = ${f.repositoryId}`) as Array<{ payload: unknown; runAt: Date }>
      expect([job!.payload, job!.runAt.getTime(), more]).toEqual([{ projectId: f.projectId, repositoryId: f.repositoryId, commit: after, before: null }, Math.floor(w.clock.now / 60_000) * 60_000 + 60_000, []])
      expect((await run()).filter(Boolean)).toEqual([])
      expect(await states(f.documentId, ids)).toEqual(['changed refund.ts:4 now refund.ts:5', 'checked refund.ts:14', 'checked refund.ts:10', 'checked refund.ts:14', 'checked refund.ts:6-8', 'changed refund.ts:4-5 now refund.ts:5-6'])
      expect((await sources(f.documentId)).get(ids[0]!)!.code!.now!.text).toContain('const limit = 900')
      // #2506: what is named once that job has begun gets another one in the same minute, which ended already
      await name(f.documentId, 2, path, 12, 12, { commit: before })
      expect(await waiting()).toBe(1)
      expect((await run()).filter(Boolean)).toEqual([])
      // more in the next minute gets a job of its own
      w.clock.now += 60_000
      await name(f.documentId, 1, path, 12, 12, { commit: before })
      expect(await waiting()).toBe(1)
      expect((await run()).filter(Boolean)).toEqual([])
      // evidence that the host confirms later, at the commit that was named
      const late = await name(f.documentId, 2, path, 4, 4, { commit: before })
      await run()
      await w.t.admin`update requirement_source_code set state = 'unchecked', line_from = 4, line_to = 4, commit_sha = ${before}, lines = '  const limit = 500', now_path = null, now_commit_sha = null, now_line_from = null, now_line_to = null, now_lines = null, checked_at = null, seen_commit_sha = null where source_id = ${late}`
      w.clock.now += 60_000
      expect(await checkWaitingEvidence(codeCheckEnv(deps), A, f.documentId)).toMatchObject({ checked: 1, wrong: 0 })
      expect(await waiting()).toBe(1)
      expect((await run()).filter(Boolean)).toEqual([])
      expect(await states(f.documentId, [late])).toEqual(['changed refund.ts:4 now refund.ts:5'])
      expect(await jobsOf(other.repositoryId)).toEqual([])
    } finally {
      await told(null)
    }
  })

  test('a repository that was connected again takes its evidence back, and what happened meanwhile is followed', async () => {
    const f = await aFeature('github')
    const path = `${f.dir}/refund.ts`
    await commit('github', { [path]: REFUND })
    const id = await name(f.documentId, 1, path, 4)
    expect((await app.call(P.owner, 'DELETE', `${org()}/spec-projects/${f.projectId}/repositories/${f.repositoryId}`)).status).toBeLessThan(300)
    expect((await sources(f.documentId)).get(id)!.code).toMatchObject({ repositoryId: null, state: 'checked' })
    await push('github', { [path]: `\n${REFUND}` })
    expect(await states(f.documentId, [id])).toEqual(['checked refund.ts:4'])
    const again = await app.call(P.owner, 'POST', `${org()}/spec-projects/${f.projectId}/repositories`, { gitRepositoryId: git.github })
    expect(again.status).toBe(201)
    await push('github', { 'README.md': `# Connected again ${n}\n` })
    expect(await states(f.documentId, [id])).toEqual(['checked refund.ts:5'])
    expect((await sources(f.documentId)).get(id)!.code!.repositoryId).toBe(again.body.id)
  })

  test('a host that says when to come back is asked then; one that refuses is left alone until the next push', async () => {
    const f = await aFeature('github')
    const path = `${f.dir}/refund.ts`
    await commit('github', { [path]: REFUND })
    const id = await name(f.documentId, 1, path, 4)
    const before = await headOf('github')
    const next = await commit('github', { [path]: `\n${REFUND}` })
    await deps.git.bus.publish(pushEvent('github', next, before))
    gh.fault({ method: 'GET', path: /\/compare\//, status: 429, headers: { 'retry-after': '600' } })
    const [late] = await run()
    expect(late).toBeInstanceOf(RetryJobAt)
    gh.clearFaults()
    gh.fault({ method: 'GET', path: /\/compare\//, status: 403 })
    // (the other tests' projects have evidence in the repository too)
    expect((await run()).filter(Boolean)).toEqual([])
    expect(log.lines.filter((l) => l.includes('specs.rule_evidence.host_silent') && l.includes(f.repositoryId)).length).toBe(1)
    expect(await states(f.documentId, [id])).toEqual(['checked refund.ts:4'])
    gh.clearFaults()
    await push('github', { 'README.md': `# Access is back ${n}\n` })
    expect(await states(f.documentId, [id])).toEqual(['checked refund.ts:5'])
  })

  test('400 pieces in 40 files of which 10 changed: the 10 are read, in a few seconds', async () => {
    const f = await aFeature('github', 9)
    const file = (i: number, first = '') => `${first}${Array.from({ length: 30 }, (_, l) => `export const value${i}x${l} = ${i * 100 + l}`).join('\n')}\n`
    const pathOf = (i: number) => `${f.dir}/many/file-${i}.ts`
    const head = await commit('github', Object.fromEntries(Array.from({ length: 40 }, (_, i) => [pathOf(i), file(i)])))
    await w.t.db.withOrg(A, async (tx) => {
      const made = await insertSources(
        tx,
        { userId: P.editor.userId, source: 'person' },
        { id: f.documentId, projectId: f.projectId },
        Array.from({ length: 400 }, (_, i) => ({
          anchor: { id: `REQ-BIL-00${(i % 9) + 1}`, kind: 'requirement' as const, text: 'A rule', headingPath: [], line: 1 } as never,
          checked: codeSource({ repositoryId: f.repositoryId, repository: GITHUB, path: pathOf(i % 40), lineFrom: Math.floor(i / 40) * 3 + 1, lineTo: Math.floor(i / 40) * 3 + 2, commit: head, blob: null, routine: null, part: null, text: file(i % 40).split('\n').slice(Math.floor(i / 40) * 3, Math.floor(i / 40) * 3 + 2).join('\n'), state: 'checked', checkedAt: new Date(), seen: true }),
          suggestionId: null,
        })),
        new Date(),
      )
      expect(made.filter((m) => 'problem' in m)).toEqual([])
    })
    const before = await headOf('github')
    const after = await commit('github', Object.fromEntries(Array.from({ length: 10 }, (_, i) => [pathOf(i), file(i, '// a line above\n').replace(`x0 = ${i * 100}\n`, 'x0 = 7\n')])))
    const at = asked('github')
    const t0 = performance.now()
    await deps.git.bus.publish(pushEvent('github', after, before))
    expect((await run()).filter(Boolean)).toEqual([])
    const took = performance.now() - t0
    expect(lastCounts()).toEqual({ looked: 100, here: 90, changed: 10, gone: 0 })
    const read = reads('github', at).filter((p) => p.startsWith(`${f.dir}/`))
    expect([new Set(read).size, read.length]).toEqual([10, 20])
    expect(took).toBeLessThan(15_000)
  })
})

describe('Still right', () => {
  const PATH = () => `src/case-${n}/refund.ts`
  /** A feature whose first rule rests on a line that a push changed; when. */
  async function changed(): Promise<{ documentId: string; id: string; changedAt: string }> {
    const f = await aFeature('github')
    await commit('github', { [PATH()]: REFUND })
    const id = await name(f.documentId, 1, PATH(), 4, 5, { part: 'the limit' })
    w.clock.now += 60_000
    await push('github', { [PATH()]: `\n${REFUND.replace('limit = 500', 'limit = 300')}` })
    const code = (await sources(f.documentId)).get(id)!.code!
    expect(code.state).toBe('changed')
    return { documentId: f.documentId, id, changedAt: code.changedAt! }
  }
  const confirm = (who: Person | null, c: { documentId: string; id: string; changedAt: string }, orgId = A) => app.call(who, 'POST', `/api/v1/orgs/${orgId}/documents/${c.documentId}/sources/${c.id}/confirm`, { changedAt: c.changedAt })
  const events = async (id: string) => w.t.admin`select verb, actor_user_id as actor from spec_activity where object_id = ${id} and verb = 'specs.source.confirmed'`

  test('an editor says it: the new lines take the place of the old ones, once; the document stays as it is', async () => {
    const c = await changed()
    const textOf = async () => (await w.t.admin<{ markdown: string; updatedAt: Date }[]>`select markdown, updated_at as "updatedAt" from spec_documents where id = ${c.documentId}`)[0]
    const before = await textOf()
    const res = await confirm(P.editor, c)
    expect(res.status).toBe(200)
    const source = RequirementSource.parse(res.body)
    expect(source).toMatchObject({ id: c.id, anchor: 'REQ-BIL-001', name: `${PATH()}:5-6`, code: { state: 'checked', lineFrom: 5, lineTo: 6, text: '  const limit = 300\n  if (amount > limit) {', part: 'the limit', now: null, changedAt: null, commitGone: false } })
    expect(source.code!.url).toContain('#L5-L6')
    // said twice, or by two people at once
    expect((await confirm(P.owner, c)).status).toBe(200)
    expect((await events(c.id)).length).toBe(1)
    expect(await textOf()).toEqual(before)
    // from here on the new lines are followed
    await push('github', { [PATH()]: REFUND.replace('limit = 500', 'limit = 300') })
    expect(await states(c.documentId, [c.id])).toEqual(['checked refund.ts:4-5'])
    await push('github', { [PATH()]: REFUND })
    expect(await states(c.documentId, [c.id])).toEqual(['changed refund.ts:4-5 now refund.ts:4-5'])
  })

  test('the rule was reworded and its code changed after that: the lines show the new words once somebody said so, and the rule is read', async () => {
    const c = await changed()
    const rule = async () => (await app.call(P.editor, 'GET', `${org()}/documents/${c.documentId}/rules`)).body.items.find((r: { ref: string }) => r.ref === 'REQ-BIL-001').certainty
    expect(await rule()).toMatchObject({ state: 'read' })
    await applyServerChange(A, c.documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `# Billing\n\n## Requirements\n\n- REQ-BIL-001: A refund is at most 300.\n`, kind, 'api'))
    expect(await rule()).toMatchObject({ state: 'without_evidence', evidence: { earlierWording: 1 } })
    expect((await sources(c.documentId)).get(c.id)!.code).toMatchObject({ state: 'changed', earlier: true })
    const res = await confirm(P.editor, c)
    expect(res.status).toBe(200)
    expect(RequirementSource.parse(res.body).code).toMatchObject({ state: 'checked', text: expect.stringContaining('limit = 300') })
    expect(res.body.code.earlier).toBeUndefined()
    expect(await rule()).toMatchObject({ state: 'read' })
  })

  test('only the rule was reworded: whoever reads the lines beside the words of now says that they do what it says, never of words they did not see', async () => {
    const f = await aFeature('github')
    await commit('github', { [PATH()]: REFUND })
    const id = await name(f.documentId, 1, PATH(), 4, 5, { part: 'the limit' })
    const say = (who: Person, body: unknown) => app.call(who, 'POST', `${org()}/documents/${f.documentId}/sources/${id}/confirm`, body)
    const source = async () => (await sources(f.documentId)).get(id)!
    const reword = (text: string) => applyServerChange(A, f.documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `# Billing\n\n## Requirements\n\n- REQ-BIL-001: ${text}\n`, kind, 'api'))
    // it is of the words of now already: nothing is said, and nothing is refused
    expect((await say(P.editor, { words: (await source()).anchorText })).status).toBe(200)
    expect(await events(id)).toEqual([])
    await reword('A refund is at most 500.')
    // (what reads the rules after a change does not run in this file: a reader of them does it)
    expect((await app.call(P.editor, 'GET', `${org()}/documents/${f.documentId}/rules`)).status).toBe(200)
    const seen = await source()
    expect(seen).toMatchObject({ anchorText: 'A refund is at most 500.', code: { state: 'checked', earlier: true, now: null, changedAt: null } })
    // reworded again before it was said, and the rules were not read since
    await reword('A refund is at most 500 euros.')
    const late = await say(P.editor, { words: seen.anchorText })
    expect([late.status, late.body.error.details.reason]).toEqual([409, 'changed_again'])
    expect((await source()).code!.earlier).toBe(true)
    for (const who of [P.viewer, P.commenter]) expect((await say(who, { words: 'A refund is at most 500 euros.' })).status).toBe(403)
    for (const body of [{}, { words: '' }, { words: 'A refund is at most 500 euros.', changedAt: new Date().toISOString() }]) expect((await say(P.editor, body)).status).toBe(400)
    // pressed twice at the same moment: it is said once
    const [said, again] = await Promise.all([0, 1].map(() => say(P.editor, { words: 'A refund is at most 500 euros.', note: 'The limit is in euros.' })))
    if (!said || !again) throw new Error('two answers')
    expect([said.status, again.status]).toEqual([200, 200])
    expect(again.body).toEqual(said.body)
    expect(RequirementSource.parse(said.body)).toMatchObject({ code: { state: 'checked', text: seen.code!.text }, confirmed: { note: 'The limit is in euros.' } })
    expect(said.body.code.earlier).toBeUndefined()
    expect(await events(id)).toEqual([{ verb: 'specs.source.confirmed', actor: P.editor.userId }])
    // reworded, and the code is gone: there is nothing to read beside it
    await reword('A refund is at most 600.')
    await push('github', { [PATH()]: 'export const nothing = 1\n' })
    const gone = await say(P.editor, { words: 'A refund is at most 600.' })
    expect([gone.status, gone.body.error.details.reason]).toEqual([409, 'no_lines'])
  })

  test('a solution of Power Platform (DBR-9): each version is a package of its own name; the new lines are taken without the day of the old export', async () => {
    const f = await aFeature('github')
    const [old, now] = [`${f.dir}/Purchasing_1_2_0_5.zip`, `${f.dir}/Purchasing_1_2_0_6.zip`]
    const words = exportWords(old, PURCHASING_SOLUTION())
    const line = words.findIndex((l) => l.startsWith('When: ') && l.includes('Amount (nwm_amount) > 10000')) + 1
    await commit('github', { [old]: PURCHASING_SOLUTION() })
    const id = await name(f.documentId, 1, old, line, undefined, { quote: words[line - 1] })
    expect((await sources(f.documentId)).get(id)!.code).toMatchObject({ state: 'checked', routine: expect.stringMatching(/^Business rule "Ask for a reason" \(workflow [0-9a-f-]{36}, export of 2026-11-03\)$/) })
    const next = (amount: string, day: string) => solution({ entities: REQUEST_TABLE, automations: [{ ...REASON_RULE, text: REASON_RULE.text.replace('10000', amount) }], day })
    await push('github', { [old]: null, [now]: next('10000', '2026-12-02') })
    expect((await sources(f.documentId)).get(id)!.code).toMatchObject({ state: 'checked', path: now, routine: expect.stringMatching(/export of 2026-12-02\)$/) })
    w.clock.now += 60_000
    await push('github', { [now]: next('25000', '2026-12-09') })
    const code = (await sources(f.documentId)).get(id)!.code!
    expect(code).toMatchObject({ state: 'changed', now: { path: now, text: expect.stringContaining('Amount (nwm_amount) > 25000') } })
    const res = await confirm(P.editor, { documentId: f.documentId, id, changedAt: code.changedAt! })
    expect(res.status).toBe(200)
    expect(RequirementSource.parse(res.body).code).toMatchObject({ state: 'checked', text: expect.stringContaining('> 25000'), routine: expect.stringMatching(/^Business rule "Ask for a reason" \(workflow [0-9a-f-]{36}\)$/) })
    // OSS test (#1121): a version of its own name with another amount was taken for one that has lost the rule
    const third = `${f.dir}/Purchasing_1_2_0_7.zip`
    await push('github', { [now]: null, [third]: next('40000', '2026-12-16') })
    expect((await sources(f.documentId)).get(id)!.code).toMatchObject({ state: 'changed', now: { path: third, text: expect.stringContaining('Amount (nwm_amount) > 40000') } })
  })

  test('who may not: a commenter, a viewer, a person the document is shared with, another organisation, nobody; with the switch off', async () => {
    const c = await changed()
    for (const [who, orgId, status] of [[P.commenter, A, 403], [P.viewer, A, 403], [P.outsider, A, 404], [null, A, 401]] as const) expect((await confirm(who, c, orgId)).status).toBe(status)
    // shared with a person who is not in the project: they see that there is a source, not the code
    const guest = await w.signIn('evpush-guest@a.test')
    await addMember(w, A, guest, 'editor')
    expect((await app.call(P.owner, 'PUT', `${org()}/documents/${c.documentId}/shares/${guest.userId}`, { role: 'commenter' })).status).toBeLessThan(300)
    expect((await confirm(guest, c)).status).toBe(403)
    expect((await app.call(guest, 'GET', `${org()}/documents/${c.documentId}/code-files`)).status).toBe(404)
    const other = await aFeature('github')
    expect((await confirm(P.editor, { ...c, documentId: other.documentId })).status).toBe(404)
    expect((await confirm(P.editor, { ...c, id: Bun.randomUUIDv7() })).status).toBe(404)
    expect((await app.call(P.editor, 'POST', `${org()}/documents/${c.documentId}/sources/${c.id}/confirm`, { changedAt: 'yesterday' })).status).toBe(400)
    expect((await states(c.documentId, [c.id]))[0]).toStartWith('changed')
    expect(await events(c.id)).toEqual([])
  })

  test('a push in between, lines that are gone, a source that is no code', async () => {
    const c = await changed()
    w.clock.now += 60_000
    await push('github', { [PATH()]: `\n${REFUND.replace('limit = 500', 'limit = 100')}` })
    const again = await confirm(P.editor, c)
    expect([again.status, again.body.error.code, again.body.error.details.reason]).toEqual([409, 'conflict', 'changed_again'])
    expect((await sources(c.documentId)).get(c.id)!.code!.now!.text).toContain('limit = 100')
    await push('github', { [PATH()]: null })
    const gone = await confirm(P.editor, c)
    expect([gone.status, gone.body.error.details.reason]).toEqual([409, 'no_lines'])
    const said = await app.call(P.editor, 'POST', `${org()}/documents/${c.documentId}/sources`, { anchor: 'REQ-BIL-002', target: { kind: 'statement', statement: 'Decided by the finance team' } })
    expect((await confirm(P.editor, { ...c, id: said.body.id })).body.error.details.reason).toBe('no_passage')
  })

  test('#2487: said in the moment in which a push brings the old lines back: neither waits for the other for good', async () => {
    const c = await changed()
    const before = await headOf('github')
    await deps.git.bus.publish(pushEvent('github', await commit('github', { [PATH()]: `\n\n${REFUND}` }), before))
    const begun: Array<Promise<unknown>> = []
    // somebody else has the lines, which both write: the push is first in the queue for them, and both change the source too
    await w.t.admin.begin(async (held) => {
      await held`select 1 from requirement_source_code where source_id = ${c.id} for update`
      for (const go of [run, () => confirm(P.editor, c)]) {
        begun.push(go())
        await waitingFor(begun.length)
      }
    })
    const [failed, said] = (await Promise.all(begun)) as [Array<Error | null>, { status: number }]
    expect(failed.filter(Boolean)).toEqual([])
    expect([200, 409]).toContain(said.status)
    expect(await states(c.documentId, [c.id])).toEqual(['checked refund.ts:6-7'])
  })

  test('on an approved document, whose text stays: who could edit it otherwise may say it', async () => {
    const c = await changed()
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${c.documentId}`
    expect((await confirm(P.commenter, c)).status).toBe(403)
    expect((await confirm(P.viewer, c)).status).toBe(403)
    expect((await confirm(P.editor, c)).status).toBe(200)
    expect(await states(c.documentId, [c.id])).toEqual(['checked refund.ts:5-6'])
  })
})

describe('the files of a document', () => {
  test.each(HOSTS)('how many of the files its links cover hold evidence, and which do not (%s)', async (host) => {
    const f = await aFeature(host)
    await commit(host, { [`${f.dir}/refund.ts`]: REFUND, [`${f.dir}/late/fee.ts`]: 'export const fee = 200\n', [`${f.dir}/late/more.ts`]: 'export const more = 300\n', [`${f.dir}/logo.png`]: 'no code', [`${f.dir}/other/not-linked.ts`]: 'export const x = 100\n', [`${f.dir}/late/fee.test.ts`]: 'expect(fee).toBe(200)\n' })
    const files = async (who: Person | null = P.viewer) => app.call(who, 'GET', `${org()}/documents/${f.documentId}/code-files`)
    expect((await files()).body).toEqual({ repositories: [] })
    await applyServerChange(A, f.documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) =>
      adapter.applyMarkdown(doc, `# Billing\n\n## Overview\n\nInvoices: #[[file:${f.dir}/refund.ts]] and #[[folder:${f.dir}/late]].\n\n## Requirements\n\n- REQ-BIL-001: Rule number 1.\n- REQ-BIL-002: Rule number 2.\n`, kind, 'api'),
    )
    const links = async () => w.t.db.withOrg(A, (tx) => rebuildDocumentLinks(tx, f.documentId))
    for (let i = 0; i < 100 && (await links())?.codeLinks !== 2; i++) await Bun.sleep(50)
    const one = async () => {
      const res = await files()
      expect(res.status).toBe(200)
      return DocumentCodeFiles.parse(res.body).repositories
    }
    // DBR-7: the test in the linked folder is no file that needs a rule
    const base = { repositoryId: f.repositoryId, fullName: host === 'github' ? GITHUB : host === 'gitlab' ? GITLAB : azure.fullName, error: null }
    expect(await one()).toEqual([{ ...base, files: 3, withEvidence: 0, without: [`${f.dir}/late/fee.ts`, `${f.dir}/late/more.ts`, `${f.dir}/refund.ts`] }])
    await name(f.documentId, 1, `${f.dir}/refund.ts`, 4)
    await name(f.documentId, 2, `${f.dir}/refund.ts`, 13)
    const fee = await name(f.documentId, 2, `${f.dir}/late/fee.ts`, 1)
    await name(f.documentId, 2, `${f.dir}/other/not-linked.ts`, 1)
    expect(await one()).toEqual([{ ...base, files: 3, withEvidence: 2, without: [`${f.dir}/late/more.ts`] }])
    // changed lines still say where the rule is; lines that are gone do not
    await push(host, { [`${f.dir}/refund.ts`]: REFUND.replaceAll('500', '900').replace('14', '30') })
    expect((await one())[0]!.withEvidence).toBe(2)
    expect((await app.call(P.editor, 'DELETE', `${org()}/documents/${f.documentId}/sources/${fee}`)).status).toBe(204)
    expect((await one())[0]!.withEvidence).toBe(1)
    for (const [who, status] of [[P.outsider, 404], [null, 401]] as const) expect((await files(who)).status).toBe(status)
  })
})

/** The repository of the fake GitHub gets so many files that GitHub names only some of them in one call (7 MB): the last test. */
describe('a repository that GitHub does not name whole', () => {
  test('400 files move in one push, more than its comparison has: the evidence of each goes along', async () => {
    const f = await aFeature('github')
    const dir = gh.state.gitDir(GITHUB)
    const long = Array.from({ length: 4 }, (_, i) => String(i).repeat(200)).join('/')
    const rules = (i: number) => `export function rule${i}(days: number): number {\n  const freeDays = ${100 + i}\n  return Math.max(0, days - freeDays) * ${i + 3}\n}\n`
    const write = (files: Iterable<readonly [string, string | null]>): string => {
      const parts = [...files].map(([path, text]) => (text === null ? `D ${path}\n` : `M 100644 inline ${path}\ndata ${Buffer.byteLength(text)}\n${text}\n`))
      const input = `commit refs/heads/main\ncommitter Dev <dev@example.test> 1798000000 +0000\ndata 5\nfiles\nfrom refs/heads/main^0\n${parts.join('')}\n`
      const run = spawnSync('git', ['fast-import', '--quiet', '--force'], { cwd: dir, input, maxBuffer: 1 << 28 })
      if (run.status !== 0) throw new Error(`git fast-import: ${run.stderr.toString()}`)
      return spawnSync('git', ['rev-parse', 'refs/heads/main'], { cwd: dir }).stdout.toString().trim()
    }
    const moved = Array.from({ length: 400 }, (_, i) => i)
    const from = (i: number) => `${f.dir}/old/rule-${String(i).padStart(3, '0')}.ts`
    const to = (i: number) => `${f.dir}/services/rule-${String(i).padStart(3, '0')}.ts`
    // the names of these alone are more than GitHub gives in one call, and they come before the feature's
    const before = write([...Array.from({ length: 9_000 }, (_, i) => [`all/${long}/${i}.txt`, `${i}\n`] as const), ...moved.map((i) => [from(i), rules(i)] as const)])
    const ids = [await name(f.documentId, 1, from(0), 2), await name(f.documentId, 2, from(200), 2), await name(f.documentId, 3, from(399), 2)]
    write([...moved.map((i) => [from(i), null] as const), ...moved.map((i) => [to(i), `// moved\n${rules(i)}`] as const)])
    // the job of this project alone: every project of the tests before has evidence in this repository
    await followEvidence(codeCheckEnv(deps), A, { projectId: f.projectId, repositoryId: f.repositoryId, before })
    expect(await states(f.documentId, ids)).toEqual([0, 200, 399].map((i) => `checked ${to(i).slice(f.dir.length + 1)}:3`))
  })
})
