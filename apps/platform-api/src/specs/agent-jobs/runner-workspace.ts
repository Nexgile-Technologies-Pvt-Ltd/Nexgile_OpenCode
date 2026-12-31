/**
 * `runnerWorkspaceId` (SAG-01 step 12; SAG-03, SAG-07, SAG-09 and HND-02 use it): the id of the engine workspace a
 * platform workspace's runner serves, which the runner's channels take as their first argument (`specs:runAgentJob`,
 * `specs:cancelAgentJob`, …). It is the runner's own id, not the platform's, so it is read once through `workspaces:get`
 * (in every platform service's list) and kept for 10 minutes per platform workspace.
 */
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import { ApiError } from '../../http/errors.ts'
import { planLimitOf } from '../../modules/runners/errors.ts'
import { RunnerCallError, type RunnerCallDeps, type RunnerCallTarget } from '../../modules/runners/call-runner.ts'
import { BUDGET_ENDED } from '../../modules/usage/runner-spending.ts'

export interface RunnerWorkspace {
  /** The engine workspace's id on the runner. */
  id: string
  /** The engine workspace's folder on the runner, when it says: on a cloud runner a folder of its config, not a checkout (agent jobs work in the checkouts folder, `REPOSITORY_MOUNT_ROOT`). */
  rootPath: string | null
}

export const RUNNER_WORKSPACE_TTL_MS = 10 * 60_000

const cache = new Map<string, { value: RunnerWorkspace; at: number }>()

/** Forgets what is kept (a runner that answered `Workspace not found`, tests). */
export function forgetRunnerWorkspace(workspaceId?: string): void {
  if (workspaceId) cache.delete(workspaceId.toLowerCase())
  else cache.clear()
}

/** The code a job or an answer ends with when its runner could not be reached: what the person can do differs when the plan, or a budget in money (CTL-1), refused the start. */
export function unreachableCode(err: unknown): 'budget_ended' | 'running_limit' | 'runner_time_limit' | 'plan_limit' | 'runner_unavailable' {
  if (err instanceof RunnerCallError && err.detail === BUDGET_ENDED) return BUDGET_ENDED
  const limit = planLimitOf(err)
  if (limit === null) return 'runner_unavailable'
  return limit === 'runners.running.max' ? 'running_limit' : limit === 'runner.seconds.monthly' ? 'runner_time_limit' : 'plan_limit'
}

/**
 * Whether trying the runner again in a minute cannot help: it refused, or a limit of the plan did that only the next month,
 * an Admin or a deleted workspace changes. As many workspaces running as the plan or the service allows is none: one may stop
 * meanwhile. A project's first job makes its agent workspace, so there the refusal comes by itself (`ApiError`), not from a runner.
 */
export function isUnreachableForGood(err: unknown): boolean {
  const code = unreachableCode(err)
  if (code === 'running_limit' || (err instanceof ApiError && err.code === 'capacity_full')) return false
  if (err instanceof ApiError || (err instanceof RunnerCallError && err.reason === 'refused')) return true
  return code !== 'runner_unavailable'
}

/** The first engine workspace the runner lists, or `runner_error` / `no_workspace` when it lists none. */
export async function runnerWorkspaceId(
  calls: Pick<RunnerCallDeps, 'callRunner'>,
  target: RunnerCallTarget,
  opts: { service: string; actingFor: PlatformCallActingFor; wake?: boolean; timeoutMs?: number; startingMs?: number; signal?: AbortSignal; now?: () => number },
): Promise<RunnerWorkspace> {
  const now = opts.now ?? Date.now
  const key = target.workspaceId.toLowerCase()
  const kept = cache.get(key)
  if (kept && now() - kept.at < RUNNER_WORKSPACE_TTL_MS) return kept.value
  const listed = await calls.callRunner<unknown>(target, 'workspaces:get', [], {
    service: opts.service,
    actingFor: opts.actingFor,
    ...(opts.wake !== undefined ? { wake: opts.wake } : {}),
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    ...(opts.startingMs !== undefined ? { startingMs: opts.startingMs } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  })
  const first = Array.isArray(listed) ? (listed[0] as { id?: unknown; rootPath?: unknown } | undefined) : undefined
  if (!first || typeof first.id !== 'string' || !first.id) throw new RunnerCallError('runner_error', 'The runner lists no workspace', 'no_workspace')
  const value: RunnerWorkspace = { id: first.id, rootPath: typeof first.rootPath === 'string' && first.rootPath.startsWith('/') ? first.rootPath : null }
  cache.set(key, { value, at: now() })
  return value
}
