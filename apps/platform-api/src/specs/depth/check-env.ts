/** DPH-5, is a page complete: what the check needs, and what the process starts, for main.ts (docs/specs/checks.md#is-it-complete). */
import type { AppDeps } from '../../http/deps.ts'
import { knowledgeRetrieverOf, type KnowledgeRetriever } from '../../knowledge/retrieve.ts'
import { hostedModelGate, type HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import type { Logger } from '../../observability/logger.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { readLiveDocument } from '../collab/index.ts'
import { commentsEnv, type CommentsEnv } from '../comments.ts'
import { fullDepthOn } from '../full-depth.ts'
import type { SpecsContext } from '../store.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { depthCheckKind } from './check-kind.ts'
import type { PagesEnv } from './check-pages.ts'
import { watchDepth } from './check-watch.ts'

export interface DepthCheckEnv extends PagesEnv {
  now: () => number
  logger: Logger
  jobs: () => AgentJobsEnv
  comments: CommentsEnv
  /** What a change of the states of cases is written with. */
  specs: SpecsContext
  retriever: KnowledgeRetriever | null
  hostedModel: HostedModelGate | null
  isOn: (who: { orgId: string; userId?: string }) => boolean
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export function depthCheckEnv(deps: AppDeps): DepthCheckEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    now: deps.now,
    logger: deps.logger,
    // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
    jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
    suggestions: suggestionsEnv(deps),
    comments: commentsEnv(deps),
    specs: { audit: deps.auditSink, limits: deps.config.specs, now: deps.now, onLimit: (limit) => m.specsLimitReached.inc({ limit }), onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    readLive: readLiveDocument,
    keepsSources: (who) => deps.flags.isEnabled('specs.requirement_sources', who),
    keepsConclusions: (who) => deps.flags.isEnabled('specs.requirement_sources', who) && deps.flags.isEnabled('specs.rule_certainty', who),
    retriever: knowledgeRetrieverOf(deps, 'agent'),
    hostedModel: hostedModelGate(deps),
    isOn: ({ orgId, userId }) => fullDepthOn(deps.flags, orgId, userId),
  }
}

/** The agent job's kind, and what has a page looked at (API and worker roles). Returns the function that removes them. */
export function startDepthChecks(deps: AppDeps): () => void {
  const envOf = () => depthCheckEnv(deps)
  const off = [registerAgentJobKind(depthCheckKind(envOf)), watchDepth(envOf)]
  return () => off.forEach((end) => end())
}
