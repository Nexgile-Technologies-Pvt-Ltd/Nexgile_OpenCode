/**
 * KB-3 on PostgreSQL through a real Bun server and SPC-02's co-editing service: knowledge notes written in the Specs
 * editor.
 *
 * - A new note is a document of kind `knowledge` at once (version `auto`), in its project or, for one of the
 *   organisation's own notes, in the organisation's knowledge project, which no project list, route, key or search
 *   shows. It is indexed by `knowledge.document_index`, not the ingest job: the REST search and `read_knowledge_file`'s
 *   text find it; SPC-14's Specs search leaves it out.
 * - Rights: a project note's document is its project's (an Editor edits, a Viewer reads, a member without a role and
 *   another organisation get 404); an organisation note's is read by every member and edited, commented on and
 *   versioned by Owners and Admins. Comments (mentioning any member, told by a link of the note), named versions and a
 *   restore work on it.
 * - Two people type into one note at once: each sees the other's words, and the note's search finds both.
 * - A note written before KB-3 gets its document the first time it is opened: the stored text byte for byte (NUL left
 *   out), one `import` version, one audit row; three opens at once make one document; a file, a note whose text was
 *   not stored or is too large, a deleted note and another organisation's answer 409 or 404. A conversion still
 *   running when the note was opened does not replace the document's text.
 * - Rename changes the title (200 characters at most), a move answers 409 `note_is_document`, the same name again 409
 *   `name_taken`, delete takes the document with it.
 * - SAG-02's secret check on the typed text; the kill switches `specs.knowledge_documents` and `specs.knowledge`.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { commentMention, KnowledgeNoteDocument } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../config.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../specs/collab/index.ts'
import { startSearchIndex } from '../../specs/search/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { createDocumentIndexHandler, noteDocumentName, startKnowledgeNotes } from '../documents.ts'
import { processExtractor } from '../extractor.ts'
import { createIngestHandler } from '../ingest.ts'
import { DOCUMENT_INDEX_JOB, INDEX_BUCKET_MS, INGEST_JOB } from '../queue.ts'
import { createPgKnowledgeRetriever } from '../retrieve.ts'
import { knowledgeFileText } from '../text.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let collab: CollabService
let stopNotes: () => void
let stopSearch: () => void
let A = ''
let B = ''
let wsBase = ''
let sctx: SpecsContext
let projectA = ''
let projectKey = ''
const ORIGIN = new URL(BASE).origin
/**
 * `owner` and `admin` are A's Owner and Admin; `editor` an organisation editor and the project's Editor; `viewer` the
 * organisation's view-only member and the project's Viewer; `member` an organisation editor without a role on the
 * project; `outsider` B's owner.
 */
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'member' | 'outsider', Person>

