/**
 * SRC-11 (#914) against PostgreSQL: a connected source of which only the searchable text and a link are kept, with a document
 * system in memory (memory-connector.ts), the real converter, the queue's jobs run in the test, and PLT-17's objects service
 * on the in-memory store, whose objects are counted.
 *
 * - **Nothing is stored**: after a sync, a conversion that failed and an email with attachments there is no object of the
 *   source; the search, the page of the text and the agent work; each original was read once.
 * - **Preview and download** lead to the original; who may not read the file here is told nothing of it.
 * - **The source and the first reading**: it does not answer, asks for time, or has another version by then.
 * - **An image for the agent**: shown, or why not. **Pictures** in a file, for the page.
 * - **The change** between both modes, with earlier versions and attachments; who may make it, and the kill switch.
 * - **Read again** after the converter changed, without a person, so many a day.
 * - **Space**: the text counts. Both numbers on the source and for the organisation. (60 GB: knowledge-places.integration.ts.)
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { KnowledgeFileDetail, StorageUsage, type KnowledgeSource } from '@nexgile/platform-client'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { BASE, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { createAttachmentsHandler } from '../attachments.ts'
import { DEFAULT_KNOWLEDGE_CONFIG, type KnowledgeConfig } from '../config.ts'
import { ConnectorError, ConnectorRegistry } from '../connectors/connector.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler, SOURCE_WAITS_MS } from '../ingest.ts'
import { createOriginals, type Originals } from '../originals.ts'
import { ATTACHMENTS_JOB, INGEST_JOB, INGEST_MAX_ATTEMPTS, LET_GO_JOB, RECONVERT_JOB, SYNC_INGEST_JOB } from '../queue.ts'
import { createReconvertHandler } from '../reconvert.ts'
import { createLetGoHandler } from '../source-originals.ts'
import type { SyncDeps } from '../sync.ts'
import { MemoryConnector, type Original } from './memory-connector.ts'
import { filledPdf } from '@nexgile/file-readers/testing/filled-pdf'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { A, clearSources, connected, connection, depsWith, files, items, lastRun, log, MANY, now, openSyncWorld, P, project, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
const places = conversionPlaces(() => 2)
const png = new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', 'checkout-screen.png')))
const PNG = 'image/png'
const services: FlagService[] = []

let m: MemoryConnector
let kept: Originals
let app: WorldApp

const originalsWith = (enabled: () => boolean = () => true): Originals => {
  const connectors = new ConnectorRegistry()
  connectors.register(m)
  return createOriginals({ objects: w.deps.objects, connectors, extractor: () => extractor, enabled, now: () => w.clock.now, logger: log.logger })
}
/** What this worker read is no longer in its memory, as in another process. */
const forgetful = () => void (kept = originalsWith())

async function appWith(rules: Record<string, unknown> = {}): Promise<WorldApp> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(Object.entries(rules)) as never), logger: log.logger })
  await flags.start()
  services.push(flags)
  return w.app({ deps: { flags, originals: { read: (...a) => kept.read(...a), keep: (...a) => kept.keep(...a) }, logger: log.logger } })
}

beforeAll(async () => {
  await openSyncWorld('ktext')
  await ensureInternalAgentClient(w.t.db)
  app = await appWith()
}, 120_000)
afterAll(async () => {
  for (const s of services) s.stop()
  await w?.close()
})
beforeEach(async () => {
  w.clock.now += 3_600_000
  await clearSources()
  await w.t.admin`update jobs set status = 'done' where org_id = ${A} and status = 'queued'`
  m = new MemoryConnector()
  forgetful()
  before = await allObjects()
  log.lines.length = 0
})

const o = (over: Partial<SyncDeps> = {}) => ({ deps: depsWith([m], { originals: kept, ...over }), options: MANY })
/** A source with a connection, whose files stay there unless a test says otherwise. */
async function source(originals: 'copied' | 'at_source' = 'at_source'): Promise<string> {
  const id = await connected({ connectionId: await connection() })
  await w.t.admin`update knowledge_sources set originals = ${originals} where id = ${id}`
  return id
}
const jobCtx = (attempt = 1) => ({ orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt, maxAttempts: INGEST_MAX_ATTEMPTS, now })
const readDeps = () => ({ objects: w.deps.objects, originals: kept, extractor, enabled: () => true })

