/**
 * #2305: a thread's branch got another name while it worked, because the Git host has a rule for names, or because somebody asked for it. Its record
 * names the branch for everything that looks for its pull request, so it follows.
 *
 * Followed is only what is surely this thread's: the worktree is on another branch now, and the remote has no such branch, or has it with a commit that
 * this thread made. The earlier one is gone (`git branch -m`). Or everything of it is in the new one (`git checkout -b`), and the new one was pushed or
 * the host takes none of the earlier name: else it may be a branch for a try, from which the thread comes back.
 */
import { THREAD_BRANCH_PREFIX } from '@nexgile/shared/threads/worktrees'
import { git } from './run-git'

const REMOTE_TIMEOUT_MS = 30_000
export interface OwnBranch {
  worktree: string
  branch: string
  /** What it started from, as its record names it. */
  base?: string
  /** What ends each commit of the thread (`threadTrailer`). */
  trailer: string
  /** The host refused a push of `branch` for its name. */
  isRefused?: boolean
}

/** The new name of a thread's branch; undefined: it has the one of its record, or is on one that is not surely its own. `taken`: the branches of other threads. */
export async function newNameOf(own: OwnBranch, taken: ReadonlySet<string>): Promise<string | undefined> {
  const on = (await git(own.worktree, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).stdout.trim()
  if (!on || on === own.branch || taken.has(on) || on === own.base?.replace(/^origin\//, '')) return undefined
  const before = await git(own.worktree, ['rev-parse', '--verify', '--quiet', `refs/heads/${own.branch}^{commit}`])
  if (before.ok && !(await git(own.worktree, ['merge-base', '--is-ancestor', before.stdout.trim(), 'HEAD'])).ok) return undefined
  const listed = await git(own.worktree, ['ls-remote', '--heads', 'origin', `refs/heads/${on}`], { timeoutMs: REMOTE_TIMEOUT_MS })
  if (!listed.ok) return undefined
  const there = listed.stdout.trim().split(/\s/)[0]
  if (!there) return before.ok && !own.isRefused ? undefined : on
  const message = await git(own.worktree, ['log', '-1', '--format=%B', there, '--'])
  const isOurs = message.ok && message.stdout.split('\n').some(line => line.trim() === own.trailer) && (await git(own.worktree, ['merge-base', '--is-ancestor', there, 'HEAD'])).ok
  return isOurs ? on : undefined
}

/** What `git checkout -b` left behind of a name that the host does not take: a second branch with the same commits, which nobody can push. */
export async function dropRefusedBranch({ worktree, branch }: Pick<OwnBranch, 'worktree' | 'branch'>): Promise<void> {
  const ref = `refs/heads/${branch}`
  const tip = (await git(worktree, ['rev-parse', '--verify', '--quiet', ref])).stdout.trim()
  if (tip && (await git(worktree, ['merge-base', '--is-ancestor', tip, 'HEAD'])).ok) await git(worktree, ['update-ref', '-d', ref, tip])
}

const listeners = new Set<() => void>()
/** Called when a thread has a branch whose name does not say that it is one (its project names them, or it got another name): a workspace tells the platform before the push. */
export function onOwnNameOfBranch(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
/** A thread's branch has this name now. */
export function branchNamed(branch: string): void {
  if (!branch.startsWith(THREAD_BRANCH_PREFIX)) for (const listener of listeners) listener()
}
