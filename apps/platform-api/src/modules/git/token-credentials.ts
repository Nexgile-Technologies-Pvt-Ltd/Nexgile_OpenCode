/**
 * What a runner gets for the GitLab, generic, Azure DevOps and Bitbucket repositories of its workspace (PLT-06 step 8), through
 * PLT-15's `git-credentials`, and the hosts its egress list must allow (PLT-07's `registerWorkspaceEgressHosts`).
 *
 * - `tokenCredential`: one entry per connection, `{ provider, host, username, token, expiresAt, repositories, baseUrl,
 *   scopes }` (RUN-19 added the last two: the connection's URL, whose path is a sub-path install's, and the scopes
 *   validation recorded), only for that workspace's repositories of the connection and only while its token is `valid`
 *   and not past its expiry (otherwise `GitTokenUnavailableError`, a 409 `conflict` with `details.reason:
 *   'credential_invalid'`: `git-credentials` lists that connection as unavailable, with this message for the person).
 *   An Azure DevOps connection's token comes from Microsoft first (`azure-devops/runner-token.ts`, RPO-3.3): `issued` is
 *   what it gave, with its own end. A Bitbucket connection's (RPO-4) is not handed out while `cloud.bitbucket` is off.
 *   A server behind a relay (RPO-9) has no token here: the runner gets the address where this service stands for it, with
 *   the token of its own workspace (`relay/workspace-git.ts`), whatever state the connection is in: each request is answered
 *   with what is wrong now.
 *   Audited `git.token.issued` with the provider and host (never the token); counted in
 *   `git_credentials_issued_total{provider}`. RUN-03's credential helper must answer only for the exact `host`.
 * - `workspaceTokenHosts`: the `host` (with its port when it is not 443) of every connection whose repositories the
 *   workspace uses. Bitbucket Cloud's REST API, which the runner opens and merges pull requests with, has a host of its own.
 */
import type { OrgTx } from '@nexgile/db'
import type { GitTokenCredential } from '@nexgile/platform-client/internal'
import { ApiError } from '../../http/errors.ts'
import type { AzureRunnerToken } from './azure-devops/runner-token.ts'
import { BITBUCKET_CLOUD_HOSTS } from './bitbucket/connection.ts'
import { BITBUCKET_CLOUD_HOST } from './bitbucket/place.ts'
import type { GitTokenDeps } from './connections.ts'
import { credentialOf, tokenOf } from './token-store.ts'

const PROVIDERS = ['gitlab', 'azure_devops', 'bitbucket', 'generic'] as const

/** A repository's provider, other than GitHub, as a runner is told it: a generic server when it has no client for it. */
export const hostProviderOf = (provider: string): GitTokenCredential['provider'] => PROVIDERS.find((p) => p === provider) ?? 'generic'

/**
 * Why a connection's token is not handed out. `credential_invalid`: an owner or admin must replace it. `unreachable` and
 * `turned_off` (RPO-3.3) pass by themselves, so a runner asks again soon.
 */
export type GitTokenUnavailableReason = 'credential_invalid' | 'unreachable' | 'turned_off'

/** A connection whose token is not handed out: PLT-06's message, which the runner shows on its repositories. */
export class GitTokenUnavailableError extends ApiError {
  constructor(
    message: string,
    readonly reason: GitTokenUnavailableReason = 'credential_invalid',
  ) {
    super('conflict', message, { details: { reason } })
  }
}

const invalid = (host: string) => new GitTokenUnavailableError(`The access token of the Git connection to ${host} is not valid: an owner or admin must replace it.`)

/**
 * The credential of one connection for these repositories of the workspace (`fullName`s), in the workspace's transaction.
 * `issued`: what `azureRunnerTokens` answered for a connection of Azure DevOps.
 */
