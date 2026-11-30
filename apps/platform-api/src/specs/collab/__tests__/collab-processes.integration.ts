/**
 * SPC-02 M4 with real platform-api processes (test/fixtures/platform-process.ts, `main()` with its signals, on the
 * test database), half of the people on each of two instances:
 * - edits reach the other instance within the propagation target (p95 under 300 ms);
 * - SIGKILL during typing, then a restart: no edit is lost once the clients reconnect;
 * - a rolling restart: SIGTERM closes the instance's sockets with 4503 within 10 s, its clients are back on the other
 *   instance within 5 s with the provider's own backoff (from 1 s), and no edit is lost;
 * - OPS-16's specs.coediting turned off for the organisation, with the default periods: open writers turn read-only
 *   within 30 s, and write again within 30 s of it being turned back on;
 * - a database outage under an instance (in-process, its database behind a TCP proxy): a short cut keeps the room
 *   serving from memory and stores everything after it; a cut longer than the buffer time closes the rooms with 4503
 *   and, once the database is back and the clients reconnect, every edit is stored.
 *
 * The outage cuts are 2 s and 6 s against a 4 s buffer time; `SPC02_OUTAGE_FULL=1` runs the issue's 30 s and 90 s
 * against the default 60 s. No process log line holds a ticket or a typed line.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import { SPECS_COLLAB_CLOSE_CODES as CLOSE } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabStatus, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../../config.ts'
import { changeFlag } from '../../../flags/store.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startCollab, type CollabService } from '../index.ts'
import { loadDocument } from '../persistence.ts'

const FULL = process.env.SPC02_OUTAGE_FULL === '1'
const ORIGIN = new URL(BASE).origin
const PEOPLE = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'] as const
type Who = (typeof PEOPLE)[number]

let w: OrgsWorld
let A = ''
const P = {} as Record<Who, Person>
let docs: Array<{ id: string; kind: SpecDocumentKind }> = []
const tickets: string[] = []
const typed: string[] = []
const processes: PlatformProcess[] = []

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'cp')
  A = c.orgA.id
  const owner = c.members.A.owner
  for (const who of PEOPLE) {
    P[who] = await w.signIn(`cp-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Processes', key: 'PRC', description: 'SPC-02 M4', visibility: 'private' })
      for (const who of PEOPLE) await putMember(tx, sctx, actor, project.id, P[who].userId, 'editor')
      const one = await createSpec(tx, sctx, actor, project.id, { name: 'Two instances', type: 'feature', description: 'Fan-out' })
      const two = await createSpec(tx, sctx, actor, project.id, { name: 'Outage', type: 'feature', description: 'Database' })
      docs = [...one.documents, ...two.documents].map((d) => ({ id: d.id, kind: d.kind as SpecDocumentKind }))
    },
    { userId: owner.userId },
  )
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  for (const p of processes) p.kill('SIGKILL')
  await Promise.all(processes.map((p) => p.exited.catch(() => 0)))
  // no ticket and no typed line in any log line of the processes or the world
  const logs = [...processes.flatMap((p) => p.lines), ...w.lines].join('\n')
  for (const t of tickets) expect(logs.includes(t)).toBe(false)
  for (const line of typed) expect(logs.includes(line)).toBe(false)
  await w?.close()
}, 60_000)

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 15_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(20)
  }
}

interface Instance {
  p: PlatformProcess
  ws: string
  alive: boolean
}

/** A platform-api process of role api on the test database (its own pools, listener, rooms and sockets). */
async function startInstance(): Promise<Instance> {
  const p = spawnOnDb(w.t.url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, SPECS_COLLAB_ALLOWED_ORIGINS: ORIGIN })
  processes.push(p)
  const { publicPort } = await p.waitForListening(30_000)
  const inst: Instance = { p, ws: `ws://127.0.0.1:${publicPort}`, alive: true }
  void p.exited.then(() => (inst.alive = false))
  return inst
}

const md = (doc: Y.Doc, kind: SpecDocumentKind) => yjsAdapter.toMarkdown(doc, kind)
function append(doc: Y.Doc, kind: SpecDocumentKind, line: string): void {
  typed.push(line)
  yjsAdapter.applyMarkdown(doc, `${md(doc, kind)}\n${line}\n`, kind, 'editor')
}

async function storedMarkdown(db: Db, documentId: string, kind: SpecDocumentKind): Promise<string> {
  const loaded = await loadDocument(db, A, documentId)
  if (!loaded) throw new Error('document gone')
  const d = new Y.Doc()
  Y.applyUpdate(d, loaded.snapshot.state)
  for (const u of loaded.updates) Y.applyUpdate(d, u.update)
  return md(d, kind)
}

