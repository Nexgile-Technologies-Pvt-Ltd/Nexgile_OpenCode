/**
 * SPC-02 M1 on PostgreSQL through a real Bun server: the ticket route, the collaboration socket and its refusals,
 * two browser providers typing into one document, read connections, the first load from Markdown, storage and
 * compaction, the connection limits, a revoked session and the idle close. Run by `bun run test:platform` with
 * TEST_DATABASE_URL. This is also PLT-04's isolation fixture for `specs.collab.socket` (a ticket of organisation A
 * opens nothing under B, and B's owner gets 404 for A's document).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SPECS_COLLAB_CLOSE_CODES as CLOSE, SPECS_COLLAB_MESSAGE } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as Y from 'yjs'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../../config.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { applyServerChange, startCollab, writeDocumentVersion, type CollabService } from '../index.ts'
import { offDocumentMaterialized, onDocumentMaterialized, type DocumentMaterialized } from '../materialize.ts'
import { compactDocument, loadDocument, storeUpdates } from '../persistence.ts'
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
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider' | 'e1' | 'e2' | 'e3' | 'e4' | 'e5' | 'e6', Person>
let projectId = ''
let docs: Array<{ id: string; kind: SpecDocumentKind }> = []
const tickets: string[] = []

// Short periods: the Markdown copy 50 ms after the last stored update, an automatic version after 0.4 s idle, and a
// 12 KB document limit, so the size case needs no 512 KB document.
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
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Co-editing', key: 'COL', description: 'SPC-02', visibility: 'private' })
      projectId = project.id
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
      for (const e of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'] as const) await putMember(tx, sctx, actor, project.id, P[e].userId, 'editor')
      const { documents } = await createSpec(tx, sctx, actor, project.id, { name: 'Login flow', type: 'feature', description: 'Sign in with email' })
      const more = await createSpec(tx, sctx, actor, project.id, { name: 'Billing', type: 'feature', description: 'Invoices' })
      const third = await createSpec(tx, sctx, actor, project.id, { name: 'Search', type: 'feature', description: 'Full text' })
      docs = [...documents, ...more.documents, ...third.documents].map((d) => ({ id: d.id, kind: d.kind as SpecDocumentKind }))
    },
    { userId: P.owner.userId },
  )
  // A server of the world (same database, clock and sessions) with the collaboration socket, as main.ts starts it.
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({ db: w.t.db, config: config(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
}, 120_000)

afterAll(async () => {
  await service?.close()
  servers?.forceClose()
  // no ticket is ever written to a log line
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  for (const t of tickets) expect(logs.includes(t)).toBe(false)
  await w?.close()
})

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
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

const socketUrl = (t: { url: string; ticket: string }, documentId: string) => `${t.url.replace('ws://localhost:8080', wsBase)}?ticket=${encodeURIComponent(t.ticket)}&documentId=${documentId}`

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
const append = (doc: Y.Doc, kind: SpecDocumentKind, line: string) => yjsAdapter.applyMarkdown(doc, `${md(doc, kind)}\n${line}\n`, kind, 'editor')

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
function provider(who: Person, documentId: string, kind: SpecDocumentKind): CollabProvider {
  const p = createCollabProvider({
    documentId,
    doc: new Y.Doc(),
    kind,
    getTicket: () => ticketFor(who, documentId),
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  return p
}

const scalar = async (q: Promise<unknown>) => ((await q) as Array<{ n: number }>)[0]?.n ?? 0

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
    a.destroy()
  })
})
