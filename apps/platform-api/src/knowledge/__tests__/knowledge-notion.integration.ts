/**
 * SRC-12 (#915) against PostgreSQL and the made-up Notion (`test/fakes/fake-notion.ts`), over HTTP: a page or a database of
 * Notion as a source.
 *
 * - Connecting with the token of an internal connection: what was shared is found, also what the search leaves out; what is
 *   missing, what is too much, and the token of a person; the token is in no answer.
 * - Choosing: what is at the top, what is in a page, a search by title.
 * - Who reads the copies has to be said, because Notion tells it nobody.
 * - What it becomes: pages in their folders, text as Markdown, a database of 200 rows as a table and 200 pages, tables with
 *   more rows than a file or a query holds.
 * - What changes there: a text, a title, a value, a place, the trash, a page that is not shared any more; and what does not
 *   change is not read again.
 * - Links and views that lead elsewhere are not followed, a long page is read whole, and errors keep every copy.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { KnowledgeConnection, KnowledgePlace, KnowledgePlaces, KnowledgeSource, KnowledgeSourceChoice, KnowledgeSourcePreview } from '@nexgile/platform-client'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { createFakeNotion, NOTION_HOST, type FakeNotion, type FakeNotionConnection, type FakeNotionPage, type NotionColumn } from '../../../test/fakes/fake-notion.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import type { Person, WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { ConnectorRegistry } from '../connectors/connector.ts'
import { NotionConnector } from '../connectors/notion.ts'
import { listNotCopied } from '../sources.ts'
import { A, B, clearSources, converted, depsWith, drain, log, MANY, openSyncWorld, P, project, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

let server: SourceServer
let net: FakeNetwork
let notion: FakeNotion
let reader: FakeNotionConnection
let handbook: FakeNotionPage
let connections: ConnectionDeps
let app: WorldApp
let flags: FlagService
let connectionId = ''
let n = 0

beforeAll(async () => {
  await openSyncWorld('knotion')
  server = await serveSources([{ answersFor: (h) => notion.answersFor(h), handle: (r) => notion.handle(r), failure: (s, r) => notion.failure(s, r) }], { now: () => w.clock.now })
  net = createFakeNetwork()
  net.route(NOTION_HOST, { addresses: ['93.184.215.14'], port: server.port })
  connections = { ...w.deps.knowledgeConnections, logger: log.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch } }
  flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_connected_sources', { enabled: true, percent: 100 }]])), logger: log.logger })
  await flags.start()
  app = await w.app({ deps: { flags, knowledgeConnections: connections, logger: log.logger, rateLimitStore: new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 }) } })
}, 120_000)
afterAll(async () => {
  flags?.stop()
  await server?.stop()
  await w?.close()
})
beforeEach(async () => {
  // the limits of an hour begin again
  w.clock.now += 3_600_000
  await clearSources()
  await w.t.admin`delete from knowledge_connections where org_id = ${A}`
  notion = createFakeNotion({ now: () => w.clock.now })
  reader = notion.connection('Nexgile reader')
  handbook = notion.page('Handbook', { text: 'How we work.' })
  handbook.share(reader)
  // edits are older than the minutes that a version waits for
  w.clock.now += 600_000
  server.clearFaults()
  connectionId = connectionOf(await connect()).id
  server.forget()
})
afterEach(() => {
  server.clearFaults()
  expect(notion.writes()).toEqual([])
})

type Reply = { status: number; text: string; body: any }
const base = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (method: string, path: string, body?: unknown, who: Person | null = P.admin) => app.call(who, method, `${base()}${path}`, body, method === 'POST' && /(-connections|\/sources)$/.test(path) ? { 'idempotency-key': crypto.randomUUID() } : undefined) as Promise<Reply>
const ok = (r: Reply, status = 200): any => {
  if (r.status !== status) throw new Error(`answered ${r.status} ${r.text}`)
  return r.body
}
/** The status, and why: `details.reason`, or of a field its path and reason. */
const reasonOf = (r: Reply) => {
  const { details } = r.body.error
  return Array.isArray(details) ? [r.status, details[0]?.path, details[0]?.reason] : [r.status, details?.reason]
}
const connect = (over: object = {}, who: Person | null = P.admin) => call('POST', '/knowledge-connections', { kind: 'notion', name: `Notion ${++n}`, credential: { token: reader.token }, ...over }, who)
const connectionOf = (r: Reply): KnowledgeConnection => ok(r, 201).connection
const shown = async (): Promise<KnowledgeConnection> => ok(await call('GET', `/knowledge-connections/${connectionId}`)).connection
const check = async (): Promise<KnowledgeConnection> => ok(await call('POST', `/knowledge-connections/${connectionId}/check`)).connection
const placesOf = (c: KnowledgeConnection) => c.places.map((p) => p.name)

