/**
 * One Monaco text model per open file, shared by every editor group that shows it (so a
 * split view of the same file stays in sync, as in VS Code), plus its load/save state.
 */

import { useSyncExternalStore } from 'react'
import type { WorkbenchTextFile } from '@nexgile/shared/protocol'
import { monaco, languageForPath } from './monaco'
import { setFileProblems } from '@/lib/editor-status'
import { isConnectionLoss } from '@/lib/file-error'
import { setUnsavedPathsProvider } from '@/lib/workbench-bridge'
import { reportSavedFiles, trackModel, untrackModel } from './language-client'
import { releasePreview } from './preview-models'

export type FileEntryStatus = 'loading' | 'ready' | 'error' | 'binary' | 'tooLarge'

export interface FileEntry {
  path: string
  status: FileEntryStatus
  error?: string
  model: monaco.editor.ITextModel | null
  languageId: string
  mtimeMs: number
  eol: 'LF' | 'CRLF'
  /** Alternative version id at the last load/save; differs from the model's when dirty */
  savedVersionId: number
  /** The file changed on disk while it had unsaved edits */
  changedOnDisk: boolean
  /** The file's character set as people write it, when it is not plain UTF-8 */
  charset?: string
  /** The file holds broken characters, so a save would change more than what was edited */
  readOnly?: boolean
}

export type SaveOutcome =
  | { status: 'saved' }
  | { status: 'conflict' }
  /** Nothing was written: the file's character set does not have these characters */
  | { status: 'characters'; charset: string; characters: string[] }
  | { status: 'error'; message: string }

type Loader = (path: string) => Promise<WorkbenchTextFile>
type Writer = typeof window.electronAPI.workbenchWriteTextFile

/** Exported for its test; the app has one, `fileModels`. */
export class FileModelStore {
  private entries = new Map<string, FileEntry>()
  private loads = new Map<string, Promise<FileEntry>>()
  private listeners = new Set<() => void>()
  private version = 0
  private readings = 0
  /** The newest reading of each file that has answered. */
  private answered = new WeakMap<FileEntry, number>()

  constructor(private readonly read: Loader, private readonly write: Writer) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getVersion = (): number => this.version

  private emit(): void {
    this.version += 1
    for (const listener of this.listeners) listener()
  }

  /** The open file whose model has this URI (`uri.toString()`) */
  pathForUri(uri: string): string | undefined {
    for (const entry of this.entries.values()) {
      if (entry.model && entry.model.uri.toString() === uri) return entry.path
    }
    return undefined
  }

  /** The files whose text is here, the oldest first. */
  readyPaths(): string[] {
    return [...this.entries.values()].filter(entry => entry.status === 'ready').map(entry => entry.path)
  }

  get(path: string): FileEntry | undefined {
    return this.entries.get(path)
  }

  isDirty(path: string): boolean {
    const entry = this.entries.get(path)
    return !!entry?.model && entry.model.getAlternativeVersionId() !== entry.savedVersionId
  }

  dirtyPaths(): string[] {
    return [...this.entries.keys()].filter(path => this.isDirty(path))
  }

  /** Load the file (once) and return its entry. */
  open(path: string): Promise<FileEntry> {
    const existing = this.entries.get(path)
    if (existing && existing.status !== 'error') return Promise.resolve(existing)
    const inFlight = this.loads.get(path)
    if (inFlight) return inFlight
    const entry: FileEntry = existing ?? {
      path, status: 'loading', model: null, languageId: languageForPath(path), mtimeMs: 0, eol: 'LF', savedVersionId: 0, changedOnDisk: false,
    }
    entry.status = 'loading'
    entry.error = undefined
    this.entries.set(path, entry)
    this.emit()
    const load = this.read(path).then(
      (file) => {
        if (this.entries.get(path) === entry) this.applyFile(entry, file)
        return entry
      },
      (error: unknown) => {
        entry.status = 'error'
        entry.error = error instanceof Error ? error.message : String(error)
        this.emit()
        return entry
      },
    ).finally(() => { if (this.loads.get(path) === load) this.loads.delete(path) })
    this.loads.set(path, load)
    return load
  }

  private applyFile(entry: FileEntry, file: WorkbenchTextFile): void {
    entry.mtimeMs = file.mtimeMs
    entry.eol = file.eol
    entry.charset = file.charset
    entry.readOnly = file.readOnly === true
    entry.changedOnDisk = false
    if (file.binary || file.tooLarge) {
      entry.status = file.binary ? 'binary' : 'tooLarge'
      this.emit()
      return
    }
    const content = file.content.replace(/\r\n/g, '\n')
    if (!entry.model || entry.model.isDisposed()) {
      // Languages from extensions may have been registered since the tab opened
      if (entry.languageId === 'plaintext') entry.languageId = languageForPath(entry.path)
      // The list of uses may show the file already: there can be one text of it only
      releasePreview(entry.path)
      entry.model = monaco.editor.createModel(content, entry.languageId, monaco.Uri.file(entry.path))
      entry.model.setEOL(monaco.editor.EndOfLineSequence.LF)
      entry.model.onDidChangeContent(() => this.emit())
      // Open it in the folder's language servers (diagnostics, #28)
      trackModel(entry.path, entry.model)
    } else if (entry.model.getValue() !== content) {
      // Replace through an edit so undo can step back over a reload from disk.
      entry.model.pushEditOperations([], [{ range: entry.model.getFullModelRange(), text: content }], () => null)
    }
    entry.savedVersionId = entry.model.getAlternativeVersionId()
    entry.status = 'ready'
    this.emit()
  }

