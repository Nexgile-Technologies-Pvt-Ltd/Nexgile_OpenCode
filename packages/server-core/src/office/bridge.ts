/**
 * Office bridge: the local HTTPS server the Nexgile add-ins for Excel and PowerPoint talk to.
 *
 * - Serves the task pane (resources/office-addin) and the add-in manifests.
 * - Pairs an add-in with a 6-digit code shown in Settings → Office add-ins; the add-in then
 *   uses a bearer token (stored here only as a SHA-256 hash).
 * - Keeps each connected document's shared context (selection, values, slide text) so the agent
 *   and the other add-ins can see it: context is shared across Excel, PowerPoint and the app.
 * - Queues actions from the agent's office_* tools; the add-in long-polls for them, runs them
 *   with Office.js and posts the result back.
 * - Lets the user chat with the agent from the task pane (one session per document).
 *
 * Only localhost can reach it: it listens on 127.0.0.1 and ::1 and checks Host and Origin.
 */

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, statSync, mkdirSync } from 'node:fs'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { createServer, type Server } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, isAbsolute, join } from 'node:path'
import type { OfficeBridgeDocument, OfficeHost } from '@nexgile/shared/office'
import { OFFICE_HOST_LABELS } from '@nexgile/shared/office'
import { ensureOfficeCertificates, type OfficeCertificates } from './certs'
import { buildOfficeManifest } from './manifest'

const CONNECTED_WINDOW = 40_000
const LONG_POLL_MS = 25_000
const ACTION_TIMEOUT_MS = 90_000
const PAIRING_LIFETIME = 10 * 60_000
const MAX_PAIR_FAILURES_PER_MINUTE = 5
const MAX_BODY = 8 * 1024 * 1024
const MAX_CONTEXT_JSON = 256 * 1024
const MAX_PPTX_BYTES = 30 * 1024 * 1024
const FORGET_AFTER = 24 * 60 * 60_000

export interface OfficeSessionHost {
  /** Workspace for task pane chats; undefined when there is none */
  resolveWorkspaceId(): string | undefined
  createSession(workspaceId: string, name: string): Promise<{ id: string }>
  sendMessage(sessionId: string, text: string): Promise<void>
  getSession(sessionId: string): Promise<{
    isProcessing: boolean
    messages: Array<{ id: string; role: string; content: string; isIntermediate?: boolean; toolName?: string; toolDisplayName?: string; toolIntent?: string; isError?: boolean }>
  } | null>
}

export interface OfficeBridgeOptions {
  dataDir: string
  assetsDir?: string
  appVersion?: string
  sessions?: OfficeSessionHost
  log?: { info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void }
  now?: () => number
}

interface Client { id: string; hash: string; host?: OfficeHost; createdAt: number }

interface PendingAction {
  id: string
  action: string
  params: Record<string, unknown>
  dispatched: boolean
  resolve(result: unknown): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

interface DocState {
  id: string
  host: OfficeHost
  name: string
  clientId: string
  lastSeenAt: number
  selection?: string
  context?: unknown
  contextUpdatedAt?: number
  sessionId?: string
  lastError?: string
  queue: PendingAction[]
  waiters: Set<(actions: Array<{ id: string; action: string; params: Record<string, unknown> }>) => void>
}

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

const STATIC_FILES = /^\/(taskpane\.(?:html|js|css)|assets\/[a-z0-9-]+\.png)$/
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.xml': 'text/xml; charset=utf-8',
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')
const isHost = (value: unknown): value is OfficeHost => value === 'excel' || value === 'powerpoint'
const DOC_ID = /^[A-Za-z0-9_-]{8,64}$/

/** Removes the context block the bridge puts in front of task pane messages. */
export function stripOfficeContext(text: string): string {
  return text.replace(/^<office_context>[\s\S]*?<\/office_context>\s*/, '')
}

export class OfficeBridge {
  private servers: Server[] = []
  private port = 0
  private certs: OfficeCertificates | null = null
  private clients = new Map<string, Client>()
  private docs = new Map<string, DocState>()
  private pairing: { code: string; expiresAt: number } | null = null
  private pairFailures: number[] = []
  private readonly now: () => number

