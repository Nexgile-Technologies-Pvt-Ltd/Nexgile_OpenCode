/** SRC-18 (#921): the rows of `published_page_edits`, in the organisation's transaction. */
import type { OrgTx } from '@nexgile/db'
import { isOwnerRow, memberMay } from '../../authz/own-roles.ts'
import { maySuggest } from '../../drift/settings.ts'

export interface EditRow {
  id: string
  pageId: string
  key: string
  suggestionId: string | null
  /** Whom the suggestion stands under; only they can take it back. */
  authorId: string | null
  threadId: string | null
  foundAt: Date
  /** `open`: nobody decided it yet; `accepted`: the document says it now; `settled`: refused, resolved or gone. */
  state: 'open' | 'accepted' | 'settled'
}

/** An edit without a suggestion or a comment is one whose comment was deleted: that settles it, too. */
const STATE = (tx: OrgTx) => tx.fragment`case when s.status = 'pending' or (e.suggestion_id is null and h.status = 'open') then 'open' when s.status = 'accepted' then 'accepted' else 'settled' end`

export async function editsOf(tx: OrgTx, pageIds: readonly string[]): Promise<EditRow[]> {
  return tx.named('specs.publishing.edits')<EditRow>`
    select e.id, e.page_id as "pageId", e.edit_key as key, e.suggestion_id as "suggestionId", s.author_user_id as "authorId", e.thread_id as "threadId", e.found_at as "foundAt", ${STATE(tx)} as state
    from published_page_edits e left join spec_suggestions s on s.org_id = e.org_id and s.id = e.suggestion_id left join spec_comment_threads h on h.org_id = e.org_id and h.id = e.thread_id
    where e.org_id = ${tx.orgId} and e.page_id = any(${`{${pageIds.join(',')}}`}::uuid[]) order by e.found_at, e.id`
}

export async function openEditsOf(tx: OrgTx, targetId: string, specId: string): Promise<number> {
  const [row] = await tx.named('specs.publishing.edits_open')<{ n: number }>`
    select count(*)::int as n from published_page_edits e join published_pages w on w.org_id = e.org_id and w.id = e.page_id
      left join spec_suggestions s on s.org_id = e.org_id and s.id = e.suggestion_id left join spec_comment_threads h on h.org_id = e.org_id and h.id = e.thread_id
    where e.org_id = ${tx.orgId} and w.target_id = ${targetId} and w.spec_id = ${specId} and ${STATE(tx)} = 'open'`
  return Number(row?.n ?? 0)
}

export async function insertEdits(tx: OrgTx, pageId: string, edits: ReadonlyArray<{ key: string; suggestionId: string | null; threadId: string | null }>, at: Date): Promise<void> {
  for (const e of edits) {
    await tx.named('specs.publishing.edit_insert')`
      insert into published_page_edits (id, org_id, page_id, edit_key, suggestion_id, thread_id, found_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${pageId}, ${e.key}, ${e.suggestionId}, ${e.threadId}, ${at})
      on conflict (org_id, page_id, edit_key) do nothing`
  }
}

/** What was a comment while the document was approved is a suggestion now. */
export async function editSuggested(tx: OrgTx, id: string, suggestionId: string): Promise<void> {
  await tx.named('specs.publishing.edit_suggested')`update published_page_edits set suggestion_id = ${suggestionId}, thread_id = null where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteEdits(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('specs.publishing.edits_gone')`delete from published_page_edits where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[])`
}

export async function pageSeen(tx: OrgTx, pageId: string, version: string): Promise<void> {
  await tx.named('specs.publishing.page_seen')`update published_pages set seen_version = ${version} where org_id = ${tx.orgId} and id = ${pageId}`
}

export async function isApproved(tx: OrgTx, documentId: string): Promise<boolean> {
  const [row] = await tx.named('specs.publishing.document_lock')<{ approved: boolean }>`select lock = 'approved' as approved from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  return row?.approved === true
}

/** Of these ids of suggestions, those that are there already. */
export async function suggestionsThere(tx: OrgTx, ids: readonly string[]): Promise<Set<string>> {
  const rows = await tx.named('specs.publishing.suggestions_there')<{ id: string }>`select id from spec_suggestions where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[])`
  return new Set(rows.map((r) => r.id))
}

/**
 * Whom the suggestions and comments stand under, because each has a person: who chose where the project publishes, or who made the
 * project, if they may still suggest there; else somebody who looks after all projects of the organisation, who may always. What people see of it is
 * "Someone in Confluence".
 */
export async function standsFor(tx: OrgTx, projectId: string): Promise<string> {
  const rows = await tx.named('specs.publishing.stands_for')<{ id: string; always: boolean }>`
    select x.id, x.always from (
      select set_by as id, 0 as rank, false as always from publish_projects where org_id = ${tx.orgId} and project_id = ${projectId}
      union all select created_by, 1, false from spec_projects where org_id = ${tx.orgId} and id = ${projectId}
      union all (select m.user_id, 2, true from memberships m where m.org_id = ${tx.orgId} and ${memberMay(tx, 'specs.manage')} order by ${isOwnerRow(tx)} desc, m.user_id limit 1)
    ) x where x.id is not null order by x.rank`
  for (const { id, always } of rows) if (always || (await maySuggest(tx, projectId, id))) return id
  throw new Error('nobody of the organisation may suggest in the project')
}
