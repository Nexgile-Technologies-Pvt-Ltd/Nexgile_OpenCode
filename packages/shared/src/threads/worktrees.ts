/**
 * Where a thread works (THR-05, issue #146): names and rules of a thread's worktree, after the
 * Coding Agent's `ThreadWorktrees.ts` and `threadTrailer.ts` ("Where a thread works", "When a
 * thread is done with its worktree", "Limits" in its `docs/THREADS.md`).
 *
 * ```
 * ~/.nexgile-opencode/worktrees/thread-<repo>-<thread8>/     the thread's worktree
 *   on nexgile/thread-<project8>/<title slug>       its branch, from the base branch
 * ```
 *
 * Every commit a thread makes ends with `Nexgile-Thread: <project8>/<thread8>`. A resolved
 * thread's worktree is removed unless it is working, pinned, in a merge, has commits no remote
 * has, or untracked files over 100 MB; its uncommitted changes are first saved as a commit under
 * `refs/nexgile/snapshots/<thread8>`, which **Reopen** puts back.
 *
 * Pure and browser-safe: the Threads tab words a kept worktree from these.
 */

import type { ThreadRecord } from './types.ts'

/** The start of every thread worktree's folder name. */
export const THREAD_ROOT_PREFIX = 'thread-'

/** The start of every thread branch. */
export const THREAD_BRANCH_PREFIX = 'nexgile/thread-'

/** The start of a thread worktree's lock reason: `nexgile-thread <project id>/<thread id>`. */
export const THREAD_LOCK_PREFIX = 'nexgile-thread'

/** Where a removed worktree's uncommitted state is kept: `refs/nexgile/snapshots/<thread8>`. */
export const THREAD_SNAPSHOT_REF_PREFIX = 'refs/nexgile/snapshots/'

/** The commit trailer's key. */
export const THREAD_TRAILER = 'Nexgile-Thread'

/** **Max Worktrees**: thread worktrees of one repository (the reference's `parallelAgents.maxWorktrees`). */
export const MAX_THREAD_WORKTREES_PER_REPO = 20

/** A worktree whose untracked files weigh more than this is kept, not removed. */
export const MAX_SNAPSHOT_UNTRACKED_BYTES = 100 * 1024 * 1024

/** A worktree's setup command is stopped after this long (5 minutes). */
export const THREAD_SETUP_TIMEOUT_MS = 5 * 60_000

/** At most this many characters of a setup command's output are kept for the card: the tail. */
export const THREAD_SETUP_OUTPUT_MAX = 16_000

/** `<slug>`, `<slug>-2` … `<slug>-99`: a title's branches within one project. */
export const MAX_BRANCH_ORDINAL = 99

