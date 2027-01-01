/** DPH-7: the old address of a spec that was joined with its feature (join.ts) leads to the feature, also when the spec itself is long gone. */
import type { OrgTx } from '@nexgile/db'
import type { SpecMovedTo } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'

/** Where the text of the spec with this address is now; null for one that was never joined, and for a feature that the caller may not see. */
export async function movedTo(tx: OrgTx, projectId: string, slug: string): Promise<SpecMovedTo | null> {
  const [row] = await tx.named('specs.one_page.moved_to')<{ id: string; name: string; title: string; designId: string | null; designName: string | null; ids: Record<string, { id: string }> }>`
    select f.id, f.name, f.title, d.id as "designId", d.name as "designName", j.ids from feature_joins j
      join spec_documents f on f.org_id = j.org_id and f.id = j.feature_id and f.deleted_at is null
      left join spec_documents d on d.org_id = j.org_id and d.id = j.design_id and d.deleted_at is null
    where j.org_id = ${tx.orgId} and j.project_id = ${projectId} and j.spec_slug = ${slug} and j.state = 'joined' order by j.joined_at desc limit 1`
  if (!row) return null
  const places = Object.entries(row.ids).flatMap(([before, now]) => (now.id === before ? [] : [[before, now.id]]))
  return { featureId: row.id, featureName: row.name, featureTitle: row.title, design: row.designId && row.designName ? { id: row.designId, name: row.designName } : null, places: Object.fromEntries(places) as Record<string, string> }
}

/** 404 for the address of a spec that is not there; `details.movedTo` says where its text went. */
export async function specGone(tx: OrgTx, projectId: string, slug: string): Promise<ApiError> {
  const to = await movedTo(tx, projectId, slug)
  return to ? new ApiError('not_found', 'The spec was joined with its feature.', { details: { movedTo: to } }) : new ApiError('not_found')
}
