/** What a press on many pages needs (BIG-3): the environment of the chat, and what a request would bring along. */
import type { AppDeps } from '../../http/deps.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { agentChatEnvOf, configuredAgentChatEnv } from '../agent-chat/env.ts'
import type { AgentChatEnv } from '../agent-chat/service.ts'
import { fullDepthOn } from '../full-depth.ts'
import type { SpecsContext } from '../store.ts'
import type { WorkItemsContext } from '../work-items/service.ts'

export interface PageTakesEnv {
  chat: AgentChatEnv
  specs: SpecsContext
  workItems: WorkItemsContext
  isOn: (who: { orgId: string; userId: string }) => boolean
}

export function pageTakesEnv(deps: AppDeps): PageTakesEnv {
  const m = deps.metrics
  const events = { audit: deps.auditSink, now: deps.now, onActivityJob: (subscriber: string) => m.specsActivityJobsEnqueued.inc({ subscriber }) }
  return {
    // main.ts configures the process's environment (with the runner side); an app built without it uses its own deps
    chat: configuredAgentChatEnv() ?? agentChatEnvOf(deps),
    specs: { ...events, limits: deps.config.specs, onLimit: (limit) => m.specsLimitReached.inc({ limit }) },
    workItems: { ...events, onLimit: (limit) => m.specsLimitReached.inc({ limit }), rateLimits: deps.rateLimitStore, logger: deps.logger, notifier: createSpecsNotifier(deps.notifier) },
    isOn: ({ orgId, userId }) => fullDepthOn(deps.flags, orgId, userId),
  }
}
