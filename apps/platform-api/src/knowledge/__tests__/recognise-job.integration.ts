/**
 * Scanned pages of knowledge files against PostgreSQL (DRD-5.2): two organisations, a project, the objects service on the
 * in-memory store, and the converter with its text recognition as its own process, as in production. Where a test is
 * about the job and not about the engine, the pages' texts are scripted (`script`).
 *
 * - A scan is `ready` at once with its warning; the job adds the text without a new version, a search names the page, the
 *   agent and the MCP tool get the heading that says it was read from a scan, German keeps its umlauts, a scanned page
 *   between pages of text stands in its place, a page that is hard to read is marked. An image with text is found by it.
 * - Runs: a stopped one goes on with the next page and reads none twice; several files take turns; the limit of pages and
 *   of characters; a page that cannot be read, a file that cannot be opened, a service that does not answer.
 * - What happens meanwhile: a new version, a delete, a rename, a move, a conversion with a better converter, a description of
 *   a picture (DRD-8).
 * - A person's correction (DRD-5.3): search, two people at once, a conversion after it, a new version, pages without text,
 *   who may, secrets and personal data.
 * - The kill switch: off, only the warning; on again, the job of every 10 minutes queues what waited.
 * - Secrets and personal data on a page, every rule of the policy, and a version that is older than a day.
 * - No text, file name or value in a log line, an audit row or a job.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KnowledgeFileDetail, type PersonalDataPolicy, type PersonalDataRule, PERSONAL_DATA_KINDS } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { JobRegistry } from '../../jobs/registry.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { ExtractError, ExtractUnavailable, processExtractor, type KnowledgeExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { createPageTextsHandler } from '../page-corrections.ts'
import { createReviewHandler } from '../personal-data/jobs.ts'
import { createPicturesHandler } from '../pictures/apply.ts'
import { createPurgeHandler } from '../purge.ts'
import { INGEST_JOB, PAGE_TEXTS_JOB, PICTURES_JOB, PURGE_JOB, RECOGNISE_JOB, RECONVERT_JOB } from '../queue.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from '../reading-report.ts'
import { createRecogniseHandler, queueWaiting, registerRecogniseJobs, type RecogniseDeps } from '../recognise-job.ts'
import type { PageResult } from '../recognise/pages.ts'
import { createReconvertHandler } from '../reconvert.ts'
import { knowledgeFilePassages, knowledgeFileText } from '../text.ts'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'

setDefaultTimeout(120_000)

const PDF = 'application/pdf'
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', name)))
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
/** An AWS access key shape, joined at run time so no scanner sees one in the source (as secret-check.test.ts does). */
const AWS_KEY = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')
const EMAIL = 'anna.brandtner@web-post.net'
const IBAN = 'DE89 3704 0044 0532 0130 00'
/** What must be in no log line, audit row or job: words of the scans, values, file names. */
const PRIVATE = [AWS_KEY, EMAIL, 'DE89 3704', 'Brandtner', 'second data centre', 'Emergency stop', 'Card number', 'Scripted words', 'secret-name']

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let project = ''
let other = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const captured = createCapturingLogger()

const real = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024, recognise: { languages: ['eng', 'deu'], languageDir: null, pageTimeoutMs: 100_000 } })
type Page = string | { text: string; confidence: number } | 'failed' | (() => never)
/** The text of each page, or what happens there; null: the engine reads. */
let script: ((page: number) => Page) | null = null
/** Pages asked of the extractor, and the files converted, since the test began. */
let asked: number[] = []
let conversions = 0
const extractor: KnowledgeExtractor = {
  ...real,
  extract(...args) {
    conversions += 1
    return real.extract(...args)
  },
  async *recognise(bytes, type, pages, opts) {
    const read = script
    if (!read) {
      asked.push(...pages)
      yield* real.recognise(bytes, type, pages, opts)
      return
    }
    for (const page of pages) {
      asked.push(page)
      const answer = read(page)
      if (typeof answer === 'function') answer()
      yield (answer === 'failed' ? { page, failed: 'convert_error' } : typeof answer === 'string' ? { page, text: answer, confidence: 95 } : { page, ...(answer as { text: string; confidence: number }) }) as PageResult
    }
  },
}

