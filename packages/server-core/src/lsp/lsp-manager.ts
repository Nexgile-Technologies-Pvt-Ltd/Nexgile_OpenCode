/**
 * The editor's language servers: one per server and folder, started when the first file it
 * serves opens there, and stopped a while after the last such file closes, when the window that
 * opened the files goes away, when the settings change it, and when the app quits.
 *
 * Every window's editor reports the files it has open; diagnostics and server states are pushed
 * to every window, which keep the ones for their own folder.
 */

import type {
  LspAnswer,
  LspAskRequest,
  LspContentChange,
  LspDiagnostic,
  LspFileDiagnostics,
  LspOpenResult,
  LspRootState,
  LspServerStatus,
  LspTextDocument,
} from '@nexgile/shared/protocol'
import { DiskChanges, FILE_CHANGED } from './disk-changes'
import { joinAnswers } from './features'
import { LanguageServer, type LanguageServerOptions } from './language-server'
import { looseFilesWith, nameAt } from './loose-files'
import { serverHandles, type LanguageServerSpec } from './servers'
import { applyContentChanges, offsetAt, type OpenDocument } from './text-document'
import { fileUri } from './uri'

/** What a document larger than `maxDocumentBytes` is refused with (RUN-13). */
export const DOCUMENT_TOO_LARGE = 'This file is too large for diagnostics.'

/** Whether `text` is larger than `max` bytes as UTF-8, without counting when its length already says. */
export function exceedsBytes(text: string, max: number): boolean {
  // A UTF-16 code unit is 1 to 3 bytes of UTF-8 (a surrogate pair, 2 units, is 4)
  if (text.length > max) return true
  if (text.length * 3 <= max) return false
  return Buffer.byteLength(text, 'utf8') > max
}

export interface LspManagerEvents {
  onDiagnostics(diagnostics: LspFileDiagnostics): void
  onStatus(status: LspServerStatus): void
}

export interface LspManagerOptions extends LanguageServerOptions {
  /** The servers to use (re-read by refreshServers) */
  resolveServers: () => LanguageServerSpec[]
  /** How long a server with no open files keeps running (ms) */
  idleStopMs?: number
  /**
   * The largest document a server gets, in bytes of UTF-8 (the cloud runner's 5 MiB, RUN-13): a larger `didOpen`, or
   * a `didChange` that would make the document larger, is refused with {@link DOCUMENT_TOO_LARGE} and changes
   * nothing. Default: no limit (the desktop).
   */
  maxDocumentBytes?: number
  /** The shortest time between two looks at what changed on disk (ms), for servers that do not watch it themselves */
  lookEveryMs?: number
  log?: (message: string) => void
}

interface ServerEntry {
  server: LanguageServer
  idleTimer: ReturnType<typeof setTimeout> | null
  /** The next look at what changed on disk */
  lookTimer: ReturnType<typeof setTimeout> | null
  /** The last status, also kept for a server that failed (so the view can say why) */
  status: LspServerStatus
  /** diagnostics by path */
  diagnostics: Map<string, LspDiagnostic[]>
}

const key = (root: string, id: string) => `${root}\u0000${id}`

export class LspManager {
  private specs: LanguageServerSpec[] | null = null
  private readonly servers = new Map<string, ServerEntry>()
  private readonly documents = new Map<string, OpenDocument>()
  private events: LspManagerEvents = { onDiagnostics: () => {}, onStatus: () => {} }

  constructor(private readonly options: LspManagerOptions) {}

  setEvents(events: LspManagerEvents): void {
    this.events = events
  }

  private getSpecs(): LanguageServerSpec[] {
    if (!this.specs) this.specs = this.options.resolveServers()
    return this.specs
  }

