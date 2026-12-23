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
import type { KnowledgePlace, KnowledgePlaceFound, KnowledgePlaceList, KnowledgeSourceChoice, KnowledgeSourceFilters } from '@nexgile/platform-client'
import type { Person, WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource, type FlagRules } from '../../flags/flags.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import { DEFAULT_KNOWLEDGE_CONFIG, type KnowledgeConfig } from '../config.ts'
import { ConnectorRegistry } from '../connectors/connector.ts'
import { PLACE_COUNTS_PER_ORG_HOUR } from '../place-routes.ts'
import { startDueSyncs } from '../sync.ts'
import { APP, closeGraphWorld, connection, connections, connectionId, freshGraph, graph, graphDeps, library, listed, openGraphWorld, served, server, sharepoint, site } from './graph-world.ts'
import { A, B, clearSources, converted, drain, files, log, MANY, nextJob, now, P, project, runJob, start, w } from './sync-world.ts'

setDefaultTimeout(60_000)

const MB = 1024 * 1024
let app: WorldApp
let owner: Person
let admin: Person
const services: FlagService[] = []

/** The service with these switches; what may be chosen is switched on, as it will be for customers after SRC-6. */
async function serviceWith(rules: Record<string, FlagRules> = {}, knowledge: Partial<KnowledgeConfig> = {}): Promise<WorldApp> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(Object.entries({ 'specs.knowledge_places': { enabled: true, percent: 100 }, ...rules }))), logger: log.logger })
  await flags.start()
  services.push(flags)
  const knowledgeConnectors = new ConnectorRegistry()
  knowledgeConnectors.register(sharepoint)
  return w.app({ config: { knowledge: { ...w.deps.config.knowledge, ...knowledge } }, deps: { flags, knowledgeConnections: connections, knowledgeConnectors, logger: log.logger, rateLimitStore: new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 }) } })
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
const placesUrl = (query: Record<string, string> = {}, id = connectionId) => `${base()}/knowledge-connections/${id}/places?${new URLSearchParams(query)}`
const choiceUrl = (sourceId: string, more = '') => `${base()}/knowledge-sources/${sourceId}/choice${more}`
const o = (config: Partial<KnowledgeConfig> = {}) => ({ deps: graphDeps({ config: { ...DEFAULT_KNOWLEDGE_CONFIG, ...config } }), options: MANY })

