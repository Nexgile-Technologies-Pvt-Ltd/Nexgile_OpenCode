/**
 * Project MCP servers (MCP-03): keeps the sources a project folder's MCP files declare in line
 * with the files, tells clients when a folder needs review, and applies Approve / Keep disabled.
 *
 * Folders are watched from the moment something works in them: the workspace's default working
 * directory at startup, a session's working directory when it sends a message or is created.
 * A watched file is polled (fs.watchFile), which also notices a file that is created later
 * (a clone, a pull, a checkout).
 */

import { existsSync, unwatchFile, watchFile } from 'node:fs'
import { join } from 'node:path'
import {
  PROJECT_MCP_FILES,
  approveProjectMcp,
  keepProjectMcpDisabled,
  listProjectMcpSources,
  mainCheckoutFolder,
  projectSourcesOf,
  pruneProjectMcpSources,
  readProjectMcpState,
  syncProjectMcpSources,
  type ProjectMcpState,
} from '@nexgile/shared/mcp-config'
import { normalizeFolderPath } from '@nexgile/shared/config'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { loadWorkspaceProjects, updateProject } from '@nexgile/shared/projects'
import { setProjectToolSwitch } from '@nexgile/shared/projects/tools'
import { sessionLog } from './runtime'
import { sessionProjectRoot } from './source-servers'
import type { SessionManager } from '../SessionManager'

/** How often watched project MCP files are checked. */
export const PROJECT_MCP_POLL_MS = 1000

interface WatchedRoot {
  workspaceId: string
  workspaceRootPath: string
  projectRoot: string
  files: string[]
  timer: ReturnType<typeof setTimeout> | null
  listener: () => void
  /** Status last told to clients, so only changes are pushed. */
  lastStatus: string
}

const watchedByManager = new WeakMap<SessionManager, Map<string, WatchedRoot>>()

function watched(manager: SessionManager): Map<string, WatchedRoot> {
  let map = watchedByManager.get(manager)
  if (!map) {
    map = new Map()
    watchedByManager.set(manager, map)
  }
  return map
}

const keyOf = (workspaceRootPath: string, projectRoot: string) => `${workspaceRootPath}\u0000${projectRoot}`

/** Folders of a workspace being watched for project MCP files. */
export function watchedProjectMcpRoots(this: SessionManager, workspaceRootPath: string): string[] {
  return [...watched(this).values()].filter(w => w.workspaceRootPath === workspaceRootPath).map(w => w.projectRoot)
}

/**
 * Starts watching `projectRoot` (default: the workspace's default project root) and syncs it now.
 * Idempotent. Returns the folder's state.
 */
export function watchProjectMcp(this: SessionManager, workspaceId: string, workspaceRootPath: string, projectRootInput?: string | null): ProjectMcpState {
  const projectRoot = normalizeFolderPath(projectRootInput || resolveNexgileProjectRoot({ workspaceRootPath }))
  const map = watched(this)
  const key = keyOf(workspaceRootPath, projectRoot)
  if (!map.has(key)) {
    forgetGoneFolders.call(this, workspaceId, workspaceRootPath)
    // A worktree uses the sources of its repository's main checkout, so a change there counts too
    const main = mainCheckoutFolder(projectRoot)
    if (main && existsSync(main)) watchProjectMcp.call(this, workspaceId, workspaceRootPath, main)
    const entry: WatchedRoot = {
      workspaceId,
      workspaceRootPath,
      projectRoot,
      files: PROJECT_MCP_FILES.map(f => join(projectRoot, ...f.file.split('/'))),
      timer: null,
      listener: () => {
        if (entry.timer) clearTimeout(entry.timer)
        entry.timer = setTimeout(() => {
          entry.timer = null
          void this.syncProjectMcp(workspaceId, workspaceRootPath, projectRoot)
        }, 150)
      },
      lastStatus: '',
    }
    for (const file of entry.files) watchFile(file, { interval: PROJECT_MCP_POLL_MS, persistent: false }, entry.listener)
    map.set(key, entry)
  }
  return syncProjectMcpNow.call(this, workspaceId, workspaceRootPath, projectRoot)
}

