/**
 * The work of a thread that is on a machine of its own, handed over to the workspace (MCH-2): its branch, what it did not commit, and where
 * its last turn started, as a Git bundle of what the workspace's repository does not have. So nothing goes with the machine, a thread that
 * waits for it starts from its branch, and **Review changes** and **Apply to my folder** work while the machine sleeps.
 *
 * In the workspace's repository the branch has its own name, what is not committed is `refs/nexgile/far/<thread8>`.
 */
import { createHash } from 'crypto'
import { rmSync } from 'fs'
import { threadTurnRef } from '@nexgile/shared/threads/review'
import { threadIdKey } from '@nexgile/shared/threads/worktrees'
import type { ThreadRecord } from '@nexgile/shared/threads'
import { gitReason } from '../../services/coding-repos/worktree'
import { ThreadReviewGit } from '../review'
import { git, gitFromFile, gitText, gitToFile } from '../worktrees'

/** What a thread did not commit, in the workspace's repository. A thread's other repositories have one each. */
export const farChangesRef = (threadId: string): string => `refs/nexgile/far/${threadIdKey(threadId)}`

export const otherChangesRef = (threadId: string, folder: string): string => `${farChangesRef(threadId)}-${createHash('sha256').update(folder).digest('hex').slice(0, 8)}`

const BUNDLE_TIMEOUT_MS = 5 * 60_000
/** New files that weigh more are not handed over: the branch is, and they stay on the machine's disk. */
const MAX_UNTRACKED_BYTES = 100 * 1024 * 1024

export interface WorkHead {
  place: 'work'
  /** The repository's folder in the workspace. */
  folder: string
  branch: string
  commit: string
  /** Where the branch left its base. */
  base?: string
  /** What is not committed, as a commit on top of `commit`. */
  changes?: string
  /** Where the last turn started. */
  turn?: string
  /** One of the thread's other repositories. */
  isOther?: true
}

/** One of a thread's checkouts on its machine. */
interface Checkout { worktree: string; folder: string; branch: string; base?: string; isOther?: true }

export function checkoutsOf(thread: ThreadRecord, projectFolder: string): Checkout[] {
  return [
    ...(thread.worktree && thread.branch && !thread.worktreeRemovedAt ? [{ worktree: thread.worktree, folder: thread.folder || projectFolder, branch: thread.branch, ...(thread.base ? { base: thread.base } : {}) }] : []),
    ...(thread.repos ?? []).filter(repo => !repo.removedAt).map(repo => ({ worktree: repo.worktree, folder: repo.folder, branch: repo.branch, base: repo.base, isOther: true as const })),
  ]
}

/** The commits that every branch of the repository at `dir` ends with: what the workspace has too when the machine's disk is a new copy of its own. */
export async function commitsOf(dir: string): Promise<string[]> {
  const run = await git(dir, ['for-each-ref', '--format=%(objectname)', 'refs/heads', 'refs/remotes'])
  return run.ok ? [...new Set(run.stdout.split('\n').map(line => line.trim()).filter(Boolean))] : []
}

/**
 * The work in `checkout` as it is now, in a bundle at `file` (none when the workspace has all of it: `has`). Null: nothing changed since
 * `last`, which is what this returned as `state`.
 */
