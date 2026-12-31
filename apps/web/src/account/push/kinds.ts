/**
 * The four kinds of messages as one table (EVR-1): what a switch of a whole kind shows and changes. Under each of them are many types of
 * notifications, which the tables below list one by one; a kind whose types differ is `some`, and a press turns all of them on. Pure.
 */
import { PUSH_KINDS, type PushKind } from '@nexgile/platform-client'
import type { NotificationTypeInfo } from '../../notifications/catalogue'
import { hasSwitch, switchValue, type PreferenceChannel, type PreferenceRow } from '../preferences'

export const KIND_CHANNELS = ['in_app', 'push', 'email'] as const satisfies readonly PreferenceChannel[]

export interface KindCell {
  value: 'on' | 'off' | 'some'
  /** The types whose switch a press changes; none: there is nothing to choose. */
  types: readonly NotificationTypeInfo[]
}

/** The kinds that have a type among `types`, in the order of the page. */
export function kindsOf(types: readonly NotificationTypeInfo[]): Array<{ kind: PushKind; types: NotificationTypeInfo[] }> {
  return PUSH_KINDS.map((kind) => ({ kind, types: types.filter((info) => info.push === kind) })).filter((k) => k.types.length > 0)
}

/** `orgId` null: the person's own setting for every organisation. */
export function kindCell(rows: readonly PreferenceRow[], orgId: string | null, types: readonly NotificationTypeInfo[], channel: PreferenceChannel): KindCell {
  const values = types.filter((info) => hasSwitch(info, channel)).map((info) => ({ info, ...switchValue(rows, orgId, info, channel) }))
  // an email that is always sent is no choice, and does not make the others differ
  const free = values.filter((v) => !v.locked)
  const on = free.filter((v) => v.enabled).length
  return { value: on === 0 ? 'off' : on === free.length ? 'on' : 'some', types: free.map((v) => v.info) }
}

/** What a press on the cell sends: all of its types on, or off when all of them were on. Only those that change. */
export function kindChange(rows: readonly PreferenceRow[], orgId: string | null, cell: KindCell, channel: PreferenceChannel): Array<{ change: PreferenceRow; info: NotificationTypeInfo }> {
  const enabled = cell.value !== 'on'
  return cell.types.filter((info) => switchValue(rows, orgId, info, channel).enabled !== enabled).map((info) => ({ info, change: { orgId, type: info.type, channel, enabled } }))
}

/** `19:00` for 1140. */
export const clockOf = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`

/** 1140 for `19:00`; null for what is no time of day. */
export function minuteOf(clock: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(clock)
  const minute = m ? Number(m[1]) * 60 + Number(m[2]) : -1
  return minute >= 0 && minute < 1440 && Number(m![2]) < 60 ? minute : null
}
