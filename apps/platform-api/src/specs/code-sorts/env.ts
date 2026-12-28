/** OLD-2, business or technical: what the work, the agent job and the routes need, and what the process starts, for main.ts. */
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
import type { CoverageEnv } from '../design-docs/coverage.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import type { CodeCheckEnv } from '../rule-evidence/check.ts'
import { codeCheckEnv } from '../rule-evidence/env.ts'
import { CODE_SORTS_FLAG } from './events.ts'
import { sortCodeKind } from './kind.ts'
import { registerCodeSortPushes } from './pushes.ts'
import { registerReading } from './read.ts'
import { registerWork, watchCodeSorts } from './work.ts'

export interface CodeSortsEnv {
  db: Db
  logger: Logger
  now: () => number
  events: SpecsEventContext
  jobs: () => AgentJobsEnv
  /** The lists of files, and what of them is code. */
  coverage: CoverageEnv
  evidence: CodeCheckEnv
  /** What `.nexgileignore` keeps from agents. */
  hidden: NonNullable<CodeCheckEnv['hidden']>
  /** BRN-4: what a person may have the agent read. */
  personScope: PersonScopeCheck
  hostedModel: HostedModelGate | null
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
  switchOn: (key: FlagKey, who: { orgId: string; userId: string }) => boolean
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const codeSortsEnv = (deps: AppDeps): CodeSortsEnv => {
  const evidence = codeCheckEnv(deps)
  return {
    db: deps.db,
    logger: deps.logger,
    now: deps.now,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
    jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
    coverage: coverageEnv(deps),
    evidence,
    hidden: evidence.hidden!,
    personScope: personScopeCheck({ db: deps.db, git: deps.git }),
    hostedModel: hostedModelGate(deps),
    flagEnabled: (who) => deps.flags.isEnabled(CODE_SORTS_FLAG, who),
    switchOn: (key, who) => deps.flags.isEnabled(key, who),
  }
}

/** The reading of the code and the work on the sortings, and what follows a push (worker role). Returns the function that ends the last. */
export function registerCodeSortsJobs(registry: JobRegistry, deps: AppDeps): () => void {
  const envOf = () => codeSortsEnv(deps)
  registerReading(registry, envOf)
  registerWork(registry, envOf)
  return registerCodeSortPushes({ bus: deps.git.bus, db: deps.db, enabled: (orgId) => deps.flags.isEnabled(CODE_SORTS_FLAG, { orgId }) })
}

/** The agent job's kind, and what follows the end of a job (API and worker roles). Returns the function that removes them. */
export function startCodeSorts(deps: AppDeps): () => void {
  const envOf = () => codeSortsEnv(deps)
  const offKind = registerAgentJobKind(sortCodeKind(envOf))
  const offWork = watchCodeSorts(envOf)
  return () => {
    offKind()
    offWork()
  }
}