const config = (): SpecsCollabConfig => ({
  ...app.config.specsCollab,
  allowedOrigins: [ORIGIN],
  groupCommitMs: 20,
  roomUnloadMs: 200,
  materializeDebounceMs: 50,
  materializeMaxMs: 300,
  versionsAutoIdleSeconds: 3600,
  versionsAutoMaxSeconds: 3600,
})

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'kdoc')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`kdoc-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  projectKey = `KD${Date.now().toString(36).slice(-3).toUpperCase()}`.replace(/[^A-Z0-9]/g, 'X')
  projectA = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Knowledge documents', key: projectKey, description: 'KB-3', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
  // the world's objects store, so the ingest job reads what the routes of every app of the test wrote
  app = w.app({ config: { port: 0, internalPort: 0 }, deps: { objects: w.deps.objects } })
  const webSockets = new WebSocketRouteRegistry()
  collab = await startCollab({ db: w.t.db, config: config(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
  // what main.ts registers where the rooms run: SPC-14's Specs search and KB-3's note indexing
  stopSearch = startSearchIndex({ db: w.t.db, logger: app.deps.logger })
  stopNotes = startKnowledgeNotes({ db: w.t.db, logger: app.deps.logger })
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  stopNotes?.()
  stopSearch?.()
  await collab?.close()
  servers?.forceClose()
  await w?.close()
}, 60_000)

// Notes and changes are limited per person and hour: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(20)
  }
}

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const notesOf = (where: 'org' | string) => (where === 'org' ? `${org()}/knowledge/notes` : `${org()}/spec-projects/${where}/knowledge/notes`)
const file = (fileId: string, orgId = A) => `${org(orgId)}/knowledge/${fileId}`

/** A switch set off for the organisation's apps made with it (the other switches keep their defaults). */
async function withSwitchOff<T>(flag: string, fn: (off: WorldApp) => Promise<T>): Promise<T> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  try {
    return await fn(w.app({ deps: { flags, objects: w.deps.objects } }))
  } finally {
    await flags.stop()
  }
}

interface NoteFile {
  id: string
  documentId: string | null
  status: string
  currentVersion: number
  projectId: string | null
}

/** A note through the route (201). */
async function note(who: Person, where: 'org' | string, name: string, markdown: string, via: WorldApp = app): Promise<NoteFile> {
  const res = await via.call(who, 'POST', notesOf(where), { name, markdown })
  if (res.status !== 201) throw new Error(`note ${name}: ${res.status} ${res.text}`)
  return res.body.file as NoteFile
}

/** A note written before KB-3: made while `specs.knowledge_documents` is off, converted by the ingest job. */
async function legacyNote(who: Person, where: 'org' | string, name: string, markdown: string, opts: { convert?: boolean } = {}): Promise<NoteFile> {
  const made = await withSwitchOff('specs.knowledge_documents', (off) => note(who, where, name, markdown, off))
  expect(made.documentId).toBeNull()
  if (opts.convert !== false) expect(await runJobs(made.id)).toEqual(['ready'])
  return made
}

const open = (who: Person, fileId: string, orgId = A) => app.call(who, 'POST', `${file(fileId, orgId)}/document`)
const noteOf = (who: Person, documentId: string, orgId = A) => app.call(who, 'GET', `${org(orgId)}/documents/${documentId}/knowledge-note`)
const status = async (who: Person, method: string, path: string, body?: unknown) => (await app.call(who, method, path, body)).status

const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
const ingest = createIngestHandler(() => ({
  objects: w.deps.objects,
  extractor,
  config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 },
  enabled: () => true,
  auditSink: w.deps.auditSink,
}))
/** The kill switch `specs.knowledge` as the indexing job reads it. */
let knowledgeOn = true
const indexNote = createDocumentIndexHandler(() => ({ enabled: () => knowledgeOn, auditSink: w.deps.auditSink }))
const jobCtx = (orgId: string) => ({ orgId, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })

/** Runs the queued ingest and note indexing jobs of the file (as PLT-02's worker would), oldest first (or `only` those). */
async function runJobs(fileId: string, only?: string): Promise<string[]> {
  const jobs = (await w.t.admin`
    select id, kind, org_id as "orgId", payload from jobs
    where kind in (${INGEST_JOB}, ${DOCUMENT_INDEX_JOB}) and status = 'queued' and payload->>'fileId' = ${fileId} and (${only ?? null}::text is null or kind = ${only ?? null})
    order by created_at, id`) as Array<{ id: string; kind: string; orgId: string; payload: Record<string, unknown> }>
  const out: string[] = []
  for (const j of jobs) {
    out.push(j.kind === DOCUMENT_INDEX_JOB ? await indexNote(j.payload, jobCtx(j.orgId)) : await ingest(j.payload, jobCtx(j.orgId)))
    await w.t.admin`update jobs set status = 'done' where id = ${j.id}`
  }
  return out
}

const queuedIndexJobs = async (fileId: string) =>
  ((await w.t.admin`select count(*)::int as n from jobs where kind = ${DOCUMENT_INDEX_JOB} and status = 'queued' and payload->>'fileId' = ${fileId}`) as Array<{ n: number }>)[0]!.n

const fileStatus = async (fileId: string) => ((await w.t.admin`select status from knowledge_files where id = ${fileId}`) as Array<{ status: string }>)[0]?.status

/** What `read_knowledge_file` reads: the note's indexed text, put back together. */
const wholeText = async (fileId: string, orgId = A) => (await w.t.db.withOrg(orgId, (tx) => knowledgeFileText(tx, fileId)))?.markdown ?? null

/** The REST search of a project (the project's notes and the organisation's): the files found. */
async function found(who: Person, q: string, projectId = projectA): Promise<string[]> {
  const res = await app.call(who, 'GET', `${org()}/spec-projects/${projectId}/knowledge/search?q=${encodeURIComponent(q)}`)
  expect(res.status).toBe(200)
  return (res.body.hits as Array<{ fileId: string }>).map((h) => h.fileId)
}

const documentRow = async (documentId: string) =>
  ((await w.t.admin`
    select d.kind, d.project_id as "projectId", d.spec_id as "specId", d.name, d.title, d.markdown, d.deleted_at as "deletedAt", p.kind as "projectKind", p.key as "projectKey"
    from spec_documents d join spec_projects p on p.id = d.project_id where d.id = ${documentId}`) as Array<{
    kind: string
    projectId: string
    specId: string | null
    name: string
    title: string
    markdown: string
    deletedAt: Date | null
    projectKind: string
    projectKey: string
  }>)[0]!

const versionsOf = async (documentId: string) =>
  (await w.t.admin`select kind, created_by as "createdBy" from spec_document_versions where document_id = ${documentId} order by created_at, id`) as Array<{ kind: string; createdBy: string | null }>

const createdAudit = async (fileId: string) =>
  (await w.t.admin`select actor_id as "actorId", details from audit_events where org_id = ${A} and action = 'specs.knowledge.note_document_created' and target_id = ${fileId} order by id`) as Array<{
    actorId: string | null
    details: Record<string, unknown>
  }>

const providers: CollabProvider[] = []
async function ticketFor(who: Person, documentId: string): Promise<CollabTicket> {
  const res = await app.call(who, 'POST', `${org()}/documents/${documentId}/collab-ticket`)
  if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
  return res.body
}
function connect(who: Person, documentId: string): CollabProvider {
  const p = createCollabProvider({
    documentId,
    doc: new Y.Doc(),
    kind: 'knowledge',
    getTicket: () => ticketFor(who, documentId),
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  return p
}

/** Writes the note's document as a server change (stored and materialized at once). */
const writeNote = (documentId: string, markdown: string, by: Person = P.owner) =>
  applyServerChange(A, documentId, { kind: 'api', actorUserId: by.userId, ref: 'kb3-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'kb3-test'))

/**
 * Waits for the next indexing bucket: a revision queues the note's job once per bucket (of the database's clock), and
 * these tests run a job before its bucket ends, as no worker would; a later edit of the same bucket queues nothing.
 */
async function nextBucket(): Promise<void> {
  await tick(INDEX_BUCKET_MS - (Date.now() % INDEX_BUCKET_MS) + 100)
}

let words = 0
/** A word no other note of this run has. */
const word = (stem: string) => `${stem}${(++words).toString(36)}${Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 4)}`

describe('a new note is a document of the editor', () => {
  test("a project note: a knowledge document in the note's project with its text and title, an auto version, indexed by its own job, found and read whole", async () => {
    const saffron = word('saffron')
    const markdown = `# Runbook\n\n## Deploys\n\nThe ${saffron} deploy waits for a green build.\n`
    const made = await note(P.editor, projectA, 'runbook.md', markdown)
    expect(made).toMatchObject({ status: 'processing', currentVersion: 1, projectId: projectA })
    expect(made.documentId).toMatch(/^[0-9a-f-]{36}$/)
    const docId = made.documentId!
    expect(await documentRow(docId)).toMatchObject({ kind: 'knowledge', projectId: projectA, specId: null, name: noteDocumentName(made.id), title: 'runbook.md', markdown, deletedAt: null, projectKind: 'project' })
    expect(await versionsOf(docId)).toEqual([{ kind: 'auto', createdBy: P.editor.userId }])
    // the document's job, not the ingest job
    const jobs = (await w.t.admin`select kind from jobs where payload->>'fileId' = ${made.id} and status = 'queued'`) as Array<{ kind: string }>
    expect(jobs.map((j) => j.kind)).toEqual([DOCUMENT_INDEX_JOB])
    expect(await runJobs(made.id)).toEqual(['ready'])
    expect(await fileStatus(made.id)).toBe('ready')
    expect(await found(P.viewer, `${saffron} deploy`)).toEqual([made.id])
    const text = await wholeText(made.id)
    expect(text).toContain('## Deploys')
    expect(text).toContain(`The ${saffron} deploy waits for a green build.`)
    // one audit row, ids and sizes only
    expect(await createdAudit(made.id)).toEqual([
      { actorId: P.editor.userId, details: { project_id: projectA, document_id: docId, migrated: false, size_bytes: new TextEncoder().encode(markdown).byteLength } },
    ])
    // the file's answer names the document; the note's answer is the project's
    expect((await app.call(P.viewer, 'GET', file(made.id))).body.file.documentId).toBe(docId)
    const asEditor = await noteOf(P.editor, docId)
    expect(asEditor.status).toBe(200)
    const editorView = KnowledgeNoteDocument.parse(asEditor.body)
    expect(editorView).toMatchObject({ file: { id: made.id, documentId: docId }, document: { id: docId, kind: 'knowledge', title: 'runbook.md', lock: 'none', projectId: projectA }, project: { id: projectA, key: projectKey, name: 'Knowledge documents' }, manage: true })
    expect(editorView.allowed).toEqual(expect.arrayContaining(['document.read', 'document.edit', 'document.comment', 'version.name']))
    const viewerView = KnowledgeNoteDocument.parse((await noteOf(P.viewer, docId)).body)
    expect(viewerView.allowed).toContain('document.read')
    expect(viewerView.allowed).not.toContain('document.edit')
    expect(viewerView.manage).toBe(false)
    // an organisation admin edits it; a member without a role on the project and another organisation get 404
    expect(KnowledgeNoteDocument.parse((await noteOf(P.admin, docId)).body).allowed).toContain('document.edit')
    expect((await noteOf(P.member, docId)).status).toBe(404)
    expect((await noteOf(P.outsider, docId)).status).toBe(404)
    expect((await noteOf(P.outsider, docId, B)).status).toBe(404)
    expect((await ticketFor(P.editor, docId)).access).toBe('write')
    expect((await ticketFor(P.viewer, docId)).access).toBe('read')
    await expect(ticketFor(P.member, docId)).rejects.toMatchObject({ status: 404 })
    // the document is not a document of the project's specs: the project's document count leaves it out
    const listed = await app.call(P.editor, 'GET', `${org()}/spec-projects/${projectA}/specs`)
    expect(listed.status).toBe(200)
    expect(JSON.stringify(listed.body)).not.toContain(docId)
  })

  test("an organisation note: its document lives in the organisation's knowledge project, which no list, route, key or search shows", async () => {
    const vermilion = word('vermilion')
    const made = await note(P.admin, 'org', 'glossary.md', `# Glossary\n\nA ${vermilion} gate is the release check.\n`)
    const docId = made.documentId!
    const row = await documentRow(docId)
    expect(row).toMatchObject({ kind: 'knowledge', projectKind: 'org_knowledge', specId: null, title: 'glossary.md' })
    expect(row.projectKey).toMatch(/^KB[A-Z0-9]{4}$/)
    const hidden = row.projectId
    const [project] = (await w.t.admin`select visibility, created_by as "createdBy", archived_at as "archivedAt" from spec_projects where id = ${hidden}`) as Array<Record<string, unknown>>
    expect(project).toEqual({ visibility: 'organisation', createdBy: null, archivedAt: null })
    expect(((await w.t.admin`select user_id from spec_project_members where project_id = ${hidden}`) as unknown[]).length).toBe(0)
    // one per organisation: a second note uses it too
    const second = await note(P.owner, 'org', 'second.md', '# Second\n')
    expect((await documentRow(second.documentId!)).projectId).toBe(hidden)
    expect(((await w.t.admin`select count(*)::int as n from spec_projects where org_id = ${A} and kind = 'org_knowledge'`) as Array<{ n: number }>)[0]!.n).toBe(1)
    expect(await runJobs(made.id)).toEqual(['ready'])

    // no project list shows it, for anyone; its project routes answer 404, an Owner's too
    for (const who of [P.owner, P.admin, P.editor, P.viewer, P.member]) {
      const list = await app.call(who, 'GET', `${org()}/spec-projects?limit=100`)
      expect(list.status).toBe(200)
      expect((list.body.items as Array<{ id: string }>).map((i) => i.id)).not.toContain(hidden)
    }
    const routes = {
      project: await status(P.owner, 'GET', `${org()}/spec-projects/${hidden}`),
      byKey: await status(P.owner, 'GET', `${org()}/spec-projects/by-key/${row.projectKey}`),
      members: await status(P.owner, 'GET', `${org()}/spec-projects/${hidden}/members`),
      specs: await status(P.owner, 'GET', `${org()}/spec-projects/${hidden}/specs`),
      newSpec: await status(P.owner, 'POST', `${org()}/spec-projects/${hidden}/specs`, { name: 'Sneaky', type: 'feature' }),
      update: await status(P.owner, 'PATCH', `${org()}/spec-projects/${hidden}`, { name: 'Renamed' }),
      archive: await status(P.owner, 'DELETE', `${org()}/spec-projects/${hidden}`),
      knowledge: await status(P.owner, 'GET', `${org()}/spec-projects/${hidden}/knowledge`),
      newNote: await status(P.owner, 'POST', `${org()}/spec-projects/${hidden}/knowledge/notes`, { name: 'x.md', markdown: 'x' }),
      search: await status(P.owner, 'GET', `${org()}/spec-projects/${hidden}/knowledge/search?q=gate`),
      activity: await status(P.owner, 'GET', `${org()}/spec-projects/${hidden}/activity`),
    }
    for (const [route, code] of Object.entries(routes)) expect({ route, code }).toEqual({ route, code: 404 })
    expect(((await w.t.admin`select name, archived_at from spec_projects where id = ${hidden}`) as Array<{ name: string; archived_at: Date | null }>)[0]).toMatchObject({ archived_at: null })
    // SPC-14's Specs search does not find its text; the knowledge search finds it from any project
    const specsSearch = await app.call(P.owner, 'GET', `${org()}/specs-search?q=${vermilion}`)
    expect(specsSearch.status).toBe(200)
    expect(specsSearch.body.items).toEqual([])
    expect(await found(P.viewer, `${vermilion} gate`)).toEqual([made.id])

    // every member reads it; Owners and Admins edit, comment on and version it; nothing of a project, for anyone
    const adminView = KnowledgeNoteDocument.parse((await noteOf(P.admin, docId)).body)
    expect(adminView).toMatchObject({ project: null, manage: true, document: { projectId: hidden } })
    expect(adminView.allowed).toEqual(['comment.moderate', 'document.comment', 'document.edit', 'document.read', 'document.suggest', 'suggestion.decide', 'version.name', 'version.restore'])
    expect(KnowledgeNoteDocument.parse((await noteOf(P.owner, docId)).body).allowed).toEqual(adminView.allowed)
    for (const who of [P.editor, P.viewer, P.member]) {
      const view = KnowledgeNoteDocument.parse((await noteOf(who, docId)).body)
      expect({ allowed: view.allowed, manage: view.manage }).toEqual({ allowed: ['document.read'], manage: false })
      expect((await ticketFor(who, docId)).access).toBe('read')
    }
    expect((await ticketFor(P.admin, docId)).access).toBe('write')
    expect((await noteOf(P.outsider, docId)).status).toBe(404)
    expect((await noteOf(P.outsider, docId, B)).status).toBe(404)
    await expect(ticketFor(P.outsider, docId)).rejects.toMatchObject({ status: 404 })
    expect(await status(P.member, 'GET', `${org()}/documents/${docId}`)).toBe(200)
    expect(await status(P.member, 'GET', `${org()}/documents/${docId}/markdown`)).toBe(200)
    expect(await status(P.outsider, 'GET', `${org()}/documents/${docId}`)).toBe(404)
  })

  test("a project of people may take the key the organisation's knowledge project has: that one gets another, and its notes keep opening", async () => {
    const made = await note(P.admin, 'org', 'key-clash.md', '# Clash\n')
    const before = await documentRow(made.documentId!)
    const created = await app.call(P.owner, 'POST', `${org()}/spec-projects`, { name: 'Takes the key', key: before.projectKey, visibility: 'private' })
    expect(created.status).toBe(201)
    expect(created.body.key).toBe(before.projectKey)
    const after = await documentRow(made.documentId!)
    expect(after.projectId).toBe(before.projectId)
    expect(after.projectKey).not.toBe(before.projectKey)
    expect(after.projectKey).toMatch(/^KB[A-Z0-9]{4}$/)
    expect((await noteOf(P.member, made.documentId!)).status).toBe(200)
    // the key now names the new project
    expect((await app.call(P.owner, 'GET', `${org()}/spec-projects/by-key/${before.projectKey}`)).body.id).toBe(created.body.id)
  })
})

