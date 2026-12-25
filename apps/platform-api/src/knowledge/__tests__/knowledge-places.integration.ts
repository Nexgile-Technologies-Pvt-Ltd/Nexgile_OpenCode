/**
 * SRC-3.2 (#899) against PostgreSQL and the made-up Microsoft (`test/fakes/fake-graph.ts`), over HTTP: choosing a library
 * or a folder, the numbers before the first sync, and what a person does with them.
 *
 * - The list of places, page by page; a site the app may not read, and the same site after its administrator let it.
 * - 4,000 files are counted with every reason and nothing is copied before a person confirmed; then all of them are.
 * - Filters, and other filters for a source that is copied already; discarding; a day without an answer.
 * - The limits of a source and the storage of the organisation stop it before it starts.
 * - A place that is removed while it is counted, and between the count and the copy; a draft nobody published.
 * - Who may: Owners and Admins of the organisation, in its live projects. Switches, quotas, the audit log and the log lines.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { KnowledgePlace, KnowledgePlaceFound, KnowledgePlaces, KnowledgeSource, KnowledgeSourceChoice, KnowledgeSourceFilters, KnowledgeSourcePreview } from '@nexgile/platform-client'
import type { Person, WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource, type FlagRules } from '../../flags/flags.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import { DEFAULT_KNOWLEDGE_CONFIG, type KnowledgeConfig } from '../config.ts'
import { PREVIEWS_PER_ORG_HOUR } from '../connections/choose.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { createOriginals } from '../originals.ts'
import { SYNC_INGEST_JOB } from '../queue.ts'
import { startDueSyncs } from '../sync.ts'
import { APP, closeGraphWorld, connection, connections, connectionId, freshGraph, graph, graphDeps, library, listed, openGraphWorld, served, server, site } from './graph-world.ts'
import { A, B, clearSources, converted, drain, files, log, MANY, nextJob, now, P, project, runJob, start, w } from './sync-world.ts'

setDefaultTimeout(60_000)

const MB = 1024 * 1024
let app: WorldApp
let owner: Person
let admin: Person
const services: FlagService[] = []

/** The service with these switches; what may be chosen is switched on, as it will be for customers after SRC-6. */
async function serviceWith(rules: Record<string, FlagRules> = {}, knowledge: Partial<KnowledgeConfig> = {}): Promise<WorldApp> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(Object.entries({ 'specs.knowledge_connected_sources': { enabled: true, percent: 100 }, ...rules }))), logger: log.logger })
  await flags.start()
  services.push(flags)
  return w.app({ config: { knowledge: { ...w.deps.config.knowledge, ...knowledge } }, deps: { flags, knowledgeConnections: connections, logger: log.logger, rateLimitStore: new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 }) } })
}

beforeAll(async () => {
  await openGraphWorld('kplaces')
  app = await serviceWith()
  owner = P.owner
  admin = P.admin
}, 120_000)
afterAll(async () => {
  for (const s of services) s.stop()
  await closeGraphWorld()
})
beforeEach(async () => {
  // the limits of an hour begin again
  w.clock.now += 3_600_000
  await clearSources()
  await freshGraph()
  log.lines.length = 0
})
afterEach(() => server.clearFaults())

const base = (orgId = A) => `/api/v1/orgs/${orgId}`
const findUrl = (id = connectionId) => `${base()}/knowledge-connections/${id}/places`
const placesUrl = (query: Record<string, string> = {}, id = connectionId) => `${findUrl(id)}?${new URLSearchParams({ kind: 'place', ...query })}`
const sourceUrl = (sourceId: string, more = '') => `${base()}/knowledge-sources/${sourceId}${more}`
const o = (config: Partial<KnowledgeConfig> = {}) => ({ deps: graphDeps({ config: { ...DEFAULT_KNOWLEDGE_CONFIG, ...config } }), options: MANY })

async function list(within?: string): Promise<KnowledgePlace[]> {
  const all: KnowledgePlace[] = []
  let cursor: string | null = null
  do {
    const got = await app.call(admin, 'GET', placesUrl({ ...(within ? { in: within } : {}), ...(cursor ? { cursor } : {}) }))
    expect([got.status, got.text]).toEqual([200, got.text])
    const { places, nextCursor } = got.body as unknown as KnowledgePlaces
    all.push(...places)
    cursor = nextCursor
  } while (cursor)
  return all
}
/** The place a person comes to by these names, from the site on. */
async function placeAt(...names: string[]): Promise<KnowledgePlace> {
  let at: KnowledgePlace | undefined
  for (const name of names) {
    at = (await list(at?.id)).find((p) => p.name === name)
    if (!at) throw new Error(`there is no ${name} to choose`)
  }
  return at!
}
const pick = (path = '') => placeAt('Handbook', 'Documents', ...path.split('/').filter(Boolean))

type Reply = { status: number; text: string; body: unknown }
const post = (place: string, over: { filters?: KnowledgeSourceFilters; projectId?: string | null } = {}, who: Person | null = admin, to = app) =>
  to.call(who, 'POST', `${base()}/knowledge-connections/${connectionId}/sources`, { projectId: project, choice: { place }, ...over }, { 'idempotency-key': crypto.randomUUID() })
const previewOf = (r: Reply, status = 200): KnowledgeSourcePreview => {
  if (r.status !== status) throw new Error(`answered ${r.status} ${r.text}`)
  return (r.body as { preview: KnowledgeSourcePreview }).preview
}
const get = async (sourceId: string, to = app) => previewOf(await to.call(admin, 'GET', sourceUrl(sourceId, '/preview')))
const choiceOf = async (sourceId: string): Promise<KnowledgeSourceChoice> => {
  const r = await app.call(admin, 'GET', sourceUrl(sourceId, '/choice'))
  if (r.status !== 200) throw new Error(`answered ${r.status} ${r.text}`)
  return (r.body as unknown as { choice: KnowledgeSourceChoice }).choice
}
const recount = (sourceId: string, filters: KnowledgeSourceFilters, to = app) => to.call(admin, 'POST', sourceUrl(sourceId, '/preview'), { filters })
const discard = (sourceId: string, to = app) => to.call(admin, 'DELETE', sourceUrl(sourceId, '/preview'))
const confirm = (sourceId: string, countId?: string, to = app, who: Person | null = admin, name?: string) => to.call(who, 'POST', sourceUrl(sourceId, '/start'), { ...(countId ? { countId } : {}), ...(name ? { name } : {}) })
const startedOf = (r: Reply): KnowledgeSource => {
  if (r.status !== 200) throw new Error(`answered ${r.status} ${r.text}`)
  return (r.body as { source: KnowledgeSource }).source
}
const sourceOf = async (sourceId: string): Promise<KnowledgeSource> => {
  const all = [...((await app.call(admin, 'GET', `${base()}/spec-projects/${project}/knowledge-sources`)).body.sources as KnowledgeSource[]), ...((await app.call(admin, 'GET', `${base()}/knowledge-sources`)).body.sources as KnowledgeSource[])]
  const source = all.find((s) => s.id === sourceId)
  if (!source) throw new Error('there is no such source')
  return source
}
interface ErrorBody {
  error: { code: string; details?: { reason?: string } | Array<{ path: string; reason?: string }> }
}
/** The status, and why: `details.reason`, or of a field its path and reason. */
const reasonOf = (r: { status: number; body: unknown }) => {
  const { details } = (r.body as ErrorBody).error
  return Array.isArray(details) ? [r.status, details[0]?.path, details[0]?.reason] : [r.status, details?.reason]
}
const codeOf = (r: { status: number; body: unknown }) => [r.status, (r.body as ErrorBody).error.code]
const CLOSED = [400, 'choice.place', 'no_access']
const sum = (rows: ReadonlyArray<{ files: number; bytes: number }>, of: 'files' | 'bytes' = 'files') => rows.reduce((n, row) => n + row[of], 0)

