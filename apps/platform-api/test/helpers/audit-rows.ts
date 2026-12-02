/**
 * Audit rows for integration tests that live under `src/` (the module-boundary test keeps the table's name inside
 * `src/audit/`): an organisation's rows of one action, or the platform chain's (organisation null).
 */
import type { SQL } from 'bun'

export interface AuditRow {
  org_id: string | null
  action: string
  actor_type: string
  actor_id: string | null
  target_type: string | null
  target_id: string | null
  details: Record<string, unknown>
}

export async function auditRows(admin: SQL, orgId: string | null, action: string): Promise<AuditRow[]> {
  return (await admin`
    select org_id, action, actor_type, actor_id, target_type, target_id, details from audit_events
    where org_id is not distinct from ${orgId}::uuid and action = ${action} order by occurred_at, id`) as AuditRow[]
}

/** How many audit rows an organisation still has, and whether its chain head is still there. */
export async function auditLeft(admin: SQL, orgId: string): Promise<{ rows: number; heads: number; anchors: number }> {
  const [r] = (await admin`
    select (select count(*)::int from audit_events where org_id = ${orgId}) as rows,
      (select count(*)::int from audit_chain_heads where chain_id = ${orgId}) as heads,
      (select count(*)::int from audit_anchors where chain_id = ${orgId}) as anchors`) as Array<{ rows: number; heads: number; anchors: number }>
  return r!
}
