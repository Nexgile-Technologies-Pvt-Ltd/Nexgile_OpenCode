/**
 * Which accounts at the Git hosts are the person's own, to say what waits for them and what is theirs (PRQ-4). They told us by signing in there:
 * for commits in their name (PRQ-6, `person_git_accounts`) or for what agents may read (BRN-4, `user_git_identities`). Azure DevOps names people by
 * the address with which they sign in to it; whoever linked no account there is found by their own address, when they proved that it is theirs.
 *
 * This only sorts a list. Nobody may see or do more because of it.
 */
import type { OrgTx } from '@nexgile/db'
import { serversOf } from '../modules/git/person/places.ts'
import type { HostPerson } from '../specs/repo-sync/request-to-read.ts'

export interface HostAccount {
  provider: string
  baseUrl: string
  id: string | null
  login: string | null
}

export interface OwnAccounts {
  accounts: HostAccount[]
  /** Hosts of the organisation where nobody can say which account is theirs. */
  unknownAt: Array<{ provider: 'github' | 'gitlab' | 'azure_devops' | 'bitbucket'; baseUrl: string }>
}

/** The transaction has to be the person's (`userId`). */
export async function ownAccounts(tx: OrgTx, userId: string, gitHubUrl: string): Promise<OwnAccounts> {
  const accounts = [
    ...(await tx.named('pull_requests.own_accounts')<HostAccount>`
      select provider, base_url as "baseUrl", host_user_id as id, login from person_git_accounts where org_id = ${tx.orgId} and user_id = ${userId}`),
    ...(await tx.named('pull_requests.own_github')<HostAccount>`
      select 'github' as provider, ${gitHubUrl}::text as "baseUrl", host_user_id::text as id, login from user_git_identities where user_id = ${userId} and provider = 'github'`),
  ].map((a) => ({ ...a }))
  const servers = await serversOf(tx, gitHubUrl)
  const missing = servers.filter((s) => !accounts.some((a) => a.provider === s.provider && a.baseUrl === s.baseUrl))
  if (!missing.some((s) => s.provider === 'azure_devops')) return { accounts, unknownAt: missing }
  const [me] = await tx.named('pull_requests.own_address')<{ email: string }>`select primary_email as email from users where id = ${userId} and email_verified`
  if (!me) return { accounts, unknownAt: missing }
  for (const { provider, baseUrl } of missing) if (provider === 'azure_devops') accounts.push({ provider, baseUrl, id: null, login: me.email })
  return { accounts, unknownAt: missing.filter((s) => s.provider !== 'azure_devops') }
}

/** Whether `person` at this host is one of the accounts: by the host's own id where both are known, because a login can be given to somebody else. */
export function isOneOf(accounts: readonly HostAccount[], at: { provider: string; baseUrl: string }, person: Pick<HostPerson, 'id' | 'login'> | null): boolean {
  if (!person) return false
  return accounts.some((a) => a.provider === at.provider && a.baseUrl === at.baseUrl
    && (a.id !== null && person.id !== null ? a.id === person.id : a.login !== null && person.login !== null && a.login.toLowerCase() === person.login.toLowerCase()))
}
