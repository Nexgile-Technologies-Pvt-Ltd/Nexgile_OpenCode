/**
 * SPC-02 M1 on PostgreSQL through a real Bun server: the ticket route, the collaboration socket and its refusals,
 * two browser providers typing into one document, read connections, the first load from Markdown, storage and
 * compaction, the connection limits, a revoked session and the idle close. Run by `bun run test:platform` with
 * TEST_DATABASE_URL. This is also PLT-04's isolation fixture for `specs.collab.socket` (a ticket of organisation A
 * opens nothing under B, and B's owner gets 404 for A's document).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createDb, type Db, type OrgTx } from '@nexgile/db'
import { SPECS_COLLAB_CLOSE_CODES as CLOSE, SPECS_COLLAB_MESSAGE, SPECS_EVENT_STREAMS_PER_PROJECT, SPECS_STREAM_ALIVE_EVENT, type SpecsProjectEvent } from '@nexgile/platform-client'
import { createCollabProvider, SPEC_COLLAB_FIELD, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import { bindEditor } from '@nexgile/spec-editor/__tests__/collab'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as Y from 'yjs'
import { HOME, OFFICE, onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { writeProjectFeed } from '../../../audit/project-feed.ts'
import type { SpecsCollabConfig } from '../../../config.ts'
import { changeFlag } from '../../../flags/store.ts'
import { MEMBERSHIP_CHANGED_CHANNEL } from '../../../modules/orgs/store.ts'
import { tellPeopleOfTheDomains } from '../../../modules/sso/providers-store.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import { recordSpecsEvent, tellKnowledgeChanged } from '../../activity.ts'
import { createContract, deleteContract } from '../../contracts/store.ts'
import { createProject, createSpec, deleteSpec, DEFAULT_SPECS_LIMITS, putMember, removeMember, type SpecsContext } from '../../store.ts'
import { createProjectDoc, deleteProjectDoc } from '../../project-docs.ts'
import { applyServerChange, notifyRightsChanged, startCollab, writeDocumentVersion, type CollabService } from '../index.ts'
import { ProjectEventStreams, retryMs } from '../events.ts'
import { LateCopies } from '../jobs.ts'
import { offDocumentMaterialized, onDocumentMaterialized, type DocumentMaterialized } from '../materialize.ts'
import { compactDocument, docOf, loadDocument, loadDocumentInTx, readStoredAfter, storeUpdates } from '../persistence.ts'
import { registerCollabRightsHooks } from '../rights.ts'
import { setActiveCollabService } from '../service.ts'
import { issueTicket, ticketHash } from '../tickets.ts'

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let service: CollabService
let A = ''
let B = ''
let wsBase = ''
const ORIGIN = new URL(BASE).origin
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider' | 'e1' | 'e2' | 'e3' | 'e4' | 'e5' | 'e6' | 'r1' | 'r2' | 'r3' | 'stranger', Person>
let projectId = ''
let archiveSpecId = ''
let sctx: SpecsContext
let ownerActor: { userId: string; source: 'person' }
let docs: Array<{ id: string; kind: SpecDocumentKind }> = []
const tickets: string[] = []

// Short periods: the Markdown copy 50 ms after the last stored update, an automatic version after 0.4 s idle, the
// rooms read OPS-16's specs.coediting every 0.2 s, and a 12 KB document limit, so the size case needs no 512 KB
// document.
const config = (): SpecsCollabConfig => ({
  ...app.config.specsCollab,
  allowedOrigins: [ORIGIN],
  groupCommitMs: 20,
  roomUnloadMs: 200,
  materializeDebounceMs: 50,
  materializeMaxMs: 300,
  versionsAutoIdleSeconds: 0.4,
  versionsAutoMaxSeconds: 3600,
  maxDocumentBytes: 12_000,
  coeditingCheckMs: 200,
})

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'col')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.commenter = await w.signIn(`col-commenter-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.commenter, 'editor')
  for (const e of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'] as const) {
    P[e] = await w.signIn(`col-${e}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[e], 'editor')
  }
  // r1 to r3 lose rights in the M3 cases; the stranger is in the organisation, not in the project
  for (const e of ['r1', 'r2', 'r3', 'stranger'] as const) {
    P[e] = await w.signIn(`col-${e}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[e], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  ownerActor = actor
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Co-editing', key: 'COL', description: 'SPC-02', visibility: 'private' })
      projectId = project.id
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
      for (const e of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'r1', 'r2', 'r3'] as const) await putMember(tx, sctx, actor, project.id, P[e].userId, 'editor')
      const { documents } = await createSpec(tx, sctx, actor, project.id, { name: 'Login flow', type: 'feature', description: 'Sign in with email' })
      const more = await createSpec(tx, sctx, actor, project.id, { name: 'Billing', type: 'feature', description: 'Invoices' })
      const third = await createSpec(tx, sctx, actor, project.id, { name: 'Search', type: 'feature', description: 'Full text' })
      // M3: Exports and Imports for the two-instance cases, Archive is deleted by the event stream case
      const exports = await createSpec(tx, sctx, actor, project.id, { name: 'Exports', type: 'feature', description: 'CSV' })
      const imports = await createSpec(tx, sctx, actor, project.id, { name: 'Imports', type: 'feature', description: 'JSON' })
      const archive = await createSpec(tx, sctx, actor, project.id, { name: 'Archive', type: 'feature', description: 'Old' })
      archiveSpecId = archive.spec.id
      // M4: the lock race and the signed-out case
      const approvals = await createSpec(tx, sctx, actor, project.id, { name: 'Approvals', type: 'feature', description: 'Locks' })
      docs = [...documents, ...more.documents, ...third.documents, ...exports.documents, ...imports.documents, ...archive.documents, ...approvals.documents].map((d) => ({
        id: d.id,
        kind: d.kind as SpecDocumentKind,
      }))
    },
    { userId: P.owner.userId },
  )
  // A server of the world (same database, clock and sessions) with the collaboration socket, as main.ts starts it.
  // main.ts registers the hook of an organisation member's removal (the rights check of every room of the organisation)
  registerCollabRightsHooks()
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  // the flags of the world, which answers the ticket route (w.call)
  service = await startCollab({ db: w.t.db, config: config(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
}, 120_000)

afterAll(async () => {
  await service?.close()
  servers?.forceClose()
  // no ticket is ever written to a log line
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  for (const t of tickets) expect(logs.includes(t)).toBe(false)
  // nor any line typed in the tests
  for (const line of typed) expect(logs.includes(line)).toBe(false)
  await w?.close()
})

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
/** `what` may be a function, read when the wait times out (the state the test was waiting on). */
async function until(check: () => boolean | Promise<boolean>, what: string | (() => string), ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${typeof what === 'function' ? what() : what}`)
    await tick(10)
  }
}

const ticketPath = (documentId: string, orgId = A) => `/api/v1/orgs/${orgId}/documents/${documentId}/collab-ticket`

async function ticketFor(who: Person, documentId: string): Promise<CollabTicket & { expiresAt: string }> {
  const res = await w.call(who, 'POST', ticketPath(documentId))
  if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
  tickets.push(res.body.ticket)
  return res.body
}

const socketUrl = (t: { url: string; ticket: string }, documentId: string, base = wsBase) => `${t.url.replace('ws://localhost:8080', base)}?ticket=${encodeURIComponent(t.ticket)}&documentId=${documentId}`

function frame(write: (e: encoding.Encoder) => void): Uint8Array {
  const e = encoding.createEncoder()
  write(e)
  return encoding.toUint8Array(e)
}
const syncMsg = (kind: number, payload: Uint8Array) => frame((e) => (encoding.writeVarUint(e, SPECS_COLLAB_MESSAGE.sync), encoding.writeVarUint(e, kind), encoding.writeVarUint8Array(e, payload)))

/** A bare protocol client: keeps the document it is sent and the access lines. */
interface Raw {
  ws: WebSocket
  doc: Y.Doc
  access: string[]
  syncFrames: number
  opened: Promise<boolean>
  closed: Promise<{ code: number; reason: string }>
  send(data: Uint8Array): void
}

function raw(url: string, headers: Record<string, string> = { origin: ORIGIN }): Raw {
  const ws = new WebSocket(url, { headers } as unknown as string[])
  ws.binaryType = 'arraybuffer'
  const doc = new Y.Doc()
  const r: Raw = {
    ws,
    doc,
    access: [],
    syncFrames: 0,
    opened: new Promise((resolve) => {
      ws.onopen = () => {
        ws.send(syncMsg(0, Y.encodeStateVector(doc)))
        resolve(true)
      }
      ws.onerror = () => resolve(false)
    }),
    closed: new Promise((resolve) => {
      ws.onclose = (e) => resolve({ code: e.code, reason: e.reason })
    }),
    send: (data) => ws.send(data),
  }
  ws.onmessage = (e) => {
    const d = decoding.createDecoder(new Uint8Array(e.data as ArrayBuffer))
    const type = decoding.readVarUint(d)
    if (type === SPECS_COLLAB_MESSAGE.sync) {
      const kind = decoding.readVarUint(d)
      const payload = decoding.readVarUint8Array(d)
      if (kind !== 0) {
        r.syncFrames++
        Y.applyUpdate(doc, payload, 'server')
      }
    } else if (type === SPECS_COLLAB_MESSAGE.access) {
      r.access.push(`${decoding.readVarString(d)}:${decoding.readVarString(d)}`)
    }
  }
  return r
}

const md = (doc: Y.Doc, kind: SpecDocumentKind) => yjsAdapter.toMarkdown(doc, kind)
/** Every line the tests type (afterAll: none is in a log line). */
const typed: string[] = []
const append = (doc: Y.Doc, kind: SpecDocumentKind, line: string) => {
  typed.push(line)
  yjsAdapter.applyMarkdown(doc, `${md(doc, kind)}\n${line}\n`, kind, 'editor')
}

/** The document as the database holds it now (a fresh load). */
async function storedMarkdown(documentId: string, kind: SpecDocumentKind): Promise<string> {
  const loaded = await loadDocument(w.t.db, A, documentId)
  if (!loaded) throw new Error('document gone')
  const d = new Y.Doc()
  Y.applyUpdate(d, loaded.snapshot.state)
  for (const u of loaded.updates) Y.applyUpdate(d, u.update)
  return md(d, kind)
}

const providers: CollabProvider[] = []
function provider(who: Person, documentId: string, kind: SpecDocumentKind, base?: string): CollabProvider {
  const p = createCollabProvider({
    documentId,
    doc: new Y.Doc(),
    kind,
    getTicket: () => ticketFor(who, documentId),
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', base ?? wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  return p
}

const scalar = async (q: Promise<unknown>) => ((await q) as Array<{ n: number }>)[0]?.n ?? 0

/**
 * Moves the id sequence of `table` to just below a power of ten, so that its next ids change length (…98, …99,
 * …100): ids are read as text, and a read that sorted the text would put …100 first. Returns the last id before them.
 */
async function idsChangeLengthNext(table: 'spec_document_updates' | 'spec_activity'): Promise<bigint> {
  const [row] = (await w.t.admin`select nextval(pg_get_serial_sequence(${table}, 'id'))::text as v`) as Array<{ v: string }>
  const v = BigInt(row!.v)
  let target = 10n ** BigInt(row!.v.length) - 4n
  if (target <= v) target = 10n ** BigInt(row!.v.length + 1) - 4n
  await w.t.admin`select setval(pg_get_serial_sequence(${table}, 'id'), ${target.toString()}::bigint)`
  return target
}

describe('the ticket route', () => {
  test('an editor gets a write ticket, a viewer and a commenter read; only the hash is stored; no-store', async () => {
    const doc = docs[0]!
    const res = await w.call(P.editor, 'POST', ticketPath(doc.id))
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const t = res.body as CollabTicket & { expiresAt: string }
    tickets.push(t.ticket)
    expect(t.access).toBe('write')
    expect(t.ticket).toMatch(/^[A-Za-z0-9_-]{43,64}$/)
    expect(t.url).toBe(`ws://localhost:8080/api/v1/orgs/${A}/collab`)
    expect(t.offlineMaxDays).toBe(14)
    expect(Date.parse(t.expiresAt) - w.clock.now).toBe(60_000)
    const rows = (await w.t.admin`select ticket_hash, user_id, session_id, access from spec_collab_tickets where ticket_hash = ${ticketHash(t.ticket)}`) as Array<Record<string, string>>
    expect(rows).toEqual([{ ticket_hash: ticketHash(t.ticket), user_id: P.editor.userId, session_id: P.editor.sessionId, access: 'write' }])
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_collab_tickets where ticket_hash = ${t.ticket}`)).toBe(0)
    expect((await ticketFor(P.viewer, doc.id)).access).toBe('read')
    expect((await ticketFor(P.commenter, doc.id)).access).toBe('read')
    expect((await ticketFor(P.owner, doc.id)).access).toBe('write')
  })

  test('signed out 401; another organisation’s owner 404; an unknown document 404', async () => {
    const doc = docs[0]!
    expect((await w.call(null, 'POST', ticketPath(doc.id))).status).toBe(401)
    const outsider = await w.call(P.outsider, 'POST', ticketPath(doc.id))
    expect(outsider.status).toBe(404)
    expect((await w.call(P.outsider, 'POST', ticketPath(doc.id, B))).status).toBe(404)
    expect((await w.call(P.editor, 'POST', ticketPath(Bun.randomUUIDv7()))).status).toBe(404)
  })

  test('with a ticket the document is loaded before anybody connects; a refused one loads nothing', async () => {
    const { spec, documents } = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, ownerActor, projectId, { name: 'Loaded ahead', type: 'feature', description: 'Tickets' }), { userId: P.owner.userId })
    // another test counts on being the newest
    await w.t.admin`update specs set updated_at = now() - interval '1 day' where id = ${spec.id}`
    const doc = { id: documents[0]!.id, kind: documents[0]!.kind as SpecDocumentKind }
    // the first load of a document writes its first snapshot
    const loads = () => scalar(w.t.admin`select count(*)::int as n from spec_document_snapshots where document_id = ${doc.id}`)
    expect((await w.call(null, 'POST', ticketPath(doc.id))).status).toBe(401)
    expect((await w.call(P.outsider, 'POST', ticketPath(doc.id))).status).toBe(404)
    expect((await w.call(P.stranger, 'POST', ticketPath(doc.id))).status).toBe(404)
    await tick(150)
    expect(await loads()).toBe(0)

    const t = await ticketFor(P.editor, doc.id)
    await until(async () => (await loads()) === 1, 'the document loaded without a connection')
    const client = raw(socketUrl(t, doc.id))
    expect(await client.opened).toBe(true)
    client.send(syncMsg(0, Y.encodeStateVector(client.doc)))
    await until(() => client.syncFrames > 0 && yjsAdapter.toMarkdown(client.doc, doc.kind).length > 0, 'its text')
    const [row] = (await w.t.admin`select markdown from spec_documents where id = ${doc.id}`) as Array<{ markdown: string }>
    expect(yjsAdapter.toMarkdown(client.doc, doc.kind)).toBe(row!.markdown)
    expect(await loads()).toBe(1)
    client.ws.close()
    await client.closed
  })
})

describe('the socket', () => {
  test('two writers through two providers reach the same Markdown, and the database holds it', async () => {
    const doc = docs[0]!
    const a = provider(P.editor, doc.id, doc.kind)
    const b = provider(P.owner, doc.id, doc.kind)
    await until(() => a.status() === 'synced' && b.status() === 'synced', 'both synced')
    const seed = md(a.doc(), doc.kind)
    expect(md(b.doc(), doc.kind)).toBe(seed)
    for (let i = 0; i < 5; i++) {
      append(a.doc(), doc.kind, `A line ${i}.`)
      append(b.doc(), doc.kind, `B line ${i}.`)
    }
    await until(() => md(a.doc(), doc.kind) === md(b.doc(), doc.kind) && md(a.doc(), doc.kind).includes('A line 4.') && md(a.doc(), doc.kind).includes('B line 4.'), 'the same text')
    const final = md(a.doc(), doc.kind)
    await until(async () => (await storedMarkdown(doc.id, doc.kind)) === final, 'stored')
    // every update has a person, and the people's CRDT client ids are recorded
    const actors = (await w.t.admin`select distinct actor_user_id::text as id from spec_document_updates where document_id = ${doc.id}`) as Array<{ id: string }>
    expect(actors.map((r) => r.id).sort()).toEqual([P.editor.userId, P.owner.userId].sort())
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_doc_clients where document_id = ${doc.id}`)).toBeGreaterThanOrEqual(2)
    // organisation B sees none of it (RLS)
    expect(await scalar(w.t.db.withOrg(B, (tx) => tx.sql`select count(*)::int as n from spec_document_updates where document_id = ${doc.id}`))).toBe(0)
    for (const p of [a, b]) p.destroy()
    // the room unloads and the next load is the stored state
    await service.unloadRoom(doc.id)
    const c2 = provider(P.editor, doc.id, doc.kind)
    await until(() => c2.status() === 'synced', 'synced again')
    expect(md(c2.doc(), doc.kind)).toBe(final)
    c2.destroy()
  })

  test('a read connection’s update is never applied, broadcast or stored', async () => {
    const doc = docs[1]!
    const writer = raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id), { origin: ORIGIN, cookie: P.editor.cookie })
    const reader = raw(socketUrl(await ticketFor(P.viewer, doc.id), doc.id), { origin: ORIGIN, cookie: P.viewer.cookie })
    expect(await writer.opened).toBe(true)
    expect(await reader.opened).toBe(true)
    await until(() => writer.syncFrames > 0 && reader.syncFrames > 0, 'both synced')
    expect(reader.access).toEqual(['read-only:role'])
    const before = writer.syncFrames
    const edit = new Y.Doc()
    Y.applyUpdate(edit, Y.encodeStateAsUpdate(reader.doc))
    const out: Uint8Array[] = []
    edit.on('update', (u: Uint8Array) => out.push(u))
    append(edit, doc.kind, 'A viewer cannot write this.')
    reader.send(syncMsg(2, Y.mergeUpdates(out)))
    await until(() => reader.access.length === 2, 'read-only again')
    await tick(100)
    expect(writer.syncFrames).toBe(before)
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_document_updates where document_id = ${doc.id} and actor_user_id = ${P.viewer.userId}`)).toBe(0)
    expect(md(writer.doc, doc.kind)).not.toContain('A viewer cannot write this.')
    writer.ws.close()
    reader.ws.close()
  })

  test('an update with a node outside the schema (a raw script element) closes with 4422: stored nowhere, sent to nobody; an editor with enableContentCheck raises no contentError', async () => {
    const doc = docs[1]!
    const watcher = provider(P.owner, doc.id, doc.kind)
    await until(() => watcher.status() === 'synced', 'synced')
    // the headless editor of another connection, bound as SPC-03 binds the browser's
    const bound = bindEditor(watcher.doc(), doc.kind)
    try {
      const writer = raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id), { origin: ORIGIN, cookie: P.editor.cookie })
      expect(await writer.opened).toBe(true)
      await until(() => writer.syncFrames > 0, 'synced')
      const before = await newestUpdateId(doc.id)
      const edit = new Y.Doc()
      Y.applyUpdate(edit, Y.encodeStateAsUpdate(writer.doc))
      const out: Uint8Array[] = []
      edit.on('update', (u: Uint8Array) => out.push(u))
      edit.getXmlFragment(SPEC_COLLAB_FIELD).insert(0, [new Y.XmlElement('script')])
      writer.send(syncMsg(2, Y.mergeUpdates(out)))
      expect((await writer.closed).code).toBe(CLOSE.schema)
      await tick(300)
      expect(await newestUpdateId(doc.id)).toBe(before)
      expect(watcher.doc().getXmlFragment(SPEC_COLLAB_FIELD).toString()).not.toContain('<script')
      expect(md(watcher.doc(), doc.kind)).toBe(await storedMarkdown(doc.id, doc.kind))
      expect(bound.errors).toEqual([])
    } finally {
      bound.destroy()
      watcher.destroy()
    }
  })

  test('refusals close with 4401: a used ticket, an expired one, another document, another Origin, another session, organisation B', async () => {
    const doc = docs[0]!
    const other = docs[1]!
    const reason = async (url: string, headers: Record<string, string>) => {
      const r = raw(url, headers)
      return r.closed
    }
    const h = { origin: ORIGIN, cookie: P.editor.cookie }
    // used
    const used = await ticketFor(P.editor, doc.id)
    const first = raw(socketUrl(used, doc.id), h)
    expect(await first.opened).toBe(true)
    expect(await reason(socketUrl(used, doc.id), h)).toMatchObject({ code: CLOSE.ticket })
    first.ws.close()
    // expired
    const old = await ticketFor(P.editor, doc.id)
    w.clock.now += 61_000
    expect(await reason(socketUrl(old, doc.id), h)).toMatchObject({ code: CLOSE.ticket })
    // another document
    expect(await reason(socketUrl(await ticketFor(P.editor, doc.id), other.id), h)).toMatchObject({ code: CLOSE.ticket })
    // another Origin, and none
    expect(await reason(socketUrl(await ticketFor(P.editor, doc.id), doc.id), { ...h, origin: 'https://evil.example' })).toMatchObject({ code: CLOSE.ticket })
    expect(await reason(socketUrl(await ticketFor(P.editor, doc.id), doc.id), { cookie: P.editor.cookie })).toMatchObject({ code: CLOSE.ticket })
    // the cookie of another person's session
    expect(await reason(socketUrl(await ticketFor(P.editor, doc.id), doc.id), { origin: ORIGIN, cookie: P.owner.cookie })).toMatchObject({ code: CLOSE.ticket })
    // an A ticket on B's path opens nothing
    const t = await ticketFor(P.editor, doc.id)
    expect(await reason(socketUrl(t, doc.id).replace(`/orgs/${A}/`, `/orgs/${B}/`), h)).toMatchObject({ code: CLOSE.ticket })
    // and is not used by that attempt: it still opens A's document
    const ok = raw(socketUrl(t, doc.id), h)
    expect(await ok.opened).toBe(true)
    await until(() => ok.syncFrames > 0, 'synced')
    ok.ws.close()
    const lines = app.logs().filter((l) => l.event === 'specs.collab.upgrade')
    for (const r of ['ticket_used', 'ticket_expired', 'ticket_other_document', 'origin', 'ticket_other_session', 'ticket_unknown']) expect(lines.some((l) => l.reason === r)).toBe(true)
    expect(lines.some((l) => l.outcome === 'accepted' && l.status === 101)).toBe(true)
  })

  test('a message over SPECS_COLLAB_MAX_MESSAGE_BYTES closes with 4413; more than the burst with 4429', async () => {
    const doc = docs[1]!
    const h = { origin: ORIGIN, cookie: P.editor.cookie }
    const big = raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id), h)
    expect(await big.opened).toBe(true)
    big.send(new Uint8Array(config().maxMessageBytes + 1))
    expect((await big.closed).code).toBe(CLOSE.tooLarge)
    const fast = raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id), h)
    expect(await fast.opened).toBe(true)
    const query = frame((e) => encoding.writeVarUint(e, SPECS_COLLAB_MESSAGE.queryAwareness))
    for (let i = 0; i < config().messagesBurst + 10; i++) fast.send(query)
    expect((await fast.closed).code).toBe(CLOSE.rateLimited)
    const text = raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id), h)
    expect(await text.opened).toBe(true)
    text.ws.send('hello')
    expect((await text.closed).code).toBe(CLOSE.schema)
  })

  test('the 101st connection to a document and the 21st of a person get a plain 429', async () => {
    const doc = docs[2]!
    const ticketOf = (who: Person, documentId: string) =>
      w.t.db.withOrg(A, (tx) => issueTicket(tx, { userId: who.userId, sessionId: who.sessionId, documentId, nowMs: w.clock.now, ttlSeconds: 60, coediting: true }), { userId: who.userId })
    const upgrade = (ticket: string, documentId: string) =>
      fetch(`${wsBase.replace('ws', 'http')}/api/v1/orgs/${A}/collab?ticket=${ticket}&documentId=${documentId}`, {
        headers: { Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13', Origin: ORIGIN },
      })
    const open: Raw[] = []
    for (const who of ['e1', 'e2', 'e3', 'e4', 'e5'] as const) {
      for (let i = 0; i < 20; i++) {
        const t = await ticketOf(P[who], doc.id)
        tickets.push(t.ticket)
        open.push(raw(socketUrl({ url: `ws://localhost:8080/api/v1/orgs/${A}/collab`, ticket: t.ticket }, doc.id)))
      }
    }
    expect((await Promise.all(open.map((r) => r.opened))).every(Boolean)).toBe(true)
    await until(() => service.counts.ofDocument(doc.id) === 100, '100 connections')
    const t101 = await ticketOf(P.e6, doc.id)
    tickets.push(t101.ticket)
    const res = await upgrade(t101.ticket, doc.id)
    expect(res.status).toBe(429)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('limit_reached')
    // e1 has 20 open on this document: a 21st on another document is refused too
    const t21 = await ticketOf(P.e1, docs[3]!.id)
    tickets.push(t21.ticket)
    expect((await upgrade(t21.ticket, docs[3]!.id)).status).toBe(429)
    for (const r of open) r.ws.close()
    await until(() => service.counts.ofDocument(doc.id) === 0, 'all closed')
  }, 60_000)

  test('a revoked session closes its sockets with 4401 within 5 s', async () => {
    const doc = docs[0]!
    const second = await w.signIn(P.editor.email)
    const r = raw(socketUrl(await ticketFor(second, doc.id), doc.id), { origin: ORIGIN, cookie: second.cookie })
    const keep = raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id), { origin: ORIGIN, cookie: P.editor.cookie })
    expect(await r.opened).toBe(true)
    expect(await keep.opened).toBe(true)
    await until(() => r.syncFrames > 0 && keep.syncFrames > 0, 'synced')
    const started = Date.now()
    expect((await w.call(second, 'POST', '/api/v1/auth/sign-out')).status).toBe(200)
    expect((await r.closed).code).toBe(CLOSE.ticket)
    expect(Date.now() - started).toBeLessThan(5000)
    await tick(100)
    expect(keep.ws.readyState).toBe(WebSocket.OPEN)
    keep.ws.close()
  })

  test.each(['idle_expires_at', 'absolute_expires_at'] as const)('a session past its %s, of which nobody tells, closes its sockets with 4401 at the next look', async (limit) => {
    const doc = docs[0]!
    const second = await w.signIn(P.editor.email)
    const r = raw(socketUrl(await ticketFor(second, doc.id), doc.id), { origin: ORIGIN, cookie: second.cookie })
    const keep = raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id), { origin: ORIGIN, cookie: P.editor.cookie })
    expect(await r.opened).toBe(true)
    expect(await keep.opened).toBe(true)
    await until(() => r.syncFrames > 0 && keep.syncFrames > 0, 'synced')
    await service.closeRunOut()
    await tick(100)
    expect(r.ws.readyState).toBe(WebSocket.OPEN)
    await w.t.admin`update user_sessions set ${w.t.admin(limit)} = ${new Date(w.clock.now - 1000)} where id = ${second.sessionId}`
    await service.closeRunOut()
    expect((await r.closed).code).toBe(CLOSE.ticket)
    await tick(100)
    expect(keep.ws.readyState).toBe(WebSocket.OPEN)
    keep.ws.close()
  })

  test('a connection silent for SPECS_COLLAB_IDLE_CLOSE_SECONDS closes with 4408', async () => {
    const doc = docs[1]!
    const r = raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id), { origin: ORIGIN, cookie: P.editor.cookie })
    expect(await r.opened).toBe(true)
    await until(() => r.syncFrames > 0, 'synced')
    const room = await service.roomOf(doc.id)
    for (const conn of room?.conns ?? []) conn.lastMessageAt = w.clock.now - (config().idleCloseSeconds + 1) * 1000
    expect(service.closeIdle()).toBeGreaterThanOrEqual(1)
    expect((await r.closed).code).toBe(CLOSE.idle)
  })
})

