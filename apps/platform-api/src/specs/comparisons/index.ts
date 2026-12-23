/** RPO-16, the same capability in several systems: what the process starts, for main.ts. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { COMPARE_SYSTEMS_FLAG } from './access.ts'
import { registerComparisonLook, type ComparisonLookEnv } from './look.ts'

export const comparisonLookEnv = (deps: AppDeps): ComparisonLookEnv => ({
  db: deps.db,
  now: deps.now,
  embedder: deps.embedder,
  enabled: (orgId) => deps.flags.isEnabled(COMPARE_SYSTEMS_FLAG, { orgId }),
  readsMeaning: (orgId) => deps.flags.isEnabled('specs.knowledge_meaning', { orgId }),
})

/** The look for features that are the same (worker role). */
export function registerComparisonJobs(registry: JobRegistry, deps: AppDeps): void {
  registerComparisonLook(registry, () => comparisonLookEnv(deps))
}

export { registerCompareFeaturesKind } from './compare.ts'
