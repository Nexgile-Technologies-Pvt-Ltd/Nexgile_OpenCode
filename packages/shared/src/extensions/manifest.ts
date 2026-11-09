/**
 * VS Code extension manifests (#67): the `package.json` inside an extension, read into the parts
 * the app uses. Pure (no fs), so the renderer and the main process can both use it.
 *
 * Supported contribution points:
 * - `commands`      run in the extension host, listed in the editor's command palette (F1)
 * - `keybindings`   applied in the code editor
 * - `languages`     language ids, file extensions / names and language-configuration.json
 * - `grammars`      TextMate grammars, for syntax highlighting
 * - `themes`        color themes for the code editor
 * - `snippets`      snippet files, offered as completions
 * - `configuration` setting defaults, read with `workspace.getConfiguration()`
 */

export interface ExtensionCommand {
  command: string
  title: string
  category?: string
}

export interface ExtensionKeybinding {
  command: string
  key: string
  mac?: string
  linux?: string
  win?: string
  when?: string
  args?: unknown
}

export interface ExtensionLanguage {
  id: string
  extensions?: string[]
  filenames?: string[]
  aliases?: string[]
  mimetypes?: string[]
  firstLine?: string
  /** Path of language-configuration.json, relative to the extension folder. */
  configuration?: string
}

export interface ExtensionGrammar {
  language?: string
  scopeName: string
  path: string
  embeddedLanguages?: Record<string, string>
  injectTo?: string[]
}

export interface ExtensionTheme {
  /** The name users pick (workbench.colorTheme). */
  label: string
  id?: string
  uiTheme: 'vs' | 'vs-dark' | 'hc-black' | 'hc-light'
  path: string
}

export interface ExtensionSnippets {
  language?: string
  path: string
}

export interface ExtensionConfigurationProperty {
  type?: string | string[]
  default?: unknown
  description?: string
  markdownDescription?: string
  enum?: unknown[]
}

export interface ExtensionContributes {
  commands: ExtensionCommand[]
  keybindings: ExtensionKeybinding[]
  languages: ExtensionLanguage[]
  grammars: ExtensionGrammar[]
  themes: ExtensionTheme[]
  snippets: ExtensionSnippets[]
  /** Setting name -> declaration, from every `configuration` block. */
  configuration: Record<string, ExtensionConfigurationProperty>
}

export interface ExtensionManifest {
  /** "publisher.name", lower case: VS Code's extension id. */
  id: string
  publisher: string
  name: string
  version: string
  displayName: string
  description: string
  /** engines.vscode, e.g. "^1.80.0" */
  engine: string
  /** Node entry point (relative path), run in the extension host. */
  main?: string
  /** Web entry point; not run (the host is Node), kept for information. */
  browser?: string
  activationEvents: string[]
  categories: string[]
  icon?: string
  license?: string
  repository?: string
  contributes: ExtensionContributes
}

export type ManifestResult = { ok: true; manifest: ExtensionManifest } | { ok: false; error: string }

const asString = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined)
const asStringArray = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
const asObjects = (value: unknown): Record<string, unknown>[] =>
  (Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [])
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))

/** An extension-relative path that stays inside the extension folder, without a leading "./". */
export function safeRelativePath(path: unknown): string | undefined {
  const value = asString(path)
  if (!value) return undefined
  const normalized = value.replace(/\\/g, '/').replace(/^\.\//, '')
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized) || normalized.split('/').includes('..')) return undefined
  return normalized
}

function readContributes(raw: unknown): ExtensionContributes {
  const contributes = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const commands: ExtensionCommand[] = []
  for (const item of asObjects(contributes.commands)) {
    const command = asString(item.command)
    if (!command) continue
    const title = typeof item.title === 'string' ? item.title : typeof (item.title as { value?: unknown })?.value === 'string' ? (item.title as { value: string }).value : command
    commands.push({ command, title, ...(asString(item.category) ? { category: asString(item.category) } : {}) })
  }

  const keybindings: ExtensionKeybinding[] = []
  for (const item of asObjects(contributes.keybindings)) {
    const command = asString(item.command)
    const key = asString(item.key)
    if (!command || !key) continue
    keybindings.push({
      command, key,
      ...(asString(item.mac) ? { mac: asString(item.mac) } : {}),
      ...(asString(item.linux) ? { linux: asString(item.linux) } : {}),
      ...(asString(item.win) ? { win: asString(item.win) } : {}),
      ...(asString(item.when) ? { when: asString(item.when) } : {}),
      ...(item.args !== undefined ? { args: item.args } : {}),
    })
  }

  const languages: ExtensionLanguage[] = []
  for (const item of asObjects(contributes.languages)) {
    const id = asString(item.id)
    if (!id) continue
    languages.push({
      id,
      extensions: asStringArray(item.extensions),
      filenames: asStringArray(item.filenames),
      aliases: asStringArray(item.aliases),
      mimetypes: asStringArray(item.mimetypes),
      ...(asString(item.firstLine) ? { firstLine: asString(item.firstLine) } : {}),
      ...(safeRelativePath(item.configuration) ? { configuration: safeRelativePath(item.configuration) } : {}),
    })
  }

  const grammars: ExtensionGrammar[] = []
  for (const item of asObjects(contributes.grammars)) {
    const scopeName = asString(item.scopeName)
    const path = safeRelativePath(item.path)
    if (!scopeName || !path) continue
    grammars.push({
      scopeName, path,
      ...(asString(item.language) ? { language: asString(item.language) } : {}),
      ...(item.embeddedLanguages && typeof item.embeddedLanguages === 'object' ? { embeddedLanguages: item.embeddedLanguages as Record<string, string> } : {}),
      ...(asStringArray(item.injectTo).length ? { injectTo: asStringArray(item.injectTo) } : {}),
    })
  }

  const themes: ExtensionTheme[] = []
  for (const item of asObjects(contributes.themes)) {
    const path = safeRelativePath(item.path)
    const label = asString(item.label) ?? asString(item.id)
    if (!path || !label) continue
    const uiTheme = ['vs', 'vs-dark', 'hc-black', 'hc-light'].includes(String(item.uiTheme)) ? item.uiTheme as ExtensionTheme['uiTheme'] : 'vs-dark'
    themes.push({ label, uiTheme, path, ...(asString(item.id) ? { id: asString(item.id) } : {}) })
  }

  const snippets: ExtensionSnippets[] = []
  for (const item of asObjects(contributes.snippets)) {
    const path = safeRelativePath(item.path)
    if (!path) continue
    snippets.push({ path, ...(asString(item.language) ? { language: asString(item.language) } : {}) })
  }

  const configuration: Record<string, ExtensionConfigurationProperty> = {}
  for (const block of asObjects(contributes.configuration)) {
    const properties = block.properties
    if (!properties || typeof properties !== 'object') continue
    for (const [key, value] of Object.entries(properties as Record<string, unknown>)) {
      if (value && typeof value === 'object') configuration[key] = value as ExtensionConfigurationProperty
    }
  }

  return { commands, keybindings, languages, grammars, themes, snippets, configuration }
}

