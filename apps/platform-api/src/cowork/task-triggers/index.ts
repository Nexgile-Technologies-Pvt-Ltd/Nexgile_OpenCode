/** AUT-2: the triggers of tasks: what listens on this server, and the jobs that look at what happened. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEventBus } from '../../modules/git/event-bus.ts'
import { newsEnvOf } from '../repository-news/env.ts'
import { registerLookJobs } from '../repository-news/look.ts'
import { registerSignals } from '../repository-news/signals.ts'
import { registerAlarmsJob } from './alarms.ts'
import { registerChatsJob } from './chats.ts'
import { taskTriggersEnvOf } from './env.ts'
import { registerNumbersJob } from './numbers.ts'
import { registerPushes, registerPushFilesJob } from './push.ts'
import { registerEditJob, startSpecsTriggers } from './specs.ts'
import { registerTicketsJob } from './tickets.ts'

/** `bus`: the events of the Git hosts, on a server that handles them; null elsewhere. What it returns ends all of it. */
export function startTaskTriggers(deps: AppDeps, bus: GitEventBus | null): () => void {
  const env = taskTriggersEnvOf(deps)
  const stops = [startSpecsTriggers(env), ...(bus ? [registerPushes(bus, () => env), registerSignals(bus, () => env)] : [])]
  return () => stops.forEach((stop) => stop())
}

export function registerTaskTriggerJobs(registry: JobRegistry, deps: () => AppDeps, newsEnv = newsEnvOf): void {
  const envOf = () => taskTriggersEnvOf(deps())
  registerEditJob(registry, envOf)
  registerPushFilesJob(registry, envOf)
  registerAlarmsJob(registry, envOf)
  registerTicketsJob(registry, envOf)
  registerChatsJob(registry, envOf)
  registerNumbersJob(registry, envOf)
  registerLookJobs(registry, () => newsEnv(deps()))
}
