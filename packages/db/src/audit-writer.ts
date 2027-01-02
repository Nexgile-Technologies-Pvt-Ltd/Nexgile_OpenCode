/**
 * Insert-only audit rows. With a transaction the row is part of the change: a rolled-back change leaves no audit
 * row. `details` pass `redactSensitiveValues` first. PLT-10 adds the hash chain, query and export.
 */
import { isIP } from 'node:net'
import { redactSensitiveValues } from '@nexgile/redaction'
import type { Db, Tx } from './db.ts'
import { internals } from './internal.ts'

export type AuditActorType = 'user' | 'api_token' | 'runner' | 'system' | 'webhook' | 'anonymous' | 'operator'
export type AuditOutcome = 'success' | 'denied' | 'failure'

export interface AuditEventInput {
  /** Null for platform events (no organisation). */
  orgId?: string | null
  actorType: AuditActorType
  actorId?: string | null
  action: string
  targetType?: string | null
  targetId?: string | null
  outcome: AuditOutcome
  requestId?: string | null
  ip?: string | null
  userAgent?: string | null
  details?: Record<string, unknown>
}

export const AUDIT_ACTION = /^[a-z_]+(\.[a-z_]+)+$/
const ACTOR_TYPES = new Set<AuditActorType>(['user', 'api_token', 'runner', 'system', 'webhook', 'anonymous', 'operator'])
const OUTCOMES = new Set<AuditOutcome>(['success', 'denied', 'failure'])

function cap(value: string | null | undefined, max: number): string | null {
  if (value === undefined || value === null) return null
  return value.length > max ? value.slice(0, max) : value
}

/** A valid inet value or null (an unknown or malformed address is not stored). An IPv6 zone (`%eth0`) is dropped. */
export function inetOrNull(ip: string | null | undefined): string | null {
  if (!ip || ip.length > 64) return null
  const bare = ip.includes(':') ? ip.replace(/%[0-9A-Za-z._-]+$/, '') : ip
  return isIP(bare) ? bare : null
}

export interface AuditWriter {
  record(event: AuditEventInput, tx?: Tx & { orgId?: string }): Promise<string>
  /** The same rows as `record` for each of them, in this order, with one statement for a thousand. */
  recordAll(events: readonly AuditEventInput[], tx: Tx & { orgId?: string }): Promise<string[]>
}

const ROWS_AT_ONCE = 1_000

export function createAuditWriter(db: Db): AuditWriter {
  const insert = async (tx: Tx, e: AuditEventInput, orgId: string | null): Promise<string> => {
    const id = Bun.randomUUIDv7()
    const details = redactSensitiveValues(e.details ?? {})
    await tx.named('audit.insert')`
      insert into audit_events (id, org_id, actor_type, actor_id, action, target_type, target_id, outcome, request_id, ip, user_agent, details)
      values (${id}, ${orgId}, ${e.actorType}, ${cap(e.actorId, 200)}, ${e.action}, ${cap(e.targetType, 100)}, ${cap(e.targetId, 200)},
        ${e.outcome}, ${cap(e.requestId, 64)}, ${inetOrNull(e.ip)}::inet, ${cap(e.userAgent, 512)}, ${details}::jsonb)`
    return id
  }
  /** Throws for an event that cannot be written; answers whose log it belongs to. */
  const orgOf = (event: AuditEventInput, tx: { orgId?: string } | undefined): string | null => {
    if (!AUDIT_ACTION.test(event.action)) throw new TypeError(`audit action must look like "area.verb": ${JSON.stringify(event.action)}`)
    if (!ACTOR_TYPES.has(event.actorType)) throw new TypeError(`unknown audit actor type: ${String(event.actorType)}`)
    if (!OUTCOMES.has(event.outcome)) throw new TypeError(`unknown audit outcome: ${String(event.outcome)}`)
    const orgId = event.orgId ?? tx?.orgId ?? null
    if (tx?.orgId !== undefined && orgId !== tx.orgId) throw new Error(`audit ${event.action}: orgId must be the transaction's organisation`)
    return orgId
  }
  return {
    async recordAll(events, tx) {
      const rows = events.map((e) => ({
        id: Bun.randomUUIDv7(), org_id: orgOf(e, tx), actor_type: e.actorType, actor_id: cap(e.actorId, 200), action: e.action, target_type: cap(e.targetType, 100), target_id: cap(e.targetId, 200),
        outcome: e.outcome, request_id: cap(e.requestId, 64), ip: inetOrNull(e.ip), user_agent: cap(e.userAgent, 512), details: redactSensitiveValues(e.details ?? {}),
      }))
      for (let at = 0; at < rows.length; at += ROWS_AT_ONCE) {
        await tx.named('audit.insert_all')`
          insert into audit_events (id, org_id, actor_type, actor_id, action, target_type, target_id, outcome, request_id, ip, user_agent, details)
          select id, org_id, actor_type, actor_id, action, target_type, target_id, outcome, request_id, ip, user_agent, details
          from jsonb_to_recordset(${JSON.stringify(rows.slice(at, at + ROWS_AT_ONCE))}::text::jsonb) as e(
            id uuid, org_id uuid, actor_type text, actor_id text, action text, target_type text, target_id text, outcome text, request_id text, ip inet, user_agent text, details jsonb)`
      }
      return rows.map((r) => r.id)
    },
    async record(event, tx) {
      const orgId = orgOf(event, tx)
      if (tx) return insert(tx, event, orgId)
      if (orgId) return db.withOrg(orgId, (t) => insert(t, event, orgId), { name: 'audit.insert' })
      return internals(db).appTx('audit.insert', (t) => insert(t, event, null))
    },
  }
}
