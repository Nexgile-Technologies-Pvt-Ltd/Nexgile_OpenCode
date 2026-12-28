/**
 * The knowledge routes against PostgreSQL (SAG-02 M2): two organisations of SPC-01's world, a private project of A
 * with an Editor and a Viewer, PLT-17's objects service on the in-memory store (its signed URLs answered by the
 * development objects route), and the ingest job run in the test.
 *
 * - Upload through the route, the browser's PUT to the signed URL, `objects.complete`, `storage.verify`: the DOCX
 *   ends `ready`, and the REST search finds a phrase of its second section first, with its heading path. One
 *   `specs.knowledge.file_added` activity event, audit rows without a name.
 * - Notes, versions (download of version 1 after version 2, as an attachment), rename, move, delete with the purge
 *   (the objects are gone from the store), retry of a failed file. A new note is a document of the editor (KB-3:
 *   knowledge-documents.integration.ts tests that part), indexed by its own job.
 * - The permission matrix: a Viewer reads, searches and downloads but gets 403 on upload, rename, delete and retry;
 *   an Editor of the project cannot add organisation files; an organisation member without a role on the project gets
 *   404 on it; a search from project A never returns project B's files.
 * - Input limits (400 `validation_failed`), PLT-17's 415 and 413, the file and byte limits (`limit_reached`),
 *   `Idempotency-Key` replay with one version, two concurrent uploads of one new name as versions 1 and 2.
 * - The kill switch off: upload, note and retry answer 403 `feature_disabled`; list, search, download and delete work.
 * - KB-1.3's previews: a PDF, an image, Markdown and HTML come back as they were uploaded, always as
 *   `application/octet-stream`, `attachment`, `no-store` and `nosniff`, for a Viewer too and for an older version; other
 *   types answer 415, a version over 20 MB 413, one whose bytes never came 409 or 404, a person without the project and
 *   another organisation 404, and `specs.knowledge_previews` off 403 (the download still works). Not audited.
 * - KB-1: PNG, JPEG, GIF and WebP images: their name and description as their searchable text, 413 above 20 MB, a
 *   description only on an image, bytes that are not the declared type, describing and renaming (indexed again), a
 *   secret in a description, and a new version keeping the description.
 * - DRD-1: the list, the detail and a search hit say what could not be read in a file (a scan), to a Viewer too.
 * - `/metrics`: the knowledge metrics carry no UUID-shaped label value.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KnowledgeFileDetail, KnowledgeSearchResult, KnowledgeUploadResult } from '@nexgile/platform-client'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { sweepStorage } from '../../modules/storage/lifecycle.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { processExtractor } from '../extractor.ts'
import { unbreakTags } from '../../text-search/breaks.ts'
import { createDocumentIndexHandler } from '../documents.ts'
import { createIngestHandler } from '../ingest.ts'
import { createPurgeHandler } from '../purge.ts'
import { DOCUMENT_INDEX_JOB, INGEST_JOB, PURGE_JOB } from '../queue.ts'

setDefaultTimeout(60_000)

const FIXTURES = join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures')
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)))
const text = (s: string) => new TextEncoder().encode(s)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let projectA = ''
let projectB = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'member' | 'outsider', Person>
const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const projectFiles = (projectId = projectA) => `${org()}/spec-projects/${projectId}/knowledge`
const orgFiles = () => `${org()}/knowledge`
const file = (fileId: string) => `${org()}/knowledge/${fileId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'know')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`know-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  ;[projectA, projectB] = await w.t.db.withOrg(
    A,
    async (tx) => {
      const a = await createProject(tx, sctx, owner, { name: 'Knowledge A', key: 'KNA', description: 'SAG-02', visibility: 'private' })
      await putMember(tx, sctx, owner, a.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, a.id, P.viewer.userId, 'viewer')
      const b = await createProject(tx, sctx, owner, { name: 'Knowledge B', key: 'KNB', description: 'SAG-02', visibility: 'private' })
      return [a.id, b.id]
    },
    { userId: P.owner.userId },
  )
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// Uploads are 60 an hour for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

interface Upload {
  fileId: string
  objectId: string
  version: number
  url: string
  headers: Record<string, string>
}

const describeFile = (name: string, bytes: Uint8Array, contentType: string) => ({ name, contentType, sizeBytes: bytes.byteLength, sha256: sha(bytes) })

/** The browser's part: the PUT to the signed URL and `objects.complete`; then PLT-17's `storage.verify`. */
async function send(who: Person, upload: Upload, bytes: Uint8Array): Promise<void> {
  const put = await w.fetch(upload.url, { method: 'PUT', headers: { ...upload.headers, 'content-length': String(bytes.byteLength) }, body: bytes })
  expect(put.status).toBe(200)
  const done = await w.call(who, 'POST', `${org()}/objects/${upload.objectId}/complete`)
  expect(done.status).toBe(200)
  await w.deps.objects.verify(A, upload.objectId)
}

/** Upload one file through the route and send its bytes; the answer's file and upload. */
async function uploaded(who: Person, path: string, name: string, bytes: Uint8Array, contentType: string): Promise<Upload> {
  const res = await w.call(who, 'POST', path, { files: [describeFile(name, bytes, contentType)] })
  expect(res.status).toBe(201)
  expect(KnowledgeUploadResult.safeParse(res.body).success).toBe(true)
  const upload = res.body.uploads[0] as Upload
  await send(who, upload, bytes)
  return upload
}

const ingest = createIngestHandler(() => ({
  objects: w.deps.objects,
  extractor,
  config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 },
  enabled: () => true,
  auditSink: w.deps.auditSink,
}))
// KB-3: a new note is a document of the editor, indexed from it
const indexNote = createDocumentIndexHandler(() => ({ enabled: () => true, auditSink: w.deps.auditSink }))
const jobCtx = () => ({ orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })

/** Runs every queued ingest (or KB-3 note indexing) job of the file (as PLT-02's worker would), oldest first. */
async function runIngest(fileId: string): Promise<string[]> {
  const jobs = (await w.t.admin`select id, kind, payload from jobs where kind in (${INGEST_JOB}, ${DOCUMENT_INDEX_JOB}) and status = 'queued' and payload->>'fileId' = ${fileId} order by created_at`) as Array<{ id: string; kind: string; payload: Record<string, unknown> }>
  const out: string[] = []
  for (const j of jobs) {
    out.push(j.kind === DOCUMENT_INDEX_JOB ? await indexNote(j.payload, jobCtx()) : await ingest(j.payload, jobCtx()))
    await w.t.admin`update jobs set status = 'done' where id = ${j.id}`
  }
  return out
}

async function status(fileId: string): Promise<string | undefined> {
  return ((await w.t.admin`select status from knowledge_files where id = ${fileId}`) as Array<{ status: string }>)[0]?.status
}

async function auditRows(fileId: string, action: string) {
  return (await w.t.admin`select actor_id as "actorId", outcome, details from audit_events where org_id = ${A} and action = ${action} and target_id = ${fileId} order by id`) as Array<{
    actorId: string | null
    outcome: string
    details: Record<string, unknown>
  }>
}

const search = (who: Person, q: string, projectId = projectA) => w.call(who, 'GET', `${projectFiles(projectId)}/search?q=${encodeURIComponent(q)}`)