describe('comments and versions', () => {
  test("on an organisation note: Admins comment and name and restore versions; members read them and get 403 on writing; another organisation 404", async () => {
    const made = await note(P.admin, 'org', 'review.md', '# Review\n\nFirst draft of the review.\n')
    const docId = made.documentId!
    const thread = await app.call(P.admin, 'POST', `${org()}/documents/${docId}/comment-threads`, { anchor: { type: 'document' }, body: 'Is this still true? 🤔 هل هذا صحيح' })
    expect(thread.status).toBe(201)
    const seen = await app.call(P.member, 'GET', `${org()}/documents/${docId}/comment-threads?status=all`)
    expect(seen.status).toBe(200)
    expect(seen.body.items.map((t: { id: string }) => t.id)).toEqual([thread.body.id])
    expect(seen.body.items[0].comments[0].body).toBe('Is this still true? 🤔 هل هذا صحيح')
    expect(await status(P.member, 'POST', `${org()}/documents/${docId}/comment-threads`, { anchor: { type: 'document' }, body: 'Me too' })).toBe(403)
    expect(await status(P.viewer, 'POST', `${org()}/comment-threads/${thread.body.id}/comments`, { body: 'Reply' })).toBe(403)
    expect(await status(P.owner, 'POST', `${org()}/comment-threads/${thread.body.id}/comments`, { body: 'Yes.' })).toBe(201)
    // any member may be mentioned (every member reads the note): told once, by a link of the note's page; someone of
    // another organisation answers 422
    const mentioned = await app.call(P.admin, 'POST', `${org()}/comment-threads/${thread.body.id}/comments`, { body: `${commentMention(P.member.userId, 'Member')} please check.` })
    expect(mentioned.status).toBe(201)
    const notices = (await w.t.admin`select user_id::text as "userId", type, payload from notifications where type = 'specs.comment.mentioned' and payload->>'threadId' = ${thread.body.id}`) as Array<{ userId: string; type: string; payload: Record<string, unknown> }>
    expect(notices).toEqual([{ userId: P.member.userId, type: 'specs.comment.mentioned', payload: expect.objectContaining({ documentKind: 'knowledge', documentId: docId, specSlug: null, threadId: thread.body.id }) }])
    const outside = await app.call(P.admin, 'POST', `${org()}/comment-threads/${thread.body.id}/comments`, { body: `${commentMention(P.outsider.userId, 'Outsider')} hello` })
    expect([outside.status, outside.body.error?.code]).toEqual([422, 'mention_not_member'])
    expect(await status(P.admin, 'POST', `${org()}/comment-threads/${thread.body.id}/resolve`)).toBe(200)
    expect(await status(P.outsider, 'GET', `${org()}/documents/${docId}/comment-threads?status=all`)).toBe(404)

    const named = await app.call(P.admin, 'POST', `${org()}/documents/${docId}/versions`, { name: 'Before review' })
    expect(named.status).toBe(201)
    expect(await status(P.member, 'POST', `${org()}/documents/${docId}/versions`, { name: 'Mine' })).toBe(403)
    const list = await app.call(P.member, 'GET', `${org()}/documents/${docId}/versions`)
    expect(list.status).toBe(200)
    const kinds = (list.body.items as Array<{ kind: string; name: string | null }>).map((v) => [v.kind, v.name])
    expect(kinds).toContainEqual(['named', 'Before review'])
    expect(kinds).toContainEqual(['auto', null])

    // a change, then the auto version restored by an Admin (a member gets 403)
    await writeNote(docId, '# Review\n\nSecond draft, rewritten.\n', P.admin)
    const doc = await app.call(P.admin, 'GET', `${org()}/documents/${docId}`)
    expect(doc.body.markdown).toContain('Second draft')
    const auto = (list.body.items as Array<{ id: string; kind: string }>).find((v) => v.kind === 'auto')!
    expect(await status(P.member, 'POST', `${org()}/document-versions/${auto.id}/restore`, { revision: doc.body.revision })).toBe(403)
    const restored = await app.call(P.admin, 'POST', `${org()}/document-versions/${auto.id}/restore`, { revision: doc.body.revision })
    expect(restored.status).toBe(200)
    expect((await app.call(P.member, 'GET', `${org()}/documents/${docId}`)).body.markdown).toContain('First draft of the review.')
  })

  test("on a project note: the project's Editor comments; its Viewer reads the threads", async () => {
    const made = await note(P.editor, projectA, 'project-review.md', '# Project review\n')
    const docId = made.documentId!
    expect(await status(P.editor, 'POST', `${org()}/documents/${docId}/comment-threads`, { anchor: { type: 'document' }, body: 'Check this.' })).toBe(201)
    const seen = await app.call(P.viewer, 'GET', `${org()}/documents/${docId}/comment-threads?status=all`)
    expect([seen.status, seen.body.items.length]).toEqual([200, 1])
    expect(await status(P.member, 'GET', `${org()}/documents/${docId}/comment-threads?status=all`)).toBe(404)
  })
})

