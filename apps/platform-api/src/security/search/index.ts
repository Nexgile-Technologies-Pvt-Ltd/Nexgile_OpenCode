/**
 * The searches of whole repositories (SCN-2, docs/cloud/code-searches.md): what platform-api starts of them.
 *
 * - `code_search.run`: one search (run.ts), from what a program lists to the list of findings (security/findings).
 * - `code_search.due`: what begins by itself, at night, each month or before a version (schedule.ts).
 * - `code_search.retention`: daily (retention.ts).
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import type { SearchEnv } from './env.ts'
import { registerRetentionJob } from './retention.ts'
import { registerRunJob } from './run.ts'
import { registerDueJob } from './schedule.ts'
import { RUN_JOB } from './store.ts'

export { searchEnv, WEAKNESS_SEARCH_FLAG } from './env.ts'
export { codeSearchHandlers } from './routes.ts'
export { handOnSearches } from './run.ts'
export { subscribeSearchPushes } from './schedule.ts'

/** The kinds of jobs (worker role); `envOf` gives this process's env when one runs. */
export function registerCodeSearchJobs(registry: JobRegistry, envOf: () => SearchEnv | null): void {
  if (registry.has(RUN_JOB)) return
  registerRunJob(registry, envOf)
  registerDueJob(registry, envOf)
  registerRetentionJob(registry, envOf)
}