describe('upload, ready and search', () => {
  test('an Editor uploads a small Markdown and text batch, both are verified, indexed and searchable', async () => {
    const samples = [
      { name: 'MRB-Business-Brief.md', bytes: text('# Brief\n\nAmber telescope schedule.\n'.padEnd(2253, ' ')), type: 'text/markdown', query: 'amber telescope' },
      { name: 'Mission_Summary_Report.txt', bytes: text('Violet satellite schedule.'.padEnd(92, ' ')), type: 'text/plain', query: 'violet satellite' },
    ]
    const res = await w.call(P.editor, 'POST', projectFiles(), { files: samples.map((s) => describeFile(s.name, s.bytes, s.type)) })
    expect(res.status).toBe(201)
    for (const [i, sample] of samples.entries()) {
      const upload = res.body.uploads[i] as Upload
      expect(res.body.files[i].status).toBe('uploading')
      await send(P.editor, upload, sample.bytes)
      expect(await status(upload.fileId)).toBe('processing')
      expect(await runIngest(upload.fileId)).toEqual(['ready'])
      expect((await search(P.editor, sample.query)).body.hits[0]).toMatchObject({ fileId: upload.fileId, name: sample.name })
    }
  })

  test('a missing PUT fails verification, and an expired or swept upload stops polling even after refresh', async () => {
    const name = 'interrupted.md'
    const bytes = text('# Interrupted')
    const start = async () => (await w.call(P.editor, 'POST', projectFiles(), { files: [describeFile(name, bytes, 'text/markdown')] })).body.uploads[0] as Upload
    const first = await start()
    const detail = async () => (await w.call(P.editor, 'GET', file(first.fileId))).body.file
    const failed = { status: 'failed', failedReason: 'upload_rejected' }
    expect((await w.call(P.editor, 'POST', `${org()}/objects/${first.objectId}/complete`)).status).toBe(200)
    await w.deps.objects.verify(A, first.objectId)
    expect(await detail()).toMatchObject(failed)
    const next = await start()
    expect(await detail()).toMatchObject({ status: 'uploading', failedReason: null })
    await w.t.admin`update objects set expires_at = now() - interval '1 minute' where id = ${next.objectId}`
    expect(await detail()).toMatchObject(failed)
    const swept = await sweepStorage({ db: w.t.db, store: w.deps.objectStore, replica: null, classes: w.deps.objects.classes }, { now: new Date() })
    expect(swept.deleted).toBeGreaterThanOrEqual(2)
    expect(await status(next.fileId)).toBe('failed')
    const listed = (await w.call(P.editor, 'GET', `${projectFiles()}?limit=100`)).body.items
    expect(listed.find((f: { id: string }) => f.id === first.fileId)).toMatchObject(failed)
    const retry = await start()
    await send(P.editor, retry, bytes)
    expect(await runIngest(retry.fileId)).toEqual(['ready'])
    expect(await detail()).toMatchObject({ status: 'ready', failedReason: null })
  })

  test('a file says who added its current version and when, also after somebody else filed it', async () => {
    const add = async (who: Person, body: string) => {
      const upload = await uploaded(who, projectFiles(), 'who-added.md', text(body), 'text/markdown')
      expect(await runIngest(upload.fileId)).toEqual(['ready'])
      return upload.fileId
    }
    const read = async () => (await w.call(P.viewer, 'GET', file(id))).body as { file: { added: { by: string; at: string } }; versions: Array<{ version: number; uploadedAt: string }> }
    const id = await add(P.editor, '# First')
    expect((await read()).file.added.by).toBe(P.editor.userId)
    expect(await add(P.admin, '# Second')).toBe(id)
    const { file: second, versions } = await read()
    expect(second).toMatchObject({ currentVersion: 2, createdBy: P.editor.userId, added: { by: P.admin.userId, at: versions.find((v) => v.version === 2)!.uploadedAt } })

    const folder = (await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectA}/knowledge-folders`, { name: 'Filed later' })).body.folder.id as string
    expect((await w.call(P.owner, 'PATCH', file(id), { folderId: folder })).body.file).toMatchObject({ folderId: folder, added: second.added })
    const listed = (await w.call(P.viewer, 'GET', `${projectFiles()}?folderId=${folder}`)).body.items as Array<{ added: unknown }>
    expect(listed.map((f) => f.added)).toEqual([second.added])
  })

  test('a 3 MB DOCX goes uploading → processing → ready; a phrase of its second section comes back first with its heading path', async () => {
    const bytes = fixture('requirements-3mb.docx')
    const upload = await uploaded(P.editor, projectFiles(), 'requirements-3mb.docx', bytes, DOCX)
    expect(await status(upload.fileId)).toBe('processing')
    expect(await runIngest(upload.fileId)).toEqual(['ready'])

    const res = await search(P.viewer, 'magnetic lantern policy')
    expect(res.status).toBe(200)
    expect(KnowledgeSearchResult.safeParse(res.body).success).toBe(true)
    const first = res.body.hits[0]
    expect(first).toMatchObject({ fileId: upload.fileId, name: 'requirements-3mb.docx', version: 1, projectId: projectA })
    expect(first.headingPath.join(' > ')).toContain('Link expiry')
    expect(first.snippet.toLowerCase()).toContain('magnetic lantern policy')

    // One activity event for the project, and the audit row: ids, version, size and type, never the name
    const events = (await w.t.admin`select actor_user_id as actor, data from spec_activity where project_id = ${projectA} and verb = 'specs.knowledge.file_added' and object_id = ${upload.fileId}`) as Array<{ actor: string; data: Record<string, unknown> }>
    expect(events).toEqual([{ actor: P.editor.userId, data: { project_id: projectA, version: 1, kind: 'file', size_bytes: bytes.byteLength, content_type: DOCX } }])
    const added = await auditRows(upload.fileId, 'specs.knowledge.file_added')
    expect(added.map((r) => [r.actorId, r.outcome])).toEqual([[P.editor.userId, 'success']])
    expect(JSON.stringify(added)).not.toContain('requirements')
  })

  test('a note is stored by the server, converted and searchable; an organisation note is found from the project too', async () => {
    const res = await w.call(P.editor, 'POST', `${projectFiles()}/notes`, { name: 'decisions.md', markdown: '# Decisions\n\n## Retention\n\nWe keep invoices for the turquoise ledger period.' })
    expect(res.status).toBe(201)
    expect(res.body.file).toMatchObject({ kind: 'note', status: 'processing', contentType: 'text/markdown', currentVersion: 1, projectId: projectA })
    expect(await runIngest(res.body.file.id)).toEqual(['ready'])
    const orgNote = await w.call(P.admin, 'POST', `${orgFiles()}/notes`, { name: 'glossary.md', markdown: '# Glossary\n\nA turquoise ledger is the yearly archive.' })
    expect(orgNote.status).toBe(201)
    expect(orgNote.body.file.projectId).toBeNull()
    expect(await runIngest(orgNote.body.file.id)).toEqual(['ready'])

    const hits = (await search(P.viewer, 'turquoise ledger')).body.hits as Array<{ fileId: string; projectId: string | null }>
    expect(hits.map((h) => h.fileId).sort()).toEqual([res.body.file.id, orgNote.body.file.id].sort())
    // A note over 200 KB is refused, and nothing is kept
    const big = await w.call(P.editor, 'POST', `${projectFiles()}/notes`, { name: 'big.md', markdown: 'é'.repeat(110 * 1024) })
    expect([big.status, big.body.error?.code]).toEqual([400, 'validation_failed'])
    expect(await w.t.admin`select 1 from knowledge_files where name = 'big.md'`).toHaveLength(0)
  })

  test('the same name adds version 2: search has only its text; version 1 still downloads, as an attachment', async () => {
    const v1 = await uploaded(P.editor, projectFiles(), 'pricing-notes.md', text('# Pricing\n\nThe amber tier costs 40.'), 'text/markdown')
    await runIngest(v1.fileId)
    const v2 = await uploaded(P.editor, projectFiles(), 'pricing-notes.md', text('# Pricing\n\nThe cobalt tier costs 55.'), 'text/markdown')
    expect([v2.fileId, v2.version]).toEqual([v1.fileId, 2])
    await runIngest(v2.fileId)
    expect((await search(P.viewer, 'amber tier')).body.hits).toEqual([])
    expect((await search(P.viewer, 'cobalt tier')).body.hits.map((h: { version: number }) => h.version)).toEqual([2])

    const detail = await w.call(P.viewer, 'GET', file(v1.fileId))
    expect(detail.status).toBe(200)
    expect(KnowledgeFileDetail.safeParse(detail.body).success).toBe(true)
    expect(detail.body.versions.map((v: { version: number; downloadable: boolean }) => [v.version, v.downloadable])).toEqual([
      [2, true],
      [1, true],
    ])
    const link = await w.call(P.viewer, 'GET', `${file(v1.fileId)}/versions/1/download`)
    expect(link.status).toBe(302)
    const location = link.headers.get('location') as string
    expect(location.startsWith(`${new URL(location).origin}/api/v1/dev/objects/`)).toBe(true)
    const got = await w.fetch(location)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-disposition') ?? '').toContain('attachment')
    expect(await got.text()).toBe('# Pricing\n\nThe amber tier costs 40.')
    const audited = await auditRows(v1.fileId, 'specs.knowledge.file_downloaded')
    expect(audited.map((r) => r.details)).toEqual([{ version: 1, size_bytes: text('# Pricing\n\nThe amber tier costs 40.').byteLength }])
    // A version that does not exist: 404
    expect((await w.call(P.viewer, 'GET', `${file(v1.fileId)}/versions/9/download`)).status).toBe(404)
  })
})

describe('the reading report (DRD-1)', () => {
  type Answered = { id: string; readingReport: unknown }

  test('a Viewer reads what could not be read in a scan in the list and the detail; a hit says it only when there is something to say; a file on its way or failed says nothing', async () => {
    const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)))
    const scan = await uploaded(P.editor, projectFiles(), 'signed-scan.pdf', fixture('scan-2-pages.pdf'), 'application/pdf')
    const thin = await uploaded(P.editor, projectFiles(), 'thin.pdf', fixture('one-line-10-pages.pdf'), 'application/pdf')
    const whole = await uploaded(P.editor, projectFiles(), 'whole.md', text('# Whole\n\nThe periwinkle page says it all.'), 'text/markdown')
    const reportIn = async (id: string) => ((await w.call(P.viewer, 'GET', file(id))).body.file as Answered).readingReport
    expect(await reportIn(scan.fileId)).toEqual([])
    for (const id of [scan.fileId, thin.fileId, whole.fileId]) expect(await runIngest(id)).toEqual(['ready'])
    const noText = [{ code: 'no_text', count: 1, places: [] }]
    const littleText = [{ code: 'little_text', count: 1, places: [] }]
    expect([await reportIn(scan.fileId), await reportIn(thin.fileId), await reportIn(whole.fileId)]).toEqual([noText, littleText, []])
    const listed = (await w.call(P.viewer, 'GET', `${projectFiles()}?limit=100`)).body.items as Answered[]
    expect(listed.find((f) => f.id === scan.fileId)?.readingReport).toEqual(noText)
    expect(listed.find((f) => f.id === whole.fileId)?.readingReport).toEqual([])
    const [line] = (await w.t.admin`select text from knowledge_chunks where file_id = ${thin.fileId} limit 1`) as Array<{ text: string }>
    const word = line!.text.match(/[A-Za-z]{5,}/)![0]
    const hits = (await search(P.viewer, word)).body.hits as Array<{ fileId: string; readingReport?: unknown }>
    expect(hits.find((h) => h.fileId === thin.fileId)?.readingReport).toEqual(littleText)
    expect(((await search(P.viewer, 'periwinkle')).body.hits as object[])[0]).not.toHaveProperty('readingReport')
    // a report left by an earlier reading is not shown for a file that is not ready
    await w.t.admin`update knowledge_files set status = 'failed', failed_reason = 'timeout' where id = ${thin.fileId}`
    expect(await reportIn(thin.fileId)).toEqual([])
  })
})

describe('permissions', () => {
  test('a Viewer reads, searches and downloads; upload, notes, rename, move, delete and retry answer 403', async () => {
    const up = await uploaded(P.editor, projectFiles(), 'viewer-check.md', text('# Check\n\nViewers may read this.'), 'text/markdown')
    await runIngest(up.fileId)
    expect((await w.call(P.viewer, 'GET', projectFiles())).status).toBe(200)
    expect((await w.call(P.viewer, 'GET', file(up.fileId))).status).toBe(200)
    expect((await search(P.viewer, 'viewers')).status).toBe(200)
    expect((await w.call(P.viewer, 'GET', `${file(up.fileId)}/versions/1/download`)).status).toBe(302)
    const refused = [
      await w.call(P.viewer, 'POST', projectFiles(), { files: [describeFile('v.md', text('x'), 'text/markdown')] }),
      await w.call(P.viewer, 'POST', `${projectFiles()}/notes`, { name: 'v.md', markdown: 'x' }),
      await w.call(P.viewer, 'PATCH', file(up.fileId), { name: 'renamed.md' }),
      await w.call(P.viewer, 'DELETE', file(up.fileId)),
      await w.call(P.viewer, 'POST', `${file(up.fileId)}/retry`),
    ]
    expect(refused.map((r) => r.status)).toEqual([403, 403, 403, 403, 403])
    // The refusals on the file are audited (PLT-04's authz.denied, with the action), and nothing changed
    const denied = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'authz.denied' and actor_id = ${P.viewer.userId} and target_id = ${up.fileId}`) as Array<{ details: { action: string } }>
    expect(denied.map((r) => r.details.action)).toEqual(['knowledge.manage', 'knowledge.manage', 'knowledge.manage'])
    expect(await status(up.fileId)).toBe('ready')
  })

  test("an Editor of the project cannot add or move files to the organisation's own; owners and admins can", async () => {
    const body = { files: [describeFile('org-policy.md', text('# Policy'), 'text/markdown')] }
    expect((await w.call(P.editor, 'POST', orgFiles(), body)).status).toBe(403)
    expect((await w.call(P.editor, 'POST', `${orgFiles()}/notes`, { name: 'org-note.md', markdown: 'x' })).status).toBe(403)
    expect((await w.call(P.admin, 'POST', orgFiles(), body)).status).toBe(201)
    const own = await uploaded(P.editor, projectFiles(), 'to-move.md', text('# Move me'), 'text/markdown')
    expect((await w.call(P.editor, 'PATCH', file(own.fileId), { projectId: null })).status).toBe(403)
    // Every member reads the organisation's files
    expect((await w.call(P.member, 'GET', orgFiles())).status).toBe(200)
  })

  test('a member without a role on the private project gets 404 on it; a search from A never returns B files', async () => {
    expect((await w.call(P.member, 'GET', projectFiles())).status).toBe(404)
    expect((await search(P.member, 'anything')).status).toBe(404)
    const inB = await uploaded(P.owner, projectFiles(projectB), 'b-only.md', text('# B\n\nThe vermilion roadmap.'), 'text/markdown')
    await runIngest(inB.fileId)
    const inA = await uploaded(P.editor, projectFiles(), 'a-only.md', text('# A\n\nThe vermilion launch.'), 'text/markdown')
    await runIngest(inA.fileId)
    const hits = (await search(P.editor, 'vermilion')).body.hits as Array<{ fileId: string }>
    expect(hits.map((h) => h.fileId)).toEqual([inA.fileId])
    expect((await w.call(P.editor, 'GET', file(inB.fileId))).status).toBe(404)
    // B's owner, with A's ids: 404
    expect((await w.call(P.outsider, 'GET', file(inA.fileId))).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `/api/v1/orgs/${c.orgB.id}/knowledge/${inA.fileId}`)).status).toBe(404)
  })
})

