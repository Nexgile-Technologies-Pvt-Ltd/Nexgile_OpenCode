/**
 * One language server process for one folder: starts it, runs the LSP initialize handshake,
 * keeps the documents the editor has open in sync with it, turns its published diagnostics
 * into the app's shape and asks it what the editor wants to know (features.ts). Requests the
 * server makes of the client (configuration, capability registration, progress) get minimal
 * answers.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { basename } from 'node:path'
import type { LspAnswer, LspAskRequest, LspContentChange, LspDiagnostic, LspDiagnosticSeverity, LspFeature, LspServerState } from '@nexgile/shared/protocol'
import { getCommandLauncher, type CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { StreamMessageTransport, type MessageTransport } from '../debug/dap-protocol'
import { startFailure } from '../utils/start-failure'
import type { DiskChange } from './disk-changes'
import { FEATURE_CAPABILITIES, featuresOf, toAnswer, toNames, toWireRequest } from './features'
import { JsonRpcConnection, METHOD_NOT_FOUND, type JsonRpcMessage } from './jsonrpc'
import { lspLanguageId, type LanguageServerSpec } from './servers'
import type { OpenDocument } from './text-document'
import { fileUri, uriToPath } from './uri'

// ── LSP wire shapes (the parts this client uses)

interface LspPosition { line: number; character: number }
interface LspRange { start: LspPosition; end: LspPosition }
interface LspWireDiagnostic {
  range: LspRange
  severity?: number
  code?: number | string
  source?: string
  message: string
  tags?: number[]
}
interface PublishDiagnosticsParams { uri: string; version?: number; diagnostics: LspWireDiagnostic[] }

/** TextDocumentSyncKind */
const SYNC_NONE = 0
const SYNC_FULL = 1
const SYNC_INCREMENTAL = 2

const SEVERITIES: Record<number, LspDiagnosticSeverity> = { 1: 'error', 2: 'warning', 3: 'info', 4: 'hint' }
const MAX_DIAGNOSTICS_PER_FILE = 500
const STDERR_TAIL = 8000
/** How long a server that closed its output may take to end, and to say why */
const LAST_WORDS_MS = 1_000
/** A rename or a search for uses in a large folder takes longer than the other questions */
const ASK_TIMEOUT_MS = 60_000
/** Kotlin's and Java's servers answer the first one only when Gradle or Maven has the project's libraries. */
const INITIALIZE_TIMEOUT_MS = 5 * 60_000

/** A published diagnostic in the editor's 1-based terms. Exported for tests. */
export function toDiagnostic(wire: LspWireDiagnostic): LspDiagnostic {
  const start = wire.range?.start ?? { line: 0, character: 0 }
  const end = wire.range?.end ?? start
  const diagnostic: LspDiagnostic = {
    line: start.line + 1,
    column: start.character + 1,
    endLine: end.line + 1,
    endColumn: end.character + 1,
    // No severity: the client decides; an unmarked diagnostic is treated as an error
    severity: SEVERITIES[wire.severity ?? 1] ?? 'error',
    message: String(wire.message ?? ''),
  }
  if (wire.source) diagnostic.source = String(wire.source)
  if (wire.code !== undefined && wire.code !== null && wire.code !== '') diagnostic.code = String(wire.code)
  if (wire.tags?.includes(1)) diagnostic.unnecessary = true
  if (wire.tags?.includes(2)) diagnostic.deprecated = true
  return diagnostic
}

