/** DRF-1 (#2446): what the agent that drafts the company map needs of the running service. */
import type { DraftTool } from '@nexgile/agent-ontology/drafting'
import type { OrgTx } from '@nexgile/db'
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

export const DRAFT_JOB = 'company_map.draft'
/** Somebody works on it at once, and not when the next minute begins. `because`: what has happened. For one thing that happened there is one job, and for two within a second there are two. */
export const enqueueDraft = (env: Pick<DraftEnv, 'queue'>, tx: OrgTx, runId: string, because: 'start' | `answer:${string}` | `late:${string}` | `look:${number}`): Promise<unknown> =>
  env.queue.enqueue({ kind: DRAFT_JOB, orgId: tx.orgId, payload: { runId }, dedupeKey: `${DRAFT_JOB}:${runId}:${because}` }, tx)

const envs = new WeakMap<AppDeps, DraftEnv>()
export function draftEnv(deps: AppDeps): DraftEnv {
  const env = envs.get(deps) ?? { ...dataEnv(deps), audit: deps.auditSink, deps }
  envs.set(deps, env)
  return env
}
