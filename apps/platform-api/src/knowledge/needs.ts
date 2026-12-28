/**
 * KNW-1: why a knowledge file needs somebody (`KNOWLEDGE_FILE_NEEDS`), in one question to the database: for a level of the tree, for the
 * list of the files that need somebody, and for how many there are.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeFileNeed, KnowledgePlaceState } from '@nexgile/platform-client'
import { copiesOn } from './copies/switch.ts'
import { LABEL_RULE } from './labels/read.ts'
import { PERSONAL_DATA_RULE } from './personal-data/store.ts'
import { countsInstead } from './shared/rule.ts'
import { statesOn } from './states/switch.ts'
import { todaySql } from './validity/store.ts'
import { validityOn } from './validity/switch.ts'
import { withdrawalsOn } from './withdrawals/switch.ts'

/**
 * Whether the file `f`, of which `v` is the current version, was announced and never arrived. It shows as failed at once, not only after the
 * hourly sweep of the storage. Only a file that a person sends is looked at.
 */
export const UPLOAD_LOST = (tx: OrgTx) => tx.fragment`case when f.status = 'uploading' and f.kind = 'file' and f.source_id is null
  then not exists (select 1 from objects o where o.org_id = v.org_id and o.id = v.object_id
    and (o.state in ('verifying', 'ready') or (o.state = 'pending' and o.expires_at > now())))
  else false end`

/** REG-2: `w` is the file that counts instead of `f`: the search finds it wherever it finds `f`. */
export const replacesIt = (tx: OrgTx) =>
  tx.fragment`w.id = f.superseded_by and w.org_id = f.org_id and w.status in ('ready', 'uploading', 'processing', 'held') and ${countsInstead(tx)} and ${copiesOn(tx.orgId)}`

const isOld = (tx: OrgTx) => tx.fragment`(
  (f.source_state = 'withdrawn' and f.withdrawn_at is not null and ${withdrawalsOn(tx.orgId)}::boolean)
  or (f.document_state = 'replaced' and ${statesOn(tx.orgId)}::boolean)
  or (f.valid_to is not null and ${validityOn(tx.orgId)}::boolean and f.valid_to < ${todaySql(tx)})
  or (f.superseded_by is not null and exists (select 1 from knowledge_files w where ${replacesIt(tx)})))`

/** Why the file `f` with its current version `v` needs somebody; null: nothing is the matter, or its label forbids to copy it, as somebody wanted. */
export const NEEDS = (tx: OrgTx) => tx.fragment`(case
  when f.status = 'refused' then case split_part(f.refused_reason, ':', 1) when ${PERSONAL_DATA_RULE} then 'personal_data' when ${LABEL_RULE} then null else 'secret' end
  when f.status = 'failed' or ${UPLOAD_LOST(tx)} then 'unread'
  when v.personal_data in ('held', 'listed') then 'personal_data'
  when f.status = 'ready' and ${isOld(tx)} then 'old' end)`

/** How it stands with all files of the place that the transaction's reader sees. */
export async function placeState(tx: OrgTx, projectId: string | null): Promise<KnowledgePlaceState> {
  const place = projectId === null ? tx.fragment`f.project_id is null` : tx.fragment`f.project_id = ${projectId}`
  const rows = await tx.named('knowledge.needs.count')<{ needs: KnowledgeFileNeed | null; n: number }>`
    select x.needs, count(*)::int as n from (
      select ${NEEDS(tx)} as needs, f.status from knowledge_files f join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
      where f.org_id = ${tx.orgId} and ${place} and f.status <> 'deleted'
        and (f.status <> 'ready' or v.personal_data in ('held', 'listed') or f.source_state = 'withdrawn' or f.document_state = 'replaced' or f.valid_to is not null or f.superseded_by is not null)
    ) x where x.needs is not null or x.status in ('uploading', 'processing') group by x.needs`
  const of = (needs: KnowledgeFileNeed | null) => Number(rows.find((r) => r.needs === needs)?.n ?? 0)
  return { reading: of(null), needs: { secret: of('secret'), unread: of('unread'), personal_data: of('personal_data'), old: of('old') } }
}
