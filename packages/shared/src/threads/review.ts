/**
 * Reviewing a thread's changes, Apply to my folder, Move to a thread and Move back to my folder
 * (THR-11, issue #152), after the Coding Agent's "Reviewing a thread's changes" and "Apply to my
 * folder, and Move to a thread" (`docs/THREADS.md`).
 *
 * - **Review changes** (the thread pane) lists what a thread changed: for a thread with a worktree,
 *   everything since its branch left its base, committed or not; for a thread that works in the
 *   person's folder, the folder's uncommitted changes. **Last turn** lists only what its last turn
 *   changed, from the commit kept under `refs/nexgile/turns/<thread8>` when the turn started.
 *   **Compared with** counts all changes from another branch instead of the base. The pane only
 *   reads: nothing in it changes a file.
 * - A comment on a line goes to the thread as the person's message, its file and line quoted.
 * - **Apply to my folder** copies the thread's work into the project's folder as uncommitted
 *   changes; it is refused, naming the files, while one of them has uncommitted edits there or
 *   unsaved changes in an editor, and while the thread works.
 * - **Move This Chat to a Thread** turns a chat into a thread of the project that holds its folder:
 *   the folder's uncommitted changes go with it into a new worktree, then leave the folder.
 * - **Move back to my folder** applies a thread's work to the folder and makes its chat an
 *   ordinary chat there again.
 *
 * Pure and browser-safe: the pane words what the server found from these.
 */

import { computeHunks, splitLines } from '../review/line-diff.ts'
import { threadIdKey } from './worktrees.ts'
import type { ThreadRecord } from './types.ts'

/** Where a thread's turn starts are kept: `refs/nexgile/turns/<thread8>`. */
export const THREAD_TURN_REF_PREFIX = 'refs/nexgile/turns/'

/** Where a moved chat's changes are saved before they leave the folder: `refs/nexgile/moves/<thread8>`. */
export const THREAD_MOVE_REF_PREFIX = 'refs/nexgile/moves/'

/** What a thread's work was when it was last applied to the person's folder: `refs/nexgile/applied/<thread8>`. */
export const THREAD_APPLIED_REF_PREFIX = 'refs/nexgile/applied/'

/** A turn whose new files weigh more than this keeps no snapshot (Last turn is then unavailable). */
export const MAX_TURN_UNTRACKED_BYTES = 100 * 1024 * 1024

/** A file's text the pane shows at most (larger ones are listed with their counts only). */
export const REVIEW_MAX_FILE_BYTES = 1024 * 1024

/** The files Review changes lists at most. */
export const REVIEW_MAX_FILES = 300

/** With more branches than this, **Compared with** has a **Filter branches** box. */
export const REVIEW_BRANCH_FILTER_AT = 20

export function threadTurnRef(threadId: string): string {
  return `${THREAD_TURN_REF_PREFIX}${threadIdKey(threadId)}`
}

export function threadMoveRef(threadId: string): string {
  return `${THREAD_MOVE_REF_PREFIX}${threadIdKey(threadId)}`
}

export function threadAppliedRef(threadId: string): string {
  return `${THREAD_APPLIED_REF_PREFIX}${threadIdKey(threadId)}`
}

/** **Show**: all changes, or only the last turn's. One file of the set is picked in the pane. */
export type ThreadChangesShow = 'all' | 'last_turn'

export type ThreadChangedFileStatus = 'added' | 'modified' | 'deleted'

/** One changed file. Paths are relative to the repository (`folder/path` across several). */
export interface ThreadChangedFile {
  path: string
  status: ThreadChangedFileStatus
  added: number
  removed: number
  /** Its text before and after (null: it did not exist). Absent for a binary or too large file. */
  before?: string | null
  after?: string | null
  binary?: boolean
  tooLarge?: boolean
}

/** Why **Last turn** cannot be shown yet. */
export type LastTurnUnavailable = 'no_turn' | 'too_large'

