/** What the events of Git hosts need besides what every trigger of a task does (AUT-3). */
import type { AppDeps } from '../../http/deps.ts'
import { productOf } from '../../modules/git/bitbucket/place.ts'
import type { PermissionMap } from '../../modules/git/github/permission-sets.ts'
import { personOfGitHubAccount } from '../../modules/git/github/person-of-account.ts'
import type { RepositoryRow } from '../../modules/git/github/store.ts'
import { GitHubTokenRefusedError } from '../../modules/git/github/tokens.ts'
import { personOfServerAccount } from '../../modules/git/person/of-account.ts'
import { reviewEnv } from '../../review/env.ts'
import { HostTrouble } from '../../review/host.ts'
import { HostRateLimitError, HostRequestError, HostScopeError, isConnectedHost } from '../../specs/repo-sync/host-error-types.ts'
import { azureHost, bitbucketHost, gitlabHost, hostOn } from '../../specs/repo-sync/hosts.ts'
import { commandsOn } from '../commands/env.ts'
import { commandHostOf } from '../commands/host.ts'
import { mayWrite, rightsEnv, type RightsEnv } from '../commands/rights.ts'
import { commandRepository } from '../commands/store.ts'
import { taskTriggersEnvOf, type TaskTriggersEnv } from '../task-triggers/env.ts'
import { azureNews } from './hosts/azure-devops.ts'
import { bitbucketCloudNews } from './hosts/bitbucket-cloud.ts'
import { bitbucketServerNews } from './hosts/bitbucket-server.ts'
import { githubNews } from './hosts/github.ts'
import { gitlabNews } from './hosts/gitlab.ts'
import { NoRightToRead, type NewsHost, type NewsPerson } from './shape.ts'

export interface NewsEnv extends TaskTriggersEnv {
  /** Reads the repository at its host with the organisation's connection; null while the host is switched off here. */
  newsHost(orgId: string, repository: RepositoryRow): Promise<NewsHost | null>
  /** Whether somebody may write to the repository, asked as for a command in a comment (DOR-9); null: nobody says it. Throws a host's own errors. */
  mayWrite(orgId: string, repository: RepositoryRow, person: NewsPerson): Promise<boolean | null>
  /** Whether a comment of a pull request there can be a command to us (DOR-9), which is work by itself. */
  takesCommands(orgId: string, repositoryId: string): Promise<boolean>
}

/** What reading the news takes of GitHub's App: nothing that writes. */
const READS: PermissionMap = { pull_requests: 'read', issues: 'read', checks: 'read', statuses: 'read', actions: 'read', contents: 'read', metadata: 'read' }
const DEPLOYMENTS: PermissionMap = { deployments: 'read', metadata: 'read' }

function gitHubFor(deps: AppDeps, orgId: string, repository: RepositoryRow): NewsHost {
  const { tokens } = deps.git.requireApp()
  return githubNews({
    client: deps.git.client, repository: repository.fullName, rateLimitKey: repository.installationId,
    token: async (what) => {
      try {
        return (await tokens.installationToken({ orgId, installationId: repository.installationId, repositoryIds: [repository.id], permissions: what === 'news' ? READS : DEPLOYMENTS, purpose: 'platform' })).token
      } catch (err) {
        if (what === 'deployments' && err instanceof GitHubTokenRefusedError && err.reason === 'permission_not_allowed') throw new NoRightToRead('Deployments')
        throw err
      }
    },
  })
}

export function newsHostOf(deps: AppDeps): NewsEnv['newsHost'] {
  const isHostOn = hostOn(deps)
  const [gitlab, azure, bitbucket] = [gitlabHost(deps), azureHost(deps), bitbucketHost(deps)]
  return async (orgId, repository) => {
    const { provider, installationId, id, externalId } = repository
    if (isConnectedHost(provider) && !isHostOn(orgId, provider)) return null
    const place = { installationId, gitRepositoryId: id }
    const webUrl = repository.htmlUrl ?? ''
    switch (provider) {
      case 'github':
        return deps.git.app ? gitHubFor(deps, orgId, repository) : null
      case 'gitlab':
        return gitlabNews(gitlab(orgId, place), { webUrl })
      case 'azure_devops':
        return azureNews(azure(orgId, place), { id: externalId.split('@')[0]!, webUrl })
      case 'bitbucket': {
        const isCloud = productOf(await hostNameOf(deps, orgId, installationId)) === 'cloud'
        return (isCloud ? bitbucketCloudNews : bitbucketServerNews)(bitbucket(orgId, place))
      }
      default:
        return null
    }
  }
}

/** The server that a connection reaches. */
export const hostNameOf = (deps: Pick<AppDeps, 'db'>, orgId: string, installationId: string): Promise<string> =>
  deps.db.withOrg(
    orgId,
    async (tx) => (await tx.named('cowork.connection_server')<{ host: string }>`select host from git_token_credentials where org_id = ${tx.orgId} and installation_id = ${installationId}`)[0]?.host ?? '',
    { name: 'cowork.connection_server' },
  )

/** The review's word for a host's trouble, as the hosts' clients say it: the look knows only those. */
function asHostError(err: unknown, provider: string): unknown {
  if (!(err instanceof HostTrouble)) return err
  const host = isConnectedHost(provider) ? provider : 'gitlab'
  if (err.kind === 'wait') return new HostRateLimitError(host, err.op, 429, err.until ?? 0)
  if (err.kind === 'lost') return new HostScopeError(host, err.op, err.right ?? err.status, false, err.message)
  return new HostRequestError(host, err.op, null, err.message, true)
}

function mayWriteOf(deps: AppDeps, given: Partial<RightsEnv>): NewsEnv['mayWrite'] {
  const review = reviewEnv(deps)
  const rights = { ...rightsEnv(deps, review), ...given }
  return async (orgId, repository, { id, login }) => {
    if (!id) return null
    const { webUrl } = review.github
    const place = await deps.db.withOrg(orgId, (tx) => commandRepository(tx, repository.id, webUrl.replace(/\/+$/, '')), { name: 'cowork.repository_news_place' })
    const host = place && commandHostOf(review, orgId, place)
    if (!place || !host) return null
    try {
      const person = place.provider === 'github' ? await personOfGitHubAccount(deps.db, orgId, Number(id), webUrl) : await personOfServerAccount(deps.db, orgId, place.installationId, id)
      const may = await mayWrite(rights, orgId, place, host, { accountId: id, login: login ?? '' }, person)
      return may === 'yes' ? true : may === 'no' ? false : null
    } catch (err) {
      throw asHostError(err, place.provider)
    }
  }
}

const takesCommandsOf = (deps: AppDeps): NewsEnv['takesCommands'] => async (orgId, repositoryId) =>
  commandsOn(deps, orgId) && (await deps.db.withOrg(orgId, (tx) => commandRepository(tx, repositoryId, ''), { name: 'cowork.repository_news_commands' }))?.isOn === true

/** `rights`: for the tests, whose made-up hosts answer Git's own questions elsewhere (`test/person-may-push.integration.ts`). */
export const newsEnvOf = (deps: AppDeps, rights: Partial<RightsEnv> = {}): NewsEnv => Object.assign(taskTriggersEnvOf(deps), { newsHost: newsHostOf(deps), mayWrite: mayWriteOf(deps, rights), takesCommands: takesCommandsOf(deps) })
