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
 * - A file moved while it is converted is searchable where it is now, never where it was.
 * - A rejected upload (checksum) fails the file with `upload_rejected`.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createJobQueue } from '@nexgile/db'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { createAuditSink } from '../../audit/sink.ts'
import { OBJECT_CLASSES } from '../../modules/storage/classes.ts'
import { createMemoryStore } from '../../modules/storage/local-stores.ts'
import { createObjectsService, type ObjectsService } from '../../modules/storage/objects-service.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createSpecsFixture, type SpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { createExtractService } from '../extract-service.ts'
import { ExtractUnavailable, processExtractor, serviceExtractor, type KnowledgeExtractor } from '../extractor.ts'
import { createIngestHandler, SWITCH_OFF_WAIT_MS, type IngestDeps } from '../ingest.ts'
import { ownerRefOf, withKnowledgeLimits } from '../object-class.ts'
import { INGEST_JOB } from '../queue.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from '../reading-report.ts'

const FIXTURES = join(import.meta.dir, 'fixtures')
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
    classes: withKnowledgeLimits(OBJECT_CLASSES, DEFAULT_KNOWLEDGE_CONFIG.fileMaxBytes),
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
    expect(jobs.map((j) => [j.payload, j.dedupe_key])).toEqual([[{ fileId: docx.fileId, version: 1 }, `knowledge-ingest:${docx.fileId}:1`]])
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
      mode: 'process',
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
    const broken: KnowledgeExtractor = { mode: 'process', extract: async () => Promise.reject(new ExtractUnavailable('down')) }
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
    mode: 'process',
    async extract(bytes, type, opts) {
      await t.admin`update knowledge_files set project_id = null where id = ${u.fileId}`
      return extractor.extract(bytes, type, opts)
    },
  }
  expect(await createIngestHandler(deps({ extractor: moving }))({ fileId: u.fileId, version: 1 }, jobCtx())).toBe('ready')
  expect((await t.admin`select distinct project_id from knowledge_chunks where file_id = ${u.fileId}`).map((r: { project_id: string | null }) => r.project_id)).toEqual([null])
})
