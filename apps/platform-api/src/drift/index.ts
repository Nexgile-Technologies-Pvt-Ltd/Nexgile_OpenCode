/**
 * SAG-06's drift checks (on GitHub pull requests and, SYNC-6, GitLab merge requests): the jobs of the worker role and
 * the Git event subscriber. The routes are in `routes.ts`
 * (served with the specs routes), the resolver `spec_drift_check` too.
 *
 * - `drift.pull_request`: one pull request head commit (`pull-request-job.ts`).
 * - `drift.command`: SYNC-6's `/nexgile drift` comment, the commenter's permission checked (`command.ts`).
 * - `drift.github_write`: one write of a check, `sync` or `comment` (`github-writes.ts`, `comment.ts`): GitHub's check
 *   run and comment, or GitLab's commit status and note.
 * - the `drift_check` agent job kind (`drift-check-kind.ts`), on SAG-01's jobs.
 */
import type { GitEventBus } from '../modules/git/event-bus.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { keepCommentsCurrent } from './differences/comment.ts'
import type { DriftEnv } from './env.ts'
import { registerCommandJob } from './command.ts'
import { afterDriftCompleted, writeDriftComment } from './comment.ts'
import { cancelDriftJob, startDriftAgent, startDriftJob } from './drift-check-kind.ts'
import { GITHUB_WRITE_JOB, GITHUB_WRITE_MAX_ATTEMPTS, setAfterCompleted, setCommentWriter, setVerdictOutput, writeToGitHub, type WriteOp } from './github-writes.ts'
import { PULL_REQUEST_JOB, registerPullRequestJob, setCheckStarter, setJobCanceller } from './pull-request-job.ts'
import { driftVerdictOutput } from './summary.ts'
import { subscribeDriftDeliveries } from './webhooks.ts'

export { driftEnv } from './env.ts'
export { driftHandlers, registerDriftResolver } from './routes.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The drift job kinds (worker role); `envOf` gives this process's env when a job runs. */
export function registerDriftJobs(registry: JobRegistry, envOf: () => DriftEnv | null): void {
  if (registry.has(PULL_REQUEST_JOB)) return
  registerPullRequestJob(registry, envOf)
  registerCommandJob(registry, envOf)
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

/**
 * Starts drift checks in this process (API and worker roles): the `drift_check` agent job kind with its
 * `specs.agent_job.finished` subscriber, the hooks of the pull request job and the GitHub writes, the subscriber that writes
 * a comment again when somebody decides a difference (DFT-2), and with `bus`
 * (worker role, where the `github.webhook` job runs) the Git event subscriber. Returns the function that stops it.
 */
export function startDrift(envOf: () => DriftEnv, bus: GitEventBus | null): () => void {
  setCheckStarter(startDriftJob)
  setJobCanceller(cancelDriftJob)
  setVerdictOutput(driftVerdictOutput)
  setAfterCompleted(afterDriftCompleted)
  setCommentWriter(writeDriftComment)
  const offAgent = startDriftAgent(envOf)
  const offDifferences = keepCommentsCurrent(envOf)
  const offBus = bus ? subscribeDriftDeliveries(bus, envOf) : () => {}
  return () => {
    offBus()
    offDifferences()
    offAgent()
  }
}
