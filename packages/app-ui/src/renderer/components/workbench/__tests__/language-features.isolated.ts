/**
 * What the editor does with a language server's answers: a definition in another file opens it there, the list of uses
 * has the texts of closed files, a rename changes the files no tab holds and leaves the open ones to Monaco.
 */
import { beforeEach, describe, expect, it, mock } from 'bun:test'
import type { LspAnswer, LspAskRequest, LspServerStatus, WorkbenchTextFile } from '@nexgile/shared/protocol'

type Range = { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }

const models = new Map<string, FakeModel>()
interface FakeModel { uri: { toString: () => string; path: string }; getValue: () => string; setValue: (next: string) => void; applyEdits: (edits: Array<{ range: Range; text: string }>) => void; dispose: () => void }
const uriOf = (path: string) => ({ scheme: 'file', path, fsPath: path, toString: () => `file://${encodeURI(path)}` })

/** As much of Monaco's text model as this needs: edits of one line each, the last one first. */
function createModel(text: string, _language: string, uri?: ReturnType<typeof uriOf>): FakeModel {
  let lines = text.split('\n')
  const model: FakeModel = {
    uri: uri ?? uriOf('inmemory'),
    getValue: () => lines.join('\n'),
    setValue: (next) => { lines = next.split('\n') },
    applyEdits: (edits) => {
      for (const { range, text: replacement } of [...edits].sort((a, b) => b.range.startLineNumber - a.range.startLineNumber || b.range.startColumn - a.range.startColumn)) {
        const line = lines[range.startLineNumber - 1]!
        lines[range.startLineNumber - 1] = line.slice(0, range.startColumn - 1) + replacement + line.slice(range.endColumn - 1)
      }
    },
    dispose: () => { if (uri) models.delete(uri.toString()) },
  }
  if (uri) {
    if (models.has(uri.toString())) throw new Error(`Cannot add model because it already exists: ${uri.toString()}`)
    models.set(uri.toString(), model)
  }
  return model
}

/** feature + language -> the provider the editor has, by registration */
const providers = new Map<string, Record<string, (...args: unknown[]) => unknown>>()
const register = (feature: string) => (language: string, provider: never) => {
  providers.set(`${feature} ${language}`, provider)
  return { dispose: () => { providers.delete(`${feature} ${language}`) } }
}
let opener: { openCodeEditor: (source: unknown, resource: unknown, at?: unknown) => Promise<boolean> }
mock.module('../monaco', () => ({
  languageForPath: () => 'go',
  monaco: {
    Uri: { file: uriOf },
    editor: { createModel, getModel: (uri: { toString: () => string }) => models.get(uri.toString()) ?? null, EndOfLinePreference: { LF: 1 }, registerEditorOpener: (each: typeof opener) => { opener = each } },
    languages: {
      registerDefinitionProvider: register('definition'),
      registerReferenceProvider: register('references'),
      registerRenameProvider: register('rename'),
      registerDocumentFormattingEditProvider: register('format'),
      registerHoverProvider: register('hover'),
    },
  },
}))

let statuses: LspServerStatus[] = []
let changed = () => {}
const saved: string[][] = []
mock.module('../typescript-single-file', () => ({ registerSingleFileTypeScript: () => register('single file')('typescript', {} as never) }))
mock.module('../language-client', () => ({
  languageDocumentOf: (model: { path?: string }) => (model.path ? { root: '/shop', path: model.path } : null),
  languageServerStatuses: () => statuses,
  reportSavedFiles: (paths: string[]) => { if (paths.length > 0) saved.push(paths) },
  subscribeLanguageServerStatuses: (listener: () => void) => { changed = listener; return () => {} },
}))
/** The files open in tabs */
const open = new Map<string, { model: { uri: ReturnType<typeof uriOf> }; readOnly?: boolean }>()
mock.module('../file-models', () => ({
  fileModels: {
    get: (path: string) => open.get(path),
    open: async (path: string) => { opened.push(`load ${path}`) },
    pathForUri: () => undefined,
  },
}))
const opened: string[] = []
mock.module('@/atoms/workbench', () => ({ openFileInWorkbench: (path: string, at: unknown) => { opened.push(`${path} ${JSON.stringify(at)}`) } }))
const toasts: string[] = []
mock.module('sonner', () => ({ toast: { success: (text: string, more?: { description?: string }) => toasts.push(`${text} | ${more?.description}`), error: (text: string, more?: { description?: string }) => toasts.push(`! ${text} | ${more?.description}`) } }))
mock.module('@nexgile/shared/i18n', () => ({ i18n: { t: (key: string, values?: Record<string, unknown>) => `${key}${values ? ` ${Object.values(values).join(' ')}` : ''}` } }))

