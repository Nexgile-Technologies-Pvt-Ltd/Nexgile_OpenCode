/**
 * Plugin packages (#62): list, install, customize, uninstall, and the `/`
 * invocation API (list what can run, resolve `/plugin:command`).
 */

import { existsSync } from 'fs'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import {
  checkPluginUpdates,
  getPluginPath,
  installPluginFromArchive,
  installPluginFromFolder,
  installPluginFromGit,
  invalidatePluginsCache,
  isValidPluginName,
  MAX_PLUGIN_ARCHIVE_BYTES,
  updatePlugin,
  type PluginUpdateStatus,
  listSlashInvocations,
  loadInstalledPlugin,
  loadInstalledPlugins,
  resolveSlashInvocation,
  setPluginEnabled,
  uninstallPlugin,
  updatePluginCustomization,
  validatePluginDir,
  type LoadedPlugin,
  type PluginCustomizationPatch,
  type PluginInstallResult,
  type PluginValidationResult,
  type SlashInvocation,
  type SlashInvocationResolution,
} from '@nexgile/shared/plugins'
import { loadAllSkills } from '@nexgile/shared/skills'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.plugins.LIST,
  RPC_CHANNELS.plugins.GET,
  RPC_CHANNELS.plugins.INSTALL_FROM_FOLDER,
  RPC_CHANNELS.plugins.UNINSTALL,
  RPC_CHANNELS.plugins.SET_ENABLED,
  RPC_CHANNELS.plugins.UPDATE_CUSTOMIZATION,
  RPC_CHANNELS.plugins.VALIDATE,
  RPC_CHANNELS.plugins.LIST_INVOCATIONS,
  RPC_CHANNELS.plugins.RESOLVE_INVOCATION,
  RPC_CHANNELS.plugins.OPEN_FOLDER,
  RPC_CHANNELS.plugins.INSTALL_FROM_GIT,
  RPC_CHANNELS.plugins.INSTALL_FROM_ARCHIVE,
  RPC_CHANNELS.plugins.CHECK_UPDATES,
  RPC_CHANNELS.plugins.UPDATE,
] as const

function requireWorkspace(workspaceId: string) {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error('Workspace not found')
  return workspace
}

/** A working directory the caller passed, if it exists on this machine (project-level skills) */
function existingDir(path?: string): string | undefined {
  return path && existsSync(path) ? path : undefined
}

/**
 * Tell clients that plugins changed. Skills and sources come along because a
 * plugin's skills and sources appear in those lists too.
 */
export function broadcastPluginChanges(server: RpcServer, workspaceId: string, workspaceRoot: string): void {
  const target = { to: 'workspace' as const, workspaceId }
  pushTyped(server, RPC_CHANNELS.plugins.CHANGED, target, workspaceId, loadInstalledPlugins(workspaceRoot))
  pushTyped(server, RPC_CHANNELS.skills.CHANGED, target, workspaceId, loadAllSkills(workspaceRoot))
  pushTyped(server, RPC_CHANNELS.sources.CHANGED, target, workspaceId, loadWorkspaceSources(workspaceRoot))
}

