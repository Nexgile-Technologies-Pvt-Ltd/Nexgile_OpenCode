/**
 * DPH-7: how far the work on a feature is, and with it where a change to it is written (docs/specs/features.md#one-page-for-each-feature).
 *
 * Work comes to a feature in two ways: through a **change** (a spec that is linked to it), or straight from its page (work items without a
 * spec that have the page in their Context). Both count the same. What finished work from the past made is built too.
 *
 * A feature is a **draft** while nothing of it is built and nobody approved it: what is said about it goes into its page, as a suggestion.
 * From then on the page says what is there, and something else is a change of its own.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import type { FeatureWorkState } from '@nexgile/platform-client'
import { specFinished, type FinishItemStatus, type FinishWorkflow } from '@nexgile/spec-model/features'
import { linkedSpecs } from '../feature-tree.ts'
import { withHashJoins } from '../hash-joins.ts'
import { uuidArray } from '../work-items/rules.ts'
import { ofToday } from '../past-work/today.ts'

/** What is to be built for a feature: a change of it, or the work items that were made from its page. */
export interface FeatureChange {
  workflow: FinishWorkflow
  statuses: readonly FinishItemStatus[]
}

const BEGUN: ReadonlySet<FinishItemStatus> = new Set<FinishItemStatus>(['in_progress', 'in_review', 'done'])

/** How far the work on a feature is, from what is to be built for it and whether code is named for it. Pure. */
export function workOf(changes: readonly FeatureChange[], hasCode: boolean): { work: FeatureWorkState; isBuilt: boolean } {
  const open = changes.filter((c) => !specFinished(c.workflow, c.statuses.map((status) => ({ status }))))
  const isBuilt = hasCode || open.length < changes.length
  if (open.some((c) => c.statuses.some((status) => BEGUN.has(status)))) return { work: 'doing', isBuilt }
  return { work: open.length > 0 ? 'planned' : isBuilt ? 'built' : 'not_built', isBuilt }
}

/** Nobody approves a page before its work begins. */
const FROM_PAGE: FinishWorkflow = { flow: 'quick', approvals: {} }

/** A work item that was made from the page of a feature. */
export interface PageItem {
  status: FinishItemStatus
  createdAt: number
  /** When it was set to the status that it has. */
  since: number
}

/**
 * The work items of a page, in the rounds in which it was built: one that is made when all before it are done begins a round of its own, so
 * what was built stays built while more is planned. Pure.
 */
export function roundsOf(items: readonly PageItem[]): FinishItemStatus[][] {
  const rounds: PageItem[][] = []
  for (const item of items.filter((i) => i.status !== 'canceled').toSorted((a, b) => a.createdAt - b.createdAt)) {
    const last = rounds.at(-1)
    if (last && !last.every((i) => i.status === 'done' && i.since < item.createdAt)) last.push(item)
    else rounds.push([item])
  }
  return rounds.map((round) => [...new Set(round.map((i) => i.status))])
}

/** What is to be built for each live feature of the project: its changes, and the work items that were made from its page. */
export async function changesOfFeatures(tx: OrgTx, projectId: string): Promise<Map<string, FeatureChange[]>> {
  const out = new Map<string, FeatureChange[]>()
  const add = (id: string, change: FeatureChange) => void (out.get(id) ?? out.set(id, []).get(id)!).push(change)
  for (const spec of await linkedSpecs(tx, projectId)) add(spec.documentId, spec)
  const own = await tx.named('specs.feature_work.own_items')<{ documentId: string; status: FinishItemStatus; createdAt: Date; since: Date }>`
    select distinct l.document_id as "documentId", i.id, i.status, i.created_at as "createdAt",
      coalesce(case when i.status = 'done' then (select max(e.at) from work_item_events e where e.org_id = i.org_id and e.item_id = i.id and e.field = 'status') end, i.created_at) as since
    from work_item_context_links l
      join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null
      join work_items i on i.org_id = l.org_id and i.id = l.item_id and i.spec_id is null and ${ofToday(tx, 'i')}
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.document_id is not null`
  for (const [documentId, items] of Map.groupBy(own, (i) => i.documentId)) {
    for (const statuses of roundsOf(items.map((i) => ({ status: i.status, createdAt: i.createdAt.getTime(), since: i.since.getTime() })))) add(documentId, { workflow: FROM_PAGE, statuses })
  }
  return out
}

