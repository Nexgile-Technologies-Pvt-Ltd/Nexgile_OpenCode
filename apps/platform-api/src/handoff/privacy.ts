/**
 * CWK-2: the changes a person asked cloud runs for, in their personal export: the part `run_changes` writes `run-changes.json`, their
 * words with the run and its round, organisation by organisation. The organisation's export has every person's
 * (privacy/export-spec-tables.ts).
 *
 * The columns it carries are `EXPORTED_COLUMNS.personal.work_item_run_changes` (privacy/export-tables.ts), held equal to the data
 * inventory by privacy/__tests__/export.test.ts. When an account is deleted, the words stay with the run, without the person.
 */
import { registerExportPart, type ExportPartContext } from '../privacy/index.ts'

export const RUN_CHANGES_EXPORT_PART = 'run_changes'

interface ChangeRow {
  org_id: string
  run_id: string
  round: number
  text: string
  created_at: Date
}

/** The part: what the person asked to be changed, oldest first. */
export async function runChangesPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('handoff.changes.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'handoff.changes.export_orgs' },
  )
  const rows: ChangeRow[] = []
  for (const { org_id } of orgs) {
    rows.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('handoff.changes.export_mine')<ChangeRow>`
          select org_id, run_id, round, text, created_at from work_item_run_changes
          where org_id = ${tx.orgId} and asked_by = ${ctx.userId} order by created_at, run_id, round`,
        { name: 'handoff.changes.export', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'run-changes.json',
    rows.map((r) => ({ orgId: r.org_id, runId: r.run_id, round: r.round, text: r.text, askedAt: new Date(r.created_at).toISOString() })),
  )
  ctx.count('run_changes', rows.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerRunChangesExportPart(): void {
  if (registered) return
  registerExportPart('personal', RUN_CHANGES_EXPORT_PART, runChangesPart)
  registered = true
}
