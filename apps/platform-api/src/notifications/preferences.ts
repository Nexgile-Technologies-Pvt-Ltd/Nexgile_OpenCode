/**
 * Notification preferences (PLT-12 steps 3 and 11). A person's switch for one type and channel is looked up in this
 * order: their row for the organisation, then their row for every organisation (`org_id` null), then the catalogue's
 * default. A mandatory type always sends its email; the in-app channel of every type follows the switches. Where an
 * organisation has fixed a way for a type (`notification_rules`, EVA-8), that way is on for everybody whom the type is for.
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
  /** The organisation has fixed it, whatever the person has chosen. */
  isFixed?: true
}

/** Whether `channel` is on for one person, from their rows for this type (any order) and the catalogue. */
export function channelEnabled(type: NotificationType, channel: NotificationChannel, orgId: string, rows: readonly PreferenceRow[]): boolean {
  const spec = notificationTypeSpec(type)
  if (channel === 'email' && spec.mandatory) return true
  if (channel === 'push' && !spec.push) return false
  const mine = rows.filter((r) => r.type === type && r.channel === channel)
  if (mine.some((r) => r.isFixed && r.orgId === orgId)) return true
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

/** The rows of `type` of these people that matter in the transaction's organisation (its own and the global ones, and what it has fixed for everybody). */
export async function preferencesFor(tx: OrgTx, userIds: readonly string[], type: NotificationType): Promise<PreferenceRow[]> {
  if (userIds.length === 0) return []
  const rows = await tx.named('notifications.preferences')<{ user_id: string; org_id: string | null; type: string; channel: NotificationChannel; enabled: boolean; fixed: boolean }>`
    select user_id, org_id, type, channel, enabled, false as fixed from notification_preferences
    where user_id = any(${uuidArray(userIds)}::uuid[]) and type = ${type} and (org_id = ${tx.orgId} or org_id is null)
    union all select person, r.org_id, r.type, r.channel, true, true from notification_rules r cross join unnest(${uuidArray(userIds)}::uuid[]) person where r.org_id = ${tx.orgId} and r.type = ${type}`
  return rows.map((r) => ({ userId: r.user_id, orgId: r.org_id, type: r.type, channel: r.channel, enabled: r.enabled, ...(r.fixed && { isFixed: true as const }) }))
}

/** Whether the organisation has fixed that this type goes out by email. The sender asks it before it looks at who wants no emails. */
export async function isFixedEmail(tx: Tx, orgId: string, type: NotificationType): Promise<boolean> {
  return (await tx.named('notifications.fixed_email')`select 1 from notification_rules where org_id = ${orgId} and type = ${type} and channel = 'email'`).length > 0
}

/** Every row of one person (the preferences route; `withUser`). */
export async function ownPreferences(tx: Tx, userId: string): Promise<PreferenceRow[]> {
  const rows = await tx.named('notifications.own_preferences')<{ org_id: string | null; type: string; channel: NotificationChannel; enabled: boolean }>`
    select org_id, type, channel, enabled from notification_preferences where user_id = ${userId}
    order by org_id nulls first, type, channel`
  return rows.map((r) => ({ userId, orgId: r.org_id, type: r.type, channel: r.channel, enabled: r.enabled }))
}

/** Puts these switches of a person for one organisation, or for every one, into the database. The answer has those that are another way now. */
export async function writePreferences(tx: Tx, userId: string, orgId: string | null, items: ReadonlyArray<{ type: string; channel: NotificationChannel; enabled: boolean }>, at: Date): Promise<PreferenceRow[]> {
  const before = await tx.named('notifications.pref_before')<{ type: string; channel: NotificationChannel; enabled: boolean }>`
    select type, channel, enabled from notification_preferences
    where user_id = ${userId} and (${orgId}::uuid is null and org_id is null or org_id = ${orgId}::uuid)`
  const changed: PreferenceRow[] = []
  for (const i of items) {
    if (before.find((b) => b.type === i.type && b.channel === i.channel)?.enabled === i.enabled) continue
    await tx.named('notifications.pref_upsert')`
      insert into notification_preferences (user_id, org_id, type, channel, enabled, updated_at)
      values (${userId}, ${orgId}, ${i.type}, ${i.channel}, ${i.enabled}, ${at})
      on conflict (user_id, coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid), type, channel)
      do update set enabled = excluded.enabled, updated_at = excluded.updated_at`
    changed.push({ userId, orgId, type: i.type, channel: i.channel, enabled: i.enabled })
  }
  return changed
}

/** What the organisations of one person have fixed (the preferences route; `withUser`). */
export function fixedForPerson(tx: Tx, userId: string): Promise<Array<{ orgId: string; type: string; channel: NotificationChannel }>> {
  return tx.named('notifications.fixed_ways')`
    select r.org_id as "orgId", r.type, r.channel from notification_rules r join memberships m on m.org_id = r.org_id and m.user_id = ${userId} order by 1, 2, 3`
}

/** A Postgres uuid[] literal of ids (Bun binds a JS array as comma text). */
export function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) throw new TypeError('notifications: not an id')
  return `{${ids.join(',')}}`
}