/** Chooses the place, and counts it to the end. */
async function counted(path = '', over: Parameters<typeof post>[1] = {}, options = o()): Promise<KnowledgeSourcePreview> {
  const { sourceId } = previewOf(await post((await pick(path)).id, over), 201)
  await drain(sourceId, options)
  return get(sourceId)
}
/** Chooses the place, counts it, confirms and copies it. */
async function copied(path = '', over: Parameters<typeof post>[1] = {}): Promise<string> {
  const { sourceId, countId } = await counted(path, over)
  startedOf(await confirm(sourceId, countId))
  await drain(sourceId, o())
  await converted(sourceId)
  return sourceId
}
const due = () => startDueSyncs(graphDeps(), { db: w.t.db, now, log: log.logger })
const audits = async (action: string) => ((await w.t.admin`select details, actor_id as by from audit_events where org_id = ${A} and action = ${action} order by id desc limit 5`) as Array<{ details: Record<string, unknown>; by: string }>).map((r): Record<string, unknown> => ({ ...r.details, by: r.by }))

describe('the places', () => {
  test('sites, libraries and folders, page by page, with what may be opened and chosen', async () => {
    library.addFile('HR/Pay/Bands.md', 'bands')
    for (let i = 0; i < 450; i++) library.addFile(`Teams/Team ${String(i).padStart(3, '0')}/Plan.md`, 'plan')
    const [handbook] = await list()
    expect(handbook).toEqual({ kind: 'site', id: expect.any(String), name: 'Handbook', url: 'https://fabrikam.sharepoint.com/sites/handbook', reason: null } as never)
    const libraries = await list(handbook!.id)
    expect(libraries.map((l) => [l.kind, l.name, l.reason])).toEqual([['library', 'Documents', null]])
    expect((await list(libraries[0]!.id)).map((f) => [f.kind, f.name])).toEqual([['folder', 'HR'], ['folder', 'Teams']])
    const teams = await list((await pick('Teams')).id)
    expect([teams.length, new Set(teams.map((t) => t.id)).size]).toEqual([450, 450])
  })

  test('a site the app may not read is named and cannot be chosen; its address says what is missing, and after the administrator gave the role it is in the list', async () => {
    const other = graph.site('/sites/finance', 'Finance')
    other.library('Documents').addFile('Budget.md', 'budget')
    const find = async () => (await app.call(admin, 'POST', findUrl(), { address: `${other.address}/Shared%20Documents/Forms/AllItems.aspx` })) as unknown as { status: number; body: KnowledgePlaceFound }
    const closed = await find()
    expect(closed.status).toBe(200)
    expect(closed.body).toMatchObject({ place: { kind: 'site', reason: 'no_access' }, missingRights: [] })
    // it is only told about
    expect((await list()).map((p) => p.name)).toEqual(['Handbook'])
    // nor by its id
    expect(reasonOf(await app.call(admin, 'GET', placesUrl({ in: closed.body.place.id })))).toEqual(CLOSED)
    other.grant(APP, 'read')
    expect((await find()).body).toMatchObject({ place: { name: 'Finance', reason: null }, missingRights: [] })
    expect((await list()).map((p) => p.name).sort()).toEqual(['Finance', 'Handbook'])
    // taken back: it stays in the list, closed
    other.grant(APP, null)
    expect(reasonOf(await app.call(admin, 'GET', placesUrl({ in: (await list()).find((p) => p.name === 'Finance')!.id })))).toEqual(CLOSED)
    expect((await list()).find((p) => p.name === 'Finance')!.reason).toBe('no_access')
  })

  test('an address of nothing, a made-up id, another kind of connection', async () => {
    for (const address of ['https://fabrikam.sharepoint.com/sites/nowhere', 'https://example.com/', 'not an address']) {
      const r = await app.call(admin, 'POST', findUrl(), { address })
      expect([address, r.status >= 400 && r.status < 500 ? 'refused' : (r.body as unknown as KnowledgePlaceFound).place.reason]).toEqual([address, address.includes('fabrikam') ? 'no_access' : 'refused'])
    }
    for (const within of ['nonsense', 'x'.repeat(1500)]) expect([within.length, reasonOf(await app.call(admin, 'GET', placesUrl({ in: within })))]).toEqual([within.length, CLOSED])
    expect((await app.call(admin, 'GET', placesUrl({ in: 'x'.repeat(1501) }))).status).toBe(400)
    expect((await app.call(admin, 'GET', placesUrl({}, Bun.randomUUIDv7()))).status).toBe(404)
    // what is asked for in another kind of system is refused
    expect(reasonOf(await app.call(admin, 'GET', placesUrl({ kind: 'space' })))).toEqual([400, 'query.kind', undefined])
    expect(reasonOf(await app.call(admin, 'POST', `${base()}/knowledge-connections/${connectionId}/sources`, { projectId: project, choice: { space: 'HAND' } }))).toEqual([400, 'choice', undefined])
  })

  test('Microsoft gives no answer, refuses the sign-in, asks for time: the reason, and the page can be asked again', async () => {
    const place = await placeAt('Handbook')
    const ask = async () => reasonOf(await app.call(admin, 'GET', placesUrl({ in: place.id })))
    for (const status of [503, 429]) {
      server.fail({ path: '/drives', times: Number.POSITIVE_INFINITY }, { kind: 'status', status })
      expect([status, await ask()]).toEqual([status, [409, 'connection_failed']])
      server.clearFaults()
    }
    expect(await list(place.id)).toHaveLength(1)
    expect((await app.call(owner, 'POST', `${base()}/knowledge-connections/${connectionId}/pause`)).status).toBe(200)
    expect(reasonOf(await app.call(admin, 'GET', placesUrl()))).toEqual([409, 'connection_paused'])
    expect(reasonOf(await post('x'))).toEqual([409, 'connection_paused'])
  })
})