const listed = async (query: Record<string, string> = {}): Promise<KnowledgePlaces> => ok(await call('GET', `/knowledge-connections/${connectionId}/places?${new URLSearchParams({ kind: 'place', ...query })}`))
const namesIn = async (query: Record<string, string> = {}) => (await listed(query)).places.map((p) => `${p.kind} ${p.name}`)
const pageId = (page: { id: string }) => `page/${page.id}`
const choose = (place: string, over: { projectId?: string | null; filters?: object } = {}) => call('POST', `/knowledge-connections/${connectionId}/sources`, { projectId: project, choice: { place }, ...over })
const o = () => {
  const connectors = new ConnectorRegistry()
  connectors.register(new NotionConnector(connections))
  return { deps: depsWith([], { connectors, config: { ...DEFAULT_KNOWLEDGE_CONFIG } }), options: MANY }
}
/** Chooses the place and counts it to the end. */
async function counted(place = pageId(handbook)): Promise<KnowledgeSourcePreview> {
  const { sourceId } = ok(await choose(place), 201).preview
  await drain(sourceId, o())
  return ok(await call('GET', `/knowledge-sources/${sourceId}/preview`)).preview
}
const EVERYONE = { rule: 'everyone', confirmed: true }
/** Chooses the place, counts it, says that everyone of the project reads it, and copies it. */
async function copied(place = pageId(handbook)): Promise<string> {
  const { sourceId, countId } = await counted(place)
  ok(await call('POST', `/knowledge-sources/${sourceId}/start`, { countId, readers: EVERYONE }))
  await drain(sourceId, o())
  await converted(sourceId)
  return sourceId
}
/** The source's next run, an hour later. */
async function again(id: string) {
  await converted(id)
  w.clock.now += 3_600_000
  server.forget()
  return (await sync(id, o())).run
}
const notCopied = async (id: string) => (await w.t.db.withOrg(A, (tx) => listNotCopied(tx, id, { limit: 100 }))).items.map((i) => `${[...i.folderPath, i.name].join('/')}: ${i.reason}`).sort()
/** `HR/Pay/Bands.md` of each file that is current, or with a `-` before it when it is no longer at the source. */
async function places(sourceId: string): Promise<string[]> {
  const rows = (await w.t.admin`
    with recursive up as (
      select f.id as file, f.name::text as path, f.folder_id as next, f.source_state from knowledge_files f where f.source_id = ${sourceId} and f.status <> 'deleted'
      union all select up.file, d.name || '/' || up.path, d.parent_id, up.source_state from up join knowledge_folders d on d.id = up.next
    )
    select path, source_state from up where next is null`) as Array<{ path: string; source_state: string }>
  return rows.map((r) => `${r.source_state === 'withdrawn' ? '-' : ''}${r.path}`).sort()
}
async function stored(sourceId: string, name: string) {
  const [row] = (await w.t.admin`
    select v.object_id as object, v.version, v.source_version as at, v.source_modified_at as changed, v.content_type as type, f.source_url as url, f.external_id as "externalId"
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version where f.source_id = ${sourceId} and f.name = ${name} and f.status <> 'deleted'`) as Array<{ object: string; version: number; at: string; changed: Date | null; type: string; url: string; externalId: string }>
  if (!row) throw new Error(`there is no ${name}`)
  return { ...row, text: await new Response(await w.deps.objects.read(A, row.object)).text() }
}
const asked = (path: RegExp) => server.seen.filter((s) => path.test(s.path)).length
const COLUMNS: Record<string, NotionColumn> = { Order: 'title', Status: 'status', Amount: 'number' }

