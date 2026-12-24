/**
 * SRC-4.2 (#902) against PostgreSQL and the made-up Confluence (`test/fakes/`): choosing what a source of a connection
 * reads, for Confluence Cloud and Data Center.
 *
 * - Finding a space by its key or an address, and all of them when there are 5,000; a page by a part of its title, its whole
 *   title, its number and every form of its address. What cannot be chosen says why, and is refused when it is sent anyway.
 * - Counting: nothing is copied, the numbers add up, each reason for leaving a file out is there; a label, a page with what
 *   is below it, an empty space. Starting copies what was counted, once, however often it is pressed.
 * - Limits: refused before the first copy. A count that nobody starts is deleted after a day.
 * - A connection that is paused, removed or closed meanwhile; who may, and who sees a count; removing one source.
 * - No name, title, key or address is in a log line, a job or an audit row.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_RIGHTS, KnowledgePlaces, KnowledgeSourcePreviewResult, KnowledgeSourceResult, type KnowledgeSource, type KnowledgeSourcePreview } from '@nexgile/platform-client'
import { createFakeConfluence, type ConfluenceSpace, type FakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import { createFakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { DEFAULT_KNOWLEDGE_CONFIG, type KnowledgeConfig } from '../config.ts'
import { PREVIEWS_PER_ORG_HOUR } from '../connections/choose.ts'
import { FAKE_DOCUMENT_HOSTS } from '../connections/development.ts'
import { createSourceRemovalHandler } from '../connections/removal.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import type { ConfluenceKind } from '../connectors/confluence.ts'
import { connectorsFor } from '../connectors/registry.ts'
import { lockKnowledge } from '../files.ts'
import { SOURCE_REMOVE_JOB, SYNC_COPY_JOB, SYNC_LIST_JOB } from '../queue.ts'
import { createSyncHandlers, startDueSyncs, type SyncDeps } from '../sync.ts'

setDefaultTimeout(120_000)

const KINDS = ['confluence_cloud', 'confluence_datacenter'] as const
const HOUR = 3_600_000
const ON = { enabled: true, percent: 100 }

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let project = ''
let other = ''
let app: WorldApp
let deps: ConnectionDeps
let server: SourceServer
let limits: MemoryRateLimitStore
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const capture = createCapturingLogger({ level: 'debug' })
const wikis = {} as Record<ConfluenceKind, FakeConfluence>
const tokens = { confluence_cloud: `made-up-cloud-${crypto.randomUUID()}`, confluence_datacenter: `made-up-own-${crypto.randomUUID()}` }
const ADDRESS = { confluence_cloud: 'https://fabrikam.atlassian.net/wiki', confluence_datacenter: 'https://confluence.fabrikam.test' }
let n = 0

const flagsWith = async (rules: Record<string, unknown>) => {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(Object.entries({ 'specs.knowledge_connected_sources': ON, ...rules }))), logger: capture.logger })
  await flags.refresh()
  return flags
}
const appWith = async (o: { rules?: Record<string, unknown>; config?: Partial<KnowledgeConfig> } = {}): Promise<WorldApp> => {
  const flags = await flagsWith(o.rules ?? {})
  return w.app({ deps: { flags, knowledgeConnections: { ...deps, enabled: (orgId) => flags.isEnabled('specs.knowledge_connections', { orgId }) }, rateLimitStore: { hit: (...a) => limits.hit(...a), peek: (...a) => limits.peek(...a) } }, ...(o.config ? { config: { knowledge: { ...w.deps.config.knowledge, ...o.config } } } : {}) })
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'kpick')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Shop', key: 'SHO', description: 'SRC-4', visibility: 'private' })
      const q = await createProject(tx, sctx, owner, { name: 'Billing', key: 'BIL', description: 'SRC-4', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      return [p.id, q.id] as const
    },
    { userId: P.owner.userId },
  )
  project = made[0]
  other = made[1]
  const now = () => w.clock.now
  wikis.confluence_cloud = createFakeConfluence({ product: 'cloud', now })
  wikis.confluence_datacenter = createFakeConfluence({ product: 'datacenter', now })
  server = await serveSources(Object.values(wikis), { now })
  const net = createFakeNetwork()
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  for (const kind of KINDS) wikis[kind].token(tokens[kind], { account: reader(kind), ...(kind === 'confluence_cloud' ? { scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] } : {}) })
  deps = { ...w.deps.knowledgeConnections, logger: capture.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch } }
  app = await appWith()
}, 120_000)
afterAll(async () => {
  await server?.stop()
  await w?.close()
})
beforeEach(async () => {
  await w.t.admin`update knowledge_files set status = 'deleted', name = 'deleted:' || id, folder_id = null where org_id = ${A} and status <> 'deleted'`
  await w.t.admin`delete from knowledge_sources where org_id = ${A}`
  await w.t.admin`delete from knowledge_connections where org_id = ${A}`
  await w.t.admin`delete from knowledge_folders where org_id = ${A}`
  limits = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
  server.clearFaults()
  server.forget()
})

const reader = (kind: ConfluenceKind) => wikis[kind].person('Reader', 'reader@fabrikam.test')
const stranger = (kind: ConfluenceKind) => ({ person: wikis[kind].person('Other', 'other@fabrikam.test') })
const newSpace = (kind: ConfluenceKind, options: Parameters<FakeConfluence['space']>[2] = {}): ConfluenceSpace => wikis[kind].space(`S${++n}`, `Space ${n}`, options)

async function connect(kind: ConfluenceKind): Promise<string> {
  const made = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge-connections`, { kind, name: `Wiki ${++n}`, address: ADDRESS[kind], credential: { token: tokens[kind] }, places: [] })
  if (made.status !== 201) throw new Error(`the connection answered ${made.status} ${made.text}`)
  server.forget()
  return (made.body.connection as { id: string }).id
}
const find = async (id: string, query: Record<string, string>) => {
  const a = await app.call(P.owner, 'GET', `/api/v1/orgs/${A}/knowledge-connections/${id}/places?${new URLSearchParams(query)}`)
  if (a.status !== 200) throw new Error(`looking for places answered ${a.status} ${a.text}`)
  return KnowledgePlaces.parse(a.body)
}
/** Every part of a list. */
async function findAll(id: string, query: Record<string, string>) {
  const places: KnowledgePlaces['places'] = []
  let answers = 0
  for (let cursor: string | null = ''; cursor !== null; answers++) {
    const part: KnowledgePlaces = await find(id, { ...query, ...(cursor ? { cursor } : {}) })
    places.push(...part.places)
    cursor = part.nextCursor
  }
  return { places, answers }
}
const choose = (id: string, choice: Record<string, unknown>, o: { who?: Person | null; projectId?: string | null; headers?: Record<string, string>; on?: WorldApp; orgId?: string } = {}): Promise<Answer> =>
  (o.on ?? app).call(o.who === undefined ? P.owner : o.who, 'POST', `/api/v1/orgs/${o.orgId ?? A}/knowledge-connections/${id}/sources`, { projectId: o.projectId === undefined ? project : o.projectId, choice }, o.headers)
