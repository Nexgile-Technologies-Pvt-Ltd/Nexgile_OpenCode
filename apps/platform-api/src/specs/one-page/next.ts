/**
 * DPH-7: what comes next for a feature (`specs.features.next`), so that its page alone leads to work and to what is built
 * (docs/specs/features.md#one-page-for-each-feature): its requirements, the work items that were made from it and the first one that can be built.
 *
 * Work items of a change stand with that change (`specs.features.connected`). Nothing is kept: every answer is read from what is there now.
 */
import type { OrgTx } from '@nexgile/db'
import { FEATURE_NEXT_ITEMS, type FeatureNext } from '@nexgile/platform-client'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { ApiError } from '../../http/errors.ts'
import { buildFirst, canBeBuilt, itemFacts } from '../first-steps.ts'
import { pairsOf } from './pairs.ts'
import { changesOfFeatures, featuresFromPast, featuresWithCode, workOf } from './work.ts'
import { ofToday } from '../past-work/today.ts'

interface ItemRow {
  id: string
  key: string
  title: string
  status: FeatureNext['items'][number]['status']
  statusName: string | null
  /** 1 for the item to build first; null when it cannot be built. */
  turn: number | null
}

/** 404 for a document that is gone; 409 `conflict` (`not_feature`) for one that is not a feature. */
export async function featureNext(tx: OrgTx, documentId: string): Promise<{ projectId: string; next: FeatureNext }> {
  const [doc] = await tx.named('specs.features.next.document')<{ projectId: string; kind: string; specId: string | null; markdown: string; isFree: boolean }>`
    select project_id as "projectId", kind, spec_id as "specId", markdown, lock = 'none' and retired_at is null as "isFree"
    from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  if (!doc) throw new ApiError('not_found')
  if (doc.kind !== 'feature' || doc.specId !== null) throw new ApiError('conflict', 'Only the page of a feature says what comes next.', { details: { reason: 'not_feature' } })
  const { projectId } = doc
  const items = await tx.named('specs.features.next.items')<ItemRow>`
    with items as (
      select w.id, w.number, w.title, w.status, w.status_id, ${itemFacts(tx)}
      from work_items w
      where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.spec_id is null and w.status <> 'canceled' and ${ofToday(tx)}
        and exists (select 1 from work_item_context_links l where l.org_id = w.org_id and l.item_id = w.id and l.document_id = ${documentId})
    ), turns as (
      select i.id, row_number() over (order by ${buildFirst(tx)}, i.number)::int as turn from items i where ${canBeBuilt(tx)}
    )
    select i.id, p.key || '-' || i.number as key, i.title, i.status, st.name as "statusName", t.turn
    from items i join spec_projects p on p.org_id = ${tx.orgId} and p.id = ${projectId}
      left join spec_work_item_statuses st on st.org_id = ${tx.orgId} and st.id = i.status_id
      left join turns t on t.id = i.id
    order by i.number`
  const changes = (await changesOfFeatures(tx, projectId)).get(documentId) ?? []
  const hasCode = (await featuresWithCode(tx, projectId, [documentId])).has(documentId)
  const isFromPast = (await featuresFromPast(tx, projectId, [documentId])).has(documentId)
  const pair = (await pairsOf(tx, projectId)).find((p) => p.featureId === documentId)
  return {
    projectId,
    next: {
      documentId,
      isDraft: doc.isFree && !workOf(changes, hasCode).isBuilt,
      work: workOf(changes, hasCode || isFromPast).work,
      requirements: casedRequirementsOf(doc.markdown, 'feature').length,
      items: items.slice(0, FEATURE_NEXT_ITEMS).map(({ turn: _turn, ...item }) => item),
      counts: { items: items.length, done: items.filter((i) => i.status === 'done').length },
      toBuild: items.find((i) => i.turn === 1)?.key ?? null,
      pair: pair ? { specId: pair.specId, slug: pair.specSlug, title: pair.specTitle } : null,
    },
  }
}