/** A small string hash (FNV-1a), as 8 hex digits: browser-safe. */
function hash8(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/**
 * The eight characters of a project or thread id its branch, worktree and trailer carry
 * (`<project8>`, `<thread8>`): OpenCode's ids are `proj_<8 hex>` and `thr_<12 hex>`, so the part
 * after the prefix, first eight. An id with fewer than eight letters or digits is hashed.
 */
export function threadIdKey(id: string): string {
  const body = id.replace(/^[a-z]+_/i, '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
  if (body.length < 8) return hash8(id)
  return body.slice(0, 8)
}

/** A title as a branch or folder part: lower case, `a-z0-9-`, cut at a word near `max`; `task` when nothing is left. */
export function threadSlug(text: string, max = 40): string {
  const slug = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  let cut = slug.slice(0, max)
  if (slug.length > max) {
    const boundary = cut.lastIndexOf('-')
    if (boundary >= max / 2) cut = cut.slice(0, boundary)
  }
  return cut.replace(/-+$/g, '') || 'task'
}

/** `thread-<repo>-<thread8>`: the folder name of a thread's worktree of the repository at `repoName`. */
export function threadWorktreeName(repoName: string, threadId: string): string {
  return `${THREAD_ROOT_PREFIX}${threadSlug(repoName, 24)}-${threadIdKey(threadId)}`
}

/** Every branch of one project's threads starts with this: `nexgile/thread-<project8>/`. */
export function threadBranchNamespace(projectId: string): string {
  return `${THREAD_BRANCH_PREFIX}${threadIdKey(projectId)}/`
}

/** `nexgile/thread-<project8>/<slug>`, the slug from the title; `-<n>` from the second thread of that title on. */
export function threadBranch(projectId: string, title: string, ordinal = 1): string {
  return `${threadBranchNamespace(projectId)}${threadSlug(title, 40)}${ordinal > 1 ? `-${ordinal}` : ''}`
}

/** The lock reason of a thread's worktree, so no `git worktree prune` removes it. */
export function threadLockReason(projectId: string, threadId: string): string {
  return `${THREAD_LOCK_PREFIX} ${projectId}/${threadId}`
}

/** The project and thread a worktree's lock names, or undefined for any other lock. */
export function threadLockOwner(reason: string | undefined): { projectId: string; threadId: string } | undefined {
  const match = reason ? /^nexgile-thread (\S+)\/(\S+)$/.exec(reason.trim()) : null
  return match ? { projectId: match[1]!, threadId: match[2]! } : undefined
}

/** `refs/nexgile/snapshots/<thread8>`. */
export function threadSnapshotRef(threadId: string): string {
  return `${THREAD_SNAPSHOT_REF_PREFIX}${threadIdKey(threadId)}`
}

/** `Nexgile-Thread: <project8>/<thread8>`. */
export function threadTrailer(projectId: string, threadId: string): string {
  return `${THREAD_TRAILER}: ${threadIdKey(projectId)}/${threadIdKey(threadId)}`
}

/** A failed or timed-out setup holds the thread until the person picks **Retry setup** or **Start anyway**. */
export function setupBlocksStart(setup: ThreadRecord['setup']): boolean {
  return setup?.state === 'failed' || setup?.state === 'timed_out'
}

/** The tail of a command's output, at most `max` characters. */
export function outputTail(text: string, max = THREAD_SETUP_OUTPUT_MAX): string {
  return text.length > max ? `…${text.slice(text.length - max)}` : text
}

/**
 * Whether a thread works in a worktree of its own: its isolation says so and it may change code.
 * A Chat thread answers and changes no file, so it reads the folder itself. A cloud run (HND-02) that only reads is
 * the exception: nobody updates the folder of a cloud workspace before a run, and it may hold a person's unfinished
 * edits, so the run reads its base branch as it is on the remote now.
 */
export function wantsWorktree(thread: Pick<ThreadRecord, 'isolation' | 'mode' | 'workItem' | 'cloudTask' | 'outside'>): boolean {
  return thread.isolation === 'worktree' && (thread.mode !== 'chat' || !!thread.workItem || !!thread.cloudTask || !!thread.outside)
}

/** When a thread was last active, for Max Worktrees' "idle longest first". */
export function idleSince(thread: Pick<ThreadRecord, 'lastActivityAt' | 'createdAt'>): number {
  const at = Date.parse(thread.lastActivityAt ?? thread.createdAt)
  return Number.isFinite(at) ? at : 0
}

/** The i18n key and values that say why a thread's worktree was kept, or undefined when it was not. */
export function worktreeKeptText(thread: Pick<ThreadRecord, 'worktreeKept' | 'branch'>): { key: string; values: Record<string, string | number> } | undefined {
  const kept = thread.worktreeKept
  if (!kept) return undefined
  const branch = thread.branch ?? ''
  switch (kept.reason) {
    case 'working': return { key: 'threads.worktree.kept.working', values: {} }
    case 'pinned': return { key: 'threads.worktree.kept.pinned', values: {} }
    case 'merging': return { key: 'threads.worktree.kept.merging', values: {} }
    case 'unpushed': return { key: 'threads.worktree.kept.unpushed', values: { count: kept.unpushed ?? 1, branch } }
    case 'too_large': return { key: 'threads.worktree.kept.tooLarge', values: {} }
    case 'failed': return { key: 'threads.worktree.kept.failed', values: { detail: kept.detail ?? '' } }
  }
}