  /**
   * A file opened in the editor; starts the servers for it as needed. With `restart` its running servers are ended
   * first; the answer does not wait for that.
   */
  didOpen(clientId: string, request: LspTextDocument): LspOpenResult {
    if (!request?.root || !request.path) throw new Error('A document needs a folder and a path')
    this.checkSize(typeof request.text === 'string' ? request.text : '')
    const docKey = key(request.root, request.path)
    let document = this.documents.get(docKey)
    if (document) {
      document.owners.set(clientId, request.text)
      // Another window reopening it: its text is the newest
      if (request.version !== document.version || request.text !== document.text) this.setText(document, request.text, request.version)
    } else {
      document = {
        root: request.root,
        path: request.path,
        uri: fileUri(request.path),
        languageId: request.languageId,
        version: request.version,
        text: request.text,
        owners: new Map([[clientId, request.text]]),
        servers: new Set(),
      }
      this.documents.set(docKey, document)
    }
    if (request.restart) this.endServersOf(document)
    this.attach(document)
    return { serverIds: [...document.servers].map(serverKey => this.servers.get(serverKey)?.status.serverId).filter((id): id is string => !!id) }
  }

  /** Ends the servers of a document, for all their documents, and opens the others anew; the caller opens this one. */
  private endServersOf(document: OpenDocument): void {
    const others = new Set<OpenDocument>()
    for (const serverKey of [...document.servers]) {
      const entry = this.servers.get(serverKey)
      if (!entry) continue
      for (const each of this.documentsFor(serverKey)) {
        each.servers.delete(serverKey)
        if (each !== document) others.add(each)
      }
      // Not in the list any more: what it still says while it ends belongs to nobody
      this.servers.delete(serverKey)
      const { root, serverId } = entry.status
      for (const path of entry.diagnostics.keys()) this.events.onDiagnostics({ root, serverId, path, diagnostics: [] })
      void this.stopEntry(serverKey, entry)
    }
    for (const other of others) this.attach(other)
  }

  private checkSize(text: string): void {
    const max = this.options.maxDocumentBytes
    if (max !== undefined && exceedsBytes(text, max)) throw new Error(DOCUMENT_TOO_LARGE)
  }

  /** Opens the document in every server that handles it, starting them as needed. */
  private attach(document: OpenDocument): void {
    for (const spec of this.getSpecs()) {
      if (!serverHandles(spec, document.languageId, document.path)) continue
      const serverKey = key(document.root, spec.id)
      let entry = this.servers.get(serverKey)
      // A failed or stopped server gets another try when a file it serves opens
      if (!entry || !entry.server.isActive) entry = this.startServer(document.root, spec)
      if (entry.idleTimer) {
        clearTimeout(entry.idleTimer)
        entry.idleTimer = null
      }
      document.servers.add(serverKey)
      entry.server.open(document)
    }
  }

  private startServer(root: string, wanted: LanguageServerSpec): ServerEntry {
    let spec = wanted
    if (!spec.command) {
      // It may have been installed since: look again
      const fresh = this.options.resolveServers().find(candidate => candidate.id === spec.id)
      if (fresh?.command && this.specs) {
        this.specs = this.specs.map(candidate => (candidate.id === fresh.id ? fresh : candidate))
        spec = fresh
      }
    }
    const serverKey = key(root, spec.id)
    const previous = this.servers.get(serverKey)
    const entry: ServerEntry = {
      server: null as unknown as LanguageServer,
      idleTimer: null,
      lookTimer: null,
      status: { root, serverId: spec.id, name: spec.name, state: 'starting', languages: spec.languages },
      diagnostics: previous?.diagnostics ?? new Map(),
    }
    entry.server = new LanguageServer(spec, root, {
      onState: (state, error) => {
        if (this.servers.get(serverKey) !== entry) return
        entry.status = { root, serverId: spec.id, name: spec.name, state, languages: spec.languages, ...(error ? { error } : {}), ...(state === 'running' ? { features: entry.server.features } : {}) }
        if (state === 'error') this.options.log?.(`[lsp] ${spec.name} (${root}): ${error}`)
        this.events.onStatus(entry.status)
        if (state === 'running' && !spec.watchesFiles) this.watchDisk(serverKey, entry, new DiskChanges(root, spec.extensions))
      },
      onDiagnostics: (path, diagnostics) => {
        if (this.servers.get(serverKey) !== entry) return
        if (diagnostics.length > 0) entry.diagnostics.set(path, diagnostics)
        else entry.diagnostics.delete(path)
        this.events.onDiagnostics({ root, serverId: spec.id, path, diagnostics })
      },
      onLog: (message) => this.options.log?.(`[lsp] ${spec.name}: ${message}`),
    }, this.options)
    this.servers.set(serverKey, entry)
    void entry.server.start(() => this.documentsFor(serverKey))
    return entry
  }

