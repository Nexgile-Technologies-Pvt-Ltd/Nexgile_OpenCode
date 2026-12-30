/**
 * The automatic review of pull requests (PRQ-1, docs/cloud/automatic-review.md): what platform-api starts of it.
 *
 * - `review.pull_request`: whether a pull request at a commit is reviewed (pull-request-job.ts), from the events of the code host (webhooks.ts).
 * - `review.run`: the review itself (run.ts). `review.show`: its check on the code host (show.ts). `review.retention`: daily (retention.ts).
 */
import type { JobRegistry } from '../jobs/registry.ts'
import type { ReviewEnv } from './env.ts'
import { PULL_REQUEST_JOB, registerPullRequestJob } from './pull-request-job.ts'
import { registerRetentionJob } from './retention.ts'
import { registerRunJob } from './run.ts'
import { registerShowJob } from './show.ts'

export { reviewEnv } from './env.ts'
export { reviewHandlers } from './handlers.ts'
export { handOnReviews } from './run.ts'
export { subscribeReviewDeliveries } from './webhooks.ts'

/** The kinds of jobs (worker role); `envOf` gives this process's env when one runs. */
export function registerReviewJobs(registry: JobRegistry, envOf: () => ReviewEnv | null): void {
  if (registry.has(PULL_REQUEST_JOB)) return
  registerPullRequestJob(registry, envOf)
  registerRunJob(registry, envOf)
  registerShowJob(registry, envOf)
  registerRetentionJob(registry, envOf)
}
