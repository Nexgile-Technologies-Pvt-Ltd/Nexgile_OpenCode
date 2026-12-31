/**
 * What collab-cli.ts, collab-load.ts and collab-soak.ts share (SPC-02 M4): people signed in, the documents to edit,
 * tickets, and headless clients (`createCollabProvider` of @nexgile/spec-editor, with fake-indexeddb for the offline
 * copy). Two kinds of stack:
 *
 * - `--base <url>`: a running stack (`bun run cloud:dev`: http://localhost:5180 proxies `/api` and the socket to
 *   platform-api). People sign in through the development sign-in (`GET /api/v1/auth/sign-in?loginHint=<email>`), so
 *   the emails must be people of that stack (its seeds: owner@acme.test, editor@acme.test, member@acme.test, …), and
 *   the document is found by organisation slug, project key, spec slug and kind.
 * - local (no `--base`; needs TEST_DATABASE_URL): a new database from the migrations, one organisation, project and
 *   spec per document made for the run, people signed in through a fake identity provider, and `--instances`
 *   platform-api processes of role api on that database (test/fixtures/platform-process.ts runs `main()`). Clients
 *   reach those processes over HTTP and WebSocket only. The processes and the database are gone at the end.
 *
 * Never printed: tickets, cookies, CSRF tokens; the load and soak scripts print no document text either.
 */
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import type { Db } from '@nexgile/db'
import { createCollabProvider, SPEC_COLLAB_FIELD, yjsAdapter, type CollabProvider, type CollabSocket, type CollabStatus, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { loadDocument, storeUpdates } from '../src/specs/collab/persistence.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { spawnOnDb } from '../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../test/helpers/process.ts'
import { authHeaders, signIn } from '../test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld } from '../test/helpers/two-orgs.ts'

// fake-indexeddb picks a database's next transaction by scanning every transaction the database ever had, comparing
// scopes with new Sets, on each new transaction and each completion. y-indexeddb makes a transaction per update, so
// with 20 clients in this one process each receiving 100 updates a second, a soak spent most of its CPU there and,
// once a queue formed, every pick got slower and the queue longer; a browser's IndexedDB does not. The same choice
// (the first waiting transaction that overlaps no running one, unless both only read, and no earlier waiting one),
// keeping the running ones aside and dropping finished ones now and then, from each database's first transaction on.
{
  interface FakeTransaction {
    _state: string
    _started: boolean
    mode: string
    _scope: Set<string>
    addEventListener(type: string, listener: () => void): void
    _start(): void
  }
  interface FakeDatabase {
    transactions: FakeTransaction[]
    rawObjectStores: Map<string, unknown>
    processTransactions: () => void
    picks?: number
    running?: Set<FakeTransaction>
  }
  const overlaps = (a: Set<string>, b: Set<string>) => {
    for (const name of a) if (b.has(name)) return true
    return false
  }
  const startNext = (db: FakeDatabase, running: Set<FakeTransaction>) => {
    db.picks = (db.picks ?? 0) + 1
    // an upgrade transaction is kept: its abort looks itself up in the list
    if (db.picks % 64 === 0) db.transactions = db.transactions.filter((t) => t._state !== 'finished' || t.mode === 'versionchange')
    const waitingScopes = new Set<string>()
    for (const t of db.transactions) {
      if (t._started || t._state === 'finished') continue
      let free = !overlaps(t._scope, waitingScopes)
      if (free) for (const r of running) if (r._state !== 'finished' && !(t.mode === 'readonly' && r.mode === 'readonly') && overlaps(t._scope, r._scope)) free = false
      if (free) {
        running.add(t)
        const done = () => {
          running.delete(t)
          db.processTransactions()
        }
        t.addEventListener('complete', done)
        t.addEventListener('abort', done)
        t._start()
        return
      }
      for (const name of t._scope) waitingScopes.add(name)
      // every store is behind a waiting transaction: none after it can start
      if (waitingScopes.size >= db.rawObjectStores.size) return
    }
  }
  const proto = (globalThis as unknown as { IDBDatabase: { prototype: { transaction: (...a: unknown[]) => unknown } } }).IDBDatabase.prototype
  const transaction = proto.transaction
  proto.transaction = function (this: { _rawDatabase: FakeDatabase }, ...a: unknown[]) {
    const db = this._rawDatabase
    if (!db.running) {
      const running = new Set<FakeTransaction>()
      db.running = running
      db.processTransactions = () => void setImmediate(() => startNext(db, running))
    }
    return transaction.apply(this, a)
  }
}

// ── arguments ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Args {
  str(name: string): string | undefined
  num(name: string, fallback: number): number
  flag(name: string): boolean
}

