/**
 * SYNC-1.1 on PostgreSQL and OPS-01's fake GitHub: the agent read tools `get_push_changes` and `list_linked_documents`
 * (docs/specs/mcp.md) through the Specs MCP endpoint with HND-06's real tokens, and the short cut of a code push trigger
 * with `linkedFilesOnly` (docs/specs/automations.md) on signed push deliveries the fake builds from its own commits.
 *
 * Project SYN of organisation A has `octo-org/alpha` (the `specs-demo` fixture) connected first and `octo-org/beta`
 * second. Its documents: the system design `billing` (alpha) links `src/todo.ts#L2-L4`, the folder `src/billing`,
 * `package.json` and `docs/ドキュメント.md`; the system design `zeta` (beta's own) links `src/todo.ts` and
 * `src/beta-only.ts`; the requirements of spec `todo-list` link `src/todo.ts`; a deleted design linked
 * `src/deleted-only.ts`. Olivia owns the organisation, Adam is its admin, Eddie an Editor and Vic a Viewer of SYN, Mia an
 * organisation member without a role on SYN, and Gus owns organisation B.
 *
 * - get_push_changes: each role by owner/name (any case), repository id and connection id; files with status and diff,
 *   credentials masked; identical, behind and unknown commits; 301 files listed by file only and incomplete; a diff past
 *   400 KB; GitHub's 500 and rate limit, a suspended installation, a repository removed from the installation; not found
 *   for another organisation, a member without a role, a repository of no live project; the kill switch
 *   `specs.repo_sync`; input checks; the Ask the agent client's token.
 * - list_linked_documents: file and folder matches, other scripts, the paths no document links; with a repository, only
 *   the documents resolved against it; a deleted spec's documents; each role; input limits.
 *   SYNC-1.2: without paths, every document with code links (by repository too).
 * - SYNC-1.2, Detect code drift (the Recommended entry the app ships): the list's first-run estimate (design documents
 *   with code links, in all and by repository; a spec's design counts, requirements and deleted documents do not); Add
 *   with `firstRun: true` starts the first run as the person (queued, what started it, an action job, the audit row, the
 *   answer); none without it, or when the repository has nothing to check; two adds at once and the same
 *   Idempotency-Key start one; the organisation paused skips it `org_paused`; each role; the kill switch
 *   `specs.code_drift` hides the entry, refuses Add and the update, and skips Run now and a push `feature_disabled`.
 * - RPO-13, the offer to turn Detect code drift on: what it counts and costs (the list's own figures), who sees it and who
 *   learns whom to ask; Turn on in one press for every repository nobody checks (added, on, first check started, runs on
 *   the next push), again, at the same time, for one that is off or paused, and refused; each switch and Pause all; Not
 *   now for the project and its 60 days; repositories of another host; the answer a recovery run ended in.
 * - The short cut: a push that changes no linked file is skipped `no_linked_documents` with no action job and no cost;
 *   one that changes a linked file, a file in a linked folder or renames a linked file runs; a file only a deleted
 *   document or another repository's document links is skipped; a forced push, a new branch, 20 commits or a payload
 *   without its lists runs; another branch starts nothing; a redelivery starts nothing; the setting turned off after the
 *   push arrived lets the run go on.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { AutomationRestrictions, AutomationRun, CodeDriftOfferAnswer, RecommendedAutomationList, TurnOnCodeDriftAnswer, type OAuthScope } from '@nexgile/platform-client'
import { DETECT_CODE_DRIFT_ENTRY } from '@nexgile/spec-model/automations/recommended/detect-code-drift'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { signAppJwt } from '../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { RUN_JOB } from '../src/automations/actions/queue.ts'
import { automationsEnvOf } from '../src/automations/routes.ts'
import { registerAutomationJobs, startAutomationTriggers } from '../src/automations/triggers/index.ts'
import { PUSH_JOB } from '../src/automations/triggers/queue.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { SPECS_AGENT_CLIENT_ID } from '../src/mcp/client-tools.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../src/modules/git/github/webhooks.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { materializeInTx, runMaterializedHandlers } from '../src/specs/collab/materialize.ts'
import { startDesignDocs } from '../src/specs/design-docs/index.ts'
import { anyDocumentLinks } from '../src/specs/design-docs/linking.ts'
import { codeSource, insertSources, type InsertedSource } from '../src/specs/requirement-sources.ts'
import type { CheckedCode } from '../src/specs/rule-evidence/rows.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { auditRows } from './helpers/audit-rows.ts'
import { githubConfigOf } from './helpers/github.ts'
import { sign, testFixtures } from './helpers/github-world.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const REPO = 'octo-org/alpha'
const BETA = 'octo-org/beta'
const GAMMA = 'octo-org/gamma'
const EXTERNAL = { alpha: '50001', beta: '50002', gamma: '50003' } as const
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }
const SECRET = 'sk-ant-abcdefghijklmnopqrstuvwxyz0123'
const JOB = { type: 'agent_job', kind: 'refine', target: 'steering-tech' }
/** A file of the `specs-demo` fixture as alpha starts. */
const fixture = (path: string) => readFileSync(join(import.meta.dir, '../../../infra/dev/fixtures/specs-demo', path), 'utf8')

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let flags: FlagService
// the offer of RPO-13 is the one of before: in full depth the home makes it with the others (SWI-1, automations/offers)
const flagRows = staticFlagSource(new Map([['specs.full_depth', { enabled: false }]]))
let queue: JobQueue
let sctx: SpecsContext
let stopLinks: () => void = () => undefined
let stopTriggers: () => void = () => undefined
let A = ''
let installation = ''
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'member' | 'outsider', Person>
/** `repositories.id` of each fake repository. */
const git = { alpha: '', beta: '', gamma: '' }
/** SYN's connections (`spec_project_repositories.id`). */
const conn = { alpha: '', beta: '' }
const project = { id: '', key: 'SYN' }
const docs = { billing: '', zeta: '', requirements: '', gone: '' }

const org = () => `/api/v1/orgs/${A}`

// ---- helpers ----

/** Claims every due job of `kind` and runs it as the worker does; each run's error, or null. */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('sync-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'sync-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'sync-test', err)
      out.push(err as Error)
    }
  }
  return out
}

/** An installation token of the fake for octo-org (installation 42). */
async function installationToken(): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  return ((await t.json()) as { token: string }).token
}

/** The commit main of `repo` is at on the fake. */
async function headOf(repo: string = REPO): Promise<string> {
  const res = await fetch(`${gh.apiUrl}/repos/${repo}/branches/main`, { headers: { authorization: `token ${await installationToken()}` } })
  expect(res.status).toBe(200)
  return ((await res.json()) as { commit: { sha: string } }).commit.sha
}

/** A commit of `files` (null deletes) on main of `repo` on the fake, through its Git Data routes. */
async function pushFiles(files: Record<string, string | null>, repo: string = REPO): Promise<string> {
  const token = await installationToken()
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${repo}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    expect(res.status).toBeLessThan(300)
    return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } }; tree: { sha: string } }
  }
  const head = await api('GET', '/branches/main')
  const tree = await api('POST', '/git/trees', {
    base_tree: head.commit.commit.tree.sha,
    tree: Object.entries(files).map(([path, content]) => (content === null ? { path, mode: '100644', type: 'blob', sha: null } : { path, mode: '100644', type: 'blob', content })),
  })
  const commit = await api('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [head.commit.sha] })
  await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
  return commit.sha
}

/** The push payload GitHub sends for main's head commit of alpha (each commit with its added, removed and modified files). */
const pushPayload = () => gh.webhookPayload('push', { repo: REPO }) as Record<string, any>

/** A signed delivery of `payload` to the webhook route, then the `github.webhook` job that publishes it on the bus. */
async function deliver(payload: Record<string, unknown>, deliveryId: string = Bun.randomUUIDv7()): Promise<string> {
  const body = JSON.stringify(payload)
  const res = await w.fetch(`${BASE}/api/v1/webhooks/github`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-github-delivery': deliveryId, 'x-hub-signature-256': sign(gh.webhookSecret, body), 'user-agent': 'GitHub-Hookshot/test' },
    body,
  })
  await res.body?.cancel()
  expect(res.status).toBeLessThan(300)
  expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
  return deliveryId
}

/** Writes a document's Markdown as the co-editing service does, then runs the materialization handlers (its links). */
async function write(documentId: string, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), {
    userId: P.editor.userId,
  })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, log.logger)
}

/** A system design document of SYN with `markdown` (its repository: `repositoryId`, else the first connected). */
async function design(name: string, title: string, markdown: string, repositoryId?: string): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/documents`, { kind: 'system_design', name, title, scope: 'service', ...(repositoryId ? { repositoryId } : {}) })
  expect(res.status).toBe(201)
  await write(res.body.id, markdown)
  return res.body.id
}

/** A feature spec of SYN whose requirements document is `markdown`: the spec's id and the document's. */
async function spec(name: string, markdown: string): Promise<{ id: string; slug: string; requirements: string }> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/specs`, { name, type: 'feature' })
  expect(res.status).toBe(201)
  const requirements = (res.body.documents as Array<{ id: string; kind: string }>).find((d) => d.kind === 'requirements')!.id
  await write(requirements, markdown)
  return { id: res.body.id, slug: res.body.slug, requirements }
}

/** An SDK client of `who` on /mcp (`specs:read`, the first-party client unless `clientId`). */
async function clientOf(who: Person, opts: { scopes?: OAuthScope[]; clientId?: string } = {}): Promise<Client> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: opts.scopes ?? ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now), ...(opts.clientId ? { clientId: opts.clientId } : {}) })
  const client = new Client({ name: 'Sync test', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      fetch: (url, init) => app.fetch(String(url), init),
      requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } },
    }),
  )
  return client
}

/** Calls `name` once as `who` with a client of their own. */
async function callAs(who: Person, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const client = await clientOf(who)
  try {
    return (await client.callTool({ name, arguments: args })) as ToolResult
  } finally {
    await client.close()
  }
}

/** The code of a tool error (null for a result). */
const codeOf = (r: ToolResult): string | null => (r.isError ? (r.structuredContent as { code: string }).code : null)
const detailsOf = (r: ToolResult): Record<string, unknown> => (r.structuredContent as { details?: Record<string, unknown> }).details ?? {}
const textOf = (r: ToolResult): string => r.content.map((x) => x.text ?? '').join('\n')

async function setFlag(key: string, rules: unknown): Promise<void> {
  if (rules) flagRows.rows.set(key, rules)
  else flagRows.rows.delete(key)
  await flags.refresh()
}

