/**
 * Messages between the main process and the extension host (#67), a Node process (Electron
 * utilityProcess) that runs extensions' code against a `vscode` API.
 *
 * Both sides send requests ({ type: 'request', id, method, params }) and answer them with
 * { type: 'response', id, result } or { type: 'response', id, error }.
 */

import type { ProviderKind } from './types.ts'

export interface HostExtension {
  id: string
  displayName: string
  version: string
  /** Absolute path of the extension folder. */
  path: string
  /** Absolute path of the entry point. */
  main: string
  activationEvents: string[]
  /** The manifest, as `extension.packageJSON`. */
  packageJSON: unknown
}

export interface HostInit {
  extensions: HostExtension[]
  /** Defaults from every extension's contributes.configuration. */
  configurationDefaults: Record<string, unknown>
  /** Values the user (or an extension) set. */
  configuration: Record<string, unknown>
  /** Where extensions keep globalState and globalStorageUri. */
  dataDir: string
  appName: string
  appVersion: string
  language: string
  workspaceFolders: string[]
  platform: NodeJS.Platform
}

export type MainToHost =
  | { type: 'init'; init: HostInit }
  | { type: 'activate'; event: string }
  | { type: 'configuration'; configuration: Record<string, unknown>; changed: string[] }
  | { type: 'workspaceFolders'; folders: string[] }
  | { type: 'request'; id: number; method: HostMethod; params: unknown[] }
  | { type: 'response'; id: number; result?: unknown; error?: string }

export type HostToMain =
  | { type: 'ready' }
  | { type: 'commands'; commands: string[] }
  | { type: 'providerRegistered'; handle: number; extensionId: string; kind: ProviderKind; selector: unknown; triggerCharacters?: string[] }
  | { type: 'providerUnregistered'; handle: number }
  | { type: 'activation'; extensionId: string; status: 'active' | 'failed'; error?: string }
  | { type: 'log'; extensionId?: string; channel: string; level: 'info' | 'warn' | 'error'; text: string }
  | { type: 'request'; id: number; method: MainMethod; params: unknown[] }
  | { type: 'response'; id: number; result?: unknown; error?: string }

/** What main asks the host. */
export type HostMethod =
  /** (command, args[], editor?: EditorSnapshot) -> CommandResult */
  | 'executeCommand'
  /** (handle, document, position, context) -> CompletionList-like */
  | 'provideCompletionItems'
  /** (handle, document, position) -> { contents: string[], range? } | null */
  | 'provideHover'
  /** (handle, document, options) -> SnapshotTextEdit[] */
  | 'provideDocumentFormattingEdits'
  /** (handle, document, position) -> Array<{ uri, range }> */
  | 'provideDefinition'
  /** () -> void: deactivate every extension before the host stops. */
  | 'deactivate'

/** What the host asks main. */
export type MainMethod =
  /** (prompt without id) -> answer (item label | label[] | string | undefined) */
  | 'prompt'
  /** (key, value) -> void */
  | 'updateConfiguration'
  /** (url) -> boolean */
  | 'openExternal'
  /** () -> string */
  | 'readClipboard'
  /** (text) -> void */
  | 'writeClipboard'
  /** (uri, edits) -> boolean: edits to a document that isn't the active editor's */
  | 'applyEdit'
  /** (command, args) -> unknown: a command no extension registered (editor commands, ...) */
  | 'executeEditorCommand'
  /** (message) -> void: status bar text (setStatusBarMessage) */
  | 'statusMessage'