describe('input limits', () => {
  test('long or bad names, an empty file, 21 files and a 501-character query answer 400; another type 415; too large 413', async () => {
    const one = (o: Partial<ReturnType<typeof describeFile>>) => ({ files: [{ ...describeFile('ok.md', text('x'), 'text/markdown'), ...o }] })
    const answers = [
      await w.call(P.editor, 'POST', projectFiles(), one({ name: 'x'.repeat(256) })),
      await w.call(P.editor, 'POST', projectFiles(), one({ name: 'a/b.md' })),
      await w.call(P.editor, 'POST', projectFiles(), one({ sizeBytes: 0 })),
      await w.call(P.editor, 'POST', projectFiles(), { files: Array.from({ length: 21 }, (_, i) => describeFile(`f${i}.md`, text('x'), 'text/markdown')) }),
      await search(P.editor, 'q'.repeat(501)),
    ]
    expect(answers.map((r) => [r.status, r.body.error?.code])).toEqual(Array.from({ length: 5 }, () => [400, 'validation_failed']))
    const exe = await w.call(P.editor, 'POST', projectFiles(), one({ name: 'setup.exe', contentType: 'application/x-msdownload' }))
    expect([exe.status, exe.body.error?.code]).toEqual([415, 'unsupported_media_type'])
    // a PDF may be larger than other files (DRD-12); the answer names the limit of its own kind
    for (const [name, contentType, max] of [['huge.pdf', 'application/pdf', 200 * 1024 * 1024], ['huge.md', 'text/markdown', 50 * 1024 * 1024]] as const) {
      const huge = await w.call(P.editor, 'POST', projectFiles(), one({ name, contentType, sizeBytes: max + 1 }))
      expect([huge.status, huge.body.error?.code, huge.body.error?.details]).toEqual([413, 'payload_too_large', { maxBytes: max, file: 0 }])
    }
    // which file of several it is, so that the others can be sent without it
    const ok = describeFile('ok.md', text('x'), 'text/markdown')
    const several = async (o: Partial<typeof ok>) => (await w.call(P.editor, 'POST', projectFiles(), { files: [ok, { ...ok, name: 'second.md', ...o }] })).body.error
    expect((await several({ sizeBytes: 50 * 1024 * 1024 + 1 }))?.details).toEqual({ maxBytes: 50 * 1024 * 1024, file: 1 })
    expect((await several({ contentType: 'image/png', sizeBytes: 20 * 1024 * 1024 + 1 }))?.details).toEqual({ maxBytes: 20 * 1024 * 1024, file: 1 })
    expect((await several({ contentType: 'application/x-msdownload' }))?.details).toMatchObject({ file: 1 })
    // also a name that is not free, here one of a note
    expect((await w.call(P.editor, 'POST', `${projectFiles().replace(/\/files$/, '')}/notes`, { name: 'taken-by-a-note', markdown: '# A note' })).status).toBe(201)
    expect(await several({ name: 'taken-by-a-note' })).toMatchObject({ code: 'name_taken', details: { file: 1 } })
    // Nothing was kept of the refused requests
    expect(await w.t.admin`select 1 from knowledge_files where name in ('setup.exe', 'huge.pdf', 'huge.md', 'ok.md')`).toHaveLength(0)
  })

  test('the files and bytes limits answer limit_reached and keep nothing', async () => {
    const small: WorldApp = w.app({ config: { knowledge: { ...w.deps.config.knowledge, projectMaxFiles: 2, orgMaxBytes: 10_000_000 } } })
    const project = await w.t.db.withOrg(
      A,
      (tx) => createProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, { name: 'Small', key: 'KNS', description: 'limits', visibility: 'organisation' }),
      { userId: P.owner.userId },
    )
    const path = `${org()}/spec-projects/${project.id}/knowledge`
    const files = (names: string[], size = 1) => ({ files: names.map((n) => ({ ...describeFile(n, text('x'), 'text/markdown'), sizeBytes: size })) })
    expect((await small.call(P.owner, 'POST', path, files(['one.md', 'two.md']))).status).toBe(201)
    const over = await small.call(P.owner, 'POST', path, files(['three.md']))
    expect([over.status, over.body.error?.code, over.body.error?.details]).toEqual([422, 'limit_reached', { limit: 'knowledge_project_files', max: 2 }])
    // a new version of a name already there adds no file
    expect((await small.call(P.owner, 'POST', path, files(['one.md']))).status).toBe(201)
    // a new version past the organisation's bytes
    const bytes = await small.call(P.owner, 'POST', path, files(['two.md'], 10_000_001))
    expect([bytes.status, bytes.body.error?.details]).toEqual([422, { limit: 'knowledge_org_bytes', max: 10_000_000 }])
    expect(await w.t.admin`select 1 from knowledge_files where name = 'three.md'`).toHaveLength(0)
    expect(await w.t.admin`select 1 from knowledge_versions v join knowledge_files f on f.id = v.file_id where f.project_id = ${project.id} and v.size_bytes > 1`).toHaveLength(0)
  })
})