describe('connecting', () => {
  test('with the token of an internal connection: what was shared is found, and the token is in no answer, audit row or plain column', async () => {
    const orders = notion.database('Orders', COLUMNS)
    orders.share(reader)
    notion.page('Not for us')
    notion.page('Refunds', { in: handbook })
    const r = await connect({ credentialExpiresAt: null })
    const connection = connectionOf(r)
    expect(connection).toMatchObject({ kind: 'notion', state: 'ok', credential: 'token', address: null, account: null, tenant: null, missingRights: [], excessRights: [], places: [{ ref: handbook.url, name: 'Handbook', access: 'read', writable: false }, { ref: orders.url, name: 'Orders', access: 'read', writable: false }] })
    const rows = JSON.stringify([await w.t.admin`select id, name, config::text, credential_encrypted::text from knowledge_connections where org_id = ${A}`, await w.t.admin`select details::text from audit_events where org_id = ${A}`])
    for (const text of [r.text, rows, (await call('GET', '/knowledge-connections')).text]) expect(text).not.toContain(reader.token)
    const [audit] = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.connection_created' order by id desc limit 1`) as Array<{ details: object }>
    expect(audit!.details).toEqual({ kind: 'notion', sign_in: 'token', expires_at: null, places: 2, closed: 0, excess_rights: [], writable: 0 })
    expect(new Set(server.seen.map((s) => s.host))).toEqual(new Set([NOTION_HOST]))
  })

  test('a page that the search leaves out is found through one below it, also in a toggle', async () => {
    const hidden = notion.page('Never in a search')
    hidden.share(reader)
    hidden.hide()
    notion.page('Deep', { in: hidden, nested: true })
    // nobody shared its parent: the page itself is what was shared
    const parent = notion.page('Closed parent')
    notion.page('Shared alone', { in: parent, nested: true }).share(reader)
    const row = notion.database('Closed table', COLUMNS).row({ Order: 'One row' })
    row.share(reader)
    expect(placesOf(await check())).toEqual(['Handbook', 'Never in a search', 'One row', 'Shared alone'])
  })

  test('a connection that could write is told first, and needs a person’s word', async () => {
    reader = notion.connection('Writer', ['read', 'insert', 'update', 'users'])
    handbook.share(reader)
    const r = await connect()
    expect(reasonOf(r)).toEqual([409, 'excess_rights'])
    expect(r.body.error.details.rights).toEqual(['Insert content', 'Update content'])
    expect(connectionOf(await connect({ acceptExcessRights: true })).excessRights).toEqual(['Insert content', 'Update content'])
  })

  test('before a page is shared, the connection says so, and works once one is', async () => {
    reader = notion.connection('Nothing shared')
    const connection = connectionOf(await connect())
    expect(connection).toMatchObject({ state: 'failing', lastErrorCode: 'places_closed', places: [] })
    connectionId = connection.id
    expect(await listed()).toEqual({ places: [], nextCursor: null })
    handbook.share(reader)
    expect(await check()).toMatchObject({ state: 'ok', lastErrorCode: null, places: [{ name: 'Handbook' }] })
  })

  test('what is refused names the field and the reason', async () => {
    expect(reasonOf(await connect({ credential: { token: 'ntn_wrong' } }))).toEqual([400, 'credential', 'credential_refused'])
    expect(reasonOf(await connect({ credential: { token: notion.personalToken(notion.person('Mia Member')).token } }))).toEqual([400, 'credential', 'personal_token'])
    for (const capabilities of [['insert'], ['users']] as const) {
      const r = await connect({ credential: { token: notion.connection('Blind', capabilities).token } })
      expect([reasonOf(r), r.body.error.details[0].rights]).toEqual([[400, 'credential', 'rights_missing'], ['Read content']])
    }
    expect(reasonOf(await connect({ credential: { token: 'x', email: 'a@fabrikam.test' } }))[0]).toBe(400)
    expect(reasonOf(await connect({ places: ['x'] }))[0]).toBe(400)
    server.fail({ path: '/users/me' }, { kind: 'status', status: 429, retryAfter: 5 })
    expect(reasonOf(await connect())).toEqual([400, 'credential', 'too_many_requests'])
    server.fail({ path: '/search' }, { kind: 'status', status: 529, retryAfter: 5 })
    expect(reasonOf(await connect())).toEqual([400, 'credential', 'unreachable'])
  })

  test('who is no Owner or Admin gets nothing, and another organisation’s connection is not there', async () => {
    for (const who of [P.editor, P.viewer]) expect((await connect({}, who)).status).toBe(403)
    expect((await connect({}, null)).status).toBe(401)
    expect(((await app.call(P.outsider, 'GET', `${base(B)}/knowledge-connections/${connectionId}/places?kind=place`)) as Reply).status).toBe(404)
  })
})