describe('two people at once', () => {
  test("the Owner and an Admin type into one organisation note together: each sees the other's words, a Viewer watches read-only, and the knowledge search and read_knowledge_file's text have both", async () => {
    const amaranth = word('amaranth')
    const cerulean = word('cerulean')
    const made = await note(P.owner, 'org', 'together.md', '# Together\n\nStart.\n')
    const docId = made.documentId!
    expect(await runJobs(made.id)).toEqual(['ready'])
    const owner = connect(P.owner, docId)
    const admin = connect(P.admin, docId)
    const viewer = connect(P.viewer, docId)
    await until(() => owner.status() === 'synced' && admin.status() === 'synced', 'both editors connected')
    await until(() => viewer.status() === 'read-only', 'the viewer connected read-only')
    expect(yjsAdapter.toMarkdown(owner.doc(), 'knowledge')).toContain('Start.')
    yjsAdapter.edit(owner.doc(), 'knowledge', (tr) => tr.insertText(`${amaranth} line. `, 1), 'owner')
    yjsAdapter.edit(admin.doc(), 'knowledge', (tr) => tr.insertText(`${cerulean} line. `, 1), 'admin')
    for (const [name, p] of [['owner', owner], ['admin', admin], ['viewer', viewer]] as const) {
      await until(() => {
        const md = yjsAdapter.toMarkdown(p.doc(), 'knowledge')
        return md.includes(amaranth) && md.includes(cerulean)
      }, `both edits reached the ${name}`)
    }
    // the stored Markdown has both once materialized, and its revision queued the note's indexing
    await until(async () => {
      const md = (await documentRow(docId)).markdown
      return md.includes(amaranth) && md.includes(cerulean)
    }, 'the materialized Markdown')
    await until(async () => (await queuedIndexJobs(made.id)) > 0, 'the indexing job of the new revision')
    expect(await runJobs(made.id)).toContain('ready')
    const text = await wholeText(made.id)
    expect(text).toContain(amaranth)
    expect(text).toContain(cerulean)
    // found from a project and from the organisation (search_knowledge's retriever, without a project)
    expect(await found(P.viewer, `${amaranth} ${cerulean}`)).toEqual([made.id])
    const retriever = createPgKnowledgeRetriever()
    const hits = await w.t.db.withOrg(A, (tx) => retriever.search(tx, { viewerId: P.member.userId, query: `${amaranth} ${cerulean}` }), { userId: P.member.userId })
    expect(hits.map((h) => h.fileId)).toEqual([made.id])
    // SPC-14's index leaves knowledge documents out
    await tick(300)
    expect(((await w.t.admin`select 1 from spec_search_chunks where document_id = ${docId} limit 1`) as unknown[]).length).toBe(0)
    // the viewer cannot type
    expect(viewer.status()).toBe('read-only')
    for (const p of [owner, admin, viewer]) p.destroy()
  })
})