/** Folders that are gone (a resolved thread's worktree): no longer watched, and the sources only they declared go. */
function forgetGoneFolders(this: SessionManager, workspaceId: string, workspaceRootPath: string): void {
  for (const [key, entry] of watched(this)) {
    if (entry.workspaceRootPath !== workspaceRootPath || existsSync(entry.projectRoot)) continue
    stopWatching(entry)
    watched(this).delete(key)
  }
  const { removed, replaced } = pruneProjectMcpSources(workspaceRootPath)
  if (removed.length === 0) return
  goOnWithReplaced.call(this, workspaceRootPath, replaced)
  sessionLog.info(`Project MCP sources of removed worktrees gone: ${removed.join(', ')}`)
  this.broadcastSourcesChanged(workspaceId, loadWorkspaceSources(workspaceRootPath))
}

/** Chats and workstream switches (Tools) that name a removed source go on with the one that replaced it. */
function goOnWithReplaced(this: SessionManager, workspaceRootPath: string, replaced: Record<string, string>): void {
  if (Object.keys(replaced).length === 0) return
  for (const managed of this.sessions.values()) {
    if (managed.workspace.rootPath !== workspaceRootPath || !managed.enabledSourceSlugs?.some(slug => replaced[slug])) continue
    managed.enabledSourceSlugs = [...new Set(managed.enabledSourceSlugs.map(slug => replaced[slug] ?? slug))]
    this.persistSession(managed)
    this.sendEvent({ type: 'sources_changed', sessionId: managed.id, enabledSourceSlugs: managed.enabledSourceSlugs }, managed.workspace.id)
  }
  for (const { config } of loadWorkspaceProjects(workspaceRootPath)) {
    const switches = config.tools?.sources?.switches
    if (!switches) continue
    let tools = config.tools
    for (const [slug, by] of Object.entries(replaced)) {
      if (slug in switches && !(by in switches)) tools = setProjectToolSwitch(tools, 'sources', by, switches[slug]!)
    }
    if (tools !== config.tools) updateProject(workspaceRootPath, config.slug, { tools })
  }
}

function stopWatching(entry: WatchedRoot): void {
  if (entry.timer) clearTimeout(entry.timer)
  for (const file of entry.files) unwatchFile(file, entry.listener)
}

/** The session's folder, watched; its approved project sources join a new session's sources. */
export function watchSessionProjectMcp(this: SessionManager, managed: { id: string; workspace: { id: string; rootPath: string }; workingDirectory?: string; enabledSourceSlugs?: string[] }, options: { enableApproved?: boolean } = {}): void {
  try {
    const projectRoot = sessionProjectRoot(managed as never)
    const state = watchProjectMcp.call(this, managed.workspace.id, managed.workspace.rootPath, projectRoot)
    if (options.enableApproved && state.status === 'approved') {
      const slugs = projectSourceSlugs(managed.workspace.rootPath, state.projectRoot, true)
      if (slugs.length) managed.enabledSourceSlugs = [...new Set([...(managed.enabledSourceSlugs ?? []), ...slugs])]
    }
  } catch (error) {
    sessionLog.warn(`Project MCP: cannot watch the folder of session ${managed.id}:`, error)
  }
}

function projectSourceSlugs(workspaceRootPath: string, projectRoot: string, enabledOnly: boolean): string[] {
  return projectSourcesOf(workspaceRootPath, projectRoot).filter(c => !enabledOnly || c.enabled).map(c => c.slug)
}

