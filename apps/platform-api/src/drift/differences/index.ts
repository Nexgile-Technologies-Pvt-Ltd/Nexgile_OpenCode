/** Differences between code and documents (DFT-1): what the process starts, for main.ts. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEventBus } from '../../modules/git/event-bus.ts'
import { commentsEnv } from '../../specs/comments.ts'
import { differencesEnv } from './env.ts'
import { followDifferencePushes, registerDifferencePushJob } from './follow-code.ts'
import { registerDifferenceMarks } from './marks.ts'
import { followPullRequestEnds, registerPullRequestEnds } from './pull-request.ts'
import { registerDifferenceReminders } from './remind.ts'
import { registerDifferenceWork, startDifferenceAnswers } from './settle.ts'
import { followPeople, registerDifferenceNotices } from './tell.ts'
import { differenceWorkEnv } from './work.ts'

export { DIFFERENCES_FLAG, differencesEnv, type DifferencesEnv } from './env.ts'
export { endDifferences, recordDifferences, settlePullRequest, type FoundBy, type FoundDifference } from './record.ts'
export { recordFindingsOfCheck, type FindingsOfCheck } from './pull-request.ts'
export { registerDifferencesExportPart } from './privacy.ts'
export { differenceHandlers } from './routes.ts'

/** The jobs that follow the code and the pull requests, that tell and remind people, that mark the documents, and that end an answer. */
export function registerDifferences(registry: JobRegistry, deps: AppDeps): void {
  registerDifferencePushJob(registry, () => differencesEnv(deps))
  registerPullRequestEnds(registry, () => differencesEnv(deps))
  registerDifferenceNotices(registry, () => differencesEnv(deps))
  registerDifferenceReminders(registry, () => differencesEnv(deps))
  registerDifferenceWork(registry, () => differenceWorkEnv(deps))
  registerDifferenceMarks(registry, () => ({ differences: differencesEnv(deps), comments: commentsEnv(deps), publicUrl: deps.config.publicUrl }))
}

/** What follows from answers, and from people who leave a project (API and worker roles). Returns what removes it. */
export function startDifferenceWork(deps: AppDeps): () => void {
  const stops = [startDifferenceAnswers(deps), followPeople(() => differencesEnv(deps))]
  return () => stops.forEach((stop) => stop())
}

/** Follows the pushes and the pull requests of the connected repositories (worker role). */
export function startDifferencePushes(deps: AppDeps, bus: GitEventBus): () => void {
  const env = differencesEnv(deps)
  const stops = [followDifferencePushes({ bus, db: deps.db, enabled: env.enabled }), followPullRequestEnds(bus, env)]
  return () => stops.forEach((stop) => stop())
}