/** Runs the queued jobs of these kinds that are due, oldest first. */
async function run<T>(kinds: readonly string[], work: (payload: Record<string, unknown>) => Promise<T>): Promise<T[]> {
  const jobs = (await w.t.admin`
    select id, payload from jobs where org_id = ${A} and kind = any(${`{${kinds.join(',')}}`}::text[]) and status = 'queued' and run_at <= ${now()} order by created_at, id`) as Array<{ id: string; payload: Record<string, unknown> }>
  const out: T[] = []
  for (const job of jobs) {
    out.push(await work(job.payload))
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return out
}
const convert = (attempt = 1) =>
  run([INGEST_JOB, SYNC_INGEST_JOB], (payload) => createIngestHandler({ ...readDeps(), config: DEFAULT_KNOWLEDGE_CONFIG, auditSink: w.deps.auditSink }, places)(payload, jobCtx(attempt)).catch((err: Error) => err.name))
const attach = () => run([ATTACHMENTS_JOB], (payload) => createAttachmentsHandler({ ...readDeps(), refuses: async () => false, audit: w.deps.auditSink, config: DEFAULT_KNOWLEDGE_CONFIG }, places)(payload, jobCtx()))
/** Converts what waits and adds what is attached to it, until nothing is left. */
async function settle(): Promise<void> {
  while ((await convert()).length + (await attach()).length > 0);
}
const letGo = (batch?: number) => run([LET_GO_JOB], (payload) => createLetGoHandler({ objects: w.deps.objects }, batch ? { batch } : {})(payload, jobCtx()))
const readAgain = () => run([RECONVERT_JOB], (payload) => createReconvertHandler({ ...readDeps(), config: DEFAULT_KNOWLEDGE_CONFIG, auditSink: w.deps.auditSink }, places)(payload, jobCtx()))

/** The stored objects of the class `knowledge` that came with this test and were not deleted. */
let before = 0
const allObjects = async () => Number(((await w.t.admin`select count(*)::int as n from objects where org_id = ${A} and class = 'knowledge' and state <> 'deleted'`) as Array<{ n: number }>)[0]!.n)
const objects = async () => (await allObjects()) - before
interface VersionRow {
  name: string
  status: string
  failed: string | null
  version: number
  stored: boolean
  ref: string | null
  text: number | null
  size: number
  chunks: string | null
}
/** The versions of the source's files and of what is attached to them. */
const versions = async (sourceId: string) => [
  ...((await w.t.admin`
    select f.name, f.status, f.failed_reason as failed, v.version, v.object_id is not null as stored, v.original_ref as ref, v.text_bytes::int as text, v.size_bytes::int as size,
      (select md5(string_agg(c.text, '|' order by c.ordinal)) from knowledge_chunks c where c.file_id = v.file_id and c.version = v.version) as chunks
    from knowledge_files f join knowledge_versions v on v.file_id = f.id left join knowledge_files e on e.id = f.attached_to
    where (f.source_id = ${sourceId} or e.source_id = ${sourceId}) and f.status <> 'deleted' order by f.name collate "C", v.version`) as VersionRow[]),
]
const search = async (q: string, who = P.viewer) => ((await app.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge/search?q=${encodeURIComponent(q)}`)).body.hits as Array<{ name: string; sourceUrl?: string }>)
const fileUrl = (id: string, more = '') => `/api/v1/orgs/${A}/knowledge/${id}${more}`
const detail = async (id: string) => KnowledgeFileDetail.parse((await app.call(P.viewer, 'GET', fileUrl(id))).body)
const sourceOf = async (id: string, who = P.owner): Promise<KnowledgeSource> => ((await app.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-sources`)).body.sources as KnowledgeSource[]).find((s) => s.id === id)!
const setMode = (id: string, originals: string, who: Person | null = P.owner, to = app) => to.call(who, 'PUT', `/api/v1/orgs/${A}/knowledge-sources/${id}/originals`, { originals })
const refusal = (r: { status: number; body: { error?: { code?: string; details?: { reason?: string; url?: string } } } }) => [r.status, r.body.error?.code, r.body.error?.details?.reason, r.body.error?.details?.url]

const RATES: Original = { id: 'rates', name: 'Travel rates.md', text: '# Travel\n\nThe zanzibar allowance is 40 euros a day.' }

