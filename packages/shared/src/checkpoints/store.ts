/**
 * Per-prompt checkpoints of the files the built-in edit tools touch (KR-107, KR-108).
 *
 * Layout under the session folder:
 *
 *   checkpoints/<turn id>/manifest.json   which files the turn touched and what they held before
 *   checkpoints/<turn id>/blobs/<n>.bin   the original bytes of each file that existed
 *
 * A turn is keyed by the id of the user message that started it. A file is captured once per turn,
 * the first time an edit tool is about to touch it, BEFORE the tool runs: that snapshot is the
 * file's content as of the start of the turn ("baseline"). Later edits of the same file in the same
 * turn keep that first snapshot.
 *
 * Everything here works on the session folder path, so it has no dependency on the session manager:
 * restore/revert (KR-107/108) and per-hunk Accept/Reject (#34, via `getTurnBaseline` and
 * `listTurnFiles`) both read the same store.
 */

import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { mustNotLeadOut, readProjectFile } from '../agent/core/project-files.ts'

export const CHECKPOINTS_DIR = 'checkpoints'
export const CHECKPOINT_MANIFEST_FILE = 'manifest.json'
export const CHECKPOINT_MANIFEST_VERSION = 1
/**
 * Files larger than this are noted but not copied: a checkpoint is for source files, and copying a
 * multi-megabyte asset on every turn that rewrites it would fill the session folder.
 */
export const MAX_CHECKPOINT_FILE_BYTES = 10 * 1024 * 1024

/** Why a touched file has no snapshot to restore. */
export type CheckpointSkipReason = 'too_large' | 'not_a_file' | 'unreadable'

export interface CheckpointFileEntry {
  /** Absolute path of the file. */
  path: string
  /** Whether the file existed before the turn first touched it. */
  existed: boolean
  /** Blob file (under the turn's `blobs/`) holding the original bytes, when `existed` and not skipped. */
  blob?: string
  /** Original size in bytes, when it existed. */
  size?: number
  /** sha256 of the original bytes, when captured. Lets callers compare without reading the blob. */
  sha256?: string
  /** Set when the original content could not be kept; restore leaves such a file alone. */
  skipped?: CheckpointSkipReason
  /**
   * What the turn left (`sealCheckpointTurn`): the sha256 of the file, or `absent`. Missing while the turn runs, and for
   * a file that could not be read. A file that is different now was changed by somebody after the turn.
   */
  after?: string
  /** Tool that first touched the file in this turn. */
  tool: string
  capturedAt: number
}

export interface CheckpointManifest {
  version: number
  turnId: string
  createdAt: number
  files: CheckpointFileEntry[]
  /** When the turn's file changes were last reverted (KR-108). */
  revertedAt?: number
}

/** The content a file had at the start of a turn. */
export type TurnBaseline =
  | { existed: false }
  | { existed: true; content: Buffer }
  | { existed: true; skipped: CheckpointSkipReason }

/** What restoring one file will do. */
export type CheckpointRestoreAction =
  /** Write the original bytes back. */
  | 'write'
  /** The file did not exist before: remove it. */
  | 'delete'
  /** Already matches the checkpoint. */
  | 'none'
  /** No snapshot was kept (too large, not a regular file): left as it is. */
  | 'skip'

export interface CheckpointRestoreEntry {
  path: string
  /** Turn whose snapshot is used (the earliest one that touched the file). */
  turnId: string
  existed: boolean
  action: CheckpointRestoreAction
  /** The file is no longer as the last of the turns left it: putting it back throws those changes away too. */
  changedSince?: true
  skipped?: CheckpointSkipReason
}

export interface CheckpointRestoreResult {
  written: string[]
  deleted: string[]
  skipped: string[]
  failed: Array<{ path: string; error: string }>
}

const SAFE_TURN_ID = /^[A-Za-z0-9_.-]+$/

/** Turn ids become folder names: refuse anything that could leave the checkpoints folder. */
export function isValidCheckpointTurnId(turnId: string): boolean {
  return !!turnId && turnId !== '.' && turnId !== '..' && SAFE_TURN_ID.test(turnId) && turnId.length <= 200
}

