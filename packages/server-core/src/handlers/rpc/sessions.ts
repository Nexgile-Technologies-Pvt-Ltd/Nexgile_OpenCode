import { existsSync, watch } from '@nexgile/shared/utils/guarded-fs'
import { writeFile, stat } from '@nexgile/shared/utils/guarded-fs-promises'
import { join } from 'path'
import { CodedError, RPC_CHANNELS, type FileAttachment, type SendMessageOptions, type SessionEvent } from '@nexgile/shared/protocol'
import type { StoredAttachment } from '@nexgile/core/types'
import { anyoneDrafts, getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { perf } from '@nexgile/shared/utils'
import { isValidThinkingLevel, THINKING_LEVEL_IDS } from '@nexgile/shared/agent/thinking-levels'
import { isPermissionMode, PERMISSION_MODE_ORDER } from '@nexgile/shared/agent/modes'
import { getManagedSettings, permissionModeNotAllowedMessage } from '@nexgile/shared/managed-settings'

const VALID_THINKING_LEVELS_LIST = THINKING_LEVEL_IDS.map(id => `'${id}'`).join(', ')
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import type { ISessionManager } from '../session-manager-interface'
import { authorOf, personBehind, withAuthor } from '../message-author'
import { setTransferableHandler } from './transfer'
import { rememberSessionChoice } from './session-choice'
import { mayRaiseTaskLimits, ONLY_OWNERS_RAISE } from '../task-limit-rights'
import { getThreadsService, threadsServiceStarted } from '../../threads/service'
import { SENT_MEANWHILE } from '../../sessions/session-manager/checkpoints'
import { projectMoveDestination, projectMoveSelection, projectRestoreStates } from '../../sessions/project-move'
import { loadExportArtifacts } from '../../artifacts/export-cards'
import { mustNotLeadOut, readProjectFile } from '@nexgile/shared/agent/project-files'

/** The versions a chat's artifact cards show, for its export (ART-21); none when its workspace is unknown. */
async function exportArtifactsFor(session: { workspaceId?: string; messages: Array<{ artifact?: { id: string; version: number; action: string } }> }) {
  const rootPath = session.workspaceId ? getWorkspaceByNameOrId(session.workspaceId)?.rootPath : undefined
  if (!rootPath || !session.messages.some(m => m.artifact)) return undefined
  return loadExportArtifacts(rootPath, session.messages)
}

/**
 * A chat to take along: as a Markdown document, as an offline HTML document (the desktop app also prints it to PDF), or where its folder
 * is. The client decides where to save it. It holds what the chat shows to the person who asks (`viewerId`), and it changes nothing.
 */
async function copyOfChat(sessionManager: ISessionManager, sessionId: string, as: unknown, { viewerId, includeToolCalls }: { viewerId?: string; includeToolCalls?: boolean } = {}) {
  if (as === 'path') {
    const path = sessionManager.getSessionPath(sessionId)
    return path ? { success: true, path } : { success: false }
  }
  if (as !== 'markdown' && as !== 'html') throw new Error('A chat is copied as markdown, html or path')
  const session = await sessionManager.getSession(sessionId)
  if (!session) return { success: false, error: `Session ${sessionId} not found` }
  const options = { includeToolCalls: includeToolCalls !== false, artifacts: await exportArtifactsFor(session), viewerId }
  if (as === 'markdown') {
    const { sessionToMarkdown } = await import('@nexgile/shared/sessions')
    const { markdown, fileName } = sessionToMarkdown(session, options)
    return { success: true, markdown, fileName }
  }
  const { sessionToHtml } = await import('@nexgile/shared/export')
  const { html, baseName } = sessionToHtml(session, options)
  return { success: true, html, baseName }
}

/** What one client (window or tab) watches: a chat's folder, told through its own server. */
interface ClientSessionWatchState {
  folder: string
  sessionId: string
  debounceTimer: ReturnType<typeof setTimeout> | null
  /** Sends `sessions:filesChanged` to this client */
  tell: () => void
}

/**
 * A chat folder's one recursive watcher, shared by every client that watches the chat, and kept for
 * `SESSION_FOLDER_WATCH_IDLE_MS` after the last one leaves. On Bun 1.3.10 a recursive `fs.watch` closed
 * soon after it opened, while folders are made or removed under it, can stop every file system call of
 * the process for good: the browser opens and closes the Session files card (each a watch and an unwatch)
 * several times a second while a chat writes its files, and in CI the runner's `sessions:getFiles`,
 * `artifacts:list` and `sessions:sendMessage` then never answered. A watcher is therefore never closed
 * until it has been idle a while, and a client that comes back to the chat meanwhile takes it up again.
 */
interface SessionFolderWatch {
  watcher: import('fs').FSWatcher
  clients: Set<string>
  closeTimer: ReturnType<typeof setTimeout> | null
}

/** How long a chat folder's watcher stays open after its last client left. */
export const SESSION_FOLDER_WATCH_IDLE_MS = 10_000
let folderWatchIdleMs = SESSION_FOLDER_WATCH_IDLE_MS

// Per-client session file watcher state (supports concurrent windows/clients safely)
const clientSessionWatches = new Map<string, ClientSessionWatchState>()
// The open watchers, by chat folder
const sessionFolderWatches = new Map<string, SessionFolderWatch>()

/** For tests: the chat folders with an open watcher, and the idle time before one closes. */
export const sessionFolderWatchesForTests = {
  open: (): string[] => [...sessionFolderWatches.keys()],
  setIdleMs: (ms: number): void => { folderWatchIdleMs = ms },
}

const SESSION_GET_LOG_ID_LIMIT = 25

/** RUN_UTILITY_COMPLETION's prompt cap: Crafty sends at most 20,000 selected characters plus its instructions. */
const MAX_UTILITY_PROMPT_CHARS = 50_000

function summarizeIds(ids: Iterable<string>, limit = SESSION_GET_LOG_ID_LIMIT) {
  const all = Array.from(ids)
  return {
    count: all.length,
    ids: all.slice(0, limit),
    truncated: all.length > limit,
  }
}

function sessionWorkspaceDistribution(sessions: Array<{ workspaceId?: string }>): Record<string, number> {
  const distribution: Record<string, number> = {}
  for (const session of sessions) {
    const key = session.workspaceId || '(missing)'
    distribution[key] = (distribution[key] ?? 0) + 1
  }
  return distribution
}

/**
 * Clean up session file watcher for a client.
 * Called from main process disconnect hooks to prevent watcher leaks.
 */
export function cleanupSessionFileWatchForClient(clientId: string): void {
  const state = clientSessionWatches.get(clientId)
  if (!state) return

  if (state.debounceTimer) {
    clearTimeout(state.debounceTimer)
    state.debounceTimer = null
  }
  clientSessionWatches.delete(clientId)

  const folderWatch = sessionFolderWatches.get(state.folder)
  if (!folderWatch) return
  folderWatch.clients.delete(clientId)
  if (folderWatch.clients.size === 0) closeWhenIdle(state.folder, folderWatch)
}

/** Closes a chat folder's watcher once it has had no client for `folderWatchIdleMs` (see `SessionFolderWatch`). */
function closeWhenIdle(folder: string, folderWatch: SessionFolderWatch): void {
  if (folderWatch.closeTimer) clearTimeout(folderWatch.closeTimer)
  folderWatch.closeTimer = setTimeout(() => {
    folderWatch.closeTimer = null
    if (folderWatch.clients.size > 0) return
    if (sessionFolderWatches.get(folder) === folderWatch) sessionFolderWatches.delete(folder)
    try {
      folderWatch.watcher.close()
    } catch {
      // already closed
    }
  }, folderWatchIdleMs)
  folderWatch.closeTimer.unref?.()
}

/**
 * The chat folder's watcher, opened when there is none. Its changes go to each client watching the
 * folder, debounced per client (100 ms) so a burst of writes is one message.
 */
function sessionFolderWatch(folder: string, log: { warn: (...args: unknown[]) => void }): SessionFolderWatch {
  const existing = sessionFolderWatches.get(folder)
  if (existing) {
    if (existing.closeTimer) {
      clearTimeout(existing.closeTimer)
      existing.closeTimer = null
    }
    return existing
  }
  const folderWatch: SessionFolderWatch = {
    watcher: watch(folder, { recursive: true }, (_eventType, filename) => {
      // Ignore internal files and hidden files
      if (filename && (filename.includes('session.jsonl') || filename.startsWith('.'))) return
      for (const clientId of folderWatch.clients) {
        const state = clientSessionWatches.get(clientId)
        if (!state || state.folder !== folder) continue
        if (state.debounceTimer) clearTimeout(state.debounceTimer)
        state.debounceTimer = setTimeout(() => {
          state.debounceTimer = null
          if (clientSessionWatches.get(clientId) === state) state.tell()
        }, 100)
      }
    }),
    clients: new Set(),
    closeTimer: null,
  }
  // Without a listener an 'error' event throws: Bun 1.3.10 emits ENOENT when a folder made under the
  // watch goes again before it is watched (a chat's checkpoints, a removed build folder), and the
  // watcher goes on. Only when the chat's own folder went (the chat was deleted) is it given up: no
  // client is told any more, and the next watch opens a new watcher.
  folderWatch.watcher.on('error', (error: unknown) => {
    if (existsSync(folder)) return
    log.warn('Session folder watcher stopped:', error instanceof Error ? error.message : String(error))
    if (sessionFolderWatches.get(folder) === folderWatch) sessionFolderWatches.delete(folder)
    for (const clientId of folderWatch.clients) {
      const state = clientSessionWatches.get(clientId)
      if (state?.folder !== folder) continue
      if (state.debounceTimer) clearTimeout(state.debounceTimer)
      clientSessionWatches.delete(clientId)
    }
    folderWatch.clients.clear()
    closeWhenIdle(folder, folderWatch)
  })
  folderWatch.watcher.unref?.()
  sessionFolderWatches.set(folder, folderWatch)
  return folderWatch
}

/** A file or folder that went away between the folder's listing and the look at it. */
function isGone(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/**
 * Folders of a chat that the app keeps for itself: file snapshots for Restore and Revert (KR-107/108), how files were
 * before the chat changed them (Review changes), texts of the person's editor that are not saved (CLI-3), what hooks set
 * for later commands, and the transcript's anchors.
 */
const APP_FOLDERS: ReadonlySet<string> = new Set(['checkpoints', 'editor-texts', 'file-baselines', 'hook-env', 'meta'])

// Recursive directory scanner for session files
// Filters out internal files (session.jsonl and the copies a save writes before moving them over it) and hidden
// files (. prefix). Returns only non-empty directories.
// A file that goes away while the folder is read is left out, never the whole list: each save of the chat writes
// `session.jsonl.tmp` and moves it over `session.jsonl`, so the copy can be listed and gone a moment later. That
// emptied the chat's Session files list on GitHub's Windows runner (editor.e2e.ts, Tests run 48861475829).
async function scanSessionDirectory(dirPath: string, top = true): Promise<import('@nexgile/shared/protocol').SessionFile[]> {
  const { readdir, stat } = await import('@nexgile/shared/utils/guarded-fs-promises')
  let entries: import('fs').Dirent[]
  try {
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch (error) {
    if (!top && isGone(error)) return []
    throw error
  }
  const files: import('@nexgile/shared/protocol').SessionFile[] = []

  for (const entry of entries) {
    // Skip internal and hidden files: the transcript, its save copies (`session.jsonl.tmp`,
    // `session.jsonl.header.tmp`), and the app's own folders.
    if (entry.name === 'session.jsonl' || entry.name.startsWith('session.jsonl.') || entry.name.startsWith('.') || (top && APP_FOLDERS.has(entry.name))) continue

    const fullPath = join(dirPath, entry.name)

    if (entry.isDirectory()) {
      // Recursively scan subdirectory
      const children = await scanSessionDirectory(fullPath, false)
      // Only include non-empty directories
      if (children.length > 0) {
        files.push({
          name: entry.name,
          path: fullPath,
          type: 'directory',
          children,
        })
      }
    } else {
      let stats: import('fs').Stats
      try {
        stats = await stat(fullPath)
      } catch (error) {
        if (isGone(error)) continue
        throw error
      }
      files.push({
        name: entry.name,
        path: fullPath,
        type: 'file',
        size: stats.size,
      })
    }
  }

  // Sort: directories first, then alphabetically
  return files.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
    return a.name.localeCompare(b.name)
  })
}

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.sessions.GET,
  RPC_CHANNELS.sessions.GET_UNREAD_SUMMARY,
  RPC_CHANNELS.sessions.MARK_ALL_READ,
  RPC_CHANNELS.sessions.CREATE,
  RPC_CHANNELS.sessions.DELETE,
  RPC_CHANNELS.sessions.GET_MESSAGES,
  RPC_CHANNELS.sessions.GET_METADATA,
  RPC_CHANNELS.sessions.RUN_UTILITY_COMPLETION,
  RPC_CHANNELS.sessions.SEND_MESSAGE,
  RPC_CHANNELS.sessions.CANCEL,
  RPC_CHANNELS.sessions.KILL_SHELL,
  RPC_CHANNELS.sessions.GET_BACKGROUND_TASK_OUTPUT,
  RPC_CHANNELS.sessions.STOP_BACKGROUND_TASK,
  RPC_CHANNELS.sessions.RESPOND_TO_PERMISSION,
  RPC_CHANNELS.sessions.RESPOND_TO_USER_QUESTION,
  RPC_CHANNELS.sessions.RESPOND_TO_CREDENTIAL,
  RPC_CHANNELS.sessions.RESPOND_TO_ELICITATION,
  RPC_CHANNELS.sessions.COMMAND,
  RPC_CHANNELS.sessions.GET_PENDING_PLAN_EXECUTION,
  RPC_CHANNELS.sessions.GET_PERMISSION_MODE_STATE,
  RPC_CHANNELS.sessions.SEARCH_CONTENT,
  RPC_CHANNELS.sessions.GET_FILES,
  RPC_CHANNELS.sessions.GET_NOTES,
  RPC_CHANNELS.sessions.SET_NOTES,
  RPC_CHANNELS.sessions.WATCH_FILES,
  RPC_CHANNELS.sessions.UNWATCH_FILES,
  RPC_CHANNELS.sessions.EXPORT,
  RPC_CHANNELS.sessions.GET_COPY,
  RPC_CHANNELS.sessions.IMPORT,
  RPC_CHANNELS.sessions.EXPORT_REMOTE_TRANSFER,
  RPC_CHANNELS.sessions.IMPORT_REMOTE_TRANSFER,
] as const

