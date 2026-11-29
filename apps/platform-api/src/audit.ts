/**
 * Audit hook. The route binder records `authz.denied` for every refusal and one event per call of a route whose
 * handler names an audit action. The hook of a running service is `auditSinkHook` (audit/route-hook.ts), which writes
 * through PLT-10's `AuditSink`; `logAuditHook` below only logs (the default without a database).
 */
import type { Tx } from '@nexgile/db'
import type { Principal } from './http/context.ts'
import type { Logger } from './observability/logger.ts'
import type { AuditAction } from './audit/catalogue.ts'

/** Every audit action is an entry of PLT-10's catalogue (audit/catalogue.ts): another name does not compile. */
export type { AuditAction }

export const AUDIT_ACTION_PATTERN = /^[a-z_]+(\.[a-z_]+)+$/

export interface AuditEvent {
  action: AuditAction
  /** `denied`: the authorization rule refused; `failure`: the handler threw; `success`: it returned. */
  outcome: 'success' | 'failure' | 'denied'
  status: number
  routeId: string
  requestId: string
  principal: Principal
  clientIp: string
  /** The caller's User-Agent header, when it sent one. */
  userAgent?: string | null
  target?: Record<string, string>
  details?: Record<string, unknown>
}

export interface AuditHook {
  /** With `tx`, the row is part of that transaction (a failed write rolls it back). */
  record(event: AuditEvent, tx?: Tx): Promise<void> | void
}

function principalFields(principal: Principal): Record<string, string> {
  const fields: Record<string, string> = { principal: principal.kind }
  for (const [key, value] of Object.entries(principal)) {
    if (key !== 'kind' && typeof value === 'string') fields[`principal_${key.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}`] = value
  }
  return fields
}

/** Writes each audit event as an `audit` log line (ids only). */
export function logAuditHook(logger: Logger): AuditHook {
  return {
    record(event) {
      logger.info(`audit ${event.action} ${event.outcome}`, {
        event: 'audit',
        action: event.action,
        outcome: event.outcome,
        status: event.status,
        route: event.routeId,
        request_id: event.requestId,
        client_ip: event.clientIp,
        target: event.target,
        details: event.details,
        ...principalFields(event.principal),
      })
    },
  }
}
