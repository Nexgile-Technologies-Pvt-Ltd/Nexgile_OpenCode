/**
 * Workspace config watching: external session metadata, source/skill/label reloads and change broadcasts.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import {
  getSessionPath as getSessionStoragePath,
  sessionPersistenceQueue,
  getHeaderMetadataSignature,
  type SessionHeader,
} from '@nexgile/shared/sessions'
import { loadWorkspaceSources, loadAllSources, isSourceUsable, type LoadedSource } from '@nexgile/shared/sources'
import { ConfigWatcher, type ConfigWatcherCallbacks } from '@nexgile/shared/config'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { annotateSkillOverrides, loadAllSkills } from '@nexgile/shared/skills'
import { getWorkspaceByNameOrId, getWorkspaces } from '@nexgile/shared/config'
import { loadInstalledPlugins, type LoadedPlugin } from '@nexgile/shared/plugins'
import { syncMcpJsonSources } from '@nexgile/shared/mcp-config'
import { AutomationSystem } from '@nexgile/shared/automations'
import { createHookClaim } from '@nexgile/shared/hooks'
import { sessionLog } from './runtime'
import { buildServersFromSources, sourcesForSession } from './source-servers'
import { sourceTurnOf } from './own-sign-ins'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'
import { sourcesOnForSession } from './project-tools'

/**
 * Apply external session header metadata to in-memory state and emit UI events.
 * Returns true if any in-memory metadata field changed.
 */
export function applyExternalSessionMetadata(this: SessionManager, managed: ManagedSession, header: SessionHeader): boolean {
  const sessionId = managed.id
  let changed = false

  // Labels (canonical form: a stale writer's `bug::Bug` must not resurface)
  const headerLabels = this.canonicalLabels(managed.workspace.rootPath, header.labels)
  const oldLabels = JSON.stringify(managed.labels ?? [])
  const newLabels = JSON.stringify(headerLabels ?? [])
  if (oldLabels !== newLabels) {
    managed.labels = headerLabels
    this.sendEvent({ type: 'labels_changed', sessionId, labels: headerLabels ?? [] }, managed.workspace.id)
    changed = true
  }

  // Flagged
  if ((managed.isFlagged ?? false) !== (header.isFlagged ?? false)) {
    managed.isFlagged = header.isFlagged ?? false
    this.sendEvent(
      { type: header.isFlagged ? 'session_flagged' : 'session_unflagged', sessionId },
      managed.workspace.id
    )
    changed = true
  }

  // Session status
  if (managed.sessionStatus !== header.sessionStatus) {
    managed.sessionStatus = header.sessionStatus
    this.sendEvent({ type: 'session_status_changed', sessionId, sessionStatus: header.sessionStatus ?? '' }, managed.workspace.id)
    changed = true
  }

  // Name
  if (managed.name !== header.name) {
    managed.name = header.name
    this.sendEvent({ type: 'name_changed', sessionId, name: header.name }, managed.workspace.id)
    changed = true
  }

  // Project binding (no dedicated event today — handled via metaChanged broadcast)
  if (managed.projectId !== header.projectId) {
    managed.projectId = header.projectId
    changed = true
  }

  if (managed.projectOverride !== header.projectOverride) {
    managed.projectOverride = header.projectOverride
    changed = true
  }

  // Kanban column (mutable via drag; reconcile external/multi-window changes)
  if (managed.kanbanColumn !== header.kanbanColumn) {
    managed.kanbanColumn = header.kanbanColumn
    changed = true
  }

  if (changed) {
    sessionLog.info(`External metadata change detected for session ${sessionId}`)

    // Prevent stale pending writes from reverting externally-updated metadata.
    sessionPersistenceQueue.cancel(sessionId)
    this.persistSession(managed)
  }

  return changed
}

/**
 * Set up ConfigWatcher for a workspace to broadcast live updates
 * (sources added/removed, guide.md changes, etc.)
 * Called eagerly at boot for all workspaces (automations/scheduler) and
 * on client connect (GET_WORKSPACE / SWITCH_WORKSPACE).
 * Idempotent — returns immediately if already watching.
 * workspaceId must be the global config ID (what the renderer knows).
 */
