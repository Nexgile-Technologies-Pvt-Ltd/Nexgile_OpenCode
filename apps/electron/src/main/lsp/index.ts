/**
 * Language servers for the editor (issue #28): diagnostics in the editor, the Problems view and
 * `#problems`. One manager for the app; the servers are defined in servers.ts and configured in
 * editor-settings.json ("languageServers.enabled", "languageServers.servers").
 */

import { app } from 'electron'
import { isFolderTrusted } from '@nexgile/shared/config'
import { getEditorSetting, type CustomLanguageServerSetting } from '@nexgile/shared/editor-settings'
import { findOnPath } from '../debug/runtimes'
import { getEditorSettingsState, onEditorSettingsChanged } from '../editor-settings'
import { mainLog } from '../logger'
import { LspManager } from './lsp-manager'
import { findPackageDir, resolveServerSpecs, type LanguageServerSpec } from './servers'

export { LspManager } from './lsp-manager'

/** Where the app's own npm packages are: next to the app when packaged, the repo's node_modules in development. */
function packageSearchRoots(): string[] {
  const roots = [__dirname]
  try {
    roots.unshift(app.getAppPath())
  } catch { /* not ready */ }
  return roots
}

function appServers(): LanguageServerSpec[] {
  const values = getEditorSettingsState().values
  return resolveServerSpecs({
    enabled: getEditorSetting(values, 'languageServers.enabled', true),
    custom: getEditorSetting<CustomLanguageServerSetting[]>(values, 'languageServers.servers', []),
    findPackage: name => findPackageDir(name, packageSearchRoots()),
    // The app's own runtime runs the JavaScript servers, so they work without Node.js installed
    nodeRuntime: process.versions.electron
      ? { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }
      : (() => {
        const node = findOnPath('node')
        return node ? { command: node, env: {} } : null
      })(),
    findOnPath: command => findOnPath(command),
    isFolderTrusted: root => isFolderTrusted(root),
  })
}

let manager: LspManager | null = null

export function getLspManager(): LspManager {
  if (!manager) {
    const created = new LspManager({ resolveServers: appServers, log: message => mainLog.info(message) })
    manager = created
    // Editing the servers in editor-settings.json applies without a restart
    let last = JSON.stringify(serverSettings())
    onEditorSettingsChanged(() => {
      const next = JSON.stringify(serverSettings())
      if (next === last) return
      last = next
      void created.refreshServers().catch(error => mainLog.warn('[lsp] restarting servers failed:', error))
    })
  }
  return manager
}

function serverSettings(): unknown[] {
  const values = getEditorSettingsState().values
  return [values['languageServers.enabled'], values['languageServers.servers']]
}

/** A window went away: close its files (servers stop once nothing is open). */
export function releaseLanguageClient(clientId: string): void {
  manager?.releaseClient(clientId)
}

/** App quit: stop every language server. */
export function stopAllLanguageServers(): Promise<void> {
  return manager?.stopAll() ?? Promise.resolve()
}