describe('the numbers before the first sync', () => {
  test('4,000 files: how many, how large, and why 120 are left out; nothing is copied before a person confirmed, and then all are', async () => {
    library.fill({ files: 4000, perFolder: 40, levels: 3, among: [{ files: 90, type: 'heic', size: 3 * MB }, { files: 30, size: 60 * MB }], size: 800_000 })
    const before = await w.t.admin`select count(*)::int as n from knowledge_files where org_id = ${A} and status <> 'deleted'`
    const first = previewOf(await post((await pick()).id), 201)
    expect(first).toMatchObject({
      first: true,
      connectionId,
      projectId: project,
      name: 'Handbook - Documents',
      choice: { place: { names: ['Handbook', 'Documents'], url: 'https://fabrikam.sharepoint.com/sites/handbook/Documents' } },
      filters: { types: null, maxBytes: null, changedSince: null, leaveOut: [] },
      state: 'counting',
      found: 0,
      files: [],
      leftOut: [],
      errorCode: null,
    })
    const { sourceId: id, countId } = first
    await runJob((await nextJob(id))!, o())
    const halfway = await get(id)
    expect(halfway).toMatchObject({ countId, state: 'counting', files: [], leftOut: [], limits: { over: null } })
    expect(halfway.found).toBeGreaterThan(0)
    expect(reasonOf(await confirm(id, countId))).toEqual([409, 'preview_not_ready'])
    await drain(id, o())
    const c = await get(id)
    expect(c).toMatchObject({
      countId,
      state: 'counted',
      found: 4000,
      sizeUnknown: 0,
      gone: 0,
      wouldHold: { files: 3880, bytes: 3880 * 800_000 },
      limits: { files: 50_000, over: null },
      leftOut: [
        { reason: 'unsupported_type', kind: 'picture', maxBytes: null, files: 90, bytes: 270 * MB },
        { reason: 'too_large', kind: null, maxBytes: 50 * MB, files: 30, bytes: 1800 * MB },
      ],
    })
    expect(c.files.map((f) => f.contentType).sort()).toEqual(['text/csv', 'text/markdown', 'text/plain'])
    expect([sum(c.files), sum(c.files, 'bytes')]).toEqual([3880, 3880 * 800_000])
    expect(sum(c.files) + sum(c.leftOut)).toBe(c.found)
    // nothing was read, nothing is here, nothing is said to be missing, and no hour starts it
    expect(served()).toEqual([])
    expect(await w.t.admin`select count(*)::int as n from knowledge_files where org_id = ${A} and status <> 'deleted'`).toEqual(before)
    expect(await sourceOf(id)).toMatchObject({ state: 'preview', fileCount: 0, sync: { notCopied: 0, nextAt: null, run: { state: 'counted' } } })
    w.clock.now += 3 * 3_600_000
    await due()
    expect(await nextJob(id)).toBeNull()

    server.forget()
    expect(startedOf(await confirm(id, countId, app, admin, 'The handbook'))).toMatchObject({ state: 'active', name: 'The handbook' })
    expect(await audits('specs.knowledge.source_created')).toMatchObject([{ project_id: project, kind: 'sharepoint', by: admin.userId }])
    expect((await audits('specs.knowledge.source_counted'))[0]).toEqual({ project_id: project, kind: 'sharepoint', of: 'library', by: admin.userId })
    // the list it has is what it copies
    await runJob((await nextJob(id))!, o())
    expect(listed()).toBe(0)
    expect((await files(id)).length).toBeGreaterThan(0)
    // pressed once more, in another tab: it is started already; other numbers are not
    expect(startedOf(await confirm(id, countId)).state).toBe('active')
    expect(reasonOf(await confirm(id, Bun.randomUUIDv7()))).toEqual([409, 'count_changed'])
    expect((await app.call(admin, 'GET', sourceUrl(id, '/preview'))).status).toBe(404)
    // no name, address or marker is in a log line
    const lines = JSON.stringify(log.lines)
    for (const word of ['Handbook', 'Documents', 'Rule 0', 'sharepoint.com', 'The handbook']) expect([word, lines.includes(word)]).toEqual([word, false])
  }, 120_000)

  test('all of a small library comes, in its folders, and is found; a draft that nobody published is counted with its reason and does not come', async () => {
    const drafts = site.library('Policies', { drafts: true })
    drafts.addFile('HR/Bands.md', '# Bands\n\nThe quokka of pay.')
    drafts.addFile('HR/Secret draft.md', 'Not for anyone yet.', { published: false })
    const { sourceId, countId } = previewOf(await post((await placeAt('Handbook', 'Policies')).id), 201)
    await drain(sourceId, o())
    const c = await get(sourceId)
    expect([c.found, sum(c.files), c.leftOut.map((l) => [l.reason, l.files])]).toEqual([2, 1, [['not_published', 1]]])
    startedOf(await confirm(sourceId, countId))
    await drain(sourceId, o())
    expect((await files(sourceId)).map((f) => [f.name, f.folder, f.source_url?.startsWith('https://fabrikam.sharepoint.com/sites/handbook/')])).toEqual([['Bands.md', 'HR', true]])
    expect(JSON.stringify(server.seen.filter((s) => s.path.includes('download')).map((s) => s.path))).not.toContain('Secret')
  })

  test('filters: types, size, date and folders, each a reason of its own; other filters count again, and only those of the last count hold', async () => {
    // Microsoft's times are whole seconds
    const second = () => new Date(Math.floor(w.clock.now / 1000) * 1000).toISOString()
    const day = second()
    library.addFile('Old.md', 'old')
    w.clock.now += 86_400_000
    const since = second()
    library.addFile('New.md', 'new')
    library.addFile('Long.md', 'x'.repeat(5000))
    library.addFile('Table.csv', 'a,b')
    library.addFile('HR/Pay/Bands.md', 'bands')
    library.addFile('HR/Leave.md', 'leave')
    const hr = await pick('HR/Pay')
    const c = await counted('', { filters: { types: ['text/markdown'], maxBytes: 1000, changedSince: since, leaveOut: [hr.id] } })
    expect(c.filters).toEqual({ types: ['text/markdown'], maxBytes: 1000, changedSince: since, leaveOut: [{ id: hr.id, name: 'Pay' }] })
    expect(sum(c.files)).toBe(2)
    expect(c.leftOut.map((l) => [l.reason, l.files, l.maxBytes]).sort()).toEqual([['filter_date', 1, null], ['filter_folder', 1, null], ['filter_size', 1, 1000], ['filter_type', 1, null]])

    // the same place with other filters takes the place of what nobody started
    const again = previewOf(await post((await pick()).id, { filters: { changedSince: day } }), 201)
    expect(again).toMatchObject({ state: 'counting', filters: { types: null, maxBytes: null, changedSince: day, leaveOut: [] } })
    expect((await app.call(admin, 'GET', sourceUrl(c.sourceId, '/preview'))).status).toBe(404)
    // the numbers the person had read are of another choice
    expect(reasonOf(await confirm(again.sourceId, c.countId))).toEqual([409, 'count_changed'])
    await drain(again.sourceId, o())
    const last = await get(again.sourceId)
    expect([last.found, sum(last.files), last.leftOut]).toEqual([6, 6, []])
    startedOf(await confirm(again.sourceId, last.countId))
    await drain(again.sourceId, o())
    expect(await files(again.sourceId)).toHaveLength(6)
    expect(await choiceOf(again.sourceId)).toMatchObject({ filters: { changedSince: day }, choice: { place: { names: ['Handbook', 'Documents'] } } })
  })

  test('a folder of another library, or a site, cannot be left out; bodies that are no choice are refused', async () => {
    const other = site.library('Archive')
    other.addFile('Old/Old.md', 'old')
    library.addFile('HR/Leave.md', 'leave')
    const documents = await pick()
    const foreign = await placeAt('Handbook', 'Archive', 'Old')
    for (const leaveOut of [[foreign.id], [(await placeAt('Handbook')).id], ['nonsense']]) {
      const r = await post(documents.id, { filters: { leaveOut } })
      expect([r.status, (r.body as { error: { code: string } }).error.code]).toEqual([400, 'validation_failed'])
    }
    for (const body of [{ filters: { types: [] } }, { filters: { types: ['image/heic'] } }, { filters: { maxBytes: 0 } }, { filters: { changedSince: 'yesterday' } }, { choice: { place: '' } }, { choice: {} }, { choice: { place: 'x', space: 'x' } }, { filters: { leaveOut: Array.from({ length: 101 }, () => 'x') } }]) {
      expect([JSON.stringify(body).slice(0, 60), (await post(documents.id, body as never)).status]).toEqual([JSON.stringify(body).slice(0, 60), 400])
    }
    expect(reasonOf(await post((await placeAt('Handbook')).id))).toEqual(CLOSED)
    expect(await w.t.admin`select 1 from knowledge_sources where org_id = ${A}`).toHaveLength(0)
  })

  test('the same place twice in one project is refused, a folder of it and another project are not', async () => {
    library.addFile('HR/Leave.md', 'leave')
    const id = await copied()
    expect(reasonOf(await post((await pick()).id))).toEqual([409, 'source_exists'])
    expect((await post((await pick('HR')).id)).status).toBe(201)
    expect((await post((await pick()).id, { projectId: null })).status).toBe(201)
    // a source of the same name in the project: the new one has a number, and nobody can give it the name that is taken
    const twin = graph.site('/sites/twin', 'Handbook')
    twin.grant(APP, 'read')
    twin.library('Documents').addFile('a.md', 'a')
    const found = (await app.call(admin, 'POST', findUrl(), { address: twin.address })).body as unknown as KnowledgePlaceFound
    const second = previewOf(await post((await list(found.place.id)).find((p) => p.name === 'Documents')!.id), 201)
    expect(second.name).toBe('Handbook - Documents (2)')
    await drain(second.sourceId, o())
    expect(codeOf(await confirm(second.sourceId, second.countId, app, admin, 'Handbook - Documents'))).toEqual([409, 'name_taken'])
    expect((await sourceOf(id)).name).toBe('Handbook - Documents')
  })

  test('the same request twice makes one source', async () => {
    library.addFile('a.md', 'a')
    const body = { projectId: project, choice: { place: (await pick()).id } }
    const key = { 'idempotency-key': crypto.randomUUID() }
    const url = `${base()}/knowledge-connections/${connectionId}/sources`
    const [one, two] = [await app.call(admin, 'POST', url, body, key), await app.call(admin, 'POST', url, body, key)]
    expect([one.status, two.status, previewOf(two, 201).sourceId]).toEqual([201, 201, previewOf(one, 201).sourceId])
  })
})