describe('notes written before KB-3', () => {
  test('opened for the first time: the document holds the stored text byte for byte (NUL left out), its history one import version, one audit row; opened again, the same document', async () => {
    const tail = word('tail')
    const tricky = `\ufeff---\ntitle: Ünïcødé 📘\n---\r\n# Ops 🚀\r\n\r\n<div onclick="steal()">raw <b>html</b></div>\r\n\r\n| a | b |\n|---|---|\n| 1 | 2 |\n\n\`\`\`ts\nconst x = '<script>'\n\`\`\`\n\u0000${tail} مرحبا 你好 👩🏽‍💻\n`
    const made = await legacyNote(P.editor, projectA, 'legacy.md', tricky)
    // the project's Viewer may open it: reading the note is enough, and the document follows the project's rights
    const first = await open(P.viewer, made.id)
    expect(first.status).toBe(200)
    const view = KnowledgeNoteDocument.parse(first.body)
    expect(view.allowed).not.toContain('document.edit')
    const docId = view.document.id
    expect(view.file.documentId).toBe(docId)
    expect((await documentRow(docId)).markdown).toBe(tricky.replace('\u0000', ''))
    expect(await versionsOf(docId)).toEqual([{ kind: 'import', createdBy: P.viewer.userId }])
    expect(await createdAudit(made.id)).toEqual([
      { actorId: P.viewer.userId, details: { project_id: projectA, document_id: docId, migrated: true, size_bytes: new TextEncoder().encode(tricky.replace('\u0000', '')).byteLength } },
    ])
    // the Markdown route gives the same text back
    const md = await app.call(P.editor, 'GET', `${org()}/documents/${docId}/markdown`)
    expect(md.text).toBe(tricky.replace('\u0000', ''))
    // opened again: the same document, no second audit row
    const again = await open(P.editor, made.id)
    expect([again.status, again.body.document.id]).toEqual([200, docId])
    expect((await open(P.admin, made.id)).body.document.id).toBe(docId)
    expect(await createdAudit(made.id)).toHaveLength(1)
    // its text is indexed from the document now, and the editor opens it with its words
    expect(await runJobs(made.id)).toEqual(['ready'])
    expect(await wholeText(made.id)).toContain(tail)
    const editor = connect(P.editor, docId)
    await until(() => editor.status() === 'synced', 'the editor connected')
    const inEditor = yjsAdapter.toMarkdown(editor.doc(), 'knowledge')
    for (const piece of ['Ops 🚀', tail, 'مرحبا 你好 👩🏽‍💻', 'const x', '| 1 | 2 |']) expect({ piece, there: inEditor.includes(piece) }).toEqual({ piece, there: true })
    editor.destroy()
  })

  test('three opens at once make one document', async () => {
    const made = await legacyNote(P.editor, projectA, 'race.md', '# Race\n\nThree people open it at once.\n')
    const answers = await Promise.all([open(P.editor, made.id), open(P.admin, made.id), open(P.owner, made.id)])
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200])
    expect(new Set(answers.map((a) => a.body.document.id)).size).toBe(1)
    expect(((await w.t.admin`select count(*)::int as n from spec_documents where name = ${noteDocumentName(made.id)}`) as Array<{ n: number }>)[0]!.n).toBe(1)
    expect(await createdAudit(made.id)).toHaveLength(1)
  })

  test("an organisation note written before KB-3 opens into the organisation's knowledge project, for a member too", async () => {
    const made = await legacyNote(P.admin, 'org', 'legacy-org.md', '# Old glossary\n')
    const opened = await open(P.member, made.id)
    expect(opened.status).toBe(200)
    expect(KnowledgeNoteDocument.parse(opened.body)).toMatchObject({ project: null, allowed: ['document.read'], manage: false })
    expect((await documentRow(opened.body.document.id)).projectKind).toBe('org_knowledge')
  })

  test("a conversion still running when the note is opened does not replace the document's text", async () => {
    const stale = word('stale')
    const fresh = word('fresh')
    const made = await legacyNote(P.editor, projectA, 'slow.md', `# Slow\n\n${stale} text.\n`, { convert: false })
    const docId = (await open(P.editor, made.id)).body.document.id as string
    await writeNote(docId, `# Slow\n\n${fresh} text.\n`, P.editor)
    await until(async () => (await queuedIndexJobs(made.id)) >= 2, 'the indexing jobs of the open and of the edit')
    // the document's jobs first, then the ingest job of the old version that was still queued
    expect(await runJobs(made.id, DOCUMENT_INDEX_JOB)).toEqual(['ready', 'ready'])
    expect(await runJobs(made.id, INGEST_JOB)).toHaveLength(1)
    const text = await wholeText(made.id)
    expect(text).toContain(fresh)
    expect(text).not.toContain(stale)
    expect(await fileStatus(made.id)).toBe('ready')
  })

  test('a file, a note whose text was not stored or is too large, a deleted note, a bad id and another organisation: 409 or 404, and nothing made', async () => {
    const asFile = await legacyNote(P.editor, projectA, 'was-a-file.md', '# File\n')
    await w.t.admin`update knowledge_files set kind = 'file' where id = ${asFile.id}`
    const notFile = await open(P.editor, asFile.id)
    expect([notFile.status, notFile.body.error?.code, notFile.body.error?.details?.reason]).toEqual([409, 'conflict', 'not_a_note'])

    const unstored = await legacyNote(P.editor, projectA, 'unstored.md', '# Unstored\n')
    await w.t.admin`update objects set state = 'pending' where id = (select object_id from knowledge_versions where file_id = ${unstored.id} and version = 1)`
    expect((await open(P.editor, unstored.id)).body.error?.details?.reason).toBe('not_stored')

    const large = await legacyNote(P.editor, projectA, 'large.md', '# Large\n')
    await w.t.admin`update knowledge_versions set size_bytes = ${300 * 1024} where file_id = ${large.id}`
    expect((await open(P.editor, large.id)).body.error?.details?.reason).toBe('too_large')

    const gone = await legacyNote(P.editor, projectA, 'gone.md', '# Gone\n')
    expect(await status(P.editor, 'DELETE', file(gone.id))).toBe(204)
    expect((await open(P.editor, gone.id)).status).toBe(404)

    const other = await legacyNote(P.editor, projectA, 'other-org.md', '# Mine\n')
    expect((await open(P.outsider, other.id)).status).toBe(404)
    expect((await open(P.outsider, other.id, B)).status).toBe(404)
    expect((await open(P.member, other.id)).status).toBe(404)
    expect((await open(P.editor, Bun.randomUUIDv7())).status).toBe(404)
    expect((await open(P.editor, 'not-a-uuid' as string)).status).toBe(400)
    expect((await app.call(null as unknown as Person, 'POST', `${file(other.id)}/document`)).status).toBe(401)
    for (const id of [asFile.id, unstored.id, large.id, gone.id, other.id]) {
      expect(((await w.t.admin`select count(*)::int as n from spec_documents where name = ${noteDocumentName(id)}`) as Array<{ n: number }>)[0]!.n).toBe(0)
    }
  })
})

