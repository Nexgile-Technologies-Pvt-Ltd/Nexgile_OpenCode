/**
 * JSY-1.1 (#1087): what the integration tests of the trackers share: two organisations, a private Specs project, the two
 * made-up Jiras (`test/fakes/fake-jira.ts`), the made-up Azure DevOps, GitHub and GitLab (JSY-4, the files next to it) and Linear (DOR-8) behind a
 * made-up network, a connection to each, and a worker of one job at a time whose clock a test moves.
 */
import { expect } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Db } from '@nexgile/db'
import { TrackerChoices, TrackerList, TrackerMappingResult, TrackerResult, TrackerSyncResult, type TrackerDetail } from '@nexgile/platform-client'
import type { AzurePerson, FakeAzureBoards } from '../../../test/fakes/fake-azure-boards.ts'
import { createFakeAzureDevOps, type FakeAzureDevOps, type FakeAzureOrganisation } from '../../../test/fakes/fake-azure-devops.ts'
import { createFakeGithubIssues, type FakeGithubIssues, type GithubAge, type GithubOrganisation } from '../../../test/fakes/fake-github-issues.ts'
import { createFakeGitlabIssues, type FakeGitlabIssues, type GitlabAge, type GitlabGroup } from '../../../test/fakes/fake-gitlab-issues.ts'
import { createFakeJira, type FakeJira, type JiraPerson } from '../../../test/fakes/fake-jira.ts'
import { createFakeLinear, type FakeLinear } from '../../../test/fakes/fake-linear.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceFake, type SourceServer } from '../../../test/fakes/source-server.ts'
import { BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { readRulesOf } from '../../../test/helpers/skills-read.ts'
import { MemoryRateLimitStore, type RateLimitStore } from '../../http/middleware/rate-limit.ts'
import { FAKE_DOCUMENT_HOSTS } from '../../knowledge/connections/development.ts'
import type { ConnectionDeps } from '../../knowledge/connections/service.ts'
import { issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import type { RelayService } from '../../relay/service.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { TRACKER_READ_JOB, TRACKER_REMOVE_JOB } from '../queue.ts'
import { createReadHandler, type ReadOptions, type TrackerReadDeps, type TurnOutcome } from '../read.ts'
import { createRemovalHandler } from '../removal.ts'

export let w: OrgsWorld
export let c: TwoOrgContext
export let A = ''
export let app: WorldApp
export let connections: ConnectionDeps
export let cloud: FakeJira
export let own: FakeJira
export let azure: FakeAzureDevOps
/** The organisation `fabrikam` in it, and its work items. */
export let azureOrg: FakeAzureOrganisation
export let boards: FakeAzureBoards
/** The organisation `fabrikam` in GitHub, and the group `fabrikam` in GitLab. */
export let github: FakeGithubIssues
export let gitlab: FakeGitlabIssues
export let linear: FakeLinear
export let server: SourceServer
export let net: FakeNetwork
/** A private project with the owner, the admin and an editor and a viewer in it. */
export let project = ''
/** A private one that nobody but the owner is in. */
export let closed = ''
export const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
export const reader = {} as Record<'cloud' | 'own', JiraPerson>
export const capture = createCapturingLogger({ level: 'debug' })
/** Every token of a file, and every answer, for the test that none is told. */
export const tokens = { cloud: `made-up-cloud-${crypto.randomUUID()}`, own: `made-up-own-${crypto.randomUUID()}`, azure: `made-up-azure-${crypto.randomUUID()}`, github: `made-up-github-${crypto.randomUUID()}`, gitlab: `made-up-gitlab-${crypto.randomUUID()}`, linear: `made-up-linear-${crypto.randomUUID()}` }
export const answers: string[] = []
let limits: MemoryRateLimitStore
export const rateLimitStore: RateLimitStore = { hit: (...a) => limits.hit(...a), peek: (...a) => limits.peek(...a) }
export const apps: WorldApp[] = []
/** What the jobs' switch says. */
export const jobs = { on: true, comments: true, linear: true }

const registry = new MetricsRegistry()
const counter = (name: string, label: string) => registry.counter(name, name, [label])
export const metrics = { tickets: counter('tracker_tickets_total', 'result'), waits: counter('tracker_waits_total', 'reason'), runs: counter('tracker_runs_total', 'state') }

/** Who may read which project of the made-up Azure DevOps. */
const azureProjects: Record<string, 'reader' | 'contributor'> = {}
export const AZURE_READER = 'azure-reader@fabrikam.test'
/** A project in it that the account of the connection sees; its id. */
export function azureProject(name: string): string {
  const { id } = azureOrg.project(name)
  azureProjects[name] = 'reader'
  azureOrg.user(AZURE_READER, { level: 'stakeholder', projects: azureProjects })
  return id
}
export const azurePerson = (name: string, email: string): AzurePerson => boards.person(name, email)

export const GITHUB_HAS: GithubOrganisation = {
  types: ['Task', 'Bug', 'Feature'],
  statuses: [{ name: 'Triage', category: 'backlog' }, { name: 'Ready', category: 'planned' }, { name: 'In progress', category: 'started' }, { name: 'Done', category: 'completed' }, { name: 'Dropped', category: 'not_planned' }],
  fields: [{ name: 'Priority', kind: 'SingleSelect', options: ['Urgent', 'High', 'Medium', 'Low'] }, { name: 'Target date', kind: 'Date' }],
}
/** Another GitHub, with nothing but a repository that the account of the connection reads. */
export function freshGithub(has: GithubOrganisation = GITHUB_HAS, age: GithubAge = 'statuses'): void {
  github = createFakeGithubIssues({ age, now: () => w.clock.now })
  github.organisation('fabrikam', has)
  github.repository('fabrikam/hello', { reader: 'READ' })
  github.token(tokens.github, { person: 'reader', issues: 'read' })
}
export const GITLAB_HAS: GitlabGroup = {
  statuses: [{ name: 'New', category: 'triage' }, { name: 'To do', category: 'to_do' }, { name: 'In progress', category: 'in_progress' }, { name: 'Done', category: 'done' }, { name: 'Shelved', category: 'canceled' }],
  fields: [{ name: 'Priority', kind: 'SINGLE_SELECT', options: ['Urgent', 'High', 'Medium', 'Low'] }, { name: 'Acceptance', kind: 'TEXT' }],
}
export function freshGitlab(has: GitlabGroup = GITLAB_HAS, plan: 'free' | 'paid' = 'paid', age: GitlabAge = 'statuses'): void {
  gitlab = createFakeGitlabIssues({ age, plan, now: () => w.clock.now })
  gitlab.group('fabrikam', has)
  gitlab.project('fabrikam/hello', { reader: 'reporter' })
  gitlab.token(tokens.gitlab, { username: 'reader', scopes: ['read_api'] })
}

/** Made-up Jiras with nothing in them: a new pair for each test, at the same addresses; and a new Azure DevOps, GitHub, GitLab and Linear. */
export function freshJiras(): void {
  const now = () => w.clock.now
  cloud = createFakeJira({ now })
  own = createFakeJira({ product: 'datacenter', address: 'https://jira.fabrikam.test/tracker', now })
  for (const [of, jira] of [['cloud', cloud], ['own', own]] as const) {
    reader[of] = jira.person('Reader', 'reader@fabrikam.test', { timeZone: 'America/New_York' })
    jira.token(tokens[of], { account: reader[of], ...(of === 'cloud' ? { scopes: ['read:jira-work', 'read:jira-user'] } : {}) })
    // an account that sees no project at all cannot be connected
    jira.project('HELLO', 'Hello')
  }
  azure = createFakeAzureDevOps({ now })
  azureOrg = azure.organisation('fabrikam')
  boards = azureOrg.boards
  azureOrg.token(tokens.azure, { person: AZURE_READER, scopes: ['vso.project', 'vso.work'] })
  for (const name of Object.keys(azureProjects)) delete azureProjects[name]
  azureProject('Hello')
  freshGithub()
  freshGitlab()
  // a key of a person that may only read, in every team that the person sees
  linear = createFakeLinear({ now })
  linear.key(tokens.linear, { person: 'gus', scopes: ['read'] })
}

/** `relaysOf`: the service of the relays, for a Jira that one of them reaches; `others`: more made-up systems behind the same network. */
export async function openWorld(name: string, relaysOf?: () => RelayService, others: () => readonly SourceFake[] = () => []): Promise<void> {
  w = await orgsWorld()
  c = await twoOrgs(w, name)
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  ;[project, closed] = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Shop', key: 'SHO', description: 'JSY-1', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.admin.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      const q = await createProject(tx, sctx, owner, { name: 'Closed', key: 'CLO', description: 'JSY-1', visibility: 'private' })
      return [p.id, q.id] as const
    },
    { userId: P.owner.userId },
  )
  freshJiras()
  const both = (host: string, path?: string) => [cloud, own, azure, github, gitlab, linear, ...others()].find((j) => j.answersFor(host, path))
  server = await serveSources([{ answersFor: (h, p) => both(h, p) !== undefined, handle: (r) => both(r.host, r.url.pathname)!.handle(r), failure: (s, r) => both(r.host, r.url.pathname)!.failure(s, r) }], { now: () => w.clock.now })
  net = createFakeNetwork()
  for (const host of [...FAKE_DOCUMENT_HOSTS, 'dev.azure.com']) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  connections = { ...w.deps.knowledgeConnections, logger: capture.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 5000 }, linear: () => jobs.linear }
  const relays = relaysOf?.()
  if (relays) connections = { ...connections, relays, now: Date.now }
  app = w.app({ deps: { knowledgeConnections: connections, rateLimitStore, ...(relays ? { relays } : {}) } })
  apps.push(app)
  await clear()
}
export async function closeWorld(): Promise<void> {
  await server?.stop()
  await w?.close()
}
export async function clear(): Promise<void> {
  await w.t.admin`delete from tracker_projects`
  await w.t.admin`delete from knowledge_connections`
  await w.t.admin`delete from jobs where kind like 'trackers.%'`
  limits = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
  server.clearFaults()
  server.forget()
  freshJiras()
  jobs.on = jobs.comments = jobs.linear = true
}

