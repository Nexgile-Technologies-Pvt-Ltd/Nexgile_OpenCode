/** The cloud runs' environment from platform-api's dependencies (main.ts, and an app built without main.ts). */
import type { AppDeps } from '../http/deps.ts'
import { createSpecsNotifier } from '../notifications/producers.ts'
import { runPullRequests } from './pull-requests.ts'
import type { HandoffEnv } from './service.ts'

export function handoffEnvOf(deps: AppDeps): HandoffEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    config: deps.config.handoff,
    startTimeoutSeconds: deps.config.runners.startTimeoutSeconds,
    publicUrl: deps.config.publicUrl,
    audit: deps.auditSink,
    // SPC-10's context of the run's own changes: its notifier tells the assignee of Blocked; no comment rate limit
    // (that is the person's own, 30 a minute)
    work: {
      audit: deps.auditSink,
      now: deps.now,
      onLimit: (limit) => m.specsLimitReached.inc({ limit }),
      onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }),
      logger: deps.logger,
      notifier: createSpecsNotifier(deps.notifier),
    },
    now: deps.now,
    logger: deps.logger,
    metrics: { runs: m.handoffCloudRuns, startSeconds: m.handoffCloudRunStartSeconds, syncEvents: m.handoffSyncEvents, stepEvents: m.handoffStepEvents, tries: m.handoffTries, budgetRefusals: m.handoffBudgetRefusals },
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
    runnerCalls: deps.runnerCalls,
    rights: deps.rights,
    line: deps.runners.line,
    pullRequests: runPullRequests(deps),
  }
}