  constructor(private readonly opts: OfficeBridgeOptions) {
    this.now = opts.now ?? Date.now
    this.loadClients()
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  get running(): boolean { return this.servers.length > 0 }
  get url(): string | undefined { return this.running ? `https://localhost:${this.port}` : undefined }
  get certificates(): OfficeCertificates | null { return this.certs }

  /** Creates or loads the certificates (also done by start). */
  ensureCertificates(): OfficeCertificates {
    this.certs = ensureOfficeCertificates(this.opts.dataDir)
    return this.certs
  }

  async start(port: number): Promise<void> {
    if (this.running && this.port === port) return
    await this.stop()
    const certs = this.ensureCertificates()
    const servers: Server[] = []
    const listen = (host: string) => new Promise<Server>((resolve, reject) => {
      const server = createServer({ cert: certs.certPem, key: certs.keyPem }, (req, res) => { void this.handle(req, res) })
      server.once('error', reject)
      server.listen(port, host, () => { server.off('error', reject); resolve(server) })
    })
    try {
      servers.push(await listen('127.0.0.1'))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      throw new Error(code === 'EADDRINUSE' ? `Port ${port} is already in use` : `Could not start the Office bridge: ${(error as Error).message}`)
    }
    // IPv6 loopback is optional (some systems have it off); Office may resolve localhost to ::1.
    try { servers.push(await listen('::1')) } catch { /* no IPv6 loopback */ }
    this.servers = servers
    this.port = port
    this.opts.log?.info(`[office] bridge listening on https://localhost:${port}`)
  }

  async stop(): Promise<void> {
    const servers = this.servers
    this.servers = []
    for (const doc of this.docs.values()) {
      for (const action of doc.queue) { clearTimeout(action.timer); action.reject(new Error('The Office bridge stopped')) }
      doc.queue = []
      for (const waiter of doc.waiters) waiter([])
      doc.waiters.clear()
    }
    await Promise.all(servers.map(server => new Promise<void>(resolve => {
      server.close(() => resolve())
      server.closeAllConnections?.()
    })))
  }

  // ── Pairing and clients ────────────────────────────────────────────────────

  /** The current pairing code (a new one when the last expired or was used). */
  getPairingCode(): { code: string; expiresAt: number } {
    if (!this.pairing || this.pairing.expiresAt <= this.now()) return this.newPairingCode()
    return this.pairing
  }

  newPairingCode(): { code: string; expiresAt: number } {
    this.pairing = { code: String(randomInt(0, 1_000_000)).padStart(6, '0'), expiresAt: this.now() + PAIRING_LIFETIME }
    return this.pairing
  }

  /** Exchanges a pairing code for a client token. */
  pair(code: string, host?: OfficeHost): string {
    const now = this.now()
    this.pairFailures = this.pairFailures.filter(t => now - t < 60_000)
    if (this.pairFailures.length >= MAX_PAIR_FAILURES_PER_MINUTE) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.')
    const current = this.pairing && this.pairing.expiresAt > now ? this.pairing.code : null
    const given = Buffer.from(String(code ?? '').replace(/\s+/g, ''))
    if (!current || given.length !== current.length || !timingSafeEqual(given, Buffer.from(current))) {
      this.pairFailures.push(now)
      throw new HttpError(403, 'That code is not valid. Check the code in Nexgile Code → Settings → Office add-ins.')
    }
    const token = randomBytes(32).toString('base64url')
    const client: Client = { id: randomBytes(8).toString('hex'), hash: hashToken(token), host, createdAt: now }
    this.clients.set(client.hash, client)
    this.saveClients()
    this.pairing = null // one use
    return token
  }

  get pairedClientCount(): number { return this.clients.size }

  /** Forgets the document and signs out the add-in it was opened in. */
  disconnectDocument(documentId: string): boolean {
    const doc = this.docs.get(documentId)
    if (!doc) return false
    this.dropDocument(doc)
    for (const [hash, client] of this.clients) if (client.id === doc.clientId) this.clients.delete(hash)
    this.saveClients()
    return true
  }

  /** Signs out every add-in. */
  revokeAll(): void {
    for (const doc of [...this.docs.values()]) this.dropDocument(doc)
    this.clients.clear()
    this.saveClients()
  }

  private dropDocument(doc: DocState): void {
    for (const action of doc.queue) { clearTimeout(action.timer); action.reject(new Error('The document was disconnected')) }
    for (const waiter of doc.waiters) waiter([])
    this.docs.delete(doc.id)
  }

  private clientsPath(): string { return join(this.opts.dataDir, 'clients.json') }

  private loadClients(): void {
    try {
      const raw = JSON.parse(readFileSync(this.clientsPath(), 'utf8')) as { clients?: Client[] }
      for (const c of raw.clients ?? []) if (c && typeof c.hash === 'string' && typeof c.id === 'string') this.clients.set(c.hash, c)
    } catch { /* none yet */ }
  }

  private saveClients(): void {
    try {
      mkdirSync(this.opts.dataDir, { recursive: true })
      saveFileSync(this.clientsPath(), JSON.stringify({ clients: [...this.clients.values()] }, null, 2), 0o600)
    } catch (error) {
      this.opts.log?.warn('[office] could not save paired add-ins', error)
    }
  }

  // ── Documents (also what the agent tools use) ──────────────────────────────

  private summarize(doc: DocState): OfficeBridgeDocument {
    return {
      id: doc.id,
      host: doc.host,
      name: doc.name,
      connected: this.now() - doc.lastSeenAt < CONNECTED_WINDOW,
      lastSeenAt: doc.lastSeenAt,
      selection: doc.selection,
      contextUpdatedAt: doc.contextUpdatedAt,
      sessionId: doc.sessionId,
    }
  }

  listDocuments(): OfficeBridgeDocument[] {
    const now = this.now()
    for (const doc of [...this.docs.values()]) if (now - doc.lastSeenAt > FORGET_AFTER) this.dropDocument(doc)
    return [...this.docs.values()].sort((a, b) => b.lastSeenAt - a.lastSeenAt).map(doc => this.summarize(doc))
  }

  getContext(documentId?: string): { documents: Array<OfficeBridgeDocument & { context: unknown }> } {
    const docs = documentId ? [this.requireDoc(documentId)] : [...this.docs.values()].filter(d => this.summarize(d).connected)
    return { documents: docs.map(doc => ({ ...this.summarize(doc), context: doc.context ?? null })) }
  }

  private requireDoc(documentId: string): DocState {
    const doc = this.docs.get(documentId)
    if (!doc) throw new Error(`No connected document has id "${documentId}". Call office_list_documents to see the documents.`)
    return doc
  }

  /** Picks the document for an action: the given one, else the most recently active of that app. */
  private pickDocument(host: OfficeHost, documentId?: string): DocState {
    const label = OFFICE_HOST_LABELS[host]
    if (documentId) {
      const doc = this.requireDoc(documentId)
      if (doc.host !== host) throw new Error(`Document "${doc.name}" is open in ${OFFICE_HOST_LABELS[doc.host]}, not ${label}.`)
      if (!this.summarize(doc).connected) throw new Error(`"${doc.name}" is not connected right now. Ask the user to open the Nexgile add-in in that document.`)
      return doc
    }
    const candidates = [...this.docs.values()].filter(d => d.host === host && this.summarize(d).connected).sort((a, b) => b.lastSeenAt - a.lastSeenAt)
    if (candidates.length === 0) throw new Error(`No ${label} document is connected. Ask the user to open the Nexgile add-in in ${label} (Home tab).`)
    return candidates[0]!
  }

  /** Queues an action for the add-in and waits for its result. */
  async runAction(request: { host: OfficeHost; documentId?: string; action: string; params: Record<string, unknown> }): Promise<{ documentId: string; result: unknown }> {
    if (!this.running) throw new Error('The Office bridge is not running. Turn on Office add-ins in Settings.')
    const doc = this.pickDocument(request.host, request.documentId)
    const params = { ...request.params }
    if (request.action === 'insert_pptx') Object.assign(params, readPptxForInsert(params.path))
    const result = await new Promise<unknown>((resolve, reject) => {
      const action: PendingAction = {
        id: randomBytes(8).toString('hex'),
        action: request.action,
        params,
        dispatched: false,
        resolve,
        reject,
        timer: setTimeout(() => {
          doc.queue = doc.queue.filter(a => a !== action)
          reject(new Error(`${OFFICE_HOST_LABELS[doc.host]} did not answer within ${ACTION_TIMEOUT_MS / 1000} seconds. Is the Nexgile task pane still open in "${doc.name}"?`))
        }, ACTION_TIMEOUT_MS),
      }
      doc.queue.push(action)
      this.flushToWaiter(doc)
    })
    return { documentId: doc.id, result }
  }

  private takeUndispatched(doc: DocState) {
    const ready = doc.queue.filter(a => !a.dispatched)
    for (const a of ready) a.dispatched = true
    return ready.map(a => ({ id: a.id, action: a.action, params: a.params }))
  }

  private flushToWaiter(doc: DocState): void {
    const waiter = doc.waiters.values().next().value
    if (!waiter) return
    doc.waiters.delete(waiter)
    waiter(this.takeUndispatched(doc))
  }

  // ── HTTP ──────────────────────────────────────────────────────────────────

  private allowedOrigins(): string[] {
    return [`https://localhost:${this.port}`, `https://127.0.0.1:${this.port}`, `https://[::1]:${this.port}`]
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const host = (req.headers.host ?? '').toLowerCase()
      if (!this.allowedOrigins().some(o => o === `https://${host}`)) throw new HttpError(421, 'Wrong host')
      const url = new URL(req.url ?? '/', `https://localhost:${this.port}`)
      const path = url.pathname

      if (path.startsWith('/api/')) {
        const origin = req.headers.origin
        if (origin && !this.allowedOrigins().includes(origin)) throw new HttpError(403, 'Forbidden origin')
        const result = await this.handleApi(req, path, url)
        return send(res, 200, JSON.stringify(result ?? { ok: true }), MIME['.json'] ?? 'application/json; charset=utf-8')
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed')
      if (path === '/') { res.writeHead(302, { Location: '/taskpane.html' }); res.end(); return }
      const manifest = /^\/manifest\/(excel|powerpoint)\.xml$/.exec(path)
      if (manifest) return send(res, 200, buildOfficeManifest(manifest[1] as OfficeHost, this.port, this.opts.appVersion), MIME['.xml']!)
      const file = STATIC_FILES.exec(path)
      if (file && this.opts.assetsDir) {
        const full = join(this.opts.assetsDir, file[1]!)
        if (existsSync(full)) return send(res, 200, readFileSync(full), MIME[extname(full)] ?? 'application/octet-stream')
      }
      throw new HttpError(404, 'Not found')
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      const message = error instanceof Error ? error.message : 'Internal error'
      if (status === 500) this.opts.log?.error('[office] request failed', error)
      if (!res.headersSent) send(res, status, JSON.stringify({ error: message }), 'application/json; charset=utf-8')
    }
  }

  private authenticate(req: IncomingMessage): Client {
    const header = req.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    const client = token ? this.clients.get(hashToken(token)) : undefined
    if (!client) throw new HttpError(401, 'Not paired. Enter the pairing code from Nexgile Code.')
    return client
  }

  private touchDoc(client: Client, documentId: unknown): DocState {
    if (typeof documentId !== 'string' || !this.docs.has(documentId)) throw new HttpError(409, 'Unknown document; say hello first')
    const doc = this.docs.get(documentId)!
    doc.lastSeenAt = this.now()
    doc.clientId = client.id
    return doc
  }

  private async handleApi(req: IncomingMessage, path: string, url: URL): Promise<unknown> {
    const method = req.method ?? 'GET'
    if (path === '/api/status' && method === 'GET') {
      let paired = false
      try { this.authenticate(req); paired = true } catch { /* not paired */ }
      return { app: 'Nexgile Code', version: this.opts.appVersion ?? '', paired }
    }
    if (method === 'POST' && !(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Send JSON')

    if (path === '/api/pair' && method === 'POST') {
      const body = await readJson(req)
      return { token: this.pair(String(body.code ?? ''), isHost(body.host) ? body.host : undefined) }
    }

    const client = this.authenticate(req)

    if (path === '/api/hello' && method === 'POST') {
      const body = await readJson(req)
      if (!isHost(body.host)) throw new HttpError(400, 'host must be excel or powerpoint')
      if (typeof body.documentId !== 'string' || !DOC_ID.test(body.documentId)) throw new HttpError(400, 'Invalid documentId')
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 200) : `${OFFICE_HOST_LABELS[body.host]} document`
      let doc = this.docs.get(body.documentId)
      if (!doc) {
        doc = { id: body.documentId, host: body.host, name, clientId: client.id, lastSeenAt: this.now(), queue: [], waiters: new Set() }
        this.docs.set(doc.id, doc)
        this.opts.log?.info(`[office] ${OFFICE_HOST_LABELS[doc.host]} document connected: ${name}`)
      }
      doc.host = body.host
      doc.name = name
      doc.lastSeenAt = this.now()
      doc.clientId = client.id
      return { documentId: doc.id, app: 'Nexgile Code', chat: this.opts.sessions ? true : false }
    }

    if (path === '/api/context' && method === 'POST') {
      const body = await readJson(req)
      const doc = this.touchDoc(client, body.documentId)
      const json = JSON.stringify(body.context ?? null)
      if (json.length > MAX_CONTEXT_JSON) throw new HttpError(413, 'Context is too large')
      doc.context = body.context ?? null
      doc.selection = typeof body.selection === 'string' ? body.selection.slice(0, 200) : undefined
      doc.contextUpdatedAt = this.now()
      return { ok: true }
    }

    if (path === '/api/shared' && method === 'GET') {
      const self = this.touchDoc(client, url.searchParams.get('documentId'))
      const others = [...this.docs.values()]
        .filter(d => d.id !== self.id && d.context != null && this.summarize(d).connected)
        .map(d => ({ ...this.summarize(d), context: d.context }))
      return { documents: others }
    }

    if (path === '/api/actions' && method === 'GET') {
      const doc = this.touchDoc(client, url.searchParams.get('documentId'))
      const ready = this.takeUndispatched(doc)
      if (ready.length > 0) return { actions: ready }
      const wait = Math.min(Number(url.searchParams.get('wait') ?? LONG_POLL_MS) || 0, LONG_POLL_MS)
      if (wait <= 0) return { actions: [] }
      return await new Promise(resolve => {
        const waiter = (actions: Array<{ id: string; action: string; params: Record<string, unknown> }>) => {
          clearTimeout(timer)
          doc.lastSeenAt = this.now()
          resolve({ actions })
        }
        const timer = setTimeout(() => { doc.waiters.delete(waiter); waiter([]) }, wait)
        doc.waiters.add(waiter)
        req.socket.once('close', () => { clearTimeout(timer); doc.waiters.delete(waiter) })
      })
    }

    if (path === '/api/actions/result' && method === 'POST') {
      const body = await readJson(req)
      const doc = this.touchDoc(client, body.documentId)
      const action = doc.queue.find(a => a.id === body.id)
      if (!action) return { ok: false, error: 'Unknown or expired action' }
      doc.queue = doc.queue.filter(a => a !== action)
      clearTimeout(action.timer)
      if (body.ok === false) action.reject(new Error(typeof body.error === 'string' ? body.error : 'The add-in could not run the action'))
      else action.resolve(body.result ?? null)
      return { ok: true }
    }

    if (path === '/api/ask' && method === 'POST') {
      const body = await readJson(req)
      const doc = this.touchDoc(client, body.documentId)
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!text) throw new HttpError(400, 'Type a message first')
      if (text.length > 20_000) throw new HttpError(413, 'The message is too long')
      return await this.ask(doc, text)
    }

    if (path === '/api/conversation' && method === 'GET') {
      const doc = this.touchDoc(client, url.searchParams.get('documentId'))
      return await this.conversation(doc)
    }

    if (path === '/api/disconnect' && method === 'POST') {
      const body = await readJson(req)
      const doc = this.docs.get(String(body.documentId ?? ''))
      if (doc) this.dropDocument(doc)
      return { ok: true }
    }

    throw new HttpError(404, 'Not found')
  }

  // ── Chat from the task pane ───────────────────────────────────────────────

  /** The context block put in front of a task pane message, so the agent knows where it is. */
  buildContextPreamble(doc: DocState): string {
    const label = OFFICE_HOST_LABELS[doc.host]
    const lines = [
      '<office_context>',
      `The user is writing from the Nexgile add-in in ${label}, document "${doc.name}" (documentId "${doc.id}").`,
      `Use office_get_context and office_${doc.host} with this documentId to read or change it.`,
    ]
    if (doc.selection) lines.push(`Selected: ${doc.selection}`)
    if (doc.context != null) lines.push(`Shared context: ${truncate(JSON.stringify(doc.context), 6000)}`)
    const others = [...this.docs.values()].filter(d => d.id !== doc.id && this.summarize(d).connected)
    if (others.length > 0) {
      lines.push('Other connected documents:')
      for (const other of others) {
        lines.push(`- ${OFFICE_HOST_LABELS[other.host]} "${other.name}" (documentId "${other.id}")${other.selection ? `, selected: ${other.selection}` : ''}`)
      }
    }
    lines.push('</office_context>')
    return lines.join('\n')
  }

  private async ask(doc: DocState, text: string): Promise<{ sessionId: string }> {
    const sessions = this.opts.sessions
    if (!sessions) throw new HttpError(503, 'Chat is not available')
    if (!doc.sessionId || !(await sessions.getSession(doc.sessionId))) {
      const workspaceId = sessions.resolveWorkspaceId()
      if (!workspaceId) throw new HttpError(503, 'Create a workspace in Nexgile Code first')
      const session = await sessions.createSession(workspaceId, `${OFFICE_HOST_LABELS[doc.host]}: ${doc.name}`.slice(0, 120))
      doc.sessionId = session.id
    }
    const sessionId = doc.sessionId
    doc.lastError = undefined
    sessions.sendMessage(sessionId, `${this.buildContextPreamble(doc)}\n\n${text}`).catch(error => {
      doc.lastError = error instanceof Error ? error.message : 'The message could not be sent'
      this.opts.log?.warn('[office] task pane message failed', error)
    })
    return { sessionId }
  }

  private async conversation(doc: DocState) {
    if (!doc.sessionId || !this.opts.sessions) return { sessionId: null, processing: false, messages: [], error: doc.lastError ?? null }
    const session = await this.opts.sessions.getSession(doc.sessionId)
    if (!session) return { sessionId: null, processing: false, messages: [], error: null }
    const messages: Array<{ id: string; role: 'user' | 'assistant' | 'tool' | 'error'; text: string }> = []
    for (const m of session.messages) {
      if (m.role === 'user') messages.push({ id: m.id, role: 'user', text: stripOfficeContext(m.content) })
      else if (m.role === 'assistant' && !m.isIntermediate && m.content.trim()) messages.push({ id: m.id, role: 'assistant', text: m.content })
      else if (m.role === 'tool') messages.push({ id: m.id, role: 'tool', text: m.toolIntent || m.toolDisplayName || readableToolName(m.toolName) })
      else if (m.role === 'error') messages.push({ id: m.id, role: 'error', text: m.content })
    }
    return { sessionId: doc.sessionId, processing: session.isProcessing, messages: messages.slice(-60), error: doc.lastError ?? null }
  }
}

/** "mcp__session__office_excel" → "Office excel" */
export function readableToolName(name: string | undefined): string {
  const bare = (name ?? '').replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '').replace(/_/g, ' ').trim()
  return bare ? bare[0]!.toUpperCase() + bare.slice(1) : 'Tool'
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}… (truncated)` : value
}

function send(res: ServerResponse, status: number, body: string | Buffer, type: string): void {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  })
  res.end(body)
}

function readJson(req: IncomingMessage): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY) { reject(new HttpError(413, 'Request is too large')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
        resolve(value)
      } catch {
        reject(new HttpError(400, 'Invalid JSON'))
      }
    })
    req.on('error', reject)
  })
}

/** Reads a .pptx for insert_pptx (the add-in gets the bytes, not the path). */
export function readPptxForInsert(path: unknown): { base64: string; fileName: string } {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('insert_pptx needs an absolute path to a .pptx file')
  if (extname(path).toLowerCase() !== '.pptx') throw new Error('insert_pptx only inserts .pptx files')
  if (!existsSync(path)) throw new Error(`File not found: ${path}`)
  const size = statSync(path).size
  if (size > MAX_PPTX_BYTES) throw new Error('The .pptx file is larger than 30 MB')
  return { base64: readFileSync(path).toString('base64'), fileName: path.split(/[\\/]/).pop() ?? 'slides.pptx' }
}
