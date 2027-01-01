/**
 * PRQ-6: what is done at a Git server as a person, whichever server it is, and what nobody does there in a thread.
 */
import type { PullRequestHost } from '@nexgile/platform-client'
import type { GitServices } from '../index.ts'
import type { FetchRules } from '../gitlab.ts'
import { azureWork } from './azure-devops.ts'
import { bitbucketWork } from './bitbucket.ts'
import { gitHubWork } from './github-work.ts'
import { gitLabWork } from './gitlab.ts'
import type { PushCommand } from './host-git.ts'
import type { AsPerson, PersonWork } from './hosts.ts'

export function workAt(provider: PullRequestHost, git: GitServices, rules: FetchRules): PersonWork {
  switch (provider) {
    case 'github': return gitHubWork(git)
    case 'gitlab': return gitLabWork(rules)
    case 'azure_devops': return azureWork(rules)
    case 'bitbucket': return bitbucketWork(rules)
  }
}

/** A push of more is no thread's work, and asks the server too much. */
const MAX_REFS = 50
const BRANCH = 'refs/heads/'
/** The branches that a push changes. */
export const branchesOf = (commands: readonly PushCommand[]): string[] => commands.filter((c) => c.ref.startsWith(BRANCH)).map((c) => c.ref.slice(BRANCH.length))

/** Why this push is not passed on, or null: the smaller of both rights, where the person has more than an agent. */
export async function guardOf(work: PersonWork, as: AsPerson, commands: readonly PushCommand[]): Promise<string | null> {
  if (commands.length > MAX_REFS) return `A push in a person's name changes at most ${MAX_REFS} branches and tags at once.`
  const branches = branchesOf(commands)
  const tags = commands.filter((c) => !c.ref.startsWith(BRANCH)).map((c) => c.ref.replace(/^refs\/tags\//, ''))
  return work.guard(as, { branches, tags })
}