export function getCheckpointsRoot(sessionPath: string): string {
  return join(sessionPath, CHECKPOINTS_DIR)
}

function turnDir(sessionPath: string, turnId: string): string {
  if (!isValidCheckpointTurnId(turnId)) throw new Error(`Invalid checkpoint turn id: ${turnId}`)
  return join(getCheckpointsRoot(sessionPath), turnId)
}

function manifestPath(sessionPath: string, turnId: string): string {
  return join(turnDir(sessionPath, turnId), CHECKPOINT_MANIFEST_FILE)
}

// Captures for one session run one at a time: parallel tool calls in a turn would otherwise
// read-modify-write the same manifest and lose entries.
const sessionLocks = new Map<string, Promise<unknown>>()

function withSessionLock<T>(sessionPath: string, fn: () => Promise<T>): Promise<T> {
  const previous = sessionLocks.get(sessionPath) ?? Promise.resolve()
  const run = previous.then(fn, fn)
  const settled = run.catch(() => undefined)
  sessionLocks.set(sessionPath, settled)
  void settled.then(() => {
    if (sessionLocks.get(sessionPath) === settled) sessionLocks.delete(sessionPath)
  })
  return run
}

async function writeFileAtomic(path: string, data: string | Buffer): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, data)
  await rename(tmp, path)
}

function isEnoent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
}

function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

export async function readCheckpointManifest(sessionPath: string, turnId: string): Promise<CheckpointManifest | null> {
  if (!isValidCheckpointTurnId(turnId)) return null
  try {
    const raw = await readFile(manifestPath(sessionPath, turnId), 'utf-8')
    const parsed = JSON.parse(raw) as Partial<CheckpointManifest>
    if (!parsed || typeof parsed !== 'object' || parsed.turnId !== turnId) return null
    return {
      version: typeof parsed.version === 'number' ? parsed.version : CHECKPOINT_MANIFEST_VERSION,
      turnId,
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : 0,
      files: Array.isArray(parsed.files)
        ? parsed.files.filter((f): f is CheckpointFileEntry => !!f && typeof f.path === 'string' && typeof f.existed === 'boolean')
        : [],
      ...(typeof parsed.revertedAt === 'number' ? { revertedAt: parsed.revertedAt } : {}),
    }
  } catch {
    return null
  }
}

async function saveManifest(sessionPath: string, manifest: CheckpointManifest): Promise<void> {
  await writeFileAtomic(manifestPath(sessionPath, manifest.turnId), JSON.stringify(manifest, null, 2))
}

function newManifest(turnId: string): CheckpointManifest {
  return { version: CHECKPOINT_MANIFEST_VERSION, turnId, createdAt: Date.now(), files: [] }
}

/** Start a turn's checkpoint (an empty one when nothing is edited yet). Idempotent. */
export function beginCheckpointTurn(sessionPath: string, turnId: string): Promise<CheckpointManifest> {
  return withSessionLock(sessionPath, async () => {
    const existing = await readCheckpointManifest(sessionPath, turnId)
    if (existing) return existing
    const manifest = newManifest(turnId)
    await saveManifest(sessionPath, manifest)
    return manifest
  })
}

/**
 * Snapshot `absPath` for `turnId` unless the turn already has it. Call BEFORE the edit runs.
 * Returns what happened, for logging and tests.
 */
