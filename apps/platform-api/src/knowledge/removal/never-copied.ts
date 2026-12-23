/**
 * SRC-19: originals that were deleted for legal reasons never come back: no sync copies them, through whichever source of
 * the organisation, and no script can push them again.
 *
 * What is kept is a digest of the original's id, because an id can be a path with a name in it. An id means something in
 * its system only (page 65541 is in every Confluence), so the system's digest stands beside it: the tenant or the address
 * of the connection, or the source of a script. When the connection was removed before, nobody knows the system any more:
 * then the id counts for every system of that kind, since bringing the file back would be worse than leaving one out.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { API_SOURCE } from '../source-kind.ts'

/** The source an original belongs to, as far as its ids go. */
export interface OriginalSystem {
  kind: string
  /** Null: not known any more. */
  system: string | null
}

const digest = (...parts: readonly string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const systemKey = (orgId: string, of: OriginalSystem) => (of.system === null ? null : digest(orgId, of.kind, 'system', of.system.toLowerCase()))
const originalKey = (orgId: string, of: OriginalSystem, externalId: string) => digest(orgId, of.kind, 'original', externalId)

/** The system of a source's originals. */
export async function systemOf(tx: OrgTx, sourceId: string): Promise<OriginalSystem | null> {
  const [row] = await tx.named('knowledge.never_copied.system')<{ kind: string; system: string | null }>`
    select s.kind, case when s.kind = ${API_SOURCE} then s.id::text else coalesce(c.config ->> 'tenant', c.config ->> 'address') end as system
    from knowledge_sources s left join knowledge_connections c on c.id = s.connection_id and c.org_id = s.org_id
    where s.id = ${sourceId} and s.org_id = ${tx.orgId}`
  return row ?? null
}

export async function neverCopyAgain(tx: OrgTx, of: OriginalSystem, externalId: string, removalId: string): Promise<void> {
  await tx.named('knowledge.never_copied.add')`
    insert into knowledge_never_copied (org_id, original_key, system_key, removal_id)
    values (${tx.orgId}, ${originalKey(tx.orgId, of, externalId)}, ${systemKey(tx.orgId, of)}, ${removalId})
    on conflict (org_id, original_key, system_key) do nothing`
}

/** Which of these originals of the source must not be copied. */
export const neverCopied = (tx: OrgTx, sourceId: string, externalIds: readonly string[]): Promise<Set<string>> => neverCopiedFrom(tx, () => systemOf(tx, sourceId), externalIds)

/** The same before there is a source. */
export async function neverCopiedFrom(tx: OrgTx, system: () => OriginalSystem | null | Promise<OriginalSystem | null>, externalIds: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>()
  if (externalIds.length === 0) return out
  const [any] = await tx.named('knowledge.never_copied.any')`select 1 from knowledge_never_copied where org_id = ${tx.orgId} limit 1`
  const of = any && (await system())
  if (!of) return out
  const byKey = new Map(externalIds.map((id) => [originalKey(tx.orgId, of, id), id]))
  const rows = await tx.named('knowledge.never_copied.find')<{ key: string }>`
    select original_key as key from knowledge_never_copied
    where org_id = ${tx.orgId} and original_key in (select jsonb_array_elements_text((${{ keys: [...byKey.keys()] }}::jsonb) -> 'keys'))
      and (system_key is null or ${systemKey(tx.orgId, of)}::text is null or system_key = ${systemKey(tx.orgId, of)}::text)`
  for (const row of rows) out.add(byKey.get(row.key)!)
  return out
}
