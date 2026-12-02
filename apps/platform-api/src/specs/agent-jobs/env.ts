/** The agent jobs' environment from platform-api's dependencies (main.ts, and an app built without main.ts). */
import type { AppDeps } from '../../http/deps.ts'
import { specsCheckOf } from '../authz.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { dailyCostRefusedOrgs } from './limits.ts'
import type { AgentJobsEnv } from './service.ts'

export function agentJobsEnvOf(deps: AppDeps): AgentJobsEnv {
  const m = deps.metrics
  m.specsAgentDailyCostOrgs.collect(() => dailyCostRefusedOrgs(deps.now()))
  return {
    db: deps.db,
    config: deps.config.specsAgent,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    logger: deps.logger,
    metrics: { jobs: m.specsAgentJobs, duration: m.specsAgentJobDuration, cost: m.specsAgentJobCost, limitRefusals: m.specsAgentLimitRefusals, failures: m.specsAgentJobFailures },
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
    quotas: deps.usage.quotas,
    usage: deps.usage.recorder,
    runnerCalls: deps.runnerCalls,
    runners: deps.runners,
    suggestions: suggestionsEnv(deps),
    checkSpecs: specsCheckOf(deps),
  }
}
