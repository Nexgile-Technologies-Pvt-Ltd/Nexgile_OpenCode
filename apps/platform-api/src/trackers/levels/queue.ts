/** The jobs that make the tickets of a whole spec and keep those above its work items as the spec says. */
import type { OrgTx } from '@nexgile/db'
import { IN_TX } from '../queue.ts'

/** Makes the tickets of a spec that are missing: `{ trackerId, specId, failures }`. */
export const TRACKER_LEVELS_JOB = 'trackers.levels'
/** Tells the tickets of a spec and of its requirements what changed: `{ trackerId, specId }`. */
export const TRACKER_LEVELS_FOLLOW_JOB = 'trackers.levels_follow'
/** Every minute: starts the making whose job was lost, and tells tickets whose spec, or which themselves, changed. */
export const TRACKER_LEVELS_DUE_JOB = 'trackers.levels_due'

export async function enqueueLevels(tx: OrgTx, trackerId: string, specId: string, failures = 0, runAt?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: TRACKER_LEVELS_JOB, orgId: tx.orgId, payload: { trackerId, specId, failures }, ...(runAt ? { runAt } : {}) }, tx)
}
export async function enqueueFollow(tx: OrgTx, trackerId: string, specId: string): Promise<void> {
  await IN_TX.enqueue({ kind: TRACKER_LEVELS_FOLLOW_JOB, orgId: tx.orgId, payload: { trackerId, specId } }, tx)
}