describe('changes to the note', () => {
  test('rename changes the title (200 characters at most); a move answers 409 note_is_document; the same name again 409 name_taken; delete takes the document with it', async () => {
    const made = await note(P.editor, projectA, 'to-rename.md', '# Rename me\n')
    const docId = made.documentId!
    const long = `${'a'.repeat(250)}.md`
    expect(await status(P.editor, 'PATCH', file(made.id), { name: long })).toBe(200)
    expect((await documentRow(docId)).title).toBe(long.slice(0, 200))
    const emoji = `${'📘'.repeat(120)}.md`
    expect(await status(P.editor, 'PATCH', file(made.id), { name: emoji })).toBe(200)
    expect((await documentRow(docId)).title).toBe(emoji)
    expect(KnowledgeNoteDocument.parse((await noteOf(P.viewer, docId)).body).document.title).toBe(emoji)

    for (const projectId of [null]) {
      const moved = await app.call(P.owner, 'PATCH', file(made.id), { projectId })
      expect([moved.status, moved.body.error?.details?.reason]).toEqual([409, 'note_is_document'])
    }
    expect((await documentRow(docId)).projectId).toBe(projectA)

    const dup = await app.call(P.editor, 'POST', notesOf(projectA), { name: emoji, markdown: '# Again\n' })
    expect([dup.status, dup.body.error?.code, dup.body.error?.details?.fileId]).toEqual([409, 'name_taken', made.id])
    // a note written before KB-3 still takes a new version under its name
    const legacy = await legacyNote(P.editor, projectA, 'legacy-dup.md', '# One\n')
    const second = await note(P.editor, projectA, 'legacy-dup.md', '# Two\n')
    expect(second).toMatchObject({ id: legacy.id, currentVersion: 2, documentId: null })

    expect(await status(P.editor, 'DELETE', file(made.id))).toBe(204)
    expect((await documentRow(docId)).deletedAt).not.toBeNull()
    expect((await noteOf(P.editor, docId)).status).toBe(404)
    expect(await status(P.editor, 'GET', `${org()}/documents/${docId}`)).toBe(404)
    await expect(ticketFor(P.editor, docId)).rejects.toMatchObject({ status: 404 })
    expect(await runJobs(made.id)).toEqual(['skipped'])
    // the name is free again: a new note with a new document
    const anew = await note(P.editor, projectA, emoji, '# New\n')
    expect(anew.id).not.toBe(made.id)
    expect(anew.documentId).not.toBe(docId)
  })
})

