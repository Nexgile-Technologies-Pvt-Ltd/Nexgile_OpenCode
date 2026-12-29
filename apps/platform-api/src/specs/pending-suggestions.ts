/** How many suggestions wait in each document of a project: the mark beside its name in the trees. */
import type { OrgTx } from '@nexgile/db'

/** By document; without those in which none waits. The caller leaves out what the reader does not see. */
export async function pendingSuggestions(tx: OrgTx, projectId: string): Promise<Map<string, number>> {
  // of each document through its index: what was decided long ago is not read
  const rows = await tx.named('specs.suggestions.pending_by_document')<{ id: string; count: number }>`
    select d.id, n.count from spec_documents d
    cross join lateral (select count(*)::int as count from spec_suggestions s where s.org_id = d.org_id and s.document_id = d.id and s.status = 'pending') n
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and n.count > 0`
  return new Map(rows.map((r) => [r.id, r.count]))
}