describe('choosing', () => {
  test('what is at the top, what is in a page, and a search by title', async () => {
    const refunds = notion.page('Refunds', { in: handbook })
    const sales = notion.page('Sales', { in: refunds, nested: true })
    notion.database('Orders', COLUMNS, { in: refunds }).row({ Order: 'Refund 7' })
    expect(await namesIn()).toEqual(['page Handbook'])
    expect(await namesIn({ in: pageId(handbook) })).toEqual(['page Refunds'])
    expect(await namesIn({ in: pageId(refunds) })).toEqual(['page Sales', 'database Orders'])
    expect(await namesIn({ q: 'refund' })).toEqual(expect.arrayContaining(['page Refunds', 'page Refund 7']))
    expect(await namesIn({ q: 'orders' })).toEqual(['database Orders'])
    expect(await namesIn({ q: 'no such page' })).toEqual([])
    const { preview } = ok(await choose(pageId(sales)), 201)
    expect(preview).toMatchObject({ name: 'Handbook - Sales', choice: { place: { id: pageId(sales), kind: 'page', names: ['Handbook', 'Refunds', 'Sales'], url: sales.url } } })
  })

  test('a workspace with more than the list names says so', async () => {
    const all = notion.database('Everything', COLUMNS, { in: handbook })
    w.clock.now += 1000
    all.fill(600, (i) => ({ Order: `Row ${i}` }))
    const places = await listed()
    expect([places.places.map((p: KnowledgePlace) => p.name), places.more]).toEqual([['Handbook'], true])
  })

  test('what cannot be chosen: nothing, a stranger’s page, one in the trash, filters', async () => {
    const strange = notion.page('Not for us')
    const old = notion.page('Old', { in: handbook })
    old.trash()
    for (const id of [pageId(strange), pageId(old), `database/${handbook.id}`]) expect(reasonOf(await choose(id))).toEqual([400, 'choice.place', 'no_access'])
    for (const id of ['page/x', 'table/1', `page/${handbook.id}/x`]) expect((await choose(id)).status).toBe(400)
    expect((await choose(pageId(handbook), { filters: { maxBytes: 5 } })).status).toBe(400)
    expect((await call('GET', `/knowledge-connections/${connectionId}/places?kind=space`)).status).toBe(400)
  })

  test('nothing is copied before somebody said who reads it: Notion tells nobody', async () => {
    const { sourceId, countId, files } = await counted()
    expect(files).toMatchObject([{ files: 1 }])
    for (const readers of [undefined, { rule: 'source' }]) expect(reasonOf(await call('POST', `/knowledge-sources/${sourceId}/start`, { countId, ...(readers ? { readers } : {}) }))).toEqual([409, 'readers_not_told'])
    ok(await call('POST', `/knowledge-sources/${sourceId}/start`, { countId, readers: { rule: 'people', people: [P.viewer.userId] } }))
    await drain(sourceId, o())
    expect(await places(sourceId)).toEqual(['Handbook.md'])
    // nor later, and the rule stays
    expect(reasonOf(await call('PUT', `/knowledge-sources/${sourceId}/readers`, { rule: 'source' }))).toEqual([409, 'readers_not_told'])
    expect(ok(await call('GET', `/knowledge-sources/${sourceId}/readers`))).toEqual({ rule: 'people', people: [P.viewer.userId] })
    const seenBy = async (who: Person) => (ok(await call('GET', `/spec-projects/${project}/knowledge`, undefined, who)).items as unknown[]).length
    expect([await seenBy(P.viewer), await seenBy(P.editor)]).toEqual([1, 0])
    expect((ok(await call('GET', `/knowledge-sources/${sourceId}/choice`)) as { choice: KnowledgeSourceChoice }).choice.choice).toEqual({ place: { id: pageId(handbook), kind: 'page', names: ['Handbook'], url: handbook.url } })
  })

  test('the same page twice is refused, with the name of the first', async () => {
    const id = await copied()
    const r = await choose(pageId(handbook))
    expect([reasonOf(r), r.body.error.details.sourceId]).toEqual([[409, 'source_exists'], id])
  })
})

