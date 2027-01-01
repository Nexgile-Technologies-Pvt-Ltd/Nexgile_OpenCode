/**
 * Which person of an organisation wrote something on GitLab, Azure DevOps or Bitbucket, from the server's own number or name of their account, never
 * from the login (PRQ-3). A person says which account is theirs by signing in at the server (PRQ-6, service.ts). GitHub's: github/person-of-account.ts.
 *
 * Null: nobody of this organisation said so, as at a server that is reached only through a relay, where nobody can sign in. What the person may do
 * is for the caller to check.
 */
import type { Db } from '@nexgile/db'
import { isActiveRow, standingOfRow } from '../../../authz/own-roles.ts'
import type { AccountPerson } from '../github/person-of-account.ts'

export async function personOfServerAccount(db: Db, orgId: string, installationId: string, hostUserId: string): Promise<AccountPerson | null> {
  if (hostUserId === '') return null
  const found = await db.withOrg(
    orgId,
    (tx) => tx.named('git.person.of_server_account')<AccountPerson>`
      select a.user_id as "userId", case when ${isActiveRow(tx)} then ${standingOfRow(tx)} end as who from git_token_credentials c
        join person_git_accounts a on a.org_id = c.org_id and a.base_url = rtrim(c.base_url, '/')
        join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
      where c.org_id = ${tx.orgId} and c.installation_id = ${installationId} and lower(a.host_user_id) = ${hostUserId.toLowerCase()} limit 2`,
    { name: 'git.person.of_server_account' },
  )
  // two people with one account: nobody can say who wrote it
  return found.length === 1 ? found[0]! : null
}
