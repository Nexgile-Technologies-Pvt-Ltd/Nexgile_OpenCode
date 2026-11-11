/**
 * Extensions (#67): the main process owns the installed extensions (<config dir>/extensions), the
 * organization's extension policy, and the extension host, an Electron utilityProcess that runs
 * extensions' code against a `vscode` API (dist/extension-host.cjs).
 *
 * The host starts when a window first asks for editor contributions or activates an extension,
 * and restarts when extensions are installed, removed, enabled or disabled. Requests from the host
 * that need a window (messages, quick picks, editor commands) go to the window that last used it.
 */

import { readFileSync } from 'fs'
import { join } from 'path'
import type { UtilityProcess } from 'electron'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type {
  CommandResult, EditorSnapshot, ExtensionContributions, ExtensionsState, ExtensionSummary, ExtensionWindowRequest,
  HostInit, HostMethod, HostToMain, MainToHost, ProviderKind, RegisteredProvider, SnapshotTextEdit,
} from '@nexgile/shared/extensions'
import { activationEventsFor } from '@nexgile/shared/extensions'
import { activeExtensions, collectContributions, configurationDefaults, type ActiveExtension } from '@nexgile/shared/extensions/contributions'
import { cleanUpStrayFolders, listInstalled, loadIndex, type InstalledExtension } from '@nexgile/shared/extensions/storage'
import { readExtensionPolicy, type ExtensionPolicy } from '@nexgile/shared/extensions/policy'
import { effectiveRegistryUrl } from '@nexgile/shared/extensions/install'
import { mainLog } from './logger'

const HOST_REQUEST_TIMEOUT_MS = 30_000
/** Prompts wait for the user; give up after a while so the extension isn't stuck forever. */
const WINDOW_REQUEST_TIMEOUT_MS = 10 * 60_000
const MAX_LOG_LINES = 2000
const MAX_CRASHES = 3

export interface ExtensionLogLine {
  time: string
  extensionId?: string
  channel: string
  level: 'info' | 'warn' | 'error'
  text: string
}

type HostState = ExtensionsState['host']
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never