/** The tool in an answer of the viewer's own chat, which may only read. */
async function look(fileId: string, more: Record<string, unknown> = {}) {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${project}, ${P.viewer.userId})`
  await w.t.admin`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, skill_reads) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5, '{}'::jsonb)`
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: P.viewer.userId, orgId: A, projectId: project, scopes: ['specs:read'], ttlSeconds: 900, now: now(), turn: { chatId, messageId } })
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
  try {
    const res = (await client.callTool({ name: 'view_knowledge_image', arguments: { fileId, ...more } })) as { isError?: boolean; structuredContent?: { shown?: boolean; notShown?: string | null }; content: Array<{ type: string; data?: string; text?: string }> }
    return { shown: res.structuredContent?.shown, why: res.structuredContent?.notShown, bytes: res.content.find((c) => c.type === 'image')?.data, text: res.content.find((c) => c.type === 'text')?.text, isError: res.isError }
  } finally {
    await client.close()
  }
}

describe('a source of which only the text is kept', () => {
  test('stores no object: the search, the page of the text and the address work, and each original was read once', async () => {
    m.put(RATES, { id: 'csv', name: 'Prices.csv', text: 'item,price\nmarigold,12\n', contentType: 'text/csv' })
    const id = await source()
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', listed: 2, added: 2, failed: 0 })
    expect(await objects()).toBe(0)
    await settle()
    expect(await objects()).toBe(0)
    expect(m.reads.sort()).toEqual(['csv', 'rates'])
    const rows = await versions(id)
    expect(rows).toMatchObject([
      { name: 'Prices.csv', status: 'ready', stored: false, ref: 'csv' },
      { name: 'Travel rates.md', status: 'ready', stored: false, ref: 'rates', size: Buffer.byteLength(RATES.text) },
    ])
    for (const r of rows) expect(r.text).toBeGreaterThan(10)
    expect(await search('zanzibar')).toMatchObject([{ name: 'Travel rates.md', sourceUrl: 'https://docs.example.test/rates' }])
    const [file] = (await files(id)).filter((f) => f.external_id === 'rates')
    expect((await app.call(P.viewer, 'GET', fileUrl(file!.id, '/text'))).text).toContain('40 euros a day')
    const got = await detail(file!.id)
    expect(got.file.atSource).toEqual({ url: 'https://docs.example.test/rates' })
    expect(got.versions).toMatchObject([{ version: 1, downloadable: false, atSource: true, comparable: true }])
    // both sizes; of files that not everyone may read, for who manages the connection only (SRC-6)
    const size = { originals: rows[0]!.size + rows[1]!.size, text: rows[0]!.text! + rows[1]!.text!, stored: 0 }
    expect(await sourceOf(id)).toMatchObject({ originals: 'at_source', size, fileCount: 2 })
    expect((await sourceOf(id, P.viewer)).size).toEqual(size)
    await w.t.admin`update knowledge_sources set readers_rule = 'people' where id = ${id}`
    expect(await sourceOf(id, P.viewer)).toMatchObject({ originals: 'at_source', size: null })
    expect((await sourceOf(id)).size).toEqual(size)
    const usage = StorageUsage.parse((await app.call(P.owner, 'GET', `/api/v1/orgs/${A}/storage/usage`)).body)
    expect(usage.atSource).toEqual({ files: 2, bytes: size.originals, textBytes: size.text })
    expect(JSON.stringify(log.lines)).not.toMatch(/Travel rates|docs\.example|zanzibar/)
  })

  test('preview and download answer the address of the original, and nobody else hears of the file', async () => {
    m.put(RATES, { id: 'plan', name: 'Plan.pdf', text: new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', 'rate-limits.pdf'))), contentType: 'application/pdf', url: null })
    const id = await source()
    await sync(id, o())
    await settle()
    const [plan, rates] = await files(id)
    for (const what of ['download', 'preview']) {
      expect([what, refusal(await app.call(P.viewer, 'GET', fileUrl(rates!.id, `/versions/1/${what}`)))]).toEqual([what, [409, 'conflict', 'at_source', 'https://docs.example.test/rates']])
      expect([what, refusal(await app.call(P.viewer, 'GET', fileUrl(plan!.id, `/versions/1/${what}`)))]).toEqual([what, [409, 'conflict', 'at_source', undefined]])
      expect([what, (await app.call(P.outsider, 'GET', fileUrl(rates!.id, `/versions/1/${what}`))).status]).toEqual([what, 404])
    }
    // SRC-6: closed there, closed here
    await w.t.admin`update knowledge_files set access_state = 'mirrored' where id = ${rates!.id}`
    expect((await app.call(P.viewer, 'GET', fileUrl(rates!.id, '/versions/1/download'))).status).toBe(404)
  })

  test('whatever names a version says where it is, so that nobody is offered a download that is refused', async () => {
    m.put(RATES)
    const [away, copied] = [await source(), await source('copied')]
    for (const id of [away, copied]) await sync(id, o())
    await settle()
    const base = `/api/v1/orgs/${A}`
    const made = async (path: string, body: unknown) => {
      const res = await app.call(P.owner, 'POST', `${base}${path}`, body)
      expect([path, res.status, res.status < 300 ? '' : res.text]).toEqual([path, 201, ''])
      return res.body
    }
    const { id: documentId } = await made(`/spec-projects/${project}/documents`, { kind: 'system_design', scope: 'service', name: 'allowances', title: 'Allowances' })
    const place = { url: 'https://docs.example.test/rates', source: { name: (await sourceOf(away)).name, kind: (await sourceOf(away)).kind }, email: null }
    for (const [id, at] of [[away, place], [copied, undefined]] as const) {
      const target = { kind: 'knowledge', fileId: (await files(id))[0]!.id, quote: 'The zanzibar allowance is 40 euros a day.' }
      const named = { id: Bun.randomUUIDv7() }
      await w.t.admin`
        insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, file_id, file_version, quote, quote_sha256, source, activated_at)
        values (${named.id}, ${A}, ${project}, ${documentId}, '#overview', 'Overview', 'knowledge', ${target.fileId}, 1, ${target.quote}, ${new Bun.CryptoHasher('sha256').update(target.quote).digest('hex')}, 'person', ${now()})`
      const { point } = await made(`/spec-projects/${project}/open-points`, { title: 'How much is it?', sides: [{ target }, { target: { kind: 'statement', statement: 'It is 50 euros.' } }] })
      const entry = await made(`/documents/${documentId}/past-versions`, { version: id === away ? '1.0' : '1.1', datedOn: '2020-03-12', author: null, approvedBy: null, approvedOn: null, meaning: null, fileId: target.fileId, url: null })
      const listed = async () => {
        const source = (await app.call(P.viewer, 'GET', `${base}/documents/${documentId}/sources`)).body.items.find((i: { id: string }) => i.id === named.id)
        const side = (await app.call(P.viewer, 'GET', `${base}/spec-projects/${project}/open-points/${point.number}`)).body.point.sides[0]
        const { proof } = (await app.call(P.viewer, 'GET', `${base}/documents/${documentId}/past-versions`)).body.items.find((i: { id: string }) => i.id === entry.id)
        return [source.atSource, side.atSource, proof.atSource]
      }
      expect(await listed()).toEqual([at, at, at])
      // SRC-6: who may not read the file hears nothing of it
      await w.t.admin`update knowledge_files set access_state = 'mirrored' where id = ${target.fileId}`
      expect(await listed()).toEqual([undefined, undefined, undefined])
    }
  })

  test('a table of earlier versions is read at the source, and says why it cannot be', async () => {
    m.put({ id: 'history', name: 'History.csv', contentType: 'text/csv', text: 'Document;Version;Date\nnobody;1.0;2022-01-02\n' })
    const id = await source()
    await sync(id, o())
    await settle()
    const [file] = await files(id)
    const table = () => app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/past-versions/table`, { fileId: file!.id, withoutNames: false })
    forgetful()
    expect(await table()).toMatchObject({ status: 200, body: { rows: [{ row: 2, state: 'problem', problem: 'document_unknown' }] } })
    forgetful()
    m.onRead = () => {
      throw new ConnectorError('unavailable')
    }
    expect(refusal(await table())).toEqual([503, 'unavailable', 'source_unavailable', undefined])
    expect(await objects()).toBe(0)
  })

  test('a changed original gets a new version, one with the same bytes none, and the text of the version before stays to be compared', async () => {
    m.put(RATES)
    const id = await source()
    await sync(id, o())
    await settle()
    m.change('rates', { text: '# Travel\n\nThe mauritius allowance is 55 euros a day.' })
    w.clock.now += 3_600_000
    expect((await sync(id, o())).run).toMatchObject({ changed: 1 })
    await settle()
    expect((await versions(id)).map((v) => [v.version, v.stored])).toEqual([[1, false], [2, false]])
    expect([(await search('zanzibar')).length, (await search('mauritius')).length]).toEqual([0, 1])
    const [file] = await files(id)
    expect((await detail(file!.id)).versions.map((v) => v.comparable)).toEqual([true, true])
    m.change('rates', { name: 'Rates.md' })
    w.clock.now += 3_600_000
    expect((await sync(id, o())).run).toMatchObject({ changed: 0, updated: 1 })
    expect(await objects()).toBe(0)
  })

  test('a file that cannot be read leaves no bytes behind', async () => {
    m.put({ id: 'broken', name: 'Broken.docx', text: 'PK\u0003\u0004 this is no document', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
    const id = await source()
    await sync(id, o())
    await settle()
    expect(await versions(id)).toMatchObject([{ status: 'failed', failed: 'convert_error', stored: false, ref: 'broken' }])
    expect(await objects()).toBe(0)
  })

  test('personal data that the policy hides is hidden each time the original is read, and what it refuses leaves nothing', async () => {
    const policy = (rule: string | null) =>
      rule === null
        ? w.t.admin`update organizations set settings = settings #- '{specs,personalData}' where id = ${A}`
        : w.t.admin`update organizations set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}') || jsonb_build_object('personalData', jsonb_build_object('email', ${rule}::text))) where id = ${A}`
    const id = await source()
    m.put({ id: 'letter', name: 'Letter.md', text: '# Letter\n\nWrite to anna.brandtner@web-post.net about the pelican.' })
    const letter = async () => (await versions(id)).map((v) => [v.status, v.version, v.stored, v.ref])
    try {
      await policy('mask')
      await sync(id, o())
      await settle()
      expect(await letter()).toEqual([['ready', 1, false, 'letter']])
      const [f] = await files(id)
      const text = async () => (await app.call(P.viewer, 'GET', fileUrl(f!.id, '/text'))).text
      expect(await text()).toContain('pelican')
      expect(await text()).not.toContain('brandtner')
      const bytes = async () => new TextDecoder().decode(await kept.read(w.t.db, { orgId: A, fileId: f!.id, version: 1 }, { maxBytes: 100_000 }))
      for (const from of ['memory', 'source']) {
        if (from === 'source') forgetful()
        expect([from, await bytes()]).toEqual([from, expect.stringContaining('pelican')])
        expect(await bytes()).not.toContain('brandtner')
      }
      m.forget()
      expect((await sync(id, o(), { full: true })).run).toMatchObject({ unchanged: 1, changed: 0 })
      expect(await objects()).toBe(0)

      // copied from now on: the copy is without the values too
      expect((await setMode(id, 'copied')).status).toBe(200)
      await sync(id, o())
      await settle()
      const [stored] = (await w.t.admin`select v.object_id as id from knowledge_versions v join knowledge_files f on f.id = v.file_id and f.current_version = v.version where f.id = ${f!.id}`) as Array<{ id: string }>
      const copy = await new Response(await w.deps.objects.read(A, stored!.id)).text()
      expect(copy).toContain('pelican')
      expect(copy).not.toContain('brandtner')
      expect(await objects()).toBe(1)
    } finally {
      await policy(null)
    }

    // the policy asks about it, and in a sync there is nobody to ask
    const other = await source()
    m.put({ id: 'second', name: 'Second letter.md', text: '# Letter\n\nWrite to emil.vorster@web-post.net about the heron.' })
    await sync(other, o())
    await settle()
    const refused = (await versions(other)).filter((v) => v.name === 'Second letter.md')
    expect(refused.map((v) => [v.status, v.stored, v.ref, v.chunks])).toEqual([['refused', false, null, null]])
  })

  test('the files attached to an email become files whose bytes stay in it', async () => {
    m.put({ id: 'mail', name: 'Offer.eml', contentType: 'message/rfc822', text: emlFile({ subject: 'Offer', from: ['Ada Example', 'ada.example@acme.test'], text: 'The vermilion tier.', attachments: [{ name: 'terms.txt', type: 'text/plain', bytes: 'The cobalt terms hold for two years.' }, { name: 'screen.png', type: PNG, bytes: png }] }) })
    const id = await source()
    await sync(id, o())
    await settle()
    expect(await objects()).toBe(0)
    const rows = await versions(id)
    expect(rows.map((r) => [r.name, r.status, r.stored, r.ref])).toEqual([
      ['Offer - screen.png', 'ready', false, 'attached'],
      ['Offer - terms.txt', 'ready', false, 'attached'],
      ['Offer.eml', 'ready', false, 'mail'],
    ])
    expect(await search('cobalt')).toMatchObject([{ name: 'Offer - terms.txt' }])
    const attached = (await w.t.admin`select id from knowledge_files where org_id = ${A} and name = 'Offer - screen.png' and status = 'ready'`) as Array<{ id: string }>
    expect((await detail(attached[0]!.id)).file).toMatchObject({ source: null, atSource: { url: 'https://docs.example.test/mail' } })
    forgetful()
    expect(await look(attached[0]!.id)).toMatchObject({ shown: true, bytes: Buffer.from(png).toString('base64') })
    // the same again changes nothing
    m.change('mail', {})
    w.clock.now += 3_600_000
    await sync(id, o())
    await settle()
    expect((await versions(id)).map((r) => r.version)).toEqual([1, 1, 1])
  })

  test('the photo of an iPhone in it is shown as a JPEG, which is made again each time, also by a newer program that writes other bytes', async () => {
    m.put({ id: 'mail', name: 'Receipt.eml', contentType: 'message/rfc822', text: emlFile({ subject: 'Receipt', text: 'The photo of the receipt.', attachments: [{ name: 'IMG_0001.HEIC', type: 'image/heic', bytes: await madeUpPicture('photo.heic').bytes() }] }) })
    const id = await source()
    await sync(id, o())
    await settle()
    expect((await versions(id)).map((r) => [r.name, r.stored, r.ref])).toEqual([['Receipt - IMG_0001.jpg', false, 'attached'], ['Receipt.eml', false, 'mail']])
    const [photo] = (await w.t.admin`select id from knowledge_files where org_id = ${A} and name = 'Receipt - IMG_0001.jpg' and status <> 'deleted'`) as Array<{ id: string }>
    forgetful()
    const shown = await look(photo!.id)
    expect(shown).toMatchObject({ shown: true })
    await w.t.admin`update knowledge_versions set sha256 = ${'0'.repeat(64)} where file_id = ${photo!.id}`
    forgetful()
    expect(await look(photo!.id)).toEqual(shown)
  })
})