/** What Review changes lists. */
export interface ThreadChanges {
  /** `worktree`: the thread's own worktree; `folder`: the person's folder (can include their changes). */
  kind: 'worktree' | 'folder'
  show: ThreadChangesShow
  files: ThreadChangedFile[]
  /** More files changed than the pane lists. */
  more: boolean
  /** The thread's base (worktree only). */
  base?: string
  /** What all changes were counted from: the base, or the branch picked. */
  comparedWith?: string
  /** The branches **Compared with** offers, besides the base (worktree threads in one repository only). */
  branches?: string[]
  /** The branch picked no longer exists: this compares with the base instead. */
  missingBranch?: string
  /** The thread's work and the branch share no history: nothing is listed. */
  noCommonHistory?: boolean
  /** When the last turn started; absent when there is none to show. */
  lastTurnAt?: string
  lastTurnUnavailable?: LastTurnUnavailable
  /** When these were read. */
  readAt: string
}

/** The note under **Show**: which set is listed, as an i18n key and its values. */
export function threadChangesNote(changes: Pick<ThreadChanges, 'kind' | 'show' | 'comparedWith' | 'base' | 'lastTurnAt'>): { key: string; values: Record<string, string> } {
  if (changes.show === 'last_turn') {
    return changes.kind === 'folder'
      ? { key: 'threads.review.note.lastTurnFolder', values: { time: changes.lastTurnAt ?? '' } }
      : { key: 'threads.review.note.lastTurn', values: { time: changes.lastTurnAt ?? '' } }
  }
  if (changes.kind === 'folder') return { key: 'threads.review.note.folder', values: {} }
  return { key: 'threads.review.note.all', values: { branch: changes.comparedWith ?? changes.base ?? '' } }
}

/** Whether a thread has anything Review changes can read: a session that worked somewhere. */
export function canReviewChanges(thread: Pick<ThreadRecord, 'sessionId' | 'worktree' | 'worktreeRemovedAt' | 'folder'>): boolean {
  if (thread.worktree) return !thread.worktreeRemovedAt
  return !!thread.sessionId && !!thread.folder
}

/** A comment on one line of a thread's changes. */
export interface ReviewComment {
  path: string
  /** The line's number in the file after the change (or before it, for a removed line). */
  line: number
  side: 'old' | 'new'
  /** The line's text, quoted in the message. */
  quote: string
  text: string
}

const QUOTE_MAX = 300

/**
 * The thread gets comments as the person's message, each with its file and line quoted, as the
 * reference words them.
 */
export function reviewCommentsMessage(comments: readonly ReviewComment[]): string {
  const parts = comments.map((c) => {
    const quote = c.quote.replace(/\r?\n$/, '').slice(0, QUOTE_MAX)
    const where = c.side === 'old' ? `${c.path}, removed line ${c.line}` : `${c.path}:${c.line}`
    // The blank line ends the quote: without it Markdown reads the comment as part of the quoted line
    return `${where}\n> ${quote}\n\n${c.text.trim()}`
  })
  const head = comments.length === 1 ? 'A comment on your changes:' : `${comments.length} comments on your changes:`
  return [head, ...parts].join('\n\n')
}

// ─── Apply to my folder, Move to a thread, Move back ───────────────────────

/** Why Apply to my folder (and Move back, which applies first) did not apply. */
export type ApplyRefusal =
  /** The thread is working. */
  | 'working'
  /** The thread has no worktree of its own (it works in the folder, or its worktree was removed). */
  | 'no_worktree'
  /** These files have uncommitted edits in the person's folder. */
  | 'local_edits'
  /** These files have unsaved changes in an editor. */
  | 'unsaved'
  /** The thread changed nothing. */
  | 'nothing'
  /** The folder has all of it since the last time. */
  | 'already_there'
  /** git could not apply them (`detail`). */
  | 'failed'
  /** Move back only: the thread works in several repositories. */
  | 'several_repositories'
  /** Move back only: the thread is resolved or landing. */
  | 'not_offered'

export type ApplyResult =
  | { outcome: 'applied'; files: string[] }
  | { outcome: 'refused'; reason: ApplyRefusal; files?: string[]; detail?: string }

