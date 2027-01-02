/**
 * Plugin packages (#62): list, install, customize, uninstall, and the `/`
 * invocation API (list what can run, resolve `/plugin:command`).
 */

import { existsSync } from 'fs'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getRunSlashCommandEnabled, getWorkspaceByNameOrId, isFolderTrusted, setRunSlashCommandEnabled } from '@nexgile/shared/config'
import {
  approvePluginReview,
  checkPluginUpdates,
  getPluginPath,
  installPluginFromArchive,
  installFromList,
  installPackageFromFolder,
  installPluginFromGit,
  invalidatePluginsCache,
  isValidPluginName,
  MAX_PLUGIN_ARCHIVE_BYTES,
  updatePlugin,
  type PluginUpdateStatus,
  listSlashInvocations,
  loadInstalledPlugin,
  loadInstalledPlugins,
  organizationPlugins,
  resolveSlashInvocation,
  setPluginEnabled,
  uninstallPlugin,
  updatePluginCustomization,
  validatePluginDir,
  type LoadedPlugin,
  type OrganizationPlugins,
  type PluginCustomizationPatch,
  type PluginInstallResult,
  type PluginValidationResult,
  type SlashInvocation,
  type SlashInvocationResolution,
} from '@nexgile/shared/plugins'
import { annotateSkillOverrides, isSkillRunnable, loadAllSkills, loadNestedSkills, skillOverrideResolver } from '@nexgile/shared/skills'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { commandFileInfo, createCommandFile, deleteCommandFile, discoverCommandFiles, type CreateCommandFileRequest, type CreateCommandFileResult, type DeleteCommandFileResult } from '@nexgile/shared/slash-commands/commands'
import type { SlashCommandsSettingsView } from '@nexgile/shared/slash-commands/command-names'
import { commandProjectRoot } from '../../sessions/session-manager/slash-command-files'
import { watchCommandFolders } from './command-file-watcher'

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
  RPC_CHANNELS.plugins.COMMANDS_LIST,
  RPC_CHANNELS.plugins.COMMANDS_CREATE,
  RPC_CHANNELS.plugins.COMMANDS_DELETE,
  RPC_CHANNELS.plugins.COMMANDS_SET_RUN_SLASH_COMMAND,
  RPC_CHANNELS.plugins.OPEN_FOLDER,
  RPC_CHANNELS.plugins.INSTALL_FROM_GIT,
  RPC_CHANNELS.plugins.INSTALL_FROM_ARCHIVE,
  RPC_CHANNELS.plugins.CHECK_UPDATES,
  RPC_CHANNELS.plugins.UPDATE,
  RPC_CHANNELS.plugins.APPROVE_REVIEW,
  RPC_CHANNELS.plugins.LIST_OF_ORGANIZATION,
  RPC_CHANNELS.plugins.INSTALL_FROM_ORGANIZATION,
] as const

/** Options an install call can carry: the content hash of a scan the user accepted (#66) */
interface ReviewOptions {
  acceptScan?: string
}

function acceptedScan(options?: ReviewOptions): { acceptScan?: string } {
  return typeof options?.acceptScan === 'string' && options.acceptScan ? { acceptScan: options.acceptScan } : {}
}

function describeResult(result: PluginInstallResult): string {
  if (result.success) return result.kind === 'skill' ? `skill ${result.skill?.slug}` : `${result.plugin?.name}`
  if (result.needsReview) return `needs review (${result.scan?.verdict})`
  return result.error ?? 'failed'
}

function requireWorkspace(workspaceId: string) {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error('Workspace not found')
  return workspace
}