// ── the API ──────────────────────────────────────────────────────────────────

export const ofProject = (id = project, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${id}/trackers`
export const one = (id: string, orgId = A) => `/api/v1/orgs/${orgId}/trackers/${id}`
export const choicesOf = (connectionId: string, orgId = A) => `/api/v1/orgs/${orgId}/knowledge-connections/${connectionId}/tracker-projects`

export async function call(who: Person | null, method: string, path: string, body?: unknown, on: WorldApp = app): Promise<Answer> {
  const a = await on.call(who, method, path, body)
  answers.push(a.text)
  if (a.status < 300 && a.status !== 204) {
    if (path.includes('/tracker-projects')) TrackerChoices.parse(a.body)
    else if (method === 'GET' && path.endsWith('/trackers')) TrackerList.parse(a.body)
    else if (path.includes('/mapping')) TrackerMappingResult.parse(a.body)
    else if (path.endsWith('/sync')) TrackerSyncResult.parse(a.body)
    else if (path.includes('/trackers')) TrackerResult.parse(a.body)
  }
  return a
}

let n = 0
export async function connect(of: keyof typeof tokens = 'cloud', places: string[] = [], credential: Record<string, unknown> = { token: tokens[of] }): Promise<string> {
  const [kind, name, address] = {
    cloud: ['jira_cloud', 'Jira', 'https://fabrikam.atlassian.net'],
    own: ['jira_datacenter', 'Our Jira', 'https://jira.fabrikam.test/tracker'],
    azure: ['azure_devops', 'Boards', 'https://dev.azure.com/fabrikam'],
    github: ['github_issues', 'GitHub', 'https://github.com/fabrikam'],
    gitlab: ['gitlab_issues', 'GitLab', 'https://gitlab.com'],
    // the key names its workspace
    linear: ['linear', 'Linear'],
  }[of] as [string, string, string?]
  const { clientId, ...rest } = credential
  const body = { kind, name: `${name} ${++n}`, ...(address ? { address } : {}), ...(clientId ? { clientId } : {}), credential: rest, places }
  const a = await call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge-connections`, body)
  if (a.status !== 201) throw new Error(`connecting answered ${a.status} ${a.text}`)
  return a.body.connection.id as string
}

