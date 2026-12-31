/**
 * The editor's side of the language servers (#28): tells the main process which files are open
 * in the editor's folder and how they change, and shows what the servers report:
 *
 * - as Monaco markers on open files (squiggles, hovers), owned by `lsp.<server>`
 * - in the problems list (lib/editor-status.ts) for every file a server reports on, open or not,
 *   which the status bar, the Problems view and `#problems` read
 *
 * What the editor asks the servers (definition, uses, rename, format, hover) is in language-features.ts.
 *
 * The servers run per folder: the focused chat's working directory (use-workbench-root.ts).
 * Switching folders closes the files in the old folder's servers and opens them in the new one's.
 * A cloud workspace's own folder is above its repositories: there `lsp:didOpen` answers which
 * repository the file's servers run in, and what those report belongs to the folder too.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import type { LspDiagnostic, LspFileDiagnostics, LspServerStatus } from '@nexgile/shared/protocol'
import { clearProblems, setFileProblems, setProblemsRoot, type Problem } from '@/lib/editor-status'
import { monaco } from './monaco'

/** Marker owner (and problems reporter) prefix for language servers */
export const LSP_OWNER_PREFIX = 'lsp.'

interface TrackedModel {
  path: string
  model: monaco.editor.ITextModel
  /** The folder it is open in on the servers' side, or null when not sent */
  openIn: string | null
  /** The servers that took it and the folder they run in, or null while that is not known */
  takenBy: { serverIds: readonly string[]; folder: string } | null
  subscriptions: monaco.IDisposable[]
}

const tracked = new Map<string, TrackedModel>()
let root: string | null = null
/** Repositories below `root` in which servers run for its files (`LspOpenResult.root`) */
const repositories = new Set<string>()
/** path → server id → diagnostics, for the current folder */
const diagnostics = new Map<string, Map<string, LspDiagnostic[]>>()
/** By folder and server: two repositories of one workspace each have a server of their own */
const statuses = new Map<string, LspServerStatus>()
const statusListeners = new Set<() => void>()
let statusSnapshot: LspServerStatus[] = []
/** Open files that no language server takes */
let unservedSnapshot: ReadonlySet<string> = new Set()
let listening = false

function api() {
  return typeof window !== 'undefined' ? window.electronAPI?.lsp : undefined
}

// ── Diagnostics → markers and problems

const MARKER_SEVERITY: Record<LspDiagnostic['severity'], monaco.MarkerSeverity> = {
  error: monaco.MarkerSeverity.Error,
  warning: monaco.MarkerSeverity.Warning,
  info: monaco.MarkerSeverity.Info,
  hint: monaco.MarkerSeverity.Hint,
}

/** Monaco markers for a server's diagnostics. Exported for tests. */
export function markersFromDiagnostics(list: readonly LspDiagnostic[]): monaco.editor.IMarkerData[] {
  return list.map((d) => {
    const tags: monaco.MarkerTag[] = []
    if (d.unnecessary) tags.push(monaco.MarkerTag.Unnecessary)
    if (d.deprecated) tags.push(monaco.MarkerTag.Deprecated)
    return {
      severity: MARKER_SEVERITY[d.severity],
      message: d.message,
      startLineNumber: d.line,
      startColumn: d.column,
      endLineNumber: d.endLine,
      endColumn: d.endLine === d.line && d.endColumn <= d.column ? d.column + 1 : d.endColumn,
      ...(d.source ? { source: d.source } : {}),
      ...(d.code ? { code: d.code } : {}),
      ...(tags.length ? { tags } : {}),
    }
  })
}

/** Problems for the list; hints are not problems. Exported for tests. */
export function problemsFromDiagnostics(path: string, list: readonly LspDiagnostic[]): Problem[] {
  const problems: Problem[] = []
  for (const d of list) {
    if (d.severity === 'hint') continue
    problems.push({
      path,
      line: d.line,
      column: d.column,
      severity: d.severity,
      message: d.message,
      ...(d.source ? { source: d.source } : {}),
      ...(d.code ? { code: d.code } : {}),
    })
  }
  return problems
}

function applyMarkers(path: string, serverId: string): void {
  const model = tracked.get(path)?.model
  if (!model || model.isDisposed()) return
  monaco.editor.setModelMarkers(model, LSP_OWNER_PREFIX + serverId, markersFromDiagnostics(diagnostics.get(path)?.get(serverId) ?? []))
}

/** Whether a report is about the current folder. */
function isOurs(folder: string): boolean {
  return root !== null && (folder === root || repositories.has(folder))
}

function applyDiagnostics(report: LspFileDiagnostics): void {
  if (!isOurs(report.root)) return
  let byServer = diagnostics.get(report.path)
  if (report.diagnostics.length === 0) {
    byServer?.delete(report.serverId)
    if (byServer?.size === 0) diagnostics.delete(report.path)
  } else {
    if (!byServer) diagnostics.set(report.path, byServer = new Map())
    byServer.set(report.serverId, report.diagnostics)
  }
  setFileProblems(report.path, problemsFromDiagnostics(report.path, report.diagnostics), LSP_OWNER_PREFIX + report.serverId)
  applyMarkers(report.path, report.serverId)
}

