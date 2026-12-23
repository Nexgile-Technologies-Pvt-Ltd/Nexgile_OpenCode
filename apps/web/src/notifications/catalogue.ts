/**
 * The notification types as the web app reads them (WEB-15 step 2): PLT-12's public catalogue,
 * `NOTIFICATION_TYPES_PUBLIC` from `@nexgile/platform-client`, is the only list. Names, categories,
 * defaults and the mandatory flag come from there; this file keeps no copy, only how to read it.
 *
 * - A type with no in-app default is email only (today `invitation.received`): it has no in-app
 *   switch and never shows in the inbox.
 * - A type the catalogue does not know (a newer server) still shows, with a generic title.
 * - The words shown with a title are short values of the payload (a thread's title, a workspace's
 *   name), always rendered as text.
 */
import { NOTIFICATION_TYPES_PUBLIC, type PublicNotificationTypeEntry } from '@nexgile/platform-client'

export type NotificationTypeInfo = PublicNotificationTypeEntry
export type NotificationCategory = PublicNotificationTypeEntry['category']

/** The categories in the order the preferences page shows them. */
export const NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = ['agents', 'specs', 'organization', 'account', 'security', 'billing']

const BY_TYPE = new Map(NOTIFICATION_TYPES_PUBLIC.map(entry => [entry.type, entry]))

export function notificationTypeInfo(type: string): NotificationTypeInfo | undefined {
  return BY_TYPE.get(type)
}

/**
 * ADR 0014: the types a personal space is never sent. `authorize()` refuses there what they report
 * (`PERSONAL_SPACE_BLOCKED_ACTIONS`: inviting a member, single sign-on, deleting the space alone), it has no guests
 * (SGN-2) and nobody to pass things on to (SGN-9), and each of their sentences speaks of an organisation or of its
 * other people. The preferences page leaves them out where its settings are for a personal space, so no row there is
 * about an organisation the person does not have.
 */
export const NEVER_IN_A_PERSONAL_SPACE: ReadonlySet<string> = new Set(['guest.document_added', 'guest.invitation_accepted', 'guest.invitation_received', 'handover.left', 'handover.passed_on', 'member.joined', 'org.deletion_scheduled', 'sso.break_glass_used', 'sso.certificate_expiring', 'sso.domain_lapsed'])

/** The types to list for a space: all of them, or in a personal space those it can be sent. */
export function typesListedFor<T extends { type: string }>(types: readonly T[], space: { personal?: boolean } | null | undefined): readonly T[] {
  return space?.personal === true ? types.filter(info => !NEVER_IN_A_PERSONAL_SPACE.has(info.type)) : types
}

/** Email only: no in-app default, so no in-app switch (PLT-12's `invitation.received`). */
export function isEmailOnly(info: Pick<NotificationTypeInfo, 'defaults'>): boolean {
  return !info.defaults.inApp
}

/** The en.json key of a type's title; a type the catalogue does not know gets the generic one. */
export function titleKeyOf(type: string): string {
  return notificationTypeInfo(type)?.titleKey ?? 'web.notifications.unknownType'
}

/** The en.json key of a type's one-line description (preferences page). */
export function descriptionKeyOf(type: string): string {
  return `web.notifications.types.${type}.description`
}

/** Payload fields that name what a notification is about, in the order they are tried. */
const SUBJECT_FIELDS = ['title', 'workspaceName', 'memberName', 'name', 'label', 'planName', 'sourceName'] as const
const MAX_SUBJECT = 200

/**
 * The short text shown under a notification's title: the thread's title, the workspace's or
 * token's name. Only strings of the payload; never markup (React and the Notification API render
 * it as text).
 */
export function subjectOf(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  for (const field of SUBJECT_FIELDS) {
    const value = record[field]
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, MAX_SUBJECT)
  }
  return null
}
