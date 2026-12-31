/** KNW-4, what a meeting decided: what its agent job and its routes need, and what the process starts, for main.ts. */
import type { Db } from '@nexgile/db'
import type { FlagKey } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { onSpecsActivity } from '../activity.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { readLiveDocument } from '../collab/index.ts'
import { commentsEnv, type CommentsEnv } from '../comments.ts'
import { questionSetsEnv, type QuestionSetsEnv } from '../question-sets/env.ts'
import type { SpecsContext } from '../store.ts'
import { suggestionsEnv, type SuggestionsEnv } from '../suggestions.ts'
import type { WorkItemsContext } from '../work-items/service.ts'
import { goOnWithCases, meetingCasesKind } from './cases.ts'
import { meetingPointsKind } from './kind.ts'
import { goOnReading } from './reading.ts'
import { MEETING_POINTS_FLAG } from './store.ts'

export interface MeetingsEnv {
  db: Db
  logger: Logger
  now: () => number
  jobs: () => AgentJobsEnv
  suggestions: SuggestionsEnv
  comments: CommentsEnv
  notifier: SpecsNotifier
  readLive: typeof readLiveDocument
  /** For the pages and work items that a press makes. */
  specs: SpecsContext
  work: WorkItemsContext
  flagEnabled: (who: { orgId: string; userId: string }) => boolean
  switchOn: (key: FlagKey, who: { orgId: string; userId: string }) => boolean
  /** SCP-6: for the questions that go to people. */
  questions: QuestionSetsEnv
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export function meetingsEnv(deps: AppDeps): MeetingsEnv {
  const m = deps.metrics
  const notifier = createSpecsNotifier(deps.notifier)
  const onActivityJob = (subscriber: string) => m.specsActivityJobsEnqueued.inc({ subscriber })
  return {
    db: deps.db,
    logger: deps.logger,
    now: deps.now,
    // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
    jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
    suggestions: suggestionsEnv(deps),
    comments: commentsEnv(deps),
    notifier,
    readLive: readLiveDocument,
    specs: { audit: deps.auditSink, limits: deps.config.specs, now: deps.now, onLimit: (limit) => m.specsLimitReached.inc({ limit }), onActivityJob },
    work: { audit: deps.auditSink, now: deps.now, onLimit: (limit) => m.specsLimitReached.inc({ limit }), onActivityJob, rateLimits: deps.rateLimitStore, logger: deps.logger, notifier },
    flagEnabled: (who) => deps.flags.isEnabled(MEETING_POINTS_FLAG, who),
    switchOn: (key, who) => deps.flags.isEnabled(key, who),
    questions: questionSetsEnv(deps),
  }
}

/** The subscriber that starts the next part of a meeting once one was read. */
export const MEETINGS_FINISHED_SUBSCRIBER = 'meetings.part-read'
/** SOU-4: the one that has an agent go through the cases of what a meeting decided, once all of it was read. */
export const MEETINGS_READ_SUBSCRIBER = 'meetings.all-read'

/** The kinds of agent job, and what follows the end of a part (API and worker roles). Returns the function that removes them. */
export function startMeetings(deps: AppDeps): () => void {
  const envOf = () => meetingsEnv(deps)
  const offs = [
    registerAgentJobKind(meetingPointsKind(envOf)),
    registerAgentJobKind(meetingCasesKind(envOf)),
    onSpecsActivity(MEETINGS_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => goOnReading(envOf(), entry)),
    onSpecsActivity(MEETINGS_READ_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => goOnWithCases(envOf(), entry)),
  ]
  return () => offs.forEach((off) => off())
}
