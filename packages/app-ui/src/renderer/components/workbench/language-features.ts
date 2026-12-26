/**
 * What the editor asks the language servers beside their diagnostics (#28): Go to Definition, Find References, Rename
 * Symbol, Format Document and the hover, for each language of a running server.
 *
 * Monaco knows open files only, the servers know the folder. So a definition in another file opens it in a tab, the
 * list of uses gets the texts of closed files (preview-models.ts), and a rename also changes and saves the files that
 * are not open, while the open ones keep the change unsaved, as in VS Code.
 *
 * A server that is still starting is asked too, and the answer waits for it. TypeScript without a server is answered by
 * Monaco itself, for the open files (typescript-single-file.ts).
 */

import { toast } from 'sonner'
import type { LspAnswer, LspAskRequest, LspFeature, LspFileEdits, LspPlace, LspTextRange, WorkbenchTextFile } from '@nexgile/shared/protocol'
import { i18n } from '@nexgile/shared/i18n'
import { openFileInWorkbench } from '@/atoms/workbench'
import { fileErrorText } from '@/lib/file-error'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { getPathBasename } from '@/lib/platform'
import { fileModels } from './file-models'
import { languageDocumentOf, languageServerStatuses, reportSavedFiles, subscribeLanguageServerStatuses } from './language-client'
import { monaco } from './monaco'
import { showPreviews } from './preview-models'
import { registerSingleFileTypeScript } from './typescript-single-file'

type Model = monaco.editor.ITextModel

const read = (path: string): Promise<WorkbenchTextFile> => window.electronAPI.workbenchReadTextFile(path)

const toRange = (range: LspTextRange): monaco.IRange =>
  ({ startLineNumber: range.line, startColumn: range.column, endLineNumber: range.endLine, endColumn: range.endColumn })

async function ask(model: Model, feature: LspFeature, more: Partial<LspAskRequest>): Promise<LspAnswer> {
  const document = languageDocumentOf(model)
  const lsp = window.electronAPI?.lsp
  if (!document || !lsp) return {}
  try {
    return await lsp.ask({ ...document, feature, ...more })
  } catch (error) {
    return { error: ipcErrorMessage(error) }
  }
}

const at = (position: monaco.IPosition) => ({ line: position.lineNumber, column: position.column })

// ── Definition and uses

/** The path a server named, by the URI Monaco has for it: on Windows the two are not written alike */
const pathsByUri = new Map<string, string>()

async function toLocations(places: LspPlace[]): Promise<monaco.languages.Location[]> {
  // One place opens at once; more of them are shown in a list, which needs the texts
  if (places.length > 1) await showPreviews(places.map(place => place.path).filter(path => !fileModels.get(path)?.model), read)
  return places.map((place) => {
    const uri = monaco.Uri.file(place.path)
    pathsByUri.set(uri.toString(), place.path)
    return { uri, range: toRange(place) }
  })
}

/** Monaco asks this to show a place that is in another file than the editor's. */
async function openPlace(source: monaco.editor.ICodeEditor, resource: monaco.Uri, to?: monaco.IRange | monaco.IPosition): Promise<boolean> {
  if (resource.scheme !== 'file' || resource.toString() === source.getModel()?.uri.toString()) return false
  const path = pathsByUri.get(resource.toString()) ?? fileModels.pathForUri(resource.toString()) ?? resource.fsPath
  const start = !to ? { line: 1, column: 1 } : 'lineNumber' in to ? { line: to.lineNumber, column: to.column } : { line: to.startLineNumber, column: to.startColumn }
  const length = to && 'startLineNumber' in to && to.endLineNumber === to.startLineNumber ? to.endColumn - to.startColumn : 0
  openFileInWorkbench(path, { ...start, ...(length > 0 ? { length } : {}) })
  // Monaco marks the place in the editor it came from when this returns: by then that one shows the other file
  await fileModels.open(path)
  return true
}

// ── Rename

/** Changes and saves the files of a rename that no tab holds. All are read before the first one is written. */
async function changeClosedFiles(files: LspFileEdits[]): Promise<string | null> {
  const texts: Array<{ path: string; text: string; file: WorkbenchTextFile }> = []
  for (const { path, edits } of files) {
    const file = await read(path).catch((error: unknown) => ipcErrorMessage(error))
    if (typeof file === 'string') return fileErrorText(i18n.t, file, path)
    if (file.binary || file.tooLarge || file.readOnly) return i18n.t('workbench.rename.cannotChange', { name: getPathBasename(path) })
    const model = monaco.editor.createModel(file.content.replace(/\r\n/g, '\n'), 'plaintext')
    try {
      model.applyEdits(edits.map(edit => ({ range: toRange(edit), text: edit.text })))
      texts.push({ path, text: model.getValue(monaco.editor.EndOfLinePreference.LF), file })
    } finally {
      model.dispose()
    }
  }
  const written: string[] = []
  let failed: string | null = null
  for (const { path, text, file } of texts) {
    try {
      const saved = await window.electronAPI.workbenchWriteTextFile(path, text, file.eol, { expectedMtimeMs: file.mtimeMs })
      if (saved.ok) written.push(path)
      else failed = i18n.t('workbench.rename.cannotChange', { name: getPathBasename(path) })
    } catch (error) {
      failed = fileErrorText(i18n.t, error, path)
    }
    if (failed) break
  }
  reportSavedFiles(written)
  if (failed && written.length > 0) {
    toast.error(i18n.t('workbench.rename.halfDone', { count: written.length }), { description: written.map(getPathBasename).join(', '), duration: Infinity })
  }
  return failed
}

