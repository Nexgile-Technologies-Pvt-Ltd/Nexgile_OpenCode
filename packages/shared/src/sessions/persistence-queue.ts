import { rm } from 'fs/promises'
import { dirname } from 'path'
import type { StoredSession, SessionHeader } from './types.js'
import { getSessionFilePath, ensureSessionsDir, ensureSessionDir } from './storage.js'
import { toPortablePath } from '../utils/paths.js'
import { createSessionHeader, makeSessionPathPortable, readSessionHeader, replaceSessionFile, rewriteSessionHeader } from './jsonl.js'
import { debug } from '../utils/debug.js'
import { writeOwnFileAsync } from '../sandbox/own-files.ts'

interface PendingWrite {
  data: StoredSession
  timer: ReturnType<typeof setTimeout>
}

/** A disk without room is asked again this often, until the chat is in its file. */
const AGAIN_WHEN_FULL_MS = 30_000
const isNoRoom = (error: unknown): boolean => ['ENOSPC', 'EDQUOT'].includes(String((error as NodeJS.ErrnoException | null)?.code))

interface HeaderMetadataSignature {
  name?: string
  labels?: string[]
  isFlagged?: boolean
  sessionStatus?: string
  permissionMode?: string
  hasUnread?: boolean
  lastReadMessageId?: string
}

function getHeaderMetadataSignature(header: SessionHeader): string {
  const signature: HeaderMetadataSignature = {
    name: header.name,
    labels: header.labels,
    isFlagged: header.isFlagged,
    sessionStatus: header.sessionStatus,
    permissionMode: header.permissionMode,
    hasUnread: header.hasUnread,
    lastReadMessageId: header.lastReadMessageId,
  }
  return JSON.stringify(signature)
}

function mergeHeaderWithExternalMetadata(localHeader: SessionHeader, diskHeader: SessionHeader): SessionHeader {
  return {
    ...localHeader,
    name: diskHeader.name,
    labels: diskHeader.labels,
    isFlagged: diskHeader.isFlagged,
    sessionStatus: diskHeader.sessionStatus,
    permissionMode: diskHeader.permissionMode,
    hasUnread: diskHeader.hasUnread,
    lastReadMessageId: diskHeader.lastReadMessageId,
  }
}

/**
 * Async session persistence queue: a write comes at most `debounceMs` after the first change that it holds.
 * Prevents main thread blocking by using async writes and coalescing
 * rapid successive persist calls into a single write.
 *
 * IMPORTANT: Writes are serialized per-session (`writeChains`): debounced writes, flushes and
 * header patches each start after the session's previous write settles, so two never write the
 * same file at once (e.g. a timer write and a flush, or clearSessionForRecovery +
 * onSdkSessionIdUpdate flushing in quick succession), and a header patch never lands under a
 * newer full write.
 */
class SessionPersistenceQueue {
  private pending = new Map<string, PendingWrite>()
  /** Per session: its last write, which the next one waits for (removed once nothing waits). */
  private writeChains = new Map<string, Promise<void>>()
  private lastWrittenHeaderSignature = new Map<string, string>()
  /**
   * Per session, the signature each write in flight replaces: our own header, still in
   * session.jsonl until that write's rename lands. See {@link isOwnSignature}.
   */
  private replacedWhileWriting = new Map<string, string[]>()
  /** Per session, its write in flight: `isOff` once the session was deleted meanwhile. */
  private writing = new Map<string, { isOff: boolean }>()

  constructor(private debounceMs = 500, private againWhenFullMs = AGAIN_WHEN_FULL_MS) {}

  /**
   * Queue a session for persistence. A write that is already pending takes the new data and
   * keeps its time: an agent whose steps follow each other faster than the delay would
   * otherwise push it away again and again, and a crash would take all of them.
   */
  enqueue(session: StoredSession): void {
    const existing = this.pending.get(session.id)
    if (existing) {
      existing.data = session
      return
    }

    const timer = setTimeout(() => {
      void this.flush(session.id)
    }, this.debounceMs)

    this.pending.set(session.id, { data: session, timer })
  }