/** `--name value` or `--name=value`; `--flag` alone is true. */
export function parseArgs(argv: readonly string[], usage: string): Args {
  const values = new Map<string, string>()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string
    if (a === '--help' || a === '-h') {
      console.log(usage)
      process.exit(0)
    }
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}\n${usage}`)
    const eq = a.indexOf('=')
    if (eq > 0) values.set(a.slice(2, eq), a.slice(eq + 1))
    else if (argv[i + 1] !== undefined && !(argv[i + 1] as string).startsWith('--')) values.set(a.slice(2), argv[++i] as string)
    else values.set(a.slice(2), 'true')
  }
  return {
    str: (name) => values.get(name),
    num(name, fallback) {
      const raw = values.get(name)
      if (raw === undefined) return fallback
      const n = Number(raw)
      if (!Number.isFinite(n) || n <= 0) throw new Error(`--${name} must be a positive number\n${usage}`)
      return n
    },
    flag: (name) => values.get(name) === 'true',
  }
}

// ── the stack ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface StackPerson {
  email: string
  userId: string
  cookie: string
  csrfToken: string
}

export interface StackDocument {
  id: string
  kind: SpecDocumentKind
}

export interface CollabStack {
  kind: 'local' | 'remote'
  orgId: string
  documents: StackDocument[]
  people: StackPerson[]
  instances: number
  /** A ticket of `person` for the document, its `url` pointing at instance `instance % instances`. */
  ticket(person: StackPerson, documentId: string, instance?: number): Promise<CollabTicket>
  /** The origin the socket sends (the allowed one). */
  origin: string
  /** Server process ids (local stack) for memory and CPU; empty for a remote stack. */
  pids: number[]
  /** The stored CRDT state of a document (local stack: from the database). */
  stored?(documentId: string): Promise<Y.Doc>
  /** The document's Markdown copy (`GET …/documents/:id/markdown` as the first person). */
  markdown(documentId: string): Promise<string>
  /** The server processes' log lines (local stack). */
  logLines(): string[]
  /** Instance `instance`'s memory after a full garbage collection (local stack: the test fixture's route). */
  memory?(instance: number): Promise<ServerMemory>
  close(): Promise<void>
}

export interface ServerMemory {
  rssBytes: number
  heapUsedBytes: number
  externalBytes: number
  /** Co-editing rooms and sockets open on the instance. */
  roomsOpen: number
  connections: number
  /** How many things of each kind of the engine it keeps. */
  kinds: Record<string, number>
}

const ORIGIN = new URL(BASE).origin

/**
 * A local stack (TEST_DATABASE_URL): `people` editors in one organisation, one spec per document (its requirements
 * document is used), and `instances` processes. `bigDocuments` more documents of about `docBytes` bytes each (or
 * `docBytes[i]` for the i-th) are stored as a snapshot plus `updatesAfterSnapshot` updates (the cold-open case).
 */
export async function localStack(opts: { people: number; instances: number; documents: number; bigDocuments?: number; docBytes?: number | number[]; updatesAfterSnapshot?: number; tag: string }): Promise<CollabStack> {
  if (!process.env.TEST_DATABASE_URL) throw new Error('A local run needs TEST_DATABASE_URL (postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres with `bun run cloud:dev`), or pass --base <url> of a running stack')
  const w: OrgsWorld = await orgsWorld()
  const processes: PlatformProcess[] = []
  try {
    const c = await twoOrgs(w, opts.tag)
    const orgId = c.orgA.id
    const owner = c.members.A.owner
    const people: StackPerson[] = []
    for (let i = 0; i < opts.people; i++) {
      const p = await w.signIn(`${opts.tag}-${String(i).padStart(3, '0')}-${Date.now().toString(36)}@a.test`)
      await addMember(w, orgId, p, 'editor')
      people.push({ email: p.email, userId: p.userId, cookie: p.cookie, csrfToken: p.csrfToken })
    }
    const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => Date.now() }
    const actor = { userId: owner.userId, source: 'person' as const }
    const documents: StackDocument[] = []
    const big: StackDocument[] = []
    await w.t.db.withOrg(
      orgId,
      async (tx) => {
        const project = await createProject(tx, sctx, actor, { name: 'Co-editing load', key: 'LOD', description: 'SPC-02', visibility: 'private' })
        for (const p of people) await putMember(tx, sctx, actor, project.id, p.userId, 'editor')
        for (let i = 0; i < opts.documents + (opts.bigDocuments ?? 0); i++) {
          const { documents: made } = await createSpec(tx, sctx, actor, project.id, { name: `Load ${i}`, type: 'feature', description: 'Load' })
          const doc = made.find((d) => d.kind === 'requirements') ?? made[0]
          if (!doc) throw new Error('createSpec made no document')
          ;(i < opts.documents ? documents : big).push({ id: doc.id, kind: doc.kind as SpecDocumentKind })
        }
      },
      { userId: owner.userId },
    )
    const bytesOf = (i: number) => (Array.isArray(opts.docBytes) ? opts.docBytes[i] : opts.docBytes) ?? 512 * 1024
    for (const [i, d] of big.entries()) await seedLargeDocument(w, orgId, d, bytesOf(i), opts.updatesAfterSnapshot ?? 500, owner.userId)

    const urls: Array<{ http: string; ws: string }> = []
    for (let i = 0; i < opts.instances; i++) {
      const p = spawnOnDb(w.t.url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, SPECS_COLLAB_ALLOWED_ORIGINS: ORIGIN, DATABASE_POOL_MAX: '10' })
      processes.push(p)
      const { publicPort } = await p.waitForListening(60_000)
      urls.push({ http: `http://127.0.0.1:${publicPort}`, ws: `ws://127.0.0.1:${publicPort}` })
    }
    return {
      kind: 'local',
      orgId,
      documents: [...documents, ...big],
      people,
      instances: opts.instances,
      origin: ORIGIN,
      pids: processes.map((p) => p.proc.pid),
      async ticket(person, documentId, instance = 0) {
        const at = urls[instance % urls.length] as { http: string; ws: string }
        const res = await fetch(`${at.http}/api/v1/orgs/${orgId}/documents/${documentId}/collab-ticket`, { method: 'POST', headers: authHeaders(person, ORIGIN) })
        if (res.status !== 201) throw Object.assign(new Error(`ticket request answered ${res.status}`), { status: res.status })
        const t = (await res.json()) as CollabTicket
        return { ...t, url: t.url.replace(/^wss?:\/\/[^/]+/, at.ws) }
      },
      stored: (documentId) => storedDoc(w.t.db, orgId, documentId),
      markdown: (documentId) => markdownOver(urls[0]!.http, orgId, documentId, people[0]!, ORIGIN),
      logLines: () => processes.flatMap((p) => p.lines),
      async memory(instance) {
        const at = urls[instance % urls.length] as { http: string; ws: string }
        const res = await fetch(`${at.http}/api/v1/test/memory`)
        if (res.status !== 200) throw new Error(`memory answered ${res.status}`)
        return (await res.json()) as ServerMemory
      },
      async close() {
        for (const p of processes) p.kill('SIGTERM')
        await Promise.race([Promise.all(processes.map((p) => p.exited)), Bun.sleep(15_000)])
        for (const p of processes) p.kill('SIGKILL')
        await w.close().catch(() => undefined)
      },
    }
  } catch (err) {
    for (const p of processes) p.kill('SIGKILL')
    await w.close().catch(() => undefined)
    throw err
  }
}

