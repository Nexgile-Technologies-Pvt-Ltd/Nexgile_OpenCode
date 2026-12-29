/**
 * What a person said about code and its rules, in their own export (QAL-4, #2107): `code-words.json`, for each organisation that they
 * belong to. About a change: an entry of an impact report that they looked at or say is not affected, which rule a spec changes and why,
 * what was agreed about two specs, callers and plans of an interface, how much an upgrade puts at risk, changes of words. About old code:
 * their answers as an expert, the rules that they checked and graded, what they decided between a handbook and the code, their notes on a
 * program without a source, and why personal data may stay in a table.
 *
 * What the agent said for them is not among it (`source`, `said_by_agent`, `by_agent`), nor what is of a private area: the database hides
 * its project from them (KNW-3).
 */
import type { OrgTx } from '@nexgile/db'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'

export const CODE_WORDS_EXPORT_PART = 'code_words'

/** SQL: whether the row `t` is of a project that the person may open. */
const ofOpenProject = (tx: OrgTx) => tx.fragment`t.org_id = ${tx.orgId} and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)`
/** SQL: the same of both specs, of the interface and of the table that the row `t` is about. */
const ofOpenSpecs = (tx: OrgTx) => tx.fragment`t.org_id = ${tx.orgId}
      and (select count(*) from specs s join spec_projects p on p.org_id = s.org_id and p.id = s.project_id where s.org_id = t.org_id and s.id in (t.spec_a, t.spec_b)) = 2`
const ofOpenInterface = (tx: OrgTx) => tx.fragment`t.org_id = ${tx.orgId}
      and exists (select 1 from spec_apis a join spec_projects p on p.org_id = a.org_id and p.id = a.project_id where a.org_id = t.org_id and a.id = t.api_id)`
const ofOpenTable = (tx: OrgTx) => tx.fragment`t.org_id = ${tx.orgId}
      and exists (select 1 from config_tables c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id where c.org_id = t.org_id and c.id = t.table_id)`

