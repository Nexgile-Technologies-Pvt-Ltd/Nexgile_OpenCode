/** RVW-6, asking the agent whether a comment is right: what its agent job and its route need, and what the process starts, for main.ts. */
import type { Db } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configuredAgentJobsEnv, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { readLiveDocument } from '../collab/index.ts'
import { commentsEnv, type CommentsEnv } from '../comments.ts'
import { commentChecksKind } from './kind.ts'

export interface CommentChecksEnv {
  db: Db
  now: () => number
  jobs: () => AgentJobsEnv
  comments: CommentsEnv
  readLive: typeof readLiveDocument
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const commentChecksEnv = (deps: AppDeps): CommentChecksEnv => ({
  db: deps.db,
  now: deps.now,
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
  comments: commentsEnv(deps),
  readLive: readLiveDocument,
})

/** The agent job's kind (API and worker roles). Returns the function that removes it. */
export const startCommentChecks = (deps: AppDeps): (() => void) => registerAgentJobKind(commentChecksKind(() => commentChecksEnv(deps)))
