/**
 * Review of the file changes an agent turn made: per-file and per-hunk
 * Accept / Reject, and Accept All / Reject All.
 *
 * Model
 * - The baseline of a file is its content before the turn's first change to
 *   it (the earliest file baseline among the turn's tool calls).
 * - The current content is what is on disk now.
 * - Pending changes are the hunks between the two.
 * - Accepting a hunk folds it into the baseline (kept in the session folder,
 *   `review/<reviewKey>.json`), so it stops showing as pending. The file on
 *   disk is not touched.
 * - Rejecting a hunk writes the baseline lines back into the file on disk.
 *   Rejecting a whole file restores it (or deletes it if the turn created it).
 */

import { mkdir, readFile, unlink, writeFile } from '../utils/guarded-fs-promises.ts'
import { dirname, join } from 'node:path'
import { isInRemovedWorktree } from '../config/worktree-checkout.ts'
import { missingCharacters, readTextBytes, UTF8, writeTextBytes, type TextForm } from '../utils/text-file.ts'
import { readFileBaseline, toolCallIdToFileName, type FileBaseline } from './file-baselines.ts'
import { acceptHunk, computeHunks, hunkStats, revertHunk, type ReviewHunk } from './line-diff.ts'
import { seenReview, type SeenReview } from './seen.ts'
import { mustNotLeadOut, readProjectFile } from '../agent/core/project-files.ts'

export type ReviewFileStatus = 'added' | 'modified' | 'deleted' | 'unchanged'

export interface ReviewFile {
  /** Absolute path. */
  filePath: string
  /** Tool call ids in this turn that changed the file, in order. */
  toolCallIds: string[]
  status: ReviewFileStatus
  /** False when the file could not be snapshotted; only the read-only diff is available. */
  reviewable: boolean
  notReviewableReason?: string
  baselineExisted: boolean
  baselineContent: string
  /** The character set the baseline was in; absent for plain UTF-8. */
  baselineForm?: TextForm
  currentExists: boolean
  currentContent: string
  /** The character set the file is in now; absent for plain UTF-8. */
  currentForm?: TextForm
  /** Pending (not yet accepted or rejected) change blocks. */
  hunks: ReviewHunk[]
  additions: number
  deletions: number
}

export interface TurnReview {
  reviewKey: string
  files: ReviewFile[]
  /** Tool calls with no baseline (for example, sessions from before review existed). */
  untrackedToolCallIds: string[]
  /** Total pending hunks across reviewable files. */
  pendingHunks: number
}

/** `seen`: the review the person decided on, so that an action never touches what they were not shown. */
export type ReviewAction =
  | { type: 'accept' | 'reject'; scope: 'all'; seen?: SeenReview }
  | { type: 'accept' | 'reject'; scope: 'file'; filePath: string; seen?: SeenReview }
  | { type: 'accept' | 'reject'; scope: 'hunk'; filePath: string; hunkId: string }

export interface TurnReviewRequest {
  /** The session's folder (where file baselines are kept). */
  sessionPath: string
  /** The turn's Write/Edit tool call ids, in the order they ran. */
  toolCallIds: string[]
}

interface ReviewStateFile {
  version: 1
  /** Accepted baselines, by absolute file path. */
  files: Record<string, { existed: boolean; content: string; form?: TextForm }>
}

export class ReviewActionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReviewActionError'
  }
}

/** The turn's review is keyed by its first file-changing tool call. */
export function getReviewKey(toolCallIds: string[]): string {
  return toolCallIdToFileName(toolCallIds[0] ?? 'turn').replace(/\.json$/, '')
}

function reviewStatePath(sessionPath: string, reviewKey: string): string {
  return join(sessionPath, 'review', `${reviewKey}.json`)
}

async function readReviewState(path: string): Promise<ReviewStateFile> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf-8')) as ReviewStateFile
    if (parsed?.version === 1 && parsed.files && typeof parsed.files === 'object') return parsed
  } catch {
    // missing or unreadable: no accepted changes yet
  }
  return { version: 1, files: {} }
}

async function writeReviewState(path: string, state: ReviewStateFile): Promise<void> {
  mustNotLeadOut(path)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(state), 'utf-8')
}

export interface CurrentFile {
  exists: boolean
  content: string
  /** Absent for plain UTF-8. */
  form?: TextForm
  /** The file is no text, or text that would not go back to the same bytes. */
  unreadable?: 'binary' | 'characters'
}