describe('storage', () => {
  test('two loads at once seed the document once (one snapshot from its Markdown)', async () => {
    const doc = docs[4]!
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_document_snapshots where document_id = ${doc.id}`)).toBe(0)
    const [x, y] = await Promise.all([loadDocument(w.t.db, A, doc.id), loadDocument(w.t.db, A, doc.id)])
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_document_snapshots where document_id = ${doc.id}`)).toBe(1)
    expect([x?.seeded, y?.seeded].filter(Boolean).length).toBe(1)
    const markdown = ((await w.t.admin`select markdown as content from spec_documents where id = ${doc.id}`) as Array<{ content: string }>)[0]!.content
    expect(await storedMarkdown(doc.id, doc.kind)).toBe(markdown)
  })

  test('a version of a document nobody opened yet, while somebody opens it: both go through', async () => {
    const { spec, documents } = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, ownerActor, projectId, { name: 'Opened meanwhile', type: 'feature', description: 'Approve' }), { userId: P.owner.userId })
    // another test counts on being the newest
    await w.t.admin`update specs set updated_at = now() - interval '1 day' where id = ${spec.id}`
    const { id } = documents[0]!
    let opened: ReturnType<typeof loadDocument> | undefined
    await w.t.db.withOrg(A, async (tx) => {
      await tx.named('test.hold')`select 1 from spec_documents where id = ${id} for update`
      opened = loadDocument(w.t.db, A, id)
      await until(async () => (await scalar(w.t.admin`select count(*)::int as n from pg_locks where not granted and pid in (select pid from pg_stat_activity where datname = current_database())`)) > 0, 'the other one waits')
      expect(await loadDocumentInTx(tx, id)).toMatchObject({ documentId: id, seeded: true })
    })
    expect(await opened).toMatchObject({ documentId: id, seeded: false })
  })

  test('a page that goes for good in the moment in which somebody opens it is not there, and no error', async () => {
    const { spec, documents } = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, ownerActor, projectId, { name: 'Taken back meanwhile', type: 'feature', description: 'Approve' }), { userId: P.owner.userId })
    let opened: ReturnType<typeof loadDocument> | undefined
    await w.t.admin.begin(async (sql) => {
      await sql`delete from specs where id = ${spec.id}`
      opened = loadDocument(w.t.db, A, documents[0]!.id)
      await until(async () => (await scalar(w.t.admin`select count(*)::int as n from pg_locks where not granted and pid in (select pid from pg_stat_activity where datname = current_database())`)) > 0, 'the other one waits')
    })
    expect(await opened).toBeNull()
  })

  test('an approved document stores nothing (locked); a deleted one is gone', async () => {
    const doc = docs[5]!
    await loadDocument(w.t.db, A, doc.id)
    const d = new Y.Doc()
    const u: Uint8Array[] = []
    d.on('update', (x: Uint8Array) => u.push(x))
    d.getText('t').insert(0, 'x')
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${doc.id}`
    expect(await storeUpdates(w.t.db, A, doc.id, [{ update: u[0]!, actorUserId: P.editor.userId, source: 'person' }], [])).toEqual({ stored: false, reason: 'locked' })
    await w.t.admin`update spec_documents set lock = 'none' where id = ${doc.id}`
    expect(await storeUpdates(w.t.db, A, Bun.randomUUIDv7(), [{ update: u[0]!, actorUserId: P.editor.userId, source: 'person' }], [])).toEqual({ stored: false, reason: 'gone' })
    expect((await loadDocument(w.t.db, B, doc.id)) === null).toBe(true)
  })

  test('compaction keeps the document identical (Markdown and state vector) and deletes the updates it covers', async () => {
    const doc = docs[0]!
    const before = await storedMarkdown(doc.id, doc.kind)
    const loaded = await loadDocument(w.t.db, A, doc.id)
    const d = new Y.Doc()
    Y.applyUpdate(d, loaded!.snapshot.state)
    for (const u of loaded!.updates) Y.applyUpdate(d, u.update)
    const sv = Y.encodeStateVector(d)
    expect(loaded!.updates.length).toBeGreaterThan(0)
    const done = await compactDocument(w.t.db, A, doc.id)
    expect(done?.compacted).toBe(loaded!.updates.length)
    expect(await storedMarkdown(doc.id, doc.kind)).toBe(before)
    const after = await loadDocument(w.t.db, A, doc.id)
    expect(after!.updates).toEqual([])
    const e = new Y.Doc()
    Y.applyUpdate(e, after!.snapshot.state)
    expect(Y.encodeStateVector(e)).toEqual(sv)
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_document_snapshots where document_id = ${doc.id}`)).toBe(1)
    expect(projectId).not.toBe('')
  })

  test('ids that change length (…99, …100) are read in numeric order by the load, the fan-out read and compaction', async () => {
    const doc = docs[20]!
    await loadDocument(w.t.db, A, doc.id)
    const start = await idsChangeLengthNext('spec_document_updates')
    const d = new Y.Doc()
    const updates: Uint8Array[] = []
    d.on('update', (u: Uint8Array) => updates.push(u))
    const stored: bigint[] = []
    for (let i = 0; i < 8; i++) {
      d.getText('t').insert(i, String(i))
      const res = await storeUpdates(w.t.db, A, doc.id, [{ update: updates[i]!, actorUserId: P.editor.userId, source: 'person' }], [])
      if (!res.stored) throw new Error(res.reason)
      stored.push(res.lastId)
    }
    expect(String(stored[0]).length).toBeLessThan(String(stored[7]).length)
    // a room that applied …100 first skipped …98 and …99 (their ids are below its last one)
    expect((await readStoredAfter(w.t.db, A, doc.id, start)).updates.map((u) => u.id)).toEqual(stored)
    const loaded = await loadDocument(w.t.db, A, doc.id)
    expect(loaded!.updates.map((u) => u.id).filter((id) => id > start)).toEqual(stored)
    expect((await compactDocument(w.t.db, A, doc.id))?.uptoUpdateId).toBe(stored[7]!)
  })
})

