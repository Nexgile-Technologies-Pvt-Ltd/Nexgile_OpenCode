/**
 * WHL-4: how far a long run that writes is, in the few numbers that stand on the home of its project and beside a place of the menu
 * (docs/specs/recovery-runs.md#while-it-works). One small query for all the runs that are asked about.
 */
import type { OrgTx } from '@nexgile/db'
import type { RecoveryWriting } from '@nexgile/platform-client'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { fullDepthOf } from '../full-depth.ts'

/** Of the runs that write and are not over; without `specs.full_depth` none. */
export async function writingOf(tx: OrgTx, runIds: readonly string[]): Promise<Map<string, RecoveryWriting>> {
  if (runIds.length === 0 || !fullDepthOf(tx.orgId)) return new Map()
  const rows = await tx.named('specs.recovery.writing')<{ id: string; written: number; all: number | null; helpers: number }>`
    select r.id,
      (select count(*)::int from recovery_documents d where d.org_id = r.org_id and d.run_id = r.id and d.kind = 'feature') as written,
      (select sum(jsonb_array_length(a.branch -> 'features'))::int from recovery_areas a where a.org_id = r.org_id and a.run_id = r.id and a.branch is not null and a.state <> 'left_out') as "all",
      (select count(*)::int from recovery_jobs j where j.org_id = r.org_id and j.run_id = r.id and j.state = 'running') as helpers
    from recovery_runs r
    where r.org_id = ${tx.orgId} and r.id = any(${uuidArray([...runIds])}::uuid[]) and r.kind = 'write' and r.started_at is not null and r.state in ('running', 'paused')`
  return new Map(rows.map(({ id, written, all, helpers }) => [id, { written, all: all === null ? null : Math.max(all, written), helpers }]))
}

/** Of the run that writes in this project now; null: none does. */
export async function writingIn(tx: OrgTx, projectId: string): Promise<RecoveryWriting | null> {
  if (!fullDepthOf(tx.orgId)) return null
  const [run] = await tx.named('specs.recovery.writing_run')<{ id: string }>`
    select id from recovery_runs where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'write' and state = 'running' and started_at is not null order by started_at desc limit 1`
  return run ? ((await writingOf(tx, [run.id])).get(run.id) ?? null) : null
}
