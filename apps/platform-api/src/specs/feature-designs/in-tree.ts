/**
 * DGN-3 (#2258): where a feature stands in the tree of features, for whoever writes its design: the design of a whole says what its parts share
 * and describes none of them, and the design of a part links to the whole (docs/specs/features.md, "How a feature works inside").
 */
import type { OrgTx } from '@nexgile/db'
import type { DocumentRow } from '../recovery/work-store.ts'

/** More than a project may have (docs/cloud/limits.md). */
const FEATURES = 2_000

/** Where a feature stands in the tree: the one that it is under, and those below it. */
export interface PlaceInTree {
  above: { name: string; title: string } | null
  parts: Array<{ name: string; title: string }>
}

/** The place of each feature by its name: as people have it now, and of one that nobody created yet as this run proposed it. */
export async function placesInTree(tx: OrgTx, projectId: string, documents: readonly DocumentRow[] = []): Promise<Map<string, PlaceInTree>> {
  const there = await tx.named('specs.recovery.features_tree')<{ id: string; name: string; title: string; above: string | null }>`
    select f.id, f.name, f.title, p.name as above from spec_documents f
      left join spec_documents p on p.org_id = f.org_id and p.id = f.parent_id and p.kind = 'feature' and p.deleted_at is null and p.retired_at is null
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.kind = 'feature' and f.spec_id is null and f.name is not null and f.deleted_at is null and f.retired_at is null
    order by f.position nulls last, f.name, f.id limit ${FEATURES}`
  const created = new Map(there.map((f) => [f.id, f.name]))
  const proposed = documents.filter((d) => d.kind === 'feature')
  const nameNow = new Map(proposed.map((d) => [d.name, (d.documentId === null ? undefined : created.get(d.documentId)) ?? d.name]))
  const all = [...there, ...proposed.filter((d) => d.documentId === null).map((d) => ({ name: d.name, title: d.title, above: d.parent === null ? null : (nameNow.get(d.parent) ?? d.parent) }))]
  const titles = new Map(all.map((f) => [f.name, f.title]))
  const parts = Map.groupBy(all.filter((f) => f.above !== null), (f) => f.above!)
  return new Map(all.map((f) => [f.name, { above: f.above !== null && titles.has(f.above) ? { name: f.above, title: titles.get(f.above)! } : null, parts: (parts.get(f.name) ?? []).map(({ name, title }) => ({ name, title })) }]))
}
