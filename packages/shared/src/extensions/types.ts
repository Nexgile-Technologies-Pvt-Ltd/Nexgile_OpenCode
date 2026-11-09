/**
 * What the renderer sees of extensions (#67): the Settings > Extensions page state and the
 * contributions the code editor applies (languages, grammars, themes, snippets, commands,
 * keybindings and the language features extensions provide from the extension host).
 */

import type { ExtensionSource } from './storage.ts'
import type { RegistryExtension } from './registry.ts'

export interface ExtensionSummary {
  id: string
  version: string
  displayName: string
  description: string
  publisher: string
  enabled: boolean
  source: ExtensionSource
  registryUrl?: string
  installedAt: string
  /** Why it can't run (unreadable manifest, blocked by policy, ...). */
  problem?: string
  /** What it adds, for the list ("2 commands, 1 theme"). */
  contributes: { commands: number; languages: number; grammars: number; themes: number; snippets: number; keybindings: number }
  /** Has code that runs in the extension host. */
  hasCode: boolean
  /** Activation state in the extension host. */
  status?: 'inactive' | 'active' | 'failed'
  statusError?: string
}

export interface ExtensionsPolicyInfo {
  registryUrl?: string
  allowed?: string[]
  installDisabled?: boolean
  sources: string[]
}

export interface ExtensionsState {
  extensions: ExtensionSummary[]
  /** Registry in use: the policy's, else the user's, else Open VSX. */
  registryUrl: string
  /** The user's own registry choice (ignored while the policy sets one). */
  userRegistryUrl?: string
  policy: ExtensionsPolicyInfo
  /** Label of the extension theme the code editor uses, if any. */
  colorTheme?: string
  /** The extension host's state. */
  host: 'stopped' | 'starting' | 'running' | 'crashed'
  /** File extensions (".x", lower case) and file names of contributed languages, opened in the code editor. */
  fileTypes: { extensions: string[]; filenames: string[] }
}

export interface RegistrySearchResponse {
  extensions: Array<RegistryExtension & { installedVersion?: string; allowed: boolean }>
  totalSize: number
  registryUrl: string
}

// ── Contributions applied by the code editor ────────────────────────────────

export interface ContributedLanguage {
  extensionId: string
  id: string
  extensions: string[]
  filenames: string[]
  aliases: string[]
  mimetypes: string[]
  firstLine?: string
  /** language-configuration.json, already parsed (JSONC). */
  configuration?: Record<string, unknown>
}

export interface ContributedGrammar {
  extensionId: string
  language?: string
  scopeName: string
  /** Path relative to the extension folder; read with extensions:readFile. */
  path: string
  embeddedLanguages?: Record<string, string>
  injectTo?: string[]
}

export interface ContributedTheme {
  extensionId: string
  label: string
  id?: string
  uiTheme: 'vs' | 'vs-dark' | 'hc-black' | 'hc-light'
}

export interface ContributedSnippet {
  extensionId: string
  /** Language id; undefined: every language. */
  language?: string
  name: string
  prefixes: string[]
  body: string
  description?: string
}

export interface ContributedCommand {
  extensionId: string
  command: string
  title: string
  category?: string
}

export interface ContributedKeybinding {
  extensionId: string
  command: string
  /** The key for this platform. */
  key: string
  when?: string
  args?: unknown
}

export type ProviderKind = 'completion' | 'hover' | 'formatting' | 'definition'

export interface RegisteredProvider {
  handle: number
  extensionId: string
  kind: ProviderKind
  /** VS Code DocumentSelector, as the extension passed it (strings and { language, scheme, pattern }). */
  selector: unknown
  triggerCharacters?: string[]
}

export interface ExtensionContributions {
  /** Changes whenever any of the below does. */
  revision: number
  languages: ContributedLanguage[]
  grammars: ContributedGrammar[]
  themes: ContributedTheme[]
  snippets: ContributedSnippet[]
  commands: ContributedCommand[]
  keybindings: ContributedKeybinding[]
  /** Language features registered by running extensions. */
  providers: RegisteredProvider[]
  colorTheme?: string
}

/** A document as the extension host sees it (sent with each request). */
export interface DocumentSnapshot {
  uri: string
  languageId: string
  version: number
  text: string
}

export interface EditorSnapshot {
  document: DocumentSnapshot
  /** 0-based, as in the vscode API. */
  selections: Array<{ anchor: { line: number; character: number }; active: { line: number; character: number } }>
  options?: { tabSize?: number; insertSpaces?: boolean }
}

export interface SnapshotTextEdit {
  range: { start: { line: number; character: number }; end: { line: number; character: number } }
  newText: string
}

export interface CommandResult {
  result?: unknown
  /** Edits the command made to documents, by uri, for the editor to apply. */
  edits: Array<{ uri: string; edits: SnapshotTextEdit[] }>
  /** Selections the command set on the active editor. */
  selections?: EditorSnapshot['selections']
}

/** A message or prompt an extension shows (window.showInformationMessage, showQuickPick, ...). */
export type ExtensionPrompt =
  | { kind: 'message'; extensionId?: string; severity: 'info' | 'warning' | 'error'; message: string; items: string[]; modal?: boolean }
  | { kind: 'quickPick'; extensionId?: string; items: Array<{ label: string; description?: string; detail?: string }>; placeHolder?: string; canPickMany?: boolean; title?: string }
  | { kind: 'inputBox'; extensionId?: string; value?: string; prompt?: string; placeHolder?: string; password?: boolean; title?: string }

/**
 * What the extension host needs from a window (pushed on extensions:request, answered with
 * extensions:respond). `status` needs no answer.
 */
export type ExtensionWindowRequest =
  | { id: number; kind: 'prompt'; prompt: ExtensionPrompt }
  | { id: number; kind: 'editorCommand'; command: string; args: unknown[] }
  | { id: number; kind: 'applyEdit'; uri: string; edits: SnapshotTextEdit[] }
  | { id: number; kind: 'status'; text: string; timeoutMs?: number }
