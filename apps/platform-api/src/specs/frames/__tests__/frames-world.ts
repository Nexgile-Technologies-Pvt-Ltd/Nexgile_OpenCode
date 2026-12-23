/**
 * DSI-5 (#1099): what the integration tests of frames share: two organisations, a private Specs project with people of each
 * role, a made-up Figma (`test/fakes/fake-figma.ts`) behind a made-up network, and the job that reads files, run by hand
 * with a clock that a test moves.
 */
import { expect } from 'bun:test'
import { FigmaFileResult, FigmaOfProject, RequirementSource, SourcesToCheck, type FigmaFile } from '@nexgile/platform-client'
import { createFakeFigma, draw, FIGMA_HOSTS, type FakeFigma, type FakeFigmaFile, type FigmaNode } from '../../../../test/fakes/fake-figma.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { MemoryRateLimitStore, type RateLimitStore } from '../../../http/middleware/rate-limit.ts'
import type { ConnectionDeps } from '../../../knowledge/connections/service.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { useShownSourcesSwitch, useSourceChangesSwitch } from '../../source-changes/switch.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { readDueFiles, sweepFrames, type FrameReadDeps, type ReadResult } from '../read.ts'

export let w: OrgsWorld
export let c: TwoOrgContext
export let A = ''
export let app: WorldApp
export let connections: ConnectionDeps
export let figma: FakeFigma
export let server: SourceServer
export let net: FakeNetwork
let service: CollabService
let sctx: SpecsContext
/** A private project: the owner, an editor and a viewer are in it, and `stranger`, a member of the organisation, is not. */
export let project = ''
/** Another private one, with the owner only. */
export let other = ''
export const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
export const capture = createCapturingLogger({ level: 'debug' })
export const TOKEN = `figd_made-up-${crypto.randomUUID()}`
const READER = 'Nexgile'
export const answers: string[] = []
let limits: MemoryRateLimitStore
const rateLimitStore: RateLimitStore = { hit: (...a) => limits.hit(...a), peek: (...a) => limits.peek(...a) }
/** What the job's switch says, and the address that Figma would call. */
export const jobs = { on: true, publicUrl: 'http://127.0.0.1:4100' }
const registry = new MetricsRegistry()
const counter = (name: string) => registry.counter(name, name, ['result'])
export const metrics = { reads: counter('figma_reads_total'), frames: counter('figma_frames_total') }

export async function openWorld(name: string): Promise<void> {
  w = await orgsWorld()
  c = await twoOrgs(w, name)
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, stranger: await w.signIn(`stranger-${name}@a.test`), outsider: c.members.B.owner })
  await addMember(w, A, P.stranger, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  ;[project, other] = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Shop', key: 'SHO', description: 'DSI-5', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      return [p.id, (await createProject(tx, sctx, owner, { name: 'Closed', key: 'CLO', description: 'DSI-5', visibility: 'private' })).id] as const
    },
    { userId: P.owner.userId },
  )
  figma = createFakeFigma({ now: () => w.clock.now })
  server = await serveSources([{ answersFor: (h) => figma.answersFor(h), handle: (r) => figma.handle(r), failure: (s, r) => figma.failure(s, r) }], { now: () => w.clock.now })
  net = createFakeNetwork()
  for (const host of Object.values(FIGMA_HOSTS)) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  connections = { ...w.deps.knowledgeConnections, logger: capture.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 5000 } }
  app = w.app({ config: { port: 0, internalPort: 0 }, deps: { knowledgeConnections: connections, rateLimitStore } })
  service = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  await clear()
}

export async function closeWorld(): Promise<void> {
  await service?.close()
  await server?.stop()
  await w?.close()
}

export async function clear(): Promise<void> {
  await w.t.admin`delete from requirement_sources`
  await w.t.admin`delete from figma_files`
  await w.t.admin`delete from knowledge_connections`
  await w.t.admin`delete from notifications`
  await w.t.admin`update spec_projects set figma_ready_only = false`
  limits = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
  figma = createFakeFigma({ now: () => w.clock.now })
  figma.token(TOKEN, { account: READER })
  server.clearFaults()
  server.forget()
  Object.assign(jobs, { on: true, publicUrl: 'http://127.0.0.1:4100' })
  // the sessions outlive the clock's jumps of days
  const late = new Date(w.clock.now + 400 * 24 * 3_600_000)
  await w.t.admin`update user_sessions set idle_expires_at = ${late}, absolute_expires_at = ${late}`
  useSourceChangesSwitch(() => true)
  useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true }))
}

// ── the API ──────────────────────────────────────────────────────────────────

export const orgPath = (rest: string, orgId = A) => `/api/v1/orgs/${orgId}${rest}`
export const ofProject = (rest = '', id = project, orgId = A) => orgPath(`/spec-projects/${id}/figma${rest}`, orgId)

export async function call(who: Person | null, method: string, path: string, body?: unknown, on: WorldApp = app): Promise<Answer> {
  const a = await on.call(who, method, path, body)
  answers.push(a.text)
  if (a.status === 200 && (path.endsWith('/figma') || path.endsWith('/settings'))) FigmaOfProject.parse(a.body)
  if (a.status < 300 && (path.endsWith('/files') || path.endsWith('/ask'))) FigmaFileResult.parse(a.body)
  return a
}
const good = (a: Answer, status = 200): Answer => {
  if (a.status !== status) throw new Error(`answered ${a.status} in place of ${status}: ${a.text}`)
  return a
}
export const errorOf = (a: Answer): [number, string, unknown] => [a.status, a.body?.error?.code, a.body?.error?.details?.reason ?? a.body?.error?.details?.problem ?? a.body?.error?.details?.[0]?.reason ?? a.body?.error?.details?.limit]

