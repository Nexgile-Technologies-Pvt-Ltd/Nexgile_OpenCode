/** The pull requests of a connected repository to read, whichever Git host it is on (PRQ-4): the credentials and their limits are those of `specs/repo-sync/hosts.ts`. */
import type { AppDeps } from '../../http/deps.ts'
import { GitHubError } from '../../modules/git/github/client.ts'
import { azureHost, bitbucketHost, gitlabHost } from '../../specs/repo-sync/hosts.ts'
import type { RequestsToRead } from '../../specs/repo-sync/request-to-read.ts'
import { gitHubRequests } from './github.ts'

export const PULL_REQUEST_PROVIDERS = ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const
export type PullRequestProvider = (typeof PULL_REQUEST_PROVIDERS)[number]
export const hasPullRequests = (provider: string): provider is PullRequestProvider => (PULL_REQUEST_PROVIDERS as readonly string[]).includes(provider)

export interface RequestsPlace {
  id: string
  installationId: string
  provider: PullRequestProvider
  fullName: string
}

/** GitHub refused a token that was good for an hour: it was taken back. The next one is asked for once. */
function askedAgain(requests: RequestsToRead, forget: () => void): RequestsToRead {
  const again = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (err) {
      if (!(err instanceof GitHubError) || err.status !== 401) throw err
      forget()
      return run()
    }
  }
  return {
    openRequests: (max) => again(() => requests.openRequests(max)),
    requestToRead: (number) => again(() => requests.requestToRead(number)),
    commitsToRead: (number, max) => again(() => requests.commitsToRead(number, max)),
    filesToRead: (number, max) => again(() => requests.filesToRead(number, max)),
  }
}

export function requestsHost(deps: Pick<AppDeps, 'db' | 'git' | 'gitTokens'>): (orgId: string, repository: RequestsPlace) => RequestsToRead {
  const hosts = { gitlab: gitlabHost(deps), azure_devops: azureHost(deps), bitbucket: bitbucketHost(deps) }
  return (orgId, { id, installationId, provider, fullName }) => {
    if (provider !== 'github') return hosts[provider](orgId, { installationId, gitRepositoryId: id })
    const { tokens } = deps.git.requireApp()
    // it reads: pull requests, checks and contents, of this repository alone
    const token = async () => (await tokens.installationToken({ orgId, installationId, repositoryIds: [id], permissionSet: 'spec_pr_sync', purpose: 'platform' })).token
    return askedAgain(gitHubRequests({ client: deps.git.client, repository: fullName, token, rateLimitKey: installationId }), () => tokens.forgetInstallation(installationId))
  }
}
