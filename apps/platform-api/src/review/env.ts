/** What the automatic review needs from the process (PRQ-1). */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import type { AppDeps } from '../http/deps.ts'
import { callCodeIndex, codeIndexEnvOf, type CodeIndexEnv } from '../code-index/env.ts'
import type { GitHubClient } from '../modules/git/github/client.ts'
import type { InstallationTokenService } from '../modules/git/github/tokens.ts'
import type { RunnerCallDeps } from '../modules/runners/call-runner.ts'
import type { RunnerServices } from '../modules/runners/index.ts'
import type { GitHostClient } from '../specs/repo-sync/git-host.ts'
import type { AzureDevOpsHostClient } from '../specs/repo-sync/azure-host-client.ts'
import type { BitbucketHostClient } from '../specs/repo-sync/bitbucket-host-client.ts'
import type { GitLabHostClient } from '../specs/repo-sync/gitlab-host-client.ts'
import { azureHost, bitbucketHost, gitlabHost, hostOn, repoSyncHost, type RepositoryPlace } from '../specs/repo-sync/hosts.ts'
import { requestsHost, type RequestsPlace } from '../pull-requests/hosts/index.ts'
import type { RequestsToRead } from '../specs/repo-sync/request-to-read.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import type { Logger } from '../observability/logger.ts'

export const REVIEW_FLAG = 'cloud.auto_review' as const
/** PRQ-9: small pull requests are approved by a rule of the organisation. */
export const APPROVE_FLAG = 'cloud.auto_approve' as const

/** What a review may take. Tests make the times shorter. */
export interface ReviewLimits {
  /** US dollars for all reviews of one pull request, where the repository has no limit of its own. */
  maxCostUsd: number
  /** One question to an agent. */
  timeoutMs: number
  /** How long it waits for a workspace that wakes and gets its repository. */
  startingMs: number
  /** Reviews of one organisation that work at the same time; the others wait. */
  atOnce: number
  /** How long a copy of the service holds a review without a sign of life. */
  holdMs: number
  /** How often it looks whether the review is still wanted, and says that it holds it. */
  tickMs: number
  /** Until a review that has to wait (for its turn, a workspace, the code host) is looked at again. */
  againMs: number
  /** A review that found no workspace for so long is over. */
  waitsMs: number
  /** How often a step that went wrong is done again. */
  tries: number
}

export const REVIEW_LIMITS: ReviewLimits = {
  maxCostUsd: 2,
  timeoutMs: 15 * 60_000,
  startingMs: 10 * 60_000,
  atOnce: 3,
  holdMs: 60_000,
  tickMs: 5_000,
  againMs: 20_000,
  waitsMs: 12 * 3_600_000,
  tries: 1,
}

export interface ReviewMetrics {
  /** `pull_request_reviews_total{status,reason}`. */
  reviews: Pick<Counter, 'inc'>
  /** `pull_request_review_seconds`: from the event to the end. */
  seconds: Pick<Histogram, 'observe'>
  /** `pull_request_review_findings_total{severity}`: shown ones; `dropped` for those that the second look did not confirm. */
  findings: Pick<Counter, 'inc'>
  /** PRQ-9: `pull_request_approvals_total{end,why}`. */
  approvals?: Pick<Counter, 'inc'>
}

type ConnectedPlace = Pick<RepositoryPlace, 'installationId' | 'gitRepositoryId'>

export interface ReviewEnv {
  db: Db
  logger: Logger
  audit: AuditSink
  now(): number
  /** The switch, for the organisation. */
  enabled(orgId: string): boolean
  /** PRQ-9: that switch and `cloud.auto_approve`, for the organisation. */
  approves(orgId: string): boolean
  github: {
    client: GitHubClient
    /** Null when the App is not configured: nothing is reviewed. */
    tokens: Pick<InstallationTokenService, 'installationToken'> | null
    botLogin(): Promise<string | null>
    /** The address of its pages. */
    webUrl: string
  }
  /** PRQ-3: the hosts that are reached with the credential of a connection. */
  connected: {
    gitlab(orgId: string, place: ConnectedPlace): GitLabHostClient
    azure(orgId: string, place: ConnectedPlace): AzureDevOpsHostClient
    bitbucket(orgId: string, place: ConnectedPlace): BitbucketHostClient
  }
  /** PRQ-2: the files of a repository on its host, for the rules of a team; `write` only for a pull request that a person asks for. */
  files: {
    read(orgId: string, repository: RepositoryPlace): GitHostClient
    write(orgId: string, repository: RepositoryPlace): GitHostClient
    isHostOn(orgId: string, provider: string): boolean
  }
  /** PRQ-9: a pull request with its checks, reviewers and files, as the page of pull requests reads it. */
  requests(orgId: string, repository: RequestsPlace): RequestsToRead
  runnerCalls: RunnerCallDeps
  runners: Pick<RunnerServices, 'createReviewWorkspace' | 'retireReviewWorkspaces' | 'retireUnusedReviewWorkspaces'> & Partial<Pick<RunnerServices, 'line'>>
  /** The code graph of the review's workspace; null: a review goes without it. */
  codeIndex: (CodeIndexEnv & { call: typeof callCodeIndex }) | null
  /** What an organisation's agents may cost in a day when it set no limit of its own. */
  orgDailyCostUsd: number
  publicUrl: string
  limits: ReviewLimits
  metrics?: ReviewMetrics
}

export function reviewEnv(deps: AppDeps): ReviewEnv {
  let bot: Promise<string | null> | null = null
  return {
    db: deps.db,
    logger: deps.logger,
    audit: deps.auditSink,
    now: deps.now,
    enabled: (orgId) => deps.flags.isEnabled(REVIEW_FLAG, { orgId }),
    approves: (orgId) => deps.flags.isEnabled(REVIEW_FLAG, { orgId }) && deps.flags.isEnabled(APPROVE_FLAG, { orgId }),
    github: {
      client: deps.git.client,
      tokens: deps.git.tokens,
      botLogin: () =>
        (bot ??= deps.git
          .botIdentity()
          .then((b) => b.login)
          .catch(() => {
            bot = null
            return null
          })),
      webUrl: deps.git.github.webUrl,
    },
    connected: { gitlab: gitlabHost(deps), azure: azureHost(deps), bitbucket: bitbucketHost(deps) },
    files: { read: repoSyncHost(deps, 'repository_read'), write: repoSyncHost(deps, 'spec_export'), isHostOn: hostOn(deps) },
    requests: requestsHost(deps),
    runnerCalls: deps.runnerCalls,
    runners: deps.runners,
    codeIndex: { ...codeIndexEnvOf(deps), call: callCodeIndex },
    orgDailyCostUsd: deps.config.specsAgent.orgDailyCostUsd,
    publicUrl: deps.config.publicUrl,
    limits: REVIEW_LIMITS,
    metrics: { reviews: deps.metrics.pullRequestReviews, seconds: deps.metrics.pullRequestReviewSeconds, findings: deps.metrics.pullRequestReviewFindings, approvals: deps.metrics.pullRequestApprovals },
  }
}