  /** Tells the server what changed on disk, for as long as it runs. A large folder is looked at less often. */
  private watchDisk(serverKey: string, entry: ServerEntry, changes: DiskChanges): void {
    const look = async (): Promise<void> => {
      const started = Date.now()
      const found = await changes.look()
      if (this.servers.get(serverKey) !== entry || entry.server.state !== 'running') return
      entry.server.filesChanged(found)
      entry.lookTimer = setTimeout(() => { void look() }, Math.max(this.options.lookEveryMs ?? 3_000, (Date.now() - started) * 50))
      entry.lookTimer.unref?.()
    }
    void look()
  }

  private documentsFor(serverKey: string): OpenDocument[] {
    return [...this.documents.values()].filter(document => document.servers.has(serverKey))
  }

  /**
   * A window's edit, whose places are those of the window's own text: with the file open in two windows, the one that
   * takes a saved change over from disk sends a change that the servers have already.
   */
  didChange(clientId: string, root: string, path: string, version: number, changes: LspContentChange[]): void {
    const document = this.documents.get(key(root, path))
    if (!document || !Array.isArray(changes)) return
    const before = document.owners.get(clientId) ?? document.text
    const text = applyContentChanges(before, changes)
    this.checkSize(text)
    if (document.owners.has(clientId)) document.owners.set(clientId, text)
    if (before === document.text) this.setText(document, text, version, changes)
    else if (text !== document.text) this.setText(document, text, version)
  }

  /** The text that the servers know, told to them as `changes` of the one before, else as a whole. */
  private setText(document: OpenDocument, text: string, version: number, changes: LspContentChange[] = [{ text }]): void {
    document.text = text
    document.version = Math.max(version, document.version + 1)
    for (const serverKey of document.servers) this.servers.get(serverKey)?.server.change(document, changes)
  }

  /** The editor wrote files of a folder, open or not: each server of the folder hears of all of them. */
  didSave(root: string, paths: readonly string[]): void {
    if (!Array.isArray(paths) || paths.length === 0) return
    for (const [serverKey, entry] of this.servers) {
      if (entry.status.root !== root) continue
      entry.server.filesChanged(paths.map(path => ({ path, type: FILE_CHANGED })))
      entry.server.saved(this.documentsFor(serverKey).filter(document => paths.includes(document.path)))
    }
  }

  /** Asks the servers of an open file. A rename and a format come from the first that can do it, the rest from all. */
  async ask(request: LspAskRequest): Promise<LspAnswer> {
    const document = this.documents.get(key(request?.root, request?.path))
    if (!document) return {}
    const servers = [...document.servers].flatMap(serverKey => this.servers.get(serverKey)?.server ?? [])
    if (request.feature === 'rename' || request.feature === 'format') {
      for (const server of servers) {
        const answer = await server.ask(document, request, await this.looseFiles(server.spec, document, request))
        if (answer) return answer
      }
      return {}
    }
    return joinAnswers((await Promise.all(servers.map(async server =>
      server.ask(document, request, await this.looseFiles(server.spec, document, request))))).filter(answer => answer !== null))
  }

  /** The names in sight at a place, from all servers of the file (SHW-7); none when it is not open or its servers still start. */
  async names(root: string, path: string, place: { line: number; column: number }, limits: { most: number; limitMs: number }): Promise<string[]> {
    const document = this.documents.get(key(root, path))
    if (!document) return []
    const servers = [...document.servers].flatMap(serverKey => this.servers.get(serverKey)?.server ?? [])
    return [...new Set((await Promise.all(servers.map(server => server.names(document, place, limits)))).flat())].slice(0, limits.most)
  }

