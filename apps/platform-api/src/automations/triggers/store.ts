/**
 * The queries of SAG-04's triggers (step 4), in a transaction of the organisation: which automations an event may
 * start, the facts their filters read (a document's kind, a work item's spec and labels, a feedback item's theme, a
 * repository's default branch), the activity row of an event job, and the quiet period of document edits
 * (`automation_debounce`) and, TST-6, of test case edits (`automation_case_debounce`).
 */
import type { OrgTx } from '@nexgile/db'
import type { AutomationTriggerType } from '@nexgile/platform-client'
import type { SpecsEventSource } from '../../specs/activity.ts'
import { readOnlyRow } from '../../specs/authz.ts'
import { AUTOMATION_COLUMNS, AUTOMATION_TRIGGERS_SQL, type AutomationRow } from '../store.ts'

/** The project's automations that are on, not paused, with a trigger of one of these types (AUTO-3: any of its triggers); oldest first. None of a project that rests (`restReason`). */
export async function automationsForEvent(tx: OrgTx, projectId: string, types: readonly AutomationTriggerType[]): Promise<AutomationRow[]> {
  return tx.named('automations.for_event')<AutomationRow>`
    select ${AUTOMATION_COLUMNS(tx)} from automations
    where org_id = ${tx.orgId} and project_id = ${projectId} and enabled and paused_reason is null
      and exists (select 1 from spec_projects p where p.org_id = automations.org_id and p.id = automations.project_id and p.archived_at is null and not ${readOnlyRow(tx)})
      and exists (select 1 from jsonb_array_elements(${AUTOMATION_TRIGGERS_SQL(tx)}) t where t->>'type' = any(${`{${types.join(',')}}`}::text[]))
    order by created_at, id`
}

/**
 * SWI-1: whether switching the automation on has begun this message, or this push, already (`offers/service.ts`): it arrived in the
 * moment of the press, so its event finds an automation that is on, and what it would start runs since a second ago.
 */
export async function begunBySwitch(tx: OrgTx, automationId: string, of: { objectId: string } | { deliveryId: string }): Promise<boolean> {
  const [key, value] = 'objectId' in of ? ['objectId', of.objectId] : ['deliveryId', of.deliveryId]
  const rows = await tx.named('automations.begun_by_switch')`
    select 1 from automation_runs r where r.org_id = ${tx.orgId} and r.automation_id = ${automationId} and not r.test
      and r.trigger_summary->>${key} = ${value} and r.trigger_summary->>'type' = ${'objectId' in of ? 'feedback_created' : 'code_push'} limit 1`
  return rows.length > 0
}

/**
 * AUTO-3: when the automation's run for the creation of a document (or, TST-6, a test case) began, if it began at
 * `since` or later; null when there is none. That run's event names the document or case, or (a new spec's starter
 * documents) the document's spec, when one of the automation's `document_created` triggers takes the document's kind.
 */
export async function creationRunSince(tx: OrgTx, automation: Pick<AutomationRow, 'id' | 'triggers'>, subject: DebounceSubject, since: Date): Promise<Date | null> {
  if (subject.kind === 'test_case') {
    const rows = await tx.named('automations.case_creation_run_since')<{ at: Date }>`
      select r.created_at as at from automation_runs r
      where r.org_id = ${tx.orgId} and r.automation_id = ${automation.id} and r.created_at >= ${since} and not r.test
        and r.trigger_summary->>'type' = 'test_case_created' and r.trigger_summary->>'objectId' = ${subject.id}
      order by r.created_at
      limit 1`
    return rows[0]?.at ?? null
  }
  const rows = await tx.named('automations.creation_run_since')<{ at: Date; viaSpec: boolean; kind: string }>`
    select r.created_at as at, r.trigger_summary->>'objectId' <> d.id::text as "viaSpec", d.kind
    from automation_runs r
    join spec_documents d on d.org_id = r.org_id and d.id = ${subject.id}::uuid
    where r.org_id = ${tx.orgId} and r.automation_id = ${automation.id} and r.created_at >= ${since} and not r.test
      and r.trigger_summary->>'type' = 'document_created'
      and (r.trigger_summary->>'objectId' = d.id::text or (r.trigger_summary->>'objectType' = 'spec' and r.trigger_summary->>'objectId' = d.spec_id::text))
    order by r.created_at
    limit 10`
  const kindCovered = (kind: string) => automation.triggers.some((t) => t.type === 'document_created' && (!t.kinds || (t.kinds as readonly string[]).includes(kind)))
  return rows.find((r) => !r.viaSpec || kindCovered(r.kind))?.at ?? null
}

