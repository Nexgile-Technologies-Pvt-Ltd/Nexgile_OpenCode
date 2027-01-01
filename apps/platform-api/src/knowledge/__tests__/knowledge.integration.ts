/**
 * Knowledge files against PostgreSQL (SAG-02), through PLT-17's objects service on the in-memory store, with people
 * and the project of SPC-01's fixture. M1: the ingest path.
 *
 * - An upload's object becomes `ready` (storage.verify), the class's `onReady` moves the file to `processing` and
 *   enqueues `knowledge.ingest`; the job converts, chunks and indexes it, and a full-text search finds the second
 *   section of the DOCX first, with its heading path. A class without `onReady` (dev_demo) still becomes `ready`.
 * - A second version under the same name: only its text is searchable; version 1 stays ready (downloadable). With
 *   three versions kept, the fourth removes version 2 (its object goes to PLT-17's delete), never 1 or the current.
 * - A file with an AWS key shape is `refused` (rule and line), has no chunks, is audited, and the key is in no log line.
 * - A converter that sleeps past the timeout ends `failed` with `timeout`; a crash fails the attempt and the next
 *   attempt makes the file `ready` once, with as many chunks as a clean run; the last attempt's crash is `failed`.
 * - The kill switch off: the file waits in `processing` and the job asks for itself in 10 minutes; on again, it is
 *   processed.
 * - `service` mode: the same file through the extract service gives the same chunks.
 * - DRD-1: each version keeps its reading report and its converter's version; a version stored before them reads as an
 *   empty report; the metric counts each code once a file, and the log names the codes only.
 * - DRD-1's `knowledge.reconvert`: files an older converter read are read again in batches, once each, with the old text
 *   searchable until then; a file that now fails or holds a secret keeps its text with a note; a file that changed
 *   meanwhile is left alone; the kill switch and a converter that does not answer make the job wait; the command.
 * - A file moved while it is converted is searchable where it is now, never where it was.
 * - A rejected upload (checksum) fails the file with `upload_rejected`.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createJobQueue } from '@nexgile/db'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { runAdmin } from '../../admin/cli.ts'
import { createAuditSink } from '../../audit/sink.ts'
import { testConfig } from '../../config.ts'
import { OBJECT_CLASSES } from '../../modules/storage/classes.ts'
import { createMemoryStore } from '../../modules/storage/local-stores.ts'
import { createObjectsService, type ObjectsService } from '../../modules/storage/objects-service.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createSpecsFixture, type SpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { fileDetail } from '../files.ts'
import { createExtractService } from '../extract-service.ts'
import { ExtractError, ExtractUnavailable, processExtractor, serviceExtractor, type KnowledgeExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler, SWITCH_OFF_WAIT_MS, type IngestDeps } from '../ingest.ts'
import { ownerRefOf, withKnowledgeLimits } from '../object-class.ts'
import { enqueueReadAgain, INGEST_JOB, RECONVERT_JOB } from '../queue.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from '../reading-report.ts'
import { knowledgeFileText } from '../text.ts'
import { heading, table, wordFile } from '@nexgile/file-readers/testing/word-file'
import { createReconvertHandler, planReconvert, RECONVERT_TRIES, type ReconvertDeps } from '../reconvert.ts'

const FIXTURES = join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures')
const CONVERTERS = join(import.meta.dir, 'converters')
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)))
const text = (s: string) => new TextEncoder().encode(s)
/** An AWS access key shape, joined at run time so no scanner sees one in the source (as secret-check.test.ts does). */
const AWS_KEY = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')

let t: PlatformTestDb
let f: SpecsFixture
let objects: ObjectsService
const store = createMemoryStore({ baseUrl: 'http://127.0.0.1:4100' })
const captured = createCapturingLogger()
const extractor = processExtractor({ timeoutMs: 30_000, maxChars: 2_000_000, maxRssMb: 1024 })
let switchOn = true

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  objects = createObjectsService({
    db: t.db,
    store,
    env: 'test',
    queue: createJobQueue(t.db),
    classes: withKnowledgeLimits(OBJECT_CLASSES, DEFAULT_KNOWLEDGE_CONFIG),
    auditSink: createAuditSink({ db: t.db, env: 'test' }),
  })
})
afterAll(async () => {
  await t?.drop()
})

const A = () => f.orgA.id
const editor = () => f.people.editor.userId

const deps = (o: Partial<IngestDeps> = {}): IngestDeps => ({
  objects,
  extractor,
  config: { fileMaxBytes: DEFAULT_KNOWLEDGE_CONFIG.fileMaxBytes, versionsKept: 20, ingestConcurrency: 2 },
  enabled: () => switchOn,
  auditSink: createAuditSink({ db: t.db, env: 'test' }),
  ...o,
})

const jobCtx = (attempt = 1) => ({ orgId: A(), db: t.db, log: captured.logger, signal: new AbortController().signal, attempt, maxAttempts: 3, now: () => new Date() })

interface Uploaded {
  fileId: string
  version: number
  objectId: string
}

/**
 * What the upload route does (SAG-02 M2): the file row (or its next version) and the version row with a PLT-17
 * upload in one transaction; then the browser's PUT (here straight into the store), `complete` and `storage.verify`.
 */
async function upload(name: string, bytes: Uint8Array, contentType: string, o: { projectId?: string | null; declared?: Uint8Array; verify?: boolean } = {}): Promise<Uploaded> {
  const projectId = o.projectId === undefined ? f.project.id : o.projectId
  const declared = o.declared ?? bytes
  const made = await t.db.withOrg(
    A(),
    async (tx) => {
      const existing = await tx.sql<{ id: string; current_version: number }>`
        select id, current_version from knowledge_files where org_id = ${A()} and project_id is not distinct from ${projectId} and name = ${name} for update`
      const fileId = existing[0]?.id ?? Bun.randomUUIDv7()
      const version = existing[0] ? existing[0].current_version + 1 : 1
      if (existing[0]) await tx.sql`update knowledge_files set current_version = ${version}, status = 'uploading', updated_at = now() where id = ${fileId}`
      else await tx.sql`insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by) values (${fileId}, ${A()}, ${projectId}, ${name}, 'file', 'uploading', ${editor()})`
      const r = await objects.createUpload(tx, { orgId: A(), class: 'knowledge', fileName: name, contentType, sizeBytes: declared.byteLength, sha256: sha(declared), createdBy: editor(), ownerRef: ownerRefOf(fileId) })
      await tx.sql`
        insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by)
        values (${A()}, ${fileId}, ${version}, ${r.object.id}, ${contentType}, ${declared.byteLength}, ${sha(declared)}, ${editor()})`
      return { fileId, version, objectId: r.object.id, key: r.object.key }
    },
    { userId: editor() },
  )
  await store.put('objects', made.key, bytes, { contentType, sizeBytes: bytes.byteLength })
  await t.db.withOrg(A(), (tx) => objects.complete(tx, made.objectId, editor()), { userId: editor() })
  if (o.verify !== false) await objects.verify(A(), made.objectId)
  return { fileId: made.fileId, version: made.version, objectId: made.objectId }
}

