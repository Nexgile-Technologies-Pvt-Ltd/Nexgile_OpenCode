/**
 * SRC-12 (#915) against PostgreSQL and the made-up Google (`test/fakes/fake-google-drive.ts`), over HTTP: a shared drive of
 * Google Drive as a source.
 *
 * - Connecting with the key file of a service account; what Google refuses, with a reason; the key is in no answer.
 * - Choosing a drive or a folder of it, the numbers before the first sync, filters, and a drive that is closed.
 * - Docs, Sheets and Slides come as Office files: the table and the comments of a Doc, and a hidden sheet of a Sheet, are
 *   read as those of a Word and an Excel file (DRD-2, DRD-3). Uploaded files come as they are.
 * - What changes there: new, changed, renamed, moved, trashed, deleted for good, taken to another drive, closed to us; and
 *   each way back, also of a folder whose files no change names.
 * - What is left out with its reason, and errors: each a state of the connection or a reason, and nothing withdrawn for it.
 * - Only Google's two hosts are called, and no name, address, token or key is in a log line.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'
import type { KnowledgeConnection, KnowledgePlace, KnowledgePlaces, KnowledgeSource, KnowledgeSourceChoice, KnowledgeSourceFilters, KnowledgeSourcePreview } from '@nexgile/platform-client'
import { createFakeGoogle, GOOGLE_HOSTS, type FakeGoogle, type FakeServiceAccount, type FakeSharedDrive } from '../../../test/fakes/fake-google-drive.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import type { Person, WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import { unbreakTags } from '../chunker.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { ConnectorRegistry } from '../connectors/connector.ts'
import { GoogleDriveConnector } from '../connectors/google-drive.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { listNotCopied } from '../sources.ts'
import { A, B, clearSources, converted, depsWith, drain, files, log, MANY, openSyncWorld, P, project, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

const FIXTURES = join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures')
const fixture = async (name: string) => new Uint8Array(await Bun.file(join(FIXTURES, name)).arrayBuffer())
const OFFICE = 'application/vnd.openxmlformats-officedocument.'

let server: SourceServer
let net: FakeNetwork
let google: FakeGoogle
let reader: FakeServiceAccount
let handbook: FakeSharedDrive
let connections: ConnectionDeps
let app: WorldApp
let flags: FlagService
let extractor: ReturnType<typeof processExtractor>
let connectionId = ''
let n = 0

beforeAll(async () => {
  await openSyncWorld('kgoogle')
  server = await serveSources([{ answersFor: (h) => google.answersFor(h), handle: (r) => google.handle(r), failure: (s, r) => google.failure(s, r) }], { now: () => w.clock.now })
  net = createFakeNetwork()
  for (const host of Object.values(GOOGLE_HOSTS)) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  connections = { ...w.deps.knowledgeConnections, logger: log.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch } }
  flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_connected_sources', { enabled: true, percent: 100 }]])), logger: log.logger })
  await flags.start()
  app = await w.app({ deps: { flags, knowledgeConnections: connections, logger: log.logger, rateLimitStore: new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 }) } })
  extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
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
  google = createFakeGoogle({ now: () => w.clock.now })
  reader = google.account('nexgile-reader')
  handbook = google.drive('Handbook')
  handbook.member(reader, 'reader')
  server.clearFaults()
  connectionId = connectionOf(await connect()).id
  server.forget()
})
afterEach(() => server.clearFaults())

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
const connect = (over: object = {}, who: Person | null = P.admin) => call('POST', '/knowledge-connections', { kind: 'google_drive', name: `Drive ${++n}`, credential: { serviceAccountKey: reader.keyFile }, ...over }, who)
const connectionOf = (r: Reply): KnowledgeConnection => ok(r, 201).connection
const shown = async (): Promise<KnowledgeConnection> => ok(await call('GET', `/knowledge-connections/${connectionId}`)).connection
const check = async (): Promise<KnowledgeConnection> => ok(await call('POST', `/knowledge-connections/${connectionId}/check`)).connection
const placesOf = (c: KnowledgeConnection) => c.places.map((p) => `${p.name}: ${p.access}`)

async function list(within?: string): Promise<KnowledgePlace[]> {
  const all: KnowledgePlace[] = []
  let cursor: string | null = null
  do {
    const got = ok(await call('GET', `/knowledge-connections/${connectionId}/places?${new URLSearchParams({ kind: 'place', ...(within ? { in: within } : {}), ...(cursor ? { cursor } : {}) })}`)) as KnowledgePlaces
    all.push(...got.places)
    cursor = got.nextCursor
  } while (cursor)
  return all
}
/** The place a person comes to by these names, from the drive on. */
async function placeAt(...names: string[]): Promise<KnowledgePlace> {
  let at: KnowledgePlace | undefined
  for (const name of names) {
    at = (await list(at?.id)).find((p) => p.name === name)
    if (!at) throw new Error(`there is no ${name} to choose`)
  }
  return at!
}
const choose = (place: string, over: { filters?: KnowledgeSourceFilters; projectId?: string | null } = {}) => call('POST', `/knowledge-connections/${connectionId}/sources`, { projectId: project, choice: { place }, ...over })
const o = () => {
  const connectors = new ConnectorRegistry()
  connectors.register(new GoogleDriveConnector(connections))
  return { deps: depsWith([], { connectors, config: { ...DEFAULT_KNOWLEDGE_CONFIG } }), options: MANY }
}
/** Chooses the place and counts it to the end. */
async function counted(path = '', over: Parameters<typeof choose>[1] = {}): Promise<KnowledgeSourcePreview> {
  const { sourceId } = ok(await choose((await placeAt('Handbook', ...path.split('/').filter(Boolean))).id, over), 201).preview
  await drain(sourceId, o())
  return ok(await call('GET', `/knowledge-sources/${sourceId}/preview`)).preview
}
/** Chooses the place, counts it, confirms that everyone of the project reads it, and copies it. */
async function copied(path = '', { convertedToo = true, ...over }: Parameters<typeof choose>[1] & { convertedToo?: boolean } = {}): Promise<string> {
  const { sourceId, countId } = await counted(path, over)
  ok(await call('POST', `/knowledge-sources/${sourceId}/start`, { countId, readers: { rule: 'everyone', confirmed: true } }))
  await drain(sourceId, o())
  if (convertedToo) await converted(sourceId)
  return sourceId
}
/** The source's next run, an hour later. */
async function again(id: string, opts: { full?: boolean } = {}) {
  await converted(id)
  w.clock.now += 3_600_000
  server.forget()
  return (await sync(id, o(), opts)).run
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
    select v.object_id as object, v.version, v.source_version as at, v.source_modified_by as by, v.source_modified_at as changed, v.content_type as type, f.source_url as url
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version where f.source_id = ${sourceId} and f.name = ${name} and f.status <> 'deleted'`) as Array<{ object: string; version: number; at: string; by: string | null; changed: Date | null; type: string; url: string }>
  const bytes = new Uint8Array(await new Response(await w.deps.objects.read(A, row!.object)).arrayBuffer())
  return { ...row!, bytes, text: new TextDecoder().decode(bytes) }
}
/** The requests for a file's bytes. */
const read = () => server.seen.filter((s) => /alt=media|\/export\?/.test(s.path))
const listings = () => server.seen.filter((s) => s.path.startsWith('/drive/v3/files?')).length

/** Converts the source's files as the job does. */
async function convert(sourceId: string): Promise<void> {
  const ingest = createIngestHandler({ objects: w.deps.objects, extractor, config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink }, conversionPlaces(() => 1), { synced: true })
  for (const f of await files(sourceId)) {
    expect([f.name, await ingest({ fileId: f.id, version: f.version }, { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })]).toEqual([f.name, 'ready'])
  }
}
const textIn = async (sourceId: string, name: string) =>
  ((await w.t.admin`select c.text from knowledge_chunks c join knowledge_files f on f.id = c.file_id where f.source_id = ${sourceId} and f.name = ${name} order by c.ordinal`) as Array<{ text: string }>).map((r) => unbreakTags(r.text)).join('\n')

describe('connecting', () => {
  test('with a key file: the drives it is a member of are found, and the key is in no answer, audit row or plain column', async () => {
    google.drive('Not for us')
    google.drive('Team').member(reader, 'writer')
    const r = await connect({ acceptExcessRights: true, credentialExpiresAt: null })
    const connection = connectionOf(r)
    expect(connection).toMatchObject({ kind: 'google_drive', state: 'ok', account: reader.email, credential: 'key', address: null, tenant: null, places: [{ ref: `https://drive.google.com/drive/folders/${handbook.id}`, name: 'Handbook', access: 'read', writable: false }, { name: 'Team', access: 'read', writable: true }] })
    const secret = (JSON.parse(reader.keyFile) as { private_key: string }).private_key.split('\n')[3]!
    const rows = JSON.stringify([await w.t.admin`select id, name, config::text, credential_encrypted::text from knowledge_connections where org_id = ${A}`, await w.t.admin`select details::text from audit_events where org_id = ${A}`])
    for (const text of [r.text, rows, (await call('GET', '/knowledge-connections')).text]) {
      expect(text).not.toContain(secret)
      expect(text).not.toContain('PRIVATE KEY')
    }
    const [audit] = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.connection_created' order by id desc limit 1`) as Array<{ details: object }>
    expect(audit!.details).toEqual({ kind: 'google_drive', sign_in: 'key', expires_at: null, places: 2, closed: 0, excess_rights: [], writable: 1 })
  })

  test('a role stronger than any that is needed is told first, and needs a person’s word; Contributor does not, who is told the readers', async () => {
    for (const role of ['organizer', 'fileOrganizer'] as const) {
      handbook.member(reader, role)
      expect([role, reasonOf(await connect())]).toEqual([role, [409, 'excess_rights']])
    }
    expect(connectionOf(await connect({ acceptExcessRights: true })).places[0]).toMatchObject({ writable: true, readers: 'all', tooStrong: true })
    handbook.member(reader, 'writer')
    expect(connectionOf(await connect()).places[0]).toEqual({ ref: `https://drive.google.com/drive/folders/${handbook.id}`, name: 'Handbook', access: 'read', writable: true, readers: 'all' })
  })

  test('what is refused names the field and the reason', async () => {
    const field = 'credential.serviceAccountKey'
    expect(reasonOf(await connect({ credential: { serviceAccountKey: '{}' } }))).toEqual([400, field, 'key_invalid'])
    expect(reasonOf(await connect({ credential: { serviceAccountKey: createFakeGoogle().account('stranger').keyFile } }))).toEqual([400, field, 'credential_refused'])
    google.api(false)
    expect(reasonOf(await connect())[2]).toBe('api_disabled')
    google.api(true)
    google.policy('drive')
    expect(reasonOf(await connect())[2]).toBe('policy_blocked')
    google.policy(null)
    for (const body of [{ places: ['x'] }, { credential: { token: 'x' } }, { credential: { serviceAccountKey: 'x'.repeat(16_385) } }, { tenant: 'x' }]) expect([body, (await connect(body)).status]).toEqual([body, 400])
  })

  test('an account without a drive, and one whose drives let nobody download: stored, and it says so', async () => {
    handbook.member(reader, null)
    expect(await connectionOf(await connect())).toMatchObject({ state: 'failing', lastErrorCode: 'places_closed', places: [] })
    handbook.member(reader, 'reader')
    expect(await check()).toMatchObject({ state: 'ok', lastErrorCode: null, places: [{ name: 'Handbook', access: 'read' }] })
    handbook.viewersDownload(false)
    expect(await check()).toMatchObject({ state: 'failing', lastErrorCode: 'places_closed', places: [{ name: 'Handbook', access: 'none' }] })
  })

  test('who may: Owners and Admins; an Editor 403, another organisation 404, nobody 401', async () => {
    for (const [who, status] of [[P.owner, 201], [P.editor, 403], [P.viewer, 403], [P.outsider, 404], [null, 401]] as const) expect([status, (await connect({}, who)).status]).toEqual([status, status])
    expect((await app.call(P.outsider, 'GET', `${base(B)}/knowledge-connections/${connectionId}/places?kind=place`)).status).toBe(404)
  })

  test('another key: refused when it does not open a drive that is copied, taken when it does', async () => {
    handbook.addFile('A.md', 'a')
    await copied()
    const next = google.account('next')
    google.drive('Another').member(next, 'reader')
    const change = () => call('PUT', `/knowledge-connections/${connectionId}/credential`, { credential: { serviceAccountKey: next.keyFile } })
    expect((await change()).status).toBe(400)
    expect((await shown()).account).toBe(reader.email)
    handbook.member(next, 'reader')
    expect(ok(await change()).connection).toMatchObject({ account: next.email, state: 'ok' })
    expect(placesOf(await shown())).toEqual(['Handbook: read', 'Another: read'])
  })

  test('its drives cannot be typed in, and its name can be changed', async () => {
    expect((await call('PATCH', `/knowledge-connections/${connectionId}`, { places: [`https://drive.google.com/drive/folders/${handbook.id}`] })).status).toBe(400)
    expect(ok(await call('PATCH', `/knowledge-connections/${connectionId}`, { name: 'Our Drive' })).connection).toMatchObject({ name: 'Our Drive', places: [{ name: 'Handbook' }] })
  })
})

