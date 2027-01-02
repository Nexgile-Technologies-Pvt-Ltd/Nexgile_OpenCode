/**
 * Brings into a thread's worktree what other people did to its branch at the host since its last turn (`branch-changes.ts` in `@nexgile/shared`).
 * It only moves the branch where nothing of the thread's own is in the way: no commit that the host lacks, and no changed file that theirs touch.
 * Git says both, and refuses the rest.
 */
import { BRANCH_COMMITS_SHOWN, type BranchChange, type BranchCommit } from '@nexgile/shared/threads/branch-changes'
import { git } from './worktrees'

const FETCH_MS = 15_000
const TAKE_MS = 120_000

export interface OthersRequest {
  branch: string
  /** The branch that it goes into, on `origin`: its commits are not named as somebody's. */
  base?: string
  /** The ref that keeps where the branch stood before a new history took its place. */
  keepUnder: string
  /** What each command that changes files needs (no hooks of the repository). */
  options?: string[]
}

/** Undefined: nothing is new, or the host did not answer now. */
export async function takeOthersCommits(worktree: string, { branch, base, keepUnder, options = [] }: OthersRequest): Promise<BranchChange | undefined> {
  const line = async (...args: string[]) => { const run = await git(worktree, args); return run.ok ? run.stdout.trim() : '' }
  const isIn = async (commit: string, tip: string) => (await git(worktree, ['merge-base', '--is-ancestor', commit, tip])).ok
  const own = `refs/heads/${branch}`
  const theirs = `refs/remotes/origin/${branch}`
  // it may stand on another branch, or in the middle of a merge: then that is its own matter
  if (await line('symbolic-ref', '--quiet', 'HEAD') !== own) return undefined
  const before = await line('rev-parse', '--verify', '--quiet', theirs)
  if (!before) return undefined
  const fetched = await git(worktree, ['fetch', '--quiet', '--no-tags', 'origin', `+${own}:${theirs}`], { timeoutMs: FETCH_MS })
  if (!fetched.ok) return undefined
  const [now, here] = [await line('rev-parse', '--verify', '--quiet', theirs), await line('rev-parse', 'HEAD')]
  if (!now || !here) return undefined
  // what this clone pushed last; the agent may have fetched since, so that `before` can be theirs already
  const pushed = /^(\S+) .*: update by push$/m.exec(await line('reflog', 'show', '--format=%H %gD: %gs', theirs))?.[1] ?? before
  const isRewritten = !(await isIn(pushed, now)) && await isIn(pushed, here)
  // somebody who took a commit away leaves the branch at one that is here too
  if (!isRewritten && await isIn(now, here)) return undefined
  // a rebase brings in what is new on the base; here that would look like the work of whoever did it
  if (base) await git(worktree, ['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`], { timeoutMs: FETCH_MS })
  const onBase = base && await line('rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}`) ? [`^refs/remotes/origin/${base}`] : []
  // of a new history only what is new in it: its other commits are the thread's own, made again
  const commits = await commitsOf(worktree, [...(isRewritten ? ['--cherry-pick', '--right-only', '--no-merges', `${here}...${now}`] : [`${here}..${now}`]), ...onBase])
  if (!isRewritten) {
    const isTaken = await isIn(here, now) && (await git(worktree, [...options, 'merge', '--quiet', '--ff-only', theirs], { timeoutMs: TAKE_MS })).ok
    return { kind: isTaken ? 'taken' : 'to_merge', ...commits }
  }
  const hasOwn = Number(await line('rev-list', '--count', `${pushed}..${here}`)) > 0
  if (!hasOwn) {
    await git(worktree, ['update-ref', keepUnder, here])
    if ((await git(worktree, [...options, 'reset', '--quiet', '--keep', theirs], { timeoutMs: TAKE_MS })).ok) return { kind: 'rewritten', ...commits }
  }
  return { kind: 'rewritten_own', after: pushed, ...commits }
}

async function commitsOf(worktree: string, range: string[]): Promise<{ commits: BranchCommit[]; count: number }> {
  // the base that somebody brought in is one commit here, the merge
  const listed = await git(worktree, ['log', '--first-parent', '--max-count=1000', '--format=%H%x1f%an%x1f%s', ...range, '--'])
  const all = (listed.ok ? listed.stdout : '').split('\n').filter(Boolean).map((text) => {
    const [commit = '', author = '', subject = ''] = text.split('\x1f')
    return { commit, author, subject }
  })
  return { commits: all.slice(0, BRANCH_COMMITS_SHOWN), count: all.length }
}
