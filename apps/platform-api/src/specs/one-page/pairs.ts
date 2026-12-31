/**
 * DPH-7: the **pairs** of a project from before a feature had one page: a feature, and a spec of the same name that holds its requirements
 * (docs/specs/features.md#one-page-for-each-feature). Until a person joins the two, that spec is where the requirements of the feature are
 * written.
 *
 * A pair is a feature spec that changes this feature and no other, or that is linked to none while one feature alone has its title. Capital
 * letters, spaces and signs make no difference. A spec that is finished is none: what it said stands on the page of the feature already.
 */
import type { OrgTx } from '@nexgile/db'
import { specFinished, type FinishItemStatus, type FinishWorkflow } from '@nexgile/spec-model/features'
import { titleKey } from '../work-items/extract.ts'

export interface Pair {
  featureId: string
  featureName: string
  featureTitle: string
  specId: string
  specSlug: string
  specTitle: string
}

/** The pairs of the project, by the title of their feature. Of two specs of the same name the older one is the second page; the other is a change. */
export async function pairsOf(tx: OrgTx, projectId: string): Promise<Pair[]> {
  const features = await tx.named('specs.one_page.pair_features')<{ id: string; name: string; title: string }>`
    select id, name, title from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null
    order by lower(title), id`
  if (features.length === 0) return []
  const specs = await tx.named('specs.one_page.pair_specs')<{ id: string; slug: string; title: string; workflow: FinishWorkflow; statuses: FinishItemStatus[]; featureIds: string[] }>`
    select s.id, s.slug, s.title, s.workflow,
      array(select distinct i.status from work_items i where i.org_id = s.org_id and i.spec_id = s.id) as statuses,
      array(select l.document_id from spec_feature_links l where l.org_id = s.org_id and l.spec_id = s.id) as "featureIds"
    from specs s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.type = 'feature' and s.deleted_at is null
    order by s.created_at, s.id`
  const byTitle = Map.groupBy(features, (f) => titleKey(f.title))
  const specOf = new Map<string, (typeof specs)[number]>()
  for (const spec of specs) {
    const titled = byTitle.get(titleKey(spec.title)) ?? []
    const feature = spec.featureIds.length === 0 ? (titled.length === 1 ? titled[0] : undefined) : spec.featureIds.length === 1 ? titled.find((f) => f.id === spec.featureIds[0]) : undefined
    if (!feature || specOf.has(feature.id) || specFinished(spec.workflow, spec.statuses.map((status) => ({ status })))) continue
    specOf.set(feature.id, spec)
  }
  return features.flatMap((f) => {
    const spec = specOf.get(f.id)
    return spec ? [{ featureId: f.id, featureName: f.name, featureTitle: f.title, specId: spec.id, specSlug: spec.slug, specTitle: spec.title }] : []
  })
}