/** Forget the folder's diagnostics: its markers, problems and server states. */
function clearFolder(): void {
  for (const [path, byServer] of diagnostics) {
    const model = tracked.get(path)?.model
    if (model && !model.isDisposed()) for (const serverId of byServer.keys()) monaco.editor.setModelMarkers(model, LSP_OWNER_PREFIX + serverId, [])
  }
  diagnostics.clear()
  clearProblems(LSP_OWNER_PREFIX)
  repositories.clear()
  statuses.clear()
  publishStatuses()
}

// ── Server states (the Problems view says when a server is missing or failed)

function publishStatuses(): void {
  statusSnapshot = [...statuses.values()].sort((a, b) => a.name.localeCompare(b.name, shownLocale()))
  updateUnserved()
  updateBuiltInDiagnostics()
  for (const listener of statusListeners) listener()
}

function serversOf(entry: TrackedModel): LspServerStatus[] {
  return (entry.takenBy?.serverIds ?? []).flatMap(id => statuses.get(`${entry.takenBy!.folder}\n${id}`) ?? [])
}

/** Whether no server checks an open file: none took it, or those that did were taken out of the settings. */
function isUnserved(entry: TrackedModel): boolean {
  if (!entry.openIn || !entry.takenBy) return false
  const servers = serversOf(entry)
  return entry.takenBy.serverIds.length === servers.filter(status => status.state === 'stopped').length
}

function updateUnserved(): boolean {
  const next = new Set([...tracked.values()].filter(isUnserved).map(entry => entry.path))
  if (next.size === unservedSnapshot.size && [...next].every(path => unservedSnapshot.has(path))) return false
  unservedSnapshot = next
  return true
}

function publishUnserved(): void {
  if (updateUnserved()) for (const listener of statusListeners) listener()
}

function applyStatus(status: LspServerStatus): void {
  if (!isOurs(status.root)) return
  statuses.set(`${status.root}\n${status.serverId}`, status)
  publishStatuses()
  // One that was added to the settings meanwhile may take files that had none: opening them again tells
  if (status.state === 'starting') for (const entry of tracked.values()) if (isUnserved(entry)) sendOpen(entry)
}

export function languageServerStatuses(): LspServerStatus[] {
  return statusSnapshot
}

export function subscribeLanguageServerStatuses(listener: () => void): () => void {
  statusListeners.add(listener)
  return () => { statusListeners.delete(listener) }
}

export function useLanguageServerStatuses(): LspServerStatus[] {
  return React.useSyncExternalStore(subscribeLanguageServerStatuses, languageServerStatuses, languageServerStatuses)
}

export function unservedFiles(): ReadonlySet<string> {
  return unservedSnapshot
}

/** The open files whose language no server checks, by path. */
export function useUnservedFiles(): ReadonlySet<string> {
  return React.useSyncExternalStore(subscribeLanguageServerStatuses, unservedFiles, unservedFiles)
}

/**
 * The TypeScript server reports syntax errors too: while it runs, Monaco's own TS/JS syntax
 * check is off so a problem isn't listed twice.
 */
let builtInTsDiagnostics = true
function updateBuiltInDiagnostics(): void {
  const tsRunning = statusSnapshot.some(s => s.state === 'running' && s.languages.includes('typescript'))
  if (tsRunning === !builtInTsDiagnostics) return
  builtInTsDiagnostics = !tsRunning
  for (const defaults of [monaco.languages.typescript.typescriptDefaults, monaco.languages.typescript.javascriptDefaults]) {
    defaults.setDiagnosticsOptions({ ...defaults.getDiagnosticsOptions(), noSyntaxValidation: tsRunning })
  }
  // The change ends Monaco's TypeScript worker, and what the old one was asked is never answered: a file whose
  // symbols were on their way kept no function in view at the top. A new provider makes the editors ask again.
  monaco.languages.registerDocumentSymbolProvider('nexgile-ask-again', { provideDocumentSymbols: () => [] }).dispose()
}

// ── Documents

/** Where an open file is known to its servers; null when it is not. */
export function languageDocumentOf(model: monaco.editor.ITextModel): { root: string; path: string } | null {
  for (const entry of tracked.values()) if (entry.model === model) return entry.openIn ? { root: entry.openIn, path: entry.path } : null
  return null
}

/** Files that the editor wrote: servers check some things only then (Rust), and learn of closed files only so (Go). */
export function reportSavedFiles(paths: string[]): void {
  if (!root || paths.length === 0) return
  // The files of one repository are one report: their servers run there
  const byFolder = new Map<string, string[]>()
  for (const path of paths) {
    const folder = [...repositories].find(repository => path.startsWith(`${repository}/`)) ?? root
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), path])
  }
  for (const [folder, own] of byFolder) void api()?.didSave(folder, own).catch(() => {})
}