/** For so many features the project is read as a whole; for less, the places of each are looked up. Two texts, for PostgreSQL keeps the plan of a text. */
const MANY = 50

/**
 * The features among `ids` that finished work from the past made (PAS-2, taken over as work items): they are shown as built, and nobody is offered to
 * make work items of them. Such an item is no work of today and stands in no number. It does not end the draft either: the page says nothing of what
 * was built until somebody writes it there, so that still goes straight into the page.
 */
export async function featuresFromPast(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await wholeProject(tx, () => tx.named('specs.feature_work.from_past')<{ id: string }>`
    select distinct l.document_id as id from work_items i
      join work_item_context_links l on l.org_id = i.org_id and l.item_id = i.id
    where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.from_past and l.document_id = any(${uuidArray(ids)}::uuid[])`)
  return new Set(rows.map((r) => r.id))
}

/**
 * The features among `ids` for which code is named: at their rules (a place that turned out wrong, or is gone, is none) or as links in their text.
 * It is worked out from the whole project: somebody with a part of it sees none of the places, and what is built would be a draft to them.
 */
export async function featuresWithCode(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const isWhole = ids.length >= MANY
  const read = () => tx.named('specs.feature_work.with_code')<{ id: string }>`
    select distinct s.document_id as id from requirement_sources s
      join requirement_source_code c on c.org_id = s.org_id and c.source_id = s.id${isWhole ? tx.fragment` and c.project_id = ${projectId}` : tx.fragment``} and c.state not in ('wrong', 'gone')
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.document_id = any(${uuidArray(ids)}::uuid[]) and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
    union
    select l.document_id from spec_document_links l
    where l.org_id = ${tx.orgId} and l.document_id = any(${uuidArray(ids)}::uuid[]) and l.kind = 'code' and l.target_path is not null and l.status <> 'missing'`
  const rows = await wholeProject(tx, () => (isWhole ? withHashJoins(tx, read) : read()))
  return new Set(rows.map((r) => r.id))
}

/** Of a live feature: it is a draft (nothing of it is built, and nobody approved it), and something is planned for it or was made of it in the past. */
export interface PageStage {
  isDraft: boolean
  hasWork: boolean
}

/** The stage of each live feature among `ids`. */
export async function stagesOfPages(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Map<string, PageStage>> {
  if (ids.length === 0) return new Map()
  const live = await tx.named('specs.feature_work.free')<{ id: string; isFree: boolean }>`
    select id, lock = 'none' as "isFree" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuidArray(ids)}::uuid[]) and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null`
  return stagesOf(tx, projectId, live)
}

/** The same for live features that the caller has read. `isFree`: the page is not approved. */
export async function stagesOf(tx: OrgTx, projectId: string, live: ReadonlyArray<{ id: string; isFree: boolean }>): Promise<Map<string, PageStage>> {
  if (live.length === 0) return new Map()
  const changes = await changesOfFeatures(tx, projectId)
  const coded = await featuresWithCode(tx, projectId, live.map((r) => r.id))
  const past = await featuresFromPast(tx, projectId, live.map((r) => r.id))
  return new Map(live.map(({ id, isFree }) => [id, { isDraft: isFree && !workOf(changes.get(id) ?? [], coded.has(id)).isBuilt, hasWork: (changes.get(id) ?? []).length > 0 || past.has(id) }]))
}

/** The features among `ids` that are drafts. */
export async function draftFeatures(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Set<string>> {
  return new Set([...(await stagesOfPages(tx, projectId, ids))].flatMap(([id, { isDraft }]) => (isDraft ? [id] : [])))
}