async function rename(model: Model, position: monaco.Position, newName: string, token: monaco.CancellationToken): Promise<monaco.languages.WorkspaceEdit & monaco.languages.Rejection> {
  // Monaco only writes the reason to the console
  const refuse = (rejectReason: string) => {
    toast.error(rejectReason, { id: 'workbench-rename' })
    return { edits: [], rejectReason }
  }
  const answer = await ask(model, 'rename', { ...at(position), newName })
  if (answer.error) return refuse(answer.error)
  const files = answer.files ?? []
  if (files.length === 0) return refuse(i18n.t('workbench.rename.nothing'))
  if (token.isCancellationRequested) return { edits: [] }
  const open = files.filter(file => fileModels.get(file.path)?.model)
  const readOnly = open.find(file => fileModels.get(file.path)?.readOnly)
  if (readOnly) return refuse(i18n.t('workbench.rename.cannotChange', { name: getPathBasename(readOnly.path) }))
  const closed = files.filter(file => !open.includes(file))
  const failed = await changeClosedFiles(closed)
  if (failed) return refuse(failed)
  if (closed.length > 0) {
    toast.success(i18n.t('workbench.rename.done', { count: files.length }), { description: i18n.t('workbench.rename.closedSaved', { count: closed.length }) })
  }
  return {
    edits: open.flatMap(({ path, edits }) => {
      const resource = fileModels.get(path)!.model!.uri
      return edits.map(edit => ({ resource, versionId: undefined, textEdit: { range: toRange(edit), text: edit.text } }))
    }),
  }
}

// ── Providers, one per language and feature

const PROVIDERS: Record<LspFeature, (language: string, name: string) => monaco.IDisposable> = {
  definition: language => monaco.languages.registerDefinitionProvider(language, {
    provideDefinition: async (model, position) => toLocations((await ask(model, 'definition', at(position))).places ?? []),
  }),
  references: language => monaco.languages.registerReferenceProvider(language, {
    provideReferences: async (model, position) => toLocations((await ask(model, 'references', at(position))).places ?? []),
  }),
  rename: language => monaco.languages.registerRenameProvider(language, { provideRenameEdits: rename }),
  format: (language, displayName) => monaco.languages.registerDocumentFormattingEditProvider(language, {
    displayName,
    provideDocumentFormattingEdits: async (model, { tabSize, insertSpaces }) => {
      const answer = await ask(model, 'format', { tabSize, insertSpaces })
      if (answer.error) toast.error(i18n.t('workbench.formatFailed'), { id: 'workbench-format', description: answer.error })
      return (answer.files ?? []).flatMap(file => file.edits.map(edit => ({ range: toRange(edit), text: edit.text })))
    },
  }),
  hover: language => monaco.languages.registerHoverProvider(language, {
    provideHover: async (model, position) => {
      const { contents, range } = await ask(model, 'hover', at(position))
      return contents ? { contents: contents.map(value => ({ value })), ...(range ? { range: toRange(range) } : {}) } : null
    },
  }),
}

/** What a server is asked for before it has said what it can do. Not `format`: a save would wait for it. */
const WHILE_STARTING: LspFeature[] = ['definition', 'references', 'rename', 'hover']

const registered = new Map<string, monaco.IDisposable>()

/** Registers what the servers can do, and takes back what none can any more. */
function syncProviders(): void {
  const wanted = new Map<string, () => monaco.IDisposable>()
  let typescript = false
  for (const { state, languages, features, name } of languageServerStatuses()) {
    if (state !== 'running' && state !== 'starting') continue
    typescript ||= languages.includes('typescript')
    for (const language of languages) {
      for (const feature of state === 'starting' ? WHILE_STARTING : features ?? []) wanted.set(`${feature} ${language}`, () => PROVIDERS[feature](language, name))
    }
  }
  if (!typescript) wanted.set('typescript for single files', registerSingleFileTypeScript)
  for (const [id, provider] of [...registered]) {
    if (wanted.has(id)) continue
    provider.dispose()
    registered.delete(id)
  }
  for (const [id, register] of wanted) if (!registered.has(id)) registered.set(id, register())
}

let started = false

/** Starts (once); called when the first editor is created. */
export function startLanguageFeatures(): void {
  if (started) return
  started = true
  monaco.editor.registerEditorOpener({ openCodeEditor: openPlace })
  subscribeLanguageServerStatuses(syncProviders)
  syncProviders()
}
