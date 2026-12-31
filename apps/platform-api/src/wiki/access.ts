/**
 * Who may open the wiki of a repository: whoever may open the repository. In Nexgile that is every member (`repo.list`). When the
 * organisation wants repositories to be read only by people who may open them at their Git host (`git.settings`,
 * modules/repository-rights/person-access.ts), that holds for the wiki too, and then a service token, which is nobody there, reads none.
 */
import { codeIsReadByPerson } from '../modules/git/git-settings.ts'
import { openOfMany, type PersonAccessDeps } from '../modules/repository-rights/person-access.ts'

/** Those of the repositories that this person (null: a program without one) may open. */
export async function mayRead(deps: PersonAccessDeps, orgId: string, userId: string | null, repositoryIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (repositoryIds.length === 0 || !(await codeIsReadByPerson(deps.db, orgId))) return new Set(repositoryIds)
  if (userId === null) return new Set()
  return (await openOfMany(deps, { orgId, userId }, repositoryIds)).ids
}

/** The repositories with a wiki that they may open; null: every one. */
export async function openWikis(deps: PersonAccessDeps, orgId: string, userId: string): Promise<readonly string[] | null> {
  if (!(await codeIsReadByPerson(deps.db, orgId))) return null
  const ids = await deps.db.withOrg(orgId, async (tx) => (await tx.named('wiki.repositories')<{ id: string }>`
    select distinct repository_id as id from repository_wiki_runs where org_id = ${tx.orgId} union select repository_id from repository_wikis where org_id = ${tx.orgId}`).map((row) => row.id), { name: 'wiki.repositories' })
  return [...(await mayRead(deps, orgId, userId, ids))].sort()
}
