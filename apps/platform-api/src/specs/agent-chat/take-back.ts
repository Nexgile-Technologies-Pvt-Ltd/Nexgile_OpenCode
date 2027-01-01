/**
 * Take back on a card of the chat (#1865, "an agent changed forty things, and the team wants yesterday back"). One press of Create or
 * Apply makes up to 20 things or changes 100; without this nobody has more than one item at a time to undo it with.
 *
 * What the card did is kept beside it for a day (`CardUndo`, on the server only: `shownProposals` takes it out):
 *
 * - What it made goes, when nobody touched it since: no change of it, no comment, no link, no run, nothing in another table that names
 *   it (`ITEM_PLACES`, `CASE_PLACES`; a test holds both lists against the database, and three tables name one without a foreign key:
 *   `spec_attachments`, `test_bug_work_items`, `test_comments`). An item of a spec is canceled, which takes its line
 *   out of tasks.md; any other is deleted. A phase that the card made goes when it is empty.
 * - What it changed has again what it had, when nobody changed the same since.
 * - Everything else stays as it is and is named. A person's work is never taken back with the agent's.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { AgentChatApplied, AgentChatProposal, AgentChatTakenBack } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { tellTogether } from '../../notifications/together.ts'
import { bulkTestCases, type TestsActor, type TestsEnv } from '../../testing/service.ts'
import { keyOf, readItem, type WorkItemRow } from '../work-items/records.ts'
import { uuidArray } from '../work-items/rules.ts'
import { cancelWorkItem, deleteWorkItem, restoreWorkItem, updateWorkItem, type WorkItemActor, type WorkItemsContext } from '../work-items/service.ts'
import { deletePhase } from '../work-items/views.ts'

/** What an item had before a card changed it. */
export interface ItemBefore {
  id: string
  key: string
  /** The phase it was in; absent: the card did not move it. */
  phaseId?: string | null
  /** It was canceled, with the reason that it was blocked for (null: it was not). */
  canceled?: { blockedReason: string | null }
  /** The lines of its Done when before the card added some. */
  doneWhen?: string[]
  /** The comments that say what it was merged into, or what was merged into it. */
  notes?: string[]
}

/** What a card needs to be taken back, on the stored proposal beside `applied`. */
export interface CardUndo {
  /** When the last of it was done: what is later than this is somebody's work. */
  doneAt: string
  /** The phase that Create made for its items. */
  phase?: { id: string; name: string }
  /** The phases that Apply made for the items it changed. */
  phases?: Array<{ id: string; name: string }>
  /** The items that Apply changed. */
  items?: ItemBefore[]
}

export type WithUndo = { undo?: CardUndo }

type Stays = AgentChatTakenBack['stays']
export type TakenBackOut = Omit<AgentChatTakenBack, 'at'>

/**
 * Every column that refers to a work item, and what a row there means: `any`: somebody works with the item, whoever wrote it;
 * `other`: a row that the card did not write itself does; `with`: it goes with the item and says nothing about it.
 */
export const ITEM_PLACES: Readonly<Record<string, 'any' | 'other' | 'with'>> = {
  'contract_scope_marks.work_item_id': 'any',
  'drift_differences.work_item_id': 'any',
  'feature_retirement_work.work_item_id': 'any',
  'feedback_senders.work_item_id': 'any',
  'feedback_theme_answers.work_item_id': 'any',
  'open_points.test_item_id': 'any',
  'parity_closing_points.item_id': 'any',
  'past_work_items.work_item_id': 'any',
  'project_requests.answer_item_id': 'any',
  'project_requests.item_id': 'any',
  'release_fixes.work_item_id': 'any',
  'repository_creations.work_item_id': 'any',
  'restricted_findings.work_item_id': 'any',
  'spec_rule_holds.item_id': 'any',
  'spec_work_item_shared_chats.item_id': 'any',
  'test_case_work_items.work_item_id': 'any',
  // an agent at work on the ticket that the item is of (DOR-7)
  'ticket_agent_runs.item_id': 'any',
  'tracker_links.item_id': 'any',
  'urgent_fixes.work_item_id': 'any',
  'work_item_comments.item_id': 'any',
  // Create links its items to the document that they were taken from
  'work_item_context_links.item_id': 'other',
  'work_item_dependencies.item_id': 'any',
  'work_item_dependencies.waits_for_id': 'any',
  'work_item_events.item_id': 'other',
  // putting a label on is a change of the item, which work_item_events says
  'work_item_label_links.item_id': 'with',
  'work_item_label_starts.item_id': 'any',
  'work_item_links.item_id': 'other',
  // what its requirements said when the work began: who began it, or said that it still fits, is in work_item_events
  'work_item_requirement_words.work_item_id': 'with',
  'work_item_run_items.item_id': 'any',
  'work_item_runs.work_item_id': 'any',
  'work_item_status_proposals.work_item_id': 'any',
  'work_item_ticks.work_item_id': 'any',
  'work_items.parent_id': 'any',
}

