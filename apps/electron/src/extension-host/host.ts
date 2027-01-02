/**
 * The extension host (#67): loads extensions, gives each one a `vscode` API object, activates
 * them on their activation events and answers the main process's requests (run a command,
 * provide completions / hovers / formatting / definitions).
 *
 * The transport is a `send` function and `handle` for incoming messages, so the host runs the same
 * in an Electron utilityProcess and in tests.
 */

import { createHash, randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'fs'
import { readFile, readdir, stat, mkdir, rm, rename, copyFile } from 'fs/promises'
import Module from 'module'
import { dirname, isAbsolute, join, relative, sep } from 'path'
import { overwriteFile, overwriteFileSync } from '@nexgile/shared/utils/overwrite'
import { activatesOn, engineSatisfied, type CommandResult, type DocumentSnapshot, type EditorSnapshot, type ExtensionPrompt, type ProviderKind, type SnapshotTextEdit } from '@nexgile/shared/extensions'
import type { HostExtension, HostInit, HostMethod, HostToMain, MainMethod, MainToHost } from '@nexgile/shared/extensions'
import { HostTextDocument, HostTextEditor, TextEditorEdit, serializeEdits } from './document'
import {
  API_VALUES, CancellationTokenSource, CompletionList, Disposable, EventEmitter, ExtensionKind, ExtensionMode, FileType, Hover, LogLevel,
  MarkdownString, Position, Range, SnippetString, UIKind, Uri, WorkspaceEdit, toRange, type CancellationToken, type CompletionItem, type Event,
} from './types'


/** The VS Code API version the host offers (engines.vscode is checked against it). */
export const API_VERSION = '1.95.0'

interface CommandEntry {
  extensionId?: string
  callback: (...args: any[]) => any
  thisArg?: unknown
  /** registerTextEditorCommand: called with (editor, edit, ...args) */
  textEditor?: boolean
}

interface ProviderEntry {
  extensionId: string
  kind: ProviderKind
  provider: any
}

function realPathOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

interface ExtensionState {
  description: HostExtension
  /** The extension's folder with links resolved: Node names a module's file by its real path */
  realPath: string
  status: 'inactive' | 'activating' | 'active' | 'failed'
  activation?: Promise<void>
  exports?: unknown
  module?: any
  context?: any
  api?: any
}

/** Per-request state: the editor a command runs against and the edits it made. */
interface RequestScope {
  editor?: HostTextEditor
}

type Send = (message: HostToMain) => void

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

class Memento {
  private data: Record<string, unknown>
  constructor(private readonly file: string | null) {
    this.data = {}
    if (file && existsSync(file)) {
      try {
        this.data = JSON.parse(readFileSync(file, 'utf-8')) as Record<string, unknown>
      } catch {
        this.data = {}
      }
    }
  }
  keys(): readonly string[] { return Object.keys(this.data) }
  get<T>(key: string, defaultValue?: T): T | undefined {
    return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] as T : defaultValue
  }
  update(key: string, value: unknown): Promise<void> {
    if (value === undefined) delete this.data[key]
    else this.data[key] = value
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true })
      overwriteFileSync(this.file, JSON.stringify(this.data))
    }
    return Promise.resolve()
  }
  setKeysForSync(): void {}
}

