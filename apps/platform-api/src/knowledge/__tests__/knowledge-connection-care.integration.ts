/**
 * SRC-9 (#912): a connection outlives the person who made it, against PostgreSQL and the made-up Microsoft and Atlassian
 * (`test/fakes/`), with a clock that the tests turn:
 *
 * - each warning before a credential ends comes once, to who looks after the connection and to the Owners, and to nobody else;
 *   a refused credential is said once too, after a check found the same;
 * - each connection is checked once a day, and within the hour after it was refused;
 * - who looks after it: who made it, who says so, and nobody once that person has left; the Owners hear of it, and the copying
 *   goes on as if nothing had happened;
 * - a credential that belongs to a person's own account; one for another tenant, which is refused in place of the old one; one
 *   that is taken, after which only what changed is copied;
 * - seven days after the access ended the files close that are read by whom the source names, and a good check opens them.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { KNOWLEDGE_CONNECTION_RIGHTS, KnowledgeConnection, KnowledgeConnectionResult, type KnowledgeHit } from '@nexgile/platform-client'
import { madeUpCertificate } from '../../../test/fakes/certificate.ts'
import { createFakeConfluence, type FakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import { createFakeGraph, type FakeGraph, type FakeSite } from '../../../test/fakes/fake-graph.ts'
import { createFakeJira, type FakeJira } from '../../../test/fakes/fake-jira.ts'
import { createFakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { addMember, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { registerHandoverJobs, startHandover } from '../../handover/index.ts'
import { HANDOVER_LEFT_JOB } from '../../handover/service.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { careForConnections, registerConnectionCareJobs } from '../connections/care.ts'
import { FAKE_DOCUMENT_HOSTS } from '../connections/development.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { connectorsFor } from '../connectors/registry.ts'
import { SharePointConnector } from '../connectors/sharepoint.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { CONNECTION_CHECK_JOB, INGEST_JOB, READERS_JOB, SYNC_INGEST_JOB } from '../queue.ts'
import type { ReadersDeps } from '../readers/asking.ts'
import { createReadingHandler, startDueReadings } from '../readers/daily.ts'
import { A, B, clearSources, connected, depsWith, files, log, now, openSyncWorld, P, project, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
const HOUR = 3_600_000
const APP = '7c1d5f0e-0000-4000-a000-0000000000bb'
const { certificate, privateKey } = madeUpCertificate()
const net = createFakeNetwork()
const registry = new JobRegistry()
let stopHandover = () => {}
let server: SourceServer
let graph: FakeGraph
let wiki: FakeConfluence
let jira: FakeJira
let site: FakeSite
let deps: ConnectionDeps
let app: WorldApp
let n = 0

beforeAll(async () => {
  await openSyncWorld('care')
  const fake = (of: () => FakeGraph | FakeConfluence | FakeJira) => ({ answersFor: (h: string) => of().answersFor(h), handle: (r: never) => of().handle(r), failure: (s: number, r: never) => of().failure(s, r) })
  server = await serveSources([fake(() => graph), fake(() => wiki), fake(() => jira)] as never, { now: () => w.clock.now })
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  deps = { ...w.deps.knowledgeConnections, logger: log.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch } }
  stopHandover = startHandover(w.deps, log.logger)
  registerHandoverJobs(registry, () => w.deps)
  registerConnectionCareJobs(registry, { connections: deps, notifier: w.deps.notifier })
}, 120_000)
afterAll(async () => {
  stopHandover()
  await server?.stop()
  await w?.close()
})
beforeEach(async () => {
  // the real time again: the database has no other
  w.clock.now = Date.now()
  await clearSources()
  await w.t.admin`delete from knowledge_connections where org_id in (${A}, ${B})`
  await w.t.admin`delete from handover_things where org_id = ${A}`
  await w.t.admin`delete from notifications where org_id in (${A}, ${B})`
  await w.t.admin`delete from jobs where kind in (${READERS_JOB}, ${CONNECTION_CHECK_JOB}, ${HANDOVER_LEFT_JOB})`
  server.clearFaults()
  server.forget()
  graph = createFakeGraph({ now: () => w.clock.now })
  graph.app({ clientId: APP, secret: 'made-up-secret', certificate, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All'], sharePointPermissions: ['Sites.Selected'] })
  site = graph.site('/sites/handbook', 'Handbook')
  site.grant(APP, 'fullcontrol')
  wiki = createFakeConfluence({ product: 'cloud', now: () => w.clock.now })
  jira = createFakeJira({ product: 'datacenter', address: 'https://jira.fabrikam.test/tracker', now: () => w.clock.now })
  app = w.app({ deps: { knowledgeConnections: deps } })
})

// ── helpers ──────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const base = (orgId = A) => `${org(orgId)}/knowledge-connections`
const iso = (at: number) => new Date(at).toISOString()

async function connect(who: Person, body: Record<string, unknown> = {}, orgId = A): Promise<KnowledgeConnection> {
  const made = await app.call(who, 'POST', base(orgId), { name: `Connection ${++n}`, kind: 'sharepoint', tenant: graph.tenantName, clientId: APP, credential: { secret: 'made-up-secret' }, places: [site.address], ...body })
  if (made.status !== 201) throw new Error(`the connection answered ${made.status} ${made.text}`)
  return KnowledgeConnection.parse(made.body.connection)
}
const get = async (id: string, on = app) => KnowledgeConnectionResult.parse((await on.call(P.owner, 'GET', `${base()}/${id}`)).body).connection
const care = (over: Partial<ConnectionDeps> = {}) => careForConnections({ connections: { ...deps, ...over }, notifier: w.deps.notifier }, w.t.db)

type Notice = { user_id: string; payload: { connectionId: string; kind: string; on: string; closesOn: string | null } }
const notices = async (type = 'knowledge.connection_ending') => (await w.t.admin`select user_id, payload from notifications where org_id = ${A} and type = ${type} order by created_at, id`) as Notice[]
const toldTo = (rows: readonly Notice[]) => Object.fromEntries((['owner', 'admin', 'editor', 'viewer'] as const).map((who) => [who, rows.filter((r) => r.user_id === P[who].userId).length]))

/** Runs the waiting jobs of a kind, as the worker does. */
async function work(kind: string): Promise<number> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status = 'queued'`
  const queue = createJobQueue(w.t.db)
  const jobs = await queue.claim('care-test', [kind], 100, 600)
  for (const job of jobs) {
    await registry.get(kind)!.handler(job.payload, { jobId: job.id, kind, orgId: job.orgId, attempt: 1, maxAttempts: 5, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now } as JobContext)
    await queue.complete(job.id, 'care-test')
  }
  return jobs.length
}

async function withFlag(on: boolean): Promise<WorldApp> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_connection_care', { enabled: on, percent: on ? 100 : 0 }]])), logger: log.logger })
  await flags.refresh()
  return w.app({ deps: { knowledgeConnections: deps, flags } })
}

// ── the files of a library ───────────────────────────────────────────────────

const syncDeps = () => depsWith([], { connectors: connectorsFor(deps) })
/** A library of the connection as a source whose files are read by whom Microsoft names. */
async function source(connectionId: string, name = 'Documents'): Promise<string> {
  const sharepoint = new SharePointConnector(deps)
  const at = { orgId: A, connectionId }
  const opts = { signal: AbortSignal.timeout(20_000) }
  const [inSite] = (await sharepoint.places(at, null, null, opts)).places
  const place = (await sharepoint.places(at, inSite!.id, null, opts)).places.find((p) => p.name === name)
  return connected({ kind: 'sharepoint', connectionId, settings: (await sharepoint.choose(at, place!.id, opts)).settings, readersRule: 'source' })
}
async function convert(): Promise<void> {
  const ingest = createIngestHandler(
    { objects: w.deps.objects, extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }), config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink },
    conversionPlaces(() => 1),
    { synced: true },
  )
  for (const job of (await w.t.admin`select id, payload from jobs where kind in (${INGEST_JOB}, ${SYNC_INGEST_JOB}) and status = 'queued' order by created_at, id`) as Array<{ id: string; payload: { fileId: string; version: number } }>) {
    await ingest(job.payload, { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now })
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
}
/** As if everything had happened so many hours earlier: the clock of the database cannot be turned. */
async function hoursLater(hours: number): Promise<void> {
  await w.t.admin`update knowledge_files set access_checked_at = access_checked_at - make_interval(hours => ${hours}) where org_id = ${A}`
  await w.t.admin`update knowledge_principals set members_read_at = members_read_at - make_interval(hours => ${hours}), read_at = read_at - make_interval(hours => ${hours}) where org_id = ${A}`
  await w.t.admin`update knowledge_sources set readers_next_at = readers_next_at - make_interval(hours => ${hours}) where org_id = ${A}`
  await w.t.admin`update knowledge_connections set access_ended_at = access_ended_at - make_interval(hours => ${hours}), credential_expires_at = credential_expires_at - make_interval(hours => ${hours}), last_checked_at = last_checked_at - make_interval(hours => ${hours}) where org_id = ${A}`
}
/** The daily reading, once for each source that is due. */
async function reads(): Promise<string[]> {
  const readers: ReadersDeps = { db: w.t.db, connectors: connectorsFor(deps), enabled: () => true, now: () => w.clock.now, logger: log.logger }
  const ctx = { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal }
  await startDueReadings(readers, ctx)
  const out: string[] = []
  for (const job of (await w.t.admin`select id, payload from jobs where kind = ${READERS_JOB} and status = 'queued'`) as Array<{ id: string; payload: Record<string, unknown> }>) {
    out.push(await createReadingHandler(readers)(job.payload, ctx))
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return out
}
/** What a person's search finds, with the day since when nobody could check it. */
async function finds(person: Person, on = app): Promise<Array<[string, string | null]>> {
  const res = await on.call(person, 'GET', `${org()}/spec-projects/${project}/knowledge/search?q=kingfisher&limit=20`)
  expect(res.status).toBe(200)
  return (res.body.hits as KnowledgeHit[]).map((h): [string, string | null] => [h.name, h.notCheckedSince ?? null]).sort((a, b) => (a[0] < b[0] ? -1 : 1))
}
const states = async (sourceId: string) => ((await w.t.admin`select name, access_state as state, access_reason as reason from knowledge_files where source_id = ${sourceId} and status <> 'deleted' order by name`) as Array<{ name: string; state: string; reason: string | null }>).map((f) => [f.name, f.state, f.reason])

/** A library with a file that the Viewer reads and one that both read, copied and converted. */
async function library(): Promise<{ connection: KnowledgeConnection; sourceId: string; ids: Record<string, string> }> {
  const documents = site.library('Documents')
  const [ed, vi] = [graph.person('Ed', P.editor.email), graph.person('Vi', P.viewer.email)]
  for (const name of ['Pay.md', 'Rules.md']) documents.addFile(name, `# ${name}\n\nThe kingfisher of ${name}.`)
  documents.permissions('Pay.md', [{ person: vi }])
  documents.permissions('Rules.md', [{ person: vi }, { person: ed }])
  const connection = await connect(P.admin, { credential: { certificate, privateKey } })
  const sourceId = await source(connection.id)
  expect((await sync(sourceId, { deps: syncDeps() })).run).toMatchObject({ state: 'done', failed: 0, added: 2 })
  await convert()
  server.forget()
  return { connection, sourceId, ids: Object.fromEntries((await files(sourceId)).map((f) => [f.name, f.id])) }
}

