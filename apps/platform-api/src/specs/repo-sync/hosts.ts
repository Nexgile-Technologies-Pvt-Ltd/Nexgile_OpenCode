/**
 * The Git host of a connected repository in the running service, for whatever reads or writes one (exports, imports, link
 * checks, RUL-1's evidence): apart from the routes, so that a module that the routes use can ask a host too.
 */
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { azureApi } from '../../modules/git/azure-devops/connection.ts'
import { credentialOfStored } from '../../modules/git/azure-devops/entra.ts'
import { bitbucketApi } from '../../modules/git/bitbucket/connection.ts'
import { productOf } from '../../modules/git/bitbucket/place.ts'
import type { WholeCommit } from '../../modules/git/bitbucket/webhooks.ts'
import { rulesOf } from '../../modules/git/connections.ts'
import type { PermissionSetName } from '../../modules/git/github/permission-sets.ts'
import type { PushLookDeps } from '../../modules/git/push-look.ts'
import { credentialOf, tokenOf } from '../../modules/git/token-store.ts'
import { importHost } from '../code-imports/host.ts'
import { AzureDevOpsHostClient, AzureHostAccessError } from './azure-host-client.ts'
import { BitbucketConnectionClient } from './bitbucket-connection-client.ts'
import { BitbucketHostAccessError, type BitbucketHostClient } from './bitbucket-host-client.ts'
import type { FollowedHost } from './followed-request.ts'
import { GitHubHostClient, type GitHostClient, type TokenSource } from './git-host.ts'
import { GitLabAccessError, GitLabHostClient } from './gitlab-host-client.ts'
import { azureComments, bitbucketComments, gitlabComments, type HostComments } from './host-comments.ts'
import { HOST_NAMES, isConnectedHost, type ConnectedHost } from './host-error-types.ts'
import { hostFailureOf } from './host-errors.ts'
import { readsFilesOf, type ConnectedRepository } from './store.ts'

/** What a client needs of a connected repository. */
export type RepositoryPlace = Pick<ConnectedRepository, 'installationId' | 'gitRepositoryId'> & { provider: string }

/** GitHub through PLT-05's installation tokens of `permissionSet`, narrowed to the repository, asked per call site and never stored. */
export function githubHost(deps: AppDeps, permissionSet: PermissionSetName): (orgId: string, repo: Pick<RepositoryPlace, 'installationId' | 'gitRepositoryId'>) => GitHostClient {
  return (orgId, repo) => {
    const { tokens } = deps.git.requireApp()
    const token: TokenSource = async ({ fresh }) => {
      // a 401: the hour-long token expired or was revoked, so ask PLT-05 for a new one once
      if (fresh) tokens.forgetInstallation(repo.installationId)
      const t = await tokens.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [repo.gitRepositoryId], permissionSet, purpose: 'platform' })
      return t.token
    }
    return new GitHubHostClient(deps.git.client, token, repo.installationId, { parts: deps.flags.isEnabled('specs.code_areas', { orgId }) })
  }
}

/**
 * RUN-19: GitLab through PLT-06's connection token, decrypted when the client first calls GitLab (once per export
 * route call or job run) and never stored; the GitLab project is the repository's (`external_id` `<project id>@<connection>`).
 * A credential PLT-06 marked invalid or expired is `GitLabAccessError` before any call.
 */
export function gitlabHost(deps: Pick<AppDeps, 'db' | 'gitTokens'>): (orgId: string, repo: Pick<ConnectedRepository, 'installationId' | 'gitRepositoryId'>) => GitLabHostClient {
  return (orgId, repo) =>
    new GitLabHostClient(
      () =>
        deps.db.withOrg(
          orgId,
          async (tx) => {
            const credential = await credentialOf(tx, repo.installationId)
            if (!credential) throw new GitLabAccessError('no_credential')
            if (credential.state !== 'valid') throw new GitLabAccessError(credential.state === 'expired' ? 'credential_expired' : 'credential_invalid')
            const [row] = await tx.named('specs.repo_sync.gitlab_project')<{ externalId: string }>`
              select external_id as "externalId" from repositories where org_id = ${tx.orgId} and id = ${repo.gitRepositoryId} and provider = 'gitlab'`
            const projectId = Number(row?.externalId.split('@')[0])
            if (!Number.isSafeInteger(projectId) || projectId <= 0) throw new GitLabAccessError('no_credential')
            const token = await tokenOf(tx, deps.gitTokens.decryptForOrg, repo.installationId)
            if (!token) throw new GitLabAccessError('no_credential')
            return { baseUrl: credential.baseUrl, projectId, token, scopes: credential.scopes, ...(credential.relay ? { rules: rulesOf(deps.gitTokens, { orgId, credential }) } : {}) }
          },
          { name: 'specs.repo_sync.gitlab_access' },
        ),
      rulesOf(deps.gitTokens),
      { now: deps.gitTokens.now },
    )
}

