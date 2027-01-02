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
 * PUT  /api/v1/me/notification-preferences       me.notificationPreferences.put  { items }; email of a mandatory type cannot be turned off, and `push` (push.ts) is there for the types with a kind of it
 * DELETE /api/v1/me/notification-preferences?orgId  me.notificationPreferences.reset  the organisation's rows go: it follows the person's setting for every organisation again (WEB-15)
 * POST /api/v1/me/notification-preferences/email-again  me.notificationPreferences.emailAgain  emails go to the person's address again, after one came back
 * GET  /api/v1/me/notifications/stream           me.notifications.stream         Server-Sent Events: notification, unread, resync
 *
 * One-click unsubscribe (step 10, RFC 8058), public: the signed token `t` says who and what.
 *
 * POST /api/v1/notifications/unsubscribe?t=…       notifications.unsubscribe           mail clients (List-Unsubscribe=One-Click), or { t } as JSON
 * POST /api/v1/notifications/unsubscribe/describe  notifications.unsubscribe.describe  { t } → what the token turns off; changes nothing
 *
 * `NOTIFICATION_TYPES_PUBLIC` (notification-types.generated.ts) lists every type with its defaults, so clients keep
 * no copy of the catalogue.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'

export { NOTIFICATION_TYPES_PUBLIC, PUSH_KIND_DEFAULTS } from './notification-types.generated.ts'
export type { PublicNotificationTypeEntry } from './notification-types.generated.ts'

/** A type of the catalogue (`thread.needs_you`, `member.joined`, …). */
export const NotificationTypeName = z.string().regex(/^[a-z_]+(\.[a-z_]+)+$/).max(100)
export const NotificationChannelSchema = z.enum(['in_app', 'email', 'push'])
/** Of a longer title the inbox shows the beginning. */
export const NOTIFICATION_NAME_CHARS = 200
/** Characters of `comment` (longer ones end with "…"). */
export const NOTIFICATION_COMMENT_CHARS = 100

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
  /**
   * What the thing that the payload names by its key is called now: a work item, an open point, a bug, a test case, a change
   * request, a theme, or the spec of a document. Absent for everything else, for what is deleted, and for who does not see the
   * whole project.
   */
  name: z.string().max(NOTIFICATION_NAME_CHARS).optional(),
  /** The first line of the comment that began the thread, without its Markdown, as it reads now: two questions in one document are told apart by it. Absent as `name` is, and when that comment is deleted. */
  comment: z.string().max(NOTIFICATION_COMMENT_CHARS).optional(),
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

export const NotificationPreferences = z.strictObject({
  items: z.array(NotificationPreference).max(1000),
  /** What organisations of the person have fixed for everybody: it is sent, whatever the switch says (EVA-8). */
  fixed: z.array(z.strictObject({ orgId: Id, type: NotificationTypeName, channel: NotificationChannelSchema })).max(1000).optional(),
  /** Set where no email goes out at all, whatever a switch says: an installation without a mail server, or one in which an administrator switched email off (CTL-10). */
  emailIsOff: z.literal(true).optional(),
  /** The address to which no email of the person goes any more, whatever a switch says: one came back from there, or was called spam. Not there while emails go out. */
  heldBackAddress: z.string().max(320).optional(),
})
export type NotificationPreferences = z.infer<typeof NotificationPreferences>

/** `emailIsHeldBack`, with the first page: emails to the person do not go out any more (`heldBackAddress` of their preferences), so what stands here comes nowhere else. */
export const NotificationList = Page(NotificationItem).extend({ emailIsHeldBack: z.literal(true).optional() })
export type NotificationList = z.infer<typeof NotificationList>

/** A token of an unsubscribe link (opaque to clients). */
export const UnsubscribeToken = z.string().min(1).max(600)
/** `feedback` (FDB-3): the message to somebody outside who wrote feedback; the token deletes their name and address. */
export const UnsubscribeScope = z.enum(['type', 'digest', 'all', 'feedback'])

export const UnsubscribeDescription = z.strictObject({
  orgName: z.string().max(200).nullable(),
  /** Set when the space is the person's personal space (ADR 0014): the page words its question for one, without `orgName`. */
  personal: z.literal(true).optional(),
  /** The type a `type` token turns off; null for the other scopes. */
  type: NotificationTypeName.nullable(),
  typeTitleKey: z.string().max(200).nullable(),
  scope: UnsubscribeScope,
  /** The token is older than 90 days: unsubscribing with it answers 400. */
  expired: z.boolean(),
})

/** The events of `me.notifications.stream` (`event: <name>`, `data: <json>`). */
export const NotificationStreamEvents = {
  notification: NotificationItem,
  unread: z.strictObject({ count: z.number().int().min(0).max(1000) }),
  resync: z.strictObject({}),
  /** The person is no member of an organisation any more, or it was deleted: read `me.get` again. */
  me: z.strictObject({}),
} as const

export const NOTIFICATION_ROUTES = {
  'me.notifications.list': defineRoute({
    id: 'me.notifications.list',
    method: 'GET',
    path: '/api/v1/me/notifications',
    query: NotificationListQuery,
    response: NotificationList,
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
  'me.notifications.stream': defineRoute({
    id: 'me.notifications.stream',
    method: 'GET',
    path: '/api/v1/me/notifications/stream',
    /** `page`: a name that the page makes for itself. Its new stream ends the one that it had before, which may be dead without anybody having said so. */
    query: z.strictObject({ page: Id.optional() }),
    response: { kind: 'sse' },
    auth: 'session',
    scope: 'user',
  }),
  'notifications.unsubscribe': defineRoute({
    id: 'notifications.unsubscribe',
    method: 'POST',
    path: '/api/v1/notifications/unsubscribe',
    query: z.strictObject({ t: UnsubscribeToken.optional() }),
    rawBody: { contentTypes: ['multipart/form-data', 'application/x-www-form-urlencoded', 'application/json'], timeoutSeconds: 10 },
    maxBodyBytes: 4096,
    response: z.strictObject({ ok: z.literal(true) }),
    auth: 'public',
    scope: 'user',
  }),
  'notifications.unsubscribe.describe': defineRoute({
    id: 'notifications.unsubscribe.describe',
    method: 'POST',
    path: '/api/v1/notifications/unsubscribe/describe',
    body: z.strictObject({ t: UnsubscribeToken }),
    maxBodyBytes: 4096,
    response: UnsubscribeDescription,
    auth: 'public',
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
  /** WEB-15's "Reset to my default": removes the person's rows of one organisation (a missing row inherits). */
  'me.notificationPreferences.reset': defineRoute({
    id: 'me.notificationPreferences.reset',
    method: 'DELETE',
    path: '/api/v1/me/notification-preferences',
    query: z.strictObject({ orgId: Id }),
    response: NotificationPreferences,
    auth: 'session',
    scope: 'user',
  }),
  /** Emails go to the person's address again, until one comes back once more. */
  'me.notificationPreferences.emailAgain': defineRoute({
    id: 'me.notificationPreferences.emailAgain',
    method: 'POST',
    path: '/api/v1/me/notification-preferences/email-again',
    response: NotificationPreferences,
    auth: 'session',
    scope: 'user',
  }),
} as const