/** The skills `/name` can run: every one but those Off in Settings → Skills (SKL-05). */
function runnableSkills(workspaceRoot: string, workingDirectory?: string) {
  const stateOf = skillOverrideResolver(workspaceRoot)
  const projectRoot = existingDir(workingDirectory)
  // Subfolders' skills (SKL-06) too: listed under their folder, run as `/scope:name`
  return [...loadAllSkills(workspaceRoot, projectRoot), ...loadNestedSkills(projectRoot).skills]
    .filter(skill => isSkillRunnable(stateOf(skill.slug)))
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
  pushTyped(server, RPC_CHANNELS.skills.CHANGED, target, workspaceId, annotateSkillOverrides(loadAllSkills(workspaceRoot), workspaceRoot))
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

  server.handle(RPC_CHANNELS.plugins.INSTALL_FROM_FOLDER, async (_ctx, workspaceId: string, folderPath: string, options?: ReviewOptions): Promise<PluginInstallResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof folderPath !== 'string' || !folderPath.trim()) {
      return { success: false, error: 'No folder given', issues: [] }
    }
    const result = await installPackageFromFolder(workspace.rootPath, folderPath.trim(), acceptedScan(options))
    deps.platform.logger?.info(`PLUGINS_INSTALL: ${folderPath} → ${describeResult(result)}`)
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
    // Command files (MSH-10): project folders only when trusted (unused ones are listed with the reason)
    const projectRoot = commandProjectRoot(workspace.rootPath, existingDir(workingDirectory))
    const commandFiles = discoverCommandFiles({ projectRoot })
    watchCommandFolders(workspace.id, projectRoot, () => {
      pushTyped(server, RPC_CHANNELS.plugins.COMMAND_FILES_CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id)
    })
    return listSlashInvocations(loadInstalledPlugins(workspace.rootPath), runnableSkills(workspace.rootPath, workingDirectory), commandFiles)
  })

  // Settings → Slash Commands (MSH-11): list, create and delete command files
  const commandFilesChanged = (workspaceId: string) =>
    pushTyped(server, RPC_CHANNELS.plugins.COMMAND_FILES_CHANGED, { to: 'workspace', workspaceId }, workspaceId)

  server.handle(RPC_CHANNELS.plugins.COMMANDS_LIST, async (_ctx, workspaceId: string, workingDirectory?: string): Promise<SlashCommandsSettingsView> => {
    const workspace = requireWorkspace(workspaceId)
    const projectRoot = commandProjectRoot(workspace.rootPath, existingDir(workingDirectory))
    // The same watch the `/` menu sets up: an edit outside the app lists the files again
    watchCommandFolders(workspace.id, projectRoot, () => commandFilesChanged(workspace.id))
    return {
      folder: projectRoot,
      folderTrusted: projectRoot ? isFolderTrusted(projectRoot) : false,
      files: discoverCommandFiles({ projectRoot }).map(commandFileInfo),
      runSlashCommand: getRunSlashCommandEnabled(),
    }
  })

  server.handle(RPC_CHANNELS.plugins.COMMANDS_CREATE, async (_ctx, workspaceId: string, workingDirectory: string | undefined, request: CreateCommandFileRequest): Promise<CreateCommandFileResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (!request || typeof request.name !== 'string') throw new Error('A command needs a name')
    const projectRoot = commandProjectRoot(workspace.rootPath, existingDir(workingDirectory))
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
    const { listCustomAgentCommandIds } = await import('@nexgile/shared/custom-agents')
    const result = createCommandFile({
      agentIds: listCustomAgentCommandIds({ projectRoot: projectRoot ?? workspace.rootPath }),
      name: request.name,
      scope: request.scope === 'project' ? 'project' : 'global',
      projectRoot,
      description: text(request.description),
      argumentHint: text(request.argumentHint),
      mode: text(request.mode),
    })
    deps.platform.logger?.info(`COMMANDS_CREATE: ${result.ok ? result.path : `refused (${result.error.code})`}`)
    if (result.ok) {
      // At once, not when the watcher notices: the folder may not have existed (nothing watched it)
      watchCommandFolders(workspace.id, projectRoot, () => commandFilesChanged(workspace.id))
      commandFilesChanged(workspace.id)
    }
    return result
  })

  server.handle(RPC_CHANNELS.plugins.COMMANDS_DELETE, async (_ctx, workspaceId: string, workingDirectory: string | undefined, path: string): Promise<DeleteCommandFileResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof path !== 'string' || !path) throw new Error('No command file given')
    const projectRoot = commandProjectRoot(workspace.rootPath, existingDir(workingDirectory))
    const result = deleteCommandFile({ path, projectRoot })
    deps.platform.logger?.info(`COMMANDS_DELETE: ${path} → ${result.ok ? 'deleted' : result.error}`)
    // The list again, whatever happened: the row goes, or a stale one is corrected
    commandFilesChanged(workspace.id)
    return result
  })

  server.handle(RPC_CHANNELS.plugins.COMMANDS_SET_RUN_SLASH_COMMAND, async (_ctx, enabled: boolean) => {
    setRunSlashCommandEnabled(enabled === true)
  })

  server.handle(RPC_CHANNELS.plugins.RESOLVE_INVOCATION, async (_ctx, workspaceId: string, text: string, workingDirectory?: string): Promise<SlashInvocationResolution | null> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace || typeof text !== 'string') return null
    return resolveSlashInvocation(text, loadInstalledPlugins(workspace.rootPath), runnableSkills(workspace.rootPath, workingDirectory))
  })

  server.handle(RPC_CHANNELS.plugins.OPEN_FOLDER, async (_ctx, workspaceId: string, name: string) => {
    const workspace = requireWorkspace(workspaceId)
    if (!isValidPluginName(name)) throw new Error('Invalid plugin name')
    await deps.platform.showItemInFolder?.(getPluginPath(workspace.rootPath, name))
  })

  server.handle(RPC_CHANNELS.plugins.INSTALL_FROM_GIT, async (_ctx, workspaceId: string, url: string, options?: { ref?: string; path?: string } & ReviewOptions): Promise<PluginInstallResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof url !== 'string' || !url.trim()) return { success: false, error: 'No repository URL given', issues: [] }
    const ref = typeof options?.ref === 'string' && options.ref.trim() ? options.ref.trim() : undefined
    const path = typeof options?.path === 'string' && options.path.trim() ? options.path.trim() : undefined
    const result = await installPluginFromGit(workspace.rootPath, { url: url.trim(), ref, path }, acceptedScan(options))
    deps.platform.logger?.info(`PLUGINS_INSTALL_GIT: ${url} → ${describeResult(result)}`)
    if (result.success) broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    return result
  })

  server.handle(RPC_CHANNELS.plugins.INSTALL_FROM_ARCHIVE, async (_ctx, workspaceId: string, fileName: string, base64: string, options?: ReviewOptions): Promise<PluginInstallResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof fileName !== 'string' || typeof base64 !== 'string') return { success: false, error: 'No file given', issues: [] }
    if (base64.length > Math.ceil(MAX_PLUGIN_ARCHIVE_BYTES / 3) * 4 + 4) {
      return { success: false, error: `The file is larger than ${MAX_PLUGIN_ARCHIVE_BYTES / 1024 / 1024} MB`, issues: [] }
    }
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'))
    const result = await installPluginFromArchive(workspace.rootPath, fileName, bytes, acceptedScan(options))
    deps.platform.logger?.info(`PLUGINS_INSTALL_UPLOAD: ${fileName} → ${describeResult(result)}`)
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

  server.handle(RPC_CHANNELS.plugins.UPDATE, async (_ctx, workspaceId: string, name: string, options?: ReviewOptions): Promise<PluginInstallResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (!isValidPluginName(name)) return { success: false, error: `Invalid plugin name "${name}"`, issues: [] }
    const result = await updatePlugin(workspace.rootPath, name, acceptedScan(options))
    deps.platform.logger?.info(`PLUGINS_UPDATE: ${name} → ${describeResult(result)}`)
    if (result.success) broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    return result
  })

  // CTL-14: the list of the organisation
  server.handle(RPC_CHANNELS.plugins.LIST_OF_ORGANIZATION, async (_ctx, workspaceId: string): Promise<OrganizationPlugins | null> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    return workspace ? organizationPlugins(workspace.rootPath) : null
  })

  server.handle(RPC_CHANNELS.plugins.INSTALL_FROM_ORGANIZATION, async (_ctx, workspaceId: string, name: string, options?: { overwrite?: boolean }): Promise<PluginInstallResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (!isValidPluginName(name)) return { success: false, error: `Invalid plugin name "${name}"`, issues: [] }
    const result = await installFromList(workspace.rootPath, name, { overwrite: options?.overwrite === true })
    deps.platform.logger?.info(`PLUGINS_INSTALL_LISTED: ${name} → ${describeResult(result)}`)
    if (result.success) broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    return result
  })

  // A plugin the agent registered with scan findings stays off until the user reviews them (#66)
  server.handle(RPC_CHANNELS.plugins.APPROVE_REVIEW, async (_ctx, workspaceId: string, name: string, contentHash: string): Promise<LoadedPlugin> => {
    const workspace = requireWorkspace(workspaceId)
    if (!isValidPluginName(name)) throw new Error(`Invalid plugin name "${name}"`)
    if (typeof contentHash !== 'string' || !contentHash) throw new Error('No scan to approve')
    try {
      const plugin = approvePluginReview(workspace.rootPath, name, contentHash)
      deps.platform.logger?.info(`PLUGINS_APPROVE_REVIEW: ${name}`)
      return plugin
    } finally {
      broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    }
  })
}
