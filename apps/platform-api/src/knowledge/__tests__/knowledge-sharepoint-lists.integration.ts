/**
 * SRC-14 (#917) against PostgreSQL and the made-up Microsoft (`test/fakes/fake-graph.ts`, `fake-graph-lists.ts`), over
 * HTTP: a SharePoint list and the pages of a site as sources, chosen, counted, copied and read as people do it.
 *
 * - What a site offers: its libraries, its pages and its lists with their numbers; what an app may not read is not there.
 * - A list of 300 countries is found by one country, with the row's values under their headings.
 * - Changed rows are one version for a run; nothing changed is two short questions. New columns, a new name, a new row.
 * - A long list is several files, and a change touches one; a list that is too long is left out with its reason.
 * - A page gives its text and names the rest; drafts are not copied, and a page that is being edited keeps its copy.
 * - What goes: rows, the list, a page, a right, a marker that is too old. Filters, twins, the audit log and the log lines.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { KnowledgePlace, KnowledgePlaces, KnowledgeSearchResult, KnowledgeSource, KnowledgeSourceChoice, KnowledgeSourcePreview } from '@nexgile/platform-client'
import { TITLE, type FakeColumn, type FakeList } from '../../../test/fakes/fake-graph-lists.ts'
import type { Person, WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { LIST_ROWS_MAX, ROWS_PER_FILE } from '../connectors/sharepoint-lists.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { APP, closeGraphWorld, connections, connectionId, freshGraph, graph, graphDeps, library, openGraphWorld, server, site } from './graph-world.ts'
import { A, clearSources, drain, files, lastRun, log, MANY, now, P, project, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

let app: WorldApp
let flags: FlagService

beforeAll(async () => {
  await openGraphWorld('klists')
  flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(Object.entries({ 'specs.knowledge_connected_sources': { enabled: true, percent: 100 } }))), logger: log.logger })
  await flags.start()
  app = w.app({ deps: { flags, knowledgeConnections: connections, logger: log.logger, rateLimitStore: new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 }) } })
}, 120_000)
afterAll(async () => {
  flags?.stop()
  await closeGraphWorld()
})
beforeEach(async () => {
  w.clock.now += 3_600_000
  await clearSources()
  await freshGraph()
  log.lines.length = 0
})
afterEach(() => server.clearFaults())

const o = () => ({ deps: graphDeps(), options: MANY })
const base = () => `/api/v1/orgs/${A}`
const text = { allowMultipleLines: false }
const COUNTRIES: FakeColumn[] = [
  { ...TITLE, displayName: 'Country' },
  { name: 'Limit', displayName: 'Order limit', currency: { locale: 'de-DE' } },
  { name: 'Since', displayName: 'Valid since', dateTime: { displayAs: 'default', format: 'dateOnly' } },
  { name: 'State', displayName: 'State', choice: { allowTextEntry: false, choices: ['Open', 'Closed'], displayAs: 'dropDownMenu' } },
  { name: 'Region', displayName: 'Region', lookup: { allowMultipleValues: false, allowUnlimitedLength: false, columnName: 'Title', listId: 'x' } },
  { name: 'Owner', displayName: 'Responsible', personOrGroup: { allowMultipleSelection: false, chooseFromType: 'peopleOnly', displayAs: 'nameWithPresence' } },
  { name: 'Photo', displayName: 'Flag', thumbnail: {} },
]

const call = (who: Person | null, method: string, path: string, body?: object) => app.call(who, method, `${base()}${path}`, body, body && 'choice' in body ? { 'idempotency-key': crypto.randomUUID() } : {})
async function list(within?: string): Promise<KnowledgePlace[]> {
  const all: KnowledgePlace[] = []
  let cursor: string | null = null
  do {
    const got = await call(P.admin, 'GET', `/knowledge-connections/${connectionId}/places?${new URLSearchParams({ kind: 'place', ...(within ? { in: within } : {}), ...(cursor ? { cursor } : {}) })}`)
    expect([got.status, got.text]).toEqual([200, got.text])
    all.push(...(got.body as unknown as KnowledgePlaces).places)
    cursor = (got.body as unknown as KnowledgePlaces).nextCursor
  } while (cursor)
  return all
}
const inSite = async (name = 'Handbook') => list((await list()).find((p) => p.name === name)!.id)
const placeOf = async (name: string) => {
  const place = (await inSite()).find((p) => p.name === name)
  if (!place) throw new Error(`there is no ${name} to choose`)
  return place
}
const count = (place: string, more: object = {}, who: Person | null = P.admin) => call(who, 'POST', `/knowledge-connections/${connectionId}/sources`, { projectId: project, choice: { place }, ...more })
const previewOf = (r: { status: number; text: string; body: unknown }): KnowledgeSourcePreview => {
  if (r.status >= 300) throw new Error(`answered ${r.status} ${r.text}`)
  return (r.body as { preview: KnowledgeSourcePreview }).preview
}
async function counted(name: string): Promise<KnowledgeSourcePreview> {
  const { sourceId } = previewOf(await count((await placeOf(name)).id))
  await drain(sourceId, o())
  return previewOf(await call(P.admin, 'GET', `/knowledge-sources/${sourceId}/preview`))
}
/** Chosen, counted, started, copied and read. */
async function copied(name: string): Promise<string> {
  const { sourceId } = await counted(name)
  await go(sourceId)
  return sourceId
}
/** Starts what was counted, and lets it copy and be read. */
async function go(sourceId: string): Promise<void> {
  const started = await call(P.admin, 'POST', `/knowledge-sources/${sourceId}/start`, { readers: { rule: 'everyone', confirmed: true } })
  expect([started.status, started.text]).toEqual([200, started.text])
  await drain(sourceId, o())
  await convert(sourceId)
}
async function convert(sourceId: string): Promise<void> {
  const ingest = createIngestHandler({ objects: w.deps.objects, extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }), config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink }, conversionPlaces(() => 2), { synced: true })
  const rows = (await w.t.admin`select f.id, max(v.version)::int as version from knowledge_files f join knowledge_versions v on v.file_id = f.id where f.source_id = ${sourceId} and f.status = 'processing' group by f.id`) as Array<{ id: string; version: number }>
  for (const f of rows) expect(await ingest({ fileId: f.id, version: f.version }, { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now })).toBe('ready')
}
/** The source's next run, an hour later. */
async function again(id: string, opts: { full?: boolean } = {}) {
  w.clock.now += 3_600_000
  server.forget()
  const { run } = await sync(id, o(), opts)
  await convert(id)
  return run
}
const search = async (q: string) => ((await call(P.viewer, 'GET', `/spec-projects/${project}/knowledge/search?q=${encodeURIComponent(q)}`)).body as unknown as KnowledgeSearchResult).hits
/** The bytes of a file's current version, and how many versions it has. */
async function stored(sourceId: string, name: string) {
  const [row] = (await w.t.admin`
    select v.object_id as object, v.version, v.source_modified_by as by from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version
    where f.source_id = ${sourceId} and f.name = ${name} and f.status <> 'deleted'`) as Array<{ object: string; version: number; by: string | null }>
  if (!row) throw new Error(`there is no file ${name}`)
  return { version: row.version, by: row.by, text: await new Response(await w.deps.objects.read(A, row.object)).text() }
}
const notCopied = async (sourceId: string) => ((await call(P.admin, 'GET', `/knowledge-sources/${sourceId}/not-copied`)).body as { items: Array<{ name: string; reason: string }> }).items.map((i) => `${i.name}: ${i.reason}`)
const asked = () => server.seen.filter((s) => s.host === 'graph.microsoft.com').map((s) => s.path.replace(/^\/v1\.0\/sites\/[^/]+/, '').replace(/\?.*$/, ''))
const state = async (sourceId: string) => (await files(sourceId)).map((f) => `${f.source_state === 'withdrawn' ? '-' : ''}${f.name}`).sort()

