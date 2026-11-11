/**
 * Per-prompt checkpoints: Restore (KR-107) and Revert (KR-108).
 *
 * Every prompt that starts a turn gets a checkpoint, keyed by its user message id; the backends
 * snapshot each file a built-in edit tool is about to touch (see @nexgile/shared/checkpoints).
 *
 * - Restore at prompt N puts back every file touched in turns N..latest as it was at the start of
 *   turn N, and returns the conversation to just before N, in place: the messages from N on are
 *   dropped and the backend's context is cut at the last assistant reply before N (the same
 *   provider-native fork that branching uses, KR-109, aimed at this session itself).
 * - Revert undoes the latest turn's file changes and keeps the conversation.
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import { existsSync } from 'fs'
import { mkdir, rename } from 'fs/promises'
import { isAbsolute, join, relative } from 'path'
import { resolveBackendContext } from '@nexgile/shared/agent/backend'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { getSessionPath as getSessionStoragePath } from '@nexgile/shared/sessions'
import {
  applyCheckpointRestore,
  beginCheckpointTurn,
  clearActiveCheckpointTurn,
  deleteCheckpointTurns,
  getActiveCheckpointTurn,
  getCheckpointsRoot,
  getTurnBaseline,
  listCheckpointTurnIds,
  listTurnFiles,
  markCheckpointTurnReverted,
  planCheckpointRestore,
  readCheckpointManifest,
  setActiveCheckpointTurn,
  type CheckpointFileEntry,
  type CheckpointRestoreEntry,
  type TurnBaseline,
} from '@nexgile/shared/checkpoints'
import type {
  CheckpointRestoreOutcome,
  CheckpointRestorePreview,
  SessionCheckpoint,
  SessionCheckpointFile,
} from '@nexgile/shared/protocol'
import { generateMessageId, type Message } from '@nexgile/core/types'
import { sessionLog } from './runtime'
import { getClaudeTurnAnchor, getPiTurnAnchor, isClaudeMessageUuid } from './turn-anchors'
import { findPiCutBeforePrompt } from './pi-session-cut'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** Where a restore moves the Pi session files it forks from (inside the checkpoints folder, so it stays out of the Files panel). */
const RESTORED_BACKEND_DIR = '.restored-backend'

function sessionFolder(managed: ManagedSession): string {
  return getSessionStoragePath(managed.workspace.rootPath, managed.id)
}

function displayPathFor(managed: ManagedSession, path: string): string {
  const wd = managed.workingDirectory
  if (!wd || !isAbsolute(wd)) return path
  const rel = relative(wd, path)
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : path
}

function toCheckpointFile(managed: ManagedSession, entry: CheckpointFileEntry): SessionCheckpointFile {
  return {
    path: entry.path,
    displayPath: displayPathFor(managed, entry.path),
    existed: entry.existed,
    ...(entry.skipped ? { skipped: entry.skipped } : {}),
  }
}

function getManaged(this: SessionManager, sessionId: string): ManagedSession {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error(`Session ${sessionId} not found`)
  return managed
}

function assertIdle(managed: ManagedSession, action: string): void {
  if (managed.isProcessing || managed.messageQueue.length > 0) {
    throw new Error(`Stop the current response before you ${action}.`)
  }
}

/** The last prompt the user wrote: the one whose turn Revert undoes. */
function latestVisiblePrompt(messages: Message[]): Message | undefined {
  return messages.findLast(m => m.role === 'user' && !m.hidden)
}

/** Ids of the user messages from `messages` that have a checkpoint, in transcript order. */
async function checkpointTurnsInOrder(sessionPath: string, messages: Message[]): Promise<string[]> {
  const withCheckpoint = new Set(await listCheckpointTurnIds(sessionPath))
  return messages.filter(m => m.role === 'user' && withCheckpoint.has(m.id)).map(m => m.id)
}

/**
 * Called when a prompt starts a turn: take its checkpoint and make it the one edit tools record into.
 * Hidden turns (auto-retries, system nudges) are not prompts the user can restore to, so their
 * edits go into the checkpoint of the visible prompt they continue.
 */
