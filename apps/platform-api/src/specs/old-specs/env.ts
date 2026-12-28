/** RUL-9, all old specs compared with today's documents: what the work, the agent job and the routes need, and what the process starts, for main.ts. */
import type { Db } from '@nexgile/db'
import type { FlagKey } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { hostedModelGate, type HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsEventContext } from '../activity.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { personScopeCheck, type PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { openPointsEnv } from '../open-points/routes.ts'
import type { OpenPointsEnv } from '../open-points/service.ts'
import type { CodeCheckEnv } from '../rule-evidence/check.ts'
import { codeCheckEnv } from '../rule-evidence/env.ts'
import { OLD_SPECS_FLAG } from './events.ts'
import { compareOldSpecsKind } from './kind.ts'
import { findRulesKind } from './rules-kind.ts'
import { registerOldSpecsWork, watchOldSpecs } from './work.ts'

export interface OldSpecsEnv {
  db: Db
  logger: Logger
  now: () => number
  events: SpecsEventContext
  jobs: () => AgentJobsEnv
  points: OpenPointsEnv
  evidence: CodeCheckEnv
  /** BRN-4: what a person may have the agent read. */
  personScope: PersonScopeCheck
  hostedModel: HostedModelGate | null
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
  /** The switches that the agent needs besides. */
  switchOn: (key: FlagKey, who: { orgId: string; userId: string }) => boolean
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const oldSpecsEnv = (deps: AppDeps): OldSpecsEnv => ({
  db: deps.db,
  logger: deps.logger,
  now: deps.now,
  events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
  points: openPointsEnv(deps),
  evidence: codeCheckEnv(deps),
  personScope: personScopeCheck({ db: deps.db, git: deps.git }),
  hostedModel: hostedModelGate(deps),
  flagEnabled: (who) => deps.flags.isEnabled(OLD_SPECS_FLAG, who),
  switchOn: (key, who) => deps.flags.isEnabled(key, who),
})

/** The work on the plans (worker role). */
export const registerOldSpecsJobs = (registry: JobRegistry, deps: AppDeps): void => registerOldSpecsWork(registry, () => oldSpecsEnv(deps))

/** The kinds of agent jobs, and what follows the end of a run and a new version of a file (API and worker roles). Returns the function that removes them. */
export function startOldSpecs(deps: AppDeps): () => void {
  const envOf = () => oldSpecsEnv(deps)
  const offs = [registerAgentJobKind(compareOldSpecsKind(envOf)), registerAgentJobKind(findRulesKind(envOf)), watchOldSpecs(envOf)]
  return () => offs.forEach((off) => off())
}