describe('choosing', () => {
  test('drives, and folders of a drive page by page; a closed one is named and cannot be opened or chosen', async () => {
    const quiet = google.drive('Quiet')
    quiet.member(reader, 'reader')
    quiet.viewersDownload(false)
    for (let i = 1; i <= 230; i++) handbook.addFolder(`Folder ${i}`)
    handbook.addFolder("O'Neil \\ Söhne/2026")
    handbook.addFile('Top.md', 'top')
    handbook.addFolder('Pay/Bands')
    handbook.limit('Pay')
    expect((await list()).map((p) => [p.kind, p.name, p.reason])).toEqual([['drive', 'Handbook', null], ['drive', 'Quiet', 'no_access']])
    const drive = await placeAt('Handbook')
    const inside = await list(drive.id)
    expect(inside).toHaveLength(232)
    expect(new Set(inside.map((p) => p.id)).size).toBe(232)
    expect(inside.map((p) => p.name).slice(0, 3)).toEqual(['Folder 1', 'Folder 2', 'Folder 3'])
    expect(inside.find((p) => p.name === 'Pay')).toMatchObject({ kind: 'folder', reason: 'no_access' })
    expect((await list((await placeAt('Handbook', "O'Neil \\ Söhne")).id)).map((p) => p.name)).toEqual(['2026'])
    for (const name of [['Quiet'], ['Handbook', 'Pay']]) {
      const r = await choose((await placeAt(...name)).id)
      expect([r.status, r.body.error.details[0].reason]).toEqual([400, 'no_access'])
    }
  })

  test('nothing outside the connection: another drive, a folder of another drive, a file, half an id', async () => {
    const other = google.drive('Not for us')
    const folder = other.addFolder('Secret')
    // a drive of the connection, whose folder is asked for as if it were in the first one
    const second = google.drive('Second')
    second.member(reader, 'reader')
    const elsewhere = second.addFolder('Plans')
    const file = handbook.addFile('A.md', 'a')
    for (const id of [`drive/${other.id}`, `folder/${handbook.id}/${folder}`, `folder/${handbook.id}/${elsewhere}`, `folder/${handbook.id}/${file}`, `folder/${handbook.id}`, `drive/${handbook.id}/x`, 'drive/', '%', 'site/x', `drive/${encodeURIComponent('../files')}`]) {
      const r = await choose(id)
      expect([id, r.status]).toEqual([id, 400])
    }
    expect((await call('GET', `/knowledge-connections/${connectionId}/places?${new URLSearchParams({ kind: 'place', in: `drive/${other.id}` })}`)).status).toBe(400)
    // an id is a value in the question to Google, and never a part of the question
    server.forget()
    const forged = `x' in parents or name contains 'Secret`
    await call('GET', `/knowledge-connections/${connectionId}/places?${new URLSearchParams({ kind: 'place', in: `folder/${handbook.id}/${encodeURIComponent(forged)}` })}`)
    const asked = server.seen.filter((s) => s.path.startsWith('/drive/v3/files?')).map((s) => new URL(s.path, 'https://x.test').searchParams.get('q'))
    expect(asked).toEqual([`'x\\' in parents or name contains \\'Secret' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`])
  })

  test('a folder: its numbers first, then its files from its own folders on; the choice says where it is', async () => {
    handbook.addFile('HR/Pay/Bands.md', 'bands')
    handbook.addFile('HR/Pay/2026/New.md', 'new')
    handbook.addFile('HR/Leave.md', 'leave')
    handbook.addFile('Top.md', 'top')
    const preview = await counted('HR/Pay')
    expect(preview).toMatchObject({ state: 'counted', files: [{ files: 2 }] })
    expect(await files(preview.sourceId)).toEqual([])
    const id = await copied('HR/Pay')
    expect(await places(id)).toEqual(['2026/New.md', 'Bands.md'])
    const { choice } = ok(await call('GET', `/knowledge-sources/${id}/choice`)) as { choice: KnowledgeSourceChoice }
    expect(choice.choice).toEqual({ place: { id: `folder/${handbook.id}/${handbook.idOf('HR/Pay')}`, kind: 'folder', names: ['Handbook', 'HR', 'Pay'], url: `https://drive.google.com/drive/folders/${handbook.idOf('HR/Pay')}` } })
    handbook.addFile('HR/Pay/Later.md', 'later')
    handbook.addFile('Other.md', 'other')
    expect(await again(id)).toMatchObject({ kind: 'changes', added: 1 })
    expect(await places(id)).toEqual(['2026/New.md', 'Bands.md', 'Later.md'])
  })

  test('filters: types, sizes and folders, as in SharePoint; the same drive twice in a project is refused', async () => {
    handbook.addFile('Rules/A.md', 'a')
    handbook.addFile('Rules/Old/B.md', 'b')
    handbook.addFile('Rules/Prices.csv', 'a,b\n1,2\n')
    handbook.addGoogle('Rules/Plan', 'document', await fixture('word-table.docx'))
    const { id: old } = await placeAt('Handbook', 'Rules', 'Old')
    const { sourceId, leftOut } = await counted('', { filters: { leaveOut: [old], types: [`${OFFICE}wordprocessingml.document`, 'text/markdown'] } })
    expect(leftOut.map((l) => [l.reason, l.files]).sort()).toEqual([['filter_folder', 1], ['filter_type', 1]])
    ok(await call('POST', `/knowledge-sources/${sourceId}/start`, { readers: { rule: 'everyone', confirmed: true } }))
    await drain(sourceId, o())
    expect(await places(sourceId)).toEqual(['Rules/A.md', 'Rules/Plan.docx'])
    const source = (ok(await call('GET', `/spec-projects/${project}/knowledge-sources`)).sources as KnowledgeSource[]).find((s) => s.id === sourceId)!
    expect([source.kind, source.filterable]).toEqual(['google_drive', true])
    const { choice } = ok(await call('GET', `/knowledge-sources/${sourceId}/choice`)) as { choice: KnowledgeSourceChoice }
    expect(choice.filters.leaveOut).toEqual([{ id: old, name: 'Old' }] as never)
    expect(reasonOf(await choose((await placeAt('Handbook')).id))).toEqual([409, 'source_exists'])
  })
})