export async function beginTurnCheckpoint(this: SessionManager, managed: ManagedSession, userMessage: Message, hidden: boolean): Promise<void> {
  const sessionPath = sessionFolder(managed)
  try {
    if (hidden) {
      const active = getActiveCheckpointTurn(managed.id)
      if (active) {
        active.workingDirectory = managed.workingDirectory
        return
      }
      const visible = latestVisiblePrompt(managed.messages)
      if (visible && await readCheckpointManifest(sessionPath, visible.id)) {
        setActiveCheckpointTurn(managed.id, { turnId: visible.id, sessionPath, workingDirectory: managed.workingDirectory })
        return
      }
    }
    await beginCheckpointTurn(sessionPath, userMessage.id)
    setActiveCheckpointTurn(managed.id, { turnId: userMessage.id, sessionPath, workingDirectory: managed.workingDirectory })
  } catch (error) {
    // A failed checkpoint must not stop the turn: edits simply have nothing to restore to.
    clearActiveCheckpointTurn(managed.id)
    sessionLog.warn(`Could not start checkpoint for session ${managed.id}:`, error)
  }
}

/** The session's checkpoints in transcript order, for the Restore and Revert actions. */
export async function listSessionCheckpoints(this: SessionManager, sessionId: string): Promise<SessionCheckpoint[]> {
  const managed = getManaged.call(this, sessionId)
  await this.ensureMessagesLoaded(managed)
  const sessionPath = sessionFolder(managed)
  const latest = latestVisiblePrompt(managed.messages)
  const checkpoints: SessionCheckpoint[] = []
  for (const turnId of await checkpointTurnsInOrder(sessionPath, managed.messages)) {
    const manifest = await readCheckpointManifest(sessionPath, turnId)
    if (!manifest) continue
    checkpoints.push({
      messageId: turnId,
      createdAt: manifest.createdAt,
      files: manifest.files.map(f => toCheckpointFile(managed, f)),
      ...(manifest.revertedAt ? { revertedAt: manifest.revertedAt } : {}),
      isLatest: turnId === latest?.id,
    })
  }
  return checkpoints
}

async function restorePlanFor(managed: ManagedSession, messageId: string): Promise<{ index: number; plan: CheckpointRestoreEntry[]; turnIds: string[] }> {
  const index = managed.messages.findIndex(m => m.id === messageId && m.role === 'user')
  if (index === -1) throw new Error('That message is no longer in this conversation.')
  const sessionPath = sessionFolder(managed)
  const turnIds = await checkpointTurnsInOrder(sessionPath, managed.messages.slice(index))
  if (turnIds[0] !== messageId) throw new Error('This message has no checkpoint to restore.')
  return { index, plan: await planCheckpointRestore(sessionPath, turnIds), turnIds }
}

function changesOf(managed: ManagedSession, plan: CheckpointRestoreEntry[]): CheckpointRestorePreview['changes'] {
  return plan
    .filter((p): p is CheckpointRestoreEntry & { action: 'write' | 'delete' | 'skip' } => p.action !== 'none')
    .map(p => ({ path: p.path, displayPath: displayPathFor(managed, p.path), action: p.action }))
}

/** What Restore at this prompt would change, for the confirmation dialog. */
export async function previewCheckpointRestore(this: SessionManager, sessionId: string, messageId: string): Promise<CheckpointRestorePreview> {
  const managed = getManaged.call(this, sessionId)
  await this.ensureMessagesLoaded(managed)
  const { index, plan } = await restorePlanFor(managed, messageId)
  return {
    messageId,
    changes: changesOf(managed, plan),
    removedMessageCount: managed.messages.length - index,
  }
}

/**
 * KR-107: files and conversation back to just before this prompt. `files: false` (THR-12) cuts the
 * conversation only: a thread's Conversation only rewind, or one whose worktree git already put back.
 */
