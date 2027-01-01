/**
 * WLK-3: since when a design does not say what its requirements say. Usually a design that was written after them is in step with them
 * (page-alerts/read.ts, automations/offers/facts.ts). One into which only a changed value was put (value-changes/put.ts) is not, when its
 * requirements had changed in more than that: `behind_since` keeps the time of the text before, until somebody writes the design.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { changedInMore } from '@nexgile/spec-model/what-changed'
import { textWrittenAt } from './version-text-at.ts'
import { isUuid, uuidArray } from './work-items/rules.ts'

/**
 * When the design `d` was written for its requirements. One that was not written since migration 0502, or that came with its text (a copy, an
 * import), has no `text_changed_at`: it was written when the first version with its words was kept, or else when it was made.
 */
export const designWrittenAt = (tx: OrgTx) => tx.fragment`coalesce(d.behind_since, d.text_changed_at, (
        select min(w.created_at) from spec_document_versions w where w.org_id = d.org_id and w.document_id = d.id and w.markdown_sha256 = d.markdown_sha256), d.created_at)`

/** Asked before the new text of a page is stored: what its `behind_since` is from then on. */
export async function behindSinceInTx(tx: OrgTx, page: { documentId: string; kind: SpecDocumentKind; isFromProgram: boolean; suggestionIds: readonly string[] }): Promise<Date | null> {
  if ((page.kind !== 'design' && page.kind !== 'system_design') || (!page.isFromProgram && page.suggestionIds.length === 0)) return null
  // what is no suggestion of ours has no place of a changed value; the text is stored all the same (as in value-changes/notice.ts)
  const decided = page.suggestionIds.filter(isUuid)
  const [row] = await tx.named('specs.design_behind.read')<{ at: Date; kind: string; was: string | null; now: string }>`
    select t.at, r.kind, v.markdown as was, r.markdown as now
    from spec_documents d
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    join spec_documents r on r.org_id = d.org_id and r.deleted_at is null
      and ((d.kind = 'design' and r.spec_id = d.spec_id and r.kind = case s.type when 'bugfix' then 'bugfix' else 'requirements' end) or (d.kind = 'system_design' and r.id = d.design_feature_id))
    cross join lateral (select greatest(${designWrittenAt(tx)}, (
      select max(a.created_at) from spec_phase_approvals a where a.org_id = d.org_id and a.spec_id = d.spec_id and a.phase = 'design' and a.withdrawn_at is null)) as at) t
    left join lateral (
      select w.markdown from spec_document_versions w where w.org_id = r.org_id and w.document_id = r.id and ${textWrittenAt(tx, tx.fragment`w`)} <= t.at order by w.created_at desc, w.id desc limit 1) v on true
    where d.org_id = ${tx.orgId} and d.id = ${page.documentId} and r.text_changed_at > t.at
      and exists (select 1 from value_change_places p join value_changes c on c.org_id = p.org_id and c.id = p.change_id
        where p.org_id = d.org_id and p.document_id = d.id and (p.suggestion_id = any(${uuidArray(decided)}::uuid[]) or (${page.isFromProgram} and c.state in ('changing', 'going_back'))))`
  return row && (row.was === null || changedInMore(row.was, row.now, { kind: row.kind })) ? row.at : null
}
