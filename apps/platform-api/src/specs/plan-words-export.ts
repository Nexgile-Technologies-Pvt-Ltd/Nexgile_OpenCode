/**
 * QAL-4 (#2107): what a person said while a project was planned, in their personal export: the part `plan_words` writes `plan-words.json`,
 * organisation by organisation, with the words that they typed themselves: why a goal changed, what they answered to a demand and why, what a
 * requirement is worth, on which parts of the map a feature lives, how two products become one, what they asked of another project and why they refused, why a topic is left out, what an
 * answer to a question led to, what is new in a shared requirement, and the proofs of controls that they added. What they answered to questions
 * is `question-answers.json` (question-sets/export.ts).
 *
 * What is of a private area is left out: the database hides its project from them (KNW-3). So is what they wrote on a list of demands for named
 * people when they are none of them any more (SCP-2): beside their words it says what was demanded.
 * The columns are `EXPORTED_COLUMNS.personal` (privacy/export-tables.ts), held equal to the data inventory by
 * privacy/__tests__/export.test.ts.
 */
import type { OrgTx } from '@nexgile/db'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'

export const PLAN_WORDS_EXPORT_PART = 'plan_words'

const wordsOf = async (tx: OrgTx, userId: string) => {
  const ofProject = tx.fragment`join spec_projects p on p.org_id = t.org_id and p.id = t.project_id`
  const openDemand = tx.fragment`join demands d on d.org_id = t.org_id and d.id = t.demand_id join demand_lists l on l.org_id = d.org_id and l.id = d.list_id`
  return {
    goals: await tx.named('specs.plan_words.goals')`
      select t.was, t.now, t.reason, t.reason_at as "reasonAt" from goal_changes t ${ofProject}
      where t.org_id = ${tx.orgId} and t.reason_by = ${userId} and t.reason is not null order by t.reason_at, t.id`,
    demands: await tx.named('specs.plan_words.demands')`
      select d.number, d.body as demand, t.state, t.answer, t.reason, t.updated_at as "updatedAt" from demand_answers t ${ofProject} ${openDemand}
      where t.org_id = ${tx.orgId} and t.updated_by = ${userId} order by t.updated_at, t.demand_id`,
    proofs: await tx.named('specs.plan_words.proofs')`
      select d.number, t.kind, t.title, t.url, t.created_at as "createdAt" from control_proofs t ${ofProject} ${openDemand}
      where t.org_id = ${tx.orgId} and t.created_by = ${userId} order by t.created_at, t.id`,
    scope: await tx.named('specs.plan_words.scope')`
      select t.anchor, t.importance, t.value, t.cut_from as "cutFrom", t.decided_at as "decidedAt" from requirement_scope t ${ofProject}
      where t.org_id = ${tx.orgId} and t.decided_by = ${userId} order by t.decided_at, t.id`,
    cases: await tx.named('specs.plan_words.cases')`
      select t.anchor, t.case_id as "case", t.state, t.reason, t.decided_at as "decidedAt" from requirement_case_states t ${ofProject}
      where t.org_id = ${tx.orgId} and t.decided_by = ${userId} and t.source = 'person' order by t.decided_at, t.id`,
    places: await tx.named('specs.plan_words.places')`
      select d.name as feature, t.lives, t.not_here as "notHere", t.said_at as "saidAt" from feature_map_places t ${ofProject} left join spec_documents d on d.org_id = t.org_id and d.id = t.document_id
      where t.org_id = ${tx.orgId} and t.said_by = ${userId} order by t.said_at, t.document_id`,
    merges: await tx.named('specs.plan_words.merges')`
      select t.name, t.choice, t.side, t.reason, t.decided_at as "decidedAt" from product_merge_rows t ${ofProject}
      where t.org_id = ${tx.orgId} and t.decided_by = ${userId} order by t.decided_at, t.id`,
    differences: await tx.named('specs.plan_words.differences')`
      select t.name, t.difference, t.difference_at as "differenceAt" from product_merge_rows t ${ofProject}
      where t.org_id = ${tx.orgId} and t.difference_by = ${userId} order by t.difference_at, t.id`,
    requests: await tx.named('specs.plan_words.requests')`
      select t.to_project_name as "toProject", t.title, t.need, t.needed_by::text as "neededBy", t.sent_at as "sentAt" from project_requests t ${ofProject}
      where t.org_id = ${tx.orgId} and t.created_by = ${userId} order by t.sent_at, t.id`,
    refusals: await tx.named('specs.plan_words.refusals')`
      select t.title, t.refusal_reason as "reason", t.answered_at as "answeredAt" from project_requests t
      where t.org_id = ${tx.orgId} and t.answered_by = ${userId} and t.refusal_reason is not null order by t.answered_at, t.id`,
    topics: await tx.named('specs.plan_words.topics')`
      select t.topic, t.excluded_reason as "reason", t.excluded_at as "excludedAt" from project_topics t ${ofProject}
      where t.org_id = ${tx.orgId} and t.excluded_by = ${userId} order by t.excluded_at, t.project_id, t.topic`,
    answers: await tx.named('specs.plan_words.answers')`
      select t.kind, t.note, t.created_at as "createdAt" from question_outcomes t ${ofProject}
      where t.org_id = ${tx.orgId} and t.created_by = ${userId} order by t.created_at, t.id`,
    sharedRequirements: await tx.named('specs.plan_words.shared')`
      select t.title, t.version, t.note, t.published_at as "publishedAt" from shared_requirement_versions t ${ofProject}
      where t.org_id = ${tx.orgId} and t.published_by = ${userId} order by t.published_at, t.shared_id, t.version`,
  }
}

export async function planWordsPart(ctx: ExportPartContext): Promise<void> {
  const { userId } = ctx
  const orgs = await ctx.db.withUser(
    userId,
    (tx) => tx.named('specs.plan_words.orgs')<{ orgId: string }>`
      select m.org_id as "orgId" from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'specs.plan_words.orgs' },
  )
  const all: Array<{ orgId: string } & Awaited<ReturnType<typeof wordsOf>>> = []
  let said = 0
  for (const { orgId } of orgs) {
    const own = await ctx.db.withOrg(orgId, (tx) => wordsOf(tx, userId), { name: 'specs.plan_words.export', userId, files: { userId } })
    const rows = Object.values(own).reduce((n, list) => n + list.length, 0)
    if (rows > 0) all.push({ orgId, ...own })
    said += rows
  }
  ctx.archive.addRedactedJson('plan-words.json', all)
  ctx.count('plan_words', said)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerPlanWordsExportPart(): void {
  if (registered) return
  registerExportPart('personal', PLAN_WORDS_EXPORT_PART, planWordsPart)
  registered = true
}
