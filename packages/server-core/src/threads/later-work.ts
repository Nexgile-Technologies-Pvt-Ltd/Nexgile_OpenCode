/**
 * What a branch has that its pull request lacks, once that was merged or closed (`ended-requests.ts` in `@nexgile/shared`). A host keeps the
 * last commit of a request that has ended, and takes no later one into it. Git tells the rest, also where the host merged with a squash.
 */
import { git, gitText } from './worktrees'

export interface LaterWork {
  where: 'pushed' | 'here'
  /** The first line of the first commit that came later: what a new request is about. */
  subject?: string
}

export interface EndedAt {
  branch: string
  /** The last commit of the request that has ended. */
  head: string
  /** The branch that it went into: what comes from there is nobody's later work. */
  base?: string
  /** The branch is on `origin`. */
  isPushed: boolean
}

export async function workAfter(cwd: string, { branch, head, base, isPushed }: EndedAt): Promise<LaterWork | undefined> {
  const own = `refs/heads/${branch}`
  const remote = `refs/remotes/origin/${branch}`
  const has = async (commit: string) => (await git(cwd, ['cat-file', '-e', `${commit}^{commit}`])).ok
  // somebody else pushed to it, or the host brought its base in: this clone has not seen that yet
  if (isPushed && !(await has(head))) await git(cwd, ['fetch', '--quiet', '--no-tags', 'origin', `+${own}:${remote}`], { timeoutMs: 60_000 })
  const isKnown = await has(head)
  const onBase = base && (await git(cwd, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}`])).ok ? [`^refs/remotes/origin/${base}`] : []
  const since = async (from: string, tip: string): Promise<string[]> => {
    const found = await git(cwd, ['log', '--no-merges', '--reverse', '--format=%s', `${from}..${tip}`, ...onBase, '--'])
    return found.ok ? found.stdout.split('\n').map(line => line.trim()).filter(Boolean) : []
  }
  const pushed = isPushed && isKnown ? await since(head, remote) : []
  if (pushed.length > 0) return { where: 'pushed', subject: pushed[0] }
  // the branch was deleted at its host after the merge, and its last commit was never here: what was pushed from here is known still
  const before = isKnown ? undefined : (await gitText(cwd, ['rev-parse', '--verify', '--quiet', remote]).catch(() => '')).trim()
  const from = isKnown ? head : before
  const here = from ? await since(from, own) : []
  return here.length > 0 ? { where: 'here', subject: here[0] } : undefined
}
