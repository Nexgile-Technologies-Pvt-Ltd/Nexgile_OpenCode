/**
 * DFT-1: a person's answers about differences between code and documents, in their personal export: the part `differences`
 * writes `differences.json`, whom they asked and with which words, what they decided and why, and what they handed over with
 * which line, organisation by organisation. What each side of a difference says is the project's, and in the organisation's export
 * (privacy/export-spec-tables.ts).
 *
 * The columns it carries are `EXPORTED_COLUMNS.personal.drift_differences` (privacy/export-tables.ts), held equal to the data
 * inventory by privacy/__tests__/export.test.ts. When an account is deleted, the rows stay without the person.
 */
import { registerExportPart, type ExportPartContext } from '../../privacy/index.ts'

export const DIFFERENCES_EXPORT_PART = 'differences'

interface StepRow {
  org_id: string
  project_id: string
  number: number
  step: 'asked' | 'decided' | 'handed_over'
  state: string
  at: Date
  words: string | null
}

/** The part: what the person asked, decided and handed over, oldest first. */
export async function differencesPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('drift.differences.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'drift.differences.export_orgs' },
  )
  const rows: StepRow[] = []
  for (const { org_id } of orgs) {
    rows.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('drift.differences.export_mine')<StepRow>`
          select d.org_id, d.project_id, d.number, s.step, d.state, s.at, s.words
          from drift_differences d cross join lateral (values ('asked', d.asked_by, d.asked_at, d.asked_words), ('decided', d.decided_by, d.decided_at, d.decide_reason),
            ('handed_over', d.responsible_by, d.responsible_at, d.responsible_words)) as s (step, person, at, words)
          where d.org_id = ${tx.orgId} and s.person = ${ctx.userId} order by s.at, d.id, s.step`,
        { name: 'drift.differences.export', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'differences.json',
    rows.map((r) => ({ orgId: r.org_id, projectId: r.project_id, number: r.number, step: r.step, state: r.state, at: new Date(r.at).toISOString(), words: r.words })),
  )
  ctx.count('differences', rows.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerDifferencesExportPart(): void {
  if (registered) return
  registerExportPart('personal', DIFFERENCES_EXPORT_PART, differencesPart)
  registered = true
}