/** A running stack: the people sign in through the development sign-in; the document is found by its names. */
export async function remoteStack(opts: { base: string; emails: readonly string[]; org: string; project: string; spec: string; doc: SpecDocumentKind }): Promise<CollabStack> {
  const base = opts.base.replace(/\/$/, '')
  const origin = new URL(base).origin
  const people: StackPerson[] = []
  for (const email of opts.emails) {
    const s = await signIn(base, email, { returnTo: '/api/v1/me' })
    people.push({ email, userId: s.userId, cookie: s.cookie, csrfToken: s.csrfToken })
  }
  const first = people[0]
  if (!first) throw new Error('no person to sign in')
  const get = async <T>(path: string): Promise<T> => {
    const res = await fetch(`${base}${path}`, { headers: { cookie: first.cookie } })
    if (res.status !== 200) throw new Error(`GET ${path.replace(/\/[0-9a-f-]{36}/g, '/…')} answered ${res.status}`)
    return (await res.json()) as T
  }
  const orgs = await get<{ items: Array<{ id: string; slug: string }> }>('/api/v1/orgs')
  const org = orgs.items.find((o) => o.slug === opts.org)
  if (!org) throw new Error(`${first.email} is not in the organisation ${opts.org}`)
  const project = await get<{ id: string }>(`/api/v1/orgs/${org.id}/spec-projects/by-key/${encodeURIComponent(opts.project)}`)
  const spec = await get<{ documents: Array<{ id: string; kind: string }> }>(`/api/v1/orgs/${org.id}/spec-projects/${project.id}/specs/by-slug/${encodeURIComponent(opts.spec)}`)
  const doc = spec.documents.find((d) => d.kind === opts.doc)
  if (!doc) throw new Error(`the spec ${opts.spec} has no ${opts.doc} document (it has ${spec.documents.map((d) => d.kind).join(', ')})`)
  return {
    kind: 'remote',
    orgId: org.id,
    documents: [{ id: doc.id, kind: doc.kind as SpecDocumentKind }],
    people,
    instances: 1,
    origin,
    pids: [],
    logLines: () => [],
    markdown: (documentId) => markdownOver(base, org.id, documentId, first, origin),
    async ticket(person, documentId) {
      const res = await fetch(`${base}/api/v1/orgs/${org.id}/documents/${documentId}/collab-ticket`, { method: 'POST', headers: authHeaders(person, origin) })
      if (res.status !== 201) throw Object.assign(new Error(`ticket request answered ${res.status}`), { status: res.status })
      return (await res.json()) as CollabTicket
    },
    async close() {},
  }
}

