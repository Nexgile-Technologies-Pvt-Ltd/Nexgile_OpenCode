/**
 * Erasing an organisation's audit log with the organisation (OPS-07's hard delete). The audit log is append-only:
 * `audit_events_guard` refuses deletes, except of the rows of the organisation that `app.erase_org_id` names in the
 * same transaction (migration 0036), so the `organizations` delete that follows can cascade to them. The chain's head
 * and anchors go here, since they hold no foreign key. Completion is then the deletion request's tombstone and the log
 * line `privacy.deletion.done`, because the organisation's own audit rows go with it.
 */
import type { Tx } from '@nexgile/db'

/** The audit log goes whole, with the organisation: with a part of it gone, the check of its chain would raise an alarm. */
export const NOT_IN_PARTS = ['audit_events'] as const

export interface ErasedAudit {
  auditEvents: number
  chainHeads: number
  anchors: number
}

/** Lets this transaction delete `orgId`'s audit rows and deletes its chain head and anchors. */
export async function eraseOrgAudit(tx: Tx, orgId: string): Promise<ErasedAudit> {
  await tx.named('audit.erase_org')`select set_config('app.erase_org_id', ${orgId}, true)`
  const events = await tx.named('audit.erase_org_count')<{ n: number }>`select count(*)::int as n from audit_events where org_id = ${orgId}`
  const heads = await tx.named('audit.erase_org_heads')`delete from audit_chain_heads where chain_id = ${orgId} returning chain_id`
  const anchors = await tx.named('audit.erase_org_anchors')`delete from audit_anchors where chain_id = ${orgId} returning seq`
  return { auditEvents: events[0]?.n ?? 0, chainHeads: heads.length, anchors: anchors.length }
}