export async function tokenCredential(
  deps: Pick<GitTokenDeps, 'auditSink' | 'decryptForOrg' | 'now' | 'onIssued' | 'bitbucketEnabled' | 'relay'>,
  tx: OrgTx,
  installationId: string,
  repositories: readonly string[],
  who: { runnerInstanceId: string; requestId: string | null },
  issued?: AzureRunnerToken | GitTokenUnavailableError,
  ownAddress?: (installationId: string) => Promise<{ baseUrl: string; token: string; expiresAt: string }>,
): Promise<GitTokenCredential> {
  const [inst] = await tx.named('git_tokens.issue_installation')<{ provider: string; removed_at: Date | null }>`
    select provider, removed_at from git_installations where id = ${installationId}`
  const credential = await credentialOf(tx, installationId)
  const provider = PROVIDERS.find((p) => p === inst?.provider)
  if (!inst || inst.removed_at || !provider || !credential) throw new GitTokenUnavailableError('The Git connection of a repository is gone.')
  if (credential.relay && !(ownAddress && deps.relay?.enabled(tx.orgId))) throw new GitTokenUnavailableError('Git servers behind a relay are turned off for now.', 'turned_off')
  if (!credential.relay && (credential.state !== 'valid' || (credential.tokenExpiresAt && credential.tokenExpiresAt.getTime() <= deps.now()))) throw invalid(credential.host)
  if (provider === 'bitbucket' && deps.bitbucketEnabled?.(tx.orgId) === false) throw new GitTokenUnavailableError('Bitbucket is turned off for now.', 'turned_off')
  if (provider === 'azure_devops' && issued instanceof GitTokenUnavailableError) throw issued
  const azure = provider === 'azure_devops' ? (issued as AzureRunnerToken | undefined) : undefined
  const own = credential.relay && ownAddress ? await ownAddress(installationId) : null
  const token = own ? own.token : provider === 'azure_devops' ? azure?.token : await tokenOf(tx, deps.decryptForOrg, installationId)
  if (!token) throw invalid(credential.host)
  const expiresAt = own ? Date.parse(own.expiresAt) : azure ? azure.expiresAt : (credential.tokenExpiresAt?.getTime() ?? null)
  await deps.auditSink.record(
    {
      action: 'git.token.issued',
      orgId: tx.orgId,
      actor: { type: 'runner', id: who.runnerInstanceId },
      target: { type: 'git_installation', id: installationId },
      outcome: 'success',
      details: { provider, external_id: installationId, repositories: repositories.length, permission_set: 'runner', purpose: 'runner', cached: false, runner_instance_id: who.runnerInstanceId, host: credential.host },
      ...(who.requestId ? { requestId: who.requestId } : {}),
    },
    tx,
  )
  deps.onIssued?.(provider)
  return {
    provider,
    host: credential.host,
    username: credential.username,
    token,
    expiresAt: expiresAt === null ? null : new Date(expiresAt).toISOString(),
    repositories: [...repositories].sort(),
    baseUrl: own?.baseUrl ?? credential.baseUrl,
    ...(own ? { webUrl: credential.baseUrl } : {}),
    scopes: [...credential.scopes].sort(),
    ...(azure ? { authScheme: azure.authScheme } : provider === 'bitbucket' ? { authScheme: 'bearer' as const } : {}),
  }
}

/**
 * The hosts of the workspace's GitLab, generic, Azure DevOps and Bitbucket connections (PLT-07's egress source); `dev.azure.com` serves
 * Git and the REST API. One behind a relay is reached at this service's own address (`code-imports/workspaces.ts`).
 */
export async function workspaceTokenHosts(tx: OrgTx, workspaceId: string): Promise<string[]> {
  const rows = await tx.named('git_tokens.workspace_hosts')<{ host: string }>`
    select distinct c.host
    from workspace_repositories wr
    join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id
    join git_token_credentials c on c.installation_id = r.installation_id
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and r.removed_at is null and r.provider in ('gitlab', 'generic', 'azure_devops', 'bitbucket') and c.relay_source is null
    order by c.host`
  return rows.flatMap((r) => (r.host === BITBUCKET_CLOUD_HOST ? [...BITBUCKET_CLOUD_HOSTS] : [r.host]))
}
