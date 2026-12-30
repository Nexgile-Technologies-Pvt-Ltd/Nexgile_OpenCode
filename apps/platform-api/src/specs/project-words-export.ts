/**
 * QAL-4 (#2107): what a person wrote and decided in projects, in their personal export: the part `project_words` writes `project-words.json`,
 * organisation by organisation. Their comments on work items, drawings and open points; what they wrote with an approval, a reopened step and
 * a decision about a change request; why something is blocked, a source still holds or a release was deleted; what they decided about themes of
 * the feedback; and the note with which they asked for another role or handed a step of the setup on. What they said about demands, goals and
 * other parts of a plan is in `plan-words.json` (plan-words-export.ts).
 *
 * What the agent or an automation wrote for them is not among it (`source`, `is_by_agent`), nor what is of a private area that is closed to them:
 * the database hides its project (KNW-3). What they made together with others (documents, work items, test cases) is in the organisation's export.
 * The columns are `EXPORTED_COLUMNS.personal` (privacy/export-tables.ts), held equal to the data inventory by privacy/__tests__/export.test.ts.
 * When an account is deleted, the rows stay without the person.
 */
import type { OrgTx } from '@nexgile/db'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'

export const PROJECT_WORDS_EXPORT_PART = 'project_words'

/** SQL: whether the row `t` is of a project that the person may open. */
const ofOpenProject = (tx: OrgTx) => tx.fragment`t.org_id = ${tx.orgId} and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)`
/** SQL: whether the person, or a program of theirs, wrote the row `t` themselves. */
const byThemselves = (tx: OrgTx) => tx.fragment`t.source not in ('agent', 'automation', 'import', 'system')`