const disk = new Map<string, Partial<WorkbenchTextFile>>()
const written: string[] = []
let refuseWrite = ''
let answer: (request: LspAskRequest) => LspAnswer = () => ({})
const asked: LspAskRequest[] = []
;(globalThis as { window?: unknown }).window = {
  electronAPI: {
    lsp: { ask: async (request: LspAskRequest) => { asked.push(request); return answer(request) } },
    workbenchReadTextFile: async (path: string) => {
      const file = disk.get(path)
      if (!file) throw new Error(`ENOENT: no such file or directory, stat '${path}'`)
      return { path, mtimeMs: 7, eol: 'LF', size: 1, ...file }
    },
    workbenchWriteTextFile: async (path: string, content: string, eol: string, options: { expectedMtimeMs: number }) => {
      if (path === refuseWrite) return { ok: false, conflict: true }
      written.push(`${path} ${eol} ${options.expectedMtimeMs} ${JSON.stringify(content)}`)
      return { ok: true, mtimeMs: 8, size: 1 }
    },
  },
}

const { startLanguageFeatures } = await import('../language-features')
startLanguageFeatures()

const go = (features: LspServerStatus['features'], state: LspServerStatus['state'] = 'running'): LspServerStatus => ({ root: '/shop', serverId: 'gopls', name: 'Go', state, languages: ['go'], features })
const at = { lineNumber: 3, column: 5 }
const never = { isCancellationRequested: false }
const place = (path: string, line: number) => ({ path, line, column: 6, endLine: line, endColumn: 11 })
const edit = (line: number, text = 'ship') => ({ line, column: 6, endLine: line, endColumn: 11, text })
const main = { path: '/shop/main.go' }

beforeEach(() => {
  for (const list of [saved, opened, toasts, written, asked]) list.length = 0
  open.clear()
  disk.clear()
  models.clear()
  refuseWrite = ''
  statuses = [go(['definition', 'references', 'rename', 'format', 'hover'])]
  changed()
})

describe('the providers of a language', () => {
  const languages = () => [...providers.keys()].filter(id => id !== 'single file typescript').sort()

  it('are there while a server that can answer runs, one of each', () => {
    expect(languages()).toEqual(['definition go', 'format go', 'hover go', 'references go', 'rename go'])
    statuses = [go(['definition']), { ...go(['definition', 'hover']), root: '/shop/other', languages: ['go', 'gomod'] }]
    changed()
    expect(languages()).toEqual(['definition go', 'definition gomod', 'hover go', 'hover gomod'])
    statuses = [go(['definition'], 'error')]
    changed()
    expect(languages()).toEqual([])
  })

  it('ask a server that is starting too, but a save does not wait for its format', () => {
    statuses = [go(undefined, 'starting')]
    changed()
    expect(languages()).toEqual(['definition go', 'hover go', 'references go', 'rename go'])
  })

  it('are Monaco\'s own for TypeScript only while no TypeScript server starts or runs', () => {
    const single = () => providers.has('single file typescript')
    expect(single()).toBe(true)
    statuses = [{ ...go(undefined, 'starting'), serverId: 'typescript', languages: ['typescript', 'javascript'] }]
    changed()
    expect(single()).toBe(false)
    statuses = [{ ...statuses[0]!, state: 'error' }]
    changed()
    expect(single()).toBe(true)
  })
})