const wordsOf = async (tx: OrgTx, userId: string) => ({
  impact: await tx.named('specs.code_words.impact')`
    select t.project_id as "projectId", t.spec_id as "specId", t.mark, t.reason, t.marked_at as "markedAt"
    from spec_impact_marks t where ${ofOpenProject(tx)} and t.marked_by = ${userId} order by t.marked_at, t.id`,
  ruleChanges: await tx.named('specs.code_words.rule_changes')`
    select t.project_id as "projectId", t.spec_id as "specId", t.criterion_id as "criterionId", t.action, t.reason, t.created_at as "createdAt"
    from spec_rule_changes t where ${ofOpenProject(tx)} and t.created_by = ${userId} and t.source not in ('agent', 'automation') order by t.created_at, t.id`,
  overlaps: await tx.named('specs.code_words.overlaps')`
    select t.spec_a as "specId", t.spec_b as "otherSpecId", t.agreed_how as "agreed", t.agreed_at as "agreedAt"
    from spec_overlaps t where ${ofOpenSpecs(tx)} and t.agreed_by = ${userId} order by t.agreed_at, t.id`,
  callers: await tx.named('specs.code_words.callers')`
    select t.api_id as "apiId", t.name, t.contact, t.note, t.updated_at as "updatedAt"
    from spec_api_callers t where ${ofOpenInterface(tx)} and coalesce(t.updated_by, t.created_by) = ${userId} order by t.updated_at, t.id`,
  versionPlans: await tx.named('specs.code_words.version_plans')`
    select t.project_id as "projectId", t.document_id as "documentId", t.version, t.told, t.note, t.updated_at as "updatedAt"
    from spec_api_change_plans t where ${ofOpenProject(tx)} and t.updated_by = ${userId} order by t.updated_at, t.document_id`,
  risks: await tx.named('specs.code_words.risks')`
    select t.project_id as "projectId", t.platform, t.way, t.risk, t.reason, t.changed_at as "changedAt"
    from vendor_risks t where ${ofOpenProject(tx)} and t.changed_by = ${userId} order by t.changed_at, t.project_id, t.platform, t.way`,
  upgrades: await tx.named('specs.code_words.upgrades')`
    select t.project_id as "projectId", t.upgrade_id as "upgradeId", t.object_key as "component", t.said, t.reason, t.said_at as "saidAt"
    from vendor_upgrade_findings t where ${ofOpenProject(tx)} and t.said_by = ${userId} and not t.said_by_agent
    order by t.said_at, t.upgrade_id, t.repository_id, t.object_key`,
  words: await tx.named('specs.code_words.words')`
    select t.project_id as "projectId", t.words, t.writing, t.created_at as "createdAt"
    from word_changes t where ${ofOpenProject(tx)} and t.created_by = ${userId} order by t.created_at, t.id`,
  answers: await tx.named('specs.code_words.answers')`
    select t.project_id as "projectId", t.interview_id as "interviewId", t.question, t.option_chosen as "chosen", t.answer, t.who_words as "whoKnows", t.answered_at as "answeredAt"
    from expert_questions t join expert_interviews i on i.org_id = t.org_id and i.id = t.interview_id
    where ${ofOpenProject(tx)} and i.expert_user_id = ${userId} and t.answered_at is not null order by t.answered_at, t.id`,
  ruleChecks: await tx.named('specs.code_words.rule_checks')`
    select t.project_id as "projectId", t.wording as "rule", t.state, t.right_text as "right", t.code_wrong as "isCodeWrong", t.answered_at as "answeredAt"
    from rule_check_answers t where ${ofOpenProject(tx)} and t.answered_by = ${userId} order by t.answered_at, t.id`,
  grades: await tx.named('specs.code_words.grades')`
    select t.project_id as "projectId", r.rule_text as "rule", t.answer, t.right_text as "right", t.graded_at as "gradedAt"
    from rule_sample_grades t join rule_sample_rules r on r.org_id = t.org_id and r.id = t.sample_rule_id
    where ${ofOpenProject(tx)} and t.user_id = ${userId} order by t.graded_at, t.id`,
  handbooks: await tx.named('specs.code_words.handbooks')`
    select t.project_id as "projectId", t.kind, t.outcome, t.reason, t.decided_at as "decidedAt"
    from old_spec_decisions t where ${ofOpenProject(tx)} and t.decided_by = ${userId} order by t.decided_at, t.id`,
  // a question that the agent asked is there with the answer that the person gave
  programNotes: await tx.named('specs.code_words.program_notes')`
    select t.project_id as "projectId", t.program_id as "programId", t.kind, t.text, t.by_agent as "isByAgent", t.created_at as "createdAt",
      case when t.done_by = ${userId} then t.answer end as answer, case when t.done_by = ${userId} then t.done_at end as "answeredAt"
    from lost_program_notes t where ${ofOpenProject(tx)} and ((t.created_by = ${userId} and not t.by_agent) or (t.done_by = ${userId} and t.answer is not null))
    order by t.created_at, t.id`,
  programs: await tx.named('specs.code_words.programs')`
    select t.project_id as "projectId", t.name, t.about, t.created_at as "createdAt"
    from lost_programs t where ${ofOpenProject(tx)} and t.created_by = ${userId} order by t.created_at, t.id`,
  personalDataKept: await tx.named('specs.code_words.personal_data_kept')`
    select t.table_id as "tableId", t.version, to_json(t.kept) as "columns", t.keep_reason as "reason", t.imported_at as "importedAt"
    from config_table_versions t where ${ofOpenTable(tx)} and t.imported_by = ${userId} and t.keep_reason is not null order by t.imported_at, t.table_id, t.version`,
})

export async function codeWordsPart(ctx: ExportPartContext): Promise<void> {
  const { userId } = ctx
  const orgs = await ctx.db.withUser(
    userId,
    (tx) => tx.named('specs.code_words.orgs')<{ orgId: string }>`
      select m.org_id as "orgId" from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'specs.code_words.orgs' },
  )
  const all: Array<{ orgId: string } & Awaited<ReturnType<typeof wordsOf>>> = []
  let said = 0
  for (const { orgId } of orgs) {
    if (ctx.signal.aborted) throw new Error('the job was taken over')
    const own = await ctx.db.withOrg(orgId, (tx) => wordsOf(tx, userId), { name: 'specs.code_words.export', userId, files: { userId } })
    const rows = Object.values(own).reduce((n, list) => n + list.length, 0)
    if (rows > 0) all.push({ orgId, ...own })
    said += rows
  }
  ctx.archive.addJson('code-words.json', all)
  ctx.count('code_words', said)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerCodeWordsExportPart(): void {
  if (registered) return
  registerExportPart('personal', CODE_WORDS_EXPORT_PART, codeWordsPart)
  registered = true
}
