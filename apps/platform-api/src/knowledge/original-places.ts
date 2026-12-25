/**
 * SRC-11: which versions have no bytes here because their source keeps "text and link only", and where each of them is. What
 * names a version (a source of a requirement, a side of an open point, the proof of a past version) says it, so that
 * nobody is offered a download that `versionObject` refuses.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeOriginalPlace } from '@nexgile/platform-client'
import { textArray } from '../modules/oauth/clients.ts'

interface VersionRef {
  fileId: string
  version: number
}

/** The key of a version in what `originalPlaces` gives. */
export const versionKey = (v: VersionRef): string => `${v.fileId}:${v.version}`

/** Of these versions, those whose original is at its source, as far as the transaction's reader sees their files. */
export async function originalPlaces(tx: OrgTx, versions: readonly VersionRef[]): Promise<Map<string, KnowledgeOriginalPlace>> {
  const keys = [...new Set(versions.map(versionKey))]
  if (keys.length === 0) return new Map()
  const fileIds = [...new Set(versions.map((v) => v.fileId))]
  const rows = await tx.named('knowledge.versions.places')<VersionRef & { url: string | null; sourceName: string | null; sourceKind: string | null; email: string | null }>`
    select v.file_id as "fileId", v.version, coalesce(f.source_url, m.source_url) as url, s.name as "sourceName", s.kind as "sourceKind", case when f.source_id is null then m.name end as email
    from knowledge_versions v join knowledge_files f on f.id = v.file_id and f.org_id = v.org_id
      left join knowledge_files m on m.id = f.attached_to and m.org_id = f.org_id and m.status <> 'deleted'
      left join knowledge_sources s on s.id = f.source_id and s.org_id = f.org_id
    where v.org_id = ${tx.orgId} and v.file_id = any(${textArray(fileIds)}::uuid[]) and v.original_ref is not null and f.status <> 'deleted'
      and v.file_id || ':' || v.version = any(${textArray(keys)}::text[])`
  return new Map(rows.map((r) => [versionKey(r), { url: r.url, source: r.sourceName !== null && r.sourceKind !== null ? { name: r.sourceName, kind: r.sourceKind } : null, email: r.email }]))
}
