/**
 * Whose findings somebody sees (SCN-1): those of the repositories that they may open, by the same rule as everywhere else. Every member may open
 * the repositories of their organisation, unless it says that the Git host decides (`agentReadsPersonAccess`, modules/repository-rights/person-access.ts).
 *
 * This is the one place of the findings that asks: the list, the numbers, the messages, the files and the export all use it. A finding of a
 * repository that is not open is answered as one that is not there.
 */
import { codeIsReadByPerson } from '../../modules/git/git-settings.ts'
import { openOfMany, type PersonAccessDeps } from '../../modules/repository-rights/person-access.ts'

export interface OpenRepositories {
  /** Null: every repository of the organisation. */
  ids: readonly string[] | null
  /** Why some are not here, when the person can do something about it: no account of theirs is known, or the Git host gives no answer now. */
  problem: 'not_linked' | 'host_unavailable' | null
}

export const EVERY_REPOSITORY: OpenRepositories = { ids: null, problem: null }

/** The repositories with findings that `userId` may open. Null for `userId`: a service token, which is the organisation's own. */
export async function openRepositories(deps: PersonAccessDeps, who: { orgId: string; userId: string | null }): Promise<OpenRepositories> {
  if (who.userId === null || !(await codeIsReadByPerson(deps.db, who.orgId))) return EVERY_REPOSITORY
  const repositories = await deps.db.withOrg(
    who.orgId,
    (tx) => tx.named('security.access.repositories')<{ id: string }>`
      select r.id from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null
        and (exists (select 1 from security_findings f where f.org_id = r.org_id and f.repository_id = r.id) or exists (select 1 from security_takes t where t.org_id = r.org_id and t.repository_id = r.id))
      order by r.id`,
    { name: 'security.access.repositories' },
  )
  return openAmong(deps, { orgId: who.orgId, userId: who.userId }, repositories.map(({ id }) => id))
}

/** Whether they may open this one, whether or not something was found in it. */
export const mayOpenRepository = (deps: PersonAccessDeps, who: { orgId: string; userId: string | null }, repositoryId: string): Promise<boolean> => mayOpenRepositories(deps, who, [repositoryId])

/** Whether they may open all of these: what is made of several repositories (an environment that is built ahead, MCH-3) shows the code of each. */
export async function mayOpenRepositories(deps: PersonAccessDeps, who: { orgId: string; userId: string | null }, repositoryIds: readonly string[]): Promise<boolean> {
  const { ids } = await openOf(deps, who, repositoryIds)
  return ids === null || repositoryIds.every((id) => ids.includes(id.toLowerCase()))
}

/** Which of these they may open. */
export async function openOf(deps: PersonAccessDeps, who: { orgId: string; userId: string | null }, repositoryIds: readonly string[]): Promise<OpenRepositories> {
  if (who.userId === null || !(await codeIsReadByPerson(deps.db, who.orgId))) return EVERY_REPOSITORY
  return openAmong(deps, { orgId: who.orgId, userId: who.userId }, repositoryIds)
}

async function openAmong(deps: PersonAccessDeps, who: { orgId: string; userId: string }, repositoryIds: readonly string[]): Promise<OpenRepositories> {
  const { ids, problem } = await openOfMany(deps, who, repositoryIds)
  return { ids: [...ids].sort(), problem }
}
