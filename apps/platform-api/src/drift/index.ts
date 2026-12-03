/**
 * SAG-06's drift checks: the jobs of the worker role and the Git event subscriber. The routes are in `routes.ts`
 * (served with the specs routes), the resolver `spec_drift_check` too.
 *
 * - `drift.pull_request`: one pull request head commit (`pull-request-job.ts`).
 * - `drift.github_write`: one GitHub write of a check, `sync` or `comment` (`github-writes.ts`).
 */
import type { GitEventBus } from '../modules/git/event-bus.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import type { DriftEnv } from './env.ts'
import { GITHUB_WRITE_JOB, GITHUB_WRITE_MAX_ATTEMPTS, writeToGitHub, type WriteOp } from './github-writes.ts'
import { PULL_REQUEST_JOB, registerPullRequestJob } from './pull-request-job.ts'
import { subscribeDriftDeliveries } from './webhooks.ts'

export { driftEnv } from './env.ts'
export { driftHandlers, registerDriftResolver } from './routes.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The drift job kinds (worker role); `envOf` gives this process's env when a job runs. */
export function registerDriftJobs(registry: JobRegistry, envOf: () => DriftEnv | null): void {
  if (registry.has(PULL_REQUEST_JOB)) return
  registerPullRequestJob(registry, envOf)
  registry.register(GITHUB_WRITE_JOB, {
    maxAttempts: GITHUB_WRITE_MAX_ATTEMPTS,
    samplePayload: { driftCheckId: '01a2273d-97a2-7000-9e62-0000000000e1', op: 'sync' },
    async handler(payload, ctx) {
      const env = envOf()
      const id = payload.driftCheckId
      const op = payload.op === 'comment' ? 'comment' : payload.op === 'sync' ? 'sync' : null
      if (!env || !ctx.orgId || typeof id !== 'string' || !UUID.test(id) || !op) return
      await writeToGitHub(env, ctx, ctx.orgId, id, op satisfies WriteOp)
    },
  })
}

/** The Git event subscriber (worker role, where the `github.webhook` job runs). Returns the function that stops it. */
export function startDrift(envOf: () => DriftEnv, bus: GitEventBus | null): () => void {
  return bus ? subscribeDriftDeliveries(bus, envOf) : () => {}
}
