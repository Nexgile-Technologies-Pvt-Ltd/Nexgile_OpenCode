/** What the list and the page of pull requests need of the running service (PRQ-4, docs/cloud/read-pull-requests.md). */
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import type { AppDeps } from '../http/deps.ts'
import { botLoginOf } from '../modules/git/github/bot.ts'
import { hostOn, repoSyncHost } from '../specs/repo-sync/hosts.ts'
import type { GitHostClient } from '../specs/repo-sync/git-host.ts'
import { wikiModels, type WikiModels } from '../wiki/model.ts'
import type { RequestsToRead } from '../specs/repo-sync/request-to-read.ts'
import { requestsHost, type RequestsPlace } from './hosts/index.ts'

export const PULL_REQUESTS_FLAG = 'cloud.pull_request_page'

export interface PullRequestsEnv {
  db: Db
  now: () => number
  log: Pick<AppDeps['logger'], 'info' | 'warn'>
  /** For the question whether a person may open a repository at its host. */
  git: AppDeps['git']
  queue: JobQueue
  /** Where the accounts of GitHub are, as `person_git_accounts` has it. */
  gitHubUrl: string
  /** Our App's own account at GitHub; null: there is no App. */
  botLogin: string | null
  isOn: (orgId: string) => boolean
  /** Whether the repositories of this host are read for the organisation now. */
  isHostOn: (orgId: string, provider: string) => boolean
  requests: (orgId: string, repository: RequestsPlace) => RequestsToRead
  /** The organisation's own model, for the explanation. */
  models: WikiModels
  /** Whether the organisation uses AI. */
  isAiOn: (orgId: string) => boolean
  /** For the pictures, and for the files that a question is about. */
  files: (orgId: string, repository: RequestsPlace) => Pick<GitHostClient, 'readFileAt' | 'getBranchHead' | 'getCommit' | 'readTreeListing'>
}

export function pullRequestsEnv(deps: AppDeps): PullRequestsEnv {
  const files = repoSyncHost(deps, 'repository_read')
  return {
    db: deps.db,
    now: deps.now,
    log: deps.logger,
    git: deps.git,
    queue: createJobQueue(deps.db),
    gitHubUrl: deps.git.github.webUrl.replace(/\/+$/, ''),
    botLogin: deps.git.app ? botLoginOf(deps.git.app.slug) : null,
    isOn: (orgId) => deps.flags.isEnabled(PULL_REQUESTS_FLAG, { orgId }),
    isHostOn: hostOn(deps),
    requests: requestsHost(deps),
    models: wikiModels(deps, { work: 'review', source: 'pull_request_explanation', fakeModel: 'nexgile-fake-explainer' }),
    isAiOn: (orgId) => deps.flags.isEnabled('cloud.ai', { orgId }),
    files: (orgId, { id, installationId, provider }) => files(orgId, { installationId, gitRepositoryId: id, provider }),
  }
}