describe('the Markdown copy, versions and server changes', () => {
  const row = async (documentId: string) =>
    ((await w.t.admin`select markdown, markdown_sha256 as sha, size_bytes as size, revision::int as revision from spec_documents where id = ${documentId}`) as Array<{
      markdown: string
      sha: string
      size: number
      revision: number
    }>)[0]!

  test('typing writes spec_documents.markdown, its hash, size and a new revision, with activity rows that hold no text', async () => {
    const doc = docs[6]!
    const seen: DocumentMaterialized[] = []
    onDocumentMaterialized('test.collab', async (e) => {
      seen.push(e)
    })
    try {
      const before = await row(doc.id)
      // The lists of specs say when a spec last changed and show the newest first: writing in one counts.
      const spec = async () =>
        ((await w.t.admin`select s.updated_at as at, (select l.id from specs l where l.org_id = s.org_id and l.project_id = s.project_id and l.deleted_at is null order by l.updated_at desc, l.id desc limit 1) = s.id as newest
          from specs s join spec_documents d on d.spec_id = s.id where d.id = ${doc.id}`) as Array<{ at: Date; newest: boolean }>)[0]!
      await w.t.admin`update specs set updated_at = now() - interval '1 day' where id = (select spec_id from spec_documents where id = ${doc.id})`
      expect((await spec()).newest).toBe(false)
      const a = provider(P.editor, doc.id, doc.kind)
      const b = provider(P.owner, doc.id, doc.kind)
      await until(() => a.status() === 'synced' && b.status() === 'synced', 'both synced')
      append(a.doc(), doc.kind, 'Materialized words.')
      append(b.doc(), doc.kind, 'More materialized words.')
      await until(() => md(a.doc(), doc.kind) === md(b.doc(), doc.kind) && md(a.doc(), doc.kind).includes('More materialized words.'), 'synced text')
      const final = md(a.doc(), doc.kind)
      await until(async () => (await row(doc.id)).markdown === final, 'the copy')
      const after = await row(doc.id)
      expect(after.revision).toBeGreaterThan(before.revision)
      expect(after.sha).toBe(new Bun.CryptoHasher('sha256').update(final).digest('hex'))
      expect(after.size).toBe(Buffer.byteLength(final))
      expect((await spec()).newest).toBe(true)
      expect(Date.now() - (await spec()).at.getTime()).toBeLessThan(60_000)
      const activity = (await w.t.admin`select data, source, actor_user_id::text as actor from spec_activity where object_id = ${doc.id} and verb = 'specs.document.changed' order by id`) as Array<{
        data: Record<string, unknown>
        source: string
        actor: string | null
      }>
      expect(activity.length).toBeGreaterThanOrEqual(1)
      expect(activity.at(-1)?.data).toMatchObject({ project_id: projectId, revision: after.revision, size_bytes: after.size })
      expect(JSON.stringify(activity)).not.toContain('materialized words')
      expect(activity.at(-1)?.source).toBe('person')
      expect([P.editor.userId, P.owner.userId]).toContain(activity.at(-1)?.actor as string)
      expect(await scalar(w.t.admin`select count(*)::int as n from audit_events where action = 'specs.document.changed' and target_id = ${doc.id}`)).toBe(activity.length)
      await until(() => seen.some((e) => e.documentId === doc.id && e.revision === after.revision), 'the handler')
      expect(seen.at(-1)).toMatchObject({ orgId: A, projectId, documentId: doc.id, kind: doc.kind })
      a.destroy()
      b.destroy()
    } finally {
      offDocumentMaterialized('test.collab')
    }
  })

  test('idle after a change: exactly one automatic version, with the CRDT state and the Markdown of that revision', async () => {
    const doc = docs[7]!
    const autos = () => scalar(w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${doc.id} and kind = 'auto' and state is not null`)
    expect(await autos()).toBe(0)
    const a = provider(P.editor, doc.id, doc.kind)
    await until(() => a.status() === 'synced', 'synced')
    append(a.doc(), doc.kind, 'Version me.')
    await tick(100)
    append(a.doc(), doc.kind, 'Version me too.')
    await until(async () => (await autos()) === 1, 'one version')
    await tick(800)
    expect(await autos()).toBe(1)
    const [v] = (await w.t.admin`select markdown, state from spec_document_versions where document_id = ${doc.id} and kind = 'auto' and state is not null`) as Array<{ markdown: string; state: Uint8Array }>
    expect(v!.markdown).toBe(md(a.doc(), doc.kind))
    const fromState = new Y.Doc()
    Y.applyUpdate(fromState, new Uint8Array(v!.state))
    expect(md(fromState, doc.kind)).toBe(v!.markdown)
    expect((await row(doc.id)).markdown).toBe(v!.markdown)
    a.destroy()
  })

  test('writeDocumentVersion stores a named version of the stored state (and materializes it first)', async () => {
    const doc = docs[7]!
    const out = await w.t.db.withOrg(A, (tx) => writeDocumentVersion(tx, doc.id, { kind: 'named', name: 'Before review', createdBy: P.owner.userId }, { audit: w.deps.auditSink, maxDocumentBytes: 12_000 }), {
      userId: P.owner.userId,
    })
    expect(out.revision).toBe((await row(doc.id)).revision)
    const [v] = (await w.t.admin`select kind, name, created_by::text as by, markdown from spec_document_versions where id = ${out.versionId}`) as Array<Record<string, string>>
    expect(v).toEqual({ kind: 'named', name: 'Before review', by: P.owner.userId, markdown: await storedMarkdown(doc.id, doc.kind) })
  })

  test('applyServerChange on an open document: one stored update of source server, seen by the clients, a new revision', async () => {
    const doc = docs[6]!
    const a = provider(P.editor, doc.id, doc.kind)
    await until(() => a.status() === 'synced', 'synced')
    const before = await row(doc.id)
    const maxId = await scalar(w.t.admin`select coalesce(max(id), 0)::int as n from spec_document_updates where document_id = ${doc.id}`)
    const out = await applyServerChange(A, doc.id, { kind: 'work_items', actorUserId: P.owner.userId, ref: 'COL-1' }, ({ doc: d, adapter, kind }) =>
      adapter.applyMarkdown(d, `${adapter.toMarkdown(d, kind)}\nA line the server wrote.\n`, kind, 'server'),
    )
    expect(out.revision).toBe(before.revision + 1)
    expect((await row(doc.id)).revision).toBe(out.revision)
    expect((await row(doc.id)).markdown).toContain('A line the server wrote.')
    const rows = (await w.t.admin`select source, source_ref as ref, actor_user_id::text as actor from spec_document_updates where document_id = ${doc.id} and id > ${maxId}`) as Array<Record<string, unknown>>
    expect(rows).toEqual([{ source: 'server', ref: { kind: 'work_items', ref: 'COL-1' }, actor: P.owner.userId }])
    await until(() => md(a.doc(), doc.kind).includes('A line the server wrote.'), 'the client sees it')
    a.destroy()
  })

  test('applyServerChange on a document nobody has open loads its room, changes it and lets it unload', async () => {
    const doc = docs[8]!
    expect(await service.roomOf(doc.id)).toBeNull()
    const out = await applyServerChange(A, doc.id, { kind: 'import' }, ({ doc: d, adapter, kind }) => adapter.applyMarkdown(d, `${adapter.toMarkdown(d, kind)}\nImported.\n`, kind, 'server'))
    expect(out.revision).toBe((await row(doc.id)).revision)
    expect(await storedMarkdown(doc.id, doc.kind)).toBe((await row(doc.id)).markdown)
    expect((await row(doc.id)).markdown).toContain('Imported.')
    await until(async () => (await service.roomOf(doc.id)) === null, 'unloaded', 3000)
    await expect(applyServerChange(A, Bun.randomUUIDv7(), { kind: 'system' }, () => undefined)).rejects.toMatchObject({ code: 'not_found' })
    // RLS: organisation B cannot change A's document
    await expect(applyServerChange(B, doc.id, { kind: 'system' }, () => undefined)).rejects.toMatchObject({ code: 'not_found' })
  })

  test('applyServerChange on a document that somebody deletes in this moment: it is not there, and "try again" is not the answer', async () => {
    const { spec, documents } = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, ownerActor, projectId, { name: 'Deleted meanwhile', type: 'feature', description: 'Approve' }), { userId: P.owner.userId })
    const { id } = documents[0]!
    const a = provider(P.owner, id, 'requirements')
    await until(() => a.status() === 'synced', 'synced')
    let changed: Promise<unknown> | undefined
    await w.t.admin.begin(async (sql) => {
      await sql`update specs set deleted_at = now() where id = ${spec.id}`
      await sql`update spec_documents set deleted_at = now() where id = ${id}`
      // what somebody types is being stored, and waits for the deletion; the change comes after it
      append(a.doc(), 'requirements', 'Typed.')
      await until(async () => (await scalar(w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)) > 0, 'the typed words wait')
      changed = applyServerChange(A, id, { kind: 'import' }, ({ doc: d, adapter, kind }) => adapter.applyMarkdown(d, `${adapter.toMarkdown(d, kind)}\nChanged.\n`, kind, 'server')).catch((err: unknown) => err)
      await Bun.sleep(100)
    })
    expect(await changed).toMatchObject({ code: 'not_found' })
    a.destroy()
  })

  test('a change that was stored by a process which ended before it wrote the copy: whoever opens the document next writes it (SOU-3)', async () => {
    const doc = docs[8]!
    await until(async () => (await service.roomOf(doc.id)) === null, 'unloaded', 3000)
    const loaded = (await loadDocument(w.t.db, A, doc.id))!
    expect(loaded.uncopied).toEqual([])
    const copy = docOf(loaded)
    const from = Y.encodeStateVector(copy)
    append(copy, doc.kind, 'Stored, and then the process ended.')
    await storeUpdates(w.t.db, A, doc.id, [{ update: Y.encodeStateAsUpdate(copy, from), actorUserId: P.owner.userId, source: 'server', sourceRef: { kind: 'suggestions', ref: Bun.randomUUIDv7() } }], [])
    const before = await row(doc.id)
    expect(before.markdown).not.toContain('Stored, and then')
    expect((await loadDocument(w.t.db, A, doc.id))!.uncopied).toMatchObject([{ actorUserId: P.owner.userId, source: 'server' }])
    const a = provider(P.viewer, doc.id, doc.kind)
    await until(async () => (await row(doc.id)).markdown.includes('Stored, and then the process ended.'), 'the copy')
    expect((await row(doc.id)).revision).toBe(before.revision + 1)
    expect((await loadDocument(w.t.db, A, doc.id))!.uncopied).toEqual([])
    a.destroy()
  })

  test('and when nobody opens it, the job writes the copy: once, a minute after the change, and tries again what failed (WLK-4)', async () => {
    const doc = docs[8]!
    const stored = async (text: string, mark = false) => {
      await until(async () => (await service.roomOf(doc.id)) === null, 'unloaded', 3000)
      const copy = docOf((await loadDocument(w.t.db, A, doc.id))!)
      const from = Y.encodeStateVector(copy)
      if (mark) copy.getMap('of nobody').set('mark', text)
      else append(copy, doc.kind, text)
      await storeUpdates(w.t.db, A, doc.id, [{ update: Y.encodeStateAsUpdate(copy, from), actorUserId: P.editor.userId, source: 'person' }], [])
    }
    const warned: string[] = []
    const log = { warn: (_: string, fields?: { event?: string }) => void warned.push(fields?.event ?? '') } as unknown as Parameters<LateCopies['run']>[3]
    const minute = () => Date.now() + 61_000
    const job = new LateCopies()
    await job.run(w.t.db, service, minute(), log)
    await stored('Typed, and then the server was killed.')
    const before = await row(doc.id)
    expect(before.markdown).not.toContain('Typed, and then')
    // the room that stored it may still write the copy
    expect(await job.run(w.t.db, service, Date.now(), log)).toEqual({ looked: 0, written: 0, failed: 0 })
    // a copy that cannot be written is tried again, not forgotten
    const down = { writeCopy: () => Promise.reject(new Error('the database is away')) }
    expect(await job.run(w.t.db, down, minute(), log)).toEqual({ looked: 1, written: 0, failed: 1 })
    expect(warned).toEqual(['specs.collab.copy_failed'])
    expect(await job.run(w.t.db, service, minute(), log)).toEqual({ looked: 1, written: 1, failed: 0 })
    const after = await row(doc.id)
    expect(after.markdown).toContain('Typed, and then the server was killed.')
    expect(after.revision).toBe(before.revision + 1)
    expect(await job.run(w.t.db, service, minute(), log)).toEqual({ looked: 0, written: 0, failed: 0 })
    // a change that leaves the words as they are is compared once
    await stored('m', true)
    expect(await job.run(w.t.db, service, minute(), log)).toEqual({ looked: 1, written: 0, failed: 0 })
    expect(await job.run(w.t.db, service, minute(), log)).toEqual({ looked: 0, written: 0, failed: 0 })
    expect((await row(doc.id)).revision).toBe(after.revision)
    // it gives up after five tries, and a new process looks at everything that is stored
    await stored('Typed a second time.')
    for (let i = 0; i < 5; i++) expect((await job.run(w.t.db, down, minute(), log)).failed).toBe(1)
    expect((await job.run(w.t.db, down, minute(), log)).looked).toBe(0)
    expect((await new LateCopies().run(w.t.db, service, minute(), log)).written).toBe(1)
    expect((await row(doc.id)).markdown).toContain('Typed a second time.')
  })

  test('a document over SPECS_MAX_DOCUMENT_BYTES keeps its last Markdown, and the next growing update closes with 4413', async () => {
    const doc = docs[8]!
    const a = provider(P.editor, doc.id, doc.kind)
    await until(() => a.status() === 'synced', 'synced')
    const before = await row(doc.id)
    append(a.doc(), doc.kind, 'x'.repeat(13_000))
    await until(async () => (await service.roomOf(doc.id))?.tooLarge === true, 'over the limit')
    expect((await row(doc.id)).markdown).toBe(before.markdown)
    append(a.doc(), doc.kind, 'One more line.')
    await until(() => a.status() === 'too-large', 'too-large')
    // deleting the long line sends it all again, without a reload: the Markdown copy is written and under the limit
    const fragment = a.doc().getXmlFragment(SPEC_COLLAB_FIELD)
    const long = fragment.toArray().findIndex((n) => n.toString().includes('x'.repeat(100)))
    expect(long).toBeGreaterThanOrEqual(0)
    fragment.delete(long, 1)
    await until(() => a.status() === 'synced', 'synced again')
    await until(async () => (await service.roomOf(doc.id))?.tooLarge === false && (await row(doc.id)).markdown.includes('One more line.'), 'the copy written again')
    expect((await row(doc.id)).markdown).not.toContain('x'.repeat(100))
    a.destroy()
  })
})

const newestUpdateId = async (documentId: string) => BigInt(await scalar(w.t.admin`select coalesce(max(id), 0)::int as n from spec_document_updates where document_id = ${documentId}`))

/** No update is stored twice: an instance never stores what it received from another. */
async function eachUpdateOnce(documentId: string): Promise<void> {
  const [c] = (await w.t.admin`select count(*)::int as n, count(distinct md5("update"))::int as d from spec_document_updates where document_id = ${documentId}`) as Array<{ n: number; d: number }>
  expect(c?.n).toBe(c?.d)
}

describe('two instances (M3: fan-out, presence, server changes, rights)', () => {
  let db2: Db
  let app2: WorldApp
  let servers2: RunningServers
  let service2: CollabService
  let wsBase2 = ''

  beforeAll(async () => {
    // instance two: its own pools and listener on the same database, its own server, sockets and rooms
    db2 = await createDb({ url: w.t.url, env: 'test', poolMax: 6 })
    app2 = w.app({ config: { port: 0, internalPort: 0 } })
    const webSockets = new WebSocketRouteRegistry()
    service2 = await startCollab({ db: db2, config: config(), logger: app2.deps.logger, authenticator: app2.deps.authenticator, audit: app2.deps.auditSink, now: () => w.clock.now, webSockets })
    // applyServerChange of this process stays instance one's
    setActiveCollabService(service)
    servers2 = startServers({ deps: app2.deps, publicApp: app2.publicApp, internalApp: app2.internalApp, webSockets })
    wsBase2 = `ws://127.0.0.1:${servers2.public.port}`
  }, 60_000)

  afterAll(async () => {
    await service2?.close()
    servers2?.forceClose()
    await db2?.close()
    const logs = (app2?.lines ?? []).join('\n')
    for (const t of tickets) expect(logs.includes(t)).toBe(false)
  })

  test('an edit on one instance reaches a person on the other within 1 s, both ways, stored once', async () => {
    const doc = docs[9]!
    const a = provider(P.e1, doc.id, doc.kind)
    const b = provider(P.e2, doc.id, doc.kind, wsBase2)
    await until(() => a.status() === 'synced' && b.status() === 'synced', 'both synced')
    expect(await service.roomOf(doc.id)).not.toBeNull()
    expect(await service2.roomOf(doc.id)).not.toBeNull()
    for (const [from, to, line] of [
      [a, b, 'Typed on instance one.'],
      [b, a, 'Typed on instance two.'],
    ] as const) {
      const started = Date.now()
      append(from.doc(), doc.kind, line)
      await until(() => md(to.doc(), doc.kind).includes(line), line, 3000)
      expect(Date.now() - started).toBeLessThan(1000)
    }
    const final = md(a.doc(), doc.kind)
    expect(md(b.doc(), doc.kind)).toBe(final)
    await until(async () => (await storedMarkdown(doc.id, doc.kind)) === final, 'stored')
    await eachUpdateOnce(doc.id)
    const newest = await newestUpdateId(doc.id)
    await until(async () => (await service.roomOf(doc.id))?.lastStoredId === newest && (await service2.roomOf(doc.id))?.lastStoredId === newest, 'both rooms at the newest id')
    a.destroy()
    b.destroy()
  })

  test('presence on one instance is seen on the other within 1 s, with the server’s user, and leaves with the person', async () => {
    const doc = docs[9]!
    const a = provider(P.e1, doc.id, doc.kind)
    const b = provider(P.e2, doc.id, doc.kind, wsBase2)
    await until(() => a.status() === 'synced' && b.status() === 'synced', 'both synced')
    const id = a.doc().clientID
    const started = Date.now()
    a.awareness.setLocalStateField('cursor', { anchor: 7 })
    const seen = () => b.awareness.getStates().get(id) as { cursor?: { anchor: number }; user?: { id: string } } | undefined
    await until(() => seen()?.cursor?.anchor === 7, 'the cursor on instance two', 3000)
    expect(Date.now() - started).toBeLessThan(1000)
    expect(seen()?.user?.id).toBe(P.e1.userId)
    a.destroy()
    await until(() => !b.awareness.getStates().has(id), 'gone on instance two', 3000)
    b.destroy()
  })

  test('applyServerChange on the instance without the room: one stored update, seen on the other instance', async () => {
    const doc = docs[10]!
    const a = provider(P.e1, doc.id, doc.kind)
    await until(() => a.status() === 'synced', 'synced')
    expect(await service2.roomOf(doc.id)).toBeNull()
    const before = await newestUpdateId(doc.id)
    await service2.applyServerChange(A, doc.id, { kind: 'work_items', actorUserId: P.owner.userId, ref: 'COL-2' }, ({ doc: d, adapter, kind }) =>
      adapter.applyMarkdown(d, `${adapter.toMarkdown(d, kind)}\nWritten by instance two.\n`, kind, 'server'),
    )
    await until(() => md(a.doc(), doc.kind).includes('Written by instance two.'), 'seen on instance one', 3000)
    await tick(100)
    const rows = (await w.t.admin`select source, source_ref as ref from spec_document_updates where document_id = ${doc.id} and id > ${before.toString()}::bigint`) as Array<Record<string, unknown>>
    expect(rows).toEqual([{ source: 'server', ref: { kind: 'work_items', ref: 'COL-2' } }])
    expect((await service.roomOf(doc.id))?.lastStoredId).toBe(await newestUpdateId(doc.id))
    a.destroy()
  })

  test('demoted to viewer: read-only on both instances within 2 s; an editor again: writes again', async () => {
    const doc = docs[11]!
    const one = raw(socketUrl(await ticketFor(P.r1, doc.id), doc.id), { origin: ORIGIN, cookie: P.r1.cookie })
    const two = raw(socketUrl(await ticketFor(P.r1, doc.id), doc.id, wsBase2), { origin: ORIGIN, cookie: P.r1.cookie })
    expect(await one.opened).toBe(true)
    expect(await two.opened).toBe(true)
    await until(() => one.syncFrames > 0 && two.syncFrames > 0, 'synced')
    const started = Date.now()
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, ownerActor, projectId, P.r1.userId, 'viewer'), { userId: P.owner.userId })
    await until(() => one.access.at(-1) === 'read-only:role' && two.access.at(-1) === 'read-only:role', 'read-only on both', 3000)
    expect(Date.now() - started).toBeLessThan(2000)
    // an update the downgraded connection still sends is not stored, and it reloads (4409: it shows unstored text)
    const before = await newestUpdateId(doc.id)
    append(two.doc, doc.kind, 'Not stored.')
    two.send(syncMsg(2, Y.encodeStateAsUpdate(two.doc)))
    expect((await two.closed).code).toBe(CLOSE.reload)
    expect(await newestUpdateId(doc.id)).toBe(before)
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, ownerActor, projectId, P.r1.userId, 'editor'), { userId: P.owner.userId })
    await until(() => one.access.at(-1) === 'write:granted', 'write again', 3000)
    one.ws.close()
  })

  test('the system of the project is switched off (RPL-9): who edits a document only reads on both instances within 2 s; opened again: writes again', async () => {
    const { old, successor, doc } = await w.t.db.withOrg(
      A,
      async (tx) => {
        const old = await createProject(tx, sctx, ownerActor, { name: 'Old system', key: 'COLO', description: 'RPL-9', visibility: 'private' })
        await putMember(tx, sctx, ownerActor, old.id, P.r1.userId, 'editor')
        const { documents } = await createSpec(tx, sctx, ownerActor, old.id, { name: 'Counter', type: 'feature', description: 'What it did' })
        const successor = await createProject(tx, sctx, ownerActor, { name: 'What replaces it', key: 'COLN', description: 'RPL-9', visibility: 'private' })
        return { old, successor, doc: { id: documents[0]!.id, kind: documents[0]!.kind as SpecDocumentKind } }
      },
      { userId: P.owner.userId },
    )
    const routes = `/api/v1/orgs/${A}/spec-projects`
    const plan = await w.call(P.owner, 'POST', `${routes}/${successor.id}/parity`, { name: 'Old to new', old: { projectId: old.id, folderId: null }, new: { folderId: null } })
    expect(plan.status).toBe(201)
    const closing = `${routes}/${successor.id}/parity/${plan.body.id}/closing`
    const started = await w.call(P.owner, 'POST', closing)
    expect(started.status).toBe(200)
    const one = raw(socketUrl(await ticketFor(P.r1, doc.id), doc.id), { origin: ORIGIN, cookie: P.r1.cookie })
    const two = raw(socketUrl(await ticketFor(P.r1, doc.id), doc.id, wsBase2), { origin: ORIGIN, cookie: P.r1.cookie })
    await until(() => one.syncFrames > 0 && two.syncFrames > 0, 'synced')
    const on = new Date(w.clock.now).toISOString().slice(0, 10)
    const at = Date.now()
    const closed = await w.call(P.owner, 'POST', `${closing}/close`, { version: started.body.list.version, on, reason: 'Nobody uses it any more' })
    expect(closed.status).toBe(200)
    await until(() => one.access.at(-1) === 'read-only:role' && two.access.at(-1) === 'read-only:role', 'read-only on both', 3000)
    expect(Date.now() - at).toBeLessThan(2000)
    // what somebody types into the page that is still open is not stored
    const before = await newestUpdateId(doc.id)
    append(two.doc, doc.kind, 'Not stored either.')
    two.send(syncMsg(2, Y.encodeStateAsUpdate(two.doc)))
    expect((await two.closed).code).toBe(CLOSE.reload)
    expect(await newestUpdateId(doc.id)).toBe(before)
    expect((await w.call(P.owner, 'POST', `${closing}/reopen`, { version: closed.body.list.version })).status).toBe(200)
    await until(() => one.access.at(-1) === 'write:granted', 'write again', 3000)
    one.ws.close()
  })

  test('made a viewer of the organisation: read-only on both instances within 2 s, whatever the role in the project is; an editor again: writes again', async () => {
    const doc = docs[11]!
    const open = async (base: string) => {
      const r = raw(socketUrl(await ticketFor(P.r1, doc.id), doc.id, base), { origin: ORIGIN, cookie: P.r1.cookie })
      expect(await r.opened).toBe(true)
      return r
    }
    const both = [await open(wsBase), await open(wsBase2)]
    await until(() => both.every((r) => r.syncFrames > 0), 'synced')
    const become = async (role: string) => expect((await w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/members/${P.r1.userId}`, { role })).status).toBe(200)
    const started = Date.now()
    await become('viewer')
    await until(() => both.every((r) => r.access.at(-1) === 'read-only:role'), 'read-only on both', 3000)
    expect(Date.now() - started).toBeLessThan(2000)
    const before = await newestUpdateId(doc.id)
    append(both[1]!.doc, doc.kind, 'Written by a viewer.')
    both[1]!.send(syncMsg(2, Y.encodeStateAsUpdate(both[1]!.doc)))
    expect((await both[1]!.closed).code).toBe(CLOSE.reload)
    expect(await newestUpdateId(doc.id)).toBe(before)
    await become('editor')
    await until(() => both[0]!.access.at(-1) === 'write:granted', 'write again', 3000)
    both[0]!.ws.close()
  })

  test('removed from the project or the organisation: closed with 4403 on both instances within 2 s; the event stream ends', async () => {
    const doc = docs[12]!
    const open = async (who: Person, base: string) => {
      const r = raw(socketUrl(await ticketFor(who, doc.id), doc.id, base), { origin: ORIGIN, cookie: who.cookie })
      expect(await r.opened).toBe(true)
      return r
    }
    const r2 = [await open(P.r2, wsBase), await open(P.r2, wsBase2)]
    const r3 = [await open(P.r3, wsBase), await open(P.r3, wsBase2)]
    await until(() => [...r2, ...r3].every((r) => r.syncFrames > 0), 'synced')
    const stream = await openEvents(P.r2)
    expect(stream.status).toBe(200)
    let started = Date.now()
    await w.t.db.withOrg(A, (tx) => removeMember(tx, sctx, ownerActor, projectId, P.r2.userId), { userId: P.owner.userId })
    for (const r of r2) expect((await r.closed).code).toBe(CLOSE.accessLost)
    expect(Date.now() - started).toBeLessThan(2000)
    await until(() => stream.done, 'the stream ended', 3000)
    expect(r3.every((r) => r.ws.readyState === WebSocket.OPEN)).toBe(true)
    // the organisation's removal checks every room of the organisation
    started = Date.now()
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/members/${P.r3.userId}`)).status).toBe(204)
    for (const r of r3) expect((await r.closed).code).toBe(CLOSE.accessLost)
    expect(Date.now() - started).toBeLessThan(2000)
  })

  describe('what changed since the ticket was given', () => {
    /** Somebody new in the organisation, with a role in the project. */
    const newPerson = async (name: string, role: 'viewer' | 'commenter' | 'editor' = 'editor'): Promise<Person> => {
      const person = await w.signIn(`col-${name}-${Bun.randomUUIDv7().slice(-12)}@a.test`)
      await addMember(w, A, person, 'editor')
      await inProject((tx) => putMember(tx, sctx, ownerActor, projectId, person.userId, role))
      return person
    }
    const inProject = <T>(change: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, change, { userId: P.owner.userId })
    const connect = (who: Person, t: CollabTicket, documentId: string, base = wsBase, cookie: string | undefined = who.cookie) => raw(socketUrl(t, documentId, base), { origin: ORIGIN, ...(cookie ? { cookie } : {}) })

    test('taken out of the project, or of the organisation: 4403 on both instances, without a word of the document', async () => {
      const doc = docs[12]!
      const [one, two] = [await newPerson('out-project'), await newPerson('out-org')]
      const given = [await ticketFor(one, doc.id), await ticketFor(one, doc.id), await ticketFor(two, doc.id)] as const
      await inProject((tx) => removeMember(tx, sctx, ownerActor, projectId, one.userId))
      expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/members/${two.userId}`)).status).toBe(204)
      // long enough for the check of the open connections to be over: these come after it
      await tick(400)
      for (const r of [connect(one, given[0], doc.id), connect(one, given[1], doc.id, wsBase2), connect(two, given[2], doc.id)]) {
        expect((await r.closed).code).toBe(CLOSE.accessLost)
        expect(r.syncFrames).toBe(0)
        expect(r.access).toEqual([])
      }
    })

    test('another role: an editor who only views now writes nothing, and a viewer who edits now writes', async () => {
      const doc = docs[12]!
      const [less, more] = [await newPerson('less'), await newPerson('more', 'viewer')]
      const [ofLess, ofMore] = [await ticketFor(less, doc.id), await ticketFor(more, doc.id)]
      expect([ofLess.access, ofMore.access]).toEqual(['write', 'read'])
      await inProject(async (tx) => {
        await putMember(tx, sctx, ownerActor, projectId, less.userId, 'viewer')
        await putMember(tx, sctx, ownerActor, projectId, more.userId, 'editor')
      })
      await tick(400)
      const [a, b] = [connect(less, ofLess, doc.id), connect(more, ofMore, doc.id)]
      await until(() => a.syncFrames > 0 && b.syncFrames > 0, 'synced')
      expect(a.access).toEqual(['read-only:role'])
      expect(b.access).toEqual(['write:granted'])
      const before = await newestUpdateId(doc.id)
      append(a.doc, doc.kind, 'Written by somebody who only views now.')
      a.send(syncMsg(2, Y.encodeStateAsUpdate(a.doc)))
      // refused, and told why once more
      await until(() => a.access.length === 2, 'refused')
      expect(a.access).toEqual(['read-only:role', 'read-only:role'])
      expect(await newestUpdateId(doc.id)).toBe(before)
      append(b.doc, doc.kind, 'Written by somebody who edits now.')
      b.send(syncMsg(2, Y.encodeStateAsUpdate(b.doc)))
      await until(async () => (await newestUpdateId(doc.id)) !== before, 'stored')
      await until(() => md(a.doc, doc.kind).includes('Written by somebody who edits now.'), 'the reader reads along')
      expect(await storedMarkdown(doc.id, doc.kind)).not.toContain('Written by somebody who only views now.')
      a.ws.close()
      b.ws.close()
    })

    test('signed out: a ticket opens nothing any more, also without the cookie that went with the session', async () => {
      const doc = docs[12]!
      const who = await newPerson('signed-out')
      const given = [await ticketFor(who, doc.id), await ticketFor(who, doc.id)] as const
      expect((await w.call(who, 'POST', '/api/v1/auth/sign-out')).status).toBe(200)
      await tick(100)
      for (const r of [connect(who, given[0], doc.id), raw(socketUrl(given[1], doc.id), { origin: ORIGIN })]) {
        expect((await r.closed).code).toBe(CLOSE.ticket)
        expect(r.syncFrames).toBe(0)
      }
    })

    test('taken out at the very moment they come in, 20 rounds: nobody stays connected', async () => {
      const doc = docs[12]!
      const who = await newPerson('at-once')
      for (let round = 0; round < 20; round++) {
        await inProject((tx) => putMember(tx, sctx, ownerActor, projectId, who.userId, 'editor'))
        await tick(200)
        const t = await ticketFor(who, doc.id)
        const r = connect(who, t, doc.id, round % 2 ? wsBase2 : wsBase)
        await tick(round % 10)
        const removed = inProject((tx) => removeMember(tx, sctx, ownerActor, projectId, who.userId))
        expect({ round, code: (await r.closed).code }).toEqual({ round, code: CLOSE.accessLost })
        await removed
        // the limit on tickets counts per minute
        w.clock.now += 5000
      }
    }, 60_000)
  })

  test('both instances storing at once for 20 rounds: one order of ids, both rooms, the database and the Markdown copy agree', async () => {
    const doc = docs[13]!
    const a = provider(P.e1, doc.id, doc.kind)
    const b = provider(P.e2, doc.id, doc.kind, wsBase2)
    await until(() => a.status() === 'synced' && b.status() === 'synced', 'both synced')
    const lines: string[] = []
    for (let i = 0; i < 20; i++) {
      append(a.doc(), doc.kind, `One ${i}.`)
      append(b.doc(), doc.kind, `Two ${i}.`)
      lines.push(`One ${i}.`, `Two ${i}.`)
      await tick(5)
    }
    const complete = (text: string) => lines.every((l) => text.includes(l))
    await until(() => md(a.doc(), doc.kind) === md(b.doc(), doc.kind) && complete(md(a.doc(), doc.kind)), 'the same text on both', 10_000)
    const final = md(a.doc(), doc.kind)
    await until(async () => (await storedMarkdown(doc.id, doc.kind)) === final, 'stored')
    await eachUpdateOnce(doc.id)
    const newest = await newestUpdateId(doc.id)
    await until(async () => (await service.roomOf(doc.id))?.lastStoredId === newest && (await service2.roomOf(doc.id))?.lastStoredId === newest, 'both rooms at the newest id')
    const copy = async () => ((await w.t.admin`select markdown from spec_documents where id = ${doc.id}`) as Array<{ markdown: string }>)[0]?.markdown
    await until(async () => (await copy()) === final, 'the Markdown copy is the final text', 5000)
    a.destroy()
    b.destroy()
  }, 30_000)

  test('two instances loading a new document at once seed it once', async () => {
    const doc = docs[14]!
    const snapshots = () => scalar(w.t.admin`select count(*)::int as n from spec_document_snapshots where document_id = ${doc.id}`)
    expect(await snapshots()).toBe(0)
    const [x, y] = await Promise.all([loadDocument(w.t.db, A, doc.id), loadDocument(db2, A, doc.id)])
    expect(await snapshots()).toBe(1)
    expect([x?.seeded, y?.seeded].filter(Boolean).length).toBe(1)
    const a = provider(P.e1, doc.id, doc.kind)
    const b = provider(P.e2, doc.id, doc.kind, wsBase2)
    await until(() => a.status() === 'synced' && b.status() === 'synced', 'both synced')
    expect(md(a.doc(), doc.kind)).toBe(md(b.doc(), doc.kind))
    a.destroy()
    b.destroy()
  })
})

const eventsPath = (orgId = A, pid = projectId) => `/api/v1/orgs/${orgId}/spec-projects/${pid}/events`

interface EventStream {
  status: number
  events: SpecsProjectEvent[]
  text: string
  done: boolean
  close(): Promise<void>
}
const eventStreams: EventStream[] = []

/** The project event stream as `who`, read as it comes (until `close()`). */
/** A stream's sign of life. */
const ALIVE = `event: ${SPECS_STREAM_ALIVE_EVENT}\ndata:1\n\n`

async function openEvents(who: Person, opts: { lastEventId?: string; query?: string } = {}): Promise<EventStream> {
  const headers: Record<string, string> = { cookie: who.cookie, accept: 'text/event-stream' }
  if (opts.lastEventId) headers['last-event-id'] = opts.lastEventId
  const res = await w.fetch(`${BASE}${eventsPath()}${opts.query ?? ''}`, { headers })
  const s: EventStream = { status: res.status, events: [], text: '', done: false, close: async () => undefined }
  if (res.status !== 200 || !res.body) {
    s.text = await res.text()
    s.done = true
    return s
  }
  const reader = (res.body as ReadableStream<Uint8Array | string>).getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  s.close = async () => {
    await reader.cancel().catch(() => undefined)
  }
  void (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        const chunk = typeof value === 'string' ? value : decoder.decode(value, { stream: true })
        s.text += chunk
        buffer += chunk
        for (let at = buffer.indexOf('\n\n'); at >= 0; at = buffer.indexOf('\n\n')) {
          const data = buffer
            .slice(0, at)
            .split('\n')
            .find((l) => l.startsWith('data: '))
          buffer = buffer.slice(at + 2)
          if (data) s.events.push(JSON.parse(data.slice(6)) as SpecsProjectEvent)
        }
      }
    } catch {
      // cancelled
    } finally {
      s.done = true
    }
  })()
  eventStreams.push(s)
  return s
}

const serverLine = (documentId: string, line: string) =>
  applyServerChange(A, documentId, { kind: 'system' }, ({ doc: d, adapter, kind }) => adapter.applyMarkdown(d, `${adapter.toMarkdown(d, kind)}\n${line}\n`, kind, 'server'))

const activityAfter = async (after: string) =>
  (await w.t.admin`select id::text as id, document_id::text as "documentId" from spec_activity a where project_id = ${projectId} and id > ${after}::bigint order by a.id`) as Array<{ id: string; documentId: string | null }>

const newestActivity = async () => ((await w.t.admin`select coalesce(max(id), 0)::text as id from spec_activity where project_id = ${projectId}`) as Array<{ id: string }>)[0]!.id

/** The organisation makes its own sign-in a must for people of the editor's domain, while `work` runs. */
async function withOwnSignIn(work: (on: () => Promise<void>) => Promise<void>): Promise<void> {
  const [domain, provider] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const own = `lst3-${provider.slice(-8)}.test`
  const email = P.editor.email
  try {
    await work(async () => {
      await w.t.admin`update users set primary_email = ${`editor@${own}`} where id = ${P.editor.userId}`
      await w.t.admin`insert into org_domains (id, org_id, domain, token_hash, token_enc, state, verified_at) values (${domain}, ${A}, ${own}, ${Buffer.alloc(32)}, ${Buffer.alloc(32)}, 'verified', now())`
      await w.t.admin`
        insert into org_identity_providers (id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_enc, tested_at, enforced)
        values (${provider}, ${A}, 'oidc', 'The sign-in of the company', 'active', 'https://idp.shop.example', 'nexgile', ${Buffer.alloc(32)}, now(), true)`
      await w.t.db.withOrg(A, (tx) => tellPeopleOfTheDomains(tx))
    })
  } finally {
    await w.t.admin`delete from org_identity_providers where id = ${provider}`
    await w.t.admin`delete from org_domains where id = ${domain}`
    await w.t.admin`update users set primary_email = ${email} where id = ${P.editor.userId}`
  }
}

test('a socket that is open when the organisation turns its own sign-in on ends for whoever signed in elsewhere, and for nobody else (LST-3)', async () => {
  const doc = docs[0]!
  const [theirs, others] = [raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id)), raw(socketUrl(await ticketFor(P.commenter, doc.id), doc.id))]
  await until(() => theirs.syncFrames > 0 && others.syncFrames > 0, 'both synced')
  const tickets = { theirs: await ticketFor(P.editor, doc.id), others: await ticketFor(P.commenter, doc.id) }
  await withOwnSignIn(async (on) => {
    await on()
    expect(await theirs.closed).toEqual({ code: 4403, reason: 'sso_required' })
    expect(await Promise.race([others.closed, tick(300).then(() => 'open')])).toBe('open')
    // nor does a ticket of the minute before let them in
    const late = raw(socketUrl(tickets.theirs, doc.id))
    expect([await late.closed, late.syncFrames]).toEqual([{ code: 4403, reason: 'sso_required' }, 0])
    const more = raw(socketUrl(tickets.others, doc.id))
    await until(() => more.syncFrames > 0, 'the others come in')
    more.ws.close()
  }).finally(() => others.ws.close())
})

test.each([
  ['suspended', `suspended_at = now(), suspended_reason = 'test', suspended_by = 'operator@nexgile.test'`, 'suspended_at = null, suspended_reason = null, suspended_by = null'],
  ['its own key taken away', 'key_locked_at = now()', 'key_locked_at = null'],
])('the organisation is halted (%s): open sockets end, and a ticket of the minute before opens nothing', async (_, halt, goOn) => {
  const doc = docs[0]!
  const open = [raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id)), raw(socketUrl(await ticketFor(P.commenter, doc.id), doc.id))]
  await until(() => open.every(({ syncFrames }) => syncFrames > 0), 'both synced')
  const ticket = await ticketFor(P.editor, doc.id)
  const set = (what: string) => w.t.admin.unsafe(`update organizations set ${what} where id = '${A}'`)
  try {
    await set(halt)
    await w.t.admin`select pg_notify(${MEMBERSHIP_CHANGED_CHANNEL}, ${JSON.stringify({ org_id: A, user_id: null })})`
    for (const one of open) expect(await Promise.race([one.closed, tick(2000).then(() => 'open')])).toEqual({ code: 4403, reason: 'access lost' })
    const late = raw(socketUrl(ticket, doc.id))
    expect([await late.closed, late.syncFrames]).toEqual([{ code: 4403, reason: 'access lost' }, 0])
  } finally {
    await set(goOn)
  }
  const again = raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id))
  await until(() => again.syncFrames > 0, 'it goes on')
  again.ws.close()
})

describe('the addresses from which an organisation is reached (CTL-4)', () => {
  test('a ticket counts at one of them alone, and an open socket ends when its own is not in the list any more', async () => {
    // a copy behind one proxy, which says from where a socket comes
    const third = w.app({ config: { port: 0, internalPort: 0, trustProxyHops: 1 } })
    const webSockets = new WebSocketRouteRegistry()
    const lists = third.deps.addressLists
    const more = await startCollab({ db: w.t.db, config: config(), logger: third.deps.logger, authenticator: third.deps.authenticator, audit: third.deps.auditSink, now: () => w.clock.now, webSockets, addresses: { lists, trustProxyHops: 1 } })
    setActiveCollabService(service)
    const running = startServers({ deps: third.deps, publicApp: third.publicApp, internalApp: third.internalApp, webSockets })
    const list = (mode: 'watch' | 'on' | null) => onlyFromOffice(w, A, mode, [third])
    const doc = docs[0]!
    const from = async (ip: string, more: Record<string, string> = {}) => raw(socketUrl(await ticketFor(P.editor, doc.id), doc.id, `ws://127.0.0.1:${running.public.port}`), { origin: ORIGIN, 'x-forwarded-for': ip, ...more })
    const sockets: Raw[] = []
    const works = async (r: Raw) => {
      sockets.push(r)
      expect(await r.opened).toBe(true)
      await until(() => r.syncFrames > 0, 'the document')
    }
    try {
      await list('watch')
      const [home, office] = [await from(HOME), await from(OFFICE)]
      await works(home)
      await works(office)
      await list('on')
      expect(await home.closed).toEqual({ code: 4403, reason: 'address_refused' })
      expect(await (await from(HOME)).closed).toEqual({ code: 4403, reason: 'address_refused' })
      // what the caller writes itself in front of the proxy's word does not count
      expect(await (await from(`${OFFICE}, ${HOME}`)).closed).toEqual({ code: 4403, reason: 'address_refused' })
      await works(await from(OFFICE))
      expect(await Promise.race([office.closed, tick(300).then(() => 'open')])).toBe('open')
      await list(null)
      await works(await from(HOME))
    } finally {
      await list(null)
      for (const { ws } of sockets) ws.close()
      await more.close()
      running.forceClose()
    }
  })

  test('the event stream of a project ends for who is elsewhere, and is not opened from there', async () => {
    const path = `${BASE}${eventsPath()}`
    const open = (ip: string) => w.fetch(path, { headers: { cookie: P.commenter.cookie, 'x-test-ip': ip } })
    const readers = [HOME, OFFICE].map(async (ip) => (await open(ip)).body!.getReader())
    const [home, office] = [await readers[0]!, await readers[1]!]
    const isOver = async (reader: typeof home) => {
      for (;;) if ((await reader.read()).done) return true
    }
    const over = [isOver(home), isOver(office)]
    try {
      await onlyFromOffice(w, A, 'on', [w])
      expect(await over[0]).toBe(true)
      expect((await open(HOME)).status).toBe(403)
      expect(await Promise.race([over[1], tick(300).then(() => 'open')])).toBe('open')
    } finally {
      await onlyFromOffice(w, A, null, [w])
      await office.cancel()
    }
  })
})

