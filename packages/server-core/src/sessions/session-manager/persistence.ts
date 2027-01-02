/**
 * Startup loading and on-disk persistence of sessions and their messages.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { existsSync } from 'fs'
import { basename } from 'path'
import { setPermissionMode, hydratePreviousPermissionMode } from '@nexgile/shared/agent'
import {
  getWorkspaces,
  migrateLegacyCredentials,
  migrateLegacyLlmConnectionsConfig,
  migrateOrphanedDefaultConnections,
  type Workspace,
} from '@nexgile/shared/config'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import {
  listSessionsAsync as listStoredSessionsAsync,
  loadSession as loadStoredSession,
  getSessionFilePath,
  getSessionPath as getSessionStoragePath,
  readSessionHeader,
  sessionPersistenceQueue,
  type StoredSession,
  type SessionMetadata,
  pickSessionFields,
} from '@nexgile/shared/sessions'
import { messageToStored, storedToMessage, type Message } from '@nexgile/core/types'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { setLargeResultFilter } from '@nexgile/shared/utils'
import { buildLargeResultFilter } from '../../decisions/large-results'
import { setHookProfileAsker } from '@nexgile/shared/hooks/profile-asker'
import { askHookProfile } from './mini-completion'
import { listLabels } from '@nexgile/shared/labels/storage'
import { canonicalizeSessionLabels, type LabelConfig } from '@nexgile/shared/labels'
import type { BranchParent } from '../turn-usage'
import { onManagedSettingsChanged } from '@nexgile/shared/managed-settings'
import { applyPermissionPolicy } from './permissions'
import { settleMovedChat } from './moves'
import { sessionLog } from './runtime'
import { METADATA_WRITE_GUARD_MS, DEFAULT_TOKEN_USAGE } from './constants'
import { type ManagedSession, createManagedSession } from './managed-session'
import { keepInterruptedText } from './turn-lifecycle'
import { noteUnfinishedTurn } from './unfinished-turn'
import type { SessionManager } from '../SessionManager'
import { recoverProjectConnections } from '../../handlers/rpc/connection-recovery'

/** DOR-1: a queued message from outside the app is still one when it is sent after a restart. */
const recoveredOptions = (msg: Message): SendMessageOptions | undefined => (msg.outside ? { outside: msg.outside, ...(msg.author ? { author: msg.author } : {}) } : undefined)

export async function initialize(this: SessionManager): Promise<void> {
  // Large tool results (decision model, toggle `largeResults`): the process-wide filter keeps the
  // parts the agent's intent needs instead of a summary; it no-ops while the toggle is off.
  setLargeResultFilter(buildLargeResultFilter({ log: (line) => sessionLog.info(line) }))
  // Prompt and verifier hooks that ask a profile other than the session's (MSH-17, Settings → Hooks)
  setHookProfileAsker(askHookProfile)
  // A policy that arrives while the app runs (read every 15 minutes) also holds for the chats that are open
  this.stopWatchingPolicy ??= onManagedSettingsChanged(() => applyPermissionPolicy.call(this))

  try {
    // Backfill missing `models` arrays on existing LLM connections
    migrateLegacyLlmConnectionsConfig()

    // Fix defaultLlmConnection if it points to a non-existent connection
    migrateOrphanedDefaultConnections()

    // Repair project profiles orphaned before this version was installed.
    recoverProjectConnections()

    // Migrate legacy credentials to LLM connection format (one-time migration)
    // This ensures credentials saved before LLM connections are available via the new system
    await migrateLegacyCredentials()

    // Set up authentication environment variables (critical for SDK to work)
    await this.reinitializeAuth()

    // Eagerly activate ConfigWatcher + AutomationSystem for every workspace so
    // the scheduler and event handlers start at boot — not lazily on first
    // client connect. This is critical for headless servers where no UI may
    // ever connect, yet scheduled/event-driven automations must still fire.
    const workspaces = getWorkspaces()
    for (const workspace of workspaces) {
      this.setupConfigWatcher(workspace.rootPath, workspace.id)
      // File hooks (E7-3): the workspace's default project root
      this.fileHookWatchers?.watchProjectRoot(workspace.id, workspace.rootPath)
      // Project MCP files (MCP-03) of the workspace's default folder
      try {
        this.watchProjectMcp(workspace.id, workspace.rootPath)
      } catch (error) {
        sessionLog.warn(`Project MCP: cannot watch ${workspace.rootPath}:`, error)
      }
    }

    // Signal fast-path readiness so the first window can open immediately.
    // Session discovery (disk I/O that can block on cloud-evicted files) runs
    // in the background behind sessionsGate — see loadSessionsFromDiskAsync.
    this.initGate.markReady()

    // Load existing sessions from disk off the critical path. Fire-and-forget:
    // it settles sessionsGate (ready) on its own; list handlers await that.
    void this.loadSessionsFromDiskAsync()
  } catch (error) {
    this.initGate.markFailed(error)
    // The background load never starts on a fast-path failure, so settle its
    // gate here too — otherwise list handlers would hang forever.
    this.sessionsGate.markFailed(error)
    throw error
  }
}