describe('the secret check', () => {
  test('a secret typed into a note refuses it and takes its text out of search; taken out, the note is ready again; one audit row while it stays', async () => {
    const teal = word('teal')
    const clean = `# Keys\n\nThe ${teal} service rotates keys monthly.\n`
    const made = await note(P.admin, 'org', 'keys.md', clean)
    const docId = made.documentId!
    expect(await runJobs(made.id)).toEqual(['ready'])
    const leak = `${clean}\nUse ghp_${'A1b2C3d4E5'.repeat(4)} to deploy.\n`
    await nextBucket()
    await writeNote(docId, leak, P.admin)
    await until(async () => (await queuedIndexJobs(made.id)) > 0, 'the indexing job of the leak')
    expect(await runJobs(made.id)).toEqual(['refused'])
    expect(await fileStatus(made.id)).toBe('refused')
    expect(((await w.t.admin`select 1 from knowledge_chunks where file_id = ${made.id}`) as unknown[]).length).toBe(0)
    expect(await found(P.viewer, `${teal} service`)).toEqual([])
    const refused = (await app.call(P.viewer, 'GET', file(made.id))).body.file
    expect(refused.refused).toMatchObject({ rule: expect.any(String), line: expect.any(Number) })
    // still there after another edit: no second audit row
    await nextBucket()
    await writeNote(docId, `${leak}\nAnother line.\n`, P.admin)
    await until(async () => (await queuedIndexJobs(made.id)) > 0, 'the indexing job of the second edit')
    expect(await runJobs(made.id)).toEqual(['refused'])
    const audits = (await w.t.admin`select details from audit_events where action = 'specs.knowledge.file_refused' and target_id = ${made.id}`) as Array<{ details: Record<string, unknown> }>
    expect(audits).toHaveLength(1)
    expect(JSON.stringify(audits)).not.toContain('ghp_')
    await nextBucket()
    await writeNote(docId, clean, P.admin)
    await until(async () => (await queuedIndexJobs(made.id)) > 0, 'the indexing job of the clean text')
    expect(await runJobs(made.id)).toEqual(['ready'])
    expect(await found(P.viewer, `${teal} service`)).toEqual([made.id])
    // a password next to its name is hidden in a file, and refused here like the rest
    await nextBucket()
    await writeNote(docId, `${clean}\n- Password: Hunter22-Coral!x\n`, P.admin)
    await until(async () => (await queuedIndexJobs(made.id)) > 0, 'the indexing job of the password')
    expect(await runJobs(made.id)).toEqual(['refused'])
    expect((await app.call(P.viewer, 'GET', file(made.id))).body.file.refused).toEqual({ rule: 'secret.named-password', line: 5 })
    expect(await found(P.viewer, `${teal} service`)).toEqual([])
  })
})