// ── the warnings ─────────────────────────────────────────────────────────────

describe('before the access ends', () => {
  test('30, 14, 7 and 1 day before and on the day, each once, to who looks after the connection and to the Owners', async () => {
    const end = w.clock.now + 40 * DAY
    const mine = await connect(P.admin, { credentialExpiresAt: iso(end) })
    // days of the calendar (UTC), so that the hour this test runs at says nothing
    const daysLeft = () => Math.floor(end / DAY) - Math.floor(w.clock.now / DAY)
    const days: Array<[number, number]> = []
    for (let hour = 0; hour < 52 * 24; hour += 6) {
      const { told } = await care()
      if (told > 0) days.push([daysLeft(), told])
      w.clock.now += 6 * HOUR
    }
    expect(days.map(([, told]) => told)).toEqual([2, 2, 2, 2, 2])
    expect(days.map(([left]) => left)).toEqual([30, 14, 7, 1, 0])
    const all = await notices()
    expect(toldTo(all)).toEqual({ owner: 5, admin: 5, editor: 0, viewer: 0 })
    expect([...new Set(all.map((r) => JSON.stringify(r.payload)))].map((p) => JSON.parse(p))).toContainEqual({ connectionId: mine.id, name: mine.name, system: 'sharepoint', kind: 'ends', on: iso(end), closesOn: null })
    // and by email, unless they turned that off
    const emails = (await w.t.admin`select user_id, data->>'on' as "on" from email_outbox where org_id = ${A} and template = 'knowledge.connection_ending' order by created_at`) as Array<{ user_id: string }>
    expect([P.owner, P.admin].map((who) => emails.filter((e) => e.user_id === who.userId).length)).toEqual([5, 5])
  })

  test('twenty runs at the same moment tell once', async () => {
    await connect(P.admin, { credentialExpiresAt: iso(w.clock.now + 5 * DAY) })
    await Promise.all(Array.from({ length: 20 }, () => care()))
    expect(toldTo(await notices())).toEqual({ owner: 1, admin: 1, editor: 0, viewer: 0 })
  })

  test('an Owner who looks after it is told once, a new credential starts anew, and one far away or without a known end is quiet', async () => {
    const mine = await connect(P.owner, { credentialExpiresAt: iso(w.clock.now + 6 * DAY) })
    await connect(P.admin, { credentialExpiresAt: iso(w.clock.now + 200 * DAY) })
    await connect(P.admin)
    expect((await care()).told).toBe(1)
    expect(toldTo(await notices())).toMatchObject({ owner: 1, admin: 0 })
    expect((await app.call(P.admin, 'PUT', `${base()}/${mine.id}/credential`, { credential: { secret: 'made-up-secret' }, credentialExpiresAt: iso(w.clock.now + 7 * DAY) })).status).toBe(200)
    expect((await care()).told).toBe(1)
    expect((await care()).told).toBe(0)
  })

  test('one that is paused, one of an organisation that was suspended, and everything while a switch is off: nobody is told and nothing is checked', async () => {
    const mine = await connect(P.admin, { credentialExpiresAt: iso(w.clock.now + 3 * DAY) })
    w.clock.now += 21 * HOUR
    const nothing = { checks: 0, told: 0 }
    expect(await care({ enabled: () => false })).toEqual(nothing)
    await withFlag(false)
    expect(await care()).toEqual(nothing)
    await withFlag(true)
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'a test', suspended_by = 'a test' where id = ${A}`
    expect(await care()).toEqual(nothing)
    await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${A}`
    expect((await app.call(P.admin, 'POST', `${base()}/${mine.id}/pause`)).status).toBe(200)
    expect(await care()).toEqual(nothing)
    expect((await app.call(P.admin, 'POST', `${base()}/${mine.id}/resume`)).status).toBe(200)
    expect((await care()).told).toBe(2)
  })

  test('a system that only an agent asks, while no agent may: it is not called and nobody has to make a credential; the others go on', async () => {
    const mine = await connect(P.admin, { credentialExpiresAt: iso(w.clock.now + 3 * DAY) })
    const asked = await connect(P.admin, { credentialExpiresAt: iso(w.clock.now + 3 * DAY) })
    await w.t.admin`update knowledge_connections set kind = 'mcp' where id = ${asked.id}`
    w.clock.now += 21 * HOUR
    const systems = (orgId: string) => orgId !== A
    expect(await care({ systems })).toEqual({ checks: 1, told: 2 })
    expect((await notices()).map((n) => n.payload.connectionId)).toEqual([mine.id, mine.id])
    // agents may ask it again: it is said with the days that are left
    expect((await care({ systems: () => true })).told).toBe(2)
    expect((await notices()).slice(2).map((n) => n.payload.connectionId)).toEqual([asked.id, asked.id])
  })

  test('another organisation is told of its own only', async () => {
    await connect(P.outsider, { credentialExpiresAt: iso(w.clock.now + 3 * DAY) }, B)
    expect((await care()).told).toBe(1)
    expect(await notices()).toEqual([])
    expect(((await w.t.admin`select user_id from notifications where org_id = ${B} and type = 'knowledge.connection_ending'`) as Array<{ user_id: string }>).map((r) => r.user_id)).toEqual([P.outsider.userId])
  })

  test('a credential that is refused before its time: a check looks within the hour, then it is said, once', async () => {
    const mine = await connect(P.admin, { credentialExpiresAt: iso(w.clock.now + 200 * DAY) })
    graph.app({ clientId: APP, secret: 'another-secret', permissions: ['Sites.Selected'] })
    // a run of the sync is refused first
    await w.t.admin`update knowledge_connections set state = 'failing', last_error_code = 'credential_refused', access_ended_at = now() where id = ${mine.id}`
    w.clock.now = Date.now() + 1000
    expect(await care()).toEqual({ checks: 1, told: 0 })
    expect(await work(CONNECTION_CHECK_JOB)).toBe(1)
    const found = await get(mine.id)
    expect(found).toMatchObject({ state: 'failing', lastErrorCode: 'credential_refused' })
    expect(found.accessEndedAt).toBeDefined()
    expect(await care()).toEqual({ checks: 0, told: 2 })
    for (let i = 0; i < 10; i++) {
      w.clock.now += DAY
      expect((await care()).told).toBe(0)
    }
    expect((await notices()).map((r) => r.payload.kind)).toEqual(['ended', 'ended'])
  })
})