describe('nobody confirms', () => {
  test('discarded: the source is gone, and nothing of it was ever here', async () => {
    library.addFile('a.md', 'a')
    const c = await counted()
    expect((await discard(c.sourceId)).status).toBe(204)
    expect((await app.call(admin, 'GET', sourceUrl(c.sourceId, '/preview'))).status).toBe(404)
    expect((await discard(c.sourceId)).status).toBe(404)
    expect(await w.t.admin`select 1 from knowledge_sources where id = ${c.sourceId}`).toHaveLength(0)
  })

  test('discarded while it is counted: the job that lists ends quietly', async () => {
    library.fill({ files: 600 })
    const { sourceId } = previewOf(await post((await pick()).id), 201)
    await runJob((await nextJob(sourceId))!, o())
    const job = (await nextJob(sourceId))!
    expect((await discard(sourceId)).status).toBe(204)
    expect(await runJob(job, o())).toBe('skipped')
  })

  test('a day without an answer: the source is gone, and the place can be counted again', async () => {
    library.addFile('a.md', 'a')
    const c = await counted()
    w.clock.now += 23 * 3_600_000
    await due()
    expect((await get(c.sourceId)).state).toBe('counted')
    w.clock.now += 2 * 3_600_000
    await due()
    expect((await confirm(c.sourceId, c.countId)).status).toBe(404)
    const again = await counted()
    expect(startedOf(await confirm(again.sourceId, again.countId)).state).toBe('active')
  })

  test('a place that is removed while it is counted: the count failed with that reason, and nothing is copied', async () => {
    library.fill({ files: 600, perFolder: 20 })
    const { sourceId, countId } = previewOf(await post((await pick()).id), 201)
    await runJob((await nextJob(sourceId))!, o())
    graph.removeSite('/sites/handbook')
    await drain(sourceId, o())
    const c = await get(sourceId)
    expect(c).toMatchObject({ state: 'failed', files: [] })
    expect(['place_gone', 'unauthorized']).toContain(c.errorCode!)
    expect(reasonOf(await confirm(sourceId, countId))).toEqual([409, 'preview_failed'])
    expect(await files(sourceId)).toEqual([])
    // nobody is told that a source fails which nobody confirmed
    expect(await w.t.admin`select failed_runs from knowledge_sources where id = ${sourceId}`).toEqual([{ failed_runs: 0 }] as never)
    expect((await discard(sourceId)).status).toBe(204)
  })

  test('a file, and then the whole place, that goes between the count and the copy', async () => {
    library.addFile('a.md', 'a')
    library.addFile('b.md', 'b')
    const c = await counted()
    library.remove('a.md')
    startedOf(await confirm(c.sourceId, c.countId))
    await drain(c.sourceId, o())
    expect((await files(c.sourceId)).map((f) => f.name)).toEqual(['b.md'])
    expect((await sourceOf(c.sourceId)).sync!.notCopied).toBe(1)

    await clearSources()
    const d = await counted()
    graph.removeSite('/sites/handbook')
    startedOf(await confirm(d.sourceId, d.countId))
    await drain(d.sourceId, o())
    expect(await files(d.sourceId)).toEqual([])
    // each file is gone when it is read, and the next run says that the place is
    expect((await sourceOf(d.sourceId)).sync?.run).toMatchObject({ state: 'done', counts: { added: 0, leftOut: 1 } })
    await start(d.sourceId)
    await drain(d.sourceId, o())
    expect((await sourceOf(d.sourceId)).sync?.run).toMatchObject({ state: 'failed' })
  })
})

