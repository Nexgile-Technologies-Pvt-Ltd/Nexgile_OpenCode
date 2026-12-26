/**
 * A file whose language no server checks is told apart from one without errors, and running servers can be started
 * again from the Problems view. Its own process: it replaces Monaco.
 */
import { beforeEach, describe, expect, it, mock } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { LspServerStatus, LspTextDocument } from '@nexgile/shared/protocol'
import { resetEditorStatus, setActiveFile, setProblemsRoot } from '../../../lib/editor-status'
import { setEditorSettingsSnapshot } from '../../../lib/editor-settings'

const defaults = { getDiagnosticsOptions: () => ({}), setDiagnosticsOptions: () => {} }
mock.module('../monaco', () => ({
  monaco: {
    MarkerSeverity: {},
    MarkerTag: {},
    editor: { setModelMarkers: () => {} },
    languages: {
      typescript: { typescriptDefaults: defaults, javascriptDefaults: defaults },
      registerDocumentSymbolProvider: () => ({ dispose: () => {} }),
    },
  },
}))

const ROOT = '/work/eShop'
/** Editor language → the servers that take it, as the settings have them */
let servers: Record<string, string[]> = {}
let opened: LspTextDocument[] = []
let report: (status: LspServerStatus) => void = () => {}
;(globalThis as { window?: unknown }).window = {
  electronAPI: {
    lsp: {
      onDiagnostics: () => {},
      onStatus: (listener: typeof report) => { report = listener },
      didOpen: async (document: LspTextDocument) => { opened.push(document); return { serverIds: servers[document.languageId] ?? [] } },
      didClose: async () => {},
      getState: async () => ({ servers: [], diagnostics: [] }),
    },
  },
}

const { restartLanguageServers, setLanguageClientRoot, trackModel, unservedFiles, untrackModel } = await import('../language-client')
const { default: ProblemsView } = await import('../ProblemsView')

const file = (name: string) => `${ROOT}/${name}`
const track = async (name: string, languageId: string) => {
  trackModel(file(name), {
    isDisposed: () => false, getLanguageId: () => languageId, getVersionId: () => 1, getValue: () => '',
    onDidChangeContent: () => ({ dispose: () => {} }), onDidChangeLanguage: () => ({ dispose: () => {} }),
  } as never)
  await settle()
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5))
const status = (serverId: string, state: LspServerStatus['state'], languages = [serverId]): LspServerStatus => ({ root: ROOT, serverId, name: serverId, languages, state })
const view = (active: { name: string; languageId: string }, editable = true) => {
  setActiveFile({}, { path: file(active.name), languageId: active.languageId, line: 1, column: 1, selected: 0 })
  setEditorSettingsSnapshot({ path: '', values: {}, issues: [], editable })
  setProblemsRoot(ROOT)
  const html = renderToStaticMarkup(createElement(ProblemsView, { root: ROOT, roots: [ROOT], sessionId: null }))
  return { unchecked: html.includes('problems-unchecked'), add: html.includes('problems-add-server'), restart: html.includes('problems-servers-restart') }
}

beforeEach(async () => {
  for (const name of ['CatalogApi.cs', 'OrdersApi.cs', 'site.ts', 'README.md']) untrackModel(file(name))
  await setLanguageClientRoot(null)
  resetEditorStatus()
  servers = { typescript: ['typescript'] }
  opened = []
  await setLanguageClientRoot(ROOT)
})

describe('a file that no language server checks', () => {
  it('is named in the Problems view, with the way to add a server where the settings can be changed', async () => {
    await track('CatalogApi.cs', 'csharp')
    await track('site.ts', 'typescript')
    expect([...unservedFiles()]).toEqual([file('CatalogApi.cs')])
    expect(view({ name: 'CatalogApi.cs', languageId: 'csharp' })).toMatchObject({ unchecked: true, add: true })
    expect(view({ name: 'CatalogApi.cs', languageId: 'csharp' }, false)).toMatchObject({ unchecked: true, add: false })
    expect(view({ name: 'site.ts', languageId: 'typescript' })).toMatchObject({ unchecked: false })
  })

  it('is not one with text that has no errors to find', async () => {
    await track('README.md', 'markdown')
    expect(view({ name: 'README.md', languageId: 'markdown' })).toMatchObject({ unchecked: false })
  })

  it('is one no longer once its server is added to the settings, and is again when that is taken out', async () => {
    await track('CatalogApi.cs', 'csharp')
    servers.csharp = ['csharp-ls']
    // Named by the end of its files only, so its languages do not tell
    report(status('csharp-ls', 'starting', []))
    await settle()
    expect([...unservedFiles()]).toEqual([])
    report(status('csharp-ls', 'running', []))
    expect(view({ name: 'CatalogApi.cs', languageId: 'csharp' })).toMatchObject({ unchecked: false, restart: true })
    report(status('csharp-ls', 'stopped', []))
    expect([...unservedFiles()]).toEqual([file('CatalogApi.cs')])
  })

  it('is forgotten when it closes', async () => {
    await track('CatalogApi.cs', 'csharp')
    untrackModel(file('CatalogApi.cs'))
    expect([...unservedFiles()]).toEqual([])
  })
})

describe('Restart', () => {
  it('ends each running server once, whatever the number of its files', async () => {
    servers.csharp = ['csharp-ls']
    await track('CatalogApi.cs', 'csharp')
    await track('OrdersApi.cs', 'csharp')
    await track('site.ts', 'typescript')
    report(status('csharp-ls', 'running'))
    report(status('typescript', 'running'))
    opened = []
    restartLanguageServers()
    expect(opened.map(document => [document.path, document.restart])).toEqual([[file('CatalogApi.cs'), true], [file('site.ts'), true]])
  })

  it('leaves out servers that do not run: "Start again" is for those', async () => {
    servers.csharp = ['csharp-ls']
    await track('CatalogApi.cs', 'csharp')
    report(status('csharp-ls', 'error'))
    opened = []
    restartLanguageServers()
    expect(opened).toEqual([])
    expect(view({ name: 'CatalogApi.cs', languageId: 'csharp' })).toMatchObject({ unchecked: false, restart: false })
  })
})