export function captureFileBeforeEdit(
  sessionPath: string,
  turnId: string,
  absPath: string,
  tool: string,
  options: { maxBytes?: number } = {},
): Promise<'captured' | 'already' | 'skipped'> {
  return withSessionLock(sessionPath, async () => {
    const manifest = (await readCheckpointManifest(sessionPath, turnId)) ?? newManifest(turnId)
    const known = manifest.files.find(f => f.path === absPath)
    if (known) {
      // The turn goes on (a retry) and changes the file again: what it leaves is noted anew
      if (known.after) {
        delete known.after
        await saveManifest(sessionPath, manifest)
      }
      return 'already'
    }

    const maxBytes = options.maxBytes ?? MAX_CHECKPOINT_FILE_BYTES
    const entry: CheckpointFileEntry = { path: absPath, existed: false, tool, capturedAt: Date.now() }

    let fileStat: Awaited<ReturnType<typeof lstat>> | null = null
    try {
      fileStat = await lstat(absPath)
    } catch (error) {
      if (!isEnoent(error)) {
        entry.existed = true
        entry.skipped = 'unreadable'
      }
    }

    if (fileStat) {
      entry.existed = true
      entry.size = fileStat.size
      if (!fileStat.isFile()) {
        // A symlink or directory: writing bytes back would replace the link with a copy.
        entry.skipped = 'not_a_file'
      } else if (fileStat.size > maxBytes) {
        entry.skipped = 'too_large'
      } else {
        try {
          const content = await readProjectFile(absPath)
          const blob = `${manifest.files.length}.bin`
          await writeFileAtomic(join(turnDir(sessionPath, turnId), 'blobs', blob), content)
          entry.blob = blob
          entry.size = content.length
          entry.sha256 = sha256(content)
        } catch {
          entry.skipped = 'unreadable'
        }
      }
    }

    manifest.files.push(entry)
    await saveManifest(sessionPath, manifest)
    return entry.skipped ? 'skipped' : 'captured'
  })
}

/** What a file holds now, to compare with later: its sha256, `absent`, or undefined when it cannot be read whole. */
async function fingerprint(path: string, maxBytes = MAX_CHECKPOINT_FILE_BYTES): Promise<string | undefined> {
  try {
    const stat = await lstat(path)
    return stat.isFile() && stat.size <= maxBytes ? sha256(await readFile(path)) : undefined
  } catch (error) {
    return isEnoent(error) ? 'absent' : undefined
  }
}

/** The turn is over: note what it left in each file it touched. */
export function sealCheckpointTurn(sessionPath: string, turnId: string): Promise<void> {
  return withSessionLock(sessionPath, async () => {
    const manifest = await readCheckpointManifest(sessionPath, turnId)
    const open = manifest?.files.filter(f => !f.after && !f.skipped) ?? []
    if (!manifest || open.length === 0) return
    for (const file of open) {
      const after = await fingerprint(file.path)
      if (after) file.after = after
    }
    await saveManifest(sessionPath, manifest)
  })
}

/** Resolves once every capture and seal asked for so far is written. */
export function checkpointsSettled(sessionPath: string): Promise<void> {
  return withSessionLock(sessionPath, async () => {})
}

/** The files a turn touched, in the order it first touched them. */
export async function listTurnFiles(sessionPath: string, turnId: string): Promise<CheckpointFileEntry[]> {
  return (await readCheckpointManifest(sessionPath, turnId))?.files ?? []
}

async function readBaseline(sessionPath: string, turnId: string, entry: CheckpointFileEntry): Promise<TurnBaseline> {
  if (!entry.existed) return { existed: false }
  if (entry.skipped || !entry.blob) return { existed: true, skipped: entry.skipped ?? 'unreadable' }
  try {
    return { existed: true, content: await readProjectFile(join(turnDir(sessionPath, turnId), 'blobs', entry.blob)) }
  } catch {
    return { existed: true, skipped: 'unreadable' }
  }
}

/**
 * A file's content as of the start of a turn, or null when the turn did not touch it through an
 * edit tool (its content then is whatever the previous turns left).
 */
export async function getTurnBaseline(sessionPath: string, turnId: string, path: string): Promise<TurnBaseline | null> {
  const manifest = await readCheckpointManifest(sessionPath, turnId)
  const entry = manifest?.files.find(f => f.path === path)
  if (!entry) return null
  return readBaseline(sessionPath, turnId, entry)
}

/** Turn ids that have a checkpoint, in no particular order (callers order them by the transcript). */
export async function listCheckpointTurnIds(sessionPath: string): Promise<string[]> {
  let entries: string[]
  try {
    entries = await readdir(getCheckpointsRoot(sessionPath))
  } catch {
    return []
  }
  const ids: string[] = []
  for (const name of entries) {
    if (!isValidCheckpointTurnId(name)) continue
    if (await readCheckpointManifest(sessionPath, name)) ids.push(name)
  }
  return ids
}