describe('the project event stream (M3)', () => {
  afterAll(async () => {
    await Promise.all(eventStreams.map((s) => s.close()))
  })

  test('a change reaches an open stream within 1 s: ids and types, never the text', async () => {
    const s = await openEvents(P.viewer)
    expect(s.status).toBe(200)
    await until(() => s.text.includes(': connected'), 'connected')
    expect(s.text.startsWith('retry: 3000\n')).toBe(true)
    const doc = docs[9]!
    await serverLine(doc.id, 'A private line 42.')
    const changed = Date.now()
    await until(() => s.events.some((e) => e.documentId === doc.id), 'the event', 3000)
    expect(Date.now() - changed).toBeLessThan(1000)
    const e = s.events.find((x) => x.documentId === doc.id)!
    expect(e).toMatchObject({ type: 'document.changed', verb: 'specs.document.changed', objectType: 'document', objectId: doc.id })
    expect(e.id).toMatch(/^[1-9][0-9]*$/)
    expect(Object.keys(e).sort()).toEqual(['at', 'documentId', 'id', 'objectId', 'objectType', 'specId', 'type', 'verb'])
    expect(s.text.includes('A private line 42.')).toBe(false)
    await s.close()
  })

  test('a reconnect with Last-Event-ID, or ?lastEventId=, gets every event after it, in order, none twice', async () => {
    const doc = docs[10]!
    const s = await openEvents(P.viewer)
    await until(() => s.text.includes(': connected'), 'connected')
    await serverLine(doc.id, 'First resume line.')
    await until(() => s.events.some((e) => e.documentId === doc.id), 'the first event', 3000)
    const last = s.events.find((e) => e.documentId === doc.id)!.id
    await s.close()
    await serverLine(doc.id, 'Second resume line.')
    await serverLine(doc.id, 'Third resume line.')
    const expected = (await activityAfter(last)).map((r) => r.id)
    expect(expected.length).toBeGreaterThanOrEqual(2)
    for (const opts of [{ lastEventId: last }, { query: `?lastEventId=${last}` }]) {
      const r = await openEvents(P.viewer, opts)
      await until(() => r.events.length >= expected.length, 'the missed events', 3000)
      await tick(100)
      expect(r.events.map((e) => e.id)).toEqual(expected)
      await r.close()
    }
  })

  test('event ids that change length (…99, …100) come in numeric order, none twice', async () => {
    const doc = docs[10]!
    const last = (await idsChangeLengthNext('spec_activity')).toString()
    for (const line of ['Length line one.', 'Length line two.', 'Length line three.', 'Length line four.']) await serverLine(doc.id, line)
    const expected = (await activityAfter(last)).map((r) => r.id)
    expect(expected.length).toBeGreaterThanOrEqual(4)
    expect(expected[0]!.length).toBeLessThan(expected.at(-1)!.length)
    const r = await openEvents(P.viewer, { lastEventId: last })
    await until(() => r.events.length >= expected.length, 'the events', 3000)
    await tick(100)
    expect(r.events.map((e) => e.id)).toEqual(expected)
    await r.close()
  })

  test('?readMs=: a new stream begins with what changed since the page began to read, and with nothing older', async () => {
    const doc = docs[10]!
    await serverLine(doc.id, 'A line that the page has read.')
    const older = await newestActivity()
    // the clock of the rows is the database's: this one was written a minute ago
    await w.t.admin`update spec_activity set at = now() - interval '61 seconds' where project_id = ${projectId} and id <= ${older}::bigint and at > now() - interval '61 seconds'`
    await serverLine(doc.id, 'A line from while the page was loading.')
    const expected = (await activityAfter(older)).map((r) => r.id)
    expect(expected.length).toBeGreaterThanOrEqual(1)

    /** Of the documents: what has no row of its own is another test's. */
    const heard = (...streams: EventStream[]) => streams.map((s) => s.events.filter((e) => e.type === 'document.changed').map((e) => e.id))
    const said = await openEvents(P.viewer, { query: '?readMs=2000' })
    const longest = await openEvents(P.viewer, { query: '?readMs=60000' })
    const silent = await openEvents(P.editor)
    const zero = await openEvents(P.editor, { query: '?readMs=0' })
    await until(() => heard(said, longest).every((ids) => ids.length >= expected.length), 'what changed in between', 3000)
    await until(() => silent.text.includes(': connected') && zero.text.includes(': connected'), 'the others connected')
    await tick(200)
    expect(heard(said, longest, silent, zero)).toEqual([expected, expected, [], []])

    // from here on each of them hears the same, once
    await serverLine(doc.id, 'A line for everybody.')
    const all = (await activityAfter(older)).map((r) => r.id)
    const next = all.slice(expected.length)
    await until(() => heard(said)[0]!.length >= all.length && heard(silent)[0]!.length >= next.length, 'the next change', 3000)
    await tick(100)
    expect(heard(said, longest, silent, zero)).toEqual([all, all, next, next])

    // with an event to go on from, that one counts
    const resumed = await openEvents(P.commenter, { query: `?lastEventId=${all.at(-1)}&readMs=60000` })
    await until(() => resumed.text.includes(': connected'), 'connected')
    await tick(200)
    expect(resumed.events).toEqual([])
    for (const s of [said, longest, silent, zero, resumed]) await s.close()
  })

  test('?readMs=: a change that commits after the stream has opened is sent once, whenever it began', async () => {
    const wrote = Promise.withResolvers<string>()
    const gate = Promise.withResolvers<void>()
    const done = w.t.db.withOrg(A, async (tx) => {
      wrote.resolve((await recordSpecsEvent(tx, sctx, { projectId, ...ownerActor, actorUserId: ownerActor.userId, verb: 'specs.document.changed', objectType: 'spec_document', objectId: docs[0]!.id, data: { project_id: projectId, revision: 1, size_bytes: 1, previous_size_bytes: 1 } })).id)
      await gate.promise
    })
    done.catch(wrote.reject)
    const id = await wrote.promise
    const s = await openEvents(P.viewer, { query: '?readMs=2000' })
    await until(() => s.text.includes(': connected'), 'connected')
    gate.resolve()
    await done
    await until(() => s.events.some((e) => e.id === id), 'the change that was still being written', 3000)
    await tick(200)
    expect(s.events.filter((e) => e.id === id)).toHaveLength(1)
    await s.close()
  })

  test('?readMs=: what has no row is told to a stream that opens a moment later, and only to whom it belongs', async () => {
    const own = (s: EventStream) => s.text.split('\n\n').filter((m) => m.startsWith('event: agents-at-work\n')).length
    const files = (s: EventStream) => s.events.filter((e) => e.type === 'knowledge_file.changed').length
    const told = (...streams: EventStream[]) => streams.map((s) => [own(s), files(s)])
    // the instance listens, and what other tests told is long ago
    const first = await openEvents(P.editor)
    await until(() => first.text.includes(': connected'), 'connected')
    await tick(2_200)
    const before = await openEvents(P.editor, { query: '?readMs=2000' })
    await tick(200)
    expect(told(before)).toEqual([[0, 0]])

    await w.t.admin`select pg_notify('agents_at_work', ${`${projectId}:${P.viewer.userId}`})`
    await w.t.db.withOrg(A, (tx) => tellKnowledgeChanged(tx, projectId))
    await until(() => files(before) === 1, 'the open stream')
    const viewer = await openEvents(P.viewer, { query: '?readMs=2000' })
    const commenter = await openEvents(P.commenter, { query: '?readMs=2000' })
    const silent = await openEvents(P.commenter)
    await until(() => files(viewer) === 1 && files(commenter) === 1, 'the hint of a moment ago', 1_500)
    await until(() => silent.text.includes(': connected'), 'connected')
    await tick(200)
    expect(told(viewer, commenter, silent)).toEqual([[1, 1], [0, 1], [0, 0]])

    await w.t.admin`select pg_notify('agents_at_work', ${projectId})`
    await until(() => own(before) === 1, 'the open stream')
    const later = await openEvents(P.commenter, { query: '?readMs=2000' })
    await until(() => own(later) === 1, 'the agents of a moment ago', 1_500)
    for (const s of [first, before, viewer, commenter, silent, later]) await s.close()
  }, 15_000)

  test('?readMs=: an instance that has only just begun to listen says what it cannot know', async () => {
    const streams = new ProjectEventStreams({ db: w.t.db, logger: app.deps.logger })
    const read = async (input: { readMs?: number }) => {
      const stream = await w.t.db.withOrg(A, (tx) => streams.open(tx, { projectId, userId: P.viewer.userId, after: null, ...input }))
      const reader = stream.getReader()
      const s = { text: '' }
      void (async () => {
        for (let part = await reader.read(); !part.done; part = await reader.read()) s.text += new TextDecoder().decode(part.value)
      })()
      return s
    }
    try {
      const silent = await read({})
      const said = await read({ readMs: 60_000 })
      await until(() => ['event: agents-at-work', 'knowledge_file.changed', 'feedback_item.changed'].every((one) => said.text.includes(one)), 'everything that may have come')
      await tick(200)
      expect(silent.text).toBe(`retry: 3000\n: connected\n\n${ALIVE}`)
    } finally {
      await streams.close()
    }
  })

  test('?readMs= is a whole number of at most a minute', async () => {
    for (const readMs of ['-1', '1.5', '60001', 'x']) {
      const r = await openEvents(P.viewer, { query: `?readMs=${readMs}` })
      expect([readMs, r.status]).toEqual([readMs, 400])
    }
  })

  test('two changes at the same moment: the one with the lower id, which commits last, still reaches every stream, once', async () => {
    const change = (tx: OrgTx, documentId: string) =>
      recordSpecsEvent(tx, sctx, { projectId, ...ownerActor, actorUserId: ownerActor.userId, verb: 'specs.document.changed', objectType: 'spec_document', objectId: documentId, data: { project_id: projectId, revision: 1, size_bytes: 1, previous_size_bytes: 1 } })
    /** A change of `docs[index]` whose transaction stays open until `commit()`. */
    const held = async (index: number) => {
      const wrote = Promise.withResolvers<string>()
      const gate = Promise.withResolvers<void>()
      const done = w.t.db.withOrg(A, async (tx) => {
        wrote.resolve((await change(tx, docs[index]!.id)).id)
        await gate.promise
      })
      done.catch(wrote.reject)
      return { id: await wrote.promise, commit: async () => (gate.resolve(), await done) }
    }
    const times = (s: EventStream, id: string) => s.events.filter((e) => e.id === id).length

    const open = await openEvents(P.viewer)
    await until(() => open.text.includes(': connected'), 'connected')
    const first = await held(0)
    const second = (await w.t.db.withOrg(A, (tx) => change(tx, docs[3]!.id))).id
    expect(BigInt(first.id)).toBeLessThan(BigInt(second))
    await until(() => times(open, second) === 1, 'the change that committed first', 3000)
    expect(times(open, first.id)).toBe(0)
    // a page that opens now, and one that goes on after the newer change, do not have the older one either
    const late = await openEvents(P.editor)
    const resumed = await openEvents(P.commenter, { lastEventId: second })
    await until(() => late.text.includes(': connected') && resumed.text.includes(': connected'), 'both connected')
    await first.commit()
    for (const s of [open, late, resumed]) await until(() => times(s, first.id) === 1, 'the change that committed last', 3000)
    // a reconnect goes on after the higher id, whichever came last
    expect(open.text.trim().split('\n\n').at(-1)).toStartWith(`id: ${second}\n`)

    const third = (await w.t.db.withOrg(A, (tx) => change(tx, docs[3]!.id))).id
    for (const s of [open, late, resumed]) await until(() => times(s, third) === 1, 'the next change', 3000)
    await tick(100)
    for (const s of [open, late, resumed]) {
      expect([first.id, third].map((id) => times(s, id))).toEqual([1, 1])
      await s.close()
    }
    expect([open, late, resumed].map((s) => times(s, second))).toEqual([1, 0, 0])
  })

  test('events of documents the person can no longer read are left out (a deleted spec’s)', async () => {
    const doc = docs[15]!
    const before = await newestActivity()
    await serverLine(doc.id, 'Archived soon.')
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, ownerActor, archiveSpecId), { userId: P.owner.userId })
    const rows = await activityAfter(before)
    expect(rows.some((r) => r.documentId === doc.id)).toBe(true)
    const archived = new Set(docs.slice(15).map((d) => d.id))
    const visible = rows.filter((r) => !r.documentId || !archived.has(r.documentId)).map((r) => r.id)
    expect(visible.length).toBeGreaterThan(0)
    const r = await openEvents(P.viewer, { lastEventId: before })
    await until(() => r.events.length >= visible.length, 'the visible events', 3000)
    await tick(100)
    expect(r.events.map((e) => e.id)).toEqual(visible)
    expect(r.events.some((e) => e.objectType === 'spec')).toBe(true)
    await r.close()
  })

  test('DOC-2.2: the delete of a project document (a feature) still reaches the project\'s streams; its other rows stay left out', async () => {
    const before = await newestActivity()
    const feature = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, ownerActor, projectId, { kind: 'feature', name: `gone-${Date.now().toString(36)}`, title: 'Gone soon' }), { userId: P.owner.userId })
    await w.t.db.withOrg(A, (tx) => deleteProjectDoc(tx, sctx, ownerActor, feature.id), { userId: P.owner.userId })
    const rows = (await activityAfter(before)).filter((r) => r.documentId === feature.id)
    expect(rows.length).toBeGreaterThanOrEqual(2)
    const r = await openEvents(P.viewer, { lastEventId: before })
    await until(() => r.events.some((e) => e.documentId === feature.id), 'the delete', 3000)
    await tick(100)
    // the create is of a document that can no longer be read: left out; the delete is said, without the document
    expect(r.events.filter((e) => e.documentId === feature.id).map((e) => e.verb)).toEqual(['specs.project_document.deleted'])
    expect(r.text.includes('Gone soon')).toBe(false)
    await r.close()
    // another organisation still cannot open the stream
    expect((await w.call(P.outsider, 'GET', eventsPath())).status).toBe(404)
  })

  test('DSI-1: the delete of an API contract reaches the project\'s streams while its spec is there, so an open page drops its tab', async () => {
    const { spec: mine } = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, ownerActor, projectId, { name: 'Contracts come and go', type: 'feature' }), { userId: P.owner.userId })
    const before = await newestActivity()
    const [kept, gone] = await w.t.db.withOrg(A, async (tx) => [await createContract(tx, sctx, ownerActor, mine.id, { name: 'kept.yaml', from: 'starter' }), await createContract(tx, sctx, ownerActor, mine.id, { name: 'gone.yaml', from: 'starter' })], { userId: P.owner.userId })
    await w.t.db.withOrg(A, (tx) => deleteContract(tx, sctx, ownerActor, gone!.id), { userId: P.owner.userId })
    const r = await openEvents(P.viewer, { lastEventId: before })
    await until(() => r.events.some((e) => e.verb === 'specs.contract.deleted'), 'the delete', 3000)
    await tick(100)
    expect(r.events.filter((e) => e.documentId === gone!.id).map((e) => e.verb)).toEqual(['specs.contract.deleted'])
    expect(r.events.filter((e) => e.documentId === kept!.id).map((e) => e.verb)).toEqual(['specs.contract.created'])
    expect(r.text).not.toContain('gone.yaml')
    await r.close()
    // with its spec gone too, nothing is said of the contract
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, ownerActor, mine.id), { userId: P.owner.userId })
    const later = await openEvents(P.viewer, { lastEventId: before })
    await until(() => later.events.some((e) => e.objectType === 'spec'), 'the spec\'s delete', 3000)
    await tick(100)
    expect(later.events.filter((e) => e.documentId === gone!.id || e.documentId === kept!.id)).toEqual([])
    await later.close()
  })

  test('with more than five pages open, a change says how many hear it: not to who made it, except of text that is typed, and not to one person about themselves', async () => {
    const change = (verb: 'specs.document.changed' | 'specs.spec.updated', who: Person) => w.t.db.withOrg(A, (tx) => verb === 'specs.document.changed'
      ? recordSpecsEvent(tx, sctx, { projectId, source: 'person', actorUserId: who.userId, verb, objectType: 'spec_document', objectId: docs[3]!.id, data: { project_id: projectId, revision: 1, size_bytes: 1, previous_size_bytes: 1 } })
      : recordSpecsEvent(tx, sctx, { projectId, source: 'person', actorUserId: who.userId, verb, objectType: 'spec', objectId: archiveSpecId, data: { project_id: projectId, fields: ['title'] } }))
    const pagesOf = async (s: EventStream, id: string) => {
      await until(() => s.events.some((e) => e.id === id), `event ${id}`, 3000)
      const e = s.events.find((x) => x.id === id)!
      return 'pages' in e ? e.pages : 'nothing said'
    }
    const signals = (s: EventStream) => s.text.split('\n\n').filter((m) => m.startsWith('event: agents-at-work\n')).map((m) => m.split('data: ')[1])
    const open = [await openEvents(P.viewer), await openEvents(P.editor), await openEvents(P.e1), await openEvents(P.e2), await openEvents(P.e3)]
    const [viewer, editor] = open as [EventStream, EventStream]
    await until(() => open.every((s) => s.text.includes(': connected')), 'connected')
    // five of them: nobody waits for anybody
    const few = await change('specs.spec.updated', P.editor)
    for (const s of open) expect(await pagesOf(s, few.id)).toBe('nothing said')

    open.push(await openEvents(P.commenter))
    await until(() => open[5]!.text.includes(': connected'), 'connected')
    const many = await change('specs.spec.updated', P.editor)
    for (const s of open) expect(await pagesOf(s, many.id)).toBe(s === editor ? 'nothing said' : 6)
    const typed = await change('specs.document.changed', P.editor)
    for (const s of open) expect(await pagesOf(s, typed.id)).toBe(6)
    // what has no row of its own
    await w.t.db.withOrg(A, (tx) => tellKnowledgeChanged(tx, projectId))
    await until(() => open.every((s) => s.events.some((e) => e.type === 'knowledge_file.changed')), 'the knowledge')
    expect(open.map((s) => s.events.find((e) => e.type === 'knowledge_file.changed')!.pages)).toEqual(Array(6).fill(6))
    // a file that the editor renamed has a row and is told without its id: to their own page as their own change
    const hints = (s: EventStream) => s.events.filter((e) => e.type === 'knowledge_file.changed')
    const file = crypto.randomUUID()
    await w.t.db.withOrg(A, (tx) => writeProjectFeed(tx, A, { projectId, verb: 'specs.knowledge.file_renamed' }, { actor: { type: 'user', id: P.editor.userId }, target: { type: 'knowledge_file', id: file }, details: { project_id: projectId } }))
    await until(() => open.every((s) => hints(s).length === 2), 'the renamed file')
    expect(open.map((s) => hints(s)[1]!.pages ?? 'nothing said')).toEqual(open.map((s) => (s === editor ? 'nothing said' : 6)))
    expect(open.some((s) => s.text.includes(file))).toBe(false)
    // what agents do: for everybody, and in the viewer's own chat
    const were = open.map((s) => signals(s).length)
    await w.t.admin`select pg_notify('agents_at_work', ${projectId})`
    await until(() => open.every((s, i) => signals(s).length > were[i]!), 'agents at work')
    expect(open.map((s) => signals(s).at(-1))).toEqual(Array(6).fill('{"pages":6}'))
    await w.t.admin`select pg_notify('agents_at_work', ${`${projectId}:${P.viewer.userId}`})`
    await until(() => signals(viewer).length > were[0]! + 1, 'their own chat')
    expect(signals(viewer).at(-1)).toBe('{}')
    await tick(100)
    expect(signals(editor).length).toBe(were[1]! + 1)
    // one goes, and they are few again
    await open[5]!.close()
    const fewer = await change('specs.spec.updated', P.editor)
    for (const s of open.slice(0, 5)) expect(await pagesOf(s, fewer.id)).toBe('nothing said')
    for (const s of open) await s.close()
  })

  test('the streams of a crowd come back at different moments after a restart, those of a few after three seconds', () => {
    expect([0, 1, 5].map((n) => retryMs(n, () => 1))).toEqual([3000, 3000, 3000])
    expect([0, 0.5, 1].map((chance) => retryMs(50, () => chance))).toEqual([3000, 5000, 7000])
    expect(retryMs(5000, () => 1)).toBe(8000)
  })

  test('the 6th stream of a person and project answers 429; signed out 401; another organisation 404; not in the project 404', async () => {
    const open: EventStream[] = []
    for (let i = 0; i < SPECS_EVENT_STREAMS_PER_PROJECT; i++) open.push(await openEvents(P.e4))
    expect(open.map((s) => s.status)).toEqual(Array(SPECS_EVENT_STREAMS_PER_PROJECT).fill(200))
    const sixth = await openEvents(P.e4)
    expect(sixth.status).toBe(429)
    expect((JSON.parse(sixth.text) as { error: { code: string } }).error.code).toBe('limit_reached')
    // a closed stream frees its place
    await open[0]!.close()
    let again: EventStream | null = null
    await until(async () => {
      again = await openEvents(P.e4)
      return again.status === 200
    }, 'a place again', 3000)
    expect((await w.call(null, 'GET', eventsPath())).status).toBe(401)
    expect((await w.call(P.outsider, 'GET', eventsPath())).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', eventsPath(B))).status).toBe(404)
    expect((await w.call(P.stranger, 'GET', eventsPath())).status).toBe(404)
    for (const s of open) await s.close()
  })

  test('#2563: a page names its window: ten drops that nobody tells the server of count as one stream, and the last one hears what changes', async () => {
    const window = Bun.randomUUIDv7()
    const dropped: EventStream[] = []
    // none of them is closed: for the server they all look open
    for (let i = 0; i < 2 * SPECS_EVENT_STREAMS_PER_PROJECT; i++) dropped.push(await openEvents(P.e5, { query: `?window=${window}` }))
    expect(new Set(dropped.map((s) => s.status))).toEqual(new Set([200]))
    await until(() => dropped.slice(0, -1).every((s) => s.done), 'the ones before have ended')
    // at the same moment: one of them stays
    const both = await Promise.all([1, 2].map(() => openEvents(P.e5, { query: `?window=${window}` })))
    await until(() => both.filter((s) => s.done).length === 1 && dropped.at(-1)!.done, 'one of the two')
    const mine = both.find((s) => !s.done)!

    // the other windows of the same person, and the same name of somebody else, are streams of their own
    const others = [await openEvents(P.e5), await openEvents(P.e5, { query: `?window=${Bun.randomUUIDv7()}` }), await openEvents(P.e6, { query: `?window=${window}` })]
    await serverLine(docs[10]!.id, 'A line after ten drops.')
    const id = await newestActivity()
    await until(() => [mine, ...others].every((s) => s.events.some((e) => e.id === id)), 'the change', 3000)
    expect([mine, ...others].map((s) => s.done)).toEqual([false, false, false, false])
    for (const s of [mine, ...others]) await s.close()
    expect((await openEvents(P.e5, { query: '?window=mine' })).status).toBe(400)
  })

  test('#2563: a page that no stream reaches asks what changed: the same events, a sign of life, and the end; it takes no place', async () => {
    const doc = docs[10]!
    const open: EventStream[] = []
    for (let i = 0; i < SPECS_EVENT_STREAMS_PER_PROJECT; i++) open.push(await openEvents(P.e6))
    expect((await openEvents(P.e6)).status).toBe(429)
    await serverLine(doc.id, 'A line that the page has read.')
    const before = await newestActivity()
    await w.t.admin`update spec_activity set at = now() - interval '61 seconds' where project_id = ${projectId} and id <= ${before}::bigint and at > now() - interval '61 seconds'`
    await serverLine(doc.id, 'A line that it has not read.')
    const expected = (await activityAfter(before)).map((r) => r.id)
    expect(expected.length).toBeGreaterThanOrEqual(1)
    const ofDocuments = (s: EventStream) => s.events.filter((e) => e.type === 'document.changed').map((e) => e.id)
    for (const query of [`?once=true&readMs=2000`, `?once=true&lastEventId=${before}`, `?once=true&lastEventId=${before}&readMs=2000&window=${Bun.randomUUIDv7()}`]) {
      const s = await openEvents(P.e6, { query })
      await until(() => s.done, 'the end')
      expect([query, s.status, ofDocuments(s), s.text.endsWith(`\n\n${ALIVE}`)]).toEqual([query, 200, expected, true])
    }
    // a change with a lower number may have been written down later: with the time it comes too, though the page names a later one
    const again = await openEvents(P.e6, { query: `?once=true&lastEventId=${expected.at(-1)}&readMs=10000` })
    await until(() => again.done, 'the end')
    expect(ofDocuments(again)).toEqual(expected)
    // what has no row
    await w.t.db.withOrg(A, (tx) => tellKnowledgeChanged(tx, projectId))
    await until(() => open[0]!.events.some((e) => e.type === 'knowledge_file.changed'), 'the open stream')
    const files = await openEvents(P.e6, { query: `?once=true&lastEventId=${expected.at(-1)}&readMs=5000` })
    await until(() => files.done, 'the end')
    expect(files.events.some((e) => e.type === 'knowledge_file.changed')).toBe(true)
    const nothing = await openEvents(P.e6, { query: `?once=true&lastEventId=${expected.at(-1)}` })
    await until(() => nothing.done, 'the end')
    expect(nothing.text.replace(/^retry: [0-9]+\n/, '')).toBe(`: connected\n\n${ALIVE}`)
    // all the streams are still there, and none has a place to give
    expect(open.map((s) => s.done)).toEqual(Array(SPECS_EVENT_STREAMS_PER_PROJECT).fill(false))
    expect((await openEvents(P.e6)).status).toBe(429)
    for (const s of open) await s.close()
    expect((await openEvents(P.stranger, { query: '?once=true' })).status).toBe(404)
    expect((await openEvents(P.e6, { query: '?once=1' })).status).toBe(400)
  })

  test('#2563: an open stream gives a sign of life again and again', async () => {
    const streams = new ProjectEventStreams({ db: w.t.db, logger: app.deps.logger, heartbeatMs: 20 })
    try {
      const reader = (await w.t.db.withOrg(A, (tx) => streams.open(tx, { projectId, userId: P.viewer.userId, after: null }))).getReader()
      let text = ''
      while (text.split(ALIVE).length < 5) text += new TextDecoder().decode((await reader.read()).value)
    } finally {
      await streams.close()
    }
  })
})

