/**
 * WI-1: work items extracted from a document by the agent (the built-in skill **Extract work items**, `propose_work_items`
 * with `source`), and the rule that keeps a second extraction from duplicating the first.
 *
 * - **The source** is a live document of the chat's project that the person can read: a spec's design (its items go in
 *   that spec, whose `tasks.md` the sync then gives their lines), a feature document or a system design document (their
 *   items go in the backlog, or in the spec the proposal names).
 * - **The duplicate rule:** an item is a duplicate when an item of the project that is not Canceled, and whose Context
 *   links the source, has the same title, compared without case, accents' composition, or repeated spaces
 *   (`titleKey`). `propose_work_items` refuses such an item (the agent leaves it out); **Create** leaves out one that
 *   became a duplicate after the proposal (another tab, another chat) and says so (`applied.duplicates`).
 * - **Proposed twice in one chat:** an agent that proposes the same items again (after a correction, say) leaves its
 *   earlier card there. **Create** leaves out an item this chat made already for the same spec, too (`chatTitles`).
 * - **In the spec's plan:** the tasks of a spec's `tasks.md` become its items when the plan is approved, or with **Create
 *   work items** above it. `propose_work_items` refuses an item that the plan has as a task, and **Create** leaves out one
 *   whose item was made from the plan since (`plannedTitles`, `planMadeTitles`): it would be there twice.
 */
import type { OrgTx } from '@nexgile/db'
import { workItemKey } from '@nexgile/platform-client'
import { parseTasksMd } from '@nexgile/spec-model'
import { documentAccess } from '../authz.ts'

/** The kinds of document items may be extracted from. */
export const EXTRACT_SOURCE_KINDS = ['design', 'feature', 'system_design'] as const

export interface ExtractSource {
  id: string
  kind: (typeof EXTRACT_SOURCE_KINDS)[number]
  /** The spec of a spec's design; null for a project document. */
  specId: string | null
  /** The feature whose page or design it is (DPH-7); null for any other document. */
  featureId: string | null
  /** What the proposal card names: a project document's title, or `<spec title>: Design`. */
  label: string
}