/**
 * RPO-3.2: Azure DevOps with what the connection signs in with, decrypted when the client first calls it and never stored; the
 * repository is asked for by its id there (`external_id` `<id>@<connection>`). Entra's tokens and the wait that Azure DevOps
 * asks for are shared by the whole process (`gitTokens.azure`). A sign-in that the daily check marked invalid or expired,
 * and the kill switch, are `AzureHostAccessError` before any call. A longer wait than a request may take is `HostRateLimitError`,
 * so that a job goes on when it is over instead of holding its place.
 */
export function azureHost(deps: Pick<AppDeps, 'db' | 'gitTokens'>, opts: { parts?: (orgId: string) => boolean; maxTreeBytes?: number } = {}): (orgId: string, repo: Pick<ConnectedRepository, 'installationId' | 'gitRepositoryId'>) => AzureDevOpsHostClient {
  const { gitTokens } = deps
  return (orgId, repo) =>
    new AzureDevOpsHostClient(async () => {
      if (gitTokens.azureEnabled && !gitTokens.azureEnabled(orgId)) throw new AzureHostAccessError('turned_off')
      const { credential, token, row } = await deps.db.withOrg(
        orgId,
        async (tx) => {
          const credential = await credentialOf(tx, repo.installationId)
          if (!credential) throw new AzureHostAccessError('no_credential')
          if (credential.state !== 'valid') throw new AzureHostAccessError(credential.state === 'expired' ? 'credential_expired' : 'credential_invalid')
          const [row] = await tx.named('specs.repo_sync.azure_repository')<{ externalId: string; htmlUrl: string }>`
            select external_id as "externalId", html_url as "htmlUrl" from repositories where org_id = ${tx.orgId} and id = ${repo.gitRepositoryId} and provider = 'azure_devops'`
          return { credential, row, token: row ? await tokenOf(tx, gitTokens.decryptForOrg, repo.installationId) : null }
        },
        { name: 'specs.repo_sync.azure_access' },
      )
      if (!row || !token) throw new AzureHostAccessError('no_credential')
      const api = azureApi(gitTokens, rulesOf(gitTokens), credential.baseUrl, credentialOfStored(credential, token))
      return { api, repositoryId: row.externalId.split('@')[0]!, webUrl: row.htmlUrl }
    }, { ...(opts.parts ? { parts: opts.parts(orgId) } : {}), ...(opts.maxTreeBytes ? { maxTreeBytes: opts.maxTreeBytes } : {}) })
}

/**
 * RPO-4: Bitbucket with the connection's token, decrypted when the client first calls it and never stored. At Bitbucket Cloud
 * the repository is asked for by its id there (`external_id` `<id>@<connection>`), so a renamed one is found before the next
 * sync; a server takes only its project and name, as the last sync found them. The waits
 * that Bitbucket asks for are shared by the whole process (`gitTokens.bitbucket`); a longer one than a request may take is
 * `HostRateLimitError`. A token that the daily check marked invalid or expired, and the kill switch, are
 * `BitbucketHostAccessError` before any call.
 */
