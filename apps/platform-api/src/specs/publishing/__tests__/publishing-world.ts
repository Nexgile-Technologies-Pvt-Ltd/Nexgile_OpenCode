/**
 * SRC-17 (#920): what the integration tests of publishing share: two organisations, a private Specs project with people of each
 * role, a made-up Confluence Cloud, Confluence Data Center and Microsoft (`test/fakes/`) behind a made-up network, and the jobs,
 * run by hand with a clock that a test moves.
 */
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { ProjectPublishing, PublishTargetList, PublishTargetResult, SpecPublication, type PublishTarget, type PublishTargetKind } from '@nexgile/platform-client'
import { createFakeConfluence, type ConfluenceSpace, type FakeConfluence } from '../../../../test/fakes/fake-confluence.ts'
import { createFakeGraph, type FakeGraph, type FakeLibrary } from '../../../../test/fakes/fake-graph.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { MemoryRateLimitStore, type RateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { FAKE_DOCUMENT_HOSTS } from '../../../knowledge/connections/development.ts'
import type { ConnectionDeps } from '../../../knowledge/connections/service.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import type { RelayService } from '../../../relay/service.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../activity.ts'
import { approvalsEnv, startApprovals } from '../../approvals.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { commentsEnv } from '../../comments.ts'
import { suggestionsEnv } from '../../suggestions.ts'
import { publishDueSpecs, startPublishing, type PublishJobDeps, type PublishResult } from '../job.ts'

export let w: OrgsWorld
export let c: TwoOrgContext
export let A = ''
export let app: WorldApp
export let connections: ConnectionDeps
export let server: SourceServer
export let net: FakeNetwork
let collab: CollabService
let queue: JobQueue
let sctx: SpecsContext
const stops: Array<() => void> = []
const registry = new JobRegistry()
/** A private project: the owner, an editor and a viewer are in it. */
export let project = ''
export const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
export const capture = createCapturingLogger({ level: 'debug' })
export const TOKEN = `made-up-${crypto.randomUUID()}`
export const APP = '7c1d5f0e-0000-4000-a000-0000000000aa'
export const answers: string[] = []
/** What the switches of the job say: of publishing, and of what is brought back from Confluence (SRC-18). */
export const jobs = { on: true, edits: true, marks: true }
export const publications = new MetricsRegistry().counter('spec_publications_total', 'spec_publications_total', ['result'])
let limits: MemoryRateLimitStore
const rateLimitStore: RateLimitStore = { hit: (...a) => limits.hit(...a), peek: (...a) => limits.peek(...a) }

// ── the made-up systems ──────────────────────────────────────────────────────

export type WikiKind = 'confluence_cloud' | 'confluence_datacenter'
export const wikis = {} as Record<WikiKind, FakeConfluence>
export let graph: FakeGraph
export let library: FakeLibrary
export const ADDRESS = { confluence_cloud: 'https://fabrikam.atlassian.net/wiki', confluence_datacenter: 'https://confluence.fabrikam.test' }
export const FOLDER = 'https://fabrikam.sharepoint.com/sites/handbook/Documents/Specs'
export const space = {} as Record<WikiKind, ConfluenceSpace>
export const home = {} as Record<WikiKind, string>
const SCOPES = ['read:space:confluence', 'read:page:confluence', 'write:page:confluence', 'read:content-details:confluence', 'write:attachment:confluence']

/** What the account of a token may write in. */
export function mayWrite(kind: WikiKind, writes: string[], token = TOKEN): void {
  wikis[kind].token(token, { account: wikis[kind].person('Publisher', 'publisher@fabrikam.test', { writes }), ...(kind === 'confluence_cloud' ? { scopes: SCOPES } : {}) })
}

