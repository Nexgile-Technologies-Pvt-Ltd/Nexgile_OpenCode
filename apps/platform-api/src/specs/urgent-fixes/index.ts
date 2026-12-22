/** Urgent fixes (IMP-5): what the process starts, for main.ts. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEventBus } from '../../modules/git/event-bus.ts'
import { specsCheckOf } from '../authz.ts'
import { registerDraftJob, startDrafts, type UrgentFixesEnv } from './draft.ts'
import { urgentFixHost } from './host.ts'
import { registerPullRequestReads, subscribeUrgentDeliveries } from './pull-request.ts'
import { registerUrgentFixReminders } from './reminders.ts'
import { urgentFixWrites } from './service.ts'

export { registerUrgentFixResolver } from './routes.ts'

export function urgentFixesEnv(deps: AppDeps): UrgentFixesEnv {
  return { ...urgentFixWrites(deps), db: deps.db, logger: deps.logger, flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx), check: specsCheckOf(deps), host: urgentFixHost(deps) }
}

/** The agent job's kind and its subscriber, and with a bus (the worker role) the hosts' deliveries. */
export function startUrgentFixes(env: UrgentFixesEnv, bus: GitEventBus | null): () => void {
  const stops = [startDrafts(() => env), ...(bus ? [subscribeUrgentDeliveries(bus, () => env)] : [])]
  return () => stops.forEach((stop) => stop())
}

export function registerUrgentFixJobs(registry: JobRegistry, envOf: () => UrgentFixesEnv): void {
  registerDraftJob(registry, envOf)
  registerPullRequestReads(registry, envOf)
  registerUrgentFixReminders(registry, envOf)
}