function syncProjectMcpNow(this: SessionManager, workspaceId: string, workspaceRootPath: string, projectRoot: string): ProjectMcpState {
  const result = syncProjectMcpSources(workspaceRootPath, projectRoot)
  for (const error of result.errors) sessionLog.warn(`Project MCP: ${error}`)
  const entry = watched(this).get(keyOf(workspaceRootPath, result.state.projectRoot))
  const status = `${result.state.status}:${result.state.hash}`
  // A folder first seen without any project servers is not news.
  const statusChanged = entry ? entry.lastStatus !== status && !(entry.lastStatus === '' && result.state.status === 'none') : result.state.status !== 'none'
  if (entry) entry.lastStatus = status
  goOnWithReplaced.call(this, workspaceRootPath, result.replaced)
  if (result.changed) {
    sessionLog.info(`Project MCP sources synced for ${result.state.projectRoot}: +${result.created.length} ~${result.updated.length} -${result.removed.length} (${result.state.status})`)
    this.broadcastSourcesChanged(workspaceId, loadWorkspaceSources(workspaceRootPath))
  }
  if (result.changed || statusChanged) {
    this.eventSink?.(RPC_CHANNELS.mcpConfig.PROJECT_CHANGED, { to: 'workspace', workspaceId }, workspaceId)
    // A changed file is unapproved until reviewed: running servers stop, approved ones start.
    void this.reloadSourcesForWorkspace(workspaceRootPath).catch(() => {})  // it has said which chat
  }
  return result.state
}

/** Re-reads a folder's files now (also what the file watcher calls). */
export async function syncProjectMcp(this: SessionManager, workspaceId: string, workspaceRootPath: string, projectRoot: string): Promise<ProjectMcpState> {
  try {
    return syncProjectMcpNow.call(this, workspaceId, workspaceRootPath, normalizeFolderPath(projectRoot))
  } catch (error) {
    sessionLog.error(`Project MCP sync failed for ${projectRoot}:`, error)
    return readProjectMcpState(projectRoot)
  }
}

/** The workspace's folders that declare project MCP servers, with their state. */
export function listProjectMcpStates(this: SessionManager, workspaceId: string, workspaceRootPath: string): ProjectMcpState[] {
  watchProjectMcp.call(this, workspaceId, workspaceRootPath)
  const roots = new Set(watchedProjectMcpRoots.call(this, workspaceRootPath))
  for (const config of listProjectMcpSources(workspaceRootPath)) roots.add(normalizeFolderPath(config.projectMcp!.projectRoot))
  return [...roots].map(root => readProjectMcpState(root)).filter(state => state.servers.length > 0)
}

/** Approve or Keep disabled; sessions working in the folder pick the change up at once. */
export async function decideProjectMcp(this: SessionManager, workspaceId: string, workspaceRootPath: string, projectRoot: string, decision: 'approve' | 'disable'): Promise<ProjectMcpState> {
  const before = readProjectMcpState(projectRoot)
  const state = decision === 'approve' ? approveProjectMcp(projectRoot) : keepProjectMcpDisabled(projectRoot)
  sessionLog.info(`Project MCP ${decision === 'approve' ? 'approved' : 'kept disabled'}: ${state.projectRoot} (${state.servers.map(s => s.name).join(', ')})`)
  watchProjectMcp.call(this, workspaceId, workspaceRootPath, state.projectRoot)
  if (decision === 'approve' && before.status !== 'approved') {
    // Approving offers the servers to the sessions working in that folder.
    const slugs = projectSourceSlugs(workspaceRootPath, state.projectRoot, true)
    for (const managed of this.sessions.values()) {
      if (managed.workspace.rootPath !== workspaceRootPath) continue
      if (normalizeFolderPath(sessionProjectRoot(managed)) !== state.projectRoot) continue
      const next = [...new Set([...(managed.enabledSourceSlugs ?? []), ...slugs])]
      if (next.length !== (managed.enabledSourceSlugs ?? []).length) {
        managed.enabledSourceSlugs = next
        this.persistSession(managed)
        this.sendEvent({ type: 'sources_changed', sessionId: managed.id, enabledSourceSlugs: next }, managed.workspace.id)
      }
    }
  }
  // Not waited for: the decision is written, and a server that never answers would hold it past the request's timeout.
  void this.reloadSourcesForWorkspace(workspaceRootPath).catch(error => sessionLog.warn(`Project MCP: could not reload the sources of ${workspaceRootPath}:`, error))
  this.eventSink?.(RPC_CHANNELS.mcpConfig.PROJECT_CHANGED, { to: 'workspace', workspaceId }, workspaceId)
  return state
}

export function stopProjectMcpWatchers(this: SessionManager): void {
  for (const entry of watched(this).values()) stopWatching(entry)
  watched(this).clear()
}