/**
 * The organisation's automations with a code-push trigger of a repository (AUTO-3: any of its triggers) that are on and
 * not paused, whose project does not rest (`restReason`) and still has the repository connected; oldest first.
 */
export async function automationsForPush(tx: OrgTx, repositoryId: string): Promise<AutomationRow[]> {
  return tx.named('automations.for_push')<AutomationRow>`
    select ${AUTOMATION_COLUMNS(tx)} from automations a
    where a.org_id = ${tx.orgId} and a.enabled and a.paused_reason is null
      and exists (
        select 1 from jsonb_array_elements(${AUTOMATION_TRIGGERS_SQL(tx)}) t
        where t->>'type' = 'code_push' and t->>'repositoryId' = ${repositoryId}
      )
      and exists (
        select 1 from spec_project_repositories r
        where r.org_id = a.org_id and r.project_id = a.project_id and r.git_repository_id = ${repositoryId}
      )
      and exists (select 1 from spec_projects p where p.org_id = a.org_id and p.id = a.project_id and p.archived_at is null and not ${readOnlyRow(tx)})
    order by a.created_at, a.id`
}

/** The project's connection to a Git repository (`spec_project_repositories.id`, the oldest), or null. */
export async function connectionOf(tx: OrgTx, projectId: string, gitRepositoryId: string): Promise<string | null> {
  const rows = await tx.named('automations.push_connection')<{ id: string }>`
    select id from spec_project_repositories
    where org_id = ${tx.orgId} and project_id = ${projectId} and git_repository_id = ${gitRepositoryId}
    order by created_at, id limit 1`
  return rows[0]?.id ?? null
}

/** The default branch of a connected repository (null when unknown). */
export async function defaultBranchOf(tx: OrgTx, repositoryId: string): Promise<string | null> {
  const rows = await tx.named('automations.default_branch')<{ branch: string | null }>`
    select default_branch as branch from repositories where org_id = ${tx.orgId} and id = ${repositoryId}`
  return rows[0]?.branch ?? null
}

/** A document's kind and spec (null when it is gone). */
export async function documentFacts(tx: OrgTx, documentId: string): Promise<{ kind: string; specId: string | null; name: string | null } | null> {
  const rows = await tx.named('automations.document_kind')<{ kind: string; specId: string | null; name: string | null }>`
    select kind, spec_id as "specId", name from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  return rows[0] ?? null
}

/** A project's live steering document by its name (`product`, `tech`, `structure`). */
export async function steeringDocumentOf(tx: OrgTx, projectId: string, name: string): Promise<string | null> {
  const rows = await tx.named('automations.steering_document')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'steering' and name = ${name} and deleted_at is null`
  return rows[0]?.id ?? null
}

/** The kinds of a spec's Markdown documents. */
export async function specDocumentKinds(tx: OrgTx, specId: string): Promise<string[]> {
  const rows = await tx.named('automations.spec_document_kinds')<{ kind: string }>`
    select kind from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and kind <> 'contract' order by kind`
  return rows.map((r) => r.kind)
}

/** A work item's spec, phase, type and label names, lower case (null when it is gone). */
export async function workItemFacts(tx: OrgTx, itemId: string): Promise<{ specId: string | null; phaseId: string | null; type: string; labels: string[] } | null> {
  const items = await tx.named('automations.work_item')<{ specId: string | null; phaseId: string | null; type: string }>`
    select spec_id as "specId", phase_id as "phaseId", type from work_items where org_id = ${tx.orgId} and id = ${itemId}`
  if (!items[0]) return null
  const labels = await tx.named('automations.work_item_labels')<{ name: string }>`
    select lower(l.name) as name from work_item_label_links k join work_item_labels l on l.org_id = k.org_id and l.id = k.label_id
    where k.org_id = ${tx.orgId} and k.item_id = ${itemId} order by 1`
  return { ...items[0], labels: labels.map((l) => l.name) }
}

/** A feedback item's theme (undefined when the item is gone). */
export async function feedbackThemeOf(tx: OrgTx, itemId: string): Promise<string | null | undefined> {
  const rows = await tx.named('automations.feedback_theme')<{ themeId: string | null }>`
    select theme_id as "themeId" from feedback_items where org_id = ${tx.orgId} and id = ${itemId}`
  return rows[0] ? rows[0].themeId : undefined
}

export interface EventActivity {
  id: string
  projectId: string
  verb: string
  objectType: string
  objectId: string
  /** The document the event is about, when its row names one. */
  documentId: string | null
  /** Who did it (null: a program, or an account that was deleted). */
  actorUserId: string | null
  source: SpecsEventSource
  sourceRef: string | null
  chainDepth: number
  data: Record<string, unknown>
  at: Date
}