/** 300 made-up countries. */
function countries(rows = 300): FakeList {
  const mia = graph.person('Mia Member', 'mia@fabrikam.test')
  const made = site.list('Countries', { columns: COUNTRIES, description: 'How much may be ordered from where.' })
  made.fill(rows, (i) => ({ Title: `Landia ${i + 1}`, Limit: 100 + i, Since: '2026-03-31T22:00:00Z', State: i % 2 ? 'Open' : 'Closed', Region: { id: 1, value: 'North | East' }, Owner: mia, Photo: '{"fileName":"flag.png"}' }))
  return made
}

describe('what a site offers', () => {
  test('its libraries, then its pages and its lists with their numbers; neither catalogs nor hidden lists', async () => {
    countries()
    site.list('Suppliers', { columns: [TITLE] }).fill(1_200, (i) => ({ Title: `S${i}` }))
    site.list('Nothing yet')
    site.list('Site Assets', { template: 'documentLibrary' })
    site.list('Master Pages', { template: 'masterPageCatalog' })
    site.list('Secret', { hidden: true })
    for (const title of ['Home', 'Leave']) site.page(title)
    expect((await inSite()).map((p) => [p.kind, p.name, p.holds, p.reason])).toEqual([
      ['library', 'Documents', undefined, null],
      ['pages', 'Site pages', { count: 2, more: false }, null],
      ['list', 'Countries', { count: 300, more: false }, null],
      ['list', 'Suppliers', { count: 1000, more: true }, null],
      ['list', 'Nothing yet', { count: 0, more: false }, null],
    ])
    // nothing is in a list or in the pages that could be chosen alone
    for (const name of ['Countries', 'Site pages']) expect((await call(P.admin, 'GET', `/knowledge-connections/${connectionId}/places?kind=place&in=${encodeURIComponent((await placeOf(name)).id)}`)).status).toBe(400)
  })

  test('more libraries and lists than one answer holds: every one comes once', async () => {
    for (let i = 0; i < 230; i++) site.library(`Library ${i}`)
    for (let i = 0; i < 210; i++) site.list(`List ${i}`)
    const names = (await inSite()).map((p) => p.name)
    expect([names.length, new Set(names).size]).toEqual([441, 441])
  })

  test('an app that may not read pages, or one list, is offered the rest', async () => {
    countries(3).close()
    site.list('Suppliers').addRow({ Title: 'S1' })
    site.page('Home')
    site.closePages()
    // the closed list is there by its name, without a number: a right that comes later opens it
    expect((await inSite()).map((p) => [p.name, p.holds?.count])).toEqual([['Documents', undefined], ['Countries', undefined], ['Suppliers', 1]])
    const refused = await count((await placeOf('Countries')).id)
    expect([refused.status, refused.text.includes('no_access')]).toEqual([400, true])
    server.fail({ path: '/lists' }, { kind: 'status', status: 403 })
    expect((await inSite()).map((p) => p.name)).toEqual(['Documents'])
  })

  test('a list of a site the connection does not have, a made-up id, and a library behind a list: refused', async () => {
    const other = graph.site('/sites/people', 'People')
    other.grant(APP, 'read')
    const salaries = other.list('Salaries')
    const id = (kind: string, ...parts: string[]) => [kind, ...parts.map(encodeURIComponent)].join('/')
    for (const place of [id('list', other.id, salaries.id), id('list', site.id, salaries.id), id('list', site.id, 'nothing'), id('list', site.id), id('pages', other.id), id('pages', site.id, 'x'), id('site', site.id)]) {
      const r = await count(place)
      expect([place.split('/')[0], r.status]).toEqual([place.split('/')[0]!, 400])
    }
  })
})