const sourcePath = (id: string, what = '') => `/api/v1/orgs/${A}/knowledge-sources/${id}${what}`
async function preview(id: string, on = app): Promise<KnowledgeSourcePreview> {
  const a = await on.call(P.owner, 'GET', sourcePath(id, '/preview'))
  if (a.status !== 200) throw new Error(`the preview answered ${a.status} ${a.text}`)
  return KnowledgeSourcePreviewResult.parse(a.body).preview
}
const start = (id: string, body: Record<string, unknown> = {}, who: Person | null = P.owner, on = app) => on.call(who, 'POST', sourcePath(id, '/start'), body)
const refusalOf = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.[0]?.path ?? a.body.error?.details?.reason, a.body.error?.details?.[0]?.reason]

const syncDeps = (over: Partial<SyncDeps> = {}): SyncDeps => ({ connectors: connectorsFor(deps), objects: w.deps.objects, keys: w.deps.keys, config: { ...DEFAULT_KNOWLEDGE_CONFIG }, enabled: () => true, audit: w.deps.auditSink, ...over })
interface Job {
  id: string
  org_id: string
  kind: string
  payload: Record<string, unknown>
  run_at: Date
  attempts: number
}
async function nextJob(sourceId: string): Promise<Job | null> {
  const [job] = (await w.t.admin`
    select j.id, j.org_id, j.kind, j.payload, j.run_at, j.attempts from jobs j join knowledge_sync_runs r on r.id = (j.payload->>'runId')::uuid
    where j.kind in (${SYNC_LIST_JOB}, ${SYNC_COPY_JOB}) and j.status = 'queued' and r.source_id = ${sourceId} order by j.created_at limit 1`) as Job[]
  return job ?? null
}
async function runJob(job: Job, over: Partial<SyncDeps> = {}): Promise<void> {
  if (job.run_at.getTime() > w.clock.now) w.clock.now = job.run_at.getTime()
  const handlers = createSyncHandlers(syncDeps(over), { convertingMax: 100_000 })
  const attempt = job.attempts + 1
  const ctx = { orgId: job.org_id, db: w.t.db, log: capture.logger, signal: new AbortController().signal, now: () => new Date(w.clock.now), jobId: job.id, attempt, maxAttempts: 8 }
  const outcome = await (job.kind === SYNC_LIST_JOB ? handlers.list : handlers.copy)(job.payload, ctx).then(() => 'done', () => 'queued')
  await w.t.admin`update jobs set status = ${outcome}, attempts = ${attempt} where id = ${job.id}`
}
/** Runs the source's jobs until none is queued; how many there were. */
async function drain(sourceId: string, over: Partial<SyncDeps> = {}): Promise<number> {
  for (let i = 0; i < 300; i++) {
    const job = await nextJob(sourceId)
    if (!job) return i
    await runJob(job, over)
  }
  throw new Error('the run did not end')
}
/** Chooses, counts to the end, and answers the numbers. */
async function count(id: string, choice: Record<string, unknown>, o: { projectId?: string | null; config?: Partial<KnowledgeConfig> } = {}): Promise<KnowledgeSourcePreview> {
  const a = await choose(id, choice, o)
  if (a.status !== 201) throw new Error(`choosing answered ${a.status} ${a.text}`)
  const made = KnowledgeSourcePreviewResult.parse(a.body).preview
  await drain(made.sourceId, o.config ? { config: { ...DEFAULT_KNOWLEDGE_CONFIG, ...o.config } } : {})
  return preview(made.sourceId)
}
const files = async (sourceId: string) => (await w.t.admin`select name, id from knowledge_files where source_id = ${sourceId} and status <> 'deleted' order by name`) as Array<{ name: string; id: string }>
const runs = async (sourceId: string) => (await w.t.admin`select id, state, error_code as code, listed, finished_at is not null as finished from knowledge_sync_runs where source_id = ${sourceId} order by started_at, id`) as Array<{ id: string; state: string; code: string | null; listed: number; finished: boolean }>
const sourceRow = async (id: string) => ((await w.t.admin`select state, name, connection_id as connection, next_sync_at as next, settings from knowledge_sources where id = ${id}`) as Array<{ state: string; name: string; connection: string | null; next: Date | null; settings: Record<string, unknown> }>)[0]
const listed = async (who: Person, projectId: string | null = project) => (await app.call(who, 'GET', projectId ? `/api/v1/orgs/${A}/spec-projects/${projectId}/knowledge-sources` : `/api/v1/orgs/${A}/knowledge-sources`)).body.sources as KnowledgeSource[]
const audits = async (action: string) => (await w.t.admin`select details, actor_id as actor from audit_events where org_id = ${A} and action = ${`specs.knowledge.${action}`} order by occurred_at, id`) as Array<{ details: Record<string, unknown>; actor: string }>
/** What was asked for a page's or a file's content, and not for a list. */
const contentCalls = () => server.seen.filter((r) => /body-format=|body\.storage|\/download/.test(r.path)).length
const sum = (rows: ReadonlyArray<{ files: number }>) => rows.reduce((total, r) => total + r.files, 0)

