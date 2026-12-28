/** OLD-3, each rule against its code: what the work, the agent jobs and the routes need, and what the process starts, for main.ts. */
import type { FlagKey } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { hostedModelGate, type HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import type { Logger } from '../../observability/logger.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { personScopeCheck, type PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import type { CoverageEnv } from '../design-docs/coverage.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import type { FindingsEnv } from '../feature-rechecks/findings.ts'
import { openPointsEnv } from '../open-points/routes.ts'
import type { OpenPointsEnv } from '../open-points/service.ts'
import { ruleChecksEnv } from '../rule-checks/service.ts'
import type { CodeCheckEnv } from '../rule-evidence/check.ts'
import { codeCheckEnv } from '../rule-evidence/env.ts'
import { suggestionsEnv } from '../suggestions.ts'
import type { RuleCodeEnv } from './code.ts'
import { verdictKind } from './kind.ts'
import { RULE_VERDICTS_FLAG, watchRuleVerdicts } from './work.ts'

export interface RuleVerdictsEnv extends FindingsEnv, RuleCodeEnv {
  db: AppDeps['db']
  logger: Logger
  jobs: () => AgentJobsEnv
  points: OpenPointsEnv
  evidence: CodeCheckEnv
  /** The lists of files. */
  coverage: CoverageEnv
  /** What `.nexgileignore` keeps from agents. */
  hidden: NonNullable<CodeCheckEnv['hidden']>
  /** BRN-4: what a person may have the agent read. */
  personScope: PersonScopeCheck
  hostedModel: HostedModelGate | null
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
  switchOn: (key: FlagKey, who: { orgId: string; userId: string }) => boolean
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const ruleVerdictsEnv = (deps: AppDeps): RuleVerdictsEnv => {
  const evidence = codeCheckEnv(deps)
  return {
    db: deps.db,
    logger: deps.logger,
    now: deps.now,
    // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
    jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
    suggestions: suggestionsEnv(deps),
    ruleChecks: ruleChecksEnv(deps),
    evidenceOn: (who) => deps.flags.isEnabled('specs.rule_evidence', who),
    points: openPointsEnv(deps),
    evidence,
    coverage: coverageEnv(deps),
    hidden: evidence.hidden!,
    personScope: personScopeCheck({ db: deps.db, git: deps.git }),
    hostedModel: hostedModelGate(deps),
    flagEnabled: (who) => deps.flags.isEnabled(RULE_VERDICTS_FLAG, who),
    switchOn: (key, who) => deps.flags.isEnabled(key, who),
  }
}

/** The agent jobs' kinds, and what follows the end of a job (API and worker roles). Returns the function that removes them. */
export function startRuleVerdicts(deps: AppDeps): () => void {
  const envOf = () => ruleVerdictsEnv(deps)
  const off = [registerAgentJobKind(verdictKind('check', envOf)), registerAgentJobKind(verdictKind('rewrite', envOf)), watchRuleVerdicts(envOf)]
  return () => off.forEach((end) => end())
}