export function registerSessionsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const { sessionManager, platform } = deps
  const log = platform.logger
  /** The threads service once something started it: the chat of a thread takes its thread along (THR-12). */
  const startedThreads = () => (threadsServiceStarted() ? getThreadsService() : undefined)
  const workspaceOf = (ctx: { workspaceId: string | null }, sessionId: string) => sessionManager.getSessionSnapshot(sessionId)?.workspaceId ?? ctx.workspaceId ?? ''

  // Get all sessions for the calling window's workspace
  // Waits for initialization to complete so sessions are never returned empty during startup
  server.handle(RPC_CHANNELS.sessions.GET, async (ctx) => {
    try {
      await sessionManager.waitForSessionsLoaded()
    } catch (error) {
      log.error('GET_SESSIONS continuing after initialization failure:', error)
    }
    const end = perf.start('rpc.getSessions')
    const windowWorkspaceId = ctx.webContentsId != null
      ? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId)
      : undefined
    const workspaceId = ctx.workspaceId ?? windowWorkspaceId
    const sessions = sessionManager.getSessions(workspaceId ?? undefined).map((session) => {
      const permissionModeState = sessionManager.getSessionPermissionModeState(session.id)
      return permissionModeState ? { ...session, permissionModeState } : session
    })
    end()

    log.info('[sessions:get] result', {
      ctxWorkspaceId: ctx.workspaceId,
      webContentsId: ctx.webContentsId,
      windowWorkspaceId,
      resolvedWorkspaceId: workspaceId,
      returnedCount: sessions.length,
      returnedWorkspaceIds: sessionWorkspaceDistribution(sessions),
      returnedIds: summarizeIds(sessions.map(s => s.id)),
    })

    return sessions
  })

  // Get unread summary across all workspaces
  server.handle(RPC_CHANNELS.sessions.GET_UNREAD_SUMMARY, async () => {
    try {
      await sessionManager.waitForSessionsLoaded()
    } catch (error) {
      log.error('GET_UNREAD_SUMMARY continuing after initialization failure:', error)
    }
    return sessionManager.getUnreadSummary()
  })

  server.handle(RPC_CHANNELS.sessions.MARK_ALL_READ, async (_ctx, workspaceId: string) => {
    return sessionManager.markAllSessionsRead(workspaceId)
  })

  // Get a single session with messages (for lazy loading)
  server.handle(RPC_CHANNELS.sessions.GET_MESSAGES, async (_ctx, sessionId: string) => {
    const end = perf.start('rpc.getSessionMessages')
    const session = await sessionManager.getSession(sessionId)
    end()
    return session
  })

  // One session's metadata without its messages (cheap, unlike GET_MESSAGES); null for an unknown id
  server.handle(RPC_CHANNELS.sessions.GET_METADATA, async (_ctx, sessionId: string) => {
    try {
      await sessionManager.waitForSessionsLoaded()
    } catch (error) {
      log.error('GET_METADATA continuing after initialization failure:', error)
    }
    return sessionManager.getSessionSnapshot(sessionId)
  })

  // Create a new session
  server.handle(RPC_CHANNELS.sessions.CREATE, async (ctx, workspaceId: string, options?: import('@nexgile/shared/protocol').CreateSessionOptions) => {
    const end = perf.start('rpc.createSession', { workspaceId })
    // On a cloud runner the caller's token names the member who started it (RUN-06: their own browser
    // profile); the desktop has none.
    const session = await sessionManager.createSession(workspaceId, options, { emitCreatedEvent: false, ...(ctx.principal?.sub ? { startedBy: ctx.principal.sub, worksFor: personBehind(ctx.principal) } : {}) })
    // The caller adds the session from this return value (App.tsx handleCreateSession), so it skips
    // the announcement and its hydrate round-trip; every other client of the workspace (another
    // window, Crafty, another device on this server) needs it to list the session.
    sessionManager.notifySessionCreated(workspaceId, session.id, { exclude: ctx.clientId })
    end()
    return session
  })

  // One completion outside any session (Crafty's Rewrite and Translate): nothing is stored. A client
  // can already run whole turns, so this adds no capability; the cap only keeps out runaway input.
  server.handle(RPC_CHANNELS.sessions.RUN_UTILITY_COMPLETION, async (
    _ctx,
    workspaceId: string,
    prompt: string,
    options?: { llmConnection?: unknown; model?: unknown },
  ) => {
    if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('The prompt is empty.')
    if (prompt.length > MAX_UTILITY_PROMPT_CHARS) {
      throw new Error(`The prompt is too long (over ${MAX_UTILITY_PROMPT_CHARS} characters).`)
    }
    const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
    return sessionManager.runUtilityCompletion(workspaceId, prompt, {
      llmConnection: text(options?.llmConnection),
      model: text(options?.model),
    })
  })

  // Delete a session. With `ifUnused` a window drops the empty chat it leaves: not when somebody has written in it, which
  // that window may not know (a colleague's box, the person's other tab, a message that was sent this moment)
  server.handle(RPC_CHANNELS.sessions.DELETE, async (_ctx, sessionId: string, options?: { ifUnused?: boolean }): Promise<{ kept: true } | void> => {
    if (options?.ifUnused === true) {
      const session = await sessionManager.getSession(sessionId)
      if ((session?.messages.length ?? 0) > 0 || session?.isProcessing || anyoneDrafts(sessionId)) return { kept: true }
    }
    return sessionManager.deleteSession(sessionId)
  })

  // Send a message to a session (with optional file attachments).
  //
  // Behavior:
  //   - Awaits until the user message is persisted to disk and admitted
  //     (queued, steered, or its turn has started), then returns
  //     `{ accepted: true, messageId }`. This guarantees the message survives
  //     a mid-stream crash (#616).
  //   - The actual model-streaming work continues in the background; results
  //     flow back via SESSION_EVENT as before.
  //   - Pre-persist errors (session not found, etc.) reject the RPC so the
  //     caller can show a synchronous error.
  //   - Post-persist errors (model API failures, etc.) are routed via the
  //     event stream as today.
  // attachments: FileAttachment[] for Claude (has content), storedAttachments: StoredAttachment[] for persistence (has thumbnailBase64)
  server.handle(RPC_CHANNELS.sessions.SEND_MESSAGE, async (ctx, sessionId: string, message: string, attachments?: FileAttachment[], storedAttachments?: StoredAttachment[], options?: SendMessageOptions) => {
    // Capture the caller's clientId for error routing
    const callerClientId = ctx.clientId

    return await new Promise<{ accepted: true; messageId: string }>((resolve, reject) => {
      let acked = false
      const onAck = (messageId: string) => {
        if (!acked) {
          acked = true
          resolve({ accepted: true, messageId })
        }
      }

      const deliver = (text: string, sendOptions: SendMessageOptions | undefined) => {
        const sent = sessionManager.sendMessage(sessionId, text, attachments, storedAttachments, sendOptions, undefined, undefined, onAck, { callerClientId })
        sent
          .then(() => {
            // sendMessage finished without firing onAck — should not happen in
            // practice (every code path that creates a user message acks).
            // Treat as a defensive failure rather than silently dropping.
            if (!acked) {
              acked = true
              reject(new Error('sendMessage completed without persisting a user message'))
            }
          })
          .catch(err => {
            log.error('Error in sendMessage:', err)
            if (!acked) {
              // Pre-persist error — surface synchronously to the caller.
              acked = true
              reject(err)
              return
            }
            // Post-persist error — route via the event stream as today.
            pushTyped(server, RPC_CHANNELS.sessions.EVENT, { to: 'client', clientId: callerClientId }, {
              type: 'error',
              sessionId,
              error: err instanceof Error ? err.message : 'Unknown error'
            } as SessionEvent)
            pushTyped(server, RPC_CHANNELS.sessions.EVENT, { to: 'client', clientId: callerClientId }, {
              type: 'complete',
              sessionId
            } as SessionEvent)
          })
        return sent
      }

      const own = withAuthor(options, ctx.principal)
      const threads = startedThreads()
      if (!threads) {
        void deliver(message, own)
        return
      }
      // On the page of a thread's chat, the thread takes the words as it does those of its pane
      threads.sendFromChat(workspaceOf(ctx, sessionId), sessionId, message, { options: own ?? {}, deliver, notSent: reject })
        .then(taken => { if (!taken) void deliver(message, own) })
        .catch(reject)
    })
  })

  // Cancel processing
  server.handle(RPC_CHANNELS.sessions.CANCEL, async (_ctx, sessionId: string, silent?: boolean) => {
    return sessionManager.cancelProcessing(sessionId, silent)
  })

  // Background tasks: what one has written so far (the task chip's card), and stopping one.
  // `sessions:killShell` is the older name of the stop channel (shells only).
  server.handle(RPC_CHANNELS.sessions.GET_BACKGROUND_TASK_OUTPUT, async (_ctx, sessionId: string, taskId: string, kind?: 'agent' | 'shell' | 'workflow') => {
    return sessionManager.getBackgroundTaskOutput(sessionId, taskId, kind)
  })
  server.handle(RPC_CHANNELS.sessions.STOP_BACKGROUND_TASK, async (_ctx, sessionId: string, taskId: string) => {
    return sessionManager.stopBackgroundTask(sessionId, taskId)
  })
  server.handle(RPC_CHANNELS.sessions.KILL_SHELL, async (_ctx, sessionId: string, shellId: string) => {
    return sessionManager.stopBackgroundTask(sessionId, shellId)
  })

  // Respond to a permission request (bash command approval)
  // Returns true if the response was delivered, false if agent/session is gone
  server.handle(RPC_CHANNELS.sessions.RESPOND_TO_PERMISSION, async (_ctx, sessionId: string, requestId: string, allowed: boolean, alwaysAllow: boolean, options?: import('@nexgile/shared/protocol').PermissionResponseOptions) => {
    return sessionManager.respondToPermission(sessionId, requestId, allowed, alwaysAllow, options)
  })

  // Respond to a credential request (secure auth input)
  // Returns true if the response was delivered, false if agent/session is gone
  server.handle(RPC_CHANNELS.sessions.RESPOND_TO_CREDENTIAL, async (_ctx, sessionId: string, requestId: string, response: import('@nexgile/shared/protocol').CredentialResponse) => {
    return sessionManager.respondToCredential(sessionId, requestId, response)
  })

  // Answer an MCP server's request for input (MCP-07). False when it is no longer waiting
  server.handle(RPC_CHANNELS.sessions.RESPOND_TO_ELICITATION, async (_ctx, sessionId: string, requestId: string, answer: import('@nexgile/shared/protocol').McpElicitationAnswer) => {
    return sessionManager.respondToMcpElicitation(sessionId, requestId, answer)
  })

  // Answer the agent's question (ask_followup_question / ask_questions). False when it is no longer waiting
  server.handle(RPC_CHANNELS.sessions.RESPOND_TO_USER_QUESTION, async (ctx, sessionId: string, requestId: string, answer: import('@nexgile/shared/protocol').UserQuestionAnswer) => {
    return sessionManager.respondToUserQuestion(sessionId, requestId, answer, undefined, authorOf(ctx.principal)?.id)
  })

  // ==========================================================================
  // Consolidated Command Handlers
  // ==========================================================================

  /**
   * Restore and Edit take out everything after a message. In a chat that several people use, a colleague may have
   * written since the person was asked: their message went, and the reply to it stopped, without a word to anybody.
   */
  const assertNothingSentSince = async (sessionId: string, seen: string | undefined): Promise<void> => {
    if (seen && await sessionManager.lastPromptId(sessionId) !== seen) throw new Error(SENT_MEANWHILE)
  }

  // Session commands - consolidated handler for session operations
  server.handle(RPC_CHANNELS.sessions.COMMAND, async (
    ctx,
    sessionId: string,
    command: import('@nexgile/shared/protocol').SessionCommand
  ) => {
    switch (command.type) {
      case 'flag':
        return sessionManager.flagSession(sessionId)
      case 'unflag':
        return sessionManager.unflagSession(sessionId)
      case 'archive':
        return sessionManager.archiveSession(sessionId)
      case 'unarchive':
        return sessionManager.unarchiveSession(sessionId)
      case 'rename':
        return sessionManager.renameSession(sessionId, command.name)
      case 'setSessionStatus':
        return sessionManager.setSessionStatus(sessionId, command.state)
      case 'markRead':
        return sessionManager.markSessionRead(sessionId)
      case 'markUnread':
        return sessionManager.markSessionUnread(sessionId)
      case 'setActiveViewing':
        // Track which session each window is viewing (for unread state machine)
        if (command.viewing === false) return sessionManager.endActiveViewing(ctx.clientId, sessionId)
        return sessionManager.setActiveViewingSession(sessionId, ctx.clientId)
      case 'setPermissionMode': {
        // An unknown mode would fall through to Explore's checks in shouldAllowToolInMode.
        if (!isPermissionMode(command.mode)) {
          throw new Error(`Invalid permission mode: ${String(command.mode)}. Valid values: ${PERMISSION_MODE_ORDER.join(', ')}`)
        }
        // The app does not offer a level the organization forbids; asked for anyway, it is refused in words
        const forbidden = permissionModeNotAllowedMessage(getManagedSettings(sessionId), command.mode)
        if (forbidden) throw new Error(forbidden)
        return sessionManager.setSessionPermissionMode(sessionId, command.mode)
      }
      case 'setThinkingLevel':
        // Validate thinking level before passing to session manager
        if (!isValidThinkingLevel(command.level)) {
          throw new Error(`Invalid thinking level: ${command.level}. Valid values: ${VALID_THINKING_LEVELS_LIST}`)
        }
        sessionManager.setSessionThinkingLevel(sessionId, command.level)
        // COW-04: the next new chat starts on it
        rememberSessionChoice(await sessionManager.getSession(sessionId), 'thinkingLevel')
        return
      case 'goOnAfterBudget': {
        if (command.when === 'never') return sessionManager.leaveBudgetWait(sessionId)
        if (command.when !== 'now') throw new Error(`Invalid value: ${String(command.when)}. Expected now or never`)
        if (command.model !== undefined) {
          if (typeof command.model !== 'string' || typeof command.connection !== 'string') throw new Error('A model needs the connection that it belongs to')
          const chat = await sessionManager.getSession(sessionId)
          if (!chat) throw new Error('Session not found')
          await sessionManager.updateSessionModel(sessionId, chat.workspaceId, command.model, command.connection, { remember: false })
        }
        return sessionManager.goOnWith?.(sessionId, true)
      }
      case 'setCodingMode':
        if (typeof command.enabled !== 'boolean') {
          throw new Error(`Invalid coding mode value: ${String(command.enabled)}. Expected a boolean`)
        }
        return sessionManager.setSessionCodingMode(sessionId, command.enabled)
      case 'setMemoryEnabled':
        if (typeof command.enabled !== 'boolean') {
          throw new Error(`Invalid memory value: ${String(command.enabled)}. Expected a boolean`)
        }
        return sessionManager.setSessionMemoryEnabled(sessionId, command.enabled)
      case 'setAgent':
        if (command.agentId !== null && typeof command.agentId !== 'string') {
          throw new Error(`Invalid agent id: ${String(command.agentId)}. Expected a string or null`)
        }
        return sessionManager.setSessionAgent(sessionId, command.agentId)
      case 'setMode':
        if (typeof command.modeSlug !== 'string' || !command.modeSlug.trim()) {
          throw new Error(`Invalid mode: ${String(command.modeSlug)}. Expected a mode slug`)
        }
        return sessionManager.setSessionMode(sessionId, command.modeSlug)
      case 'planExitChoice':
        if (typeof command.messageId !== 'string' || !command.messageId) throw new Error('planExitChoice needs the plan message id')
        if (command.choice !== 'implement' && command.choice !== 'refine' && command.choice !== 'fresh') {
          throw new Error(`Invalid plan choice: ${String(command.choice)}`)
        }
        return sessionManager.choosePlanExit(sessionId, command.messageId, command.choice, command.review)
      case 'planPreviewEdit':
        return sessionManager.editPlanPreview(sessionId, command)
      case 'setSupervised':
        if (typeof command.enabled !== 'boolean') {
          throw new Error(`Invalid supervised value: ${String(command.enabled)}. Expected a boolean`)
        }
        return sessionManager.setSessionSupervised(sessionId, command.enabled)
      case 'setCostLimit':
        // AUT-5: of a chat that a task started, it is the limit of the task
        if (!mayRaiseTaskLimits(ctx) && sessionManager.isAboveTaskLimit?.(sessionId, command.usd)) throw new CodedError('FORBIDDEN_ROLE', ONLY_OWNERS_RAISE)
        return sessionManager.setSessionCostLimit(sessionId, command.usd)
      case 'respondHookConfirm':
        if (typeof command.messageId !== 'string' || !command.messageId) {
          throw new Error('respondHookConfirm needs the card message id')
        }
        if (command.value !== null && typeof command.value !== 'string') {
          throw new Error(`Invalid hook confirm answer: ${String(command.value)}. Expected an option value or null`)
        }
        return sessionManager.respondHookConfirm(sessionId, command.messageId, command.value)
      case 'skillProposalAction':
        if (typeof command.messageId !== 'string' || !command.messageId) {
          throw new Error('skillProposalAction needs the card message id')
        }
        if (!['review', 'save', 'dismiss', 'turnOff'].includes(command.action)) {
          throw new Error(`Invalid skill suggestion action: ${String(command.action)}`)
        }
        if (command.scope !== undefined && !['project', 'workspace', 'global'].includes(command.scope)) {
          throw new Error(`Invalid place to save a skill: ${String(command.scope)}`)
        }
        return sessionManager.respondSkillProposal(sessionId, command.messageId, command.action, command.scope)
      case 'continueInNewSession':
        return sessionManager.continueSessionInNewSession(sessionId, command.codingMode === true)
      case 'updateWorkingDirectory':
        return sessionManager.updateWorkingDirectory(sessionId, command.dir)
      case 'setAdditionalDirectories':
        return { dirs: sessionManager.setSessionAdditionalDirectories(sessionId, command.dirs) }
      case 'setSources':
        return sessionManager.setSessionSources(sessionId, command.sourceSlugs)
      case 'setLabels':
        return sessionManager.setSessionLabels(sessionId, command.labels)
      case 'setProjectId': {
        // Checked here: the wire can carry anything (a string was once spread into characters)
        const [, ...additionalSessionIds] = projectMoveSelection(sessionId, command.additionalSessionIds)
        return sessionManager.setSessionProjectId(sessionId, projectMoveDestination(command.projectId), additionalSessionIds)
      }
      case 'restoreProjectIds':
        return sessionManager.restoreSessionProjects(sessionId, projectRestoreStates(command.sessions))
      case 'setKanbanColumn':
        return sessionManager.setKanbanColumn(sessionId, command.column)
      case 'showInFinder': {
        const sessionPath = sessionManager.getSessionPath(sessionId)
        if (sessionPath) {
          deps.platform.showItemInFolder?.(sessionPath)
        }
        return
      }
      case 'copyPath':
        return copyOfChat(sessionManager, sessionId, 'path')
      case 'saveUiPreviewToProject': {
        // ART-04: the preview stays in the session's folder until the person clicks Save to folder
        if (typeof command.path !== 'string' || !command.path) {
          throw new Error('saveUiPreviewToProject needs the preview file path')
        }
        const session = await sessionManager.getSession(sessionId)
        if (!session) return { success: false, error: 'not_a_preview' }
        const { saveUiPreviewToProject } = await import('../../sessions/ui-preview-save')
        const result = await saveUiPreviewToProject({
          sessionFolderPath: sessionManager.getSessionPath(sessionId),
          workingDirectory: session.workingDirectory,
          path: command.path,
        })
        if (!result.success) log.warn(`saveUiPreviewToProject refused for ${sessionId}: ${result.error}${result.message ? ` (${result.message})` : ''}`)
        return result
      }
      case 'exportMarkdown':
        return copyOfChat(sessionManager, sessionId, 'markdown', { viewerId: authorOf(ctx.principal)?.id, includeToolCalls: command.includeToolCalls })
      case 'exportHtml':
        return copyOfChat(sessionManager, sessionId, 'html', { viewerId: authorOf(ctx.principal)?.id, includeToolCalls: command.includeToolCalls })
      case 'refreshTitle':
        log.info(`IPC: refreshTitle received for session ${sessionId}`)
        return sessionManager.refreshTitle(sessionId)
      // Connection selection, including an explicit compatible account switch
      case 'setConnection':
        log.info(`IPC: setConnection received for session ${sessionId}, connection: ${command.connectionSlug}`)
        await sessionManager.setSessionConnection(sessionId, command.connectionSlug, command.switchAccount)
        // COW-04: the next new chat starts on it
        rememberSessionChoice(await sessionManager.getSession(sessionId), 'connection')
        return
      // Pending plan execution (Accept & Compact flow)
      case 'setPendingPlanExecution':
        return sessionManager.setPendingPlanExecution(sessionId, command.planPath, command.draftInputSnapshot)
      case 'markCompactionComplete':
        return sessionManager.markCompactionComplete(sessionId)
      case 'markPendingPlanExecutionDispatched':
        return sessionManager.markPendingPlanExecutionDispatched(sessionId)
      case 'clearPendingPlanExecution':
        return sessionManager.clearPendingPlanExecution(sessionId)
      case 'addAnnotation':
        return sessionManager.addMessageAnnotation(sessionId, command.messageId, command.annotation)
      case 'removeAnnotation':
        return sessionManager.removeMessageAnnotation(sessionId, command.messageId, command.annotationId)
      case 'updateAnnotation':
        return sessionManager.updateMessageAnnotation(sessionId, command.messageId, command.annotationId, command.patch)
      case 'toggleReaction':
        return sessionManager.toggleMessageReaction(sessionId, command.messageId, command.emoji, authorOf(ctx.principal))
      case 'answerSourceSignIn':
        return sessionManager.answerSourceSignIn?.(sessionId, command.messageId, command.answer, authorOf(ctx.principal)?.id)
      case 'listCheckpoints':
        return sessionManager.listSessionCheckpoints(sessionId)
      case 'previewCheckpointRestore': {
        // Looked up first: a message that arrives meanwhile is one the person has not seen
        const lastPromptId = await sessionManager.lastPromptId(sessionId)
        const preview = await startedThreads()?.previewChatRestore(workspaceOf(ctx, sessionId), sessionId, command.messageId)
          ?? await sessionManager.previewCheckpointRestore(sessionId, command.messageId)
        return { ...preview, ...(lastPromptId ? { lastPromptId } : {}) }
      }
      case 'restoreCheckpoint':
        await assertNothingSentSince(sessionId, command.lastPromptId)
        // The chat's Restore: a reply that is running stops first. A thread's chat takes its thread along
        return await startedThreads()?.restoreChat(workspaceOf(ctx, sessionId), sessionId, command.messageId, { by: authorOf(ctx.principal)?.id })
          ?? sessionManager.restoreCheckpoint(sessionId, command.messageId, { stopReply: true, by: authorOf(ctx.principal)?.id })
      case 'editCheckpointMessage':
        await assertNothingSentSince(sessionId, command.lastPromptId)
        return await startedThreads()?.editChat(workspaceOf(ctx, sessionId), sessionId, command.messageId, command.text, authorOf(ctx.principal))
          ?? sessionManager.editCheckpointMessage(sessionId, command.messageId, command.text, authorOf(ctx.principal))
      case 'revertLatestTurn':
        return sessionManager.revertLatestTurn(sessionId, { includeLater: command.includeLater === true, ...(command.messageId ? { messageId: command.messageId } : {}) })
      case 'editorCommand':
        if (!command.request || typeof command.request.kind !== 'string') {
          throw new Error('editorCommand needs a request')
        }
        return sessionManager.runEditorCommand(sessionId, command.request, authorOf(ctx.principal)?.id)
      default: {
        const _exhaustive: never = command
        throw new Error(`Unknown session command: ${JSON.stringify(command)}`)
      }
    }
  })

  // Get pending plan execution state (for reload recovery)
  server.handle(RPC_CHANNELS.sessions.GET_PENDING_PLAN_EXECUTION, async (
    _ctx,
    sessionId: string
  ) => {
    return sessionManager.getPendingPlanExecution(sessionId)
  })

  // Get authoritative permission mode diagnostics for renderer reconciliation
  server.handle(RPC_CHANNELS.sessions.GET_PERMISSION_MODE_STATE, async (
    _ctx,
    sessionId: string
  ) => {
    return sessionManager.getSessionPermissionModeState(sessionId)
  })

  // ============================================================
  // Session Content Search
  // ============================================================

  // Search session content using ripgrep
  server.handle(RPC_CHANNELS.sessions.SEARCH_CONTENT, async (ctx, workspaceId: string, query: string, searchId?: string) => {
    const id = searchId || Date.now().toString(36)
    log.info('[search]','ipc:request', { searchId: id, queryLength: query.length })

    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) {
      log.warn('SEARCH_SESSIONS: Workspace not found:', workspaceId)
      return []
    }

    const { searchSessions } = await import('@nexgile/server-core/services')
    const { getWorkspaceSessionsPath } = await import('@nexgile/shared/workspaces')

    const sessionsDir = getWorkspaceSessionsPath(workspace.rootPath)
    log.debug(`SEARCH_SESSIONS: Searching in ${sessionsDir}`)

    const results = await searchSessions(query, sessionsDir, {
      timeout: 5000,
      maxMatchesPerSession: 3,
      maxSessions: 50,
      searchId: id,
      callerId: ctx.clientId,
    })

    // Filter out hidden sessions (e.g., mini edit sessions)
    const allSessions = await sessionManager.getSessions()
    const hiddenSessionIds = new Set(
      allSessions.filter(s => s.hidden).map(s => s.id)
    )
    const filteredResults = results.filter(r => !hiddenSessionIds.has(r.sessionId))

    log.info('[search]','ipc:response', { searchId: id, resultCount: filteredResults.length, totalFound: results.length })
    return filteredResults
  })

  // ============================================================
  // Session Info Panel (files, notes, file watching)
  // ============================================================

  // Get files in session directory (recursive tree structure)
  server.handle(RPC_CHANNELS.sessions.GET_FILES, async (_ctx, sessionId: string) => {
    const sessionPath = sessionManager.getSessionPath(sessionId)
    if (!sessionPath) return []

    try {
      return await scanSessionDirectory(sessionPath)
    } catch (error) {
      log.error('Failed to get session files:', error)
      return []
    }
  })

  // Start watching a session directory for file changes (per client)
  server.handle(RPC_CHANNELS.sessions.WATCH_FILES, async (ctx, sessionId: string) => {
    const clientId = ctx.clientId
    // Already watching this chat for this client (two Session files lists on one page): keep it
    if (clientSessionWatches.get(clientId)?.sessionId === sessionId) return
    cleanupSessionFileWatchForClient(clientId)

    const sessionPath = sessionManager.getSessionPath(sessionId)
    if (!sessionPath) return

    try {
      // No await before the client is in the map: a second request for this client then finds it
      const folderWatch = sessionFolderWatch(sessionPath, log)
      const state: ClientSessionWatchState = {
        folder: sessionPath,
        sessionId,
        debounceTimer: null,
        tell: () => pushTyped(server, RPC_CHANNELS.sessions.FILES_CHANGED, { to: 'client', clientId }, sessionId),
      }
      clientSessionWatches.set(clientId, state)
      folderWatch.clients.add(clientId)
    } catch (error) {
      log.error('Failed to start session file watcher:', error)
    }
  })

  // Stop watching session files for the calling client
  server.handle(RPC_CHANNELS.sessions.UNWATCH_FILES, async (ctx) => {
    cleanupSessionFileWatchForClient(ctx.clientId)
  })

  // Get session notes (reads notes.md from session directory)
  server.handle(RPC_CHANNELS.sessions.GET_NOTES, async (_ctx, sessionId: string) => {
    const sessionPath = sessionManager.getSessionPath(sessionId)
    if (!sessionPath) return ''

    try {
      const notesPath = join(sessionPath, 'notes.md')
      const content = (await readProjectFile(notesPath)).toString('utf-8')
      return content
    } catch {
      // File doesn't exist yet - return empty string
      return ''
    }
  })

  // Set session notes (writes to notes.md in session directory)
  server.handle(RPC_CHANNELS.sessions.SET_NOTES, async (_ctx, sessionId: string, content: string) => {
    const sessionPath = sessionManager.getSessionPath(sessionId)
    if (!sessionPath) {
      throw new Error(`Session not found: ${sessionId}`)
    }

    try {
      const notesPath = join(sessionPath, 'notes.md')
      mustNotLeadOut(notesPath)
      await writeFile(notesPath, content, 'utf-8')
    } catch (error) {
      log.error('Failed to save session notes:', error)
      throw error
    }
  })

  // ============================================
  // Export / Import / Dispatch
  // ============================================

  // Export a session as a portable bundle
  server.handle(RPC_CHANNELS.sessions.EXPORT, async (ctx, sessionId: string) => {
    await sessionManager.waitForInit()
    const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
    if (!workspaceId) throw new Error('No workspace context')

    const bundle = await sessionManager.exportSession(sessionId, workspaceId)
    if (!bundle) throw new Error(`Failed to export session ${sessionId}`)
    return bundle
  })

  server.handle(RPC_CHANNELS.sessions.GET_COPY, async (ctx, sessionId: string, as: unknown) =>
    copyOfChat(sessionManager, sessionId, as, { viewerId: authorOf(ctx.principal)?.id }))

  // Import a session bundle into a target workspace
  // targetWorkspaceId is passed explicitly (not from context) so the renderer
  // can import into any workspace the server manages, not just the active one.
  const importHandler = async (_ctx: any, targetWorkspaceId: string, bundle: unknown, mode: string) => {
    await sessionManager.waitForInit()
    if (!targetWorkspaceId || typeof targetWorkspaceId !== 'string') throw new Error('targetWorkspaceId is required')
    if (mode !== 'move' && mode !== 'fork') throw new Error(`Invalid dispatch mode: ${mode}`)

    return sessionManager.importSession(targetWorkspaceId, bundle as import('@nexgile/shared/sessions').SessionBundle, mode)
  }
  server.handle(RPC_CHANNELS.sessions.IMPORT, importHandler)
  // Also register as transferable so chunked transfer can invoke it on commit
  setTransferableHandler(RPC_CHANNELS.sessions.IMPORT, importHandler)

  // Export a session as a summarized remote-transfer payload.
  server.handle(RPC_CHANNELS.sessions.EXPORT_REMOTE_TRANSFER, async (ctx, sessionId: string) => {
    await sessionManager.waitForInit()
    const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
    if (!workspaceId) throw new Error('No workspace context')

    const payload = await sessionManager.exportRemoteSessionTransfer(sessionId, workspaceId)
    if (!payload) throw new Error(`Failed to export remote transfer for session ${sessionId}`)
    return payload
  })

  // Import a summarized remote-transfer payload into a target workspace.
  server.handle(RPC_CHANNELS.sessions.IMPORT_REMOTE_TRANSFER, async (_ctx, targetWorkspaceId: string, payload: import('@nexgile/shared/protocol').RemoteSessionTransferPayload) => {
    await sessionManager.waitForInit()
    if (!targetWorkspaceId || typeof targetWorkspaceId !== 'string') throw new Error('targetWorkspaceId is required')
    return sessionManager.importRemoteSessionTransfer(targetWorkspaceId, payload)
  })
}