describe('the lock race (M4)', () => {
  // as SPC-07's approval will: the lock and notifyRightsChanged in one transaction
  const setLock = (documentId: string, lock: 'none' | 'approved') =>
    w.t.db.withOrg(
      A,
      async (tx) => {
        await tx.sql`update spec_documents set lock = ${lock} where id = ${documentId}`
        await notifyRightsChanged(tx, projectId)
      },
      { userId: P.owner.userId },
    )

  test('approved while two people type, 20 rounds: nothing of a person is stored after the commit; every client ends on the stored Markdown; unsent text keeps what was dropped', async () => {
    const doc = docs[18]!
    const people = [P.e1, P.e2, P.e3, P.e5, P.e6, P.r1]
    for (let round = 0; round < 20; round++) {
      await setLock(doc.id, 'none')
      const clients = [provider(people[(2 * round) % people.length]!, doc.id, doc.kind), provider(people[(2 * round + 1) % people.length]!, doc.id, doc.kind)]
      // the statuses when it times out (a client closed with 4403 by a rights check says `denied`)
      const statuses = () => clients.map((p, i) => `client ${i} ${p.status()}${p.readOnlyReason() ? ` (${p.readOnlyReason()})` : ''}`).join(', ')
      await until(() => clients.every((p) => p.status() === 'synced'), () => `round ${round}: synced; ${statuses()}`)
      const lines: string[][] = [[], []]
      let n = 0
      const timer = setInterval(() => {
        clients.forEach((p, i) => {
          // the editor stops taking keys once the provider says read-only
          if (p.status() !== 'synced') return
          const line = `Round ${round} client ${i} line ${n}.`
          append(p.doc(), doc.kind, line)
          lines[i]!.push(line)
        })
        n++
      }, 4)
      await tick(40 + (round % 5) * 7)
      await setLock(doc.id, 'approved')
      const committed = await newestUpdateId(doc.id)
      await tick(150)
      clearInterval(timer)
      let stored = ''
      await until(
        async () => {
          stored = await storedMarkdown(doc.id, doc.kind)
          return clients.every((p) => p.status() === 'read-only' && md(p.doc(), doc.kind) === stored)
        },
        () => `round ${round}: every client on the stored copy; ${statuses()}; on the stored copy: ${clients.map((p) => md(p.doc(), doc.kind) === stored).join(', ')}`,
        8000,
      )
      expect(await newestUpdateId(doc.id)).toBe(committed)
      clients.forEach((p, i) => {
        const unsent = p.unsentText() ?? ''
        for (const line of lines[i]!) expect({ line, kept: stored.includes(line) || unsent.includes(line) }).toEqual({ line, kept: true })
      })
      expect(lines.flat().length).toBeGreaterThan(0)
      for (const p of clients) p.destroy()
    }
    await setLock(doc.id, 'none')
  }, 180_000)
})