describe('limits', () => {
  test('more files than a source may have: it cannot start, says how many it found, and a narrower choice can', async () => {
    library.fill({ files: 30, perFolder: 10 })
    library.addFile('HR/Leave.md', 'leave')
    const small = { sourceMaxFiles: 20 }
    const limited = await serviceWith({}, small)
    const c = await counted('', {}, o(small))
    expect(await get(c.sourceId, limited)).toMatchObject({ state: 'counted', found: 31, wouldHold: { files: 31 }, limits: { files: 20, over: 'files' } })
    const r = await confirm(c.sourceId, c.countId, limited)
    expect([r.status, (r.body as { error: { code: string; details: unknown } }).error]).toMatchObject([422, { code: 'limit_reached', details: { limit: 'knowledge_source_files', max: 20 } }])
    expect(await nextJob(c.sourceId)).toBeNull()
    expect(served()).toEqual([])
    const narrower = previewOf(await post((await pick()).id, { filters: { maxBytes: 5 } }, admin, limited), 201)
    await drain(narrower.sourceId, o(small))
    expect((await get(narrower.sourceId, limited)).limits.over).toBeNull()
    startedOf(await confirm(narrower.sourceId, narrower.countId, limited))
    await drain(narrower.sourceId, o(small))
    expect((await files(narrower.sourceId)).map((f) => f.name)).toEqual(['Leave.md'])
  })

  test('far more files than a source may have: the count stops early, but not where the choice is a folder or leaves one out', async () => {
    library.fill({ files: 900, perFolder: 300 })
    library.addFile('HR/Leave.md', 'leave')
    const small = { sourceMaxFiles: 20 }
    const all = await counted('', {}, o(small))
    expect(all).toMatchObject({ state: 'failed', errorCode: 'too_many_files', files: [] })
    expect(all.found).toBeLessThan(900)
    const hr = await counted('HR', {}, o(small))
    expect([hr.state, sum(hr.files)]).toEqual(['counted', 1])
    const others = (await list((await pick()).id)).filter((f) => f.name !== 'HR').map((f) => f.id)
    const rest = await counted('', { filters: { leaveOut: others } }, o(small))
    expect([rest.state, sum(rest.files), rest.leftOut.map((l) => [l.reason, l.files])]).toEqual(['counted', 1, [['filter_folder', 900]]])
    // nor where most of them are left out by their type
    const types = await counted('', { filters: { types: ['application/pdf'] } }, o(small))
    expect([types.state, sum(types.files), sum(types.leftOut)]).toEqual(['counted', 0, 901])
  })

  test('more bytes than a source may have, and more than the organisation has room for', async () => {
    library.fill({ files: 10, size: 1000 })
    const limited = await serviceWith({}, { sourceMaxBytes: 9_999 })
    const c = await counted()
    expect(await get(c.sourceId, limited)).toMatchObject({ wouldHold: { bytes: 10_000 }, limits: { bytes: 9_999, over: 'bytes' } })
    expect((await confirm(c.sourceId, c.countId, limited)).status).toBe(422)
    const full = await serviceWith()
    const quotas = Object.assign(Object.create(full.deps.usage.quotas), { check: async () => ({ allowed: false, dimension: 'storage.bytes.max', limit: 100, used: 100, resetsAt: null }) })
    const spent = w.app({ deps: { ...full.deps, usage: { ...full.deps.usage, quotas } } })
    expect((await get(c.sourceId, spent)).limits.over).toBe('storage')
    expect(codeOf(await confirm(c.sourceId, c.countId, spent))).toEqual([402, 'quota_exceeded'])
    expect((await get(c.sourceId)).state).toBe('counted')
    expect((await confirm(c.sourceId, c.countId)).status).toBe(200)
  })

  test('sources of a project, and counts of an organisation in an hour', async () => {
    library.addFile('a.md', 'a')
    const place = await pick()
    await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name) select gen_random_uuid(), ${A}, ${project}, 'memory', 'Source ' || n from generate_series(1, 50) as n`
    const r = await post(place.id)
    expect([r.status, (r.body as { error: { details: unknown } }).error.details]).toEqual([422, { limit: 'knowledge_sources', max: 50 }])
    await clearSources()
    const store = app.deps.rateLimitStore
    w.clock.now += 3_600_000
    for (let i = 0; i < PREVIEWS_PER_ORG_HOUR; i++) await store.hit(`specs.knowledge_connections.previews:${A}`, PREVIEWS_PER_ORG_HOUR, 3600)
    const late = await post(place.id)
    expect([late.status, Number(late.headers.get('retry-after')) > 0]).toEqual([429, true])
  })
})

describe('a source that is copied already', () => {
  test('other filters: counted first, with what would be marked as gone; until they are confirmed everything stays as it was', async () => {
    library.addFile('a.md', 'a')
    library.addFile('HR/b.md', 'b')
    library.addFile('HR/c.md', 'c')
    const id = await copied()
    expect(await files(id)).toHaveLength(3)
    const hr = await pick('HR')
    const c = previewOf(await recount(id, { leaveOut: [hr.id] }))
    expect(c).toMatchObject({ first: false, sourceId: id, state: 'counting', filters: { leaveOut: [{ id: hr.id, name: 'HR' }] } })
    expect((await choiceOf(id)).filters.leaveOut).toEqual([])
    expect((await sourceOf(id)).sync!.run!.state).toBe('counting')
    await drain(id, o())
    const n = await get(id)
    expect(n).toMatchObject({ state: 'counted', found: 3, gone: 2, leftOut: [{ reason: 'filter_folder', files: 2 }], wouldHold: { files: 3 } })
    expect(sum(n.files)).toBe(1)
    expect((await files(id)).every((f) => f.source_state === 'current')).toBe(true)
    expect((await sourceOf(id)).sync!.notCopied).toBe(0)

    // no: all goes on as before
    expect((await discard(id)).status).toBe(204)
    expect((await app.call(admin, 'GET', sourceUrl(id, '/preview'))).status).toBe(404)
    expect([(await sourceOf(id)).state, (await choiceOf(id)).filters.leaveOut]).toEqual(['active', []])
    library.addFile('HR/d.md', 'd')
    w.clock.now += 3_600_000
    expect(await start(id)).toMatchObject({ kind: 'full' })
    await drain(id, o())
    await converted(id)
    expect((await files(id)).map((f) => `${f.name} ${f.source_state}`).sort()).toEqual(['a.md current', 'b.md current', 'c.md current', 'd.md current'])

    // yes: the person saw how many go, so no question comes after it
    const { countId } = previewOf(await recount(id, { leaveOut: [hr.id] }))
    await drain(id, o())
    expect((await get(id)).gone).toBe(3)
    startedOf(await confirm(id, countId, app, admin, 'A name is only for a new source'))
    await drain(id, o())
    expect((await choiceOf(id)).filters.leaveOut).toMatchObject([{ name: 'HR' }])
    expect(await sourceOf(id)).toMatchObject({ name: 'Handbook - Documents', state: 'active', sync: { withdrawal: null, run: { state: 'done' } } })
    expect((await files(id)).filter((f) => f.source_state === 'withdrawn').map((f) => f.name).sort()).toEqual(['b.md', 'c.md', 'd.md'])
    expect(await audits('specs.knowledge.source_filters_changed')).toEqual([{ project_id: project, kind: 'sharepoint', files: 1, bytes: 1, left_out: 3, gone: 3, filters: ['leave_out'], by: admin.userId }])
    expect((await audits('specs.knowledge.source_counted'))[0]).toMatchObject({ of: 'filters' })
  })

  test('other filters that nobody confirms in a day: all stays as it was, and the last sync that is told is the one before', async () => {
    library.addFile('a.md', 'a')
    const id = await copied()
    const before = (await sourceOf(id)).sync!.run!
    expect(before).toMatchObject({ state: 'done', counts: { added: 1 } })
    const { countId, expiresAt } = previewOf(await recount(id, { types: ['application/pdf'] }))
    await drain(id, o())
    expect((await sourceOf(id)).sync!.run!.state).toBe('counted')
    w.clock.now = new Date(expiresAt).getTime() + 3_600_000
    // the source's own sync of this hour comes later
    await w.t.admin`update knowledge_sources set next_sync_at = ${new Date(w.clock.now + 3_600_000)} where id = ${id}`
    await due()
    expect((await app.call(admin, 'GET', sourceUrl(id, '/preview'))).status).toBe(404)
    expect(reasonOf(await confirm(id, countId))).toEqual([409, 'count_changed'])
    expect([(await sourceOf(id)).state, (await choiceOf(id)).filters.types]).toEqual(['active', null])
    expect((await sourceOf(id)).sync!.run!).toEqual(before)
    expect((await files(id)).map((f) => f.source_state)).toEqual(['current'])
    // nothing waits for the hour: see the next test
    await due()
    expect((await sourceOf(id)).sync!.run).toMatchObject({ kind: 'full', state: 'listing' })
  })

  test('counted again after a file went there and one came whose size SharePoint does not say', async () => {
    for (const name of ['a.md', 'b.md', 'grown.md']) library.addFile(name, 'x')
    const id = await copied()
    // a newer version is too large, so the copy stays as it is and the last sync has it among the ones it left out
    library.change('grown.md', { size: 60 * MB, bytes: () => new TextEncoder().encode('x') })
    w.clock.now += 3_600_000
    await start(id)
    await drain(id, o())
    expect((await sourceOf(id)).sync!.notCopied).toBe(1)
    for (const name of ['a.md', 'grown.md']) library.remove(name)
    library.addFile('c.md', { size: Number.NaN, bytes: () => new TextEncoder().encode('long') })
    previewOf(await recount(id, {}))
    await drain(id, o())
    // what the last sync listed and this count did not is gone, not left over
    expect(await get(id)).toMatchObject({ found: 2, gone: 2, sizeUnknown: 1, leftOut: [], files: [{ files: 2, bytes: 1 }] })
  })

  test('a count that is given up took the list of what could not be copied with it: the source is synced at once, which brings it back', async () => {
    library.addFile('a.md', 'a')
    library.addFile('photo.heic', 'x')
    const id = await copied()
    const notCopied = async () => (await sourceOf(id)).sync!.notCopied
    expect(await notCopied()).toBe(1)
    previewOf(await recount(id, { types: ['text/markdown'] }))
    await drain(id, o())
    // the source's own sync comes in an hour, and is left out while the count is open
    const later = new Date(w.clock.now + 3_600_000)
    await w.t.admin`update knowledge_sources set next_sync_at = ${later} where id = ${id}`
    await due()
    expect((await sourceOf(id)).sync!.run!.state).toBe('counted')
    expect((await discard(id)).status).toBe(204)
    await due()
    expect((await sourceOf(id)).sync!.run).toMatchObject({ kind: 'full', state: 'listing' })
    await drain(id, o())
    expect([await notCopied(), (await sourceOf(id)).sync!.run!.counts]).toMatchObject([1, { added: 0, changed: 0, withdrawn: 0 }])
    // with nothing to give up nothing is hurried
    await w.t.admin`update knowledge_sources set next_sync_at = ${later} where id = ${id}`
    expect((await discard(id)).status).toBe(204)
    expect(await w.t.admin`select next_sync_at from knowledge_sources where id = ${id}`).toEqual([{ next_sync_at: later }] as never)
  })

  test('while it is synced its filters wait; a count is replaced by the next one; without its connection they cannot change', async () => {
    library.fill({ files: 600 })
    const id = await copied()
    w.clock.now += 3_600_000
    await start(id)
    expect(reasonOf(await recount(id, {}))).toEqual([409, 'sync_open'])
    await drain(id, o())
    const one = previewOf(await recount(id, { maxBytes: 10 }))
    const two = previewOf(await recount(id, { maxBytes: 20 }))
    expect([two.filters.maxBytes, two.countId === one.countId]).toEqual([20, false])
    await drain(id, o())
    expect(reasonOf(await confirm(id, one.countId))).toEqual([409, 'count_changed'])
    expect((await app.call(owner, 'POST', `${base()}/knowledge-connections/${connectionId}/pause`)).status).toBe(200)
    expect(reasonOf(await recount(id, {}))).toEqual([409, 'source_paused'])
    expect((await confirm(id, two.countId)).status).toBe(404)
  })

  test('other filters that are far over the limit, or whose count fails: the reason is told, the files stay, and nobody is told that the source fails', async () => {
    library.addFile('a.md', 'a')
    const id = await copied('', { filters: { types: ['text/csv', 'text/markdown'] } })
    site.grant(APP, null)
    const { countId } = previewOf(await recount(id, {}))
    await drain(id, o())
    expect(await get(id)).toMatchObject({ first: false, state: 'failed', errorCode: 'unauthorized' })
    expect(reasonOf(await confirm(id, countId))).toEqual([409, 'preview_failed'])
    expect(await w.t.admin`select failed_runs, state from knowledge_sources where id = ${id}`).toEqual([{ failed_runs: 0, state: 'active' }] as never)
    expect((await files(id)).map((f) => f.source_state)).toEqual(['current'])
    site.grant(APP, 'read')
    expect((await recount(id, {})).status).toBe(200)
  })

  test('removing one source: its files stay, or go; the other sources of the connection go on', async () => {
    library.addFile('HR/b.md', 'b')
    library.addFile('Ops/c.md', 'c')
    const [hr, ops] = [await copied('HR'), await copied('Ops')]
    const remove = (id: string, copies: string) => app.call(admin, 'DELETE', `${sourceUrl(id)}?copies=${copies}`)
    expect((await remove(hr, 'keep')).status).toBe(204)
    expect(await sourceOf(hr)).toMatchObject({ state: 'disconnected' })
    expect((await files(hr)).map((f) => [f.name, f.source_state])).toEqual([['b.md', 'current']])
    for (const r of [await recount(hr, {}), await app.call(admin, 'GET', sourceUrl(hr, '/choice')), await discard(hr)]) expect(r.status).toBe(404)
    expect((await sourceOf(ops)).state).toBe('active')
    expect((await remove(ops, 'delete')).status).toBe(204)
    expect((await app.call(admin, 'GET', sourceUrl(ops, '/choice'))).status).toBe(404)
    expect((await connection()).state).toBe('ok')
  })

  test('a source nobody confirmed goes with its connection', async () => {
    library.addFile('a.md', 'a')
    const c = await counted()
    expect((await app.call(admin, 'DELETE', `${base()}/knowledge-connections/${connectionId}?copies=keep`)).status).toBeLessThan(300)
    expect(await w.t.admin`select 1 from knowledge_sources where id = ${c.sourceId}`).toHaveLength(0)
  })
})

describe('who may', () => {
  test('Owners and Admins; an Editor and a Viewer get 403, another organisation 404, and nobody 401', async () => {
    library.addFile('a.md', 'a')
    const place = await pick()
    const id = await copied()
    const { countId } = previewOf(await recount(id, {}))
    await drain(id, o())
    const asks: Array<[string, string, unknown?]> = [
      ['GET', placesUrl()],
      ['POST', findUrl(), { address: site.address }],
      ['POST', `${base()}/knowledge-connections/${connectionId}/sources`, { projectId: null, choice: { place: place.id } }],
      ['GET', sourceUrl(id, '/choice')],
      ['GET', sourceUrl(id, '/preview')],
      ['POST', sourceUrl(id, '/preview'), { filters: {} }],
      ['POST', sourceUrl(id, '/start'), { countId }],
      ['DELETE', sourceUrl(id, '/preview')],
    ]
    for (const [method, url, body] of asks) {
      const by = async (who: Person | null) => (await app.call(who, method, url, body)).status
      expect([method, url.split('?')[0], await by(P.editor), await by(P.viewer), await by(P.outsider), await by(null)]).toEqual([method, url.split('?')[0], 403, 403, 404, 401])
      // the same ids under the outsider's own organisation
      expect((await app.call(P.outsider, method, url.replace(A, B), body)).status).toBe(404)
    }
    expect((await get(id)).countId).toBe(countId)
    // an Owner may, too
    expect((await confirm(id, countId, app, owner)).status).toBe(200)
  })

  test("a project of another organisation and an archived one answer 404; a script's source has no choice", async () => {
    library.addFile('a.md', 'a')
    const place = await pick()
    expect((await post(place.id, { projectId: Bun.randomUUIDv7() })).status).toBe(404)
    const id = await copied()
    const c = await counted('', { projectId: null })
    await w.t.admin`update spec_projects set archived_at = now() where id = ${project}`
    expect((await post(place.id)).status).toBe(404)
    expect((await recount(id, {})).status).toBe(404)
    await w.t.admin`update spec_projects set archived_at = null where id = ${project}`
    expect((await confirm(c.sourceId, c.countId)).status).toBe(200)
    const script = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name) values (${script}, ${A}, ${project}, 'api', 'A script')`
    for (const r of [await app.call(admin, 'GET', sourceUrl(script, '/choice')), await recount(script, {}), await discard(script), await confirm(script)]) expect(r.status).toBe(404)
  })

  test('switched off: nothing can be chosen, counted or confirmed, and a count can be discarded; without connections no list either', async () => {
    library.addFile('a.md', 'a')
    const place = await pick()
    const c = await counted()
    const flagOf = (r: { status: number; body: unknown }) => [r.status, (r.body as { error?: { details?: { flag?: string } } } | null)?.error?.details?.flag]
    const off = await serviceWith({ 'specs.knowledge_connected_sources': { enabled: true } })
    for (const r of [await off.call(admin, 'GET', placesUrl()), await off.call(admin, 'POST', findUrl(), { address: site.address }), await post(place.id, {}, admin, off), await recount(c.sourceId, {}, off), await confirm(c.sourceId, c.countId, off)]) {
      expect(flagOf(r)).toEqual([403, 'specs.knowledge_connected_sources'])
    }
    expect((await off.call(admin, 'GET', sourceUrl(c.sourceId, '/preview'))).status).toBe(200)
    expect((await discard(c.sourceId, off)).status).toBe(204)
    const stopped = await serviceWith({ 'specs.knowledge_connections': { enabled: false } })
    for (const r of [await stopped.call(admin, 'GET', placesUrl()), await stopped.call(admin, 'POST', findUrl(), { address: site.address }), await post(place.id, {}, admin, stopped)]) expect(flagOf(r)).toEqual([403, 'specs.knowledge_connections'])
  })
})

