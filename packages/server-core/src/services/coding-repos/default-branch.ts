/**
 * LST (#2305): the default branch of a repository got another name at its server (`master` is `main` now), and nobody tells the clone on a person's computer.
 * Its `origin/HEAD` leads to the branch that is gone, so new work would start from what was fetched of it last, or from whatever branch is open. Found out
 * when the branch cannot be fetched any more: the server says whether it is gone, and which one is the default now. In a cloud workspace the runner does it
 * after each fetch (`apps/cloud-runner/src/github/checkouts.ts`); what starts before that comes here too.
 *
 * Only for a branch that is gone: while both are there, work goes on from the one that the clone takes for the default. A person's own branches stay as they are.
 */
import { dirname } from 'node:path'
import { runGitResult } from '../git'
import type { RenamedBranch } from '../../threads/renamed-branch'

const REMOTE = 'refs/remotes/origin/'
const FETCH_TIMEOUT_MS = 60_000
/** One question to the server, after a fetch that failed: it may not be there at all. */
const ASK_TIMEOUT_MS = 10_000

let listener: ((renamed: RenamedBranch) => void | Promise<void>) | null = null

/** Who keeps the names of branches in this program (threads, projects, tasks); null: nobody. Waited for, and not expected to fail. */
export function onDefaultBranchRenamed(next: ((renamed: RenamedBranch) => void | Promise<void>) | null): void {
  listener = next
}

/** The branch that `origin/HEAD` leads to; null when the clone does not have it. */
export async function defaultBranchOf(dir: string): Promise<string | null> {
  const head = (await runGitResult(dir, ['symbolic-ref', '--quiet', `${REMOTE}HEAD`])).stdout
  return head.startsWith(REMOTE) ? head.slice(REMOTE.length) : null
}

/**
 * A fetch of `branch` failed, or something happened at the server that leaves it out. When the server answers, has another default branch and no `branch` any more, that other one is fetched, `origin/HEAD` leads to
 * it, and its name is returned. Null: it is not so, or the server does not answer.
 */
export async function followDefaultBranch(dir: string, branch: string): Promise<string | null> {
  const asked = await runGitResult(dir, ['ls-remote', '--symref', 'origin', 'HEAD', `refs/heads/${branch}`], ASK_TIMEOUT_MS)
  const now = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(asked.stdout)?.[1]
  if (!asked.ok || !now || asked.stdout.split('\n').some(line => line.endsWith(`\trefs/heads/${branch}`))) return null
  if (!(await runGitResult(dir, ['fetch', '--quiet', 'origin', `+refs/heads/${now}:${REMOTE}${now}`], FETCH_TIMEOUT_MS)).ok) return null
  const was = await defaultBranchOf(dir)
  await runGitResult(dir, ['symbolic-ref', `${REMOTE}HEAD`, `${REMOTE}${now}`])
  if (was === branch) {
    // a thread's worktree, or the repository's own folder, in which the folders of projects are
    const common = (await runGitResult(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout
    await listener?.({ checkout: dirname(common), was, now })
  }
  return now
}
