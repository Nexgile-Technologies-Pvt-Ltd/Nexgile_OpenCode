/**
 * File hooks (E7-3, KR-86) for the app: which project roots are watched.
 *
 * Since MSH-20 the older file triggers are hooks.json PostFile* events the
 * session fires for the agent's own edits, so `hasFileHooks` is false and no
 * root is watched; registering a root still moves its older hook files (and
 * the global ones) into hooks.json at start.
 *
 * A project root is registered for each workspace at startup (its default
 * working directory, or the workspace folder) and for each session working
 * directory a message is sent in. A registered root is watched only while some
 * enabled hook file (project or global) has a file trigger; the set is checked
 * again every few seconds, so a hook file written by hand or by the agent starts
 * (or stops) the watcher without a restart.
 */

import { resolve } from 'path'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { FileHookDispatcher, hasFileHooks, type FileHookAgentRequest } from '@nexgile/shared/file-events'
import { getAgentIgnoreChecker, WORKSPACE_INTERNAL_ENTRIES } from '@nexgile/shared/ignore'
import { ensureHooksMigrated, HOOKS_HISTORY_FILE, type HookRunRecord } from '@nexgile/shared/hooks'

/** How often registered roots are checked for file hooks (ms). */
export const FILE_HOOKS_REFRESH_MS = 3_000

/** Most project roots watched at once. */
const MAX_ROOTS = 32

export interface FileHookWatchersDeps {
  /** Start a chat session for an agent action. */
  startAgent: (target: { workspaceId: string; workspaceRootPath: string; projectRoot: string }, request: FileHookAgentRequest) => Promise<{ sessionId: string }>
  isSessionBusy: (sessionId: string) => boolean
  onRun?: (workspaceId: string, record: HookRunRecord) => void
  log?: { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void }
}

interface WatchedRoot {
  workspaceId: string
  workspaceRootPath: string
  projectRoot: string
  dispatcher: FileHookDispatcher | null
  lastUsed: number
}

const APP_FILES_IN_WORKSPACE = new Set<string>([...WORKSPACE_INTERNAL_ENTRIES, HOOKS_HISTORY_FILE])

/** Files a project root's file hooks never see: app data in a workspace folder, and the agent ignore files' matches. */
export function createFileHookIgnoreFilter(projectRoot: string, workspaceRootPath: string): (relativePath: string) => boolean {
  const isWorkspaceFolder = resolve(projectRoot) === resolve(workspaceRootPath)
  return (relativePath: string) => {
    if (isWorkspaceFolder && APP_FILES_IN_WORKSPACE.has(relativePath.split('/')[0] ?? '')) return true
    try {
      return getAgentIgnoreChecker({ workspaceRootPath, projectRoot }).isIgnored(relativePath, { cwd: projectRoot })
    } catch {
      return false
    }
  }
}

export class FileHookWatchers {
  private readonly roots = new Map<string, WatchedRoot>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: FileHookWatchersDeps) {}

  /** Register the project root of a workspace + working directory (idempotent). */
  watchProjectRoot(workspaceId: string, workspaceRootPath: string, workingDirectory?: string | null): string | null {
    let projectRoot: string
    try {
      projectRoot = resolveNexgileProjectRoot({ workspaceRootPath, workingDirectory })
    } catch {
      return null
    }
    // MSH-20: the older hook files of this root (and the global ones) move into hooks.json at start
    try {
      ensureHooksMigrated(projectRoot, { workspaceRootPath })
    } catch {
      // Reported in the Hooks panel
    }
    const existing = this.roots.get(projectRoot)
    if (existing) {
      existing.lastUsed = Date.now()
      return projectRoot
    }
    if (this.roots.size >= MAX_ROOTS) this.dropLeastRecentlyUsed()
    const root: WatchedRoot = { workspaceId, workspaceRootPath, projectRoot, dispatcher: null, lastUsed: Date.now() }
    this.roots.set(projectRoot, root)
    this.refreshRoot(root)
    this.ensureTimer()
    return projectRoot
  }

  /** The dispatcher watching a project root, if it is watched now (tests, diagnostics). */
  getDispatcher(projectRoot: string): FileHookDispatcher | null {
    return this.roots.get(resolve(projectRoot))?.dispatcher ?? null
  }

  /** Re-check every registered root: start or stop its watcher as its file hooks come and go. */
  refresh(): void {
    for (const root of this.roots.values()) this.refreshRoot(root)
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const root of this.roots.values()) root.dispatcher?.stop()
    this.roots.clear()
  }

  private ensureTimer(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.refresh(), FILE_HOOKS_REFRESH_MS)
    this.timer.unref?.()
  }

  private dropLeastRecentlyUsed(): void {
    let oldest: WatchedRoot | null = null
    for (const root of this.roots.values()) {
      if (!oldest || root.lastUsed < oldest.lastUsed) oldest = root
    }
    if (!oldest) return
    oldest.dispatcher?.stop()
    this.roots.delete(oldest.projectRoot)
  }

  private refreshRoot(root: WatchedRoot): void {
    const wanted = hasFileHooks(root.projectRoot)
    if (wanted && !root.dispatcher) {
      const dispatcher = new FileHookDispatcher({
        projectRoot: root.projectRoot,
        workspaceId: root.workspaceId,
        workspaceRootPath: root.workspaceRootPath,
        isIgnored: createFileHookIgnoreFilter(root.projectRoot, root.workspaceRootPath),
        startAgent: request => this.deps.startAgent(
          { workspaceId: root.workspaceId, workspaceRootPath: root.workspaceRootPath, projectRoot: root.projectRoot },
          request,
        ),
        isSessionBusy: sessionId => this.deps.isSessionBusy(sessionId),
        onRun: record => {
          this.deps.log?.info(`[FileHooks] ${record.trigger} "${record.name}" on ${record.filePath ?? '?'}: ${record.ok ? 'ok' : 'failed'}`)
          this.deps.onRun?.(root.workspaceId, record)
        },
        onError: error => this.deps.log?.warn('[FileHooks] watcher error:', error),
      })
      try {
        dispatcher.start()
        root.dispatcher = dispatcher
        this.deps.log?.info(`[FileHooks] Watching ${root.projectRoot}`)
      } catch (error) {
        this.deps.log?.warn(`[FileHooks] Cannot watch ${root.projectRoot}:`, error)
      }
    } else if (!wanted && root.dispatcher) {
      root.dispatcher.stop()
      root.dispatcher = null
      this.deps.log?.info(`[FileHooks] Stopped watching ${root.projectRoot} (no file hooks)`)
    }
  }
}