async function automation(trigger: Record<string, unknown>): Promise<{ id: string }> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/automations`, { name: `On push ${Bun.randomUUIDv7().slice(-6)}`, trigger, action: JOB })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.automation
}

const runsOf = async (automationId: string) =>
  (await w.t.admin`
    select id, status, skipped_reason as "skippedReason", trigger_summary as "summary", cost_usd as "cost" from automation_runs
    where automation_id = ${automationId} order by created_at, id`) as Array<{ id: string; status: string; skippedReason: string | null; summary: Record<string, unknown>; cost: string | null }>

/** The `automations.run` jobs (the action, the model turn) queued for these runs. */
const actionJobsOf = async (runIds: string[]) =>
  (await w.t.admin`select payload->>'runId' as "runId" from jobs where kind = ${RUN_JOB} and payload->>'runId' = any(${runIds}::text[])`) as Array<{ runId: string }>

/** Commits `files`, delivers GitHub's push for it and runs the push jobs; the commit and the delivery. */
async function pushAndDeliver(files: Record<string, string | null>, change: (p: Record<string, any>) => Record<string, any> = (p) => p): Promise<{ commit: string; before: string; deliveryId: string }> {
  const before = await headOf()
  const commit = await pushFiles(files)
  const deliveryId = await deliver(change(pushPayload()))
  expect((await run(PUSH_JOB)).filter(Boolean)).toEqual([])
  return { commit, before, deliveryId }
}

let files = 0
/** A file name no document links. */
const unlinked = () => `notes/n-${++files}-${Date.now().toString(36)}.md`

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = fixtures.repositories.map((r) => (r.fullName === REPO ? { ...r, source: 'infra/dev/fixtures/specs-demo' } : r))
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'sync')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(uniqueEmail('sync-member'))
  await addMember(w, A, P.member, 'editor')
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  stopLinks = startDesignDocs({ db: w.t.db, logger: log.logger, now: () => w.clock.now })
  // as main.ts registers them for the worker role
  registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
  // the test's flags, so that a kill switch turned off here reaches the push job too
  registerAutomationJobs(registry, () => automationsEnvOf({ ...w.deps, flags }))
  stopTriggers = startAutomationTriggers({ db: w.t.db, logger: log.logger, bus: w.deps.git.bus })
  // the Ask the agent client, whose allow-list keeps its tokens to the read tools
  await w.t.admin`
    insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources)
    values (${SPECS_AGENT_CLIENT_ID}, 'first_party', 'Nexgile Ask the agent', array['https://localhost/never'], array['/mcp'])
    on conflict (id) do nothing`

  // PLT-05's rows for the fake's installation 42 (octo-org) and its repositories
  const now = new Date()
  installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const [key, fullName] of [['alpha', REPO], ['beta', BETA], ['gamma', GAMMA]] as const) {
    git[key] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[key]}, ${A}, ${installation}, 'github', ${EXTERNAL[key]}, ${fullName}, 'main', true, ${`${gh.webUrl}/${fullName}`}, ${`${gh.webUrl}/${fullName}.git`}, ${now})`
  }

  // SYN with alpha connected first, then beta; ARC (archived) has gamma
  const owner = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Sync', key: project.key, description: 'SYNC-1.1', visibility: 'private' })
      project.id = p.id
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      conn.alpha = (await connectRepository(tx, sctx, owner, p.id, { gitRepositoryId: git.alpha })).id
    },
    { userId: P.owner.userId },
  )
  w.clock.now += 1_000
  const archived = await w.t.db.withOrg(
    A,
    async (tx) => {
      conn.beta = (await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId: git.beta })).id
      const arc = await createProject(tx, sctx, owner, { name: 'Archived', key: 'ARC', description: 'SYNC-1.1', visibility: 'organisation' })
      await connectRepository(tx, sctx, owner, arc.id, { gitRepositoryId: git.gamma })
      return arc.id
    },
    { userId: P.owner.userId },
  )
  await w.t.admin`update spec_projects set archived_at = now() where id = ${archived}`

  // the design document is exported to .nexgile/steering/design-<name>.md, so ../../ is the repository root; a spec's
  // requirements to .nexgile/specs/<slug>/requirements.md, so ../../../ is
  docs.billing = await design(
    'billing',
    'Billing service',
    [
      '# Billing service',
      '',
      'The limits are in [todo](../../src/todo.ts#L2-L4); the billing code is #[[folder:src/billing]].',
      'The package: [package](../../package.json). In Japanese: [文書](../../docs/ドキュメント.md). A site: [site](https://example.com/billing).',
      '',
    ].join('\n'),
  )
  docs.zeta = await design('zeta', 'Zeta service', '# Zeta service\n\nIts code: [todo](../../src/todo.ts) and [only](../../src/beta-only.ts).\n', conn.beta)
  docs.requirements = (await spec('Todo list', '# Requirements: Todo list\n\nThe list is [todo](../../../src/todo.ts).\n')).requirements
  docs.gone = await design('gone', 'Gone service', '# Gone\n\nIt linked [todo](../../src/todo.ts) and [deleted](../../src/deleted-only.ts).\n')
  const deleted = await w.call(P.owner, 'DELETE', `${org()}/documents/${docs.gone}`)
  expect(deleted.status).toBe(204)
}, 120_000)

afterAll(async () => {
  stopTriggers()
  stopLinks()
  await flags?.stop()
  // no diff text, path or secret in a log line
  const lines = [...log.lines, ...(w?.lines ?? [])].join('\n')
  expect(lines).not.toContain(SECRET)
  expect(lines).not.toContain('src/billing/limits.ts')
  await w?.close()
  await gh?.stop()
}, 60_000)

// ---- get_push_changes ----

