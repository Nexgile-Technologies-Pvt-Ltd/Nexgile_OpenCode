/**
 * Which branches a code-push trigger speaks of: the globs a person wrote (`branches`), and since RPO-14 the release
 * branches it watches as well (`releaseBranches`): those the project's releases name, and those a pattern matches. The
 * repository's default branch is never a release branch, whatever a pattern says.
 *
 * Branch globs: `*` is any run of characters but `/`, `**` any run including `/`, `?` one character but `/`.
 *
 * Pure.
 */
import type { AutomationTrigger } from '@nexgile/platform-client'

export type PushTrigger = Extract<AutomationTrigger, { type: 'code_push' }>

/** Whether a branch glob matches a branch name. */
export function branchMatches(glob: string, branch: string): boolean {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*'
      i++
    } else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`).test(branch)
}

export interface PushedBranch {
  name: string
  /** The repository's default branch; null when nobody knows it. */
  defaultBranch: string | null
  /** A release of the automation's project names the branch. */
  ofRelease: boolean
}

/** Whether the trigger watches the branch as a release branch. */
export function watchesAsRelease(trigger: Pick<PushTrigger, 'releaseBranches'>, b: PushedBranch): boolean {
  const watched = trigger.releaseBranches
  if (!watched || b.defaultBranch === null || b.name === b.defaultBranch) return false
  return (watched.ofReleases && b.ofRelease) || watched.patterns.some((g) => branchMatches(g, b.name))
}

/** Whether a push to the branch is one of the trigger's own: a glob that matches, or the default branch without any. */
export function watchesBranch(trigger: Pick<PushTrigger, 'branches'>, b: Pick<PushedBranch, 'name' | 'defaultBranch'>): boolean {
  return trigger.branches.length === 0 ? b.defaultBranch !== null && b.name === b.defaultBranch : trigger.branches.some((g) => branchMatches(g, b.name))
}