async function fileRow(fileId: string) {
  const rows = await t.admin`select status, current_version, refused_reason, failed_reason, project_id from knowledge_files where id = ${fileId}`
  return rows[0] as { status: string; current_version: number; refused_reason: string | null; failed_reason: string | null; project_id: string | null } | undefined
}

async function chunksOf(fileId: string) {
  return (await t.admin`select version, ordinal, heading_path, heading_text, text from knowledge_chunks where file_id = ${fileId} order by ordinal`) as Array<{ version: number; ordinal: number; heading_path: string[]; heading_text: string; text: string }>
}

async function ingestJobs(fileId: string) {
  return (await t.admin`select payload, dedupe_key, run_at, status from jobs where kind = ${INGEST_JOB} and payload->>'fileId' = ${fileId} order by created_at`) as Array<{ payload: { fileId: string; version: number }; dedupe_key: string; run_at: Date; status: string }>
}

/** The full-text search of step 6, as the retriever will run it (M2), on organisation A. */
async function search(q: string) {
  return t.db.withOrg(
    A(),
    (tx) => tx.sql<{ file_id: string; version: number; heading_path: string[]; text: string; score: number }>`
      select c.file_id, c.version, c.heading_path, c.text, ts_rank_cd(c.tsv, query) as score
      from knowledge_chunks c, websearch_to_tsquery('english', ${q}) query
      where c.org_id = ${A()} and c.tsv @@ query order by score desc, c.id limit 8`,
    { userId: editor() },
  )
}

