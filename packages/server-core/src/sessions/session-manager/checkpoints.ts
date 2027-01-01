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
import { mkdir, readFile, rename, rm, writeFile } from 'fs/promises'
import { isAbsolute, join, relative } from 'path'
import { resolveBackendContext } from '@nexgile/shared/agent/backend'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { getSessionPath as getSessionStoragePath } from '@nexgile/shared/sessions'
import {
  applyCheckpointRestore,
  beginCheckpointTurn,
  checkpointsSettled,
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
  sealCheckpointTurn,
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
import { generateMessageId, type Message, type MessageAuthor } from '@nexgile/core/types'
import type { FileAttachment } from '@nexgile/shared/protocol'
import { isClosedInCloud } from '@nexgile/shared/agent/cloud-path-guard'
import { readFileAttachment } from '@nexgile/shared/utils'
import { sessionLog } from './runtime'
import { getClaudeTurnAnchor, getPiTurnAnchor, isClaudeMessageUuid } from './turn-anchors'
import { findPiCutBeforePrompt } from './pi-session-cut'
import type { ManagedSession } from './managed-session'
import { assertPersonsPrompt } from '../persons-prompt'
import type { SessionManager } from '../SessionManager'
import { mustNotLeadOut } from '@nexgile/shared/agent/project-files'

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

/** How long a rewind waits for a reply it stopped to wind down (Stop forces that after 5s). */
const STOPPED_REPLY_SETTLE_MS = 7000

/**
 * The chat's Restore and Edit work while a reply runs, as in Claude: the reply stops first (as with
 * Stop, without the "Response interrupted" note: the rewind takes the turn out anyway), and the
 * rewind waits until the turn has wound down.
 */
async function stopReplyFirst(this: SessionManager, managed: ManagedSession): Promise<void> {
  if (!managed.isProcessing) return
  const settled = new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      off()
      resolve()
    }
    const timer = setTimeout(done, STOPPED_REPLY_SETTLE_MS)
    const off = this.onSessionComplete(event => { if (event.sessionId === managed.id) done() })
  })
  await this.cancelProcessing(managed.id, true)
  await settled
}

/** Restore, Edit and Undo are asked about a chat as the person saw it; in a shared workspace a colleague may have written since. */
export const SENT_MEANWHILE = 'A message was sent in this chat in the meantime. Look at it first, then try again.'

/** The newest message a person sent, also one that waits or that went into the running turn. */
export async function lastPromptId(this: SessionManager, sessionId: string): Promise<string | undefined> {
  const managed = getManaged.call(this, sessionId)
  await this.ensureMessagesLoaded(managed)
  return managed.messages.findLast(m => m.role === 'user' && !m.hidden)?.id
}

/**
 * The last prompt the user wrote: the one whose turn Revert undoes, the prompt that started the
 * latest turn. A message steered into a running turn (`steered`) started none and has no
 * checkpoint: it used to count as the latest prompt, so the turn it was sent into lost its Revert
 * ("The latest turn has no checkpoint to revert").
 */