describe('the daily check', () => {
  test('each connection once a day; one that did not answer within the hour; the answer is on its page', async () => {
    const mine = await connect(P.admin)
    expect((await care()).checks).toBe(0)
    w.clock.now += 21 * HOUR
    expect((await care()).checks).toBe(1)
    // the hour's other runs find it queued
    await care()
    expect(await work(CONNECTION_CHECK_JOB)).toBe(1)
    expect((await get(mine.id)).lastCheckedAt).toBe(iso(w.clock.now))
    expect((await care()).checks).toBe(0)

    server.fail({ host: 'login.microsoftonline.com', times: 1 }, { kind: 'status', status: 503 })
    w.clock.now += 21 * HOUR
    await care()
    await work(CONNECTION_CHECK_JOB)
    expect((await get(mine.id)).lastErrorCode).toBe('unreachable')
    // that is no end of the access
    expect((await get(mine.id)).accessEndedAt).toBeUndefined()
    w.clock.now += HOUR
    expect((await care()).checks).toBe(1)
    await work(CONNECTION_CHECK_JOB)
    expect(await get(mine.id)).toMatchObject({ state: 'ok', lastErrorCode: null })
    expect(await notices()).toEqual([])
  })

  test('its connection was removed, paused or its switch turned off meanwhile: nothing is called', async () => {
    const [gone, paused, off] = [await connect(P.admin), await connect(P.admin), await connect(P.admin)]
    w.clock.now += 21 * HOUR
    expect((await care()).checks).toBe(3)
    expect((await app.call(P.admin, 'DELETE', `${base()}/${gone.id}?copies=keep`)).status).toBe(204)
    expect((await app.call(P.admin, 'POST', `${base()}/${paused.id}/pause`)).status).toBe(200)
    await withFlag(false)
    server.forget()
    expect(await work(CONNECTION_CHECK_JOB)).toBe(3)
    expect(server.requests).toBe(0)
    await withFlag(true)
    expect(off.lastCheckedAt).toBe((await get(off.id)).lastCheckedAt)
  })
})