function sendOpen(entry: TrackedModel, restart = false): void {
  const lsp = api()
  if (!lsp || !root || entry.model.isDisposed()) return
  const folder = root
  entry.openIn = folder
  lsp.didOpen({ root, path: entry.path, languageId: entry.model.getLanguageId(), version: entry.model.getVersionId(), text: entry.model.getValue(), ...(restart ? { restart } : {}) })
    .then((opened) => {
      if (entry.openIn === folder && tracked.get(entry.path) === entry) {
        entry.takenBy = opened ? { serverIds: opened.serverIds, folder: opened.root ?? folder } : null
        publishUnserved()
      }
      if (opened?.root && root === folder) void joinRepository(opened.root)
    })
    .catch((error: unknown) => {
      // Not open there, so its edits have nowhere to go
      if (entry.openIn === folder) entry.openIn = null
      console.warn('[lsp] didOpen failed:', error)
    })
}

/** Opening a file starts its servers that failed or were not installed, as long as one of its files stays open too. */
export function startLanguageServersAgain(): void {
  for (const entry of tracked.values()) if (entry.openIn) sendOpen(entry)
}

/** Ends the folder's running servers and starts them again: what they read at their start only is read anew. */
export function restartLanguageServers(): void {
  const ended = new Set<LspServerStatus>()
  for (const entry of tracked.values()) {
    if (!entry.openIn) continue
    // One file ends its servers for all of them
    const servers = serversOf(entry).filter(status => status.state === 'running')
    if (servers.every(status => ended.has(status))) continue
    for (const status of servers) ended.add(status)
    sendOpen(entry, true)
  }
}

/** Takes in what the servers of a repository below the folder report, and what they reported before this was known. */
async function joinRepository(repository: string): Promise<void> {
  if (repositories.has(repository)) return
  repositories.add(repository)
  await showKnown(repository)
}

function sendClose(entry: TrackedModel): void {
  const lsp = api()
  const folder = entry.openIn
  entry.openIn = null
  entry.takenBy = null
  if (!lsp || !folder) return
  void lsp.didClose(folder, entry.path).catch(() => {})
}

function startListening(): void {
  if (listening) return
  const lsp = api()
  if (!lsp) return
  listening = true
  lsp.onDiagnostics(applyDiagnostics)
  lsp.onStatus(applyStatus)
}

/** A file model was created (file-models.ts): open it in the folder's servers. */
export function trackModel(path: string, model: monaco.editor.ITextModel): void {
  untrackModel(path)
  startListening()
  const entry: TrackedModel = { path, model, openIn: null, takenBy: null, subscriptions: [] }
  entry.subscriptions.push(model.onDidChangeContent((event) => {
    const lsp = api()
    if (!lsp || !entry.openIn) return
    // Monaco lists an edit's changes last to first, so each applies to the text the previous left
    const changes = event.changes.map(change => ({
      range: {
        startLine: change.range.startLineNumber,
        startColumn: change.range.startColumn,
        endLine: change.range.endLineNumber,
        endColumn: change.range.endColumn,
      },
      text: change.text,
    }))
    void lsp.didChange(entry.openIn, path, event.versionId, changes).catch(() => {})
  }))
  // A language from an extension (#67) can change which server takes the file
  entry.subscriptions.push(model.onDidChangeLanguage(() => {
    sendClose(entry)
    sendOpen(entry)
  }))
  tracked.set(path, entry)
  sendOpen(entry)
  // Diagnostics the server already reported (workspace-wide) show at once
  for (const serverId of diagnostics.get(path)?.keys() ?? []) applyMarkers(path, serverId)
}

/** The file's model is going away (file-models.ts release). */
export function untrackModel(path: string): void {
  const entry = tracked.get(path)
  if (!entry) return
  tracked.delete(path)
  for (const subscription of entry.subscriptions) subscription.dispose()
  sendClose(entry)
  publishUnserved()
}

/** The editor's folder (null before a chat is focused): servers run there. */
export async function setLanguageClientRoot(next: string | null): Promise<void> {
  if (next === root) return
  for (const entry of tracked.values()) sendClose(entry)
  clearFolder()
  root = next
  setProblemsRoot(next)
  await openInFolder()
}

/** Opens the editor's files in the folder's servers, and shows what these know already. */
async function openInFolder(): Promise<void> {
  const next = root
  if (!next) return
  startListening()
  for (const entry of tracked.values()) sendOpen(entry)
  await showKnown(next)
}

/** What a folder's servers already know (another window, or before a reload). */
async function showKnown(folder: string): Promise<void> {
  const lsp = api()
  if (!lsp) return
  try {
    const state = await lsp.getState(folder)
    // The folder may have been switched meanwhile: `isOurs` leaves out what is not the new one's
    for (const status of state.servers) applyStatus(status)
    for (const report of state.diagnostics) applyDiagnostics(report)
  } catch (error) {
    console.warn('[lsp] getState failed:', error)
  }
}

/** `reconnects` (useReconnectCount): the servers closed this window's files when its connection was lost. */
export function useLanguageClientRoot(next: string | null, reconnects = 0): void {
  React.useEffect(() => {
    void setLanguageClientRoot(next)
  }, [next])
  React.useEffect(() => {
    if (reconnects > 0) void openInFolder()
  }, [reconnects])
}
