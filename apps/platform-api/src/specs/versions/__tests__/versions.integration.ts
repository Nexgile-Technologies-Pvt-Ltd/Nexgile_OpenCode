/**
 * SPC-06 on PostgreSQL through a real Bun server and SPC-02's co-editing service.
 *
 * M1: the authors of automatic versions (two people typing, an agent's server change), authors kept across
 * compaction, naming the current state (idempotency, refusals, names taken), naming and renaming versions, reads and
 * downloads by every role, the project timeline, retention 200 days on (against the in-memory rules), a run stopped
 * halfway, the cap per document, the job's audit row, and a job that always fails ending dead.
 *
 * M2: compare (a 512 KB document's two far edits as two hunks, the time over HTTP, other documents and
 * organisations); restore with two editors connected (neither reconnects), undone by restoring "Before restore";
 * two restores over one revision; an approved document and a stale revision; a client offline during a restore; the
 * suggestions and comments on replaced text; a spec restored to a point in time, all or none; a restore whose room
 * another instance holds; and the restore time of a 512 KB document.
 *
 * M3: the History panel's first page of a document with 5,000 versions.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, createJobQueue, type Db } from '@nexgile/db'
import { DocumentVersion, DocumentVersionPage, DocumentVersionSummary, RestoreVersionResult, SpecRestorePreview, SpecRestoreResult, VersionCompare } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../../config.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { startWorker } from '../../../jobs/worker.ts'
import { Lifecycle } from '../../../lifecycle.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { setActiveCollabService } from '../../collab/service.ts'
import { compactDocument, loadDocument, storeUpdates } from '../../collab/persistence.ts'
import { writeDocumentVersion } from '../../collab/versions.ts'
import { commentsEnv, startComments } from '../../comments.ts'
import { createProject, createSpec, deleteSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { decideSuggestions, startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { DEFAULT_VERSION_RETENTION, prunableVersions, pruneVersions, registerVersionJobs, VERSIONS_PRUNE_JOB, type VersionFacts } from '../prune.ts'

setDefaultTimeout(30_000)

const DAY = 86_400_000
let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let service: CollabService
let collabDb: Db
let A = ''
let B = ''
let wsBase = ''
let projectId = ''
let sctx: SpecsContext
const ORIGIN = new URL(BASE).origin
/** Ana and Ben edit, Cat comments; the viewer reads; the outsider owns the other organisation. */
const P = {} as Record<'owner' | 'admin' | 'editor' | 'ana' | 'ben' | 'cat' | 'viewer' | 'outsider', Person>
let stopHooks: Array<() => void> = []

const config = (): SpecsCollabConfig => ({
  ...app.config.specsCollab,
  allowedOrigins: [ORIGIN],
  groupCommitMs: 20,
  roomUnloadMs: 200,
  materializeDebounceMs: 50,
  materializeMaxMs: 300,
  // the issue's settings, so no test waits minutes for an automatic version
  versionsAutoIdleSeconds: 1,
  versionsAutoMaxSeconds: 5,
})

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ver')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const name of ['ana', 'ben', 'cat'] as const) {
    P[name] = await w.signIn(`ver-${name}-${run}@a.test`)
    await addMember(w, A, P[name], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Versions', key: 'VER', description: 'SPC-06', visibility: 'private' })
      projectId = project.id
      await putMember(tx, sctx, actor, project.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.ana.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.ben.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.cat.userId, 'commenter')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
    },
    { userId: P.owner.userId },
  )
  collabDb = await createDb({ url: w.t.url, env: 'test', poolMax: 8, acquireTimeoutMs: 3000, statementTimeoutMs: 5000 })
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({ db: collabDb, config: config(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
  // main.ts: outdated suggestions and orphaned comments after each new revision (M2: what a restore does to them)
  stopHooks = [startSuggestions(suggestionsEnv(w.deps)), startComments(commentsEnv(w.deps))]
}, 120_000)

afterAll(async () => {
  for (const stop of stopHooks) stop()
  for (const p of providers) p.destroy()
  await service?.close()
  servers?.forceClose()
  await collabDb?.close()
  // no version name or document text is ever written to a log line
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  for (const t of secretTexts) expect(logs.includes(t)).toBe(false)
  await w?.close()
}, 60_000)

// the per-person naming limit unused at the start of every test: two windows on, so the sliding window holds nothing
beforeEach(() => {
  w.clock.now += 121_000
})

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(20)
  }
}

/** Names and texts (afterAll: none is in a log line). */
const secretTexts: string[] = []
const kept = (text: string) => (secretTexts.push(text), text)

interface Doc {
  id: string
  kind: SpecDocumentKind
  specId: string
}

let specs = 0
async function newDoc(body: string): Promise<Doc> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, actor, projectId, { name: `Spec ${++specs}`, type: 'feature', description: 'SPC-06', markdown: { design: `# Design\n\n${body}\n` } })
      const d = made.documents.find((x) => x.kind === 'design') ?? made.documents[0]!
      return { id: d.id, kind: d.kind as SpecDocumentKind, specId: made.spec.id }
    },
    { userId: P.owner.userId },
  )
}

const versionsPath = (documentId: string, orgId = A) => `/api/v1/orgs/${orgId}/documents/${documentId}/versions`
const versionPath = (versionId: string, orgId = A) => `/api/v1/orgs/${orgId}/document-versions/${versionId}`
const scalar = async (q: Promise<unknown>) => ((await q) as Array<{ n: number }>)[0]?.n ?? 0
const sorted = (ids: string[]) => [...ids].sort()

async function history(who: Person, doc: Doc, query = ''): Promise<DocumentVersionSummary[]> {
  const res = await w.call(who, 'GET', `${versionsPath(doc.id)}${query}`)
  expect(res.status).toBe(200)
  return DocumentVersionPage.parse(res.body).items
}
const versionCount = (doc: Doc) => scalar(w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${doc.id}`)
const verbsOf = async (versionId: string) => ((await w.t.admin`select verb from spec_activity where object_id = ${versionId} order by id`) as Array<{ verb: string }>).map((r) => r.verb)

async function ticketFor(who: Person, documentId: string): Promise<CollabTicket> {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/collab-ticket`)
  if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
  return res.body
}

const providers: CollabProvider[] = []
/**
 * A connected provider of `who` on `doc` (on instance one, or `base`); `ydoc` starts it from a document the test
 * already holds (a client back online), and `sockets` counts the sockets it opens.
 */