export function bitbucketHost(deps: Pick<AppDeps, 'db' | 'gitTokens'>, opts: { parts?: (orgId: string) => boolean; maxTreeBytes?: number } = {}): (orgId: string, repo: Pick<ConnectedRepository, 'installationId' | 'gitRepositoryId'>) => BitbucketHostClient {
  const { gitTokens } = deps
  return (orgId, repo) =>
    new BitbucketConnectionClient(async () => {
      if (gitTokens.bitbucketEnabled && !gitTokens.bitbucketEnabled(orgId)) throw new BitbucketHostAccessError('turned_off')
      const { credential, token, row } = await deps.db.withOrg(
        orgId,
        async (tx) => {
          const credential = await credentialOf(tx, repo.installationId)
          if (!credential) throw new BitbucketHostAccessError('no_credential')
          if (credential.state !== 'valid') throw new BitbucketHostAccessError(credential.state === 'expired' ? 'credential_expired' : 'credential_invalid')
          const [row] = await tx.named('specs.repo_sync.bitbucket_repository')<{ externalId: string; fullName: string; htmlUrl: string; cloneUrl: string }>`
            select external_id as "externalId", full_name as "fullName", html_url as "htmlUrl", clone_url as "cloneUrl"
            from repositories where org_id = ${tx.orgId} and id = ${repo.gitRepositoryId} and provider = 'bitbucket'`
          return { credential, row, token: row ? await tokenOf(tx, gitTokens.decryptForOrg, repo.installationId) : null }
        },
        { name: 'specs.repo_sync.bitbucket_access' },
      )
      if (!row || !token) throw new BitbucketHostAccessError('no_credential')
      const address = productOf(credential.host) === 'cloud' ? `${credential.baseUrl.split('/').at(-1)!}/{${row.externalId.split('@')[0]!}}` : row.fullName
      return { api: bitbucketApi(gitTokens, rulesOf(gitTokens, { orgId, credential }), credential, token), address, cloneUrl: row.cloneUrl, webUrl: row.htmlUrl, isRelayed: credential.relay !== null }
    }, { ...(opts.parts ? { parts: opts.parts(orgId) } : {}), ...(opts.maxTreeBytes ? { maxTreeBytes: opts.maxTreeBytes } : {}) })
}

/** The kill switch that stops the reads of a host's files beside `specs.repo_sync`; GitHub and imports have none. */
const FILES_SWITCHES: Readonly<Record<ConnectedHost, 'specs.gitlab_code' | 'cloud.azure_devops' | 'cloud.bitbucket'>> = { gitlab: 'specs.gitlab_code', azure_devops: 'cloud.azure_devops', bitbucket: 'cloud.bitbucket' }
export const filesSwitchOf = (provider: string) => (isConnectedHost(provider) ? FILES_SWITCHES[provider] : null)

/** RPO-3.2: 403 `feature_disabled` while the kill switch of the repository's host is off for the person, before anything is asked of it or recorded. */
export function assertHostOn(deps: Pick<AppDeps, 'flags'>, who: { orgId: string; userId?: string }, provider: ConnectedHost): void {
  const flag = FILES_SWITCHES[provider]
  if (!deps.flags.isEnabled(flag, who)) throw new ApiError('feature_disabled', `Reading the files of ${HOST_NAMES[provider]} repositories is switched off for now.`, { details: { flag } })
}

/** Whether the files of this host's repositories are read for the organisation now. */
export const hostOn =
  (deps: Pick<AppDeps, 'flags'>) =>
  (orgId: string, provider: string): boolean => {
    const key = filesSwitchOf(provider)
    return key === null || deps.flags.isEnabled(key, { orgId })
  }

/** The Git host of a connected repository: GitHub (PLT-05), GitLab (PLT-06, RUN-19), Azure DevOps (RPO-3.2), Bitbucket (RPO-4), or what is kept of an import (DBR-1.2, RPO-17). */
export function repoSyncHost(deps: AppDeps, permissionSet: PermissionSetName): (orgId: string, repo: RepositoryPlace) => GitHostClient {
  const github = githubHost(deps, permissionSet)
  const gitlab = gitlabHost(deps)
  const parts = (orgId: string) => deps.flags.isEnabled('specs.code_areas', { orgId })
  const azure = azureHost(deps, { parts })
  const bitbucket = bitbucketHost(deps, { parts })
  return (orgId, repo) => {
    if (!readsFilesOf(repo.provider)) throw new ApiError('conflict', 'The files of repositories on this Git host are not read.', { details: { reason: 'provider_not_supported', provider: repo.provider } })
    if (repo.provider === 'import') return importHost(deps.db, deps.objects, orgId, repo.gitRepositoryId)
    if (repo.provider === 'azure_devops') return azure(orgId, repo)
    if (repo.provider === 'bitbucket') return bitbucket(orgId, repo)
    return repo.provider === 'gitlab' ? gitlab(orgId, repo) : github(orgId, repo)
  }
}

