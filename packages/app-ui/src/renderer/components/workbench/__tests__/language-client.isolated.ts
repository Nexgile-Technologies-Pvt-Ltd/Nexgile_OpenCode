import { describe, expect, it, mock } from 'bun:test'
import type { LspServerStatus } from '@nexgile/shared/protocol'

/** What Monaco was told, in order. Its TypeScript worker ends at each change of the defaults. */
const calls: string[] = []
const defaults = (language: string) => {
  let options: { noSemanticValidation: boolean; noSyntaxValidation?: boolean } = { noSemanticValidation: true }
  return {
    getDiagnosticsOptions: () => options,
    setDiagnosticsOptions: (next: typeof options) => { options = next; calls.push(`${language}: syntax check ${next.noSyntaxValidation ? 'off' : 'on'}`) },
  }
}
mock.module('../monaco', () => ({
  monaco: {
    MarkerSeverity: {},
    MarkerTag: {},
    editor: { setModelMarkers: () => {} },
    languages: {
      typescript: { typescriptDefaults: defaults('typescript'), javascriptDefaults: defaults('javascript') },
      registerDocumentSymbolProvider: () => { calls.push('editors ask for the symbols'); return { dispose: () => {} } },
    },
  },
}))

const opened: string[] = []
let report: (status: LspServerStatus) => void = () => {}
;(globalThis as { window?: unknown }).window = {
  electronAPI: {
    lsp: {
      onDiagnostics: () => {},
      onStatus: (listener: typeof report) => { report = listener },
      didOpen: async (request: { path: string }) => { opened.push(request.path) },
      didClose: async () => {},
      getState: async () => ({ servers: [], diagnostics: [] }),
    },
  },
}

const { setLanguageClientRoot, startLanguageServersAgain, trackModel } = await import('../language-client')

const ROOT = '/work/settlement'
const status = (state: LspServerStatus['state']) => ({ root: ROOT, serverId: 'typescript', name: 'TypeScript', languages: ['typescript', 'javascript'], state }) as LspServerStatus
const model = { isDisposed: () => false, getLanguageId: () => 'typescript', getVersionId: () => 1, getValue: () => '', onDidChangeContent: () => ({ dispose: () => {} }), onDidChangeLanguage: () => ({ dispose: () => {} }) }

describe('the TypeScript server takes over the syntax check', () => {
  it('has the open editors ask for their symbols again, once the worker that owed them is gone', async () => {
    trackModel(`${ROOT}/src/refunds.ts`, model as never)
    await setLanguageClientRoot(ROOT)
    calls.length = 0
    report(status('starting'))
    expect(calls).toEqual([])
    report(status('running'))
    expect(calls).toEqual(['typescript: syntax check off', 'javascript: syntax check off', 'editors ask for the symbols'])
    calls.length = 0
    report(status('running'))
    expect(calls).toEqual([])
  })

  it('does so too when the server ends and the check comes back', () => {
    report(status('error'))
    expect(calls).toEqual(['typescript: syntax check on', 'javascript: syntax check on', 'editors ask for the symbols'])
  })
})

describe('a server that failed', () => {
  it('starts again when its open files are opened in it once more', () => {
    trackModel(`${ROOT}/src/fees.ts`, model as never)
    opened.length = 0
    startLanguageServersAgain()
    expect(opened).toEqual([`${ROOT}/src/refunds.ts`, `${ROOT}/src/fees.ts`])
  })
})
