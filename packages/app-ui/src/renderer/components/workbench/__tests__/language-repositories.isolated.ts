/**
 * The editor's files on the language servers' side when the chat's folder is above the repositories, as in a cloud
 * workspace: the answer to `didOpen` names the repository the servers run in, and what those report is the folder's.
 */
import { describe, expect, it, mock } from 'bun:test'
import type { LspFileDiagnostics, LspOpenResult, LspServerStatus } from '@nexgile/shared/protocol'

const markers: Array<{ owner: string; path: string; messages: string[] }> = []
const defaults = { getDiagnosticsOptions: () => ({}), setDiagnosticsOptions: () => {} }
mock.module('../monaco', () => ({
  monaco: {
    MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
    MarkerTag: { Unnecessary: 1, Deprecated: 2 },
    editor: {
      setModelMarkers: (model: { path: string }, owner: string, list: Array<{ message: string }>) => {
        markers.push({ owner, path: model.path, messages: list.map(marker => marker.message) })
      },
    },
    languages: {
      typescript: { typescriptDefaults: defaults, javascriptDefaults: defaults },
      registerDocumentSymbolProvider: () => ({ dispose: () => {} }),
    },
  },
}))

const WS = '/data/workspace'
const WEB = `${WS}/acme/web`
const FILE = `${WEB}/src/a.ts`

let report: (diagnostics: LspFileDiagnostics) => void = () => {}
let known: LspFileDiagnostics[] = []
const calls: unknown[][] = []
let open: () => Promise<LspOpenResult> = async () => ({ serverIds: ['typescript'], root: WEB })
;(globalThis as { window?: unknown }).window = {
  electronAPI: {
    lsp: {
      onDiagnostics: (listener: typeof report) => { report = listener },
      onStatus: () => {},
      didOpen: (document: { root: string; path: string }) => { calls.push(['open', document.root, document.path]); return open() },
      didChange: async (root: string, path: string) => { calls.push(['change', root, path]) },
      didClose: async (root: string, path: string) => { calls.push(['close', root, path]) },
      getState: async (root: string) => ({ servers: [] as LspServerStatus[], diagnostics: root === WEB ? known : [] }),
    },
  },
}

const { setLanguageClientRoot, trackModel } = await import('../language-client')

function model(path: string) {
  let changed: (event: { versionId: number; changes: unknown[] }) => void = () => {}
  return {
    path,
    edit: () => changed({ versionId: 2, changes: [] }),
    getLanguageId: () => 'typescript',
    getVersionId: () => 1,
    getValue: () => 'const a: number = "x"',
    isDisposed: () => false,
    onDidChangeContent: (listener: typeof changed) => { changed = listener; return { dispose: () => {} } },
    onDidChangeLanguage: () => ({ dispose: () => {} }),
  }
}
const track = (path: string) => {
  const opened = model(path)
  trackModel(path, opened as unknown as Parameters<typeof trackModel>[1])
  return opened
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5))
const diagnostics = (root: string, path: string, message: string): LspFileDiagnostics => ({
  root, serverId: 'typescript', path, diagnostics: [{ line: 1, column: 1, endLine: 1, endColumn: 2, severity: 'error', message }],
})

describe('language servers of the repositories below the chat\'s folder', () => {
  it('shows what they report, also what they said before their answer came, and nothing of another folder', async () => {
    known = [diagnostics(WEB, FILE, 'said before')]
    await setLanguageClientRoot(WS)
    track(FILE)
    await settle()
    expect(markers.at(-1)).toEqual({ owner: 'lsp.typescript', path: FILE, messages: ['said before'] })
    report(diagnostics(WEB, FILE, 'said now'))
    expect(markers.at(-1)?.messages).toEqual(['said now'])
    const before = markers.length
    report(diagnostics('/data/workspace/other/repo', FILE, 'not ours'))
    expect(markers).toHaveLength(before)
    // Another folder: the repository is no longer part of it until a file says so again
    open = async () => ({ serverIds: [] })
    await setLanguageClientRoot('/data/workspace/other')
    const after = markers.length
    report(diagnostics(WEB, FILE, 'late'))
    expect(markers).toHaveLength(after)
  })

  it('a file the servers refuse gets no edits sent after it', async () => {
    open = async () => { throw new Error('This path is outside the workspace.') }
    const path = `${WS}/loose.ts`
    const loose = track(path)
    await settle()
    loose.edit()
    expect(calls.filter(call => call[2] === path)).toEqual([['open', '/data/workspace/other', path]])
  })
})