describe('get_push_changes', () => {
  let before = ''
  let after = ''

  beforeAll(async () => {
    before = await headOf()
    after = await pushFiles({
      'src/todo.ts': `${fixture('src/todo.ts')}\n/** At most 100 items. */\nexport const MAX_ITEMS = 100\n`,
      'src/billing/limits.ts': `export const apiKey = "${SECRET}"\nexport const LIMIT = 100\n`,
      'README.md': null,
    })
  })

  test('the owner, an admin, an Editor and a Viewer read the files and diffs, by owner/name in any case, repository id and connection id; credentials masked', async () => {
    const cases: Array<[Person, string]> = [
      [P.owner, REPO],
      [P.admin, 'Octo-Org/ALPHA'],
      [P.editor, git.alpha],
      [P.viewer, conn.alpha],
    ]
    for (const [who, repository] of cases) {
      const r = await callAs(who, 'get_push_changes', { repository, before: before.toUpperCase(), after })
      expect(codeOf(r)).toBeNull()
      const out = r.structuredContent
      expect(out).toMatchObject({ repository: { id: git.alpha, fullName: REPO }, before, after, status: 'ahead', commits: 1, complete: true })
      const byPath = Object.fromEntries((out.files as Array<Record<string, any>>).map((f) => [f.path, f]))
      expect(Object.keys(byPath).sort()).toEqual(['README.md', 'src/billing/limits.ts', 'src/todo.ts'])
      expect(byPath['src/todo.ts']).toMatchObject({ status: 'modified', previousPath: null, additions: 3, deletions: 0, patchOmitted: null })
      expect(byPath['src/todo.ts'].patch).toContain('+export const MAX_ITEMS = 100')
      expect(byPath['src/billing/limits.ts']).toMatchObject({ status: 'added', additions: 2, deletions: 0, patchOmitted: null })
      expect(byPath['src/billing/limits.ts'].patch).toContain('[REDACTED]')
      expect(byPath['src/billing/limits.ts'].patch).toContain('+export const LIMIT = 100')
      expect(byPath['README.md']).toMatchObject({ status: 'removed', additions: 0, patchOmitted: null })
      expect(byPath['README.md'].deletions).toBeGreaterThan(0)
      expect(out.diffBytes).toBeGreaterThan(0)
      expect(JSON.stringify(r)).not.toContain('abcdefghijklmnopqrstuvwxyz0123')
      expect(textOf(r)).toContain(`${REPO} ${before.slice(0, 12)}…${after.slice(0, 12)}: 1 commit, 3 files changed.`)
      expect(textOf(r)).toContain('- added src/billing/limits.ts (+2 −0)')
      // a model reads the text only (SYNC-1.2): the diffs are in it, masked
      expect(textOf(r)).toContain('src/todo.ts\n```diff\n')
      expect(textOf(r)).toContain('+export const MAX_ITEMS = 100')
      expect(textOf(r)).toContain('[REDACTED]')
    }
  })

  test('the same commit twice is identical, the commits the other way round are behind (no files); a commit GitHub does not have is not_found', async () => {
    const same = await callAs(P.viewer, 'get_push_changes', { repository: REPO, before: after, after })
    expect(same.structuredContent).toMatchObject({ status: 'identical', commits: 0, files: [], complete: true, diffBytes: 0 })
    expect(textOf(same)).toContain('No file changed.')
    const back = await callAs(P.viewer, 'get_push_changes', { repository: REPO, before: after, after: before })
    expect(back.structuredContent).toMatchObject({ status: 'behind', files: [] })
    const unknown = await callAs(P.viewer, 'get_push_changes', { repository: REPO, before, after: 'f'.repeat(40) })
    expect(codeOf(unknown)).toBe('not_found')
    // a new branch has no commit before it: all zeros is not a commit GitHub has
    expect(codeOf(await callAs(P.viewer, 'get_push_changes', { repository: REPO, before: '0'.repeat(40), after }))).toBe('not_found')
  })

  test('another organisation, a member without a role on the project and a repository of no live project: not_found; signed out: 401', async () => {
    for (const repository of [REPO, git.alpha, conn.alpha]) {
      expect(codeOf(await callAs(P.outsider, 'get_push_changes', { repository, before, after }))).toBe('not_found')
      expect(codeOf(await callAs(P.member, 'get_push_changes', { repository, before, after }))).toBe('not_found')
    }
    expect(codeOf(await callAs(P.outsider, 'get_push_changes', { organisation: c.orgA.slug, repository: REPO, before, after }))).toBe('not_found')
    // gamma is connected to an archived project only; nope is no repository at all
    expect(codeOf(await callAs(P.owner, 'get_push_changes', { repository: GAMMA, before, after }))).toBe('not_found')
    expect(codeOf(await callAs(P.owner, 'get_push_changes', { repository: 'octo-org/nope', before, after }))).toBe('not_found')
    expect(codeOf(await callAs(P.owner, 'get_push_changes', { repository: Bun.randomUUIDv7(), before, after }))).toBe('not_found')
    const res = await app.fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_push_changes', arguments: { repository: REPO, before, after } } }),
    })
    await res.body?.cancel()
    expect(res.status).toBe(401)
  })

  test('a push of 301 files is listed by file only and is incomplete (GitHub lists 300); a diff past 400 KB in all has none (size_limit)', async () => {
    const head = await headOf()
    const many = Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`gen/f${String(i).padStart(3, '0')}.txt`, `file ${i}\n`]))
    const big = await pushFiles(many)
    const r = await callAs(P.editor, 'get_push_changes', { repository: REPO, before: head, after: big })
    expect(r.structuredContent.files).toHaveLength(300)
    expect(r.structuredContent).toMatchObject({ complete: false, diffBytes: 0 })
    expect((r.structuredContent.files as Array<Record<string, unknown>>).every((f) => f.patch === null && f.patchOmitted === 'too_many_files')).toBe(true)
    expect(textOf(r)).toContain('GitHub lists at most 300 files')
    // every file is listed in the text a model reads (SYNC-1.2), with no diff and no fence
    expect(textOf(r)).toContain('- added gen/f299.txt (+1 −0) [no diff: too many files]')
    expect(textOf(r)).not.toContain('…and')
    expect(textOf(r)).not.toContain('```')

    const line = `${'x'.repeat(99)}\n`
    const large = await pushFiles({ 'size/a-small.md': 'small\n', 'size/b-large.md': line.repeat(4200) })
    const s = await callAs(P.editor, 'get_push_changes', { repository: REPO, before: big, after: large })
    const byPath = Object.fromEntries((s.structuredContent.files as Array<Record<string, any>>).map((f) => [f.path, f]))
    expect(byPath['size/a-small.md']).toMatchObject({ patchOmitted: null })
    expect(byPath['size/b-large.md']).toMatchObject({ patch: null, patchOmitted: 'size_limit', additions: 4200 })
    expect(s.structuredContent.diffBytes).toBeLessThanOrEqual(400 * 1024)
  })

  test("GitHub failing: a 500 is unavailable, its rate limit rate_limited, a suspended installation unavailable with no GitHub call; a repository removed from the installation is repository_not_connected", async () => {
    const args = { repository: REPO, before, after }
    const off500 = gh.fault({ path: /\/compare\//, status: 500, body: { message: 'boom' } })
    try {
      const r = await callAs(P.editor, 'get_push_changes', args)
      expect([codeOf(r), detailsOf(r).reason]).toEqual(['unavailable', 'github_unavailable'])
      expect(textOf(r)).not.toContain('boom')
    } finally {
      off500()
    }
    const offRate = gh.fault({ path: /\/compare\//, status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 60) }, body: { message: 'API rate limit exceeded' } })
    try {
      expect(codeOf(await callAs(P.editor, 'get_push_changes', args))).toBe('rate_limited')
    } finally {
      offRate()
    }
    const off422 = gh.fault({ path: /\/compare\//, status: 422, body: { message: 'No common ancestor' } })
    try {
      const r = await callAs(P.editor, 'get_push_changes', args)
      expect([codeOf(r), detailsOf(r).reason, detailsOf(r).status]).toEqual(['unavailable', 'github_error', 422])
    } finally {
      off422()
    }

    await w.t.admin`update git_installations set suspended_at = now() where id = ${installation}`
    try {
      const calls = gh.requests.filter((q) => q.path.includes('/compare/')).length
      const r = await callAs(P.editor, 'get_push_changes', args)
      expect([codeOf(r), detailsOf(r).reason]).toEqual(['unavailable', 'installation_suspended'])
      expect(gh.requests.filter((q) => q.path.includes('/compare/')).length).toBe(calls)
    } finally {
      await w.t.admin`update git_installations set suspended_at = null where id = ${installation}`
    }

    await w.t.admin`update repositories set removed_at = now() where id = ${git.alpha}`
    try {
      expect(codeOf(await callAs(P.editor, 'get_push_changes', args))).toBe('repository_not_connected')
    } finally {
      await w.t.admin`update repositories set removed_at = null where id = ${git.alpha}`
    }
    // and it reads again
    expect(codeOf(await callAs(P.editor, 'get_push_changes', args))).toBeNull()
  })

  test('the kill switch specs.repo_sync off: feature_disabled (list_linked_documents, which reads no GitHub, still answers); on again it reads', async () => {
    await setFlag('specs.repo_sync', { enabled: true, denyOrgs: [A] })
    try {
      const r = await callAs(P.owner, 'get_push_changes', { repository: REPO, before, after })
      expect([codeOf(r), detailsOf(r).flag]).toEqual(['feature_disabled', 'specs.repo_sync'])
      expect(codeOf(await callAs(P.owner, 'list_linked_documents', { project: project.key, paths: ['src/todo.ts'] }))).toBeNull()
      // a member who may not see the repository still gets not_found, not the switch
      expect(codeOf(await callAs(P.member, 'get_push_changes', { repository: REPO, before, after }))).toBe('not_found')
    } finally {
      await setFlag('specs.repo_sync', null)
    }
    expect(codeOf(await callAs(P.owner, 'get_push_changes', { repository: REPO, before, after }))).toBeNull()
  })

  test('input: commits of 40 hexadecimal characters, a repository id or owner/name, no other field', async () => {
    const bad: Array<Record<string, unknown>> = [
      { repository: REPO, before: 'abc', after },
      { repository: REPO, before, after: `${after}0` },
      { repository: REPO, before: 'g'.repeat(40), after },
      { repository: 'not a repository', before, after },
      { repository: '', before, after },
      { repository: `${'o'.repeat(150)}/${'n'.repeat(60)}`, before, after },
      { repository: REPO, before, after, extra: true },
      { repository: REPO, before },
    ]
    for (const args of bad) expect(codeOf(await callAs(P.editor, 'get_push_changes', args))).toBe('invalid_input')
  })

  test("the Ask the agent client's token lists both tools and reads with them", async () => {
    const client = await clientOf(P.viewer, { clientId: SPECS_AGENT_CLIENT_ID })
    try {
      const names = (await client.listTools()).tools.map((t) => t.name)
      expect(names).toContain('get_push_changes')
      expect(names).toContain('list_linked_documents')
      const r = (await client.callTool({ name: 'get_push_changes', arguments: { repository: git.alpha, before, after } })) as ToolResult
      expect(codeOf(r)).toBeNull()
      const l = (await client.callTool({ name: 'list_linked_documents', arguments: { project: project.key, repository: git.alpha, paths: (r.structuredContent.files as Array<{ path: string }>).map((f) => f.path) } })) as ToolResult
      expect(codeOf(l)).toBeNull()
      expect((l.structuredContent.documents as Array<{ id: string }>).map((d) => d.id)).toEqual([docs.billing, docs.requirements])
    } finally {
      await client.close()
    }
  })
})

// ---- list_linked_documents ----

describe('list_linked_documents', () => {
  const PATHS = ['src/todo.ts', 'src/billing/v2/rate.ts', 'src/billingx.ts', '/package.json', 'docs/ドキュメント.md', 'README.md', 'src/deleted-only.ts', './src/todo.ts', 'src/beta-only.ts']

  test('the documents whose code links point at the files or their folders, in document order, then the paths no live document links', async () => {
    const r = await callAs(P.editor, 'list_linked_documents', { project: project.key, paths: PATHS })
    expect(codeOf(r)).toBeNull()
    const out = r.structuredContent
    expect(out.project).toMatchObject({ id: project.id, key: project.key, name: 'Sync' })
    expect(out.repository).toBeNull()
    expect(out.truncated).toBe(false)
    expect(out.unlinkedPaths).toEqual(['src/billingx.ts', 'README.md', 'src/deleted-only.ts'])
    expect((out.documents as Array<Record<string, any>>).map((d) => [d.id, d.kind, d.title, d.spec?.slug ?? null])).toEqual([
      [docs.billing, 'system_design', 'Billing service', null],
      [docs.zeta, 'system_design', 'Zeta service', null],
      [docs.requirements, 'requirements', expect.any(String), 'todo-list'],
    ])
    const billing = out.documents[0]
    expect(billing.links).toEqual([
      { target: 'src/todo.ts', match: 'file', lines: { from: 2, to: 4 }, status: 'unchecked', paths: ['src/todo.ts'], pathCount: 1 },
      { target: 'package.json', match: 'file', lines: null, status: 'unchecked', paths: ['package.json'], pathCount: 1 },
      { target: 'docs/ドキュメント.md', match: 'file', lines: null, status: 'unchecked', paths: ['docs/ドキュメント.md'], pathCount: 1 },
      // folder references are stored after the Markdown links
      { target: 'src/billing', match: 'folder', lines: null, status: 'unchecked', paths: ['src/billing/v2/rate.ts'], pathCount: 1 },
    ])
    // the document's own page, not the project's
    expect(billing.url).toEndWith(`/specs/${project.key}/design/billing`)
    expect(out.documents[2].url).toContain('/s/todo-list/requirements')
    expect(out.documents[1].links.map((l: { target: string }) => l.target)).toEqual(['src/todo.ts', 'src/beta-only.ts'])
    expect(textOf(r)).toContain('3 documents of SYN link these files')
    expect(textOf(r)).toContain('3 of the paths no document links')
  })

  test('with a repository only the documents resolved against it: alpha leaves out the design of beta, beta keeps only it; one not connected to the project is repository_not_connected', async () => {
    const alpha = await callAs(P.viewer, 'list_linked_documents', { project: project.id, repository: REPO, paths: PATHS })
    expect(alpha.structuredContent.repository).toEqual({ id: git.alpha, fullName: REPO })
    expect((alpha.structuredContent.documents as Array<{ id: string }>).map((d) => d.id)).toEqual([docs.billing, docs.requirements])
    expect(alpha.structuredContent.unlinkedPaths).toEqual(['src/billingx.ts', 'README.md', 'src/deleted-only.ts', 'src/beta-only.ts'])
    const beta = await callAs(P.viewer, 'list_linked_documents', { project: project.key, repository: conn.beta, paths: PATHS })
    expect(beta.structuredContent.repository).toEqual({ id: git.beta, fullName: BETA })
    expect((beta.structuredContent.documents as Array<{ id: string }>).map((d) => d.id)).toEqual([docs.zeta])
    for (const repository of [GAMMA, git.gamma, 'octo-org/nope', Bun.randomUUIDv7()]) {
      expect(codeOf(await callAs(P.viewer, 'list_linked_documents', { project: project.key, repository, paths: PATHS }))).toBe('repository_not_connected')
    }
  })

  test('SYNC-1.2: without paths, every document with code links (match link, no paths); with a repository only those resolved against it; each role, not another organisation or a member without a role', async () => {
    const all = await callAs(P.viewer, 'list_linked_documents', { project: project.key })
    expect(codeOf(all)).toBeNull()
    expect(all.structuredContent).toMatchObject({ repository: null, unlinkedPaths: [], truncated: false })
    expect((all.structuredContent.documents as Array<{ id: string }>).map((d) => d.id)).toEqual([docs.billing, docs.zeta, docs.requirements])
    expect(all.structuredContent.documents[0].links).toEqual([
      { target: 'src/todo.ts', match: 'link', lines: { from: 2, to: 4 }, status: 'unchecked', paths: [], pathCount: 0 },
      { target: 'package.json', match: 'link', lines: null, status: 'unchecked', paths: [], pathCount: 0 },
      { target: 'docs/ドキュメント.md', match: 'link', lines: null, status: 'unchecked', paths: [], pathCount: 0 },
      { target: 'src/billing', match: 'link', lines: null, status: 'unchecked', paths: [], pathCount: 0 },
    ])
    expect(textOf(all)).toContain('3 documents of SYN have code links:')
    expect(textOf(all)).not.toContain('unlinkedPaths')
    const alpha = await callAs(P.editor, 'list_linked_documents', { project: project.id, repository: REPO })
    expect((alpha.structuredContent.documents as Array<{ id: string }>).map((d) => d.id)).toEqual([docs.billing, docs.requirements])
    const beta = await callAs(P.owner, 'list_linked_documents', { project: project.key, repository: conn.beta })
    expect((beta.structuredContent.documents as Array<{ id: string }>).map((d) => d.id)).toEqual([docs.zeta])
    expect(textOf(beta)).toContain('1 document of SYN has code links:')
    expect(((await callAs(P.admin, 'list_linked_documents', { project: project.key })).structuredContent.documents as unknown[]).length).toBe(3)
    expect(codeOf(await callAs(P.viewer, 'list_linked_documents', { project: project.key, repository: GAMMA }))).toBe('repository_not_connected')
    expect(codeOf(await callAs(P.outsider, 'list_linked_documents', { project: project.id }))).toBe('not_found')
    expect(codeOf(await callAs(P.member, 'list_linked_documents', { project: project.key }))).toBe('not_found')
    // an empty list of paths is still refused: no paths is said by leaving them out
    expect(codeOf(await callAs(P.editor, 'list_linked_documents', { project: project.key, paths: [] }))).toBe('invalid_input')
  })

  test('RPO-1: a link that names a repository is listed for that repository, with its name; the same path of the own repository is another link', async () => {
    const pay = await design('pay', 'Pay service', '# Pay\n\nHere [todo](../../src/todo.ts), there #[[file:octo-org/beta//src/todo.ts#L3]] and #[[file:Octo-Org/Beta//src/todo.ts#L3]].\n\nNot connected: #[[file:octo-org/gamma//src/todo.ts]].\n')
    try {
      const linksOf = (r: ToolResult) => (r.structuredContent.documents as Array<{ id: string; links: Array<Record<string, unknown>> }>).find((d) => d.id === pay)?.links.map((l) => [l.repository, l.target, l.lines])
      const paths = ['src/todo.ts']
      const here = [undefined, 'src/todo.ts', null]
      const there = ['octo-org/beta', 'src/todo.ts', { from: 3, to: null }]
      expect(linksOf(await callAs(P.viewer, 'list_linked_documents', { project: project.key, repository: REPO, paths }))).toEqual([here])
      const beta = await callAs(P.viewer, 'list_linked_documents', { project: project.key, repository: BETA, paths })
      expect(linksOf(beta)).toEqual([there])
      expect(textOf(beta)).toContain('octo-org/beta//src/todo.ts')
      // without a repository, every one of them; without paths too
      const all = [here, there, ['octo-org/gamma', 'src/todo.ts', null]]
      expect(linksOf(await callAs(P.viewer, 'list_linked_documents', { project: project.key, paths }))).toEqual(all)
      expect(linksOf(await callAs(P.viewer, 'list_linked_documents', { project: project.key }))).toEqual(all)
      expect(linksOf(await callAs(P.viewer, 'list_linked_documents', { project: project.key, repository: BETA }))).toEqual([there])
    } finally {
      expect((await w.call(P.owner, 'DELETE', `${org()}/documents/${pay}`)).status).toBe(204)
    }
  })

  test('RPO-14: for a push to a release branch, the documents about that release answer for the paths they link, and the others for the rest', async () => {
    const release = await w.call(P.owner, 'POST', `${org()}/spec-projects/${project.id}/releases`, { name: 'Version 5', kind: 'release', repositories: [{ repositoryId: conn.alpha, refType: 'branch', ref: 'release/5' }] })
    expect(release.status).toBe(201)
    const five = await design('todo-five', 'Todo in version 5', '# Todo\n\nSee [todo](../../src/todo.ts).')
    try {
      expect((await w.call(P.editor, 'PUT', `${org()}/documents/${five}/release`, { releaseId: release.body.release.id })).status).toBe(200)
      const args = { project: project.key, repository: REPO, paths: ['src/todo.ts', 'src/billing/v2/rate.ts'] }
      const said = (r: ToolResult) => (r.structuredContent.documents as Array<{ id: string; release?: string; links: Array<{ paths: string[] }> }>).map((d) => [d.id, d.release, d.links.flatMap((l) => l.paths)])
      const pushed = await callAs(P.viewer, 'list_linked_documents', { ...args, branch: 'release/5' })
      expect(said(pushed)).toEqual([[five, 'Version 5', ['src/todo.ts']], [docs.billing, undefined, ['src/billing/v2/rate.ts']]])
      expect(textOf(pushed)).toContain('about Version 5')
      expect(textOf(pushed)).toContain('The documents without a release describe the default branch, not release/5: say so')
      // another branch, the default branch, and no branch: the documents about today
      const today = said(await callAs(P.viewer, 'list_linked_documents', args))
      expect(today.map(([id]) => id)).not.toContain(five)
      const other = await callAs(P.viewer, 'list_linked_documents', { ...args, branch: 'release/4' })
      expect(said(other)).toEqual(today)
      expect(textOf(other)).toContain('These documents describe the default branch, not release/4: say so')
      await setFlag('specs.release_fixes', { enabled: false })
      expect(said(await callAs(P.viewer, 'list_linked_documents', { ...args, branch: 'release/5' }))).toEqual(today)
    } finally {
      await setFlag('specs.release_fixes', null)
      expect((await w.call(P.owner, 'DELETE', `${org()}/documents/${five}`)).status).toBe(204)
    }
  })

  test('RUL-1.2: the rules that rest on lines of the files come by name, with what became of the lines; a document with evidence alone is found; what does not count is left out', async () => {
    const SHA = 'c'.repeat(40)
    const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/documents`, { kind: 'feature', name: 'refunds', title: 'Refunds' })
    expect(res.status).toBe(201)
    const feature: string = res.body.id
    const long = `Refunds over 500 need a second person${' and a reason'.repeat(30)}.`
    await write(feature, `# Refunds\n\n## Requirements\n\n- REQ-REF-001: ${long}\n- REQ-REF-002: Late fees start after 14 days.\n- REQ-REF-003: A gift is paid to the giver.\n`)
    const at = (path: string, from: number, over: Partial<CheckedCode> = {}): CheckedCode => ({ repositoryId: conn.alpha, repository: REPO, path, lineFrom: from, lineTo: from + 1, commit: SHA, blob: null, routine: null, part: null, text: `line ${from} of ${path}`, state: 'checked', checkedAt: new Date(), seen: true, ...over })
    const [inDocs, inBilling] = await w.t.db.withOrg(A, async (tx) => {
      const place = (id: string, text: string) => ({ anchor: { id, text } as SourceAnchor, suggestionId: null })
      const by = { userId: P.editor.userId, source: 'person' as const }
      const ids = (made: InsertedSource[]) => made.map((m) => ('id' in m ? m.id : ''))
      return [
        ids(await insertSources(tx, by, { id: feature, projectId: project.id }, [
          { ...place('REQ-REF-001', long), checked: codeSource(at('src/refund.ts', 4)) },
          { ...place('REQ-REF-001', long), checked: codeSource(at('src/refund.ts', 20)) },
          { ...place('REQ-REF-002', 'Late fees start after 14 days.'), checked: codeSource(at('src/fee.ts', 7)) },
          { ...place('REQ-REF-003', 'A gift is paid to the giver.'), checked: codeSource(at('src/refund.ts', 40)) },
          { ...place('REQ-REF-003', 'A gift is paid to the giver.'), checked: codeSource(at('src/todo.ts', 1, { repositoryId: conn.beta, repository: BETA })) },
          { ...place('REQ-REF-002', 'Late fees start after 14 days.'), checked: codeSource(at('src/new.ts', 2, { state: 'unchecked', commit: null, checkedAt: null, text: null, seen: false })) },
        ], new Date())),
        ids(await insertSources(tx, by, { id: docs.billing, projectId: project.id }, [{ ...place('#limits', 'Limits'), checked: codeSource(at('src/todo.ts', 2)) }], new Date())),
      ] as const
    }, { userId: P.editor.userId })
    try {
      await w.t.admin`update requirement_source_code set state = 'changed', changed_at = now(), now_path = 'src/moved.ts', now_commit_sha = ${'d'.repeat(40)}, now_line_from = 9, now_line_to = 10, now_lines = 'other lines', seen_commit_sha = ${'d'.repeat(40)} where source_id = ${inDocs[1]!}`
      await w.t.admin`update requirement_source_code set state = 'gone', changed_at = now() where source_id = ${inDocs[2]!}`
      const paths = ['src/refund.ts', './src/fee.ts', 'src/todo.ts', 'README.md', 'src/new.ts']
      const r = await callAs(P.viewer, 'list_linked_documents', { project: project.key, repository: REPO, paths })
      expect(codeOf(r)).toBeNull()
      const byId = new Map((r.structuredContent.documents as Array<Record<string, any>>).map((d) => [d.id, d]))
      // a document without a link to the files comes after those that link them
      expect([...byId.keys()]).toEqual([docs.billing, docs.requirements, feature])
      const checked = { state: 'checked', commit: SHA, now: null }
      const cut = `${long.slice(0, 299)}…`
      expect(byId.get(feature)).toMatchObject({ kind: 'feature', title: 'Refunds', spec: null, links: [], ruleCount: 3 })
      expect(byId.get(feature)!.rules).toEqual([
        {
          id: 'REQ-REF-001',
          text: cut,
          code: [
            { repository: REPO, path: 'src/refund.ts', from: 4, to: 5, ...checked },
            { repository: REPO, path: 'src/refund.ts', from: 20, to: 21, state: 'changed', commit: 'd'.repeat(40), now: { path: 'src/moved.ts', from: 9, to: 10 } },
          ],
        },
        {
          id: 'REQ-REF-002',
          text: 'Late fees start after 14 days.',
          code: [
            { repository: REPO, path: 'src/fee.ts', from: 7, to: 8, state: 'gone', commit: SHA, now: null },
            { repository: REPO, path: 'src/new.ts', from: 2, to: 3, state: 'unchecked', commit: null, now: null },
          ],
        },
        { id: 'REQ-REF-003', text: 'A gift is paid to the giver.', code: [{ repository: REPO, path: 'src/refund.ts', from: 40, to: 41, ...checked }] },
      ])
      expect(byId.get(docs.billing)).toMatchObject({ rules: [{ id: '#limits', text: 'Limits', code: [{ path: 'src/todo.ts', from: 2, to: 3 }] }], ruleCount: 1 })
      expect(byId.get(docs.requirements)).toMatchObject({ rules: [], ruleCount: 0 })
      expect(r.structuredContent.unlinkedPaths).toEqual(['README.md'])
      expect(textOf(r)).toContain(`(${feature}): rules on these lines: REQ-REF-001 (code changed), REQ-REF-002 (code gone), REQ-REF-003`)
      // the code itself is not in the answer
      expect(JSON.stringify(r)).not.toContain('other lines')
      expect(JSON.stringify(r)).not.toContain('line 4 of')
      // by the place where the changed lines are now; and in the other repository
      const rulesOf = async (args: Record<string, unknown>) => ((await callAs(P.viewer, 'list_linked_documents', { project: project.key, ...args })).structuredContent.documents as Array<{ id: string; rules: Array<{ id: string }> }>).find((d) => d.id === feature)?.rules.map((x) => x.id)
      expect(await rulesOf({ repository: REPO, paths: ['src/moved.ts'] })).toEqual(['REQ-REF-001'])
      expect(await rulesOf({ repository: BETA, paths: ['src/todo.ts', 'src/refund.ts'] })).toEqual(['REQ-REF-003'])
      expect(await rulesOf({ paths: ['src/todo.ts'] })).toEqual(['REQ-REF-003'])
      // a folder is no file, and without paths no rule is named
      expect(await rulesOf({ paths: ['src'] })).toBeUndefined()
      const all = await callAs(P.viewer, 'list_linked_documents', { project: project.key })
      expect((all.structuredContent.documents as Array<{ ruleCount: number }>).map((d) => d.ruleCount)).toEqual([0, 0, 0])
      // the short cut of a push: a file that only a rule rests on is worth a run
      const any = (path: string) => w.t.db.withOrg(A, (tx) => anyDocumentLinks(tx, { projectId: project.id, repositoryId: conn.alpha, paths: [path] }))
      expect([await any('src/refund.ts'), await any('/src/moved.ts'), await any('src/nobody.ts')]).toEqual([true, true, false])
      // removed, waiting with a suggestion, its rule gone from the text: none of these counts
      await w.t.admin`update requirement_sources set removed_at = now() where id = ${inDocs[0]!}`
      await w.t.admin`update requirement_sources set anchor_gone_at = now() where id = ${inDocs[3]!}`
      expect(await rulesOf({ repository: REPO, paths: ['src/refund.ts'] })).toEqual(['REQ-REF-001'])
      await w.t.admin`update requirement_sources set removed_at = now() where id = ${inDocs[1]!}`
      expect(await any('src/refund.ts')).toBe(false)
      // the switch off: as before
      await setFlag('specs.rule_evidence', { enabled: false })
      const off = await callAs(P.viewer, 'list_linked_documents', { project: project.key, repository: REPO, paths })
      expect((off.structuredContent.documents as Array<{ id: string; ruleCount: number }>).map((d) => [d.id, d.ruleCount])).toEqual([[docs.billing, 0], [docs.requirements, 0]])
      expect(off.structuredContent.unlinkedPaths).toEqual(['src/refund.ts', 'src/fee.ts', 'README.md', 'src/new.ts'])
    } finally {
      await setFlag('specs.rule_evidence', null)
      await w.t.admin`delete from requirement_sources where id = any(${`{${[...inDocs, ...inBilling].join(',')}}`}::uuid[])`
      expect((await w.call(P.owner, 'DELETE', `${org()}/documents/${feature}`)).status).toBe(204)
    }
  })

  test('each role of the project reads it; another organisation, a member without a role, an archived or unknown project: not_found', async () => {
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) {
      const r = await callAs(who, 'list_linked_documents', { project: project.key, paths: ['src/todo.ts'] })
      expect((r.structuredContent.documents as unknown[]).length).toBe(3)
    }
    expect(codeOf(await callAs(P.outsider, 'list_linked_documents', { project: project.key, paths: ['src/todo.ts'] }))).toBe('not_found')
    expect(codeOf(await callAs(P.outsider, 'list_linked_documents', { project: project.id, paths: ['src/todo.ts'] }))).toBe('not_found')
    expect(codeOf(await callAs(P.member, 'list_linked_documents', { project: project.key, paths: ['src/todo.ts'] }))).toBe('not_found')
    expect(codeOf(await callAs(P.owner, 'list_linked_documents', { project: 'ARC', paths: ['src/todo.ts'] }))).toBe('not_found')
    expect(codeOf(await callAs(P.owner, 'list_linked_documents', { project: 'NOPE', paths: ['src/todo.ts'] }))).toBe('not_found')
  })

  test("a deleted spec's documents and a deleted document drop out; no linked document is an empty list with every path unlinked", async () => {
    const old = await spec('Old list', '# Requirements: Old list\n\nIt linked [old](../../../src/old-only.ts).\n')
    const before = await callAs(P.editor, 'list_linked_documents', { project: project.key, paths: ['src/old-only.ts'] })
    expect((before.structuredContent.documents as Array<{ id: string }>).map((d) => d.id)).toEqual([old.requirements])
    expect((await w.call(P.owner, 'DELETE', `${org()}/specs/${old.id}`)).status).toBe(204)
    const after = await callAs(P.editor, 'list_linked_documents', { project: project.key, paths: ['src/old-only.ts', 'src/deleted-only.ts'] })
    expect(after.structuredContent).toMatchObject({ documents: [], unlinkedPaths: ['src/old-only.ts', 'src/deleted-only.ts'], truncated: false })
    expect(textOf(after)).toBe('No document of SYN links these files.')
  })

  test('input: 1 to 500 paths of at most 1,024 characters from the repository root, one line, no .. or backslash', async () => {
    const ok = await callAs(P.editor, 'list_linked_documents', { project: project.key, paths: [...Array.from({ length: 499 }, (_, i) => `x/${i}.ts`), 'src/todo.ts'] })
    expect(codeOf(ok)).toBeNull()
    expect((ok.structuredContent.documents as unknown[]).length).toBe(3)
    expect(ok.structuredContent.unlinkedPaths).toHaveLength(499)
    expect(codeOf(await callAs(P.editor, 'list_linked_documents', { project: project.key, paths: [`src/${'a'.repeat(1020)}`] }))).toBeNull()
    const bad: unknown[] = [[], Array.from({ length: 501 }, (_, i) => `x/${i}.ts`), ['../etc/passwd'], ['src/../../x'], ['src\\todo.ts'], ['src/todo.ts\nREADME.md'], [`src/${'a'.repeat(1021)}`], [''], 'src/todo.ts']
    for (const paths of bad) expect(codeOf(await callAs(P.editor, 'list_linked_documents', { project: project.key, paths }))).toBe('invalid_input')
    expect(codeOf(await callAs(P.editor, 'list_linked_documents', { project: project.key, paths: ['a.ts'], repository: 'not a repository' }))).toBe('invalid_input')
  })
})

// ---- the short cut ----

describe('a code push trigger with linkedFilesOnly', () => {
  let linked: { id: string }
  let every: { id: string }
  let release: { id: string }

  beforeAll(async () => {
    linked = await automation({ type: 'code_push', repositoryId: git.alpha, linkedFilesOnly: true })
    every = await automation({ type: 'code_push', repositoryId: git.alpha })
    release = await automation({ type: 'code_push', repositoryId: git.alpha, branches: ['release/*'], linkedFilesOnly: true })
  })

  test('a push that changes no linked file is skipped no_linked_documents: no action job, no model turn, no cost; without the setting it runs; another branch starts nothing', async () => {
    const pushed = await pushAndDeliver({ [unlinked()]: 'a note\n' })
    const runs = await runsOf(linked.id)
    expect(runs.map((r) => [r.status, r.skippedReason, r.cost])).toEqual([['skipped', 'no_linked_documents', null]])
    expect(runs[0]!.summary).toEqual({ type: 'code_push', deliveryId: pushed.deliveryId, repositoryId: git.alpha, commit: pushed.commit, before: pushed.before })
    expect(await actionJobsOf(runs.map((r) => r.id))).toEqual([])
    const plain = await runsOf(every.id)
    expect(plain.map((r) => [r.status, r.skippedReason])).toEqual([['queued', null]])
    expect(await actionJobsOf(plain.map((r) => r.id))).toEqual([{ runId: plain[0]!.id }])
    expect(await runsOf(release.id)).toEqual([])
    // the run's page reads the reason (the API's schema knows it)
    const page = await w.call(P.viewer, 'GET', `${org()}/automations/${linked.id}/runs`)
    expect(page.status).toBe(200)
    expect(AutomationRun.parse(page.body.items[0])).toMatchObject({ status: 'skipped', skippedReason: 'no_linked_documents' })
    // the automation is not counted as failing for it
    const [row] = (await w.t.admin`select failure_streak as "streak", paused_reason as "paused" from automations where id = ${linked.id}`) as Array<{ streak: number; paused: string | null }>
    expect(row).toEqual({ streak: 0, paused: null })
  })

  test('a linked file, a file in a linked folder, a renamed linked file and a path in another script run; files only a deleted document or the other repository links are skipped', async () => {
    const start = (await runsOf(linked.id)).length
    await pushAndDeliver({ 'src/todo.ts': `${fixture('src/todo.ts')}\n// changed by a push\n` })
    await pushAndDeliver({ 'src/billing/v3/rate.ts': 'export const RATE = 1\n' })
    await pushAndDeliver({ 'src/deleted-only.ts': 'x\n' })
    await pushAndDeliver({ 'src/beta-only.ts': 'x\n' })
    await pushAndDeliver({ 'package.json': null, 'pkg/package.json': fixture('package.json') })
    await pushAndDeliver({ 'docs/ドキュメント.md': '# 文書\n' })
    expect((await runsOf(linked.id)).slice(start).map((r) => [r.status, r.skippedReason])).toEqual([
      ['queued', null],
      ['queued', null],
      ['skipped', 'no_linked_documents'],
      ['skipped', 'no_linked_documents'],
      ['queued', null],
      ['queued', null],
    ])
  })

  test('when the payload may not list every changed file the run goes on: a forced push, a new branch, 20 commits, a commit without its lists', async () => {
    const start = (await runsOf(linked.id)).length
    await pushAndDeliver({ [unlinked()]: 'x\n' }, (p) => ({ ...p, forced: true }))
    await pushAndDeliver({ [unlinked()]: 'x\n' }, (p) => ({ ...p, created: true, before: '0'.repeat(40) }))
    await pushAndDeliver({ [unlinked()]: 'x\n' }, (p) => ({ ...p, commits: Array.from({ length: 20 }, () => p.commits[0]) }))
    await pushAndDeliver({ [unlinked()]: 'x\n' }, (p) => ({ ...p, commits: [{ ...p.commits[0], added: undefined }] }))
    // 19 commits listed in full are still read
    await pushAndDeliver({ [unlinked()]: 'x\n' }, (p) => ({ ...p, commits: Array.from({ length: 19 }, () => p.commits[0]) }))
    const runs = (await runsOf(linked.id)).slice(start)
    expect(runs.map((r) => [r.status, r.skippedReason])).toEqual([
      ['queued', null],
      ['queued', null],
      ['queued', null],
      ['queued', null],
      ['skipped', 'no_linked_documents'],
    ])
    // a new branch has no commit before it
    expect(runs[1]!.summary.before).toBeUndefined()
  })

  test('the same delivery again starts nothing; the setting turned off after the push arrived lets the run go on', async () => {
    const start = (await runsOf(linked.id)).length
    const deliveryId = Bun.randomUUIDv7()
    await pushFiles({ [unlinked()]: 'x\n' })
    const payload = pushPayload()
    await deliver(payload, deliveryId)
    await deliver(payload, deliveryId)
    // turned off between the delivery and its job
    const off = await w.call(P.editor, 'PATCH', `${org()}/automations/${linked.id}`, { trigger: { type: 'code_push', repositoryId: git.alpha, linkedFilesOnly: false } })
    expect(off.status).toBe(200)
    expect((await run(PUSH_JOB)).filter(Boolean)).toEqual([])
    expect((await runsOf(linked.id)).slice(start).map((r) => [r.status, r.skippedReason, r.summary.deliveryId])).toEqual([['queued', null, deliveryId]])
    const on = await w.call(P.editor, 'PATCH', `${org()}/automations/${linked.id}`, { trigger: { type: 'code_push', repositoryId: git.alpha, linkedFilesOnly: true } })
    expect(on.status).toBe(200)
    expect(on.body.automation?.trigger ?? on.body.trigger).toMatchObject({ linkedFilesOnly: true })
  })
})

// ---- SYNC-1.2: Detect code drift ----

describe('SYNC-1.2: Detect code drift, its first run and its kill switch', () => {
  const ENTRY = 'detect-code-drift'
  const MAX_COST = AutomationRestrictions.parse(DETECT_CODE_DRIFT_ENTRY.restrictions ?? {}).maxCostUsdPerRun
  /** EMP: alpha connected, no document yet, and no built-in skill (as a project made before Detect code drift shipped). */
  const empty = { id: '', key: 'EMP' }
  const listOf = (who: Person | null, projectId: string) => app.call(who, 'GET', `${org()}/spec-projects/${projectId}/recommended-automations`)
  const addOf = (who: Person | null, projectId: string, body?: unknown, headers?: Record<string, string>) =>
    app.call(who, 'POST', `${org()}/spec-projects/${projectId}/recommended-automations/${ENTRY}/add`, body, headers)
  const entryIn = async (projectId: string) => ((await listOf(P.viewer, projectId)).body.items as Array<Record<string, any>>).find((e) => e.id === ENTRY)
  const errorOf = (a: { status: number; body: any }) => [a.status, a.body?.error?.code, a.body?.error?.details?.reason ?? a.body?.error?.details?.[0]?.path]
  const removeAll = async (projectId: string) => {
    for (const row of (await w.t.admin`select id from automations where project_id = ${projectId} and recommended_id = ${ENTRY}`) as Array<{ id: string }>) {
      expect((await app.call(P.owner, 'DELETE', `${org()}/automations/${row.id}`)).status).toBe(200)
    }
  }

  beforeAll(async () => {
    const owner = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(
      A,
      async (tx) => {
        const p = await createProject(tx, sctx, owner, { name: 'Empty', key: empty.key, description: 'SYNC-1.2', visibility: 'private' }, { builtinSkills: false })
        empty.id = p.id
        await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
        await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
        await connectRepository(tx, sctx, owner, p.id, { gitRepositoryId: git.alpha })
      },
      { userId: P.owner.userId },
    )
  })

  test("the list offers it with its trigger and its first run's estimate: SYN's 2 design documents with code links, 1 on each repository (requirements and a deleted design do not count); EMP's none", async () => {
    const entry = await entryIn(project.id)
    expect(entry).toMatchObject({ version: DETECT_CODE_DRIFT_ENTRY.version, name: 'Detect code drift', skill: 'detect-code-drift', added: [] })
    expect(entry!.trigger).toEqual({ type: 'code_push', branches: [], linkedFilesOnly: true })
    expect(entry!.action.tools).toMatchObject({ comment_on_document: 'allow', suggest_spec_change: 'deny' })
    expect(entry!.firstRun).toEqual({
      scope: 'design_documents_with_code_links',
      documents: 2,
      estimatedCostUsd: 0.1,
      maxCostUsd: MAX_COST,
      // RPO-13: a month of 20 pushes that change a linked file, each read with two documents (one where there is one)
      monthlyRuns: 20,
      monthlyCostUsd: 2,
      repositories: [
        { repositoryId: git.alpha, documents: 1, estimatedCostUsd: 0.05, monthlyCostUsd: 1 },
        { repositoryId: git.beta, documents: 1, estimatedCostUsd: 0.05, monthlyCostUsd: 1 },
      ],
    })
    expect((await entryIn(empty.id))!.firstRun).toEqual({ scope: 'design_documents_with_code_links', documents: 0, estimatedCostUsd: 0, maxCostUsd: MAX_COST, monthlyRuns: 20, monthlyCostUsd: 0, repositories: [] })
    const none = await callAs(P.viewer, 'list_linked_documents', { project: empty.key, repository: REPO })
    expect(textOf(none)).toBe(`No document of ${empty.key} has code links into ${REPO}.`)
    // the answer is what the web app's schema reads
    const listed = (await listOf(P.editor, project.id)).body
    expect(() => RecommendedAutomationList.parse(listed)).not.toThrow()
  })

  test("Add with firstRun on a repository with nothing to check adds the automation and starts nothing, and gives a project without the skill its copy (once); a spec's design with a code link then counts", async () => {
    // the project's copies of the skill, each with who added it (a person's Add built-in skill event; null: made with the project)
    const skillCopies = async (projectId: string) =>
      (await w.t.admin`
        select d.name, (select a.actor_user_id::text from spec_activity a where a.object_id = d.id::text and a.verb = 'specs.project_document.created' limit 1) as "addedBy"
        from spec_documents d where d.project_id = ${projectId} and d.kind = 'skill' and d.skill_source = 'builtin/detect-code-drift' and d.deleted_at is null`) as Array<{ name: string; addedBy: string | null }>
    expect(await skillCopies(empty.id)).toEqual([])
    expect(await skillCopies(project.id)).toEqual([{ name: 'detect-code-drift', addedBy: null }])
    const a = await addOf(P.editor, empty.id, { repositoryId: git.alpha, firstRun: true })
    expect(a.status).toBe(201)
    expect(a.body.firstRun).toBeNull()
    expect(a.body.automation).toMatchObject({ enabled: false, recommended: { entryId: ENTRY, version: DETECT_CODE_DRIFT_ENTRY.version } })
    expect(await runsOf(a.body.automation.id)).toEqual([])
    // the copy, by the person, as Add built-in skill makes it; a project that has it gets no second
    expect(await skillCopies(empty.id)).toEqual([{ name: 'detect-code-drift', addedBy: P.editor.userId }])
    const forSyn = await addOf(P.editor, project.id, { repositoryId: git.alpha })
    expect(forSyn.status).toBe(201)
    expect(await skillCopies(project.id)).toEqual([{ name: 'detect-code-drift', addedBy: null }])
    await removeAll(project.id)
    // a feature spec's design with a code link: a design document, resolved against the project's first repository
    const res = await app.call(P.editor, 'POST', `${org()}/spec-projects/${empty.id}/specs`, { name: 'Greeting', type: 'feature' })
    expect(res.status).toBe(201)
    const designDoc = (res.body.documents as Array<{ id: string; kind: string }>).find((d) => d.kind === 'design')
    expect(designDoc).toBeDefined()
    await write(designDoc!.id, '# Design: Greeting\n\nThe limit is in [todo](../../../src/todo.ts).\n')
    expect((await entryIn(empty.id))!.firstRun).toMatchObject({ documents: 1, estimatedCostUsd: 0.05, repositories: [{ repositoryId: git.alpha, documents: 1, estimatedCostUsd: 0.05, monthlyCostUsd: 1 }] })
    await removeAll(empty.id)
  })

  test('Add with firstRun: true starts the first run as the person on the chosen repository: queued, what started it, an action job, the audit row; the answer carries it', async () => {
    const a = await addOf(P.editor, project.id, { repositoryId: git.beta, firstRun: true })
    expect(a.status).toBe(201)
    const auto = a.body.automation
    expect(auto).toMatchObject({ enabled: false, trigger: { type: 'code_push', repositoryId: git.beta, linkedFilesOnly: true } })
    const run = AutomationRun.parse(a.body.firstRun)
    expect(run).toMatchObject({ automationId: auto.id, status: 'queued', skippedReason: null, requestedBy: { userId: P.editor.userId } })
    expect(run.triggerSummary).toEqual({ type: 'first_run', repositoryId: git.beta, documents: 1 })
    expect((await runsOf(auto.id)).map((r) => [r.id, r.status, r.summary])).toEqual([[run.id, 'queued', { type: 'first_run', repositoryId: git.beta, documents: 1 }]])
    expect(await actionJobsOf([run.id])).toEqual([{ runId: run.id }])
    const [perms] = (await w.t.admin`select effective_permissions->>'runAsUserId' as "runAs" from automation_runs where id = ${run.id}`) as Array<{ runAs: string }>
    expect(perms!.runAs).toBe(P.editor.userId)
    const audits = (await auditRows(w.t.admin, A, 'automations.run_requested')).filter((r) => r.target_id === run.id)
    expect(audits.map((r) => [r.actor_id, r.details])).toEqual([[P.editor.userId, { project_id: project.id, automation_id: auto.id, status: 'queued', skipped_reason: null, first_run: true }]])
    // the list names the automation; alpha may still be added, beta not
    expect((await entryIn(project.id))!.added.map((x: { automationId: string }) => x.automationId)).toEqual([auto.id])
    expect(errorOf(await addOf(P.editor, project.id, { repositoryId: git.beta, firstRun: true }))).toEqual([409, 'conflict', 'already_added'])
    expect((await runsOf(auto.id)).length).toBe(1)
    await removeAll(project.id)
  })

  test('without firstRun, or with false, Add starts nothing; firstRun must be a boolean', async () => {
    for (const body of [{ repositoryId: git.alpha }, { repositoryId: git.alpha, firstRun: false }]) {
      const a = await addOf(P.editor, project.id, body)
      expect(a.status).toBe(201)
      expect(a.body.firstRun).toBeNull()
      expect(await runsOf(a.body.automation.id)).toEqual([])
      await removeAll(project.id)
    }
    for (const firstRun of ['yes', 1, null]) expect(errorOf(await addOf(P.editor, project.id, { repositoryId: git.alpha, firstRun }))).toEqual([400, 'validation_failed', 'body.firstRun'])
    expect((await entryIn(project.id))!.added).toEqual([])
  })

  test('a Viewer is refused (403), another organisation and a member without a role do not find the project (404), signed out is 401; nothing is added or run', async () => {
    expect((await addOf(P.viewer, project.id, { repositoryId: git.alpha, firstRun: true })).status).toBe(403)
    expect((await addOf(P.outsider, project.id, { repositoryId: git.alpha, firstRun: true })).status).toBe(404)
    expect((await addOf(P.member, project.id, { repositoryId: git.alpha, firstRun: true })).status).toBe(404)
    expect((await addOf(null, project.id, { repositoryId: git.alpha, firstRun: true })).status).toBe(401)
    expect((await listOf(P.outsider, project.id)).status).toBe(404)
    expect((await entryIn(project.id))!.added).toEqual([])
  })

  test('two adds at once make one automation and one first run; the same Idempotency-Key answers the same automation and run again', async () => {
    const both = await Promise.all([addOf(P.editor, project.id, { repositoryId: git.alpha, firstRun: true }), addOf(P.admin, project.id, { repositoryId: git.alpha, firstRun: true })])
    expect(both.map((a) => a.status).sort()).toEqual([201, 409])
    const won = both.find((a) => a.status === 201)!
    expect((await runsOf(won.body.automation.id)).length).toBe(1)
    await removeAll(project.id)

    const headers = { 'idempotency-key': `drift-first-run-${Date.now()}` }
    const first = await addOf(P.editor, project.id, { repositoryId: git.alpha, firstRun: true }, headers)
    const again = await addOf(P.editor, project.id, { repositoryId: git.alpha, firstRun: true }, headers)
    expect([first.status, again.status]).toEqual([201, 201])
    expect([again.body.automation.id, again.body.firstRun.id]).toEqual([first.body.automation.id, first.body.firstRun.id])
    expect((await runsOf(first.body.automation.id)).length).toBe(1)
    await removeAll(project.id)
  })

  test('the organisation paused: the automation is added and its first run is skipped org_paused, with no action job', async () => {
    expect((await app.call(P.owner, 'POST', `${org()}/automations/pause`)).status).toBe(200)
    try {
      const a = await addOf(P.editor, project.id, { repositoryId: git.alpha, firstRun: true })
      expect(a.status).toBe(201)
      expect(a.body.firstRun).toMatchObject({ status: 'skipped', skippedReason: 'org_paused' })
      expect(await actionJobsOf([a.body.firstRun.id])).toEqual([])
    } finally {
      expect((await app.call(P.owner, 'POST', `${org()}/automations/resume`)).status).toBe(200)
    }
    await removeAll(project.id)
  })

  test('the kill switch specs.code_drift off for the organisation: not listed, Add 404, the update not_offered; Run now and a push are skipped feature_disabled; on again, a push runs', async () => {
    const a = await addOf(P.editor, project.id, { repositoryId: git.alpha })
    expect(a.status).toBe(201)
    const auto = a.body.automation
    const on = await app.call(P.editor, 'POST', `${org()}/automations/${auto.id}/enable`)
    expect(on.status).toBe(200)
    expect(errorOf(await app.call(P.editor, 'POST', `${org()}/automations/${auto.id}/recommended-update`, { version: DETECT_CODE_DRIFT_ENTRY.version + 1 }))).toEqual([409, 'conflict', 'up_to_date'])
    await setFlag('specs.code_drift', { enabled: true, denyOrgs: [A] })
    try {
      expect(await entryIn(project.id)).toBeUndefined()
      expect((await addOf(P.editor, project.id, { repositoryId: git.beta, firstRun: true })).status).toBe(404)
      expect(errorOf(await app.call(P.editor, 'POST', `${org()}/automations/${auto.id}/recommended-update`, { version: DETECT_CODE_DRIFT_ENTRY.version + 1 }))).toEqual([409, 'conflict', 'not_offered'])
      const now = await app.call(P.editor, 'POST', `${org()}/automations/${auto.id}/run-now`)
      expect(now.status).toBe(202)
      expect(now.body.run).toMatchObject({ status: 'skipped', skippedReason: 'feature_disabled' })
      await pushAndDeliver({ 'src/todo.ts': `${fixture('src/todo.ts')}\n// drift while off\n` })
      expect((await runsOf(auto.id)).map((r) => [r.status, r.skippedReason])).toEqual([
        ['skipped', 'feature_disabled'],
        ['skipped', 'feature_disabled'],
      ])
      // the automation itself stays as it was, and is still on its page
      expect((await app.call(P.viewer, 'GET', `${org()}/automations/${auto.id}`)).body.automation).toMatchObject({ enabled: true, recommended: { entryId: ENTRY } })
    } finally {
      await setFlag('specs.code_drift', null)
    }
    const { commit, before } = await pushAndDeliver({ 'src/todo.ts': `${fixture('src/todo.ts')}\n// drift once on\n` })
    await pushAndDeliver({ [unlinked()]: 'x\n' })
    const runs = (await runsOf(auto.id)).slice(2)
    expect(runs.map((r) => [r.status, r.skippedReason])).toEqual([
      ['queued', null],
      ['skipped', 'no_linked_documents'],
    ])
    expect(runs[0]!.summary).toMatchObject({ type: 'code_push', repositoryId: git.alpha, before, commit })
    expect(await entryIn(project.id)).toBeDefined()
    await removeAll(project.id)
  })
})

// ---- RPO-13: the offer to turn Detect code drift on ----

describe('RPO-13: the offer to keep the documents in step with the code', () => {
  const ENTRY = 'detect-code-drift'
  const MAX_COST = AutomationRestrictions.parse(DETECT_CODE_DRIFT_ENTRY.restrictions ?? {}).maxCostUsdPerRun
  const path = (projectId: string, button = '') => `${org()}/spec-projects/${projectId}/code-drift-offer${button}`
  const read = (who: Person | null, projectId = project.id) => app.call(who, 'GET', path(projectId))
  const offerOf = async (who: Person, projectId = project.id) => {
    const a = await read(who, projectId)
    expect(a.status).toBe(200)
    return CodeDriftOfferAnswer.parse(a.body)
  }
  const turnOn = (who: Person | null, projectId = project.id, headers?: Record<string, string>) => app.call(who, 'POST', path(projectId, '/turn-on'), undefined, headers)
  const notNow = (who: Person | null, projectId = project.id) => app.call(who, 'POST', path(projectId, '/not-now'))
  const errorOf = (a: { status: number; body: any }) => [a.status, a.body?.error?.code, a.body?.error?.details?.reason ?? a.body?.error?.details?.flag]
  const autos = async (projectId = project.id) =>
    (await w.t.admin`
      select id, enabled, paused_reason as "paused", run_as_user_id::text as "runAs", triggers->0->>'repositoryId' as repository from automations
      where project_id = ${projectId} and recommended_id = ${ENTRY} order by created_at, id`) as Array<{ id: string; enabled: boolean; paused: string | null; runAs: string | null; repository: string }>
  const removeAll = async (projectId = project.id) => {
    for (const a of await autos(projectId)) expect((await app.call(P.owner, 'DELETE', `${org()}/automations/${a.id}`)).status).toBe(200)
  }
  const show = (projectId = project.id) => w.t.admin`update spec_projects set code_drift_offer_hidden_at = null where id = ${projectId}`
  const NOTHING = { offer: null, ask: null, runAnswer: null }

  test("an Editor sees what Turn on does and costs, with the list's own figures; a document that links two repositories is one document; a Viewer learns whom to ask, without a price; others see nothing", async () => {
    const listed = ((await app.call(P.editor, 'GET', `${org()}/spec-projects/${project.id}/recommended-automations`)).body.items as Array<Record<string, any>>).find((e) => e.id === ENTRY)!.firstRun
    for (const who of [P.editor, P.admin, P.owner]) {
      const { offer, ask, runAnswer } = await offerOf(who)
      expect(offer).toEqual({
        documents: 2,
        repositories: [
          { repositoryId: git.alpha, fullName: REPO, documents: 1, firstCheck: true },
          { repositoryId: git.beta, fullName: BETA, documents: 1, firstCheck: true },
        ],
        checked: 2,
        estimatedCostUsd: listed.estimatedCostUsd,
        maxCostUsd: MAX_COST,
        monthlyRuns: listed.monthlyRuns,
        monthlyCostUsd: listed.monthlyCostUsd,
      })
      expect([ask, runAnswer]).toEqual([null, null])
    }
    const both = await design('both', 'Both services', `# Both\n\nIt links [todo](../../src/todo.ts) and #[[file:${BETA}//src/beta-only.ts]].\n`)
    try {
      const { offer } = await offerOf(P.editor)
      expect([offer!.documents, offer!.repositories.map((r) => r.documents), offer!.checked, offer!.estimatedCostUsd, offer!.monthlyCostUsd]).toEqual([3, [2, 2], 4, 0.2, 4])
      const viewer = await offerOf(P.viewer)
      expect(viewer.offer).toBeNull()
      // the project's Owner first, then its Editor (the Viewer is none; Adam has his role from the organisation)
      const names = (await w.t.admin`select id::text as id, display_name as name from users where id in (${P.owner.userId}, ${P.editor.userId})`) as Array<{ id: string; name: string }>
      expect(viewer.ask).toEqual({ documents: 3, people: [P.owner, P.editor].map((x) => names.find((n) => n.id === x.userId)!.name) })
    } finally {
      expect((await app.call(P.owner, 'DELETE', `${org()}/documents/${both}`)).status).toBe(204)
    }
    expect((await read(P.outsider)).status).toBe(404)
    expect((await read(P.member)).status).toBe(404)
    expect((await read(null)).status).toBe(401)
    expect((await read(P.editor, Bun.randomUUIDv7())).status).toBe(404)
  })

  test('one press adds the automation for each repository, on, as the person, and starts the first checks; the next push that changes a linked file runs; the offer is gone, and a second press does nothing', async () => {
    const a = await turnOn(P.editor)
    expect(a.status).toBe(200)
    const { turnedOn } = TurnOnCodeDriftAnswer.parse(a.body)
    expect(turnedOn.map((x) => [x.repositoryId, x.fullName, x.firstCheck?.skippedReason])).toEqual([
      [git.alpha, REPO, null],
      [git.beta, BETA, null],
    ])
    expect((await autos()).map((x) => [x.id, x.enabled, x.paused, x.runAs, x.repository])).toEqual([
      [turnedOn[0]!.automationId, true, null, P.editor.userId, git.alpha],
      [turnedOn[1]!.automationId, true, null, P.editor.userId, git.beta],
    ])
    const first = await runsOf(turnedOn[0]!.automationId)
    expect(first.map((r) => [r.id, r.status, r.summary])).toEqual([[turnedOn[0]!.firstCheck!.runId, 'queued', { type: 'first_run', repositoryId: git.alpha, documents: 1 }]])
    expect(await actionJobsOf([first[0]!.id])).toHaveLength(1)
    for (const [action, target] of [['automations.created', turnedOn[0]!.automationId], ['automations.enabled', turnedOn[0]!.automationId], ['automations.run_requested', first[0]!.id]] as const) {
      expect((await auditRows(w.t.admin, A, action)).filter((r) => r.target_id === target).map((r) => r.actor_id)).toEqual([P.editor.userId])
    }
    // it works: the next push that changes a linked file runs, one that changes none is skipped
    const { commit } = await pushAndDeliver({ 'src/todo.ts': `${fixture('src/todo.ts')}\n// after Turn on\n` })
    await pushAndDeliver({ [unlinked()]: 'x\n' })
    const later = (await runsOf(turnedOn[0]!.automationId)).slice(1)
    expect(later.map((r) => [r.status, r.skippedReason])).toEqual([['queued', null], ['skipped', 'no_linked_documents']])
    expect(later[0]!.summary).toMatchObject({ type: 'code_push', repositoryId: git.alpha, commit })
    // nobody is asked again, and a card that is still open somewhere does no harm
    expect(await offerOf(P.owner)).toEqual(NOTHING)
    expect(await offerOf(P.viewer)).toEqual(NOTHING)
    expect((await turnOn(P.owner)).body).toEqual({ turnedOn: [] })
    expect(await autos()).toHaveLength(2)
  })

  test('off again on one repository: only that one is offered, without a first check it made already; Turn on turns the same automation on, for the person it runs as; a failed first check is made again', async () => {
    const [alpha, beta] = await autos()
    expect((await app.call(P.owner, 'POST', `${org()}/automations/${beta!.id}/disable`)).status).toBe(200)
    const { offer } = await offerOf(P.owner)
    expect(offer).toMatchObject({ documents: 1, repositories: [{ repositoryId: git.beta, documents: 1, firstCheck: false }], checked: 0, estimatedCostUsd: 0, monthlyCostUsd: 1 })
    const again = await turnOn(P.owner)
    expect(again.body).toEqual({ turnedOn: [{ repositoryId: git.beta, fullName: BETA, automationId: beta!.id, firstCheck: null }] })
    expect((await autos()).map((x) => [x.id, x.enabled, x.runAs])).toEqual([[alpha!.id, true, P.editor.userId], [beta!.id, true, P.editor.userId]])
    expect(await runsOf(beta!.id)).toHaveLength(1)

    await w.t.admin`update automation_runs set status = 'failed', error_code = 'lost', finished_at = now() where automation_id = ${beta!.id}`
    await w.t.admin`update automations set enabled = false where id = ${beta!.id}`
    expect((await offerOf(P.editor)).offer).toMatchObject({ repositories: [{ firstCheck: true }], checked: 1, estimatedCostUsd: 0.05 })
    const retried = (await turnOn(P.admin)).body.turnedOn[0]
    expect(retried.firstCheck.skippedReason).toBeNull()
    expect((await runsOf(beta!.id)).map((r) => r.status)).toEqual(['failed', 'queued'])
  })

  test('a paused automation checks nothing: it is offered; Turn on resumes one that failed, and takes over one whose person has no access', async () => {
    const [alpha, beta] = await autos()
    await w.t.admin`update automations set paused_reason = 'failing', failure_streak = 5 where id = ${alpha!.id}`
    await w.t.admin`update automations set paused_reason = 'run_as_no_access', run_as_user_id = ${P.member.userId} where id = ${beta!.id}`
    expect((await offerOf(P.owner)).offer!.repositories.map((r) => r.repositoryId)).toEqual([git.alpha, git.beta])
    expect((await turnOn(P.owner)).status).toBe(200)
    expect((await autos()).map((x) => [x.id, x.enabled, x.paused, x.runAs])).toEqual([[alpha!.id, true, null, P.editor.userId], [beta!.id, true, null, P.owner.userId]])
    expect(await offerOf(P.owner)).toEqual(NOTHING)
    await removeAll()
  })

  test('an automation a person made that follows the same skill on pushes is such a check; one on another trigger, or off, is not', async () => {
    const own = async (trigger: Record<string, unknown>, skill = ENTRY) => {
      const res = await app.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/automations`, { name: 'Our own check', enabled: true, trigger, action: { type: 'agent_prompt', instructions: 'Check the push.', skill, tools: {} } })
      expect(res.status).toBe(201)
      return res.body.automation.id as string
    }
    const offered = async () => (await offerOf(P.editor)).offer!.repositories.map((r) => r.repositoryId)
    const ids = [await own({ type: 'document_edited' }), await own({ type: 'code_push', repositoryId: git.alpha }, 'design-writing-rules')]
    expect(await offered()).toEqual([git.alpha, git.beta])
    const check = await own({ type: 'code_push', repositoryId: git.alpha })
    expect(await offered()).toEqual([git.beta])
    expect((await app.call(P.editor, 'POST', `${org()}/automations/${check}/disable`)).status).toBe(200)
    expect(await offered()).toEqual([git.alpha, git.beta])
    for (const id of [...ids, check]) expect((await app.call(P.owner, 'DELETE', `${org()}/automations/${id}`)).status).toBe(200)
  })

  test('two presses at once make one automation and one first check for each repository; the same Idempotency-Key answers the same', async () => {
    const both = await Promise.all([turnOn(P.editor), turnOn(P.owner)])
    expect(both.map((a) => a.status)).toEqual([200, 200])
    expect(both.map((a) => a.body.turnedOn.length).sort()).toEqual([0, 2])
    const made = await autos()
    expect(made.map((x) => x.repository)).toEqual([git.alpha, git.beta])
    for (const x of made) expect(await runsOf(x.id)).toHaveLength(1)
    await removeAll()
    const headers = { 'idempotency-key': `drift-offer-${Date.now()}` }
    const first = await turnOn(P.editor, project.id, headers)
    const again = await turnOn(P.editor, project.id, headers)
    expect(first.body.turnedOn).toHaveLength(2)
    expect(again.body).toEqual(first.body)
    await removeAll()
  })

  test('a Viewer may press neither button (403); another organisation and a member without a role do not find the project (404); signed out is 401; nothing changes', async () => {
    for (const press of [turnOn, notNow]) {
      expect((await press(P.viewer)).status).toBe(403)
      expect((await press(P.outsider)).status).toBe(404)
      expect((await press(P.member)).status).toBe(404)
      expect((await press(null)).status).toBe(401)
    }
    expect(await autos()).toEqual([])
    expect((await offerOf(P.editor)).offer).not.toBeNull()
  })

  test('nothing is offered while a run could not start: each switch, and Pause all; Turn on then says why and makes nothing', async () => {
    const off = { enabled: true, denyOrgs: [A] }
    for (const flag of ['specs.code_drift', 'specs.automations', 'specs.agent_chat']) {
      await setFlag(flag, off)
      try {
        expect([flag, await offerOf(P.editor), await offerOf(P.viewer)]).toEqual([flag, NOTHING, NOTHING])
        expect(errorOf(await turnOn(P.editor))).toEqual([403, 'feature_disabled', 'specs.code_drift'])
      } finally {
        await setFlag(flag, null)
      }
    }
    // the offer's own switch hides it, and leaves the check alone
    await setFlag('specs.code_drift_offer', off)
    try {
      expect(await offerOf(P.editor)).toEqual(NOTHING)
      expect(((await app.call(P.editor, 'GET', `${org()}/spec-projects/${project.id}/recommended-automations`)).body.items as Array<{ id: string }>).some((e) => e.id === ENTRY)).toBe(true)
    } finally {
      await setFlag('specs.code_drift_offer', null)
    }
    expect((await app.call(P.owner, 'POST', `${org()}/automations/pause`)).status).toBe(200)
    try {
      expect(await offerOf(P.editor)).toEqual(NOTHING)
      expect(errorOf(await turnOn(P.editor))).toEqual([409, 'conflict', 'org_paused'])
    } finally {
      expect((await app.call(P.owner, 'POST', `${org()}/automations/resume`)).status).toBe(200)
    }
    expect(await autos()).toEqual([])
  })

  test('the project has as many automations as it may: Turn on is refused whole, no repository gets one', async () => {
    const res = await automation({ type: 'code_push', repositoryId: git.alpha })
    const [{ n }] = (await w.t.admin`select count(*)::int as n from automations where project_id = ${project.id}`) as [{ n: number }]
    const cap = w.deps.config.automations.projectMax
    // room for one of the two
    await w.t.admin`
      insert into automations (id, org_id, project_id, name, enabled, run_as_user_id, run_as_accepted_at, trigger, triggers, action, restrictions, accepted_restrictions, created_by, updated_by)
      select gen_random_uuid(), org_id, project_id, 'Filler ' || g, false, run_as_user_id, run_as_accepted_at, trigger, triggers, action, restrictions, accepted_restrictions, created_by, updated_by
      from automations, generate_series(1, ${cap - n - 1}) g where id = ${res.id}`
    expect((await turnOn(P.editor)).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'automations_per_project' } })
    expect(await autos()).toEqual([])
    await w.t.admin`delete from automations where project_id = ${project.id} and name like 'Filler %'`
    expect((await app.call(P.owner, 'DELETE', `${org()}/automations/${res.id}`)).status).toBe(200)
  })

  test("Not now hides it for everybody in the project for 60 days, once in the activity; another project keeps its offer; Turn on still works for a card that is open", async () => {
    const events = async () => ((await w.t.admin`select actor_user_id::text as who, data from spec_activity where project_id = ${project.id} and verb = 'specs.code_drift_offer.hidden' order by id`) as Array<{ who: string; data: unknown }>)
    const hidden = await notNow(P.editor)
    expect([hidden.status, hidden.body]).toEqual([200, NOTHING])
    for (const who of [P.editor, P.owner, P.viewer]) expect(await offerOf(who)).toEqual(NOTHING)
    expect((await notNow(P.owner)).body).toEqual(NOTHING)
    expect(await events()).toEqual([{ who: P.editor.userId, data: { days: 60 } }])
    expect((await auditRows(w.t.admin, A, 'specs.code_drift_offer.hidden')).filter((r) => r.target_id === project.id).map((r) => r.actor_id)).toEqual([P.editor.userId])
    // a day before the 60 days are over, and then
    const since = (days: number) => w.t.admin`update spec_projects set code_drift_offer_hidden_at = ${new Date(w.clock.now - days * 86_400_000)} where id = ${project.id}`
    await since(59)
    expect(await offerOf(P.owner)).toEqual(NOTHING)
    await since(60)
    expect((await offerOf(P.owner)).offer).not.toBeNull()
    // and it can be put off again
    expect((await notNow(P.owner)).body).toEqual(NOTHING)
    expect((await events()).map((e) => e.who)).toEqual([P.editor.userId, P.owner.userId])
    // the design of another project keeps its own offer
    const other = ((await w.t.admin`select id::text as id from spec_projects where key = 'EMP' and org_id = ${A}`) as Array<{ id: string }>)[0]!.id
    expect((await offerOf(P.editor, other)).offer).toMatchObject({ documents: 1, repositories: [{ repositoryId: git.alpha }] })
    expect((await turnOn(P.editor)).body.turnedOn).toHaveLength(2)
    await removeAll()
    await show()
  })

  test("only repositories whose pushes start an automation: none on another host, none removed; a project without a design that links code has no offer", async () => {
    // RPO-2.2: a push to a GitLab repository starts an automation too
    await w.t.admin`update repositories set provider = 'gitlab' where id = ${git.beta}`
    const both = (await offerOf(P.editor)).offer?.repositories.map((r: { repositoryId: string }) => r.repositoryId).sort()
    await w.t.admin`update repositories set provider = 'generic' where id = ${git.beta}`
    try {
      expect(both).toEqual([git.alpha, git.beta].sort())
      expect((await offerOf(P.editor)).offer).toMatchObject({ documents: 1, repositories: [{ repositoryId: git.alpha }], estimatedCostUsd: 0.05 })
      await w.t.admin`update repositories set removed_at = now() where id = ${git.alpha}`
      expect(await offerOf(P.editor)).toEqual(NOTHING)
      expect((await turnOn(P.editor)).body).toEqual({ turnedOn: [] })
    } finally {
      await w.t.admin`update repositories set provider = 'github', removed_at = null where id in (${git.alpha}, ${git.beta})`
    }
    const bare = await w.t.db.withOrg(
      A,
      async (tx) => {
        const by = { userId: P.owner.userId, source: 'person' as const }
        const made = await createProject(tx, sctx, by, { name: 'Bare', key: 'BAR', description: 'RPO-13', visibility: 'private' })
        await connectRepository(tx, sctx, by, made.id, { gitRepositoryId: git.alpha })
        return made.id
      },
      { userId: P.owner.userId },
    )
    expect(await offerOf(P.owner, bare)).toEqual(NOTHING)
  })

  test("the answer the recovery run ended in, for the person whose chat it is, while the run is done and the chat is there", async () => {
    const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${project.id}, ${P.editor.userId})`
    await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status) values (${messageId}, ${A}, ${chatId}, 'agent', 'done')`
    await w.t.admin`insert into spec_workflow_runs (org_id, project_id, workflow, state, ended_message_id) values (${A}, ${project.id}, 'reverse_engineering', ${{ step: 'done', mode: 'autonomous' }}::jsonb, ${messageId})`
    expect((await offerOf(P.editor)).runAnswer).toEqual({ chatId, messageId })
    // the chat is Eddie's own: Olivia has the offer, on the Design page only
    expect(await offerOf(P.owner)).toMatchObject({ offer: { documents: 2 }, runAnswer: null })
    await w.t.admin`update spec_agent_chats set deleted_at = now() where id = ${chatId}`
    expect((await offerOf(P.editor)).runAnswer).toBeNull()
    await w.t.admin`update spec_agent_chats set deleted_at = null where id = ${chatId}`
    await w.t.admin`update spec_workflow_runs set state = ${{ step: 'scope', mode: 'autonomous' }}::jsonb where project_id = ${project.id}`
    expect((await offerOf(P.editor)).runAnswer).toBeNull()
    // SCP-13: the answer that ends a run about a prototype offers no watch on pushes: it wrote nothing about what is live
    await w.t.admin`update spec_workflow_runs set state = ${{ step: 'done', mode: 'prototype' }}::jsonb where project_id = ${project.id}`
    expect(await offerOf(P.editor)).toMatchObject({ offer: { documents: 2 }, runAnswer: null })
    await w.t.admin`update spec_workflow_runs set state = ${{ step: 'done' }}::jsonb where project_id = ${project.id}`
    expect((await offerOf(P.editor)).runAnswer).toEqual({ chatId, messageId })
  })
})
