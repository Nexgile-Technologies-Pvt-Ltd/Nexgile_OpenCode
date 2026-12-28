/** Differences between code and documents (DFT-1): what the process starts, for main.ts. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEventBus } from '../../modules/git/event-bus.ts'
import { differencesEnv } from './env.ts'
import { followDifferencePushes, registerDifferencePushJob } from './follow-code.ts'
import { registerDifferenceNotices } from './tell.ts'

export { DIFFERENCES_FLAG, differencesEnv, type DifferencesEnv } from './env.ts'
export { endDifferences, recordDifferences, settlePullRequest, type FoundBy, type FoundDifference } from './record.ts'
export { registerDifferencesExportPart } from './privacy.ts'
export { differenceHandlers } from './routes.ts'

/** The jobs that follow the code and that tell people. */
export function registerDifferences(registry: JobRegistry, deps: AppDeps): void {
  registerDifferencePushJob(registry, () => differencesEnv(deps))
  registerDifferenceNotices(registry, () => differencesEnv(deps))
}

/** Follows the pushes of the connected repositories (worker role). */
export function startDifferencePushes(deps: AppDeps, bus: GitEventBus): () => void {
  const env = differencesEnv(deps)
  return followDifferencePushes({ bus, db: deps.db, enabled: env.enabled })
}
