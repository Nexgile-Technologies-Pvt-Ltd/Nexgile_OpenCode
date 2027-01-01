/**
 * PAS-1: finished work under a name for which the project had no feature yet goes to the feature of that name as soon as there is one. After a run
 * that is the usual way: its report offers to read the history while nobody has accepted a page of it. What is a work item already gets the link that
 * taking it over would have given it. Whoever wrote the name, an agent or a person, meant this feature; nobody is asked, and nothing else changes.
 */
import type { OrgTx } from '@nexgile/db'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { PastWorkEnv } from './env.ts'
import { pastWorkOf } from './store.ts'

export const PAST_WORK_FEATURES_SUBSCRIBER = 'past-work.features'

/** How many items went to it. */
export async function linkFeature(tx: OrgTx, projectId: string, documentId: string, at: Date): Promise<number> {
  // the row is held as by the answer of an agent: what is written meanwhile is seen by one of the two
  const past = await pastWorkOf(tx, projectId, { lock: true })
  if (!past) return 0
  const linked = await tx.named('specs.past_work.items_to_feature')<{ workItemId: string | null; gone: string | null }>`
    with mine as (
      select i.id, i.feature_id as gone, d.id as feature, d.title from spec_documents d
      join past_work_items i on i.org_id = d.org_id and i.past_work_id = ${past.id} and lower(btrim(i.feature_name)) = lower(btrim(d.title))
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = ${documentId} and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null
        and not exists (select 1 from spec_documents o where o.org_id = i.org_id and o.id = i.feature_id and o.deleted_at is null)
    )
    update past_work_items i set feature_id = m.feature, feature_name = left(m.title, 400), version = i.version + 1 from mine m
    where i.org_id = ${tx.orgId} and i.id = m.id
    returning i.work_item_id as "workItemId", m.gone`
  const made = linked.flatMap((i) => i.workItemId ?? [])
  if (made.length > 0) {
    // the page that it had before is deleted, or the press that made it was taken back
    const gone = uuidArray(linked.flatMap((i) => i.gone ?? []))
    await tx.named('specs.past_work.context_gone')`
      delete from work_item_context_links c using work_items w
      where c.org_id = ${tx.orgId} and c.kind = 'document' and c.item_id = any(${uuidArray(made)}::uuid[]) and c.document_id = any(${gone}::uuid[]) and w.org_id = c.org_id and w.id = c.item_id and w.from_past`
    // one that somebody gave a feature by hand keeps that one
    await tx.named('specs.past_work.context_late')`
      insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id, created_by, created_at)
      select gen_random_uuid(), w.org_id, w.project_id, w.id, 'document', ${documentId}, w.created_by, ${at} from work_items w
      where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(made)}::uuid[]) and w.from_past
        and not exists (select 1 from work_item_context_links c join spec_documents o on o.org_id = c.org_id and o.id = c.document_id where c.org_id = w.org_id and c.item_id = w.id and c.kind = 'document' and o.kind = 'feature' and o.deleted_at is null)`
  }
  return linked.length
}

async function onFeature(env: PastWorkEnv, entry: SpecsActivityEntry): Promise<void> {
  const documentId = entry.objectId
  if (!documentId || (entry.data as { kind?: string } | null)?.kind !== 'feature') return
  await env.db.withOrg(entry.orgId, (tx) => linkFeature(tx, entry.projectId, documentId, new Date(env.now())), { name: 'specs.past_work.link_feature' })
}

/** Follows new features. Returns the function that ends it. */
export const watchFeatures = (envOf: () => PastWorkEnv): (() => void) =>
  onSpecsActivity(PAST_WORK_FEATURES_SUBSCRIBER, ['specs.project_document.created', 'specs.project_document.renamed'], (entry) => onFeature(envOf(), entry))