  /** Run `op` once the session's previous write has settled; the next one waits for it in turn. */
  private serialize(sessionId: string, op: () => Promise<void>): Promise<void> {
    const run = (this.writeChains.get(sessionId) ?? Promise.resolve()).then(op)
    const settled = run.catch(() => { /* reported by the caller; the next write still runs */ })
    this.writeChains.set(sessionId, settled)
    void settled.then(() => {
      if (this.writeChains.get(sessionId) === settled) this.writeChains.delete(sessionId)
    })
    return run
  }

  /**
   * Write a session to disk immediately in JSONL format.
   * Uses atomic write (write-to-temp-then-rename) to prevent corruption on crash.
   * On a full disk the snapshot waits and is written again later, unless a newer one comes first: nobody may write in this
   * chat again, and a program that ends would take its last messages with it.
   */
  private async write(sessionId: string): Promise<void> {
    const entry = this.pending.get(sessionId)
    if (!entry) return

    this.pending.delete(sessionId)
    const turn = { isOff: false }
    this.writing.set(sessionId, turn)
    const signatureBefore = this.lastWrittenHeaderSignature.get(sessionId)

    try {
      const { data } = entry
      ensureSessionsDir(data.workspaceRootPath)
      ensureSessionDir(data.workspaceRootPath, sessionId)

      const filePath = getSessionFilePath(data.workspaceRootPath, sessionId)

      // Prepare session with portable paths for cross-machine compatibility
      const storageSession: StoredSession = {
        ...data,
        workspaceRootPath: toPortablePath(data.workspaceRootPath),
        workingDirectory: data.workingDirectory ? toPortablePath(data.workingDirectory) : undefined,
        additionalDirectories: data.additionalDirectories?.length ? data.additionalDirectories.map(toPortablePath) : undefined,
        sdkCwd: data.sdkCwd ? toPortablePath(data.sdkCwd) : undefined,
        lastUsedAt: Date.now(),
      }

      // Create JSONL content: header + messages (one per line)
      // Filter out intermediate messages - they're transient streaming status updates
      const localHeader = createSessionHeader(storageSession)
      const localSig = getHeaderMetadataSignature(localHeader)
      const diskHeader = readSessionHeader(filePath)
      const previousSig = this.lastWrittenHeaderSignature.get(sessionId)
      const diskSig = diskHeader ? getHeaderMetadataSignature(diskHeader) : undefined

      // Queue writes should never clobber session metadata changed externally
      // (watcher edits, direct header edits, other instances), but they must
      // still persist local metadata updates (e.g. generated title).
      //
      // Preserve disk metadata only when disk diverged from what we wrote (the last
      // signature, or one an earlier write still in flight is replacing), which
      // indicates an external mutation.
      const hasMetadataMismatch = !!diskHeader && !!diskSig && diskSig !== localSig
      const hasExternalMetadataChange = !!diskHeader && !!diskSig && !!previousSig && !this.isOwnSignature(sessionId, diskSig)
      const header = hasExternalMetadataChange && diskHeader
        ? mergeHeaderWithExternalMetadata(localHeader, diskHeader)
        : localHeader

      if (hasMetadataMismatch) {
        const baseline = previousSig ? `, previousSig=${previousSig.slice(0, 12)}` : ', previousSig=<none>'
        const mode = hasExternalMetadataChange ? 'disk preserved' : 'local preserved'
        debug(`[PersistenceQueue] Session ${sessionId} metadata mismatch detected (${mode}${baseline})`)
      }

      const persistableMessages = storageSession.messages
      // Use original absolute sessionDir (before toPortablePath) for path replacement
      const sessionDir = dirname(filePath)
      const lines = [
        makeSessionPathPortable(JSON.stringify(header), sessionDir),
        ...persistableMessages.map(m => makeSessionPathPortable(JSON.stringify(m), sessionDir)),
      ]

      // Atomic write: write to .tmp then rename over the real file.
      // If the process crashes mid-write, only the .tmp is corrupted —
      // the original session.jsonl remains intact.
      //
      // Update signature BEFORE the write so that fs.watch events fired
      // during unlink/rename are correctly identified as self-writes.
      // Without this, onSessionMetadataChange sees the stale signature
      // and reverts in-memory metadata on idle sessions.
      //
      // Until the rename lands, the file still holds the header we wrote before
      // (`previousSig`), so that one stays ours meanwhile. The watcher reads the
      // file 300 ms after a change (Windows), so its read of our previous write
      // can land inside this write: taken as external, it put a new chat's
      // generated title back to the first message at the end of the turn.
      const finalSignature = getHeaderMetadataSignature(header)
      const replaced = previousSig && previousSig !== finalSignature ? previousSig : undefined
      if (replaced) this.replacedWhileWriting.set(sessionId, [...(this.replacedWhileWriting.get(sessionId) ?? []), replaced])
      this.lastWrittenHeaderSignature.set(sessionId, finalSignature)

      try {
        const tmpFile = filePath + '.tmp'
        try {
          await writeOwnFileAsync(tmpFile, lines.join('\n') + '\n')
        } catch (error) {
          // Half a copy only takes the room that is missing
          await rm(tmpFile, { force: true }).catch(() => {})
          throw error
        }
        await replaceSessionFile(tmpFile, filePath)
        debug(`[PersistenceQueue] Wrote session ${sessionId}`)
      } finally {
        if (replaced) this.forgetReplaced(sessionId, replaced)
      }
    } catch (error) {
      console.error(`[PersistenceQueue] Failed to write session ${sessionId}:`, error)
      if (turn.isOff || !isNoRoom(error)) return
      // The file holds the header of before: with the new signature it would be taken for somebody else's change
      if (signatureBefore === undefined) this.lastWrittenHeaderSignature.delete(sessionId)
      else this.lastWrittenHeaderSignature.set(sessionId, signatureBefore)
      if (this.pending.has(sessionId)) return
      const timer = setTimeout(() => { void this.flush(sessionId) }, this.againWhenFullMs)
      this.pending.set(sessionId, { data: entry.data, timer })
    } finally {
      if (this.writing.get(sessionId) === turn) this.writing.delete(sessionId)
    }
  }

