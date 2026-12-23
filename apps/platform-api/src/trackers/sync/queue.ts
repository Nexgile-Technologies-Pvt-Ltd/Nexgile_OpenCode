/** JSY-2.1 (#1090): the jobs that keep work items and tickets in step. They are queued only in the transaction of the change that needs them. */
import type { OrgTx } from '@nexgile/db'
import { IN_TX } from '../queue.ts'

/** Makes the pairs of a project and applies what their tickets say: `{ trackerId }`. */
export const TRACKER_APPLY_JOB = 'trackers.apply'
/** Reads the tickets that a webhook named: `{ trackerId, failures }`. */
export const TRACKER_HEAR_JOB = 'trackers.hear'
/** Every ten minutes: looks after the webhooks that Nexgile made. */
export const TRACKER_WEBHOOKS_JOB = 'trackers.webhooks'

async function enqueueApply(tx: OrgTx, trackers: ReadonlyArray<{ id: string; xact: string }>): Promise<void> {
  // once in a transaction, however many items it links
  for (const { id, xact } of trackers) await IN_TX.enqueue({ kind: TRACKER_APPLY_JOB, orgId: tx.orgId, payload: { trackerId: id }, dedupeKey: `trackers-apply:${id}:${xact}` }, tx)
}

/** The next look at what the tickets of this project say, unless its sync is off. */
export async function applySoon(tx: OrgTx, trackerId: string): Promise<void> {
  await enqueueApply(tx, await tx.named('trackers.sync.on')<{ id: string; xact: string }>`
    select tracker_id as id, pg_current_xact_id()::text as xact from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'on'`)
}

/** The same for every Jira project of a Specs project: one of its work items got a link. */
export async function applySoonFor(tx: OrgTx, projectId: string): Promise<void> {
  await enqueueApply(tx, await tx.named('trackers.sync.on_of_project')<{ id: string; xact: string }>`
    select s.tracker_id as id, pg_current_xact_id()::text as xact from tracker_sync s join tracker_projects p on p.org_id = s.org_id and p.id = s.tracker_id
    where s.org_id = ${tx.orgId} and p.project_id = ${projectId} and s.state = 'on' and p.state not in ('disconnected', 'removing')`)
}

/** An item whose title its line in `tasks.md` set has none any more, or has one again: what its ticket says is applied again. */
export async function applyAgain(tx: OrgTx, itemId: string, projectId: string): Promise<void> {
  await tx.named('trackers.pairs.again_one')`update tracker_links set seen = null where org_id = ${tx.orgId} and item_id = ${itemId}`
  await applySoonFor(tx, projectId)
}

/** Reads the tickets that a webhook named. */
export async function enqueueHear(tx: OrgTx, trackerId: string, failures = 0, runAt?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: TRACKER_HEAR_JOB, orgId: tx.orgId, payload: { trackerId, failures }, ...(runAt ? { runAt } : {}) }, tx)
}