/** The same for test cases. */
export const CASE_PLACES: Readonly<Record<string, 'any' | 'other' | 'with'>> = {
  'ai_target_cases.case_id': 'any',
  // the wait of an automation for the end of the edits, which is over by itself
  'automation_case_debounce.case_id': 'with',
  'parity_items.test_case_id': 'any',
  'spec_rule_holds.case_id': 'any',
  // the card links its cases to the bug that it is about
  'test_bug_cases.case_id': 'other',
  'test_bugs.case_id': 'any',
  // these four change with the case, which test_case_events says
  'test_case_criteria.case_id': 'with',
  'test_case_labels.case_id': 'with',
  'test_case_origins.case_id': 'with',
  'test_case_work_items.case_id': 'with',
  'test_case_data.case_id': 'any',
  'test_case_events.case_id': 'other',
  'test_case_rules.case_id': 'other',
  'test_executions.case_id': 'any',
  'urgent_fixes.test_case_id': 'any',
  'word_change_texts.case_id': 'any',
}

/**
 * The fields of the items that somebody or something other than the platform's own clean-up changed after `since`, by item. The sync
 * with tasks.md counts: a changed line is somebody's change of the document.
 */
async function fieldsSince(tx: OrgTx, ids: readonly string[], since: Date): Promise<Map<string, Set<string>>> {
  const rows = await forNobody(
    tx,
    () => tx.named('specs.agent_chat.take_back_fields')<{ id: string; fields: string[] }>`
      select item_id as id, array_agg(distinct field) as fields from work_item_events
      where org_id = ${tx.orgId} and item_id = any(array(select unnest(${uuidArray(ids)}::uuid[]))) and at > ${since} and source <> 'system'
      group by item_id`,
  )
  return new Map(rows.map((r) => [r.id, new Set(r.fields)]))
}

/** What a program itself did to the items that it made, which is no use by somebody (work-items/program-work.ts). */
export interface OwnChanges {
  source: string
  ref: string | null
  userId: string | null
  from: Date
  until: Date
}

/**
 * Of the items that a card made, those that somebody works with by now (`ITEM_PLACES`). Read as nobody: what the person may not see keeps its
 * item, too. With `own` they are items that a program made without a card: its own changes, comments and context do not count, and who
 * looks for their children and for what waits for them does it alone.
 */