describe('a PDF with files at its source', () => {
  test('they become files whose bytes stay in it, and are stored with it when the source keeps copies', async () => {
    const pdf = filledPdf([{ words: [[72, 760, 'Tender for a footbridge over the river at the old mill']] }], [{ name: 'terms.txt', content: 'Nobody works on a turquoise Sunday.' }, { name: 'plan.dwg', content: 'x' }])
    m.put({ id: 'tender', name: 'Tender.pdf', contentType: 'application/pdf', text: pdf })
    const id = await source()
    await sync(id, o())
    await settle()
    expect(await objects()).toBe(0)
    expect((await versions(id)).map((r) => [r.name, r.status, r.stored, r.ref])).toEqual([['Tender - terms.txt', 'ready', false, 'attached'], ['Tender.pdf', 'ready', false, 'tender']])
    expect(await search('turquoise')).toMatchObject([{ name: 'Tender - terms.txt' }])
    const [attached] = (await w.t.admin`select id from knowledge_files where org_id = ${A} and name = 'Tender - terms.txt' and status = 'ready'`) as Array<{ id: string }>
    forgetful()
    expect((await detail(attached!.id)).file).toMatchObject({ source: null, atSource: { url: 'https://docs.example.test/tender' } })

    w.clock.now += 3_600_000
    expect((await setMode(id, 'copied')).status).toBe(200)
    await sync(id, o())
    expect(await attach()).toMatchObject([{ added: 0, changed: 0, same: 1 }])
    expect((await versions(id)).map((r) => [r.name, r.version, r.stored])).toEqual([['Tender - terms.txt', 1, true], ['Tender.pdf', 1, true]])
  })
})

