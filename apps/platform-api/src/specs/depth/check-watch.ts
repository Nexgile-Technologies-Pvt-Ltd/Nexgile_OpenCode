/**
 * DPH-5: what has a page looked at by itself.
 *
 * - An answer of the chat that ended with new pages on its cards (`answerWrote`), also that of an area of a long run.
 * - Whatever an agent suggested in a document of requirements: a draft, a change from the chat, what a meeting decided, a feature after a finished
 *   spec. The suggestions of one moment are looked at together.
 * - A suggestion that somebody accepted: what a check asked about its requirement can stand beside it now.
 */
import { hasCases } from '@nexgile/spec-model/cased-requirements'
import type { JobRegistry } from '../../jobs/registry.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { fullDepthOf } from '../full-depth.ts'
import type { DepthCheckEnv } from './check-env.ts'
import { placeFindings } from './check-place.ts'
import { askInDocument, DEPTH_PLACE_JOB, DEPTH_START_JOB, later } from './check-queue.ts'
import { startForAnswer, startForDocument } from './check-start.ts'

export const DEPTH_WATCHER = 'depth-check.suggestions'

/** Agent jobs that only say again what stands there: their words are read by who asked for them. */
const SAME_AGAIN: readonly string[] = ['requirement_form', 'reword_rules', 'check_depth']

async function onSuggestion(env: DepthCheckEnv, entry: SpecsActivityEntry): Promise<void> {
  const { orgId, objectId } = entry
  if (!objectId || !fullDepthOf(orgId)) return
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const [made] = await tx.named('specs.depth_check.suggested')<{ documentId: string; kind: string; userId: string | null; source: string; status: string; job: string | null }>`
        select s.document_id as "documentId", d.kind, s.author_user_id as "userId", s.source, s.status, j.kind as job from spec_suggestions s
          join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.deleted_at is null
          left join agent_jobs j on j.org_id = s.org_id and j.id = (case when s.source_ref ->> 'agentRunId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then (s.source_ref ->> 'agentRunId')::uuid end)
        where s.org_id = ${tx.orgId} and s.id = ${objectId}`
      if (!made?.userId || !hasCases(made.kind)) return
      if (entry.verb === 'specs.suggestion.accepted') return void (await askInDocument(tx, made.documentId, env.now()))
      if (made.status !== 'pending' || (made.source !== 'agent' && made.source !== 'automation') || (made.job !== null && SAME_AGAIN.includes(made.job))) return
      await later(tx, DEPTH_START_JOB, { documentId: made.documentId, userId: made.userId }, `${made.documentId}:${made.userId}`, env.now())
    },
    { name: 'specs.depth_check.suggestion' },
  )
}

/** Follows the suggestions of agents. Returns the function that ends it. */
export const watchDepth = (envOf: () => DepthCheckEnv): (() => void) => onSpecsActivity(DEPTH_WATCHER, ['specs.suggestion.created', 'specs.suggestion.accepted'], (entry) => onSuggestion(envOf(), entry))

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

export function registerDepthCheckJobs(registry: JobRegistry, envOf: () => DepthCheckEnv): void {
  if (registry.has(DEPTH_START_JOB)) return
  const sample = '00000000-0000-4000-8000-000000000001'
  registry.register(DEPTH_START_JOB, {
    samplePayload: { messageId: sample },
    maxAttempts: 5,
    async handler({ messageId, documentId, userId }, { orgId }) {
      if (!orgId) return
      if (isId(messageId)) await startForAnswer(envOf(), orgId, messageId)
      else if (isId(documentId) && isId(userId)) await startForDocument(envOf(), orgId, { documentId, userId, began: 'job' })
    },
  })
  registry.register(DEPTH_PLACE_JOB, {
    samplePayload: { documentId: sample },
    maxAttempts: 5,
    async handler({ documentId }, { orgId }) {
      if (orgId && isId(documentId)) await placeFindings(envOf(), orgId, documentId)
    },
  })
}
