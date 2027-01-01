/**
 * WLK: the design of a feature of which nothing is built was proposed from the requirements of the feature (DPH-7), and the feature is built
 * from both. When its page says something else since, a rule that a person added for example, the design is out of date, as the design of a
 * spec is (page-alerts/read.ts). Once something of the feature is built its design says how that works, and finished specs change it (store.ts).
 *
 * A design is in step again when somebody writes it, when suggestions wait in it that came after the change, or when the agent read the page
 * since: what people rejected of its answer is decided. A value that alone changed has its own way (still-says.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { changedInMore } from '@nexgile/spec-model/what-changed'
import { designWrittenAt } from '../design-behind.ts'
import { fullDepthOf } from '../full-depth.ts'
import { draftFeatures } from '../one-page/work.ts'
import { textWrittenAt } from '../version-text-at.ts'
import { uuidArray } from '../work-items/rules.ts'
import { DESIGN_UPDATE_KIND } from './store.ts'

export interface NewerPage {
  designId: string
  featureId: string
  featureName: string
  /** When the page of the feature was last changed. */
  since: Date
  revision: string
  /** The version of the page that was the newest when the design was written; null when none was kept. */
  versionId: string | null
  was: string | null
  now: string
}

export async function newerPages(tx: OrgTx, projectId: string, of: { designIds: readonly string[] } | { featureId?: string | undefined }): Promise<NewerPage[]> {
  if (!fullDepthOf(tx.orgId)) return []
  const wanted = 'designIds' in of ? tx.fragment`d.id = any(${uuidArray(of.designIds)}::uuid[])` : tx.fragment`(${of.featureId ?? null}::uuid is null or d.design_feature_id = ${of.featureId ?? null}::uuid)`
  const rows = await tx.named('specs.feature_designs.newer_pages')<NewerPage>`
    select d.id as "designId", r.id as "featureId", r.name as "featureName", r.text_changed_at as since, r.revision::text as revision, v.id as "versionId", v.markdown as was, r.markdown as now
    from spec_documents d
    join spec_documents r on r.org_id = d.org_id and r.id = d.design_feature_id and r.deleted_at is null and r.retired_at is null
    cross join lateral (select ${designWrittenAt(tx)} as at) t
    left join lateral (
      select w.id, w.markdown, w.markdown_sha256 from spec_document_versions w where w.org_id = r.org_id and w.document_id = r.id and ${textWrittenAt(tx, tx.fragment`w`)} <= t.at order by w.created_at desc, w.id desc limit 1) v on true
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'system_design' and d.design_scope = 'feature' and d.deleted_at is null and d.retired_at is null and ${wanted}
      and r.text_changed_at > t.at and v.markdown_sha256 is distinct from r.markdown_sha256
      and not exists (select 1 from spec_suggestions g where g.org_id = d.org_id and g.document_id = d.id and g.status = 'pending' and g.created_at >= r.text_changed_at)
      -- what an old job was asked is cleared (agent-jobs/dispatcher.ts): then its day says what it read
      and not exists (select 1 from agent_jobs j where j.org_id = d.org_id and j.document_id = d.id and j.kind = ${DESIGN_UPDATE_KIND} and j.status = 'succeeded'
        and (j.result->>'pageSha256' = r.markdown_sha256 or (j.result ? 'cleared' and j.created_at >= r.text_changed_at)))
    order by d.id`
  const newer = rows.filter((row) => row.was === null || changedInMore(row.was, row.now, { kind: 'feature' }))
  if (newer.length === 0) return []
  const drafts = await draftFeatures(tx, projectId, newer.map((row) => row.featureId))
  return newer.filter((row) => drafts.has(row.featureId))
}