/** Chooses a Jira project; its first run is queued. */
export async function add(connectionId: string, externalId: string, to = project): Promise<TrackerDetail> {
  const a = await call(P.owner, 'POST', ofProject(to), { connectionId, externalId })
  if (a.status !== 201) throw new Error(`choosing answered ${a.status} ${a.text}`)
  return a.body.tracker as TrackerDetail
}
export const get = async (id: string) => (await call(P.owner, 'GET', one(id))).body.tracker as TrackerDetail

// ── the worker ───────────────────────────────────────────────────────────────

export interface Job {
  id: string
  org_id: string
  kind: string
  payload: Record<string, unknown>
  run_at: Date
  attempts: number
}
export async function nextJob(trackerId: string): Promise<Job | null> {
  const rows = (await w.t.admin`
    select j.id, j.org_id, j.kind, j.payload, j.run_at, j.attempts from jobs j join tracker_runs r on r.id = (j.payload->>'runId')::uuid
    where j.kind = ${TRACKER_READ_JOB} and j.status = 'queued' and r.tracker_id = ${trackerId} and r.finished_at is null order by j.created_at`) as Job[]
  expect(rows.length).toBeLessThanOrEqual(1)
  return rows[0] ?? null
}

export interface RunOptions extends ReadOptions {
  db?: Db
  signal?: AbortSignal
  attempt?: number
  maxAttempts?: number
}
export const readDeps = (): TrackerReadDeps => ({ connections, enabled: () => jobs.on, comments: () => jobs.comments, metrics })

