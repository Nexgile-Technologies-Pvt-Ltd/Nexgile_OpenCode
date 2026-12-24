/** RPO-15, the forks of a product: what the process starts, for main.ts. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { SpecsEventContext } from '../activity.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { codeCheckEnv } from '../rule-evidence/env.ts'
import { PRODUCT_FORKS_FLAG } from './events.ts'
import { registerForkLook, type ForkLookEnv } from './look.ts'
import { registerForkReading, startForkReading, type ForkReadEnv } from './reading.ts'

const eventsOf = (deps: AppDeps): SpecsEventContext => ({ audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) })

const lookEnv = (deps: AppDeps): ForkLookEnv => ({ ...coverageEnv(deps), events: eventsOf(deps), forksEnabled: (orgId) => deps.flags.isEnabled(PRODUCT_FORKS_FLAG, { orgId }) })

export const forkReadEnv = (deps: AppDeps): ForkReadEnv => ({ ...coverageEnv(deps), events: eventsOf(deps), access: codeCheckEnv(deps).access, hidden: codeCheckEnv(deps).hidden, flagEnabled: (key, who) => deps.flags.isEnabled(key, who) })

/** The look at the code of the forks and the start of the reading (worker role). */
export function registerProductForkJobs(registry: JobRegistry, deps: AppDeps): void {
  registerForkLook(registry, () => lookEnv(deps))
  registerForkReading(registry, () => forkReadEnv(deps))
}

/** The agent job's kind and what follows its end (API and worker roles). */
export const startProductForks = (deps: AppDeps): (() => void) => startForkReading(() => forkReadEnv(deps))
