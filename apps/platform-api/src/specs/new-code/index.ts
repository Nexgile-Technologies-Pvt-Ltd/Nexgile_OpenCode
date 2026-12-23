/** New code without a document (RPO-8): what the process starts, for main.ts. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEventBus } from '../../modules/git/event-bus.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { registerNewCodeNotices, type NoticesEnv } from './notices.ts'
import { registerNewCodeJobs, registerNewCodePushes, type NewCodeEnabled } from './pushes.ts'
import { NEW_CODE_FLAG } from './store.ts'

/** The list's own switch, and the one of reading repositories. */
const enabledOf = (deps: AppDeps): NewCodeEnabled => (orgId) => deps.flags.isEnabled(NEW_CODE_FLAG, { orgId }) && deps.flags.isEnabled('specs.repo_sync', { orgId })

const noticesEnv = (deps: AppDeps): NoticesEnv => ({
  db: deps.db,
  now: deps.now,
  notifier: createSpecsNotifier(deps.notifier),
  logger: deps.logger,
  enabled: (orgId) => deps.flags.isEnabled(NEW_CODE_FLAG, { orgId }),
})

/** The job that looks at a push, and the notices. */
export function registerNewCode(registry: JobRegistry, deps: AppDeps): void {
  registerNewCodeJobs(registry, { enabled: enabledOf(deps), env: () => coverageEnv(deps) })
  registerNewCodeNotices(registry, () => noticesEnv(deps))
}

/** Follows the pushes of the connected repositories (worker role). */
export function startNewCodePushes(deps: AppDeps, bus: GitEventBus): () => void {
  return registerNewCodePushes({ bus, db: deps.db, logger: deps.logger, enabled: enabledOf(deps) })
}
