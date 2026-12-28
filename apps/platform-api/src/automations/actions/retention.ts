/**
 * Run records are kept 90 days (SAG-04's retention; PLT-11 may make it a plan's setting later), then deleted by the
 * daily `automations.retention` job: the system task `retention.sweep` finds the organisations' old runs (ids and
 * organisation ids only, in batches of 500), and each organisation's are deleted in its own `Db.withOrg`, where the
 * date is checked again. A run that is still going is never deleted. CWK-6: the labels that asked for a run go the same way
 * (one that started goes with its run).
 */
import type { Db } from '@nexgile/db'
import { sweepStarts } from '../label-starts/store.ts'
import { uuidArray } from '../store.ts'

export const RUN_RETENTION_DAYS = 90
const BATCH = 500

/** Deletes the runs created more than 90 days before `nowMs`; returns how many. */
export async function sweepAutomationRuns(db: Db, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - RUN_RETENTION_DAYS * 86_400_000)
  let deleted = 0
  for (;;) {
    const due = await db.system(
      'retention.sweep',
      (tx) => tx.named('automations.runs_due')<{ org_id: string; id: string }>`
        select org_id, id from automation_runs where created_at < ${cutoff} and status not in ('queued', 'running', 'waiting') order by created_at limit ${BATCH}`,
      { name: 'automations.runs_due' },
    )
    if (due.length === 0) return deleted
    const byOrg = new Map<string, string[]>()
    for (const r of due) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r.id])
    let round = 0
    for (const [orgId, ids] of byOrg) {
      const rows = await db.withOrg(
        orgId,
        (tx) => tx.named('automations.runs_delete')`
          delete from automation_runs where org_id = ${orgId} and id = any(${uuidArray(ids)}::uuid[]) and created_at < ${cutoff}
            and status not in ('queued', 'running', 'waiting') returning id`,
        { name: 'automations.runs_delete' },
      )
      round += rows.length
    }
    deleted += round
    if (round === 0) return deleted
  }
}

/** Deletes the labels that asked for a run more than 90 days before `nowMs` and are over; returns how many. */
export async function sweepLabelStarts(db: Db, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - RUN_RETENTION_DAYS * 86_400_000)
  let deleted = 0
  for (;;) {
    const due = await db.system(
      'retention.sweep',
      (tx) => tx.named('automations.label_starts_due')<{ org_id: string; id: string }>`
        select org_id, id from work_item_label_starts where asked_at < ${cutoff} and state not in ('waiting', 'running') order by asked_at limit ${BATCH}`,
      { name: 'automations.label_starts_due' },
    )
    const byOrg = new Map<string, string[]>()
    for (const r of due) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r.id])
    let round = 0
    for (const [orgId, ids] of byOrg) round += await db.withOrg(orgId, (tx) => sweepStarts(tx, ids, cutoff), { name: 'automations.label_starts_delete' })
    deleted += round
    if (round === 0) return deleted
  }
}
