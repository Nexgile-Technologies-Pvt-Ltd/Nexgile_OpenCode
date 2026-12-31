/**
 * The Ask the agent environment from platform-api's dependencies (main.ts, and an app built without main.ts). main.ts
 * may set the process's own (`configureAgentChat`, with the runner side of M2); the routes use it when it is set.
 */
import type { AppDeps } from '../../http/deps.ts'
import { knowledgeRetrieverOf } from '../../knowledge/retrieve.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { specsCheckOf } from '../authz.ts'
import { commentsEnv } from '../comments.ts'
import { contractsEnv } from '../contracts/routes.ts'
import { openPointsEnv } from '../open-points/routes.ts'
import { suggestionsEnv } from '../suggestions.ts'
import type { AgentChatEnv } from './service.ts'

let active: AgentChatEnv | null = null

/** Sets the process's Ask the agent environment (main.ts; tests). */
export function configureAgentChat(env: AgentChatEnv | null): void {
  active = env
}

/** The configured environment, or null. */
export function configuredAgentChatEnv(): AgentChatEnv | null {
  return active
}

export function agentChatEnvOf(deps: AppDeps): AgentChatEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    config: deps.config.specsAgent,
    audit: deps.auditSink,
    now: deps.now,
    logger: deps.logger,
    metrics: {
      turns: m.specsAgentChatTurns,
      writing: m.specsAgentChatWriting,
      turnSeconds: m.specsAgentChatTurnSeconds,
      firstToken: m.specsAgentChatFirstToken,
      cost: m.specsAgentChatCost,
      proposalsApplied: m.specsAgentChatProposalsApplied,
      toolsUnreachable: m.specsAgentChatToolsUnreachable,
      limitRefusals: m.specsAgentLimitRefusals,
    },
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
    usage: deps.usage.recorder,
    // ACC-5: Nexgile's own model and the plan's monthly cap of platform usage
    quotas: deps.usage.quotas,
    hostedModel: hostedModelGate(deps),
    suggestions: suggestionsEnv(deps),
    checkSpecs: specsCheckOf(deps),
    comments: commentsEnv(deps),
    contracts: contractsEnv(deps),
    openPoints: openPointsEnv(deps),
    retriever: knowledgeRetrieverOf(deps, 'agent'),
    knowledge: {
      objects: deps.objects,
      context: {
        audit: deps.auditSink,
        config: deps.config.knowledge,
        onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }),
        onLimit: (limit) => m.specsLimitReached.inc({ limit }),
      },
    },
  }
}
