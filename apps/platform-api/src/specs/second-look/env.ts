/** RUL-6, the second look at a feature's code: what its agent job and its routes need, and what the process starts, for main.ts. */
import type { Db } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { personScopeCheck, type PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import type { FindingsEnv } from '../feature-rechecks/findings.ts'
import { weaknessEnv, type WeaknessEnv } from '../job-weaknesses.ts'
import { openPointsEnv } from '../open-points/routes.ts'
import type { OpenPointsEnv } from '../open-points/service.ts'
import { wordsCount } from '../recovery/step-models.ts'
import { ruleChecksEnv } from '../rule-checks/service.ts'
import { codeCheckEnv } from '../rule-evidence/env.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { secondLookKind } from './kind.ts'
import { SECOND_LOOK_FLAG } from './store.ts'

export interface SecondLookEnv extends FindingsEnv {
  db: Db
  jobs: () => AgentJobsEnv
  points: OpenPointsEnv
  /** IMP-10: where a weakness goes that the agent came across. */
  weaknesses: WeaknessEnv
  /** BRN-4: what a person may have the agent read. */
  personScope: PersonScopeCheck
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
  /** TIM-3: the look has a word for its model. */
  hasWords: (who: { orgId: string; userId: string }) => boolean
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const secondLookEnv = (deps: AppDeps): SecondLookEnv => ({
  db: deps.db,
  now: deps.now,
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
  suggestions: suggestionsEnv(deps),
  evidence: codeCheckEnv(deps),
  ruleChecks: ruleChecksEnv(deps),
  evidenceOn: (who) => deps.flags.isEnabled('specs.rule_evidence', who),
  points: openPointsEnv(deps),
  weaknesses: weaknessEnv(deps),
  personScope: personScopeCheck({ db: deps.db, git: deps.git }),
  flagEnabled: (who) => deps.flags.isEnabled(SECOND_LOOK_FLAG, who),
  hasWords: ({ orgId, userId }) => wordsCount((key, who) => deps.flags.isEnabled(key, who), orgId, userId),
})

/** The agent job's kind (API and worker roles). Returns the function that removes it. */
export const startSecondLooks = (deps: AppDeps): (() => void) => registerAgentJobKind(secondLookKind(() => secondLookEnv(deps)))
