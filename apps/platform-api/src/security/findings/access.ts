/**
 * Whose findings somebody sees (SCN-1): those of the repositories that they may open, by the same rule as everywhere else. Every member may open
 * the repositories of their organisation, unless it says that the Git host decides (`agentReadsPersonAccess`, modules/git/person-access.ts).
 *
 * This is the one place of the findings that asks: the list, the numbers, the messages, the files and the export all use it. A finding of a
 * repository that is not open is answered as one that is not there.
 */
import { agentReadsPersonAccess } from '../../modules/git/git-settings.ts'
import { type PersonAccessDeps, personRepositoryAccess } from '../../modules/git/person-access.ts'

/** Repositories that one question to the Git host is about, and questions at the same time: a page does not wait for one after the other. */
const PER_QUESTION = 10
const AT_ONCE = 8

export interface OpenRepositories {
  /** Null: every repository of the organisation. */
  ids: readonly string[] | null
  /** Why some are not here, when the person can do something about it: no account of theirs is known, or the Git host gives no answer now. */
  problem: 'not_linked' | 'host_unavailable' | null
}

export const EVERY_REPOSITORY: OpenRepositories = { ids: null, problem: null }

/** The repositories with findings that `userId` may open. Null for `userId`: a service token, which is the organisation's own. */
export async function openRepositories(deps: PersonAccessDeps, who: { orgId: string; userId: string | null }): Promise<OpenRepositories> {
  if (who.userId === null || !(await agentReadsPersonAccess(deps.db, who.orgId))) return EVERY_REPOSITORY
  const repositories = await deps.db.withOrg(
    who.orgId,
    (tx) => tx.named('security.access.repositories')<{ id: string }>`
      select r.id from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null
        and (exists (select 1 from security_findings f where f.org_id = r.org_id and f.repository_id = r.id) or exists (select 1 from security_takes t where t.org_id = r.org_id and t.repository_id = r.id))
      order by r.id`,
    { name: 'security.access.repositories' },
  )
  return openAmong(deps, who, repositories.map(({ id }) => id))
}

/** Whether they may open this one, whether or not something was found in it. */
export async function mayOpenRepository(deps: PersonAccessDeps, who: { orgId: string; userId: string | null }, repositoryId: string): Promise<boolean> {
  const { ids } = await openAmong(deps, who, [repositoryId])
  return ids === null || ids.includes(repositoryId.toLowerCase())
}

/** Those of these repositories that `userId` may open: every one, unless the organisation says that the Git host decides. */
export async function openAmong(deps: PersonAccessDeps, who: { orgId: string; userId: string | null }, ids: readonly string[]): Promise<OpenRepositories> {
  const { orgId, userId } = who
  if (userId === null || !(await agentReadsPersonAccess(deps.db, orgId))) return EVERY_REPOSITORY
  const parts: string[][] = []
  for (let i = 0; i < ids.length; i += PER_QUESTION) parts.push(ids.slice(i, i + PER_QUESTION))
  const open: string[] = []
  const reasons = new Set<string>()
  const next = async (): Promise<void> => {
    for (let part = parts.shift(); part; part = parts.shift()) {
      const { readable, notRead } = await personRepositoryAccess(deps, { orgId, userId, repositoryIds: part })
      open.push(...readable)
      for (const { reason } of notRead) reasons.add(reason)
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, next))
  return { ids: open.sort(), problem: reasons.has('not_linked') ? 'not_linked' : reasons.has('github_unavailable') ? 'host_unavailable' : null }
}