describe('signed out (M4)', () => {
  test('signing out closes the socket with 4401; edits typed meanwhile are stored once the same person signs in again', async () => {
    const doc = docs[19]!
    let who = await w.signIn(P.e3.email)
    const p = createCollabProvider({
      documentId: doc.id,
      doc: new Y.Doc(),
      kind: doc.kind,
      getTicket: () => ticketFor(who, doc.id),
      createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
      backoff: { minMs: 50, maxMs: 200 },
    })
    providers.push(p)
    await until(() => p.status() === 'synced', 'synced')
    expect((await w.call(who, 'POST', '/api/v1/auth/sign-out')).status).toBe(200)
    await until(() => p.status() === 'signed-out', 'signed out', 8000)
    append(p.doc(), doc.kind, 'Typed while signed out.')
    expect(p.pendingUpdates()).toBeGreaterThan(0)
    who = await w.signIn(P.e3.email)
    await until(async () => (await storedMarkdown(doc.id, doc.kind)).includes('Typed while signed out.'), 'stored after signing in again', 15_000)
    await until(() => p.status() === 'synced' && p.pendingUpdates() === 0, 'synced again')
    p.destroy()
  })
})

/** OPS-16's `specs.coediting` off or on again for organisation A (the rules of other organisations are kept), then read. */
async function setCoediting(on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    'specs.coediting',
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: on ? 'SPC-02 test: co-editing on again' : 'SPC-02 test: co-editing off' },
  )
  // a read already running may predate the change: the second one follows it
  await w.deps.flags.refresh()
  await w.deps.flags.refresh()
}

