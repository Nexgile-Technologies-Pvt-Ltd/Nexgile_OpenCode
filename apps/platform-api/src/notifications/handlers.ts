/**
 * The in-app notification routes (PLT-12 step 11): the signed-in person's own inbox and switches, session only (a
 * page of the web app), CSRF on writes. Reads 120 a minute per person, writes 60. WEB-15 adds the reset of one
 * organisation's switches (`me.notificationPreferences.reset`).
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { isClosed } from '../modules/installation/gate.ts'
import { heldBackAddressOf, unsuppressIn } from './email/suppressions.ts'
import { checkPreferenceItems, decodeListCursor, encodeListCursor, Inbox, itemJson } from './inbox.ts'
import type { PreferenceRow } from './preferences.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** An address that takes nothing is not asked again and again: each email that comes back counts against all that we send. */
const EMAIL_AGAIN: RateLimitRule = { key: 'user', limit: 3, windowSeconds: 86_400 }
/** New streams (the open ones are limited to 5 a person by the stream hub). */
const STREAMS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'

function userOf(ctx: RequestContext): string {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}

const prefJson = (p: PreferenceRow) => ({ orgId: p.orgId, type: p.type, channel: p.channel, enabled: p.enabled })

/** Somebody turns an email on: they want emails again, also when they had said once that they want none. */
export async function resubscribe(deps: Pick<AppDeps, 'db' | 'auditSink'>, userId: string): Promise<void> {
  await deps.db.system(
    'email.send',
    async (tx) => {
      const [person] = await tx.named('notifications.person_address')<{ primary_email: string | null }>`select primary_email::text as primary_email from users where id = ${userId}`
      if (person?.primary_email) await unsuppressIn(tx, deps.auditSink, person.primary_email, 'preferences', { type: 'user', id: userId }, 'unsubscribed_all')
    },
    { name: 'notifications.resubscribe' },
  )
}

export function notificationHandlers(deps: AppDeps): {
  'me.notifications.list': HandlerDef<Routes['me.notifications.list']>
  'me.notifications.unreadCount': HandlerDef<Routes['me.notifications.unreadCount']>
  'me.notifications.read': HandlerDef<Routes['me.notifications.read']>
  'me.notifications.archive': HandlerDef<Routes['me.notifications.archive']>
  'me.notificationPreferences.get': HandlerDef<Routes['me.notificationPreferences.get']>
  'me.notificationPreferences.put': HandlerDef<Routes['me.notificationPreferences.put']>
  'me.notificationPreferences.reset': HandlerDef<Routes['me.notificationPreferences.reset']>
  'me.notificationPreferences.emailAgain': HandlerDef<Routes['me.notificationPreferences.emailAgain']>
  'me.notifications.stream': HandlerDef<Routes['me.notifications.stream']>
} {
  const inbox = new Inbox(deps.db, deps.push.queue)
  const preferencesJson = async (userId: string) => {
    const heldBackAddress = await heldBackAddressOf(deps.db, userId)
    return { items: (await inbox.preferences(userId)).map(prefJson), fixed: await inbox.fixed(userId), ...(isClosed('mail') && { emailIsOff: true as const }), ...(heldBackAddress !== null && { heldBackAddress }) }
  }
  const now = () => new Date(deps.now())
  /** CTL-4: the inbox is the person's, and shows nothing of an organisation that they cannot reach from where they are. */
  const hidden = (ctx: Pick<RequestContext, 'principal'>) => deps.addressLists.outsideOf(ctx.principal)

  return {
    'me.notifications.list': {
      authz: signedIn,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const cursor = decodeListCursor(query.cursor)
        if (query.cursor && !cursor) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'Not a cursor of this list.' }] })
        const page = await inbox.list(userOf(ctx), { limit: query.limit, cursor, unreadOnly: query.unreadOnly === 'true', hidden: hidden(ctx), ...(query.orgId ? { orgId: query.orgId } : {}) })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const isHeldBack = cursor === null && (await heldBackAddressOf(deps.db, userOf(ctx))) !== null
        return { items: page.items.map(itemJson), nextCursor: page.nextCursor ? encodeListCursor(page.nextCursor) : null, ...(isHeldBack && { emailIsHeldBack: true as const }) }
      },
    },

    'me.notifications.unreadCount': {
      authz: signedIn,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { count: await inbox.unreadCount(userOf(ctx), query.orgId, hidden(ctx)) }
      },
    },

    'me.notifications.read': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: "marks the person's own notifications read" },
      async handle(ctx, { body }) {
        const sel = { ...(body.ids ? { ids: body.ids } : {}), ...(body.all ? { all: true } : {}), ...(body.orgId ? { orgId: body.orgId } : {}) }
        return { updated: await inbox.markRead(userOf(ctx), sel, now(), hidden(ctx)) }
      },
    },

    'me.notifications.archive': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: "archives one of the person's own notifications" },
      async handle(ctx, { params }) {
        if (!(await inbox.archive(userOf(ctx), params.id, now(), hidden(ctx)))) throw new ApiError('not_found')
        return { archived: true }
      },
    },

    'me.notificationPreferences.get': {
      authz: signedIn,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return preferencesJson(userOf(ctx))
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
        // Turning an email back on lifts an "unsubscribe from every email" of the person's address.
        if (body.items.some((i) => i.channel === 'email' && i.enabled)) {
          await resubscribe(deps, userId)
        }
        return preferencesJson(userId)
      },
    },

    // WEB-15's "Reset to my default": the organisation follows the person's switches for every organisation again.
    'me.notificationPreferences.reset': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: 'recorded as notification.preferences_changed in the transaction of the change' },
      async handle(ctx, { query }) {
        const userId = userOf(ctx)
        const removed = await inbox.resetPreferences(userId, query.orgId, async (tx, orgId, changed) => {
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
        if (removed === null) throw new ApiError('not_found')
        return preferencesJson(userId)
      },
    },

    'me.notificationPreferences.emailAgain': {
      authz: signedIn,
      rateLimit: EMAIL_AGAIN,
      audit: { none: 'recorded as email.unsuppressed, on the chain of the platform, when the address was held back' },
      async handle(ctx) {
        const userId = userOf(ctx)
        await deps.db.system('email.send', async (tx) => {
          const [person] = await tx.named('notifications.person_address')<{ primary_email: string | null }>`select primary_email::text as primary_email from users where id = ${userId}`
          if (person?.primary_email) await unsuppressIn(tx, deps.auditSink, person.primary_email, 'preferences', { type: 'user', id: userId })
        }, { name: 'notifications.email_again' })
        return preferencesJson(userId)
      },
    },

    'me.notifications.stream': {
      authz: signedIn,
      rateLimit: STREAMS,
      audit: null,
      async handle(ctx, { query }) {
        return { body: await deps.notificationStreams.stream(userOf(ctx), ctx.headers.get('last-event-id'), ctx.signal, () => hidden(ctx), query.page) }
      },
    },
  }
}
