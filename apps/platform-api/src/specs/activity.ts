/**
 * Specs activity and audit (SPC-01 step 5): `recordSpecsEvent` is the one way a specs change is recorded. In the
 * transaction of the change it
 * 1. writes the project's `spec_activity` row (the project feed, and the event stream SPC-02 resumes from `id`);
 * 2. hands the same event to PLT-10's `AuditSink` (the audit log, the action from the catalogue, `details` = the
 *    activity row's `data`), so a change, its activity row and its audit row commit or roll back together.
 * Event data are ids, codes and counts (the catalogue's schema for the verb); never a name, title or document text.
 * The project's feed (`specs.activity.list`, newest first) reads the rows back.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_ROUTES } from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../audit/catalogue.ts'
import type { AuditActorType, AuditSink } from '../audit/sink.ts'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import { ApiError } from '../http/errors.ts'
import type { SpecsActor } from './authz.ts'
import { projectResource, READS } from './http.ts'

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

// ---- the project's activity feed (GET …/spec-projects/:projectId/activity) ----

const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })

export const encodeActivityCursor = (id: string) => Buffer.from(`a.${id}`, 'utf8').toString('base64url')

export function decodeActivityCursor(cursor: string | undefined): string | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,40}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^a\.([1-9][0-9]{0,18})$/.exec(text)
  if (!m) throw badCursor()
  return m[1] as string
}

/** The project's activity, newest first (by id, the order the rows were written). */
export async function listActivity(tx: OrgTx, projectId: string, page: { limit: number; cursor?: string }): Promise<{ items: ActivityEntry[]; nextCursor: string | null }> {
  const before = decodeActivityCursor(page.cursor)
  const rows = await tx.named('specs.activity.list')<ActivityEntry>`
    select id::text as id, verb, object_type as "objectType", object_id as "objectId", source, source_ref as "sourceRef",
           chain_depth as "chainDepth", actor_user_id as "actorUserId", data, at
    from spec_activity
    where org_id = ${tx.orgId} and project_id = ${projectId} and (${before}::bigint is null or id < ${before}::bigint)
    order by id desc
    limit ${page.limit + 1}`
  const more = rows.length > page.limit
  const items = rows.slice(0, page.limit)
  const last = items[items.length - 1]
  return { items, nextCursor: more && last ? encodeActivityCursor(last.id) : null }
}

/** The feed route: newest first, for everyone who can view the project. */
export function activityHandlers(): Pick<Handlers<typeof SPECS_ROUTES>, 'specs.activity.list'> {
  return {
    'specs.activity.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const page = await listActivity(orgScope(ctx).tx, params.projectId, query)
        return {
          items: page.items.map((e) => ({
            id: e.id,
            verb: e.verb,
            objectType: e.objectType,
            objectId: e.objectId,
            source: e.source,
            sourceRef: e.sourceRef,
            chainDepth: e.chainDepth,
            actorUserId: e.actorUserId,
            data: e.data,
            at: e.at.toISOString(),
          })),
          nextCursor: page.nextCursor,
        }
      },
    },
  }
}
