/**
 * Settings > Extensions and the code editor's extension features (#67): install from the Open VSX
 * registry the policy (or the user) chose, from a .vsix file or from a local VS Code; enable,
 * disable and remove; and the bridge between the code editor and the extension host.
 *
 * Desktop-only (LOCAL_ONLY routing): extensions are installed in this device's config dir and run
 * in its extension host.
 */

import { homedir } from 'node:os'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { EditorSnapshot, ExtensionsState, ProviderKind, RegistrySearchResponse, SnapshotTextEdit } from '@nexgile/shared/extensions'
import type { HandlerDeps } from './handler-deps'
import { getExtensionsService } from '../extensions'

const E = RPC_CHANNELS.extensions

export const EXTENSIONS_CHANNELS = [
  E.GET_STATE, E.SEARCH, E.INSTALL, E.INSTALL_VSIX, E.UNINSTALL, E.SET_ENABLED, E.SET_REGISTRY, E.SET_COLOR_THEME,
  E.LIST_VSCODE, E.IMPORT_VSCODE, E.GET_LOG, E.GET_CONTRIBUTIONS, E.READ_GRAMMAR, E.GET_THEME, E.ACTIVATE,
  E.EXECUTE_COMMAND, E.PROVIDE, E.RESPOND, E.SET_WORKSPACE_FOLDERS,
] as const

const PROVIDER_KINDS: ProviderKind[] = ['completion', 'hover', 'formatting', 'definition']

function idArg(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9._-]*$/i.test(value.trim())) throw new Error('Invalid extension id')
  return value.trim().toLowerCase()
}

/** fetch through Electron's network stack, so the app's proxy settings apply. */
async function registryFetch(url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) {
  const { net } = await import('electron')
  return net.fetch(url, init)
}

/** Applies text edits to a file that isn't open in an editor. */
async function applyEditsOnDisk(uri: string, edits: SnapshotTextEdit[]): Promise<boolean> {
  const { fileURLToPath } = await import('node:url')
  const { readFile } = await import('node:fs/promises')
  const { overwriteFile } = await import('@nexgile/shared/utils/overwrite')
  if (!uri.startsWith('file:')) return false
  const path = fileURLToPath(uri)
  const original = await readFile(path, 'utf-8')
  const eol = original.includes('\r\n') ? '\r\n' : '\n'
  const lines = original.replace(/\r\n/g, '\n').split('\n')
  const offsetAt = (p: { line: number; character: number }) => {
    let offset = 0
    for (let i = 0; i < Math.min(p.line, lines.length); i++) offset += lines[i]!.length + 1
    return offset + (p.line < lines.length ? Math.min(p.character, lines[p.line]!.length) : 0)
  }
  let text = lines.join('\n')
  const resolved = edits.map(edit => ({ start: offsetAt(edit.range.start), end: offsetAt(edit.range.end), text: edit.newText.replace(/\r\n/g, '\n') }))
  for (const edit of resolved.sort((a, b) => b.start - a.start)) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
  await overwriteFile(path, eol === '\n' ? text : text.replace(/\n/g, eol))
  return true
}