/** A file as it is on disk now, in the character set it is in. */
export async function readCurrent(filePath: string): Promise<CurrentFile> {
  try {
    const read = readTextBytes(await readProjectFile(filePath))
    if (!read) return { exists: true, content: '', unreadable: 'binary' }
    return {
      exists: true,
      content: read.text,
      ...(read.form.charset !== 'utf-8' || read.form.mark ? { form: read.form } : {}),
      ...(read.exact ? {} : { unreadable: 'characters' as const }),
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return { exists: false, content: '' }
    throw error
  }
}

function statusOf(baselineExisted: boolean, currentExists: boolean, hunks: ReviewHunk[]): ReviewFileStatus {
  if (!baselineExisted && currentExists) return 'added'
  if (baselineExisted && !currentExists) return 'deleted'
  if (!baselineExisted && !currentExists) return 'unchanged'
  return hunks.length > 0 ? 'modified' : 'unchanged'
}

/** Build the review of a turn from its tool calls' baselines and the files on disk. */
export async function getTurnReview(request: TurnReviewRequest): Promise<TurnReview> {
  const { sessionPath, toolCallIds } = request
  const reviewKey = getReviewKey(toolCallIds)
  const state = await readReviewState(reviewStatePath(sessionPath, reviewKey))

  const byFile = new Map<string, { first: FileBaseline; toolCallIds: string[] }>()
  const untrackedToolCallIds: string[] = []
  for (const toolCallId of toolCallIds) {
    const baseline = await readFileBaseline(sessionPath, toolCallId)
    if (!baseline) {
      untrackedToolCallIds.push(toolCallId)
      continue
    }
    const entry = byFile.get(baseline.filePath)
    if (entry) entry.toolCallIds.push(toolCallId)
    else byFile.set(baseline.filePath, { first: baseline, toolCallIds: [toolCallId] })
  }

  const files: ReviewFile[] = []
  for (const [filePath, { first, toolCallIds: fileCallIds }] of byFile) {
    const current = await readCurrent(filePath).catch(() => null)
    // The folder of a finished thread is removed with everything in it. Its files are not "deleted": to accept that
    // means nothing, and to reject it would write files into a folder that Git no longer knows.
    const folderGone = current?.exists === false && isInRemovedWorktree(filePath)
    const problem = first.skipped ?? (folderGone ? 'folder-gone' : current ? current.unreadable : 'unreadable')
    if (problem || !current) {
      const reason = problem === 'too-large' ? 'The file is too large to review per change.'
        : problem === 'binary' ? 'Binary files cannot be reviewed per change.'
          : problem === 'characters' ? 'The file mixes character sets, so its changes cannot be put back one by one.'
            : problem === 'folder-gone' ? 'The working folder of this thread was removed, so its changes can no longer be accepted or rejected.'
              : 'The file could not be read.'
      files.push({
        filePath,
        toolCallIds: fileCallIds,
        status: 'modified',
        reviewable: false,
        notReviewableReason: reason,
        baselineExisted: first.existed,
        baselineContent: '',
        currentExists: current?.exists ?? true,
        currentContent: '',
        hunks: [],
        additions: 0,
        deletions: 0,
      })
      continue
    }
    const accepted = state.files[filePath]
    const baselineExisted = accepted ? accepted.existed : first.existed
    const baselineContent = accepted ? accepted.content : (first.content ?? '')
    const baselineForm = accepted ? accepted.form : first.form
    const hunks = computeHunks(baselineContent, current.content)
    const stats = hunkStats(hunks)
    const status = statusOf(baselineExisted, current.exists, hunks)
    files.push({
      filePath,
      toolCallIds: fileCallIds,
      status,
      reviewable: true,
      baselineExisted,
      baselineContent,
      ...(baselineForm ? { baselineForm } : {}),
      currentExists: current.exists,
      currentContent: current.content,
      ...(current.form ? { currentForm: current.form } : {}),
      hunks,
      ...stats,
    })
  }

  const pendingHunks = files.reduce((total, file) => total + (file.reviewable ? file.hunks.length : 0), 0)
  return { reviewKey, files, untrackedToolCallIds, pendingHunks }
}

function hasPending(file: ReviewFile): boolean {
  return file.reviewable && (file.hunks.length > 0 || file.baselineExisted !== file.currentExists)
}

/**
 * The form a file with some of its changes put back is written in: the one it is in now, when a character shows which one
 * that is, and the one from before the turn when only ASCII is left (the change took the last "ü" of a Latin-1 file away).
 */
function formAfter(file: ReviewFile, content: string): TextForm {
  const forms = [file.currentForm, file.baselineForm]
  if (!file.currentForm && /[^\x00-\x7f]/.test(file.currentContent)) forms.unshift(UTF8)
  return forms.find(form => form && missingCharacters(content, form, 1).length === 0) ?? UTF8
}

async function restoreFile(file: ReviewFile, content: string, existed: boolean, form: TextForm = UTF8): Promise<void> {
  mustNotLeadOut(file.filePath)
  if (!existed) {
    await unlink(file.filePath).catch((error: NodeJS.ErrnoException) => {
      if (error?.code !== 'ENOENT') throw error
    })
    return
  }
  await mkdir(dirname(file.filePath), { recursive: true })
  await writeFile(file.filePath, writeTextBytes(content, form))
}

/**
 * Refuse to accept or reject a whole file, or the whole turn, that is no longer what the person saw. "Reject file"
 * restores the file as it was before the turn: it threw away lines that somebody had typed into it after the review was
 * opened, and did nothing, without a word, after another person had accepted the change.
 */
function assertStillAsSeen(files: ReviewFile[], seen: SeenReview | undefined): void {
  if (!seen) return
  const now = seenReview(files)
  if (files.some(file => file.reviewable && now[file.filePath] !== seen[file.filePath])) {
    throw new ReviewActionError('Nothing was accepted or rejected: the file was changed, or somebody else decided, after this review was opened. It now shows how things stand.')
  }
}

/**
 * Apply an Accept or Reject to a hunk, a file or the whole turn, then return
 * the updated review. Rejections change files on disk.
 */
export async function applyReviewAction(request: TurnReviewRequest, action: ReviewAction): Promise<TurnReview> {
  const review = await getTurnReview(request)
  const statePath = reviewStatePath(request.sessionPath, review.reviewKey)
  const state = await readReviewState(statePath)
  let stateChanged = false

  const acceptWhole = (file: ReviewFile) => {
    state.files[file.filePath] = { existed: file.currentExists, content: file.currentContent, ...(file.currentForm ? { form: file.currentForm } : {}) }
    stateChanged = true
  }
  const rejectWhole = async (file: ReviewFile) => {
    await restoreFile(file, file.baselineContent, file.baselineExisted, file.baselineForm)
  }

  const findFile = (filePath: string): ReviewFile => {
    const file = review.files.find(f => f.filePath === filePath)
    if (!file) throw new ReviewActionError('That file is not part of this turn.')
    if (!file.reviewable) throw new ReviewActionError(file.notReviewableReason ?? 'This file cannot be reviewed.')
    return file
  }

  if (action.scope === 'all') {
    assertStillAsSeen(review.files, action.seen)
    for (const file of review.files) {
      if (!hasPending(file)) continue
      if (action.type === 'accept') acceptWhole(file)
      else await rejectWhole(file)
    }
  } else if (action.scope === 'file') {
    const file = findFile(action.filePath)
    assertStillAsSeen([file], action.seen)
    if (action.type === 'accept') acceptWhole(file)
    else await rejectWhole(file)
  } else {
    const file = findFile(action.filePath)
    const hunk = file.hunks.find(h => h.id === action.hunkId)
    if (!hunk) throw new ReviewActionError('This change is out of date. The diff has been refreshed.')
    if (action.type === 'accept') {
      const content = acceptHunk(file.baselineContent, hunk)
      // Accepting any part of a file the turn created accepts its creation too.
      state.files[file.filePath] = { existed: true, content, form: formAfter(file, content) }
      stateChanged = true
    } else {
      const content = revertHunk(file.currentContent, hunk)
      // Rejecting everything in a file the turn created removes the file again.
      if (!file.baselineExisted && content === '' && file.hunks.length === 1) {
        await restoreFile(file, '', false)
      } else {
        await restoreFile(file, content, true, formAfter(file, content))
      }
    }
  }

  if (stateChanged) await writeReviewState(statePath, state)
  return getTurnReview(request)
}