let switchOn = true
let maxPages = 300
let maxChars = 2_000_000
const pagesRead = new Map<string, number>()
const jobDeps = () => ({
  objects: w.deps.objects,
  extractor,
  config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2, extractMaxChars: maxChars },
  enabled: () => true,
  scans: { enabled: () => switchOn, maxPages },
  auditSink: w.deps.auditSink,
  metrics: undefined,
})
const recogniseDeps = (): RecogniseDeps => ({
  ...jobDeps(),
  metrics: { pages: { inc: (labels, by = 1) => void pagesRead.set(String(labels?.result), (pagesRead.get(String(labels?.result)) ?? 0) + by) }, seconds: { observe: () => {} } },
})
const ingest = createIngestHandler(jobDeps)
const purge = createPurgeHandler(jobDeps)
// one run is enough here however busy the machine is; the tests of the runs themselves set `runMs`
const recognise = createRecogniseHandler(recogniseDeps, { runMs: 600_000 })
const ctx = (over: Partial<{ attempt: number; signal: AbortSignal }> = {}) => ({ orgId: A, db: w.t.db, log: captured.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(), ...over })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'scan')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const make = (name: string, key: string) =>
    w.t.db.withOrg(
      A,
      async (tx) => {
        const p = await createProject(tx, sctx, owner, { name, key, description: 'DRD-5', visibility: 'private' })
        await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
        await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
        return p.id
      },
      { userId: P.owner.userId },
    )
  project = await make('Shop', 'SCN')
  other = await make('Warehouse', 'SCW')
}, 120_000)
afterAll(async () => {
  const lines = captured.lines.join('\n')
  const audits = JSON.stringify(await w.t.admin`select details from audit_events`)
  const jobs = JSON.stringify(await w.t.admin`select payload, dedupe_key from jobs`)
  await w?.close()
  for (const value of PRIVATE) for (const where of [lines, audits, jobs]) expect(where).not.toContain(value)
})
beforeEach(async () => {
  w.clock.now += 3_601_000
  script = null
  asked = []
  conversions = 0
  switchOn = true
  maxPages = 300
  maxChars = 2_000_000
  pagesRead.clear()
  await w.t.admin`update jobs set status = 'done' where status <> 'done'`
  await w.t.admin`update knowledge_pages set state = 'failed' where state = 'waiting'`
})
afterEach(async () => {
  await w.t.admin`update organizations set settings = settings #- '{specs,personalData}' where id = ${A}`
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const files = (id = project) => `${org()}/spec-projects/${id}/knowledge`
const file = (fileId: string, orgId = A) => `${org(orgId)}/knowledge/${fileId}`

interface Upload {
  fileId: string
  objectId: string
  version: number
}

async function upload(name: string, bytes: Uint8Array, contentType = PDF): Promise<Upload> {
  const res = await w.call(P.editor, 'POST', files(), { files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: sha(bytes) }] })
  expect(res.status).toBe(201)
  const u = res.body.uploads[0] as Upload & { url: string; headers: Record<string, string> }
  expect((await w.fetch(u.url, { method: 'PUT', headers: { ...u.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
  expect((await w.call(P.editor, 'POST', `${org()}/objects/${u.objectId}/complete`)).status).toBe(200)
  await w.deps.objects.verify(A, u.objectId)
  return u
}

type Job = { id: string; kind: string; payload: { fileId: string; version: number } }
const queued = async (kind: string, fileId?: string) =>
  (await w.t.admin`select id, kind, payload from jobs where kind = ${kind} and status = 'queued' and (${fileId ?? null}::text is null or payload->>'fileId' = ${fileId ?? null}) order by created_at, id`) as Job[]

/** Runs the next queued job of the kind for the file; what it answered, or null without one. */
async function next(kind: string, fileId: string, handler: (payload: Job['payload'], c: ReturnType<typeof ctx>) => Promise<unknown>, over: Parameters<typeof ctx>[0] = {}): Promise<unknown> {
  const [job] = await queued(kind, fileId)
  if (!job) return null
  await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  return handler(job.payload, ctx(over))
}
const convert = (fileId: string) => next(INGEST_JOB, fileId, ingest)
const readPages = (fileId: string, handler: typeof recognise = recognise, over: Parameters<typeof ctx>[0] = {}) => next(RECOGNISE_JOB, fileId, handler, over)
/** Uploads and converts the file, and reads its scans when `run`. */
async function add(name: string, bytes: Uint8Array, contentType = PDF, run = true): Promise<Upload & { outcome: unknown[] }> {
  const u = await upload(name, bytes, contentType)
  const outcome = [await convert(u.fileId)]
  if (run) outcome.push(await readPages(u.fileId))
  return { ...u, outcome }
}

const detail = async (fileId: string) => (await w.call(P.viewer, 'GET', file(fileId))).body as { file: Record<string, any>; versions: Array<Record<string, any>> }
const notes = async (fileId: string) => ((await detail(fileId)).file.readingReport as Array<{ code: string; count: number; places: string[] }>).map((n) => [n.code, n.count, n.places.join()])
const hits = async (q: string, who = P.viewer, projectId = project) =>
  (await w.call(who, 'GET', `${files(projectId)}/search?q=${encodeURIComponent(q)}`)).body.hits as Array<{ fileId: string; headingPath: string[]; snippet: string }>
const hitIn = async (fileId: string, q: string) => (await hits(q)).find((h) => h.fileId === fileId)
/** Whether the words are in the file's searchable text; for the texts many files here share, where a search has better hits. */
const isIndexed = async (fileId: string, words: string) => (await w.t.admin`select 1 from knowledge_chunks where file_id = ${fileId} and position(${words} in text) > 0`).length > 0
const pagesOf = async (fileId: string) =>
  (await w.t.admin`select version, page, state, text, read_text as "readText", confidence from knowledge_pages where file_id = ${fileId} order by version, page`) as Array<{ version: number; page: number; state: string; text: string; readText: string | null; confidence: number | null }>
const states = async (fileId: string) => (await pagesOf(fileId)).map((p) => p.state)
const textOf = async (fileId: string) => (await w.t.db.withOrg(A, (tx) => knowledgeFileText(tx, fileId)))?.markdown ?? ''
const audit = async (fileId: string, action: string) => [...((await w.t.admin`select actor_id as "actorId", details from audit_events where action = ${action} and target_id = ${fileId} order by id`) as Array<{ actorId: string; details: Record<string, unknown> }>)]
const setPolicy = async (rules: Partial<Record<keyof PersonalDataPolicy, PersonalDataRule>>, rest: PersonalDataRule = 'ask') => {
  const policy = { ...Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, rest])), ...rules }
  expect((await w.call(P.admin, 'PUT', `${org()}/settings/personal-data`, { policy })).status).toBe(200)
}
const decide = (fileId: string, body: Record<string, unknown>) => w.call(P.editor, 'POST', `${file(fileId)}/personal-data`, { version: 1, ...body })
/** A PDF of drawn pages (`'scan'`) and pages of the given lines. */
const pdf = (...pages: Array<'scan' | string>) => pdfFile(pages.map((p) => (p === 'scan' ? { drawn: true } : { lines: [p] })))
const scans = (n: number) => pdf(...Array.from({ length: n }, () => 'scan' as const))

// ── what a person gets ──────────────────────────────────────────────────────

describe('a scan becomes searchable', () => {
  test('a contract of 5 scanned pages: ready at once with the warning, then found, with the page it stands on', async () => {
    const u = await add('contract.pdf', fixture('scans/contract-en.pdf'), PDF, false)
    expect(u.outcome).toEqual(['ready'])
    expect((await detail(u.fileId)).file).toMatchObject({ status: 'ready', currentVersion: 1 })
    expect(await notes(u.fileId)).toEqual([['waiting_pages', 5, 'page 1,page 2,page 3,page 4,page 5'], ['no_text', 1, '']])
    expect(await hitIn(u.fileId, 'second data centre')).toBeUndefined()
    const [job] = await queued(RECOGNISE_JOB, u.fileId)
    expect(job!.payload).toEqual({ fileId: u.fileId, version: 1 })

    expect(await readPages(u.fileId)).toBe('read')
    expect(await queued(RECOGNISE_JOB, u.fileId)).toEqual([])
    const hit = await hitIn(u.fileId, 'daily copy second data centre 200 kilometres')
    expect(hit!.headingPath).toEqual(['Page 4 (read from a scan)'])
    expect(hit!.snippet).toMatch(/at least\s+200 kilometres away/)
    const after = await detail(u.fileId)
    expect(KnowledgeFileDetail.safeParse(after).success).toBe(true)
    expect(after.file).toMatchObject({ status: 'ready', currentVersion: 1 })
    expect(after.versions).toHaveLength(1)
    expect(await notes(u.fileId)).toEqual([['recognised_pages', 5, 'page 1,page 2,page 3,page 4,page 5']])
    expect(Object.fromEntries(pagesRead)).toEqual({ read: 5 })
    // what the agent and the MCP tool are given
    const passages = await w.t.db.withOrg(A, (tx) => knowledgeFilePassages(tx, u.fileId))
    expect(JSON.stringify(passages)).toContain('Page 4 (read from a scan)')
    expect(await textOf(u.fileId)).toMatch(/# Page 1 \(read from a scan\)\n\nSERVICE AGREEMENT/)
    // nobody of another organisation
    expect((await w.call(P.outsider, 'GET', file(u.fileId))).status).toBe(404)
  })

  test('German pages keep their umlauts', async () => {
    const u = await add('richtlinie.pdf', fixture('scans/pages-de.pdf'))
    expect(u.outcome).toEqual(['ready', 'read'])
    expect((await hitIn(u.fileId, 'Kühlschlauch Risse'))!.headingPath).toEqual(['Page 3 (read from a scan)'])
    expect(await textOf(u.fileId)).toContain('Größere Stücke über 40 Kilogramm')
  })

  test('nine pages of text and one scan: every page in its place', async () => {
    const u = await add('manual.pdf', fixture('scans/mixed-10-pages.pdf'), PDF, false)
    expect(await notes(u.fileId)).toEqual([['waiting_pages', 1, 'page 6']])
    expect(await readPages(u.fileId)).toBe('read')
    expect(asked).toEqual([6])
    const text = await textOf(u.fileId)
    expect([...text.matchAll(/^# (.+)$/gm)].map((m) => m[1])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `Page ${n}${n === 6 ? ' (read from a scan)' : ''}`))
    const order = [5, 6, 7].map((n) => text.indexOf(`Chapter ${n}`))
    expect(order.every((at, i) => at > (order[i - 1] ?? 0))).toBe(true)
    expect((await hitIn(u.fileId, 'red button beside the door'))!.headingPath).toEqual(['Page 6 (read from a scan)'])
    expect(await notes(u.fileId)).toEqual([['recognised_pages', 1, 'page 6']])
  })

  test('a blurred page is marked, for people and for the agent', async () => {
    const u = await add('blurred.pdf', fixture('scans/blurred-en.pdf'))
    expect(await notes(u.fileId)).toEqual([['unsure_pages', 1, 'page 1'], ['recognised_pages', 1, 'page 1']])
    const passages = await w.t.db.withOrg(A, (tx) => knowledgeFilePassages(tx, u.fileId))
    expect(JSON.stringify(passages)).toContain('Page 1 (read from a scan, hard to read)')
    expect(pagesRead.get('unsure')).toBe(1)
  })

  test('an image is found by the text in it, and by its name after a rename; a drawing gets no note', async () => {
    const u = await add('checkout.png', fixture('checkout-screen.png'), 'image/png')
    expect(u.outcome).toEqual(['ready', 'read'])
    const hit = await hitIn(u.fileId, 'Card number')
    expect(hit!.headingPath.at(-1)).toBe('Text in this image (read by text recognition)')
    expect(await notes(u.fileId)).toEqual([['recognised_pages', 1, '']])
    expect((await w.call(P.editor, 'PATCH', file(u.fileId), { name: 'payment-step.png' })).status).toBe(200)
    await convert(u.fileId)
    expect((await textOf(u.fileId))).toContain('payment-step.png')
    expect(await hitIn(u.fileId, 'Card number')).toBeDefined()
    expect(asked).toEqual([1])

    const empty = await add('diagram.gif', fixture('diagram.gif'), 'image/gif')
    expect(empty.outcome).toEqual(['ready', 'read'])
    expect(await notes(empty.fileId)).toEqual([])
    expect(await textOf(empty.fileId)).not.toContain('Text in this image')
  })

  test('specks that look like letters are no text of an image; a few clear words are', async () => {
    script = () => ({ text: 'vv i~ ooo', confidence: 31 })
    const photo = await add('photo.png', fixture('checkout-screen.png'), 'image/png')
    expect(await textOf(photo.fileId)).not.toContain('ooo')
    expect((await pagesOf(photo.fileId))[0]).toMatchObject({ state: 'read', readText: '' })
    script = () => ({ text: 'please keep this door closed', confidence: 41 })
    const sign = await add('sign.png', fixture('checkout-screen.png'), 'image/png')
    expect(await textOf(sign.fileId)).toContain('(read by text recognition, hard to read)\n\nplease keep this door closed')
  })

  test('a file without scans has no pages, and its text is as before', async () => {
    const u = await add('handbook.pdf', fixture('handbook-80-pages.pdf'), PDF, false)
    expect(await pagesOf(u.fileId)).toEqual([])
    expect(await queued(RECOGNISE_JOB, u.fileId)).toEqual([])
    expect(await textOf(u.fileId)).not.toMatch(/^#+ Page \d+$/m)
  })
})

// ── runs ────────────────────────────────────────────────────────────────────

describe('runs', () => {
  test('stopped at page 7, the next run goes on with it, and no page is read twice', async () => {
    const u = await add('ten.pdf', scans(10), PDF, false)
    script = (page) => (page === 7 ? () => { throw new Error('the machine was stopped') } : `Scripted words of page ${page}`)
    const [job] = await queued(RECOGNISE_JOB, u.fileId)
    await expect(recognise(job!.payload, ctx())).rejects.toThrow('the machine was stopped')
    expect(await states(u.fileId)).toEqual([...Array(6).fill('read'), ...Array(4).fill('waiting')])
    script = (page) => `Scripted words of page ${page}`
    // the queue runs the same job again
    expect(await recognise(job!.payload, ctx({ attempt: 2 }))).toBe('read')
    expect(asked).toEqual([1, 2, 3, 4, 5, 6, 7, 7, 8, 9, 10])
    expect(await isIndexed(u.fileId, 'page 7')).toBe(true)
    // a job that comes twice does nothing
    expect(await recognise(job!.payload, ctx())).toBe('read')
    expect(asked).toHaveLength(11)
  })

  test('two large files take turns, and what was read is searchable after each run', async () => {
    const short = createRecogniseHandler(recogniseDeps, { runMs: 0 })
    script = (page) => `Scripted words of leaf ${page}`
    const [one, two] = [await add('one.pdf', scans(3), PDF, false), await add('two.pdf', scans(2), PDF, false)]
    const order: string[] = []
    for (;;) {
      const [job] = await queued(RECOGNISE_JOB)
      if (!job) break
      await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
      order.push(`${job.payload.fileId === one.fileId ? 'one' : 'two'} ${await short(job.payload, ctx())}`)
      if (order.length === 1) {
        expect(await textOf(one.fileId)).toBe('# Page 1 (read from a scan)\n\nScripted words of leaf 1')
        expect(await notes(one.fileId)).toEqual([['waiting_pages', 2, 'page 2,page 3'], ['recognised_pages', 1, 'page 1']])
      }
    }
    expect(order).toEqual(['one continues', 'two continues', 'one continues', 'two read', 'one read'])
  })

  test('what is there becomes searchable while a long run goes on', async () => {
    const u = await add('eager.pdf', scans(3), PDF, false)
    let seen = false
    const during: KnowledgeExtractor = {
      ...extractor,
      async *recognise(_bytes, _type, pages) {
        for (const page of pages) {
          if (page === 3) seen = await isIndexed(u.fileId, 'eagerly 2')
          yield { page, text: `Scripted words eagerly ${page}`, confidence: 90 }
        }
      },
    }
    const [job] = await queued(RECOGNISE_JOB, u.fileId)
    expect(await createRecogniseHandler(() => ({ ...recogniseDeps(), extractor: during }), { indexMs: 0 })(job!.payload, ctx())).toBe('read')
    expect(seen).toBe(true)
  })

  test('400 pages: 300 are read, and the note names the others', async () => {
    script = (page) => `Scripted words of sheet ${page}`
    const u = await add('long.pdf', scans(400))
    expect(u.outcome).toEqual(['ready', 'read'])
    expect(asked).toHaveLength(300)
    expect((await notes(u.fileId)).map((n) => n.slice(0, 2))).toEqual([['unread_pages', 100], ['recognised_pages', 300]])
    expect((await notes(u.fileId))[0]![2]).toMatch(/^page 301,page 302,/)
    expect((await states(u.fileId)).filter((s) => s === 'left_out')).toHaveLength(100)
  })

  test('the text of a file stays under the limit of characters', async () => {
    maxChars = 500
    script = () => 'words '.repeat(40)
    const u = await add('wordy.pdf', scans(4))
    expect(await states(u.fileId)).toEqual(['read', 'read', 'left_out', 'left_out'])
    expect(await notes(u.fileId)).toEqual([['unread_pages', 2, 'page 3,page 4'], ['recognised_pages', 2, 'page 1,page 2']])
  })

  test('a page that cannot be read is named, the others are there; pages without words stay without text', async () => {
    script = (page) => (page === 2 ? 'failed' : `Scripted words ${page}`)
    const u = await add('one-broken.pdf', scans(3))
    expect(await notes(u.fileId)).toEqual([['unread_pages', 1, 'page 2'], ['recognised_pages', 2, 'page 1,page 3']])
    script = () => ''
    const empty = await add('pictures-only.pdf', scans(2))
    expect(await notes(empty.fileId)).toEqual([['no_text', 1, '']])
    expect(Object.fromEntries(pagesRead)).toEqual({ read: 2, failed: 1, empty: 2 })
  })

  test('a file that cannot be opened keeps its text; it is not tried again', async () => {
    const u = await add('locked.pdf', pdf('The cover page has text', 'scan'), PDF, false)
    script = () => () => {
      throw new ExtractError('convert_error')
    }
    expect(await readPages(u.fileId)).toBe('read')
    expect(await states(u.fileId)).toEqual(['text', 'failed'])
    expect(await notes(u.fileId)).toEqual([['unread_pages', 1, 'page 2']])
    expect(await isIndexed(u.fileId, 'cover page')).toBe(true)
    expect(await queued(RECOGNISE_JOB, u.fileId)).toEqual([])
    expect(await queueWaiting(recogniseDeps(), ctx())).toBe(0)
  })

  test('the extract service does not answer: tried three times, then the pages wait for the job of every 10 minutes', async () => {
    const u = await add('later.pdf', scans(2), PDF, false)
    script = () => () => {
      throw new ExtractUnavailable('no answer')
    }
    const [job] = await queued(RECOGNISE_JOB, u.fileId)
    // the job is there: nothing to queue
    expect(await queueWaiting(recogniseDeps(), ctx())).toBe(0)
    await expect(recognise(job!.payload, ctx({ attempt: 1 }))).rejects.toThrow()
    await expect(recognise(job!.payload, ctx({ attempt: 2 }))).rejects.toThrow()
    expect(await recognise(job!.payload, ctx({ attempt: 3 }))).toBe('waiting')
    await w.t.admin`update jobs set status = 'done' where id = ${job!.id}`
    expect(await states(u.fileId)).toEqual(['waiting', 'waiting'])
    expect((await detail(u.fileId)).file.status).toBe('ready')
    script = (page) => `Scripted words ${page}`
    expect(await queueWaiting(recogniseDeps(), ctx())).toBe(1)
    expect(await queueWaiting(recogniseDeps(), ctx())).toBe(0)
    expect(await readPages(u.fileId)).toBe('read')
  })

  test('a run that is told to stop ends without an answer, and keeps what it read', async () => {
    const u = await add('shutdown.pdf', scans(3), PDF, false)
    const stop = new AbortController()
    script = (page) => {
      if (page < 2) return 'Scripted words'
      return () => {
        stop.abort(new Error('shutting down'))
        throw new ExtractUnavailable('cut off')
      }
    }
    await expect(readPages(u.fileId, recognise, { signal: stop.signal, attempt: 3 })).rejects.toThrow('shutting down')
    expect(await states(u.fileId)).toEqual(['read', 'waiting', 'waiting'])
  })

  test('the worker does one at a time, after everything else that is due', () => {
    const registry = new JobRegistry()
    registerRecogniseJobs(registry, recogniseDeps)
    expect(registry.get(RECOGNISE_JOB)!.places!.most({} as never)).toBe(1)
  })
})

// ── what happens meanwhile ──────────────────────────────────────────────────

describe('meanwhile', () => {
  /** Does `change` when page 2 of 3 is read. */
  const during = (change: () => Promise<unknown>): KnowledgeExtractor => ({
    ...extractor,
    async *recognise(_bytes, _type, pages) {
      for (const page of pages) {
        if (page === 2) await change()
        asked.push(page)
        yield { page, text: `Scripted words old ${page}`, confidence: 90 }
      }
    },
  })
  const readWith = (fileId: string, change: () => Promise<unknown>) => readPages(fileId, createRecogniseHandler(() => ({ ...recogniseDeps(), extractor: during(change) })))

  test('a new version: the job of the old one ends, the new one has pages of its own', async () => {
    const u = await add('versions.pdf', scans(3), PDF, false)
    let second: Upload | null = null
    expect(await readWith(u.fileId, async () => (second = await upload('versions.pdf', pdf('scan', 'Page two has text now'))))).toBe('skipped')
    expect(asked).toEqual([1, 2])
    expect(second!.fileId).toBe(u.fileId)
    expect(await convert(u.fileId)).toBe('ready')
    expect(await isIndexed(u.fileId, 'old')).toBe(false)
    script = () => 'Scripted words new'
    expect(await readPages(u.fileId)).toBe('read')
    expect((await pagesOf(u.fileId)).filter((p) => p.version === 2).map((p) => p.state)).toEqual(['read', 'text'])
    expect(await textOf(u.fileId)).toBe('# Page 1 (read from a scan)\n\nScripted words new\n\n# Page 2\n\nPage two has text now')
    // the job of version 1 comes once more
    expect(await recognise({ fileId: u.fileId, version: 1 }, ctx())).toBe('skipped')
  })

  test('a delete: the job ends, and the pages are gone with the file', async () => {
    const u = await add('deleted.pdf', scans(3), PDF, false)
    expect(await readWith(u.fileId, () => w.call(P.editor, 'DELETE', file(u.fileId)))).toBe('skipped')
    await next(PURGE_JOB, u.fileId, purge)
    expect(await pagesOf(u.fileId)).toEqual([])
    expect(await recognise({ fileId: u.fileId, version: 1 }, ctx())).toBe('skipped')
  })

  test('a rename and a move to another project: the text is found there', async () => {
    const u = await add('moved.pdf', scans(3), PDF, false)
    const outcome = await readWith(u.fileId, async () => {
      expect((await w.call(P.owner, 'PATCH', file(u.fileId), { name: 'secret-name.pdf' })).status).toBe(200)
      expect((await w.call(P.owner, 'PATCH', file(u.fileId), { projectId: other })).status).toBe(200)
    })
    expect(outcome).toBe('read')
    expect((await hits('Scripted words old', P.viewer, other)).map((h) => h.fileId)).toContain(u.fileId)
  })

  test('a better converter: what was read stays, a page that failed waits again, an image from before is read now', async () => {
    script = (page) => (page === 2 ? 'failed' : `Scripted words kept ${page}`)
    const u = await add('again.pdf', scans(3))
    const image = await add('before.png', fixture('checkout-screen.png'), 'image/png', false)
    // as the converter before DRD-5 left them
    await w.t.admin`update knowledge_versions set converter_version = ${KNOWLEDGE_CONVERTER_VERSION - 1} where file_id in (${u.fileId}, ${image.fileId})`
    await w.t.admin`delete from knowledge_pages where file_id = ${image.fileId}`
    await w.t.admin`update jobs set status = 'done' where status <> 'done'`
    asked = []
    expect(await createReconvertHandler(jobDeps, conversionPlaces(() => 2))({}, ctx())).toMatchObject({ status: 'finished', converted: 2 })
    expect(await queued(RECONVERT_JOB)).toEqual([])
    expect(await states(u.fileId)).toEqual(['read', 'waiting', 'read'])
    expect(await isIndexed(u.fileId, 'kept')).toBe(true)
    script = () => 'Scripted words, the second time'
    expect(await readPages(u.fileId)).toBe('read')
    expect(asked).toEqual([2])
    expect(await notes(u.fileId)).toEqual([['recognised_pages', 3, 'page 1,page 2,page 3']])
    expect(await readPages(image.fileId)).toBe('read')
    expect(await textOf(image.fileId)).toContain('Scripted words, the second time')
  })
})

describe('pictures that a person described (DRD-8)', () => {
  const WAY = 'Clerk checks the ledger, then the till pays out'
  const pictures = async (fileId: string) => (await w.call(P.editor, 'GET', `${file(fileId)}/pictures`)).body.pictures as Array<{ key: string; number: number }>
  const describePicture = async (fileId: string, number: number, text: string) => {
    const { key } = (await pictures(fileId)).find((p) => p.number === number)!
    expect((await w.call(P.editor, 'PUT', `${file(fileId)}/pictures/${key}`, { text })).status).toBe(200)
  }
  const apply = (fileId: string) => next(PICTURES_JOB, fileId, createPicturesHandler(jobDeps, conversionPlaces(() => 2)))
  const headings = async (fileId: string) => [...(await textOf(fileId)).matchAll(/^# (.+)$/gm)].map((m) => m[1])

  test('before and after the scan is read, both are in the text', async () => {
    const u = await add('way-and-terms.pdf', fixture('scans/pictures-and-scan.pdf'), PDF, false)
    await describePicture(u.fileId, 1, WAY)
    expect(await apply(u.fileId)).toBe('stored')
    expect(await textOf(u.fileId)).toContain(`[Picture 1, described by a person: ${WAY}]`)
    expect(await states(u.fileId)).toEqual(['text', 'waiting', 'text'])
    // the job that waited is the only one
    expect(await queued(RECOGNISE_JOB, u.fileId)).toHaveLength(1)
    expect(await readPages(u.fileId)).toBe('read')
    expect(await headings(u.fileId)).toEqual(['Page 1', 'Page 2 (read from a scan)', 'Page 3'])
    expect(await textOf(u.fileId)).toContain(`[Picture 1, described by a person: ${WAY}]`)
    expect(await textOf(u.fileId)).toContain('[Picture 2: not read]')
    expect(await notes(u.fileId)).toEqual([['recognised_pages', 1, 'page 2'], ['pictures', 1, 'picture 2 on page 3']])

    asked = []
    await describePicture(u.fileId, 2, 'A till with a card reader')
    expect(await apply(u.fileId)).toBe('stored')
    const text = await textOf(u.fileId)
    expect(text.indexOf(WAY)).toBeLessThan(text.indexOf('second data centre'))
    expect(text.indexOf('second data centre')).toBeLessThan(text.indexOf('A till with a card reader'))
    expect(asked).toEqual([])
    expect(await queued(RECOGNISE_JOB, u.fileId)).toEqual([])
    expect(await notes(u.fileId)).toEqual([['recognised_pages', 1, 'page 2']])
  })

  test('a description that is confirmed while pages wait brings no personal data into the text before the question', async () => {
    const u = await add('way-and-names.pdf', fixture('scans/pictures-and-scan.pdf'), PDF, false)
    script = () => `Contact: ${EMAIL}`
    // as after a first run over a longer file: the page is read, another one waits
    await w.t.admin`update knowledge_pages set state = 'read', read_text = ${`Contact: ${EMAIL}`}, confidence = 95 where file_id = ${u.fileId} and page = 2`
    await w.t.admin`insert into knowledge_pages (org_id, file_id, version, page, state) values (${A}, ${u.fileId}, 1, 4, 'waiting')`
    await w.t.admin`update knowledge_pages set state = 'waiting' where file_id = ${u.fileId} and page = 3`
    const four = { ...extractor, extract: async (...args: Parameters<typeof extractor.extract>) => { const r = await extractor.extract(...args); return { ...r, filePages: { ...r.filePages!, scanned: [2, 3] } } } }
    await describePicture(u.fileId, 1, WAY)
    expect(await next(PICTURES_JOB, u.fileId, createPicturesHandler(() => ({ ...jobDeps(), extractor: four }), conversionPlaces(() => 2)))).toBe('stored')
    expect(await textOf(u.fileId)).toContain(WAY)
    expect(await textOf(u.fileId)).not.toContain('Contact')
    expect(await readPages(u.fileId)).toBe('held')
  })
})

describe('a person corrects a page (DRD-5.3)', () => {
  const page = (fileId: string, n: number, orgId = A) => `${file(fileId, orgId)}/pages/${n}`
  const correct = (who: Person, fileId: string, n: number, text: string | null, revision = 0, version = 1) => w.call(who, 'PUT', page(fileId, n), { version, revision, text })
  const code = (res: { status: number; body: any }) => [res.status, res.body.error?.code, res.body.error?.details?.reason]
  const pageTexts = createPageTextsHandler(jobDeps)
  const store = (fileId: string) => next(PAGE_TEXTS_JOB, fileId, pageTexts)

  test('search finds the new word and not the wrong one; the file says who wrote the text; taken back, what was read counts again', async () => {
    script = (n) => (n === 2 ? { text: 'The Quorfel fee is 40 euros', confidence: 41 } : 'Scripted words')
    const u = await add('fees.pdf', pdf('Fees of the shop', 'scan', 'scan'))
    expect(await hitIn(u.fileId, 'Quorfel')).toBeDefined()
    expect((await w.call(P.viewer, 'GET', `${file(u.fileId)}/pages`)).body).toEqual({
      version: 1,
      pages: [{ page: 2, state: 'read', hardToRead: true, corrected: false }, { page: 3, state: 'read', hardToRead: false, corrected: false }],
    })
    const read = { version: 1, page: { page: 2, state: 'read', hardToRead: true, corrected: false }, text: 'The Quorfel fee is 40 euros', readText: 'The Quorfel fee is 40 euros', revision: 0, correctedBy: null, correctedAt: null }
    expect((await w.call(P.viewer, 'GET', page(u.fileId, 2))).body).toEqual(read)

    // SRC-16: who approved the file looked at another text
    const trust = async () => (await w.call(P.viewer, 'GET', file(u.fileId))).body.file.trust
    expect((await w.call(P.owner, 'PUT', `${file(u.fileId)}/trust`, { level: 'approved' })).status).toBe(200)
    expect(await trust()).toMatchObject({ level: 'approved', set: { holds: true } })
    const saved = await correct(P.editor, u.fileId, 2, '  The Quarrel fee\r\nis 10 euros\u0000 ')
    expect(await trust()).toMatchObject({ level: 'working', set: { level: 'approved', holds: false } })
    expect(saved.status).toBe(200)
    expect(saved.body).toEqual({ ...read, page: { ...read.page, hardToRead: false, corrected: true }, text: 'The Quarrel fee\nis 10 euros', revision: 1, correctedBy: P.editor.userId, correctedAt: new Date(w.clock.now).toISOString() })
    expect(await store(u.fileId)).toBe('stored')
    expect(await hitIn(u.fileId, 'Quorfel')).toBeUndefined()
    expect(await hitIn(u.fileId, 'Quarrel fee')).toMatchObject({ headingPath: ['Page 2 (read from a scan, corrected by a person)'] })
    expect(await notes(u.fileId)).toEqual([['recognised_pages', 1, 'page 3'], ['corrected_pages', 1, 'page 2']])
    expect((await detail(u.fileId)).versions).toHaveLength(1)

    // nothing is written twice, and the text as it was read is no correction
    expect((await correct(P.editor, u.fileId, 2, 'The Quarrel fee\nis 10 euros', 1)).body.revision).toBe(1)
    expect((await correct(P.editor, u.fileId, 3, 'Scripted words')).body).toMatchObject({ revision: 0, page: { corrected: false } })
    expect(await queued(PAGE_TEXTS_JOB, u.fileId)).toEqual([])

    expect((await correct(P.owner, u.fileId, 2, null, 1)).body).toEqual({ ...read, revision: 2 })
    expect(await store(u.fileId)).toBe('stored')
    expect(await hitIn(u.fileId, 'Quorfel')).toBeDefined()
    expect(await notes(u.fileId)).toEqual([['unsure_pages', 1, 'page 2'], ['recognised_pages', 2, 'page 2,page 3']])
    expect(await audit(u.fileId, 'specs.knowledge.page_corrected')).toEqual([
      { actorId: P.editor.userId, details: { project_id: project, version: 1, page: 2, taken_back: false } },
      { actorId: P.owner.userId, details: { project_id: project, version: 1, page: 2, taken_back: true } },
    ])
  })

  test('two people at once: the second is told and reads what the first one wrote', async () => {
    script = () => 'Scripted words'
    const u = await add('both.pdf', scans(1))
    const [one, two] = await Promise.all([correct(P.editor, u.fileId, 1, 'By one'), correct(P.owner, u.fileId, 1, 'By the other')])
    const [won, lost] = one.status === 200 ? [one, two] : [two, one]
    expect(won.status).toBe(200)
    expect(code(lost)).toEqual([409, 'conflict', 'page_corrected'])
    const now = (await w.call(P.owner, 'GET', page(u.fileId, 1))).body
    expect(now).toEqual(won.body)
    expect((await correct(P.owner, u.fileId, 1, 'By both', now.revision)).body).toMatchObject({ text: 'By both', revision: 2 })
  })

  test('kept when the file is converted again, also by a converter that takes the page for no scan; a new version is read anew and says so', async () => {
    script = (n) => `Scripted words ${n}`
    const u = await add('kept.pdf', pdf('scan', 'scan', 'Text of its own'))
    expect((await correct(P.editor, u.fileId, 1, 'Corrected by hand')).status).toBe(200)
    expect(await store(u.fileId)).toBe('stored')
    const text = await textOf(u.fileId)
    const again = async (scanned: number[]) => {
      await w.t.admin`update knowledge_versions set converter_version = ${KNOWLEDGE_CONVERTER_VERSION - 1} where file_id = ${u.fileId}`
      const changed: KnowledgeExtractor = { ...extractor, extract: async (...args) => ({ ...(await extractor.extract(...args)), filePages: { ...(await extractor.extract(...args)).filePages!, scanned } }) }
      expect(await createReconvertHandler(() => ({ ...jobDeps(), extractor: changed }), conversionPlaces(() => 2))({}, ctx())).toMatchObject({ status: 'finished', converted: 1 })
    }
    asked = []
    await again([1, 2])
    expect(await textOf(u.fileId)).toBe(text)
    await again([])
    expect(await textOf(u.fileId)).toContain('# Page 1 (read from a scan, corrected by a person)\n\nCorrected by hand')
    expect(await notes(u.fileId)).toEqual([['corrected_pages', 1, 'page 1']])
    expect(asked).toEqual([])
    expect((await w.call(P.viewer, 'GET', page(u.fileId, 1))).body).toMatchObject({ text: 'Corrected by hand', readText: 'Scripted words 1', revision: 1 })

    await upload('kept.pdf', pdf('scan', 'scan'))
    expect(await convert(u.fileId)).toBe('ready')
    expect((await notes(u.fileId)).map((n) => n[0])).toEqual(['waiting_pages', 'no_text', 'corrections_dropped'])
    expect(await readPages(u.fileId)).toBe('read')
    expect(await isIndexed(u.fileId, 'Corrected by hand')).toBe(false)
    expect(await notes(u.fileId)).toEqual([['corrections_dropped', 1, 'page 1'], ['recognised_pages', 2, 'page 1,page 2']])
    // somebody still has version 1 open; then the page is corrected in version 2
    expect(code(await correct(P.editor, u.fileId, 1, 'Late', 1, 1))).toEqual([409, 'conflict', 'file_changed'])
    expect((await correct(P.editor, u.fileId, 1, 'Corrected once more', 0, 2)).status).toBe(200)
    expect(await store(u.fileId)).toBe('stored')
    expect(await notes(u.fileId)).toEqual([['recognised_pages', 1, 'page 2'], ['corrected_pages', 1, 'page 1']])
  })

  test('pages without text can be typed: one that could not be read, one past the limit, one that still waits', async () => {
    maxPages = 3
    script = (n) => (n === 1 ? 'failed' : `Scripted words ${n}`)
    const u = await add('typed.pdf', scans(4), PDF, false)
    expect((await correct(P.editor, u.fileId, 3, 'Typed three')).body).toMatchObject({ page: { state: 'waiting', corrected: true }, readText: null })
    expect(await store(u.fileId)).toBe('stored')
    expect(await isIndexed(u.fileId, 'Typed three')).toBe(true)
    // text recognition goes on and leaves the typed text alone
    expect(await readPages(u.fileId)).toBe('read')
    for (const n of [1, 4]) expect((await correct(P.editor, u.fileId, n, `Typed ${n}`)).status).toBe(200)
    expect(await store(u.fileId)).toBe('stored')
    expect(await textOf(u.fileId)).toBe(['Typed 1', null, 'Typed three', 'Typed 4'].map((text, i) => (text ? `# Page ${i + 1} (read from a scan, corrected by a person)\n\n${text}` : `# Page 2 (read from a scan)\n\nScripted words 2`)).join('\n\n'))
    expect(await notes(u.fileId)).toEqual([['recognised_pages', 1, 'page 2'], ['corrected_pages', 3, 'page 1,page 3,page 4']])
    // emptied: nothing of the page is left
    expect((await correct(P.editor, u.fileId, 2, '')).body).toMatchObject({ text: '', readText: 'Scripted words 2' })
    expect(await store(u.fileId)).toBe('stored')
    expect(await textOf(u.fileId)).not.toContain('Page 2')
  })

  test('an image with text', async () => {
    script = () => 'please keep this d00r closed'
    const u = await add('door.png', fixture('checkout-screen.png'), 'image/png')
    expect((await w.call(P.viewer, 'GET', `${file(u.fileId)}/pages`)).body.pages).toEqual([{ page: 1, state: 'read', hardToRead: false, corrected: false }])
    expect((await correct(P.editor, u.fileId, 1, 'Please keep this door closed')).status).toBe(200)
    expect(await store(u.fileId)).toBe('stored')
    expect(await textOf(u.fileId)).toMatch(/door\.png[^]*# Text in this image \(read by text recognition, corrected by a person\)\n\nPlease keep this door closed/)
    expect(await notes(u.fileId)).toEqual([['corrected_pages', 1, '']])
  })

  test('who may: a Viewer reads and gets 403, another organisation 404; a page that is no scan, a note and a wrong body are refused', async () => {
    script = () => 'Scripted words'
    const u = await add('rights.pdf', pdf('Text', 'scan'))
    expect((await w.call(P.viewer, 'GET', page(u.fileId, 2))).status).toBe(200)
    expect(code(await correct(P.viewer, u.fileId, 2, 'By a viewer'))).toEqual([403, 'forbidden', undefined])
    expect((await w.call(P.outsider, 'GET', `${file(u.fileId)}/pages`)).status).toBe(404)
    expect((await correct(P.outsider, u.fileId, 2, 'By a stranger')).status).toBe(404)
    for (const [method, body] of [['GET'], ['PUT', { version: 1, revision: 0, text: 'x' }]] as const) for (const orgId of [A, c.orgB.id]) expect((await w.call(P.outsider, method, page(u.fileId, 2, orgId), body)).status).toBe(404)
    for (const n of [1, 3]) {
      expect((await w.call(P.editor, 'GET', page(u.fileId, n))).status).toBe(404)
      expect((await correct(P.editor, u.fileId, n, 'x')).status).toBe(404)
    }
    expect((await correct(P.editor, u.fileId, 2, 'x'.repeat(100_001))).status).toBe(400)
    const plain = await add('plain.md', new TextEncoder().encode('# A note'), 'text/markdown', false)
    expect((await w.call(P.viewer, 'GET', `${file(plain.fileId)}/pages`)).body).toEqual({ version: 1, pages: [] })
    expect((await pagesOf(u.fileId))[1]).toMatchObject({ readText: 'Scripted words' })
    expect(await audit(u.fileId, 'specs.knowledge.page_corrected')).toEqual([])
  })

  test('a text past what a file may have is refused, and so is one with a key', async () => {
    script = () => 'Scripted words'
    const u = await add('limits.pdf', scans(2))
    expect(code(await correct(P.editor, u.fileId, 1, `aws_access_key_id = ${AWS_KEY}`))).toEqual([422, 'secret_in_page', undefined])
    // the page is somebody else's text: the line that is hidden when it is read does not come back by a correction
    const named = await correct(P.editor, u.fileId, 1, 'Test bench\nPassword: Kx7-tr9pQ2z')
    expect([...code(named), (named.body as { error: { details: { rule: string } } }).error.details.rule]).toEqual([422, 'secret_in_page', undefined, 'secret.named-password'])
    w.deps.config.knowledge.extractMaxChars = 100
    try {
      expect((await correct(P.editor, u.fileId, 1, 'x'.repeat(87))).status).toBe(413)
      expect((await correct(P.editor, u.fileId, 1, 'x'.repeat(86))).status).toBe(200)
    } finally {
      w.deps.config.knowledge.extractMaxChars = 2_000_000
    }
    expect((await correct(P.editor, u.fileId, 2, 'Password: see the safe')).status).toBe(200)
  })

  test('personal data: refused and hidden as the policy says; what it asks about is listed on the file, and not any more once it is gone', async () => {
    script = () => 'Scripted words'
    const u = await add('people.pdf', scans(1))
    await setPolicy({ iban: 'refuse', email: 'mask' }, 'allow')
    expect(code(await correct(P.editor, u.fileId, 1, `Account ${IBAN}`))).toEqual([422, 'personal_data_refused', undefined])
    const masked = (await correct(P.editor, u.fileId, 1, `Contact: ${EMAIL}`)).body
    expect(masked.text).toMatch(/^Contact: \[.+\]$/)
    await setPolicy({}, 'ask')
    expect((await correct(P.editor, u.fileId, 1, `Contact: ${EMAIL}`, 1)).status).toBe(200)
    expect(await store(u.fileId)).toBe('stored')
    expect((await detail(u.fileId)).file).toMatchObject({ status: 'ready', personalData: { state: 'listed', found: [{ kind: 'email', count: 1 }] } })
    expect((await correct(P.editor, u.fileId, 1, 'Contact: the office', 2)).status).toBe(200)
    expect(await store(u.fileId)).toBe('stored')
    expect((await detail(u.fileId)).file.personalData).toBeNull()
    expect(await audit(u.fileId, 'specs.knowledge.personal_data_found')).toMatchObject([{ actorId: PAGE_TEXTS_JOB, details: { state: 'listed' } }])
  })

  test('while personal data waits for its question, a correction adds nothing to the text before it', async () => {
    script = (n) => (n === 1 ? `Contact: ${EMAIL}` : `Scripted words ${n}`)
    const u = await add('asks.pdf', scans(3), PDF, false)
    expect(await readPages(u.fileId, createRecogniseHandler(recogniseDeps, { runMs: 0 }))).toBe('continues')
    expect((await correct(P.editor, u.fileId, 2, 'Typed two')).status).toBe(200)
    expect(await store(u.fileId)).toBe('skipped')
    expect(await textOf(u.fileId)).not.toContain('Contact')
    expect(await readPages(u.fileId)).toBe('held')
    expect(code(await correct(P.editor, u.fileId, 3, 'Typed three'))).toEqual([409, 'conflict', 'file_changed'])
    expect((await decide(u.fileId, { decision: 'store', hide: [], leaveOut: [], reason: 'The contract names its parties.' })).status).toBe(202)
    expect(await convert(u.fileId)).toBe('ready')
    expect(await textOf(u.fileId)).toContain('corrected by a person)\n\nTyped two')
  })

  test('the file is gone, or has a new version, before the job comes', async () => {
    script = () => 'Scripted words'
    const u = await add('gone.pdf', scans(1))
    expect((await correct(P.editor, u.fileId, 1, 'Typed')).status).toBe(200)
    expect((await w.call(P.editor, 'DELETE', file(u.fileId))).status).toBe(204)
    expect(await store(u.fileId)).toBe('skipped')
    expect((await w.call(P.editor, 'GET', page(u.fileId, 1))).status).toBe(404)
  })
})

// ── the kill switch ─────────────────────────────────────────────────────────

describe('the kill switch', () => {
  test('off: the warning as before and no job; on again: what waited is read', async () => {
    switchOn = false
    const [scan, mixed, image] = [await add('off.pdf', scans(2), PDF, false), await add('off-mixed.pdf', pdf('The cover page has text', 'scan'), PDF, false), await add('off.png', fixture('checkout-screen.png'), 'image/png', false)]
    expect(await queued(RECOGNISE_JOB)).toEqual([])
    expect(await notes(scan.fileId)).toEqual([['no_text', 1, '']])
    expect((await notes(mixed.fileId)).map((n) => n[0])).not.toContain('unread_pages')
    expect(await notes(image.fileId)).toEqual([])
    expect(await queueWaiting(recogniseDeps(), ctx())).toBe(0)
    switchOn = true
    script = (page) => `Scripted words ${page}`
    expect(await queueWaiting(recogniseDeps(), ctx(), 2)).toBe(3)
    for (const { fileId } of [scan, mixed, image]) expect(await readPages(fileId)).toBe('read')
    expect(await notes(scan.fileId)).toEqual([['recognised_pages', 2, 'page 1,page 2']])
    expect(await notes(mixed.fileId)).toEqual([['recognised_pages', 1, 'page 2']])
  })

  test('off while pages wait: the job ends without reading; what was read stays', async () => {
    script = (page) => `Scripted words ${page}`
    const u = await add('halfway.pdf', scans(2), PDF, false)
    expect(await readPages(u.fileId, createRecogniseHandler(recogniseDeps, { runMs: 0 }))).toBe('continues')
    switchOn = false
    expect(await readPages(u.fileId)).toBe('waiting')
    expect(asked).toEqual([1])
    expect(await isIndexed(u.fileId, 'Scripted words')).toBe(true)
  })
})

// ── secrets and personal data ───────────────────────────────────────────────

describe('a secret on a scanned page', () => {
  // DRD-9: one line is hidden (knowledge-hidden-lines.integration.ts); here it is a third of the file's lines
  test('that is too much of the file refuses it after its last page, with the page; nothing of it stays', async () => {
    const u = await add('keys.pdf', scans(3), PDF, false)
    script = (page) => (page === 2 ? `Access for the backup\naws_access_key_id = ${AWS_KEY}` : 'Scripted words')
    expect(await readPages(u.fileId)).toBe('refused')
    expect(asked).toEqual([1, 2, 3])
    expect((await detail(u.fileId)).file).toMatchObject({ status: 'refused', refused: { line: 2, page: 2 } })
    expect(await pagesOf(u.fileId)).toEqual([])
    expect(await isIndexed(u.fileId, 'Scripted words')).toBe(false)
    const [row] = await audit(u.fileId, 'specs.knowledge.file_refused')
    expect(row).toMatchObject({ actorId: RECOGNISE_JOB, details: { version: 1, line: 2, page: 2 } })
    expect(await queued(RECOGNISE_JOB, u.fileId)).toEqual([])
  })

  test('in an image there is no page to name', async () => {
    script = () => `aws_access_key_id = ${AWS_KEY}`
    const u = await add('key.png', fixture('checkout-screen.png'), 'image/png')
    expect(u.outcome).toEqual(['ready', 'refused'])
    expect((await detail(u.fileId)).file.refused).toEqual({ rule: expect.any(String), line: 1 })
  })
})

describe('personal data on scanned pages', () => {
  const withData = (page: number) => (page === 2 ? `Contact: ${EMAIL}` : page === 3 ? `Account ${IBAN}` : `Scripted words ${page}`)

  test('one question, after the last page, with everything that was found; kept: ready without reading a page again', async () => {
    script = withData
    const u = await add('contacts.pdf', scans(4), PDF, false)
    expect(await readPages(u.fileId, createRecogniseHandler(recogniseDeps, { runMs: 0 }))).toBe('continues')
    expect(await isIndexed(u.fileId, 'Scripted words')).toBe(true)
    expect(await readPages(u.fileId, createRecogniseHandler(recogniseDeps, { runMs: 0 }))).toBe('continues')
    // found on page 2: the text stays as it was until the question
    expect(await textOf(u.fileId)).not.toContain('Contact')
    expect((await detail(u.fileId)).file.status).toBe('ready')
    expect(await readPages(u.fileId)).toBe('held')
    const held = (await detail(u.fileId)).file
    expect(held).toMatchObject({ status: 'held', personalData: { state: 'held' } })
    expect(held.personalData.found).toEqual(expect.arrayContaining([{ kind: 'email', count: 1 }, { kind: 'iban', count: 1 }]))
    expect(await isIndexed(u.fileId, 'Scripted words')).toBe(false)
    expect(await audit(u.fileId, 'specs.knowledge.personal_data_found')).toMatchObject([{ actorId: RECOGNISE_JOB, details: { version: 1, state: 'held', found: [{ kind: 'email', count: 1 }, { kind: 'iban', count: 1 }] } }])

    const examples = await w.call(P.editor, 'GET', `${file(u.fileId)}/personal-data/examples`)
    expect(examples.status).toBe(200)
    expect(examples.body.examples.find((e: { kind: string }) => e.kind === 'email').values[0]).toMatch(/^a•+@/)
    expect((await w.call(P.viewer, 'GET', `${file(u.fileId)}/personal-data/examples`)).status).toBe(403)

    expect((await decide(u.fileId, { decision: 'store', hide: [], leaveOut: [], reason: 'The contract names its parties.' })).status).toBe(202)
    expect(await convert(u.fileId)).toBe('ready')
    expect(asked).toEqual([1, 2, 3, 4])
    expect(await queued(RECOGNISE_JOB, u.fileId)).toEqual([])
    expect(await textOf(u.fileId)).toContain('# Page 2 (read from a scan)\n\nContact')
    expect((await detail(u.fileId)).file).toMatchObject({ status: 'ready', personalData: { state: 'kept' } })
  })

  test('not stored: the file is gone, with its pages', async () => {
    script = withData
    const u = await add('discard.pdf', scans(3))
    expect(u.outcome).toEqual(['ready', 'held'])
    expect((await decide(u.fileId, { decision: 'discard' })).status).toBe(202)
    await next(PURGE_JOB, u.fileId, purge)
    expect(await pagesOf(u.fileId)).toEqual([])
    expect((await w.call(P.editor, 'GET', file(u.fileId))).status).toBe(404)
  })

  test('refused by the policy: at that page, and the bytes go', async () => {
    await setPolicy({ iban: 'refuse' }, 'allow')
    script = withData
    const u = await add('refused.pdf', scans(4))
    expect(u.outcome).toEqual(['ready', 'refused'])
    expect(asked).toEqual([1, 2, 3])
    expect((await detail(u.fileId)).file).toMatchObject({ status: 'refused', refused: { rule: 'personal_data' } })
    expect(await pagesOf(u.fileId)).toEqual([])
    expect(await w.t.admin`select 1 from objects where id = ${u.objectId} and state = 'ready'`).toHaveLength(0)
    expect(await audit(u.fileId, 'specs.knowledge.personal_data_found')).toMatchObject([{ details: { state: 'refused', found: [{ kind: 'iban', count: 1 }] } }])
  })

  test('to be hidden: values in a picture cannot be, so the file is refused; allowed: it is read without a question', async () => {
    await setPolicy({ email: 'mask' }, 'allow')
    script = withData
    expect((await add('mask.pdf', scans(3))).outcome).toEqual(['ready', 'refused'])
    await setPolicy({}, 'allow')
    const u = await add('allowed.pdf', scans(3))
    expect(u.outcome).toEqual(['ready', 'read'])
    expect(await isIndexed(u.fileId, 'Contact')).toBe(true)
  })

  test('from a source with nobody to ask: refused instead of held', async () => {
    script = withData
    const u = await add('synced.pdf', scans(3), PDF, false)
    await w.t.admin`update knowledge_versions set personal_data_ask = false where file_id = ${u.fileId}`
    expect(await readPages(u.fileId)).toBe('refused')
  })

  test('in a version people have used for longer than a day it is listed, and the file stays', async () => {
    script = withData
    const u = await add('older.pdf', scans(3), PDF, false)
    await w.t.admin`update knowledge_versions set uploaded_at = ${new Date(Date.now() - 25 * 3_600_000)} where file_id = ${u.fileId}`
    expect(await readPages(u.fileId)).toBe('read')
    expect((await detail(u.fileId)).file).toMatchObject({ status: 'ready', personalData: { state: 'listed' } })
    expect(await isIndexed(u.fileId, 'Contact')).toBe(true)
    // the review of files that were stored before counts the recognised pages too
    await w.t.admin`update knowledge_versions set personal_data = null, personal_data_found = '[]' where file_id = ${u.fileId}`
    await createReviewHandler(jobDeps, conversionPlaces(() => 2))(ctx())
    expect((await detail(u.fileId)).file.personalData).toMatchObject({ state: 'listed', found: expect.arrayContaining([{ kind: 'email', count: 1 }]) })
  })

  test('an image: the question names what was read in it', async () => {
    script = () => `Contact: ${EMAIL}`
    const u = await add('card.png', fixture('checkout-screen.png'), 'image/png')
    expect(u.outcome).toEqual(['ready', 'held'])
    const examples = await w.call(P.editor, 'GET', `${file(u.fileId)}/personal-data/examples`)
    expect(examples.body.examples).toEqual([{ kind: 'email', values: [expect.stringMatching(/^a•+@/)] }])
    expect((await decide(u.fileId, { decision: 'store', hide: [], leaveOut: [], reason: 'A business card.' })).status).toBe(202)
    expect(await convert(u.fileId)).toBe('ready')
    expect(await isIndexed(u.fileId, 'Contact')).toBe(true)
    expect(asked).toEqual([1])
    expect(conversions).toBe(0)
  })
})