describe('idempotency and races', () => {
  test('the same Idempotency-Key and body replays the first answer and adds one version', async () => {
    const body = { files: [describeFile('replayed.md', text('# Once'), 'text/markdown')] }
    const headers = { 'idempotency-key': `know-${Date.now()}` }
    const first = await w.call(P.editor, 'POST', projectFiles(), body, headers)
    const again = await w.call(P.editor, 'POST', projectFiles(), body, headers)
    expect([first.status, again.status, again.headers.get('idempotent-replayed')]).toEqual([201, 201, 'true'])
    expect(again.body).toEqual(first.body)
    expect(await w.t.admin`select version from knowledge_versions where file_id = ${first.body.files[0].id}`).toHaveLength(1)
  })

  test('two concurrent uploads of one new name end as versions 1 and 2 of one file', async () => {
    const body = (s: string) => ({ files: [describeFile('race.md', text(s), 'text/markdown')] })
    const [a, b] = await Promise.all([w.call(P.editor, 'POST', projectFiles(), body('# A')), w.call(P.owner, 'POST', projectFiles(), body('# B'))])
    expect([a.status, b.status]).toEqual([201, 201])
    expect(a.body.files[0].id).toBe(b.body.files[0].id)
    expect([a.body.uploads[0].version, b.body.uploads[0].version].sort()).toEqual([1, 2])
  })
})

