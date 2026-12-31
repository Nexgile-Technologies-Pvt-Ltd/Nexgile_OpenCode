/**
 * Whose code index somebody may search and see (WIS-1): that of every repository that they may open, asked anew each time. In Nexgile that is every member (`repo.list`).
 * Where the organisation lets the Git host decide (`agentReadsPersonAccess`, modules/repository-rights/person-access.ts), the host is asked for the person, and a service token,
 * which is nobody there, opens none. This is the one place that asks: the page, the search and what the agents of Specs find all come through it.
 */
import { codeIsReadByPerson } from '../../modules/git/git-settings.ts'
import { personRepositoryAccess, type PersonAccessDeps } from '../../modules/repository-rights/person-access.ts'

/** Repositories that one question to the Git host is about, and questions at the same time. */
const PER_QUESTION = 10
const AT_ONCE = 8

export interface OpenCode {
  ids: ReadonlySet<string>
  /** Why some are not here, when the person can do something about it: no account of theirs is known, or the Git host gives no answer now. */
  problem: 'not_linked' | 'host_unavailable' | null
}

/** What is shown of the code and the name of a repository rests on an answer of the Git host that is no older than this; which ones are searched at all, on one of 10 minutes. */
export const SHOWN_AGE_MS = 60_000

/** Those of the repositories that this person may open; `userId` null: a program without one. `maxAgeMs`: how old the Git host's answer may be. */
export async function openCode(deps: PersonAccessDeps, who: { orgId: string; userId: string | null }, repositoryIds: readonly string[], opts: { maxAgeMs?: number } = {}): Promise<OpenCode> {
  const { orgId, userId } = who
  if (repositoryIds.length === 0 || !(await codeIsReadByPerson(deps.db, orgId))) return { ids: new Set(repositoryIds), problem: null }
  if (userId === null) return { ids: new Set(), problem: null }
  const parts: string[][] = []
  for (let i = 0; i < repositoryIds.length; i += PER_QUESTION) parts.push(repositoryIds.slice(i, i + PER_QUESTION))
  const ids = new Set<string>()
  const reasons = new Set<string>()
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, parts.length) }, async () => {
    for (let part = parts.shift(); part; part = parts.shift()) {
      const { readable, notRead } = await personRepositoryAccess(deps, { orgId, userId, repositoryIds: part, ...opts })
      for (const id of readable) ids.add(id)
      for (const { reason } of notRead) reasons.add(reason)
    }
  }))
  return { ids, problem: reasons.has('not_linked') || reasons.has('account_needed') ? 'not_linked' : reasons.has('github_unavailable') || reasons.has('host_unavailable') ? 'host_unavailable' : null }
}