async function markdownOver(base: string, orgId: string, documentId: string, person: StackPerson, origin: string): Promise<string> {
  const res = await fetch(`${base}/api/v1/orgs/${orgId}/documents/${documentId}/markdown`, { headers: authHeaders(person, origin) })
  if (res.status !== 200) throw new Error(`markdown answered ${res.status}`)
  return await res.text()
}

async function storedDoc(db: Db, orgId: string, documentId: string): Promise<Y.Doc> {
  const loaded = await loadDocument(db, orgId, documentId)
  if (!loaded) throw new Error('document gone')
  const d = new Y.Doc()
  Y.applyUpdate(d, loaded.snapshot.state)
  for (const u of loaded.updates) Y.applyUpdate(d, u.update)
  return d
}

/** A document of about `bytes` of Markdown, stored as its first snapshot plus `updates` updates (one row each). */
async function seedLargeDocument(w: OrgsWorld, orgId: string, doc: StackDocument, bytes: number, updates: number, userId: string): Promise<void> {
  const parts: string[] = ['# Requirements', '']
  let size = 16
  // leave room under SPECS_MAX_DOCUMENT_BYTES for the updates' paragraphs
  for (let i = 0; size < bytes - updates * 24 - 1024; i++) {
    const line = `Paragraph ${i}: the system shall keep every edit of every person while the network comes and goes, in order.`
    parts.push(line, '')
    size += line.length + 2
  }
  const markdown = `${parts.join('\n')}\n`
  const sha = new Bun.CryptoHasher('sha256').update(markdown).digest('hex')
  await w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(markdown)} where id = ${doc.id}`
  const loaded = await loadDocument(w.t.db, orgId, doc.id)
  if (!loaded) throw new Error('document gone')
  const d = new Y.Doc()
  Y.applyUpdate(d, loaded.snapshot.state)
  const frag = d.getXmlFragment(SPEC_COLLAB_FIELD)
  for (let i = 0; i < updates; i++) {
    let update: Uint8Array | null = null
    const take = (u: Uint8Array) => (update = u)
    d.once('update', take)
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText(`Update ${i}.`)])
    frag.push([p])
    if (!update) throw new Error('no update')
    const res = await storeUpdates(w.t.db, orgId, doc.id, [{ update, actorUserId: userId, source: 'person' }], [])
    if (!res.stored) throw new Error(`update not stored: ${res.reason}`)
  }
}

// ── clients ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Client {
  provider: CollabProvider
  person: StackPerson
  doc: StackDocument
  /** The socket of the current connection (null between connections). */
  socket(): WebSocket | null
  statuses: Array<{ status: CollabStatus; at: number }>
  closes: number[]
}

/**
 * A headless client on instance `instance` (local stack); `offline` keeps its edits in (fake) IndexedDB; while
 * `online()` is false its ticket requests fail as a lost network does.
 */
export function connectClient(stack: CollabStack, person: StackPerson, doc: StackDocument, opts: { instance?: number; offline?: boolean; backoff?: { minMs: number; maxMs: number }; online?: () => boolean } = {}): Client {
  let current: WebSocket | null = null
  const c: Client = { provider: null as unknown as CollabProvider, person, doc, socket: () => current, statuses: [], closes: [] }
  c.provider = createCollabProvider({
    documentId: doc.id,
    doc: new Y.Doc(),
    kind: doc.kind,
    getTicket: () => (opts.online && !opts.online() ? Promise.reject(new TypeError('network is down')) : stack.ticket(person, doc.id, opts.instance ?? 0)),
    ...(opts.offline ? { offline: { storage: 'indexeddb' as const, userId: person.userId } } : {}),
    createSocket: (url) => {
      const ws = new WebSocket(url, { headers: { origin: stack.origin, cookie: person.cookie } } as unknown as string[])
      current = ws
      ws.addEventListener('close', (e) => {
        c.closes.push((e as CloseEvent).code)
        if (current === ws) current = null
      })
      return ws as unknown as CollabSocket
    },
    onStatus: (status) => c.statuses.push({ status, at: Date.now() }),
    ...(opts.backoff ? { backoff: opts.backoff } : {}),
  })
  return c
}

export async function until(check: () => boolean | Promise<boolean>, what: string, ms: number, everyMs = 20): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`)
    await Bun.sleep(everyMs)
  }
}

