/**
 * The Git host of a connected repository in the running service, for whatever reads or writes one (exports, imports, link
 * checks, RUL-1's evidence): apart from the routes, so that a module that the routes use can ask a host too.
 */
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { rulesOf } from '../../modules/git/connections.ts'
import type { PushLookDeps } from '../../modules/git/gitlab-push-look.ts'
import type { PermissionSetName } from '../../modules/git/github/permission-sets.ts'
import { credentialOf, tokenOf } from '../../modules/git/token-store.ts'
import { importHost } from '../code-imports/host.ts'
import { GitHubHostClient, type GitHostClient, type TokenSource } from './git-host.ts'
import { GitLabAccessError, GitLabHostClient } from './gitlab-host-client.ts'
import { hostFailureOf } from './host-errors.ts'
import { readsFilesOf, type ConnectedRepository } from './store.ts'

/** GitHub through PLT-05's installation tokens of `permissionSet`, narrowed to the repository, asked per call site and never stored. */
export function githubHost(deps: AppDeps, permissionSet: PermissionSetName): (orgId: string, repo: ConnectedRepository) => GitHostClient {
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
            return { baseUrl: credential.baseUrl, projectId, token, scopes: credential.scopes }
          },
          { name: 'specs.repo_sync.gitlab_access' },
        ),
      rulesOf(deps.gitTokens),
      { now: deps.gitTokens.now },
    )
}

/** The Git host of a connected repository: GitHub (PLT-05), GitLab (PLT-06, RUN-19), or the rows of an imported database (DBR-1.2). */
export function repoSyncHost(deps: AppDeps, permissionSet: PermissionSetName): (orgId: string, repo: ConnectedRepository) => GitHostClient {
  const github = githubHost(deps, permissionSet)
  const gitlab = gitlabHost(deps)
  return (orgId, repo) => {
    if (!readsFilesOf(repo.provider)) throw new ApiError('conflict', 'The files of repositories on this Git host are not read.', { details: { reason: 'provider_not_supported', provider: repo.provider } })
    return repo.provider === 'import' ? importHost(deps.db, orgId, repo.gitRepositoryId) : repo.provider === 'gitlab' ? gitlab(orgId, repo) : github(orgId, repo)
  }
}

/** RPO-2.2: what the look for pushes to GitLab repositories without a webhook needs (modules/git/gitlab-push-look.ts). */
export function gitlabPushLookDeps(deps: AppDeps): PushLookDeps {
  const host = gitlabHost(deps)
  return {
    bus: deps.git.bus,
    enabled: (orgId) => deps.flags.isEnabled('specs.gitlab_pushes', { orgId }),
    headOf: async (orgId, repo, branch) => {
      // the client knows its project by the repository's id; GitLab's calls need no owner and name
      const ref = { orgId, repositoryId: repo.id, owner: '', name: '' }
      return (await host(orgId, { installationId: repo.installationId, gitRepositoryId: repo.id }).getBranchHead(ref, branch))?.commitSha ?? null
    },
    failureOf: (err) => {
      const f = hostFailureOf(err)
      if (!f) return null
      if (f.kind === 'rate_limited') return 'limited'
      if (f.kind === 'access') return 'refused'
      // a 403 for one project (its repository is turned off there) says nothing about the others
      return f.kind === 'unavailable' && f.retry ? 'not_now' : 'gone'
    },
    registry: deps.metrics.registry,
  }
}
