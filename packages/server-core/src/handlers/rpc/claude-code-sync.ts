/**
 * Claude Code sync (#65, CW-32): settings, status, "Sync now" and conflict
 * resolution, plus the background service that keeps each workspace with sync
 * on in step with ~/.claude (file watchers on both sides).
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getWorkspaces } from '@nexgile/shared/config/storage'
import {
  ClaudeCodeSyncRegistry,
  type ClaudeCodeSyncContext,
  type ClaudeCodeSyncSettingsPatch,
  type ClaudeCodeSyncSide,
  type ClaudeCodeSyncStatus,
} from '@nexgile/shared/claude-code-sync'
import { loadWorkspaceProjects } from '@nexgile/shared/projects'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { broadcastPluginChanges } from './plugins'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.claudeCodeSync.GET_STATUS,
  RPC_CHANNELS.claudeCodeSync.UPDATE_SETTINGS,
  RPC_CHANNELS.claudeCodeSync.SYNC_NOW,
  RPC_CHANNELS.claudeCodeSync.RESOLVE_CONFLICT,
  RPC_CHANNELS.claudeCodeSync.REVIEW,
] as const

/** Working directories of the workspace's active projects (their skills sync too) */
function projectDirs(workspaceRoot: string): string[] {
  try {
    return loadWorkspaceProjects(workspaceRoot)
      .filter(project => !project.config.archivedAt && project.config.workingDirectory)
      .map(project => project.config.workingDirectory!)
  } catch {
    return []
  }
}

function contextFor(workspaceId: string): ClaudeCodeSyncContext | null {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) return null
  return { workspaceRoot: workspace.rootPath, projectDirs: projectDirs(workspace.rootPath) }
}

let registry: ClaudeCodeSyncRegistry | null = null

/** Stop every workspace's sync watchers (app shutdown) */
export function stopClaudeCodeSync(): void {
  registry?.stopAll()
}

export function registerClaudeCodeSyncHandlers(server: RpcServer, deps: HandlerDeps): void {
  registry?.stopAll()
  const reg = new ClaudeCodeSyncRegistry(contextFor, (workspaceId) => ({
    onStatus: (status) => {
      pushTyped(server, RPC_CHANNELS.claudeCodeSync.CHANGED, { to: 'workspace', workspaceId }, workspaceId, status)
    },
    onSynced: () => {
      const workspace = getWorkspaceByNameOrId(workspaceId)
      if (workspace) broadcastPluginChanges(server, workspace.id, workspace.rootPath)
    },
    log: (message) => deps.platform.logger?.info(message),
  }))
  registry = reg

  const service = (workspaceId: string) => {
    const found = reg.get(workspaceId)
    if (!found) throw new Error('Workspace not found')
    return found
  }

  server.handle(RPC_CHANNELS.claudeCodeSync.GET_STATUS, async (_ctx, workspaceId: string): Promise<ClaudeCodeSyncStatus> => {
    return service(workspaceId).status()
  })

  server.handle(RPC_CHANNELS.claudeCodeSync.UPDATE_SETTINGS, async (_ctx, workspaceId: string, patch: ClaudeCodeSyncSettingsPatch): Promise<ClaudeCodeSyncStatus> => {
    const clean: ClaudeCodeSyncSettingsPatch = {}
    if (typeof patch?.enabled === 'boolean') clean.enabled = patch.enabled
    if (patch?.direction === 'import' || patch?.direction === 'export' || patch?.direction === 'both') clean.direction = patch.direction
    if (typeof patch?.includeProjectSkills === 'boolean') clean.includeProjectSkills = patch.includeProjectSkills
    if (typeof patch?.includeMcpServers === 'boolean') clean.includeMcpServers = patch.includeMcpServers
    const status = await service(workspaceId).updateSettings(clean)
    deps.platform.logger?.info(`CLAUDE_CODE_SYNC: ${workspaceId} settings ${JSON.stringify(status.settings)}`)
    return status
  })

  server.handle(RPC_CHANNELS.claudeCodeSync.SYNC_NOW, async (_ctx, workspaceId: string): Promise<ClaudeCodeSyncStatus> => {
    const svc = service(workspaceId)
    await svc.syncNow()
    return svc.status()
  })

  server.handle(RPC_CHANNELS.claudeCodeSync.RESOLVE_CONFLICT, async (_ctx, workspaceId: string, key: string, keep: ClaudeCodeSyncSide): Promise<ClaudeCodeSyncStatus> => {
    if (typeof key !== 'string' || (keep !== 'claude' && keep !== 'nexgile')) throw new Error('Invalid conflict resolution')
    return service(workspaceId).resolveConflict(key, keep)
  })

  // Install anyway / Cancel for a Claude Code item the security scan held back (#66)
  server.handle(RPC_CHANNELS.claudeCodeSync.REVIEW, async (_ctx, workspaceId: string, key: string, decision: 'accept' | 'decline', contentHash: string): Promise<ClaudeCodeSyncStatus> => {
    if (typeof key !== 'string' || (decision !== 'accept' && decision !== 'decline') || typeof contentHash !== 'string') {
      throw new Error('Invalid review decision')
    }
    const status = await service(workspaceId).reviewItem(key, decision, contentHash)
    deps.platform.logger?.info(`CLAUDE_CODE_SYNC: ${workspaceId} review ${key} → ${decision}`)
    return status
  })

  // Resume sync for workspaces that have it on, off the startup path
  const timer = setTimeout(() => {
    try {
      reg.startEnabled(getWorkspaces().map(w => w.id))
    } catch (e) {
      deps.platform.logger?.warn?.(`CLAUDE_CODE_SYNC: could not start: ${e instanceof Error ? e.message : String(e)}`)
    }
  }, 1500)
  timer.unref?.()
}