  /**
   * Write a session's pending snapshot now, after its writes in progress (none pending: just wait
   * for those). Resolves once everything queued for the session before the call is on disk.
   */
  async flush(sessionId: string): Promise<void> {
    const entry = this.pending.get(sessionId)
    if (entry) clearTimeout(entry.timer)
    if (!entry && !this.writeChains.has(sessionId)) return
    // write() takes whatever snapshot is pending when its turn comes (none: nothing to do)
    await this.serialize(sessionId, () => this.write(sessionId))
  }

  /**
   * Change header fields of a session whose messages aren't loaded, without reading its transcript
   * (`rewriteSessionHeader`). Runs in turn with the session's other writes: a snapshot still
   * pending goes to disk first, then the patch, read from `getPatch` at that moment so it carries
   * the latest values. A failure is logged, not thrown: the in-memory session stays right and its
   * next full write repairs the file.
   *
   * Like `write`, it records the new header's signature before the file is replaced, so the
   * watcher takes the patch for our own write. Otherwise a session this run never wrote has no
   * signature, the echo reads as an external change, and a copy of it deferred while the session
   * is busy or under a write guard is applied later, over any status, label or name set meanwhile.
   */
  async patchHeader(
    workspaceRootPath: string,
    sessionId: string,
    getPatch: () => Partial<Record<keyof SessionHeader, unknown>>,
  ): Promise<void> {
    await this.serialize(sessionId, async () => {
      const entry = this.pending.get(sessionId)
      if (entry) {
        clearTimeout(entry.timer)
        await this.write(sessionId)
      }
      const filePath = getSessionFilePath(workspaceRootPath, sessionId)
      const previousSignature = this.lastWrittenHeaderSignature.get(sessionId)
      try {
        const patched = await rewriteSessionHeader(filePath, getPatch(), (header) => {
          this.lastWrittenHeaderSignature.set(sessionId, getHeaderMetadataSignature(header))
        })
        if (patched) {
          debug(`[PersistenceQueue] Patched header of session ${sessionId}`)
        } else {
          debug(`[PersistenceQueue] No readable header to patch for session ${sessionId}`)
        }
      } catch (error) {
        // The file wasn't replaced: it still has the header the previous signature describes
        if (previousSignature === undefined) this.lastWrittenHeaderSignature.delete(sessionId)
        else this.lastWrittenHeaderSignature.set(sessionId, previousSignature)
        console.error(`[PersistenceQueue] Failed to patch header of session ${sessionId}:`, error)
      }
    })
  }

