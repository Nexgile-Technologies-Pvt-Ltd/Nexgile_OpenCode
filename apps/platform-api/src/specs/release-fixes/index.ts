/** Fixes on release branches (RPO-14): what the process starts, for main.ts. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEventBus } from '../../modules/git/event-bus.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { CODE_RELEASES_FLAG } from '../releases/code.ts'
import type { ReleaseFixesEnv } from './events.ts'
import { registerReleaseFixNotices } from './notices.ts'
import { registerReleaseFixJobs, registerReleaseFixPushes } from './pushes.ts'
import { RELEASE_FIXES_FLAG, type ReleaseBranchSwitches } from './watched.ts'

export const releaseBranchSwitches = (deps: Pick<AppDeps, 'flags'>): ReleaseBranchSwitches => ({
  watched: (orgId) => deps.flags.isEnabled(RELEASE_FIXES_FLAG, { orgId }),
  releases: (orgId) => deps.flags.isEnabled(CODE_RELEASES_FLAG, { orgId }),
})

const reads = (deps: AppDeps) => (orgId: string) => deps.flags.isEnabled('specs.repo_sync', { orgId })

export const releaseFixesEnv = (deps: AppDeps): ReleaseFixesEnv => ({
  ...coverageEnv(deps),
  events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
})

/** The jobs that look at the branches, and the notice. */
export function registerReleaseFixes(registry: JobRegistry, deps: AppDeps): void {
  const { watched } = releaseBranchSwitches(deps)
  const readsOf = reads(deps)
  registerReleaseFixJobs(registry, { enabled: (orgId) => watched(orgId) && readsOf(orgId), env: () => releaseFixesEnv(deps) })
  registerReleaseFixNotices(registry, () => ({ db: deps.db, now: deps.now, notifier: createSpecsNotifier(deps.notifier), logger: deps.logger, enabled: watched }))
}

/** Follows the pushes of the connected repositories (worker role). */
export function startReleaseFixPushes(deps: AppDeps, bus: GitEventBus): () => void {
  return registerReleaseFixPushes({ bus, db: deps.db, logger: deps.logger, now: deps.now, reads: reads(deps), ...releaseBranchSwitches(deps) })
}