async function connect(who: Person, doc: Doc, opts: { base?: string; ydoc?: Y.Doc; sockets?: { n: number } } = {}): Promise<CollabProvider> {
  const p = createCollabProvider({
    documentId: doc.id,
    doc: opts.ydoc ?? new Y.Doc(),
    kind: doc.kind,
    getTicket: () => ticketFor(who, doc.id),
    createSocket: (url) => {
      if (opts.sockets) opts.sockets.n++
      return new WebSocket(url.replace('ws://localhost:8080', opts.base ?? wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket
    },
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  await until(() => (p.status() === 'synced' || p.status() === 'read-only') && yjsAdapter.toMarkdown(p.doc(), doc.kind).trim() !== '', 'synced')
  return p
}

/** Types `text` at the end of the document's last paragraph. */
function type(p: CollabProvider, doc: Doc, text: string): void {
  yjsAdapter.edit(p.doc(), doc.kind, (tr) => tr.insertText(text, tr.doc.content.size - 1), 'typing')
}

describe('authors of automatic versions', () => {
  test('two people edit, stop, edit again: each burst has its version with its authors; an agent change shows its badge (AC1)', async () => {
    const doc = await newDoc('Lockout after five failed attempts.')
    const ana = await connect(P.ana, doc)
    const ben = await connect(P.ben, doc)
    // the versions each step adds (the starter version's time is the test clock's, ahead of the database's)
    const seen = new Set((await history(P.viewer, doc)).map((v) => v.id))
    const next = async (what: string): Promise<DocumentVersionSummary> => {
      let added: DocumentVersionSummary[] = []
      await until(async () => (added = (await history(P.viewer, doc)).filter((v) => !seen.has(v.id))).length > 0, what)
      expect(added).toHaveLength(1)
      seen.add(added[0]!.id)
      return added[0]!
    }
    type(ana, doc, ' Ana was here.')
    type(ben, doc, ' Ben too.')
    const first = await next('the first automatic version')
    expect(first).toMatchObject({ kind: 'auto', name: null, sources: [] })
    expect(sorted(first.authors.map((a) => a.id))).toEqual(sorted([P.ana.userId, P.ben.userId]))
    expect(first.revision).toBeGreaterThan(0)
    // the next burst is Ana's alone
    type(ana, doc, ' Again.')
    const second = await next('the second automatic version')
    expect(second.authors.map((a) => a.id)).toEqual([P.ana.userId])
    // an agent's change through SPC-02's server changes: the next version carries the agent badge and its person
    await applyServerChange(A, doc.id, { kind: 'agent', actorUserId: P.owner.userId, ref: 'run-1' }, ({ doc: d, adapter, kind }) =>
      adapter.edit(d, kind, (tr) => tr.insertText(' Agent text.', tr.doc.content.size - 1), 'agent'),
    )
    const third = await next('the version after the agent change')
    expect(third).toMatchObject({ kind: 'auto', sources: ['agent'] })
    expect(third.authors.map((a) => a.id)).toEqual([P.owner.userId])
    // the document's lists are empty again once a version holds them
    const [lists] = (await w.t.admin`select authors_since_version::text[] as a, sources_since_version as s from spec_documents where id = ${doc.id}`) as Array<{ a: string[]; s: string[] }>
    expect(lists).toEqual({ a: [], s: [] })
  })

  test('after 600 updates and a compaction, the next version still lists everyone who changed the document (AC2)', async () => {
    const doc = await newDoc('Compaction keeps authors.')
    const loaded = await loadDocument(collabDb, A, doc.id)
    const local = new Y.Doc()
    Y.applyUpdate(local, loaded!.snapshot.state)
    const updates: Uint8Array[] = []
    local.on('update', (u: Uint8Array) => updates.push(u))
    const people = [P.ana, P.ben, P.editor]
    const batch = []
    for (let i = 0; i < 600; i++) {
      yjsAdapter.edit(local, doc.kind, (tr) => tr.insertText(String(i % 10), tr.doc.content.size - 1), 'typing')
      batch.push({ update: updates[updates.length - 1]!, actorUserId: people[i % 3]!.userId, source: 'person' as const })
    }
    // one person's updates through an agent server change too
    yjsAdapter.edit(local, doc.kind, (tr) => tr.insertText('!', tr.doc.content.size - 1), 'agent')
    batch.push({ update: updates[updates.length - 1]!, actorUserId: P.owner.userId, source: 'server' as const, sourceRef: { kind: 'import', ref: 'repo' } })
    const stored = await storeUpdates(collabDb, A, doc.id, batch, [])
    expect(stored.stored).toBe(true)
    const compacted = await compactDocument(collabDb, A, doc.id)
    expect(compacted?.compacted).toBe(601)
    // the updates are gone, the people are not
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_document_updates where document_id = ${doc.id}`)).toBe(0)
    const [lists] = (await w.t.admin`select authors_since_version::text[] as a, sources_since_version as s, authors_upto_update_id::text as upto from spec_documents where id = ${doc.id}`) as Array<{ a: string[]; s: string[]; upto: string }>
    expect(sorted(lists!.a)).toEqual(sorted([P.ana.userId, P.ben.userId, P.editor.userId, P.owner.userId]))
    expect(lists!.s).toEqual(['import'])
    expect(BigInt(lists!.upto)).toBe(compacted!.uptoUpdateId)
    const written = await w.t.db.withOrg(A, (tx) => writeDocumentVersion(tx, doc.id, { kind: 'auto' }, { audit: w.deps.auditSink, maxDocumentBytes: 524_288 }))
    const [version] = (await w.t.admin`select authors::text[] as authors, sources, revision::int as revision, size_bytes as size, octet_length(markdown) as bytes from spec_document_versions where id = ${written.versionId}`) as Array<{
      authors: string[]
      sources: string[]
      revision: number
      size: number
      bytes: number
    }>
    expect(sorted(version!.authors)).toEqual(sorted([P.ana.userId, P.ben.userId, P.editor.userId, P.owner.userId]))
    expect(version!.sources).toEqual(['import'])
    expect(version!.revision).toBe(written.revision)
    expect(version!.size).toBe(version!.bytes)
  })
})

describe('naming and renaming', () => {
  test('Name current version makes a named version once per Idempotency-Key; the refusals (AC14, AC12)', async () => {
    const doc = await newDoc('Name me.')
    const name = kept('Shared with the client')
    const key = { 'Idempotency-Key': `name-${Date.now()}` }
    const made = await w.call(P.editor, 'POST', versionsPath(doc.id), { name }, key)
    expect(made.status).toBe(201)
    const version = DocumentVersionSummary.parse(made.body)
    expect(version).toMatchObject({ kind: 'named', name, createdBy: P.editor.userId, namedBy: P.editor.userId, documentId: doc.id, specId: doc.specId, projectId })
    const [row] = (await w.t.admin`select revision::int as revision, octet_length(markdown) as bytes from spec_documents where id = ${doc.id}`) as Array<{ revision: number; bytes: number }>
    expect(version.revision).toBe(row!.revision)
    expect(version.sizeBytes).toBe(row!.bytes)
    const count = await versionCount(doc)
    const again = await w.call(P.editor, 'POST', versionsPath(doc.id), { name }, key)
    expect(again.status).toBe(201)
    expect(again.body.id).toBe(version.id)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(await versionCount(doc)).toBe(count)
    expect(await verbsOf(version.id)).toEqual(['specs.version.named'])
    // refusals change nothing
    expect((await w.call(null, 'POST', versionsPath(doc.id), { name: 'Signed out' })).status).toBe(401)
    expect((await w.call(P.editor, 'POST', versionsPath(doc.id), { name: 'x'.repeat(101) })).status).toBe(400)
    expect((await w.call(P.cat, 'POST', versionsPath(doc.id), { name: 'Commenter' })).status).toBe(403)
    expect((await w.call(P.viewer, 'POST', versionsPath(doc.id), { name: 'Viewer' })).status).toBe(403)
    expect((await w.call(P.outsider, 'POST', versionsPath(doc.id), { name: 'Outsider' })).status).toBe(404)
    const taken = await w.call(P.ana, 'POST', versionsPath(doc.id), { name })
    expect(taken.status).toBe(409)
    expect(taken.body.error).toMatchObject({ code: 'name_taken', details: { name } })
    expect(await versionCount(doc)).toBe(count)
  })

  test('any version can be named, renamed and unnamed; each is its own activity and audit row', async () => {
    const doc = await newDoc('Rename me.')
    const p = await connect(P.ana, doc)
    const start = await versionCount(doc)
    type(p, doc, ' An automatic one.')
    await until(async () => (await versionCount(doc)) > start, 'an automatic version')
    const [auto] = await history(P.ana, doc)
    expect(auto!.kind).toBe('auto')
    const named = await w.call(P.ana, 'PATCH', versionPath(auto!.id), { name: kept('Before cleanup') })
    expect(named.status).toBe(200)
    expect(named.body).toMatchObject({ id: auto!.id, kind: 'auto', name: 'Before cleanup', namedBy: P.ana.userId })
    const renamed = await w.call(P.editor, 'PATCH', versionPath(auto!.id), { name: kept('After cleanup') })
    expect(renamed.body).toMatchObject({ name: 'After cleanup', namedBy: P.editor.userId })
    // the same name again changes nothing
    expect((await w.call(P.editor, 'PATCH', versionPath(auto!.id), { name: 'After cleanup' })).status).toBe(200)
    const unnamed = await w.call(P.editor, 'PATCH', versionPath(auto!.id), { name: null })
    expect(unnamed.body).toMatchObject({ name: null, namedBy: null, namedAt: null })
    expect(await verbsOf(auto!.id)).toEqual(['specs.version.named', 'specs.version.renamed', 'specs.version.unnamed'])
    const audit = (await w.t.admin`select action, details from audit_events where org_id = ${A} and target_id = ${auto!.id} order by occurred_at, id`) as Array<{ action: string; details: Record<string, unknown> }>
    expect(audit.map((a) => a.action)).toEqual(['specs.version.named', 'specs.version.renamed', 'specs.version.unnamed'])
    expect(audit[0]!.details).toEqual({ project_id: projectId, document_id: doc.id, kind: 'auto', revision: auto!.revision, name_chars: 'Before cleanup'.length })
    // a hundred emojis are a hundred characters, also where the length is written down
    expect((await w.call(P.editor, 'PATCH', versionPath(auto!.id), { name: '🎉'.repeat(100) })).body).toMatchObject({ name: '🎉'.repeat(100) })
    // a commenter and a viewer may not; another organisation's id is not found
    expect((await w.call(P.cat, 'PATCH', versionPath(auto!.id), { name: 'No' })).status).toBe(403)
    expect((await w.call(P.viewer, 'PATCH', versionPath(auto!.id), { name: 'No' })).status).toBe(403)
    expect((await w.call(P.outsider, 'PATCH', versionPath(auto!.id, B), { name: 'No' })).status).toBe(404)
  })

  test('the 31st name or rename in a minute is 429 with Retry-After', async () => {
    const doc = await newDoc('Many names.')
    const first = await w.call(P.editor, 'POST', versionsPath(doc.id), { name: 'n0' })
    expect(first.status).toBe(201)
    for (let i = 1; i < 30; i++) expect((await w.call(P.editor, 'PATCH', versionPath(first.body.id), { name: `n${i}` })).status).toBe(200)
    const refused = await w.call(P.editor, 'PATCH', versionPath(first.body.id), { name: 'n30' })
    expect(refused.status).toBe(429)
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
    // someone else is not limited by it
    expect((await w.call(P.ana, 'PATCH', versionPath(first.body.id), { name: 'by Ana' })).status).toBe(200)
  })
})

describe('reading versions', () => {
  test('a viewer lists, reads and downloads; the file is the version byte for byte, never shown as a page (AC6, AC16)', async () => {
    const body = kept('Ünïcödé text — 🔐 and a <script>alert(1)</script> tag.')
    const doc = await newDoc(body)
    const made = await w.call(P.editor, 'POST', versionsPath(doc.id), { name: 'For download' })
    const id = made.body.id as string
    const listed = await history(P.viewer, doc, '?named=true')
    expect(listed.map((v) => v.id)).toContain(id)
    expect(listed.every((v) => v.name !== null)).toBe(true)
    const got = await w.call(P.viewer, 'GET', versionPath(id))
    expect(got.status).toBe(200)
    const version = DocumentVersion.parse(got.body)
    const [stored] = (await w.t.admin`select markdown, markdown_sha256 as sha from spec_document_versions where id = ${id}`) as Array<{ markdown: string; sha: string }>
    expect(version.markdown).toBe(stored!.markdown)
    expect(version.markdownSha256).toBe(stored!.sha)
    expect(version.markdown).toContain(body)
    const file = await w.call(P.viewer, 'GET', `${versionPath(id)}/download`)
    expect(file.status).toBe(200)
    expect(file.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(file.headers.get('x-content-type-options')).toBe('nosniff')
    const called = `spec-\\d+-design-${version.name!.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}-${version.createdAt.slice(0, 10)}-${version.createdAt.slice(11, 13)}${version.createdAt.slice(14, 16)}\\.md`
    expect(file.headers.get('content-disposition')).toMatch(new RegExp(`^attachment; filename="${called}"; filename\\*=UTF-8''${called}$`))
    expect(file.text).toBe(stored!.markdown)
    // signed out 401; another organisation's id 404 on get and download, from either organisation's path
    expect((await w.call(null, 'GET', versionPath(id))).status).toBe(401)
    for (const path of [versionPath(id, B), `${versionPath(id, B)}/download`]) expect((await w.call(P.outsider, 'GET', path)).status).toBe(404)
    for (const path of [versionPath(id), `${versionPath(id)}/download`]) expect((await w.call(P.outsider, 'GET', path)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', versionsPath(doc.id))).status).toBe(404)
  })

  test('pages are newest first, filtered by kind and name, with cursors', async () => {
    const doc = await newDoc('Pages.')
    for (let i = 0; i < 5; i++) expect((await w.call(P.editor, 'POST', versionsPath(doc.id), { name: `page ${i}` })).status).toBe(201)
    const all = await history(P.viewer, doc)
    expect(all.length).toBeGreaterThanOrEqual(5)
    const times = all.map((v) => v.createdAt)
    expect([...times].sort().reverse()).toEqual(times)
    const first = await w.call(P.viewer, 'GET', `${versionsPath(doc.id)}?kind=named&limit=2`)
    expect(first.body.items.map((v: DocumentVersionSummary) => v.name)).toEqual(['page 4', 'page 3'])
    const second = await w.call(P.viewer, 'GET', `${versionsPath(doc.id)}?kind=named&limit=2&cursor=${first.body.nextCursor}`)
    expect(second.body.items.map((v: DocumentVersionSummary) => v.name)).toEqual(['page 2', 'page 1'])
    expect((await w.call(P.viewer, 'GET', `${versionsPath(doc.id)}?cursor=nope`)).status).toBe(400)
  })

  test("the project timeline holds every readable document's versions, by spec, document, person, kind and time", async () => {
    const one = await newDoc('Timeline one.')
    const two = await newDoc('Timeline two.')
    const a = (await w.call(P.ana, 'POST', versionsPath(one.id), { name: 'tl-a' })).body as DocumentVersionSummary
    const b = (await w.call(P.ben, 'POST', versionsPath(two.id), { name: 'tl-b' })).body as DocumentVersionSummary
    const path = `/api/v1/orgs/${A}/spec-projects/${projectId}/versions`
    const ids = async (query: string, who: Person = P.viewer) => {
      const res = await w.call(who, 'GET', `${path}${query}`)
      expect(res.status).toBe(200)
      return DocumentVersionPage.parse(res.body).items.map((v) => v.id)
    }
    expect((await ids('?kind=named&limit=100')).slice(0, 2)).toEqual([b.id, a.id])
    expect(await ids(`?documentId=${one.id}&kind=named`)).toEqual([a.id])
    expect(await ids(`?specId=${two.specId}&kind=named`)).toEqual([b.id])
    expect(await ids(`?userId=${P.ana.userId}&kind=named&since=${a.createdAt}`)).toEqual([a.id])
    expect(await ids(`?kind=named&since=${a.createdAt}&until=${b.createdAt}`)).toEqual([a.id])
    // a deleted spec's documents leave the timeline; another organisation's person gets 404
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, two.specId), { userId: P.owner.userId })
    expect(await ids(`?kind=named&since=${a.createdAt}`)).toEqual([a.id])
    expect((await w.call(P.outsider, 'GET', path)).status).toBe(404)
    expect((await w.call(P.viewer, 'GET', versionPath(b.id))).status).toBe(404)
  })

  test("a document with 5,000 versions: the History panel's first page answers in under 300 ms at the 95th percentile", async () => {
    const doc = await newDoc('Five thousand.')
    const md = '# Design\n\nFive thousand.\n'
    await w.t.admin`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, markdown, markdown_sha256, size_bytes, revision, created_at, authors, sources)
      select gen_random_uuid(), ${A}, ${doc.id}, ${projectId},
             case when i % 20 = 0 then 'named' else 'auto' end, case when i % 20 = 0 then 'n-' || i else null end,
             ${md}, ${sha256(md)}, ${Buffer.byteLength(md)}, i, ${new Date(w.clock.now)}::timestamptz - make_interval(mins => i),
             array[${P.ana.userId}::uuid, ${P.ben.userId}::uuid], array['agent']
      from generate_series(1, 5000) as i`
    expect(await versionCount(doc)).toBeGreaterThanOrEqual(5000)
    for (const query of ['?limit=50', '?limit=50&named=true']) {
      const times: number[] = []
      let items: DocumentVersionSummary[] = []
      for (let i = 0; i < 21; i++) {
        const t = performance.now()
        items = await history(P.viewer, doc, query)
        times.push(performance.now() - t)
      }
      expect(items).toHaveLength(50)
      // the newest row is the version the spec was created with, which has no authors; the rest are the rows inserted above
      const inserted = items.filter((v) => v.authors.length > 0)
      expect(inserted.length).toBeGreaterThanOrEqual(49)
      expect(inserted[0]!.authors.map((a) => a.id)).toEqual([P.ana.userId, P.ben.userId])
      if (query.includes('named')) expect(items.every((v) => v.name !== null)).toBe(true)
      times.splice(0, 1)
      times.sort((a, b) => a - b)
      const p95 = times[Math.ceil(times.length * 0.95) - 1]!
      console.log(`[SPC-06] first page (${query}) of a document with 5,000 versions over HTTP: median ${times[10]!.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`)
      expect(p95).toBeLessThan(300)
    }
  }, 120_000)
})

describe('retention (specs.versions.prune)', () => {
  const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

  /** `count` versions of a new document spread over the 200 days after `base`, mostly unnamed `auto`; returns their facts. */
  async function seed(count: number, base: number, seedValue: number, spreadMs = 200 * DAY): Promise<{ doc: Doc; facts: VersionFacts[] }> {
    const doc = await newDoc(`Retention ${seedValue}.`)
    let s = seedValue
    const random = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32)
    const facts: VersionFacts[] = []
    const rows: Array<Record<string, unknown>> = []
    for (let i = 0; i < count; i++) {
      const r = random()
      const kind = r < 0.85 ? 'auto' : r < 0.88 ? 'named' : r < 0.91 ? 'approval' : r < 0.94 ? 'import' : r < 0.97 ? 'export' : 'restore'
      const named = kind === 'named' || (kind === 'auto' && random() < 0.03)
      const id = Bun.randomUUIDv7()
      const createdAt = new Date(base + Math.floor(random() * spreadMs))
      const restoredFrom = kind === 'restore' && facts.length > 0 ? facts[Math.floor(random() * facts.length)]!.id : null
      facts.push({ id, documentId: doc.id, kind, named, createdAt, restoredFromVersionId: restoredFrom })
      rows.push({ id, kind, name: named ? `n-${i}` : null, created_at: createdAt, restored_from_version_id: restoredFrom })
    }
    for (const r of rows) {
      const md = `# v ${r.id}\n`
      await w.t.admin`
        insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, state, markdown, markdown_sha256, created_at, restored_from_version_id, revision, size_bytes)
        values (${r.id}, ${A}, ${doc.id}, ${projectId}, ${r.kind}, ${r.name}, ${new Uint8Array([1, 2, 3])}, ${md}, ${sha(md)}, ${r.created_at}, ${r.restored_from_version_id}::uuid, 1, ${md.length})`
    }
    return { doc, facts }
  }
  const remaining = async (doc: Doc) => ((await w.t.admin`select id::text as id from spec_document_versions where document_id = ${doc.id} order by id`) as Array<{ id: string }>).map((r) => r.id)
  const allFacts = async (): Promise<VersionFacts[]> =>
    (await w.t.admin`select id::text as id, document_id::text as "documentId", kind, name is not null as named, created_at as "createdAt", restored_from_version_id::text as "restoredFromVersionId" from spec_document_versions`) as VersionFacts[]
  const factsOf = async (doc: Doc): Promise<VersionFacts[]> =>
    (
      (await w.t.admin`select id::text as id, kind, name is not null as named, created_at as "createdAt", restored_from_version_id::text as "restoredFromVersionId" from spec_document_versions where document_id = ${doc.id}`) as Array<
        Omit<VersionFacts, 'documentId'>
      >
    ).map((r) => ({ ...r, documentId: doc.id }))

  test('200 days on: named and non-auto versions stay, one unnamed auto per day past 90 days, exactly the rules (AC3)', async () => {
    const base = Date.now()
    const { doc } = await seed(2500, base, 11)
    // a version named through the route now is kept too
    const named = (await w.call(P.editor, 'POST', versionsPath(doc.id), { name: 'Keep me' })).body as DocumentVersionSummary
    const now = new Date(base + 200 * DAY)
    const before = await factsOf(doc)
    const expected = prunableVersions(before, now)
    expect(expected.size).toBeGreaterThan(500)
    const out = await pruneVersions(w.t.db, now)
    expect(out.deleted).toBeGreaterThanOrEqual(expected.size)
    expect(await remaining(doc)).toEqual(before.map((v) => v.id).filter((id) => !expected.has(id)).sort())
    const left = await factsOf(doc)
    expect(left.some((v) => v.id === named.id)).toBe(true)
    for (const kind of ['named', 'approval', 'import', 'export', 'restore']) expect(left.filter((v) => v.kind === kind)).toHaveLength(before.filter((v) => v.kind === kind).length)
    const oldAuto = left.filter((v) => v.kind === 'auto' && !v.named && now.getTime() - v.createdAt.getTime() > 90 * DAY && !left.some((o) => o.restoredFromVersionId === v.id))
    const perDay = new Map<number, number>()
    for (const v of oldAuto) perDay.set(Math.floor(v.createdAt.getTime() / DAY), (perDay.get(Math.floor(v.createdAt.getTime() / DAY)) ?? 0) + 1)
    expect([...perDay.values()].every((n) => n === 1)).toBe(true)
    // unnamed auto versions older than 30 days keep their Markdown and lose their editing state
    const states = (await w.t.admin`select count(*) filter (where state is not null)::int as with_state, count(*) filter (where markdown <> '')::int as with_text, count(*)::int as n
      from spec_document_versions where document_id = ${doc.id} and kind = 'auto' and name is null and created_at < ${new Date(now.getTime() - 30 * DAY)}`) as Array<{ with_state: number; with_text: number; n: number }>
    expect(states[0]).toEqual({ with_state: 0, with_text: states[0]!.n, n: states[0]!.n })
    // a second run deletes nothing more
    const again = await pruneVersions(w.t.db, now)
    expect(await remaining(doc)).toEqual(before.map((v) => v.id).filter((id) => !expected.has(id)).sort())
    expect(again.orgs.get(A)?.deleted ?? 0).toBe(0)
  }, 120_000)

  test("when 90 days ago falls in a day's first hour, the day's part before it and the hour after it each keep their newest", async () => {
    const doc = await newDoc('Boundary.')
    // 90 days before `now` is 00:30 UTC: 00:10 and 00:20 are in the daily part, 00:40 and 00:50 in the hourly part
    const at = (minutes: number) => new Date(Date.UTC(2026, 0, 15, 0, minutes))
    const now = new Date(at(30).getTime() + 90 * DAY)
    const ids: string[] = []
    for (const minutes of [10, 20, 40, 50]) {
      const id = Bun.randomUUIDv7()
      ids.push(id)
      const md = `# at ${minutes}\n`
      await w.t.admin`
        insert into spec_document_versions (id, org_id, document_id, project_id, kind, state, markdown, markdown_sha256, created_at, revision, size_bytes)
        values (${id}, ${A}, ${doc.id}, ${projectId}, 'auto', ${new Uint8Array([1, 2, 3])}, ${md}, ${sha(md)}, ${at(minutes)}, 1, ${md.length})`
    }
    const before = await factsOf(doc)
    const doomed = [ids[0]!, ids[2]!].sort()
    expect([...prunableVersions(before, now)].sort()).toEqual(doomed)
    await pruneVersions(w.t.db, now)
    expect(await remaining(doc)).toEqual(before.map((v) => v.id).filter((id) => !doomed.includes(id)).sort())
  })

  test('a run stopped after its first batch and run again deletes exactly what the rules select, no more (AC15)', async () => {
    const base = Date.now() + 1000 * DAY
    await seed(1200, base, 23)
    const now = new Date(base + 200 * DAY)
    // every version of the test database: the run crosses documents and organisations
    const before = await allFacts()
    const expected = prunableVersions(before, now)
    expect(expected.size).toBeGreaterThan(200)
    let batches = 0
    const stopped = await pruneVersions(w.t.db, now, {
      batch: 100,
      afterBatch: (deleted) => {
        expect(deleted).toBe(100)
        if (++batches === 1) throw new Error('the job was stopped')
      },
    }).catch((e: Error) => e)
    expect(stopped).toBeInstanceOf(Error)
    const half = new Set((await allFacts()).map((v) => v.id))
    const gone = before.filter((v) => !half.has(v.id))
    expect(gone).toHaveLength(100)
    expect(gone.every((v) => expected.has(v.id))).toBe(true)
    await pruneVersions(w.t.db, now, { batch: 100 })
    expect((await allFacts()).map((v) => v.id).sort()).toEqual(before.map((v) => v.id).filter((id) => !expected.has(id)).sort())
  }, 120_000)

  test('past SPECS_MAX_VERSIONS_PER_DOCUMENT the oldest prunable versions go first, whatever their age', async () => {
    const base = Date.now() + 2000 * DAY
    const { doc } = await seed(80, base, 31, 3 * DAY)
    const now = new Date(base + 4 * DAY)
    const cfg = { ...DEFAULT_VERSION_RETENTION, maxPerDocument: 50 }
    const before = await factsOf(doc)
    const expected = prunableVersions(before, now, cfg)
    expect(expected.size).toBeGreaterThan(0)
    await pruneVersions(w.t.db, now, { config: cfg })
    const left = await remaining(doc)
    expect(left).toEqual(before.map((v) => v.id).filter((id) => !expected.has(id)).sort())
    expect(left.length).toBeLessThanOrEqual(Math.max(50, before.filter((v) => v.kind !== 'auto' || v.named).length + 1))
  })

  test('the job writes one audit row and log line per organisation, with counts and bytes, never text', async () => {
    const base = Date.now() + 3000 * DAY
    await seed(300, base, 41)
    const registry = new JobRegistry()
    const pruned = { n: 0 }
    registerVersionJobs(registry, { config: DEFAULT_VERSION_RETENTION, auditSink: w.deps.auditSink, metrics: { pruned: { inc: (_l?: unknown, n = 1) => void (pruned.n += n) } } })
    const def = registry.get(VERSIONS_PRUNE_JOB)!
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const queue = createJobQueue(w.t.db)
    const ctx: JobContext = { jobId: 'j', kind: VERSIONS_PRUNE_JOB, orgId: null, attempt: 1, maxAttempts: 3, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(base + 200 * DAY) }
    const audited = async () => (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.versions.pruned' order by occurred_at, id`) as Array<{ details: Record<string, number> }>
    const earlier = (await audited()).length
    await def.handler({}, ctx)
    expect(pruned.n).toBeGreaterThan(0)
    const rows = (await audited()).slice(earlier)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.details.deleted).toBeGreaterThan(0)
    expect(Object.keys(rows[0]!.details).sort()).toEqual(['bytes_freed', 'deleted', 'states_dropped', 'version_bytes', 'versions'])
    const line = log.lines.find((l) => l.includes('"event":"specs.versions.pruned"') && l.includes(A))
    expect(line).toBeDefined()
    expect(line).not.toContain('# v ')
  }, 120_000)

  test('a prune job that fails on every attempt ends dead and raises jobs_dead_total{kind="specs.versions.prune"}', async () => {
    const registry = new JobRegistry()
    let calls = 0
    registerVersionJobs(registry, {
      config: DEFAULT_VERSION_RETENTION,
      auditSink: w.deps.auditSink,
      prune: async () => {
        calls++
        throw new Error('the database refused on purpose')
      },
    })
    const metrics = new MetricsRegistry()
    const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
    const worker = startWorker({ logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 20, concurrency: 1, lockSeconds: 30 }, registry, metrics })
    try {
      const deadline = Date.now() + 15_000
      let row: { status: string; attempts: number } | undefined
      // the run the worker's schedule enqueues; each retry brought forward instead of waiting for the backoff
      while (Date.now() < deadline) {
        ;[row] = (await w.t.admin`select status, attempts from jobs where kind = ${VERSIONS_PRUNE_JOB}`) as Array<{ status: string; attempts: number }>
        if (row?.status === 'dead') break
        if (row?.status === 'failed') await w.t.admin`update jobs set run_at = now() where kind = ${VERSIONS_PRUNE_JOB} and status = 'failed'`
        await Bun.sleep(20)
      }
      expect(row).toEqual({ status: 'dead', attempts: 3 })
    } finally {
      await worker.stop()
    }
    expect(calls).toBe(3)
    expect(metrics.render()).toContain(`jobs_dead_total{kind="${VERSIONS_PRUNE_JOB}"} 1`)
  }, 30_000)
})

// ── M2: compare and restore ──────────────────────────────────────────────────

const textOf = (p: CollabProvider, doc: Doc) => yjsAdapter.toMarkdown(p.doc(), doc.kind)
const copyOf = async (documentId: string) =>
  ((await w.t.admin`select markdown, markdown_sha256 as sha, revision::int as revision from spec_documents where id = ${documentId}`) as Array<{ markdown: string; sha: string; revision: number }>)[0]!
const versionRow = async (id: string) =>
  (
    (await w.t.admin`select kind, name, markdown, markdown_sha256 as sha, restored_from_version_id::text as "restoredFrom", authors::text[] as authors from spec_document_versions where id = ${id}`) as Array<{
      kind: string
      name: string | null
      markdown: string
      sha: string
      restoredFrom: string | null
      authors: string[]
    }>
  )[0]!
const nameNow = async (who: Person, doc: Doc, name: string) => {
  const res = await w.call(who, 'POST', versionsPath(doc.id), { name })
  expect(res.status).toBe(201)
  return res.body as DocumentVersionSummary
}
const restore = async (who: Person, versionId: string, revision: number, orgId = A) => w.call(who, 'POST', `${versionPath(versionId, orgId)}/restore`, { revision })
/** Waits until the document's Markdown copy holds `text` (the room materializes 50 ms after a change here). */
const copyHolds = (doc: Doc, text: string) => until(async () => (await copyOf(doc.id)).markdown.includes(text), `the copy holding ${JSON.stringify(text)}`)
/** The position at the end of the document's `n`th top-level block (0 is the title). */
const endOfBlock = (d: { child(i: number): { nodeSize: number } }, n: number) => {
  let pos = 0
  for (let i = 0; i < n; i++) pos += d.child(i).nodeSize
  return pos + d.child(n).nodeSize - 1
}
const sha256 = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

describe('compare (M2)', () => {
  test('a 512 KB document with two edits 8,000 lines apart: two hunks, under 300 ms at the 95th percentile over HTTP (AC4)', async () => {
    const doc = await newDoc('Compare me.')
    const paras: string[] = []
    for (let i = 0; paras.join('\n\n').length < 510_000; i++) paras.push(`Requirement ${i}: the system keeps this line as written, with a reason and a test.`)
    const from = `# Design\n\n${paras.join('\n\n')}\n`
    const changed = [...paras]
    changed[50] = 'Requirement 50 was rewritten.'
    changed[50 + 4000] = 'Requirement 4050 was rewritten.'
    const to = `# Design\n\n${changed.join('\n\n')}\n`
    expect(Buffer.byteLength(from)).toBeGreaterThan(510_000)
    expect(Buffer.byteLength(from)).toBeLessThanOrEqual(524_288)
    const ids: string[] = []
    for (const md of [from, to]) {
      const id = Bun.randomUUIDv7()
      ids.push(id)
      await w.t.admin`
        insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, markdown, markdown_sha256, size_bytes, revision)
        values (${id}, ${A}, ${doc.id}, ${projectId}, 'named', ${`big-${id}`}, ${md}, ${sha256(md)}, ${Buffer.byteLength(md)}, 1)`
    }
    const times: number[] = []
    let body: VersionCompare | null = null
    for (let i = 0; i < 21; i++) {
      const t = performance.now()
      const res = await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/documents/${doc.id}/compare?from=${ids[0]}&to=${ids[1]}`)
      times.push(performance.now() - t)
      expect(res.status).toBe(200)
      body = VersionCompare.parse(res.body)
    }
    expect(body!.hunks).toHaveLength(2)
    expect(body!.hunks[1]!.from.startLine - body!.hunks[0]!.from.startLine).toBe(8000)
    expect(body!.stats).toEqual({ addedLines: 0, removedLines: 0, changedLines: 2, changedBlocks: 2 })
    expect(body!.from).toMatchObject({ versionId: ids[0], kind: 'named' })
    times.splice(0, 1)
    times.sort((a, b) => a - b)
    const p95 = times[Math.ceil(times.length * 0.95) - 1]!
    console.log(`[SPC-06] compare of a ${Buffer.byteLength(from)} byte document over HTTP: median ${times[10]!.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`)
    expect(p95).toBeLessThan(300)
  }, 120_000)

  test('a version with the current text; another document, another organisation and the rate limit', async () => {
    const doc = await newDoc('Compare with current.')
    const v = await nameNow(P.editor, doc, 'Compared')
    const other = await newDoc('Another document.')
    const otherVersion = await nameNow(P.editor, other, 'Other')
    const path = (from: string, to: string, documentId = doc.id, orgId = A) => `/api/v1/orgs/${orgId}/documents/${documentId}/compare?from=${from}&to=${to}`
    const same = await w.call(P.viewer, 'GET', path(v.id, 'current'))
    expect(same.status).toBe(200)
    expect(same.body).toMatchObject({ hunks: [], to: { versionId: null, kind: null, revision: (await copyOf(doc.id)).revision } })
    expect((await w.call(P.viewer, 'GET', path(otherVersion.id, 'current'))).body.error.code).toBe('different_documents')
    expect((await w.call(P.viewer, 'GET', path(Bun.randomUUIDv7(), 'current'))).status).toBe(404)
    // another organisation: its own document path and A's
    expect((await w.call(P.outsider, 'GET', path(v.id, 'current'))).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', path(v.id, 'current', doc.id, B))).status).toBe(404)
    expect((await w.call(null, 'GET', path(v.id, 'current'))).status).toBe(401)
    expect((await w.call(P.viewer, 'GET', path('nope', 'current'))).status).toBe(400)
  })
})

describe('restore (M2)', () => {
  test('two editors stay connected and see the restored text within 2 s; the hashes match; "Before restore" undoes it byte for byte (AC5)', async () => {
    const doc = await newDoc(kept('The restored paragraph.'))
    const old = await nameNow(P.editor, doc, 'Two days ago')
    await w.t.admin`update spec_document_versions set created_at = created_at - interval '2 days' where id = ${old.id}`
    const target = await versionRow(old.id)
    const socketsA = { n: 0 }
    const socketsB = { n: 0 }
    const ana = await connect(P.ana, doc, { sockets: socketsA })
    const ben = await connect(P.ben, doc, { sockets: socketsB })
    type(ana, doc, kept(' Ana typed this since.'))
    await copyHolds(doc, 'Ana typed this since.')
    const beforeText = (await copyOf(doc.id)).markdown
    const t = performance.now()
    const res = await restore(P.owner, old.id, (await copyOf(doc.id)).revision)
    expect(res.status).toBe(200)
    const out = RestoreVersionResult.parse(res.body)
    await until(() => textOf(ana, doc) === target.markdown && textOf(ben, doc) === target.markdown, 'both editors showing the version', 2000)
    console.log(`[SPC-06] restore with two editors connected: answered and shown in ${(performance.now() - t).toFixed(0)} ms`)
    // nobody reconnected
    expect([socketsA.n, socketsB.n, ana.status(), ben.status()]).toEqual([1, 1, 'synced', 'synced'])
    const copy = await copyOf(doc.id)
    expect(copy.sha).toBe(target.sha)
    expect(copy.revision).toBe(out.revision)
    expect(await versionRow(out.beforeVersionId)).toMatchObject({ kind: 'auto', name: 'Before restore', markdown: beforeText })
    expect(await versionRow(out.restoreVersionId)).toMatchObject({ kind: 'restore', restoredFrom: old.id, sha: target.sha })
    expect(await verbsOf(old.id)).toEqual(['specs.version.named', 'specs.version.restored'])
    const [event] = (await w.t.admin`select data from spec_activity where object_id = ${old.id} and verb = 'specs.version.restored'`) as Array<{ data: Record<string, unknown> }>
    expect(event!.data).toMatchObject({ document_id: doc.id, before_version_id: out.beforeVersionId, restore_version_id: out.restoreVersionId, spec_restore: false })
    // undo: restore "Before restore"
    const undo = await restore(P.owner, out.beforeVersionId, copy.revision)
    expect(undo.status).toBe(200)
    await until(() => textOf(ana, doc) === beforeText && textOf(ben, doc) === beforeText, 'both editors showing the text before', 2000)
    expect((await copyOf(doc.id)).markdown).toBe(beforeText)
  })

  test('somebody may go on typing: "Before restore" has what they typed up to then, and what they type after stays', async () => {
    const doc = await newDoc(kept('The restored paragraph.'))
    const old = await nameNow(P.editor, doc, 'Before the typing')
    const ana = await connect(P.ana, doc)
    const words: string[] = []
    // a letter every few milliseconds, as a room full of people makes them
    const typing = setInterval(() => {
      words.push(`w${words.length}w`)
      type(ana, doc, ` ${words.at(-1)}`)
    }, 4)
    let out: RestoreVersionResult
    try {
      await until(() => words.length > 30, 'some words')
      const res = await restore(P.owner, old.id, (await copyOf(doc.id)).revision)
      expect([res.status, res.body.error]).toEqual([200, undefined])
      out = RestoreVersionResult.parse(res.body)
      const after = words.length
      await until(() => words.length > after + 30, 'more words')
    } finally {
      clearInterval(typing)
    }
    await copyHolds(doc, words.at(-1)!)
    const [text, before] = [(await copyOf(doc.id)).markdown, (await versionRow(out.beforeVersionId)).markdown]
    expect(textOf(ana, doc)).toBe(text)
    expect(text).toContain('The restored paragraph.')
    // every word is in the version of before or in the document
    expect(words.filter((word) => !before.includes(word) && !text.includes(word))).toEqual([])
    expect([before.includes(words[0]!), text.includes(words[0]!)]).toEqual([true, false])
  })

  test('two restores of different versions over the same revision: one is applied, the other is 409 stale_revision (AC7)', async () => {
    for (let round = 0; round < 3; round++) {
      w.clock.now += 121_000
      const doc = await newDoc(`Race ${round}.`)
      const ana = await connect(P.ana, doc)
      const one = await nameNow(P.editor, doc, 'One')
      type(ana, doc, ' Second state.')
      await copyHolds(doc, 'Second state.')
      const two = await nameNow(P.editor, doc, 'Two')
      type(ana, doc, ' Third state.')
      await copyHolds(doc, 'Third state.')
      const revision = (await copyOf(doc.id)).revision
      const answers = await Promise.all([restore(P.owner, one.id, revision), restore(P.admin, two.id, revision)])
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409])
      const lost = answers.find((r) => r.status === 409)!
      expect(lost.body.error.code).toBe('stale_revision')
      const won = answers[0]!.status === 200 ? one : two
      expect((await copyOf(doc.id)).sha).toBe((await versionRow(won.id)).sha)
      const text = (await versionRow(won.id)).markdown
      await until(() => textOf(ana, doc) === text, 'the editor showing the winner')
    }
  }, 60_000)

  test('an approved document is 409 document_locked, an old revision 409 stale_revision; an Editor gets 403; another organisation 404 (AC12, AC14)', async () => {
    const doc = await newDoc('Locked and stale.')
    const v = await nameNow(P.editor, doc, 'To restore')
    const revision = (await copyOf(doc.id)).revision
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${doc.id}`
    const locked = await restore(P.owner, v.id, revision)
    expect(locked.status).toBe(409)
    expect(locked.body.error.code).toBe('document_locked')
    await w.t.admin`update spec_documents set lock = 'none' where id = ${doc.id}`
    const stale = await restore(P.owner, v.id, revision + 5)
    expect(stale.status).toBe(409)
    expect(stale.body.error).toMatchObject({ code: 'stale_revision', details: { documents: [{ documentId: doc.id, reason: 'stale' }] } })
    expect((await restore(P.editor, v.id, revision)).status).toBe(403)
    expect((await restore(P.cat, v.id, revision)).status).toBe(403)
    expect((await restore(P.outsider, v.id, revision)).status).toBe(404)
    expect((await restore(P.outsider, v.id, revision, B)).status).toBe(404)
    expect((await w.call(null, 'POST', `${versionPath(v.id)}/restore`, { revision })).status).toBe(401)
    // none of these wrote a version or changed the text
    expect(((await w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${doc.id} and (kind = 'restore' or name = 'Before restore')`) as Array<{ n: number }>)[0]!.n).toBe(0)
    expect((await copyOf(doc.id)).revision).toBe(revision)
  })

  test('a client offline during a restore: its edits land on the restored text, none of the replaced text comes back, and it is an author of the next version (AC13)', async () => {
    const doc = await newDoc('Kept paragraph.\n\nReplaced paragraph.')
    const v = await nameNow(P.editor, doc, 'Before Ana')
    const ana = await connect(P.ana, doc)
    type(ana, doc, kept(' Ana changed this.'))
    await copyHolds(doc, 'Ana changed this.')
    // Ben goes offline holding the document, and types in the paragraph the restore keeps
    const ben = await connect(P.ben, doc)
    const benDoc = ben.doc()
    ben.destroy()
    yjsAdapter.edit(benDoc, doc.kind, (tr) => tr.insertText(' Ben typed offline.', endOfBlock(tr.doc, 1)), 'typing')
    expect(yjsAdapter.toMarkdown(benDoc, doc.kind)).toContain('Kept paragraph. Ben typed offline.')
    const res = await restore(P.owner, v.id, (await copyOf(doc.id)).revision)
    expect(res.status).toBe(200)
    await until(() => !textOf(ana, doc).includes('Ana changed this.'), 'the restore on Ana’s screen')
    const seen = new Set((await history(P.viewer, doc)).map((x) => x.id))
    // back online: the same document, a new provider
    await connect(P.ben, doc, { ydoc: benDoc })
    await copyHolds(doc, 'Kept paragraph. Ben typed offline.')
    const text = (await copyOf(doc.id)).markdown
    expect(text).toContain('Replaced paragraph.')
    expect(text).not.toContain('Ana changed this.')
    await until(async () => (await history(P.viewer, doc)).some((x) => !seen.has(x.id) && x.kind === 'auto'), 'the next automatic version')
    const next = (await history(P.viewer, doc)).find((x) => !seen.has(x.id) && x.kind === 'auto')!
    expect(next.authors.map((a) => a.id)).toContain(P.ben.userId)
  })

  test('a pending suggestion on replaced text becomes outdated; a comment on removed text is orphaned (AC10)', async () => {
    const doc = await newDoc('Stable paragraph.\n\nSecond paragraph.')
    const v = await nameNow(P.editor, doc, 'Without the new words')
    const ana = await connect(P.ana, doc)
    type(ana, doc, ' New words here.')
    await copyHolds(doc, 'New words here.')
    const suggestion = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'New words' } }, text: 'Fresh words' })
    expect(suggestion.status).toBe(201)
    const thread = await w.call(P.cat, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/comment-threads`, { anchor: { type: 'quote', quote: { exact: 'words here' } }, body: 'Why these words?' })
    expect(thread.status).toBe(201)
    // the suggestion's marks are in the live document before the restore
    await until(() => textOf(ana, doc).length > 0, 'the editor')
    const res = await restore(P.owner, v.id, (await copyOf(doc.id)).revision)
    expect(res.status).toBe(200)
    await until(async () => ((await w.t.admin`select status from spec_suggestions where id = ${suggestion.body.id}`) as Array<{ status: string }>)[0]?.status === 'outdated', 'the suggestion outdated', 10_000)
    await until(async () => ((await w.t.admin`select orphaned_at from spec_comment_threads where id = ${thread.body.id}`) as Array<{ orphaned_at: Date | null }>)[0]?.orphaned_at !== null, 'the thread orphaned', 10_000)
  })

  describe('"Accept all" (#1865)', () => {
    /** Two suggestions of the Owner's: `First` becomes `Better`, and `sentence` becomes `line`. */
    const suggestTwo = async (doc: Doc) => {
      for (const [exact, text] of [['First', 'Better'], ['sentence', 'line']] as const) {
        const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact } }, text })
        expect(res.status).toBe(201)
      }
    }
    const decideAll = (doc: Doc, decision: 'accept' | 'reject') => w.call(P.owner, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions/decide`, { decision })
    const idsOf = async (doc: Doc) => new Set((await history(P.viewer, doc)).map((v) => v.id))
    const newOnes = async (doc: Doc, seen: ReadonlySet<string>) => (await history(P.viewer, doc)).filter((v) => !seen.has(v.id))

    test('keeps what was typed a moment before as a version of its own: whoever goes back later loses the accepted text alone', async () => {
      const doc = await newDoc('First sentence.')
      const ana = await connect(P.ana, doc)
      const seen = await idsOf(doc)
      await suggestTwo(doc)
      type(ana, doc, kept(' Typed by Ana just now.'))
      await copyHolds(doc, 'Typed by Ana')
      const res = await decideAll(doc, 'accept')
      expect(res.status).toBe(200)
      expect(res.body.decided).toHaveLength(2)
      expect((await copyOf(doc.id)).markdown).toContain('Better line. Typed by Ana just now.')
      const [before, ...others] = await newOnes(doc, seen)
      expect(others).toEqual([])
      expect(before).toMatchObject({ kind: 'auto', name: null })
      expect(before!.authors.map((a) => a.id)).toContain(P.ana.userId)
      expect((await versionRow(before!.id)).markdown).toContain('First sentence. Typed by Ana just now.')
      // what was accepted is in the next one, with who accepted it
      let after: DocumentVersionSummary | undefined
      await until(async () => (after = (await newOnes(doc, seen)).find((v) => v.id !== before!.id)) !== undefined, 'the automatic version of what was accepted')
      expect(after!.authors.map((a) => a.id)).toEqual([P.owner.userId])
      // two days later
      expect((await restore(P.admin, before!.id, (await copyOf(doc.id)).revision)).status).toBe(200)
      await until(() => textOf(ana, doc).includes('First sentence. Typed by Ana just now.'), 'the text from before, for Ana too')
      // What happened names each of them, not the last one who typed
      const changes = (await w.t.admin`select actor_user_id::text as who, source from spec_activity where document_id = ${doc.id} and verb = 'specs.document.changed' order by id`) as Array<{ who: string; source: string }>
      expect(changes).toEqual([P.ana, P.owner, P.admin].map((p) => ({ who: p.userId, source: 'person' })))
    })

    test('adds no version when the newest one holds the text, and none when everything is rejected', async () => {
      const doc = await newDoc('First sentence.')
      const count = await versionCount(doc)
      await suggestTwo(doc)
      expect((await decideAll(doc, 'reject')).body.decided).toHaveLength(2)
      expect(await versionCount(doc)).toBe(count)
      await suggestTwo(doc)
      expect((await decideAll(doc, 'accept')).body.decided).toHaveLength(2)
      const kinds = await newOnes(doc, new Set())
      expect(kinds.filter((v) => v.sources.length === 0)).toHaveLength(1)
      expect((await versionRow(kinds.at(-1)!.id)).markdown).toContain('First sentence.')
    })

    test('is not refused when that version cannot be written', async () => {
      const doc = await newDoc('First sentence.')
      const ana = await connect(P.ana, doc)
      const seen = await idsOf(doc)
      await suggestTwo(doc)
      type(ana, doc, kept(' Typed before it.'))
      await copyHolds(doc, 'Typed before it')
      const full = () => {
        throw new Error('no room for another version')
      }
      const env = { ...suggestionsEnv(w.deps), versions: { maxDocumentBytes: 524_288, onVersionWritten: full } }
      const out = await decideSuggestions(env, { userId: P.owner.userId, source: 'person' }, A, doc.id, { decision: 'accept' })
      expect(out.decided).toHaveLength(2)
      expect((await copyOf(doc.id)).markdown).toContain('Better line. Typed before it.')
      await until(async () => (await newOnes(doc, seen)).length > 0, 'the automatic version')
      const [only, ...others] = await newOnes(doc, seen)
      expect(others).toEqual([])
      expect((await versionRow(only!.id)).markdown).toContain('Better line. Typed before it.')
    })
  })

  test('a 512 KB document restores in under 1 s at the 95th percentile, versions included', async () => {
    const paras: string[] = []
    for (let i = 0; paras.join('\n\n').length < 505_000; i++) paras.push(`Line ${i} of a long design: the service keeps this sentence exactly as written here.`)
    const doc = await newDoc(paras.join('\n\n'))
    const v = await nameNow(P.owner, doc, 'Long original')
    await applyServerChange(A, doc.id, { kind: 'agent', actorUserId: P.owner.userId }, ({ doc: d, adapter, kind }) => adapter.edit(d, kind, (tr) => tr.insertText(' Changed.', endOfBlock(tr.doc, 3)), 'agent'))
    const times: number[] = []
    let target = v.id
    for (let i = 0; i < 20; i++) {
      // 10 restores a minute per person (a sliding window): the test clock moves two windows on every 8
      if (i % 8 === 7) w.clock.now += 121_000
      const t = performance.now()
      const res = await restore(P.owner, target, (await copyOf(doc.id)).revision)
      times.push(performance.now() - t)
      expect(res.status).toBe(200)
      // back and forth: the version, then the text before it
      target = i % 2 === 0 ? res.body.beforeVersionId : v.id
    }
    times.sort((a, b) => a - b)
    const p95 = times[Math.ceil(times.length * 0.95) - 1]!
    console.log(`[SPC-06] restore of a ${Buffer.byteLength((await copyOf(doc.id)).markdown)} byte document, 20 restores: median ${times[10]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms, max ${times[19]!.toFixed(0)} ms`)
    expect(p95).toBeLessThan(1000)
  }, 120_000)
})

describe('restore a spec to a point in time (M2)', () => {
  test('the preview lists each document and its version; the restore makes each one its version and leaves the workflow; an approved document refuses all (AC11)', async () => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const made = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, actor, projectId, { name: `Point ${++specs}`, type: 'feature', description: 'SPC-06' }), { userId: P.owner.userId })
    const docs = made.documents.map((d) => ({ id: d.id, kind: d.kind as SpecDocumentKind, specId: made.spec.id }))
    expect(docs.length).toBeGreaterThanOrEqual(2)
    const versions = new Map<string, string>()
    for (const d of docs) versions.set(d.id, (await nameNow(P.owner, d, 'At the point')).id)
    await tick(20)
    const at = new Date().toISOString()
    await tick(20)
    // every document but the last changes after `at`; each change becomes an automatic version on its own, before versions are counted below
    for (const d of docs.slice(0, -1)) {
      const start = await versionCount(d)
      await applyServerChange(A, d.id, { kind: 'agent', actorUserId: P.owner.userId }, ({ doc: y, adapter, kind }) => adapter.edit(y, kind, (tr) => tr.insertText(' Later.', endOfBlock(tr.doc, 0)), 'agent'))
      await until(async () => (await versionCount(d)) > start, 'the automatic version of the change')
    }
    const workflow = ((await w.t.admin`select workflow from specs where id = ${made.spec.id}`) as Array<{ workflow: unknown }>)[0]!.workflow
    const previewPath = `/api/v1/orgs/${A}/specs/${made.spec.id}/restore-to?at=${at}`
    const preview = SpecRestorePreview.parse((await w.call(P.viewer, 'GET', previewPath)).body)
    const byId = (a: { documentId: string }, b: { documentId: string }) => (a.documentId < b.documentId ? -1 : 1)
    const last = docs[docs.length - 1]!.id
    expect(preview.documents.map((d) => ({ documentId: d.documentId, action: d.action, reason: d.reason, version: d.version?.id })).sort(byId)).toEqual(
      docs.map((d) => ({ documentId: d.id, action: d.id === last ? ('unchanged' as const) : ('restore' as const), reason: d.id === last ? ('same_text' as const) : null, version: versions.get(d.id) })).sort(byId),
    )
    const revisions = Object.fromEntries(preview.documents.map((d) => [d.documentId, d.revision]))
    // approved: refused whole, nothing changes
    const first = docs[0]!
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${docs[1]!.id}`
    const beforeLocked = await Promise.all(docs.map((d) => copyOf(d.id)))
    const versionsBefore = ((await w.t.admin`select count(*)::int as n from spec_document_versions where document_id in ${w.t.admin(docs.map((d) => d.id))}`) as Array<{ n: number }>)[0]!.n
    const refused = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/specs/${made.spec.id}/restore-to`, { at, revisions })
    if (docs.length > 2) {
      expect(refused.status).toBe(409)
      expect(refused.body.error).toMatchObject({ code: 'document_locked', details: { documents: [{ documentId: docs[1]!.id, reason: 'locked' }] } })
      expect(await Promise.all(docs.map((d) => copyOf(d.id)))).toEqual(beforeLocked)
      expect(((await w.t.admin`select count(*)::int as n from spec_document_versions where document_id in ${w.t.admin(docs.map((d) => d.id))}`) as Array<{ n: number }>)[0]!.n).toBe(versionsBefore)
    }
    await w.t.admin`update spec_documents set lock = 'none' where id = ${docs[1]!.id}`
    // a stale revision refuses it too
    const stale = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/specs/${made.spec.id}/restore-to`, { at, revisions: { ...revisions, [first.id]: revisions[first.id]! - 1 } })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('stale_revision')
    expect(await Promise.all(docs.map((d) => copyOf(d.id)))).toEqual(beforeLocked)
    // the restore
    const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/specs/${made.spec.id}/restore-to`, { at, revisions })
    expect(res.status).toBe(200)
    const out = SpecRestoreResult.parse(res.body)
    expect(out.documents.map((d) => d.documentId).sort()).toEqual(docs.slice(0, -1).map((d) => d.id).sort())
    for (const d of docs) expect((await copyOf(d.id)).sha).toBe((await versionRow(versions.get(d.id)!)).sha)
    expect(((await w.t.admin`select workflow from specs where id = ${made.spec.id}`) as Array<{ workflow: unknown }>)[0]!.workflow).toEqual(workflow)
    expect(await verbsOf(made.spec.id)).toContain('specs.spec.restored_to')
    // Commenters may preview but not restore
    expect((await w.call(P.cat, 'GET', previewPath)).status).toBe(200)
    expect((await w.call(P.cat, 'POST', `/api/v1/orgs/${A}/specs/${made.spec.id}/restore-to`, { at, revisions })).status).toBe(403)
    expect((await w.call(P.outsider, 'GET', previewPath)).status).toBe(404)
  })
})

describe('a point in time is about when a text was written, not when its version was saved (#1865)', () => {
  test('a text of just before the time comes back, although its version was saved after it; what was written after the time does not', async () => {
    const doc = await newDoc('Kept text.')
    const ana = await connect(P.ana, doc)
    type(ana, doc, kept(' Typed in time.'))
    await copyHolds(doc, 'Typed in time')
    const at = (((await w.t.admin`select text_changed_at + interval '2 milliseconds' as at from spec_documents where id = ${doc.id}`) as Array<{ at: Date }>)[0]!).at.toISOString()
    let saved: DocumentVersionSummary | undefined
    await until(async () => (saved = (await history(P.viewer, doc)).find((v) => v.authors.some((a) => a.id === P.ana.userId))) !== undefined, 'the version of what was typed')
    expect(saved!.createdAt > at).toBe(true)
    type(ana, doc, kept(' Typed too late.'))
    await copyHolds(doc, 'Typed too late')
    await until(async () => (await history(P.viewer, doc)).filter((v) => v.authors.some((a) => a.id === P.ana.userId)).length === 2, 'the second version')

    const previewed = async (time: string) => SpecRestorePreview.parse((await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/specs/${doc.specId}/restore-to?at=${time}`)).body)
    const preview = await previewed(at)
    expect(preview.documents.find((d) => d.documentId === doc.id)).toMatchObject({ action: 'restore', version: { id: saved!.id } })
    const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/specs/${doc.specId}/restore-to`, { at, revisions: Object.fromEntries(preview.documents.map((d) => [d.documentId, d.revision])) })
    expect(res.status).toBe(200)
    await until(() => textOf(ana, doc).includes('Kept text. Typed in time.') && !textOf(ana, doc).includes('too late'), 'the text of that time')

    // a version of before migration 0561 counts by when it was saved
    await w.t.admin`update spec_document_versions set text_at = null where id = ${saved!.id}`
    expect((await previewed(at)).documents.find((d) => d.documentId === doc.id)!.version?.id).not.toBe(saved!.id)
    expect((await previewed(new Date(Date.parse(saved!.createdAt) + 1).toISOString())).documents.find((d) => d.documentId === doc.id)!.version?.id).toBe(saved!.id)
  })
})

describe('two instances (M2)', () => {
  let db2: Db
  let app2: WorldApp
  let servers2: RunningServers
  let service2: CollabService
  let wsBase2 = ''

  beforeAll(async () => {
    db2 = await createDb({ url: w.t.url, env: 'test', poolMax: 6 })
    app2 = w.app({ config: { port: 0, internalPort: 0 } })
    const webSockets = new WebSocketRouteRegistry()
    service2 = await startCollab({ db: db2, config: config(), logger: app2.deps.logger, authenticator: app2.deps.authenticator, audit: app2.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
    // the restores of this process stay instance one's
    setActiveCollabService(service)
    servers2 = startServers({ deps: app2.deps, publicApp: app2.publicApp, internalApp: app2.internalApp, webSockets })
    wsBase2 = `ws://127.0.0.1:${servers2.public.port}`
  }, 60_000)

  afterAll(async () => {
    await service2?.close()
    servers2?.forceClose()
    await db2?.close()
  })

  test('a restore on instance one reaches the editors whose room instance two holds', async () => {
    const doc = await newDoc('Two instances.')
    const v = await nameNow(P.editor, doc, 'Original')
    const ana = await connect(P.ana, doc, { base: wsBase2 })
    expect(await service2.roomOf(doc.id)).not.toBeNull()
    type(ana, doc, ' Typed on instance two.')
    await copyHolds(doc, 'Typed on instance two.')
    const res = await restore(P.owner, v.id, (await copyOf(doc.id)).revision)
    expect(res.status).toBe(200)
    const target = await versionRow(v.id)
    await until(() => textOf(ana, doc) === target.markdown, 'the restore on instance two', 3000)
    expect((await copyOf(doc.id)).sha).toBe(target.sha)
  })
})
