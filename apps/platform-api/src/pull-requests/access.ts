/**
 * Who may read the pull requests of a repository (PRQ-4): whoever may open the repository. In Nexgile that is every member (`repo.list`). Where the organisation
 * wants repositories to be read only by people who may open them at their Git host (`git.settings`, modules/git/person-access.ts), that holds here too, and then a
 * service token, which is nobody there, reads none. What somebody may not read is answered like what is not there.
 */
import type { PullRequestListAnswer } from '@nexgile/platform-client'
import { agentReadsPersonAccess } from '../modules/git/git-settings.ts'
import { openOf } from '../security/findings/access.ts'
import type { PullRequestsEnv } from './env.ts'

export interface OpenRepositories {
  /** Null: every one. */
  ids: readonly string[] | null
  hidden: PullRequestListAnswer['hidden']
}

export async function openRepositories(env: Pick<PullRequestsEnv, 'db' | 'git' | 'now'>, who: { orgId: string; userId: string | null }, among: () => Promise<readonly string[]>): Promise<OpenRepositories> {
  if (!(await agentReadsPersonAccess(env.db, who.orgId))) return { ids: null, hidden: null }
  if (who.userId === null) return { ids: [], hidden: null }
  const { ids, problem } = await openOf(env, who, await among())
  return { ids, hidden: problem }
}

export async function mayRead(env: Pick<PullRequestsEnv, 'db' | 'git' | 'now'>, who: { orgId: string; userId: string | null }, repositoryId: string): Promise<boolean> {
  const { ids } = await openRepositories(env, who, async () => [repositoryId])
  return ids === null || ids.includes(repositoryId.toLowerCase())
}