export async function restoreCheckpoint(this: SessionManager, sessionId: string, messageId: string, options?: { files?: boolean }): Promise<CheckpointRestoreOutcome> {
  const managed = getManaged.call(this, sessionId)
  assertIdle(managed, 'restore a checkpoint')
  await this.ensureMessagesLoaded(managed)
  const sessionPath = sessionFolder(managed)
  const { index, plan, turnIds } = await restorePlanFor(managed, messageId)

  const result = options?.files === false
    ? { written: [], deleted: [], skipped: [], failed: [] }
    : await applyCheckpointRestore(sessionPath, plan.filter(p => p.action !== 'none'))
  const restoredPrompt = managed.messages[index]!.content
  // The same text may have been sent again later; the Pi cut has to find this copy.
  const occurrenceFromEnd = managed.messages.slice(index).filter(m => m.role === 'user' && m.content.includes(restoredPrompt)).length

  managed.messages = managed.messages.slice(0, index)
  const lastVisible = managed.messages.findLast(m => !m.hidden && (m.role === 'user' || m.role === 'assistant'))
  managed.lastMessageRole = lastVisible?.role as ManagedSession['lastMessageRole']
  managed.lastFinalMessageId = this.getLastFinalAssistantMessageId(managed.messages)
  if (managed.lastReadMessageId && !managed.messages.some(m => m.id === managed.lastReadMessageId)) {
    managed.lastReadMessageId = managed.lastFinalMessageId
  }
  managed.wasInterrupted = false

  try {
    await rewindBackendContext.call(this, managed, sessionPath, { prompt: restoredPrompt, occurrenceFromEnd })
  } catch (error) {
    // Files and transcript are already restored; never resume the old context with its later turns.
    sessionLog.warn(`Checkpoint restore: could not cut the backend context for ${managed.id}, starting a fresh one:`, error)
    managed.sdkSessionId = undefined
    managed.branchContextStrategy = undefined
    managed.branchFromSdkSessionId = undefined
    managed.branchFromSessionPath = undefined
    managed.branchFromSdkTurnId = undefined
  }

  clearActiveCheckpointTurn(managed.id)
  await deleteCheckpointTurns(sessionPath, turnIds)

  this.persistSession(managed)
  await this.flushSession(managed.id)
  this.sendEvent({ type: 'messages_truncated', sessionId, fromMessageId: messageId, restoredPrompt }, managed.workspace.id)
  sessionLog.info(`Restored session ${sessionId} to checkpoint ${messageId}: ${result.written.length} written, ${result.deleted.length} deleted, ${result.skipped.length} skipped, ${result.failed.length} failed`)
  return { ...result, restoredPrompt }
}

/**
 * Cut the backend's context so the agent continues from the end of the remaining conversation.
 *
 * Uses the branch machinery on the session itself: the context is forked from the current backend
 * session at the last assistant reply that is left (Claude `resumeSessionAt`, Pi branch at the
 * turn-anchor entry, or at the entry right before the restored prompt in the Pi session file).
 * When no anchor is known (older turns, a reply from another SDK session) the
 * new backend session is seeded with the remaining transcript instead, and when nothing is left
 * it simply starts fresh.
 */
async function rewindBackendContext(
  this: SessionManager,
  managed: ManagedSession,
  sessionPath: string,
  restored: { prompt: string; occurrenceFromEnd: number },
): Promise<void> {
  await this.disposeManagedAgentRuntime(managed, 'checkpoint restore')

  const previousSdkSessionId = managed.sdkSessionId
  managed.sdkSessionId = undefined
  managed.branchFromMessageId = undefined
  managed.branchContextStrategy = undefined
  managed.branchFromSdkSessionId = undefined
  managed.branchFromSessionPath = undefined
  managed.branchFromSdkCwd = undefined
  managed.branchFromSdkTurnId = undefined
  managed.branchSeedApplied = undefined
  managed.piSdkMessageToCraftMessage = undefined

  const wsConfig = loadWorkspaceConfig(managed.workspace.rootPath)
  const provider = resolveBackendContext({
    sessionConnectionSlug: managed.llmConnection,
    workspaceDefaultConnectionSlug: wsConfig?.defaults?.defaultLlmConnection,
    managedModel: managed.model,
  }).provider

  // Pi resumes whatever is in .pi-sessions; move it aside so the next start forks from it (or starts fresh).
  let piForkSource: string | undefined
  if (provider === 'pi') {
    const piSessions = join(sessionPath, '.pi-sessions')
    if (existsSync(piSessions)) {
      const archive = join(getCheckpointsRoot(sessionPath), RESTORED_BACKEND_DIR, `pi-${Date.now()}`)
      await mkdir(archive, { recursive: true })
      await rename(piSessions, join(archive, '.pi-sessions'))
      piForkSource = archive
    }
  }

  const lastReply = managed.messages.findLast(m => m.role === 'assistant' && !m.isIntermediate)
  if (!lastReply) return

  const seedFromTranscript = () => {
    managed.branchFromMessageId = lastReply.id
    managed.branchContextStrategy = 'seeded-fresh-session'
    managed.branchSeedApplied = false
  }

  if (provider === 'pi') {
    // The anchor saved for the last remaining reply; else the leaf right before the restored
    // prompt, read from the Pi session file (providers without message ids save no anchors).
    let anchor = piForkSource ? await getPiTurnAnchor(sessionPath, lastReply.id) : undefined
    if (!anchor && piForkSource) {
      try {
        anchor = findPiCutBeforePrompt(join(piForkSource, '.pi-sessions'), restored.prompt, restored.occurrenceFromEnd) ?? undefined
      } catch (error) {
        sessionLog.warn(`Checkpoint restore: could not read the Pi session file for ${managed.id}:`, error)
      }
    }
    if (!anchor || !piForkSource) {
      seedFromTranscript()
      return
    }
    managed.branchFromMessageId = lastReply.id
    managed.branchContextStrategy = 'sdk-fork'
    managed.branchFromSdkSessionId = previousSdkSessionId ?? 'restored'
    managed.branchFromSessionPath = piForkSource
    managed.branchFromSdkTurnId = anchor
    managed.branchSeedApplied = true
    // Fork now (as branch creation does), so the cut survives a restart before the next prompt.
    try {
      await this.getOrCreateAgent(managed)
      await managed.agent!.ensureBranchReady()
    } catch (error) {
      sessionLog.warn(`Checkpoint restore: Pi fork failed for ${managed.id}, seeding the transcript instead:`, error)
      await this.disposeManagedAgentRuntime(managed, 'checkpoint restore fallback')
      managed.sdkSessionId = undefined
      managed.branchFromSdkSessionId = undefined
      managed.branchFromSessionPath = undefined
      managed.branchFromSdkTurnId = undefined
      const partial = join(sessionPath, '.pi-sessions')
      if (existsSync(partial)) await rename(partial, join(piForkSource, `.pi-sessions-failed-${Date.now()}`))
      seedFromTranscript()
    }
    return
  }

  if (provider === 'anthropic') {
    const anchor = await getClaudeTurnAnchor(sessionPath, lastReply.id)
    if (anchor && previousSdkSessionId && anchor.sdkSessionId === previousSdkSessionId && isClaudeMessageUuid(anchor.sdkMessageUuid)) {
      managed.branchFromMessageId = lastReply.id
      managed.branchContextStrategy = 'sdk-fork'
      managed.branchFromSdkSessionId = previousSdkSessionId
      managed.branchFromSdkCwd = managed.sdkCwd
      managed.branchFromSdkTurnId = anchor.sdkMessageUuid
      managed.branchSeedApplied = true
      return
    }
  }

  seedFromTranscript()
}

