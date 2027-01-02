/**
 * Whether Nexgile can read a repository now, and if not why and since when: the GitHub App was taken away from it, uninstalled or suspended,
 * the connection was removed, the repository is gone from the host, or the host refuses the token.
 *
 * A repository stays one of a project until a person takes it out, so all that was read of it stays too. A page that says something about the
 * code must then say that it is from before: the pages ask here, so that each of them says the same.
 */
import type { OrgTx } from '@nexgile/db'
import type { RepositoryUnread, RepositoryUnreadReason, SpecsRepositoryProvider } from '@nexgile/platform-client'
import { nameOrder } from '../../text-search/name-order.ts'

type Fragment = ReturnType<OrgTx['fragment']>

export interface UnreadColumns {
  /** Null while it can be read. */
  unreadWhy: RepositoryUnreadReason | null
  unreadSince: Date | null
}

/** Both columns, for a query that has the repository as `r`. An upload or an imported database has no connection that could end. */
export const unreadColumns = (tx: OrgTx): Fragment => tx.fragment`
  case when r.removed_at is not null then 'removed' else (
    select case when i.removed_at is not null then 'removed' when i.suspended_at is not null then 'suspended'
      when exists (select 1 from git_token_credentials t where t.org_id = i.org_id and t.installation_id = i.id and t.state <> 'valid') then 'refused' end
    from git_installations i where i.org_id = r.org_id and i.id = r.installation_id) end as "unreadWhy",
  coalesce(r.removed_at, (select coalesce(i.removed_at, i.suspended_at) from git_installations i where i.org_id = r.org_id and i.id = r.installation_id)) as "unreadSince"`

/** Whether the repository `r` is archived at its host: it is read as before, and nobody can write to it. One that is turned off at Azure DevOps cannot be read either. */
export const isArchivedSql = (tx: OrgTx): Fragment => tx.fragment`(r.archived and r.provider <> 'azure_devops')`

export const unreadJson = ({ unreadWhy, unreadSince }: UnreadColumns): RepositoryUnread | null =>
  unreadWhy === null ? null : { why: unreadWhy, since: unreadSince ? new Date(unreadSince).toISOString() : null }

export interface UnreadRepository extends UnreadColumns {
  id: string
  fullName: string
  provider: SpecsRepositoryProvider
  unreadWhy: RepositoryUnreadReason
}

/** The repositories of a project that cannot be read now, by name. */
export async function unreadRepositories(tx: OrgTx, projectId: string): Promise<UnreadRepository[]> {
  return tx.named('specs.repositories.unread')<UnreadRepository>`
    select * from (
      select r.id, r.full_name as "fullName", r.provider, ${unreadColumns(tx)}
      from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId}) x
    where x."unreadWhy" is not null order by ${nameOrder(tx, tx.fragment`x."fullName"`)}, x.id`
}