export async function itemsInUse(tx: OrgTx, ids: readonly string[], since: Date, sourceDocumentId: string | null = null, own: OwnChanges | null = null): Promise<Set<string>> {
  const list = uuidArray(ids)
  const isOwn = own !== null
  const by = own ?? { source: '', ref: null, userId: null, from: since, until: since }
  const rows = await forNobody(
    tx,
    () => tx.named('specs.agent_chat.take_back_items_used')<{ id: string }>`
      with made as (select unnest(${list}::uuid[]) as id)
      select m.id from made m where
        exists (select 1 from work_item_events x where x.org_id = ${tx.orgId} and x.item_id = m.id and (${isOwn} or x.at > ${since}) and x.source <> 'system'
          and not (${isOwn} and x.source = ${by.source} and x.source_ref is not distinct from ${by.ref} and x.actor_user_id is not distinct from ${by.userId}::uuid and x.at between ${by.from} and ${by.until}))
        or (not ${isOwn} and exists (select 1 from work_item_context_links x where x.org_id = ${tx.orgId} and x.item_id = m.id and x.document_id is distinct from ${sourceDocumentId}::uuid))
        or exists (select 1 from work_item_links x where x.org_id = ${tx.orgId} and x.item_id = m.id and (${isOwn} or x.created_at > ${since}))
        or exists (select 1 from work_item_comments x where x.org_id = ${tx.orgId} and x.item_id = m.id
          and not (${isOwn} and x.source = ${by.source} and x.source_ref is not distinct from ${by.ref} and x.author_user_id is not distinct from ${by.userId}::uuid and x.created_at between ${by.from} and ${by.until}))
        or (not ${isOwn} and exists (select 1 from work_item_dependencies x where x.org_id = ${tx.orgId} and (x.item_id = m.id or x.waits_for_id = m.id)))
        or exists (select 1 from work_item_label_starts x where x.org_id = ${tx.orgId} and x.item_id = m.id)
        or exists (select 1 from work_item_run_items x where x.org_id = ${tx.orgId} and x.item_id = m.id)
        or exists (select 1 from work_item_runs x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from work_item_status_proposals x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from work_item_ticks x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or (not ${isOwn} and exists (select 1 from work_items x where x.org_id = ${tx.orgId} and x.parent_id = m.id))
        or exists (select 1 from contract_scope_marks x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from drift_differences x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from feature_retirement_work x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from feedback_senders x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from feedback_theme_answers x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from open_points x where x.org_id = ${tx.orgId} and x.test_item_id = m.id)
        or exists (select 1 from parity_closing_points x where x.org_id = ${tx.orgId} and x.item_id = m.id)
        or exists (select 1 from project_requests x where x.org_id = ${tx.orgId} and (x.item_id = m.id or x.answer_item_id = m.id))
        or exists (select 1 from release_fixes x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from repository_creations x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from restricted_findings x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from spec_rule_holds x where x.org_id = ${tx.orgId} and x.item_id = m.id)
        or exists (select 1 from spec_work_item_shared_chats x where x.org_id = ${tx.orgId} and x.item_id = m.id)
        or exists (select 1 from test_case_work_items x join test_cases tc on tc.org_id = x.org_id and tc.id = x.case_id and tc.deleted_at is null where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from ticket_agent_runs x where x.org_id = ${tx.orgId} and x.item_id = m.id)
        or exists (select 1 from tracker_links x where x.org_id = ${tx.orgId} and x.item_id = m.id)
        or exists (select 1 from urgent_fixes x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from test_bug_work_items x where x.org_id = ${tx.orgId} and x.work_item_id = m.id)
        or exists (select 1 from spec_attachments x where x.org_id = ${tx.orgId} and x.target_type = 'work_item' and x.target_id = m.id)`,
  )
  return new Set(rows.map((r) => r.id))
}

/** Of the test cases that a card made, those that somebody works with by now (`CASE_PLACES`), or that are no drafts any more. */
export async function casesInUse(tx: OrgTx, ids: readonly string[], since: Date, bugId: string | null): Promise<Set<string>> {
  const list = uuidArray(ids)
  const rows = await forNobody(
    tx,
    () => tx.named('specs.agent_chat.take_back_cases_used')<{ id: string }>`
      with made as (select unnest(${list}::uuid[]) as id)
      select m.id from made m where
        exists (select 1 from test_cases x where x.org_id = ${tx.orgId} and x.id = m.id and x.status <> 'draft')
        or exists (select 1 from test_case_events x where x.org_id = ${tx.orgId} and x.case_id = m.id and x.at > ${since} and x.source <> 'system')
        or exists (select 1 from test_case_rules x where x.org_id = ${tx.orgId} and x.case_id = m.id and (x.created_at > ${since} or x.decided_at > ${since}))
        or exists (select 1 from test_bug_cases x where x.org_id = ${tx.orgId} and x.case_id = m.id and x.bug_id is distinct from ${bugId}::uuid)
        or exists (select 1 from test_bugs x where x.org_id = ${tx.orgId} and x.case_id = m.id)
        or exists (select 1 from test_case_data x where x.org_id = ${tx.orgId} and x.case_id = m.id)
        or exists (select 1 from test_executions x where x.org_id = ${tx.orgId} and x.case_id = m.id)
        or exists (select 1 from ai_target_cases x where x.org_id = ${tx.orgId} and x.case_id = m.id)
        or exists (select 1 from parity_items x where x.org_id = ${tx.orgId} and x.test_case_id = m.id)
        or exists (select 1 from spec_rule_holds x where x.org_id = ${tx.orgId} and x.case_id = m.id)
        or exists (select 1 from urgent_fixes x where x.org_id = ${tx.orgId} and x.test_case_id = m.id)
        or exists (select 1 from word_change_texts x where x.org_id = ${tx.orgId} and x.case_id = m.id)
        or exists (select 1 from test_comments x where x.org_id = ${tx.orgId} and x.target_type = 'test_case' and x.target_id = m.id)
        or exists (select 1 from spec_attachments x where x.org_id = ${tx.orgId} and x.target_type = 'test_case' and x.target_id = m.id)`,
  )
  return new Set(rows.map((r) => r.id))
}