/** KR-108: undo the latest turn's file changes; the conversation stays. */
export async function revertLatestTurn(this: SessionManager, sessionId: string): Promise<CheckpointRestoreOutcome> {
  const managed = getManaged.call(this, sessionId)
  assertIdle(managed, 'revert changes')
  await this.ensureMessagesLoaded(managed)
  const sessionPath = sessionFolder(managed)
  const latest = latestVisiblePrompt(managed.messages)
  if (!latest || !await readCheckpointManifest(sessionPath, latest.id)) {
    throw new Error('The latest turn has no checkpoint to revert.')
  }

  const plan = await planCheckpointRestore(sessionPath, [latest.id])
  const result = await applyCheckpointRestore(sessionPath, plan.filter(p => p.action !== 'none'))
  await markCheckpointTurnReverted(sessionPath, latest.id)

  const changed = result.written.length + result.deleted.length
  const notice: Message = {
    id: generateMessageId(),
    role: 'info',
    content: changed === 1
      ? 'Reverted the latest turn’s changes to 1 file.'
      : `Reverted the latest turn’s changes to ${changed} files.`,
    timestamp: this.monotonic(),
    infoLevel: result.failed.length > 0 ? 'warning' : 'success',
  }
  managed.messages.push(notice)
  this.persistSession(managed)
  await this.flushSession(managed.id)
  this.sendEvent({ type: 'info', sessionId, message: notice.content, level: notice.infoLevel, timestamp: notice.timestamp }, managed.workspace.id)
  sessionLog.info(`Reverted latest turn ${latest.id} of session ${sessionId}: ${result.written.length} written, ${result.deleted.length} deleted, ${result.failed.length} failed`)
  return result
}

/** A file's content at the start of a turn (null when the turn's edit tools did not touch it). Used by #34. */
export async function getCheckpointTurnBaseline(this: SessionManager, sessionId: string, turnId: string, path: string): Promise<TurnBaseline | null> {
  const managed = getManaged.call(this, sessionId)
  return getTurnBaseline(sessionFolder(managed), turnId, path)
}

/** The files a turn's edit tools touched. Used by #34. */
export async function listCheckpointTurnFiles(this: SessionManager, sessionId: string, turnId: string): Promise<CheckpointFileEntry[]> {
  const managed = getManaged.call(this, sessionId)
  return listTurnFiles(sessionFolder(managed), turnId)
}
