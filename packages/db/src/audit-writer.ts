/**
 * Insert-only audit rows. With a transaction the row is part of the change: a rolled-back change leaves no audit
 * row. `details` pass `redactSensitiveValues` first. PLT-10 adds the hash chain, query and export.
 */
import { isIP } from 'node:net'
import { redactSensitiveValues } from '@nexgile/shared/utils/redaction'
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
}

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
  return {
    async record(event, tx) {
      if (!AUDIT_ACTION.test(event.action)) throw new TypeError(`audit action must look like "area.verb": ${JSON.stringify(event.action)}`)
      if (!ACTOR_TYPES.has(event.actorType)) throw new TypeError(`unknown audit actor type: ${String(event.actorType)}`)
      if (!OUTCOMES.has(event.outcome)) throw new TypeError(`unknown audit outcome: ${String(event.outcome)}`)
      const orgId = event.orgId ?? tx?.orgId ?? null
      if (tx) {
        if (tx.orgId !== undefined && orgId !== tx.orgId) throw new Error(`audit ${event.action}: orgId must be the transaction's organisation`)
        return insert(tx, event, orgId)
      }
      if (orgId) return db.withOrg(orgId, (t) => insert(t, event, orgId), { name: 'audit.insert' })
      return internals(db).appTx('audit.insert', (t) => insert(t, event, null))
    },
  }
}
