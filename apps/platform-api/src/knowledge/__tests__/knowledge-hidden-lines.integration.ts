/**
 * Lines of knowledge files that look like a secret (DRD-9) against PostgreSQL: two organisations, a project, the objects
 * service on the in-memory store, and the converter as its own process. The texts of scanned pages are scripted.
 *
 * - A file of 200 lines with one key is `ready`: the line is hidden in the chunks, a search and the MCP tools, its note names
 *   the line and what it looks like, the audit entry the rule and the line. A private key is hidden from its first line to
 *   its last. A Word file, a PDF with pages, a source's file.
 * - Too many: 21 places, or more than 5 % of the lines, refuse the file with the words and the rows of before.
 * - The organisation's setting: one refuses the file; who may change it; a refused file is read again with Retry.
 * - Scanned pages: a line is hidden before the page is stored; the setting, the part counted after the last page, a
 *   correction, a conversion again. An image stays refused, and an agent is not shown it.
 * - A new version without the secret has no note; a file read again keeps its line hidden, and a line only the improved
 *   converter reads is hidden too; the descriptions of a file's pictures bring no secret back.
 * - At the end: the made-up keys are in no table of the database, no log line and no answer; only in the object store.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { KnowledgeFileDetail } from '@nexgile/platform-client'
import { HIDDEN_SECRET_LINE } from '@nexgile/shared/artifacts/secret-patterns'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { unbreakTags } from '../chunker.ts'
import { processExtractor, type ExtractResult, type KnowledgeExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { createPageTextsHandler } from '../page-corrections.ts'
import { createPicturesHandler } from '../pictures/apply.ts'
import { INGEST_JOB, PAGE_TEXTS_JOB, PICTURES_JOB, RECOGNISE_JOB, RECONVERT_JOB } from '../queue.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from '../reading-report.ts'
import { createRecogniseHandler } from '../recognise-job.ts'
import type { PageResult } from '../recognise/pages.ts'
import { createReconvertHandler } from '../reconvert.ts'
import { knowledgeFileText } from '../text.ts'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'
import { heading, p as paragraph, wordFile } from '@nexgile/file-readers/testing/word-file'

setDefaultTimeout(120_000)

const PDF = 'application/pdf'
const MD = 'text/markdown'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', name)))
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

// Key shapes, joined at run time so that no scanner sees one in the source. Each has a middle of its own to search for.
const AWS = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')
const AWS_LATE = ['AKIA', 'N5LATE8K', 'WQ2ERTYU'].join('')
const DB_URL = ['postgres://', 'admin:', 'Hunter2Secret', '@db.internal:5432/app'].join('')
const KEY_LINE = (i: number) => `MIIEow${String(i).padStart(2, '0')}IBAAKCAQEA7Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0Lz9Xc8Vb7Nm6Qw5E`
const PRIVATE_KEY = [['-----BEGIN ', 'RSA PRIVATE KEY-----'].join(''), ...Array.from({ length: 25 }, (_, i) => KEY_LINE(i)), ['-----END ', 'RSA PRIVATE KEY-----'].join('')]
/** What must be nowhere but in the object store. */
const NOWHERE = [AWS, AWS_LATE, 'Hunter2Secret', 'IBAAKCAQEA7Zx9Qw8']
const RULE = 'secret.aws-access-key'
const LABEL = 'an AWS access key'

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let project = ''
let n = 0
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const captured = createCapturingLogger()
/** Every answer of the API and of the MCP tools. */
const answers: string[] = []