describe('a list', () => {
  test('300 countries: one file, found by one country, with the values of its row under their headings', async () => {
    countries()
    const preview = await counted('Countries')
    expect(preview).toMatchObject({ state: 'counted', found: 1, name: 'Handbook - Countries', leftOut: [], files: [{ contentType: 'text/markdown', files: 1 }], choice: { place: { kind: 'list', names: ['Handbook', 'Countries'], url: `${site.address}/Lists/Countries` } } })
    await call(P.admin, 'DELETE', `/knowledge-sources/${preview.sourceId}/preview`)
    const id = await copied('Countries')
    expect(await state(id)).toEqual(['Countries.md'])
    const { text, by } = await stored(id, 'Countries.md')
    expect(text).toContain('# Countries\n\nHow much may be ordered from where.\n')
    expect(text).toContain('| ID | Country | Order limit (currency of de-DE) | Valid since | State | Region | Responsible |')
    expect(text).toContain('| 211 | Landia 211 | 310 | 2026-04-01 | Closed | North \\| East | MM |')
    expect(text).toContain('Not included: the column "Flag".')
    expect(text).not.toContain('Mia')
    expect(by).toBe('System Account')
    // what is found has the row, and the headings over it
    for (const id of [1, 137, 211, 300]) {
      const [found] = await search(`"Landia ${id}"`)
      expect(found!.name).toBe('Countries.md')
      expect(found!.snippet).toContain('| ID | Country | Order limit')
      expect(found!.snippet).toContain(`| ${id} | Landia ${id} | ${99 + id} |`)
    }
  })

  test('many changed rows are one version for the run; with nothing changed the list is not read, and no rows are listed', async () => {
    const made = countries()
    const id = await copied('Countries')
    expect(await again(id)).toMatchObject({ kind: 'changes', state: 'done', listed: 0 })
    expect(asked()).toEqual([`/lists/${made.id}`, `/lists/${made.id}/columns`, `/lists/${made.id}/items/delta`])
    for (let row = 1; row <= 40; row++) made.changeRow(row, { Limit: 9_000 + row })
    made.addRow({ Title: 'Newland', Limit: 1 }, graph.person('Eddie Editor', 'eddie@fabrikam.test'))
    made.removeRow(300)
    expect(await again(id)).toMatchObject({ kind: 'changes', listed: 1, changed: 1, added: 0 })
    const { version, text, by } = await stored(id, 'Countries.md')
    expect([version, by]).toEqual([2, 'Eddie Editor'])
    expect(text).toContain('| 40 | Landia 40 | 9040 |')
    expect(text).toContain('| 301 | Newland | 1 |')
    expect(text).not.toContain('Landia 300 ')
    expect((await search('Newland'))[0]!.name).toBe('Countries.md')
    // a full listing finds the same version
    expect(await again(id, { full: true })).toMatchObject({ kind: 'full', listed: 1, unchanged: 1 })
  })

  test('a new column, another heading and another name of the list come with the next run, though no row changed', async () => {
    const made = countries(5)
    const id = await copied('Countries')
    made.setColumns([...COUNTRIES, { name: '_x00dc_bersicht', displayName: 'Übersicht', text }])
    expect(await again(id)).toMatchObject({ changed: 1 })
    expect((await stored(id, 'Countries.md')).text).toContain('| Responsible | Übersicht |')
    made.rename('Länder')
    expect(await again(id)).toMatchObject({ changed: 1 })
    expect(await state(id)).toEqual(['Länder.md'])
  })

  test('folders of a list are no rows, and an empty list is left out until it has one', async () => {
    const made = site.list('Rules')
    made.addFolder('2026')
    const preview = await counted('Rules')
    expect(preview).toMatchObject({ files: [], leftOut: [{ reason: 'empty_file', files: 1 }] })
    await go(preview.sourceId)
    made.addRow({ Title: 'Knock first' })
    expect(await again(preview.sourceId)).toMatchObject({ added: 1 })
    expect((await stored(preview.sourceId, 'Rules.md')).text).toContain('| 2 | Knock first |')
  })

  test('a long list is a file for each two thousand IDs; a change touches one of them, and rows that go take a file along', async () => {
    const made = site.list('Suppliers')
    made.fill(ROWS_PER_FILE * 2 + 5, (i) => ({ Title: `Supplier ${i + 1}` }))
    const id = await copied('Suppliers')
    const [one, two, three] = ['Suppliers (IDs 1 to 2000).md', 'Suppliers (IDs 2001 to 4000).md', 'Suppliers (IDs 4001 to 6000).md'] as const
    expect(await state(id)).toEqual([one, two, three])
    expect((await stored(id, two)).text).toContain('| 2001 | Supplier 2001 |')
    expect((await stored(id, two)).text).not.toMatch(/^\| (2000|4001) \|/m)
    // the rows were read once for all three
    const pages = asked().filter((path) => path.endsWith('/items'))
    expect(pages.length).toBeLessThan(ROWS_PER_FILE * 3 / 1000 + 4)

    made.changeRow(3_000, { Title: 'Renamed' })
    expect(await again(id)).toMatchObject({ kind: 'changes', listed: 3, changed: 1, unchanged: 2 })
    expect([(await stored(id, one)).version, (await stored(id, two)).version]).toEqual([1, 2])

    for (let row = 4_001; row <= 4_005; row++) made.removeRow(row)
    expect(await again(id)).toMatchObject({ withdrawn: 1 })
    expect(await state(id)).toEqual([`-${three}`, one, two].sort())
    const [gone] = (await w.t.admin`select withdrawn_reason as why from knowledge_files where source_id = ${id} and source_state = 'withdrawn'`) as Array<{ why: string | null }>
    expect(gone!.why).toBeNull()

    // the first rows can all go while the others stay, and the file with the list's own id goes with them
    for (let row = 1; row <= 2_000; row++) made.removeRow(row)
    made.fill(5, (i) => ({ Title: `Late ${i + 1}` }))
    expect(await again(id)).toMatchObject({ withdrawn: 1 })
    expect(await state(id)).toEqual([`-${one}`, two, three].sort())
  })

  test('a list that grows over two thousand rows keeps its file for the first of them', async () => {
    const made = site.list('Suppliers')
    made.fill(ROWS_PER_FILE, (i) => ({ Title: `Supplier ${i + 1}` }))
    const id = await copied('Suppliers')
    const [before] = await files(id)
    made.addRow({ Title: 'One more' })
    expect(await again(id)).toMatchObject({ added: 1, unchanged: 0, changed: 1, withdrawn: 0 })
    expect((await files(id)).find((f) => f.name === 'Suppliers (IDs 1 to 2000).md')!.id).toBe(before!.id)
    made.removeRow(ROWS_PER_FILE + 1)
    expect(await again(id)).toMatchObject({ withdrawn: 1 })
    expect(await state(id)).toEqual(['-Suppliers (IDs 2001 to 4000).md', 'Suppliers.md'])
  })

  test('above the limit of rows a list is left out with its reason; one that grew keeps its copy, and comes back when it is shorter', async () => {
    const made = site.list('Log')
    made.fill(LIST_ROWS_MAX + 1, (i) => ({ Title: `Line ${i + 1}` }))
    const preview = await counted('Log')
    expect(preview).toMatchObject({ files: [], leftOut: [{ reason: 'too_many_rows', files: 1 }] })
    await go(preview.sourceId)
    const id = preview.sourceId
    expect(await notCopied(id)).toEqual(['Log.md: too_many_rows'])
    made.removeRow(1)
    expect(await again(id)).toMatchObject({ kind: 'full', added: 11 })
    made.addRow({ Title: 'Too much' })
    expect(await again(id)).toMatchObject({ kind: 'changes', left_out: 1 })
    expect(await notCopied(id)).toEqual(['Log.md: too_many_rows'])
    const [first] = (await files(id)).filter((f) => f.source_state === 'current')
    expect(first!.name).toBe('Log (IDs 1 to 2000).md')
  }, 180_000)

  test('a marker that is too old: everything is listed again, and nothing is read again', async () => {
    const made = countries(20)
    const id = await copied('Countries')
    made.expireMarkers()
    w.clock.now += 3_600_000
    server.forget()
    await sync(id, o())
    await drain(id, o())
    expect(await lastRun(id)).toMatchObject({ kind: 'full', state: 'done', listed: 1, unchanged: 1 })
    expect(asked()).not.toContain(`/lists/${made.id}/items`)
  })

  test('a list that is closed to the app or gone: the run says so, and the copy stays as it is', async () => {
    const made = countries(20)
    const id = await copied('Countries')
    made.close()
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    made.close(false)
    expect(await again(id)).toMatchObject({ state: 'done' })
    server.fail({ path: `/lists/${made.id}` }, { kind: 'status', status: 404 })
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'place_gone' })
    expect(await state(id)).toEqual(['Countries.md'])
  })

  test('nothing can be left out of a list, the same list twice is refused, and what is recorded names neither', async () => {
    countries(3)
    const place = (await placeOf('Countries')).id
    const filtered = await count(place, { filters: { maxBytes: 5 } })
    expect([filtered.status, filtered.text.includes('"filters"')]).toEqual([400, true])
    const id = await copied('Countries')
    const twin = await count(place)
    expect([twin.status, twin.text.includes('source_exists')]).toEqual([409, true])
    const { choice } = (await call(P.admin, 'GET', `/knowledge-sources/${id}/choice`)).body as unknown as { choice: KnowledgeSourceChoice }
    expect(choice).toMatchObject({ choice: { place: { id: place, kind: 'list' } }, filters: { types: null, leaveOut: [] } })
    expect((await call(P.admin, 'POST', `/knowledge-sources/${id}/preview`, { filters: { types: ['text/markdown'] } })).status).toBe(400)
    const rows = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.source_counted' order by occurred_at desc limit 1`) as Array<{ details: object }>
    expect(rows[0]!.details).toMatchObject({ of: 'list' })
    // so the page offers no button to change what is left out; of a library it does
    const library = await count((await placeOf('Documents')).id)
    const listed = (await call(P.admin, 'GET', `/spec-projects/${project}/knowledge-sources`)).body as unknown as { sources: KnowledgeSource[] }
    expect([id, previewOf(library).sourceId].map((s) => listed.sources.find((x) => x.id === s)?.filterable)).toEqual([false, true])
    for (const word of ['Countries', 'Landia', 'sharepoint.com', 'Handbook', 'Mia']) expect([word, JSON.stringify(log.lines).includes(word)]).toEqual([word, false])
  })
})

