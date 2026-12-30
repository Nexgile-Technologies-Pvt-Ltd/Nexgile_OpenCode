/**
 * Notification preferences (PLT-12 steps 3 and 11). A person's switch for one type and channel is looked up in this
 * order: their row for the organisation, then their row for every organisation (`org_id` null), then the catalogue's
 * default. A mandatory type always sends its email; the in-app channel of every type follows the switches.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { notificationTypeSpec, PUSH_KIND_DEFAULTS, type NotificationChannel, type NotificationType, type NotificationTypeSpec } from './catalogue.ts'

export interface PreferenceRow {
  userId: string
  /** Null: the person's switch for every organisation. */
  orgId: string | null
  type: string
  channel: NotificationChannel
  enabled: boolean
}

/** Whether `channel` is on for one person, from their rows for this type (any order) and the catalogue. */
export function channelEnabled(type: NotificationType, channel: NotificationChannel, orgId: string, rows: readonly PreferenceRow[]): boolean {
  const spec = notificationTypeSpec(type)
  if (channel === 'email' && spec.mandatory) return true
  if (channel === 'push' && !spec.push) return false
  const mine = rows.filter((r) => r.type === type && r.channel === channel)
  const forOrg = mine.find((r) => r.orgId === orgId)
  if (forOrg) return forOrg.enabled
  const everywhere = mine.find((r) => r.orgId === null)
  if (everywhere) return everywhere.enabled
  return channelDefault(spec, channel)
}

/** What a channel of a type is before the person said anything. */
export function channelDefault(spec: NotificationTypeSpec, channel: NotificationChannel): boolean {
  if (channel === 'push') return spec.push !== undefined && PUSH_KIND_DEFAULTS[spec.push]
  return channel === 'email' ? spec.defaults.email : spec.defaults.inApp
}

/** The rows of `type` of these people that matter in the transaction's organisation (its own and the global ones). */
export async function preferencesFor(tx: OrgTx, userIds: readonly string[], type: NotificationType): Promise<PreferenceRow[]> {
  if (userIds.length === 0) return []
  const rows = await tx.named('notifications.preferences')<{ user_id: string; org_id: string | null; type: string; channel: NotificationChannel; enabled: boolean }>`
    select user_id, org_id, type, channel, enabled from notification_preferences
    where user_id = any(${uuidArray(userIds)}::uuid[]) and type = ${type} and (org_id = ${tx.orgId} or org_id is null)`
  return rows.map((r) => ({ userId: r.user_id, orgId: r.org_id, type: r.type, channel: r.channel, enabled: r.enabled }))
}

/** Every row of one person (the preferences route; `withUser`). */
export async function ownPreferences(tx: Tx, userId: string): Promise<PreferenceRow[]> {
  const rows = await tx.named('notifications.own_preferences')<{ org_id: string | null; type: string; channel: NotificationChannel; enabled: boolean }>`
    select org_id, type, channel, enabled from notification_preferences where user_id = ${userId}
    order by org_id nulls first, type, channel`
  return rows.map((r) => ({ userId, orgId: r.org_id, type: r.type, channel: r.channel, enabled: r.enabled }))
}

/** A Postgres uuid[] literal of ids (Bun binds a JS array as comma text). */
export function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) throw new TypeError('notifications: not an id')
  return `{${ids.join(',')}}`
}