describe('what it becomes', () => {
  test('pages are Markdown files in the folders of the pages above them', async () => {
    const refunds = notion.page('Refunds', { in: handbook, text: '<callout icon="💡">\nWithin **14 days**.\n</callout>\n\n<pdf source="{{file:Form.pdf}}">The form</pdf>\n\nAsk <mention url="user://1">Mia Member</mention>.' })
    notion.page('Abroad', { in: refunds, nested: true, text: 'Costs more.' })
    notion.page('', { in: handbook })
    const id = await copied()
    expect(await places(id)).toEqual(['Handbook/Handbook.md', 'Handbook/Refunds/Abroad.md', 'Handbook/Refunds/Refunds.md', 'Handbook/Untitled.md'])
    const file = await stored(id, 'Refunds.md')
    expect(file).toMatchObject({ type: 'text/markdown', url: refunds.url, version: 1, externalId: refunds.id })
    expect(file.changed?.toISOString()).toBe(`${new Date(w.clock.now).toISOString().slice(0, 16)}:00.000Z`)
    expect(file.text).toBe(`# Refunds\n\nWithin **14 days**.\n\n(PDF, not included: Form.pdf. The form.)\n\nAsk MM.\n\nMore\n\nPage: [Abroad](${(await stored(id, 'Abroad.md')).url})\n`)
    expect((ok(await call('GET', `/spec-projects/${project}/knowledge-sources`)).sources as KnowledgeSource[])[0]).toMatchObject({ kind: 'notion', fileCount: 4 })
  })

  test('a database of 200 rows is a table and 200 pages', async () => {
    const orders = notion.database('Orders', { ...COLUMNS, Due: 'date', Owner: 'people', Paid: 'checkbox', Go: 'button' }, { in: handbook })
    const mia = notion.person('Mia Member')
    orders.describe('Every order of the shop.')
    orders.fill(200, (i) => ({ Order: `Order ${String(i).padStart(3, '0')}`, Status: i % 2 ? 'Open' : 'Sent', Amount: i / 4, Due: '2026-12-01', Owner: [mia], Paid: i === 7 }))
    w.clock.now += 600_000
    const { sourceId, files } = await counted()
    expect(files).toMatchObject([{ files: 202 }])
    ok(await call('POST', `/knowledge-sources/${sourceId}/start`, { readers: EVERYONE }))
    await drain(sourceId, o())
    const all = await places(sourceId)
    expect(all).toHaveLength(202)
    expect(all.filter((p) => /^Handbook\/Orders\/Order \d{3}\.md$/.test(p))).toHaveLength(200)
    expect(all).toContain('Handbook/Orders/Orders.md')
    const table = (await stored(sourceId, 'Orders.md')).text
    expect(table).toStartWith('# Orders\n\nEvery order of the shop.\n\nThis is a Notion table,')
    expect(table).toContain('| Order | Status | Amount | Due | Owner | Paid |\n| --- | --- | --- | --- | --- | --- |\n')
    expect(table.split('\n').filter((l) => /^\| Order \d{3} \|/.test(l))).toHaveLength(200)
    expect(table).toContain('| Order 007 | Open | 1.75 | 2026-12-01 | somebody | Yes |')
    const row = await stored(sourceId, 'Order 007.md')
    expect(row.text).toBe('# Order 007\n\nThis is a row of the Notion table "Orders". People are shown by their initials, and times in UTC.\n\n- Status: Open\n- Amount: 1.75\n- Due: 2026-12-01\n- Owner: somebody\n- Paid: Yes\n')
  })

  test('a database alone, one with several tables, and one without a row', async () => {
    const stock = notion.database('Stock', { Item: 'title' })
    stock.share(reader)
    stock.source('Suppliers', { Name: 'title', Items: 'relation' })
    const screw = stock.row({ Item: 'Screw' })
    stock.row({ Name: 'Contoso', Items: [screw, handbook] }, { source: 1 })
    stock.source('Later', { Name: 'title' })
    const id = await copied(`database/${stock.id}`)
    // `Stock` is a data source's name too, since the first one has the database's
    expect(await places(id)).toEqual(['Stock/Stock/Screw.md', 'Stock/Stock/Stock.md', 'Stock/Suppliers/Contoso.md', 'Stock/Suppliers/Suppliers.md'])
    expect(await notCopied(id)).toEqual(['Stock/Later.md: empty_file'])
    expect((await stored(id, 'Suppliers.md')).text).toContain('| Contoso | Screw, another page |')
    expect((await stored(id, 'Contoso.md')).text).toContain('- Items: Screw, another page')
  })

  test('a link to another page and a view of another database are not followed', async () => {
    const elsewhere = notion.page('Elsewhere', { text: 'Not chosen.' })
    elsewhere.share(reader)
    const inside = notion.page('Its sub-page', { in: elsewhere, nested: true })
    const table = notion.database('Its table', COLUMNS, { in: elsewhere })
    const row = table.row({ Order: 'A row there' })
    const strange = notion.page('Not for us')
    const tag = (kind: string, at: { url: string; title: string }) => `<${kind} url="${at.url}">\n${at.title}\n</${kind}>`
    handbook.write([tag('page', elsewhere), tag('page', inside), tag('database', table), tag('page', row), tag('page', strange), tag('page', handbook)].join('\n\n'))
    const id = await copied()
    expect(await places(id)).toEqual(['Handbook.md'])
    expect((await stored(id, 'Handbook.md')).text).toContain(`Page: [Elsewhere](${elsewhere.url})`)
  })

  test('a page of a database has its own sub-pages', async () => {
    const orders = notion.database('Orders', COLUMNS, { in: handbook, inline: true, nested: true })
    const first = orders.row({ Order: 'First' }, { text: 'About it.' })
    const note = notion.page('Note', { in: first, text: 'A note.' })
    w.clock.now += 600_000
    const id = await copied()
    expect(await places(id)).toEqual(['Handbook/Handbook.md', 'Handbook/Orders/First/First.md', 'Handbook/Orders/First/Note.md', 'Handbook/Orders/Orders.md'])
    // the row did not change, so it is not asked for; what is below it is
    note.write('Another note.')
    expect(await again(id)).toMatchObject({ added: 0, changed: 1, withdrawn: 0 })
    expect(asked(new RegExp(`${first.id}/markdown`))).toBe(0)
    expect((await stored(id, 'Note.md')).text).toBe('# Note\n\nAnother note.\n')
    note.trash()
    expect(await again(id)).toMatchObject({ withdrawn: 1 })
    expect(await places(id)).toEqual(['-Handbook/Orders/First/Note.md', 'Handbook/Handbook.md', 'Handbook/Orders/First.md', 'Handbook/Orders/Orders.md'])
  })

  test('a long page is read whole, also the parts that its first answer lacks', async () => {
    handbook.write('The beginning.', ['The middle.', 'The end, with a page: <page url="x">\nNo id\n</page>'])
    notion.page('Closed', { in: handbook }).close()
    const id = await copied()
    expect((await stored(id, 'Handbook.md')).text).toBe('# Handbook\n\nThe beginning.\n\nThe middle.\n\nThe end, with a page:\n\nPage: No id\n\n(Not included: a page that this connection does not see.)\n')
    expect(await places(id)).toEqual(['Handbook.md'])
  })
})