describe('the pages of a site', () => {
  const IMAGE = 'd1d91016-032f-456d-98a4-721247c305e8'

  test('a page with text, a picture and an unknown web part: its text is found, and the other two are named', async () => {
    const mia = graph.person('Mia Member', 'mia@fabrikam.test')
    site.page('Leave & holidays', { folder: 'HR/Rules', by: mia, parts: [{ html: '<h2>Days</h2><p>The narwhal has 30 days a year.</p>' }, { type: IMAGE, title: 'Image', properties: { altText: 'Plan of the office' } }, { title: 'Weather' }], side: [{ html: '<p>At the side.</p>' }] })
    site.page('Film', { kind: 'videoPage' })
    const preview = await counted('Site pages')
    expect(preview).toMatchObject({ found: 2, name: 'Handbook - Site pages', files: [{ contentType: 'text/html', files: 1 }], leftOut: [{ reason: 'unsupported_type', files: 1 }], choice: { place: { kind: 'pages' } } })
    await go(preview.sourceId)
    const [file] = await files(preview.sourceId)
    expect(file).toMatchObject({ name: 'Leave & holidays.html', folder: 'Rules', source_url: `${site.address}/SitePages/HR/Rules/Leave-holidays.aspx` })
    expect((await stored(preview.sourceId, 'Leave & holidays.html')).by).toBe('Mia Member')
    const [found] = await search('narwhal')
    expect(found!.name).toBe('Leave & holidays.html')
    const read = ((await w.t.admin`select string_agg(c.text, ' ' order by c.ordinal) as text from knowledge_chunks c join knowledge_files f on f.id = c.file_id where f.source_id = ${preview.sourceId}`) as Array<{ text: string }>)[0]!.text
    for (const words of ['The narwhal has 30 days a year.', 'Web part: Image, not included. Plan of the office', 'Web part: Weather, not included', 'At the side.']) expect([words, read.includes(words)]).toEqual([words, true])
  })

  test('a draft that nobody published, and one of a page that is copied: only what everybody sees is here', async () => {
    const page = site.page('Travel', { parts: [{ html: '<p>By train.</p>' }] })
    const draft = site.page('Later', { published: false, parts: [{ html: '<p>Not yet.</p>' }] })
    const id = await copied('Site pages')
    expect(await state(id)).toEqual(['Travel.html'])
    expect(await notCopied(id)).toEqual(['Later.html: not_published'])

    // checked out and nothing written yet is still what everybody sees
    page.checkOut()
    expect(await again(id)).toMatchObject({ unchanged: 1, changed: 0 })
    page.change({ parts: [{ html: '<p>By plane, perhaps.</p>' }] })
    draft.publish()
    expect(await again(id)).toMatchObject({ added: 1, changed: 0, withdrawn: 0 })
    expect((await stored(id, 'Travel.html')).text).toContain('By train.')
    expect((await notCopied(id)).sort()).toEqual(['Travel.html: being_edited'])
    page.publish()
    expect(await again(id)).toMatchObject({ changed: 1 })
    expect((await stored(id, 'Travel.html')).text).toContain('By plane, perhaps.')
    expect(await notCopied(id)).toEqual([])
    // nothing new: the pages are listed, and none is read
    expect(await again(id)).toMatchObject({ kind: 'full', unchanged: 2 })
    expect(asked()).toEqual(['/pages'])
  })

  test('a page that is edited between the list and its reading is not read; one that is closed is kept back; one that goes is gone', async () => {
    const [stays, closed, goes] = ['Stays', 'Closed', 'Goes'].map((title) => site.page(title, { parts: [{ html: `<p>${title}</p>` }] })) as [ReturnType<typeof site.page>, ReturnType<typeof site.page>, ReturnType<typeof site.page>]
    const id = await copied('Site pages')
    // published once more, and somebody goes on writing before it is read
    stays.change({ publish: true, parts: [{ html: '<p>Stays, says everybody.</p>' }] })
    const handle = graph.handle
    graph.handle = (r) => {
      if (r.url.pathname.endsWith('/microsoft.graph.sitePage')) stays.change({ parts: [{ html: '<p>Half a sentence</p>' }] })
      return handle(r)
    }
    expect(await again(id)).toMatchObject({ unchanged: 2, changed: 0, withdrawn: 0 })
    graph.handle = handle
    expect((await stored(id, 'Stays.html')).text).toContain('<p>Stays</p>')
    expect(await notCopied(id)).toEqual(['Stays.html: being_edited'])
    stays.publish()
    expect(await again(id)).toMatchObject({ unchanged: 2, changed: 1 })
    closed.change({ publish: true })
    closed.close()
    goes.remove()
    expect(await again(id)).toMatchObject({ unchanged: 1, left_out: 1, withdrawn: 1 })
    expect(await state(id)).toEqual(['-Goes.html', 'Closed.html', 'Stays.html'])
    const [gone] = (await w.t.admin`select withdrawn_reason as why from knowledge_files where source_id = ${id} and source_state = 'withdrawn'`) as Array<{ why: string | null }>
    expect(gone!.why).toBe('deleted')
    expect(stays.title).toBe('Stays')
  })

  test('hundreds of pages come over several answers', async () => {
    for (let i = 0; i < 430; i++) site.page(`Page ${i}`, { parts: [{ html: `<p>Number ${i}</p>` }] })
    const preview = await counted('Site pages')
    expect(preview).toMatchObject({ found: 430, files: [{ files: 430 }] })
    expect(server.seen.filter((s) => /\/pages\?/.test(s.path) && s.path.includes('publishingState')).length).toBe(3)
  })
})

test('a library of the same site is as before beside them', async () => {
  library.addFile('Rules.md', '# Rules')
  countries(2)
  site.page('Home')
  const id = await copied('Documents')
  expect(await state(id)).toEqual(['Rules.md'])
  const { choice } = (await call(P.admin, 'GET', `/knowledge-sources/${id}/choice`)).body as unknown as { choice: KnowledgeSourceChoice }
  expect(choice.choice).toMatchObject({ place: { kind: 'library' } })
})