export function setupConfigWatcher(this: SessionManager, workspaceRootPath: string, workspaceId: string): void {
  // Check if already watching this workspace
  if (this.configWatchers.has(workspaceRootPath)) {
    return // Already watching this workspace
  }

  sessionLog.info(`Setting up ConfigWatcher for workspace: ${workspaceId} (${workspaceRootPath})`)

  // User and workspace mcp.json (#69): their servers are workspace sources; sync now and on change.
  const syncMcpJson = () => {
    try {
      const result = syncMcpJsonSources(workspaceRootPath)
      for (const error of result.errors) sessionLog.warn(`mcp.json: ${error}`)
      if (result.changed) {
        sessionLog.info(`mcp.json sources synced in ${workspaceId}: +${result.created.length} ~${result.updated.length} -${result.removed.length}`)
        this.broadcastSourcesChanged(workspaceId, loadWorkspaceSources(workspaceRootPath))
        void this.reloadSourcesForWorkspace(workspaceRootPath).catch(() => {})  // it has said which chat
      }
    } catch (error) {
      sessionLog.error(`mcp.json sync failed in ${workspaceId}:`, error)
    }
  }

  const callbacks: ConfigWatcherCallbacks = {
    // hooks.json ConfigChange (MSH-12): every open session of the workspace is asked; one refusal holds the change.
    // One claim for all of them: each hook (global, or a project's) runs once per change, in the
    // first session that has it, however many chats are open (hooks finding 9).
    confirmConfigChange: async (source, file) => {
      const asks: Promise<boolean>[] = []
      const claimHook = createHookClaim()
      for (const [, managed] of this.sessions) {
        if (managed.workspace.rootPath !== workspaceRootPath || !managed.agent?.confirmConfigChange) continue
        asks.push(managed.agent.confirmConfigChange(source, file, { claimHook }).catch(() => true))
      }
      const answers = await Promise.all(asks)
      return answers.every(Boolean)
    },
    onMcpConfigChange: () => syncMcpJson(),
    onSourcesListChange: async (sources: LoadedSource[]) => {
      sessionLog.info(`Sources list changed in ${workspaceRootPath} (${sources.length} sources)`)
      this.broadcastSourcesChanged(workspaceId, sources)
      await this.reloadSourcesForWorkspace(workspaceRootPath)
    },
    onSourceChange: async (slug: string, source: LoadedSource | null) => {
      sessionLog.info(`Source '${slug}' changed:`, source ? 'updated' : 'deleted')
      const sources = loadWorkspaceSources(workspaceRootPath)
      this.broadcastSourcesChanged(workspaceId, sources)
      await this.reloadSourcesForWorkspace(workspaceRootPath)
    },
    onSourceGuideChange: (sourceSlug: string) => {
      sessionLog.info(`Source guide changed: ${sourceSlug}`)
      // Broadcast the updated sources list so sidebar picks up guide changes
      // Note: Guide changes don't require session source reload (no server changes)
      const sources = loadWorkspaceSources(workspaceRootPath)
      this.broadcastSourcesChanged(workspaceId, sources)
    },
    onStatusConfigChange: () => {
      sessionLog.info(`Status config changed in ${workspaceId}`)
      this.broadcastStatusesChanged(workspaceId)
    },
    onStatusIconChange: (_workspaceId: string, iconFilename: string) => {
      sessionLog.info(`Status icon changed: ${iconFilename} in ${workspaceId}`)
      this.broadcastStatusesChanged(workspaceId)
    },
    onLabelConfigChange: () => {
      sessionLog.info(`Label config changed in ${workspaceId}`)
      this.broadcastLabelsChanged(workspaceId)
      // Emit LabelConfigChange event via AutomationSystem
      const automationSystem = this.automationSystems.get(workspaceRootPath)
      if (automationSystem) {
        automationSystem.emitLabelConfigChange().catch((error) => {
          sessionLog.error(`[Automations] Failed to emit LabelConfigChange:`, error)
        })
      }
    },
    onAutomationsConfigChange: () => {
      sessionLog.info(`Automations config changed in ${workspaceId}`)
      // Reload automations config via AutomationSystem
      const automationSystem = this.automationSystems.get(workspaceRootPath)
      if (automationSystem) {
        const result = automationSystem.reloadConfig()
        if (!result.success) {
          sessionLog.error(`Failed to reload automations for workspace ${workspaceId}:`, result.errors)
        } else if (result.errors.length > 0) {
          // Loaded; only these entries were skipped (invalid) or will never fire.
          sessionLog.warn(`Reloaded ${result.automationCount} automations for workspace ${workspaceId}; some will not run:`, result.errors)
        } else {
          sessionLog.info(`Reloaded ${result.automationCount} automations for workspace ${workspaceId}`)
        }
      }
      void this.syncTaskLimits({ id: workspaceId, rootPath: workspaceRootPath })
      // Notify renderer to re-read automations.json
      this.broadcastAutomationsChanged(workspaceId)
    },
    // An open automation page shows the run that just ended, whatever started it
    onAutomationsHistoryChange: () => this.broadcastAutomationsChanged(workspaceId),
    onPagesListChange: (pages) => {
      sessionLog.info(`Pages changed in ${workspaceId} (${pages.length} pages)`)
      // Rebuild the synthetic page-refresh cron matchers (page.json is the
      // completion marker, so this also fires after every refresh run)
      this.automationSystems.get(workspaceRootPath)?.reloadPageRefreshMatchers()
      this.broadcastPagesChanged(workspaceId, pages)
    },
    onLlmConnectionsChange: () => {
      sessionLog.info(`LLM connections changed in ${workspaceId}`)
      this.broadcastLlmConnectionsChanged()
    },
    onAppThemeChange: (theme) => {
      sessionLog.info(`App theme changed`)
      this.broadcastAppThemeChanged(theme)
    },
    onDefaultPermissionsChange: () => {
      sessionLog.info('Default permissions changed')
      this.broadcastDefaultPermissionsChanged()
    },
    onWorkspacePermissionsChange: () => {
      sessionLog.info(`Workspace permissions changed in ${workspaceId}`)
      this.broadcastWorkspacePermissionsChanged(workspaceId)
    },
    onPluginsChange: () => {
      sessionLog.info(`Plugins changed in ${workspaceRootPath}`)
      this.broadcastPluginsChanged(workspaceId, loadInstalledPlugins(workspaceRootPath))
    },
    onSkillsListChange: async (skills) => {
      sessionLog.info(`Skills list changed in ${workspaceRootPath} (${skills.length} skills)`)
      this.broadcastSkillsChanged(workspaceId, skills)
    },
    onSkillChange: async (slug, skill) => {
      sessionLog.info(`Skill '${slug}' changed:`, skill ? 'updated' : 'deleted')
      // Broadcast updated list to UI
      const { loadAllSkills } = await import('@nexgile/shared/skills')
      const skills = loadAllSkills(workspaceRootPath)
      this.broadcastSkillsChanged(workspaceId, skills)
    },

    // Session metadata changes (edits to session.jsonl headers).
    // Detects changes from both internal writes (self) and external sources
    // (other instances, scripts, manual edits).
    onSessionMetadataChange: (sessionId, header) => {
      const managed = this.sessions.get(sessionId)
      if (!managed) return

      // Check if this is our own write echoing back via fs.watch().
      // Self-writes don't need in-memory sync (already up to date), but
      // still need to notify the automation system for event matching.
      // Ours too: the header a write still in flight is replacing (the watcher's
      // delayed read of our previous write can land inside the next one).
      const incomingSignature = getHeaderMetadataSignature(header)
      const isSelfWrite = sessionPersistenceQueue.isOwnSignature(sessionId, incomingSignature)

      // For external writes: sync in-memory state + emit UI events.
      // Skip for self-writes to avoid feedback loops (especially on Windows
      // where fs.watch fires aggressively: unlink + rename = 2+ events).
      if (!isSelfWrite) {
        // Defer external metadata application when:
        // 1. Session is actively processing (agent running), OR
        // 2. Session was just written programmatically (set_session_status/labels tool)
        //    — fs.watch fires during atomic write (unlink+rename) and can read stale data
        const hasWriteGuard = managed._metadataWriteGuardUntil && Date.now() < managed._metadataWriteGuardUntil
        if (managed.isProcessing || hasWriteGuard) {
          managed.pendingExternalMetadata = header
          if (hasWriteGuard) {
            sessionLog.info(`Deferred external metadata update for session ${sessionId} (recent programmatic write)`)
          } else {
            sessionLog.info(`Deferred external metadata update for session ${sessionId} (processing active)`)
          }
        } else {
          this.applyExternalSessionMetadata(managed, header)
        }
      }

      // Always notify automation system — it does its own diffing and needs
      // to see both self-writes and external changes for event matching.
      const automationSystem = this.automationSystems.get(managed.workspace.rootPath)
      if (automationSystem) {
        automationSystem.updateSessionMetadata(sessionId, {
          permissionMode: header.permissionMode,
          labels: this.canonicalLabels(managed.workspace.rootPath, header.labels),
          isFlagged: header.isFlagged,
          sessionStatus: header.sessionStatus,
          sessionName: header.name,
        }).catch((error) => {
          sessionLog.error(`[Automations] Failed to update session metadata:`, error)
        })
      }
    },
  }

  const watcher = new ConfigWatcher(workspaceRootPath, callbacks)
  watcher.start()
  this.configWatchers.set(workspaceRootPath, watcher)
  syncMcpJson()

  // Initialize AutomationSystem for this workspace (includes scheduler, handlers, and event logging)
  if (!this.automationSystems.has(workspaceRootPath)) {
    const automationSystem = new AutomationSystem({
      workspaceRootPath,
      workspaceId,
      enableScheduler: true,
      onPromptsReady: (readyPrompts) => this.runReadyPrompts(workspaceId, workspaceRootPath, readyPrompts),
      onError: (event, error) => {
        sessionLog.error(`Automation failed for ${event}:`, error.message)
      },
    })
    this.automationSystems.set(workspaceRootPath, automationSystem)
    sessionLog.info(`Initialized AutomationSystem for workspace ${workspaceId}`)
    void this.syncTaskLimits({ id: workspaceId, rootPath: workspaceRootPath })
  }
}