export function registerExtensionsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const service = getExtensionsService()

  service.init({
    stateChanged: state => server.push(E.CHANGED, { to: 'all' }, state),
    contributionsChanged: contributions => server.push(E.CONTRIBUTIONS_CHANGED, { to: 'all' }, contributions),
    windowRequest: (clientId, request) => server.push(E.REQUEST, clientId ? { to: 'client', clientId } : { to: 'all' }, request),
    hostRequest: async (method, params) => {
      const { clipboard, shell } = await import('electron')
      switch (method) {
        // Electron 44 made the main process's clipboard asynchronous (DSK-17)
        case 'readClipboard':
          return await clipboard.readText()
        case 'writeClipboard':
          await clipboard.writeText(String(params[0] ?? ''))
          return null
        case 'openExternal': {
          const url = String(params[0] ?? '')
          if (!/^(https?|mailto):/i.test(url)) return false
          await shell.openExternal(url)
          return true
        }
        case 'updateConfiguration': {
          const { setExtensionConfiguration } = await import('@nexgile/shared/extensions/storage')
          const key = String(params[0])
          setExtensionConfiguration(key, params[1] === null ? undefined : params[1], service.extensionsDir)
          service.configurationChanged([key])
          return null
        }
        case 'applyEditOnDisk': {
          const [uri, edits] = params[0] as [string, SnapshotTextEdit[]]
          return applyEditsOnDisk(uri, edits)
        }
        default:
          throw new Error(`Unknown request ${method}`)
      }
    },
  })

  const changed = async (): Promise<ExtensionsState> => {
    await service.changed()
    return service.getState()
  }

  server.handle(E.GET_STATE, async () => {
    service.reload()
    return service.getState()
  })

  server.handle(E.SEARCH, async (_ctx, query: unknown, offset: unknown): Promise<RegistrySearchResponse> => {
    const { searchRegistry } = await import('@nexgile/shared/extensions/registry')
    const { effectiveRegistryUrl } = await import('@nexgile/shared/extensions/install')
    const { isExtensionAllowed } = await import('@nexgile/shared/extensions/policy')
    service.reload()
    const policy = service.getPolicy()
    const registryUrl = effectiveRegistryUrl(policy, service.extensionsDir)
    const result = await searchRegistry(registryUrl, typeof query === 'string' ? query.trim() : '', {
      size: 20,
      offset: typeof offset === 'number' && offset > 0 ? Math.floor(offset) : 0,
      fetch: registryFetch,
    })
    const installed = new Map(service.getInstalled().map(item => [item.id, item.version]))
    return {
      registryUrl,
      totalSize: result.totalSize,
      extensions: result.extensions.map(item => ({
        ...item,
        ...(installed.has(item.id) ? { installedVersion: installed.get(item.id)! } : {}),
        allowed: isExtensionAllowed(policy, item.id),
      })),
    }
  })

  server.handle(E.INSTALL, async (_ctx, id: unknown, version: unknown) => {
    const { installFromRegistry } = await import('@nexgile/shared/extensions/install')
    service.reload()
    await installFromRegistry(idArg(id), {
      policy: service.getPolicy(),
      dir: service.extensionsDir,
      fetch: registryFetch,
      ...(typeof version === 'string' && version ? { version } : {}),
    })
    return changed()
  })

  server.handle(E.INSTALL_VSIX, async (ctx, path: unknown) => {
    const { readFile } = await import('node:fs/promises')
    const { installVsix } = await import('@nexgile/shared/extensions/storage')
    let file = typeof path === 'string' && path.toLowerCase().endsWith('.vsix') ? path : null
    if (!file) {
      const { BrowserWindow, dialog } = await import('electron')
      const win = (ctx.webContentsId != null ? deps.windowManager?.getWindowByWebContentsId(ctx.webContentsId) : undefined)
        ?? BrowserWindow.getFocusedWindow() ?? undefined
      const options: Electron.OpenDialogOptions = {
        title: 'Install an extension from a VSIX file',
        properties: ['openFile'],
        filters: [{ name: 'VS Code extension', extensions: ['vsix'] }],
      }
      const choice = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      file = choice.filePaths[0] ?? null
      if (choice.canceled || !file) return null
    }
    service.reload()
    installVsix(new Uint8Array(await readFile(file)), { source: 'vsix', policy: service.getPolicy(), dir: service.extensionsDir })
    return changed()
  })

  server.handle(E.UNINSTALL, async (_ctx, id: unknown) => {
    const { uninstallExtension } = await import('@nexgile/shared/extensions/storage')
    uninstallExtension(idArg(id), service.extensionsDir)
    return changed()
  })

  server.handle(E.SET_ENABLED, async (_ctx, id: unknown, enabled: unknown) => {
    const { setExtensionEnabled } = await import('@nexgile/shared/extensions/storage')
    setExtensionEnabled(idArg(id), enabled === true, service.extensionsDir)
    return changed()
  })

  server.handle(E.SET_REGISTRY, async (_ctx, url: unknown) => {
    const { setUserRegistryUrl } = await import('@nexgile/shared/extensions/storage')
    const { normalizeRegistryUrl } = await import('@nexgile/shared/extensions/policy')
    if (service.getPolicy().registryUrl) throw new Error('Your organisation sets the extension registry')
    if (url === null || url === undefined || url === '') {
      setUserRegistryUrl(undefined, service.extensionsDir)
    } else {
      const normalized = normalizeRegistryUrl(url)
      if (!normalized) throw new Error('Enter an http(s) address, e.g. https://open-vsx.org')
      setUserRegistryUrl(normalized, service.extensionsDir)
    }
    service.colorThemeChanged()
    return service.getState()
  })

  server.handle(E.SET_COLOR_THEME, async (_ctx, label: unknown) => {
    const { setEditorColorTheme } = await import('@nexgile/shared/extensions/storage')
    setEditorColorTheme(typeof label === 'string' && label ? label : undefined, service.extensionsDir)
    service.colorThemeChanged()
    return service.getState()
  })

  server.handle(E.LIST_VSCODE, async () => {
    const { findVsCodeExtensions } = await import('@nexgile/shared/extensions/vscode-extensions')
    const { isExtensionAllowed } = await import('@nexgile/shared/extensions/policy')
    const installed = new Map(service.getInstalled().map(item => [item.id, item.version]))
    return findVsCodeExtensions(homedir()).map(item => ({
      ...item,
      ...(installed.has(item.id) ? { installedVersion: installed.get(item.id)! } : {}),
      allowed: isExtensionAllowed(service.getPolicy(), item.id),
    }))
  })

  server.handle(E.IMPORT_VSCODE, async (_ctx, paths: unknown) => {
    const { findVsCodeExtensions } = await import('@nexgile/shared/extensions/vscode-extensions')
    const { installFromFolder } = await import('@nexgile/shared/extensions/storage')
    // Only folders the listing found (never an arbitrary path from the window)
    const known = new Map(findVsCodeExtensions(homedir()).map(item => [item.path, item]))
    const wanted = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string' && known.has(p)) : []
    service.reload()
    const failed: Array<{ id: string; error: string }> = []
    let imported = 0
    for (const path of wanted) {
      try {
        installFromFolder(path, { source: 'vscode', policy: service.getPolicy(), dir: service.extensionsDir })
        imported++
      } catch (error) {
        failed.push({ id: known.get(path)!.id, error: error instanceof Error ? error.message : String(error) })
      }
    }
    return { imported, failed, state: await changed() }
  })

  server.handle(E.GET_LOG, async (_ctx, id: unknown) => service.getLog(typeof id === 'string' ? id : undefined))

  server.handle(E.GET_CONTRIBUTIONS, async (ctx) => {
    service.lastClientId = ctx.clientId
    return service.getContributions()
  })

  server.handle(E.READ_GRAMMAR, async (_ctx, scopeName: unknown) => {
    const { readGrammarFile } = await import('@nexgile/shared/extensions/contributions')
    return typeof scopeName === 'string' ? readGrammarFile(service.getInstalled(), scopeName) : null
  })

  server.handle(E.GET_THEME, async (_ctx, label: unknown) => {
    const { loadMonacoTheme } = await import('@nexgile/shared/extensions/contributions')
    return typeof label === 'string' ? loadMonacoTheme(service.getInstalled(), label) : null
  })

  server.handle(E.ACTIVATE, async (ctx, event: unknown) => {
    if (typeof event !== 'string' || !event) return
    service.lastClientId = ctx.clientId
    await service.activate(event)
  })

  server.handle(E.EXECUTE_COMMAND, async (ctx, command: unknown, args: unknown, editor: unknown) => {
    if (typeof command !== 'string' || !command) throw new Error('Invalid command')
    service.lastClientId = ctx.clientId
    return service.executeCommand(command, Array.isArray(args) ? args : [], (editor ?? undefined) as EditorSnapshot | undefined)
  })

  server.handle(E.PROVIDE, async (ctx, kind: unknown, handle: unknown, ...params: unknown[]) => {
    if (!PROVIDER_KINDS.includes(kind as ProviderKind) || typeof handle !== 'number') throw new Error('Invalid provider request')
    service.lastClientId = ctx.clientId
    return service.provide(kind as ProviderKind, handle, ...params)
  })

  server.handle(E.RESPOND, async (_ctx, id: unknown, answer: unknown) => {
    if (typeof id === 'number') service.respond(id, answer)
  })

  server.handle(E.SET_WORKSPACE_FOLDERS, async (_ctx, folders: unknown) => {
    service.setWorkspaceFolders(Array.isArray(folders) ? folders.filter((f): f is string => typeof f === 'string' && !!f) : [])
  })
}