describe('large tables', () => {
  /** Rows whose pages are left aside, so that a test of the table alone is fast. */
  const listing = async (place: string) => {
    const connector = new NotionConnector(connections)
    const { sourceId } = ok(await choose(place), 201).preview
    const signal = AbortSignal.timeout(100_000)
    const source = await connector.open({ orgId: A, sourceId }, { signal, db: w.t.db })
    return { source, signal, sourceId }
  }
  /** Lists to the end; a page is asked for only when it is no row. */
  async function list(place: string) {
    const { source, signal, sourceId } = await listing(place)
    const runId = Bun.randomUUIDv7()
    const items = []
    let marker: string | null = null
    for (let steps = 0; steps < 1000; steps++) {
      const page = await source.changes(marker, { signal, runId })
      items.push(...page.items)
      if (!page.more) break
      expect(page.marker).not.toBe(marker)
      marker = page.marker
      // rows as if their pages had been asked for
      if (JSON.parse(marker!).at === 'inside') await w.t.admin`update knowledge_source_nodes set asked_in = listing where source_id = ${sourceId} and version like 'edited:%'`
    }
    return { items: items as Array<{ externalId: string; name: string; version: string; leftOut?: string }>, source, signal, sourceId, runId }
  }

  test('more than 2,000 rows are several files, and each row is in one of them', async () => {
    const big = notion.database('Big', { Name: 'title' }, { in: handbook })
    const rows = big.fill(4_100, (i) => ({ Name: `Row ${i}` }))
    w.clock.now += 600_000
    const { items, source, signal } = await list(pageId(handbook))
    const table = `table/${big.sourceIds()[0]}`
    const parts = items.filter((i) => i.externalId.startsWith('table/'))
    expect(parts.map((p) => [p.externalId, p.name])).toEqual([[table, 'Big.md'], [`${table}/2`, 'Big (rows 2001 to 4000).md'], [`${table}/3`, 'Big (rows 4001 to 4100).md']])
    expect(items).toHaveLength(4_100 + 3 + 1)
    server.forget()
    const texts: string[] = []
    for (const part of parts) {
      const file = await source.read(part as never, { signal })
      expect(file.version).toBe(part.version)
      texts.push(await new Response(file.body).text())
    }
    // the rows are read once for all three
    expect(asked(/\/query$/)).toBe(41)
    expect(texts[1]).toContain('This file has the rows 2001 to 4000 of 4100 of a Notion table')
    const names = texts.flatMap((text) => [...text.matchAll(/^\| (Row \d+) \|$/gm)].map((m) => m[1]!))
    expect([names.length, new Set(names).size]).toEqual([4_100, rows.length])
  }, 120_000)

  test('a cursor that Notion does not take any more starts the listing over; another 400 does not', async () => {
    const big = notion.database('Big', { Name: 'title' }, { in: handbook })
    big.fill(120, (i) => ({ Name: `Row ${i}` }))
    const { source, signal } = await listing(pageId(handbook))
    const runId = Bun.randomUUIDv7()
    let step: { at?: string; cursor?: string | null } = {}
    for (let marker: string | null = null; !step.cursor; step = JSON.parse(marker!)) marker = (await source.changes(marker, { signal, runId })).marker
    const on = (cursor: string | null) => source.changes(JSON.stringify({ ...step, cursor }), { signal, runId })
    await expect(on(Bun.randomUUIDv7())).rejects.toMatchObject({ code: 'marker_expired' })
    server.fail({ path: '/query', times: 1 }, { kind: 'status', status: 400 })
    await expect(on(null)).rejects.toMatchObject({ code: 'unavailable' })
    expect(JSON.parse((await on(step.cursor!)).marker!).at).toBe('inside')
  })

  test('more rows than a query answers are asked for in windows of time; too many are left out', async () => {
    const big = notion.database('Big', { Name: 'title' }, { in: handbook })
    for (let i = 0; i < 6; i++) {
      big.fill(2_000, (k) => ({ Name: `Row ${i * 2_000 + k}` }))
      w.clock.now += 60_000
    }
    const { items, source, signal } = await list(pageId(handbook))
    expect(items.filter((i) => i.externalId.startsWith('table/'))).toHaveLength(6)
    expect(items).toHaveLength(12_000 + 6 + 1)
    const last = items.find((i) => i.externalId.endsWith('/6'))!
    expect((await new Response((await source.read(last as never, { signal })).body).text()).match(/^\| Row /gm)).toHaveLength(2_000)
    // more than 20,000, and all of a minute that Notion gives no way past
    big.fill(9_000, (k) => ({ Name: `More ${k}` }))
    const many = await list(`database/${big.id}`)
    expect(many.items).toMatchObject([{ externalId: `table/${big.sourceIds()[0]}`, name: 'Big.md', leftOut: 'too_many_rows' }])
  }, 120_000)

  test('rows of one minute that are more than a query answers cannot be read', async () => {
    const big = notion.database('Big', { Name: 'title' }, { in: handbook })
    big.fill(10_100, (k) => ({ Name: `Row ${k}` }))
    expect((await list(`database/${big.id}`)).items).toMatchObject([{ name: 'Big.md', leftOut: 'too_many_rows' }])
  }, 120_000)
})