/** The items as they are now, locked in one order; one that was deleted is not in it. */
async function lockItems(tx: OrgTx, ids: readonly string[]): Promise<Map<string, WorkItemRow>> {
  const out = new Map<string, WorkItemRow>()
  for (const id of [...ids].sort()) {
    const row = await readItem(tx, id, { forUpdate: true })
    if (row) out.set(id, row)
  }
  return out
}

/** Takes the work items back that Create made, and its phase when nothing is left in it. */
export async function takeItemsBack(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, made: NonNullable<AgentChatApplied['workItems']>, undo: CardUndo, sourceDocumentId: string | null = null): Promise<TakenBackOut> {
  const ids = made.map((m) => m.id)
  const rows = await lockItems(tx, ids)
  const used = await itemsInUse(tx, ids, new Date(undo.doneAt), sourceDocumentId)
  const stays: Stays = []
  let gone = 0
  for (const { id } of made) {
    const row = rows.get(id)
    // somebody deleted it already
    if (!row) continue
    if (used.has(id)) {
      stays.push({ id, name: keyOf(row) })
      continue
    }
    // the line of an item in tasks.md goes with its cancel; a deleted item would leave it there
    if (row.specId) await cancelWorkItem(tx, c, actor, id)
    else await deleteWorkItem(tx, c, actor, id, { withLinks: true })
    gone++
  }
  if (undo.phase) await emptyPhaseBack(tx, c, actor, undo.phase)
  return { gone, stays }
}

/** The phase that a card made goes when no open item is in it, and nobody renamed or planned it. */
async function emptyPhaseBack(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, phase: { id: string; name: string }): Promise<void> {
  const [free] = await forNobody(
    tx,
    () => tx.named('specs.agent_chat.take_back_phase')<{ id: string }>`
      select ph.id from spec_project_phases ph
      where ph.org_id = ${tx.orgId} and ph.id = ${phase.id} and ph.name = ${phase.name} and ph.start_date is null and ph.target_date is null and ph.note is null
        and not exists (select 1 from work_items w where w.org_id = ph.org_id and w.phase_id = ph.id and w.status <> 'canceled')
        and not exists (select 1 from spec_meeting_points mp where mp.org_id = ph.org_id and mp.phase_id = ph.id)`,
  )
  if (free) await deletePhase(tx, c, actor, phase.id)
}

/** Takes the Draft test cases back that Create drafts made: deleted as a person deletes them, all in one entry of the history. */
export async function takeCasesBack(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, made: NonNullable<AgentChatApplied['testCases']>, undo: CardUndo, bugId: string | null): Promise<TakenBackOut> {
  const ids = made.map((m) => m.id)
  const there = await tx.named('specs.agent_chat.take_back_cases')<{ id: string }>`
    select id from test_cases
    where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(array(select unnest(${uuidArray(ids)}::uuid[]))) and deleted_at is null
    order by id for update`
  const now = new Set(there.map((r) => r.id))
  const used = await casesInUse(tx, ids, new Date(undo.doneAt), bugId)
  const go = ids.filter((id) => now.has(id) && !used.has(id))
  if (go.length > 0) await bulkTestCases(tx, env, actor, projectId, { ids: go, delete: true })
  return { gone: go.length, stays: made.filter((m) => now.has(m.id) && used.has(m.id)).map((m) => ({ id: m.id, name: `TC-${m.number}` })) }
}