async function ticketFor(app: WorldApp, who: Person, documentId: string): Promise<CollabTicket & { expiresAt: string }> {
  // the instances read tickets with the real clock: the world's (tickets, rate limits) follows it here
  w.clock.now = Math.max(w.clock.now, Date.now())
  const res = await app.call(who, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/collab-ticket`)
  if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
  tickets.push(res.body.ticket)
  return res.body
}

interface Client {
  p: CollabProvider
  /** Close codes of its sockets, in order. */
  closes: Array<{ code: number; at: number }>
  statuses: Array<{ status: CollabStatus; at: number }>
}

const providers: CollabProvider[] = []
/** A provider whose sockets go to `route()` (the instance's WebSocket origin) at each connection. */
function client(
  who: Person,
  doc: { id: string; kind: SpecDocumentKind },
  route: () => string,
  opts: { backoff?: { minMs: number; maxMs: number }; ticket?: () => Promise<CollabTicket> } = {},
): Client {
  const c: Client = { p: null as unknown as CollabProvider, closes: [], statuses: [] }
  c.p = createCollabProvider({
    documentId: doc.id,
    doc: new Y.Doc(),
    kind: doc.kind,
    getTicket: opts.ticket ?? (() => ticketFor(w, who, doc.id)),
    createSocket: (url) => {
      const ws = new WebSocket(url.replace('ws://localhost:8080', route()), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[])
      ws.addEventListener('close', (e) => c.closes.push({ code: (e as CloseEvent).code, at: Date.now() }))
      return ws as unknown as CollabSocket
    },
    onStatus: (status) => c.statuses.push({ status, at: Date.now() }),
    backoff: opts.backoff ?? { minMs: 100, maxMs: 500 },
  })
  providers.push(c.p)
  return c
}

/** Types a numbered line every `everyMs` until stopped; the lines it typed. */
function typer(c: Client, kind: SpecDocumentKind, prefix: string, everyMs = 40): { lines: string[]; stop(): void } {
  const lines: string[] = []
  let i = 0
  const timer = setInterval(() => {
    const line = `${prefix} line ${i++}.`
    append(c.p.doc(), kind, line)
    lines.push(line)
  }, everyMs)
  return { lines, stop: () => clearInterval(timer) }
}

/** Every line is in the database and in each client's document, and the clients agree. */
async function everyLineStored(db: Db, doc: { id: string; kind: SpecDocumentKind }, lines: readonly string[], clients: readonly Client[], ms = 20_000): Promise<string> {
  let stored = ''
  await until(
    async () => {
      stored = await storedMarkdown(db, doc.id, doc.kind)
      return lines.every((l) => stored.includes(l)) && clients.every((c) => md(c.p.doc(), doc.kind) === stored)
    },
    'every line stored and the clients converged',
    ms,
  )
  return stored
}

const p95 = (xs: readonly number[]) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(xs.length * 0.95) - 1)] as number

describe('two processes', () => {
  let one: Instance
  let two: Instance

  beforeAll(async () => {
    ;[one, two] = await Promise.all([startInstance(), startInstance()])
  }, 60_000)

  test('people on different instances see each other’s edits: p95 under 300 ms', async () => {
    const doc = docs[0]!
    const a = client(P.p1, doc, () => one.ws)
    const b = client(P.p2, doc, () => two.ws)
    await until(() => a.p.status() === 'synced' && b.p.status() === 'synced', 'both synced')
    const samples: number[] = []
    for (let i = 0; i < 20; i++) {
      const [from, to] = i % 2 === 0 ? [a, b] : [b, a]
      const line = `Propagated ${i}.`
      const started = performance.now()
      append(from.p.doc(), doc.kind, line)
      await until(() => md(to.p.doc(), doc.kind).includes(line), line, 5000)
      samples.push(performance.now() - started)
    }
    const sorted = [...samples].sort((x, y) => x - y)
    console.info(`[collab-processes] propagation across two processes, 20 edits: p50 ${Math.round(sorted[10] as number)} ms, p95 ${Math.round(p95(samples))} ms`)
    expect(p95(samples)).toBeLessThan(300)
    a.p.destroy()
    b.p.destroy()
  }, 60_000)

  test('SIGKILL during typing, then a restart: no edit is lost once the clients reconnect', async () => {
    const doc = docs[1]!
    let target = one
    // while no instance answers, neither does the ticket route (the provider stays offline and retries)
    const a = client(P.p3, doc, () => target.ws, { backoff: { minMs: 200, maxMs: 1000 }, ticket: () => (target.alive ? ticketFor(w, P.p3, doc.id) : Promise.reject(new TypeError('fetch failed'))) })
    const b = client(P.p4, doc, () => two.ws)
    await until(() => a.p.status() === 'synced' && b.p.status() === 'synced', 'both synced')
    const ta = typer(a, doc.kind, 'Killed-side')
    const tb = typer(b, doc.kind, 'Other-side')
    await tick(500)
    one.p.kill('SIGKILL')
    await one.p.exited
    await tick(300)
    // typing goes on while the instance is gone; it comes back on a new port
    one = await startInstance()
    target = one
    await until(() => a.statuses.filter((s) => s.status === 'synced').length >= 2, 'reconnected to the restarted instance', 20_000)
    await tick(300)
    ta.stop()
    tb.stop()
    await everyLineStored(w.t.db, doc, [...ta.lines, ...tb.lines], [a, b])
    expect(ta.lines.length).toBeGreaterThan(10)
    a.p.destroy()
    b.p.destroy()
  }, 90_000)

  test('rolling restart: SIGTERM closes its sockets with 4503 within 10 s; the clients are on the other instance within 5 s; no edit lost', async () => {
    const doc = docs[2]!
    let draining = false
    const route = () => (draining ? two.ws : one.ws)
    // the provider's own backoff (1 s to 30 s with jitter)
    const a = client(P.p5, doc, route, { backoff: { minMs: 1000, maxMs: 30_000 } })
    const b = client(P.p6, doc, route, { backoff: { minMs: 1000, maxMs: 30_000 } })
    const c = client(P.p7, doc, () => two.ws)
    await until(() => [a, b, c].every((x) => x.p.status() === 'synced'), 'all synced')
    const typers = [typer(a, doc.kind, 'Rolling-a'), typer(b, doc.kind, 'Rolling-b'), typer(c, doc.kind, 'Rolling-c')]
    await tick(500)
    const signalled = Date.now()
    draining = true
    one.p.kill('SIGTERM')
    await until(() => a.closes.length > 0 && b.closes.length > 0, 'closed by the draining instance', 12_000)
    for (const x of [a, b]) {
      expect(x.closes[0]?.code).toBe(CLOSE.unavailable)
      expect((x.closes[0]?.at ?? 0) - signalled).toBeLessThan(10_000)
    }
    await until(() => [a, b].every((x) => x.statuses.some((s) => s.status === 'synced' && s.at > (x.closes[0]?.at ?? 0))), 'back on the other instance', 8000)
    for (const x of [a, b]) {
      const back = x.statuses.find((s) => s.status === 'synced' && s.at > (x.closes[0]?.at ?? 0))!.at
      expect(back - (x.closes[0]?.at ?? 0)).toBeLessThan(5000)
    }
    expect(await one.p.exited).toBe(0)
    await tick(300)
    for (const t of typers) t.stop()
    await everyLineStored(
      w.t.db,
      doc,
      typers.flatMap((t) => t.lines),
      [a, b, c],
    )
    const shutdown = one.p.entries().find((e) => e.event === 'specs.collab.shutdown')
    expect(shutdown).toBeDefined()
    for (const x of [a, b, c]) x.p.destroy()
  }, 90_000)

  test('specs.coediting off for the organisation (OPS-16): open writers read-only within 30 s; back on, writing again within 30 s', async () => {
    const doc = docs[5]!
    const a = client(P.p8, doc, () => two.ws)
    await until(() => a.p.status() === 'synced', 'synced')
    const setCoediting = async (on: boolean) => {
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
      // the ticket route of the world reads its flags now (the instance hears of the change itself)
      await w.deps.flags.refresh()
      await w.deps.flags.refresh()
    }
    let offMs = 0
    try {
      const switched = Date.now()
      await setCoediting(false)
      await until(() => a.p.status() === 'read-only', 'the open writer read-only', 30_000)
      offMs = Date.now() - switched
      expect(a.p.readOnlyReason()).toBe('feature_disabled')
    } finally {
      await setCoediting(true)
    }
    const switched = Date.now()
    await until(() => a.p.status() === 'synced', 'writing again', 30_000)
    const onMs = Date.now() - switched
    console.info(`[collab-processes] specs.coediting with the default periods: read-only after ${offMs} ms, writing again after ${onMs} ms`)
    expect(offMs).toBeLessThan(30_000)
    expect(onMs).toBeLessThan(30_000)
    append(a.p.doc(), doc.kind, 'Typed once co-editing is on again.')
    await everyLineStored(w.t.db, doc, ['Typed once co-editing is on again.'], [a])
    a.p.destroy()
  }, 90_000)
})

describe('a database outage under an instance (in-process, behind a TCP proxy)', () => {
  const BUFFER_MS = FULL ? 60_000 : 4000
  const SHORT_CUT_MS = FULL ? 30_000 : 2000
  const LONG_CUT_MS = FULL ? 90_000 : 6000
  let proxy: TcpProxy
  let db: Db
  let app: WorldApp
  let servers: RunningServers
  let service: CollabService
  let wsBase = ''
  let down = false

  beforeAll(async () => {
    const target = new URL(w.t.url)
    proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
    const url = new URL(w.t.url)
    url.port = String(proxy.port)
    db = await createDb({ url: url.toString(), env: 'test', poolMax: 6, acquireTimeoutMs: 2000, statementTimeoutMs: 5000 })
    app = w.app({ config: { port: 0, internalPort: 0 } })
    const config: SpecsCollabConfig = { ...app.config.specsCollab, allowedOrigins: [ORIGIN], bufferMaxMs: BUFFER_MS, roomUnloadMs: 500 }
    const webSockets = new WebSocketRouteRegistry()
    // the real clock: the buffer time is measured on it
    service = await startCollab({ db, config, logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, webSockets })
    servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
    wsBase = `ws://127.0.0.1:${servers.public.port}`
  }, 60_000)

  afterAll(async () => {
    proxy?.up()
    await service?.close()
    servers?.forceClose()
    await db?.close()
    proxy?.stop()
    const logs = (app?.lines ?? []).join('\n')
    for (const t of tickets) expect(logs.includes(t)).toBe(false)
    for (const line of typed) expect(logs.includes(line)).toBe(false)
  }, 60_000)

  // While the database is cut, the ticket route of this instance cannot answer either: the provider retries offline.
  const outageTicket = (who: Person, documentId: string) => async (): Promise<CollabTicket> => {
    if (down) throw new TypeError('fetch failed')
    return ticketFor(w, who, documentId)
  }
  const cut = () => {
    down = true
    proxy.down()
  }
  const restore = () => {
    proxy.up()
    down = false
  }

  test(`cut for ${SHORT_CUT_MS / 1000} s: connected people keep seeing each other’s edits, and every edit is stored after`, async () => {
    const doc = docs[3]!
    const a = client(P.p8, doc, () => wsBase, { ticket: outageTicket(P.p8, doc.id) })
    const b = client(P.p1, doc, () => wsBase, { ticket: outageTicket(P.p1, doc.id) })
    await until(() => a.p.status() === 'synced' && b.p.status() === 'synced', 'both synced')
    cut()
    const ta = typer(a, doc.kind, 'Short-cut-a', 100)
    const tb = typer(b, doc.kind, 'Short-cut-b', 100)
    await tick(SHORT_CUT_MS / 2)
    // served from memory during the cut
    const seen = ta.lines.at(-1) as string
    await until(() => md(b.p.doc(), doc.kind).includes(seen), 'seen during the cut', 2000)
    await tick(SHORT_CUT_MS / 2)
    expect(a.closes).toEqual([])
    restore()
    await tick(300)
    ta.stop()
    tb.stop()
    await everyLineStored(w.t.db, doc, [...ta.lines, ...tb.lines], [a, b])
    expect(a.closes).toEqual([])
    a.p.destroy()
    b.p.destroy()
  }, 120_000)

  test(`cut for ${LONG_CUT_MS / 1000} s: the rooms close with 4503 after the buffer time; after the database is back every edit is stored`, async () => {
    const doc = docs[4]!
    const a = client(P.p2, doc, () => wsBase, { ticket: outageTicket(P.p2, doc.id) })
    const b = client(P.p3, doc, () => wsBase, { ticket: outageTicket(P.p3, doc.id) })
    await until(() => a.p.status() === 'synced' && b.p.status() === 'synced', 'both synced')
    const started = Date.now()
    cut()
    const ta = typer(a, doc.kind, 'Long-cut-a', 150)
    const tb = typer(b, doc.kind, 'Long-cut-b', 150)
    await until(() => a.closes.length > 0 && b.closes.length > 0, 'closed after the buffer time', BUFFER_MS + 10_000)
    for (const x of [a, b]) {
      expect(x.closes[0]?.code).toBe(CLOSE.unavailable)
      expect((x.closes[0]?.at ?? 0) - started).toBeGreaterThanOrEqual(BUFFER_MS - 100)
    }
    await tick(Math.max(0, LONG_CUT_MS - (Date.now() - started)))
    restore()
    await until(() => [a, b].every((x) => x.p.status() === 'synced'), 'reconnected', 30_000)
    await tick(300)
    ta.stop()
    tb.stop()
    await everyLineStored(w.t.db, doc, [...ta.lines, ...tb.lines], [a, b], 30_000)
    a.p.destroy()
    b.p.destroy()
  }, FULL ? 300_000 : 120_000)
})
