/** All routes and jobs of the pages of pull requests (PRQ-4, PRQ-5). They share one reader, and with it the differences that are in memory. */
import type { AppDeps } from '../http/deps.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { registerAnswerJob } from './ask/run.ts'
import { registerExplainJob } from './explain/run.ts'
import { pullRequestHandlers } from './handlers.ts'
import { registerPullRequestJobs } from './jobs.ts'
import { PullRequestReader } from './read.ts'
import { Conversations } from './review/conversations.ts'
import { peopleReviewsEnv } from './review/env.ts'
import { pullRequestReviewHandlers } from './review/handlers.ts'
import { registerSendJob, type Sender } from './review/send.ts'

const partsOf = (deps: AppDeps): Sender => {
  const env = peopleReviewsEnv(deps)
  const reader = new PullRequestReader(env)
  return { env, reader, talk: new Conversations(env, reader) }
}

export function allPullRequestHandlers(deps: AppDeps) {
  const { env, reader, talk } = partsOf(deps)
  return { ...pullRequestHandlers(deps, env, reader), ...pullRequestReviewHandlers(deps, env, reader, talk) }
}

export function registerAllPullRequestJobs(registry: JobRegistry, deps: () => AppDeps): void {
  let made: Sender | null = null
  const parts = (): Sender => (made ??= partsOf(deps()))
  registerPullRequestJobs(registry, () => parts().env)
  registerExplainJob(registry, () => parts().env, () => parts().reader)
  registerSendJob(registry, parts)
  registerAnswerJob(registry, parts)
}