describe('rename, move, delete and retry', () => {
  test('rename and move are audited without names; a taken name is 409; the chunks follow a move', async () => {
    const up = await uploaded(P.owner, projectFiles(), 'roadmap-draft.md', text('# Roadmap\n\nThe saffron milestone.'), 'text/markdown')
    await runIngest(up.fileId)
    await uploaded(P.owner, projectFiles(), 'taken.md', text('# Taken'), 'text/markdown')
    const taken = await w.call(P.editor, 'PATCH', file(up.fileId), { name: 'taken.md' })
    expect([taken.status, taken.body.error?.code]).toEqual([409, 'name_taken'])
    const renamed = await w.call(P.editor, 'PATCH', file(up.fileId), { name: 'roadmap.md' })
    expect([renamed.status, renamed.body.file?.name]).toEqual([200, 'roadmap.md'])
    const moved = await w.call(P.owner, 'PATCH', file(up.fileId), { projectId: null })
    expect([moved.status, moved.body.file?.projectId]).toEqual([200, null])
    // an organisation file now: found from project B too
    expect((await search(P.owner, 'saffron milestone', projectB)).body.hits.map((h: { fileId: string }) => h.fileId)).toEqual([up.fileId])
    expect((await auditRows(up.fileId, 'specs.knowledge.file_renamed')).map((r) => r.details)).toEqual([{ project_id: projectA }])
    expect((await auditRows(up.fileId, 'specs.knowledge.file_moved')).map((r) => r.details)).toEqual([{ from_project_id: projectA, to_project_id: null }])
  })

  test('delete leaves search at once, frees the name, and the purge removes every stored version', async () => {
    const v1 = await uploaded(P.editor, projectFiles(), 'obsolete.md', text('# Old\n\nThe indigo plan.'), 'text/markdown')
    await runIngest(v1.fileId)
    const v2 = await uploaded(P.editor, projectFiles(), 'obsolete.md', text('# Old\n\nThe indigo plan, again.'), 'text/markdown')
    await runIngest(v2.fileId)
    expect((await search(P.viewer, 'indigo plan')).body.hits).toHaveLength(1)
    const del = await w.call(P.editor, 'DELETE', file(v1.fileId))
    expect(del.status).toBe(204)
    expect((await search(P.viewer, 'indigo plan')).body.hits).toEqual([])
    expect((await w.call(P.viewer, 'GET', file(v1.fileId))).status).toBe(404)
    expect((await auditRows(v1.fileId, 'specs.knowledge.file_deleted')).map((r) => [r.outcome, r.details])).toEqual([['success', { project_id: projectA, versions: 2 }]])
    // the name is free again at once
    expect((await w.call(P.editor, 'POST', projectFiles(), { files: [describeFile('obsolete.md', text('# New'), 'text/markdown')] })).body.uploads?.[0]?.version).toBe(1)

    const job = ((await w.t.admin`select payload from jobs where kind = ${PURGE_JOB} and payload->>'fileId' = ${v1.fileId}`) as Array<{ payload: Record<string, unknown> }>)[0]
    expect(job).toBeDefined()
    const purge = createPurgeHandler({ objects: w.deps.objects })
    expect(await purge(job!.payload, { orgId: A, db: w.t.db, log: w.deps.logger })).toEqual({ status: 'purged', objects: 2 })
    for (const objectId of [v1.objectId, v2.objectId]) {
      expect(await w.t.admin`select 1 from objects where id = ${objectId}`).toHaveLength(0)
      await expect(w.deps.objects.read(A, objectId)).rejects.toThrow()
    }
    expect(await w.t.admin`select 1 from knowledge_files where id = ${v1.fileId}`).toHaveLength(0)
    // a second run finds nothing to do
    expect(await purge(job!.payload, { orgId: A, db: w.t.db, log: w.deps.logger })).toEqual({ status: 'skipped' })
  })

  test('retry: a failed file goes back to processing with a new job; any other status is 409', async () => {
    const up = await uploaded(P.editor, projectFiles(), 'flaky.md', text('# Flaky'), 'text/markdown')
    const early = await w.call(P.editor, 'POST', `${file(up.fileId)}/retry`)
    expect([early.status, early.body.error?.details?.reason]).toEqual([409, 'not_failed'])
    await w.t.admin`update knowledge_files set status = 'failed', failed_reason = 'convert_error' where id = ${up.fileId}`
    const res = await w.call(P.editor, 'POST', `${file(up.fileId)}/retry`)
    expect([res.status, res.body.file?.status]).toEqual([202, 'processing'])
    expect(await runIngest(up.fileId)).toContain('ready')
    expect((await auditRows(up.fileId, 'specs.knowledge.ingest_retried')).map((r) => r.details)).toEqual([{ version: 1 }])
  })
})

