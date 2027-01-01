/** OLD-6, change a word everywhere: what the work, the agent jobs and the routes need, and what the process starts, for main.ts. */
import type { FlagKey } from '@nexgile/platform-client'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { hostedModelGate, type HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import type { Logger } from '../../observability/logger.ts'
import { testsJobEnv } from '../../testing/routes.ts'
import type { TestsEnv } from '../../testing/service.ts'
import type { SpecsEventContext } from '../activity.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { personScopeCheck, type PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { codeCheckEnv } from '../rule-evidence/env.ts'
import type { RuleCodeEnv } from '../rule-verdicts/code.ts'
import type { SpecsContext } from '../store.ts'
import { suggestionsEnv, type SuggestionsEnv } from '../suggestions.ts'
import { WORD_CHANGES_FLAG } from './events.ts'
import { wordChangeKind } from './kind.ts'
import { registerPut } from './put.ts'
import { registerWork, watchWordChanges } from './work.ts'

export interface WordChangesEnv extends RuleCodeEnv {
  db: AppDeps['db']
  logger: Logger
  now: () => number
  events: SpecsEventContext
  /** For what is changed outside of a request: a title, a term. */
  specs: SpecsContext
  jobs: () => AgentJobsEnv
  suggestions: SuggestionsEnv
  tests: TestsEnv
  testsOn: (who: { orgId: string; userId: string }) => boolean
  /** BRN-4: what a person may have the agent read. */
  personScope: PersonScopeCheck
  hostedModel: HostedModelGate | null
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
  switchOn: (key: FlagKey, who: { orgId: string; userId: string }) => boolean
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const wordChangesEnv = (deps: AppDeps): WordChangesEnv => {
  const evidence = codeCheckEnv(deps)
  const events: SpecsEventContext = { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }
  return {
    db: deps.db,
    logger: deps.logger,
    now: deps.now,
    events,
    specs: { ...events, audit: deps.auditSink, limits: deps.config.specs, now: deps.now, mapIsOn: (orgId) => deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId }) },
    // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
    jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
    suggestions: suggestionsEnv(deps),
    tests: testsJobEnv(deps),
    testsOn: (who) => deps.flags.isEnabled('specs.tests', who),
    evidence,
    coverage: coverageEnv(deps),
    hidden: evidence.hidden!,
    personScope: personScopeCheck({ db: deps.db, git: deps.git }),
    hostedModel: hostedModelGate(deps),
    flagEnabled: (who) => deps.flags.isEnabled(WORD_CHANGES_FLAG, who),
    switchOn: (key, who) => deps.flags.isEnabled(key, who),
  }
}

/** The agents' work on a change, and the writing into the documents (worker role). */
export function registerWordChangesJobs(registry: JobRegistry, deps: AppDeps): void {
  const envOf = () => wordChangesEnv(deps)
  registerWork(registry, envOf)
  registerPut(registry, envOf)
}

/** The agent jobs' kinds, and what follows the end of a job (API and worker roles). Returns the function that removes them. */
export function startWordChanges(deps: AppDeps): () => void {
  const envOf = () => wordChangesEnv(deps)
  const off = [registerAgentJobKind(wordChangeKind('read', envOf)), registerAgentJobKind(wordChangeKind('write', envOf)), registerAgentJobKind(wordChangeKind('check', envOf)), watchWordChanges(envOf)]
  return () => off.forEach((end) => end())
}
