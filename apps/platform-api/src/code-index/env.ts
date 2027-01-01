/**
 * What the code index functions need (SAG-07). main.ts makes it from platform-api's dependencies (`codeIndexEnvOf`);
 * tests make their own with a fake runner (`createFakeRunnerCalls`).
 *
 * Every runner call goes through PLT-15's `callRunner` as the `code-index` service (`PLATFORM_SERVICES`: only
 * `workspaces:get`, the four `codebaseIndex:*` channels, DBR-4's `codeGraph:uses` and IMP-1's `codeGraph:reach`), acting for the automation
 * `code-index` (a push or a search has no person behind it; the routes act for the person who asked), and never wakes a
 * stopped workspace.
 */
import type { Db } from '@nexgile/db'
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import type { AppDeps } from '../http/deps.ts'
import { RunnerCallError, type RunnerCallDeps, type RunnerCallTarget } from '../modules/runners/call-runner.ts'
import type { Logger } from '../observability/logger.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import { forgetRunnerWorkspace, runnerWorkspaceId } from '../specs/agent-jobs/runner-workspace.ts'

export const CODE_INDEX_SERVICE = 'code-index'
export const CODE_INDEX_AUTOMATION: PlatformCallActingFor = { automation: 'code-index' }
/** The status route and a search's status read wait at most this long for the runner. */
export const STATUS_TIMEOUT_MS = 5_000
/** A refresh waits this long for the runner's answer; the runner goes on with a longer one by itself. */
export const REFRESH_TIMEOUT_MS = 120_000
/** A search waits this long: the runner answers within 30 s (then `stale`), plus the way there and back. */
export const SEARCH_TIMEOUT_MS = 35_000

export interface CodeIndexMetrics {
  /** `code_index_refresh_jobs_total{result}`. */
  refreshJobs: Counter
  /** `code_index_search_total{result}`. */
  searches: Counter
  /** `code_index_search_seconds`. */
  searchSeconds: Histogram
}

export interface CodeIndexEnv {
  db: Db
  logger: Logger
  metrics: CodeIndexMetrics
  /** OPS-16's `specs.code_index` for the organisation. */
  enabled: (orgId: string) => boolean
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
  now: () => number
}

export function codeIndexEnvOf(deps: AppDeps): CodeIndexEnv {
  return {
    db: deps.db,
    logger: deps.logger,
    metrics: { refreshJobs: deps.metrics.codeIndexRefreshJobs, searches: deps.metrics.codeIndexSearches, searchSeconds: deps.metrics.codeIndexSearchSeconds },
    enabled: (orgId) => deps.flags.isEnabled('specs.code_index', { orgId }),
    runnerCalls: deps.runnerCalls,
    now: deps.now,
  }
}

/**
 * Calls a channel of the service on the workspace's runner with the runner's own workspace id first (SAG-01's
 * `runnerWorkspaceId`, read through `workspaces:get` and kept 10 minutes). Never wakes the workspace: a stopped one is
 * `RunnerCallError` `workspace_unavailable`. A runner that no longer knows the kept id is asked again once.
 */
export async function callCodeIndex<T>(
  env: Pick<CodeIndexEnv, 'runnerCalls'>,
  target: RunnerCallTarget,
  channel: 'codebaseIndex:status' | 'codebaseIndex:refresh' | 'codebaseIndex:search' | 'codebaseIndex:apiCalls' | 'codebaseIndex:pack' | 'codebaseIndex:packRead' | 'codeGraph:uses' | 'codeGraph:reach' | 'codeGraph:settingTables' | 'codeGraph:flagReads' | 'codeGraph:unused' | 'codeGraph:jobs',
  args: readonly unknown[],
  opts: { timeoutMs: number; actingFor?: PlatformCallActingFor },
): Promise<T> {
  const actingFor = opts.actingFor ?? CODE_INDEX_AUTOMATION
  const call = async () => {
    const ws = await runnerWorkspaceId(env.runnerCalls, target, { service: CODE_INDEX_SERVICE, actingFor, wake: false, timeoutMs: STATUS_TIMEOUT_MS })
    return env.runnerCalls.callRunner<T>(target, channel, [ws.id, ...args], { service: CODE_INDEX_SERVICE, actingFor, wake: false, timeoutMs: opts.timeoutMs })
  }
  try {
    return await call()
  } catch (err) {
    if (err instanceof RunnerCallError && err.reason === 'runner_error' && /unknown_workspace|workspace not found/i.test(`${err.detail ?? ''} ${err.message}`)) {
      forgetRunnerWorkspace(target.workspaceId)
      return call()
    }
    throw err
  }
}

/**
 * The runner's code of a `runner_error` (`unknown_repository`, `invalid_commit`, `invalid_argument`,
 * `unknown_workspace`): the error's `data.reason`, else the word the runner's message starts with. Null otherwise.
 */
export function runnerRefusalOf(err: unknown): string | null {
  if (!(err instanceof RunnerCallError) || err.reason !== 'runner_error') return null
  const reason = (err.cause as { data?: { reason?: unknown } } | undefined)?.data?.reason
  if (typeof reason === 'string' && /^[a-z_]{3,40}$/.test(reason)) return reason
  const m = /with an error: ([a-z_]{3,40}):/.exec(err.message)
  return m ? m[1]! : null
}
