/** NXT-2, several models answer and judge each other: what it needs, and what the process starts, for main.ts (docs/specs/ask-the-agent.md#ask-several). */
import type { Db } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { knowledgeRetrieverOf, type KnowledgeRetriever } from '../../knowledge/retrieve.ts'
import { hostedModelGate, type HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import type { Logger } from '../../observability/logger.ts'
import { agentChatEnvOf, configuredAgentChatEnv } from '../agent-chat/env.ts'
import type { AgentChatEnv } from '../agent-chat/service.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { severalAnswersKind } from './kind.ts'
import { SEVERAL_ANSWERS_FLAG } from './names.ts'

export interface SeveralEnv {
  db: Db
  now: () => number
  logger: Logger
  jobs: () => AgentJobsEnv
  chats: () => AgentChatEnv
  retriever: KnowledgeRetriever | null
  hostedModel: HostedModelGate | null
  flagEnabled: AppDeps['flags']['isEnabled']
  isOn: (who: { orgId: string; userId?: string }) => boolean
  /** How long one of the models may take for its answer (tests). */
  answerMs?: number
}

let own: { deps: AppDeps; jobs?: AgentJobsEnv; chats?: AgentChatEnv } | null = null
const ownOf = (deps: AppDeps) => (own?.deps === deps ? own : (own = { deps }))

export function severalEnvOf(deps: AppDeps): SeveralEnv {
  return {
    db: deps.db,
    now: deps.now,
    logger: deps.logger,
    // main.ts configures the process's environments (with the worker's); an app built without them uses its own deps
    jobs: () => configuredAgentJobsEnv() ?? (ownOf(deps).jobs ??= agentJobsEnvOf(deps)),
    chats: () => configuredAgentChatEnv() ?? (ownOf(deps).chats ??= agentChatEnvOf(deps)),
    retriever: knowledgeRetrieverOf(deps, 'agent'),
    hostedModel: hostedModelGate(deps),
    flagEnabled: (flag, who) => deps.flags.isEnabled(flag, who),
    isOn: (who) => deps.flags.isEnabled(SEVERAL_ANSWERS_FLAG, who),
  }
}

/** The agent job's kind (API and worker roles). Returns the function that removes it. */
export const startSeveralAnswers = (deps: AppDeps): (() => void) => registerAgentJobKind(severalAnswersKind(() => severalEnvOf(deps)))