describe('what changes there', () => {
  test('a run without a change reads no page again and writes no version', async () => {
    const orders = notion.database('Orders', COLUMNS, { in: handbook })
    orders.fill(30, (i) => ({ Order: `Order ${i}`, Status: 'Open' }))
    notion.page('Refunds', { in: handbook, text: '<image source="{{file:a.png}}">A</image>' })
    w.clock.now += 600_000
    const id = await copied()
    expect(await again(id)).toMatchObject({ kind: 'full', state: 'done', listed: 33, unchanged: 33, added: 0, changed: 0, updated: 0, withdrawn: 0 })
    // the two pages for their text, and none of the 30 rows
    expect([asked(/\/markdown/), asked(/^\/v1\/pages\/[^/]+$/), asked(/\/query$/)]).toEqual([2, 2, 1])
  })

  test('a new text, a new title, a new value, a new row, a page that moved', async () => {
    const orders = notion.database('Orders', COLUMNS, { in: handbook })
    const [first, second] = orders.fill(3, (i) => ({ Order: `Order ${i}`, Status: 'Open' }))
    const refunds = notion.page('Refunds', { in: handbook, text: 'Old.' })
    const abroad = notion.page('Abroad', { in: refunds, text: 'Far.' })
    w.clock.now += 600_000
    const id = await copied()
    const before = await stored(id, 'Refunds.md')
    refunds.write('New.')
    first!.set({ Status: 'Sent' })
    second!.write('Now with a text.')
    orders.row({ Order: 'Order 4' })
    abroad.move(handbook)
    w.clock.now += 600_000
    // the text of `Handbook` names `Abroad` now
    expect(await again(id)).toMatchObject({ added: 1, changed: 5, updated: 1, withdrawn: 0 })
    expect(await places(id)).toEqual(['Handbook/Abroad.md', 'Handbook/Handbook.md', ...[1, 2, 3, 4].map((i) => `Handbook/Orders/Order ${i}.md`), 'Handbook/Orders/Orders.md', 'Handbook/Refunds.md'])
    expect((await stored(id, 'Refunds.md'))).toMatchObject({ version: 2, externalId: before.externalId, text: '# Refunds\n\nNew.\n' })
    expect((await stored(id, 'Order 1.md')).text).toContain('- Status: Sent')
    expect((await stored(id, 'Order 2.md')).text).toEndWith('- Status: Open\n\nNow with a text.\n')
    expect((await stored(id, 'Orders.md')).text).toContain('| Order 1 | Sent |  |')
    refunds.rename('Returns')
    expect(await again(id)).toMatchObject({ added: 0, changed: 2, withdrawn: 0 })
    expect((await stored(id, 'Returns.md')).externalId).toBe(before.externalId)
  })

  test('a second edit in the same minute is seen, and a column with another name too', async () => {
    const orders = notion.database('Orders', COLUMNS, { in: handbook })
    const first = orders.row({ Order: 'One', Status: 'Open' }, { text: 'a' })
    w.clock.now = Math.ceil(w.clock.now / 60_000) * 60_000
    first.write('b')
    const id = await copied()
    expect((await stored(id, 'One.md')).text).toEndWith('\n\nb\n')
    // the same minute as Notion counts it: its time of the last edit stays the same
    const at = w.clock.now
    w.clock.now = at + 20_000
    first.write('c')
    w.clock.now = at
    await again(id)
    expect((await stored(id, 'One.md')).text).toEndWith('\n\nc\n')
    orders.column('Status', null)
    orders.column('State', 'status')
    await again(id)
    expect((await stored(id, 'Orders.md')).text).toContain('| Order | Amount | State |')
    expect((await stored(id, 'One.md')).text).not.toContain('Status')
  })

  test('the trash, a page that is closed to us, and back; each says why it went', async () => {
    const orders = notion.database('Orders', COLUMNS, { in: handbook })
    const [first] = orders.fill(8, (i) => ({ Order: `Order ${i}` }))
    const refunds = notion.page('Refunds', { in: handbook })
    const pay = notion.page('Pay', { in: handbook })
    w.clock.now += 600_000
    const id = await copied()
    first!.trash()
    refunds.trash()
    pay.close()
    expect(await again(id)).toMatchObject({ withdrawn: 3 })
    const why = async () => ((await w.t.admin`select name, withdrawn_reason as why from knowledge_files where source_id = ${id} and source_state = 'withdrawn' order by name`) as Array<{ name: string; why: string | null }>).map((r) => `${r.name}: ${r.why}`)
    expect(await why()).toEqual(['Order 1.md: deleted', 'Pay.md: no_access', 'Refunds.md: deleted'])
    first!.restore()
    refunds.restore()
    pay.share(reader)
    expect(await again(id)).toMatchObject({ withdrawn: 0 })
    expect(await why()).toEqual([])
  })
})

