/**
 * Which person of an organisation wrote something on GitHub, from GitHub's number of their account in a delivery (never from the login, which
 * can be given up and taken by somebody else). A person says which account is theirs in one of two ways, both by signing in at GitHub:
 * "Link your GitHub account" (BRN-4, identity-link.ts) or their account for commits in their name (PRQ-6, person/service.ts).
 *
 * Null: nobody of this organisation said so. What the person may do is for the caller to check.
 */
import type { Db } from '@nexgile/db'
import { acrossOrganisations, isActiveRow, standingAcross, standingOfRow } from '../../../authz/own-roles.ts'
import type { Standing } from '../../../authz/policy.ts'

export interface AccountPerson {
  userId: string
  /** Who they are in the organisation now; null: their account is switched off, so they may do nothing, and are no stranger either. */
  who: Standing | null
}

export async function personOfGitHubAccount(db: Db, orgId: string, hostUserId: number, gitHubUrl: string): Promise<AccountPerson | null> {
  if (!Number.isSafeInteger(hostUserId) || hostUserId < 1) return null
  const linked = await db.system(
    'webhook.route',
    async (tx) => {
      await acrossOrganisations(tx, [orgId])
      return tx.named('git.identities.person_of_account')<AccountPerson>`
        select i.user_id as "userId", case when ${isActiveRow(tx)} then ${standingAcross(tx)} end as who from user_git_identities i join memberships m on m.user_id = i.user_id and m.org_id = ${orgId}
        where i.provider = 'github' and i.host_user_id = ${hostUserId}`
    },
    { name: 'git.identities.person_of_account' },
  )
  if (linked[0]) return linked[0]
  const own = await db.withOrg(
    orgId,
    (tx) => tx.named('git.person.of_account')<AccountPerson>`
      select a.user_id as "userId", case when ${isActiveRow(tx)} then ${standingOfRow(tx)} end as who from person_git_accounts a join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
      where a.org_id = ${tx.orgId} and a.provider = 'github' and a.base_url = ${gitHubUrl.replace(/\/+$/, '')} and a.host_user_id = ${String(hostUserId)}`,
    { name: 'git.person.of_account' },
  )
  return own[0] ?? null
}