const real = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
/** The text of each scanned page. */
let script: (page: number) => string = () => 'Nothing here'
/** What a converter reads, when it is not the real one. */
let improved: ((read: ExtractResult) => ExtractResult) | null = null
const extractor: KnowledgeExtractor = {
  ...real,
  async extract(...args) {
    const read = await real.extract(...args)
    return improved ? improved(read) : read
  },
  async *recognise(_bytes, _type, pages) {
    for (const page of pages) yield { page, text: script(page), confidence: 95 } as PageResult
  },
}
const jobDeps = () => ({
  objects: w.deps.objects,
  extractor,
  config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2, extractMaxChars: 2_000_000 },
  enabled: () => true,
  scans: { enabled: () => true, maxPages: 300 },
  auditSink: w.deps.auditSink,
  metrics: undefined,
})
const ingest = createIngestHandler(jobDeps)
const recognise = createRecogniseHandler(jobDeps, { runMs: 600_000 })
const ctx = () => ({ orgId: A, db: w.t.db, log: captured.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date() })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'hidden')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Shop', key: 'HID', description: 'DRD-9', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}, 120_000)
afterAll(async () => {
  const found = await everywhere(NOWHERE)
  const texts = [...captured.lines, ...(w?.lines ?? []), ...answers].join('\n')
  await w?.close()
  expect(found).toEqual([])
  for (const value of NOWHERE) expect(texts).not.toContain(value)
}, 120_000)
beforeEach(() => {
  w.clock.now += 3_601_000
  script = () => 'Nothing here'
  improved = null
})
afterEach(async () => {
  await w.t.admin`update organizations set settings = settings #- '{specs,refuseSecretFiles}' where id = ${A}`
})

// ── helpers ─────────────────────────────────────────────────────────────────

/** `table.column` of every place in the database that holds one of the values, in any column that can hold a text. */
async function everywhere(values: readonly string[]): Promise<string[]> {
  const columns = (await w.t.admin`
    select c.table_schema as s, c.table_name as t, c.column_name as c, c.data_type as d from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where t.table_type = 'BASE TABLE' and c.table_schema not in ('pg_catalog', 'information_schema')
      and c.data_type in ('text', 'character varying', 'character', 'json', 'jsonb', 'ARRAY', 'tsvector', 'bytea', 'USER-DEFINED')`) as Array<{ s: string; t: string; c: string; d: string }>
  expect(columns.length).toBeGreaterThan(300)
  const quote = (name: string) => `"${name.replaceAll('"', '""')}"`
  const found: string[] = []
  for (const { s, t, c: column, d } of columns) {
    const text = d === 'bytea' ? `encode(${quote(column)}, 'escape')` : `${quote(column)}::text`
    const rows = await w.t.admin.unsafe(`select 1 from ${quote(s)}.${quote(t)} where ${values.map((_, i) => `position(lower($${i + 1}) in lower(${text})) > 0`).join(' or ')} limit 1`, [...values])
    if (rows.length > 0) found.push(`${t}.${column}`)
  }
  return found
}

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const files = () => `${org()}/spec-projects/${project}/knowledge`
const file = (fileId: string) => `${org()}/knowledge/${fileId}`
const setting = (orgId = A) => `${org(orgId)}/settings/refuse-secret-files`
const text = (s: string) => new TextEncoder().encode(s)
const prose = (count: number, word = 'service') => Array.from({ length: count }, (_, i) => `Step ${i + 1}: restart the ${word} and look at its log.`)

async function call(...args: Parameters<OrgsWorld['call']>): Promise<Awaited<ReturnType<OrgsWorld['call']>>> {
  const res = await w.call(...args)
  answers.push(JSON.stringify(res.body))
  return res
}

interface Upload {
  fileId: string
  objectId: string
  version: number
}

