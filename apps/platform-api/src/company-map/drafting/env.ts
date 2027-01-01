/** DRF-1 (#2446): what the agent that drafts the company map needs of the running service. */
import type { DraftTool } from '@nexgile/agent-ontology/drafting'
import { type DataEnv, dataEnv } from '../../data-connections/env.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { MapEnv } from '../service.ts'

export interface DraftEnv extends DataEnv, MapEnv {
  audit: AppDeps['auditSink']
  /** For the model: its key, its costs, and the rules about what may go to it. */
  deps: AppDeps
  /** Tools of other parts of the draft: numbers (DRF-2), documents (DRF-3). Each of them only reads, and gives a deed back. */
  tools?: readonly DraftTool[]
  /** For tests. */
  heldMs?: number
  seenMs?: number
  /** So long it waits before a model is asked once more that gave no answer. */
  againMs?: readonly number[]
}

const envs = new WeakMap<AppDeps, DraftEnv>()
export function draftEnv(deps: AppDeps): DraftEnv {
  const env = envs.get(deps) ?? { ...dataEnv(deps), audit: deps.auditSink, deps }
  envs.set(deps, env)
  return env
}
