/**
 * SRC-6.3 (#909), SRC-12 (#915): who may read a copy, from the document system to the person, against PostgreSQL and the made-up
 * Microsoft, Google and Confluence (`test/fakes/`): a connection as an Admin makes one, a source whose permissions count, its copies, and
 * two people of the project. What one of them loses there, they have lost here at the next answer after the hour.
 *
 * ./knowledge-source-readers.integration.ts has when and how often a source is asked; ../connectors/readers.test.ts what a
 * connector makes of every kind of permission. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_RIGHTS, KnowledgeConnection, type KnowledgeHit } from '@nexgile/platform-client'
import { madeUpCertificate } from '../../../test/fakes/certificate.ts'
import { createFakeConfluence, type ConfluenceSpace, type FakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import { createFakeGoogle, type FakeGoogle, type FakeServiceAccount, type FakeSharedDrive } from '../../../test/fakes/fake-google-drive.ts'
import { createFakeGraph, type FakeGraph, type FakePerson, type FakeSite } from '../../../test/fakes/fake-graph.ts'
import { createFakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import type { Person, WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FAKE_DOCUMENT_HOSTS } from '../connections/development.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { connectorsFor } from '../connectors/registry.ts'
import { SharePointConnector } from '../connectors/sharepoint.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { INGEST_JOB, READERS_JOB, SYNC_INGEST_JOB } from '../queue.ts'
import type { ReadersDeps } from '../readers/asking.ts'
import { createReadingHandler, startDueReadings } from '../readers/daily.ts'
import { A, clearSources, connected, depsWith, files, log, now, openSyncWorld, P, project, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

const APP = '7c1d5f0e-0000-4000-a000-0000000000aa'
const { certificate, privateKey } = madeUpCertificate()
const TOKEN = `made-up-${crypto.randomUUID()}`
const org = () => `/api/v1/orgs/${A}`
const net = createFakeNetwork()
let server: SourceServer
let graph: FakeGraph
let wiki: FakeConfluence
let google: FakeGoogle
let deps: ConnectionDeps
let app: WorldApp
let n = 0

beforeAll(async () => {
  await openSyncWorld('readers-http')
  graph = createFakeGraph({ now: () => w.clock.now })
  wiki = createFakeConfluence({ now: () => w.clock.now })
  google = createFakeGoogle({ now: () => w.clock.now })
  const fake = (of: () => FakeGraph | FakeConfluence | FakeGoogle) => ({ answersFor: (h: string) => of().answersFor(h), handle: (r: never) => of().handle(r), failure: (s: number, r: never) => of().failure(s, r) })
  server = await serveSources([fake(() => graph), fake(() => wiki), fake(() => google)] as never, { now: () => w.clock.now })
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  deps = { ...w.deps.knowledgeConnections, logger: log.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch } }
}, 120_000)
afterAll(async () => {
  await server?.stop()
  await w?.close()
})
beforeEach(async () => {
  w.clock.now += 3_601_000
  await clearSources()
  await w.t.admin`delete from knowledge_connections where org_id = ${A}`
  await w.t.admin`delete from jobs where kind = ${READERS_JOB}`
  server.clearFaults()
  server.forget()
  app = w.app({ deps: { knowledgeConnections: deps } })
})

// ── helpers ──────────────────────────────────────────────────────────────────

async function connect(body: Record<string, unknown>): Promise<KnowledgeConnection> {
  const made = await app.call(P.admin, 'POST', `${org()}/knowledge-connections`, { name: `Connection ${++n}`, ...body })
  if (made.status !== 201) throw new Error(`the connection answered ${made.status} ${made.text}`)
  return KnowledgeConnection.parse(made.body.connection)
}
/** Copies and converts the source; its files' ids by their external ids. */
async function copied(sourceId: string): Promise<Record<string, string>> {
  const { run } = await sync(sourceId, { deps: depsWith([], { connectors: connectorsFor(deps) }) })
  expect(run).toMatchObject({ state: 'done', failed: 0 })
  const ingest = createIngestHandler(
    { objects: w.deps.objects, extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }), config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink },
    conversionPlaces(() => 1),
    { synced: true },
  )
  const jobs = (await w.t.admin`select id, payload from jobs where kind in (${INGEST_JOB}, ${SYNC_INGEST_JOB}) and status = 'queued' order by created_at, id`) as Array<{ id: string; payload: { fileId: string; version: number } }>
  for (const job of jobs) {
    await ingest(job.payload, { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now })
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  server.forget()
  return Object.fromEntries((await files(sourceId)).map((f) => [f.external_id, f.id]))
}
/** As if everything known of who reads had been read an hour and a minute ago. */
async function anHourLater(): Promise<void> {
  await w.t.admin`update knowledge_files set access_checked_at = access_checked_at - interval '61 minutes' where org_id = ${A}`
  await w.t.admin`update knowledge_principals set members_read_at = members_read_at - interval '61 minutes' where org_id = ${A}`
}
/** As if all of it had been read 19 hours ago, so that the daily reading is due and nothing is closed yet. */
async function theNextDay(): Promise<void> {
  await w.t.admin`update knowledge_files set access_checked_at = access_checked_at - interval '19 hours' where org_id = ${A} and access_state <> 'open'`
  await w.t.admin`update knowledge_principals set members_read_at = members_read_at - interval '19 hours' where org_id = ${A}`
  await w.t.admin`update knowledge_sources set readers_next_at = now() where org_id = ${A}`
  server.forget()
}
/** What a person's search finds of a word that every document here has. */
async function finds(person: Person): Promise<string[]> {
  const res = await app.call(person, 'GET', `${org()}/spec-projects/${project}/knowledge/search?q=kingfisher&limit=20`)
  expect(res.status).toBe(200)
  const names = (res.body.hits as KnowledgeHit[]).map((h) => h.name).sort()
  return res.body.notChecked ? [...names, `not checked: ${(res.body.notChecked as string[]).length}`] : names
}
const both = async () => ({ editor: await finds(P.editor), viewer: await finds(P.viewer) })
const reads = async () => {
  const readers: ReadersDeps = { db: w.t.db, connectors: connectorsFor(deps), enabled: () => true, now: () => w.clock.now, logger: log.logger }
  const ctx = { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal }
  await startDueReadings(readers, ctx)
  const jobs = (await w.t.admin`select id, payload from jobs where kind = ${READERS_JOB} and status = 'queued'`) as Array<{ id: string; payload: Record<string, unknown> }>
  const out: string[] = []
  for (const job of jobs) {
    out.push(await createReadingHandler(readers)(job.payload, ctx))
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return out
}
const text = (what: string) => `# ${what}\n\nWhat the kingfisher says of ${what}.`

// ── SharePoint ───────────────────────────────────────────────────────────────

describe('SharePoint', () => {
  let site: FakeSite
  let ed: FakePerson
  let vi: FakePerson

  beforeEach(() => {
    graph = createFakeGraph({ now: () => w.clock.now })
    graph.app({ clientId: APP, secret: 'made-up-secret', certificate, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All'], sharePointPermissions: ['Sites.Selected'] })
    site = graph.site('/sites/handbook', 'Handbook')
    site.grant(APP, 'fullcontrol')
    // the address there is written in another way than here
    ed = graph.person('Ed', P.editor.email.toUpperCase())
    vi = graph.person('Vi', P.viewer.email)
  })
  const connection = (credential: Record<string, string> = { certificate, privateKey }) => connect({ kind: 'sharepoint', tenant: graph.tenantName, clientId: APP, credential, places: [site.address], ...('secret' in credential ? { acceptMissing: true } : {}) })
  /** A source of what has this name in the site, as a person chooses it. */
  async function source(connectionId: string, name: string): Promise<string> {
    const sharepoint = new SharePointConnector(deps)
    const at = { orgId: A, connectionId }
    const opts = { signal: AbortSignal.timeout(20_000) }
    const [inSite] = (await sharepoint.places(at, null, null, opts)).places
    const place = (await sharepoint.places(at, inSite!.id, null, opts)).places.find((p) => p.name === name)
    if (!place) throw new Error(`there is no ${name} to choose`)
    const { settings } = await sharepoint.choose(at, place.id, opts)
    return connected({ kind: 'sharepoint', connectionId, settings, readersRule: 'source' })
  }

  test('a library: a file with permissions of its own, one with those of the site, and a group in a group; what is lost there is lost here', async () => {
    const library = site.library('Documents')
    const pay = library.addFile('Pay.md', text('pay'))
    library.addFile('Rules.md', text('rules'))
    const inner = graph.group('Payroll', [vi])
    site.siteGroup('Handbook Visitors', [ed, graph.group('Staff', [inner])])
    library.permissions('Pay.md', [{ person: ed, role: 'write' }])
    const made = await connection()
    expect(made.places.map((p) => p.readers)).toEqual(['all'])
    const ids = await copied(await source(made.id, 'Documents'))
    expect(await both()).toEqual({ editor: ['Pay.md', 'Rules.md'], viewer: ['Rules.md'] })
    // within the hour nothing is asked
    expect(server.requests).toBe(0)

    // Vi leaves the inner group, and Ed's own file is given to Vi; no file changed
    inner.members.splice(0)
    library.permissions('Pay.md', [{ person: vi }])
    await anHourLater()
    expect(await both()).toEqual({ editor: ['Rules.md'], viewer: ['Pay.md'] })
    expect((await app.call(P.editor, 'GET', `${org()}/knowledge/${ids[pay]}`)).status).toBe(404)
    // no bytes were read again
    expect(server.seen.filter((s) => /content|download/.test(s.path))).toEqual([])
  })

  test('Microsoft that does not answer in time: the answer comes, without its files, and says so', async () => {
    const library = site.library('Documents')
    library.addFile('Rules.md', text('rules'))
    library.permissions('Rules.md', [{ person: vi }])
    await copied(await source((await connection()).id, 'Documents'))
    await anHourLater()
    server.fail({ path: /\/permissions/, times: 100 }, { kind: 'slow', ms: 6_000 })
    const began = performance.now()
    expect(await finds(P.viewer)).toEqual(['not checked: 1'])
    expect(performance.now() - began).toBeLessThan(4_000)
    server.clearFaults()
    expect(await reads()).toEqual(['done'])
    expect(await finds(P.viewer)).toEqual(['Rules.md'])
  })

  test('a list: a row that some may not read closes the file it is in, until it is open to them again', async () => {
    const list = site.list('Duties')
    list.fill(3, (i) => ({ Title: `kingfisher duty ${i}` }))
    list.permissions([{ person: ed, role: 'owner' }, { person: vi }])
    list.permissions([{ person: ed }], 2)
    const made = await connection()
    const lists = await copied(await source(made.id, 'Duties'))
    expect(Object.keys(lists)).toHaveLength(1)
    expect(await both()).toMatchObject({ editor: [expect.stringContaining('Duties')], viewer: [] })
    list.permissions(null, 2)
    await anHourLater()
    // who may not read it does not make us ask; the daily reading finds out what was gained
    expect(await finds(P.viewer)).toEqual([])
    expect(server.requests).toBe(0)
    await w.t.admin`update knowledge_files set access_checked_at = now() - interval '19 hours' where org_id = ${A} and access_state <> 'open'`
    await w.t.admin`update knowledge_sources set readers_next_at = now() where org_id = ${A}`
    expect(await reads()).toEqual(['done'])
    expect((await both()).viewer).toMatchObject([expect.stringContaining('Duties')])
  })

  test('SRC-7: a link for the company, a guest, and a link for anyone; without the right to read people the company is nobody, with it its members', async () => {
    const guest = graph.person('Gil', P.admin.email, { guest: true })
    const library = site.library('Documents')
    for (const name of ['Company', 'Guest', 'Anyone', 'Both']) library.addFile(`${name}.md`, text(name))
    library.permissions('Company.md', [{ link: 'organization' }])
    library.permissions('Guest.md', [{ person: guest }])
    library.permissions('Anyone.md', [{ link: 'anonymous' }])
    library.permissions('Both.md', [{ link: 'anonymous' }, { everyoneExceptExternal: true }, { person: ed }])
    const made = await connection()
    const id = await source(made.id, 'Documents')
    await copied(id)
    const three = async () => ({ ...(await both()), admin: await finds(P.admin) })
    const closed = async () => Object.fromEntries(((await app.call(P.admin, 'GET', `${org()}/knowledge-sources/${id}/closed-files`)).body.items as Array<{ name: string; reason: string }>).map((f) => [f.name, f.reason]))
    expect(await three()).toEqual({ editor: ['Both.md'], viewer: [], admin: ['Guest.md'] })
    expect(await closed()).toEqual({ 'Company.md': 'company_unread', 'Anyone.md': 'only_anyone_link' })
    const page = async () => (await app.call(P.admin, 'GET', `${org()}/knowledge-unread-files`)).body
    expect(await page()).toMatchObject({ files: 2, sources: [{ id, kind: 'sharepoint', reasons: [{ reason: 'company_unread', files: 1 }, { reason: 'only_anyone_link', files: 1 }] }] })

    graph.app({ clientId: APP, secret: 'made-up-secret', certificate, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All', 'User.Read.All'], sharePointPermissions: ['Sites.Selected'] })
    graph.revokeTokens()
    // nobody has to wait for the next day: a check of the connection asks again, also for who was asked for a moment ago
    expect((await app.call(P.admin, 'POST', `${org()}/knowledge-connections/${made.id}/check`, {})).status).toBe(200)
    server.forget()
    expect(await reads()).toEqual(['done'])
    // the guest has an account there, and is no member of the company
    expect(await three()).toEqual({ editor: ['Both.md', 'Company.md'], viewer: ['Both.md', 'Company.md'], admin: ['Guest.md'] })
    expect(await closed()).toEqual({ 'Anyone.md': 'only_anyone_link' })
    // the people of the company were asked for once, for both files
    expect(server.seen.filter((s) => s.path.includes('/users?'))).toHaveLength(1)

    // who leaves the company, or becomes a guest of it, loses both with the next answer after the hour
    vi.enabled = false
    await anHourLater()
    expect((await both()).viewer).toEqual([])
    vi.enabled = true
    vi.guest = true
    await theNextDay()
    expect(await reads()).toEqual(['done'])
    expect((await both()).viewer).toEqual([])
  })

  test('SRC-7: a kind of permission without a rule closes the file, and only that; the log says which kind', async () => {
    const library = site.library('Documents')
    for (const name of ['Plain', 'Strange']) library.addFile(`${name}.md`, text(name))
    library.permissions('Plain.md', [{ person: ed }])
    library.permissions('Strange.md', [{ person: ed }, { unknown: { link: { scope: 'partners', type: 'view' } } }])
    const id = await source((await connection()).id, 'Documents')
    await copied(id)
    expect(await both()).toEqual({ editor: ['Plain.md'], viewer: [] })
    expect((await app.call(P.admin, 'GET', `${org()}/knowledge-unread-files`)).body.sources).toMatchObject([{ id, files: 1, reasons: [{ reason: 'unknown_kind', files: 1 }] }])
    expect(log.entries().filter((l) => l.event === 'knowledge.permission_kind_unknown' && l.source_id === id)).toMatchObject([{ kinds: ['link partners'] }])
  })

  test('without the right to read permissions every copy stays closed; once it is there and the connection was checked, they open by themselves', async () => {
    site.grant(APP, 'read')
    const library = site.library('Documents')
    library.addFile('Rules.md', text('rules'))
    library.permissions('Rules.md', [{ person: vi }])
    const made = await connection()
    expect(made.places.map((p) => p.readers)).toEqual(['none'])
    const id = await source(made.id, 'Documents')
    await copied(id)
    expect(await both()).toEqual({ editor: [], viewer: [] })
    const closed = async () => ((await app.call(P.admin, 'GET', `${org()}/knowledge-sources/${id}/closed-files`)).body.items as Array<{ reason: string }>).map((f) => f.reason)
    expect(await closed()).toEqual(['no_right'])
    expect(await reads()).toEqual(['done'])

    site.grant(APP, 'fullcontrol')
    const checked = await app.call(P.admin, 'POST', `${org()}/knowledge-connections/${made.id}/check`, {})
    expect([checked.status, KnowledgeConnection.parse(checked.body.connection).places.map((p) => p.readers)]).toEqual([200, ['all']])
    expect(await reads()).toEqual(['done'])
    expect(await both()).toEqual({ editor: [], viewer: ['Rules.md'] })
    expect(await closed()).toEqual([])
  })
})

// ── Google Drive ─────────────────────────────────────────────────────────────

describe('Google Drive', () => {
  let drive: FakeSharedDrive
  let account: FakeServiceAccount
  let ed = ''
  let vi = ''

  beforeEach(() => {
    google = createFakeGoogle({ now: () => w.clock.now })
    account = google.account('nexgile-reader')
    google.admin(account, { groups: true })
    drive = google.drive('Handbook')
    drive.member(account, 'writer')
    // the address there is written in another way than here
    ed = P.editor.email.toUpperCase()
    vi = P.viewer.email
  })
  const connection = () => connect({ kind: 'google_drive', credential: { serviceAccountKey: account.keyFile } })
  const source = (connectionId: string) => connected({ kind: 'google_drive', connectionId, settings: { driveId: drive.id }, readersRule: 'source' })
  const check = async (id: string) => KnowledgeConnection.parse((await app.call(P.admin, 'POST', `${org()}/knowledge-connections/${id}/check`, {})).body.connection)
  const closed = async (id: string) => Object.fromEntries(((await app.call(P.admin, 'GET', `${org()}/knowledge-sources/${id}/closed-files`)).body.items as Array<{ name: string; reason: string }>).map((f) => [f.name, f.reason]))
  const everybody = async () => Object.fromEntries(await Promise.all((['owner', 'admin', 'editor', 'viewer'] as const).map(async (who) => [who, await finds(P[who])])))

  test('#915: a file with two readers is found by these two only, and nobody else can open it or learn of it', async () => {
    const pay = drive.addFile('Pay.md', text('pay'))
    drive.share('Pay.md', ed)
    drive.share('Pay.md', vi)
    const made = await connection()
    expect(made.places.map((p) => p.readers)).toEqual(['all'])
    const ids = await copied(await source(made.id))
    expect(await everybody()).toEqual({ owner: [], admin: [], editor: ['Pay.md'], viewer: ['Pay.md'] })
    const status = async (who: Person) => (await app.call(who, 'GET', `${org()}/knowledge/${ids[pay]}`)).status
    expect([await status(P.editor), await status(P.viewer), await status(P.owner), await status(P.admin), await status(P.outsider)]).toEqual([200, 200, 404, 404, 404])
    // within the hour nothing is asked
    expect(server.requests).toBe(0)

    // one of the two is taken off there, and the other one's access gets an end
    drive.share('Pay.md', vi, null)
    drive.share('Pay.md', ed, 'reader', { until: new Date(w.clock.now + 7_200_000) })
    await anHourLater()
    expect(await everybody()).toEqual({ owner: [], admin: [], editor: ['Pay.md'], viewer: [] })
    w.clock.now += 7_200_000
    await anHourLater()
    expect(await everybody()).toEqual({ owner: [], admin: [], editor: [], viewer: [] })
    // no bytes were read again
    expect(server.seen.filter((s) => /alt=media|export/.test(s.path))).toEqual([])
  })

  test('members of the drive, a group in a group, and a folder with limited access; who leaves the group has lost its files', async () => {
    drive.addFile('Rules.md', text('rules'))
    drive.addFile('Board/Minutes.md', text('minutes'))
    const inner = google.group('Payroll', [vi])
    drive.member(google.group('Staff', [inner]), 'reader')
    drive.member(ed, 'reader')
    drive.limit('Board')
    drive.share('Board', account, 'writer')
    drive.share('Board', ed)
    const id = await source((await connection()).id)
    await copied(id)
    expect(await both()).toEqual({ editor: ['Minutes.md', 'Rules.md'], viewer: ['Rules.md'] })
    expect(await closed(id)).toEqual({})

    google.group('Payroll', [])
    drive.share('Board', ed, null)
    drive.share('Board', vi)
    await anHourLater()
    expect(await both()).toEqual({ editor: ['Rules.md'], viewer: ['Minutes.md'] })
  })

  test('the link for the company, for anyone, and a kind without a rule; the company once the account may read users', async () => {
    google.user('nobody here')
    for (const name of ['Company', 'Anyone', 'Strange']) drive.addFile(`${name}.md`, text(name))
    drive.share('Company.md', { domain: google.company.domain })
    drive.share('Anyone.md', 'anyone')
    drive.share('Strange.md', ed, 'reader', { raw: { role: 'curator' } })
    const made = await connection()
    const id = await source(made.id)
    await copied(id)
    expect(await both()).toEqual({ editor: [], viewer: [] })
    expect(await closed(id)).toEqual({ 'Company.md': 'company_unread', 'Anyone.md': 'only_anyone_link', 'Strange.md': 'unknown_kind' })
    expect(log.entries().filter((l) => l.event === 'knowledge.permission_kind_unknown' && l.source_id === id)).toMatchObject([{ kinds: ['role curator'] }])

    // the domain's users are those of the test's own addresses here
    const [name, domain] = vi.split('@') as [string, string]
    google.user(name, { domain })
    google.user(P.editor.email.split('@')[0]!, { domain, suspended: true })
    drive.share('Company.md', { domain: google.company.domain }, null)
    drive.share('Company.md', { domain })
    google.admin(account, { groups: true, users: true })
    expect((await check(made.id)).problem ?? null).toBeNull()
    expect(await reads()).toEqual(['done'])
    expect(await both()).toEqual({ editor: [], viewer: ['Company.md'] })
    expect(await closed(id)).toEqual({ 'Anyone.md': 'only_anyone_link', 'Strange.md': 'unknown_kind' })
  })

  test('as a Viewer the account is told nothing and every copy stays closed; as a Contributor they open by themselves', async () => {
    drive.member(account, 'reader')
    drive.addFile('Rules.md', text('rules'))
    drive.share('Rules.md', google.group('Staff', [vi]))
    const made = await connection()
    expect([made.places.map((p) => p.readers), made.missingReaderRights]).toEqual([['none'], []])
    const id = await source(made.id)
    await copied(id)
    expect(await both()).toEqual({ editor: [], viewer: [] })
    expect(await closed(id)).toEqual({ 'Rules.md': 'no_right' })

    // the role is there, and the right to read groups is not
    drive.member(account, 'writer')
    drive.member(google.group('Drive', [ed]), 'reader')
    google.admin(account, {})
    let checked = await check(made.id)
    expect([checked.places.map((p) => p.readers), checked.missingReaderRights, checked.state]).toEqual([['people'], ['Groups Reader'], 'ok'])
    expect(await reads()).toEqual(['done'])
    expect(await closed(id)).toEqual({ 'Rules.md': 'groups_unread' })

    google.admin(account, { groups: true })
    checked = await check(made.id)
    expect([checked.places.map((p) => p.readers), checked.missingReaderRights]).toEqual([['all'], []])
    expect(await reads()).toEqual(['done'])
    expect(await both()).toEqual({ editor: ['Rules.md'], viewer: ['Rules.md'] })
    expect(await closed(id)).toEqual({})
  })

  test('Google that does not answer in time: the answer comes, without its files, and says so', async () => {
    drive.addFile('Rules.md', text('rules'))
    drive.share('Rules.md', vi)
    await copied(await source((await connection()).id))
    await anHourLater()
    server.fail({ path: /\/permissions/, times: 100 }, { kind: 'slow', ms: 6_000 })
    const began = performance.now()
    expect(await finds(P.viewer)).toEqual(['not checked: 1'])
    expect(performance.now() - began).toBeLessThan(4_000)
    server.clearFaults()
    expect(await reads()).toEqual(['done'])
    expect(await finds(P.viewer)).toEqual(['Rules.md'])
  })

  test('a key that was taken back: who could read a file still does for seven days (SRC-9), then nobody', async () => {
    drive.addFile('Rules.md', text('rules'))
    drive.share('Rules.md', vi)
    const id = await source((await connection()).id)
    await copied(id)
    google.revoke(account)
    await anHourLater()
    expect([await finds(P.viewer), await finds(P.editor)]).toEqual([['Rules.md'], []])
    await w.t.admin`update knowledge_connections c set access_ended_at = access_ended_at - interval '8 days' from knowledge_sources s where s.connection_id = c.id and s.id = ${id}`
    await w.t.admin`update knowledge_files set access_checked_at = access_checked_at - interval '8 days' where source_id = ${id}`
    expect(await finds(P.viewer)).toEqual(['not checked: 1'])
  })
})

// ── Confluence ───────────────────────────────────────────────────────────────

for (const product of ['cloud', 'datacenter'] as const) {
  describe(`Confluence, ${product}`, () => {
    const cloud = product === 'cloud'
    const kind = cloud ? ('confluence_cloud' as const) : ('confluence_datacenter' as const)
    let space: ConfluenceSpace
    const reader = () => ({ person: wiki.person('Reader', 'reader@fabrikam.test', { admin: true }) })
    const ed = () => ({ person: wiki.person('Ed', P.editor.email) })
    const vi = () => ({ person: wiki.person('Vi', P.viewer.email) })

    beforeEach(() => {
      wiki = createFakeConfluence({ product, now: () => w.clock.now })
      wiki.token(TOKEN, { account: reader().person, ...(cloud ? { scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, 'read:space.permission:confluence', 'read:group:confluence', 'read:user:confluence'] } : {}) })
      space = wiki.space('HR', 'People', { readers: [reader(), ed(), { group: wiki.group('staff', [vi().person]) }] })
    })
    async function source(): Promise<string> {
      const made = await connect({ kind, address: wiki.address, credential: { token: TOKEN }, places: [space.key] })
      expect(made.places.map((p) => p.readers)).toEqual(['all'])
      return connected({ kind, connectionId: made.id, settings: { space: { id: space.id, key: space.key } }, readersRule: 'source' })
    }

    test('a restriction of a page above holds for all pages below and their files, from the first copy and when it comes later', async () => {
      const top = space.addPage({ title: 'Pay', body: '<p>kingfisher top</p>' })
      const middle = space.addPage({ title: 'Bands', parent: top, body: '<p>kingfisher middle</p>' })
      const low = space.addPage({ title: 'Band 3', parent: middle, body: '<p>kingfisher low</p>' })
      const file = wiki.attach(low, 'rates.csv', 'kingfisher,1')
      const other = space.addPage({ title: 'Lunch', body: '<p>kingfisher lunch</p>' })
      wiki.restrict(middle, [reader(), ed()])
      const ids = await copied(await source())
      expect(Object.keys(ids).sort()).toHaveLength(5)
      const opened = async (person: Person) => {
        const out: string[] = []
        for (const [name, id] of Object.entries({ top, middle, low, file, other })) {
          const key = Object.keys(ids).find((x) => x === id || x.endsWith(id))!
          if ((await app.call(person, 'GET', `${org()}/knowledge/${ids[key]}`)).status === 200) out.push(name)
        }
        return out
      }
      expect([await opened(P.editor), await opened(P.viewer)]).toEqual([['top', 'middle', 'low', 'file', 'other'], ['top', 'other']])
      const found = await finds(P.viewer)
      expect(found.filter((name) => /Band|rates/.test(name))).toEqual([])

      // the page at the top is closed to Ed: nothing below it changed
      wiki.restrict(top, [reader(), vi()])
      await anHourLater()
      expect([await opened(P.editor), await opened(P.viewer)]).toEqual([['other'], ['top', 'other']])
      expect(await finds(P.editor)).toEqual(['Lunch.html'])
    })

    test('SRC-7: a space that is open without an account is read by everybody of the project, until it is closed there', async () => {
      space.addPage({ title: 'Lunch', body: '<p>kingfisher lunch</p>' })
      wiki.spaceReaders('HR', [reader(), ed(), { anonymous: true }])
      wiki.anonymousAccess = true
      const page = space.addPage({ title: 'Pay', body: '<p>kingfisher pay</p>' })
      wiki.restrict(page, [reader(), ed()])
      const id = await source()
      await copied(id)
      expect(await both()).toEqual({ editor: ['Lunch.html', 'Pay.html'], viewer: ['Lunch.html'] })
      expect(await finds(P.owner)).toEqual(['Lunch.html'])
      // the site as a whole asks for an account again: the right in the space alone opens nothing
      wiki.anonymousAccess = false
      await anHourLater()
      expect(await both()).toEqual({ editor: ['Lunch.html', 'Pay.html'], viewer: [] })
      wiki.anonymousAccess = true
      await theNextDay()
      expect(await reads()).toEqual(['done'])
      expect((await both()).viewer).toEqual(['Lunch.html'])
      // nobody says so for a moment: what was read holds, and is asked again
      await theNextDay()
      server.fail({ path: cloud ? /^\/wiki\/api\/v2\/spaces\/\d+$/ : /\/rest\/api\/space\/HR$/, times: 100 }, { kind: 'status', status: 503 })
      await reads()
      expect(await finds(P.viewer)).toEqual(['not checked: 1'])
      server.clearFaults()
      await w.t.admin`update knowledge_sources set readers_next_at = now(), wait_until = null where org_id = ${A}`
      expect(await reads()).toEqual(['done'])
      expect(await finds(P.viewer)).toEqual(['Lunch.html'])
    })

    if (cloud) {
      test('SRC-7: "All Confluence users" are the people of the site who are here, when the token may search for people', async () => {
        const scopes = [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, 'read:space.permission:confluence', 'read:group:confluence', 'read:user:confluence']
        space.addPage({ title: 'Lunch', body: '<p>kingfisher lunch</p>' })
        wiki.spaceReaders('HR', [reader(), { class: 'all-licensed-users' }])
        const id = await source()
        await copied(id)
        expect(await both()).toEqual({ editor: [], viewer: [] })
        wiki.token(TOKEN, { account: reader().person, scopes: [...scopes, 'read:content-details:confluence'] })
        await theNextDay()
        expect(await reads()).toEqual(['done'])
        expect(await both()).toEqual({ editor: ['Lunch.html'], viewer: ['Lunch.html'] })
        expect(await finds(P.owner)).toEqual([])
      })
    }

    test('who left the group that sees the space has lost its pages', async () => {
      space.addPage({ title: 'Lunch', body: '<p>kingfisher lunch</p>' })
      await copied(await source())
      expect(await both()).toEqual({ editor: ['Lunch.html'], viewer: ['Lunch.html'] })
      wiki.group('staff', [])
      await anHourLater()
      expect(await both()).toEqual({ editor: ['Lunch.html'], viewer: [] })
    })

    test('a token that was taken back: who could read a page still does for seven days (SRC-9), then nobody, and the connection says what is wrong', async () => {
      space.addPage({ title: 'Lunch', body: '<p>kingfisher lunch</p>' })
      const id = await source()
      await copied(id)
      wiki.revoke(TOKEN)
      await anHourLater()
      expect(await finds(P.viewer)).toEqual(['Lunch.html'])
      expect(await finds(P.admin)).toEqual([])
      const [connection] = (await w.t.admin`select c.state, c.last_error_code as problem from knowledge_connections c join knowledge_sources s on s.connection_id = c.id where s.id = ${id}`) as Array<{ state: string; problem: string }>
      expect(connection).toEqual({ state: 'failing', problem: 'credential_refused' })
      await w.t.admin`update knowledge_connections c set access_ended_at = access_ended_at - interval '8 days' from knowledge_sources s where s.connection_id = c.id and s.id = ${id}`
      await w.t.admin`update knowledge_files set access_checked_at = access_checked_at - interval '8 days' where source_id = ${id}`
      expect(await finds(P.viewer)).toEqual(['not checked: 1'])
    })
  })
}