/** SPC-12: what the work items that follow pull requests ask of a host that is reached with a connection's credential. */
export interface PullRequestsHost extends FollowedHost {
  /** The comments of this platform on a pull request, found again by the marker that they begin with. */
  comments(marker: string): Promise<HostComments>
}

/** The pull requests of a repository of GitLab, Azure DevOps or Bitbucket. */
export function pullRequestsHost(deps: Pick<AppDeps, 'db' | 'gitTokens'>): (orgId: string, repo: { id: string; installationId: string; provider: ConnectedHost }) => PullRequestsHost {
  const hosts = { gitlab: gitlabHost(deps), azure_devops: azureHost(deps), bitbucket: bitbucketHost(deps) }
  const of = (client: FollowedHost, comments: PullRequestsHost['comments']): PullRequestsHost => ({
    followedRequest: (number, wanted) => client.followedRequest(number, wanted),
    followedRequests: (wanted, max) => client.followedRequests(wanted, max),
    comments,
  })
  return (orgId, { id, installationId, provider }) => {
    const place = { installationId, gitRepositoryId: id }
    if (provider === 'gitlab') {
      const client = hosts.gitlab(orgId, place)
      return of(client, (marker) => gitlabComments(client, marker))
    }
    if (provider === 'azure_devops') {
      const client = hosts.azure_devops(orgId, place)
      return of(client, (marker) => azureComments(client, marker))
    }
    const client = hosts.bitbucket(orgId, place)
    return of(client, async (marker) => bitbucketComments(client, marker))
  }
}

/** RPO-4: the whole id of a commit that an event of Bitbucket names by its beginning. */
export function wholeCommitOf(deps: Pick<AppDeps, 'db' | 'gitTokens'>): WholeCommit {
  const bitbucket = bitbucketHost(deps)
  return (orgId, repo, short) => bitbucket(orgId, { installationId: repo.installationId, gitRepositoryId: repo.id }).commitNamed(short)
}

/** RPO-2.2: what the look for pushes to repositories without a webhook needs (modules/git/push-look.ts), and with GitHub what is read again (read-again.ts). */
export function pushLookDeps(deps: AppDeps): PushLookDeps {
  const hosts = { github: githubHost(deps, 'repository_read'), gitlab: gitlabHost(deps), azure_devops: azureHost(deps), bitbucket: bitbucketHost(deps) }
  const switches = { gitlab: 'specs.gitlab_pushes', azure_devops: 'cloud.azure_devops', bitbucket: 'cloud.bitbucket' } as const
  return {
    bus: deps.git.bus,
    enabled: (orgId, host) => (host === 'github' ? deps.git.app !== null : deps.flags.isEnabled(switches[host], { orgId })),
    headOf: async (orgId, repo, branch, host) => {
      const place = { installationId: repo.installationId, gitRepositoryId: repo.id }
      if (host === 'bitbucket') return hosts.bitbucket(orgId, place).branchHead(branch)
      // the clients know their repository by its id; only GitHub's calls need its owner and name
      const [owner = '', name = ''] = (repo.fullName ?? '').split('/')
      const ref = { orgId, repositoryId: repo.id, owner, name }
      return (await hosts[host](orgId, place).getBranchHead(ref, branch))?.commitSha ?? null
    },
    failureOf: (err) => {
      const f = hostFailureOf(err)
      if (!f) return null
      if (f.kind === 'rate_limited') return 'limited'
      if (f.kind === 'access' || f.kind === 'suspended' || f.kind === 'removed') return 'refused'
      // a 403 for one project (its repository is turned off there) says nothing about the others
      return f.kind === 'unavailable' && f.retry ? 'not_now' : 'gone'
    },
    registry: deps.metrics.registry,
  }
}