/**
 * Gives the items that Apply changed what they had: a canceled one its status, one that was moved its phase, one that got lines its Done when
 * of before, and the comments about a merge go. An item whose status, phase or Done when somebody set since keeps all of it, and so does one whose earlier phase is gone. `versions`: what
 * each item that has everything back is at now, so that the card can be applied again.
 */
export async function giveItemsBack(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, undo: CardUndo): Promise<TakenBackOut & { versions: Map<string, number> }> {
  const items = undo.items ?? []
  const rows = await lockItems(
    tx,
    items.map((b) => b.id),
  )
  const since = await fieldsSince(
    tx,
    items.map((b) => b.id),
    new Date(undo.doneAt),
  )
  const wanted = [...new Set(items.flatMap((b) => (b.phaseId ? [b.phaseId] : [])))]
  const phases = new Set(
    (
      await tx.named('specs.agent_chat.take_back_phases')<{ id: string }>`
        select id from spec_project_phases where org_id = ${tx.orgId} and id = any(array(select unnest(${uuidArray(wanted)}::uuid[])))`
    ).map((p) => p.id),
  )
  const together = c.notifier ? tellTogether(c.notifier, ['itemKey']) : null
  const one = together ? { ...c, notifier: together.notifier } : c
  const versions = new Map<string, number>()
  const stays: Stays = []
  const notes: string[] = []
  let gone = 0
  for (const before of items) {
    const row = rows.get(before.id)
    if (!row) continue
    const fields = since.get(before.id)
    const isSet = (before.canceled && (row.status !== 'canceled' || fields?.has('status'))) || (before.phaseId !== undefined && fields?.has('phase')) || (before.doneWhen !== undefined && fields?.has('acceptance'))
    const isPhaseGone = Boolean(before.phaseId && !phases.has(before.phaseId))
    if (isSet || isPhaseGone) {
      stays.push({ id: row.id, name: keyOf(row) })
      continue
    }
    try {
      let after = row
      if (before.canceled) {
        // Restore gives a blocked item back as Ready, because it does not know the reason: this does
        after = before.canceled.blockedReason
          ? await updateWorkItem(tx, one, actor, row.id, { status: 'blocked', blockedReason: before.canceled.blockedReason })
          : await restoreWorkItem(tx, one, actor, row.id)
      }
      if (before.phaseId !== undefined) after = await updateWorkItem(tx, one, actor, row.id, { phaseId: before.phaseId })
      if (before.doneWhen !== undefined) after = await updateWorkItem(tx, one, actor, row.id, { description: { acceptance: before.doneWhen } })
      versions.set(row.id, after.version)
      notes.push(...(before.notes ?? []))
      gone++
    } catch (err) {
      // refused before anything was written: its ticket sets the field, an agent holds the item
      if (!(err instanceof ApiError)) throw err
      stays.push({ id: row.id, name: keyOf(row) })
    }
  }
  if (notes.length > 0) {
    await tx.named('specs.agent_chat.take_back_notes')`
      delete from work_item_comments where org_id = ${tx.orgId} and id = any(array(select unnest(${uuidArray(notes)}::uuid[])))`
  }
  for (const phase of undo.phases ?? []) await emptyPhaseBack(tx, c, actor, phase)
  await together?.send(tx)
  return { gone, stays, versions }
}

/** The card as it is once it was taken back: not applied, with what stayed, and ready to be applied again. */
export function cardTakenBack(proposal: AgentChatProposal & WithUndo, takenBack: AgentChatTakenBack, versions: ReadonlyMap<string, number> = new Map()): AgentChatProposal {
  const { undo: _undo, ...card } = proposal
  if (card.kind === 'work_item_changes') return { ...card, applied: null, takenBack, changes: card.changes.map((ch) => (versions.has(ch.item.id) ? { ...ch, version: versions.get(ch.item.id)! } : ch)) }
  return { ...card, applied: null, takenBack } as AgentChatProposal
}