export async function packWork(input: { checkout: Checkout; threadId: string; has: readonly string[]; last?: string; file: string; review: ThreadReviewGit; log?: (line: string) => void }): Promise<{ head: WorkHead; file?: string; state: string } | null> {
  const { checkout, threadId, review, file } = input
  const { worktree: top } = checkout
  const commit = await gitText(top, ['rev-parse', 'HEAD'])
  let tree: string | undefined
  if (await review.untrackedBytes(top) > MAX_UNTRACKED_BYTES) input.log?.(`the new files of ${top} weigh too much to be handed over: only its branch is`)
  else tree = await review.stateTree(top, `far-${threadIdKey(threadId)}`)
  const headTree = await gitText(top, ['rev-parse', 'HEAD^{tree}'])
  const turn = checkout.isOther ? undefined : (await git(top, ['rev-parse', '--verify', '--quiet', `${threadTurnRef(threadId)}^{commit}`])).stdout.trim() || undefined
  const state = `${commit}:${tree ?? ''}:${turn ?? ''}`
  if (state === input.last) return null
  const changes = tree && tree !== headTree
    ? await gitText(top, ['-c', 'user.name=Nexgile', '-c', 'user.email=threads@nexgile.invalid', 'commit-tree', tree, '-p', commit, '-m', `nexgile: what thread ${threadId} did not commit`])
    : undefined
  const met = checkout.base ? await git(top, ['merge-base', commit, checkout.base]) : undefined
  const head: WorkHead = {
    place: 'work', folder: checkout.folder, branch: checkout.branch, commit, ...(met?.ok && met.stdout.trim() ? { base: met.stdout.trim() } : {}),
    ...(changes ? { changes } : {}), ...(turn ? { turn } : {}), ...(checkout.isOther ? { isOther: true as const } : {}),
  }
  // A bundle holds refs, not bare commits
  const refs: string[] = []
  const names = { commit, ...(changes ? { changes } : {}), ...(turn ? { turn } : {}) }
  for (const [name, id] of Object.entries(names)) {
    const ref = `refs/nexgile/handing/${threadIdKey(threadId)}/${name}`
    await gitText(top, ['update-ref', ref, id])
    refs.push(ref)
  }
  rmSync(file, { force: true })
  const known = await commitsHere(top, input.has)
  try {
    const made = await gitToFile(top, ['bundle', 'create', '--quiet', '-', ...refs, ...(known.length ? ['--not', ...known] : [])], file, { timeoutMs: BUNDLE_TIMEOUT_MS })
    if (!made.ok) {
      if (/empty bundle/i.test(made.stderr)) return { head, state }
      throw new Error(gitReason(made.stderr) || 'git bundle failed')
    }
    return { head, state, file }
  } finally {
    for (const ref of refs) await git(top, ['update-ref', '-d', ref])
  }
}

async function commitsHere(dir: string, commits: readonly string[]): Promise<string[]> {
  if (!commits.length) return []
  const out: string[] = []
  for (const commit of commits) if ((await git(dir, ['cat-file', '-e', `${commit}^{commit}`])).ok) out.push(commit)
  return out
}

/** The workspace's repository lacks commits that the bundle builds on: it needs all of the branch. */
export class WorkNeedsMore extends Error {}

/** Puts what `packWork` made into the workspace's repository at `folder`. */
export async function placeWork(head: WorkHead, bundle: string | null, threadId: string): Promise<void> {
  const { folder } = head
  if (bundle) {
    const got = await gitFromFile(folder, ['bundle', 'unbundle', '-'], bundle, { timeoutMs: BUNDLE_TIMEOUT_MS })
    if (!got.ok) {
      if (/prerequisite/i.test(got.stderr)) throw new WorkNeedsMore('The workspace does not have what this work builds on')
      throw new Error(gitReason(got.stderr) || 'git bundle unbundle failed')
    }
  }
  for (const commit of [head.commit, head.changes, head.turn]) {
    if (commit && !(await git(folder, ['cat-file', '-e', `${commit}^{commit}`])).ok) throw new WorkNeedsMore('The workspace does not have this work')
  }
  const own = head.isOther ? otherChangesRef(threadId, folder) : farChangesRef(threadId)
  const isMoved = await moveBranch(folder, head)
  // The commits are here in any case, and this workspace goes by them (`ThreadMachineRecord.handedOver`)
  await keep(folder, `${own}-branch`, isMoved ? undefined : head.commit)
  if (head.isOther) {
    await keep(folder, own, head.changes)
    return
  }
  await keep(folder, farChangesRef(threadId), head.changes)
  await keep(folder, threadTurnRef(threadId), head.turn)
}

/** False: somebody works on the branch in this workspace, and it cannot be moved without touching what they have. */
async function moveBranch(folder: string, { branch, commit }: WorkHead): Promise<boolean> {
  const ref = `refs/heads/${branch}`
  const { stdout } = await git(folder, ['worktree', 'list', '--porcelain'])
  const held = stdout.split('\n\n').find(block => block.split('\n').includes(`branch ${ref}`))
  const at = /^worktree (.+)$/m.exec(held ?? '')?.[1]
  if (at) return (await git(at, ['-c', 'core.hooksPath=/dev/null', 'merge', '--quiet', '--ff-only', commit])).ok
  await gitText(folder, ['update-ref', '-m', 'nexgile: a thread on its own machine handed over its branch', ref, commit])
  return true
}

async function keep(folder: string, ref: string, commit: string | undefined): Promise<void> {
  if (commit) await gitText(folder, ['update-ref', ref, commit])
  else await git(folder, ['update-ref', '-d', ref])
}

/** The thread's work is not kept beside its branch any more. */
export async function dropWork(folder: string, threadId: string): Promise<void> {
  const refs = await git(folder, ['for-each-ref', '--format=%(refname)', `${farChangesRef(threadId)}*`])
  for (const ref of refs.stdout.split('\n').filter(Boolean)) await git(folder, ['update-ref', '-d', ref])
}