/** The activity row an event job names (null when it is gone: its spec or project was purged). */
export async function readEventActivity(tx: OrgTx, activityId: string): Promise<EventActivity | null> {
  if (!/^[1-9][0-9]{0,18}$/.test(activityId)) return null
  const rows = await tx.named('automations.activity')<EventActivity>`
    select id::text as id, project_id as "projectId", verb, object_type as "objectType", object_id as "objectId", document_id as "documentId", actor_user_id as "actorUserId", source,
      source_ref as "sourceRef", chain_depth as "chainDepth", data, at
    from spec_activity where org_id = ${tx.orgId} and id = ${activityId}::bigint`
  return rows[0] ?? null
}

/**
 * What a quiet period is about: a document's edits (`document_edited`, `automation_debounce`) or, TST-6, a test case's
 * (`test_case_edited`, `automation_case_debounce`). The two tables have the same columns but the one they name.
 */
export type DebounceSubject = { kind: 'document'; id: string } | { kind: 'test_case'; id: string }

/**
 * Notes an edit of a document or a test case for an automation's quiet period: a later edit time only moves it
 * forward, and the deepest automation chain among the edits since the last run is kept, so the run the quiet period
 * starts still meets the loop guard.
 */
export async function noteEdit(tx: OrgTx, automationId: string, subject: DebounceSubject, at: Date, chainDepth: number): Promise<void> {
  if (subject.kind === 'test_case') {
    await tx.named('automations.case_debounce_note')`
      insert into automation_case_debounce (org_id, automation_id, case_id, last_edit_at, chain_depth)
      values (${tx.orgId}, ${automationId}, ${subject.id}, ${at}, ${chainDepth})
      on conflict (automation_id, case_id) do update set
        last_edit_at = greatest(automation_case_debounce.last_edit_at, excluded.last_edit_at),
        chain_depth = greatest(automation_case_debounce.chain_depth, excluded.chain_depth)`
    return
  }
  await tx.named('automations.debounce_note')`
    insert into automation_debounce (org_id, automation_id, document_id, last_edit_at, chain_depth)
    values (${tx.orgId}, ${automationId}, ${subject.id}, ${at}, ${chainDepth})
    on conflict (automation_id, document_id) do update set
      last_edit_at = greatest(automation_debounce.last_edit_at, excluded.last_edit_at),
      chain_depth = greatest(automation_debounce.chain_depth, excluded.chain_depth)`
}

export interface DebounceRow {
  lastEditAt: Date
  lastRunAt: Date | null
  chainDepth: number
}

export async function readDebounce(tx: OrgTx, automationId: string, subject: DebounceSubject): Promise<DebounceRow | null> {
  const rows =
    subject.kind === 'test_case'
      ? await tx.named('automations.case_debounce_get')<DebounceRow>`
          select last_edit_at as "lastEditAt", last_run_at as "lastRunAt", chain_depth as "chainDepth" from automation_case_debounce
          where org_id = ${tx.orgId} and automation_id = ${automationId} and case_id = ${subject.id} for update`
      : await tx.named('automations.debounce_get')<DebounceRow>`
          select last_edit_at as "lastEditAt", last_run_at as "lastRunAt", chain_depth as "chainDepth" from automation_debounce
          where org_id = ${tx.orgId} and automation_id = ${automationId} and document_id = ${subject.id} for update`
  return rows[0] ?? null
}

/** The quiet period ended in a run: the chain depth of the next edits starts again from 0. */
export async function markDebounceRun(tx: OrgTx, automationId: string, subject: DebounceSubject, at: Date): Promise<void> {
  if (subject.kind === 'test_case') {
    await tx.named('automations.case_debounce_ran')`
      update automation_case_debounce set last_run_at = ${at}, chain_depth = 0
      where org_id = ${tx.orgId} and automation_id = ${automationId} and case_id = ${subject.id}`
    return
  }
  await tx.named('automations.debounce_ran')`
    update automation_debounce set last_run_at = ${at}, chain_depth = 0
    where org_id = ${tx.orgId} and automation_id = ${automationId} and document_id = ${subject.id}`
}

/** TST-6: a test case's number, and whether it is deleted (null when it is gone for good). */
export async function testCaseFacts(tx: OrgTx, caseId: string): Promise<{ number: number; deleted: boolean } | null> {
  const rows = await tx.named('automations.test_case')<{ number: number; deleted: boolean }>`
    select number, deleted_at is not null as deleted from test_cases where org_id = ${tx.orgId} and id = ${caseId}`
  return rows[0] ?? null
}
