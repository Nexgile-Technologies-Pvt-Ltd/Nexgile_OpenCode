/**
 * What was decided about requirements (SCP-11), for a release that is frozen (SCP-4) and for a change request (SCP-3):
 * a requirement's importance, value and effort in one entry, its effort also in days with what a size stands for now.
 * Who needs what stays on the board. Without the routes, so that the freeze and the comparison can use it.
 */
import type { OrgTx } from '@nexgile/db'
import type { ReleaseRequirementScope, RequirementDecision } from '@nexgile/platform-client'
import { DEFAULT_SCOPE_SETTINGS } from '@nexgile/spec-model/scope'
import { compareAnchorIds } from '@nexgile/spec-model/source-anchors'

const uuids = (ids: readonly string[]) => `{${[...new Set(ids)].join(',')}}`

/**
 * The entries of the requirements documents that `documents` selects (`id`), as `(ord, entry)`: one for each requirement
 * that is in its text and has an importance, a value or an effort.
 */
export const decisionEntries = (tx: OrgTx, documents: ReturnType<typeof tx.fragment>): ReturnType<typeof tx.fragment> => tx.fragment`
  select distinct on (r.document_id, r.anchor) r.document_id::text || ' ' || r.anchor as ord, jsonb_strip_nulls(jsonb_build_object('documentId', r.document_id, 'specId', d.spec_id, 'anchor', r.anchor, 'title', r.anchor_text,
           'importance', r.importance, 'value', r.value, 'size', r.effort_size, 'saidBy', r.said_by,
           'days', coalesce(r.effort_days, (p.scope_settings -> 'days' ->> r.effort_size)::numeric, (${DEFAULT_SCOPE_SETTINGS.days}::jsonb ->> r.effort_size)::numeric))) as entry,
         r.importance is not null or r.value is not null or r.effort_size is not null or r.effort_days is not null as said
  from requirement_scope r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.kind = 'requirements' and d.spec_id is not null
    join spec_projects p on p.org_id = r.org_id and p.id = r.project_id
  where r.org_id = ${tx.orgId} and r.document_id in (${documents}) and r.anchor_gone_at is null order by r.document_id, r.anchor, r.decided_at desc, r.id desc`

/** An entry as it is stored: what nobody said is not there. */
export interface StoredDecision {
  documentId: string
  specId: string
  anchor: string
  title?: string
  importance?: NonNullable<RequirementDecision['importance']>
  value?: number
  size?: 'S' | 'M' | 'L'
  days?: number
  saidBy?: string
}

export const decisionOf = (d: StoredDecision): RequirementDecision => ({
  importance: d.importance ?? null,
  value: d.value ?? null,
  effort: d.size ? { size: d.size } : d.days !== undefined ? { days: d.days } : null,
  days: d.days ?? null,
})

export const decisionJson = (d: StoredDecision): ReleaseRequirementScope => ({ documentId: d.documentId, specId: d.specId, anchor: d.anchor, title: d.title ?? '', ...decisionOf(d), ...(d.saidBy ? { saidBy: d.saidBy } : {}) })

/** By document, in the order given, then by the requirement's ID. */
export function sortDecisions<T extends { documentId: string; anchor: string }>(entries: readonly T[], documentIds: readonly string[]): T[] {
  const place = new Map(documentIds.map((id, i) => [id, i]))
  return entries.toSorted((a, b) => (place.get(a.documentId) ?? 0) - (place.get(b.documentId) ?? 0) || compareAnchorIds(a.anchor, b.anchor))
}

/** What is decided now about the requirements of these documents. */
export async function decisionsNow(tx: OrgTx, documentIds: readonly string[]): Promise<StoredDecision[]> {
  if (documentIds.length === 0) return []
  const rows = await tx.named('specs.scope.decisions')<{ entry: StoredDecision }>`
    select entry from (${decisionEntries(tx, tx.fragment`select unnest(${uuids(documentIds)}::uuid[])`)}) e where said`
  return sortDecisions(rows.map((r) => r.entry), documentIds)
}