describe('images (KB-1)', () => {
  const PNG = 'image/png'
  const hitIds = async (q: string) => ((await search(P.viewer, q)).body.hits as Array<{ fileId: string }>).map((h) => h.fileId)
  const readText = async (fileId: string) => ((await w.t.admin`select text from knowledge_chunks where file_id = ${fileId} order by ordinal`) as Array<{ text: string }>).map((r) => unbreakTags(r.text)).join('\n')

  test('a PNG screenshot with a description goes ready; its name and description are its searchable text; the list shows it', async () => {
    const bytes = fixture('checkout-screen.png')
    const res = await w.call(P.editor, 'POST', projectFiles(), { files: [{ ...describeFile('checkout.png', bytes, PNG), description: '  Checkout screen with the vermilion Pay button.  ' }] })
    expect(res.status).toBe(201)
    expect(res.body.files[0]).toMatchObject({ contentType: PNG, kind: 'file', status: 'uploading', description: 'Checkout screen with the vermilion Pay button.' })
    const up = res.body.uploads[0] as Upload
    await send(P.editor, up, bytes)
    expect(await runIngest(up.fileId)).toEqual(['ready'])
    expect(await hitIds('vermilion Pay button')).toEqual([up.fileId])
    expect(await hitIds('checkout.png')).toContain(up.fileId)
    expect(await readText(up.fileId)).toBe('Image checkout.png (PNG, 1440 × 900 pixels, 37 KB): look at it with view_knowledge_image.\n\nCheckout screen with the vermilion Pay button.')
    const list = await w.call(P.viewer, 'GET', projectFiles())
    expect(list.body.items.find((f: { id: string }) => f.id === up.fileId)).toMatchObject({ name: 'checkout.png', contentType: PNG, sizeBytes: bytes.byteLength, description: 'Checkout screen with the vermilion Pay button.' })
    // the bytes download as they were uploaded
    expect((await w.call(P.viewer, 'GET', `${file(up.fileId)}/versions/1/download`)).status).toBe(302)
    // the audit row of the upload names the type, never the name or the description
    const added = await auditRows(up.fileId, 'specs.knowledge.file_added')
    expect(added.map((r) => r.details.content_type)).toEqual([PNG])
    expect(JSON.stringify(added)).not.toContain('vermilion')
  })

  test('JPEG, GIF and both WebP kinds go ready, each with its size in pixels in its text', async () => {
    for (const [name, type, pixels] of [
      ['whiteboard.jpg', 'image/jpeg', 'JPEG, 800 × 600 pixels'],
      ['diagram.gif', 'image/gif', 'GIF, 320 × 200 pixels'],
      ['wireframe.webp', 'image/webp', 'WebP, 640 × 480 pixels'],
      ['wireframe-lossless.webp', 'image/webp', 'WebP, 640 × 480 pixels'],
    ] as const) {
      const up = await uploaded(P.editor, projectFiles(), name, fixture(name), type)
      expect(await runIngest(up.fileId)).toEqual(['ready'])
      expect(await readText(up.fileId)).toContain(`Image ${name} (${pixels},`)
    }
  })

  test('refusals: an image over 20 MB (413), a description on a PDF (400), an SVG (415), a description over 2,000 characters (400)', async () => {
    const big = await w.call(P.editor, 'POST', projectFiles(), { files: [{ name: 'huge.png', contentType: PNG, sizeBytes: 20 * 1024 * 1024 + 1, sha256: 'a'.repeat(64) }] })
    expect([big.status, big.body.error?.code, big.body.error?.details?.maxBytes]).toEqual([413, 'payload_too_large', 20 * 1024 * 1024])
    // exactly 20 MB is accepted
    const edge = await w.call(P.editor, 'POST', projectFiles(), { files: [{ name: 'edge.png', contentType: PNG, sizeBytes: 20 * 1024 * 1024, sha256: 'b'.repeat(64) }] })
    expect(edge.status).toBe(201)
    const pdf = await w.call(P.editor, 'POST', projectFiles(), { files: [{ ...describeFile('described.pdf', fixture('rate-limits.pdf'), 'application/pdf'), description: 'A PDF' }] })
    expect([pdf.status, pdf.body.error?.code, pdf.body.error?.details?.[0]?.path]).toEqual([400, 'validation_failed', 'body.files.0.description'])
    const svg = await w.call(P.editor, 'POST', projectFiles(), { files: [describeFile('logo.svg', text('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml')] })
    expect([svg.status, svg.body.error?.code]).toEqual([415, 'unsupported_media_type'])
    const long = await w.call(P.editor, 'POST', projectFiles(), { files: [{ ...describeFile('long.png', fixture('diagram.gif'), PNG), description: 'x'.repeat(2001) }] })
    expect([long.status, long.body.error?.code]).toEqual([400, 'validation_failed'])
    // nothing of the refused requests was kept
    expect(await w.t.admin`select 1 from knowledge_files where org_id = ${A} and name in ('huge.png', 'described.pdf', 'logo.svg', 'long.png')`).toHaveLength(0)
  })

  test('bytes that are not the declared type (a JPEG sent as PNG, a PDF sent as WebP) fail convert_error and are not searchable', async () => {
    const jpegAsPng = await uploaded(P.editor, projectFiles(), 'not-really.png', fixture('whiteboard.jpg'), PNG)
    expect(await runIngest(jpegAsPng.fileId)).toEqual(['failed'])
    const pdfAsWebp = await uploaded(P.editor, projectFiles(), 'not-really.webp', fixture('rate-limits.pdf'), 'image/webp')
    expect(await runIngest(pdfAsWebp.fileId)).toEqual(['failed'])
    const detail = await w.call(P.viewer, 'GET', file(jpegAsPng.fileId))
    expect(detail.body.file).toMatchObject({ status: 'failed', failedReason: 'convert_error' })
    expect(await hitIds('not-really')).toEqual([])
  })

  test('describing an image: Ready goes back to processing and is indexed again; the old text leaves search; Viewers 403, a PDF 400', async () => {
    const up = await uploaded(P.editor, projectFiles(), 'board.jpg', fixture('whiteboard.jpg'), 'image/jpeg')
    expect(await runIngest(up.fileId)).toEqual(['ready'])
    expect((await w.call(P.viewer, 'PATCH', file(up.fileId), { description: 'nope' })).status).toBe(403)
    expect((await w.call(P.outsider, 'PATCH', `${org(c.orgB.id)}/knowledge/${up.fileId}`, { description: 'nope' })).status).toBe(404)
    const first = await w.call(P.editor, 'PATCH', file(up.fileId), { description: 'Saffron sprint plan on the whiteboard.' })
    expect([first.status, first.body.file?.status, first.body.file?.description]).toEqual([200, 'processing', 'Saffron sprint plan on the whiteboard.'])
    // until the job runs the old text is still found (nothing to find here: it had no description)
    expect(await runIngest(up.fileId)).toEqual(['ready'])
    expect(await hitIds('saffron sprint')).toEqual([up.fileId])
    const second = await w.call(P.editor, 'PATCH', file(up.fileId), { description: 'Indigo retro notes.' })
    expect(second.body.file.status).toBe('processing')
    expect(await runIngest(up.fileId)).toEqual(['ready'])
    expect(await hitIds('saffron sprint')).toEqual([])
    expect(await hitIds('indigo retro')).toEqual([up.fileId])
    // the same description again changes nothing and converts nothing
    const same = await w.call(P.editor, 'PATCH', file(up.fileId), { description: 'Indigo retro notes.' })
    expect(same.body.file.status).toBe('ready')
    expect(await runIngest(up.fileId)).toEqual([])
    // removing it: the text is the image's line alone
    const removed = await w.call(P.editor, 'PATCH', file(up.fileId), { description: null })
    expect(removed.body.file).toMatchObject({ status: 'processing', description: null })
    await runIngest(up.fileId)
    expect(await readText(up.fileId)).toBe('Image board.jpg (JPEG, 800 × 600 pixels, 10 KB): look at it with view_knowledge_image.')
    const rows = await auditRows(up.fileId, 'specs.knowledge.file_described')
    expect(rows.map((r) => r.details)).toEqual([
      { project_id: projectA, described: true },
      { project_id: projectA, described: true },
      { project_id: projectA, described: false },
    ])
    expect(JSON.stringify(rows)).not.toContain('Indigo')
    const note = await w.call(P.editor, 'POST', `${projectFiles()}/notes`, { name: 'describe-me.md', markdown: '# A note' })
    const onNote = await w.call(P.editor, 'PATCH', file(note.body.file.id), { description: 'A note' })
    expect([onNote.status, onNote.body.error?.code]).toEqual([400, 'validation_failed'])
    expect((await w.call(P.editor, 'PATCH', file(up.fileId), {})).status).toBe(400)
  })

  test('a damaged photo fails convert_error and is not said to be ready; the whole photo sent again is read', async () => {
    const whole = Uint8Array.from(fixture('whiteboard.jpg'))
    // it begins like a photo, and nothing after that can be read
    const damaged = Uint8Array.from([...whole.subarray(0, 20), ...new Uint8Array(3000).fill(0x5a)])
    const up = await uploaded(P.editor, projectFiles(), 'paper note.jpg', damaged, 'image/jpeg')
    await runIngest(up.fileId)
    expect((await w.call(P.viewer, 'GET', file(up.fileId))).body.file).toMatchObject({ status: 'failed', failedReason: 'convert_error' })
    const again = await uploaded(P.editor, projectFiles(), 'paper note.jpg', whole, 'image/jpeg')
    expect(again.fileId).toBe(up.fileId)
    await runIngest(up.fileId)
    expect((await w.call(P.viewer, 'GET', file(up.fileId))).body.file).toMatchObject({ status: 'ready', failedReason: null })
  })

  test('renaming an image indexes it again under its new name; describing it while it is processing is kept by the job', async () => {
    const up = await uploaded(P.editor, projectFiles(), 'before.gif', fixture('diagram.gif'), 'image/gif')
    // still processing (its job has not run): the description is stored, and the job reads it when it finishes
    const early = await w.call(P.editor, 'PATCH', file(up.fileId), { description: 'Tangerine flow diagram.' })
    expect([early.status, early.body.file.status]).toEqual([200, 'processing'])
    expect(await runIngest(up.fileId)).toEqual(['ready'])
    expect(await hitIds('tangerine flow')).toEqual([up.fileId])
    const renamed = await w.call(P.editor, 'PATCH', file(up.fileId), { name: 'after.gif' })
    expect(renamed.body.file).toMatchObject({ name: 'after.gif', status: 'processing' })
    await runIngest(up.fileId)
    expect(await readText(up.fileId)).toStartWith('Image after.gif (GIF, 320 × 200 pixels')
  })

  test('a secret in a description refuses the image; a clean description makes it Ready again', async () => {
    const leaked = `Login screen. Use ghp_${'A1b2C3d4E5'.repeat(4)} for the demo.`
    const res = await w.call(P.editor, 'POST', projectFiles(), { files: [{ ...describeFile('login.png', fixture('checkout-screen.png'), PNG), description: leaked }] })
    const up = res.body.uploads[0] as Upload
    await send(P.editor, up, fixture('checkout-screen.png'))
    expect(await runIngest(up.fileId)).toEqual(['refused'])
    const refused = (await w.call(P.viewer, 'GET', file(up.fileId))).body.file
    expect(refused).toMatchObject({ status: 'refused', refused: { rule: expect.any(String), line: 3 } })
    expect(await hitIds('login screen')).toEqual([])
    const fixed = await w.call(P.editor, 'PATCH', file(up.fileId), { description: 'Login screen for the demo.' })
    expect(fixed.body.file.status).toBe('processing')
    expect(await runIngest(up.fileId)).toEqual(['ready'])
    expect(await hitIds('login screen demo')).toEqual([up.fileId])
  })

  test('a new version without a description keeps the file\'s; one with a description replaces it', async () => {
    const first = await w.call(P.editor, 'POST', projectFiles(), { files: [{ ...describeFile('flow.png', fixture('checkout-screen.png'), PNG), description: 'Version one.' }] })
    await send(P.editor, first.body.uploads[0], fixture('checkout-screen.png'))
    await runIngest(first.body.uploads[0].fileId)
    const v2 = await uploaded(P.editor, projectFiles(), 'flow.png', fixture('checkout-screen.png'), PNG)
    expect(v2.version).toBe(2)
    await runIngest(v2.fileId)
    expect((await w.call(P.viewer, 'GET', file(v2.fileId))).body.file.description).toBe('Version one.')
    const v3 = await w.call(P.editor, 'POST', projectFiles(), { files: [{ ...describeFile('flow.png', fixture('checkout-screen.png'), PNG), description: 'Version three.' }] })
    expect(v3.body.files[0]).toMatchObject({ currentVersion: 3, description: 'Version three.' })
  })
})

describe('previews (KB-1.3)', () => {
  const preview = (fileId: string, version = 1) => `${file(fileId)}/versions/${version}/preview`
  /** The preview's answer with its bytes as they came (the world's `call` reads text). */
  async function previewOf(who: Person, path: string, app: Pick<WorldApp, 'fetch'> = w): Promise<{ status: number; headers: Headers; bytes: Uint8Array; error?: string }> {
    const res = await app.fetch(`${BASE}${path}`, { headers: { cookie: who.cookie } })
    const bytes = new Uint8Array(await res.arrayBuffer())
    const error = res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(new TextDecoder().decode(bytes)).error?.code : undefined
    return { status: res.status, headers: res.headers, bytes, ...(error ? { error } : {}) }
  }
  const HTML = text('<!doctype html><html><head><title>Glossary</title></head><body><h1>Terms</h1><script>document.title = document.cookie</script></body></html>')

  test('a PDF, an image, Markdown and HTML come back byte for byte, as an octet-stream attachment that is never cached or sniffed', async () => {
    const files: Array<[string, Uint8Array, string]> = [
      ['preview-rate-limits.pdf', fixture('rate-limits.pdf'), 'application/pdf'],
      ['preview-screen.png', fixture('checkout-screen.png'), 'image/png'],
      ['preview-whiteboard.jpg', fixture('whiteboard.jpg'), 'image/jpeg'],
      ['preview-notes.md', fixture('notes.md'), 'text/markdown'],
      ['preview-glossary.html', HTML, 'text/html'],
    ]
    for (const [name, bytes, type] of files) {
      const up = await uploaded(P.editor, projectFiles(), name, bytes, type)
      // DSI-6: nobody reads a file before it was looked at (an image has no text to look at)
      if (!type.startsWith('image/')) expect(await previewOf(P.viewer, preview(up.fileId)), name).toMatchObject({ status: 409, error: 'conflict' })
      expect(await runIngest(up.fileId), name).toEqual(['ready'])
      // a Viewer of the project reads them, as the download
      const got = await previewOf(P.viewer, preview(up.fileId))
      expect(got.status, name).toBe(200)
      expect(sha(got.bytes), name).toBe(sha(bytes))
      expect(got.headers.get('content-type')).toBe('application/octet-stream')
      expect(got.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      expect(got.headers.get('cache-control')).toBe('private, no-store')
      expect(got.headers.get('x-content-type-options')).toBe('nosniff')
      expect(got.headers.get('content-length')).toBe(String(bytes.byteLength))
      // a read like `get`: no audit row, no download link handed out
      expect(await auditRows(up.fileId, 'specs.knowledge.file_downloaded')).toHaveLength(0)
    }
  })

  test("the organisation's own files preview for every member, a note too; another organisation gets 404", async () => {
    const up = await uploaded(P.admin, orgFiles(), 'preview-org-glossary.html', HTML, 'text/html')
    await runIngest(up.fileId)
    const note = await w.call(P.admin, 'POST', `${orgFiles()}/notes`, { name: 'preview-org-note.md', markdown: '# Org note\n\nFor every member.' })
    expect(note.status).toBe(201)
    const noteId = note.body.file.id as string
    for (const who of [P.member, P.viewer, P.editor]) {
      const got = await previewOf(who, preview(up.fileId))
      expect(got.status).toBe(200)
      expect(sha(got.bytes)).toBe(sha(HTML))
    }
    // a note is Markdown the server stored itself: it previews too
    expect(await runIngest(noteId)).toEqual(['ready'])
    expect(new TextDecoder().decode((await previewOf(P.viewer, preview(noteId))).bytes)).toContain('For every member.')
    expect((await previewOf(P.outsider, preview(up.fileId))).status).toBe(404)
  })

  test('an older version previews its own bytes; a version that does not exist is 404', async () => {
    const v1 = await uploaded(P.editor, projectFiles(), 'preview-versions.md', text('# One\n\nThe first text.'), 'text/markdown')
    const v2 = await uploaded(P.editor, projectFiles(), 'preview-versions.md', text('# Two\n\nThe second text.'), 'text/markdown')
    expect(v2.fileId).toBe(v1.fileId)
    await runIngest(v1.fileId)
    expect(new TextDecoder().decode((await previewOf(P.viewer, preview(v1.fileId, 1))).bytes)).toContain('The first text.')
    expect(new TextDecoder().decode((await previewOf(P.viewer, preview(v1.fileId, 2))).bytes)).toContain('The second text.')
    expect((await previewOf(P.viewer, preview(v1.fileId, 9))).status).toBe(404)
  })

  test('other types answer 415 and a version over 20 MB 413, both with no bytes; the download of each still works', async () => {
    const docx = await uploaded(P.editor, projectFiles(), 'preview-requirements.docx', fixture('requirements-3mb.docx'), DOCX)
    const csv = await uploaded(P.editor, projectFiles(), 'preview-regions.csv', fixture('regions.csv'), 'text/csv')
    const txt = await uploaded(P.editor, projectFiles(), 'preview-plain.txt', text('plain words'), 'text/plain')
    for (const up of [docx, csv, txt]) {
      expect(await runIngest(up.fileId)).toEqual(['ready'])
      const got = await previewOf(P.viewer, preview(up.fileId))
      expect([got.status, got.error]).toEqual([415, 'unsupported_media_type'])
      expect((await w.call(P.viewer, 'GET', `${file(up.fileId)}/versions/1/download`)).status).toBe(302)
    }
    // 20 MB and one byte of PDF
    const big = new Uint8Array(20 * 1024 * 1024 + 1)
    big.set(text('%PDF-1.4\n'))
    const large = await uploaded(P.editor, projectFiles(), 'preview-large.pdf', big, 'application/pdf')
    expect(await runIngest(large.fileId)).toEqual(['failed'])
    const got = await previewOf(P.viewer, preview(large.fileId))
    expect([got.status, got.error]).toEqual([413, 'payload_too_large'])
    expect(got.bytes.byteLength).toBeLessThan(1000)
  })

  test('a file whose bytes never came, a person without the project, another organisation and a deleted file get no bytes', async () => {
    // uploading: the route made the version, the browser never sent the bytes
    const res = await w.call(P.editor, 'POST', projectFiles(), { files: [describeFile('preview-never-sent.md', text('# Never'), 'text/markdown')] })
    expect(res.status).toBe(201)
    const pendingId = res.body.uploads[0].fileId as string
    const pending = await previewOf(P.editor, preview(pendingId))
    expect([404, 409]).toContain(pending.status)
    const up = await uploaded(P.editor, projectFiles(), 'preview-private.md', text('# Private\n\nOnly the project.'), 'text/markdown')
    // an Editor of the organisation without a role on the private project, and B's owner: 404, as for a file that does not exist
    for (const who of [P.member, P.outsider]) {
      const got = await previewOf(who, preview(up.fileId))
      expect(got.status).toBe(404)
      expect(new TextDecoder().decode(got.bytes)).not.toContain('Only the project.')
    }
    expect((await previewOf(P.outsider, `/api/v1/orgs/${c.orgB.id}/knowledge/${up.fileId}/versions/1/preview`)).status).toBe(404)
    // signed out: 401
    expect((await w.fetch(`${BASE}${preview(up.fileId)}`)).status).toBe(401)
    expect((await w.call(P.editor, 'DELETE', file(up.fileId))).status).toBe(204)
    expect((await previewOf(P.editor, preview(up.fileId))).status).toBe(404)
  })

  test('specs.knowledge_previews off: 403 feature_disabled; the download and the list keep working', async () => {
    const up = await uploaded(P.editor, projectFiles(), 'preview-switch.md', text('# Switch'), 'text/markdown')
    await runIngest(up.fileId)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_previews', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    try {
      const off = w.app({ deps: { flags } })
      const got = await off.call(P.viewer, 'GET', preview(up.fileId))
      expect([got.status, got.body.error?.code, got.body.error?.details?.flag]).toEqual([403, 'feature_disabled', 'specs.knowledge_previews'])
      expect((await off.call(P.viewer, 'GET', `${file(up.fileId)}/versions/1/download`)).status).toBe(302)
      expect((await off.call(P.viewer, 'GET', projectFiles())).status).toBe(200)
    } finally {
      await flags.stop()
    }
  })
})

describe('the kill switch', () => {
  test('off: upload, notes and retry answer 403 feature_disabled; list, search, download and delete keep working', async () => {
    const up = await uploaded(P.editor, projectFiles(), 'switch.md', text('# Switch\n\nThe ochre switch.'), 'text/markdown')
    await runIngest(up.fileId)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    try {
      const off = w.app({ deps: { flags } })
      const refused = [
        await off.call(P.editor, 'POST', projectFiles(), { files: [describeFile('blocked.md', text('x'), 'text/markdown')] }),
        await off.call(P.editor, 'POST', `${projectFiles()}/notes`, { name: 'blocked.md', markdown: 'x' }),
        await off.call(P.editor, 'POST', `${file(up.fileId)}/retry`),
      ]
      expect(refused.map((r) => [r.status, r.body.error?.code, r.body.error?.details?.flag])).toEqual(Array.from({ length: 3 }, () => [403, 'feature_disabled', 'specs.knowledge']))
      expect((await off.call(P.viewer, 'GET', projectFiles())).status).toBe(200)
      expect((await off.call(P.viewer, 'GET', `${projectFiles()}/search?q=ochre`)).body.hits).toHaveLength(1)
      expect((await off.call(P.viewer, 'GET', `${file(up.fileId)}/versions/1/download`)).status).toBe(302)
      expect((await off.call(P.editor, 'DELETE', file(up.fileId))).status).toBe(204)
    } finally {
      await flags.stop()
    }
  })
})

test('the knowledge metrics carry no UUID-shaped label value', async () => {
  const rendered = w.deps.metrics.registry.render()
  const lines = rendered.split('\n').filter((l) => l.startsWith('knowledge_'))
  expect(lines.some((l) => l.startsWith('knowledge_search_seconds_count{route="rest"}'))).toBe(true)
  expect(lines.filter((l) => UUID_TEXT.test(l))).toEqual([])
})