/**
 * Manually notify the ConfigWatcher of a file change.
 * Workaround for Bun's fs.watch on Linux not detecting atomic renames.
 */
export function notifyConfigFileChange(this: SessionManager, workspaceRootPath: string, relativePath: string): void {
  const watcher = this.configWatchers.get(workspaceRootPath)
  watcher?.notifyFileChange(relativePath)
}

/**
 * Reload sources for all sessions in a workspace, skipping those currently processing. Each by itself: one that fails keeps none of the others
 * from hearing that a source is off. The first failure is the caller's at the end.
 */
export async function reloadSourcesForWorkspace(this: SessionManager, workspaceRootPath: string): Promise<void> {
  const failed: unknown[] = []
  for (const [_, managed] of this.sessions) {
    if (managed.workspace.rootPath === workspaceRootPath) {
      if (managed.isProcessing) {
        sessionLog.info(`Skipping source reload for session ${managed.id} (processing)`)
        continue
      }
      await this.reloadSessionSources(managed).catch((error: unknown) => {
        sessionLog.warn(`Session ${managed.id}: its sources were not reloaded: ${error instanceof Error ? error.message : error}`)
        failed.push(error)
      })
    }
  }
  if (failed.length > 0) throw failed[0]
}

export function broadcastSourcesChanged(this: SessionManager, workspaceId: string, sources: LoadedSource[]): void {
  this.ownSignInsHost?.sourcesChanged()
  if (!this.eventSink) return
  this.eventSink(RPC_CHANNELS.sources.CHANGED, { to: 'workspace', workspaceId }, workspaceId, sources)
}