/** A value in a nested settings object by dotted section ("python.analysis"); undefined if absent. */
export function settingsSection(settings: Record<string, unknown> | undefined, section: string | undefined): unknown {
  if (!settings) return undefined
  if (!section) return settings
  let value: unknown = settings
  for (const part of section.split('.')) {
    if (!value || typeof value !== 'object') return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return value
}

/** What the server wants to hear about open documents, from its capabilities. */
function syncKindOf(capabilities: Record<string, unknown> | undefined): { kind: number; openClose: boolean; save: boolean } {
  const sync = capabilities?.textDocumentSync
  if (typeof sync === 'number') return { kind: sync, openClose: sync !== SYNC_NONE, save: sync !== SYNC_NONE }
  if (sync && typeof sync === 'object') {
    const options = sync as { change?: number; openClose?: boolean; save?: unknown }
    return { kind: options.change ?? SYNC_NONE, openClose: options.openClose ?? false, save: !!options.save }
  }
  return { kind: SYNC_NONE, openClose: false, save: false }
}

/** When a process has ended and its output is read, at the latest after {@link LAST_WORDS_MS}. */
function endOf(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, LAST_WORDS_MS)
    child.once('close', () => { clearTimeout(timer); resolve() })
  })
}

/** Node.js warns about itself at the start ("(node:9) ExperimentalWarning: …"): never the reason why a server ended. */
const NODE_WARNING = /^\(node:\d+\) (?:\[\S+\] )?\w*Warning: |^\(Use `node --trace-/

/** What a server that ended wrote last, without the lines of a stack trace: Ruby and Node.js name the reason above them. */
export function lastWords(stderr: string): string {
  const lines = stderr.split('\n').map(line => line.trim())
    .filter(line => line !== '' && !/^(?:from|at) \S/.test(line) && !NODE_WARNING.test(line))
  return lines.slice(-3).join(' ').slice(0, 500)
}

export interface LanguageServerEvents {
  onState(state: LspServerState, error?: string): void
  /** All diagnostics for one file (an empty list clears them) */
  onDiagnostics(path: string, diagnostics: LspDiagnostic[]): void
  onLog?(message: string): void
}

export type SpawnServer = (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => ChildProcess

const defaultSpawn: SpawnServer = (command, args, options) =>
  spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(command) })

export interface LanguageServerOptions {
  spawn?: SpawnServer
  /**
   * RUN-16's command launcher: the server's command goes through it (`purpose: 'lsp'`) and what it returns is
   * spawned. Default: the one the host set (`getCommandLauncher`, the cloud runner's bubblewrap); the desktop sets
   * none, so its servers start as before. `null`: never ask one.
   */
  launcher?: CommandLauncher | null
  /** How long initialize may take (ms) */
  initializeTimeoutMs?: number
}

/** The environment as the launcher takes it: only set variables. */
function definedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (typeof value === 'string') out[name] = value
  return out
}

export class LanguageServer {
  state: LspServerState = 'stopped'
  error: string | undefined
  /** What it can be asked for, once it runs */
  features: LspFeature[] = []
  private knowsNames = false
  private connection: JsonRpcConnection | null = null
  private child: ChildProcess | null = null
  private sync = { kind: SYNC_NONE, openClose: false, save: false }
  /** Documents the server has been told about (uri → version sent) */
  private readonly opened = new Map<string, number>()
  /** Documents it has open for a question only (their uris): no editor shows them */
  private readonly lent = new Set<string>()
  /** The paths of all that were lent, whose problems nobody asked for; the editor may open one later */
  private readonly onceLent = new Set<string>()
  /** Files with diagnostics, so they can be cleared when the server stops */
  private readonly withDiagnostics = new Set<string>()
  private starting: Promise<void> | null = null
  private stopping = false
  private stderrTail = ''

  constructor(
    readonly spec: LanguageServerSpec,
    readonly root: string,
    private readonly events: LanguageServerEvents,
    private readonly options: LanguageServerOptions = {},
  ) {}

  get isActive(): boolean {
    return this.state === 'starting' || this.state === 'running'
  }

  /** Starts the process and the handshake (once); `documents` are opened when it is ready. */
  start(documents: () => OpenDocument[]): Promise<void> {
    if (this.starting) return this.starting
    this.starting = this.run(documents).catch(async (error: unknown) => {
      const child = this.child
      if (child && this.connection?.isClosed) {
        // A server that ends closes its output first; its end says why, and is told where it is heard of
        await endOf(child)
        if (child.exitCode !== null || child.signalCode !== null) return
      }
      this.fail(error instanceof Error ? error.message : String(error))
    })
    return this.starting
  }

  private endedBy(signalOrCode: string): string {
    const detail = lastWords(this.stderrTail)
    return `${this.spec.name} language server exited (${signalOrCode})${detail ? `: ${detail}` : ''}`
  }

  private setState(state: LspServerState, error?: string): void {
    this.state = state
    this.error = error
    this.events.onState(state, error)
  }

  private fail(message: string): void {
    if (this.stopping) return
    this.cleanup()
    this.setState('error', message)
  }

  private async run(documents: () => OpenDocument[]): Promise<void> {
    if (!this.spec.command) throw new Error(this.spec.unavailable ?? `${this.spec.name} is not available`)
    this.setState('starting')
    let file = this.spec.command
    let args = this.spec.args
    let env: NodeJS.ProcessEnv = { ...process.env, ...(this.spec.env ?? {}) }
    const launcher = this.options.launcher === undefined ? getCommandLauncher() : this.options.launcher
    if (launcher) {
      // RUN-13: in the cloud the server runs in bubblewrap, under the process limits, with the launcher's environment
      const plan = await launcher({ command: file, args, cwd: this.root, env: definedEnv(env), purpose: 'lsp' })
      if (this.stopping) return
      file = plan.file
      args = plan.args
      env = plan.env
    }
    const child = (this.options.spawn ?? defaultSpawn)(file, args, { cwd: this.root, env })
    this.child = child
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve())
      child.once('error', (error: NodeJS.ErrnoException) => {
        const { missing, message } = startFailure(error, this.root)
        reject(new Error(missing ? `${basename(this.spec.command!)} was not found` : message))
      })
    })
    child.on('error', (error) => { if (this.child === child) this.fail(error.message) })
    child.stdin?.on('error', () => { /* the exit handler reports it */ })
    child.stderr?.setEncoding('utf8').on('data', (text: string) => {
      this.stderrTail = (this.stderrTail + text).slice(-STDERR_TAIL)
    })
    child.on('exit', (code, signal) => {
      // What it wrote last can still be on its way
      void endOf(child).then(() => {
        if (this.stopping || this.child !== child) return
        this.fail(this.endedBy(signal ?? `code ${code}`))
      })
    })

    const transport: MessageTransport<JsonRpcMessage> = new StreamMessageTransport<JsonRpcMessage>(child.stdout!, child.stdin!)
    const connection = new JsonRpcConnection(transport)
    this.connection = connection
    connection.onNotification((method, params) => this.handleNotification(method, params))
    connection.onRequest((method, params) => this.handleRequest(method, params))

    const rootUri = fileUri(this.root)
    const result = await connection.request<{ capabilities?: Record<string, unknown> }>('initialize', {
      // A server that watches the client's process (typescript-language-server checks every 3 s) exits when it cannot
      // see it, and the launcher's sandbox has its own process IDs: there it gets none (bubblewrap's
      // --die-with-parent ends it with the host instead)
      processId: launcher ? null : process.pid,
      clientInfo: { name: 'Nexgile Code' },
      rootPath: this.root,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: basename(this.root) || this.root }],
      initializationOptions: this.spec.initializationOptionsFor?.(this.root) ?? this.spec.initializationOptions ?? {},
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        textDocument: {
          synchronization: { dynamicRegistration: false, didSave: true, willSave: false, willSaveWaitUntil: false },
          publishDiagnostics: { relatedInformation: false, versionSupport: true, tagSupport: { valueSet: [1, 2] }, codeDescriptionSupport: false, dataSupport: false },
          ...FEATURE_CAPABILITIES,
        },
        workspace: {
          configuration: true, workspaceFolders: true,
          didChangeConfiguration: { dynamicRegistration: false },
          workspaceEdit: { documentChanges: true, resourceOperations: [] },
        },
        window: { workDoneProgress: true, showMessage: {} },
      },
    }, this.options.initializeTimeoutMs ?? INITIALIZE_TIMEOUT_MS)
    if (this.stopping) return
    this.sync = syncKindOf(result?.capabilities)
    this.features = featuresOf(result?.capabilities)
    this.knowsNames = !!result?.capabilities?.completionProvider
    connection.notify('initialized', {})
    if (this.spec.settings) connection.notify('workspace/didChangeConfiguration', { settings: this.spec.settings })
    this.setState('running')
    for (const document of documents()) this.open(document)
  }

  /** Tells the server about a document (once it is running; the start opens the rest). */
  open(document: OpenDocument): void {
    if (this.state !== 'running' || !this.connection || this.opened.has(document.uri)) return
    this.opened.set(document.uri, document.version)
    this.onceLent.delete(uriToPath(document.uri) ?? document.path)
    if (this.lent.delete(document.uri)) {
      // It has the file open already, with the text on disk
      this.change(document, [{ text: document.text }])
      return
    }
    this.notifyOpen(document)
  }

  private notifyOpen(document: OpenDocument): void {
    if (!this.sync.openClose && this.sync.kind === SYNC_NONE) return
    this.connection?.notify('textDocument/didOpen', {
      textDocument: { uri: document.uri, languageId: lspLanguageId(document.languageId, document.path), version: document.version, text: document.text },
    })
  }

  private notifyClose(uri: string): void {
    if (!this.sync.openClose && this.sync.kind === SYNC_NONE) return
    this.connection?.notify('textDocument/didClose', { textDocument: { uri } })
  }

  change(document: OpenDocument, changes: readonly LspContentChange[]): void {
    if (this.state !== 'running' || !this.connection || !this.opened.has(document.uri)) return
    this.opened.set(document.uri, document.version)
    if (this.sync.kind === SYNC_NONE) return
    const contentChanges = this.sync.kind === SYNC_INCREMENTAL && changes.every(change => change.range)
      ? changes.map(change => ({
        range: {
          start: { line: change.range!.startLine - 1, character: change.range!.startColumn - 1 },
          end: { line: change.range!.endLine - 1, character: change.range!.endColumn - 1 },
        },
        text: change.text,
      }))
      : [{ text: document.text }]
    this.connection.notify('textDocument/didChange', { textDocument: { uri: document.uri, version: document.version }, contentChanges })
  }

  close(document: OpenDocument): void {
    if (!this.opened.delete(document.uri)) return
    if (this.state === 'running') this.notifyClose(document.uri)
  }

  /** Files are other ones on disk: a server sees another text in a file that is not open only when it is told. */
  filesChanged(changes: readonly DiskChange[]): void {
    if (this.state !== 'running' || changes.length === 0) return
    this.connection?.notify('workspace/didChangeWatchedFiles', { changes: changes.map(({ path, type }) => ({ uri: fileUri(path), type })) })
  }

  /** The editor wrote these open files: some servers check only then (Rust's). */
  saved(documents: readonly OpenDocument[]): void {
    if (this.state !== 'running' || !this.connection || !this.sync.save) return
    for (const document of documents) {
      if (this.opened.has(document.uri)) this.connection.notify('textDocument/didSave', { textDocument: { uri: document.uri } })
    }
  }

  /**
   * Asks about an open document, once the server runs. Null: it does not, or cannot be asked for this. `also` are files
   * that it has to have open to know them: it gets those that no editor has open, for this question only.
   */
  async ask(document: OpenDocument, request: LspAskRequest, also: readonly OpenDocument[] = []): Promise<LspAnswer | null> {
    await this.starting
    if (this.state !== 'running' || !this.connection || !this.opened.has(document.uri) || !this.features.includes(request.feature)) return null
    const wire = toWireRequest(request, document.uri)
    if (!wire) return null
    const lent = also.filter(each => !this.opened.has(each.uri) && !this.lent.has(each.uri))
    for (const each of lent) {
      this.lent.add(each.uri)
      this.onceLent.add(uriToPath(each.uri) ?? each.path)
      this.notifyOpen(each)
    }
    try {
      return toAnswer(request.feature, document.path, await this.connection.request(wire.method, wire.params, ASK_TIMEOUT_MS))
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    } finally {
      // One that the editor opened meanwhile stays open
      for (const each of lent) if (this.lent.delete(each.uri)) this.notifyClose(each.uri)
    }
  }

  /** The names in sight at a place of an open document. Never waits for a server that starts, nor longer than `limitMs`. */
  async names(document: OpenDocument, place: { line: number; column: number }, limits: { most: number; limitMs: number }): Promise<string[]> {
    if (this.state !== 'running' || !this.connection || !this.knowsNames || !this.opened.has(document.uri)) return []
    const position = { line: place.line - 1, character: place.column - 1 }
    try {
      return toNames(await this.connection.request('textDocument/completion', { textDocument: { uri: document.uri }, position, context: { triggerKind: 1 } }, limits.limitMs), limits.most)
    } catch {
      return []
    }
  }

  get openCount(): number {
    return this.opened.size
  }

  /** shutdown + exit, then the process is killed if it lingers. */
  async stop(): Promise<void> {
    if (this.stopping) return
    this.stopping = true
    const connection = this.connection
    const child = this.child
    if (connection && !connection.isClosed && this.state === 'running') {
      try {
        await connection.request('shutdown', undefined, 1_000)
        connection.notify('exit')
      } catch { /* it is killed below */ }
    }
    if (child && child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL') } catch { /* gone */ }
          resolve()
        }, 1_000)
        child.once('exit', () => { clearTimeout(timer); resolve() })
        try { child.kill() } catch { /* gone */ }
      })
    }
    this.cleanup()
    this.setState('stopped')
  }

  /** Forget the process and clear the diagnostics it reported. */
  private cleanup(): void {
    try { this.connection?.close() } catch { /* closed */ }
    this.connection = null
    if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
      try { this.child.kill() } catch { /* gone */ }
    }
    this.child = null
    this.opened.clear()
    this.lent.clear()
    this.onceLent.clear()
    for (const path of this.withDiagnostics) this.events.onDiagnostics(path, [])
    this.withDiagnostics.clear()
  }

  private handleNotification(method: string, params: unknown): void {
    if (method === 'textDocument/publishDiagnostics') {
      const { uri, diagnostics } = (params ?? {}) as PublishDiagnosticsParams
      const path = typeof uri === 'string' ? uriToPath(uri) : null
      if (!path) return
      const list = Array.isArray(diagnostics) && !this.onceLent.has(path) ? diagnostics.slice(0, MAX_DIAGNOSTICS_PER_FILE).map(toDiagnostic) : []
      if (list.length > 0) this.withDiagnostics.add(path)
      else if (!this.withDiagnostics.delete(path)) return
      this.events.onDiagnostics(path, list)
      return
    }
    if (method === 'window/logMessage' || method === 'window/showMessage') {
      const message = (params as { message?: unknown } | undefined)?.message
      if (typeof message !== 'string') return
      this.events.onLog?.(message)
      const signal = this.spec.killedInside?.exec(message)?.[1]
      if (signal) this.fail(this.endedBy(signal))
    }
  }

  private handleRequest(method: string, params: unknown): unknown {
    switch (method) {
      case 'workspace/configuration': {
        const items = (params as { items?: Array<{ section?: string }> } | undefined)?.items ?? []
        return items.map(item => settingsSection(this.spec.settings, item.section) ?? null)
      }
      case 'workspace/workspaceFolders':
        return [{ uri: fileUri(this.root), name: basename(this.root) || this.root }]
      case 'client/registerCapability':
      case 'client/unregisterCapability':
      case 'window/workDoneProgress/create':
      case 'window/showMessageRequest':
        return null
      case 'workspace/applyEdit':
        return { applied: false, failureReason: 'Edits from language servers are not supported' }
      default:
        throw Object.assign(new Error(`Unhandled method ${method}`), { code: METHOD_NOT_FOUND })
    }
  }
}