/** Reads an extension's package.json. `nls` resolves "%key%" placeholders (package.nls.json). */
export function parseExtensionManifest(raw: unknown, nls: Record<string, string> = {}): ManifestResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'package.json is not an object' }
  const localized = localize(raw, nls) as Record<string, unknown>
  const publisher = asString(localized.publisher)
  const name = asString(localized.name)
  const version = asString(localized.version)
  if (!publisher) return { ok: false, error: 'package.json has no "publisher"' }
  if (!name) return { ok: false, error: 'package.json has no "name"' }
  if (!version) return { ok: false, error: 'package.json has no "version"' }
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(publisher) || !/^[a-z0-9][a-z0-9._-]*$/i.test(name)) {
    return { ok: false, error: `"${publisher}.${name}" is not a valid extension id` }
  }
  const engines = (localized.engines ?? {}) as Record<string, unknown>
  const repository = typeof localized.repository === 'string' ? localized.repository : asString((localized.repository as { url?: unknown })?.url)
  const manifest: ExtensionManifest = {
    id: `${publisher}.${name}`.toLowerCase(),
    publisher,
    name,
    version,
    displayName: asString(localized.displayName) ?? name,
    description: asString(localized.description) ?? '',
    engine: asString(engines.vscode) ?? '*',
    activationEvents: asStringArray(localized.activationEvents),
    categories: asStringArray(localized.categories),
    contributes: readContributes(localized.contributes),
    ...(safeRelativePath(localized.main) ? { main: safeRelativePath(localized.main) } : {}),
    ...(safeRelativePath(localized.browser) ? { browser: safeRelativePath(localized.browser) } : {}),
    ...(safeRelativePath(localized.icon) ? { icon: safeRelativePath(localized.icon) } : {}),
    ...(asString(localized.license) ? { license: asString(localized.license) } : {}),
    ...(repository ? { repository } : {}),
  }
  return { ok: true, manifest }
}

/** Replaces "%key%" strings with their package.nls.json text, deeply. */
function localize(value: unknown, nls: Record<string, string>): unknown {
  if (typeof value === 'string') {
    const match = /^%([^%]+)%$/.exec(value)
    if (!match) return value
    const entry = nls[match[1]!] as unknown
    if (typeof entry === 'string') return entry
    if (entry && typeof entry === 'object' && typeof (entry as { message?: unknown }).message === 'string') return (entry as { message: string }).message
    return value
  }
  if (Array.isArray(value)) return value.map(item => localize(item, nls))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, inner] of Object.entries(value)) out[key] = localize(inner, nls)
    return out
  }
  return value
}

/**
 * Events that activate an extension: its declared activationEvents, plus the ones VS Code derives
 * from contributions (a contributed command activates on that command, a language on that language).
 */
export function activationEventsFor(manifest: ExtensionManifest): string[] {
  const events = new Set(manifest.activationEvents)
  for (const command of manifest.contributes.commands) events.add(`onCommand:${command.command}`)
  for (const language of manifest.contributes.languages) events.add(`onLanguage:${language.id}`)
  return [...events]
}

/** Whether `events` (from activationEventsFor) include `event`, honouring "*". */
export function activatesOn(events: string[], event: string): boolean {
  return events.includes('*') || events.includes(event)
}

/** The keybinding's key on a platform (mac / linux / win override the generic key). */
export function keybindingKeyFor(binding: ExtensionKeybinding, platform: NodeJS.Platform): string {
  if (platform === 'darwin' && binding.mac) return binding.mac
  if (platform === 'win32' && binding.win) return binding.win
  if (platform === 'linux' && binding.linux) return binding.linux
  return binding.key
}

/** Minimal semver check of the extension's engines.vscode against the API version the host offers. */
export function engineSatisfied(engine: string, apiVersion: string): boolean {
  const range = engine.trim()
  if (!range || range === '*') return true
  const match = /^[\^~>=]*\s*(\d+)\.(\d+|x|\*)(?:\.(\d+|x|\*))?/.exec(range)
  if (!match) return true
  const [major, minor] = apiVersion.split('.').map(Number) as [number, number]
  const wantMajor = Number(match[1])
  const wantMinor = match[2] === 'x' || match[2] === '*' ? 0 : Number(match[2])
  if (wantMajor !== major) return wantMajor < major
  return wantMinor <= minor
}
