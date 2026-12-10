/**
 * SPC-03's journeys at the provider level, on PostgreSQL through a real Bun server: SPC-02's browser provider with
 * its offline copy (fake-indexeddb) and a headless `Y.Doc`, no editor. What the page's editor relies on from the
 * server and the provider, without a browser:
 *
 * - the page's early ticket (asked for while the offline copy loads) still opens the socket 10 s later (AC16);
 * - edits typed offline survive a closed tab and are sent once by the next provider of that person (AC6);
 * - demoted to Commenter while offline with edits unsent: back online, the provider keeps them as text and starts
 *   again from the server's copy, which never gets them (AC13);
 * - two people adding a task at the same place at once both keep theirs, the second with the same written id, which
 *   SPC-15's reader names `<id>@<line>` (the page's "Duplicate id" chip, AC12);
 * - 20 connections of two people moving their carets every 100 ms (AC8's load) stay open, and a reader sees all 20.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import 'fake-indexeddb/auto'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createCollabProvider, parseSpecMarkdown, readSpecTasks, SPEC_COLLAB_FIELD, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../../config.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startCollab, type CollabService } from '../index.ts'
import { loadDocument } from '../persistence.ts'
import { registerCollabRightsHooks } from '../rights.ts'

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let service: CollabService
let A = ''
let wsBase = ''
const ORIGIN = new URL(BASE).origin
const P = {} as Record<'owner' | 'e1' | 'e2' | 'demoted', Person>
let projectId = ''
let sctx: SpecsContext
let ownerActor: { userId: string; source: 'person' }
let docs: Array<{ id: string; kind: SpecDocumentKind }> = []
const tickets: string[] = []
/** Every line the tests type (afterAll: none is in a log line). */
const typed: string[] = []

const config = (): SpecsCollabConfig => ({
  ...app.config.specsCollab,
  allowedOrigins: [ORIGIN],
  groupCommitMs: 20,
  roomUnloadMs: 200,
  materializeDebounceMs: 50,
  materializeMaxMs: 300,
})

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'pro')
  A = c.orgA.id
  P.owner = c.members.A.owner
  for (const e of ['e1', 'e2', 'demoted'] as const) {
    P[e] = await w.signIn(`pro-${e}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[e], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  ownerActor = { userId: P.owner.userId, source: 'person' }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, ownerActor, { name: 'Editor', key: 'EDT', description: 'SPC-03', visibility: 'private' })
      projectId = project.id
      for (const e of ['e1', 'e2', 'demoted'] as const) await putMember(tx, sctx, ownerActor, project.id, P[e].userId, 'editor')
      for (const name of ['Early ticket', 'Offline', 'Demoted', 'Tasks', 'Carets']) {
        const { documents } = await createSpec(tx, sctx, ownerActor, project.id, { name, type: 'feature', description: name })
        docs.push(...documents.map((d) => ({ id: d.id, kind: d.kind as SpecDocumentKind })))
      }
    },
    { userId: P.owner.userId },
  )
  registerCollabRightsHooks()
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({ db: w.t.db, config: config(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  await service?.close()
  servers?.forceClose()
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  for (const t of tickets) expect(logs.includes(t)).toBe(false)
  for (const line of typed) expect(logs.includes(line)).toBe(false)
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

const docOf = (kind: SpecDocumentKind, n: number) => docs.filter((d) => d.kind === kind)[n]!

async function ticketFor(who: Person, documentId: string): Promise<CollabTicket> {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/collab-ticket`)
  if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
  tickets.push(res.body.ticket)
  return res.body
}

const md = (doc: Y.Doc, kind: SpecDocumentKind) => yjsAdapter.toMarkdown(doc, kind)
const append = (doc: Y.Doc, kind: SpecDocumentKind, line: string) => {
  typed.push(line)
  yjsAdapter.applyMarkdown(doc, `${md(doc, kind)}\n${line}\n`, kind, 'editor')
}

async function storedMarkdown(documentId: string, kind: SpecDocumentKind): Promise<string> {
  const loaded = await loadDocument(w.t.db, A, documentId)
  if (!loaded) throw new Error('document gone')
  const d = new Y.Doc()
  Y.applyUpdate(d, loaded.snapshot.state)
  for (const u of loaded.updates) Y.applyUpdate(d, u.update)
  return md(d, kind)
}

