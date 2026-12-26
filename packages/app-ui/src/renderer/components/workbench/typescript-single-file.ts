/**
 * Monaco's own definitions, uses, renames and hovers for TypeScript and JavaScript, for when no TypeScript server runs
 * (switched off in the settings, or a cloud workspace somebody may only view). Its worker knows the open files only,
 * so beside a server its answers would be wrong ones among the right ones: a definition would also be the import.
 */

import { monaco } from './monaco'

const LANGUAGES = {
  typescript: () => monaco.languages.typescript.getTypeScriptWorker(),
  javascript: () => monaco.languages.typescript.getJavaScriptWorker(),
}

export function registerSingleFileTypeScript(): monaco.IDisposable {
  const providers: monaco.IDisposable[] = []
  let disposed = false
  void import('monaco-editor/esm/vs/language/typescript/tsMode.js').then((mode) => {
    if (disposed) return
    for (const [language, getWorker] of Object.entries(LANGUAGES)) {
      const worker = async (...uris: monaco.Uri[]) => (await getWorker())(...uris)
      const libFiles = new mode.LibFiles(worker)
      providers.push(
        monaco.languages.registerDefinitionProvider(language, new mode.DefinitionAdapter(libFiles, worker)),
        monaco.languages.registerReferenceProvider(language, new mode.ReferenceAdapter(libFiles, worker)),
        monaco.languages.registerRenameProvider(language, new mode.RenameAdapter(libFiles, worker)),
        monaco.languages.registerHoverProvider(language, new mode.QuickInfoAdapter(worker)),
      )
    }
  }).catch((error: unknown) => console.warn('[editor] TypeScript for single files failed to load:', error))
  return {
    dispose: () => {
      disposed = true
      for (const provider of providers) provider.dispose()
    },
  }
}