// ── who looks after it ───────────────────────────────────────────────────────

describe('who looks after it', () => {
  const lookAfter = (who: Person | null, id: string, orgId = A, on = app) => on.call(who, 'POST', `${base(orgId)}/${id}/look-after`)

  test('who made it, until an Owner or Admin says that they do; written down once', async () => {
    const mine = await connect(P.admin)
    expect(mine.responsible?.userId).toBe(P.admin.userId)
    expect((await lookAfter(P.owner, mine.id)).body.connection.responsible.userId).toBe(P.owner.userId)
    // twice, and at the same moment
    expect((await Promise.all([lookAfter(P.owner, mine.id), lookAfter(P.owner, mine.id)])).map((r) => r.status)).toEqual([200, 200])
    const audits = (await w.t.admin`select actor_id, details from audit_events where org_id = ${A} and action = 'specs.knowledge.connection_responsible_set' and target_id = ${mine.id}`) as Array<{ actor_id: string; details: unknown }>
    expect(audits).toEqual([{ actor_id: P.owner.userId, details: { kind: 'sharepoint', from_user_id: P.admin.userId } }])
    // the warnings follow
    await w.t.admin`update knowledge_connections set credential_expires_at = ${iso(w.clock.now + 5 * DAY)} where id = ${mine.id}`
    await care()
    expect(toldTo(await notices())).toMatchObject({ owner: 1, admin: 0 })
  })

  test('an Editor and a Viewer may not, another organisation finds nothing, nobody signed in, and while it is switched off', async () => {
    const mine = await connect(P.admin)
    expect([(await lookAfter(P.editor, mine.id)).status, (await lookAfter(P.viewer, mine.id)).status, (await lookAfter(P.outsider, mine.id)).status, (await lookAfter(P.outsider, mine.id, B)).status, (await lookAfter(null, mine.id)).status, (await lookAfter(P.owner, crypto.randomUUID())).status, (await lookAfter(P.owner, 'no-id')).status]).toEqual([403, 403, 404, 404, 401, 404, 400])
    const off = await withFlag(false)
    const refused = await lookAfter(P.owner, mine.id, A, off)
    expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
    await withFlag(true)
    expect((await get(mine.id)).responsible?.userId).toBe(P.admin.userId)
  })

  test('that person leaves: the Owners are told, nobody looks after it until one does, and the copying goes on as before', async () => {
    const kim = await w.signIn(`care-kim-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, kim, 'admin')
    const documents = site.library('Documents')
    for (const name of ['One.md', 'Two.md']) documents.addFile(name, `# ${name}`)
    const mine = await connect(kim)
    const sourceId = await source(mine.id)
    await sync(sourceId, { deps: syncDeps() })
    const before = (await w.t.admin`select state, next_sync_at, change_marker, sync_every_minutes, created_by from knowledge_sources where id = ${sourceId}`) as unknown[]

    expect((await app.call(P.owner, 'DELETE', `${org()}/members/${kim.userId}`)).status).toBeLessThan(300)
    expect(await work(HANDOVER_LEFT_JOB)).toBeGreaterThan(0)
    const left = await notices('handover.left')
    expect(left.map((r) => r.user_id)).toContain(P.owner.userId)
    expect((await get(mine.id)).responsible).toBeNull()

    expect((await w.t.admin`select state, next_sync_at, change_marker, sync_every_minutes, created_by from knowledge_sources where id = ${sourceId}`) as unknown[]).toEqual(before)
    documents.addFile('Three.md', '# Three.md')
    expect((await sync(sourceId, { deps: syncDeps() })).run).toMatchObject({ state: 'done', added: 1, changed: 0, withdrawn: 0, failed: 0 })
    expect(await get(mine.id)).toMatchObject({ state: 'ok', lastErrorCode: null })

    // the Owners are told of an end that nobody else would hear of
    await w.t.admin`update knowledge_connections set credential_expires_at = ${iso(w.clock.now + 5 * DAY)} where id = ${mine.id}`
    await care()
    expect((await notices()).map((r) => r.user_id)).toEqual([P.owner.userId])
    expect((await lookAfter(P.admin, mine.id)).body.connection.responsible.userId).toBe(P.admin.userId)
    await care()
    expect(toldTo(await notices())).toMatchObject({ owner: 1, admin: 1 })
  })
})

// ── the credential ───────────────────────────────────────────────────────────

describe('the credential', () => {
  test("a person's own account says so, an account for programs and an app do not", async () => {
    const reader = wiki.person('Reader', 'reader@fabrikam.test')
    wiki.token('own-token', { account: reader, scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] })
    wiki.token('scoped-token', { account: reader, scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] })
    wiki.space('SHOP', 'Shop').addPage({ title: 'Orders', body: '<p>x</p>' })
    const cloud = { kind: 'confluence_cloud', tenant: undefined, clientId: undefined, address: 'https://fabrikam.atlassian.net', places: ['SHOP'], acceptExcessRights: true }
    expect((await connect(P.admin)).ownAccount).toBe(false)
    const mine = await connect(P.admin, { ...cloud, credential: { token: 'own-token', email: 'reader@fabrikam.test' } })
    expect(mine.ownAccount).toBe(true)
    const service = await connect(P.admin, { ...cloud, credential: { token: 'scoped-token' } })
    expect(service.ownAccount).toBe(false)
    // the other one instead: what was said of the old one is gone
    const after = await app.call(P.admin, 'PUT', `${base()}/${mine.id}/credential`, { credential: { token: 'scoped-token' }, acceptExcessRights: true })
    expect([after.status, after.body.connection?.ownAccount]).toEqual([200, false])
  })

  test("Jira Data Center: a member's address says that the account is that person's; an address nobody here has says nothing", async () => {
    const body = { kind: 'jira_datacenter', tenant: undefined, clientId: undefined, address: 'https://jira.fabrikam.test/tracker', places: ['PAY'], acceptExcessRights: true }
    jira.project('PAY', 'Payments')
    jira.token('a-members-token', { account: jira.person('Ada', P.admin.email.toUpperCase()) })
    jira.token('a-robots-token', { account: jira.person('Robot', 'robot@fabrikam.test') })
    const mine = await connect(P.admin, { ...body, credential: { token: 'a-members-token' } })
    expect(mine.ownAccount).toBe(true)
    // asked for another organisation, the same address is nobody's
    expect((await connect(P.outsider, { ...body, credential: { token: 'a-members-token' } }, B)).ownAccount).toBeUndefined()
    const after = await app.call(P.admin, 'PUT', `${base()}/${mine.id}/credential`, { credential: { token: 'a-robots-token' }, acceptExcessRights: true })
    expect([after.status, after.body.connection?.ownAccount]).toEqual([200, undefined])
    // the address is kept nowhere
    expect(JSON.stringify(await w.t.admin`select config from knowledge_connections`).toLowerCase()).not.toContain(P.admin.email.toLowerCase())
  })

  test('for another tenant it is refused in place of the old one, which stays', async () => {
    const mine = await connect(P.admin, { credentialExpiresAt: iso(w.clock.now + 50 * DAY) })
    // an app that only the other tenant has: Microsoft does not know it in this one
    const put = (body: Record<string, unknown>) => app.call(P.admin, 'PUT', `${base()}/${mine.id}/credential`, body)
    const other = await put({ credential: { secret: 'their-secret' }, clientId: crypto.randomUUID() })
    expect([other.status, other.body.error.details[0].reason]).toEqual([400, 'app_unknown'])
    expect(other.body.error.details[0].path).toBe('clientId')
    // the tenant itself is nothing a new credential can change
    expect((await put({ credential: { secret: 'made-up-secret' }, tenant: 'contoso.onmicrosoft.test' })).status).toBe(400)
    expect(await get(mine.id)).toEqual(mine)
    expect((await app.call(P.admin, 'POST', `${base()}/${mine.id}/check`)).body.connection.state).toBe('ok')

    // the token of another site of Atlassian
    wiki.token('our-own-token', { account: wiki.person('Reader', 'reader@fabrikam.test'), scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] })
    wiki.space('SHOP', 'Shop').addPage({ title: 'Orders', body: '<p>x</p>' })
    const cloud = await connect(P.admin, { kind: 'confluence_cloud', tenant: undefined, clientId: undefined, address: 'https://fabrikam.atlassian.net', places: ['SHOP'], credential: { token: 'our-own-token' } })
    const theirs = await app.call(P.admin, 'PUT', `${base()}/${cloud.id}/credential`, { credential: { token: 'their-own-token' } })
    expect([theirs.status, theirs.body.error.details[0].reason]).toEqual([400, 'credential_refused'])
    expect(await get(cloud.id)).toEqual(cloud)
  })

  test('after a new one the next run copies only what changed', async () => {
    const documents = site.library('Documents')
    for (let i = 0; i < 6; i++) documents.addFile(`Rule ${i}.md`, `# Rule ${i}`)
    const mine = await connect(P.admin)
    const sourceId = await source(mine.id)
    expect((await sync(sourceId, { deps: syncDeps() })).run).toMatchObject({ added: 6 })
    const marker = async () => ((await w.t.admin`select change_marker from knowledge_sources where id = ${sourceId}`) as Array<{ change_marker: Uint8Array | null }>)[0]!.change_marker
    const kept = await marker()
    expect(kept).not.toBeNull()

    // another app with a secret of its own
    const next = crypto.randomUUID()
    graph.app({ clientId: next, secret: 'the-next-secret', permissions: ['Sites.Selected'] })
    site.grant(next, 'read')
    expect((await app.call(P.owner, 'PUT', `${base()}/${mine.id}/credential`, { credential: { secret: 'the-next-secret' }, clientId: next })).status).toBe(200)
    expect(await marker()).toEqual(kept)
    documents.change('Rule 3.md', '# Rule 3, in other words')
    // of the six files one is listed, and its bytes are the only ones that are read
    const { run } = await sync(sourceId, { deps: syncDeps() })
    expect(run).toMatchObject({ kind: 'changes', state: 'done', listed: 1, added: 0, changed: 1, failed: 0, withdrawn: 0, bytes: '# Rule 3, in other words'.length })
  })
})

