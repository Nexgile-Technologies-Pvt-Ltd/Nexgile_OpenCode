/**
 * Where a knowledge file's original is (SRC-1), as the search's hits, the agents' tools and their prompts say it: the
 * source's name and connection (SRC-8: with its tenant), the original's address, and whether the original is still there, or since when and why not (TRC-3). A
 * file a person added by hand has none, unless they marked it as withdrawn. An address the secret redaction changes (a signed link, a token in its query) is left out: a search's answer
 * and a prompt go further than the file's own page, which shows the address as the script gave it. SRC-9: a file whose source
 * lets us in no more says since when nobody could check it. SRC-13: a file that counts as a conversation says of which day it is.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { KnowledgeHit, KnowledgeWithdrawalReason } from '@nexgile/platform-client'
import type { SpecAgentKnowledgeOrigin } from '@nexgile/spec-model'
import { textArray } from '../modules/oauth/clients.ts'
import { notCheckedSince } from './connections/access.ts'
import { connectionAt, connectionLabel } from './connections/where.ts'
import { isConversation } from './trust/read.ts'
import { validityMarksOf } from './validity/store.ts'
import { withdrawalsOn } from './withdrawals/switch.ts'

export type KnowledgeOrigin = SpecAgentKnowledgeOrigin
type OriginFields = Pick<KnowledgeHit, 'sourceName' | 'sourceConnection' | 'sourceUrl' | 'sourceState' | 'withdrawn' | 'validity' | 'notCheckedSince' | 'saidAt'>

/** The origins of these files, by file id; a file without a source that counts is not in the answer. */
export async function originsOf(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, KnowledgeOrigin>> {
  if (fileIds.length === 0) return new Map()
  const dated = await validityMarksOf(tx, fileIds)
  const late = await notCheckedSince(tx, fileIds)
  const rows = await tx.named('knowledge.files.origins')<{ fileId: string; name: string | null; connectionName: string | null; connectionAt: string | null; url: string | null; gone: boolean; at: Date | null; reason: KnowledgeWithdrawalReason | null; saidAt: Date | null }>`
    select f.id as "fileId", s.name, c.name as "connectionName", ${connectionAt(tx)} as "connectionAt", f.source_url as url, coalesce(f.source_state = 'withdrawn', false) as gone, case when ${withdrawalsOn(tx.orgId)} then f.withdrawn_at end as at, f.withdrawn_reason as reason,
      case when ${isConversation(tx)} then v.source_modified_at end as "saidAt"
    from knowledge_files f left join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
      left join knowledge_connections c on c.org_id = s.org_id and c.id = s.connection_id
      left join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(fileIds)])}::uuid[]) and (s.id is not null or (v.source_modified_at is not null and ${isConversation(tx)}) or (f.source_state = 'withdrawn' and ${withdrawalsOn(tx.orgId)}) or f.id = any(${textArray([...dated.keys(), ...late.keys()])}::uuid[]))`
  return new Map(
    rows.map((r) => {
      const url = r.url !== null && redactSecretsInText(r.url) === r.url ? r.url : null
      const validity = dated.get(r.fileId)
      const since = late.get(r.fileId)
      const connection = connectionLabel(r.connectionName, r.connectionAt)
      return [r.fileId, { name: r.name, ...(connection === null ? {} : { connection }), url, withdrawn: r.gone && r.at ? { at: r.at.toISOString(), reason: r.reason } : r.gone, ...(validity ? { validity } : {}), ...(since ? { notCheckedSince: since.toISOString() } : {}), ...(r.saidAt ? { saidAt: r.saidAt.toISOString() } : {}) }] as const
    }),
  )
}

/** An origin as a hit and the agents' tools answer it; nothing for a file without one. */
export function originFields(origin: KnowledgeOrigin | null | undefined): OriginFields {
  if (!origin) return {}
  const { name, connection, url, withdrawn, validity, notCheckedSince: since, saidAt } = origin
  return { ...(name === null ? {} : { sourceName: name, ...(connection === undefined ? {} : { sourceConnection: connection }), ...(url !== null ? { sourceUrl: url } : {}), sourceState: withdrawn ? ('withdrawn' as const) : ('current' as const) }), ...(typeof withdrawn === 'object' ? { withdrawn } : {}), ...(validity ? { validity } : {}), ...(since ? { notCheckedSince: since } : {}), ...(saidAt ? { saidAt } : {}) }
}

/** The origin a hit or an answer names, as `knowledgeOriginLine` says it. */
export function originOfHit(hit: OriginFields): KnowledgeOrigin | null {
  if (hit.sourceName === undefined && !hit.withdrawn && !hit.validity && !hit.saidAt) return null
  return { name: hit.sourceName ?? null, ...(hit.sourceConnection === undefined ? {} : { connection: hit.sourceConnection }), url: hit.sourceUrl ?? null, withdrawn: hit.withdrawn ?? hit.sourceState === 'withdrawn', ...(hit.validity ? { validity: hit.validity } : {}), ...(hit.notCheckedSince ? { notCheckedSince: hit.notCheckedSince } : {}), ...(hit.saidAt ? { saidAt: hit.saidAt } : {}) }
}