/** A person's provider with an offline copy, whose network the test cuts (`offline`) and gives back (`online`). */
interface Client {
  provider: CollabProvider
  /** Closes the socket and fails ticket requests, as the page does on the browser's `offline` event. */
  offline(): void
  online(): void
  asks: number
}

const providers: CollabProvider[] = []
function client(who: Person, documentId: string, kind: SpecDocumentKind, opts: { getTicket?: () => Promise<CollabTicket>; offline?: boolean } = {}): Client {
  let cut = opts.offline ?? false
  const sockets = new Set<WebSocket>()
  const c: Client = {
    asks: 0,
    provider: undefined as unknown as CollabProvider,
    offline() {
      cut = true
      for (const s of sockets) s.close()
    },
    online() {
      cut = false
    },
  }
  c.provider = createCollabProvider({
    documentId,
    doc: new Y.Doc(),
    kind,
    offline: { storage: 'indexeddb', userId: who.userId },
    getTicket: async () => {
      c.asks++
      if (cut) throw Object.assign(new TypeError('Failed to fetch'), { status: 0 })
      return opts.getTicket ? opts.getTicket() : ticketFor(who, documentId)
    },
    createSocket: (url) => {
      const s = new WebSocket(url.replace('ws://localhost:8080', wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[])
      sockets.add(s)
      s.addEventListener('close', () => sockets.delete(s))
      return s as unknown as CollabSocket
    },
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(c.provider)
  return c
}

const occurrences = (text: string, part: string) => text.split(part).length - 1

describe('the page’s early ticket (AC16)', () => {
  test('asked for as the document opens and used 10 s later, it still opens the socket; a reconnect asks for a new one', async () => {
    const doc = docOf('requirements', 0)
    const early = await ticketFor(P.e1, doc.id)
    w.clock.now += 10_000
    let used = 0
    const one = client(P.e1, doc.id, doc.kind, { getTicket: () => (used++ === 0 ? Promise.resolve(early) : ticketFor(P.e1, doc.id)) })
    await until(() => one.provider.status() === 'synced', 'synced with the early ticket')
    expect(used).toBe(1)
    // the socket drops: the next connection asks for its own (a ticket opens one socket only)
    one.offline()
    await until(() => one.provider.status() === 'offline', 'offline')
    one.online()
    await until(() => one.provider.status() === 'synced', 'synced again', 10_000)
    expect(used).toBe(2)
    one.provider.destroy()
  })
})

describe('offline (AC6)', () => {
  test('typed offline, then the tab closed: the next provider of that person loads the offline copy and sends it once', async () => {
    const doc = docOf('requirements', 1)
    const first = client(P.e1, doc.id, doc.kind)
    await until(() => first.provider.status() === 'synced', 'synced')
    first.offline()
    await until(() => first.provider.status() === 'offline', 'offline')
    append(first.provider.doc(), doc.kind, 'Typed offline before the tab closed.')
    expect(first.provider.pendingUpdates()).toBeGreaterThan(0)
    // y-indexeddb writes each update in its own transaction: give it a moment, then close the tab
    await tick(300)
    first.provider.destroy()
    expect(await storedMarkdown(doc.id, doc.kind)).not.toContain('Typed offline before the tab closed.')

    const again = client(P.e1, doc.id, doc.kind)
    await again.provider.whenLoaded()
    expect(md(again.provider.doc(), doc.kind)).toContain('Typed offline before the tab closed.')
    await until(async () => (await storedMarkdown(doc.id, doc.kind)).includes('Typed offline before the tab closed.'), 'stored', 10_000)
    await until(() => again.provider.status() === 'synced' && again.provider.pendingUpdates() === 0, 'all sent')
    await tick(200)
    expect(occurrences(await storedMarkdown(doc.id, doc.kind), 'Typed offline before the tab closed.')).toBe(1)
    again.provider.destroy()
  })
})

describe('rights lost while offline (AC13)', () => {
  test('demoted to Commenter with edits unsent: they are kept as text, the provider starts again from the server’s copy, the server never takes them', async () => {
    const doc = docOf('requirements', 2)
    const person = client(P.demoted, doc.id, doc.kind)
    await until(() => person.provider.status() === 'synced', 'synced')
    const before = await storedMarkdown(doc.id, doc.kind)
    const firstDoc = person.provider.doc()
    person.offline()
    await until(() => person.provider.status() === 'offline', 'offline')
    append(person.provider.doc(), doc.kind, 'Unsent words of the demoted editor.')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, ownerActor, projectId, P.demoted.userId, 'commenter'), { userId: P.owner.userId })
    person.online()
    await until(() => person.provider.unsentText() !== null, 'the unsent text kept', 15_000)
    expect(person.provider.unsentText()).toContain('Unsent words of the demoted editor.')
    await until(() => person.provider.status() === 'read-only', 'read-only on the server’s copy', 10_000)
    expect(person.provider.readOnlyReason()).toBe('role')
    expect(person.provider.doc()).not.toBe(firstDoc)
    expect(md(person.provider.doc(), doc.kind)).not.toContain('Unsent words of the demoted editor.')
    expect(person.provider.pendingUpdates()).toBe(0)
    await tick(300)
    expect(await storedMarkdown(doc.id, doc.kind)).toBe(before)
    person.provider.destroy()
  })
})

describe('tasks added at once (AC12)', () => {
  test('two people adding a task at the same place at once both keep theirs; the second has the same written id, named <id>@<line>', async () => {
    const doc = docOf('tasks', 3)
    const one = client(P.e1, doc.id, doc.kind)
    const two = client(P.e2, doc.id, doc.kind)
    await until(() => one.provider.status() === 'synced' && two.provider.status() === 'synced', 'both synced')
    one.offline()
    two.offline()
    await until(() => one.provider.status() === 'offline' && two.provider.status() === 'offline', 'both offline')
    append(one.provider.doc(), doc.kind, '- [ ] 1. Task typed by the first person')
    append(two.provider.doc(), doc.kind, '- [ ] 1. Task typed by the second person')
    one.online()
    two.online()
    await until(() => {
      const a = md(one.provider.doc(), doc.kind)
      return a === md(two.provider.doc(), doc.kind) && a.includes('typed by the first person') && a.includes('typed by the second person')
    }, 'the same text with both tasks', 10_000)
    const merged = md(one.provider.doc(), doc.kind)
    const tasks = readSpecTasks(parseSpecMarkdown(merged, 'tasks').doc).filter((t) => t.writtenId === '1')
    expect(tasks).toHaveLength(2)
    expect(tasks[0]!.id).toBe('1')
    expect(tasks[1]!.id).toMatch(/^1@\d+$/)
    await until(async () => (await storedMarkdown(doc.id, doc.kind)) === merged, 'stored')
    one.provider.destroy()
    two.provider.destroy()
  })
})

describe('20 moving carets (AC8)', () => {
  test('20 connections of two people moving their carets every 100 ms for 3 s stay open, and a reader sees all 20', async () => {
    const doc = docOf('requirements', 4)
    const reader = client(P.owner, doc.id, doc.kind)
    const movers = Array.from({ length: 20 }, (_, i) => client(i < 10 ? P.e1 : P.e2, doc.id, doc.kind))
    await until(() => reader.provider.status() === 'synced' && movers.every((m) => m.provider.status() === 'synced'), 'all synced', 20_000)
    const text = (m: Client) => m.provider.doc().getXmlFragment(SPEC_COLLAB_FIELD)
    const started = Date.now()
    let round = 0
    while (Date.now() - started < 3000) {
      round++
      movers.forEach((m, i) => {
        const at = Y.createRelativePositionFromTypeIndex(text(m), (round + i) % Math.max(1, text(m).length))
        m.provider.awareness.setLocalStateField('cursor', { anchor: Y.relativePositionToJSON(at), head: Y.relativePositionToJSON(at) })
      })
      await tick(100)
    }
    await until(() => [...reader.provider.awareness.getStates()].filter(([id, s]) => id !== reader.provider.awareness.clientID && (s as { cursor?: unknown }).cursor).length === 20, 'the reader sees 20 carets')
    expect(movers.every((m) => m.provider.status() === 'synced')).toBe(true)
    // nobody was closed and asked again: one ticket each
    expect(movers.every((m) => m.asks === 1)).toBe(true)
    for (const m of [reader, ...movers]) m.provider.destroy()
  }, 60_000)
})
