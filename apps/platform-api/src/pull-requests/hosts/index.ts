/** The pull requests of a connected repository to read, whichever Git host it is on (PRQ-4): the credentials and their limits are those of `specs/repo-sync/hosts.ts`. */
import type { AppDeps } from '../../http/deps.ts'
import { GitHubError } from '../../modules/git/github/client.ts'
import { azureHost, bitbucketHost, gitlabHost } from '../../specs/repo-sync/hosts.ts'
import type { FollowedHost } from '../../specs/repo-sync/followed-request.ts'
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

/** Which of them ended, beside what the pages of pull requests read (CTL-11). */
export interface RequestsOfHost extends RequestsToRead {
  /** The numbers of those that were merged, or closed without that, since a day; at most `max`. */
  endedRequests(state: 'merged' | 'closed', since: Date, max: number): Promise<{ numbers: number[]; isMore: boolean }>
}

/** GitHub refused a token that was good for an hour: it was taken back. The next one is asked for once. */
function askedAgain(requests: RequestsOfHost, forget: () => void): RequestsOfHost {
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
    commitsToRead: (number, max, whole) => again(() => requests.commitsToRead(number, max, whole)),
    endedRequests: (state, since, max) => again(() => requests.endedRequests(state, since, max)),
    filesToRead: (number, max) => again(() => requests.filesToRead(number, max)),
  }
}

/** The three hosts with a connection list them with their texts already (SPC-12). */
export const withEnded = (client: RequestsToRead & FollowedHost): RequestsOfHost => ({
  openRequests: (max) => client.openRequests(max),
  requestToRead: (number) => client.requestToRead(number),
  commitsToRead: (number, max, whole) => client.commitsToRead(number, max, whole),
  filesToRead: (number, max) => client.filesToRead(number, max),
  async endedRequests(state, since, max) {
    const found = await client.followedRequests({ state, since }, max + 1)
    return { numbers: found.slice(0, max).map((r) => r.number), isMore: found.length > max }
  },
})

export function requestsHost(deps: Pick<AppDeps, 'db' | 'git' | 'gitTokens'>): (orgId: string, repository: RequestsPlace) => RequestsOfHost {
  const hosts = { gitlab: gitlabHost(deps), azure_devops: azureHost(deps), bitbucket: bitbucketHost(deps) }
  return (orgId, { id, installationId, provider, fullName }) => {
    if (provider !== 'github') return withEnded(hosts[provider](orgId, { installationId, gitRepositoryId: id }))
    const { tokens } = deps.git.requireApp()
    // it reads: pull requests, checks and contents, of this repository alone
    const token = async () => (await tokens.installationToken({ orgId, installationId, repositoryIds: [id], permissionSet: 'spec_pr_sync', purpose: 'platform' })).token
    return askedAgain(gitHubRequests({ client: deps.git.client, repository: fullName, token, rateLimitKey: installationId }), () => tokens.forgetInstallation(installationId))
  }
}