export function registerPluginsHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.plugins.LIST, async (_ctx, workspaceId: string): Promise<LoadedPlugin[]> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return []
    return loadInstalledPlugins(workspace.rootPath)
  })

  server.handle(RPC_CHANNELS.plugins.GET, async (_ctx, workspaceId: string, name: string): Promise<LoadedPlugin | null> => {
    const workspace = requireWorkspace(workspaceId)
    return loadInstalledPlugin(workspace.rootPath, name)
  })

  server.handle(RPC_CHANNELS.plugins.INSTALL_FROM_FOLDER, async (_ctx, workspaceId: string, folderPath: string): Promise<PluginInstallResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof folderPath !== 'string' || !folderPath.trim()) {
      return { success: false, error: 'No folder given', issues: [] }
    }
    const result = await installPluginFromFolder(workspace.rootPath, folderPath.trim())
    deps.platform.logger?.info(`PLUGINS_INSTALL: ${folderPath} → ${result.success ? result.plugin?.name : result.error}`)
    if (result.success) broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    return result
  })

  server.handle(RPC_CHANNELS.plugins.UNINSTALL, async (_ctx, workspaceId: string, name: string) => {
    const workspace = requireWorkspace(workspaceId)
    const result = uninstallPlugin(workspace.rootPath, name)
    deps.platform.logger?.info(`PLUGINS_UNINSTALL: ${name} (sources removed: ${result.removedSources.join(', ') || 'none'})`)
    broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    return result
  })

  server.handle(RPC_CHANNELS.plugins.SET_ENABLED, async (_ctx, workspaceId: string, name: string, enabled: boolean) => {
    const workspace = requireWorkspace(workspaceId)
    const plugin = setPluginEnabled(workspace.rootPath, name, !!enabled)
    broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    return plugin
  })

  server.handle(RPC_CHANNELS.plugins.UPDATE_CUSTOMIZATION, async (_ctx, workspaceId: string, name: string, patch: PluginCustomizationPatch) => {
    const workspace = requireWorkspace(workspaceId)
    const plugin = updatePluginCustomization(workspace.rootPath, name, patch ?? {})
    broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    return plugin
  })

  server.handle(RPC_CHANNELS.plugins.VALIDATE, async (_ctx, workspaceId: string, name: string): Promise<PluginValidationResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (!isValidPluginName(name)) return { valid: false, issues: [{ severity: 'error', file: '.', message: `Invalid plugin name "${name}"` }] }
    return validatePluginDir(getPluginPath(workspace.rootPath, name))
  })

  server.handle(RPC_CHANNELS.plugins.LIST_INVOCATIONS, async (_ctx, workspaceId: string, workingDirectory?: string): Promise<SlashInvocation[]> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return []
    return listSlashInvocations(loadInstalledPlugins(workspace.rootPath), loadAllSkills(workspace.rootPath, existingDir(workingDirectory)))
  })

  server.handle(RPC_CHANNELS.plugins.RESOLVE_INVOCATION, async (_ctx, workspaceId: string, text: string, workingDirectory?: string): Promise<SlashInvocationResolution | null> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace || typeof text !== 'string') return null
    return resolveSlashInvocation(text, loadInstalledPlugins(workspace.rootPath), loadAllSkills(workspace.rootPath, existingDir(workingDirectory)))
  })

  server.handle(RPC_CHANNELS.plugins.OPEN_FOLDER, async (_ctx, workspaceId: string, name: string) => {
    const workspace = requireWorkspace(workspaceId)
    if (workspace.remoteServer) throw new Error('Show in Finder is not available for remote workspaces')
    if (!isValidPluginName(name)) throw new Error('Invalid plugin name')
    await deps.platform.showItemInFolder?.(getPluginPath(workspace.rootPath, name))
  })

  server.handle(RPC_CHANNELS.plugins.INSTALL_FROM_GIT, async (_ctx, workspaceId: string, url: string, options?: { ref?: string; path?: string }): Promise<PluginInstallResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof url !== 'string' || !url.trim()) return { success: false, error: 'No repository URL given', issues: [] }
    const ref = typeof options?.ref === 'string' && options.ref.trim() ? options.ref.trim() : undefined
    const path = typeof options?.path === 'string' && options.path.trim() ? options.path.trim() : undefined
    const result = await installPluginFromGit(workspace.rootPath, { url: url.trim(), ref, path })
    deps.platform.logger?.info(`PLUGINS_INSTALL_GIT: ${url} → ${result.success ? result.plugin?.name : result.error}`)
    if (result.success) broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    return result
  })

  server.handle(RPC_CHANNELS.plugins.INSTALL_FROM_ARCHIVE, async (_ctx, workspaceId: string, fileName: string, base64: string): Promise<PluginInstallResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof fileName !== 'string' || typeof base64 !== 'string') return { success: false, error: 'No file given', issues: [] }
    if (base64.length > Math.ceil(MAX_PLUGIN_ARCHIVE_BYTES / 3) * 4 + 4) {
      return { success: false, error: `The file is larger than ${MAX_PLUGIN_ARCHIVE_BYTES / 1024 / 1024} MB`, issues: [] }
    }
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'))
    const result = await installPluginFromArchive(workspace.rootPath, fileName, bytes)
    deps.platform.logger?.info(`PLUGINS_INSTALL_UPLOAD: ${fileName} → ${result.success ? result.plugin?.name : result.error}`)
    if (result.success) broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    return result
  })

  server.handle(RPC_CHANNELS.plugins.CHECK_UPDATES, async (_ctx, workspaceId: string, names?: string[]): Promise<PluginUpdateStatus[]> => {
    const workspace = requireWorkspace(workspaceId)
    const results = await checkPluginUpdates(workspace.rootPath, Array.isArray(names) ? names.filter(isValidPluginName) : undefined)
    invalidatePluginsCache(workspace.rootPath)
    pushTyped(server, RPC_CHANNELS.plugins.CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id, loadInstalledPlugins(workspace.rootPath))
    return results
  })

  server.handle(RPC_CHANNELS.plugins.UPDATE, async (_ctx, workspaceId: string, name: string): Promise<PluginInstallResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (!isValidPluginName(name)) return { success: false, error: `Invalid plugin name "${name}"`, issues: [] }
    const result = await updatePlugin(workspace.rootPath, name)
    deps.platform.logger?.info(`PLUGINS_UPDATE: ${name} → ${result.success ? 'ok' : result.error}`)
    if (result.success) broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    return result
  })
}
