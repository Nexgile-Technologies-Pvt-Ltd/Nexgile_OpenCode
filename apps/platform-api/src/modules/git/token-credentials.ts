/**
 * What a runner gets for the GitLab and generic repositories of its workspace (PLT-06 step 8), through PLT-15's
 * `git-credentials`, and the hosts its egress list must allow (PLT-07's `registerWorkspaceEgressHosts`).
 *
 * - `tokenCredential`: one entry per connection, `{ provider, host, username, token, expiresAt, repositories, baseUrl,
 *   scopes }` (RUN-19 added the last two: the connection's URL, whose path is a sub-path install's, and the scopes
 *   validation recorded), only for that workspace's repositories of the connection and only while its token is `valid`
 *   and not past its expiry (otherwise `GitTokenUnavailableError`, a 409 `conflict` with `details.reason:
 *   'credential_invalid'`: `git-credentials` lists that connection as unavailable, with this message for the person).
 *   Audited `git.token.issued` with the provider and host (never the token); counted in
 *   `git_credentials_issued_total{provider}`. RUN-03's credential helper must answer only for the exact `host`.
 * - `workspaceTokenHosts`: the `host` (with its port when it is not 443) of every connection whose repositories the
 *   workspace uses.
 */
import type { OrgTx } from '@nexgile/db'
import type { GitTokenCredential } from '@nexgile/platform-client/internal'
import { ApiError } from '../../http/errors.ts'
import type { GitTokenDeps } from './connections.ts'
import { credentialOf, tokenOf } from './token-store.ts'

/** A connection whose token is not handed out: PLT-06's message, which the runner shows on its repositories. */
export class GitTokenUnavailableError extends ApiError {
  constructor(message: string) {
    super('conflict', message, { details: { reason: 'credential_invalid' } })
  }
}

const invalid = (host: string) => new GitTokenUnavailableError(`The access token of the Git connection to ${host} is not valid: an owner or admin must replace it.`)

/** The credential of one connection for these repositories of the workspace (`fullName`s), in the workspace's transaction. */
export async function tokenCredential(
  deps: Pick<GitTokenDeps, 'auditSink' | 'decryptForOrg' | 'now' | 'onIssued'>,
  tx: OrgTx,
  installationId: string,
  repositories: readonly string[],
  who: { runnerInstanceId: string; requestId: string | null },
): Promise<GitTokenCredential> {
  const [inst] = await tx.named('git_tokens.issue_installation')<{ provider: string; removed_at: Date | null }>`
    select provider, removed_at from git_installations where id = ${installationId}`
  const credential = await credentialOf(tx, installationId)
  // RPO-3.3 (#972) hands out an access token of the service principal
  if (inst?.provider === 'azure_devops') throw new GitTokenUnavailableError('Repositories of Azure DevOps cannot be opened in a workspace yet.')
  if (!inst || inst.removed_at || (inst.provider !== 'gitlab' && inst.provider !== 'generic') || !credential) throw new GitTokenUnavailableError('The Git connection of a repository is gone.')
  if (credential.state !== 'valid' || (credential.tokenExpiresAt && credential.tokenExpiresAt.getTime() <= deps.now())) throw invalid(credential.host)
  const token = await tokenOf(tx, deps.decryptForOrg, installationId)
  if (!token) throw invalid(credential.host)
  const provider = inst.provider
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
    expiresAt: credential.tokenExpiresAt ? credential.tokenExpiresAt.toISOString() : null,
    repositories: [...repositories].sort(),
    baseUrl: credential.baseUrl,
    scopes: [...credential.scopes].sort(),
  }
}

/** The hosts of the workspace's GitLab and generic connections (PLT-07's egress source). */
export async function workspaceTokenHosts(tx: OrgTx, workspaceId: string): Promise<string[]> {
  const rows = await tx.named('git_tokens.workspace_hosts')<{ host: string }>`
    select distinct c.host
    from workspace_repositories wr
    join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id
    join git_token_credentials c on c.installation_id = r.installation_id
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and r.removed_at is null and r.provider in ('gitlab', 'generic')
    order by c.host`
  return rows.map((r) => r.host)
}
