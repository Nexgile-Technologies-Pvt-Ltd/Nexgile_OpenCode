/**
 * The submodules of a new worktree (RPO-11). `git worktree add` leaves their folders empty, and a build or a search in the
 * worktree needs the files. A host that knows which repositories are connected fills them in (the cloud runner,
 * `setWorktreeSubmodules`); without one, as on the desktop, they stay as Git leaves them. A merge that moves a pinned
 * commit does not move the folder either: the next commit would take the move back, so the host is asked again then.
 *
 * `submoduleWork` says what would be lost with a worktree: Git keeps the changes and commits made inside a submodule in
 * that submodule only, so the snapshot of a thread's worktree does not hold them.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { GITMODULES_FILE, isSubmodulePath } from '@nexgile/shared/codebase-index/git-pointers'
import { runGitResult } from '../git'

const GIT_TIMEOUT_MS = 30_000

/**
 * Checks out the submodules of the worktree it is given; it never fails the worktree. `before`: the commit the worktree was
 * at; a submodule still at the commit that this one pins, without changes, is moved to the one pinned now.
 */
export type WorktreeSubmodules = (worktree: string, before?: string) => Promise<unknown>

let provider: WorktreeSubmodules | null = null

/** The host's way to fill in a new worktree's submodules, or null for none. */
export function setWorktreeSubmodules(fn: WorktreeSubmodules | null): void {
  provider = fn
}

/** Fills in the submodules of a worktree that was just made, or moved on from `before`. Never throws. */
export async function fillWorktreeSubmodules(worktree: string, before?: string): Promise<void> {
  try {
    await provider?.(worktree, before)
  } catch { /* the worktree works without them */ }
}

/** What is changed in or committed to a submodule of `worktree` and is nowhere else, or null. `base`: where the worktree started. */
export async function submoduleWork(worktree: string, base?: string): Promise<{ path: string; what: 'changes' | 'commits' } | null> {
  if (!existsSync(join(worktree, GITMODULES_FILE))) return null
  const listed = await runGitResult(worktree, ['config', '-z', '-f', GITMODULES_FILE, '--get-regexp', '^submodule\\..*\\.path$'], GIT_TIMEOUT_MS)
  for (const entry of listed.ok ? listed.stdout.split('\0') : []) {
    const path = entry.slice(entry.indexOf('\n') + 1)
    const folder = join(worktree, path)
    if (!isSubmodulePath(path) || !existsSync(join(folder, '.git'))) continue
    const status = await runGitResult(folder, ['--no-optional-locks', 'status', '--porcelain'], GIT_TIMEOUT_MS)
    if (!status.ok) throw new Error(`git status failed in ${path}`)
    const pinnedAt = async (commit: string) => (await runGitResult(worktree, ['rev-parse', '--verify', '--quiet', `${commit}:${path}`], GIT_TIMEOUT_MS)).stdout.trim()
    // Another commit than the one its repository pins is a change of that repository, which only a commit there keeps
    const at = (await runGitResult(folder, ['rev-parse', 'HEAD'], GIT_TIMEOUT_MS)).stdout.trim()
    if (status.stdout.trim() || at !== (await pinnedAt('HEAD'))) return { path, what: 'changes' }
    // The commit it started from may be on no branch of its repository: it is there all the same
    const pinned = base ? await pinnedAt(base) : ''
    const own = await runGitResult(folder, ['rev-list', '--count', 'HEAD', '--not', '--remotes', ...(pinned ? [pinned] : []), '--'], GIT_TIMEOUT_MS)
    if (!own.ok) throw new Error(`git rev-list failed in ${path}`)
    if (Number(own.stdout.trim()) > 0) return { path, what: 'commits' }
  }
  return null
}
