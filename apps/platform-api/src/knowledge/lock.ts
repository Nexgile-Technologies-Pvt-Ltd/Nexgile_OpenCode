import type { OrgTx } from '@nexgile/db'

/**
 * Serialises the changes that add files or bytes, and KB-2's folder changes and filing, in the organisation (released at commit).
 * It comes before the quota's lock of the organisation's plan, never after: bytes the server stores take it as `lock` of `finishServerUpload`.
 */
export async function lockKnowledge(tx: OrgTx): Promise<void> {
  await tx.named('knowledge.lock')`select pg_advisory_xact_lock(hashtextextended(${`knowledge:${tx.orgId}`}, 0))`
}