async function list(within?: string): Promise<KnowledgePlace[]> {
  const all: KnowledgePlace[] = []
  let page: string | null = null
  do {
    const got = await app.call(admin, 'GET', placesUrl({ ...(within ? { within } : {}), ...(page ? { page } : {}) }))
    expect([got.status, got.text]).toEqual([200, got.text])
    const { places, next } = got.body as unknown as KnowledgePlaceList
    all.push(...places)
    page = next
  } while (page)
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

const post = (placeId: string, over: { filters?: KnowledgeSourceFilters; projectId?: string | null; name?: string } = {}, who: Person | null = admin, to = app) =>
  to.call(who, 'POST', `${base()}/knowledge-connections/${connectionId}/sources`, { projectId: project, placeId, name: 'The handbook', filters: {}, ...over }, { 'idempotency-key': crypto.randomUUID() })
const choiceOf = (r: { status: number; text: string; body: unknown }, status = 200): KnowledgeSourceChoice => {
  if (r.status !== status) throw new Error(`answered ${r.status} ${r.text}`)
  return (r.body as { choice: KnowledgeSourceChoice }).choice
}
const get = async (sourceId: string) => choiceOf(await app.call(admin, 'GET', choiceUrl(sourceId)))
const change = (sourceId: string, filters: KnowledgeSourceFilters, to = app) => to.call(admin, 'PUT', choiceUrl(sourceId), { filters })
const confirm = (sourceId: string, countId: string, to = app, who: Person | null = admin) => to.call(who, 'POST', choiceUrl(sourceId, '/confirm'), { countId })
const reasonOf = (r: { status: number; body: unknown }) => [r.status, (r.body as { error: { details?: { reason?: string } } }).error.details?.reason]

/** Connects the place, and counts it to the end. */
async function counted(path = '', over: Parameters<typeof post>[1] = {}, options = o()): Promise<KnowledgeSourceChoice> {
  const { source } = choiceOf(await post((await pick(path)).id, over), 201)
  await drain(source.id, options)
  return get(source.id)
}
/** Connects the place, counts it, confirms and copies it. */
async function copied(path = '', over: Parameters<typeof post>[1] = {}): Promise<string> {
  const c = await counted(path, over)
  choiceOf(await confirm(c.source.id, c.count!.id))
  await drain(c.source.id, o())
  await converted(c.source.id)
  return c.source.id
}
const due = () => startDueSyncs(graphDeps(), { db: w.t.db, now, log: log.logger })
const audits = async (action: string) => ((await w.t.admin`select details, actor_id as by from audit_events where org_id = ${A} and action = ${action} order by id desc limit 5`) as Array<{ details: Record<string, unknown>; by: string }>).map((r) => ({ ...r.details, by: r.by }))

describe('the places', () => {
  test('sites, libraries and folders, page by page, with what may be opened and chosen', async () => {
    library.addFile('HR/Pay/Bands.md', 'bands')
    for (let i = 0; i < 450; i++) library.addFile(`Teams/Team ${String(i).padStart(3, '0')}/Plan.md`, 'plan')
    const [handbook] = await list()
    expect(handbook).toMatchObject({ kind: 'site', name: 'Handbook', access: 'read', canChoose: false, canOpen: true, url: 'https://fabrikam.sharepoint.com/sites/handbook' })
    const libraries = await list(handbook!.id)
    expect(libraries.map((l) => [l.kind, l.name, l.canChoose, l.canOpen])).toEqual([['library', 'Documents', true, true]])
    expect((await list(libraries[0]!.id)).map((f) => [f.kind, f.name])).toEqual([['folder', 'HR'], ['folder', 'Teams']])
    const teams = await list((await pick('Teams')).id)
    expect([teams.length, new Set(teams.map((t) => t.id)).size]).toEqual([450, 450])
  })

  test('a site the app may not read is named and cannot be chosen; its address says what is missing, and after the administrator gave the role it is in the list', async () => {
    const other = graph.site('/sites/finance', 'Finance')
    other.library('Documents').addFile('Budget.md', 'budget')
    const find = async () => (await app.call(admin, 'POST', placesUrl(), { address: `${other.address}/Shared%20Documents/Forms/AllItems.aspx` })) as unknown as { status: number; body: KnowledgePlaceFound }
    const closed = await find()
    expect(closed.status).toBe(200)
    expect(closed.body).toMatchObject({ place: { kind: 'site', access: 'none', canChoose: false, canOpen: false }, missingRights: [] })
    // it is only told about
    expect((await list()).map((p) => p.name)).toEqual(['Handbook'])
    // nor by its id
    expect(reasonOf(await app.call(admin, 'GET', placesUrl({ within: closed.body.place.id })))).toEqual([409, 'place_gone'])
    other.grant(APP, 'read')
    expect((await find()).body).toMatchObject({ place: { name: 'Finance', access: 'read', canOpen: true }, missingRights: [] })
    expect((await list()).map((p) => p.name).sort()).toEqual(['Finance', 'Handbook'])
    // taken back: it stays in the list, closed
    other.grant(APP, null)
    expect(reasonOf(await app.call(admin, 'GET', placesUrl({ within: (await list()).find((p) => p.name === 'Finance')!.id })))[0]).toBe(409)
  })

  test('an app without the permission, an address of nothing, a made-up id, a connection without places', async () => {
    for (const address of ['https://fabrikam.sharepoint.com/sites/nowhere', 'https://example.com/', 'not an address']) {
      const r = await app.call(admin, 'POST', placesUrl(), { address })
      expect([address, r.status >= 400 && r.status < 500 ? 'refused' : (r.body as unknown as KnowledgePlaceFound).place.access]).toEqual([address, address.includes('fabrikam') ? 'none' : 'refused'])
    }
    for (const within of ['nonsense', 'x'.repeat(1500)]) expect([within.length, reasonOf(await app.call(admin, 'GET', placesUrl({ within })))]).toEqual([within.length, [409, 'place_gone']])
    expect((await app.call(admin, 'GET', placesUrl({ within: 'x'.repeat(1501) }))).status).toBe(400)
    expect((await app.call(admin, 'GET', placesUrl({}, Bun.randomUUIDv7()))).status).toBe(404)
    const wiki = Bun.randomUUIDv7()
    await w.t.admin`
      insert into knowledge_connections (id, org_id, kind, name, config, credential_encrypted, created_by)
      select ${wiki}, org_id, 'confluence_cloud', 'A wiki', config, credential_encrypted, created_by from knowledge_connections where id = ${connectionId}`
    expect(reasonOf(await app.call(admin, 'GET', placesUrl({}, wiki)))).toEqual([409, 'no_places'])
  })

  test('Microsoft gives no answer, refuses the sign-in, asks for time: the reason, and the page can be asked again', async () => {
    const place = await placeAt('Handbook')
    const ask = async () => reasonOf(await app.call(admin, 'GET', placesUrl({ within: place.id })))
    for (const status of [503, 429]) {
      server.fail({ path: '/drives', times: Number.POSITIVE_INFINITY }, { kind: 'status', status })
      expect([status, await ask()]).toEqual([status, [409, 'unreachable']])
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
    const first = choiceOf(await post((await pick()).id), 201)
    expect(first).toMatchObject({ connectionId, source: { state: 'preview', name: 'The handbook', fileCount: 0, sync: { notCopied: 0, nextAt: null } }, place: { names: ['Handbook', 'Documents'], url: 'https://fabrikam.sharepoint.com/sites/handbook/Documents' }, filters: { types: null, maxBytes: null, changedSince: null, leaveOut: [] } })
    expect(first.count).toMatchObject({ state: 'counting', listed: 0, numbers: null, over: [], errorCode: null })
    const id = first.source.id
    await runJob((await nextJob(id))!, o())
    const halfway = await get(id)
    expect(halfway.count).toMatchObject({ state: 'counting', numbers: null })
    expect(halfway.count!.listed).toBeGreaterThan(0)
    expect(reasonOf(await confirm(id, halfway.count!.id))).toEqual([409, 'count_changed'])
    await drain(id, o())
    const c = await get(id)
    expect(c.count).toMatchObject({ id: first.count!.id, state: 'counted', listed: 4000, over: [] })
    const n = c.count!.numbers!
    expect(n).toMatchObject({
      files: 4000,
      copy: { files: 3880, bytes: 3880 * 800_000 },
      sizeUnknown: 0,
      gone: 0,
      leftOut: [
        { reason: 'unsupported_type', kind: 'picture', maxBytes: null, files: 90, bytes: 270 * MB },
        { reason: 'too_large', kind: null, maxBytes: 50 * MB, files: 30, bytes: 1800 * MB },
      ],
    })
    expect(n.types.map((t) => t.contentType).sort()).toEqual(['text/csv', 'text/markdown', 'text/plain'])
    expect(n.types.reduce((sum, t) => sum + t.files, 0)).toBe(3880)
    expect(n.copy.files + n.leftOut.reduce((sum, l) => sum + l.files, 0)).toBe(n.files)
    expect(n.copy.bytes + n.leftOut.reduce((sum, l) => sum + l.bytes, 0)).toBe(n.bytes)
    // nothing was read, nothing is here, nothing is said to be missing, and no hour starts it
    expect(served()).toEqual([])
    expect(await w.t.admin`select count(*)::int as n from knowledge_files where org_id = ${A} and status <> 'deleted'`).toEqual(before)
    expect([c.source.sync!.notCopied, c.source.fileCount]).toEqual([0, 0])
    w.clock.now += 3 * 3_600_000
    await due()
    expect(await nextJob(id)).toBeNull()

    server.forget()
    expect(choiceOf(await confirm(id, c.count!.id))).toMatchObject({ source: { state: 'active' }, count: null })
    expect(await audits('specs.knowledge.source_confirmed')).toEqual([{ project_id: project, kind: 'sharepoint', first: true, files: 3880, bytes: 3880 * 800_000, left_out: 120, gone: 0, filters: [], by: admin.userId }])
    // the list it has is what it copies
    await runJob((await nextJob(id))!, o())
    expect(listed()).toBe(0)
    expect((await files(id)).length).toBeGreaterThan(0)
    expect(reasonOf(await confirm(id, c.count!.id))).toEqual([409, 'nothing_to_confirm'])
    // no name, address or marker is in a log line
    const lines = JSON.stringify(log.lines)
    for (const word of ['Handbook', 'Documents', 'Rule 0', 'sharepoint.com', 'The handbook']) expect([word, lines.includes(word)]).toEqual([word, false])
  }, 120_000)

  test('all of a small library comes, in its folders, and is found; a draft that nobody published is counted with its reason and does not come', async () => {
    const drafts = site.library('Policies', { drafts: true })
    drafts.addFile('HR/Bands.md', '# Bands\n\nThe quokka of pay.')
    drafts.addFile('HR/Secret draft.md', 'Not for anyone yet.', { published: false })
    const { source } = choiceOf(await post((await placeAt('Handbook', 'Policies')).id), 201)
    await drain(source.id, o())
    const c = await get(source.id)
    expect(c.count!.numbers).toMatchObject({ files: 2, copy: { files: 1 }, leftOut: [{ reason: 'not_published', files: 1 }] })
    choiceOf(await confirm(source.id, c.count!.id))
    await drain(source.id, o())
    expect((await files(source.id)).map((f) => [f.name, f.folder, f.source_url?.startsWith('https://fabrikam.sharepoint.com/sites/handbook/')])).toEqual([['Bands.md', 'HR', true]])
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
    expect(c.count!.filters).toEqual({ types: ['text/markdown'], maxBytes: 1000, changedSince: since, leaveOut: [{ id: hr.id, name: 'Pay' }] })
    expect(c.filters).toEqual(c.count!.filters)
    expect(c.count!.numbers!.copy.files).toBe(2)
    expect(c.count!.numbers!.leftOut.map((l) => [l.reason, l.files, l.maxBytes]).sort()).toEqual([['filter_date', 1, null], ['filter_folder', 1, null], ['filter_size', 1, 1000], ['filter_type', 1, null]])

    const again = choiceOf(await change(c.source.id, { changedSince: day }))
    expect(again.count).toMatchObject({ state: 'counting', filters: { types: null, maxBytes: null, changedSince: day, leaveOut: [] } })
    expect(again.count!.id).not.toBe(c.count!.id)
    // the numbers the person had read are of another choice
    expect(reasonOf(await confirm(c.source.id, c.count!.id))).toEqual([409, 'count_changed'])
    await drain(c.source.id, o())
    const last = await get(c.source.id)
    expect(last.count!.numbers).toMatchObject({ files: 6, copy: { files: 6 }, leftOut: [] })
    choiceOf(await confirm(c.source.id, last.count!.id))
    await drain(c.source.id, o())
    expect(await files(c.source.id)).toHaveLength(6)
    expect((await audits('specs.knowledge.source_confirmed'))[0]).toMatchObject({ files: 6, filters: ['changed_since'] })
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
    for (const body of [{ filters: { types: [] } }, { filters: { types: ['image/heic'] } }, { filters: { maxBytes: 0 } }, { filters: { changedSince: 'yesterday' } }, { name: '' }, { name: '  ' }, { filters: { leaveOut: Array.from({ length: 101 }, () => 'x') } }]) {
      expect([JSON.stringify(body).slice(0, 60), (await post(documents.id, body as never)).status]).toEqual([JSON.stringify(body).slice(0, 60), 400])
    }
    expect(reasonOf(await post((await placeAt('Handbook')).id))).toEqual([409, 'place_gone'])
    expect(await w.t.admin`select 1 from knowledge_sources where org_id = ${A}`).toHaveLength(0)
  })

  test('the same place twice in one project is refused, a folder of it and another project are not', async () => {
    library.addFile('HR/Leave.md', 'leave')
    const first = await counted()
    expect(reasonOf(await post((await pick()).id, { name: 'Once more' }))).toEqual([409, 'place_taken'])
    expect((await post((await pick('HR')).id, { name: 'A folder of it' })).status).toBe(201)
    expect((await post((await pick()).id, { projectId: null })).status).toBe(201)
    // the name is taken in the project
    const other = site.library('Archive')
    other.addFile('a.md', 'a')
    const r = await post((await placeAt('Handbook', 'Archive')).id)
    expect([r.status, (r.body as { error: { code: string } }).error.code]).toEqual([409, 'name_taken'])
    expect(first.count!.state).toBe('counted')
  })

  test('the same request twice makes one source', async () => {
    library.addFile('a.md', 'a')
    const body = { projectId: project, placeId: (await pick()).id, name: 'Once', filters: {} }
    const key = { 'idempotency-key': crypto.randomUUID() }
    const url = `${base()}/knowledge-connections/${connectionId}/sources`
    const [one, two] = [await app.call(admin, 'POST', url, body, key), await app.call(admin, 'POST', url, body, key)]
    expect([one.status, two.status, choiceOf(two, 201).source.id]).toEqual([201, 201, choiceOf(one, 201).source.id])
    expect(reasonOf(await app.call(admin, 'POST', url, body))).toEqual([409, 'place_taken'])
  })
})

describe('nobody confirms', () => {
  test('discarded: the source is gone, and nothing of it was ever here', async () => {
    library.addFile('a.md', 'a')
    const c = await counted()
    expect((await app.call(admin, 'DELETE', choiceUrl(c.source.id))).status).toBe(204)
    expect((await app.call(admin, 'GET', choiceUrl(c.source.id))).status).toBe(404)
    expect(await w.t.admin`select 1 from knowledge_sources where id = ${c.source.id}`).toHaveLength(0)
    expect(await audits('specs.knowledge.source_deleted')).toMatchObject([{ project_id: project, kind: 'sharepoint', files: 0 }, ...(await audits('specs.knowledge.source_deleted')).slice(1)])
  })

  test('discarded while it is counted: the job that lists ends quietly', async () => {
    library.fill({ files: 600 })
    const { source } = choiceOf(await post((await pick()).id), 201)
    await runJob((await nextJob(source.id))!, o())
    const job = (await nextJob(source.id))!
    expect((await app.call(admin, 'DELETE', choiceUrl(source.id))).status).toBe(204)
    expect(await runJob(job, o())).toBe('skipped')
  })

  test('a day without an answer: the count is over and cannot be confirmed, and the source can be counted again', async () => {
    library.addFile('a.md', 'a')
    const c = await counted()
    w.clock.now += 23 * 3_600_000
    await due()
    expect((await get(c.source.id)).count!.state).toBe('counted')
    w.clock.now += 2 * 3_600_000
    await due()
    const over = await get(c.source.id)
    expect(over.count).toMatchObject({ id: c.count!.id, state: 'over', errorCode: 'count_over' })
    expect(over.source.sync!.notCopied).toBe(0)
    expect(reasonOf(await confirm(c.source.id, c.count!.id))).toEqual([409, 'count_changed'])
    choiceOf(await change(c.source.id, {}))
    await drain(c.source.id, o())
    const again = await get(c.source.id)
    expect(choiceOf(await confirm(c.source.id, again.count!.id)).source.state).toBe('active')
  })

  test('a place that is removed while it is counted: the count failed with that reason, and nothing is copied', async () => {
    library.fill({ files: 600, perFolder: 20 })
    const { source } = choiceOf(await post((await pick()).id), 201)
    await runJob((await nextJob(source.id))!, o())
    graph.removeSite('/sites/handbook')
    await drain(source.id, o())
    const c = await get(source.id)
    expect(c.count).toMatchObject({ state: 'failed', numbers: null })
    expect(['place_gone', 'unauthorized']).toContain(c.count!.errorCode!)
    expect(reasonOf(await confirm(source.id, c.count!.id))).toEqual([409, 'count_changed'])
    expect(await files(source.id)).toEqual([])
    // nobody is told that a source fails which nobody confirmed
    expect(await w.t.admin`select failed_runs from knowledge_sources where id = ${source.id}`).toEqual([{ failed_runs: 0 }] as never)
    expect((await app.call(admin, 'DELETE', choiceUrl(source.id))).status).toBe(204)
  })

  test('a file, and then the whole place, that goes between the count and the copy', async () => {
    library.addFile('a.md', 'a')
    library.addFile('b.md', 'b')
    const c = await counted()
    library.remove('a.md')
    choiceOf(await confirm(c.source.id, c.count!.id))
    await drain(c.source.id, o())
    expect((await files(c.source.id)).map((f) => f.name)).toEqual(['b.md'])
    expect((await get(c.source.id)).source.sync!.notCopied).toBe(1)

    await clearSources()
    const d = await counted()
    graph.removeSite('/sites/handbook')
    choiceOf(await confirm(d.source.id, d.count!.id))
    await drain(d.source.id, o())
    expect(await files(d.source.id)).toEqual([])
    // each file is gone when it is read, and the next run says that the place is
    expect((await get(d.source.id)).source.sync?.run).toMatchObject({ state: 'done', counts: { added: 0, leftOut: 1 } })
    await start(d.source.id)
    await drain(d.source.id, o())
    expect((await get(d.source.id)).source.sync?.run).toMatchObject({ state: 'failed' })
  })
})

describe('limits', () => {
  test('more files than a source may have: it cannot start, says how many it found, and a narrower choice can', async () => {
    library.fill({ files: 30, perFolder: 10 })
    library.addFile('HR/Leave.md', 'leave')
    const small = { sourceMaxFiles: 20 }
    const limited = await serviceWith({}, small)
    const c = await counted('', {}, o(small))
    const seen = choiceOf(await limited.call(admin, 'GET', choiceUrl(c.source.id)))
    expect(seen.count).toMatchObject({ state: 'counted', numbers: { files: 31 }, over: [{ limit: 'files', max: 20, found: 31 }] })
    const r = await confirm(c.source.id, c.count!.id, limited)
    expect([r.status, (r.body as { error: { code: string; details: unknown } }).error]).toMatchObject([422, { code: 'limit_reached', details: { limit: 'knowledge_source_files', max: 20, found: 31 } }])
    expect(await nextJob(c.source.id)).toBeNull()
    expect(served()).toEqual([])
    choiceOf(await change(c.source.id, { maxBytes: 5 }, limited))
    await drain(c.source.id, o(small))
    const fits = choiceOf(await limited.call(admin, 'GET', choiceUrl(c.source.id)))
    expect(fits.count!.over).toEqual([])
    choiceOf(await confirm(c.source.id, fits.count!.id, limited))
    await drain(c.source.id, o(small))
    expect((await files(c.source.id)).map((f) => f.name)).toEqual(['Leave.md'])
  })

  test('more bytes than a source may have, and more than the organisation has room for', async () => {
    library.fill({ files: 10, size: 1000 })
    const limited = await serviceWith({}, { sourceMaxBytes: 9_999 })
    const c = await counted()
    expect(choiceOf(await limited.call(admin, 'GET', choiceUrl(c.source.id))).count!.over).toEqual([{ limit: 'bytes', max: 9_999, found: 10_000 }])
    expect((await confirm(c.source.id, c.count!.id, limited)).status).toBe(422)
    const full = await serviceWith()
    const policy = { check: async () => ({ allowed: false, resource: 'storage_bytes', limit: 100, used: 100, resetsAt: null }) }
    const spent = w.app({ deps: { ...full.deps, usage: { ...full.deps.usage, quotas: Object.assign(Object.create(full.deps.usage.quotas), { storagePolicy: () => policy }) } } })
    const r = await confirm(c.source.id, c.count!.id, spent)
    expect([r.status, (r.body as { error: { code: string } }).error.code]).toEqual([402, 'quota_exceeded'])
    expect((await get(c.source.id)).count!.state).toBe('counted')
    expect((await confirm(c.source.id, c.count!.id)).status).toBe(200)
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
    for (let i = 0; i < PLACE_COUNTS_PER_ORG_HOUR; i++) await store.hit(`specs.knowledge_places.counts:${A}`, PLACE_COUNTS_PER_ORG_HOUR, 3600)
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
    const c = choiceOf(await change(id, { leaveOut: [hr.id] }))
    expect(c).toMatchObject({ source: { state: 'active' }, filters: { leaveOut: [] }, count: { state: 'counting', filters: { leaveOut: [{ id: hr.id, name: 'HR' }] } } })
    // one at a time
    await drain(id, o())
    const n = await get(id)
    expect(n.count!.numbers).toMatchObject({ files: 3, copy: { files: 1 }, gone: 2, leftOut: [{ reason: 'filter_folder', files: 2 }] })
    expect((await files(id)).every((f) => f.source_state === 'current')).toBe(true)
    expect(n.source.sync!.notCopied).toBe(0)

    // no: all goes on as before
    expect((await app.call(admin, 'DELETE', choiceUrl(id))).status).toBe(204)
    expect(await get(id)).toMatchObject({ source: { state: 'active' }, filters: { leaveOut: [] }, count: null })
    library.addFile('HR/d.md', 'd')
    w.clock.now += 3_600_000
    expect(await start(id)).toMatchObject({ kind: 'full' })
    await drain(id, o())
    await converted(id)
    expect((await files(id)).map((f) => `${f.name} ${f.source_state}`).sort()).toEqual(['a.md current', 'b.md current', 'c.md current', 'd.md current'])

    // yes: the person saw how many go, so no question comes after it
    choiceOf(await change(id, { leaveOut: [hr.id] }))
    await drain(id, o())
    const yes = await get(id)
    expect(yes.count!.numbers!.gone).toBe(3)
    choiceOf(await confirm(id, yes.count!.id))
    await drain(id, o())
    expect(await get(id)).toMatchObject({ filters: { leaveOut: [{ name: 'HR' }] }, count: null, source: { sync: { withdrawal: null } } })
    expect((await files(id)).filter((f) => f.source_state === 'withdrawn').map((f) => f.name).sort()).toEqual(['b.md', 'c.md', 'd.md'])
    expect((await audits('specs.knowledge.source_confirmed'))[0]).toMatchObject({ first: false, gone: 3, filters: ['leave_out'] })
  })

  test('other filters that nobody confirms in a day: all stays as it was, and the last sync that is told is the one before', async () => {
    library.addFile('a.md', 'a')
    const id = await copied()
    const before = (await get(id)).source.sync!.run!
    expect(before).toMatchObject({ state: 'done', counts: { added: 1 } })
    choiceOf(await change(id, { types: ['application/pdf'] }))
    await drain(id, o())
    expect((await get(id)).source.sync!.run!.state).toBe('counted')
    w.clock.now += 25 * 3_600_000
    // the source's own sync of this hour comes later
    await w.t.admin`update knowledge_sources set next_sync_at = ${new Date(w.clock.now + 3_600_000)} where id = ${id}`
    await due()
    const after = await get(id)
    expect(after).toMatchObject({ source: { state: 'active' }, filters: { types: null }, count: { state: 'over', filters: { types: ['application/pdf'] } } })
    expect(after.source.sync!.run!).toEqual(before)
    expect((await files(id)).map((f) => f.source_state)).toEqual(['current'])
  })

  test('while it is synced its filters wait; without its connection they cannot change', async () => {
    library.fill({ files: 600 })
    const id = await copied()
    w.clock.now += 3_600_000
    await start(id)
    expect(reasonOf(await change(id, {}))).toEqual([409, 'sync_open'])
    await drain(id, o())
    expect((await app.call(owner, 'POST', `${base()}/knowledge-connections/${connectionId}/pause`)).status).toBe(200)
    expect(reasonOf(await change(id, {}))).toEqual([409, 'connection_paused'])
  })

  test('copying from one place ends: its files stay, or go; the other sources of the connection go on', async () => {
    library.addFile('HR/b.md', 'b')
    library.addFile('Ops/c.md', 'c')
    const [hr, ops] = [await copied('HR', { name: 'HR' }), await copied('Ops', { name: 'Ops' })]
    const leave = (id: string, copies?: string) => app.call(admin, 'DELETE', `${base()}/knowledge-sources/${id}/place${copies ? `?copies=${copies}` : ''}`)
    expect((await leave(hr)).status).toBe(400)
    expect((await leave(hr, 'keep')).status).toBe(204)
    expect(await get(hr)).toMatchObject({ connectionId: null, source: { state: 'disconnected' } })
    expect((await files(hr)).map((f) => [f.name, f.source_state])).toEqual([['b.md', 'current']])
    expect(reasonOf(await change(hr, {}))).toEqual([409, 'disconnected'])
    expect(reasonOf(await leave(hr, 'keep'))).toEqual([409, 'disconnected'])
    expect((await get(ops)).source.state).toBe('active')
    expect((await leave(ops, 'delete')).status).toBe(204)
    expect((await app.call(admin, 'GET', choiceUrl(ops))).status).toBe(404)
    expect((await connection()).state).toBe('ok')
  })

  test('a source nobody confirmed goes with its connection', async () => {
    library.addFile('a.md', 'a')
    const c = await counted()
    expect((await app.call(admin, 'DELETE', `${base()}/knowledge-connections/${connectionId}?copies=keep`)).status).toBeLessThan(300)
    expect(await w.t.admin`select 1 from knowledge_sources where id = ${c.source.id}`).toHaveLength(0)
  })
})

describe('who may', () => {
  test('Owners and Admins; an Editor and a Viewer get 403, another organisation 404, and nobody 401', async () => {
    library.addFile('a.md', 'a')
    const place = await pick()
    const c = await counted()
    const asks: Array<[string, string, unknown?]> = [
      ['GET', placesUrl()],
      ['POST', placesUrl(), { address: site.address }],
      ['POST', `${base()}/knowledge-connections/${connectionId}/sources`, { projectId: null, placeId: place.id, name: 'Mine', filters: {} }],
      ['GET', choiceUrl(c.source.id)],
      ['PUT', choiceUrl(c.source.id), { filters: {} }],
      ['POST', choiceUrl(c.source.id, '/confirm'), { countId: c.count!.id }],
      ['DELETE', choiceUrl(c.source.id)],
      ['DELETE', `${base()}/knowledge-sources/${c.source.id}/place?copies=delete`],
    ]
    for (const [method, url, body] of asks) {
      const key = url.endsWith('/sources') ? { 'idempotency-key': crypto.randomUUID() } : {}
      const by = async (who: Person | null) => (await app.call(who, method, url, body, key)).status
      expect([method, url.split('?')[0], await by(P.editor), await by(P.viewer), await by(P.outsider), await by(null)]).toEqual([method, url.split('?')[0], 403, 403, 404, 401])
      // the same ids under the outsider's own organisation
      expect((await app.call(P.outsider, method, url.replace(A, B), body, key)).status).toBe(404)
    }
    expect((await get(c.source.id)).count!.id).toBe(c.count!.id)
    // an Owner may, too
    expect((await confirm(c.source.id, c.count!.id, app, owner)).status).toBe(200)
  })

  test("a project of another organisation and an archived one answer 404; a script's source has no choice", async () => {
    library.addFile('a.md', 'a')
    const place = await pick()
    expect((await post(place.id, { projectId: Bun.randomUUIDv7() })).status).toBe(404)
    const c = await counted()
    await w.t.admin`update spec_projects set archived_at = now() where id = ${project}`
    expect((await post(place.id, { name: 'Other' })).status).toBe(404)
    expect((await confirm(c.source.id, c.count!.id)).status).toBe(404)
    await w.t.admin`update spec_projects set archived_at = null where id = ${project}`
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name) values (${id}, ${A}, ${project}, 'api', 'A script')`
    expect((await app.call(admin, 'GET', choiceUrl(id))).status).toBe(404)
  })

  test('switched off: nothing can be chosen, counted or confirmed, and a count can be discarded; without connections no list either', async () => {
    library.addFile('a.md', 'a')
    const place = await pick()
    const c = await counted()
    const flagOf = (r: { status: number; body: unknown }) => [r.status, (r.body as { error?: { details?: { flag?: string } } } | null)?.error?.details?.flag]
    const off = await serviceWith({ 'specs.knowledge_places': { enabled: true } })
    for (const r of [await off.call(admin, 'GET', placesUrl()), await off.call(admin, 'POST', placesUrl(), { address: site.address }), await post(place.id, {}, admin, off), await change(c.source.id, {}, off), await confirm(c.source.id, c.count!.id, off)]) {
      expect(flagOf(r)).toEqual([403, 'specs.knowledge_places'])
    }
    expect((await off.call(admin, 'GET', choiceUrl(c.source.id))).status).toBe(200)
    expect((await off.call(admin, 'DELETE', choiceUrl(c.source.id))).status).toBe(204)
    const stopped = await serviceWith({ 'specs.knowledge_connections': { enabled: false } })
    for (const r of [await stopped.call(admin, 'GET', placesUrl()), await stopped.call(admin, 'POST', placesUrl(), { address: site.address }), await post(place.id, {}, admin, stopped)]) expect(flagOf(r)).toEqual([403, 'specs.knowledge_connections'])
  })
})
