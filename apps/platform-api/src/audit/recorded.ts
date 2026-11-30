/**
 * Whether audit rows exist (PLT-14): jobs that must write a row once (`api_token.expired`) ask here, so no module
 * outside src/audit/ queries `audit_events` itself (the module-boundary test).
 */
import type { Tx } from '@nexgile/db'
import type { AuditAction } from './catalogue.ts'

/** The ids among `targetIds` that already have a row of `action` (in `tx`'s view: an organisation's, or the system's). */
export async function recordedTargets(tx: Tx, action: AuditAction, targetIds: readonly string[]): Promise<Set<string>> {
  if (targetIds.length === 0) return new Set()
  const rows = await tx.named('audit.recorded_targets')<{ target_id: string }>`
    select distinct target_id from audit_events where action = ${action} and target_id = any(${`{${targetIds.join(',')}}`}::text[])`
  return new Set(rows.map((r) => r.target_id))
}