export function broadcastStatusesChanged(this: SessionManager, workspaceId: string): void {
  if (!this.eventSink) return
  sessionLog.info(`Broadcasting statuses changed for ${workspaceId}`)
  this.eventSink(RPC_CHANNELS.statuses.CHANGED, { to: 'workspace', workspaceId }, workspaceId)
}

export function broadcastLabelsChanged(this: SessionManager, workspaceId: string): void {
  if (!this.eventSink) return
  sessionLog.info(`Broadcasting labels changed for ${workspaceId}`)
  this.eventSink(RPC_CHANNELS.labels.CHANGED, { to: 'workspace', workspaceId }, workspaceId)
}

export function broadcastAutomationsChanged(this: SessionManager, workspaceId: string): void {
  if (!this.eventSink) return
  sessionLog.info(`Broadcasting automations changed for ${workspaceId}`)
  this.eventSink(RPC_CHANNELS.automations.CHANGED, { to: 'workspace', workspaceId }, workspaceId)
}

/** AUT-5: what a task used, or whether it is full, changed. */
export function broadcastTaskLimitsChanged(this: SessionManager, workspaceId: string, taskId: string): void {
  this.eventSink?.(RPC_CHANNELS.automations.LIMITS_CHANGED, { to: 'workspace', workspaceId }, workspaceId, taskId)
}

export function broadcastAppThemeChanged(this: SessionManager, theme: import('@nexgile/shared/config').ThemeOverrides | null): void {
  if (!this.eventSink) return
  sessionLog.info(`Broadcasting app theme changed`)
  this.eventSink(RPC_CHANNELS.theme.APP_CHANGED, { to: 'all' }, theme)
}

export function broadcastLlmConnectionsChanged(this: SessionManager): void {
  if (!this.eventSink) return
  sessionLog.info('Broadcasting LLM connections changed')
  this.eventSink(RPC_CHANNELS.llmConnections.CHANGED, { to: 'all' })
}