function freshSystems(): void {
  const now = () => w.clock.now
  for (const kind of ['confluence_cloud', 'confluence_datacenter'] as const) {
    wikis[kind] = createFakeConfluence({ product: kind === 'confluence_cloud' ? 'cloud' : 'datacenter', now })
    space[kind] = wikis[kind].space('SPECS', 'Approved specs')
    home[kind] = space[kind].addPage({ title: 'Home' })
    wikis[kind].space('SALES', 'Sales')
    mayWrite(kind, ['SPECS'])
    wikis[kind].token(READER, { account: wikis[kind].person('Reader', 'reader@fabrikam.test') })
  }
  graph = createFakeGraph({ now })
  graph.app({ clientId: APP, secret: TOKEN, permissions: ['Sites.Selected'] })
  const site = graph.site('/sites/handbook', 'Handbook')
  site.grant(APP, 'write')
  library = site.library('Documents')
  library.addFolder('Specs')
}
const READER = `reader-${crypto.randomUUID()}`

/** A page as somebody reads it there; null when it is gone. */
export async function pageThere(kind: WikiKind, id: string): Promise<{ title: string; body: string; version: number } | null> {
  const cloud = kind === 'confluence_cloud'
  const res = await server.ask(cloud ? `${ADDRESS[kind]}/api/v2/pages/${id}?body-format=storage` : `${ADDRESS[kind]}/rest/api/content/${id}?expand=body.storage,version`, {
    headers: { authorization: cloud ? `Basic ${btoa(`reader@fabrikam.test:${READER}`)}` : `Bearer ${READER}` },
  })
  if (res.status !== 200) return null
  const page = (await res.json()) as { title: string; version: { number: number }; body: { storage: { value: string } } }
  return { title: page.title, body: page.body.storage.value, version: page.version.number }
}

/** The id of a page by its title; null when there is none. */
export async function pageCalled(kind: WikiKind, title: string): Promise<string | null> {
  const cloud = kind === 'confluence_cloud'
  const res = await server.ask(`${ADDRESS[kind]}${cloud ? '/api/v2/pages' : '/rest/api/content'}?${new URLSearchParams({ title })}`, {
    headers: { authorization: cloud ? `Basic ${btoa(`reader@fabrikam.test:${READER}`)}` : `Bearer ${READER}` },
  })
  return ((await res.json()) as { results: Array<{ id: string }> }).results[0]?.id ?? null
}

// ── the world ────────────────────────────────────────────────────────────────

/** `relaysOf`: the service of the relays, for a Confluence that one of them reaches. */
export async function openWorld(name: string, relaysOf?: () => RelayService): Promise<void> {
  w = await orgsWorld()
  c = await twoOrgs(w, name)
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxSpecsPerProject: 1000 }, now: () => w.clock.now }
  freshSystems()
  const fakes = () => [wikis.confluence_cloud, wikis.confluence_datacenter, graph]
  server = await serveSources(fakes().map((_, i) => ({ answersFor: (h, p) => fakes()[i]!.answersFor(h, p), handle: (r) => fakes()[i]!.handle(r), failure: (s, r) => fakes()[i]!.failure(s, r) })), { now: () => w.clock.now })
  net = createFakeNetwork()
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  connections = { ...w.deps.knowledgeConnections, logger: capture.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 5000 } }
  const relays = relaysOf?.()
  // a relay signs with the time of the machine
  if (relays) connections = { ...connections, relays, now: Date.now }
  app = w.app({ config: { port: 0, internalPort: 0 }, deps: { knowledgeConnections: connections, rateLimitStore, ...(relays ? { relays } : {}) } })
  collab = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  stops.push(startApprovals(approvalsEnv(app.deps)), startPublishing({ db: w.t.db, now: () => w.clock.now }))
  registerSpecsActivityJobs(registry)
  queue = createJobQueue(w.t.db)
}

export async function closeWorld(): Promise<void> {
  for (const stop of stops) stop()
  await collab?.close()
  await server?.stop()
  await w?.close()
}

let n = 0
/** Nothing is published anywhere, the systems are as new, and there is a new project. */
export async function clear(): Promise<void> {
  await w.t.admin`delete from publish_targets`
  await w.t.admin`delete from published_pages`
  await w.t.admin`delete from spec_publications`
  limits = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
  freshSystems()
  server.clearFaults()
  server.forget()
  Object.assign(jobs, { on: true, edits: true, marks: true })
  // the sessions outlive the clock's jumps of days
  const late = new Date(w.clock.now + 400 * 24 * 3_600_000)
  await w.t.admin`update user_sessions set idle_expires_at = ${late}, absolute_expires_at = ${late}`
  project = await newProject()
}