describe('errors', () => {
  test('a wait that Notion asks for is kept, and the listing goes on where it was', async () => {
    for (let i = 0; i < 60; i++) notion.page(`Page ${i}`, { in: handbook, text: 'x' })
    w.clock.now += 600_000
    const { sourceId } = ok(await choose(pageId(handbook)), 201).preview
    server.fail({ path: '/markdown', skip: 25 }, { kind: 'status', status: 429, retryAfter: 90 })
    await drain(sourceId, o())
    const preview = ok(await call('GET', `/knowledge-sources/${sourceId}/preview`)).preview as KnowledgeSourcePreview
    expect(preview).toMatchObject({ state: 'counted', files: [{ files: 61 }] })
    // 61 pages, the refused one, and the ones that were on their way with it
    expect(asked(/\/markdown/)).toBeLessThanOrEqual(61 + 1)
    expect((await shown()).state).toBe('ok')
  })

  test('a place that is closed to us or in the trash keeps every copy, and the connection says why', async () => {
    notion.page('Refunds', { in: handbook })
    const id = await copied()
    handbook.unshare(reader)
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'unauthorized', withdrawn: 0 })
    expect(await shown()).toMatchObject({ state: 'failing', lastErrorCode: 'places_closed' })
    handbook.share(reader)
    expect(await again(id)).toMatchObject({ state: 'done', withdrawn: 0 })
    expect((await shown()).state).toBe('ok')
    handbook.trash()
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'place_gone', withdrawn: 0 })
    expect(await places(id)).toEqual(['Handbook/Handbook.md', 'Handbook/Refunds.md'])
  })

  test('closed to us while it is listed: nothing counts as withdrawn', async () => {
    for (let i = 0; i < 50; i++) notion.page(`Page ${i}`, { in: handbook })
    const id = await copied()
    w.clock.now += 3_600_000
    let calls = 0
    const { handle } = notion
    notion.handle = (request) => {
      if (/\/markdown/.test(request.url.pathname) && ++calls === 20) handbook.unshare(reader)
      return handle(request)
    }
    expect((await sync(id, o())).run).toMatchObject({ state: 'failed', error_code: 'unauthorized', withdrawn: 0 })
    expect(await places(id)).toHaveLength(51)
  })

  test('a token that was replaced ends the run, and a new one goes on', async () => {
    const id = await copied()
    notion.refresh(reader)
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    expect(await shown()).toMatchObject({ state: 'failing', lastErrorCode: 'credential_refused' })
    ok(await call('PUT', `/knowledge-connections/${connectionId}/credential`, { credential: { token: reader.token } }))
    expect(await again(id)).toMatchObject({ state: 'done', withdrawn: 0 })
  })

  test('nothing of the customer is in a log line', async () => {
    const secretly = notion.page('Secret plan', { in: handbook, text: 'Secret words.' })
    await copied()
    server.fail({ path: `/pages/${secretly.id}` }, { kind: 'status', status: 500 })
    await check()
    const lines = JSON.stringify(log.lines)
    for (const text of ['Secret plan', 'Secret words', 'Handbook', 'app.notion.com', reader.token, secretly.id]) expect(lines).not.toContain(text)
  })
})