describe('definition and uses', () => {
  it('one place reads no file; the editor opens it with the name selected', async () => {
    answer = () => ({ places: [place('/shop/quote 望.go', 12)] })
    const [location] = await providers.get('definition go')!.provideDefinition!(main, at) as Array<{ uri: { toString: () => string } }>
    expect(asked).toEqual([{ root: '/shop', path: '/shop/main.go', feature: 'definition', line: 3, column: 5 }])
    expect(location).toMatchObject({ range: { startLineNumber: 12, startColumn: 6, endLineNumber: 12, endColumn: 11 } })
    expect(models.size).toBe(0)
    const source = { getModel: () => ({ uri: uriOf('/shop/main.go') }) }
    expect(await opener.openCodeEditor(source, location!.uri, { startLineNumber: 12, startColumn: 6, endLineNumber: 12, endColumn: 11 })).toBe(true)
    expect(opened).toEqual(['/shop/quote 望.go {"line":12,"column":6,"length":5}', 'load /shop/quote 望.go'])
    // In the file itself Monaco moves the cursor
    expect(await opener.openCodeEditor(source, uriOf('/shop/main.go'), at)).toBe(false)
  })

  it('several places come with the texts of the closed files, which make room for the next list', async () => {
    open.set('/shop/main.go', { model: { uri: uriOf('/shop/main.go') } })
    disk.set('/shop/a.go', { content: 'package a\r\n' })
    answer = () => ({ places: [place('/shop/main.go', 1), place('/shop/a.go', 1), place('/shop/a.go', 2), place('/shop/gone.go', 1)] })
    expect(await providers.get('references go')!.provideReferences!(main, at)).toHaveLength(4)
    expect([...models].map(([uri, model]) => [uri, model.getValue()])).toEqual([['file:///shop/a.go', 'package a\n']])
    disk.set('/shop/b.go', { content: 'package b' })
    answer = () => ({ places: [place('/shop/b.go', 1), place('/shop/b.go', 2)] })
    await providers.get('references go')!.provideReferences!(main, at)
    expect([...models.keys()]).toEqual(['file:///shop/b.go'])
  })

  it('a file that its servers do not have is asked nothing', async () => {
    expect(await providers.get('definition go')!.provideDefinition!({}, at)).toEqual([])
    expect(asked).toEqual([])
  })
})

