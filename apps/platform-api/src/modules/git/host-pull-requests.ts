/**
 * RPO-3.3, RPO-4: the pull request of an event of Azure DevOps or Bitbucket in one shape and in the same words, for whoever
 * follows pull requests (drift checks, exports, urgent fixes, the workspaces that wait for one). GitHub's and GitLab's events
 * have the host's own body, which their readers know. Pure.
 */
import { AZURE_PULL_REQUEST_EVENTS, azurePullRequestOf } from './azure-devops/events.ts'
import { BITBUCKET_PULL_REQUEST_EVENTS, bitbucketPullRequestOf } from './bitbucket/events.ts'
import type { GitEvent } from './event-bus.ts'

export interface HostPullRequestEvent {
  number: number
  state: 'open' | 'merged' | 'closed'
  /** The source branch, without `refs/heads/`. */
  branch: string
  /** The newest commit of the source branch. */
  headSha: string | null
  /** The commit that the target branch holds it as, once it is merged. */
  mergeCommitSha: string | null
  /** The branch that it goes to, without `refs/heads/`. Not in an event that was kept before SCN-1. */
  target?: string | null
  /** Its source branch is one of another repository, a fork: a branch of that name here is another one. */
  isFromFork?: boolean
}

/** The events of a pull request that is new, has new commits or another state. Neither host says which: whoever reads one compares what it knows with what is there now. */
export const HOST_PULL_REQUEST_EVENTS = [...AZURE_PULL_REQUEST_EVENTS, ...BITBUCKET_PULL_REQUEST_EVENTS] as const

const AZURE_STATES = { active: 'open', completed: 'merged', abandoned: 'closed' } as const

/** Null for any other event, and for one of another host. */
export function hostPullRequestOf(e: Pick<GitEvent, 'provider' | 'event' | 'payload'>): HostPullRequestEvent | null {
  const azure = azurePullRequestOf(e)
  return azure ? { ...azure, state: AZURE_STATES[azure.state] } : bitbucketPullRequestOf(e)
}

/** Whether the pull requests of this host's events are read with `hostPullRequestOf`. */
export const saysPullRequests = (provider: string): boolean => provider === 'azure_devops' || provider === 'bitbucket'