// ── each person's own paragraph ─────────────────────────────────────────────────────────────────────────────────────

/** The text of the paragraph whose text starts with `prefix`, or null. */
export function paragraphText(doc: Y.Doc, prefix: string): string | null {
  for (const node of doc.getXmlFragment(SPEC_COLLAB_FIELD).toArray()) {
    if (!(node instanceof Y.XmlElement) || node.nodeName !== 'paragraph') continue
    const text = node.toArray().find((n): n is Y.XmlText => n instanceof Y.XmlText)
    const s = text?.toString() ?? ''
    if (s.startsWith(prefix)) return s
  }
  return null
}

/** The XmlText of the paragraph whose text starts with `prefix`, or null. */
export function findText(doc: Y.Doc, prefix: string): Y.XmlText | null {
  for (const node of doc.getXmlFragment(SPEC_COLLAB_FIELD).toArray()) {
    if (!(node instanceof Y.XmlElement) || node.nodeName !== 'paragraph') continue
    const text = node.toArray().find((n): n is Y.XmlText => n instanceof Y.XmlText)
    if (text?.toString().startsWith(prefix)) return text
  }
  return null
}

/** The XmlText of a person's own paragraph (made at the end of the document when it is not there). */
export function ownText(doc: Y.Doc, prefix: string): Y.XmlText {
  const found = findText(doc, prefix)
  if (found) return found
  const p = new Y.XmlElement('paragraph')
  const text = new Y.XmlText(prefix)
  p.insert(0, [text])
  doc.getXmlFragment(SPEC_COLLAB_FIELD).push([p])
  return text
}

export const markdownOf = (doc: Y.Doc, kind: SpecDocumentKind) => yjsAdapter.toMarkdown(doc, kind)

// ── measurements ────────────────────────────────────────────────────────────────────────────────────────────────────

export function percentile(sorted: ArrayLike<number>, p: number): number {
  if (sorted.length === 0) return Number.NaN
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))] as number
}

/** Resident memory now and at its peak, and CPU seconds, of a process (Linux /proc; null elsewhere). */
export function processStats(pid: number): { rssBytes: number; peakRssBytes: number; cpuSeconds: number } | null {
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8')
    const kb = (key: string) => Number(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(status)?.[1] ?? Number.NaN) * 1024
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    const ticks = Number(fields[11]) + Number(fields[12])
    return { rssBytes: kb('VmRSS'), peakRssBytes: kb('VmHWM'), cpuSeconds: ticks / 100 }
  } catch {
    return null
  }
}

export function machine(): string {
  const cpu = cpus()
  return `${cpu.length} × ${cpu[0]?.model.trim() ?? 'unknown CPU'}, ${Math.round(totalmem() / 2 ** 30)} GiB, ${process.platform} ${process.arch}, Bun ${Bun.version}`
}

/** The commit, and whether the working tree has changes on top of it. */
export function commit(): string {
  const r = Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD'], { stdout: 'pipe', stderr: 'ignore' })
  if (r.exitCode !== 0) return 'unknown'
  const dirty = Bun.spawnSync(['git', 'status', '--porcelain', '--untracked-files=no'], { stdout: 'pipe', stderr: 'ignore' }).stdout.toString().trim() !== ''
  return `${r.stdout.toString().trim()}${dirty ? ' with uncommitted changes' : ''}`
}

export const mb = (bytes: number) => `${(bytes / 2 ** 20).toFixed(1)} MiB`
