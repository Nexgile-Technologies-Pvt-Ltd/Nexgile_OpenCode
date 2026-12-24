/** RUL-7, what changed since the rules were read: what the process starts, for main.ts. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { SpecsEventContext } from '../activity.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { weaknessEnv } from '../job-weaknesses.ts'
import { ruleChecksEnv } from '../rule-checks/service.ts'
import { codeCheckEnv } from '../rule-evidence/env.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { FEATURE_RECHECKS_FLAG } from './events.ts'
import { registerRecheckLook, type RecheckLookEnv } from './look.ts'
import { registerRecheckReading, startFeatureRechecks, type RecheckReadEnv } from './reading.ts'

const eventsOf = (deps: AppDeps): SpecsEventContext => ({ audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) })

const lookEnv = (deps: AppDeps): RecheckLookEnv => ({
  ...coverageEnv(deps),
  events: eventsOf(deps),
  evidence: codeCheckEnv(deps),
  rechecksEnabled: (orgId) => deps.flags.isEnabled(FEATURE_RECHECKS_FLAG, { orgId }),
  followsEvidence: (orgId) => deps.flags.isEnabled('specs.rule_evidence', { orgId }),
})

export const recheckReadEnv = (deps: AppDeps): RecheckReadEnv => ({
  ...coverageEnv(deps),
  events: eventsOf(deps),
  suggestions: suggestionsEnv(deps),
  evidence: codeCheckEnv(deps),
  ruleChecks: ruleChecksEnv(deps),
  weaknesses: weaknessEnv(deps),
  evidenceOn: (who) => deps.flags.isEnabled('specs.rule_evidence', who),
  flagEnabled: (key, who) => deps.flags.isEnabled(key, who),
})

/** The look at the code and the start of the reading (worker role). */
export function registerFeatureRecheckJobs(registry: JobRegistry, deps: AppDeps): void {
  registerRecheckLook(registry, () => lookEnv(deps))
  registerRecheckReading(registry, () => recheckReadEnv(deps))
}

/** The agent job's kind and what follows its end (API and worker roles). */
export const startRechecks = (deps: AppDeps): (() => void) => startFeatureRechecks(() => recheckReadEnv(deps))