async function currentMatches(path: string, baseline: TurnBaseline): Promise<boolean> {
  if (!baseline.existed) {
    try {
      await lstat(path)
      return false
    } catch (error) {
      return isEnoent(error)
    }
  }
  if (!('content' in baseline)) return true
  try {
    const current = await readFile(path)
    return current.equals(baseline.content)
  } catch {
    return false
  }
}

/**
 * What restoring to the start of `turnIds[0]` does to each file that `turnIds` touched.
 * `turnIds` are in transcript order (oldest first); for a file touched by several of them the
 * earliest snapshot wins, because that one holds the content from before all of them.
 */
export async function planCheckpointRestore(sessionPath: string, turnIds: string[]): Promise<CheckpointRestoreEntry[]> {
  const chosen = new Map<string, { turnId: string; entry: CheckpointFileEntry }>()
  const left = new Map<string, string | undefined>()
  for (const turnId of turnIds) {
    for (const entry of await listTurnFiles(sessionPath, turnId)) {
      if (!chosen.has(entry.path)) chosen.set(entry.path, { turnId, entry })
      left.set(entry.path, entry.after)
    }
  }

  const plan: CheckpointRestoreEntry[] = []
  for (const { turnId, entry } of chosen.values()) {
    const baseline = await readBaseline(sessionPath, turnId, entry)
    let action: CheckpointRestoreAction
    if ('skipped' in baseline) action = 'skip'
    else if (await currentMatches(entry.path, baseline)) action = 'none'
    else action = baseline.existed ? 'write' : 'delete'
    const after = left.get(entry.path)
    const changedSince = (action === 'write' || action === 'delete') && !!after && await fingerprint(entry.path) !== after
    plan.push({
      path: entry.path,
      turnId,
      existed: entry.existed,
      action,
      ...(changedSince ? { changedSince } : {}),
      ...('skipped' in baseline ? { skipped: baseline.skipped } : {}),
    })
  }
  return plan
}

/** Put every file in `plan` back. Failures are collected, not thrown, so one locked file doesn't stop the rest. */
export async function applyCheckpointRestore(sessionPath: string, plan: CheckpointRestoreEntry[]): Promise<CheckpointRestoreResult> {
  const result: CheckpointRestoreResult = { written: [], deleted: [], skipped: [], failed: [] }
  for (const item of plan) {
    try {
      if (item.action === 'skip') {
        result.skipped.push(item.path)
      } else if (item.action === 'delete') {
        await rm(item.path, { force: true })
        result.deleted.push(item.path)
      } else if (item.action === 'write') {
        const baseline = await getTurnBaseline(sessionPath, item.turnId, item.path)
        if (!baseline || !('content' in baseline)) {
          result.skipped.push(item.path)
          continue
        }
        mustNotLeadOut(item.path)
        await mkdir(dirname(item.path), { recursive: true })
        await writeFile(item.path, baseline.content)
        result.written.push(item.path)
      }
    } catch (error) {
      result.failed.push({ path: item.path, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return result
}

/** Record that a turn's changes were reverted (the Revert button then shows it as done). */
export function markCheckpointTurnReverted(sessionPath: string, turnId: string): Promise<void> {
  return withSessionLock(sessionPath, async () => {
    const manifest = await readCheckpointManifest(sessionPath, turnId)
    if (!manifest) return
    manifest.revertedAt = Date.now()
    await saveManifest(sessionPath, manifest)
  })
}

/** Drop checkpoints whose prompts are gone from the conversation (after a restore). */
export function deleteCheckpointTurns(sessionPath: string, turnIds: string[]): Promise<void> {
  return withSessionLock(sessionPath, async () => {
    for (const turnId of turnIds) {
      if (!isValidCheckpointTurnId(turnId)) continue
      await rm(turnDir(sessionPath, turnId), { recursive: true, force: true })
    }
  })
}
