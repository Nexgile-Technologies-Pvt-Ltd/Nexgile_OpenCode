/**
 * PAS-2: what is left to build beside the work that is done: the criteria of the features that have no code behind them, and work items for
 * them. Only features that have code at some requirement are looked at: one without any was never compared with code, so nothing is said of it.
 * A requirement that a work item names already, one that is planned here and not canceled, is not said again.
 */
import type { OrgTx } from '@nexgile/db'
import { PAST_WORK_LIMITS, WORK_ITEM_LIMITS, type PastWorkItemsMade, type PastWorkLeft } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { KnowledgeContext } from '../../knowledge/files.ts'
import { cutText } from '../cut-text.ts'
import { getProject } from '../store.ts'
import { addContext } from '../work-items/context.ts'
import { keyOf } from '../work-items/records.ts'
import { createWorkItem, type WorkItemActor, type WorkItemsContext } from '../work-items/service.ts'
import { requirementsOf, type FeatureRequirement } from './requirements.ts'
import { ofToday } from './today.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const L = PAST_WORK_LIMITS

interface Left {
  of: FeatureRequirement
  feature: { id: string; name: string }
  /** Its criteria without code. */
  without: ReadonlyArray<{ ref: string | null; text: string }>
}

const oneLine = (text: string, most: number) => cutText(text.replace(/[\s\p{Cc}\u2028\u2029]+/gu, ' ').trim(), most)
const titleOf = (r: Pick<FeatureRequirement, 'text' | 'ref'>) => oneLine(r.text, 200) || (r.ref ?? '')

async function leftIn(tx: OrgTx, projectId: string): Promise<Left[]> {
  const features = await tx.named('specs.past_work.features_with_code')<{ id: string; name: string }>`
    select d.id, d.title as name from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null
      and exists (select 1 from requirement_sources s where s.org_id = d.org_id and s.document_id = d.id and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null)
    order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id`
  if (features.length === 0) return []
  const requirements = await requirementsOf(tx, features.map((f) => f.id))
  const [planned] = await tx.named('specs.past_work.planned')<{ refs: string[] | null; titles: string[] | null }>`
    select (select array_agg(distinct upper(substring(q from '[^:]*$'))) from work_items w cross join lateral unnest(w.requirement_ids) q
             where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.status <> 'canceled' and ${ofToday(tx)}) as refs,
           (select array_agg(distinct x.document_id || ' ' || lower(w.title)) from work_items w join work_item_context_links x on x.org_id = w.org_id and x.item_id = w.id and x.document_id is not null
             where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.status <> 'canceled' and ${ofToday(tx)}) as titles`
  const refs = new Set(planned!.refs)
  const titles = new Set(planned!.titles)
  return features.flatMap((feature) =>
    (requirements.get(feature.id) ?? []).flatMap((of) => {
      const without = of.criteria.filter((c) => !c.hasCode)
      if (without.length === 0 || titles.has(`${feature.id} ${titleOf(of).toLowerCase()}`)) return []
      return [of, ...of.criteria].some((r) => r.ref !== null && refs.has(r.ref.toUpperCase())) ? [] : [{ of, feature, without }]
    }),
  )
}

export async function leftToBuild(tx: OrgTx, projectId: string): Promise<PastWorkLeft> {
  const left = await leftIn(tx, projectId)
  return {
    criteria: left.reduce((n, l) => n + l.without.length, 0),
    requirements: left.length,
    items: left.slice(0, L.leftToBuild).map(({ of, feature, without }) => ({
      id: of.id,
      name: of.ref?.slice(0, 80) ?? null,
      text: oneLine(of.text, 200),
      feature: { id: feature.id, name: cutText(feature.name, 200) },
      criteria: of.criteria.length,
      without: without.length,
    })),
  }
}

/** A work item for each of these requirements that still has criteria without code; one that somebody made an item for meanwhile gets no second one. */
export async function makeLeftItems(tx: OrgTx, c: WorkItemsContext, k: Pick<KnowledgeContext, 'audit' | 'onLimit'>, actor: WorkItemActor, projectId: string, requirements: readonly string[]): Promise<PastWorkItemsMade> {
  // two people who press at the same moment: the second one waits here, and then finds the items of the first
  if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
  const wanted = new Set(requirements)
  const items: PastWorkItemsMade['items'] = []
  for (const { of, feature, without } of (await leftIn(tx, projectId)).filter((l) => wanted.has(l.of.id))) {
    const lines: string[] = []
    // a requirement without criteria is its own: its title says it already, unless that was cut
    for (const criterion of of.criteria.length === 1 && of.criteria[0]!.text === of.text && titleOf(of) === oneLine(of.text, 2_000) ? [] : without) {
      const line = oneLine(criterion.text, 500)
      if (!line || lines.length >= WORK_ITEM_LIMITS.acceptanceLines || new TextEncoder().encode([...lines, line].join('\n')).length > WORK_ITEM_LIMITS.sectionBytes) continue
      lines.push(line)
    }
    const row = await createWorkItem(tx, c, actor, projectId, { title: titleOf(of), ...(of.ref !== null && of.ref.length <= 32 ? { requirementIds: [of.ref] } : {}), ...(lines.length > 0 ? { description: { acceptance: lines } } : {}) })
    await addContext(tx, c, k, actor, row.id, { kind: 'document', targetId: feature.id }, { knowledgeEnabled: false })
    items.push({ id: row.id, key: keyOf(row), title: row.title })
  }
  return { items }
}
