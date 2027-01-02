/**
 * The audit log's routes (PLT-10 steps 8 and 9). They need `audit.read` (owners, admins and auditors), checked by the binder
 * with `authorize()`: an outsider gets 404, any other editor or viewer 403, and each refusal writes `authz.denied`.
 *
 * GET  /api/v1/orgs/:orgId/audit-events          audit.list    session or API token (scope audit:read)
 * GET  /api/v1/orgs/:orgId/audit-events/follow   audit.follow  session or API token (scope audit:read)
 * GET  /api/v1/orgs/:orgId/audit-events/things   audit.things  session or API token (scope audit:read), 120 a minute per person
 * GET  /api/v1/orgs/:orgId/activity              activity.list every member (org.read), 120 a minute per person
 * POST /api/v1/orgs/:orgId/audit-events/export   audit.export  session (CSRF) or API token (scope audit:read)
 *
 * Rate limits: the list and `audit.follow` allow 60 calls a minute each per person (an API token counts as its person until PLT-14
 * adds per-token keys) and 600 a minute each per organisation; exports 5 an hour per organisation. The organisation counts are
 * taken after authorization, from the path, so people outside the organisation cannot use up its allowance.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { callerOf, isServiceToken, memberIdOf, orgScope } from '../authz/authorize.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { decodeCursor } from '../modules/orgs/store.ts'
import { listActivity } from './activity.ts'
import { startAuditExport } from './export-stream.ts'
import { noteReader } from './overview/readers.ts'
import { auditActor } from './route-hook.ts'
import { auditFilters, followAuditEvents, listAuditEvents } from './search.ts'
import { auditMetricsFor } from './sink.ts'
import { thingsCalled } from './things.ts'

type Routes = typeof ROUTES

export const AUDIT_LIST_PER_ORG_MINUTE = 600
export const AUDIT_EXPORTS_PER_ORG_HOUR = 5

const LIST_PER_PERSON: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A question for each pause while somebody types a name. */
const THINGS_PER_PERSON: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const EXPORT_PER_PERSON: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 3600 }
const ACTIVITY_PER_PERSON: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

export function auditHandlers(deps: AppDeps): {
  'audit.list': HandlerDef<Routes['audit.list']>
  'audit.follow': HandlerDef<Routes['audit.follow']>
  'audit.things': HandlerDef<Routes['audit.things']>
  'audit.export': HandlerDef<Routes['audit.export']>
  'activity.list': HandlerDef<Routes['activity.list']>
} {
  const metrics = auditMetricsFor(deps.metrics.registry)

  /** 429 past `limit` calls of one organisation in `windowSeconds` (after authorization; see the file comment). */
  const orgQuota = async (route: string, orgId: string, limit: number, windowSeconds: number) => {
    const result = await deps.rateLimitStore.hit(`${route}:${orgId}`, limit, windowSeconds)
    if (result.allowed) return
    const retryAfter = Math.max(1, Math.ceil((result.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  const actorOf = (ctx: RequestContext) => {
    const a = auditActor(ctx.principal)
    return { type: a.actorType, id: a.actorId }
  }

  return {
    'audit.list': {
      authz: { action: 'audit.read', orgFrom: 'params.orgId' },
      rateLimit: LIST_PER_PERSON,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        const filters = auditFilters(query, new Date(deps.now()), 'query')
        await orgQuota('audit.list', tx.orgId, AUDIT_LIST_PER_ORG_MINUTE, 60)
        const page = await listAuditEvents(tx, filters, { limit: query.limit, cursor: decodeCursor(query.cursor) }, callerOf(ctx.principal)?.serviceRole)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return page
      },
    },

    'audit.follow': {
      authz: { action: 'audit.read', orgFrom: 'params.orgId' },
      rateLimit: LIST_PER_PERSON,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        await orgQuota('audit.follow', tx.orgId, AUDIT_LIST_PER_ORG_MINUTE, 60)
        const page = await followAuditEvents(tx, query)
        // so that somebody hears of it when a monitoring system stops asking (SEE-6)
        if (ctx.principal.kind === 'api_token') await noteReader(tx, ctx.principal.tokenId, new Date(deps.now()))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return page
      },
    },

    'audit.things': {
      authz: { action: 'audit.read', orgFrom: 'params.orgId' },
      rateLimit: THINGS_PER_PERSON,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        await orgQuota('audit.things', tx.orgId, AUDIT_LIST_PER_ORG_MINUTE, 60)
        const items = await thingsCalled(tx, query.q, callerOf(ctx.principal)?.serviceRole)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items }
      },
    },

    'audit.export': {
      // A streamed answer: the decision has its own transaction; the export reads in short ones of its own.
      authz: { action: 'audit.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: EXPORT_PER_PERSON,
      audit: { none: 'audit.exported is recorded by the export when the download ends (outcome failure when it stops early)' },
      async handle(ctx, { params, body }) {
        const filters = auditFilters({ from: body.from, to: body.to, ...(body.filters ?? {}) }, new Date(deps.now()), 'body')
        try {
          await orgQuota('audit.export', params.orgId, AUDIT_EXPORTS_PER_ORG_HOUR, 3600)
        } catch (err) {
          metrics.exports.inc({ format: body.format, result: 'rate_limited' })
          throw err
        }
        const out = await startAuditExport({
          db: deps.db,
          sink: deps.auditSink,
          metrics,
          log: ctx.log,
          orgId: params.orgId,
          format: body.format,
          separator: body.separator,
          timeZone: body.timeZone,
          filters,
          actor: actorOf(ctx),
          reader: { userId: memberIdOf(ctx.principal) ?? undefined, isServiceToken: isServiceToken(ctx.principal) },
          token: callerOf(ctx.principal)?.serviceRole,
          request: { ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent'), requestId: ctx.requestId },
          version: deps.config.version,
          now: deps.now,
          signal: ctx.signal,
          ...(deps.config.audit.exportMaxRows !== undefined ? { maxRows: deps.config.audit.exportMaxRows } : {}),
          ...(deps.config.audit.exportPageRows !== undefined ? { pageRows: deps.config.audit.exportPageRows } : {}),
        })
        ctx.responseHeaders.set('Content-Disposition', `attachment; filename="${out.fileName}"`)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: out.body, contentType: out.contentType }
      },
    },

    'activity.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: ACTIVITY_PER_PERSON,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        const page = await listActivity(tx, memberIdOf(ctx.principal), { workspaceId: query.workspaceId ?? null, limit: query.limit, cursor: decodeCursor(query.cursor) })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return page
      },
    },
  }
}