describe('the kill switches', () => {
  test('specs.knowledge_documents off: New note is converted by the ingest job as before, opening one without a document answers 403; notes that have one still open', async () => {
    const existing = await note(P.editor, projectA, 'before-switch.md', '# Before\n')
    await withSwitchOff('specs.knowledge_documents', async (off) => {
      const made = await note(P.editor, projectA, 'during-switch.md', '# During\n', off)
      expect(made.documentId).toBeNull()
      const jobs = (await w.t.admin`select kind from jobs where payload->>'fileId' = ${made.id} and status = 'queued'`) as Array<{ kind: string }>
      expect(jobs.map((j) => j.kind)).toEqual([INGEST_JOB])
      const refused = await off.call(P.editor, 'POST', `${file(made.id)}/document`)
      expect([refused.status, refused.body.error?.code, refused.body.error?.details?.flag]).toEqual([403, 'feature_disabled', 'specs.knowledge_documents'])
      expect((await off.call(P.viewer, 'GET', `${org()}/documents/${existing.documentId}/knowledge-note`)).status).toBe(200)
    })
  })

  test('specs.knowledge off: the indexing job waits and looks again later; on again, the note is indexed', async () => {
    const made = await note(P.editor, projectA, 'waits.md', '# Waits\n')
    knowledgeOn = false
    try {
      expect(await runJobs(made.id)).toEqual(['waiting'])
      expect(await fileStatus(made.id)).toBe('processing')
      const [waiting] = (await w.t.admin`select dedupe_key as key, run_at as "runAt" from jobs where kind = ${DOCUMENT_INDEX_JOB} and status = 'queued' and payload->>'fileId' = ${made.id}`) as Array<{ key: string; runAt: Date }>
      expect(waiting?.key).toEndWith(':wait')
      expect(waiting!.runAt.getTime()).toBeGreaterThan(w.clock.now)
    } finally {
      knowledgeOn = true
    }
    expect(await runJobs(made.id)).toEqual(['ready'])
  })
})

/** The project event stream as `who`: its status, and the events read so far (until `close()`). */
async function eventsOf(who: Person, projectId: string, orgId = A) {
  const res = await fetch(`http://127.0.0.1:${servers.public.port}${org(orgId)}/spec-projects/${projectId}/events`, { headers: { cookie: who.cookie, accept: 'text/event-stream' } })
  const events: Array<{ type: string; documentId?: string }> = []
  if (res.status !== 200 || !res.body) {
    await res.text()
    return { status: res.status, events, close: async () => undefined }
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  void (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        for (let at = buffer.indexOf('\n\n'); at >= 0; at = buffer.indexOf('\n\n')) {
          const data = buffer.slice(0, at).split('\n').find((l) => l.startsWith('data: '))
          buffer = buffer.slice(at + 2)
          if (data) events.push(JSON.parse(data.slice(6)) as { type: string; documentId?: string })
        }
      }
    } catch {
      // cancelled
    }
  })()
  return { status: res.status, events, close: async () => void (await reader.cancel().catch(() => undefined)) }
}

describe('the event stream of a note', () => {
  test("everyone who reads an organisation note hears a comment and a named version on it at once, on the organisation's knowledge project's stream; another organisation 404; the project's other routes still 404", async () => {
    const made = await note(P.admin, 'org', 'stream.md', '# Stream\n\nHeard at once.\n')
    const docId = made.documentId!
    const { projectId } = await documentRow(docId)
    const listeners = await Promise.all([P.viewer, P.member, P.owner].map((who) => eventsOf(who, projectId)))
    try {
      expect(listeners.map((l) => l.status)).toEqual([200, 200, 200])
      expect((await eventsOf(P.outsider, projectId)).status).toBe(404)
      expect((await eventsOf(P.outsider, projectId, B)).status).toBe(404)
      for (const path of ['', '/members', '/documents', '/activity', '/knowledge']) expect(await status(P.owner, 'GET', `${org()}/spec-projects/${projectId}${path}`)).toBe(404)

      const thread = await app.call(P.admin, 'POST', `${org()}/documents/${docId}/comment-threads`, { anchor: { type: 'document' }, body: 'Heard?' })
      expect(thread.status).toBe(201)
      for (const l of listeners) await until(() => l.events.some((e) => e.type === 'comment.changed' && e.documentId === docId), 'the comment on every stream')
      expect((await app.call(P.admin, 'POST', `${org()}/documents/${docId}/versions`, { name: 'Heard 📘' })).status).toBe(201)
      for (const l of listeners) await until(() => l.events.some((e) => e.type.startsWith('version.') && e.documentId === docId), 'the version on every stream')
    } finally {
      await Promise.all(listeners.map((l) => l.close()))
    }
  })

  test("a project note's comments come on its project's stream, to the project's members only", async () => {
    const made = await note(P.editor, projectA, 'project-stream.md', '# Project stream\n')
    const docId = made.documentId!
    const listener = await eventsOf(P.viewer, projectA)
    try {
      expect(listener.status).toBe(200)
      expect((await eventsOf(P.member, projectA)).status).toBe(404)
      expect((await app.call(P.editor, 'POST', `${org()}/documents/${docId}/comment-threads`, { anchor: { type: 'document' }, body: 'Seen?' })).status).toBe(201)
      await until(() => listener.events.some((e) => e.type === 'comment.changed' && e.documentId === docId), 'the comment on the project stream')
    } finally {
      await listener.close()
    }
  })
})