export interface ExtensionsServiceEvents {
  stateChanged(state: ExtensionsState): void
  contributionsChanged(contributions: ExtensionContributions): void
  windowRequest(clientId: string | null, request: ExtensionWindowRequest): void
  /** A request the host made that main answers itself (clipboard, openExternal, configuration, applyEdit on disk). */
  hostRequest(method: string, params: unknown[]): Promise<unknown>
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class ExtensionsService {
  private readonly dir: string
  private policy: ExtensionPolicy = { sources: [] }
  private installed: InstalledExtension[] = []
  private host: UtilityProcess | null = null
  private hostState: HostState = 'stopped'
  private hostReady: Promise<void> | null = null
  private crashes: number[] = []
  private nextRequestId = 1
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  private readonly windowRequests = new Map<number, { resolve: (value: unknown) => void; timer: ReturnType<typeof setTimeout> }>()
  private nextWindowRequestId = 1
  private readonly activation = new Map<string, { status: 'active' | 'failed'; error?: string }>()
  private readonly firedEvents = new Set<string>()
  private hostCommands = new Set<string>()
  private readonly providers = new Map<number, RegisteredProvider>()
  private readonly log: ExtensionLogLine[] = []
  private revision = 1
  private workspaceFolders: string[] = []
  /** The window that last used extensions; prompts go there. */
  lastClientId: string | null = null
  private events: ExtensionsServiceEvents | null = null

  constructor(dir: string = join(CONFIG_DIR, 'extensions'), private readonly hostScript: () => string = () => join(__dirname, 'extension-host.cjs')) {
    this.dir = dir
  }

  init(events: ExtensionsServiceEvents): void {
    this.events = events
    try {
      cleanUpStrayFolders(this.dir)
    } catch (error) {
      mainLog.warn('[extensions] cleaning up the extensions folder failed:', error)
    }
    this.reload()
  }

  get extensionsDir(): string {
    return this.dir
  }

  getPolicy(): ExtensionPolicy {
    return this.policy
  }

  /** Re-reads the policy and the installed extensions. */
  reload(): void {
    this.policy = readExtensionPolicy()
    this.installed = listInstalled(this.dir, this.policy)
  }

  getInstalled(): InstalledExtension[] {
    return this.installed
  }

  getState(): ExtensionsState {
    const index = loadIndex(this.dir)
    return {
      extensions: this.installed.map(item => this.summary(item)),
      registryUrl: effectiveRegistryUrl(this.policy, this.dir),
      ...(index.registryUrl ? { userRegistryUrl: index.registryUrl } : {}),
      policy: {
        sources: this.policy.sources,
        ...(this.policy.registryUrl ? { registryUrl: this.policy.registryUrl } : {}),
        ...(this.policy.allowed ? { allowed: this.policy.allowed } : {}),
        ...(this.policy.installDisabled !== undefined ? { installDisabled: this.policy.installDisabled } : {}),
      },
      ...(index.colorTheme ? { colorTheme: index.colorTheme } : {}),
      host: this.hostState,
      fileTypes: this.fileTypes(),
    }
  }

  private fileTypes(): ExtensionsState['fileTypes'] {
    const extensions = new Set<string>()
    const filenames = new Set<string>()
    for (const item of activeExtensions(this.installed)) {
      for (const language of item.manifest.contributes.languages) {
        for (const ext of language.extensions ?? []) extensions.add(ext.toLowerCase())
        for (const name of language.filenames ?? []) filenames.add(name.toLowerCase())
      }
    }
    return { extensions: [...extensions], filenames: [...filenames] }
  }

  private summary(item: InstalledExtension): ExtensionSummary {
    const manifest = item.manifest
    const c = manifest?.contributes
    const status = this.activation.get(item.id)
    return {
      id: item.id,
      version: item.version,
      displayName: manifest?.displayName ?? item.id,
      description: manifest?.description ?? '',
      publisher: manifest?.publisher ?? item.id.split('.')[0] ?? '',
      enabled: item.enabled,
      source: item.source,
      ...(item.registryUrl ? { registryUrl: item.registryUrl } : {}),
      installedAt: item.installedAt,
      ...(item.problem ? { problem: item.problem } : {}),
      contributes: {
        commands: c?.commands.length ?? 0,
        languages: c?.languages.length ?? 0,
        grammars: c?.grammars.length ?? 0,
        themes: c?.themes.length ?? 0,
        snippets: c?.snippets.length ?? 0,
        keybindings: c?.keybindings.length ?? 0,
      },
      hasCode: !!manifest?.main,
      ...(manifest?.main && item.enabled && !item.problem ? { status: status?.status ?? 'inactive' } : {}),
      ...(status?.error ? { statusError: status.error } : {}),
    }
  }

  getContributions(): ExtensionContributions {
    const index = loadIndex(this.dir)
    return {
      revision: this.revision,
      ...collectContributions(this.installed),
      providers: [...this.providers.values()],
      ...(index.colorTheme ? { colorTheme: index.colorTheme } : {}),
    }
  }

  getLog(extensionId?: string): ExtensionLogLine[] {
    return extensionId ? this.log.filter(line => line.extensionId === extensionId) : [...this.log]
  }

  private emitState(): void {
    this.events?.stateChanged(this.getState())
  }

  private emitContributions(): void {
    this.revision++
    this.events?.contributionsChanged(this.getContributions())
  }

  /** After an install, removal, enable or disable: re-read, tell windows, restart the host. */
  async changed(): Promise<void> {
    this.reload()
    this.activation.clear()
    const wasRunning = this.host !== null
    await this.stopHost()
    this.emitState()
    this.emitContributions()
    if (wasRunning || this.firedEvents.size > 0) await this.ensureHost()
  }

  /** Configuration changed by the user or an extension. */
  configurationChanged(changed: string[]): void {
    this.post({ type: 'configuration', configuration: loadIndex(this.dir).configuration, changed })
  }

  /** The editor's color theme changed. */
  colorThemeChanged(): void {
    this.emitState()
    this.emitContributions()
  }

  setWorkspaceFolders(folders: string[]): void {
    if (JSON.stringify(folders) === JSON.stringify(this.workspaceFolders)) return
    this.workspaceFolders = folders
    this.post({ type: 'workspaceFolders', folders })
  }

  // ── Host process ─────────────────────────────────────────────────────────

  private runnable(): ActiveExtension[] {
    return activeExtensions(this.installed).filter(item => !!item.manifest.main)
  }

  private setHostState(state: HostState): void {
    if (this.hostState === state) return
    this.hostState = state
    this.emitState()
  }

  /** Starts the host if any enabled extension has code; resolves when it is ready. */
  async ensureHost(): Promise<boolean> {
    if (this.hostReady) {
      await this.hostReady
      return this.host !== null
    }
    if (this.runnable().length === 0) return false
    const now = Date.now()
    this.crashes = this.crashes.filter(time => now - time < 60_000)
    if (this.crashes.length >= MAX_CRASHES) return false
    this.hostReady = this.startHost()
    try {
      await this.hostReady
    } catch (error) {
      this.hostReady = null
      this.addLog({ channel: 'Extension Host', level: 'error', text: `The extension host did not start: ${errorMessage(error)}` })
      this.setHostState('crashed')
      return false
    }
    return this.host !== null
  }

  private async startHost(): Promise<void> {
    const { utilityProcess, app } = await import('electron')
    this.setHostState('starting')
    const index = loadIndex(this.dir)
    const extensions = this.runnable().map(item => ({
      id: item.id,
      displayName: item.manifest.displayName,
      version: item.version,
      path: item.path,
      main: join(item.path, item.manifest.main!),
      activationEvents: activationEventsFor(item.manifest),
      packageJSON: rawPackageJson(item),
    }))
    const init: HostInit = {
      extensions,
      configurationDefaults: configurationDefaults(this.installed),
      configuration: index.configuration,
      dataDir: join(CONFIG_DIR, 'extension-data'),
      appName: app.getName(),
      appVersion: app.getVersion(),
      language: app.getLocale(),
      workspaceFolders: this.workspaceFolders,
      platform: process.platform,
    }
    const child = utilityProcess.fork(this.hostScript(), [], { serviceName: 'Nexgile Extension Host', stdio: 'pipe' })
    this.host = child
    child.stdout?.on('data', (data: Buffer) => this.addLog({ channel: 'Extension Host', level: 'info', text: data.toString().trimEnd() }))
    child.stderr?.on('data', (data: Buffer) => this.addLog({ channel: 'Extension Host', level: 'warn', text: data.toString().trimEnd() }))
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out')), 20_000)
      const onReady = (message: HostToMain) => {
        if (message.type !== 'ready') return
        clearTimeout(timer)
        resolve()
      }
      child.on('message', (message: HostToMain) => {
        onReady(message)
        this.onHostMessage(message)
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        reject(new Error(`exited with code ${code}`))
      })
    })
    child.on('exit', (code) => {
      if (this.host !== child) return
      this.host = null
      this.hostReady = null
      this.hostCommands.clear()
      const hadProviders = this.providers.size > 0
      this.providers.clear()
      for (const [id, entry] of this.pending) {
        clearTimeout(entry.timer)
        entry.reject(new Error('The extension host stopped'))
        this.pending.delete(id)
      }
      this.crashes.push(Date.now())
      this.addLog({ channel: 'Extension Host', level: 'error', text: `The extension host stopped (exit code ${code})` })
      this.setHostState('crashed')
      if (hadProviders) this.emitContributions()
    })
    child.postMessage({ type: 'init', init } satisfies MainToHost)
    await ready
    this.setHostState('running')
    // Events that already happened (a language opened before a restart, ...)
    for (const event of this.firedEvents) this.post({ type: 'activate', event })
  }

  private async stopHost(): Promise<void> {
    const child = this.host
    if (!child) return
    try {
      await Promise.race([this.request('deactivate'), new Promise(resolve => setTimeout(resolve, 3000))])
    } catch {
      // Stopping anyway
    }
    this.host = null
    this.hostReady = null
    this.hostCommands.clear()
    this.providers.clear()
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error('The extension host stopped'))
    }
    this.pending.clear()
    child.kill()
    this.setHostState('stopped')
  }

  async dispose(): Promise<void> {
    await this.stopHost()
  }

  private post(message: MainToHost): void {
    try {
      this.host?.postMessage(message)
    } catch (error) {
      mainLog.warn('[extensions] could not message the extension host:', error)
    }
  }

  request(method: HostMethod, ...params: unknown[]): Promise<unknown> {
    if (!this.host) return Promise.reject(new Error('The extension host is not running'))
    const id = this.nextRequestId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('The extension did not answer in time'))
      }, method === 'executeCommand' ? WINDOW_REQUEST_TIMEOUT_MS : HOST_REQUEST_TIMEOUT_MS)
      this.pending.set(id, { resolve, reject, timer })
      this.post({ type: 'request', id, method, params })
    })
  }

  private addLog(line: Omit<ExtensionLogLine, 'time'>): void {
    if (!line.text) return
    this.log.push({ time: new Date().toISOString(), ...line })
    if (this.log.length > MAX_LOG_LINES) this.log.splice(0, this.log.length - MAX_LOG_LINES)
    const text = `[extensions]${line.extensionId ? ` [${line.extensionId}]` : ''} ${line.channel}: ${line.text}`
    if (line.level === 'error') mainLog.error(text)
    else if (line.level === 'warn') mainLog.warn(text)
    else mainLog.info(text)
  }

  private onHostMessage(message: HostToMain): void {
    switch (message.type) {
      case 'ready':
        return
      case 'commands':
        this.hostCommands = new Set(message.commands)
        return
      case 'providerRegistered':
        this.providers.set(message.handle, {
          handle: message.handle, extensionId: message.extensionId, kind: message.kind, selector: message.selector,
          ...(message.triggerCharacters ? { triggerCharacters: message.triggerCharacters } : {}),
        })
        this.emitContributions()
        return
      case 'providerUnregistered':
        if (this.providers.delete(message.handle)) this.emitContributions()
        return
      case 'activation':
        this.activation.set(message.extensionId, { status: message.status, ...(message.error ? { error: message.error } : {}) })
        this.emitState()
        return
      case 'log':
        this.addLog({ ...(message.extensionId ? { extensionId: message.extensionId } : {}), channel: message.channel, level: message.level, text: message.text })
        return
      case 'response': {
        const entry = this.pending.get(message.id)
        if (!entry) return
        this.pending.delete(message.id)
        clearTimeout(entry.timer)
        if (message.error !== undefined) entry.reject(new Error(message.error))
        else entry.resolve(message.result)
        return
      }
      case 'request':
        void this.answerHost(message.id, message.method, message.params)
    }
  }

  private async answerHost(id: number, method: string, params: unknown[]): Promise<void> {
    try {
      let result: unknown
      switch (method) {
        case 'prompt':
          result = await this.askWindow({ kind: 'prompt', prompt: params[0] as never })
          break
        case 'executeEditorCommand':
          result = await this.askWindow({ kind: 'editorCommand', command: String(params[0]), args: (params[1] as unknown[]) ?? [] })
          break
        case 'applyEdit': {
          const applied = await this.askWindow({ kind: 'applyEdit', uri: String(params[0]), edits: params[1] as SnapshotTextEdit[] })
          result = applied === true ? true : await this.events?.hostRequest('applyEditOnDisk', params)
          break
        }
        case 'statusMessage':
          this.sendWindow({ id: 0, kind: 'status', text: String(params[0]), ...(typeof params[1] === 'number' ? { timeoutMs: params[1] } : {}) })
          result = null
          break
        default:
          result = await this.events?.hostRequest(method, params)
      }
      this.post({ type: 'response', id, result: result ?? null })
    } catch (error) {
      this.post({ type: 'response', id, error: errorMessage(error) })
    }
  }

  private sendWindow(request: ExtensionWindowRequest): void {
    this.events?.windowRequest(this.lastClientId, request)
  }

  /** Asks the window that last used extensions; resolves with its answer (undefined when dismissed). */
  private askWindow(request: WithoutId<Extract<ExtensionWindowRequest, { kind: 'prompt' | 'editorCommand' | 'applyEdit' }>>): Promise<unknown> {
    const id = this.nextWindowRequestId++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.windowRequests.delete(id)
        resolve(undefined)
      }, WINDOW_REQUEST_TIMEOUT_MS)
      this.windowRequests.set(id, { resolve, timer })
      this.sendWindow({ ...request, id } as ExtensionWindowRequest)
    })
  }

  /** A window answered a request (extensions:respond). */
  respond(id: number, answer: unknown): void {
    const entry = this.windowRequests.get(id)
    if (!entry) return
    this.windowRequests.delete(id)
    clearTimeout(entry.timer)
    entry.resolve(answer === null ? undefined : answer)
  }

  // ── Requests from windows ────────────────────────────────────────────────

  async activate(event: string): Promise<void> {
    this.firedEvents.add(event)
    if (this.host) {
      this.post({ type: 'activate', event })
      return
    }
    // Start the host only for an event some extension waits for; starting replays the events so far
    const wanted = this.runnable().some(item => activationEventsFor(item.manifest).some(e => e === event || e === '*'))
    if (wanted) await this.ensureHost()
  }

  async executeCommand(command: string, args: unknown[], editor?: EditorSnapshot): Promise<CommandResult> {
    if (!(await this.ensureHost())) throw new Error('No extension provides this command')
    return await this.request('executeCommand', command, args, editor) as CommandResult
  }

  async provide(kind: ProviderKind, handle: number, ...params: unknown[]): Promise<unknown> {
    if (!this.providers.has(handle) || !this.host) return null
    const method: HostMethod = kind === 'completion' ? 'provideCompletionItems'
      : kind === 'hover' ? 'provideHover'
        : kind === 'formatting' ? 'provideDocumentFormattingEdits'
          : 'provideDefinition'
    return this.request(method, handle, ...params)
  }
}

/** The extension's package.json as written (extension.packageJSON). */
function rawPackageJson(item: InstalledExtension): unknown {
  try {
    return JSON.parse(readFileSync(join(item.path, 'package.json'), 'utf-8').replace(/^﻿/, ''))
  } catch {
    return item.manifest
  }
}

let service: ExtensionsService | null = null

export function getExtensionsService(): ExtensionsService {
  if (!service) service = new ExtensionsService()
  return service
}