/** Why a chat cannot be moved to a thread. */
export type MoveToThreadRefusal =
  /** The chat works (stop it or let it finish). */
  | 'working'
  /** The chat is a sub-task (move the chat that started it). */
  | 'subtask'
  /** The chat is already a project's thread or coordinator. */
  | 'in_project'
  /** The chat has no folder. */
  | 'no_folder'
  /** Its folder is not a git repository with a commit. */
  | 'not_git'
  /** Its folder is on no branch. */
  | 'no_branch'
  /** No project holds its folder. */
  | 'no_project'
  /** A changed file is unsaved in an editor (`files`). */
  | 'unsaved'
  /** A step failed (`detail`); nothing was lost. */
  | 'failed'

export interface MoveTargetProject {
  id: string
  slug: string
  name: string
}

/** Where a chat can move to: the projects that hold its folder, or why it cannot. */
export interface MoveToThreadTargets {
  projects: MoveTargetProject[]
  refusal?: MoveToThreadRefusal
  folder?: string
  branch?: string
}

export type MoveToThreadResult =
  /** `stayed`: moved files that are still in the folder too, such as one written again while the chat moved. */
  | { outcome: 'moved'; projectId: string; projectSlug: string; threadId: string; files: string[]; stayed?: string[] }
  | { outcome: 'refused'; reason: MoveToThreadRefusal; files?: string[]; detail?: string }

/** The i18n key that words an Apply / Move back refusal. */
export const APPLY_REFUSAL_KEYS: Record<ApplyRefusal, string> = {
  working: 'threads.apply.refused.working',
  no_worktree: 'threads.apply.refused.noWorktree',
  local_edits: 'threads.apply.refused.localEdits',
  unsaved: 'threads.apply.refused.unsaved',
  nothing: 'threads.apply.refused.nothing',
  already_there: 'threads.apply.refused.alreadyThere',
  failed: 'threads.apply.refused.failed',
  several_repositories: 'threads.apply.refused.severalRepositories',
  not_offered: 'threads.apply.refused.notOffered',
}

/** The i18n key that words a Move to a thread refusal. */
export const MOVE_REFUSAL_KEYS: Record<MoveToThreadRefusal, string> = {
  working: 'threads.move.refused.working',
  subtask: 'threads.move.refused.subtask',
  in_project: 'threads.move.refused.inProject',
  no_folder: 'threads.move.refused.noFolder',
  not_git: 'threads.move.refused.notGit',
  no_branch: 'threads.move.refused.noBranch',
  no_project: 'threads.move.refused.noProject',
  unsaved: 'threads.move.refused.unsaved',
  failed: 'threads.move.refused.failed',
}

/**
 * Whether **Move back to my folder** is offered for a thread, and if shown disabled, why: it needs a
 * worktree of its own that is still there, in one repository, and a thread that is not working, not
 * landing (Merge when ready on) and not resolved.
 */
export function moveBackState(thread: Pick<ThreadRecord, 'worktree' | 'worktreeRemovedAt' | 'running' | 'resolvedAt' | 'sessionId' | 'repos' | 'pr'>): 'offered' | 'hidden' | 'worktree_removed' | 'several_repositories' {
  if (!thread.worktree || !thread.sessionId || thread.resolvedAt || thread.running) return 'hidden'
  // Landing: its pull request has Merge when ready on (turn it off first, so the same change cannot
  // reach both the folder and the base branch).
  if (thread.pr?.mergeWhenReady && (thread.pr.state === 'open' || thread.pr.state === 'draft')) return 'hidden'
  if (thread.repos?.length) return 'several_repositories'
  if (thread.worktreeRemovedAt) return 'worktree_removed'
  return 'offered'
}

/** The i18n key of the reason Move back is shown disabled, if it is. */
export function moveBackDisabledKey(state: ReturnType<typeof moveBackState>): string | undefined {
  if (state === 'worktree_removed') return 'threads.moveBack.worktreeRemoved'
  if (state === 'several_repositories') return 'threads.apply.refused.severalRepositories'
  return undefined
}

/** **Apply to my folder** is offered for a thread with a worktree of its own (disabled while it works). */
export function applyOffered(thread: Pick<ThreadRecord, 'worktree' | 'worktreeRemovedAt'>): boolean {
  return !!thread.worktree && !thread.worktreeRemovedAt
}

/** The task of a chat moved into a project, as its thread record keeps it. */
export function movedChatTask(chatName: string): string {
  return `Carry on with the chat "${chatName}", moved here from the person's folder with its changes.`
}