describe.each([['confluence_cloud'], ['confluence_datacenter']] as Array<[ConfluenceKind]>)('%s', (kind) => {
  const cloud = kind === 'confluence_cloud'
  let wiki: FakeConfluence
  let id: string
  beforeEach(async () => {
    wiki = wikis[kind]
    id = await connect(kind)
  })
  const pageAddress = (space: ConfluenceSpace, page: string, title = 'x') => (cloud ? `${ADDRESS[kind]}/spaces/${space.key}/pages/${page}/${title}` : `${ADDRESS[kind]}/pages/viewpage.action?pageId=${page}`)

  test('a space is found by its key in any case and by the address of it or of a page in it', async () => {
    const space = newSpace(kind)
    const page = space.addPage({ title: 'Rates' })
    const found = { kind: 'space', id: space.key, name: space.name, url: expect.stringContaining(space.key), reason: null }
    for (const q of [space.key, space.key.toLowerCase(), ` ${space.key} `, `${ADDRESS[kind]}/spaces/${space.key}`, `${ADDRESS[kind]}/spaces/${space.key}/pages/${page}/Rates`, `${ADDRESS[kind]}/display/${space.key}/Rates`]) {
      expect([q, (await find(id, { kind: 'space', q })).places]).toEqual([q, [found]] as never)
    }
    const { places } = await findAll(id, { kind: 'space' })
    expect(places.filter((p) => p.id === space.key)).toEqual([found] as never)
  })

  test('a personal space, an archived one and one the account cannot read are not in the list, say why, and are refused', async () => {
    const personal = wiki.space(`~reader${++n}`, `Reader ${n}`, { type: 'personal' })
    const old = newSpace(kind, { status: 'archived' })
    const closed = newSpace(kind, { readers: [stranger(kind)] })
    const { places } = await findAll(id, { kind: 'space' })
    for (const [space, reason] of [[personal, 'personal'], [old, 'archived'], [closed, 'no_access']] as const) {
      expect(places.some((p) => p.id === space.key)).toBe(false)
      const [found] = (await find(id, { kind: 'space', q: space.key })).places
      expect([found?.id, found?.reason]).toEqual([space.key, reason])
      // its name is not told to somebody who may not see it
      if (reason === 'no_access') expect(found?.name).toBe(space.key)
      expect(refusalOf(await choose(id, { space: space.key }))).toEqual([400, 'validation_failed', 'choice.space', reason])
    }
    expect((await find(id, { kind: 'space', q: 'NOSUCHSPACE' })).places).toEqual([{ kind: 'space', id: 'NOSUCHSPACE', name: 'NOSUCHSPACE', url: null, reason: 'no_access' }])
    expect((await find(id, { kind: 'space', q: 'https://elsewhere.example.test/wiki/spaces/ABC' })).places.map((p) => p.reason)).toEqual(['other_place'])
    expect((await find(id, { kind: 'space', q: 'no key at all?' })).places).toEqual([])
    expect(await w.t.admin`select 1 from knowledge_sources where org_id = ${A}`).toHaveLength(0)
  })

  test('a page is found by a part of its title in any case and script, by its number, and by each form of its address', async () => {
    const space = newSpace(kind)
    const top = space.addPage({ title: 'Handbook' })
    const rates = space.addPage({ title: 'Travel rates 2026 + “extras”', parent: top })
    const greek = space.addPage({ title: 'Ταξίδια', parent: rates })
    space.addPage({ title: 'Rates', parent: rates })
    space.fill({ pages: 600, parent: top })
    const elsewhere = newSpace(kind).addPage({ title: 'Rates elsewhere' })
    const look = async (q: string) => (await findAll(id, { kind: 'page', in: space.key, q })).places.map((p) => [p.id, p.name, p.reason])

    expect((await find(id, { kind: 'page', in: space.key })).places.map((p) => p.name)).toEqual(['Handbook'])
    // the page with exactly this title comes first
    expect((await look('Rates')).map(([, name]) => name)).toEqual(['Rates', 'Travel rates 2026 + “extras”'])
    expect(await look('tRAVEL RATES')).toEqual([[rates, 'Travel rates 2026 + “extras”', null]])
    expect(await look('ταξίδι')).toEqual([[greek, 'Ταξίδια', null]])
    expect(await look('no page is called so')).toEqual([])
    expect((await look(rates))[0]).toEqual([rates, 'Travel rates 2026 + “extras”', null])
    // a number that is no page of the space is a part of a title
    expect(await look('2026')).toEqual([[rates, 'Travel rates 2026 + “extras”', null]])

    const code = Buffer.alloc(8)
    code.writeBigUInt64LE(BigInt(rates))
    const short = code.toString('base64').replace(/A*=*$/, '').replaceAll('/', '-').replaceAll('+', '_')
    const title = encodeURIComponent('Travel rates 2026 + “extras”').replaceAll('%20', '+')
    for (const address of [`/spaces/${space.key}/pages/${rates}/Travel`, `/spaces/${space.key}/pages/${rates}`, `/spaces/${space.key}/pages/edit-v2/${rates}`, `/pages/viewpage.action?pageId=${rates}`, `/x/${short}`, `/display/${space.key}/${title}`]) {
      expect([address, await look(ADDRESS[kind] + address)]).toEqual([address, [[rates, 'Travel rates 2026 + “extras”', null]]])
    }
    for (const address of [pageAddress(space, elsewhere), `${ADDRESS[kind]}/display/OTHER/Rates`, 'https://elsewhere.example.test/wiki/spaces/X/pages/1/T', `${ADDRESS[kind]}/spaces/${space.key}`]) {
      expect([address, (await look(address)).map(([, , reason]) => reason)]).toEqual([address, ['other_place']])
    }
    expect(refusalOf(await choose(id, { space: space.key, page: elsewhere }))).toEqual([400, 'validation_failed', 'choice.page', 'other_place'])
  })

  test('a page that is archived, restricted or gone says why, and is refused', async () => {
    const space = newSpace(kind)
    const closed = space.addPage({ title: 'Closed' })
    wiki.restrict(closed, [stranger(kind)])
    const old = space.addPage({ title: 'Old' })
    wiki.status(old, 'archived')
    const reasons = { [closed]: 'no_access', [old]: cloud ? 'archived' : expect.stringMatching(/^(?:archived|no_access)$/), '999999999': 'no_access' }
    for (const [page, reason] of Object.entries(reasons)) {
      expect([page, (await find(id, { kind: 'page', in: space.key, q: pageAddress(space, page) })).places.map((p) => p.reason)]).toEqual([page, [reason]] as never)
      expect(refusalOf(await choose(id, { space: space.key, page }))).toEqual([400, 'validation_failed', 'choice.page', reason] as never)
    }
    expect((await find(id, { kind: 'page', in: space.key, q: 'closed' })).places).toEqual([])
  })

  test('counting copies nothing; the numbers add up; starting copies exactly what was counted, in the same run', async () => {
    const space = newSpace(kind)
    const pages = space.fill({ pages: 30, levels: 3 })
    wiki.attach(pages[0]!, 'rates.xlsx', new Uint8Array(500).fill(7))
    wiki.attach(pages[1]!, 'plan.pdf', new Uint8Array(900).fill(7))
    wiki.attach(pages[2]!, 'more.pdf', new Uint8Array(100).fill(7))
    wiki.attach(pages[3]!, 'setup.exe', new Uint8Array(10).fill(7))
    wiki.attach(pages[4]!, 'empty.pdf', new Uint8Array(0))
    wiki.attach(pages[5]!, 'huge.pdf', { size: DEFAULT_KNOWLEDGE_CONFIG.fileMaxBytes + 1 } as never)

    const made = await choose(id, { space: space.key })
    expect(made.status).toBe(201)
    const first = KnowledgeSourcePreviewResult.parse(made.body).preview
    expect(first).toMatchObject({ projectId: project, connectionId: id, name: space.name, state: 'counting', errorCode: null, files: [], leftOut: [], choice: { space: { key: space.key, name: space.name }, page: null, label: null } })
    // the first step reads the pages: their number is told while it goes on
    await runJob((await nextJob(first.sourceId))!)
    expect(await preview(first.sourceId)).toMatchObject({ state: 'counting', found: cloud ? 30 : 36 })
    await drain(first.sourceId)
    const counted = await preview(first.sourceId)
    expect(counted).toMatchObject({ state: 'counted', found: 36, waitUntil: null, limits: { files: 50_000, over: null } })
    expect(counted.files).toEqual([
      { attached: false, contentType: 'text/html', files: 30, bytes: 0 },
      { attached: true, contentType: 'application/pdf', files: 2, bytes: 1000 },
      { attached: true, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', files: 1, bytes: 500 },
    ])
    expect(counted.leftOut.toSorted((a, b) => a.reason.localeCompare(b.reason)).map(({ reason, files }) => ({ reason, files }))).toEqual([{ reason: 'empty_file', files: 1 }, { reason: 'too_large', files: 1 }, { reason: 'unsupported_type', files: 1 }])
    expect(sum(counted.files) + sum(counted.leftOut)).toBe(counted.found)
    // nothing was read or copied, nothing is scheduled, and nobody else sees it
    expect(contentCalls()).toBe(0)
    expect(await files(first.sourceId)).toEqual([])
    expect(await sourceRow(first.sourceId)).toMatchObject({ state: 'preview', next: null })
    expect(await nextJob(first.sourceId)).toBeNull()
    expect((await listed(P.admin)).map((s) => s.state)).toEqual(['preview'])
    for (const who of [P.editor, P.viewer]) expect(await listed(who)).toEqual([])
    const [run] = await runs(first.sourceId)
    expect(run).toMatchObject({ state: 'counted', finished: false })

    const before = (await audits('source_created')).length
    const started = await start(first.sourceId)
    expect(started.status).toBe(200)
    expect(KnowledgeSourceResult.parse(started.body).source).toMatchObject({ state: 'active', name: space.name, kind })
    expect((await sourceRow(first.sourceId))!.next!.getTime()).toBeGreaterThan(w.clock.now)
    await drain(first.sourceId)
    expect(await runs(first.sourceId)).toEqual([{ ...run!, state: 'done', finished: true, listed: 36 }])
    expect(await files(first.sourceId)).toHaveLength(33)
    expect(await listed(P.viewer)).toHaveLength(1)
    // the numbers are of a source that is not started
    expect((await app.call(P.owner, 'GET', sourcePath(first.sourceId, '/preview'))).status).toBe(404)
    expect((await audits('source_created')).slice(before).map((a) => [a.actor, a.details])).toEqual([[P.owner.userId, { project_id: project, kind }]])
    expect((await audits('source_counted')).at(-1)).toMatchObject({ actor: P.owner.userId, details: { project_id: project, kind, of: 'space' } })
  })

  test('a page with everything below it, and a label', async () => {
    const space = newSpace(kind)
    const top = space.addPage({ title: 'Top' })
    const rules = space.addPage({ title: 'Rules', parent: top, labels: ['approved'] })
    space.addPage({ title: 'Rule 1', parent: rules, labels: ['approved'] })
    space.addPage({ title: 'Rule 2', parent: rules })
    space.addPage({ title: 'Beside' })

    const below = await count(id, { space: space.key, page: rules })
    expect(below).toMatchObject({ state: 'counted', found: 3, name: `${space.name} - Rules`, choice: { page: { id: rules, name: 'Rules' }, label: null } })
    const labelled = await count(id, { space: space.key, label: 'Approved' })
    expect(labelled).toMatchObject({ state: 'counted', found: 2, name: `${space.name} - approved`, choice: { page: null, label: 'approved' } })
    expect((await start(labelled.sourceId)).status).toBe(200)
    await drain(labelled.sourceId)
    expect((await files(labelled.sourceId)).map((f) => f.name)).toEqual(['Rule 1.html', 'Rules.html'])
    // both at once, a label with a space in it, and a number that is none
    for (const choice of [{ space: space.key, page: rules, label: 'approved' }, { space: space.key, label: 'two words' }, { space: space.key, page: 'abc' }, { space: '' }]) expect((await choose(id, choice)).status).toBe(400)
  })

  test('an empty space and a label nobody uses count as nothing, and can be started all the same', async () => {
    const space = newSpace(kind)
    expect(await count(id, { space: space.key })).toMatchObject({ state: 'counted', found: 0, files: [], leftOut: [], limits: { over: null } })
    space.addPage({ title: 'One' })
    const nothing = await count(id, { space: space.key, label: 'nobody' })
    expect(nothing).toMatchObject({ state: 'counted', found: 0 })
    expect((await start(nothing.sourceId)).status).toBe(200)
    await drain(nothing.sourceId)
    expect((await runs(nothing.sourceId)).map((r) => r.state)).toEqual(['done'])
  })

  test('a space that is closed while it is counted: the count fails and says so, and the same can be tried again', async () => {
    const space = newSpace(kind)
    space.fill({ pages: 5 })
    const { sourceId } = KnowledgeSourcePreviewResult.parse((await choose(id, { space: space.key })).body).preview
    await runJob((await nextJob(sourceId))!)
    wiki.spaceReaders(space.key, [stranger(kind)])
    await drain(sourceId)
    expect(await preview(sourceId)).toMatchObject({ state: 'failed', errorCode: 'unauthorized', files: [] })
    expect(refusalOf(await start(sourceId))).toEqual([409, 'conflict', 'preview_failed', undefined])
    wiki.spaceReaders(space.key, [{ anonymous: true }])
    const again = await count(id, { space: space.key })
    expect(again).toMatchObject({ state: 'counted', found: 5 })
    expect(again.sourceId).not.toBe(sourceId)
    expect(await sourceRow(sourceId)).toBeUndefined()
  })

  test('without an answer the count gives up after three tries; a wait that is asked for is told', async () => {
    const space = newSpace(kind)
    space.fill({ pages: 5 })
    const { sourceId } = KnowledgeSourcePreviewResult.parse((await choose(id, { space: space.key })).body).preview
    server.fail({ times: 1 }, { kind: 'status', status: 429, retryAfter: 120 })
    await runJob((await nextJob(sourceId))!)
    expect(await preview(sourceId)).toMatchObject({ state: 'counting', waitUntil: new Date(w.clock.now + 120_000).toISOString() })
    server.clearFaults()
    server.fail({ times: Infinity }, { kind: 'status', status: 500 })
    expect(await drain(sourceId)).toBe(3)
    expect(await preview(sourceId)).toMatchObject({ state: 'failed', errorCode: 'unavailable' })
  })
})

describe('choosing', () => {
  let id: string
  let space: ConfluenceSpace
  const kind = 'confluence_cloud'
  beforeEach(async () => {
    id = await connect(kind)
    space = newSpace(kind)
    space.fill({ pages: 6 })
  })

  test('the same choice is one source in a place: a count is made anew, a source that runs is refused; elsewhere it is another', async () => {
    const first = await count(id, { space: space.key })
    const second = await count(id, { space: space.key.toLowerCase() })
    expect(await sourceRow(first.sourceId)).toBeUndefined()
    expect(second.name).toBe(space.name)
    await start(second.sourceId)
    const again = await choose(id, { space: space.key })
    expect([again.status, again.body.error.details]).toEqual([409, { reason: 'source_exists', sourceId: second.sourceId, name: space.name }])
    // a part of it, another project and the organisation's own files are other sources
    expect((await count(id, { space: space.key, label: 'x' })).state).toBe('counted')
    expect((await count(id, { space: space.key }, { projectId: other })).name).toBe(space.name)
    expect(await count(id, { space: space.key }, { projectId: null })).toMatchObject({ projectId: null, state: 'counted' })
  })

  test('a name: the default is numbered when it is taken, a person can give one, and a taken one starts nothing', async () => {
    await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-sources`, { name: space.name.toUpperCase() })
    const counted = await count(id, { space: space.key })
    expect(counted.name).toBe(`${space.name} (2)`)
    const taken = await start(counted.sourceId, { name: ` ${space.name} ` })
    expect([taken.status, taken.body.error.code]).toEqual([409, 'name_taken'])
    expect(await sourceRow(counted.sourceId)).toMatchObject({ state: 'preview', name: `${space.name} (2)` })
    for (const name of ['', ' ', 'x'.repeat(101), 'a\nb']) expect((await start(counted.sourceId, { name })).status).toBe(400)
    expect((await start(counted.sourceId, { name: 'Règles 規則 🚀' })).body.source.name).toBe('Règles 規則 🚀')

    const long = wikis[kind].space(`L${++n}`, `${'Ünïcødé 🚀 '.repeat(20)}end`)
    long.addPage({ title: '<img src=x onerror=alert(1)>' })
    const made = await count(id, { space: long.key })
    expect(made.name.length).toBeLessThanOrEqual(100)
    expect(made.choice).toMatchObject({ space: { name: long.name } })
  })

  test('pressed twice: one Idempotency-Key makes one source, and starting twice at once starts one run', async () => {
    const key = crypto.randomUUID()
    const [a, b] = [await choose(id, { space: space.key }, { headers: { 'Idempotency-Key': key } }), await choose(id, { space: space.key }, { headers: { 'Idempotency-Key': key } })]
    expect([a.status, b.status, b.body.preview.sourceId]).toEqual([201, 201, a.body.preview.sourceId])
    const sourceId = a.body.preview.sourceId as string
    expect(refusalOf(await start(sourceId))).toEqual([409, 'conflict', 'preview_not_ready', undefined])
    await drain(sourceId)
    const before = (await audits('source_created')).length
    const answers = await Promise.all([start(sourceId), start(sourceId), start(sourceId)])
    expect(answers.map((r) => [r.status, r.body.source?.state])).toEqual([[200, 'active'], [200, 'active'], [200, 'active']])
    expect(await audits('source_created')).toHaveLength(before + 1)
    expect(await runs(sourceId)).toHaveLength(1)
    await drain(sourceId)
    expect(await files(sourceId)).toHaveLength(6)
    expect((await start(sourceId)).body.source.state).toBe('active')
  })

  test('over a limit nothing starts: files, bytes, and what the plan stores', async () => {
    wikis[kind].attach(space.addPage({ title: 'With a file' }), 'plan.pdf', new Uint8Array(4000).fill(7))
    const { sourceId } = await count(id, { space: space.key })
    for (const [config, over, limit] of [[{ sourceMaxFiles: 7 }, 'files', 'knowledge_source_files'], [{ sourceMaxBytes: 3999 }, 'bytes', 'knowledge_source_bytes']] as const) {
      const small = await appWith({ config })
      expect((await preview(sourceId, small)).limits.over).toBe(over)
      const refused = await start(sourceId, {}, P.owner, small)
      expect([refused.status, refused.body.error.code, refused.body.error.details.limit]).toEqual([422, 'limit_reached', limit])
    }
    // exactly at the limit it starts
    const exact = await appWith({ config: { sourceMaxFiles: 8, sourceMaxBytes: 4000 } })
    expect((await preview(sourceId, exact)).limits.over).toBeNull()
    // what the organisation's plan stores
    const [plan] = (await w.t.admin`select overrides from org_plans where org_id = ${A}`) as Array<{ overrides: Record<string, unknown> }>
    const storage = (bytes: number) => w.t.admin`
      insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A}, 'default', ${{ ...plan?.overrides, 'storage.bytes.max': bytes }}::jsonb, 'src-4 test')
      on conflict (org_id) do update set overrides = excluded.overrides`
    await storage(3999)
    try {
      expect((await preview(sourceId, exact)).limits.over).toBe('storage')
      const refused = await start(sourceId, {}, P.owner, exact)
      expect([refused.status, refused.body.error.code, refused.body.error.details.limitKey]).toEqual([402, 'quota_exceeded', 'storage.bytes.max'])
      expect(await sourceRow(sourceId)).toMatchObject({ state: 'preview' })
    } finally {
      if (plan) await w.t.admin`update org_plans set overrides = ${plan.overrides}::jsonb where org_id = ${A}`
      else await w.t.admin`delete from org_plans where org_id = ${A}`
    }
    expect((await start(sourceId, {}, P.owner, exact)).status).toBe(200)
  })

  test('far more files than a source may have: the count stops and says so', async () => {
    space.fill({ pages: 1200 })
    const { sourceId } = KnowledgeSourcePreviewResult.parse((await choose(id, { space: space.key })).body).preview
    await drain(sourceId, { config: { ...DEFAULT_KNOWLEDGE_CONFIG, sourceMaxFiles: 200 } })
    expect(await preview(sourceId)).toMatchObject({ state: 'failed', errorCode: 'too_many_files' })
    expect((await runs(sourceId))[0]).toMatchObject({ state: 'stopped', listed: 500 })
    expect(refusalOf(await start(sourceId))).toEqual([409, 'conflict', 'preview_failed', undefined])
  })

  test('a count waits a day for its start: it is not lost after two hours, and gone after 24; a source that was started stays', async () => {
    const { sourceId, expiresAt } = await count(id, { space: space.key })
    expect(new Date(expiresAt).getTime() - w.clock.now).toBeGreaterThan(23 * HOUR)
    const started = await count(id, { space: space.key, label: 'x' })
    await start(started.sourceId)
    await drain(started.sourceId)
    const due = () => startDueSyncs(syncDeps(), { db: w.t.db, now: () => new Date(w.clock.now), log: capture.logger })
    w.clock.now += 5 * HOUR
    expect((await due()).lost).toBe(0)
    expect((await preview(sourceId)).state).toBe('counted')
    w.clock.now += 19 * HOUR + 60_000
    await due()
    expect(await sourceRow(sourceId)).toBeUndefined()
    expect(await w.t.admin`select 1 from knowledge_sync_items where source_id = ${sourceId} union all select 1 from knowledge_source_nodes where source_id = ${sourceId}`).toHaveLength(0)
    expect((await app.call(P.owner, 'GET', sourcePath(sourceId, '/preview'))).status).toBe(404)
    expect((await start(sourceId)).status).toBe(404)
    expect(await sourceRow(started.sourceId)).toMatchObject({ state: 'active' })
  })

  test('what is asked for in SharePoint is refused here', async () => {
    const connectionPath = `/api/v1/orgs/${A}/knowledge-connections/${id}`
    server.forget()
    expect(refusalOf(await app.call(P.owner, 'GET', `${connectionPath}/places?kind=place`))).toEqual([400, 'validation_failed', 'query.kind', undefined])
    expect(refusalOf(await app.call(P.owner, 'POST', `${connectionPath}/places`, { address: 'https://fabrikam.sharepoint.com/sites/handbook' }))).toEqual([409, 'conflict', 'kind_not_supported', undefined])
    expect(refusalOf(await app.call(P.owner, 'POST', `${connectionPath}/sources`, { projectId: null, choice: { place: 'library/x/y' } }))).toEqual([400, 'validation_failed', 'choice', undefined])
    expect(server.requests).toBe(0)
  })

  test('a connection that is paused, removed or refused meanwhile', async () => {
    const counted = await count(id, { space: space.key })
    const counting = KnowledgeSourcePreviewResult.parse((await choose(id, { space: space.key, label: 'x' })).body).preview
    const connectionPath = `/api/v1/orgs/${A}/knowledge-connections/${id}`
    expect((await app.call(P.owner, 'GET', connectionPath)).body.connection.sourceCount).toBe(0)
    expect((await app.call(P.owner, 'POST', `${connectionPath}/pause`)).status).toBe(200)
    for (const { sourceId } of [counted, counting]) {
      expect(await preview(sourceId)).toMatchObject({ state: 'failed', errorCode: 'source_paused' })
      expect(refusalOf(await start(sourceId))).toEqual([409, 'conflict', 'preview_failed', undefined])
    }
    server.forget()
    expect(refusalOf(await choose(id, { space: space.key }))).toEqual([409, 'conflict', 'connection_paused', undefined])
    expect(refusalOf(await app.call(P.owner, 'GET', `${connectionPath}/places?kind=space`))).toEqual([409, 'conflict', 'connection_paused', undefined])
    expect(server.requests).toBe(0)
    await app.call(P.owner, 'POST', `${connectionPath}/resume`)
    // resuming starts no count again; the person does
    expect((await preview(counted.sourceId)).state).toBe('failed')
    const again = await count(id, { space: space.key })

    // the token is refused: the connection says so too
    wikis[kind].revoke(tokens[kind])
    const refused = await app.call(P.owner, 'GET', `${connectionPath}/places?kind=space`)
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'connection_failed', problem: 'credential_refused' }])
    expect((await app.call(P.owner, 'GET', connectionPath)).body.connection).toMatchObject({ state: 'failing', lastErrorCode: 'credential_refused' })
    wikis[kind].token(tokens[kind], { account: reader(kind), scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] })
    // it asks for time: nothing is said of the connection
    await app.call(P.owner, 'POST', `${connectionPath}/check`)
    server.fail({ times: 1 }, { kind: 'status', status: 429, retryAfter: 60 })
    expect((await app.call(P.owner, 'GET', `${connectionPath}/places?kind=space`)).body.error.details).toEqual({ reason: 'connection_failed', problem: 'too_many_requests' })
    expect((await app.call(P.owner, 'GET', connectionPath)).body.connection.state).toBe('ok')

    expect((await app.call(P.owner, 'DELETE', `${connectionPath}?copies=keep`)).status).toBe(204)
    for (const { sourceId } of [counted, again]) expect(await sourceRow(sourceId)).toBeUndefined()
    expect(refusalOf(await choose(id, { space: space.key }))).toEqual([404, 'not_found', undefined, undefined])
  })

  test('who may: Owners and Admins; 403 for Editors and Viewers, 404 for another organisation, 401 signed out; the rollout and both kill switches', async () => {
    const { sourceId } = await count(id, { space: space.key })
    const asks = (who: Person | null, on = app, orgId = A) => [
      ['places', () => on.call(who, 'GET', `/api/v1/orgs/${orgId}/knowledge-connections/${id}/places?kind=space`)],
      ['choose', () => choose(id, { space: space.key, label: 'y' }, { who, on, orgId, projectId: null })],
      ['start', () => on.call(who, 'POST', `/api/v1/orgs/${orgId}/knowledge-sources/${sourceId}/start`, {})],
      ['preview', () => on.call(who, 'GET', `/api/v1/orgs/${orgId}/knowledge-sources/${sourceId}/preview`)],
    ] as const
    const statuses = async (...args: Parameters<typeof asks>) => Object.fromEntries(await Promise.all(asks(...args).map(async ([what, call]) => [what, (await call()).status] as const)))
    for (const who of [P.editor, P.viewer]) expect(await statuses(who)).toEqual({ places: 403, choose: 403, start: 403, preview: 403 })
    expect(await statuses(P.outsider)).toEqual({ places: 404, choose: 404, start: 404, preview: 404 })
    expect(await statuses(null)).toEqual({ places: 401, choose: 401, start: 401, preview: 401 })
    // the outsider's own organisation has neither the connection nor the source
    expect(await statuses(P.outsider, app, c.orgB.id)).toEqual({ places: 404, choose: 404, start: 404, preview: 404 })
    expect(await statuses(P.owner, await appWith({ rules: { 'specs.knowledge_connected_sources': { enabled: false } } }))).toEqual({ places: 403, choose: 403, start: 403, preview: 200 })
    expect(await statuses(P.owner, await appWith({ rules: { 'specs.knowledge_connections': { enabled: false } } }))).toMatchObject({ places: 403, choose: 403, preview: 200 })
    const added = await count(id, { space: space.key, label: 'quiet' })
    const quiet = await appWith({ rules: { 'specs.knowledge_sync': { enabled: false } } })
    expect((await start(added.sourceId, {}, P.owner, quiet)).body.error).toMatchObject({ code: 'feature_disabled' })
    expect((await choose(id, { space: space.key, label: 'z' }, { on: quiet })).status).toBe(403)
    expect((await start(added.sourceId, {}, P.admin)).status).toBe(200)
  })

  test('off for everybody who did not turn it on', async () => {
    const plain = w.app({ deps: { flags: new FlagService({ env: 'test', source: staticFlagSource(new Map()), logger: capture.logger }), knowledgeConnections: deps } })
    expect((await choose(id, { space: space.key }, { on: plain })).body.error).toMatchObject({ code: 'feature_disabled' })
  })

  test('SRC-8: a source of the organisation starts for the projects that are named, and not at all for one that is not there', async () => {
    const counted = async (projectId: string | null) => {
      const { sourceId } = KnowledgeSourcePreviewResult.parse((await choose(id, { space: space.key }, { projectId })).body).preview
      await drain(sourceId)
      return sourceId
    }
    const shared = async (sourceId: string) => {
      const [row] = (await w.t.admin`select s.state, s.shared, (select array_agg(g.project_id::text) from knowledge_source_projects g where g.source_id = s.id) as projects from knowledge_sources s where s.id = ${sourceId}`) as Array<{ state: string; shared: boolean; projects: string[] | null }>
      return [row!.state, row!.shared, row!.projects]
    }
    const readers = { rule: 'everyone', confirmed: true }
    const source = await counted(null)
    expect(refusalOf(await start(source, { readers, projects: [crypto.randomUUID()] })).slice(0, 3)).toEqual([400, 'validation_failed', 'body.projects.0'])
    expect(await shared(source)).toEqual(['preview', false, null])
    expect((await start(source, { readers, projects: [project] })).status).toBe(200)
    expect(await shared(source)).toEqual(['active', true, [project]])
    // one of a project is this project's
    const own = await counted(project)
    expect(refusalOf(await start(own, { readers, projects: [project] })).slice(0, 3)).toEqual([400, 'validation_failed', 'body.projects'])
  })

  test('a project of another organisation, one that is not there, and one that is archived while it is counted', async () => {
    const theirs = await w.t.db.withOrg(c.orgB.id, (tx) => createProject(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: P.outsider.userId, source: 'person' }, { name: 'Theirs', key: `T${++n}`, description: 'x', visibility: 'private' }), { userId: P.outsider.userId })
    for (const projectId of [theirs.id, crypto.randomUUID()]) expect(refusalOf(await choose(id, { space: space.key }, { projectId }))).toEqual([404, 'not_found', undefined, undefined])
    expect(server.requests).toBe(0)
    expect((await choose(id, { space: space.key }, { projectId: 'no-id' })).status).toBe(400)
  })

  test('60 counts an hour for the organisation; a refused one counts too and calls nothing', async () => {
    w.clock.now += HOUR - (w.clock.now % HOUR)
    for (let i = 0; i < PREVIEWS_PER_ORG_HOUR; i++) {
      if (i % 25 === 0) limits = Object.assign(new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }), {})
      if (i % 25 === 0) for (let k = 0; k < i; k++) await limits.hit(`specs.knowledge_connections.previews:${A}`, PREVIEWS_PER_ORG_HOUR, 3600)
      expect((await choose(id, { space: 'NOSUCHSPACE' })).status).toBe(400)
    }
    server.forget()
    const refused = await choose(id, { space: space.key }, { who: P.admin })
    expect([refused.status, Number(refused.headers.get('retry-after')) > 0]).toEqual([429, true])
    expect(server.requests).toBe(0)
  })
})

describe('removing one source of a connection', () => {
  const kind = 'confluence_datacenter'
  let id: string
  let sourceId: string
  const remove = (query = '', who: Person = P.owner, source = sourceId) => app.call(who, 'DELETE', `${sourcePath(source)}${query}`)
  const jobs = async (source: string) => ((await w.t.admin`select count(*)::int as n from jobs where kind = ${SOURCE_REMOVE_JOB} and payload->>'sourceId' = ${source} and status = 'queued'`) as Array<{ n: number }>)[0]!.n
  beforeEach(async () => {
    id = await connect(kind)
    const space = newSpace(kind)
    space.fill({ pages: 4 })
    sourceId = (await count(id, { space: space.key })).sourceId
  })
  const running = async () => {
    await start(sourceId)
    await drain(sourceId)
    expect(await files(sourceId)).toHaveLength(4)
  }

  test('one that was only counted goes without a trace, also while it counts', async () => {
    expect((await remove('', P.editor)).status).toBe(403)
    expect((await remove()).status).toBe(204)
    expect(await sourceRow(sourceId)).toBeUndefined()
    const counting = KnowledgeSourcePreviewResult.parse((await choose(id, { space: `S${n}` })).body).preview.sourceId
    const job = (await nextJob(counting))!
    expect((await remove('', P.owner, counting)).status).toBe(204)
    await runJob(job)
    expect(await sourceRow(counting)).toBeUndefined()
  })

  test('with its copies: gone at once from the connection, and the job deletes the files; the connection stays', async () => {
    await running()
    // an Editor may add and delete files, not take a source away
    expect((await remove('?copies=delete', P.editor)).status).toBe(403)
    expect((await remove('?copies=delete', P.outsider)).status).toBe(404)
    expect((await remove('?copies=delete')).status).toBe(204)
    expect(await sourceRow(sourceId)).toMatchObject({ state: 'removing', connection: null, next: null })
    expect((await remove('?copies=delete')).status).toBe(204)
    expect(await jobs(sourceId)).toBe(1)
    await createSourceRemovalHandler()({ sourceId, step: 1 }, { orgId: A, db: w.t.db, log: capture.logger, now: () => new Date(w.clock.now) })
    expect(await files(sourceId)).toEqual([])
    expect(await sourceRow(sourceId)).toBeUndefined()
    expect((await app.call(P.owner, 'GET', `/api/v1/orgs/${A}/knowledge-connections/${id}`)).body.connection).toMatchObject({ state: 'ok', sourceCount: 0 })
    expect((await audits('source_removed')).at(-1)).toMatchObject({ details: { project_id: project, kind, files: 4 } })
  })

  test('without them: the files stay with their address, and later the source can go too', async () => {
    await running()
    expect((await remove('?copies=keep')).status).toBe(204)
    expect(await sourceRow(sourceId)).toMatchObject({ state: 'disconnected', connection: null })
    expect(await files(sourceId)).toHaveLength(4)
    expect((await remove('?copies=delete')).status).toBe(204)
    expect(await sourceRow(sourceId)).toMatchObject({ state: 'removing' })
  })

  test("a script's source goes as ever, and has no copies to take with it", async () => {
    const made = await app.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-sources`, { name: `Script ${++n}` })
    const script = made.body.source.id as string
    expect((await remove('?copies=delete', P.editor, script)).status).toBe(400)
    expect((await remove('?copies=maybe', P.editor, script)).status).toBe(400)
    expect((await remove('', P.editor, script)).status).toBe(204)
  })
})

