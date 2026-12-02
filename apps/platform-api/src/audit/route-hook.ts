/**
 * The route binder's audit hook on top of `AuditSink` (PLT-10; it replaces PLT-02's `dbAuditHook`). The binder
 * records `authz.denied` for every refusal and, for a route that names an audit action, one event per call. On an
 * organisation route the success event is written in the route's own transaction (`tx`), so a failed audit write
 * rolls the change back; refusals and failures are written on their own (nothing changed).
 *
 * Most modules record their own events in their transaction (`audit: { none: … }` on the route) and do not go
 * through this hook; it maps a request (principal, target ids, details) to an `AuditEventInput`.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { logAuditHook, type AuditEvent, type AuditHook } from '../audit.ts'
import type { Logger } from '../observability/logger.ts'
import type { AuditActorType, AuditSink } from './sink.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The actor of an audit row: the principal kind and its id (and the organisation of a token or runner). */
export function auditActor(principal: AuditEvent['principal']): { actorType: AuditActorType; actorId: string | null; orgId: string | null } {
  const p = principal as { kind: string } & Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  switch (p.kind) {
    case 'operator':
      return { actorType: 'operator', actorId: str(p.name), orgId: null }
    case 'user':
    case 'oauth':
      // an OAuth client acts as its person (HND-06), as the consent page said
      return { actorType: 'user', actorId: str(p.userId), orgId: null }
    case 'api_token':
      return { actorType: 'api_token', actorId: str(p.tokenId), orgId: str(p.orgId) }
    case 'runner':
      return { actorType: 'runner', actorId: str(p.runnerInstanceId), orgId: str(p.orgId) }
    default:
      return { actorType: 'anonymous', actorId: null, orgId: null }
  }
}

/**
 * The organisation and target of a request's event. Inside an organisation transaction the organisation is the
 * transaction's; otherwise the caller's (API token, runner) or `target.org_id`; with neither it is a platform row.
 * The target is the first id other than `org_id` (`workspace_id` → type `workspace`), else the organisation itself.
 */
export function routeEventScope(event: Pick<AuditEvent, 'principal' | 'target'>, tx?: Tx): { orgId: string | null; target?: { type: string; id: string } } {
  const txOrg = (tx as Partial<OrgTx> | undefined)?.orgId
  const actor = auditActor(event.principal)
  const targetOrg = event.target?.org_id && UUID.test(event.target.org_id) ? event.target.org_id : null
  const orgId = txOrg ?? actor.orgId ?? targetOrg
  const entry = Object.entries(event.target ?? {}).find(([k]) => k !== 'org_id')
  if (entry) return { orgId, target: { type: entry[0].replace(/_id$/, ''), id: entry[1] } }
  if (targetOrg) return { orgId, target: { type: 'organization', id: targetOrg } }
  return { orgId }
}

/** Writes each binder event through the sink (and an `audit` log line, as PLT-01's hook did). */
export function auditSinkHook(sink: AuditSink, logger: Logger): AuditHook {
  const log = logAuditHook(logger)
  return {
    async record(event, tx) {
      await log.record(event)
      const actor = auditActor(event.principal)
      const { orgId, target } = routeEventScope(event, tx)
      await sink.record(
        {
          action: event.action,
          orgId,
          actor: { type: actor.actorType, id: actor.actorId },
          target,
          outcome: event.outcome,
          requestId: event.requestId,
          ip: event.clientIp,
          userAgent: event.userAgent ?? null,
          details: (event.details ?? {}) as never,
        },
        tx,
      )
    },
  }
}