/**
 * The message a moved chat gets as it carries on as the thread: where it works now, and that it
 * reports to the project with report_to_project once its work is done.
 */
export function movedChatMessage(input: { projectName: string; title: string; worktree: string; branch: string; base: string; folder: string; files: readonly string[]; trailer: string; landing?: string }): string {
  const files = input.files.length ? input.files.map(f => `- ${f}`).join('\n') : '- (none)'
  return [
    `This chat is now the thread "${input.title}" of the project "${input.projectName}".`,
    `You work in a worktree of your own from now on, not in ${input.folder}: ${input.worktree}, on the branch ${input.branch} (started from ${input.base}). Use that folder for every file and command.`,
    `The folder's uncommitted changes moved with you and are in the worktree, uncommitted:\n${files}`,
    `Every commit you make ends with "${input.trailer}".`,
    ...(input.landing ? [input.landing] : []),
    'Carry on with your work. When it is done, report to the project with report_to_project, then end your turn.',
  ].join('\n\n')
}

/** The first line a chat gets once it is back in the person's folder (Move back to my folder). */
export function movedBackMessage(input: { folder: string; files: readonly string[] }): string {
  const files = input.files.length ? input.files.map(f => `- ${f}`).join('\n') : '- (none)'
  return [
    `This chat is now in the person's folder, ${input.folder}, not a worktree, and no longer a thread of a project: no thread tools, no reports to the project.`,
    `The thread's work was applied there as uncommitted changes:\n${files}`,
    'Say that you are ready, and nothing more. Wait for the person\'s next message.',
  ].join('\n\n')
}

// ─── The lines the pane shows ───────────────────────────────────────────────

/** One line of a changed file in the pane: removed, added, unchanged (context), or a gap. */
export interface ReviewRow {
  kind: 'removed' | 'added' | 'context' | 'gap'
  /** Its number before the change (removed, context). */
  oldNo?: number
  /** Its number after the change (added, context). */
  newNo?: number
  text: string
}

/** Unchanged lines shown around each change. */
export const REVIEW_CONTEXT_LINES = 2

/**
 * The rows of one file's change: each block of changed lines with its numbers before and after,
 * and up to `REVIEW_CONTEXT_LINES` unchanged lines around it (a gap between blocks).
 */
export function reviewRows(before: string | null | undefined, after: string | null | undefined, context = REVIEW_CONTEXT_LINES): ReviewRow[] {
  const newLines = splitLines(after ?? '')
  const hunks = computeHunks(before ?? '', after ?? '')
  const rows: ReviewRow[] = []
  const strip = (line: string) => line.replace(/\r?\n$/, '')
  // The next line (0-based, in the new file) not yet shown, and its counterpart in the old one.
  let shownNew = 0
  for (const hunk of hunks) {
    const from = Math.max(shownNew, hunk.newStart - context)
    if (from > shownNew) rows.push({ kind: 'gap', text: '' })
    for (let n = from; n < hunk.newStart; n++) {
      const o = hunk.oldStart - (hunk.newStart - n)
      rows.push({ kind: 'context', oldNo: o + 1, newNo: n + 1, text: strip(newLines[n] ?? '') })
    }
    hunk.oldLines.forEach((line, i) => rows.push({ kind: 'removed', oldNo: hunk.oldStart + i + 1, text: strip(line) }))
    hunk.newLines.forEach((line, i) => rows.push({ kind: 'added', newNo: hunk.newStart + i + 1, text: strip(line) }))
    const endNew = hunk.newStart + hunk.newLines.length
    const endOld = hunk.oldStart + hunk.oldLines.length
    const next = hunks[hunks.indexOf(hunk) + 1]
    const until = Math.min(newLines.length, endNew + context, next ? next.newStart : Infinity)
    for (let n = endNew; n < until; n++) {
      rows.push({ kind: 'context', oldNo: endOld + (n - endNew) + 1, newNo: n + 1, text: strip(newLines[n] ?? '') })
    }
    shownNew = Math.max(until, endNew)
  }
  if (hunks.length && shownNew < newLines.length) rows.push({ kind: 'gap', text: '' })
  return rows
}
