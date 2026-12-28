/**
 * MAP-4: what the finish of a spec does to designs (called by `noteSpecProgress`, feature-updates.ts, in its transaction): one
 * `specs.design_update` job (updates.ts) for the design of each live feature that the spec changes, and for the design of each part or
 * piece of the system that the spec's own design names. A spec without a design that somebody wrote queues none.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import { FEATURE_DESIGN_LIMITS } from '@nexgile/spec-model/feature-design'
import { designsOfFeatures, hasWrittenDesign, touchedDesigns, writeQueued } from './store.ts'

export const DESIGN_UPDATE_JOB = 'specs.design_update'
/** As an update of the feature's own document: it waits for another job on the design, and says why it gave up. */
export const DESIGN_UPDATE_MAX_ATTEMPTS = 6

export async function queueDesignUpdates(tx: OrgTx, queue: JobQueue, spec: { id: string; projectId: string }, finish: number, requestedBy: string | null, at: Date): Promise<number> {
  if (!(await hasWrittenDesign(tx, spec.id))) return 0
  const designIds = [...(await designsOfFeatures(tx, spec.id)), ...(await touchedDesigns(tx, spec.id, FEATURE_DESIGN_LIMITS.touched))]
  if (designIds.length === 0) return 0
  await writeQueued(tx, { projectId: spec.projectId, specId: spec.id, finish, designIds, at })
  for (const documentId of designIds) {
    await queue.enqueue(
      {
        kind: DESIGN_UPDATE_JOB,
        payload: { specId: spec.id, documentId, finish, ...(requestedBy ? { requestedBy } : {}) },
        dedupeKey: `design-update:${spec.id}:${documentId}:${finish}`,
        maxAttempts: DESIGN_UPDATE_MAX_ATTEMPTS,
      },
      tx,
    )
  }
  return designIds.length
}