/**
 * Load all existing sessions from disk into memory (metadata only — messages
 * are lazy-loaded). Runs off the critical path so a cloud-evicted session file
 * can't block the first window (craft-agents#1113): listStoredSessionsAsync
 * reads headers on the libuv threadpool and skips offloaded/unreadable files.
 * Settles sessionsGate in `finally` so list handlers (getSessions, unread,
 * badge) resolve against a populated map even if a workspace fails.
 */
export async function loadSessionsFromDiskAsync(this: SessionManager): Promise<void> {
  try {
    const workspaces = getWorkspaces()
    let totalSessions = 0
    for (const workspace of workspaces) {
      // A workspace whose folder cannot be read has no chats in the list, and the ones after it have theirs (#2305)
      try {
        totalSessions += this.ingestWorkspaceSessions(workspace, await listStoredSessionsAsync(workspace.rootPath))
      } catch (error) {
        sessionLog.error(`Failed to load the sessions of ${workspace.rootPath} from disk:`, error)
      }
    }
    sessionLog.info(`Loaded ${totalSessions} sessions from disk (metadata only, async)`)
  } catch (error) {
    sessionLog.error('Failed to load sessions from disk (async):', error)
  } finally {
    // Idempotent: no-op if initialize() already markFailed'd on a fast-path error.
    this.sessionsGate.markReady()
  }
}

/**
 * Hydrate in-memory ManagedSessions from one workspace's on-disk session
 * metadata. Called per workspace by loadSessionsFromDiskAsync. Returns the
 * number of sessions ingested.
 */
export function ingestWorkspaceSessions(this: SessionManager, workspace: Workspace, sessionMetadata: SessionMetadata[]): number {
  const workspaceRootPath = workspace.rootPath
  // Load workspace config once per workspace for default working directory
  const wsConfig = loadWorkspaceConfig(workspaceRootPath)
  const wsDefaultWorkingDir = wsConfig?.defaults?.workingDirectory
  // Label tree once per workspace: stored labels are read in canonical form (canonicalLabels)
  let labelTree: LabelConfig[] | undefined
  try { labelTree = listLabels(workspaceRootPath) } catch (e) { sessionLog.warn(`Could not read labels for ${workspaceRootPath}:`, e) }

  let count = 0
  for (const meta of sessionMetadata) {
    // Create managed session from metadata only (messages lazy-loaded on demand)
    // This dramatically reduces memory usage at startup - messages are loaded
    // when getSession() is called for a specific session
    const managed = createManagedSession(meta, workspace, {
      // The header carries the session's explicit source selection (persisted at
      // creation / by setSessionSources). Seed it now so the renderer's very first
      // session list shows the right chips — sessions without one hydrate any legacy
      // body value on message load (see hydrateMessagesForColdPersist).
      enabledSourceSlugs: meta.enabledSourceSlugs,
      workingDirectory: meta.workingDirectory ?? wsDefaultWorkingDir,
    })

    // Older auto-labelling stored values on plain labels (`bug::bug`, `bug::Bug`) and empty values
    // (`trip::`). Read them in canonical form before the automation snapshot below, so the cleanup
    // fires no label events; the canonical list reaches disk with the session's next save.
    if (labelTree) managed.labels = this.canonicalLabels(workspaceRootPath, managed.labels, labelTree)

    // Keep removed connection references for automatic recovery when opened. Clearing only
    // the connection would pair the old provider's model and SDK state with a different default.

    // Initialize mode-manager state for restored sessions even before agent creation.
    // This keeps diagnostics/effective mode aligned with persisted session metadata.
    setPermissionMode(meta.id, managed.permissionMode ?? 'ask', { changedBy: 'restore' })
    if (managed.previousPermissionMode) {
      hydratePreviousPermissionMode(meta.id, managed.previousPermissionMode)
    }

    // CLI-6: a chat that came back as the program ended has its messages already, and gets its files now
    if (managed.moves) {
      try { settleMovedChat(getSessionStoragePath(workspaceRootPath, meta.id), managed.moves) } catch (e) { sessionLog.warn(`Could not settle the move of ${meta.id}:`, e) }
    }

    this.sessions.set(meta.id, managed)

    // Initialize session metadata in AutomationSystem for diffing
    const automationSystem = this.automationSystems.get(workspaceRootPath)
    if (automationSystem) {
      automationSystem.setInitialSessionMetadata(meta.id, {
        permissionMode: meta.permissionMode,
        labels: managed.labels,
        isFlagged: meta.isFlagged,
        sessionStatus: meta.sessionStatus,
        sessionName: managed.name,
      })
    }

    count++
  }
  return count
}