let n = 0
export async function connect(credential = TOKEN): Promise<string> {
  return good(await call(P.owner, 'POST', orgPath('/knowledge-connections'), { kind: 'figma', name: `Figma ${++n}`, credential: { token: credential } }), 201).body.connection.id as string
}
/** A made-up file that the connection's account sees, with nothing in it. */
export const newFile = (name = 'Checkout', of: { editor?: boolean } = {}): FakeFigmaFile => figma.file(`key${++n}`, name, { readers: [READER], editors: of.editor ? [READER] : [] })
export async function choose(connectionId: string, file: FakeFigmaFile, to = project): Promise<FigmaFile> {
  return good(await call(P.owner, 'POST', ofProject('/files', to), { connectionId, link: `https://www.figma.com/design/${file.key}/x` }), 201).body.file as FigmaFile
}
export const view = async (who: Person = P.owner, of = project) => good(await call(who, 'GET', ofProject('', of))).body as FigmaOfProject

/** A frame to pay on: a title, a field in a state, and a button. */
export function payFrame(name = 'Pay', at: [number, number] = [100, 100]): FigmaNode {
  const [x, y] = at
  return draw.frame(name, [x, y, 375, 300], [
    draw.text(`${name} by card`, [x + 24, y + 24, 200, 24]),
    draw.instance('Field', { State: 'Default' }, [x + 24, y + 80, 327, 44], [draw.text('Card number', [x + 36, y + 92, 120, 20])]),
    draw.instance('Button', { State: 'Enabled' }, [x + 24, y + 220, 327, 48], [draw.text('Pay now', [x + 140, y + 232, 90, 24])]),
  ])
}
/** The node with these words. */
export const wordsIn = (node: FigmaNode, words: string): string => {
  const find = (m: FigmaNode): string | null => (m.characters === words ? m.id : ((m.children ?? []) as FigmaNode[]).reduce<string | null>((found, child) => found ?? find(child), null))
  const id = find(node)
  if (!id) throw new Error(`the frame has no words ${words}`)
  return id
}

export interface Doc {
  id: string
  specId: string
}
export async function newDoc(criteria = 3, of = project): Promise<Doc> {
  const lines = Array.from({ length: criteria }, (_, i) => `${i + 1}. WHEN case ${i + 1} is open THE SYSTEM SHALL close it within 14 days.`).join('\n')
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const spec = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, of, {
        name: `Frames ${++n}`, type: 'feature', description: '',
        markdown: { requirements: `# Requirements: Frames\n\n## Requirements\n\n### Requirement 1: Pay\n\n**User Story:** As a buyer, I want to pay.\n\n#### Acceptance Criteria\n\n${lines}\n` },
      })
      return { id: spec.documents.find((d) => d.kind === 'requirements')!.id, specId: spec.spec.id }
    },
    { userId: P.owner.userId },
  )
}

export const sourcesPath = (doc: Doc) => orgPath(`/documents/${doc.id}/sources`)
export const name = (who: Person, doc: Doc, link: string, anchor = '1.1', over: Record<string, unknown> = {}) => call(who, 'POST', sourcesPath(doc), { anchor, target: { kind: 'frame', link }, ...over })
/** Names a frame; answers the source. */
export async function rest(doc: Doc, link: string, anchor = '1.1'): Promise<RequirementSource> {
  return RequirementSource.parse(good(await name(P.owner, doc, link, anchor), 201).body)
}
export async function sources(doc: Doc, who: Person = P.owner): Promise<RequirementSource[]> {
  return (good(await call(who, 'GET', sourcesPath(doc))).body.items as unknown[]).map((s) => RequirementSource.parse(s))
}
export async function toCheck(who: Person = P.owner, of = project): Promise<SourcesToCheck> {
  return SourcesToCheck.parse(good(await call(who, 'GET', orgPath(`/spec-projects/${of}/sources-to-check`))).body)
}
export const stillRight = (who: Person, doc: Doc, source: RequirementSource, over: Record<string, unknown> = {}) => call(who, 'POST', `${sourcesPath(doc)}/${source.id}/confirm`, { changedAt: source.frame!.changedAt, ...over })

// ── the job ──────────────────────────────────────────────────────────────────

export const readDeps = (): FrameReadDeps => ({
  connections,
  objects: app.deps.objects,
  enabled: () => jobs.on,
  publicUrl: jobs.publicUrl,
  tell: { events: { audit: w.deps.auditSink }, notifier: createSpecsNotifier(w.deps.notifier), now: () => w.clock.now },
  metrics,
})
const ctx = () => ({ db: w.t.db, log: capture.logger, signal: new AbortController().signal, now: () => new Date(w.clock.now) })
/** One run of the job, as the worker does it every 15 seconds. */
export async function run(): Promise<Partial<Record<ReadResult, number>>> {
  w.clock.now += 15_000
  return readDueFiles(readDeps(), ctx())
}
export const sweep = () => sweepFrames(readDeps(), ctx())
/** A day later, when each file is asked for again. */
export async function nextDay(): Promise<Partial<Record<ReadResult, number>>> {
  w.clock.now += 24 * 3_600_000 + 1000
  return run()
}

export const calls = () => server.seen.map((r) => `${r.method} ${r.path.split('?')[0]!.replace(/key\d+/, ':key').replace(/\/images\/[0-9a-f-]{36}$/, '/images/:id')}`)
export const picture = (who: Person | null, frameId: string, version: number, of = project, orgId = A) => app.call(who, 'GET', ofProject(`/frames/${frameId}/versions/${version}/picture`, of, orgId))
export const audits = async (action: string) => ((await w.t.admin`select details from audit_events where org_id = ${A} and action = ${action} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map((r) => r.details)
export { draw, expect }
export type FakeFile = FakeFigmaFile
