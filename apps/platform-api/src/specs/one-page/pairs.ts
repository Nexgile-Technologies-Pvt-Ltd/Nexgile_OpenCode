/**
 * DPH-7: the **pairs** of a project from before a feature had one page: a feature, and a spec of the same name that holds its requirements
 * (docs/specs/features.md#one-page-for-each-feature). Until a person joins the two, that spec is where the requirements of the feature are
 * written.
 *
 * A pair is a feature spec that changes this feature and no other, or that is linked to none while one feature alone has its title. Capital
 * letters, spaces and signs make no difference. A spec that is finished is none: what it said stands on the page of the feature already.
 *
 * A feature that was joined with its second page (join.ts) has none any more, also when another spec has its name: that one is a change. Two
 * whose joining stopped in the middle stay a pair under any name, until somebody goes on with it.
 */
import type { OrgTx } from '@nexgile/db'
import { specFinished, type FinishItemStatus, type FinishWorkflow } from '@nexgile/spec-model/features'
import { titleKey } from '../work-items/extract.ts'
import { uuidArray } from '../work-items/rules.ts'
import { nameOrder } from '../../text-search/name-order.ts'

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
  const specs = await tx.named('specs.one_page.pair_specs')<{ id: string; slug: string; title: string; workflow: FinishWorkflow; statuses: FinishItemStatus[]; featureIds: string[] }>`
    select s.id, s.slug, s.title, s.workflow,
      array(select distinct i.status from work_items i where i.org_id = s.org_id and i.spec_id = s.id) as statuses,
      array(select l.document_id from spec_feature_links l where l.org_id = s.org_id and l.spec_id = s.id) as "featureIds"
    from specs s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.type = 'feature' and s.deleted_at is null
    order by s.created_at, s.id`
  const joins = await tx.named('specs.one_page.pair_joins')<{ featureId: string; specId: string | null; state: string }>`
    select feature_id as "featureId", spec_id as "specId", state from feature_joins where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'taken_back'`
  const joinOf = new Map(joins.map((j) => [j.featureId, j]))
  // a finished spec is no second page, and one that changes several features is none either
  const open = specs.filter((s) => s.featureIds.length <= 1 && !specFinished(s.workflow, s.statuses.map((status) => ({ status }))))
  // only a spec that names no feature can belong to any of them: the thousand of a large product are not read for the others
  const isAny = open.some((s) => s.featureIds.length === 0)
  const named = [...new Set([...open.flatMap((s) => s.featureIds), ...joins.map((j) => j.featureId)])]
  const features = !isAny && named.length === 0 ? [] : await tx.named('specs.one_page.pair_features')<{ id: string; name: string; title: string }>`
    select id, name, title from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null
      ${isAny ? tx.fragment`` : tx.fragment`and id in (select unnest(${uuidArray(named)}::uuid[]))`}
    order by ${nameOrder(tx, tx.fragment`title`)}, id`
  const byTitle = Map.groupBy(features, (f) => titleKey(f.title))
  const specOf = new Map<string, (typeof specs)[number]>()
  for (const { featureId, specId, state } of joins) {
    const spec = specs.find((s) => s.id === specId)
    if (state === 'writing' && spec) specOf.set(featureId, spec)
  }
  const begun = new Set([...specOf.values()].map((s) => s.id))
  for (const spec of open) {
    if (begun.has(spec.id)) continue
    const titled = byTitle.get(titleKey(spec.title)) ?? []
    const feature = spec.featureIds.length === 0 ? (titled.length === 1 ? titled[0] : undefined) : titled.find((f) => f.id === spec.featureIds[0])
    if (!feature || joinOf.has(feature.id) || specOf.has(feature.id)) continue
    specOf.set(feature.id, spec)
  }
  return features.flatMap((f) => {
    const spec = specOf.get(f.id)
    return spec ? [{ featureId: f.id, featureName: f.name, featureTitle: f.title, specId: spec.id, specSlug: spec.slug, specTitle: spec.title }] : []
  })
}