const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
export async function newProject(name = 'Shop'): Promise<string> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner(), { name, key: `SH${(++n).toString(36).toUpperCase().padStart(3, '0')}`, description: 'SRC-17', visibility: 'private' })
      await putMember(tx, sctx, owner(), p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner(), p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}
export const keyOf = async (id = project) => ((await w.t.admin`select key from spec_projects where id = ${id}`) as Array<{ key: string }>)[0]!.key

// ── the API ──────────────────────────────────────────────────────────────────

export const orgPath = (rest: string, orgId = A) => `/api/v1/orgs/${orgId}${rest}`
export const targetsPath = (rest = '', orgId = A) => orgPath(`/publish-targets${rest}`, orgId)
export const projectPath = (id = project, orgId = A) => orgPath(`/spec-projects/${id}/publishing`, orgId)
export const publicationPath = (spec: { id: string }, orgId = A) => orgPath(`/specs/${spec.id}/publication`, orgId)

export async function call(who: Person | null, method: string, path: string, body?: unknown, on: WorldApp = app): Promise<Answer> {
  const a = await on.call(who, method, path, body)
  answers.push(a.text)
  if (a.status < 300 && a.status !== 204) {
    if (path.endsWith('/publishing')) ProjectPublishing.parse(a.body)
    else if (path.endsWith('/publication')) SpecPublication.parse(a.body)
    else if (path.endsWith('/publish-targets') && method === 'GET') PublishTargetList.parse(a.body)
    else if (path.includes('/publish-targets')) PublishTargetResult.parse(a.body)
  }
  return a
}
export const good = (a: Answer, status = 200): Answer => {
  if (a.status !== status) throw new Error(`answered ${a.status} in place of ${status}: ${a.text}`)
  return a
}
/** Status, code, and the reason or the field of a refusal. */
export const errorOf = (a: Answer): [number, string, unknown] => [a.status, a.body?.error?.code, a.body?.error?.details?.reason ?? a.body?.error?.details?.[0]?.reason ?? a.body?.error?.details?.limit ?? a.body?.error?.details?.flag]

export const targetBody = (kind: PublishTargetKind, over: Record<string, unknown> = {}) =>
  kind === 'sharepoint'
    ? { kind, name: `Place ${++n}`, tenant: graph.tenantName, clientId: APP, place: FOLDER, credential: { secret: TOKEN }, ...over }
    : { kind, name: `Place ${++n}`, address: ADDRESS[kind], place: 'SPECS', credential: { token: TOKEN }, ...over }
export async function addTarget(kind: PublishTargetKind = 'confluence_cloud', over: Record<string, unknown> = {}): Promise<PublishTarget> {
  return good(await call(P.owner, 'POST', targetsPath(), targetBody(kind, over)), 201).body.target as PublishTarget
}
export async function publishTo(targetId: string | null, specs: 'all' | 'chosen' = 'all', id = project): Promise<ProjectPublishing> {
  return good(await call(P.owner, 'PUT', projectPath(id), { targetId, specs, timeZone: 'Europe/Berlin' })).body as ProjectPublishing
}
/** A target that the project publishes every spec to. */
export async function publishing(kind: PublishTargetKind = 'confluence_cloud'): Promise<PublishTarget> {
  const target = await addTarget(kind)
  await publishTo(target.id)
  return target
}
export const publication = async (spec: { id: string }, who: Person = P.owner) => good(await call(who, 'GET', publicationPath(spec))).body as SpecPublication

// ── specs ────────────────────────────────────────────────────────────────────

export type Phase = 'requirements' | 'design' | 'tasks'
export interface Spec {
  id: string
  slug: string
  name: string
  docs: Record<Phase, string>
}
export const TEXT = '# Requirements: Pay\n\n## Requirements\n\n### Requirement 1: Pay by card\n\nThe falcon lands at noon.\n'

