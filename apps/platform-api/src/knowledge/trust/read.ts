/**
 * SRC-16: how much a file counts when another one says something else. A file has its source's level (`working` without one),
 * unless a person gave it another.
 *
 * `approved` that was given to one file holds for the text the person looked at: with another version of the file, or another
 * text of the same version (`textChanged`), the file has its source's level again. So nobody who may edit a file can write
 * into what an Admin approved. The other levels stay with a new version.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeFileTrust, KnowledgeTrustLevel } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { TAG_BREAK } from '../../text-search/breaks.ts'
import { trustOn } from './switch.ts'

/** Whether what a person said of the file `f` holds. */
const HOLDS = (tx: OrgTx) => tx.fragment`(f.trust_set is not null and (f.trust_set <> 'approved' or f.trust_set_version is not distinct from f.current_version))`

/** The level of the file `f` with its source `s` (a left join). */
const LEVEL = (tx: OrgTx) => tx.fragment`case when ${HOLDS(tx)} then f.trust_set else coalesce(s.trust, 'working') end`

/** Whether the file `f` with its source `s` counts as a conversation, and the organisation is told levels (SRC-13). */
export const isConversation = (tx: OrgTx) => tx.fragment`(${trustOn(tx.orgId)}::boolean and ${LEVEL(tx)} = 'conversation')`

export interface TrustRow {
  trustLevel: KnowledgeTrustLevel
  trustOfSource: KnowledgeTrustLevel
  trustSet: KnowledgeTrustLevel | null
  trustSetHolds: boolean
  trustSetByName: string | null
  trustSetAt: Date | null
  /** The kill switch, as the row was read. */
  trustOn: boolean
}

/** The columns of a file `f` with its source `s` (a left join) that `trustJson` shows. */
export const TRUST_COLUMNS = (tx: OrgTx) => tx.fragment`
  ${LEVEL(tx)} as "trustLevel", coalesce(s.trust, 'working') as "trustOfSource", f.trust_set as "trustSet", ${HOLDS(tx)} as "trustSetHolds",
  (select u.display_name from users u where u.id = f.trust_set_by) as "trustSetByName", f.trust_set_at as "trustSetAt", ${trustOn(tx.orgId)}::boolean as "trustOn"`

export function trustJson(r: TrustRow): KnowledgeFileTrust | null {
  if (!r.trustOn) return null
  return {
    level: r.trustLevel,
    sourceLevel: r.trustOfSource,
    set: r.trustSet && r.trustSetAt ? { level: r.trustSet, personName: r.trustSetByName?.slice(0, 200) ?? null, at: r.trustSetAt.toISOString(), holds: r.trustSetHolds } : null,
  }
}

/** The levels of these files; none while the switch is off. */
export async function trustOf(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, KnowledgeTrustLevel>> {
  if (fileIds.length === 0 || !trustOn(tx.orgId)) return new Map()
  const rows = await tx.named('knowledge.trust.levels')<{ id: string; level: KnowledgeTrustLevel }>`
    select f.id, ${LEVEL(tx)} as level from knowledge_files f left join knowledge_sources s on s.id = f.source_id and s.org_id = f.org_id
    where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(fileIds)])}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.level]))
}

/** Somebody changed the text of the file without a new version of it: a note's document, a scanned page, the words for a picture. */
export async function textChanged(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.trust.text_changed')`
    update knowledge_files set trust_set_version = null where id = ${fileId} and org_id = ${tx.orgId} and trust_set = 'approved' and trust_set_version is not null`
}

/** A mark of the file's text while somebody approved it, so that whoever writes it anew sees whether it changed; null for any other file. */
export async function approvedText(tx: OrgTx, fileId: string): Promise<string | null> {
  const [row] = await tx.named('knowledge.trust.approved_text')<{ mark: string }>`
    select coalesce((select md5(replace(string_agg(c.heading_text || chr(10) || c.text, chr(10) order by c.ordinal), ${TAG_BREAK}::text, '')) from knowledge_chunks c where c.file_id = f.id and c.org_id = f.org_id), '') as mark
    from knowledge_files f where f.id = ${fileId} and f.org_id = ${tx.orgId} and f.trust_set = 'approved' and f.trust_set_version is not null`
  return row?.mark ?? null
}