async function upload(name: string, bytes: Uint8Array, contentType: string): Promise<Upload> {
  const res = await call(P.editor, 'POST', files(), { files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: sha(bytes) }] })
  expect(res.status).toBe(201)
  const u = res.body.uploads[0] as Upload & { url: string; headers: Record<string, string> }
  expect((await w.fetch(u.url, { method: 'PUT', headers: { ...u.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
  expect((await call(P.editor, 'POST', `${org()}/objects/${u.objectId}/complete`)).status).toBe(200)
  await w.deps.objects.verify(A, u.objectId)
  return u
}

/** Runs the next queued job of the kind for the file; what it answered, or null without one. */
async function next(kind: string, fileId: string, handler: (payload: never, c: ReturnType<typeof ctx>) => Promise<unknown>): Promise<unknown> {
  const [job] = (await w.t.admin`select id, payload from jobs where kind = ${kind} and status = 'queued' and payload->>'fileId' = ${fileId} order by created_at, id limit 1`) as Array<{ id: string; payload: never }>
  if (!job) return null
  await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  return handler(job.payload, ctx())
}
const readPages = (fileId: string) => next(RECOGNISE_JOB, fileId, recognise)

/** Uploads the file, converts it and reads its scans; what each job answered. */
async function add(name: string, content: string | Uint8Array, contentType = MD): Promise<Upload & { outcome: unknown }> {
  const u = await upload(name, typeof content === 'string' ? text(content) : content, contentType)
  return { ...u, outcome: await next(INGEST_JOB, u.fileId, ingest) }
}

const detail = async (fileId: string) => {
  const { body } = await call(P.viewer, 'GET', file(fileId))
  expect(KnowledgeFileDetail.safeParse(body).success).toBe(true)
  return body.file as Record<string, any>
}
const notes = async (fileId: string) => (await detail(fileId)).readingReport as Array<{ code: string; count: number; places: string[] }>
const hiddenNote = (...places: string[]) => ({ code: 'hidden_lines', count: places.length, places })
const chunksOf = async (fileId: string) => ((await w.t.admin`select text from knowledge_chunks where file_id = ${fileId} order by ordinal`) as Array<{ text: string }>).map((r) => unbreakTags(r.text)).join('\n')
/** The file's text, each line once (its chunks overlap). */
const textOf = async (fileId: string) => (await w.t.db.withOrg(A, (tx) => knowledgeFileText(tx, fileId)))?.markdown ?? ''
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1
const audits = async (fileId: string, action = 'lines_hidden') => ((await w.t.admin`select actor_id as actor, details from audit_events where action = ${`specs.knowledge.${action}`} and target_id = ${fileId} order by id`) as Array<{ actor: string; details: unknown }>).map((r) => [r.actor, r.details])
const refuseAll = async (enabled = true) => expect((await call(P.admin, 'PUT', setting(), { enabled })).body).toEqual({ enabled })

async function mcp(who: Person): Promise<(name: string, args: Record<string, unknown>) => Promise<{ isError?: boolean; structuredContent?: Record<string, any>; content: Array<{ type: string; text?: string }> }>> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const client = new Client({ name: 'drd-9-test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
  return async (name, args) => {
    const answer = await client.callTool({ name, arguments: args })
    answers.push(JSON.stringify(answer))
    return answer as never
  }
}

// ── one line, and one key ───────────────────────────────────────────────────

describe('a file with a line that looks like a secret', () => {
  test('of 200 lines: ready, the line hidden and the rest there, with a note and an audit entry', async () => {
    const lines = ['# Runbook of the cerulean service', '', ...prose(118, 'cerulean'), `aws_access_key_id = ${AWS}`, ...prose(79, 'umber')]
    expect(lines).toHaveLength(200)
    const u = await add('runbook.md', lines.join('\n'))
    expect(u.outcome).toBe('ready')
    const stored = await chunksOf(u.fileId)
    expect(count(stored, HIDDEN_SECRET_LINE)).toBe(1)
    expect(stored).toContain(`Step 118: restart the cerulean and look at its log.\n${HIDDEN_SECRET_LINE}\nStep 1: restart the umber`)
    expect(stored).toContain('Step 79: restart the umber')
    expect(await notes(u.fileId)).toEqual([hiddenNote(`line 121: ${LABEL}`)])
    expect(await audits(u.fileId)).toEqual([[INGEST_JOB, { version: 1, hidden: [{ rules: [RULE], line: 121 }] }]])
    expect(await audits(u.fileId, 'file_refused')).toEqual([])

    // what a search and the agent's tools answer
    const hits = (await call(P.viewer, 'GET', `${files()}/search?q=${encodeURIComponent('umber line hidden secret')}`)).body.hits as Array<{ fileId: string; snippet: string; readingReport: unknown }>
    expect(hits.find((h) => h.fileId === u.fileId)).toBeDefined()
    for (const q of [AWS, AWS.toLowerCase()]) expect((await call(P.viewer, 'GET', `${files()}/search?q=${q}`)).body.hits).toEqual([])
    const tool = await mcp(P.viewer)
    const read = await tool('read_knowledge_file', { fileId: u.fileId })
    expect(read.isError ?? false).toBe(false)
    expect(read.content[0]!.text).toStartWith('[trust: working]\n\n_Found while this file was read: Lines of this file that look like a password or a key are hidden')
    expect(read.content[0]!.text).toContain(HIDDEN_SECRET_LINE)
    const found = await tool('search_knowledge', { project: 'HID', query: 'umber' })
    expect(JSON.stringify(found.structuredContent)).toContain(u.fileId)
  })

  test('a private key of 27 lines is hidden from its first line to its last, and is one place', async () => {
    const before = prose(300)
    const u = await add('server.md', [...before, ...PRIVATE_KEY, ...prose(300)].join('\n'))
    expect(u.outcome).toBe('ready')
    const stored = await textOf(u.fileId)
    expect(count(stored, HIDDEN_SECRET_LINE)).toBe(27)
    expect(stored).not.toMatch(/PRIVATE KEY|MIIEow/)
    expect(await notes(u.fileId)).toEqual([hiddenNote('lines 301 to 327: a private key block')])
    expect(await audits(u.fileId)).toEqual([[INGEST_JOB, { version: 1, hidden: [{ rules: ['secret.private-key'], line: 301, to: 327 }] }]])
  })

  test('a new version without the secret has no note, and its line is there again', async () => {
    const name = 'versions.md'
    const u = await add(name, [...prose(40), `The key is ${AWS}`].join('\n'))
    expect(await notes(u.fileId)).toHaveLength(1)
    const v2 = await add(name, [...prose(40), 'The key is in the password manager.'].join('\n'))
    expect([v2.fileId, v2.version, v2.outcome]).toEqual([u.fileId, 2, 'ready'])
    expect(await notes(u.fileId)).toEqual([])
    expect(await chunksOf(u.fileId)).toContain('in the password manager')
    expect(await audits(u.fileId)).toHaveLength(1)
  })

  test('in a Word file and on a page of a PDF; the PDF names its page', async () => {
    const word = await add('guide.docx', wordFile({ body: heading('Access') + prose(30).map((line) => paragraph(line)).join('') + paragraph(`Connect with ${DB_URL}`) }), DOCX)
    expect(word.outcome).toBe('ready')
    expect(await chunksOf(word.fileId)).toContain(HIDDEN_SECRET_LINE)
    expect((await notes(word.fileId)).map((note) => [note.code, note.count])).toEqual([['hidden_lines', 1]])
    const pdf = await add('guide.pdf', pdfFile([{ lines: prose(25) }, { lines: [...prose(10), `Key ${AWS}`, ...prose(9)] }]), PDF)
    expect(pdf.outcome).toBe('ready')
    const [note] = await notes(pdf.fileId)
    expect(note!.places).toHaveLength(1)
    expect(note!.places[0]).toMatch(new RegExp(`^page 2, line \\d+: ${LABEL}$`))
    expect(await chunksOf(pdf.fileId)).toContain(HIDDEN_SECRET_LINE)
  })
})

// ── too many ────────────────────────────────────────────────────────────────

describe('a list of secrets', () => {
  test('21 places refuse the file, with the rule and the line of the first; 20 are hidden', async () => {
    const filler = prose(900)
    const list = (places: number) => [...filler, ...Array.from({ length: places }, (_, i) => `value ${i}: ${AWS}`)].join('\n')
    const u = await add('list-21.md', list(21))
    expect(u.outcome).toBe('refused')
    expect(await detail(u.fileId)).toMatchObject({ status: 'refused', refused: { rule: RULE, line: 901 }, readingReport: [] })
    expect(await chunksOf(u.fileId)).toBe('')
    expect(await audits(u.fileId, 'file_refused')).toEqual([[INGEST_JOB, { version: 1, rule: RULE, line: 901 }]])
    expect(await audits(u.fileId)).toEqual([])
    const ok = await add('list-20.md', list(20))
    expect(ok.outcome).toBe('ready')
    expect((await notes(ok.fileId))[0]).toMatchObject({ count: 20 })
  })

  test('so does one line of 19, while one of 20 is hidden', async () => {
    expect((await add('short-19.md', [...prose(18), `value: ${AWS}`].join('\n'))).outcome).toBe('refused')
    expect((await add('short-20.md', [...prose(19), `value: ${AWS}`].join('\n'))).outcome).toBe('ready')
  })
})

// ── the organisation's setting ──────────────────────────────────────────────

describe('Refuse files with secrets', () => {
  test('is off, every member reads it, owners and admins change it, and a change is recorded once', async () => {
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) expect((await call(who, 'GET', setting())).body).toEqual({ enabled: false })
    for (const who of [P.editor, P.viewer]) expect((await call(who, 'PUT', setting(), { enabled: true })).status).toBe(403)
    for (const method of ['GET', 'PUT'] as const) expect((await call(P.outsider, method, setting(), method === 'PUT' ? { enabled: true } : undefined)).status).toBe(404)
    expect((await call(P.owner, 'PUT', setting(), { enabled: 'yes' })).status).toBe(400)
    await w.t.admin`update organizations set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || '{"webSearch": false}') where id = ${A}`
    for (const [who, enabled] of [[P.owner, true], [P.admin, true], [P.admin, false]] as const) expect((await call(who, 'PUT', setting(), { enabled })).body).toEqual({ enabled })
    const rows = (await w.t.admin`select actor_id as actor, details from audit_events where org_id = ${A} and action = 'org.refuse_secret_files_changed' order by id`) as Array<{ actor: string; details: unknown }>
    expect(rows.map((r) => [r.actor, r.details])).toEqual([[P.owner.userId, { enabled: true }], [P.admin.userId, { enabled: false }]])
    // the other settings of the organisation stay
    expect((await w.t.admin`select settings->'specs' as s from organizations where id = ${A}`)[0].s).toMatchObject({ webSearch: false, refuseSecretFiles: false })
    expect((await call(P.outsider, 'GET', setting(c.orgB.id))).body).toEqual({ enabled: false })
  })

  test('on: one line refuses the file; off again, Retry reads it without the line', async () => {
    await refuseAll()
    const lines = [...prose(150), `aws_access_key_id = ${AWS}`]
    const u = await add('strict.md', lines.join('\n'))
    expect(u.outcome).toBe('refused')
    expect(await detail(u.fileId)).toMatchObject({ status: 'refused', refused: { rule: RULE, line: 151 } })
    expect(await chunksOf(u.fileId)).toBe('')
    // still on: the same answer
    expect((await call(P.viewer, 'POST', `${file(u.fileId)}/retry`)).status).toBe(403)
    expect((await call(P.editor, 'POST', `${file(u.fileId)}/retry`)).body.file).toMatchObject({ status: 'processing', refused: null })
    expect(await next(INGEST_JOB, u.fileId, ingest)).toBe('refused')
    await refuseAll(false)
    w.clock.now += 1000
    expect((await call(P.editor, 'POST', `${file(u.fileId)}/retry`)).status).toBe(202)
    expect(await next(INGEST_JOB, u.fileId, ingest)).toBe('ready')
    expect(await notes(u.fileId)).toEqual([hiddenNote(`line 151: ${LABEL}`)])
    // a file without a secret is read either way
    await refuseAll()
    expect((await add('clean.md', prose(30).join('\n'))).outcome).toBe('ready')
  })

  test('a file refused for its personal data is not read again', async () => {
    const u = await add('people.md', prose(30).join('\n'))
    await w.t.admin`update knowledge_files set status = 'refused', refused_reason = 'personal_data:0' where id = ${u.fileId}`
    const res = await call(P.editor, 'POST', `${file(u.fileId)}/retry`)
    expect([res.status, res.body.error?.details?.reason]).toEqual([409, 'not_failed'])
  })
})

// ── scanned pages ───────────────────────────────────────────────────────────

describe('scanned pages', () => {
  const scans = (pages: number) => pdfFile(Array.from({ length: pages }, () => ({ drawn: true })))
  const pageTexts = async (fileId: string) => (await w.t.admin`select page, read_text as "readText", hidden_lines as hidden from knowledge_pages where file_id = ${fileId} order by page`) as Array<{ page: number; readText: string; hidden: unknown }>
  const withKey = (page: number) => (page === 2 ? [...prose(24), `aws_access_key_id = ${AWS}`].join('\n') : prose(20).join('\n'))

  test('a line on one is hidden before the page is stored, and the note names the page', async () => {
    script = withKey
    const u = await add('scan.pdf', scans(3), PDF)
    expect(await readPages(u.fileId)).toBe('read')
    expect((await detail(u.fileId)).status).toBe('ready')
    expect((await pageTexts(u.fileId)).map((p) => [count(p.readText, HIDDEN_SECRET_LINE), p.hidden])).toEqual([[0, null], [1, [{ rules: [RULE], line: 25 }]], [0, null]])
    expect(await notes(u.fileId)).toEqual([hiddenNote(`page 2, line 25: ${LABEL}`), { code: 'recognised_pages', count: 3, places: ['page 1', 'page 2', 'page 3'] }])
    expect(await audits(u.fileId)).toEqual([[RECOGNISE_JOB, { version: 1, hidden: [{ rules: [RULE], line: 25, page: 2 }] }]])
    expect(count(await chunksOf(u.fileId), HIDDEN_SECRET_LINE)).toBe(1)

    // a person takes the line out of the page: the note goes
    const path = `${file(u.fileId)}/pages/2`
    const { page } = (await call(P.editor, 'GET', path)).body as { page: { revision: number } }
    expect((await call(P.editor, 'PUT', path, { version: 1, revision: page?.revision ?? 0, text: prose(24).join('\n') })).status).toBe(200)
    await next(PAGE_TEXTS_JOB, u.fileId, createPageTextsHandler(jobDeps) as never)
    expect((await notes(u.fileId)).map((note) => note.code)).not.toContain('hidden_lines')
    expect(await chunksOf(u.fileId)).not.toContain(HIDDEN_SECRET_LINE)
  })

  test('the setting on: a line on one refuses the file at that page', async () => {
    await refuseAll()
    script = withKey
    const u = await add('scan-strict.pdf', scans(3), PDF)
    expect(await readPages(u.fileId)).toBe('refused')
    expect(await detail(u.fileId)).toMatchObject({ status: 'refused', refused: { rule: RULE, line: 25, page: 2 } })
    expect(await pageTexts(u.fileId)).toEqual([])
    expect(await audits(u.fileId)).toEqual([])
  })

  test('the part of hidden lines is counted when the last page was read, with the pages of text', async () => {
    // page 1 alone would be too much of one line; with the others it is not
    script = (page) => (page === 1 ? `Key ${AWS}` : prose(20).join('\n'))
    const fits = await add('scan-late.pdf', scans(3), PDF)
    expect(await readPages(fits.fileId)).toBe('read')
    expect((await detail(fits.fileId)).status).toBe('ready')
    script = (page) => (page === 3 ? `Key ${AWS}` : 'One line')
    const many = await add('scan-many.pdf', scans(3), PDF)
    expect(await readPages(many.fileId)).toBe('refused')
    expect(await detail(many.fileId)).toMatchObject({ status: 'refused', refused: { rule: RULE, line: 1, page: 3 } })
    expect(await chunksOf(many.fileId)).toBe('')
  })

  test('a page of text and a scan of one file: both are in the note', async () => {
    script = () => [...prose(20), `Key ${AWS}`].join('\n')
    const u = await add('mixed.pdf', pdfFile([{ lines: [...prose(20), `Key ${AWS}`, ...prose(4)] }, { drawn: true }]), PDF)
    // one line of 25 is under the limit only with the scan's own; nothing is decided before it was read
    expect(u.outcome).toBe('ready')
    expect((await notes(u.fileId)).find((note) => note.code === 'hidden_lines')!.places).toHaveLength(1)
    expect(await readPages(u.fileId)).toBe('read')
    expect((await notes(u.fileId))[0]!.places).toEqual([expect.stringMatching(/^page 1, line \d+: /), `page 2, line 21: ${LABEL}`])
  })

  test('an image with a key in it stays refused, and no agent is shown it', async () => {
    script = () => [...prose(40), `Key ${AWS}`].join('\n')
    const u = await add('screen.png', fixture('checkout-screen.png'), 'image/png')
    const view = async () => (await (await mcp(P.viewer))('view_knowledge_image', { fileId: u.fileId })).structuredContent
    expect(await view()).toMatchObject({ shown: true })
    expect(await readPages(u.fileId)).toBe('refused')
    expect((await detail(u.fileId)).refused).toEqual({ rule: RULE, line: 41 })
    await w.t.admin`update knowledge_files set description = 'What refused it' where id = ${u.fileId}`
    expect(await view()).toMatchObject({ shown: false, notShown: 'refused', description: null })
  })
})

// ── read again ──────────────────────────────────────────────────────────────

describe('a file read again', () => {
  const again = async (fileId: string) => {
    await w.t.admin`update knowledge_versions set converter_version = ${KNOWLEDGE_CONVERTER_VERSION}`
    await w.t.admin`update knowledge_versions set converter_version = null where file_id = ${fileId}`
    const handler = createReconvertHandler(() => ({ ...jobDeps(), metrics: undefined }) as never, conversionPlaces(() => 1))
    return handler({}, ctx())
  }

  test('keeps its line hidden without another audit entry, also while the setting is on', async () => {
    const u = await add('again.md', [...prose(60), `Key ${AWS}`].join('\n'))
    await refuseAll()
    expect(await again(u.fileId)).toMatchObject({ converted: 1, kept: 0 })
    expect(await notes(u.fileId)).toEqual([hiddenNote(`line 61: ${LABEL}`)])
    expect(await chunksOf(u.fileId)).toContain(HIDDEN_SECRET_LINE)
    expect((await audits(u.fileId)).map(([actor]) => actor)).toEqual([INGEST_JOB])
  })

  test('a line that only the improved converter reads is hidden; the setting, and a list, leave the old text', async () => {
    const names = ['later.md', 'later-strict.md', 'later-list.md']
    const [late, strict, list] = await Promise.all(names.map((name) => upload(name, text(prose(60).join('\n')), MD)))
    for (const u of [late, strict, list]) expect(await next(INGEST_JOB, u!.fileId, ingest)).toBe('ready')
    improved = (read) => ({ ...read, markdown: `${read.markdown}\nFrom a table: ${AWS_LATE}` })
    expect(await again(late!.fileId)).toMatchObject({ converted: 1 })
    expect((await notes(late!.fileId))[0]).toEqual(hiddenNote(`line 61: ${LABEL}`))
    expect((await audits(late!.fileId)).map(([actor]) => actor)).toEqual([RECONVERT_JOB])
    await refuseAll()
    expect(await again(strict!.fileId)).toMatchObject({ converted: 0, kept: 1 })
    await refuseAll(false)
    improved = (read) => ({ ...read, markdown: `${read.markdown}${`\nFrom a table: ${AWS_LATE}`.repeat(21)}` })
    expect(await again(list!.fileId)).toMatchObject({ converted: 0, kept: 1 })
    for (const u of [strict, list]) {
      expect((await notes(u!.fileId)).map((note) => note.code)).toEqual(['reconvert_failed'])
      expect(await chunksOf(u!.fileId)).not.toContain(HIDDEN_SECRET_LINE)
      expect(await audits(u!.fileId)).toEqual([])
    }
  })

  test('for the description of a picture: the line stays hidden', async () => {
    const key = 'a1'.repeat(16)
    improved = (read) => {
      const at = read.markdown.indexOf('Step 3:')
      return { ...read, markdown: `${read.markdown.slice(0, at)}[Picture 1: not read]\n${read.markdown.slice(at)}`, pictures: [{ number: 1, at, key, place: 'line 3', viewable: false }] as unknown as ExtractResult['pictures'] }
    }
    const u = await add('pictured.md', [`Key ${AWS}`, ...prose(60)].join('\n'))
    expect(u.outcome).toBe('ready')
    expect((await call(P.editor, 'PUT', `${file(u.fileId)}/pictures/${key}`, { text: 'A map of the cellar' })).status).toBe(200)
    expect(await next(PICTURES_JOB, u.fileId, createPicturesHandler(jobDeps, conversionPlaces(() => 1)) as never)).toBe('stored')
    const stored = await chunksOf(u.fileId)
    expect(stored).toStartWith(HIDDEN_SECRET_LINE)
    expect(stored).toContain('A map of the cellar')
    expect((await notes(u.fileId)).map((note) => note.code)).toContain('hidden_lines')
  })
})
