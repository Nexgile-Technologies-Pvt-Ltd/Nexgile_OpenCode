/**
 * SPC-06 milestone 1 on PostgreSQL through a real Bun server and SPC-02's co-editing service: the authors of automatic
 * versions (two people typing, an agent's server change), authors kept across compaction, naming the current state
 * (idempotency, refusals, names taken), naming and renaming versions, reads and downloads by every role, the project
 * timeline, retention 200 days on (against the in-memory rules), a run stopped halfway, the cap per document, the
 * job's audit row, and a job that always fails ending dead. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, createJobQueue, type Db } from '@nexgile/db'
import { DocumentVersion, DocumentVersionPage, DocumentVersionSummary } from '@nexgile/platform-client'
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
import { compactDocument, loadDocument, storeUpdates } from '../../collab/persistence.ts'
import { writeDocumentVersion } from '../../collab/versions.ts'
import { createProject, createSpec, deleteSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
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
const P = {} as Record<'owner' | 'editor' | 'ana' | 'ben' | 'cat' | 'viewer' | 'outsider', Person>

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
}, 120_000)

afterAll(async () => {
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
async function connect(who: Person, doc: Doc): Promise<CollabProvider> {
  const p = createCollabProvider({
    documentId: doc.id,
    doc: new Y.Doc(),
    kind: doc.kind,
    getTicket: () => ticketFor(who, doc.id),
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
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
    expect(file.headers.get('content-disposition')).toBe(`attachment; filename="named-${version.createdAt.slice(0, 10)}-${version.createdAt.slice(11, 13)}${version.createdAt.slice(14, 16)}.md"`)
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
