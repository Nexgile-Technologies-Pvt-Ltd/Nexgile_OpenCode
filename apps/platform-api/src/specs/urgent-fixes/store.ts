/**
 * The rows of urgent fixes (IMP-5, `urgent_fixes`), what a page shows of them, and the project's settings for them
 * (`spec_projects.settings.urgentFixes`). This file reads and locks; `service.ts` changes.
 */
import type { OrgTx } from '@nexgile/db'
import {
  DEFAULT_URGENT_FIX_SETTINGS,
  testCaseKey,
  UrgentFixReport,
  UrgentFixSettings,
  workItemKey,
  type UrgentFix,
  type UrgentFixDraftState,
  type UrgentFixState,
  type UrgentFixSummary,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { HostProvider } from '../repo-sync/host-errors.ts'
import { ofClosedProject } from '../authz.ts'
import { projectActionsOf } from './access.ts'
import { readSetting } from '../../stored-setting.ts'

export const URGENT_FIXES_FLAG = 'specs.urgent_fixes'

export type PullRequestState = 'open' | 'closed' | 'merged'

export interface UrgentFixRow {
  id: string
  projectId: string
  projectKey: string
  text: string
  origin: 'person' | 'label'
  recordedBy: string | null
  recordedByName: string | null
  recordedAt: Date
  workItemId: string | null
  workItemNumber: number | null
  workItemTitle: string | null
  workItemStatus: string | null
  repositoryId: string | null
  repository: string | null
  provider: HostProvider | null
  prNumber: number | null
  prUrl: string | null
  prAuthor: string | null
  prState: PullRequestState | null
  mergedAt: Date | null
  ownerId: string | null
  ownerName: string | null
  /** `YYYY-MM-DD`. */
  dueOn: string
  draftState: UrgentFixDraftState['state'] | null
  draftReason: string | null
  draftJobId: string | null
  draftAt: Date | null
  draft: unknown
  suggestionsPending: number
  suggestionsAccepted: number
  suggestionsRejected: number
  state: UrgentFixState
  closedAt: Date | null
  closedBy: string | null
  closedByName: string | null
  testCaseId: string | null
  testCaseNumber: number | null
  testCaseTitle: string | null
  testPath: string | null
  noTestReason: string | null
  note: string | null
  version: number
  recordedUs: string
}

export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** The kind of the agent job that writes a draft (`URGENT_FIX_KIND` of draft.ts, which imports this file). */
const DRAFT_KIND = 'urgent_fix'

/**
 * The rows `where` picks (`f` is the fix; `tail` orders and limits them), newest first, each with the names a page shows
 * and the suggestions of its drafts, counted in one read of the project's suggestions. `reports: false` leaves out what
 * the agent wrote (the list does not show it).
 *
 * The suggestions of every draft count, not only those of the last one (#1827): a second draft reads the documents as they
 * are and suggests nothing where the first one's suggestions were accepted, and the page and the export for an audit would
 * then say that none was accepted. The drafts are the agent jobs that name the fix; the last one is on the row itself, so
 * that it still counts when its job row is gone after a year.
 */
export function fixesOf(tx: OrgTx, where: ReturnType<OrgTx['fragment']>, opts: { tail?: ReturnType<OrgTx['fragment']>; reports?: boolean } = {}): Promise<UrgentFixRow[]> {
  return tx.named('specs.urgent_fixes.read')<UrgentFixRow>`
    with picked as materialized (select f.* from urgent_fixes f where f.org_id = ${tx.orgId} and ${where} ${opts.tail ?? tx.fragment``}),
    drafts as (
      select f.id::text as fix, f.draft_job_id::text as job from picked f where f.draft_job_id is not null
      union
      select j.result ->> 'urgentFixId', j.id::text from agent_jobs j
      where j.org_id = ${tx.orgId} and j.kind = ${DRAFT_KIND} and j.project_id in (select project_id from picked) and j.result ->> 'urgentFixId' in (select id::text from picked)
    ),
    decided as (
      select b.fix, (count(*) filter (where s.status = 'pending'))::int as pending,
        (count(*) filter (where s.status = 'accepted'))::int as accepted, (count(*) filter (where s.status = 'rejected'))::int as rejected
      from drafts b
      join spec_suggestions s on s.org_id = ${tx.orgId} and s.project_id in (select project_id from picked) and s.source_ref ->> 'agentRunId' = b.job
      join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.deleted_at is null
      group by 1
    )
    select f.id, f.project_id as "projectId", p.key as "projectKey", f.body as text, f.origin, f.recorded_by as "recordedBy", rb.display_name as "recordedByName",
      f.recorded_at as "recordedAt", w.id as "workItemId", w.number as "workItemNumber", w.title as "workItemTitle", w.status as "workItemStatus",
      f.repository_id as "repositoryId", r.full_name as repository, r.provider, f.pr_number as "prNumber", f.pr_url as "prUrl", f.pr_author as "prAuthor",
      f.pr_state as "prState", f.merged_at as "mergedAt", f.owner_user_id as "ownerId", ow.display_name as "ownerName", f.due_on::text as "dueOn",
      f.draft_state as "draftState", f.draft_reason as "draftReason", f.draft_job_id as "draftJobId", f.draft_at as "draftAt",
      ${opts.reports === false ? tx.fragment`null::jsonb` : tx.fragment`f.draft`} as draft,
      coalesce(g.pending, 0) as "suggestionsPending", coalesce(g.accepted, 0) as "suggestionsAccepted", coalesce(g.rejected, 0) as "suggestionsRejected",
      f.state, f.closed_at as "closedAt", f.closed_by as "closedBy", cb.display_name as "closedByName",
      t.id as "testCaseId", t.number as "testCaseNumber", t.title as "testCaseTitle", f.test_path as "testPath", f.no_test_reason as "noTestReason",
      f.close_note as note, f.version, (extract(epoch from f.recorded_at) * 1000000)::bigint::text as "recordedUs"
    from picked f
    join spec_projects p on p.org_id = f.org_id and p.id = f.project_id
    left join users rb on rb.id = f.recorded_by
    left join users ow on ow.id = f.owner_user_id
    left join users cb on cb.id = f.closed_by
    left join work_items w on w.org_id = f.org_id and w.id = f.work_item_id
    left join repositories r on r.org_id = f.org_id and r.id = f.repository_id
    left join test_cases t on t.org_id = f.org_id and t.id = f.test_case_id
    left join decided g on g.fix = f.id::text
    order by f.recorded_at desc, f.id desc`
}

export async function readFix(tx: OrgTx, fixId: string): Promise<UrgentFixRow | null> {
  return (await fixesOf(tx, tx.fragment`f.id = ${fixId}::uuid`))[0] ?? null
}

/** The fix with its row locked, or 404. Its work item is held first: whoever deletes the item has it, and then takes it off the fix. */
export async function lockFix(tx: OrgTx, fixId: string): Promise<UrgentFixRow> {
  await tx.named('specs.urgent_fixes.lock_item')`
    select 1 from work_items where org_id = ${tx.orgId} and id = (select work_item_id from urgent_fixes where org_id = ${tx.orgId} and id = ${fixId}) for no key update`
  await tx.named('specs.urgent_fixes.lock_row')`select 1 from urgent_fixes where org_id = ${tx.orgId} and id = ${fixId} for no key update`
  const row = await readFix(tx, fixId)
  if (!row) throw new ApiError('not_found')
  return row
}

/** Recordings of a project run one at a time: two deliveries of one label, and the project's own limit. */
export async function lockProjectFixes(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.urgent_fixes.lock_project')`select pg_advisory_xact_lock(hashtextextended(${`urgent_fixes:${projectId}`}, 0))`
}

/** The fix's project (its resolver): a live project decides who may see it. */
export async function projectOfFix(tx: OrgTx, fixId: string): Promise<string | null> {
  const [row] = await tx.named('specs.urgent_fixes.project')<{ projectId: string }>`select project_id as "projectId" from urgent_fixes where org_id = ${tx.orgId} and id = ${fixId}`
  return row?.projectId ?? null
}

// ── settings ────────────────────────────────────────────────────────────────

/** The project's settings, with the default for each one it did not change (or that no longer fits). */
export function urgentFixSettingsOf(settings: unknown): UrgentFixSettings {
  const own = (settings as { urgentFixes?: unknown } | null)?.urgentFixes
  const given = own && typeof own === 'object' ? (own as Record<string, unknown>) : {}
  const out: Record<string, unknown> = { ...DEFAULT_URGENT_FIX_SETTINGS }
  for (const [key, schema] of Object.entries(UrgentFixSettings.shape)) {
    const parsed = schema.safeParse(given[key])
    if (parsed.success) out[key] = parsed.data
  }
  return out as UrgentFixSettings
}

export async function readSettings(tx: OrgTx, projectId: string, forUpdate = false): Promise<UrgentFixSettings | null> {
  const lock = forUpdate ? tx.fragment`for no key update` : tx.fragment``
  const [row] = await tx.named('specs.urgent_fixes.settings')<{ settings: unknown }>`
    select settings from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and archived_at is null ${lock}`
  return row ? urgentFixSettingsOf(row.settings) : null
}

/** Labels are compared as the hosts do: without letter case. */
export const hasLabel = (labels: readonly string[], label: string): boolean => labels.some((l) => l.trim().toLowerCase() === label.trim().toLowerCase())

export async function countFixes(tx: OrgTx, projectId: string, today: string): Promise<{ open: number; overdue: number }> {
  const [row] = await tx.named('specs.urgent_fixes.count')<{ open: number; overdue: number }>`
    select count(*)::int as open, (count(*) filter (where due_on < ${today}::date))::int as overdue from urgent_fixes
    where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'open'`
  return row ?? { open: 0, overdue: 0 }
}

export const isBlocked = (settings: UrgentFixSettings, open: number): boolean => settings.blockAt !== null && open >= settings.blockAt

// ── the pull request of a drift check ───────────────────────────────────────

/** The fixes a pull request is recorded as, whatever their state; `changeable`: only those of projects that can be changed (#2546). */
export async function fixesOfPullRequest(tx: OrgTx, repositoryId: string, prNumber: number, { changeable = false } = {}): Promise<Array<{ id: string; projectId: string; state: UrgentFixState; dueOn: string }>> {
  return tx.named('specs.urgent_fixes.of_pull_request')<{ id: string; projectId: string; state: UrgentFixState; dueOn: string }>`
    select f.id, f.project_id as "projectId", f.state, f.due_on::text as "dueOn" from urgent_fixes f
    where f.org_id = ${tx.orgId} and f.repository_id = ${repositoryId} and f.pr_number = ${prNumber} and (${!changeable} or not ${ofClosedProject(tx, tx.fragment`f.org_id`, tx.fragment`f.project_id`)})
    order by f.recorded_at, f.id`
}

// ── JSON ────────────────────────────────────────────────────────────────────

const iso = (d: Date | null): string | null => (d ? new Date(d).toISOString() : null)
const person = (userId: string | null, displayName: string | null) => (userId ? { userId, displayName } : null)

export function summaryJson(r: UrgentFixRow, today: string): UrgentFixSummary {
  return {
    id: r.id,
    projectId: r.projectId,
    text: r.text,
    origin: r.origin,
    recordedBy: person(r.recordedBy, r.recordedByName),
    recordedAt: iso(r.recordedAt)!,
    workItem: r.workItemId && r.workItemNumber !== null ? { id: r.workItemId, key: workItemKey(r.projectKey, r.workItemNumber), title: r.workItemTitle ?? '', status: r.workItemStatus ?? '' } : null,
    pullRequest: r.prNumber !== null && r.prUrl !== null ? { repository: r.repository, provider: r.provider, number: r.prNumber, url: r.prUrl, state: r.prState, mergedAt: iso(r.mergedAt), author: r.prAuthor } : null,
    owner: person(r.ownerId, r.ownerName),
    dueOn: r.dueOn,
    overdue: r.state === 'open' && r.dueOn < today,
    state: r.state,
    draft: r.draftState
      ? { state: r.draftState, reason: r.draftReason, at: iso(r.draftAt), pending: r.suggestionsPending, accepted: r.suggestionsAccepted, rejected: r.suggestionsRejected }
      : null,
    closedAt: iso(r.closedAt),
    version: r.version,
  }
}

/** The agent's report as stored; null when there is none, or when it no longer fits (an audit still reads the rest). */
export function reportOf(r: Pick<UrgentFixRow, 'draft'>): UrgentFixReport | null {
  const parsed = readSetting(UrgentFixReport, r.draft).result
  return parsed.success ? parsed.data : null
}

/** Whether a draft can be asked for: the pull request is merged and no draft runs or waits for its decisions. */
export const mayDraft = (r: UrgentFixRow): boolean => r.state === 'open' && r.prState === 'merged' && r.draftState !== 'waiting' && r.draftState !== 'started' && r.suggestionsPending === 0

/** Whether the pull request could not be read since it was named: nobody knows its state, and the reason stands where the draft's does. */
export const neverRead = (r: Pick<UrgentFixRow, 'prNumber' | 'prState' | 'draftState'>): boolean => r.prNumber !== null && r.prState === null && r.draftState === 'failed'

/** `hasAgent`: whether an agent may write drafts here at all. Without one a person can still have the pull request looked up again. */
export async function fixJson(tx: OrgTx, r: UrgentFixRow, userId: string, today: string, hasAgent: boolean): Promise<UrgentFix> {
  const actions = await projectActionsOf(tx, r.projectId, userId)
  const write = actions.has('workItem.write')
  const allowed: UrgentFix['allowed'] = []
  if (write && r.state === 'open') allowed.push('edit')
  if (write && r.state === 'open' && actions.has('project.manage')) allowed.push('date')
  if (write && r.state === 'open') allowed.push('close')
  if (write && ((hasAgent && mayDraft(r)) || (r.state === 'open' && neverRead(r)))) allowed.push('draft')
  if (write && r.state !== 'open') allowed.push('reopen')
  return {
    ...summaryJson(r, today),
    report: reportOf(r),
    closedBy: person(r.closedBy, r.closedByName),
    test: {
      case: r.testCaseId && r.testCaseNumber !== null ? { id: r.testCaseId, key: testCaseKey(r.testCaseNumber), title: r.testCaseTitle ?? '' } : null,
      path: r.testPath,
      noTestReason: r.noTestReason,
    },
    note: r.note,
    allowed,
  }
}
