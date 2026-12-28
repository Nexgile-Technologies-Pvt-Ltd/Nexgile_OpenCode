/**
 * What the drift checks need from the process (SAG-06): the database, OPS-16's switches, PLT-05's GitHub client and
 * installation tokens (the `drift_check` set, inside platform-api only), the clock, the limits and the metrics.
 */
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import type { AppDeps } from '../http/deps.ts'
import type { GitHubClient } from '../modules/git/github/client.ts'
import type { InstallationTokenService } from '../modules/git/github/tokens.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import type { Logger } from '../observability/logger.ts'
import { specsCheckOf, type SpecsCheck } from '../specs/authz.ts'
import type { ContractsEnv } from '../specs/contracts/compare.ts'
import type { RepositoryHost } from '../specs/contracts/repository.ts'
import { contractsEnv } from '../specs/contracts/routes.ts'
import type { CoverageEnv } from '../specs/design-docs/coverage.ts'
import { coverageEnv } from '../specs/design-docs/routes.ts'
import { HOLD_FLAG } from '../specs/holds/service.ts'
import { ODDITIES_FLAG } from '../specs/open-points/oddities.ts'
import { OPEN_POINTS_FLAG } from '../specs/open-points/service.ts'
import { azureHost, bitbucketHost, gitlabHost } from '../specs/repo-sync/hosts.ts'
import type { DriftAzure, DriftBitbucket, DriftGitLab } from './connected-host.ts'
import { differencesEnv, type DifferencesEnv } from './differences/env.ts'

/** Step 6: drift checks one repository may start in an hour (`DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR`). */
export const DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR = 20

export interface DriftMetrics {
  /** `drift_checks_total{conclusion,outcome}` (`outcomeOf` in `output.ts`). */
  checks: Pick<Counter, 'inc'>
  /** `drift_check_seconds`: queued to completed. */
  seconds: Pick<Histogram, 'observe'>
  /** `drift_github_requests_total{op,status}`. */
  githubRequests: Pick<Counter, 'inc'>
}

export interface DriftEnv {
  db: Db
  logger: Pick<Logger, 'info' | 'warn'>
  audit: AuditSink
  now(): number
  /** OPS-16's `specs.drift_checks` for the organisation. */
  enabled(orgId: string): boolean
  /** OPS-16's `specs.agent_drafting` for the organisation (the agent part). */
  agentDrafting(orgId: string): boolean
  /** IMP-5's `specs.urgent_fixes` for the organisation: off, every pull request is checked like any other. */
  urgentFixes(orgId: string): boolean
  /** IMP-2's `specs.hold_behavior` for the organisation; without it nothing is said of tests that hold today's behaviour. */
  holds?(orgId: string): boolean
  /** IMP-7's `specs.oddities`, with the open points they are; without it nothing is said of what is not to be touched. */
  oddities?(orgId: string): boolean
  /** SPC-01's check through PLT-04 (whether the responsible person may still suggest). */
  check: SpecsCheck
  github: {
    client: GitHubClient
    /** Null when the App is not configured: no check run is created. */
    tokens: Pick<InstallationTokenService, 'installationToken'> | null
    /** The App's bot login (the author of the optional comment), or null when it cannot be told. */
    botLogin(): Promise<string | null>
  }
  /**
   * SYNC-6: the GitLab client of a repository's PLT-06 connection (the connection's token, decrypted when it first
   * calls GitLab, never stored); null when GitLab connections cannot be used in this process.
   */
  gitlab: ((orgId: string, repo: { installationId: string; gitRepositoryId: string }) => DriftGitLab) | null
  /** RPO-3.2: the same for Azure DevOps. */
  azure?: ((orgId: string, repo: { installationId: string; gitRepositoryId: string }) => DriftAzure) | null
  /** RPO-4: and for Bitbucket. */
  bitbucket?: ((orgId: string, repo: { installationId: string; gitRepositoryId: string }) => DriftBitbucket) | null
  /** DSI-1: compares the project's API contracts with the repository's API files; without it none is compared. */
  contracts?: ContractsEnv & { host: RepositoryHost }
  /**
   * CIX-5: the default branch's files and the switch, which say what of a change is the repository's own code. Without
   * it the names of the changed files alone do.
   */
  code?: CoverageEnv
  /** DFT-2: where the differences that a check finds are written down; without it a check looks for none. */
  differences?: DifferencesEnv
  /** The web app's address, for the check run's links. */
  publicUrl: string
  /** Drift checks one repository may start in an hour. */
  perRepositoryPerHour: number
  metrics?: DriftMetrics
  /** The queue jobs go to (createJobQueue(db) by default). */
  queue?: JobQueue
}

export const queueOf = (env: Pick<DriftEnv, 'db' | 'queue'>): JobQueue => env.queue ?? createJobQueue(env.db)

/** The env of this process, from the app's deps. */
export function driftEnv(deps: AppDeps): DriftEnv {
  const m = deps.metrics
  let bot: Promise<string | null> | null = null
  return {
    db: deps.db,
    logger: deps.logger,
    audit: deps.auditSink,
    now: deps.now,
    enabled: (orgId) => deps.flags.isEnabled('specs.drift_checks', { orgId }),
    agentDrafting: (orgId) => deps.flags.isEnabled('specs.agent_drafting', { orgId }),
    urgentFixes: (orgId) => deps.flags.isEnabled('specs.urgent_fixes', { orgId }),
    holds: (orgId) => deps.flags.isEnabled(HOLD_FLAG, { orgId }),
    oddities: (orgId) => deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId }) && deps.flags.isEnabled(ODDITIES_FLAG, { orgId }),
    check: specsCheckOf(deps),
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
    },
    gitlab: gitlabHost(deps),
    azure: azureHost(deps),
    bitbucket: bitbucketHost(deps),
    contracts: contractsEnv(deps),
    code: coverageEnv(deps),
    differences: differencesEnv(deps),
    publicUrl: deps.config.publicUrl,
    perRepositoryPerHour: deps.config.drift.perRepositoryPerHour,
    metrics: { checks: m.driftChecks, seconds: m.driftCheckSeconds, githubRequests: m.driftGithubRequests },
  }
}
