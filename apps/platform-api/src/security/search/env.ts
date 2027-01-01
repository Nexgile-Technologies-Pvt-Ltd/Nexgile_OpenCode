/** What the searches of repositories need from the process (SCN-2). */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RunnerCallDeps } from '../../modules/runners/call-runner.ts'
import type { RunnerServices } from '../../modules/runners/index.ts'
import type { Counter } from '../../observability/metrics.ts'
import type { Logger } from '../../observability/logger.ts'
import { hostOn, repoSyncHost } from '../../specs/repo-sync/hosts.ts'
import type { SourceEnv } from '../../wiki/source.ts'
import { FINDINGS_FLAG, findingsEnv, type FindingsEnv } from '../findings/index.ts'

export const WEAKNESS_SEARCH_FLAG = 'cloud.weakness_search' as const

/** What a search may take. Tests make the times shorter. */
export interface SearchLimits {
  /** One question to an agent. */
  timeoutMs: number
  /** How long it waits for a workspace that wakes and gets its repository. */
  startingMs: number
  /** Questions of one search that are at work at the same time, in its one small workspace. */
  questionsAtOnce: number
  /** Searches of one organisation that work at the same time; the others wait. */
  atOnce: number
  /** How long a copy of the service holds a search without a sign of life. */
  holdMs: number
  /** How often it looks whether the search is still wanted, and says that it holds it. */
  tickMs: number
  /** Until something that has to wait is looked at again. */
  againMs: number
  /** How often a part is asked again that got no answer of use. */
  tries: number
  /** Troubles one after the other, with nothing that worked between them, after which a search stands still until somebody lets it go on. */
  troubles: number
}

export const SEARCH_LIMITS: SearchLimits = {
  timeoutMs: 15 * 60_000,
  startingMs: 10 * 60_000,
  questionsAtOnce: 2,
  atOnce: 2,
  holdMs: 60_000,
  tickMs: 5_000,
  againMs: 20_000,
  tries: 2,
  troubles: 8,
}

export interface SearchMetrics {
  /** `code_searches_total{search,scope,status,reason}`. */
  searches: Pick<Counter, 'inc'>
  /** `code_search_claims_total{end}`: `holds`, `disproved`, `not_in_code`. */
  claims: Pick<Counter, 'inc'>
}

export interface SearchEnv {
  db: Db
  logger: Logger
  audit: AuditSink
  now(): number
  /** Both switches, for the organisation: without the list of findings there is nowhere to write to. */
  enabled(orgId: string): boolean
  /** The code graph (`cloud.code_graph`), from which code that nobody uses comes. */
  hasCodeGraph(orgId: string): boolean
  findings: FindingsEnv
  runnerCalls: RunnerCallDeps
  runners: Pick<RunnerServices, 'createSearchWorkspace' | 'retireSearchWorkspaces' | 'retireUnusedSearchWorkspaces'> & Partial<Pick<RunnerServices, 'line'>>
  /** Whether a workspace can be made at all. */
  hasRunners(orgId: string): boolean
  /** The files of a repository at its Git host, for what a search will cost and whether something changed. */
  source: SourceEnv
  /** What an organisation's agents may cost in a day when it set no limit of its own. */
  orgDailyCostUsd: number
  limits: SearchLimits
  /** Before a runner that was lost is asked again (review/ask.ts). */
  pauseMs?: number
  metrics?: SearchMetrics
}

export function searchEnv(deps: AppDeps): SearchEnv {
  return {
    db: deps.db,
    logger: deps.logger,
    audit: deps.auditSink,
    now: deps.now,
    enabled: (orgId) => deps.flags.isEnabled(WEAKNESS_SEARCH_FLAG, { orgId }) && deps.flags.isEnabled(FINDINGS_FLAG, { orgId }),
    hasCodeGraph: (orgId) => deps.flags.isEnabled('cloud.code_graph', { orgId }),
    findings: findingsEnv(deps),
    runnerCalls: deps.runnerCalls,
    runners: deps.runners,
    hasRunners: (orgId) => deps.runners.runsFor(orgId),
    source: { db: deps.db, host: repoSyncHost(deps, 'repository_read'), isHostOn: hostOn(deps) },
    orgDailyCostUsd: deps.config.specsAgent.orgDailyCostUsd,
    limits: SEARCH_LIMITS,
    metrics: { searches: deps.metrics.codeSearches, claims: deps.metrics.codeSearchClaims },
  }
}
