/** RUL-5, interviews with people who know the work: what their agent jobs and routes need, for main.ts too. */
import type { Db } from '@nexgile/db'
import type { CodeCoverage } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsEventContext } from '../activity.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { personScopeCheck } from '../agent-jobs/person-scope.ts'
import { configuredAgentJobsEnv, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { projectCoverage } from '../design-docs/coverage.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { ruleChecksEnv, ruleChecksOn, type RuleChecksEnv } from '../rule-checks/service.ts'
import type { SuggestionsEnv } from '../suggestions.ts'
import { EXPERT_INTERVIEWS_FLAG } from './store.ts'

export interface ExpertInterviewsEnv {
  db: Db
  now: () => number
  logger: Pick<Logger, 'warn'>
  events: SpecsEventContext
  notifier: RuleChecksEnv['notifier']
  suggestions: SuggestionsEnv
  openPoints: RuleChecksEnv['openPoints']
  jobs: () => AgentJobsEnv
  /** The code of the project that no document is about, as far as the person may have the agent read it (BRN-4). */
  coverage: (who: { orgId: string; projectId: string; userId: string }) => Promise<Pick<CodeCoverage, 'repositories'>>
  /** Kill switches of what a sentence's source and a new rule's ID need. */
  sourcesOn: (who: { orgId: string; userId: string }) => boolean
  idsOn: (who: { orgId: string; userId: string }) => boolean
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
}

/** An answer ends in a rule that is confirmed: nothing without the checks of rules (RUL-3). */
export const expertInterviewsOn = (deps: Pick<AppDeps, 'flags'>, who: { orgId: string; userId?: string }): boolean => deps.flags.isEnabled(EXPERT_INTERVIEWS_FLAG, who) && ruleChecksOn(deps, who)

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export function expertInterviewsEnv(deps: AppDeps): ExpertInterviewsEnv {
  const { db, now, logger, events, notifier, suggestions, openPoints } = ruleChecksEnv(deps)
  const scopeOf = personScopeCheck({ db: deps.db, git: deps.git })
  return {
    db,
    now,
    logger,
    events,
    notifier,
    suggestions,
    openPoints,
    // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
    jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
    async coverage(who) {
      const scope = await scopeOf(who)
      return projectCoverage(coverageEnv(deps), who.orgId, who.projectId, scope ? { skip: new Set(scope.notRead.map((r) => r.id.toLowerCase())) } : {})
    },
    sourcesOn: (who) => deps.flags.isEnabled('specs.requirement_sources', who),
    idsOn: (who) => deps.flags.isEnabled('specs.rule_evidence', who),
    flagEnabled: (who) => expertInterviewsOn(deps, who),
  }
}