  /** Gives open plain-text files the language an extension now registers for them (#67). */
  refreshLanguages(): void {
    let changed = false
    for (const entry of this.entries.values()) {
      if (entry.languageId !== 'plaintext') continue
      const languageId = languageForPath(entry.path)
      if (languageId === 'plaintext') continue
      entry.languageId = languageId
      if (entry.model && !entry.model.isDisposed()) monaco.editor.setModelLanguage(entry.model, languageId)
      changed = true
    }
    if (changed) this.emit()
  }

  /** Reads a file again: 'late' when a reading that began after this one has answered before it, which knows more. */
  private async readAgain(entry: FileEntry): Promise<{ file: WorkbenchTextFile } | { error: unknown } | 'late'> {
    const reading = ++this.readings
    const answer = await this.read(entry.path).then((file) => ({ file }), (error: unknown) => ({ error }))
    if ((this.answered.get(entry) ?? 0) > reading) return 'late'
    if ('file' in answer || !isConnectionLoss(answer.error)) this.answered.set(entry, reading)
    return answer
  }

  /** Re-read from disk, discarding unsaved edits. Without a connection the text stays: `readChangedFiles` reads it after. */
  async reload(path: string): Promise<void> {
    const entry = this.entries.get(path)
    if (!entry) return
    const answer = await this.readAgain(entry)
    if (this.entries.get(path) !== entry) return
    if (answer === 'late') return this.reload(path)
    if ('file' in answer) return this.applyFile(entry, answer.file)
    if (entry.status === 'ready' && isConnectionLoss(answer.error)) return
    entry.status = 'error'
    entry.error = answer.error instanceof Error ? answer.error.message : String(answer.error)
    this.emit()
  }

  /** The watcher said that these files changed on disk: read clean ones again, flag dirty ones so the user decides. */
  async handleDiskChanges(paths: string[]): Promise<void> {
    for (const path of paths) {
      const entry = this.entries.get(path)
      if (!entry) continue
      // What is on its way can be the text from before the change
      if (entry.status === 'loading') await this.loads.get(path)
      if (entry.status === 'ready') await this.compareWithDisk(entry)
      else await this.reload(path)
    }
  }

  /**
   * After a lost connection, and while the editor was closed, nobody said which files changed: compare the open ones
   * with the disk, and read those that could not be read.
   */
  async readChangedFiles(): Promise<void> {
    await Promise.all([...this.entries.values()].map(async (entry) => {
      if (entry.status === 'error') await this.open(entry.path)
      if (entry.status === 'ready') await this.compareWithDisk(entry)
    }))
  }

  /**
   * Whether the text has unsaved edits is asked after the read: what was typed while it was on its way is not
   * overwritten. The watcher reports the editor's own saves too: those have the time the entry knows.
   */
  private async compareWithDisk(entry: FileEntry): Promise<void> {
    const { mtimeMs } = entry
    const answer = await this.readAgain(entry)
    if (answer === 'late' || this.entries.get(entry.path) !== entry) return
    const file = 'file' in answer ? answer.file : null
    if (!file && 'error' in answer && isConnectionLoss(answer.error)) return
    // Another reading or a save came first: this text can be the one from before it, or the one after it
    if (entry.mtimeMs !== mtimeMs) return this.compareWithDisk(entry)
    if (this.isDirty(entry.path)) {
      if (file?.mtimeMs === mtimeMs) return
      entry.changedOnDisk = true
      this.emit()
    } else if (!file) {
      await this.reload(entry.path)
    } else {
      this.applyFile(entry, file)
    }
  }

  async save(path: string, options: { force?: boolean } = {}): Promise<SaveOutcome> {
    const entry = this.entries.get(path)
    if (!entry?.model) return { status: 'error', message: 'File is not open' }
    const versionAtSave = entry.model.getAlternativeVersionId()
    try {
      const result = await this.write(path, entry.model.getValue(), entry.eol, { expectedMtimeMs: entry.mtimeMs, force: options.force })
      if (!result.ok && !result.conflict) return { status: 'characters', charset: result.charset, characters: result.characters }
      if (!result.ok) {
        entry.changedOnDisk = true
        this.emit()
        return { status: 'conflict' }
      }
      entry.mtimeMs = result.mtimeMs
      entry.savedVersionId = versionAtSave
      entry.changedOnDisk = false
      this.emit()
      reportSavedFiles([path])
      return { status: 'saved' }
    } catch (error) {
      return { status: 'error', message: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Drop a file nobody shows any more. */
  release(path: string): void {
    const entry = this.entries.get(path)
    if (!entry) return
    untrackModel(path)
    entry.model?.dispose()
    this.entries.delete(path)
    this.loads.delete(path)
    setFileProblems(path, [])
    this.emit()
  }
}

export const fileModels = new FileModelStore(
  (path) => window.electronAPI.workbenchReadTextFile(path),
  (...args) => window.electronAPI.workbenchWriteTextFile(...args),
)
setUnsavedPathsProvider(() => fileModels.dirtyPaths())

/** Re-render when any file's load/dirty state changes. */
export function useFileModelsVersion(): number {
  return useSyncExternalStore(fileModels.subscribe, fileModels.getVersion)
}