/** Runs one job as the worker does: `done` when the handler returns, one more attempt when it throws. */
export async function runJob(job: Job, o: RunOptions = {}): Promise<TurnOutcome | Error> {
  const { db, signal, attempt = job.attempts + 1, maxAttempts = 8, ...options } = o
  const read = createReadHandler(readDeps(), { random: () => 0, ...options })
  try {
    const out = await read(job.payload, { orgId: job.org_id, db: db ?? w.t.db, log: capture.logger, signal: signal ?? new AbortController().signal, now: () => new Date(w.clock.now), jobId: job.id, attempt, maxAttempts })
    // a job that lost its run is not done by this worker
    if (out !== 'lost') await w.t.admin`update jobs set status = 'done', attempts = ${attempt} where id = ${job.id}`
    return out
  } catch (err) {
    await w.t.admin`update jobs set attempts = ${attempt} where id = ${job.id}`
    return err as Error
  }
}

/** Runs the project's jobs until its run ended, waits included; the outcomes in order. */
export async function drain(trackerId: string, o: RunOptions = {}, max = 300): Promise<Array<TurnOutcome | Error>> {
  const out: Array<TurnOutcome | Error> = []
  for (let i = 0; i < max; i++) {
    const job = await nextJob(trackerId)
    if (!job) return out
    if (job.run_at.getTime() > w.clock.now) w.clock.now = job.run_at.getTime()
    out.push(await runJob(job, o))
  }
  throw new Error('the run did not end')
}

/** Runs the jobs that delete the tickets of removed projects. */
export async function runRemovals(o: { runMs?: number; perTransaction?: number } = {}): Promise<number> {
  let turns = 0
  for (;;) {
    const [job] = (await w.t.admin`select id, org_id, kind, payload, run_at, attempts from jobs where kind = ${TRACKER_REMOVE_JOB} and status = 'queued' order by created_at limit 1`) as Job[]
    if (!job) return turns
    await createRemovalHandler(o)(job.payload, { orgId: job.org_id, db: w.t.db, log: capture.logger })
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
    turns++
  }
}

export interface ItemRow {
  key: string
  title: string
  body: string
  type: string
  status: string
  category: string | null
  parent_key: string | null
  left_out: string | null
  facts: Record<string, unknown>
  fields: Record<string, unknown>
  history: Array<Record<string, unknown>>
  state: string
}
export const items = async (trackerId: string) => (await w.t.admin`select key, title, body, type, status, category, parent_key, left_out, facts, fields, history, state from tracker_items where tracker_id = ${trackerId} order by external_id`) as ItemRow[]

// ── the agent ────────────────────────────────────────────────────────────────

export interface ToolResult {
  isError?: boolean
  structuredContent?: Record<string, unknown>
  content: Array<{ type: string; text?: string }>
}
export interface Turn {
  chatId: string
  messageId: string
  call(name: string, args?: Record<string, unknown>): Promise<ToolResult>
  tools(): Promise<string[]>
}

/** An answer of the agent for `who`, with the token of its turn; the writing rules count as read. */
export async function turnOf(who: Person, o: { projectId?: string; scopes?: string[]; via?: WorldApp } = {}): Promise<Turn> {
  const [projectId, chatId, messageId] = [o.projectId ?? project, Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  await readRulesOf(w.t, messageId)
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: o.scopes ?? ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  const as = async <T>(fn: (c: Client) => Promise<T>): Promise<T> => {
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => (o.via ?? app).fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
    try {
      return await fn(client)
    } finally {
      await client.close()
    }
  }
  return {
    chatId,
    messageId,
    call: (name, args = {}) => as(async (c) => (await c.callTool({ name, arguments: args })) as ToolResult),
    tools: () => as(async (c) => (await c.listTools()).tools.map((t) => t.name)),
  }
}
export const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? '').join('\n')
export const refusal = (r: ToolResult) => (r.isError ? [(r.structuredContent as { code: string }).code, (r.structuredContent as { message: string }).message] : null)
