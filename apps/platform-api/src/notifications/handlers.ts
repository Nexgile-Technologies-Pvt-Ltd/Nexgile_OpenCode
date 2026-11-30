/**
 * The in-app notification routes (PLT-12 step 11): the signed-in person's own inbox and switches, session only (a
 * page of the web app), CSRF on writes. Reads 120 a minute per person, writes 60.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { checkPreferenceItems, decodeListCursor, encodeListCursor, Inbox, type NotificationItem } from './inbox.ts'
import type { PreferenceRow } from './preferences.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'

function userOf(ctx: RequestContext): string {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}

const json = (i: NotificationItem) => ({
  id: i.id,
  orgId: i.orgId,
  type: i.type,
  createdAt: i.createdAt.toISOString(),
  readAt: i.readAt ? i.readAt.toISOString() : null,
  actor: i.actor,
  resource: i.resource,
  payload: i.payload,
})

const prefJson = (p: PreferenceRow) => ({ orgId: p.orgId, type: p.type, channel: p.channel, enabled: p.enabled })

export function notificationHandlers(deps: AppDeps): {
  'me.notifications.list': HandlerDef<Routes['me.notifications.list']>
  'me.notifications.unreadCount': HandlerDef<Routes['me.notifications.unreadCount']>
  'me.notifications.read': HandlerDef<Routes['me.notifications.read']>
  'me.notifications.archive': HandlerDef<Routes['me.notifications.archive']>
  'me.notificationPreferences.get': HandlerDef<Routes['me.notificationPreferences.get']>
  'me.notificationPreferences.put': HandlerDef<Routes['me.notificationPreferences.put']>
} {
  const inbox = new Inbox(deps.db)
  const now = () => new Date(deps.now())

  return {
    'me.notifications.list': {
      authz: signedIn,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const cursor = decodeListCursor(query.cursor)
        if (query.cursor && !cursor) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'Not a cursor of this list.' }] })
        const page = await inbox.list(userOf(ctx), { limit: query.limit, cursor, unreadOnly: query.unreadOnly === 'true', ...(query.orgId ? { orgId: query.orgId } : {}) })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: page.items.map(json), nextCursor: page.nextCursor ? encodeListCursor(page.nextCursor) : null }
      },
    },

    'me.notifications.unreadCount': {
      authz: signedIn,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { count: await inbox.unreadCount(userOf(ctx), query.orgId) }
      },
    },

    'me.notifications.read': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: "marks the person's own notifications read" },
      async handle(ctx, { body }) {
        const sel = { ...(body.ids ? { ids: body.ids } : {}), ...(body.all ? { all: true } : {}), ...(body.orgId ? { orgId: body.orgId } : {}) }
        return { updated: await inbox.markRead(userOf(ctx), sel, now()) }
      },
    },

    'me.notifications.archive': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: "archives one of the person's own notifications" },
      async handle(ctx, { params }) {
        if (!(await inbox.archive(userOf(ctx), params.id, now()))) throw new ApiError('not_found')
        return { archived: true }
      },
    },

    'me.notificationPreferences.get': {
      authz: signedIn,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: (await inbox.preferences(userOf(ctx))).map(prefJson) }
      },
    },

    'me.notificationPreferences.put': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: 'recorded as notification.preferences_changed in the transaction of each change' },
      async handle(ctx, { body }) {
        const userId = userOf(ctx)
        const problems = checkPreferenceItems(body.items)
        if (problems.length > 0) throw new ApiError('validation_failed', undefined, { details: problems })
        const r = await inbox.setPreferences(userId, body.items, now(), async (tx, orgId, changed) => {
          await deps.auditSink.record(
            {
              action: 'notification.preferences_changed',
              orgId,
              actor: { type: 'user', id: userId },
              target: { type: 'user', id: userId },
              outcome: 'success',
              details: { changes: changed.map((c) => ({ type: c.type, channel: c.channel, enabled: c.enabled })) },
              requestId: ctx.requestId,
              ip: ctx.clientIp,
              userAgent: ctx.headers.get('user-agent'),
            },
            tx,
          )
        })
        // Another organisation's id is the same as one that does not exist.
        if (r.notMember.length > 0) throw new ApiError('not_found')
        return { items: (await inbox.preferences(userId)).map(prefJson) }
      },
    },
  }
}