/**
 * A session's labels in canonical form for its workspace's label tree (canonicalizeSessionLabels):
 * how every label list read from disk or handed in by a writer is stored, so older auto-labelling's
 * `bug::bug` / `bug::Bug` / `trip::` read as `bug` / `trip` and duplicates never reach the UI,
 * automations or agents. Unchanged when the label config can't be read.
 */
export function canonicalLabels(this: SessionManager, workspaceRootPath: string, labels: string[] | undefined, labelTree?: LabelConfig[]): string[] | undefined {
  if (!labels?.length) return labels
  try {
    return canonicalizeSessionLabels(labels, labelTree ?? listLabels(workspaceRootPath))
  } catch (e) {
    sessionLog.warn('Could not canonicalize session labels:', e)
    return labels
  }
}

/** The session a branch was forked from: live in memory, else its header on disk. */
export function branchParent(this: SessionManager, managed: ManagedSession): BranchParent | null {
  if (!managed.branchFromSessionPath) return null
  const parentId = basename(managed.branchFromSessionPath)
  return this.sessions.get(parentId) ?? readSessionHeader(getSessionFilePath(managed.workspace.rootPath, parentId))
}

// Suppress fs.watch metadata-revert events for the window in which our own
// atomic write completes. See onSessionMetadataChange.
export function setMetadataWriteGuard(this: SessionManager, managed: ManagedSession): void {
  managed._metadataWriteGuardUntil = Date.now() + METADATA_WRITE_GUARD_MS
}

/**
 * Persist a session to disk (async, with debouncing in the persistence queue).
 *
 * Cold-session path: if messages haven't been lazy-loaded yet, hydrate them
 * synchronously from the JSONL first — otherwise the snapshot we enqueue
 * would write `messages: []` over the real messages on disk. Hydration
 * deliberately does NOT touch persistent metadata fields (name, labels,
 * sessionStatus, llmConnection, ...) because the caller may have just
 * mutated them; the in-memory mutation must win over what's on disk.
 * `loadStoredSession` is synchronous (sync fs reads), so the entire path
 * stays sync — no microtask race window between the load and the enqueue.
 */
export function persistSession(this: SessionManager, managed: ManagedSession): void {
  if (!managed.messagesLoaded) {
    try {
      this.hydrateMessagesForColdPersist(managed)
    } catch (error) {
      sessionLog.error(`Session ${managed.id} was not written, so that its messages stay:`, error)
      return
    }
  }
  this.enqueuePersist(managed)
}

/**
 * What is kept of a chat; null when nothing is yet. It throws when the file is there and was not read (too many open files, a disk that does not answer):
 * a chat that went on without its messages then wrote that over all of them (#2305). The next try reads it again.
 */
function keptSession(managed: ManagedSession): StoredSession | null {
  const stored = loadStoredSession(managed.workspace.rootPath, managed.id)
  if (!stored && existsSync(getSessionFilePath(managed.workspace.rootPath, managed.id))) throw new Error('The messages of this chat cannot be read right now. Nothing of them was changed: try it again.')
  return stored
}