/** A title as the duplicate rule compares it. */
export function titleKey(title: string): string {
  return title.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** A title as it is compared with the plan's: a task line has its code between backticks, a proposed title often not. */
export function planTitleKey(title: string): string {
  return titleKey(title.replace(/[`*]/g, ''))
}

/**
 * The source a proposal names, or why it cannot be one: `missing` (not a live document of the project the person may
 * read: the caller answers 404), `kind` (a document of another kind).
 */
export async function extractSourceOf(tx: OrgTx, userId: string, projectId: string, documentId: string): Promise<ExtractSource | 'missing' | 'kind'> {
  const rows = await tx.named('specs.work_items.extract_source')<{ id: string; kind: string; specId: string | null; featureId: string | null; title: string; specTitle: string | null }>`
    select d.id, d.kind, d.spec_id as "specId", case when d.kind = 'feature' then d.id else f.id end as "featureId", d.title, s.title as "specTitle"
    from spec_documents d
    left join spec_documents f on f.org_id = d.org_id and f.id = d.design_feature_id and f.deleted_at is null
    left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  const doc = rows[0]
  if (!doc || (await documentAccess(tx, { userId }, doc.id)) === 'none') return 'missing'
  if (!(EXTRACT_SOURCE_KINDS as readonly string[]).includes(doc.kind)) return 'kind'
  if (doc.kind === 'design' && doc.specId === null) return 'kind'
  return {
    id: doc.id,
    kind: doc.kind as ExtractSource['kind'],
    specId: doc.specId,
    // who may read the design may not be able to open the feature
    featureId: doc.featureId !== null && (doc.featureId === doc.id || (await documentAccess(tx, { userId }, doc.featureId)) !== 'none') ? doc.featureId : null,
    label: doc.specId !== null && doc.specTitle !== null ? `${doc.specTitle}: ${doc.title}` : doc.title,
  }
}

/**
 * Holds the document's extraction until the transaction ends, so two Creates of proposals from one document (two chats or
 * two tabs pressed at once) apply one after the other: the second reads the first's items in `linkedTitles`.
 */
export async function lockExtraction(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.work_items.extract_lock')`select pg_advisory_xact_lock(hashtextextended(${`work_items_extract:${tx.orgId}:${documentId}`}, 0))`
}

/**
 * The items this chat's cards made for the spec (null: for none), not Canceled: by `titleKey`, the first one's key. Of a card that was
 * taken back, those that stayed because somebody worked on them: Create, pressed again, does not make them twice.
 */
export async function chatTitles(tx: OrgTx, projectId: string, chatId: string, specId: string | null): Promise<Map<string, string>> {
  const rows = await tx.named('specs.work_items.chat_made')<TitleRow>`
    select w.title, w.number, p.key as "projectKey"
    from spec_agent_chat_messages m
    cross join lateral jsonb_array_elements(case when jsonb_typeof(m.proposals) = 'array' then m.proposals else '[]' end) card
    cross join lateral jsonb_array_elements(coalesce(card -> 'applied' -> 'workItems', '[]') || case when card ->> 'kind' = 'work_items' then coalesce(card -> 'takenBack' -> 'stays', '[]') else '[]' end) made
    join work_items w on w.id = (made ->> 'id')::uuid and w.org_id = m.org_id
    join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    where m.org_id = ${tx.orgId} and m.chat_id = ${chatId} and w.project_id = ${projectId}
      and w.spec_id is not distinct from ${specId}::uuid and w.status <> 'canceled'
    order by w.number`
  return byTitle(rows)
}

/** The items of the project, not Canceled, whose Context links the document: by `titleKey`, the first one's key. */
export async function linkedTitles(tx: OrgTx, projectId: string, documentId: string): Promise<Map<string, string>> {
  const rows = await tx.named('specs.work_items.extract_linked')<TitleRow>`
    select w.title, w.number, p.key as "projectKey"
    from work_item_context_links cl
    join work_items w on w.id = cl.item_id and w.org_id = cl.org_id
    join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    where cl.org_id = ${tx.orgId} and cl.project_id = ${projectId} and cl.kind = 'document' and cl.document_id = ${documentId}
      and w.status <> 'canceled'
    order by w.number`
  return byTitle(rows)
}

/** The items, not Canceled, that were made from the lines of the spec's plan: by `planTitleKey`, the first one's key. */
export async function planMadeTitles(tx: OrgTx, specId: string): Promise<Map<string, string>> {
  const rows = await tx.named('specs.work_items.plan_made')<TitleRow>`
    select w.title, w.number, p.key as "projectKey"
    from work_items w
    join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.spec_id = ${specId} and w.status <> 'canceled'
      and exists (select 1 from work_item_events e where e.org_id = w.org_id and e.item_id = w.id and e.field = 'created' and e.source = 'tasks_md')
    order by w.number`
  return byTitle(rows, planTitleKey)
}

/** What the spec's plan has as a task, by `planTitleKey`: the key of the item made from it, null where none was made from it. */
export async function plannedTitles(tx: OrgTx, specId: string): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>(await planMadeTitles(tx, specId))
  const [plan] = await tx.named('specs.work_items.plan_text')<{ markdown: string }>`
    select markdown from spec_documents
    where org_id = ${tx.orgId} and spec_id = ${specId} and kind = 'tasks' and deleted_at is null order by created_at limit 1`
  for (const task of plan ? parseTasksMd(plan.markdown).tasks : []) {
    const key = planTitleKey(task.title)
    if (key && !out.has(key)) out.set(key, null)
  }
  return out
}

interface TitleRow {
  title: string
  number: number
  projectKey: string
}

function byTitle(rows: readonly TitleRow[], keyOf = titleKey): Map<string, string> {
  const out = new Map<string, string>()
  for (const r of rows) {
    const k = keyOf(r.title)
    if (!out.has(k)) out.set(k, workItemKey(r.projectKey, r.number))
  }
  return out
}