const wordsOf = async (tx: OrgTx, userId: string) => ({
  workItemComments: await tx.named('specs.project_words.work_item_comments')`
    select t.project_id as "projectId", t.item_id as "workItemId", t.body, t.created_at as "createdAt"
    from work_item_comments t where ${ofOpenProject(tx)} and t.author_user_id = ${userId} and ${byThemselves(tx)} order by t.created_at, t.id`,
  drawingComments: await tx.named('specs.project_words.drawing_comments')`
    select d.project_id as "projectId", c.drawing_id as "drawingId", c.version, c.body, c.created_at as "createdAt"
    from spec_drawing_comments c join spec_drawings d on d.org_id = c.org_id and d.id = c.drawing_id join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    where c.org_id = ${tx.orgId} and c.author_id = ${userId} order by c.created_at, c.id`,
  drawingVersions: await tx.named('specs.project_words.drawing_versions')`
    select d.project_id as "projectId", v.drawing_id as "drawingId", v.number as version, v.note, v.made_at as "madeAt"
    from spec_drawing_versions v join spec_drawings d on d.org_id = v.org_id and d.id = v.drawing_id join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    where v.org_id = ${tx.orgId} and v.made_by = ${userId} and not v.is_by_agent and v.note is not null order by v.made_at, v.drawing_id, v.number`,
  openPoints: await tx.named('specs.project_words.open_points')`
    select t.project_id as "projectId", t.point_id as "openPointId", t.event, t.body, t.reason, t.created_at as "createdAt"
    from open_point_events t where ${ofOpenProject(tx)} and t.created_by = ${userId} and ${byThemselves(tx)} and (t.body is not null or t.reason is not null)
    order by t.created_at, t.id`,
  approvals: await tx.named('specs.project_words.approvals')`
    select t.project_id as "projectId", t.spec_id as "specId", t.phase, t.step_name as step, t.revision, t.note, t.created_at as "createdAt", t.withdrawn_at as "withdrawnAt"
    from spec_phase_approvals t where ${ofOpenProject(tx)} and t.user_id = ${userId} and ${byThemselves(tx)} order by t.created_at, t.id`,
  reopened: await tx.named('specs.project_words.reopened')`
    select t.project_id as "projectId", t.spec_id as "specId", t.phase, t.reason, t.created_at as "createdAt"
    from spec_phase_reopens t where ${ofOpenProject(tx)} and t.reopened_by = ${userId} and ${byThemselves(tx)} order by t.created_at, t.id`,
  changeRequests: await tx.named('specs.project_words.change_requests')`
    select t.project_id as "projectId", t.number, t.title, t.asked_by as "askedBy", t.why, t.what, t.created_at as "createdAt"
    from change_requests t where ${ofOpenProject(tx)} and t.created_by = ${userId} and ${byThemselves(tx)} order by t.created_at, t.id`,
  changeRequestDecisions: await tx.named('specs.project_words.change_request_decisions')`
    select t.project_id as "projectId", t.request_id as "requestId", t.step_name as step, t.decision, t.reason, t.created_at as "createdAt"
    from change_request_decisions t where ${ofOpenProject(tx)} and t.user_id = ${userId} and ${byThemselves(tx)} order by t.created_at, t.id`,
  blocked: await tx.named('specs.project_words.blocked')`
    select t.project_id as "projectId", t.id as "workItemId", t.blocked_reason as reason
    from work_items t where ${ofOpenProject(tx)} and t.blocked_by = ${userId} and t.blocked_reason is not null and t.blocked_source not in ('agent', 'automation', 'system')
    order by t.project_id, t.number`,
  sources: await tx.named('specs.project_words.sources')`
    select t.project_id as "projectId", t.document_id as "documentId", t.confirm_note as note, t.confirmed_at as "confirmedAt"
    from requirement_sources t where ${ofOpenProject(tx)} and t.confirmed_by = ${userId} and t.confirm_note is not null order by t.confirmed_at, t.id`,
  sharedRequirements: await tx.named('specs.project_words.shared_requirements')`
    select t.project_id as "projectId", t.shared_id as "sharedId", t.different_reason as reason, t.different_at as "saidAt"
    from requirement_source_shared t where ${ofOpenProject(tx)} and t.different_by = ${userId} and t.different_reason is not null order by t.different_at, t.source_id`,
  withdrawnRequirements: await tx.named('specs.project_words.withdrawn_requirements')`
    select t.project_id as "projectId", t.id as "sharedId", t.withdrawn_note as note, t.withdrawn_at as "withdrawnAt"
    from shared_requirements t where ${ofOpenProject(tx)} and t.withdrawn_by = ${userId} and t.withdrawn_note is not null order by t.withdrawn_at, t.id`,
  deletedReleases: await tx.named('specs.project_words.deleted_releases')`
    select t.project_id as "projectId", t.name, t.delete_reason as reason, t.deleted_at as "deletedAt"
    from spec_releases t where ${ofOpenProject(tx)} and t.deleted_by = ${userId} and t.delete_reason is not null order by t.deleted_at, t.id`,
  feedbackDecisions: await tx.named('specs.project_words.feedback_decisions')`
    select t.project_id as "projectId", t.theme_id as "themeId", t.decision, t.reason, t.decided_at as "decidedAt"
    from feedback_theme_decisions t where ${ofOpenProject(tx)} and t.decided_by = ${userId} order by t.decided_at, t.id`,
  feedbackAnswers: await tx.named('specs.project_words.feedback_answers')`
    select t.project_id as "projectId", t.theme_id as "themeId", t.answer, t.reason, t.decided_at as "decidedAt"
    from feedback_theme_answers t where ${ofOpenProject(tx)} and t.decided_by = ${userId} order by t.decided_at, t.id`,
  feedbackResults: await tx.named('specs.project_words.feedback_results')`
    select t.project_id as "projectId", t.theme_id as "themeId", t.result, t.result_note as note, t.result_at as "saidAt"
    from feedback_theme_cases t where ${ofOpenProject(tx)} and t.result_by = ${userId} order by t.result_at, t.theme_id`,
  roleRequests: await tx.named('specs.project_words.role_requests')`
    select note, created_at as "createdAt" from role_requests where org_id = ${tx.orgId} and user_id = ${userId} and note is not null order by created_at, id`,
  joinRequests: await tx.named('specs.project_words.join_requests')`
    select note, created_at as "createdAt" from join_requests where org_id = ${tx.orgId} and user_id = ${userId} and note is not null order by created_at, id`,
  setupHandovers: await tx.named('specs.project_words.setup_handovers')`
    select step, note, created_at as "createdAt" from setup_handovers where org_id = ${tx.orgId} and handed_by = ${userId} and note is not null order by created_at, id`,
  guestInvitations: await tx.named('specs.project_words.guest_invitations')`
    select t.project_id as "projectId", t.message, t.created_at as "createdAt"
    from guest_invitations t where ${ofOpenProject(tx)} and t.invited_by = ${userId} and t.message is not null order by t.created_at, t.id`,
})

export async function projectWordsPart(ctx: ExportPartContext): Promise<void> {
  const { userId } = ctx
  const orgs = await ctx.db.withUser(
    userId,
    (tx) => tx.named('specs.project_words.orgs')<{ orgId: string }>`
      select m.org_id as "orgId" from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'specs.project_words.orgs' },
  )
  const all: Array<{ orgId: string } & Awaited<ReturnType<typeof wordsOf>>> = []
  let said = 0
  for (const { orgId } of orgs) {
    if (ctx.signal.aborted) throw new Error('the job was taken over')
    const own = await ctx.db.withOrg(orgId, (tx) => wordsOf(tx, userId), { name: 'specs.project_words.export', userId, files: { userId } })
    const rows = Object.values(own).reduce((n, list) => n + list.length, 0)
    if (rows > 0) all.push({ orgId, ...own })
    said += rows
  }
  ctx.archive.addJson('project-words.json', all)
  ctx.count('project_words', said)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerProjectWordsExportPart(): void {
  if (registered) return
  registerExportPart('personal', PROJECT_WORDS_EXPORT_PART, projectWordsPart)
  registered = true
}