describe('the source and the first reading', () => {
  test('a source that does not answer is asked again, then the file says so, and the next sync reads it', async () => {
    m.put(RATES)
    const id = await source()
    await sync(id, o())
    forgetful()
    m.onRead = () => {
      throw new ConnectorError('unavailable')
    }
    const [job] = (await w.t.admin`select id from jobs where org_id = ${A} and kind = ${SYNC_INGEST_JOB} and status = 'queued'`) as Array<{ id: string }>
    expect(await convert(1)).toEqual(['OriginalAway'])
    expect((await versions(id))[0]).toMatchObject({ status: 'processing' })
    await w.t.admin`update jobs set status = 'queued' where id = ${job!.id}`
    expect(await convert(INGEST_MAX_ATTEMPTS)).toEqual(['failed'])
    expect((await versions(id))[0]).toMatchObject({ status: 'failed', failed: 'source_unavailable', stored: false })
    m.onRead = null
    w.clock.now += 3_600_000
    await sync(id, o())
    expect((await versions(id))[0]).toMatchObject({ status: 'processing', failed: null })
    await settle()
    expect((await versions(id))[0]).toMatchObject({ status: 'ready', version: 1 })
    expect(await search('zanzibar')).toHaveLength(1)
  })

  /** The database has its own clock. */
  const syncedNow = (id: string) => w.t.admin`update knowledge_versions v set uploaded_at = ${now()} from knowledge_files f where f.id = v.file_id and f.source_id = ${id}`

  test('a source that asks for time is left alone until then, by every file, and no try is lost', async () => {
    m.put(RATES, { id: 'two', name: 'Two.md', text: 'The second of them.' })
    const id = await source()
    await sync(id, o())
    await syncedNow(id)
    forgetful()
    m.forget()
    m.onRead = () => {
      throw new ConnectorError('throttled', { retryAfter: '600' })
    }
    expect(await convert(INGEST_MAX_ATTEMPTS)).toEqual(['waiting', 'waiting'])
    // the second file did not even ask
    expect(m.reads).toHaveLength(1)
    const [row] = (await w.t.admin`select wait_until as until from knowledge_sources where id = ${id}`) as Array<{ until: Date }>
    expect(row!.until.getTime()).toBe(w.clock.now + 600_000)
    m.onRead = null
    expect(await convert()).toEqual([])
    w.clock.now += 600_001
    expect(await convert()).toEqual(['ready', 'ready'])
  })

  test('a source that asks for time for hours ends in words', async () => {
    m.put(RATES)
    const id = await source()
    await sync(id, o())
    await syncedNow(id)
    forgetful()
    m.onRead = () => {
      throw new ConnectorError('throttled', { retryAfter: '600' })
    }
    w.clock.now += SOURCE_WAITS_MS - 1
    expect(await convert()).toEqual(['waiting'])
    w.clock.now += 600_001
    expect(await convert()).toEqual(['failed'])
    expect((await versions(id))[0]).toMatchObject({ failed: 'source_unavailable' })
  })

  test('an original that changed since the list is read as it is now', async () => {
    m.put(RATES)
    const id = await source()
    await sync(id, o())
    forgetful()
    const text = '# Travel\n\nThe comoros allowance is 70 euros a day.'
    m.change('rates', { text })
    m.onRead = () => ({ version: 'v2', modifiedAt: now() })
    await settle()
    expect((await versions(id))[0]).toMatchObject({ status: 'ready', version: 1, size: Buffer.byteLength(text) })
    expect((await files(id))[0]).toMatchObject({ source_version: 'v2' })
    expect(await search('comoros')).toHaveLength(1)
    // the next sync has nothing to do for it
    m.onRead = null
    w.clock.now += 3_600_000
    expect((await sync(id, o())).run).toMatchObject({ added: 0, changed: 0 })
    expect(await objects()).toBe(0)
  })
})