  /**
   * Cancel a pending write for a session (e.g., when deleting the session).
   */
  cancel(sessionId: string): void {
    const writing = this.writing.get(sessionId)
    if (writing) writing.isOff = true
    const entry = this.pending.get(sessionId)
    if (entry) {
      clearTimeout(entry.timer)
      this.pending.delete(sessionId)
      debug(`[PersistenceQueue] Cancelled pending write for session ${sessionId}`)
    }
    this.lastWrittenHeaderSignature.delete(sessionId)
  }

  /**
   * For a chat that is deleted: nothing of it is written any more once this is over. A write that is under way puts the folder and the whole chat back when the
   * folder is removed in the middle of it, so that one ends first.
   */
  async drop(sessionId: string): Promise<void> {
    this.cancel(sessionId)
    await this.writeChains.get(sessionId)
    this.cancel(sessionId)
  }

  /**
   * Flush all pending sessions. Call this on app quit.
   */
  async flushAll(): Promise<void> {
    // Pending snapshots, plus writes already running (a header patch has no pending snapshot)
    const sessionIds = new Set([...this.pending.keys(), ...this.writeChains.keys()])
    await Promise.all([...sessionIds].map(id => this.flush(id)))
  }

  /** Whether a write of the session is under way: its `session.jsonl.tmp` is the next copy of the chat then, and nothing that a crash left. */
  isWriting(sessionId: string): boolean {
    return this.writing.has(sessionId)
  }

  /**
   * Check if a session has a pending write.
   */
  hasPending(sessionId: string): boolean {
    return this.pending.has(sessionId)
  }

  /**
   * Get the metadata signature of the last header we wrote for a session.
   * Used by ConfigWatcher to suppress self-triggered metadata change events.
   */
  getLastWrittenSignature(sessionId: string): string | undefined {
    return this.lastWrittenHeaderSignature.get(sessionId)
  }

  /**
   * Whether a header with this metadata signature is one we wrote: the last one, or one
   * a write still in flight is replacing (the file holds it until that write's rename).
   * ConfigWatcher uses it to tell its echo of our own writes from external changes.
   */
  isOwnSignature(sessionId: string, signature: string): boolean {
    if (this.lastWrittenHeaderSignature.get(sessionId) === signature) return true
    return this.replacedWhileWriting.get(sessionId)?.includes(signature) ?? false
  }

  private forgetReplaced(sessionId: string, signature: string): void {
    const list = this.replacedWhileWriting.get(sessionId)
    if (!list) return
    const index = list.indexOf(signature)
    if (index >= 0) list.splice(index, 1)
    if (list.length === 0) this.replacedWhileWriting.delete(sessionId)
  }

  /**
   * Get count of pending writes.
   */
  get pendingCount(): number {
    return this.pending.size
  }
}

// Singleton instance
export const sessionPersistenceQueue = new SessionPersistenceQueue()

// Named exports for testing/customization
export { SessionPersistenceQueue, getHeaderMetadataSignature, mergeHeaderWithExternalMetadata }