describe('upload, ready hook and ingest', () => {
  let docx: Uploaded

  test('the verified upload makes the file processing and enqueues knowledge.ingest once', async () => {
    docx = await upload('requirements-3mb.docx', fixture('requirements-3mb.docx'), DOCX)
    expect((await t.admin`select state from objects where id = ${docx.objectId}`)[0]?.state).toBe('ready')
    expect(await fileRow(docx.fileId)).toMatchObject({ status: 'processing', current_version: 1 })
    const jobs = await ingestJobs(docx.fileId)
    expect(jobs.map((j) => [j.payload, j.dedupe_key])).toEqual([[{ fileId: docx.fileId, version: 1 }, `knowledge-ingest:${docx.fileId}:1:${docx.objectId}`]])
    // verify again (at least once delivery): no second job, no change
    await objects.verify(A(), docx.objectId)
    expect(await ingestJobs(docx.fileId)).toHaveLength(1)
  })

  test('the job makes it ready; searching a phrase of its second section finds that section first, with its heading path', async () => {
    const started = Date.now()
    expect(await createIngestHandler(deps())({ fileId: docx.fileId, version: 1 }, jobCtx())).toBe('ready')
    expect(Date.now() - started).toBeLessThan(60_000)
    expect(await fileRow(docx.fileId)).toMatchObject({ status: 'ready', failed_reason: null, refused_reason: null })
    const chunks = await chunksOf(docx.fileId)
    expect(chunks.map((c) => c.heading_text)).toEqual(['Sign-in requirements > Introduction', 'Sign-in requirements > Link expiry', 'Sign-in requirements > Audit'])
    const hits = await search('magnetic lantern')
    expect(hits[0]).toMatchObject({ file_id: docx.fileId, version: 1, heading_path: ['Sign-in requirements', 'Link expiry'] })
    expect(hits[0]!.text).toContain('magnetic lantern policy')
    // a second run of the finished job changes nothing
    expect(await createIngestHandler(deps())({ fileId: docx.fileId, version: 1 }, jobCtx())).toBe('skipped')
    expect(await chunksOf(docx.fileId)).toHaveLength(3)
  }, 90_000)

  test('a class without onReady (dev_demo) still becomes ready as before', async () => {
    const body = text('hello objects')
    const r = await t.db.withOrg(A(), (tx) => objects.createUpload(tx, { orgId: A(), class: 'dev_demo', fileName: 'hello.txt', contentType: 'text/plain', sizeBytes: body.byteLength, sha256: sha(body), createdBy: editor() }), { userId: editor() })
    await store.put('objects', r.object.key, body, { contentType: 'text/plain', sizeBytes: body.byteLength })
    await t.db.withOrg(A(), (tx) => objects.complete(tx, r.object.id, editor()), { userId: editor() })
    expect(await objects.verify(A(), r.object.id)).toEqual({ state: 'ready' })
  })

  test('a spreadsheet: the number 4711 is found with its sheet heading', async () => {
    const xlsx = await upload('pricing.xlsx', fixture('pricing.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(await createIngestHandler(deps())({ fileId: xlsx.fileId, version: 1 }, jobCtx())).toBe('ready')
    expect((await search('4711'))[0]).toMatchObject({ file_id: xlsx.fileId, heading_path: ['Pricing'] })
  }, 60_000)

  test('DRD-3: a country of a workbook is found in its row, a blank cell between its values, under the headings', async () => {
    const xlsx = await upload('rates.xlsx', fixture('excel-blanks.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(await createIngestHandler(deps())({ fileId: xlsx.fileId, version: 1 }, jobCtx())).toBe('ready')
    const hit = (await search('France')).find((h) => h.file_id === xlsx.fileId)!
    expect(hit.heading_path).toEqual(['Rates'])
    expect(hit.text).toContain('| Row | Country | Limit | Days | Rate |')
    expect(hit.text).toContain('France')
    expect(hit.text).toContain('|  | 14 | 0.1 |')

    // last year's rates stand on a hidden sheet, and the hit says so
    const hidden = await upload('rates-hidden.xlsx', fixture('excel-hidden.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(await createIngestHandler(deps())({ fileId: hidden.fileId, version: 1 }, jobCtx())).toBe('ready')
    const paths = (await search('France')).filter((h) => h.file_id === hidden.fileId).map((h) => h.heading_path)
    expect(paths.map((path) => path.join())).toContain('Hidden sheet: Rates 2025')
  }, 60_000)

  test('DRD-6: a workbook is found by the name of a named range and by its formula, with the headings of what it works with', async () => {
    const xlsx = await upload('refund-fees.xlsx', fixture('excel-formulas.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(await createIngestHandler(deps())({ fileId: xlsx.fileId, version: 1 }, jobCtx())).toBe('ready')
    const hits = (await search('FeeRate')).filter((h) => h.file_id === xlsx.fileId)
    expect(hits.map((h) => h.heading_path.join(' > ')).sort()).toEqual(['Named ranges', 'Refunds > Formulas on this sheet'])
    expect(hits.map((h) => h.text).join('\n')).toContain('- FeeRate = `Rates!$B$2`, now 0.02, with Rates!B2 (Refund fee / Value)')
    expect(hits.map((h) => h.text).join('\n')).toContain('- C2:C4 (Fee) = `IF(B2>1000,B2*FeeRate,Rates!$B$3)`')
    expect((await search('status open paid')).some((h) => h.file_id === xlsx.fileId)).toBe(true)
  }, 60_000)

  test('DRD-4: a country of an exported Confluence page is found in its row, with its amount and days, and its merged region', async () => {
    const page = await upload('travel.html', fixture('confluence-export.html'), 'text/html')
    expect(await createIngestHandler(deps())({ fileId: page.fileId, version: 1 }, jobCtx())).toBe('ready')
    const hit = (await search('Iceland')).find((h) => h.file_id === page.fileId)!
    expect(hit.heading_path).toEqual(['Travel : Travel allowances', 'Limits by country'])
    expect(hit.text).toContain('| Region | Country | Amount | Days |')
    expect(hit.text).toContain('| Nordics |')
    expect(hit.text).toContain('| 13,400 ISK | 21 |')
    // what nobody sees on the page is not found, and the version says that something was left out
    expect((await search('every reader approved trips')).filter((h) => h.file_id === page.fileId)).toEqual([])
    const [version] = await t.admin`select reading_report from knowledge_versions where file_id = ${page.fileId}`
    expect(version?.reading_report).toEqual([
      { code: 'struck_text', count: 1, places: [] },
      { code: 'hidden_text', count: 1, places: [] },
      { code: 'macros', count: 1, places: ['drawio'] },
    ])
  }, 60_000)

  test('DRD-7: a decision in the speaker notes is found, and the hit names its slide', async () => {
    const deck = await upload('returns.pptx', fixture('slides-notes.pptx'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
    expect(await createIngestHandler(deps())({ fileId: deck.fileId, version: 1 }, jobCtx())).toBe('ready')
    const hits = async (words: string) => (await search(words)).filter((h) => h.file_id === deck.fileId)
    const [decision] = await hits('Legal agreed')
    expect(decision!.heading_path).toEqual(['Slide 4: Refunds'])
    expect(decision!.text).toContain('Speaker notes: Decided on 3 March: 5 days, Legal agreed.')
    // last year's terms stand on a hidden slide, and the hit says so
    expect((await hits('Refunds 30 days')).map((h) => h.heading_path.join())).toEqual(['Slide 3: Terms of last year (hidden slide)'])
    const [row] = await hits('Spain')
    expect(row!.text).toContain('| Country | Limit | Days |')
    expect(row!.text).toContain('| Spain |  | 10 |')
  }, 60_000)

  test('DRD-10: words of an old text file and of a CSV file are found with their accents', async () => {
    const reportOf = async (fileId: string) => (await t.admin`select reading_report from knowledge_versions where file_id = ${fileId}`)[0]?.reading_report
    const txt = await upload('returns.txt', fixture('returns-windows-1252.txt'), 'text/plain')
    const csv = await upload('rates.csv', fixture('rates-semicolon.csv'), 'text/csv')
    // its column of streets is personal data unless the organisation does not look for addresses (DSI-6)
    await t.admin`update organizations set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}') || '{"personalData":{"address":"allow"}}') where id = ${A()}`
    for (const { fileId } of [txt, csv]) expect(await createIngestHandler(deps())({ fileId, version: 1 }, jobCtx())).toBe('ready')
    await t.admin`update organizations set settings = settings #- '{specs,personalData}' where id = ${A()}`
    expect((await search('Rückgabe')).find((h) => h.file_id === txt.fileId)!.text).toContain('Ab einem Wert von 40 € trägt das Geschäft die Kosten, außer bei Maßanfertigungen.')
    const hit = (await search('Süd')).find((h) => h.file_id === csv.fileId)!
    expect(hit.text).toContain('| Row | Zone | Straße | Gebühr |')
    expect(hit.text).toContain('| 2 | Süd | Käthe-Kollwitz-Straße 5; Hof | 12,50 |')
    for (const { fileId } of [txt, csv]) expect(await reportOf(fileId)).toEqual([{ code: 'encoding_guessed', count: 1, places: ['Windows-1252'] }])

    const japanese = await upload('returns-ja.txt', fixture('returns-shift-jis.txt'), 'text/plain')
    expect(await createIngestHandler(deps())({ fileId: japanese.fileId, version: 1 }, jobCtx())).toBe('ready')
    expect((await chunksOf(japanese.fileId)).map((c) => c.text).join()).toContain('お届けから30日以内であれば返品できます。')

    // a picture that only its name makes a text file
    const picture = await upload('photo.txt', fixture('checkout-screen.png'), 'text/plain')
    expect(await createIngestHandler(deps())({ fileId: picture.fileId, version: 1 }, jobCtx())).toBe('failed')
    expect(await fileRow(picture.fileId)).toMatchObject({ status: 'failed', failed_reason: 'convert_error' })
  }, 60_000)
})

describe('versions', () => {
  test('a second version under the same name: only its text is searchable, and version 1 stays ready', async () => {
    const v1 = await upload('policy.md', text('# Policy\n\nThe old rule: links last an hour.\n'), 'text/markdown')
    await createIngestHandler(deps())({ fileId: v1.fileId, version: 1 }, jobCtx())
    const v2 = await upload('policy.md', text('# Policy\n\nThe new rule: links last fifteen minutes.\n'), 'text/markdown')
    expect(v2).toMatchObject({ fileId: v1.fileId, version: 2 })
    expect(await createIngestHandler(deps())({ fileId: v1.fileId, version: 2 }, jobCtx())).toBe('ready')
    expect((await chunksOf(v1.fileId)).map((c) => [c.version, c.text])).toEqual([[2, 'The new rule: links last fifteen minutes.']])
    expect(await search('old rule hour')).toEqual([])
    expect((await t.admin`select state from objects where id = ${v1.objectId}`)[0]?.state).toBe('ready')
  }, 60_000)

  test('with three versions kept, the fourth removes version 2: never version 1 or the current one', async () => {
    const kept3 = deps({ config: { fileMaxBytes: DEFAULT_KNOWLEDGE_CONFIG.fileMaxBytes, versionsKept: 3, ingestConcurrency: 2 } })
    const made: Uploaded[] = []
    for (let i = 1; i <= 4; i++) {
      made.push(await upload('kept.md', text(`# Kept\n\nRevision number ${i} of the kept file.\n`), 'text/markdown'))
      expect(await createIngestHandler(kept3)({ fileId: made[0]!.fileId, version: i }, jobCtx())).toBe('ready')
    }
    const versions = (await t.admin`select version from knowledge_versions where file_id = ${made[0]!.fileId} order by version`).map((r: { version: number }) => r.version)
    expect(versions).toEqual([1, 3, 4])
    // the file says how many it has left, so that its row does not count version 2 too
    const detail = await t.db.withOrg(A(), (tx) => fileDetail(tx, made[0]!.fileId), { userId: editor() })
    expect([detail.file.currentVersion, detail.file.keptVersions, detail.versions.map((v) => v.version)]).toEqual([4, 3, [4, 3, 1]])
    expect((await t.admin`select state from objects where id = ${made[1]!.objectId}`)[0]?.state).toBe('deleting')
    for (const i of [0, 2, 3]) expect((await t.admin`select state from objects where id = ${made[i]!.objectId}`)[0]?.state).toBe('ready')
  }, 60_000)
})

describe('refused and failed', () => {
  test('a file with an AWS key shape is refused with the rule and line; no chunks; audited; the key is in no log line', async () => {
    const before = captured.lines.length
    const body = text(`# Credentials\n\nThe deploy notes.\n\nvalue: ${AWS_KEY}\n`)
    const u = await upload('has-secret.md', body, 'text/markdown')
    expect(await createIngestHandler(deps())({ fileId: u.fileId, version: 1 }, jobCtx())).toBe('refused')
    expect(await fileRow(u.fileId)).toMatchObject({ status: 'refused', refused_reason: 'secret.aws-access-key:5' })
    expect(await chunksOf(u.fileId)).toEqual([])
    const audit = await t.admin`select action, actor_type, details from audit_events where target_id = ${u.fileId} order by seq`
    expect(audit.map((r: { action: string; actor_type: string; details: unknown }) => [r.action, r.actor_type, r.details])).toEqual([['specs.knowledge.file_refused', 'system', { version: 1, rule: 'secret.aws-access-key', line: 5 }]])
    const lines = captured.lines.slice(before)
    expect(lines.some((l) => l.includes('knowledge.ingest_refused'))).toBe(true)
    for (const l of lines) {
      expect(l).not.toContain(AWS_KEY)
      expect(l).not.toContain('has-secret.md')
    }
  })

  test('a converter that sleeps past the timeout: failed with timeout, audited, and the process is gone', async () => {
    let pid = 0
    const sleepy = processExtractor({ timeoutMs: 800, maxChars: 1000, maxRssMb: 1024, command: [process.execPath, join(CONVERTERS, 'sleep.ts')], onSpawn: (p) => (pid = p) })
    const u = await upload('rate-limits.pdf', fixture('rate-limits.pdf'), 'application/pdf')
    expect(await createIngestHandler(deps({ extractor: sleepy }))({ fileId: u.fileId, version: 1 }, jobCtx())).toBe('failed')
    expect(await fileRow(u.fileId)).toMatchObject({ status: 'failed', failed_reason: 'timeout' })
    const audit = await t.admin`select action, details from audit_events where target_id = ${u.fileId}`
    expect(audit.map((r: { action: string; details: unknown }) => [r.action, r.details])).toEqual([['specs.knowledge.file_failed', { version: 1, reason: 'timeout' }]])
    if (process.platform === 'linux') {
      await Bun.sleep(100)
      expect(await Bun.file(`/proc/${pid}/status`).exists()).toBe(false)
    }
  }, 30_000)

  test('a crash fails the attempt; the next attempt makes the file ready once, with as many chunks as a clean run', async () => {
    let crashes = 1
    const crashing: KnowledgeExtractor = {
      ...extractor,
      async extract(bytes, type, opts) {
        if (crashes-- > 0) throw new ExtractUnavailable('the converter process died')
        return extractor.extract(bytes, type, opts)
      },
    }
    const u = await upload('restart.docx', fixture('requirements-3mb.docx'), DOCX)
    const handler = createIngestHandler(deps({ extractor: crashing }))
    expect(await handler({ fileId: u.fileId, version: 1 }, jobCtx(1)).catch((e: unknown) => e)).toBeInstanceOf(ExtractUnavailable)
    expect(await fileRow(u.fileId)).toMatchObject({ status: 'processing' })
    expect(await handler({ fileId: u.fileId, version: 1 }, jobCtx(2))).toBe('ready')
    const clean = await upload('clean.docx', fixture('requirements-3mb.docx'), DOCX)
    await createIngestHandler(deps())({ fileId: clean.fileId, version: 1 }, jobCtx())
    expect((await chunksOf(u.fileId)).map((c) => c.text)).toEqual((await chunksOf(clean.fileId)).map((c) => c.text))
  }, 90_000)

  test("the last attempt's crash fails the file with convert_error", async () => {
    const broken: KnowledgeExtractor = { ...extractor, extract: async () => Promise.reject(new ExtractUnavailable('down')) }
    const u = await upload('never.md', text('# Never\n\nConverted.\n'), 'text/markdown')
    expect(await createIngestHandler(deps({ extractor: broken }))({ fileId: u.fileId, version: 1 }, jobCtx(3))).toBe('failed')
    expect(await fileRow(u.fileId)).toMatchObject({ status: 'failed', failed_reason: 'convert_error' })
  })

  test('a rejected upload (the bytes do not match the declared checksum) fails the file with upload_rejected', async () => {
    const u = await upload('mismatch.md', text('# Other bytes\n'), 'text/markdown', { declared: text('# Declared bytes\n') })
    expect((await t.admin`select state from objects where id = ${u.objectId}`)[0]?.state).toBe('rejected')
    expect(await fileRow(u.fileId)).toMatchObject({ status: 'failed', failed_reason: 'upload_rejected' })
    expect(await ingestJobs(u.fileId)).toEqual([])
  })
})

describe('the kill switch and the extract service', () => {
  test('switch off: the file waits in processing and the job asks for itself in 10 minutes; on again, it is processed', async () => {
    const u = await upload('waiting.md', text('# Waiting\n\nProcessed after the switch.\n'), 'text/markdown')
    switchOn = false
    try {
      expect(await createIngestHandler(deps())({ fileId: u.fileId, version: 1 }, jobCtx())).toBe('waiting')
    } finally {
      switchOn = true
    }
    expect(await fileRow(u.fileId)).toMatchObject({ status: 'processing' })
    const jobs = await ingestJobs(u.fileId)
    expect(jobs).toHaveLength(2)
    const wait = jobs[1]!
    expect(wait.dedupe_key).toMatch(new RegExp(`^knowledge-ingest:${u.fileId}:1:wait-\\d+$`))
    expect(Math.abs(new Date(wait.run_at).getTime() - (Date.now() + SWITCH_OFF_WAIT_MS))).toBeLessThan(60_000)
    expect(await createIngestHandler(deps())(wait.payload, jobCtx())).toBe('ready')
    expect(await chunksOf(u.fileId)).toHaveLength(1)
  })

  test('service mode: the same file through the extract service gives the same chunks', async () => {
    const token = 's'.repeat(40)
    const server = Bun.serve({ port: 0, fetch: createExtractService({ token, maxBytes: DEFAULT_KNOWLEDGE_CONFIG.fileMaxBytes, extractor }) })
    try {
      const viaService = serviceExtractor({ url: `http://127.0.0.1:${server.port}`, token, timeoutMs: 30_000, maxChars: 2_000_000 })
      const u = await upload('via-service.docx', fixture('requirements-3mb.docx'), DOCX)
      expect(await createIngestHandler(deps({ extractor: viaService }))({ fileId: u.fileId, version: 1 }, jobCtx())).toBe('ready')
      const local = (await t.admin`select file_id from knowledge_chunks c join knowledge_files f on f.id = c.file_id where f.name = 'requirements-3mb.docx' limit 1`)[0] as { file_id: string }
      expect((await chunksOf(u.fileId)).map((c) => c.text)).toEqual((await chunksOf(local.file_id)).map((c) => c.text))
    } finally {
      void server.stop(true)
    }
  }, 60_000)
})

test('a long table (DRD-2): a row deep in it is found with the heading row, and the text read back has the heading row once', async () => {
  const rows = Array.from({ length: 300 }, (_, i) => [`CLAUSE-${i}`, i === 211 ? 'the pomegranate exception' : `rule number ${i}`])
  const u = await upload('long-table.docx', wordFile({ body: heading('Clauses') + table([['Clause', 'Rule'], ...rows]) }), DOCX)
  expect(await createIngestHandler(deps())({ fileId: u.fileId, version: 1 }, jobCtx())).toBe('ready')
  const [hit] = await search('pomegranate')
  expect(hit).toMatchObject({ file_id: u.fileId, heading_path: ['Clauses'] })
  expect(hit!.text).toStartWith('| Clause | Rule |\n| --- | --- |\n| CLAUSE-')
  expect((await chunksOf(u.fileId)).length).toBeGreaterThan(5)
  const read = await t.db.withOrg(A(), (tx) => knowledgeFileText(tx, u.fileId), { userId: editor() })
  expect(read!.markdown).toBe(['# Clauses', '', '| Clause | Rule |', '| --- | --- |', ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n'))
}, 30_000)

test('a long line of characters of two code units is indexed whole: no cut parts one', async () => {
  const u = await upload('reactions.md', text(`# Reactions\n\na${'😀'.repeat(3000)}`), 'text/markdown')
  expect(await createIngestHandler(deps())({ fileId: u.fileId, version: 1 }, jobCtx())).toBe('ready')
  const chunks = await chunksOf(u.fileId)
  expect(chunks.length).toBeGreaterThan(3)
  for (const c of chunks) expect(c.text).not.toContain('\uFFFD')
})

describe('the reading report (DRD-1)', () => {
  const PDF = 'application/pdf'
  const reportOf = async (fileId: string, version = 1) =>
    (await t.admin`select reading_report, converter_version from knowledge_versions where file_id = ${fileId} and version = ${version}`)[0] as { reading_report: unknown; converter_version: number | null }
  const noText = [{ code: 'no_text', count: 1, places: [] }]

  test('a scan is ready with no_text, a file with text has an empty report; the metric counts the code once, the log names it without the file', async () => {
    const notes: string[] = []
    const metrics = { ingest: { inc: () => undefined }, seconds: { observe: () => undefined }, notes: { inc: (labels?: Record<string, string>) => void notes.push(labels?.code ?? '') } }
    const scan = await upload('signed-contract-scan.pdf', fixture('scan-2-pages.pdf'), PDF)
    const plain = await upload('rate-limits-report.pdf', fixture('rate-limits.pdf'), PDF)
    const from = captured.lines.length
    expect(await createIngestHandler(deps({ metrics }))({ fileId: scan.fileId, version: 1 }, jobCtx())).toBe('ready')
    expect(await reportOf(scan.fileId)).toEqual({ reading_report: noText, converter_version: KNOWLEDGE_CONVERTER_VERSION })
    expect(await createIngestHandler(deps({ metrics }))({ fileId: plain.fileId, version: 1 }, jobCtx())).toBe('ready')
    expect(await reportOf(plain.fileId)).toEqual({ reading_report: [], converter_version: KNOWLEDGE_CONVERTER_VERSION })
    // a second run of the finished job counts nothing again
    expect(await createIngestHandler(deps({ metrics }))({ fileId: scan.fileId, version: 1 }, jobCtx())).toBe('skipped')
    expect(notes).toEqual(['no_text'])
    const lines = captured.lines.slice(from).join('\n')
    const finished = captured.entries().slice(from).filter((l) => l.event === 'knowledge.ingest_finished')
    expect(finished.map((l) => [l.file_id, l.reading_notes])).toEqual([
      [scan.fileId, ['no_text']],
      [plain.fileId, undefined],
    ])
    expect(lines).not.toContain('signed-contract-scan')
  }, 60_000)

  test('each version keeps its own: a scan replaced by a file with text', async () => {
    const one = await upload('agreement.pdf', fixture('scan-2-pages.pdf'), PDF)
    expect(await createIngestHandler(deps())({ fileId: one.fileId, version: 1 }, jobCtx())).toBe('ready')
    await upload('agreement.pdf', fixture('rate-limits.pdf'), PDF)
    expect(await createIngestHandler(deps())({ fileId: one.fileId, version: 2 }, jobCtx())).toBe('ready')
    expect((await reportOf(one.fileId, 1)).reading_report).toEqual(noText)
    expect((await reportOf(one.fileId, 2)).reading_report).toEqual([])
  }, 60_000)

  test('through a service of the release before this one, the file is ready with an empty report and no converter version', async () => {
    const old = serviceExtractor({ url: 'http://extract.test', token: 's'.repeat(40), timeoutMs: 1000, maxChars: 2_000_000, fetch: (async () => Response.json({ markdown: '# From an older service' })) as unknown as typeof fetch })
    const u = await upload('older-service.md', text('# From an older service'), 'text/markdown')
    expect(await createIngestHandler(deps({ extractor: old }))({ fileId: u.fileId, version: 1 }, jobCtx())).toBe('ready')
    expect(await reportOf(u.fileId)).toEqual({ reading_report: [], converter_version: null })
  })

  test('a version stored before this release reads as an empty report; a report that is not a list is refused by the table', async () => {
    const u = await upload('before-the-report.md', text('# Old'), 'text/markdown')
    expect(await reportOf(u.fileId)).toEqual({ reading_report: [], converter_version: null })
    await expect((async () => t.admin`update knowledge_versions set reading_report = '{}'::jsonb where file_id = ${u.fileId}`)()).rejects.toThrow()
  })
})

test('a file moved while it is converted is searchable where it is now', async () => {
  const u = await upload('moved-meanwhile.md', text('# Moved\n\nThe tangerine clause.'), 'text/markdown')
  const moving: KnowledgeExtractor = {
    ...extractor,
    async extract(bytes, type, opts) {
      await t.admin`update knowledge_files set project_id = null where id = ${u.fileId}`
      return extractor.extract(bytes, type, opts)
    },
  }
  expect(await createIngestHandler(deps({ extractor: moving }))({ fileId: u.fileId, version: 1 }, jobCtx())).toBe('ready')
  expect((await t.admin`select distinct project_id from knowledge_chunks where file_id = ${u.fileId}`).map((r: { project_id: string | null }) => r.project_id)).toEqual([null])
})

describe('knowledge.reconvert (DRD-1)', () => {
  const MD = 'text/markdown'
  const NOW = new Date('2026-12-22T12:00:00Z')
  const failedNote = { code: 'reconvert_failed', count: 1, places: [] }
  type Run = { payload: { after: string; tries: number }; run_at: Date; status: string }

  /** The improved converter: every text gains a line, except where `answers` says otherwise for a file's words. */
  let answers: Array<[words: string, answer: () => Promise<Awaited<ReturnType<KnowledgeExtractor['extract']>>>]> = []
  const read: string[] = []
  const improved: KnowledgeExtractor = {
    ...extractor,
    async extract(bytes) {
      const body = new TextDecoder().decode(bytes)
      read.push(body)
      const special = answers.find(([words]) => body.includes(words))
      return special ? special[1]() : { markdown: `${body}\n\nRead by the improved converter.`, report: [], converterVersion: KNOWLEDGE_CONVERTER_VERSION }
    },
  }
  const counted: string[] = []
  const reconvertDeps = (o: Partial<ReconvertDeps> = {}): ReconvertDeps => ({
    objects,
    extractor: improved,
    config: { fileMaxBytes: DEFAULT_KNOWLEDGE_CONFIG.fileMaxBytes },
    enabled: () => switchOn,
    metrics: { files: { inc: (l) => void counted.push(l?.result ?? '') }, notes: { inc: () => undefined } },
    ...o,
  })
  const handler = (o: Partial<ReconvertDeps> = {}, options: { batch?: number; runMs?: number } = {}) => createReconvertHandler(reconvertDeps(o), conversionPlaces(() => 2), options)
  const ctx = () => ({ ...jobCtx(), now: () => NOW })
  const runs = async () => (await t.admin`select payload, run_at, status from jobs where kind = ${RECONVERT_JOB} order by created_at, id`) as Run[]
  const versionOf = async (fileId: string) =>
    (await t.admin`select v.reading_report as report, v.converter_version as "converterVersion", f.status, f.updated_at::text as "updatedAt" from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version where f.id = ${fileId}`)[0] as { report: unknown; converterVersion: number | null; status: string; updatedAt: string }
  const textsOf = async (fileId: string) => (await chunksOf(fileId)).map((c) => c.text).join('\n')

  /** A Ready file an older converter read. */
  async function old(name: string, words: string, o: { projectId?: string | null; contentType?: string; bytes?: Uint8Array } = {}): Promise<string> {
    const u = await upload(name, o.bytes ?? text(`# ${name}\n\n${words}`), o.contentType ?? MD, { projectId: o.projectId })
    expect(await createIngestHandler(deps())({ fileId: u.fileId, version: u.version }, jobCtx())).toBe('ready')
    await t.admin`update knowledge_versions set converter_version = null where file_id = ${u.fileId}`
    return u.fileId
  }
  /** Runs the queued jobs one after the other until none is left; the answers. */
  async function drain(h = handler({}, { batch: 2 }), first: Record<string, unknown> = {}) {
    await t.admin`delete from jobs where kind = ${RECONVERT_JOB}`
    const out = [await h(first, ctx())]
    for (let i = 0; i < 20; i++) {
      const [next] = (await t.admin`delete from jobs where id = (select id from jobs where kind = ${RECONVERT_JOB} order by created_at, id limit 1) returning payload`) as Array<{ payload: Record<string, unknown> }>
      if (!next) return out
      out.push(await h(next.payload, ctx()))
    }
    throw new Error('the job does not end')
  }

  beforeEach(async () => {
    // the files of the tests above are not this test's
    await t.admin`update knowledge_versions set converter_version = ${KNOWLEDGE_CONVERTER_VERSION}`
    await t.admin`delete from jobs where kind = ${RECONVERT_JOB}`
    answers = []
    read.length = 0
    counted.length = 0
    switchOn = true
  })

  test('five files, two a run: each is read again once, in batches; search has the old text and the file stays ready until the new text is stored; a second start finds nothing', async () => {
    const ids: string[] = []
    for (let i = 0; i < 5; i++) ids.push(await old(`batch-${i}.md`, `The marigold rule ${i}.`))
    await t.admin`update knowledge_versions set converter_version = null where file_id = ${ids[3]}`
    const before = await versionOf(ids[0]!)
    const during: unknown[] = []
    answers = [['marigold rule 0', async () => {
      during.push([(await versionOf(ids[0]!)).status, (await search('marigold')).filter((h) => ids.includes(h.file_id)).length])
      return { markdown: '# Better\n\nThe marigold rule zero, whole.', report: [{ code: 'little_text', count: 1, places: [] }], converterVersion: KNOWLEDGE_CONVERTER_VERSION }
    }]]
    const out = await drain()
    expect(out.map((r) => [r.status, r.converted])).toEqual([['continues', 2], ['continues', 2], ['finished', 1]])
    expect(during).toEqual([['ready', 5]])
    expect(await textsOf(ids[0]!)).toBe('The marigold rule zero, whole.')
    expect(await versionOf(ids[0]!)).toMatchObject({ status: 'ready', converterVersion: KNOWLEDGE_CONVERTER_VERSION, report: [{ code: 'little_text', count: 1, places: [] }], updatedAt: before.updatedAt })
    for (const id of ids.slice(1)) expect(await textsOf(id)).toContain('Read by the improved converter.')
    expect((await t.admin`select count(*)::int as n from knowledge_versions where file_id = any(${`{${ids.join(',')}}`}::uuid[])`)[0]?.n).toBe(5)
    expect(read).toHaveLength(5)
    expect((await drain()).map((r) => [r.status, r.converted])).toEqual([['finished', 0]])
    expect(read).toHaveLength(5)
  }, 60_000)

  test('a file that now fails and one that now holds a secret keep their text with the note, and the job goes on; neither is tried again, and their secrets and names are in no log line', async () => {
    const [failing, secret, fine] = [await old('fails-now.md', 'The cobalt one.'), await old('holds-a-secret-now.md', 'The crimson one.'), await old('fine.md', 'The ochre one.')]
    await t.admin`update knowledge_versions set reading_report = '[{"code":"little_text","count":1,"places":[]}]'::jsonb where file_id = ${failing}`
    answers = [
      ['cobalt', () => Promise.reject(new ExtractError('timeout'))],
      ['crimson', async () => ({ markdown: `# Now\n\nvalue: ${AWS_KEY}`, report: [], converterVersion: KNOWLEDGE_CONVERTER_VERSION })],
    ]
    const from = captured.lines.length
    expect((await drain(handler())).map((r) => [r.status, r.converted, r.kept])).toEqual([['finished', 1, 2]])
    expect(counted.toSorted()).toEqual(['converted', 'kept', 'kept'])
    expect(await textsOf(failing)).toBe('The cobalt one.')
    expect(await versionOf(failing)).toMatchObject({ status: 'ready', converterVersion: KNOWLEDGE_CONVERTER_VERSION, report: [{ code: 'little_text', count: 1, places: [] }, failedNote] })
    expect(await textsOf(secret)).toBe('The crimson one.')
    expect(await versionOf(secret)).toMatchObject({ status: 'ready', report: [failedNote] })
    expect(await textsOf(fine)).toContain('improved converter')
    const kept = captured.entries().slice(from).filter((l) => l.event === 'knowledge.reconvert_kept')
    expect(kept.map((l) => [l.file_id, l.reason, l.rule, l.line]).toSorted()).toEqual([[failing, 'timeout', undefined, undefined], [secret, 'refused', 'secret.aws-access-key', 3]].toSorted())
    const lines = captured.lines.slice(from).join('\n')
    for (const hidden of [AWS_KEY, 'fails-now', 'holds-a-secret', 'cobalt']) expect(lines).not.toContain(hidden)
    await drain(handler())
    expect(read).toHaveLength(3)
    // the next converter tries them again, and a reading that works takes the note away
    await t.admin`update knowledge_versions set converter_version = null where file_id = ${failing}`
    answers = []
    await drain(handler())
    expect(await versionOf(failing)).toMatchObject({ report: [] })
  }, 60_000)

  test('what changes meanwhile wins: a new version, a delete, a note opened in the editor; a move takes the new text along', async () => {
    const [newer, deleted, opened, moved] = [await old('newer.md', 'The indigo one.'), await old('deleted.md', 'The jade one.'), await old('opened.md', 'The khaki one.'), await old('moved.md', 'The lilac one.')]
    const same = async () => ({ markdown: '# Late\n\nToo late.', report: [], converterVersion: KNOWLEDGE_CONVERTER_VERSION })
    answers = [
      ['indigo', async () => {
        await upload('newer.md', text('# Newer\n\nVersion two.'), MD)
        return same()
      }],
      ['jade', async () => {
        await t.admin`update knowledge_files set status = 'deleted' where id = ${deleted}`
        return same()
      }],
      ['khaki', async () => {
        await t.admin`update knowledge_files set kind = 'note', document_id = ${f.documents[0]!.id} where id = ${opened}`
        return same()
      }],
      ['lilac', async () => {
        await t.admin`update knowledge_files set project_id = null where id = ${moved}`
        return same()
      }],
    ]
    try {
      expect((await drain(handler())).map((r) => [r.status, r.converted, r.skipped])).toEqual([['finished', 1, 3]])
      expect(await versionOf(newer)).toMatchObject({ status: 'processing', converterVersion: null, report: [] })
      expect(await textsOf(newer)).toBe('The indigo one.')
      expect(await textsOf(deleted)).toBe('The jade one.')
      expect(await textsOf(opened)).toBe('The khaki one.')
      expect(await textsOf(moved)).toBe('Too late.')
      expect((await t.admin`select distinct project_id from knowledge_chunks where file_id = ${moved}`).map((r: { project_id: string | null }) => r.project_id)).toEqual([null])
    } finally {
      await t.admin`update knowledge_files set kind = 'file', document_id = null where id = ${opened}`
    }
  }, 60_000)

  test('not taken: a note of the editor, a file that is processing, refused, failed or deleted, one this converter read, another organisation', async () => {
    const note = await old('editor-note.md', 'The mauve one.')
    await t.admin`update knowledge_files set kind = 'note', document_id = ${f.documents[0]!.id} where id = ${note}`
    const others = await Promise.all(['processing', 'refused', 'failed', 'deleted'].map(async (status, i) => {
      const id = await old(`state-${i}.md`, 'The navy one.')
      await t.admin`update knowledge_files set status = ${status}, refused_reason = ${status === 'refused' ? 'secret.x:1' : null}, failed_reason = ${status === 'failed' ? 'timeout' : null} where id = ${id}`
      return id
    }))
    const current = await old('current.md', 'The olive one.')
    await t.admin`update knowledge_versions set converter_version = ${KNOWLEDGE_CONVERTER_VERSION} where file_id = ${current}`
    try {
      expect(await planReconvert(t.db, null)).toEqual({ orgs: [], files: 0 })
      expect(await drain(handler())).toEqual([{ status: 'finished', converted: 0, kept: 0, skipped: 0, postponed: 0 }])
      expect(read).toEqual([])
      expect(others.concat(note, current)).toHaveLength(6)
      const taken = await old('taken.md', 'The peach one.')
      expect(await handler()({}, { ...ctx(), orgId: f.orgB.id })).toMatchObject({ status: 'finished', converted: 0 })
      expect(await textsOf(taken)).toBe('The peach one.')
    } finally {
      await t.admin`update knowledge_files set kind = 'file', document_id = null where id = ${note}`
    }
  }, 60_000)

  test('the kill switch off, before the run or during it, makes the job wait at the same place; on again it goes on', async () => {
    const [one, two] = [await old('switch-1.md', 'The plum one.'), await old('switch-2.md', 'The quartz one.')]
    switchOn = false
    expect(await handler()({ after: one, tries: 2 }, ctx())).toMatchObject({ status: 'waiting', converted: 0 })
    expect((await runs()).map((r) => [r.payload, r.run_at.getTime() - NOW.getTime(), r.status])).toEqual([[{ after: one, tries: 2 }, SWITCH_OFF_WAIT_MS, 'queued']])
    expect(read).toEqual([])
    switchOn = true
    answers = [['plum', async () => {
      switchOn = false
      return { markdown: '# One\n\nThe plum one, whole.', report: [], converterVersion: KNOWLEDGE_CONVERTER_VERSION }
    }]]
    await t.admin`delete from jobs where kind = ${RECONVERT_JOB}`
    expect(await handler()({}, ctx())).toMatchObject({ status: 'continues', converted: 1 })
    expect((await runs()).map((r) => r.payload)).toEqual([{ after: one, tries: 0 }])
    switchOn = true
    expect((await drain(handler(), { after: one, tries: 0 })).map((r) => [r.status, r.converted])).toEqual([['finished', 1]])
    expect(await textsOf(two)).toContain('improved converter')
  }, 60_000)

  test('a converter that does not answer, or is older than the API, changes no file: the run stops after three, waits longer each time, and gives up; one file alone is left for the end', async () => {
    const ids: string[] = []
    for (let i = 0; i < 5; i++) ids.push(await old(`down-${i}.md`, `The russet ${i}.`))
    answers = [['russet', () => Promise.reject(new ExtractUnavailable('down'))]]
    const waits: number[] = []
    const from = captured.lines.length
    let payload: Record<string, unknown> = {}
    for (let i = 1; i < RECONVERT_TRIES; i++) {
      expect(await handler()(payload, ctx())).toEqual({ status: 'waiting', converted: 0, kept: 0, skipped: 0, postponed: 3 })
      const [next, ...more] = (await t.admin`delete from jobs where kind = ${RECONVERT_JOB} returning payload, run_at`) as Run[]
      expect(more).toEqual([])
      payload = next!.payload
      waits.push((new Date(next!.run_at).getTime() - NOW.getTime()) / 60_000)
    }
    expect(waits).toEqual([10, 20, 40, 80, 160])
    expect(await handler()(payload, ctx())).toMatchObject({ status: 'gave_up' })
    expect(await runs()).toEqual([])
    expect(captured.entries().slice(from).filter((l) => l.event === 'knowledge.reconvert_gave_up')).toHaveLength(1)
    for (const [i, id] of ids.entries()) expect([await textsOf(id), await versionOf(id)]).toMatchObject([`The russet ${i}.`, { status: 'ready', report: [], converterVersion: null }])
    // an extract service of the release before: nothing is stored as read by this converter
    answers = [['russet', async () => ({ markdown: '# Old\n\nold', report: [], converterVersion: null })]]
    expect(await handler()({}, ctx())).toMatchObject({ status: 'waiting', postponed: 3 })
    expect(await textsOf(ids[0]!)).toBe('The russet 0.')
    // one file alone: the others are read, and it is tried again from the start, later
    await t.admin`delete from jobs where kind = ${RECONVERT_JOB}`
    let crashes = 1
    answers = [['russet 1', async () => {
      if (crashes-- > 0) throw new Error('the converter died')
      return { markdown: '# Again\n\nAt last.', report: [], converterVersion: KNOWLEDGE_CONVERTER_VERSION }
    }]]
    expect(await handler()({}, ctx())).toEqual({ status: 'waiting', converted: 4, kept: 0, skipped: 0, postponed: 1 })
    const [later] = await runs()
    expect(later!.payload.tries).toBe(1)
    expect(await handler()(later!.payload, ctx())).toMatchObject({ status: 'finished', converted: 1 })
    expect(await textsOf(ids[1]!)).toBe('At last.')
  }, 60_000)

  test('a run stops at its time limit and the next goes on; a second run of the instance waits; a job without its payload starts at the first file; a wrong one is refused', async () => {
    for (let i = 0; i < 3; i++) await old(`slow-${i}.md`, `The sienna ${i}.`)
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    answers = [['sienna', async () => {
      await gate
      await Bun.sleep(30)
      return { markdown: '# S\n\ndone', report: [], converterVersion: KNOWLEDGE_CONVERTER_VERSION }
    }]]
    const h = handler({}, { runMs: 20 })
    const first = h({}, ctx())
    while (read.length === 0) await Bun.sleep(5)
    expect(await h({}, ctx())).toMatchObject({ status: 'waiting', converted: 0 })
    release()
    expect(await first).toMatchObject({ status: 'continues', converted: 1 })
    expect((await runs()).map((r) => r.payload.tries)).toEqual([0, 0])
    expect((await drain(h)).map((r) => [r.status, r.converted])).toEqual([['continues', 1], ['finished', 1]])
    await expect(h({ after: 'x' }, ctx())).rejects.toThrow('payload needs after and tries')
    await expect(h({ tries: -1 }, ctx())).rejects.toThrow('payload needs after and tries')
  }, 60_000)

  test('the command prints how many files, starts one job in each organisation, and starts nothing for all of them without --yes', async () => {
    const admin = async (...args: string[]) => {
      const out: string[] = []
      const err: string[] = []
      const code = await runAdmin(['knowledge', 'reconvert', ...args], {}, { io: { out: (l) => void out.push(l), err: (l) => void err.push(l) }, db: t.db, config: testConfig(), now: () => NOW })
      return { code, out, err: err.join('\n') }
    }
    const { slug } = f.orgA
    // the fixture writes the organisation row alone; sign-up also writes the slug the commands look up
    await t.admin`insert into org_slugs (slug, org_id) values (${slug}, ${A()}) on conflict do nothing`
    expect(await admin('--all')).toMatchObject({ code: 0, out: [`0 knowledge files in 0 organisations were read by a converter older than version ${KNOWLEDGE_CONVERTER_VERSION}`] })
    await old('for-the-command.md', 'The teal one.')
    expect((await admin('--org', slug)).out).toEqual([`1 knowledge file was read by a converter older than version ${KNOWLEDGE_CONVERTER_VERSION}`, 'started: the worker reads them again, 50 files a run (knowledge.reconvert); search finds their old text until then'])
    expect((await runs()).map((r) => [r.status, r.run_at.getTime()])).toEqual([['queued', NOW.getTime()]])
    // a second command while it is queued or running
    expect((await admin('--org', slug)).out[1]).toBe('one organisation has a job for this already; it goes on')
    expect(await runs()).toHaveLength(1)
    await t.admin`delete from jobs where kind = ${RECONVERT_JOB}`
    // the files of one source that are read again after its sync are not all of them (#2506)
    await t.db.withOrg(A(), (tx) => enqueueReadAgain(tx, { sourceId: crypto.randomUUID(), day: '2026-12-31', left: 10 }))
    expect((await admin('--org', slug)).out[1]).toStartWith('started: ')
    expect(await runs()).toHaveLength(2)
    await t.admin`delete from jobs where kind = ${RECONVERT_JOB}`
    expect((await admin('--all')).out).toEqual([`1 knowledge file in 1 organisation was read by a converter older than version ${KNOWLEDGE_CONVERTER_VERSION}`, 'nothing was started; run it again with --yes to read them again'])
    expect(await runs()).toEqual([])
    expect((await admin('--all', '--yes')).code).toBe(0)
    expect(await runs()).toHaveLength(1)
    const missing = await admin('--org', 'no-such-organisation')
    expect([missing.code, missing.err]).toEqual([1, 'admin: no organisation has the slug "no-such-organisation"'])
    expect((await admin('--org', slug, '--all')).code).toBe(2)
  }, 60_000)
})