describe('rename', () => {
  const rename = () => providers.get('rename go')!.provideRenameEdits!(main, at, 'ship', never)

  it('changes and saves closed files with their own line ends, and leaves the open ones to the editor', async () => {
    open.set('/shop/main.go', { model: { uri: uriOf('/shop/main.go') } })
    disk.set('/shop/quote.go', { content: 'a\r\nfunc quote() quote\r\n', eol: 'CRLF' })
    answer = () => ({ files: [{ path: '/shop/main.go', edits: [edit(3)] }, { path: '/shop/quote.go', edits: [edit(2), { ...edit(2), column: 14, endColumn: 19 }] }] })
    const result = await rename() as { edits: Array<{ resource: { path: string }; textEdit: unknown }> }
    expect(result.edits).toHaveLength(1)
    expect(result.edits[0]).toMatchObject({ resource: { path: '/shop/main.go' }, textEdit: { text: 'ship', range: { startLineNumber: 3, startColumn: 6 } } })
    expect(written).toEqual(['/shop/quote.go CRLF 7 "a\\nfunc ship() ship\\n"'])
    expect(saved).toEqual([['/shop/quote.go']])
    expect(toasts).toEqual(['workbench.rename.done 2 | workbench.rename.closedSaved 1'])
  })

  it('changes nothing when one of the files cannot be read or changed', async () => {
    disk.set('/shop/quote.go', { content: 'a\nfunc quote()\n' })
    disk.set('/shop/old.go', { content: 'a\nfunc quote()\n', readOnly: true })
    answer = () => ({ files: [{ path: '/shop/quote.go', edits: [edit(2)] }, { path: '/shop/old.go', edits: [edit(2)] }] })
    expect(await rename()).toEqual({ edits: [], rejectReason: 'workbench.rename.cannotChange old.go' })
    answer = () => ({ files: [{ path: '/shop/quote.go', edits: [edit(2)] }, { path: '/shop/gone.go', edits: [edit(2)] }] })
    expect((await rename() as { rejectReason: string }).rejectReason).toContain('gone.go')
    open.set('/shop/main.go', { model: { uri: uriOf('/shop/main.go') }, readOnly: true })
    answer = () => ({ files: [{ path: '/shop/quote.go', edits: [edit(2)] }, { path: '/shop/main.go', edits: [edit(3)] }] })
    expect(await rename()).toEqual({ edits: [], rejectReason: 'workbench.rename.cannotChange main.go' })
    expect(written).toEqual([])
  })

  it('says which files have the new name when it stops on the way', async () => {
    disk.set('/shop/a.go', { content: 'a\nfunc quote()\n' })
    disk.set('/shop/b.go', { content: 'a\nfunc quote()\n' })
    refuseWrite = '/shop/b.go'
    answer = () => ({ files: [{ path: '/shop/a.go', edits: [edit(2)] }, { path: '/shop/b.go', edits: [edit(2)] }] })
    expect(await rename()).toEqual({ edits: [], rejectReason: 'workbench.rename.cannotChange b.go' })
    expect(toasts).toEqual(['! workbench.rename.halfDone 1 | a.go', '! workbench.rename.cannotChange b.go | undefined'])
    expect(saved).toEqual([['/shop/a.go']])
  })

  it('gives the server\'s own reason, and says when there is nothing to rename', async () => {
    answer = () => ({ error: 'You cannot rename this element.' })
    expect(await rename()).toEqual({ edits: [], rejectReason: 'You cannot rename this element.' })
    answer = () => ({ files: [] })
    expect(await rename()).toEqual({ edits: [], rejectReason: 'workbench.rename.nothing' })
    // Monaco keeps the reason to itself
    expect(toasts).toEqual(['! You cannot rename this element. | undefined', '! workbench.rename.nothing | undefined'])
  })
})

describe('format and hover', () => {
  it('gives the edits of the file, and says why there are none', async () => {
    answer = () => ({ files: [{ path: '/shop/main.go', edits: [edit(1, '\t')] }] })
    expect(await providers.get('format go')!.provideDocumentFormattingEdits!(main, { tabSize: 4, insertSpaces: false })).toEqual([{ range: { startLineNumber: 1, startColumn: 6, endLineNumber: 1, endColumn: 11 }, text: '\t' }])
    expect(asked[0]).toEqual({ root: '/shop', path: '/shop/main.go', feature: 'format', tabSize: 4, insertSpaces: false })
    answer = () => ({ error: 'main.go:4:2: expected declaration' })
    expect(await providers.get('format go')!.provideDocumentFormattingEdits!(main, { tabSize: 4, insertSpaces: false })).toEqual([])
    expect(toasts).toEqual(['! workbench.formatFailed | main.go:4:2: expected declaration'])
  })

  it('shows what stands under the pointer, or nothing', async () => {
    answer = () => ({ contents: ['`func quote()`'], range: { line: 3, column: 5, endLine: 3, endColumn: 10 } })
    expect(await providers.get('hover go')!.provideHover!(main, at)).toEqual({ contents: [{ value: '`func quote()`' }], range: { startLineNumber: 3, startColumn: 5, endLineNumber: 3, endColumn: 10 } })
    answer = () => ({})
    expect(await providers.get('hover go')!.provideHover!(main, at)).toBeNull()
  })
})
