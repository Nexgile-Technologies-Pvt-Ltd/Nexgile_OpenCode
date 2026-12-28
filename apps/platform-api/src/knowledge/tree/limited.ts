/** KNW-2 (#1941): pages that only some people of the project may open, which keep what is below them for the same people (0438). */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeTree } from '@nexgile/spec-model/knowledge-tree'
import type { PlaceFolder } from './store.ts'

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** Those of the pages and files that only some people of the project may open, because they belong to a list that is limited. */
export async function limitedAmong(tx: OrgTx, ids: readonly string[]): Promise<Set<string>> {
  const rows = await tx.named('knowledge.tree.limited_among')<{ id: string }>`
    select distinct x.id from demand_lists l cross join lateral unnest(l.file_ids) x (id) where l.org_id = ${tx.orgId} and l.is_limited and x.id = any(${uuids(ids)}::uuid[])`
  return new Set(rows.map((r) => r.id))
}

/** The pages above what is in the folder (null: at the top). */
export const pagesAbove = (tree: KnowledgeTree<PlaceFolder>, folderId: string | null): string[] => (folderId === null ? [] : tree.path(folderId).flatMap((f) => f.pageId ?? []))

/** Whether more people could open something: of the pages that are above it now, one that only some people may open is not above it `there`. */
export async function wouldOpen(tx: OrgTx, now: readonly string[], there: readonly string[]): Promise<boolean> {
  const left = now.filter((id) => !there.includes(id))
  return left.length > 0 && (await limitedAmong(tx, left)).size > 0
}