  /** For a question about uses in other files: the files that the server would not know of (loose-files.ts). */
  private async looseFiles(spec: LanguageServerSpec, document: OpenDocument, request: LspAskRequest): Promise<OpenDocument[]> {
    if (!spec.projectFiles || (request.feature !== 'references' && request.feature !== 'rename') || !request.line || !request.column) return []
    const name = nameAt(document.text, offsetAt(document.text, request.line, request.column))
    const files = await looseFilesWith({ root: document.root, path: document.path, name, extensions: spec.extensions, projectFiles: spec.projectFiles })
    return files.map(({ path, text }) => ({ root: document.root, path, uri: fileUri(path), languageId: '', version: 0, text, owners: new Map(), servers: new Set() }))
  }

  didClose(clientId: string, root: string, path: string): void {
    const docKey = key(root, path)
    const document = this.documents.get(docKey)
    if (!document) return
    document.owners.delete(clientId)
    const [left] = document.owners.values()
    if (left !== undefined) {
      // What only the closed window had was not saved: the servers go on with what another one shows
      if (![...document.owners.values()].includes(document.text)) this.setText(document, left, document.version)
      return
    }
    this.documents.delete(docKey)
    for (const serverKey of document.servers) {
      const entry = this.servers.get(serverKey)
      if (!entry) continue
      entry.server.close(document)
      this.scheduleIdleStop(serverKey, entry)
    }
  }

  /** A window went away: close what it had open. */
  releaseClient(clientId: string): void {
    for (const document of [...this.documents.values()]) {
      if (document.owners.has(clientId)) this.didClose(clientId, document.root, document.path)
    }
  }

  private scheduleIdleStop(serverKey: string, entry: ServerEntry): void {
    if (this.documentsFor(serverKey).length > 0 || entry.idleTimer) return
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null
      if (this.servers.get(serverKey) !== entry || this.documentsFor(serverKey).length > 0) return
      void this.stopEntry(serverKey, entry)
    }, this.options.idleStopMs ?? 60_000)
  }

  private async stopEntry(serverKey: string, entry: ServerEntry): Promise<void> {
    if (entry.idleTimer) clearTimeout(entry.idleTimer)
    entry.idleTimer = null
    if (entry.lookTimer) clearTimeout(entry.lookTimer)
    await entry.server.stop()
    if (this.servers.get(serverKey) === entry) this.servers.delete(serverKey)
  }

  /** The servers and diagnostics of a folder (a window opening the editor there). */
  getState(root: string): LspRootState {
    const servers: LspServerStatus[] = []
    const diagnostics: LspFileDiagnostics[] = []
    for (const entry of this.servers.values()) {
      if (entry.status.root !== root) continue
      servers.push(entry.status)
      for (const [path, list] of entry.diagnostics) diagnostics.push({ root, serverId: entry.status.serverId, path, diagnostics: list })
    }
    return { servers, diagnostics }
  }

  /** Settings changed: restart servers whose definition changed and start new ones for open files. */
  async refreshServers(): Promise<void> {
    const previous = new Map((this.specs ?? []).map(spec => [spec.id, JSON.stringify(spec)]))
    this.specs = this.options.resolveServers()
    const current = new Map(this.specs.map(spec => [spec.id, JSON.stringify(spec)]))
    const stops: Promise<void>[] = []
    for (const [serverKey, entry] of this.servers) {
      const id = entry.status.serverId
      if (current.get(id) === previous.get(id)) continue
      for (const document of this.documents.values()) document.servers.delete(serverKey)
      stops.push(this.stopEntry(serverKey, entry))
    }
    await Promise.all(stops)
    for (const document of this.documents.values()) this.attach(document)
  }

  /** App quit: stop every server. */
  async stopAll(): Promise<void> {
    const entries = [...this.servers.entries()]
    this.servers.clear()
    this.documents.clear()
    await Promise.all(entries.map(([, entry]) => {
      if (entry.idleTimer) clearTimeout(entry.idleTimer)
      if (entry.lookTimer) clearTimeout(entry.lookTimer)
      return entry.server.stop().catch(() => {})
    }))
  }

  /** For tests */
  get serverCount(): number {
    return [...this.servers.values()].filter(entry => entry.server.isActive).length
  }
}
