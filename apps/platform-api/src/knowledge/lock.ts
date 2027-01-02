import type { OrgTx } from '@nexgile/db'

/**
 * Serialises the changes that add files or bytes, and KB-2's folder changes and filing, in the organisation (released at commit).
 * It comes before the quota's lock of the organisation's plan, never after: bytes the server stores take it as `lock` of `finishServerUpload`.
 */
export async function lockKnowledge(tx: OrgTx): Promise<void> {
  await tx.named('knowledge.lock')`select pg_advisory_xact_lock(hashtextextended(${`knowledge:${tx.orgId}`}, 0))`
}

/**
 * The same for the bytes of a file that is here (null: of a new one), whose row is held next: bytes are counted (the organisation's row of
 * `storage_usage`) after the file is held, as where a version of it goes and its bytes are given free. The other way round, a new version of a
 * file waits for who removes one of the same file, and that one for the count.
 */
export const lockKnowledgeOf = (fileId: string | null | undefined) => async (tx: OrgTx): Promise<void> => {
  await lockKnowledge(tx)
  if (fileId) await tx.named('knowledge.lock.file')`select 1 from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} for no key update`
}