// ── the seven days ───────────────────────────────────────────────────────────

describe('after the access ended', () => {
  const refuse = () => graph.app({ clientId: APP, secret: 'nobody-knows', permissions: ['Sites.Selected'] })
  const letIn = () => graph.app({ clientId: APP, certificate, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All'], sharePointPermissions: ['Sites.Selected'] })

  test('for seven days the readers of before read on, with "not checked since"; then the files close; a good check opens them', async () => {
    const { connection, sourceId, ids } = await library()
    expect(await finds(P.viewer)).toEqual([['Pay.md', null], ['Rules.md', null]])
    refuse()
    await hoursLater(2)
    // the first answer after the hour finds that nobody is let in any more
    const seen = await finds(P.viewer)
    expect(seen.map(([name]) => name)).toEqual(['Pay.md', 'Rules.md'])
    const since = (await get(connection.id)).accessEndedAt!
    expect(seen.map(([, at]) => at)).toEqual([since, since])
    expect(await finds(P.editor)).toEqual([['Rules.md', since]])
    // from now on nothing is asked for it
    server.forget()
    await finds(P.viewer)
    expect(server.requests).toBe(0)
    expect((await get(connection.id)).filesCloseAt).toBe(iso(Date.parse(since) + 7 * DAY))

    // the file's page, the list and the row of the source say it too
    const page = await app.call(P.viewer, 'GET', `${org()}/knowledge/${ids['Pay.md']}`)
    expect([page.status, page.body.file.source.notCheckedSince]).toEqual([200, since])
    const list = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${project}/knowledge`)
    expect((list.body.items as Array<{ source: { notCheckedSince?: string } }>).map((f) => f.source.notCheckedSince)).toEqual([since, since])
    const sources = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${project}/knowledge-sources`)
    expect((sources.body.sources as Array<{ readers: { notCheckedSince?: string } }>).map((s) => s.readers.notCheckedSince)).toEqual([since])

    // six days and most of the seventh
    await hoursLater(7 * 24 - 1)
    await reads()
    expect((await finds(P.viewer)).map(([name]) => name)).toEqual(['Pay.md', 'Rules.md'])
    expect((await states(sourceId)).map(([, state]) => state)).toEqual(['mirrored', 'mirrored'])
    // the moment they are over the answers leave the files out, before any job closed them
    await hoursLater(2)
    expect(await finds(P.viewer)).toEqual([])
    expect((await app.call(P.viewer, 'GET', `${org()}/knowledge/${ids['Pay.md']}`)).status).toBe(503)
    await reads()
    expect(await states(sourceId)).toEqual([['Pay.md', 'unknown', 'access_ended'], ['Rules.md', 'unknown', 'access_ended']])
    expect((await app.call(P.viewer, 'GET', `${org()}/knowledge/${ids['Pay.md']}`)).status).toBe(404)

    // a good check, by hand here: the readings begin at once
    letIn()
    expect((await app.call(P.admin, 'POST', `${base()}/${connection.id}/check`)).body.connection).toMatchObject({ state: 'ok', lastErrorCode: null })
    expect((await get(connection.id)).accessEndedAt).toBeUndefined()
    expect(await reads()).toEqual(['done'])
    expect(await finds(P.viewer)).toEqual([['Pay.md', null], ['Rules.md', null]])
    expect(await finds(P.editor)).toEqual([['Rules.md', null]])
  })

  test('an end date that passed counts before anything is called', async () => {
    const { connection } = await library()
    await w.t.admin`update knowledge_connections set credential_expires_at = now() + interval '1 second' where id = ${connection.id}`
    await hoursLater(3)
    server.forget()
    const found = await finds(P.viewer)
    expect(found).toHaveLength(2)
    expect(found[0]![1]).not.toBeNull()
    expect(server.requests).toBe(0)
    expect(await get(connection.id)).toMatchObject({ state: 'expired' })
  })

  test('permissions that were older than a day when the access ended give nobody seven days more', async () => {
    const { connection, sourceId } = await library()
    await hoursLater(30)
    await w.t.admin`update knowledge_connections set access_ended_at = now(), state = 'failing', last_error_code = 'credential_refused' where id = ${connection.id}`
    refuse()
    expect(await finds(P.viewer)).toEqual([])
    await reads()
    expect((await states(sourceId)).map(([, state]) => state)).toEqual(['unknown', 'unknown'])
  })

  test('who had lost the file before the end does not get it back, and who is removed here loses it at once', async () => {
    const { ids } = await library()
    site.library('Documents').permissions('Rules.md', [{ person: graph.person('Vi', P.viewer.email) }])
    await hoursLater(2)
    expect(await finds(P.editor)).toEqual([])
    refuse()
    await hoursLater(2)
    expect(await finds(P.editor)).toEqual([])
    expect((await finds(P.viewer)).map(([name]) => name)).toEqual(['Pay.md', 'Rules.md'])
    expect((await app.call(P.editor, 'GET', `${org()}/knowledge/${ids['Rules.md']}`)).status).toBe(404)
  })

  test('a Microsoft that does not answer, and a site that was closed, are no end of the access: the files close after a day', async () => {
    const { connection, sourceId } = await library()
    server.fail({ host: 'login.microsoftonline.com', times: 1000 }, { kind: 'status', status: 503 })
    server.fail({ host: 'graph.microsoft.com', times: 1000 }, { kind: 'status', status: 503 })
    await hoursLater(2)
    expect(await finds(P.viewer)).toEqual([])
    expect((await get(connection.id)).accessEndedAt).toBeUndefined()
    await hoursLater(23)
    await reads()
    expect(await states(sourceId)).toEqual([['Pay.md', 'unknown', 'check_failed'], ['Rules.md', 'unknown', 'check_failed']])
  })

  test('while it is switched off the files close after a day, and nothing says "not checked since"', async () => {
    const { connection, sourceId } = await library()
    const off = await withFlag(false)
    refuse()
    await hoursLater(2)
    expect(await finds(P.viewer, off)).toEqual([])
    expect((await get(connection.id, off)).filesCloseAt).toBeUndefined()
    await hoursLater(23)
    await reads()
    expect((await states(sourceId)).map(([, state]) => state)).toEqual(['unknown', 'unknown'])
    await withFlag(true)
  })
})

test('no secret, token or address of a person is in a log line', () => {
  const lines = log.lines.join('\n')
  for (const word of ['made-up-secret', 'own-token', 'scoped-token', 'reader@fabrikam.test', 'BEGIN PRIVATE KEY', P.viewer.email]) expect(lines).not.toContain(word)
})
