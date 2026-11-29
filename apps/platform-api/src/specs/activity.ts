/**
 * Specs activity and audit (SPC-01 step 5): `recordSpecsEvent` is the one way a specs change is recorded. In the
 * transaction of the change it
 * 1. writes the project's `spec_activity` row (the project feed, and the event stream SPC-02 resumes from `id`);
 * 2. hands the same event to PLT-10's `AuditSink` (the audit log, the action from the catalogue, `details` = the
 *    activity row's `data`), so a change, its activity row and its audit row commit or roll back together.
 * Event data are ids, codes and counts (the catalogue's schema for the verb); never a name, title or document text.
 */
import type { OrgTx } from '@nexgile/db'
import type { AuditAction, AuditDetailsOf } from '../audit/catalogue.ts'
import type { AuditActorType, AuditSink } from '../audit/sink.ts'
import type { SpecsActor } from './authz.ts'

/** Every specs verb is an audit action of the catalogue (src/audit/catalogue.ts). */
export type SpecsVerb = Extract<AuditAction, `specs.${string}`>

export type SpecsEventSource = SpecsActor['source'] | 'github' | 'system'

/** The request that made the change, for the audit row (absent for jobs and seeds). */
export interface SpecsRequestMeta {
  requestId?: string | null
  ip?: string | null
  userAgent?: string | null
}

export interface SpecsEvent<V extends SpecsVerb = SpecsVerb> {
  projectId: string
  verb: V
  objectType: string
  objectId: string
  /** The spec the event is about, so purging the spec removes its activity. */
  specId?: string
  documentId?: string
  source: SpecsEventSource
  /** The person the change acts for; null for `system` and `github` events. */
  actorUserId?: string | null
  sourceRef?: string
  chainDepth?: number
  data: AuditDetailsOf<V>
  meta?: SpecsRequestMeta
}

/** One `spec_activity` row as the API answers it (`ActivityEntry`). */
export interface ActivityEntry {
  id: string
  verb: string
  objectType: string
  objectId: string
  source: SpecsEventSource
  sourceRef: string | null
  chainDepth: number
  actorUserId: string | null
  data: Record<string, unknown>
  at: Date
}

/** The audit actor of an event: a person (directly, or through an agent, automation or MCP client), a token, GitHub or the system. */
export function auditActorOf(source: SpecsEventSource, actorUserId: string | null | undefined): { type: AuditActorType; id: string | null } {
  switch (source) {
    case 'person':
    case 'agent':
    case 'automation':
    case 'mcp':
      return { type: 'user', id: actorUserId ?? null }
    case 'api':
      return { type: 'api_token', id: actorUserId ?? null }
    case 'github':
      return { type: 'webhook', id: 'github' }
    case 'system':
      return { type: 'system', id: 'specs' }
  }
}

/** The event's actor fields from a `SpecsActor`. */
export function eventActor(actor: SpecsActor): Pick<SpecsEvent, 'source' | 'actorUserId' | 'sourceRef' | 'chainDepth'> {
  return {
    source: actor.source,
    actorUserId: actor.userId,
    ...(actor.sourceRef ? { sourceRef: actor.sourceRef.slice(0, 200) } : {}),
    ...(actor.chainDepth ? { chainDepth: actor.chainDepth } : {}),
  }
}

/**
 * Record a specs change in `tx`: the activity row and the audit row. Returns the activity entry. Throws (and so
 * fails the change) when either write fails.
 */
export async function recordSpecsEvent<V extends SpecsVerb>(tx: OrgTx, audit: AuditSink, event: SpecsEvent<V>): Promise<ActivityEntry> {
  const actorUserId = event.actorUserId ?? null
  const sourceRef = event.sourceRef ?? null
  const chainDepth = Math.max(0, Math.min(100, Math.trunc(event.chainDepth ?? 0)))
  const data = event.data as Record<string, unknown>
  const rows = await tx.named('specs.activity.insert')<{ id: string; at: Date }>`
    insert into spec_activity (org_id, project_id, actor_user_id, source, source_ref, chain_depth, verb, object_type, object_id, spec_id, data)
    values (${tx.orgId}, ${event.projectId}, ${actorUserId}::uuid, ${event.source}, ${sourceRef}, ${chainDepth}, ${event.verb}, ${event.objectType}, ${event.objectId}, ${event.specId ?? null}::uuid, ${data}::jsonb)
    returning id::text as id, at`
  const row = rows[0]
  if (!row) throw new Error('specs activity: the insert returned no row')
  await audit.record(
    {
      action: event.verb,
      orgId: tx.orgId,
      actor: auditActorOf(event.source, actorUserId),
      target: { type: event.objectType, id: event.objectId },
      outcome: 'success',
      details: event.data,
      requestId: event.meta?.requestId ?? null,
      ip: event.meta?.ip ?? null,
      userAgent: event.meta?.userAgent ?? null,
    },
    tx,
  )
  return {
    id: row.id,
    verb: event.verb,
    objectType: event.objectType,
    objectId: event.objectId,
    source: event.source,
    sourceRef,
    chainDepth,
    actorUserId,
    data,
    at: row.at,
  }
}