describe('what is copied', () => {
  test('a shared drive with Docs, Sheets, Slides and uploaded files: each in its folder, with its link, its date and who changed it', async () => {
    const [doc, comments, sheet, slides] = await Promise.all(['word-table.docx', 'word-comments.docx', 'excel-hidden.xlsx', 'slides-notes.pptx'].map(fixture))
    const id = handbook.addGoogle('Plans/Service levels', 'document', doc, { by: 'Mia Member' })
    handbook.addGoogle('Plans/Answer times', 'document', comments)
    handbook.addGoogle('Plans/Rates.xlsx', 'spreadsheet', sheet)
    handbook.addGoogle('Kick-off', 'presentation', slides)
    handbook.addFile('Rules/Refunds.md', '# Refunds\n\nWithin 30 days.')
    handbook.addFile('Rules/Countries', 'country,days\nDE,2\n', { type: 'text/csv' })
    const source = await copied('', { convertedToo: false })
    expect(await places(source)).toEqual(['Kick-off.pptx', 'Plans/Answer times.docx', 'Plans/Rates.xlsx', 'Plans/Service levels.docx', 'Rules/Countries.csv', 'Rules/Refunds.md'])
    const levels = await stored(source, 'Service levels.docx')
    expect(levels).toMatchObject({ version: 1, by: 'Mia Member', type: `${OFFICE}wordprocessingml.document`, url: `https://docs.google.com/file/d/${id}` })
    expect(levels.changed).toBeInstanceOf(Date)
    expect(Buffer.from(levels.bytes).equals(Buffer.from(doc!))).toBe(true)
    expect((await stored(source, 'Refunds.md')).text).toBe('# Refunds\n\nWithin 30 days.')

    // read as the Office files they are now: DRD-2 and DRD-3
    await convert(source)
    const table = await textIn(source, 'Service levels.docx')
    expect(table).toContain('| Plan | First answer | Hours | Notes |')
    expect(table).toContain('| Enterprise | 4 hours | All day |')
    expect(await textIn(source, 'Answer times.docx')).toContain('We answer within 2 days.')
    expect(await textIn(source, 'Refunds.md')).toContain('Within 30 days.')
  })

  test('what a Doc and a Sheet become here is what the same Word and Excel file become', async () => {
    const same: Array<[string, 'document' | 'spreadsheet', string]> = [['word-table.docx', 'document', 'Table'], ['word-comments.docx', 'document', 'Comments'], ['excel-hidden.xlsx', 'spreadsheet', 'Hidden']]
    for (const [file, kind, name] of same) {
      handbook.addGoogle(`Google/${name}`, kind, await fixture(file))
      handbook.addFile(`Office/${name} uploaded.${file.split('.')[1]}`, await fixture(file))
    }
    const source = await copied('', { convertedToo: false })
    await convert(source)
    const result = async (name: string) => {
      const [row] = (await w.t.admin`select v.reading_report as report from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version where f.source_id = ${source} and f.name = ${name}`) as Array<{ report: unknown }>
      return { text: await textIn(source, name), report: row!.report }
    }
    for (const [file, , name] of same) {
      const [google, office] = [await result(`${name}.${file.split('.')[1]}`), await result(`${name} uploaded.${file.split('.')[1]}`)]
      expect(google.text.length).toBeGreaterThan(20)
      expect(google).toEqual(office)
    }
    expect(JSON.stringify((await result('Hidden.xlsx')).report)).toContain('hidden_sheets')
  })

  test('pages of 500, thousands of files: each is read once, and then nothing is read again', async () => {
    handbook.fill({ files: 1_250, perFolder: 30 })
    const source = await copied()
    expect(listings()).toBe(3)
    const asked = read().map((s) => s.path)
    expect([asked.length, new Set(asked).size]).toEqual([1_250, 1_250])
    expect((await places(source)).length).toBe(1_250)
    expect(await again(source)).toMatchObject({ kind: 'changes', state: 'done', listed: 0 })
    expect([listings(), read().length]).toEqual([0, 0])
    // a list of everything finds the same versions, and reads nothing either
    expect(await again(source, { full: true })).toMatchObject({ kind: 'full', listed: 1_250, added: 0, updated: 0 })
    expect(read()).toEqual([])
    // 40 s alone on 4 cores, 57 beside three other files
  }, 180_000)

  test('what changes while the list is read is not missed', async () => {
    handbook.fill({ files: 600, perFolder: 600 })
    const { handle } = google
    let renamed = 0
    google = { ...google, async handle(request) {
      const answer = await handle(request)
      if (request.url.pathname === '/drive/v3/files' && renamed++ === 0) {
        const [first] = (answer.body as { files: Array<{ name: string; mimeType: string }> }).files.filter((f) => f.mimeType === 'text/markdown')
        handbook.rename(`Folder 1/${first!.name}`, 'Renamed.md')
      }
      return answer
    } }
    const source = await copied()
    await again(source)
    expect(listings()).toBe(0)
    expect((await places(source)).filter((path) => path.endsWith('Renamed.md'))).toEqual(['Folder 1/Renamed.md'])
  })

  test('names with quotes, emoji, slashes and 255 characters', async () => {
    const names = ["O'Neil & Söhne (v2).md", '📈 Zahlen 🇩🇪.md', '#1 – 100% sure.md', 'a%20b.md', `${'Ü'.repeat(251)}.md`]
    for (const name of names) handbook.addFile(`R&D 50%/${name}`, `text of ${name}`)
    const source = await copied()
    expect(await places(source)).toEqual(names.map((name) => `R&D 50%/${name}`).sort())
    for (const name of names) expect((await stored(source, name)).text).toBe(`text of ${name}`)
  })

  test('what is left out says why: Google’s other kinds, what may not be downloaded, a Doc over 10 MB, other types, nothing in it', async () => {
    for (const kind of ['form', 'drawing', 'site', 'shortcut'] as const) handbook.addGoogle(`A ${kind}`, kind)
    handbook.addFile('Kept back.md', 'x')
    handbook.block('Kept back.md')
    handbook.addGoogle('Long', 'document', { bytes: () => new Uint8Array(10 * 1024 * 1024 + 1) })
    handbook.addFile('Film.mp4', 'x')
    handbook.addFile('Empty.md', '')
    handbook.addFile('Fine.md', 'fine')
    const preview = await counted()
    // how large a Doc comes out is known when it is read
    expect(preview.files.reduce((sum, f) => sum + f.files, 0)).toBe(2)
    const source = await copied()
    expect(await places(source)).toEqual(['Fine.md'])
    expect(await notCopied(source)).toEqual(['A drawing: unsupported_type', 'A form: unsupported_type', 'A shortcut: unsupported_type', 'A site: unsupported_type', 'Empty.md: empty_file', 'Film.mp4: unsupported_type', 'Kept back.md: blocked', 'Long.docx: export_too_large'])
    // and comes as soon as nothing keeps it back
    handbook.block('Kept back.md', false)
    handbook.change('Long', await fixture('word-table.docx'))
    expect(await again(source)).toMatchObject({ added: 2, failed: 0 })
    expect(await notCopied(source)).toHaveLength(6)
  })
})