describe('the agent looks at an image', () => {
  let id = ''
  let image = ''
  beforeEach(async () => {
    m.put({ id: 'screen', name: 'Checkout.png', text: png, contentType: PNG }, RATES)
    id = await source()
    await sync(id, o())
    await settle()
    image = (await files(id)).find((f) => f.external_id === 'screen')!.id
    forgetful()
    m.forget()
  })

  test('which is read at the source for the call, and not once more for the next one', async () => {
    const got = await look(image)
    expect(got).toMatchObject({ shown: true, why: null, bytes: Buffer.from(png).toString('base64') })
    expect((await look(image)).shown).toBe(true)
    expect(m.reads).toEqual(['screen'])
    expect(await objects()).toBe(0)
  })

  test('and is told why it cannot: no answer, another image by now, gone, switched off, or closed', async () => {
    const why = async () => {
      forgetful()
      const { shown, why: code, text } = await look(image)
      return [shown, code, text]
    }
    m.onRead = () => {
      throw new ConnectorError('unavailable')
    }
    const [shown, code, text] = await why()
    expect([shown, code]).toEqual([false, 'source_unavailable'])
    expect(text).toContain('did not answer')
    m.onRead = () => {
      throw new ConnectorError('not_found')
    }
    expect((await why()).slice(0, 2)).toEqual([false, 'source_unavailable'])
    m.onRead = null
    m.change('screen', { text: new Uint8Array([...png, 0]) })
    expect((await why()).slice(0, 2)).toEqual([false, 'source_changed'])
    kept = originalsWith(() => false)
    expect((await look(image)).why).toBe('source_unavailable')
    await w.t.admin`update knowledge_files set access_state = 'mirrored' where id = ${image}`
    expect(await look(image)).toMatchObject({ isError: true })
  })
})