/** Minimal glob matching for workspace.findFiles: **, *, ?, {a,b}. */
export function globToRegExp(glob: string): RegExp {
  let out = ''
  let inGroup = false
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++
        if (glob[i + 1] === '/') {
          i++
          out += '(?:.*/)?'
        } else {
          out += '.*'
        }
      } else {
        out += '[^/]*'
      }
    } else if (c === '?') out += '[^/]'
    else if (c === '{') { inGroup = true; out += '(?:' }
    else if (c === '}' && inGroup) { inGroup = false; out += ')' }
    else if (c === ',' && inGroup) out += '|'
    else out += c.replace(/[.+^$()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${out}$`)
}

export class ExtensionHost {
  private readonly send: Send
  private init: HostInit | null = null
  private readonly extensions = new Map<string, ExtensionState>()
  private readonly commands = new Map<string, CommandEntry>()
  private readonly providers = new Map<number, ProviderEntry>()
  private nextProviderHandle = 1
  private nextRequestId = 1
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  private configuration: Record<string, unknown> = {}
  private workspaceFolders: string[] = []
  private scope: RequestScope = {}
  private readonly configurationChanged = new EventEmitter<{ affectsConfiguration(section: string): boolean }>()
  private readonly workspaceFoldersChanged = new EventEmitter<{ added: unknown[]; removed: unknown[] }>()
  private readonly activeEditorChanged = new EventEmitter<HostTextEditor | undefined>()
  private commandsAnnounce: ReturnType<typeof setTimeout> | null = null
  private machineId = ''

  constructor(send: Send) {
    this.send = send
  }

  // ── Transport ────────────────────────────────────────────────────────────

  async handle(message: MainToHost): Promise<void> {
    switch (message.type) {
      case 'init':
        await this.start(message.init)
        return
      case 'activate':
        await this.activateByEvent(message.event)
        return
      case 'configuration': {
        this.configuration = message.configuration
        const changed = message.changed
        this.configurationChanged.fire({
          affectsConfiguration: (section: string) => changed.some(key => key === section || key.startsWith(`${section}.`) || section.startsWith(`${key}.`)),
        })
        return
      }
      case 'workspaceFolders': {
        const before = this.workspaceFolders
        this.workspaceFolders = message.folders
        this.workspaceFoldersChanged.fire({
          added: message.folders.filter(f => !before.includes(f)).map((f, index) => this.folderObject(f, index)),
          removed: before.filter(f => !message.folders.includes(f)).map((f, index) => this.folderObject(f, index)),
        })
        return
      }
      case 'response': {
        const entry = this.pending.get(message.id)
        if (!entry) return
        this.pending.delete(message.id)
        if (message.error !== undefined) entry.reject(new Error(message.error))
        else entry.resolve(message.result)
        return
      }
      case 'request': {
        try {
          const result = await this.answer(message.method, message.params)
          this.send({ type: 'response', id: message.id, result })
        } catch (error) {
          this.send({ type: 'response', id: message.id, error: errorMessage(error) })
        }
      }
    }
  }

  private request<T>(method: MainMethod, ...params: unknown[]): Promise<T> {
    const id = this.nextRequestId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
      this.send({ type: 'request', id, method, params })
    })
  }

  private log(extensionId: string | undefined, channel: string, level: 'info' | 'warn' | 'error', text: string): void {
    this.send({ type: 'log', ...(extensionId ? { extensionId } : {}), channel, level, text })
  }

  // ── Startup and activation ───────────────────────────────────────────────

  private async start(init: HostInit): Promise<void> {
    this.init = init
    this.configuration = init.configuration
    this.workspaceFolders = init.workspaceFolders
    this.machineId = this.readMachineId(init.dataDir)
    installVscodeModule(filename => this.apiForFile(filename))
    for (const description of init.extensions) {
      this.extensions.set(description.id, { description, realPath: realPathOf(description.path), status: 'inactive' })
      const engine = (description.packageJSON as { engines?: { vscode?: string } })?.engines?.vscode
      if (engine && !engineSatisfied(engine, API_VERSION)) {
        this.log(description.id, 'Extension Host', 'warn', `${description.id} asks for VS Code ${engine}; the app offers the ${API_VERSION} API. It may not work fully.`)
      }
    }
    this.send({ type: 'ready' })
    await this.activateByEvent('*')
    await this.activateByEvent('onStartupFinished')
  }

  private readMachineId(dataDir: string): string {
    const file = join(dataDir, 'machine-id')
    try {
      if (existsSync(file)) return readFileSync(file, 'utf-8').trim()
      mkdirSync(dataDir, { recursive: true })
      const id = createHash('sha256').update(randomUUID()).digest('hex')
      writeFileSync(file, id)
      return id
    } catch {
      return createHash('sha256').update(randomUUID()).digest('hex')
    }
  }

  async activateByEvent(event: string): Promise<void> {
    const waits: Array<Promise<void>> = []
    for (const state of this.extensions.values()) {
      if (state.status === 'inactive' && activatesOn(state.description.activationEvents, event)) waits.push(this.activate(state))
      else if (state.status === 'activating' && state.activation && activatesOn(state.description.activationEvents, event)) waits.push(state.activation)
    }
    await Promise.all(waits)
  }

  private activate(state: ExtensionState): Promise<void> {
    if (state.activation) return state.activation
    state.status = 'activating'
    state.activation = (async () => {
      const { description } = state
      try {
        const loaded = Module.createRequire(description.main)(description.main)
        state.module = loaded
        state.context = this.createContext(description)
        const exports = typeof loaded?.activate === 'function' ? await loaded.activate(state.context) : undefined
        state.exports = exports
        state.status = 'active'
        this.send({ type: 'activation', extensionId: description.id, status: 'active' })
      } catch (error) {
        state.status = 'failed'
        const message = errorMessage(error)
        this.log(description.id, 'Extension Host', 'error', `Activating ${description.id} failed: ${error instanceof Error && error.stack ? error.stack : message}`)
        this.send({ type: 'activation', extensionId: description.id, status: 'failed', error: message })
      }
    })()
    return state.activation
  }

  private async deactivateAll(): Promise<void> {
    for (const state of this.extensions.values()) {
      if (state.status !== 'active') continue
      try {
        await state.module?.deactivate?.()
      } catch (error) {
        this.log(state.description.id, 'Extension Host', 'error', `Deactivating failed: ${errorMessage(error)}`)
      }
      for (const subscription of state.context?.subscriptions ?? []) {
        try {
          subscription?.dispose?.()
        } catch {
          // Keep going
        }
      }
      state.status = 'inactive'
    }
  }

  private createContext(description: HostExtension): any {
    const dataDir = this.init?.dataDir ?? ''
    const globalStorage = join(dataDir, 'globalStorage', description.id)
    const workspaceStorage = join(dataDir, 'workspaceStorage', createHash('sha1').update(this.workspaceFolders.join('|')).digest('hex').slice(0, 16), description.id)
    const logDir = join(dataDir, 'logs', description.id)
    const secrets = new Memento(join(dataDir, 'secrets', `${description.id}.json`))
    const secretsChanged = new EventEmitter<{ key: string }>()
    return {
      subscriptions: [] as Array<{ dispose(): unknown }>,
      extensionPath: description.path,
      extensionUri: Uri.file(description.path),
      asAbsolutePath: (path: string) => join(description.path, path),
      globalState: new Memento(join(dataDir, 'globalState', `${description.id}.json`)),
      workspaceState: new Memento(join(workspaceStorage, 'state.json')),
      globalStorageUri: Uri.file(globalStorage),
      globalStoragePath: globalStorage,
      storageUri: Uri.file(workspaceStorage),
      storagePath: workspaceStorage,
      logUri: Uri.file(logDir),
      logPath: logDir,
      extensionMode: ExtensionMode.Production,
      extension: this.extensionObject(description.id),
      secrets: {
        get: (key: string) => Promise.resolve(secrets.get<string>(key)),
        store: async (key: string, value: string) => { await secrets.update(key, value); secretsChanged.fire({ key }) },
        delete: async (key: string) => { await secrets.update(key, undefined); secretsChanged.fire({ key }) },
        onDidChange: secretsChanged.event,
      },
      environmentVariableCollection: { persistent: false, replace() {}, append() {}, prepend() {}, get() { return undefined }, forEach() {}, delete() {}, clear() {}, getScoped() { return this } },
    }
  }

  private extensionObject(id: string): any {
    const state = this.extensions.get(id)
    if (!state) return undefined
    const host = this
    return {
      id: state.description.packageJSON && typeof state.description.packageJSON === 'object'
        ? `${(state.description.packageJSON as any).publisher}.${(state.description.packageJSON as any).name}`
        : id,
      extensionPath: state.description.path,
      extensionUri: Uri.file(state.description.path),
      packageJSON: state.description.packageJSON,
      extensionKind: ExtensionKind.Workspace,
      get isActive() { return state.status === 'active' },
      get exports() { return state.exports },
      activate: async () => { await host.activate(state); return state.exports },
    }
  }

  // ── Requests from main ───────────────────────────────────────────────────

  private async answer(method: HostMethod, params: unknown[]): Promise<unknown> {
    switch (method) {
      case 'executeCommand':
        return this.executeFromEditor(params[0] as string, (params[1] as unknown[]) ?? [], params[2] as EditorSnapshot | undefined)
      case 'provideCompletionItems':
        return this.provideCompletion(params[0] as number, params[1] as DocumentSnapshot, params[2] as { line: number; character: number }, params[3] as { triggerKind: number; triggerCharacter?: string })
      case 'provideHover':
        return this.provideHover(params[0] as number, params[1] as DocumentSnapshot, params[2] as { line: number; character: number })
      case 'provideDocumentFormattingEdits':
        return this.provideFormatting(params[0] as number, params[1] as DocumentSnapshot, params[2] as { tabSize: number; insertSpaces: boolean })
      case 'provideDefinition':
        return this.provideDefinition(params[0] as number, params[1] as DocumentSnapshot, params[2] as { line: number; character: number })
      case 'deactivate':
        await this.deactivateAll()
        return null
      default:
        throw new Error(`Unknown request ${String(method)}`)
    }
  }

  /** Runs a command for the editor, returning the edits it made to the editor's document. */
  async executeFromEditor(command: string, args: unknown[], editorSnapshot?: EditorSnapshot): Promise<CommandResult> {
    const previous = this.scope
    const editor = editorSnapshot ? new HostTextEditor(new HostTextDocument(editorSnapshot.document), editorSnapshot) : undefined
    this.scope = { ...(editor ? { editor } : {}) }
    if (editor) this.activeEditorChanged.fire(editor)
    try {
      const result = await this.executeCommand(command, ...args)
      const out: CommandResult = { result: toWire(result), edits: [] }
      if (editor) {
        for (const batch of editor.document.appliedEdits) out.edits.push({ uri: editorSnapshot!.document.uri, edits: batch })
        if (editor.selectionsChanged) {
          out.selections = editor.selections.map(s => ({ anchor: s.anchor.toJSON(), active: s.active.toJSON() }))
        }
      }
      return out
    } finally {
      this.scope = previous
    }
  }

  async executeCommand(command: string, ...args: unknown[]): Promise<unknown> {
    if (!this.commands.has(command)) await this.activateByEvent(`onCommand:${command}`)
    const entry = this.commands.get(command)
    if (!entry) {
      // Not an extension's command: the editor may know it (editor.action.*, ...)
      return this.request('executeEditorCommand', command, args.map(toWire))
    }
    if (entry.textEditor) {
      const editor = this.scope.editor
      if (!editor) {
        this.log(entry.extensionId, 'Extension Host', 'warn', `${command} needs an open editor`)
        return undefined
      }
      const builder = new TextEditorEdit()
      const result = await entry.callback.call(entry.thisArg, editor, builder, ...args)
      editor.document.applyEdits(builder.edits)
      return result
    }
    return entry.callback.apply(entry.thisArg, args)
  }

  private registerCommand(extensionId: string | undefined, command: string, entry: Omit<CommandEntry, 'extensionId'>): Disposable {
    if (this.commands.has(command)) throw new Error(`command '${command}' already exists`)
    this.commands.set(command, { ...entry, ...(extensionId ? { extensionId } : {}) })
    this.announceCommands()
    return new Disposable(() => {
      this.commands.delete(command)
      this.announceCommands()
    })
  }

  private announceCommands(): void {
    if (this.commandsAnnounce) return
    this.commandsAnnounce = setTimeout(() => {
      this.commandsAnnounce = null
      this.send({ type: 'commands', commands: [...this.commands.keys()] })
    }, 0)
  }

  private registerProvider(extensionId: string, kind: ProviderKind, selector: unknown, provider: unknown, triggerCharacters?: string[]): Disposable {
    const handle = this.nextProviderHandle++
    this.providers.set(handle, { extensionId, kind, provider })
    this.send({ type: 'providerRegistered', handle, extensionId, kind, selector: toWire(selector), ...(triggerCharacters?.length ? { triggerCharacters } : {}) })
    return new Disposable(() => {
      this.providers.delete(handle)
      this.send({ type: 'providerUnregistered', handle })
    })
  }

  private provider(handle: number, kind: ProviderKind): ProviderEntry {
    const entry = this.providers.get(handle)
    if (!entry || entry.kind !== kind) throw new Error(`No ${kind} provider ${handle}`)
    return entry
  }

  private token(): CancellationToken {
    return new CancellationTokenSource().token
  }

  private async provideCompletion(handle: number, snapshot: DocumentSnapshot, position: { line: number; character: number }, context: { triggerKind: number; triggerCharacter?: string }): Promise<unknown> {
    const entry = this.provider(handle, 'completion')
    const document = new HostTextDocument(snapshot)
    const result = await entry.provider.provideCompletionItems(document, new Position(position.line, position.character), this.token(), {
      triggerKind: context.triggerKind ?? 0,
      ...(context.triggerCharacter ? { triggerCharacter: context.triggerCharacter } : {}),
    })
    if (!result) return { items: [], isIncomplete: false }
    const list: { items: CompletionItem[]; isIncomplete?: boolean } = Array.isArray(result) ? { items: result } : result instanceof CompletionList || result.items ? result : { items: [] }
    return {
      isIncomplete: !!list.isIncomplete,
      items: list.items.filter(Boolean).map(item => serializeCompletionItem(item)),
    }
  }

  private async provideHover(handle: number, snapshot: DocumentSnapshot, position: { line: number; character: number }): Promise<unknown> {
    const entry = this.provider(handle, 'hover')
    const result: Hover | null | undefined = await entry.provider.provideHover(new HostTextDocument(snapshot), new Position(position.line, position.character), this.token())
    if (!result) return null
    const contents = (Array.isArray(result.contents) ? result.contents : [result.contents]).map(markdownOf).filter(Boolean)
    return { contents, ...(result.range ? { range: toRange(result.range).toJSON() } : {}) }
  }

  private async provideFormatting(handle: number, snapshot: DocumentSnapshot, options: { tabSize: number; insertSpaces: boolean }): Promise<SnapshotTextEdit[]> {
    const entry = this.provider(handle, 'formatting')
    const edits = await entry.provider.provideDocumentFormattingEdits(new HostTextDocument(snapshot), options, this.token())
    return serializeEdits(edits)
  }

  private async provideDefinition(handle: number, snapshot: DocumentSnapshot, position: { line: number; character: number }): Promise<unknown> {
    const entry = this.provider(handle, 'definition')
    const result = await entry.provider.provideDefinition(new HostTextDocument(snapshot), new Position(position.line, position.character), this.token())
    if (!result) return []
    const items = Array.isArray(result) ? result : [result]
    return items.filter(Boolean).map((item: any) => {
      const uri: Uri = item.targetUri ?? item.uri
      const range = item.targetSelectionRange ?? item.targetRange ?? item.range
      return { uri: uri.toString(), range: toRange(range).toJSON() }
    })
  }

  // ── The `vscode` API ─────────────────────────────────────────────────────

  private apiForFile(filename: string | undefined): any {
    const owner = filename ? this.extensionForFile(filename) : undefined
    if (!owner) return this.createApi(undefined)
    if (!owner.api) owner.api = this.createApi(owner.description.id)
    return owner.api
  }

  private extensionForFile(filename: string): ExtensionState | undefined {
    const within = (folder: string) => {
      const rel = relative(folder, filename)
      return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
    }
    // The file `require('vscode')` comes from is named by its real path: an extensions folder reached through a
    // link (on macOS, any folder under /var or /tmp) gave the extension no API of its own (DSK-12)
    for (const state of this.extensions.values()) {
      if (within(state.description.path) || within(state.realPath)) return state
    }
    return undefined
  }

  private folderObject(path: string, index: number): { uri: Uri; name: string; index: number } {
    return { uri: Uri.file(path), name: path.split(/[\\/]/).filter(Boolean).pop() ?? path, index }
  }

  private prompt(prompt: ExtensionPrompt): Promise<unknown> {
    return this.request('prompt', prompt)
  }

  createApi(extensionId: string | undefined): any {
    const host = this
    const init = this.init!
    const unsupported = new Set<string>()
    const notAvailable = (name: string): Disposable => {
      if (!unsupported.has(name)) {
        unsupported.add(name)
        host.log(extensionId, 'Extension Host', 'info', `${name} is not available in Nexgile Code; the call does nothing.`)
      }
      return new Disposable(() => {})
    }
    const never: Event<any> = () => new Disposable(() => {})

    const showMessage = (severity: 'info' | 'warning' | 'error') => async (message: string, ...rest: any[]): Promise<any> => {
      let modal = false
      if (rest[0] && typeof rest[0] === 'object' && !('title' in rest[0])) {
        modal = !!rest[0].modal
        rest = rest.slice(1)
      }
      const items = rest.filter(item => item !== undefined)
      const labels = items.map(item => (typeof item === 'string' ? item : item.title))
      const answer = await host.prompt({ kind: 'message', ...(extensionId ? { extensionId } : {}), severity, message: String(message), items: labels, ...(modal ? { modal } : {}) })
      const index = typeof answer === 'string' ? labels.indexOf(answer) : -1
      return index >= 0 ? items[index] : undefined
    }

    const getConfiguration = (section?: string) => {
      const prefix = section ? `${section}.` : ''
      const lookup = (key: string): { found: boolean; value: unknown; defaultValue: unknown; user: unknown } => {
        const full = `${prefix}${key}`
        const defaults = init.configurationDefaults
        const user = host.configuration
        const has = (obj: Record<string, unknown>) => Object.prototype.hasOwnProperty.call(obj, full)
        // Nested objects: "section.a" may be asked for as get("a") with "section.a.b" keys declared
        const nested = (obj: Record<string, unknown>): Record<string, unknown> | undefined => {
          const out: Record<string, unknown> = {}
          let found = false
          for (const [name, value] of Object.entries(obj)) {
            if (name.startsWith(`${full}.`)) {
              setPath(out, name.slice(full.length + 1).split('.'), value)
              found = true
            }
          }
          return found ? out : undefined
        }
        const defaultValue = has(defaults) ? defaults[full] : nested(defaults)
        const userValue = has(user) ? user[full] : nested(user)
        const value = userValue !== undefined
          ? (isPlainObject(defaultValue) && isPlainObject(userValue) ? { ...defaultValue, ...userValue } : userValue)
          : defaultValue
        return { found: value !== undefined, value, defaultValue, user: userValue }
      }
      const configuration: any = {
        get: (key: string, defaultValue?: unknown) => {
          const { found, value } = lookup(key)
          return found ? clone(value) : defaultValue
        },
        has: (key: string) => lookup(key).found,
        inspect: (key: string) => {
          const { defaultValue, user } = lookup(key)
          return { key: `${prefix}${key}`, defaultValue, globalValue: user }
        },
        update: async (key: string, value: unknown) => {
          await host.request('updateConfiguration', `${prefix}${key}`, value === undefined ? null : value)
        },
      }
      // Settings are also readable as properties (config.someSetting)
      return new Proxy(configuration, {
        get(target, property) {
          if (typeof property === 'string' && !(property in target)) return lookup(property).value
          return target[property]
        },
      })
    }

    const readDocument = async (target: any): Promise<HostTextDocument> => {
      if (target && typeof target === 'object' && !(target instanceof Uri) && ('content' in target || 'language' in target)) {
        return new HostTextDocument({ uri: `untitled:Untitled-${Date.now()}`, languageId: target.language ?? 'plaintext', version: 1, text: target.content ?? '' })
      }
      const uri = typeof target === 'string' ? Uri.file(target) : target as Uri
      if (host.scope.editor && host.scope.editor.document.uri.toString() === uri.toString()) return host.scope.editor.document
      const text = await readFile(uri.fsPath, 'utf-8')
      return new HostTextDocument({ uri: uri.toString(), languageId: languageForFile(uri.fsPath), version: 1, text })
    }

    const window = {
      get activeTextEditor() { return host.scope.editor },
      get visibleTextEditors() { return host.scope.editor ? [host.scope.editor] : [] },
      onDidChangeActiveTextEditor: host.activeEditorChanged.event,
      onDidChangeVisibleTextEditors: never,
      onDidChangeTextEditorSelection: never,
      onDidChangeTextEditorVisibleRanges: never,
      onDidChangeTextEditorOptions: never,
      onDidChangeWindowState: never,
      onDidChangeActiveColorTheme: never,
      onDidOpenTerminal: never,
      onDidCloseTerminal: never,
      onDidChangeActiveTerminal: never,
      state: { focused: true, active: true },
      activeColorTheme: { kind: 2 },
      terminals: [],
      tabGroups: { all: [], activeTabGroup: { tabs: [], isActive: true, viewColumn: 1 }, onDidChangeTabs: never, onDidChangeTabGroups: never },
      showInformationMessage: showMessage('info'),
      showWarningMessage: showMessage('warning'),
      showErrorMessage: showMessage('error'),
      showQuickPick: async (itemsOrPromise: any, options: any = {}) => {
        const items: any[] = await itemsOrPromise
        const labels = items.map(item => (typeof item === 'string' ? { label: item } : { label: item.label, ...(item.description ? { description: item.description } : {}), ...(item.detail ? { detail: item.detail } : {}) }))
        const answer = await host.prompt({
          kind: 'quickPick', ...(extensionId ? { extensionId } : {}), items: labels,
          ...(options.placeHolder ? { placeHolder: options.placeHolder } : {}),
          ...(options.title ? { title: options.title } : {}),
          ...(options.canPickMany ? { canPickMany: true } : {}),
        })
        if (answer === undefined || answer === null) return undefined
        if (options.canPickMany) return items.filter((_, index) => (answer as string[]).includes(labels[index]!.label))
        return items[labels.findIndex(label => label.label === answer)]
      },
      showInputBox: async (options: any = {}) => {
        const answer = await host.prompt({
          kind: 'inputBox', ...(extensionId ? { extensionId } : {}),
          ...(options.value !== undefined ? { value: String(options.value) } : {}),
          ...(options.prompt ? { prompt: options.prompt } : {}),
          ...(options.placeHolder ? { placeHolder: options.placeHolder } : {}),
          ...(options.password ? { password: true } : {}),
          ...(options.title ? { title: options.title } : {}),
        })
        if (typeof answer !== 'string') return undefined
        if (typeof options.validateInput === 'function') {
          const problem = await options.validateInput(answer)
          if (problem) {
            await showMessage('error')(typeof problem === 'string' ? problem : problem.message)
            return undefined
          }
        }
        return answer
      },
      createOutputChannel: (name: string, options?: unknown) => {
        let line = ''
        const write = (level: 'info' | 'warn' | 'error', text: string) => host.log(extensionId, name, level, text)
        const channel: any = {
          name,
          logLevel: LogLevel.Info,
          onDidChangeLogLevel: never,
          append: (value: string) => {
            line += value
            const parts = line.split('\n')
            line = parts.pop() ?? ''
            for (const part of parts) write('info', part)
          },
          appendLine: (value: string) => { write('info', line + value); line = '' },
          replace: (value: string) => { line = ''; write('info', value) },
          clear: () => {},
          show: () => {},
          hide: () => {},
          dispose: () => {},
        }
        if (options && typeof options === 'object' && (options as { log?: boolean }).log) {
          const fmt = (args: unknown[]) => args.map(a => (typeof a === 'string' ? a : a instanceof Error ? a.message : JSON.stringify(a))).join(' ')
          Object.assign(channel, {
            trace: (...a: unknown[]) => write('info', fmt(a)),
            debug: (...a: unknown[]) => write('info', fmt(a)),
            info: (...a: unknown[]) => write('info', fmt(a)),
            warn: (...a: unknown[]) => write('warn', fmt(a)),
            error: (...a: unknown[]) => write('error', fmt(a)),
          })
        }
        return channel
      },
      setStatusBarMessage: (text: string, hideAfter?: number | PromiseLike<unknown>) => {
        void host.request('statusMessage', text, typeof hideAfter === 'number' ? hideAfter : undefined).catch(() => {})
        return new Disposable(() => {})
      },
      createStatusBarItem: () => {
        const item: any = {
          text: '', tooltip: undefined, command: undefined, alignment: 1, priority: 0, name: undefined, color: undefined, backgroundColor: undefined,
          show: () => { if (item.text) void host.request('statusMessage', item.text, 5000).catch(() => {}) },
          hide: () => {},
          dispose: () => {},
        }
        return item
      },
      withProgress: async (options: any, task: (progress: { report(value: unknown): void }, token: CancellationToken) => unknown) => {
        if (options?.title) void host.request('statusMessage', String(options.title), 3000).catch(() => {})
        return task({ report: () => {} }, host.token())
      },
      showTextDocument: async (documentOrUri: any) => {
        const document = documentOrUri instanceof HostTextDocument ? documentOrUri : await readDocument(documentOrUri)
        if (host.scope.editor?.document === document) return host.scope.editor
        await host.request('executeEditorCommand', 'vscode.open', [document.uri.toString()]).catch(() => {})
        return new HostTextEditor(document, { document: { uri: document.uri.toString(), languageId: document.languageId, version: document.version, text: document.getText() }, selections: [] })
      },
      createTextEditorDecorationType: () => ({ key: `decoration-${Math.random().toString(36).slice(2)}`, dispose: () => {} }),
      createTerminal: () => {
        notAvailable('window.createTerminal')
        return { name: 'terminal', processId: Promise.resolve(undefined), sendText: () => {}, show: () => {}, hide: () => {}, dispose: () => {} }
      },
      registerTreeDataProvider: () => notAvailable('window.registerTreeDataProvider'),
      createTreeView: () => ({ ...notAvailable('window.createTreeView'), reveal: async () => {}, onDidChangeVisibility: never, onDidChangeSelection: never, onDidExpandElement: never, onDidCollapseElement: never, visible: false, selection: [] }),
      registerWebviewViewProvider: () => notAvailable('window.registerWebviewViewProvider'),
      registerWebviewPanelSerializer: () => notAvailable('window.registerWebviewPanelSerializer'),
      registerCustomEditorProvider: () => notAvailable('window.registerCustomEditorProvider'),
      registerUriHandler: () => notAvailable('window.registerUriHandler'),
      registerFileDecorationProvider: () => notAvailable('window.registerFileDecorationProvider'),
      registerTerminalLinkProvider: () => notAvailable('window.registerTerminalLinkProvider'),
      createWebviewPanel: () => { throw new Error('Webviews are not available in Nexgile Code') },
      createQuickPick: () => { throw new Error('window.createQuickPick is not available in Nexgile Code; use window.showQuickPick') },
      createInputBox: () => { throw new Error('window.createInputBox is not available in Nexgile Code; use window.showInputBox') },
    }

    const fsApi = {
      readFile: async (uri: Uri) => new Uint8Array(await readFile(uri.fsPath)),
      writeFile: async (uri: Uri, content: Uint8Array) => { await mkdir(dirname(uri.fsPath), { recursive: true }); await overwriteFile(uri.fsPath, content) },
      stat: async (uri: Uri) => {
        const info = await stat(uri.fsPath)
        return { type: info.isDirectory() ? FileType.Directory : info.isFile() ? FileType.File : FileType.Unknown, ctime: info.ctimeMs, mtime: info.mtimeMs, size: info.size }
      },
      readDirectory: async (uri: Uri) => {
        const entries = await readdir(uri.fsPath, { withFileTypes: true })
        return entries.map(entry => [entry.name, entry.isDirectory() ? FileType.Directory : entry.isFile() ? FileType.File : FileType.Unknown])
      },
      createDirectory: async (uri: Uri) => { await mkdir(uri.fsPath, { recursive: true }) },
      delete: async (uri: Uri, options?: { recursive?: boolean }) => { await rm(uri.fsPath, { recursive: !!options?.recursive, force: false }) },
      rename: async (source: Uri, target: Uri) => { await rename(source.fsPath, target.fsPath) },
      copy: async (source: Uri, target: Uri) => { await copyFile(source.fsPath, target.fsPath) },
      isWritableFileSystem: (scheme: string) => scheme === 'file',
    }

    const workspace = {
      get workspaceFolders() { return host.workspaceFolders.length ? host.workspaceFolders.map((f, i) => host.folderObject(f, i)) : undefined },
      get rootPath() { return host.workspaceFolders[0] },
      get name() { return host.workspaceFolders[0] ? host.folderObject(host.workspaceFolders[0], 0).name : undefined },
      workspaceFile: undefined,
      get textDocuments() { return host.scope.editor ? [host.scope.editor.document] : [] },
      isTrusted: true,
      onDidGrantWorkspaceTrust: never,
      getConfiguration,
      onDidChangeConfiguration: host.configurationChanged.event,
      onDidChangeWorkspaceFolders: host.workspaceFoldersChanged.event,
      onDidOpenTextDocument: never,
      onDidCloseTextDocument: never,
      onDidChangeTextDocument: never,
      onDidSaveTextDocument: never,
      onWillSaveTextDocument: never,
      onDidCreateFiles: never,
      onDidDeleteFiles: never,
      onDidRenameFiles: never,
      onWillCreateFiles: never,
      onWillDeleteFiles: never,
      onWillRenameFiles: never,
      fs: fsApi,
      getWorkspaceFolder: (uri: Uri) => {
        const index = host.workspaceFolders.findIndex(folder => uri.fsPath === folder || uri.fsPath.startsWith(folder + sep))
        return index >= 0 ? host.folderObject(host.workspaceFolders[index]!, index) : undefined
      },
      asRelativePath: (pathOrUri: string | Uri) => {
        const path = typeof pathOrUri === 'string' ? pathOrUri : pathOrUri.fsPath
        const folder = host.workspaceFolders.find(f => path.startsWith(f + sep))
        return folder ? relative(folder, path).split(sep).join('/') : path
      },
      openTextDocument: readDocument,
      applyEdit: async (edit: WorkspaceEdit) => {
        for (const [uri, edits] of edit.entries()) {
          const editor = host.scope.editor
          if (editor && editor.document.uri.toString() === uri.toString()) {
            editor.document.applyEdits(edits.map(e => ({ range: toRange(e.range), newText: e.newText })))
          } else {
            const applied = await host.request<boolean>('applyEdit', uri.toString(), serializeEdits(edits))
            if (!applied) return false
          }
        }
        return true
      },
      findFiles: async (include: string | { base: string; pattern: string }, exclude?: string | { pattern: string } | null, maxResults?: number) => {
        const folders = typeof include === 'object' ? [include.base] : host.workspaceFolders
        const includeRe = globToRegExp(typeof include === 'object' ? include.pattern : include)
        const excludeGlob = exclude === undefined ? '**/node_modules/**' : exclude === null ? null : typeof exclude === 'object' ? exclude.pattern : exclude
        const excludeRe = excludeGlob ? globToRegExp(excludeGlob) : null
        const results: Uri[] = []
        const limit = maxResults ?? 10_000
        const walk = async (root: string, dir: string, depth: number): Promise<void> => {
          if (results.length >= limit || depth > 30) return
          let entries
          try {
            entries = await readdir(dir, { withFileTypes: true })
          } catch {
            return
          }
          for (const entry of entries) {
            if (results.length >= limit) return
            const full = join(dir, entry.name)
            const rel = relative(root, full).split(sep).join('/')
            if (entry.name === '.git' || (excludeRe && (excludeRe.test(rel) || excludeRe.test(`${rel}/`)))) continue
            if (entry.isDirectory()) await walk(root, full, depth + 1)
            else if (includeRe.test(rel)) results.push(Uri.file(full))
          }
        }
        for (const folder of folders) await walk(folder, folder, 0)
        return results
      },
      saveAll: async () => true,
      createFileSystemWatcher: () => ({ onDidCreate: never, onDidChange: never, onDidDelete: never, ignoreCreateEvents: false, ignoreChangeEvents: false, ignoreDeleteEvents: false, dispose: () => {} }),
      registerTextDocumentContentProvider: () => notAvailable('workspace.registerTextDocumentContentProvider'),
      registerFileSystemProvider: () => notAvailable('workspace.registerFileSystemProvider'),
      registerTaskProvider: () => notAvailable('workspace.registerTaskProvider'),
    }

    const commands = {
      registerCommand: (command: string, callback: (...args: any[]) => any, thisArg?: unknown) =>
        host.registerCommand(extensionId, command, { callback, thisArg }),
      registerTextEditorCommand: (command: string, callback: (...args: any[]) => any, thisArg?: unknown) =>
        host.registerCommand(extensionId, command, { callback, thisArg, textEditor: true }),
      executeCommand: (command: string, ...args: unknown[]) => host.executeCommand(command, ...args),
      getCommands: async (filterInternal?: boolean) => [...host.commands.keys()].filter(id => !filterInternal || !id.startsWith('_')),
    }

    const providerRegistration = (kind: ProviderKind) => (selector: unknown, provider: unknown, ...triggerCharacters: string[]) =>
      extensionId ? host.registerProvider(extensionId, kind, selector, provider, triggerCharacters.filter(c => typeof c === 'string')) : new Disposable(() => {})

    const diagnosticCollections = new Set<string>()
    const languages = {
      registerCompletionItemProvider: providerRegistration('completion'),
      registerHoverProvider: (selector: unknown, provider: unknown) => providerRegistration('hover')(selector, provider),
      registerDocumentFormattingEditProvider: (selector: unknown, provider: unknown) => providerRegistration('formatting')(selector, provider),
      registerDefinitionProvider: (selector: unknown, provider: unknown) => providerRegistration('definition')(selector, provider),
      getLanguages: async () => [...new Set([...host.extensions.values()].flatMap(state => ((state.description.packageJSON as any)?.contributes?.languages ?? []).map((l: any) => l?.id).filter(Boolean)))],
      setTextDocumentLanguage: async (document: HostTextDocument, languageId: string) => { document.languageId = languageId; return document },
      match: (selector: unknown, document: HostTextDocument) => matchSelector(selector, document),
      createDiagnosticCollection: (name = `diagnostics-${diagnosticCollections.size}`) => {
        diagnosticCollections.add(name)
        const entries = new Map<string, { uri: Uri; diagnostics: unknown[] }>()
        return {
          name,
          set: (uriOrEntries: Uri | Array<[Uri, unknown[]]>, diagnostics?: unknown[]) => {
            if (Array.isArray(uriOrEntries)) for (const [uri, list] of uriOrEntries) entries.set(uri.toString(), { uri, diagnostics: list ?? [] })
            else entries.set(uriOrEntries.toString(), { uri: uriOrEntries, diagnostics: diagnostics ?? [] })
          },
          delete: (uri: Uri) => { entries.delete(uri.toString()) },
          clear: () => entries.clear(),
          get: (uri: Uri) => entries.get(uri.toString())?.diagnostics,
          has: (uri: Uri) => entries.has(uri.toString()),
          forEach: (callback: (uri: Uri, diagnostics: unknown[]) => void) => { for (const entry of entries.values()) callback(entry.uri, entry.diagnostics) },
          dispose: () => { entries.clear(); diagnosticCollections.delete(name) },
        }
      },
      getDiagnostics: () => [],
      onDidChangeDiagnostics: never,
      setLanguageConfiguration: () => notAvailable('languages.setLanguageConfiguration (use contributes.languages)'),
    }
    for (const name of [
      'registerCodeActionsProvider', 'registerCodeLensProvider', 'registerDocumentSymbolProvider', 'registerWorkspaceSymbolProvider',
      'registerReferenceProvider', 'registerRenameProvider', 'registerDocumentRangeFormattingEditProvider', 'registerOnTypeFormattingEditProvider',
      'registerSignatureHelpProvider', 'registerDocumentLinkProvider', 'registerColorProvider', 'registerFoldingRangeProvider',
      'registerSelectionRangeProvider', 'registerDocumentHighlightProvider', 'registerImplementationProvider', 'registerTypeDefinitionProvider',
      'registerDeclarationProvider', 'registerInlayHintsProvider', 'registerDocumentSemanticTokensProvider', 'registerInlineCompletionItemProvider',
      'registerCallHierarchyProvider', 'registerTypeHierarchyProvider', 'registerLinkedEditingRangeProvider', 'registerEvaluatableExpressionProvider',
      'registerInlineValuesProvider', 'registerDocumentDropEditProvider',
    ]) {
      (languages as any)[name] = () => notAvailable(`languages.${name}`)
    }

    const env = {
      appName: init.appName,
      appRoot: dirname(process.execPath),
      appHost: 'desktop',
      language: init.language,
      machineId: host.machineId,
      sessionId: randomUUID(),
      uriScheme: 'nexgile',
      uiKind: UIKind.Desktop,
      remoteName: undefined,
      shell: process.env.SHELL ?? (process.platform === 'win32' ? 'powershell.exe' : '/bin/sh'),
      isNewAppInstall: false,
      isTelemetryEnabled: false,
      onDidChangeTelemetryEnabled: never,
      onDidChangeShell: never,
      logLevel: LogLevel.Info,
      onDidChangeLogLevel: never,
      clipboard: {
        readText: () => host.request<string>('readClipboard'),
        writeText: async (text: string) => { await host.request('writeClipboard', text) },
      },
      openExternal: (uri: Uri) => host.request<boolean>('openExternal', uri.toString()),
      asExternalUri: async (uri: Uri) => uri,
      createTelemetryLogger: () => ({ logUsage: () => {}, logError: () => {}, dispose: () => {}, isUsageEnabled: false, isErrorsEnabled: false, onDidChangeEnableStates: never }),
    }

    const extensions = {
      getExtension: (id: string) => host.extensionObject(id.toLowerCase()),
      get all() { return [...host.extensions.keys()].map(id => host.extensionObject(id)) },
      onDidChange: never,
    }

    const notSupportedNamespace = (name: string) => new Proxy({}, {
      get: (_target, property) => {
        if (property === 'then') return undefined
        return () => notAvailable(`${name}.${String(property)}`)
      },
    })

    return {
      ...API_VALUES,
      version: API_VERSION,
      window,
      workspace,
      commands,
      languages,
      env,
      extensions,
      debug: notSupportedNamespace('debug'),
      tasks: notSupportedNamespace('tasks'),
      scm: notSupportedNamespace('scm'),
      tests: notSupportedNamespace('tests'),
      comments: notSupportedNamespace('comments'),
      authentication: notSupportedNamespace('authentication'),
      notebooks: notSupportedNamespace('notebooks'),
      chat: notSupportedNamespace('chat'),
      lm: notSupportedNamespace('lm'),
      l10n: {
        t: (message: string | { message: string; args?: unknown[] }, ...args: unknown[]) => {
          const text = typeof message === 'string' ? message : message.message
          const values = typeof message === 'string' ? (args.length === 1 && typeof args[0] === 'object' ? args[0] as Record<string, unknown> : args) : message.args ?? []
          return text.replace(/\{(\w+)\}/g, (match, key: string) => {
            const value = Array.isArray(values) ? values[Number(key)] : (values as Record<string, unknown>)[key]
            return value === undefined ? match : String(value)
          })
        },
        bundle: undefined,
        uri: undefined,
      },
    }
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function setPath(target: Record<string, unknown>, path: string[], value: unknown): void {
  let node = target
  for (const part of path.slice(0, -1)) {
    if (!isPlainObject(node[part])) node[part] = {}
    node = node[part] as Record<string, unknown>
  }
  node[path[path.length - 1]!] = value
}

function clone<T>(value: T): T {
  return value === undefined || value === null || typeof value !== 'object' ? value : JSON.parse(JSON.stringify(value))
}

const EXTENSION_LANGUAGES: Record<string, string> = {
  ts: 'typescript', tsx: 'typescriptreact', js: 'javascript', jsx: 'javascriptreact', json: 'json', md: 'markdown', py: 'python',
  css: 'css', scss: 'scss', html: 'html', yml: 'yaml', yaml: 'yaml', sh: 'shellscript', go: 'go', rs: 'rust', java: 'java',
}

function languageForFile(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return EXTENSION_LANGUAGES[ext] ?? 'plaintext'
}

/** VS Code's languages.match: 10 for an exact language match, 5 for "*", 0 for none. */
export function matchSelector(selector: unknown, document: { languageId: string; uri: Uri }): number {
  if (Array.isArray(selector)) return Math.max(0, ...selector.map(item => matchSelector(item, document)))
  if (typeof selector === 'string') return selector === document.languageId ? 10 : selector === '*' ? 5 : 0
  if (!selector || typeof selector !== 'object') return 0
  const filter = selector as { language?: string; scheme?: string; pattern?: string | { pattern: string } }
  let score = 0
  if (filter.scheme) {
    if (filter.scheme !== document.uri.scheme && filter.scheme !== '*') return 0
    score = Math.max(score, filter.scheme === '*' ? 5 : 10)
  }
  if (filter.language) {
    if (filter.language !== document.languageId && filter.language !== '*') return 0
    score = Math.max(score, filter.language === '*' ? 5 : 10)
  }
  if (filter.pattern) {
    const pattern = typeof filter.pattern === 'string' ? filter.pattern : filter.pattern.pattern
    const path = document.uri.fsPath.split(sep).join('/')
    if (!globToRegExp(pattern.startsWith('**/') || pattern.startsWith('/') ? pattern : `**/${pattern}`).test(path)) return 0
    score = Math.max(score, 10)
  }
  return score
}

function markdownOf(value: MarkdownString | string | { language: string; value: string } | undefined): string {
  if (!value) return ''
  if (typeof value === 'string') return value
  if (value instanceof MarkdownString || 'value' in value && !('language' in value)) return (value as MarkdownString).value
  return `\`\`\`${(value as { language: string }).language}\n${value.value}\n\`\`\``
}

function serializeCompletionItem(item: CompletionItem): unknown {
  const label = typeof item.label === 'string' ? item.label : item.label?.label ?? ''
  const insertText = item.insertText instanceof SnippetString ? { snippet: item.insertText.value } : item.insertText
  let range: unknown
  if (item.range) {
    range = 'inserting' in item.range
      ? { inserting: toRange(item.range.inserting).toJSON(), replacing: toRange(item.range.replacing).toJSON() }
      : toRange(item.range).toJSON()
  }
  return {
    label,
    ...(typeof item.label === 'object' && item.label?.description ? { labelDescription: item.label.description } : {}),
    ...(typeof item.label === 'object' && item.label?.detail ? { labelDetail: item.label.detail } : {}),
    ...(item.kind !== undefined ? { kind: item.kind } : {}),
    ...(item.detail ? { detail: item.detail } : {}),
    ...(item.documentation ? { documentation: markdownOf(item.documentation) } : {}),
    ...(insertText !== undefined ? { insertText } : {}),
    ...(range ? { range } : {}),
    ...(item.sortText ? { sortText: item.sortText } : {}),
    ...(item.filterText ? { filterText: item.filterText } : {}),
    ...(item.preselect ? { preselect: true } : {}),
    ...(item.commitCharacters ? { commitCharacters: item.commitCharacters } : {}),
    ...(item.tags?.length ? { tags: item.tags } : {}),
    ...(item.additionalTextEdits?.length ? { additionalTextEdits: serializeEdits(item.additionalTextEdits) } : {}),
  }
}

/** A value made safe to send over structured clone (class instances become plain data). */
export function toWire(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || typeof value !== 'object') return typeof value === 'function' || typeof value === 'symbol' ? undefined : value
  if (depth > 20) return undefined
  if (value instanceof Uri) return value.toString()
  if (value instanceof Position || value instanceof Range) return value.toJSON()
  if (value instanceof Uint8Array) return value
  if (Array.isArray(value)) return value.map(item => toWire(item, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value)) {
    const wired = toWire(inner, depth + 1)
    if (wired !== undefined) out[key] = wired
  }
  return out
}

let installedResolver: ((filename: string | undefined) => unknown) | null = null

/** Makes `require('vscode')` return the API object of the extension that requires it. */
export function installVscodeModule(resolver: (filename: string | undefined) => unknown): void {
  const alreadyInstalled = installedResolver !== null
  installedResolver = resolver
  if (alreadyInstalled) return
  // The real module object (an ES default import may be a copy, whose _load Node never calls)
  const moduleWithLoad = require('module') as { _load: (request: string, parent: { filename?: string } | undefined, isMain: boolean) => unknown }
  const originalLoad = moduleWithLoad._load
  moduleWithLoad._load = function load(request: string, parent: { filename?: string } | undefined, isMain: boolean) {
    if (request === 'vscode' && installedResolver) return installedResolver(parent?.filename)
    return originalLoad.call(this, request, parent, isMain)
  }
}
