/**
 * Audit hook. The route binder records one event after each call of a route whose handler names an audit action.
 * PLT-10 replaces the log-only hook below with its AuditSink (and narrows `AuditAction` to its catalogue).
 */
import type { Principal } from './http/context.ts'
import type { Logger } from './observability/logger.ts'

/** `<area>.<verb>`, for example `orgs.create`. PLT-10 narrows this to its catalogue. */
export type AuditAction = string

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
  target?: Record<string, string>
  details?: Record<string, unknown>
}

export interface AuditHook {
  record(event: AuditEvent): Promise<void> | void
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
