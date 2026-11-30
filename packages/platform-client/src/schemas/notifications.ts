/**
 * A person's notifications (PLT-12 step 11): the in-app inbox across their organisations, and their switches per type
 * and channel. Every route is the signed-in person's own (`scope: 'user'`, session only, CSRF on writes); leaving an
 * organisation hides its notifications.
 *
 * GET  /api/v1/me/notifications                  me.notifications.list           ?orgId&unreadOnly&limit&cursor
 * GET  /api/v1/me/notifications/unread-count     me.notifications.unreadCount    ?orgId → { count } (at most 1000)
 * POST /api/v1/me/notifications/read             me.notifications.read           { ids? (≤ 100) | all, orgId? }
 * POST /api/v1/me/notifications/:id/archive      me.notifications.archive
 * GET  /api/v1/me/notification-preferences       me.notificationPreferences.get
 * PUT  /api/v1/me/notification-preferences       me.notificationPreferences.put  { items }; email of a mandatory type cannot be turned off
 *
 * `NOTIFICATION_TYPES_PUBLIC` (notification-types.generated.ts) lists every type with its defaults, so clients keep
 * no copy of the catalogue.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'

export { NOTIFICATION_TYPES_PUBLIC } from './notification-types.generated.ts'
export type { PublicNotificationTypeEntry } from './notification-types.generated.ts'

/** A type of the catalogue (`thread.needs_you`, `member.joined`, …). */
export const NotificationTypeName = z.string().regex(/^[a-z_]+(\.[a-z_]+)+$/).max(100)
export const NotificationChannelSchema = z.enum(['in_app', 'email'])

export const NotificationItem = z.strictObject({
  id: Id,
  orgId: Id,
  type: NotificationTypeName,
  createdAt: Timestamp,
  readAt: Timestamp.nullable(),
  /** Who caused it, with the name they had then (null for the system and the runner). */
  actor: z.strictObject({ id: Id, displayName: z.string().max(200).nullable() }).nullable(),
  /** What it is about, for the link (`workspace`, …). */
  resource: z.strictObject({ type: z.string().max(64), id: z.string().max(200) }).nullable(),
  /** The type's payload (ids and short display values; its schema is the type's). */
  payload: z.record(z.string().max(100), z.unknown()),
})
export type NotificationItem = z.infer<typeof NotificationItem>

export const NotificationListQuery = PageQuery.extend({
  orgId: Id.optional(),
  unreadOnly: z.enum(['true', 'false']).optional(),
})

export const NotificationPreference = z.strictObject({
  /** Null: the person's switch for every organisation. */
  orgId: Id.nullable(),
  type: NotificationTypeName,
  channel: NotificationChannelSchema,
  enabled: z.boolean(),
})
export type NotificationPreference = z.infer<typeof NotificationPreference>

export const NotificationPreferences = z.strictObject({ items: z.array(NotificationPreference).max(1000) })

export const NOTIFICATION_ROUTES = {
  'me.notifications.list': defineRoute({
    id: 'me.notifications.list',
    method: 'GET',
    path: '/api/v1/me/notifications',
    query: NotificationListQuery,
    response: Page(NotificationItem),
    auth: 'session',
    scope: 'user',
  }),
  'me.notifications.unreadCount': defineRoute({
    id: 'me.notifications.unreadCount',
    method: 'GET',
    path: '/api/v1/me/notifications/unread-count',
    query: z.strictObject({ orgId: Id.optional() }),
    response: z.strictObject({ count: z.number().int().min(0).max(1000) }),
    auth: 'session',
    scope: 'user',
  }),
  'me.notifications.read': defineRoute({
    id: 'me.notifications.read',
    method: 'POST',
    path: '/api/v1/me/notifications/read',
    body: z
      .strictObject({ ids: z.array(Id).min(1).max(100).optional(), all: z.literal(true).optional(), orgId: Id.optional() })
      .refine((b) => (b.ids !== undefined) !== (b.all !== undefined), { message: 'Give either ids or all.' }),
    response: z.strictObject({ updated: z.number().int().min(0) }),
    auth: 'session',
    scope: 'user',
  }),
  'me.notifications.archive': defineRoute({
    id: 'me.notifications.archive',
    method: 'POST',
    path: '/api/v1/me/notifications/:id/archive',
    params: z.strictObject({ id: Id }),
    response: z.strictObject({ archived: z.literal(true) }),
    auth: 'session',
    scope: 'user',
  }),
  'me.notificationPreferences.get': defineRoute({
    id: 'me.notificationPreferences.get',
    method: 'GET',
    path: '/api/v1/me/notification-preferences',
    response: NotificationPreferences,
    auth: 'session',
    scope: 'user',
  }),
  'me.notificationPreferences.put': defineRoute({
    id: 'me.notificationPreferences.put',
    method: 'PUT',
    path: '/api/v1/me/notification-preferences',
    body: z.strictObject({ items: z.array(NotificationPreference).min(1).max(200) }),
    response: NotificationPreferences,
    auth: 'session',
    scope: 'user',
  }),
} as const