export async function newSpec(name = 'Pay by card', markdown: Partial<Record<Phase, string>> = { requirements: TEXT }, projectId = project): Promise<Spec> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const { spec, documents } = await createSpec(tx, sctx, owner(), projectId, { name, type: 'feature', flow: 'requirements-first', markdown })
      return { id: spec.id, slug: spec.slug, name, docs: Object.fromEntries(documents.map((d) => [d.kind, d.id])) as Spec['docs'] }
    },
    { userId: P.owner.userId },
  )
}

const documentRow = async (id: string) => ((await w.t.admin`select markdown, revision::int as revision from spec_documents where id = ${id}`) as Array<{ markdown: string; revision: number }>)[0]!

export async function approve(spec: Spec, phase: Phase = 'requirements'): Promise<number> {
  const { revision } = await documentRow(spec.docs[phase])
  good(await w.call(P.owner, 'POST', orgPath(`/specs/${spec.id}/phases/${phase}/approve`), { revision }))
  return revision
}
export async function reopen(spec: Spec, phase: Phase = 'requirements'): Promise<void> {
  good(await w.call(P.owner, 'POST', orgPath(`/specs/${spec.id}/phases/${phase}/reopen`), { reason: 'A card type was missed' }))
}
/** Another text of the phase, as an edit of it. */
export async function write(spec: Spec, markdown: string, phase: Phase = 'requirements'): Promise<void> {
  const id = spec.docs[phase]
  await applyServerChange(A, id, { kind: 'api', actorUserId: P.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
  for (const end = Date.now() + 5000; (await documentRow(id)).markdown !== markdown; await Bun.sleep(20)) if (Date.now() > end) throw new Error("the document's text did not change")
}

// ── the jobs ─────────────────────────────────────────────────────────────────

/** What the approvals and reopened phases queued: which specs are due. */
export async function heard(): Promise<void> {
  const kind = specsActivityJobKind('publishing')
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  for (const job of await queue.claim('pub-test', [kind], 100, 60)) {
    const ctx: JobContext = { ...context(), jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, queue }
    await registry.get(kind)!.handler(job.payload, ctx)
    await queue.complete(job.id, 'pub-test')
  }
}
const context = () => ({ db: w.t.db, log: capture.logger, signal: new AbortController().signal, now: () => new Date(w.clock.now) })
export const jobDeps = (over: Partial<PublishJobDeps> = {}): PublishJobDeps => ({ targets: connections, objects: w.deps.objects, enabled: () => jobs.on, asksAboutMarks: () => jobs.marks, edits: { suggestions: suggestionsEnv(app.deps), comments: commentsEnv(app.deps), enabled: () => jobs.edits }, publicUrl: 'https://app.nexgile.test', publications, ...over })

/** One run of the job, as the worker does it every 15 seconds. */
export async function run(over: Partial<PublishJobDeps> = {}): Promise<Partial<Record<PublishResult, number>>> {
  await heard()
  w.clock.now += 15_000
  return publishDueSpecs(jobDeps(over), context())
}

export interface PageRow {
  phase: Phase | null
  title: string
  external_id: string
  external_version: string
  system: string
  url: string
}
/** The rows of our pages, the one of the spec first. */
export const pages = async (spec: { id: string }) =>
  (await w.t.admin`
    select d.kind as phase, p.title, p.external_id, p.external_version, p.system, p.url from published_pages p left join spec_documents d on d.id = p.document_id
    where p.spec_id = ${spec.id} order by array_position(array['requirements', 'design', 'tasks'], d.kind) nulls first`) as PageRow[]
export const audits = async (action: string) => ((await w.t.admin`select details from audit_events where org_id = ${A} and action = ${`specs.publishing.${action}`} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map((r) => r.details)
/** The calls that made or changed something there: what a check of a place asks for is refused, and changes nothing. */
export const writes = () => server.seen.filter((r) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method) && r.status < 300 && !r.path.includes('/token') && !r.path.includes('createUploadSession')).map((r) => `${r.method} ${r.path.split('?')[0]}`)