// Cold-persist hydration. Mirrors the messages/queue-recovery half of
// loadMessagesFromDisk but skips the metadata field syncs. Sets
// messagesLoaded=true so subsequent persistSession calls take the fast path.
// Subsequent ensureMessagesLoaded calls also short-circuit, which is fine —
// queue recovery has already run here.
export function hydrateMessagesForColdPersist(this: SessionManager, managed: ManagedSession): void {
  sessionLog.debug(`Cold-load triggered for persistSession on ${managed.id}`)
  const stored = keptSession(managed)
  if (stored) {
    managed.messages = (stored.messages || []).map(storedToMessage)
    managed.tokenUsage = stored.tokenUsage
    managed.pendingPlanExecution = stored.pendingPlanExecution
    // Deferred-load fields (intentionally undefined after startup, see
    // ingestWorkspaceSessions). Populate from disk only if not already set in
    // memory — a caller may have mutated them via setSessionSources etc.
    if (managed.enabledSourceSlugs === undefined) managed.enabledSourceSlugs = stored.enabledSourceSlugs
    if (managed.lastReadMessageId === undefined) managed.lastReadMessageId = stored.lastReadMessageId
    if (managed.hasUnread === undefined) managed.hasUnread = stored.hasUnread
    if (managed.sharedUrl === undefined) managed.sharedUrl = stored.sharedUrl
    if (managed.sharedId === undefined) managed.sharedId = stored.sharedId
    if (managed.transferredSessionSummary === undefined) managed.transferredSessionSummary = stored.transferredSessionSummary
    if (managed.transferredSessionSummaryApplied === undefined) managed.transferredSessionSummaryApplied = stored.transferredSessionSummaryApplied

    // Queue recovery: find orphaned queued messages from crash/restart and re-queue them.
    const orphanedQueued = managed.farThread ? [] : managed.messages.filter(m =>
      m.role === 'user' && m.isQueued === true
    )
    if (orphanedQueued.length > 0) {
      sessionLog.info(`Recovering ${orphanedQueued.length} queued message(s) for session ${managed.id}`)
      for (const msg of orphanedQueued) {
        managed.messageQueue.push({
          message: msg.content,
          messageId: msg.id,
          attachments: undefined,
          storedAttachments: msg.attachments,
          options: recoveredOptions(msg),
        })
      }
      if (!managed.isProcessing && managed.messageQueue.length > 0) {
        // Due now, so a send that triggered this load is queued behind the recovered messages
        const releaseReplay = this.reserveQueueReplay(managed)
        setImmediate(() => {
          this.processNextQueuedMessage(managed.id, releaseReplay)
        })
      }
    }
    sessionLog.debug(`Cold-hydrated ${managed.messages.length} messages for session ${managed.id}`)
    // The caller writes the session next
    if (!managed.farThread) noteUnfinishedTurn(managed, () => this.monotonic())
  }
  managed.messagesLoaded = true
}

// Build the StoredSession snapshot and hand it to the persistence queue.
// Caller must ensure `managed.messagesLoaded` is true.
export function enqueuePersist(this: SessionManager, managed: ManagedSession): void {
  try {
    // Filter out transient status messages (progress indicators like "Compacting...")
    // Error messages are now persisted with rich fields for diagnostics
    const persistableMessages = managed.messages.filter(m =>
      m.role !== 'status'
    )

    const storedSession: StoredSession = {
      ...pickSessionFields(managed),
      workspaceRootPath: managed.workspace.rootPath,
      createdAt: managed.createdAt ?? Date.now(),
      lastUsedAt: Date.now(),
      messages: persistableMessages.map(messageToStored),
      tokenUsage: managed.tokenUsage ?? DEFAULT_TOKEN_USAGE,
    } as StoredSession

    // Queue for async persistence with debouncing
    sessionPersistenceQueue.enqueue(storedSession)
  } catch (error) {
    sessionLog.error(`Failed to queue session ${managed.id} for persistence:`, error)
  }
}

// Flush a specific session immediately (call on session close/switch).
// Cold-persist hydration is synchronous, so by the time we reach here the
// queue already has an entry whenever persistSession was just called.
export async function flushSession(this: SessionManager, sessionId: string): Promise<void> {
  await sessionPersistenceQueue.flush(sessionId)
}

