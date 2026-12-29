/**
 * QAL-4 (#2107): what a person said about replacing an old system, in their personal export: the part `replacement_words` writes
 * `replacement-words.json`, organisation by organisation, with the words that they typed themselves: what they decided on a feature
 * or rule of the old system and why, which differences they expect, what they gave as proof that the old system can be closed, what
 * they wrote in the log of a switch-over, why they retired a feature, brought one back or let open work go on, and the rules that
 * they confirmed.
 *
 * What is of a private area is left out: the database hides its project from them (KNW-3).
 * The columns are `EXPORTED_COLUMNS.personal` (privacy/export-tables.ts), held equal to the data inventory by
 * privacy/__tests__/export.test.ts.
 */
import type { OrgTx } from '@nexgile/db'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

export const REPLACEMENT_WORDS_EXPORT_PART = 'replacement_words'

const wordsOf = async (tx: OrgTx, userId: string) => ({
  decisions: await tx.named('specs.replacement_words.decisions')`
    select t.old_name as "name", t.old_ref as "ref", t.decision, t.reason, t.decided_at as "decidedAt"
    from parity_items t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.decided_by = ${userId} order by t.decided_at, t.id`,
  expectedDifferences: await tx.named('specs.replacement_words.rules')`
    select t.field, t.reason, t.created_at as "createdAt"
    from parity_run_rules t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.created_by = ${userId} order by t.created_at, t.id`,
  kindsOfDifferences: await tx.named('specs.replacement_words.groups')`
    select t.field, t.state, t.note, t.decided_at as "decidedAt"
    from parity_run_groups t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.decided_by = ${userId} order by t.decided_at, t.id`,
  closedSystems: await tx.named('specs.replacement_words.closings')`
    select t.switched_off_on::text as "switchedOffOn", t.open_reason as "openReason", t.closed_at as "closedAt"
    from parity_closings t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.closed_by = ${userId} order by t.closed_at, t.id`,
  proofs: await tx.named('specs.replacement_words.proofs')`
    select t.name, t.proof_kind as "kind", t.proof, t.proof_at as "proofAt"
    from parity_closing_points t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.proof_by = ${userId} order by t.proof_at, t.id`,
  checks: await tx.named('specs.replacement_words.checks')`
    select t.due_on::text as "dueOn", t.worked, t.note, t.done_at as "doneAt"
    from parity_closing_checks t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.done_by = ${userId} order by t.done_at, t.id`,
  switchOverLog: await tx.named('specs.replacement_words.log')`
    select t.kind, t.body, t.at
    from cutover_entries t join cutover_runs r on r.org_id = t.org_id and r.id = t.run_id join spec_projects p on p.org_id = r.org_id and p.id = r.project_id
    where t.org_id = ${tx.orgId} and t.by_user = ${userId} order by t.at, t.run_id, t.n`,
  retirementsAsked: await tx.named('specs.replacement_words.retirements_asked')`
    select t.reason, t.touched, t.told, t.asked_at as "askedAt"
    from feature_retirements t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.asked_by = ${userId} order by t.asked_at, t.id`,
  retirementsAnswered: await tx.named('specs.replacement_words.retirements_answered')`
    select t.decision_note as "note", t.decided_at as "decidedAt"
    from feature_retirements t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.decided_by = ${userId} order by t.decided_at, t.id`,
  broughtBack: await tx.named('specs.replacement_words.brought_back')`
    select t.back_reason as "reason", t.back_at as "backAt"
    from feature_retirements t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.back_by = ${userId} order by t.back_at, t.id`,
  openWork: await tx.named('specs.replacement_words.open_work')`
    select t.decision, t.note, t.decided_at as "decidedAt"
    from feature_retirement_work t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.decided_by = ${userId} order by t.decided_at, t.id`,
  confirmedRules: await tx.named('specs.replacement_words.confirmed')`
    select t.ref, t.confirmed_text as "text", t.confirmed_at as "confirmedAt"
    from feature_rules t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
    where t.org_id = ${tx.orgId} and t.confirmed_by = ${userId} order by t.confirmed_at, t.id`,
})

export async function replacementWordsPart(ctx: ExportPartContext): Promise<void> {
  const { userId } = ctx
  const orgs = await ctx.db.withUser(
    userId,
    (tx) => tx.named('specs.replacement_words.orgs')<{ orgId: string }>`
      select m.org_id as "orgId" from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'specs.replacement_words.orgs' },
  )
  const all: Array<{ orgId: string } & Awaited<ReturnType<typeof wordsOf>>> = []
  let said = 0
  for (const { orgId } of orgs) {
    const own = await ctx.db.withOrg(orgId, (tx) => wordsOf(tx, userId), { name: 'specs.replacement_words.export', userId, files: { userId } })
    const rows = Object.values(own).reduce((n, list) => n + list.length, 0)
    if (rows > 0) all.push({ orgId, ...own })
    said += rows
  }
  ctx.archive.addJson('replacement-words.json', all)
  ctx.count('replacement_words', said)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerReplacementWordsExportPart(): void {
  if (registered) return
  registerExportPart('personal', REPLACEMENT_WORDS_EXPORT_PART, replacementWordsPart)
  registered = true
}