describe('the specs.coediting kill switch (OPS-16, M4)', () => {
  test('off for the organisation: every ticket is read and open writers turn read-only within 30 s; back on: write again', async () => {
    const doc = docs[4]!
    const a = provider(P.e4, doc.id, doc.kind)
    await until(() => a.status() === 'synced', 'synced')
    // a write ticket given just before the switch
    const early = await ticketFor(P.e5, doc.id)
    expect(early.access).toBe('write')
    try {
      const switched = Date.now()
      await setCoediting(false)
      await until(() => a.status() === 'read-only', 'the open writer read-only', 30_000)
      expect(Date.now() - switched).toBeLessThan(30_000)
      expect(a.readOnlyReason()).toBe('feature_disabled')
      // every new ticket is read, the owner's too
      for (const who of [P.e5, P.owner]) expect((await ticketFor(who, doc.id)).access).toBe('read')
      // the write ticket given before the switch joins read-only
      const r = raw(socketUrl(early, doc.id), { origin: ORIGIN, cookie: P.e5.cookie })
      expect(await r.opened).toBe(true)
      await until(() => r.access.length > 0, 'its access message')
      expect(r.access).toEqual(['read-only:feature_disabled'])
      r.ws.close()
      expect(app.logs().some((e) => e.event === 'specs.collab.rights_downgraded' && e.user_id === P.e4.userId && e.reason === 'feature_disabled')).toBe(true)
    } finally {
      await setCoediting(true)
    }
    // the open connection writes again, and so does the next ticket
    await until(() => a.status() === 'synced', 'writes again', 30_000)
    expect(a.readOnlyReason()).toBeNull()
    expect((await ticketFor(P.e5, doc.id)).access).toBe('write')
    append(a.doc(), doc.kind, 'Written once co-editing is on again.')
    await until(async () => (await storedMarkdown(doc.id, doc.kind)).includes('Written once co-editing is on again.'), 'stored')
    a.destroy()
  }, 60_000)
})
