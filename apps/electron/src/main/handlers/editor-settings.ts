/**
 * Settings > Editor (#26): editor-settings.json (code editor and terminal settings, VS Code names)
 * and the import of settings and keybindings from a local VS Code install.
 *
 * Desktop-only (LOCAL_ONLY routing): the files live in this device's config dir, VS Code is
 * installed on this device, and choosing a folder shows a native dialog.
 */

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { VsCodeImportOptions, VsCodeImportResult, VsCodeSourceStatus } from '@nexgile/shared/vscode-import/types'
import type { HandlerDeps } from './handler-deps'
import {
  getEditorSettingsState,
  onEditorSettingsChanged,
  refreshEditorSettings,
  startEditorSettingsWatcher,
} from '../editor-settings'
import { refreshKeybindings } from '../keybindings'

export const EDITOR_SETTINGS_CHANNELS = [
  RPC_CHANNELS.editorSettings.GET,
  RPC_CHANNELS.editorSettings.UPDATE,
  RPC_CHANNELS.editorSettings.OPEN_FILE,
  RPC_CHANNELS.vscodeImport.DETECT,
  RPC_CHANNELS.vscodeImport.CHOOSE_FOLDER,
  RPC_CHANNELS.vscodeImport.PREVIEW,
  RPC_CHANNELS.vscodeImport.RUN,
] as const

function locateOptions() {
  return { platform: process.platform, home: homedir(), env: process.env }
}

function appActionSet(value: unknown): Set<string> {
  return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
}

function userDirArg(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Choose a VS Code folder to import from')
  return value
}

function importOptions(value: unknown): VsCodeImportOptions {
  const options = (value ?? {}) as Partial<VsCodeImportOptions>
  return { settings: options.settings !== false, keybindings: options.keybindings !== false }
}

export function registerEditorSettingsHandlers(server: RpcServer, deps: HandlerDeps): void {
  // Every window's editors and terminals follow the file
  onEditorSettingsChanged((state) => {
    server.push(RPC_CHANNELS.editorSettings.CHANGED, { to: 'all' }, state)
  })

  server.handle(RPC_CHANNELS.editorSettings.GET, async () => {
    // Watch from the first read, so edits made by hand apply live
    startEditorSettingsWatcher()
    return getEditorSettingsState()
  })

  server.handle(RPC_CHANNELS.editorSettings.UPDATE, async (_ctx, key: unknown, value: unknown, languageId: unknown) => {
    if (typeof key !== 'string' || !key.trim()) throw new Error('Invalid setting name')
    const { updateEditorSetting } = await import('@nexgile/shared/editor-settings/storage')
    const language = typeof languageId === 'string' && languageId.trim() ? languageId.trim() : undefined
    return refreshEditorSettings(updateEditorSetting(key.trim(), value === null ? undefined : value, language))
  })

  server.handle(RPC_CHANNELS.editorSettings.OPEN_FILE, async () => {
    const { ensureEditorSettingsFile } = await import('@nexgile/shared/editor-settings/storage')
    const { shell } = await import('electron')
    const path = ensureEditorSettingsFile()
    const error = await shell.openPath(path)
    if (error) throw new Error(error)
    return path
  })

  server.handle(RPC_CHANNELS.vscodeImport.DETECT, async (): Promise<VsCodeSourceStatus[]> => {
    const { findVsCodeSources } = await import('@nexgile/shared/vscode-import')
    return findVsCodeSources(locateOptions())
  })

  server.handle(RPC_CHANNELS.vscodeImport.CHOOSE_FOLDER, async (ctx): Promise<VsCodeSourceStatus | null> => {
    const { BrowserWindow, dialog } = await import('electron')
    const win = (ctx.webContentsId != null ? deps.windowManager?.getWindowByWebContentsId(ctx.webContentsId) : undefined)
      ?? BrowserWindow.getFocusedWindow() ?? undefined
    // Since Electron 43 a dialog with no `defaultPath` opens in Downloads, and Linux ignores `showHiddenFiles` while
    // the folder is in the hidden ~/.config: start at a VS Code folder that exists, else the OS app-data folder (DSK-17)
    const { vscodeSourceCandidates } = await import('@nexgile/shared/vscode-import')
    const userDirs = vscodeSourceCandidates(locateOptions()).map(source => source.userDir)
    const options: Electron.OpenDialogOptions = {
      title: 'Choose your VS Code "User" folder',
      defaultPath: userDirs.find(dir => existsSync(dir)) ?? dirname(dirname(userDirs[userDirs.length - 1]!)),
      properties: ['openDirectory', 'showHiddenFiles'],
    }
    const choice = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const folder = choice.filePaths[0]
    if (choice.canceled || !folder) return null
    const { customSource } = await import('@nexgile/shared/vscode-import')
    return customSource(folder)
  })

  server.handle(RPC_CHANNELS.vscodeImport.PREVIEW, async (_ctx, userDir: unknown, appActions: unknown) => {
    const { previewVsCodeImport } = await import('@nexgile/shared/vscode-import')
    return previewVsCodeImport(userDirArg(userDir), process.platform, appActionSet(appActions))
  })

  server.handle(RPC_CHANNELS.vscodeImport.RUN, async (_ctx, userDir: unknown, appActions: unknown, options: unknown): Promise<VsCodeImportResult> => {
    const { previewVsCodeImport, applyVsCodeImport } = await import('@nexgile/shared/vscode-import')
    const preview = previewVsCodeImport(userDirArg(userDir), process.platform, appActionSet(appActions))
    const result = applyVsCodeImport(preview, importOptions(options))
    if (result.editorSettings) result.editorSettings = refreshEditorSettings(result.editorSettings)
    if (result.keybindings) result.keybindings = refreshKeybindings(result.keybindings)
    if (result.zoomPercent !== undefined) {
      const [{ setPersistedDefaultZoomLevel }, { normalizeZoomLevel }, { applyDefaultZoom }, { BrowserWindow }] = await Promise.all([
        import('@nexgile/shared/config'),
        import('@nexgile/app-ui/shared/zoom'),
        import('../zoom'),
        import('electron'),
      ])
      const zoom = normalizeZoomLevel(result.zoomPercent)
      setPersistedDefaultZoomLevel(zoom)
      for (const window of BrowserWindow.getAllWindows()) applyDefaultZoom(window.webContents)
      result.zoomPercent = zoom
    }
    return result
  })
}