function latestVisiblePrompt(messages: Message[]): Message | undefined {
  return messages.findLast(m => m.role === 'user' && !m.hidden && !m.steered)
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
  // A steer the turn never took is replayed as a prompt of its own: it starts this turn
  if (userMessage.steered) delete userMessage.steered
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

/** The turn is over: note what it left, so that Undo and Restore can tell when somebody changed a file afterwards. */
export function sealTurnCheckpoint(managed: ManagedSession): void {
  const active = getActiveCheckpointTurn(managed.id)
  if (!active) return
  sealCheckpointTurn(active.sessionPath, active.turnId).catch(error =>
    sessionLog.warn(`Could not finish checkpoint for session ${managed.id}:`, error))
}

/** The session's checkpoints in transcript order, for the Restore and Revert actions. */
export async function listSessionCheckpoints(this: SessionManager, sessionId: string): Promise<SessionCheckpoint[]> {
  const managed = getManaged.call(this, sessionId)
  await this.ensureMessagesLoaded(managed)
  const sessionPath = sessionFolder(managed)
  const latest = latestVisiblePrompt(managed.messages)
  const checkpoints: SessionCheckpoint[] = []
  // The app's own message, such as a thread's brief, is no prompt anyone goes back to
  for (const turnId of await checkpointTurnsInOrder(sessionPath, managed.messages.filter(m => !m.hidden))) {
    const manifest = await readCheckpointManifest(sessionPath, turnId)
    if (!manifest) continue
    const isLatest = turnId === latest?.id
    // A file is noted before its edit runs, and an edit can fail: the latest turn, the one Revert offers to undo, names
    // only the files that differ now. ("This turn changed 1 file" stood under an answer that said nothing was written.)
    const unchanged = new Set(isLatest && manifest.files.length > 0
      ? (await planCheckpointRestore(sessionPath, [turnId])).filter(p => p.action === 'none').map(p => p.path)
      : [])
    checkpoints.push({
      messageId: turnId,
      createdAt: manifest.createdAt,
      files: manifest.files.filter(f => !unchanged.has(f.path)).map(f => toCheckpointFile(managed, f)),
      ...(manifest.revertedAt ? { revertedAt: manifest.revertedAt } : {}),
      isLatest,
    })
  }
  return checkpoints
}

async function restorePlanFor(managed: ManagedSession, messageId: string): Promise<{ index: number; plan: CheckpointRestoreEntry[]; turnIds: string[] }> {
  const index = managed.messages.findIndex(m => m.id === messageId && m.role === 'user')
  if (index === -1) throw new Error('That message is no longer in this conversation.')
  assertPersonsPrompt(managed.messages[index])
  const sessionPath = sessionFolder(managed)
  await checkpointsSettled(sessionPath)
  const turnIds = await checkpointTurnsInOrder(sessionPath, managed.messages.slice(index))
  if (turnIds[0] !== messageId) throw new Error('This message has no checkpoint to restore.')
  return { index, plan: await planCheckpointRestore(sessionPath, turnIds), turnIds }
}

function changesOf(managed: ManagedSession, plan: CheckpointRestoreEntry[]): CheckpointRestorePreview['changes'] {
  return plan
    .filter((p): p is CheckpointRestoreEntry & { action: 'write' | 'delete' | 'skip' } => p.action !== 'none')
    .map(p => ({ path: p.path, displayPath: displayPathFor(managed, p.path), action: p.action, ...(p.changedSince ? { changedSince: p.changedSince } : {}) }))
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
 * `prompt: false` leaves the message box alone (an edit sends the new words itself). `stopReply`
 * (the chat's Restore and Edit) stops a reply that is running first; without it a running turn refuses.
 * `by` is the member who restored: the prompt goes into their message box, not into everybody's.
 */
export async function restoreCheckpoint(this: SessionManager, sessionId: string, messageId: string, options?: { files?: boolean; keepUndo?: boolean; prompt?: false; stopReply?: true; by?: string }): Promise<CheckpointRestoreOutcome> {
  const managed = getManaged.call(this, sessionId)
  if (options?.stopReply) await stopReplyFirst.call(this, managed)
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

  // THR-12: what Undo rewind needs to put the conversation back, kept before anything changes.
  const undo: RestoreUndoRecord | undefined = options?.keepUndo ? {
    version: 1,
    messageId,
    at: new Date().toISOString(),
    kept: index,
    ...(index > 0 ? { lastKeptId: managed.messages[index - 1]!.id } : {}),
    removed: managed.messages.slice(index),
    state: backendStateOf(managed),
    turnIds,
  } : undefined

  managed.messages = managed.messages.slice(0, index)
  const lastVisible = managed.messages.findLast(m => !m.hidden && (m.role === 'user' || m.role === 'assistant'))
  managed.lastMessageRole = lastVisible?.role as ManagedSession['lastMessageRole']
  managed.lastFinalMessageId = this.getLastFinalAssistantMessageId(managed.messages)
  if (managed.lastReadMessageId && !managed.messages.some(m => m.id === managed.lastReadMessageId)) {
    managed.lastReadMessageId = managed.lastFinalMessageId
  }
  managed.wasInterrupted = false

  try {
    const moved: { piArchive?: string } = {}
    await rewindBackendContext.call(this, managed, sessionPath, { prompt: restoredPrompt, occurrenceFromEnd }, moved)
    if (undo && moved.piArchive) undo.piArchive = moved.piArchive
  } catch (error) {
    // Files and transcript are already restored; never resume the old context with its later turns.
    sessionLog.warn(`Checkpoint restore: could not cut the backend context for ${managed.id}, starting a fresh one:`, error)
    managed.sdkSessionId = undefined
    managed.branchContextStrategy = undefined
    managed.branchFromSdkSessionId = undefined
    managed.branchFromSessionPath = undefined
    managed.branchFromSdkTurnId = undefined
  }

  // What the context holds was counted with the part that is gone: old until the next turn counts again, and no warning
  if (managed.tokenUsage?.contextUsage) {
    const contextUsage = { ...managed.tokenUsage.contextUsage, isStale: true }
    managed.tokenUsage = { ...managed.tokenUsage, contextUsage }
    this.sendEvent({ type: 'usage_update', sessionId, tokenUsage: { inputTokens: managed.tokenUsage.inputTokens, contextWindow: managed.tokenUsage.contextWindow, contextUsage } }, managed.workspace.id)
  }

  clearActiveCheckpointTurn(managed.id)
  if (undo) {
    // The dropped turns' checkpoints stay until the undo is let go of (an undo brings them back).
    await dropRestoreUndo(sessionPath)
    await mkdir(getCheckpointsRoot(sessionPath), { recursive: true })
    mustNotLeadOut(restoreUndoPath(sessionPath))
    await writeFile(restoreUndoPath(sessionPath), JSON.stringify(undo), 'utf8')
  } else {
    await deleteCheckpointTurns(sessionPath, turnIds)
  }

  this.persistSession(managed)
  await this.flushSession(managed.id)
  this.sendEvent({ type: 'messages_truncated', sessionId, fromMessageId: messageId, ...(options?.prompt === false ? {} : { restoredPrompt, ...(options?.by ? { restoredBy: options.by } : {}) }) }, managed.workspace.id)
  sessionLog.info(`Restored session ${sessionId} to checkpoint ${messageId}: ${result.written.length} written, ${result.deleted.length} deleted, ${result.skipped.length} skipped, ${result.failed.length} failed`)
  return { ...result, restoredPrompt }
}

/**
 * Edit a sent message, as in Claude: files and conversation back to just before it (Restore), then
 * the edited words are sent in its place with the files it carried. The message box is left alone.
 * A reply that is running stops first. Resolves once the restore is done; the new turn runs on.
 */
export async function editCheckpointMessage(this: SessionManager, sessionId: string, messageId: string, text: string, author?: MessageAuthor): Promise<CheckpointRestoreOutcome> {
  const words = text.trim()
  if (!words) throw new Error('Write the message to send')
  const managed = getManaged.call(this, sessionId)
  await this.ensureMessagesLoaded(managed)
  const original = managed.messages.find(m => m.id === messageId)
  const stored = original?.attachments ?? []
  // A reply stays a reply to the same message once edited
  const replyTo = original?.replyTo
  const outcome = await restoreCheckpoint.call(this, sessionId, messageId, { prompt: false, stopReply: true })
  const files = stored.flatMap((attachment): FileAttachment[] => {
    // Who sent the message said where its file is
    const file = isClosedInCloud(attachment.storedPath) ? null : readFileAttachment(attachment.storedPath)
    return file ? [{ ...file, name: attachment.name }] : []
  })
  if (files.length < stored.length) sessionLog.warn(`Edit of ${messageId} in ${sessionId}: ${stored.length - files.length} attachment(s) could not be read again`)
  const options = replyTo || author ? { ...(replyTo ? { replyTo } : {}), ...(author ? { author } : {}) } : undefined
  void this.sendMessage(sessionId, words, files.length ? files : undefined, files.length ? stored : undefined, options).catch(error =>
    sessionLog.error(`Edit of ${messageId} in ${sessionId}: the edited message failed to send:`, error))
  return outcome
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
  moved?: { piArchive?: string },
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
      if (moved) moved.piArchive = archive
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

/**
 * KR-108: undo the latest turn's file changes; the conversation stays. Lines that somebody typed into one of the files
 * after the turn went with them, without a word: such files are named first, and `includeLater` undoes them too.
 * `messageId` is the prompt whose changes the person saw: not those of a turn that somebody started since.
 */
export async function revertLatestTurn(this: SessionManager, sessionId: string, options?: { includeLater?: boolean; messageId?: string }): Promise<CheckpointRestoreOutcome> {
  const managed = getManaged.call(this, sessionId)
  assertIdle(managed, 'revert changes')
  await this.ensureMessagesLoaded(managed)
  const sessionPath = sessionFolder(managed)
  const latest = latestVisiblePrompt(managed.messages)
  if (options?.messageId && latest && latest.id !== options.messageId) throw new Error(SENT_MEANWHILE)
  if (!latest || !await readCheckpointManifest(sessionPath, latest.id)) {
    throw new Error('The latest turn has no checkpoint to revert.')
  }

  await checkpointsSettled(sessionPath)
  const plan = await planCheckpointRestore(sessionPath, [latest.id])
  const later = plan.filter(p => p.changedSince)
  if (later.length > 0 && !options?.includeLater) {
    return { written: [], deleted: [], skipped: [], failed: [], changedSince: changesOf(managed, later) }
  }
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

// ─── THR-12: Undo rewind ────────────────────────────────────────────────────

/** Where a restore with `keepUndo` keeps what an undo needs (the checkpoints folder: it survives a restart). */
const RESTORE_UNDO_FILE = 'restore-undo.json'

type BackendState = Pick<ManagedSession,
  'sdkSessionId' | 'sdkCwd' | 'branchFromMessageId' | 'branchContextStrategy' | 'branchFromSdkSessionId' | 'branchFromSessionPath'
  | 'branchFromSdkCwd' | 'branchFromSdkTurnId' | 'branchSeedApplied' | 'lastMessageRole' | 'lastFinalMessageId' | 'lastReadMessageId' | 'wasInterrupted'
> & { piSdkMessageToCraftMessage?: Array<[string, string]> }

interface RestoreUndoRecord {
  version: 1
  /** The prompt the conversation went back to. */
  messageId: string
  at: string
  /** How many messages the restore kept, and the last of them: an undo is refused once the conversation moved on. */
  kept: number
  lastKeptId?: string
  /** The messages it dropped, as they were. */
  removed: Message[]
  /** The backend's context as it was (its SDK session, or the branch it was forked from). */
  state: BackendState
  /** Pi: where it moved `.pi-sessions` (the context before the restore). */
  piArchive?: string
  /** The dropped turns' checkpoints, deleted only when the undo is let go of. */
  turnIds: string[]
}

function restoreUndoPath(sessionPath: string): string {
  return join(getCheckpointsRoot(sessionPath), RESTORE_UNDO_FILE)
}

const BACKEND_STATE_KEYS = [
  'sdkSessionId', 'sdkCwd', 'branchFromMessageId', 'branchContextStrategy', 'branchFromSdkSessionId', 'branchFromSessionPath',
  'branchFromSdkCwd', 'branchFromSdkTurnId', 'branchSeedApplied', 'lastMessageRole', 'lastFinalMessageId', 'lastReadMessageId', 'wasInterrupted',
] as const satisfies readonly (keyof BackendState)[]

function backendStateOf(managed: ManagedSession): BackendState {
  return {
    sdkSessionId: managed.sdkSessionId,
    sdkCwd: managed.sdkCwd,
    branchFromMessageId: managed.branchFromMessageId,
    branchContextStrategy: managed.branchContextStrategy,
    branchFromSdkSessionId: managed.branchFromSdkSessionId,
    branchFromSessionPath: managed.branchFromSessionPath,
    branchFromSdkCwd: managed.branchFromSdkCwd,
    branchFromSdkTurnId: managed.branchFromSdkTurnId,
    branchSeedApplied: managed.branchSeedApplied,
    lastMessageRole: managed.lastMessageRole,
    lastFinalMessageId: managed.lastFinalMessageId,
    lastReadMessageId: managed.lastReadMessageId,
    wasInterrupted: managed.wasInterrupted,
    ...(managed.piSdkMessageToCraftMessage ? { piSdkMessageToCraftMessage: [...managed.piSdkMessageToCraftMessage] } : {}),
  }
}

async function readRestoreUndo(sessionPath: string): Promise<RestoreUndoRecord | null> {
  try {
    const record = JSON.parse(await readFile(restoreUndoPath(sessionPath), 'utf8')) as RestoreUndoRecord
    return record?.version === 1 && Array.isArray(record.removed) ? record : null
  } catch {
    return null
  }
}

async function dropRestoreUndo(sessionPath: string): Promise<void> {
  const record = await readRestoreUndo(sessionPath)
  if (record?.turnIds?.length) await deleteCheckpointTurns(sessionPath, record.turnIds).catch(() => undefined)
  await rm(restoreUndoPath(sessionPath), { force: true })
}

/** Whether the conversation is still as the last `keepUndo` restore left it. */
function undoStillFits(managed: ManagedSession, record: RestoreUndoRecord): boolean {
  if (managed.messages.length !== record.kept) return false
  return record.kept === 0 || managed.messages[record.kept - 1]?.id === record.lastKeptId
}

/** THR-12: whether **Undo rewind** can put this session's conversation back. */
export async function canUndoCheckpointRestore(this: SessionManager, sessionId: string): Promise<boolean> {
  const managed = getManaged.call(this, sessionId)
  await this.ensureMessagesLoaded(managed)
  const record = await readRestoreUndo(sessionFolder(managed))
  return !!record && undoStillFits(managed, record)
}

/**
 * THR-12: **Undo rewind**, the conversation half: the messages the last `keepUndo` restore dropped
 * come back, and so does the backend's context (its SDK session; Pi's session files), so the agent
 * goes on from where it was. Refused when nothing was kept, or the conversation moved on since.
 */
export async function undoCheckpointRestore(this: SessionManager, sessionId: string): Promise<{ restoredMessageCount: number }> {
  const managed = getManaged.call(this, sessionId)
  assertIdle(managed, 'undo the rewind')
  await this.ensureMessagesLoaded(managed)
  const sessionPath = sessionFolder(managed)
  const record = await readRestoreUndo(sessionPath)
  if (!record) throw new Error('There is no rewind to undo.')
  if (!undoStillFits(managed, record)) {
    await dropRestoreUndo(sessionPath)
    throw new Error('The conversation went on since the rewind: there is nothing to undo.')
  }

  await this.disposeManagedAgentRuntime(managed, 'undo checkpoint restore')
  if (record.piArchive && existsSync(join(record.piArchive, '.pi-sessions'))) {
    const current = join(sessionPath, '.pi-sessions')
    if (existsSync(current)) await rename(current, join(record.piArchive, `.pi-sessions-undone-${Date.now()}`))
    await rename(join(record.piArchive, '.pi-sessions'), current)
  }
  // Every field, set or not: JSON leaves out the ones that were unset.
  const { piSdkMessageToCraftMessage, ...state } = record.state
  for (const key of BACKEND_STATE_KEYS) (managed as unknown as Record<string, unknown>)[key] = (state as Record<string, unknown>)[key]
  managed.piSdkMessageToCraftMessage = piSdkMessageToCraftMessage ? new Map(piSdkMessageToCraftMessage) : undefined
  managed.messages = [...managed.messages, ...record.removed]

  await rm(restoreUndoPath(sessionPath), { force: true })
  this.persistSession(managed)
  await this.flushSession(managed.id)
  const prompt = record.removed[0]?.content
  this.sendEvent({ type: 'messages_restored', sessionId, ...(prompt ? { prompt } : {}) }, managed.workspace.id)
  sessionLog.info(`Undid the checkpoint restore of session ${sessionId}: ${record.removed.length} messages back`)
  return { restoredMessageCount: record.removed.length }
}

/** THR-12: lets go of what Undo rewind would need (the thread runs again): the dropped turns' checkpoints go too. */
export async function dropCheckpointRestoreUndo(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return
  await dropRestoreUndo(sessionFolder(managed))
}