// Flush all pending sessions (call on app quit).
export async function flushAllSessions(this: SessionManager): Promise<void> {
  // What the agents that still work wrote so far, which lives only in memory until their text ends
  for (const managed of this.sessions.values()) {
    if (managed.isProcessing) keepInterruptedText.call(this, managed)
  }
  await sessionPersistenceQueue.flushAll()
}

/**
 * Ensure messages are loaded for a managed session.
 * Uses promise deduplication to prevent race conditions when multiple
 * concurrent calls (e.g., rapid session switches + message send) try
 * to load messages simultaneously.
 */
export async function ensureMessagesLoaded(this: SessionManager, managed: ManagedSession): Promise<void> {
  if (managed.messagesLoaded) return

  // Deduplicate concurrent loads - return existing promise if already loading
  const existingPromise = this.messageLoadingPromises.get(managed.id)
  if (existingPromise) {
    return existingPromise
  }

  const loadPromise = this.loadMessagesFromDisk(managed)
  this.messageLoadingPromises.set(managed.id, loadPromise)

  try {
    await loadPromise
  } finally {
    this.messageLoadingPromises.delete(managed.id)
  }
}

/**
 * Internal: Load messages from disk storage into the managed session.
 */
export async function loadMessagesFromDisk(this: SessionManager, managed: ManagedSession): Promise<void> {
  const storedSession = keptSession(managed)
  if (managed.farThread) {
    // Its queue and its turns are those of another machine
    managed.messages = (storedSession?.messages || []).map(storedToMessage)
    managed.tokenUsage = storedSession?.tokenUsage ?? managed.tokenUsage
    managed.messagesLoaded = true
    return
  }
  if (storedSession) {
    managed.messages = (storedSession.messages || []).map(storedToMessage)
    managed.tokenUsage = storedSession.tokenUsage
    managed.pendingPlanExecution = storedSession.pendingPlanExecution
    managed.lastReadMessageId = storedSession.lastReadMessageId
    managed.hasUnread = storedSession.hasUnread  // Explicit unread flag for NEW badge state machine
    managed.enabledSourceSlugs = storedSession.enabledSourceSlugs
    managed.sharedUrl = storedSession.sharedUrl
    managed.sharedId = storedSession.sharedId
    // Sync name from disk - ensures title persistence across lazy loading
    managed.name = storedSession.name
    // Restore LLM connection state - ensures correct provider on resume
    if (storedSession.llmConnection) {
      managed.llmConnection = storedSession.llmConnection
    }
    if (storedSession.connectionLocked) {
      managed.connectionLocked = storedSession.connectionLocked
    }
    // Sync transferred session summary state from disk
    managed.transferredSessionSummary = storedSession.transferredSessionSummary
    managed.transferredSessionSummaryApplied = storedSession.transferredSessionSummaryApplied
    sessionLog.debug(`Lazy-loaded ${managed.messages.length} messages for session ${managed.id}`)

    // Queue recovery: find orphaned queued messages from crash/restart and re-queue them
    const orphanedQueued = managed.messages.filter(m =>
      m.role === 'user' && m.isQueued === true
    )
    if (orphanedQueued.length > 0) {
      sessionLog.info(`Recovering ${orphanedQueued.length} queued message(s) for session ${managed.id}`)
      for (const msg of orphanedQueued) {
        managed.messageQueue.push({
          message: msg.content,
          messageId: msg.id,
          attachments: undefined,  // Attachments already stored on disk
          storedAttachments: msg.attachments,
          options: recoveredOptions(msg),
        })
      }
      // Process queue when session becomes active (will be triggered by first message or interaction)
      // Use setImmediate to avoid blocking the load and allow session state to settle. Due now, so
      // a send that triggered this load is queued behind the recovered messages.
      if (!managed.isProcessing && managed.messageQueue.length > 0) {
        const releaseReplay = this.reserveQueueReplay(managed)
        setImmediate(() => {
          this.processNextQueuedMessage(managed.id, releaseReplay)
        })
      }
    }
  }
  const cutOff = storedSession !== null && noteUnfinishedTurn(managed, () => this.monotonic())
  managed.messagesLoaded = true
  if (cutOff) this.persistSession(managed)
}