describe('what changes there', () => {
  test('new, changed and renamed: a renamed file keeps its copy and is not read, a changed Doc gets a version', async () => {
    handbook.addFile('A.md', 'a')
    handbook.addFile('B.md', 'b')
    handbook.addGoogle('Plan', 'document', await fixture('word-table.docx'))
    const source = await copied()
    const before = await files(source)
    w.clock.now += 1000
    handbook.rename('A.md', 'Z.md')
    handbook.change('B.md', 'b, changed', 'Mia Member')
    handbook.change('Plan', await fixture('word-comments.docx'))
    handbook.addFile('New/C.md', 'c')
    expect(await again(source)).toMatchObject({ kind: 'changes', added: 1, changed: 2 })
    expect(read()).toHaveLength(3)
    expect(await places(source)).toEqual(['B.md', 'New/C.md', 'Plan.docx', 'Z.md'])
    const after = await files(source)
    expect(after.find((f) => f.name === 'Z.md')).toMatchObject({ id: before.find((f) => f.name === 'A.md')!.id, version: 1 })
    expect(after.find((f) => f.name === 'Plan.docx')!.version).toBe(2)
    expect(await stored(source, 'B.md')).toMatchObject({ version: 2, text: 'b, changed', by: 'Mia Member' })
  })

  test('a file that is taken out of the drive is marked as gone with the next run: in the bin, deleted for good, in another drive', async () => {
    const other = google.drive('Other')
    for (const name of ['Bin.md', 'Gone.md', 'Moved.md', 'Stays.md']) handbook.addFile(name, name)
    const source = await copied()
    handbook.trash('Bin.md')
    handbook.remove('Gone.md')
    handbook.move('Moved.md', '', other)
    expect(await again(source)).toMatchObject({ kind: 'changes', withdrawn: 3 })
    expect(read()).toEqual([])
    expect(await places(source)).toEqual(['-Bin.md', '-Gone.md', '-Moved.md', 'Stays.md'])
    const why = (await w.t.admin`select name::text, withdrawn_reason as reason from knowledge_files where source_id = ${source} and source_state = 'withdrawn' order by name`) as Array<{ name: string; reason: string | null }>
    // Google says of a file that it is in the bin, and of the others only that they are not there
    expect(why.map((r) => [r.name, r.reason])).toEqual([['Bin.md', 'deleted'], ['Gone.md', null], ['Moved.md', null]])
  })

  test('folders: renamed and moved without a byte read; in the bin with all that is in it, and back', async () => {
    handbook.addFile('HR/Pay/Bands.md', 'bands')
    handbook.addFile('HR/Pay/2026/New.md', 'new')
    handbook.addFile('HR/Leave.md', 'leave')
    const source = await copied()
    handbook.rename('HR', 'People')
    handbook.move('People/Pay', 'Archive')
    await again(source)
    expect(await places(source)).toEqual(['Archive/Pay/2026/New.md', 'Archive/Pay/Bands.md', 'People/Leave.md'])
    expect(read()).toEqual([])
    const pay = handbook.idOf('Archive/Pay')
    handbook.trash('Archive/Pay')
    expect(await again(source)).toMatchObject({ withdrawn: 2 })
    expect(await places(source)).toEqual(['-Archive/Pay/2026/New.md', '-Archive/Pay/Bands.md', 'People/Leave.md'])
    // Drive names the folder that came back, and none of its files: everything is listed once
    handbook.restore(pay)
    await again(source)
    expect(await places(source)).toEqual(['Archive/Pay/2026/New.md', 'Archive/Pay/Bands.md', 'People/Leave.md'])
    expect(listings()).toBeGreaterThan(0)
    expect(read()).toEqual([])
  })

  test('a folder that comes from another drive brings its files, and one that is made here needs no list', async () => {
    const other = google.drive('Other')
    other.addFile('Old rules/A.md', 'a')
    other.addFile('Old rules/Deep/B.md', 'b')
    handbook.addFile('Here.md', 'here')
    const source = await copied()
    w.clock.now += 1000
    handbook.addFile('Fresh/C.md', 'c')
    expect(await again(source)).toMatchObject({ kind: 'changes', added: 1 })
    expect(listings()).toBe(0)
    other.move('Old rules', '', handbook)
    await again(source)
    expect(await places(source)).toEqual(['Fresh/C.md', 'Here.md', 'Old rules/A.md', 'Old rules/Deep/B.md'])
  })

  test('a folder that is closed to who is not named on it takes its files along, and brings them back when it opens', async () => {
    handbook.addFile('Pay/Bands.md', 'bands')
    handbook.addFile('Rules.md', 'rules')
    const source = await copied()
    handbook.limit('Pay')
    expect(await again(source)).toMatchObject({ withdrawn: 1 })
    expect(await places(source)).toEqual(['-Pay/Bands.md', 'Rules.md'])
    handbook.limit('Pay', false)
    await again(source)
    expect(await places(source)).toEqual(['Pay/Bands.md', 'Rules.md'])
  })

  test('a chosen folder that is in the bin, and a drive that is closed: the place is gone or the connection says it, and nothing is withdrawn', async () => {
    handbook.addFile('HR/Leave.md', 'leave')
    const source = await copied('HR')
    const hr = handbook.idOf('HR')
    handbook.trash('HR')
    expect(await again(source)).toMatchObject({ state: 'failed', error_code: 'place_gone' })
    expect(await places(source)).toEqual(['Leave.md'])
    handbook.restore(hr)
    expect(await again(source)).toMatchObject({ state: 'done' })
    handbook.member(reader, null)
    expect(await again(source)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    expect(await places(source)).toEqual(['Leave.md'])
    expect(await shown()).toMatchObject({ state: 'failing', lastErrorCode: 'places_closed', places: [] })
    handbook.member(reader, 'reader')
    expect(await check()).toMatchObject({ state: 'ok' })
    expect(await again(source)).toMatchObject({ state: 'done' })
  })
})

describe('errors', () => {
  test('a key that was deleted, an API that was turned off: the connection says it, and nothing is withdrawn', async () => {
    handbook.addFile('A.md', 'a')
    const source = await copied()
    google.api(false)
    expect(await again(source)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    expect(await shown()).toMatchObject({ state: 'failing', lastErrorCode: 'api_disabled' })
    google.api(true)
    expect(await check()).toMatchObject({ state: 'ok', lastErrorCode: null })
    google.revoke(reader)
    expect(await again(source)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    expect(await shown()).toMatchObject({ state: 'failing', lastErrorCode: 'credential_refused' })
    expect(await places(source)).toEqual(['A.md'])
  })

  test('Drive asks for time with a 403 or a 429, fails, or cuts a file: tried again, and all is copied', async () => {
    for (let i = 0; i < 5; i++) handbook.addFile(`${i}.md`, `text ${i}`)
    server.fail({ path: '/files?', times: 1 }, { kind: 'status', status: 403 })
    server.fail({ path: 'alt=media', times: 1 }, { kind: 'status', status: 429, retryAfter: 30 })
    server.fail({ path: 'alt=media', times: 1, skip: 1 }, { kind: 'status', status: 500 })
    server.fail({ path: 'alt=media', times: 1, skip: 2 }, { kind: 'cut', afterBytes: 3 })
    const source = await copied()
    expect(await places(source)).toEqual(['0.md', '1.md', '2.md', '3.md', '4.md'])
    expect(await shown()).toMatchObject({ state: 'ok' })
  })

  test('a list with holes is not believed: nothing counts as gone', async () => {
    for (const name of ['A.md', 'B.md']) handbook.addFile(name, name)
    const source = await copied()
    google.incomplete()
    expect(await again(source, { full: true })).toMatchObject({ state: 'done', withdrawn: 0 })
    expect(await places(source)).toEqual(['A.md', 'B.md'])
  })

  test('a place to go on from that Google refuses: everything is listed once more, and nothing is copied twice', async () => {
    handbook.fill({ files: 600 })
    const source = await copied()
    server.fail({ path: '/changes?', times: 1 }, { kind: 'status', status: 410 })
    expect(await again(source)).toMatchObject({ state: 'done', added: 0, withdrawn: 0 })
    expect(listings()).toBe(2)
    expect(read()).toEqual([])
    expect(await places(source)).toHaveLength(600)
  })

  test('a file that goes between the list and its reading, and one that is closed meanwhile', async () => {
    for (const name of ['A.md', 'B.md', 'C.md']) handbook.addFile(name, name)
    const { sourceId, countId } = await counted()
    handbook.trash('A.md')
    handbook.block('B.md')
    ok(await call('POST', `/knowledge-sources/${sourceId}/start`, { countId, readers: { rule: 'everyone', confirmed: true } }))
    await drain(sourceId, o())
    expect(await places(sourceId)).toEqual(['C.md'])
    expect(await notCopied(sourceId)).toEqual(['A.md: not_found', 'B.md: blocked'])
  })
})

test('as at the source: while the account is a Viewer, who is not told the readers, nobody reads a file of it', async () => {
  handbook.addFile('A.md', 'a')
  const { sourceId, countId } = await counted()
  ok(await call('POST', `/knowledge-sources/${sourceId}/start`, { countId }))
  await drain(sourceId, o())
  const [file] = (await w.t.admin`select id, access_state as state from knowledge_files where source_id = ${sourceId}`) as Array<{ id: string; state: string }>
  expect(file!.state).toBe('unknown')
  for (const who of [P.owner, P.admin, P.editor]) expect((await call('GET', `/knowledge-files/${file!.id}`, undefined, who)).status).toBe(404)
})

test('only Google was called, and no name, address, token or key is in a log line', () => {
  expect(new Set(net.calls.map((address) => new URL(address).host))).toEqual(new Set([GOOGLE_HOSTS.signIn, GOOGLE_HOSTS.api]))
  const lines = log.lines.map((line) => JSON.stringify(line)).join('\n')
  expect(lines.length).toBeGreaterThan(1000)
  for (const secret of ['Handbook', 'Bands', 'Refunds', 'Mia', 'gserviceaccount', 'ya29', 'PRIVATE KEY', handbook.id, 'googleapis.com/drive']) expect([secret, lines.includes(secret)]).toEqual([secret, false])
})