describe('only the text of the files is kept (SRC-11)', () => {
  const startAs = (sourceId: string, countId: string, originals: string, to = app) => to.call(admin, 'POST', sourceUrl(sourceId, '/start'), { countId, originals })

  test('a library of 60 GB is too large to copy, and fits when only its text is kept: no object is stored, and the text is what counts', async () => {
    library.fill({ files: 1300, size: 48 * MB })
    const objects = () => w.t.admin`select count(*)::int as n from objects where org_id = ${A} and class = 'knowledge' and state <> 'deleted'`
    const before = await objects()
    const c = await counted()
    expect([sum(c.files), sum(c.files, 'bytes')]).toEqual([1300, 1300 * 48 * MB])
    expect(c).toMatchObject({ state: 'counted', limits: { over: 'bytes' }, originals: 'copied', textOnly: true })
    for (const body of [{ countId: c.countId }, { countId: c.countId, originals: 'copied' }]) {
      const r = await app.call(admin, 'POST', sourceUrl(c.sourceId, '/start'), body)
      expect([r.status, (r.body as { error: { details: unknown } }).error.details]).toEqual([422, { limit: 'knowledge_source_bytes', max: DEFAULT_KNOWLEDGE_CONFIG.sourceMaxBytes }])
    }
    // the organisation has no room for one more file, and none is needed
    const quotas = Object.assign(Object.create(app.deps.usage.quotas), { check: async () => ({ allowed: false, dimension: 'storage.bytes.max', limit: 100, used: 100, resetsAt: null }) })
    const full = w.app({ deps: { ...app.deps, usage: { ...app.deps.usage, quotas } } })
    expect(startedOf(await startAs(c.sourceId, c.countId, 'at_source', full))).toMatchObject({ state: 'active', originals: 'at_source' })
    expect((await audits('specs.knowledge.source_created'))[0]).toMatchObject({ project_id: project, kind: 'sharepoint', originals: 'at_source' })

    const connectors = graphDeps().connectors
    const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
    const kept = createOriginals({ objects: w.deps.objects, connectors, extractor: () => extractor, enabled: () => true, now: () => w.clock.now, logger: log.logger })
    const deps = graphDeps({ originals: kept })
    await drain(c.sourceId, { deps, options: { ...MANY, copiesPerSource: 10_000 } })
    expect(await files(c.sourceId)).toHaveLength(1300)
    const convert = createIngestHandler({ objects: w.deps.objects, originals: kept, extractor, config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink }, conversionPlaces(() => 8))
    const waiting = (await w.t.admin`select j.payload from jobs j join knowledge_files f on f.id = (j.payload->>'fileId')::uuid where j.kind = ${SYNC_INGEST_JOB} and f.source_id = ${c.sourceId} and j.status = 'queued'`) as Array<{ payload: Record<string, unknown> }>
    expect(waiting).toHaveLength(1300)
    // a part of them is read here; all 1,300 with READ_ALL=1, which takes two minutes (65,431,142,400 bytes there, 110,118 bytes of text here)
    const read = process.env.READ_ALL ? 1300 : 40
    const work = waiting.slice(0, read).map((j) => j.payload)
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        for (let next = work.pop(); next; next = work.pop()) await convert(next, { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now })
      }),
    )
    const source = await sourceOf(c.sourceId)
    const texts = (await w.t.admin`select f.status, count(*)::int as n, sum(v.text_bytes)::int as bytes from knowledge_files f join knowledge_versions v on v.file_id = f.id where f.source_id = ${c.sourceId} and f.status = 'ready' group by f.status`) as Array<{ status: string; n: number; bytes: number }>
    expect(texts.map((t) => [t.status, t.n])).toEqual([['ready', read]])
    expect(source).toMatchObject({ originals: 'at_source', size: { text: texts[0]!.bytes, stored: 0 } })
    expect(texts[0]!.bytes).toBeGreaterThan(read * 50)
    expect(texts[0]!.bytes).toBeLessThan(read * 200)
    expect(await objects()).toEqual(before)

    // other filters later: how much there is does not stop it either
    const again = previewOf(await recount(c.sourceId, { types: ['text/markdown', 'text/plain', 'text/csv'] }))
    expect(again).toMatchObject({ originals: 'at_source', textOnly: true })
    await drain(c.sourceId, { deps, options: MANY })
    const changed = await get(c.sourceId)
    expect(changed).toMatchObject({ state: 'counted', limits: { over: null } })
    expect((await startAs(c.sourceId, changed.countId, 'copied')).status).toBe(400)
    expect(startedOf(await confirm(c.sourceId, changed.countId)).originals).toBe('at_source')
  }, 900_000)

  test('a library with folders is copied again when a person goes back to copies, though nothing changed there', async () => {
    library.addFile('HR/Pay/Bands.md', '# Bands\n\nThe quokka of pay.')
    library.addFile('Rules.md', '# Rules')
    const c = await counted()
    startedOf(await startAs(c.sourceId, c.countId, 'at_source'))
    await drain(c.sourceId, o())
    await converted(c.sourceId)
    const stored = async () => [...((await w.t.admin`select f.name, f.current_version as version, v.object_id is not null as stored from knowledge_files f join knowledge_versions v on v.file_id = f.id where f.source_id = ${c.sourceId} order by f.name`) as Array<{ name: string; version: number; stored: boolean }>)]
    expect(await stored()).toEqual([{ name: 'Bands.md', version: 1, stored: false }, { name: 'Rules.md', version: 1, stored: false }])
    server.forget()
    const r = await app.call(admin, 'PUT', sourceUrl(c.sourceId, '/originals'), { originals: 'copied' })
    expect([r.status, (r.body.source as KnowledgeSource).originals]).toEqual([200, 'copied'])
    await start(c.sourceId)
    await drain(c.sourceId, o())
    expect(await stored()).toEqual([{ name: 'Bands.md', version: 1, stored: true }, { name: 'Rules.md', version: 1, stored: true }])
    expect(served()).toHaveLength(2)
    // and not once more
    await start(c.sourceId)
    await drain(c.sourceId, o())
    expect(served()).toHaveLength(2)
  })

  test('more files than a source may have are too many in either form; switched off, it is not offered and not taken', async () => {
    library.fill({ files: 10, size: 1000 })
    const limited = await serviceWith({}, { sourceMaxFiles: 9 })
    const c = await counted()
    expect(await get(c.sourceId, limited)).toMatchObject({ limits: { over: 'files' }, textOnly: true })
    expect((await startAs(c.sourceId, c.countId, 'at_source', limited)).status).toBe(422)
    const off = await serviceWith({ 'specs.knowledge_text_only': { enabled: false } })
    expect((await get(c.sourceId, off)).textOnly).toBe(false)
    const r = await startAs(c.sourceId, c.countId, 'at_source', off)
    expect([r.status, (r.body as { error: { code: string; details?: unknown } }).error]).toMatchObject([403, { code: 'feature_disabled', details: { flag: 'specs.knowledge_text_only' } }])
    expect((await get(c.sourceId)).state).toBe('counted')
    expect(startedOf(await startAs(c.sourceId, c.countId, 'copied', off)).originals).toBe('copied')
  })
})