test('a source starts while the bytes of a file are stored: both ask for room, and none ends as a deadlock', async () => {
  // as `startSource` does: the knowledge lock first, then the room, which locks the organisation's plan
  let note: Promise<Answer> | undefined
  const room = await w.t.db.withOrg(A, async (tx) => {
    await lockKnowledge(tx)
    note = app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge/notes`, { name: 'Stored meanwhile', markdown: 'The night plan.' })
    note.catch(() => {})
    await noteWaits()
    return w.deps.usage.quotas.check(tx, 'storage.bytes.max', { adding: 1 })
  })
  expect(room.allowed).toBe(true)
  expect((await note!).status).toBe(201)

  /** Until the note, whose bytes are stored, waits for a lock. */
  async function noteWaits(): Promise<void> {
    for (let i = 0; i < 400; i++) {
      const [row] = (await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
      if (row.n > 0) return
      await Bun.sleep(25)
    }
    throw new Error('the note did not wait for a lock')
  }
})

test('5,000 spaces come in parts, each once, without the personal ones', async () => {
  for (const kind of KINDS) {
    const wiki = wikis[kind]
    const id = await connect(kind)
    const before = (await findAll(id, { kind: 'space' })).places.length
    for (let i = 0; i < 5000; i++) wiki.space(`B${i}X`, `Big ${i}`)
    for (let i = 0; i < 300; i++) wiki.space(`~big${i}`, `Person ${i}`, { type: 'personal' })
    server.forget()
    const { places, answers } = await findAll(id, { kind: 'space' })
    expect(places).toHaveLength(before + 5000)
    expect(new Set(places.map((p) => p.id)).size).toBe(places.length)
    expect(places.some((p) => p.id.startsWith('~'))).toBe(false)
    expect(answers).toBeLessThanOrEqual(6)
    expect(server.requests).toBeLessThanOrEqual(30)
  }
})

test('no name, title, key, address or token is in a log line, a job or an audit row', async () => {
  const [jobs, audit] = await Promise.all([w.t.admin`select payload::text as t from jobs where org_id = ${A}`, w.t.admin`select coalesce(details::text, '') as t from audit_events where org_id = ${A} and action like 'specs.knowledge.%'`])
  const text = [...capture.lines, ...(jobs as Array<{ t: string }>).map((r) => r.t), ...(audit as Array<{ t: string }>).map((r) => r.t)].join('\n')
  expect(text.length).toBeGreaterThan(10_000)
  for (const hidden of [...Object.values(tokens), 'fabrikam', 'Travel rates', 'Handbook', 'NOSUCHSPACE', 'approved', 'Règles', 'Space 1', 'onerror']) expect([hidden, text.includes(hidden)]).toEqual([hidden, false])
})