export function broadcastSkillsChanged(this: SessionManager, workspaceId: string, skills: import('@nexgile/shared/skills').LoadedSkill[]): void {
  if (!this.eventSink) return
  sessionLog.info(`Broadcasting skills changed (${skills.length} skills)`)
  // With each skill's Settings → Skills choice (SKL-05), so the composer leaves Off skills out
  const rootPath = getWorkspaceByNameOrId(workspaceId)?.rootPath
  this.eventSink(RPC_CHANNELS.skills.CHANGED, { to: 'workspace', workspaceId }, workspaceId, annotateSkillOverrides(skills, rootPath))
}

export function broadcastPluginsChanged(this: SessionManager, workspaceId: string, plugins: LoadedPlugin[]): void {
  if (!this.eventSink) return
  sessionLog.info(`Broadcasting plugins changed (${plugins.length} plugins)`)
  this.eventSink(RPC_CHANNELS.plugins.CHANGED, { to: 'workspace', workspaceId }, workspaceId, plugins)
}

export async function pluginsChanged(this: SessionManager, workspaceRoots?: readonly string[]): Promise<void> {
  for (const { id, rootPath } of getWorkspaces()) {
    if (workspaceRoots && !workspaceRoots.includes(rootPath)) continue
    this.broadcastPluginsChanged(id, loadInstalledPlugins(rootPath))
    this.broadcastSkillsChanged(id, loadAllSkills(rootPath))
    this.broadcastSourcesChanged(id, loadWorkspaceSources(rootPath))
    await this.reloadSourcesForWorkspace(rootPath)
  }
}
export function broadcastSteeringChanged(this: SessionManager, workspaceId: string): void {
  if (!this.eventSink) return
  sessionLog.info(`Broadcasting steering changed for ${workspaceId}`)
  this.eventSink(RPC_CHANNELS.steering.CHANGED, { to: 'workspace', workspaceId }, workspaceId)
}

export function broadcastPagesChanged(this: SessionManager, workspaceId: string, pages: import('@nexgile/shared/pages').LoadedPage[]): void {
  if (!this.eventSink) return
  sessionLog.info(`Broadcasting pages changed (${pages.length} pages)`)
  this.eventSink(RPC_CHANNELS.pages.CHANGED, { to: 'workspace', workspaceId }, workspaceId, pages)
}

export function broadcastWorkspacePermissionsChanged(this: SessionManager, workspaceId: string): void {
  if (!this.eventSink) return
  this.eventSink(RPC_CHANNELS.permissions.WORKSPACE_CHANGED, { to: 'workspace', workspaceId }, workspaceId)
}

export function broadcastDefaultPermissionsChanged(this: SessionManager): void {
  if (!this.eventSink) return
  sessionLog.info('Broadcasting default permissions changed')
  this.eventSink(RPC_CHANNELS.permissions.DEFAULTS_CHANGED, { to: 'all' }, null)
}

/**
 * Reload sources for a session with an active agent.
 * Called by ConfigWatcher when source files change on disk.
 * If agent is null (session hasn't sent any messages), skip - fresh build happens on next message.
 * The same when it ends while its servers are built: an idle one gives its memory back (`idle-agents.ts`).
 */
export async function reloadSessionSources(this: SessionManager, managed: ManagedSession): Promise<void> {
  const { agent } = managed
  if (!agent) return  // No agent = nothing to update (fresh build on next message)

  const workspaceRootPath = managed.workspace.rootPath
  sessionLog.info(`Reloading sources for session ${managed.id}`)

  // Reload all sources from disk
  const allSources = sourcesOnForSession(managed, loadAllSources(workspaceRootPath))
  agent.setAllSources(allSources)

  // Rebuild MCP and API servers for session's enabled sources
  const enabledSlugs = managed.enabledSourceSlugs || []
  const enabledSources = sourcesForSession(managed, allSources.filter(s => enabledSlugs.includes(s.config.slug))).filter(isSourceUsable)
  // Pass session path so large API responses can be saved to session folder
  const sessionPath = getSessionStoragePath(workspaceRootPath, managed.id)
  const { mcpServers, apiServers } = await buildServersFromSources(enabledSources, sessionPath, managed.tokenRefreshManager, agent.getSummarizeCallback(), sourceTurnOf.call(this, managed))
  const intendedSlugs = enabledSources.map(s => s.config.slug)

  if (managed.agent !== agent) return
  await agent.setSourceServers(mcpServers, apiServers, intendedSlugs)

  sessionLog.info(`Sources reloaded for session ${managed.id}: ${Object.keys(mcpServers).length} MCP, ${Object.keys(apiServers).length} API`)
}