describe('the change between the two', () => {
  test('to the text only: the copies go, also of earlier versions and attached files, and every text stays as it was', async () => {
    m.put(RATES, { id: 'mail', name: 'Offer.eml', contentType: 'message/rfc822', text: emlFile({ subject: 'Offer', text: 'The vermilion tier.', attachments: [{ name: 'terms.txt', type: 'text/plain', bytes: 'The cobalt terms hold for two years.' }] }) })
    const id = await source('copied')
    await sync(id, o())
    await settle()
    m.change('rates', { text: '# Travel\n\nThe mauritius allowance is 55 euros a day.' })
    w.clock.now += 3_600_000
    await sync(id, o())
    await settle()
    const copied = await versions(id)
    expect(copied.map((r) => [r.name, r.version, r.stored])).toEqual([['Offer - terms.txt', 1, true], ['Offer.eml', 1, true], ['Travel rates.md', 1, true], ['Travel rates.md', 2, true]])
    expect(await objects()).toBe(4)
    const stored = (await w.t.admin`select o.id from objects o join knowledge_versions v on v.object_id = o.id join knowledge_files f on f.id = v.file_id where f.org_id = ${A} and f.status <> 'deleted'`) as Array<{ id: string }>

    const done = await setMode(id, 'at_source')
    expect([done.status, (done.body.source as KnowledgeSource).originals]).toEqual([200, 'at_source'])
    expect((done.body.source as KnowledgeSource).size!.stored).toBe(copied.filter((r) => r.name !== 'Offer - terms.txt').reduce((n, r) => n + r.size, 0))
    // in batches of two
    expect(await letGo(2)).toEqual([{ deleted: 4 }])
    expect(await objects()).toBe(0)
    const after = await versions(id)
    expect(after.map((r) => [r.name, r.version, r.stored, r.ref])).toEqual([['Offer - terms.txt', 1, false, 'attached'], ['Offer.eml', 1, false, 'mail'], ['Travel rates.md', 1, false, null], ['Travel rates.md', 2, false, 'rates']])
    expect(after.map((r) => [r.chunks, r.status])).toEqual(copied.map((r) => [r.chunks, r.status]))
    expect(await search('mauritius')).toHaveLength(1)
    for (const { id: object } of stored) await expect(w.deps.objects.read(A, object)).rejects.toThrow()
    const [rates] = (await files(id)).filter((f) => f.external_id === 'rates')
    expect((await detail(rates!.id)).versions).toMatchObject([{ version: 2, atSource: true, comparable: true, downloadable: false }, { version: 1, comparable: true, downloadable: false }])
    const audits = (await w.t.admin`select actor_id as actor, details from audit_events where org_id = ${A} and action = 'specs.knowledge.source_originals_set' and target_id = ${id}`) as Array<{ actor: string; details: Record<string, unknown> }>
    expect(audits).toEqual([{ actor: P.owner.userId, details: { project_id: project, kind: 'memory', originals: 'at_source', files: 2, bytes: copied.filter((r) => r.name === 'Offer.eml' || r.version === 2).reduce((n, r) => n + r.size, 0) } }])
    // the same choice again changes nothing
    expect((await setMode(id, 'at_source')).status).toBe(200)
    expect(await letGo()).toEqual([])
  })

  test('back to copies: each original is read once more, with the next sync, and nothing is converted again', async () => {
    m.put(RATES, { id: 'mail', name: 'Offer.eml', contentType: 'message/rfc822', text: emlFile({ subject: 'Offer', text: 'The vermilion tier.', attachments: [{ name: 'terms.txt', type: 'text/plain', bytes: 'The cobalt terms hold for two years.' }] }) })
    const id = await source()
    await sync(id, o())
    await settle()
    const texts = (await versions(id)).map((r) => r.chunks)
    forgetful()
    m.forget()
    w.clock.now += 3_600_000
    expect((await setMode(id, 'copied')).status).toBe(200)
    const { run: last } = await sync(id, o())
    expect(last).toMatchObject({ kind: 'full', state: 'done', failed: 0 })
    expect(m.reads.sort()).toEqual(['mail', 'rates'])
    expect(await convert()).toEqual([])
    expect(await attach()).toMatchObject([{ added: 0, changed: 0, same: 1 }])
    const rows = await versions(id)
    expect(rows.map((r) => [r.name, r.version, r.status, r.stored, r.ref, r.text])).toEqual([['Offer - terms.txt', 1, 'ready', true, null, null], ['Offer.eml', 1, 'ready', true, null, null], ['Travel rates.md', 1, 'ready', true, null, null]])
    expect(rows.map((r) => r.chunks)).toEqual(texts)
    expect(await objects()).toBe(3)
    const [rates] = (await files(id)).filter((f) => f.external_id === 'rates')
    expect((await app.call(P.viewer, 'GET', fileUrl(rates!.id, '/versions/1/download'))).status).toBe(302)
    // and the hour after that asks for changes only
    m.forget()
    w.clock.now += 3_600_000
    expect((await sync(id, o())).run).toMatchObject({ kind: 'changes', listed: 0 })
    expect(m.reads).toEqual([])
  })

  test('changed while a sync runs: what it reads afterwards follows, and the next sync does the rest', async () => {
    m.pageSize = 2
    m.put(...['a', 'b', 'c', 'd'].map((id) => ({ id, name: `${id}.md`, text: `The text of ${id}.` })))
    const id = await source('copied')
    let read = 0
    m.onRead = async () => {
      if (++read === 3) expect((await setMode(id, 'at_source')).status).toBe(200)
    }
    await sync(id, o())
    m.onRead = null
    await letGo()
    await settle()
    w.clock.now += 3_600_000
    await sync(id, o())
    await settle()
    await letGo()
    expect((await versions(id)).map((r) => [r.name, r.status, r.stored])).toEqual(['a', 'b', 'c', 'd'].map((n) => [`${n}.md`, 'ready', false]))
    expect(await objects()).toBe(0)
  })

  test('the copies are not deleted when a person went back before the job ran', async () => {
    m.put(RATES)
    const id = await source('copied')
    await sync(id, o())
    await settle()
    const had = await objects()
    await setMode(id, 'at_source')
    await setMode(id, 'copied')
    expect(await letGo()).toEqual([{ deleted: 0 }])
    expect(await objects()).toBe(had)
  })

  test('only who manages connections may; with the switch off nobody can choose it, and going back works', async () => {
    m.put(RATES)
    const id = await source('copied')
    for (const [who, status] of [[P.editor, 403], [P.viewer, 403], [P.outsider, 404], [null, 401]] as const) expect((await setMode(id, 'at_source', who)).status).toBe(status)
    expect(refusal(await setMode(id, 'elsewhere')).slice(0, 2)).toEqual([400, 'validation_failed'])
    const off = await appWith({ 'specs.knowledge_text_only': { enabled: false } })
    expect(refusal(await setMode(id, 'at_source', P.owner, off)).slice(0, 2)).toEqual([403, 'feature_disabled'])
    expect((await setMode(id, 'at_source', P.admin)).status).toBe(200)
    expect((await setMode(id, 'copied', P.owner, off)).status).toBe(200)
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${id}`
    expect(refusal(await setMode(id, 'at_source')).slice(0, 3)).toEqual([409, 'conflict', 'source_paused'])
    // a script's source has no originals that we could read
    const script = await connected({ kind: 'api' })
    expect((await setMode(script, 'at_source')).status).toBe(404)
  })

  test('RPL-9: nobody in a project whose system was switched off', async () => {
    const id = await source('copied')
    const turnOn = await switchOff(w.t.admin, A, project)
    try {
      expect(refusal(await setMode(id, 'at_source')).slice(0, 2)).toEqual([403, 'forbidden'])
    } finally {
      await turnOn()
    }
    expect((await setMode(id, 'at_source')).status).toBe(200)
  })

  test('back to copies that do not fit is refused with the limit, and changes nothing', async () => {
    m.put(RATES)
    const id = await source()
    await sync(id, o())
    const small = await w.app({ config: { knowledge: { ...w.deps.config.knowledge, sourceMaxBytes: 10 } } })
    const got = await setMode(id, 'copied', P.owner, small)
    expect([got.status, got.body.error.code, got.body.error.details]).toEqual([422, 'limit_reached', { limit: 'knowledge_source_bytes', max: 10 }])
    expect((await sourceOf(id)).originals).toBe('at_source')
  })
})

describe('space', () => {
  const config = (over: Partial<KnowledgeConfig>) => ({ config: { ...DEFAULT_KNOWLEDGE_CONFIG, ...over } })
  const wordy = (id: string): Original => ({ id, name: `${id}.md`, text: `# ${id}\n\n${`The text of ${id}. `.repeat(40)}` })

  test('files that are far larger than the limit fit, since only the text counts, and copying stops when the texts are over it', async () => {
    const big = new Uint8Array(300_000).fill(32)
    big.set(new TextEncoder().encode('A short note.'))
    m.put(...['a', 'b', 'c'].map((id) => ({ id, name: `${id}.txt`, text: big, contentType: 'text/plain' })))
    const id = await source()
    expect((await sync(id, o(config({ sourceMaxBytes: 100_000 })))).run).toMatchObject({ state: 'done', added: 3, left_out: 0 })
    await settle()
    expect((await versions(id)).reduce((n, r) => n + r.text!, 0)).toBeLessThan(1000)
    m.put(...['d', 'e', 'f'].map(wordy))
    w.clock.now += 3_600_000
    await sync(id, o(config({ sourceMaxBytes: 100_000 })))
    await settle()
    m.put(...['g', 'h'].map(wordy))
    w.clock.now += 3_600_000
    const over = await sync(id, o(config({ sourceMaxBytes: 1000 })))
    expect(over.run).toMatchObject({ added: 0 })
    expect((await items(id)).map((i) => [i.external_id, i.error_code])).toEqual([['g', 'source_max_bytes'], ['h', 'source_max_bytes']])
  })
})

describe('read again after the converter changed', () => {
  test('the next sync asks for the files that an older converter read, and a person does nothing', async () => {
    m.put(RATES, { id: 'two', name: 'Two.md', text: 'The second of them.' })
    const id = await source()
    await sync(id, o())
    await settle()
    const texts = (await versions(id)).map((r) => r.chunks)
    await w.t.admin`update knowledge_versions v set converter_version = 1 from knowledge_files f where f.id = v.file_id and f.source_id = ${id}`
    await w.t.admin`delete from knowledge_chunks c using knowledge_files f where f.id = c.file_id and f.source_id = ${id}`
    forgetful()
    m.forget()
    w.clock.now += 3_600_000
    await sync(id, o())
    expect(await readAgain()).toMatchObject([{ status: 'finished', converted: 2, kept: 0 }])
    expect(m.reads.sort()).toEqual(['rates', 'two'])
    expect((await versions(id)).map((r) => r.chunks)).toEqual(texts)
    expect(await search('zanzibar')).toHaveLength(1)
    expect(await objects()).toBe(0)
    // nothing is left to read, so the hour after that asks for nothing
    m.forget()
    w.clock.now += 3_600_000
    await sync(id, o())
    expect(await readAgain()).toEqual([])
    expect(await lastRun(id)).toMatchObject({ state: 'done' })
  })
})
