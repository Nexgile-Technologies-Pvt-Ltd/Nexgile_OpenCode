/**
 * The devices of a person and what they chose about messages there (EVR-1). A device is a browser that the person allowed, as long
 * as the session lasts in which they did. Its address at the push service and its keys are sealed (keys.ts) and leave this file only
 * to the sender; no list, log or audit row has them.
 */
import { createHash } from 'node:crypto'
import { asUpkeep, type Db, type OrgTx, type Tx } from '@nexgile/db'
import { PUSH_LIMITS, type PushDevice, type PushDeviceInput, type PushSettings, type PushShows } from '@nexgile/platform-client'
import { sealDevice, type PushKey } from './keys.ts'
import { PUSH_DEFAULTS } from './quiet.ts'
import type { PushService } from './web-push.ts'

const DAY = 24 * 60 * 60 * 1000

interface DeviceRow {
  id: string
  sessionId: string | null
  kind: PushDevice['kind']
  system: PushDevice['system']
  browser: PushDevice['browser']
  createdAt: Date
  lastSentAt: Date | null
  lastArrivedAt: Date | null
  pausedUntil: Date | null
  endedAt: Date | null
  endedWhy: 'gone' | 'unanswered' | 'signed_out' | 'key' | null
}

const deviceJson = (d: DeviceRow, sessionId: string, now: Date): PushDevice => ({
  id: d.id,
  kind: d.kind,
  system: d.system,
  browser: d.browser,
  isThis: d.sessionId === sessionId,
  allowedAt: d.createdAt.toISOString(),
  lastSentAt: d.lastSentAt?.toISOString() ?? null,
  lastArrivedAt: d.lastArrivedAt?.toISOString() ?? null,
  pausedUntil: d.pausedUntil && d.pausedUntil > now ? d.pausedUntil.toISOString() : null,
  ended: d.endedAt && d.endedWhy ? { why: d.endedWhy, at: d.endedAt.toISOString() } : null,
})

const DEVICE = (tx: Tx) => tx.fragment`id::text as id, session_id::text as "sessionId", kind, system, browser, created_at as "createdAt", last_sent_at as "lastSentAt",
  last_arrived_at as "lastArrivedAt", paused_until as "pausedUntil", ended_at as "endedAt", ended_why as "endedWhy"`

/** The person's devices, those that ended last (`push.cleanup` takes them away after a month). In `withUser`. */
export async function devicesOf(tx: Tx, userId: string, sessionId: string, now: Date): Promise<PushDevice[]> {
  await asUpkeep(tx, () => endSignedOut(tx, userId, now))
  const rows = await tx.named('push.devices_of')<DeviceRow>`
    select ${DEVICE(tx)} from push_devices where user_id = ${userId} order by ended_at is not null, coalesce(ended_at, created_at) desc, id limit 100`
  return rows.map((d) => deviceJson(d, sessionId, now))
}

/** Signing out is enough: no other part has to tell this one. `userId` null: everybody's, as the system. */
export async function endSignedOut(tx: Tx, userId: string | null, now: Date): Promise<number> {
  const rows = await tx.named('push.devices_signed_out')`
    update push_devices d set ended_at = ${now}, ended_why = 'signed_out', sealed = null
    where d.ended_at is null and (${userId}::uuid is null or d.user_id = ${userId}::uuid) and not exists (select from user_sessions s where s.id = d.session_id and s.revoked_at is null) returning 1`
  return rows.length
}

export async function settingsOf(tx: Tx, userId: string): Promise<PushSettings | null> {
  const [row] = await tx.named('push.settings_of')<PushSettings>`
    select quiet, quiet_from as "quietFrom", quiet_to as "quietTo", quiet_weekend as "quietWeekend", time_zone as "timeZone", shows from push_settings where user_id = ${userId}`
  return row ?? null
}

export async function writeSettings(tx: Tx, userId: string, s: PushSettings, at: Date): Promise<void> {
  await tx.named('push.settings_set')`
    insert into push_settings (user_id, quiet, quiet_from, quiet_to, quiet_weekend, time_zone, shows, updated_at)
    values (${userId}, ${s.quiet}, ${s.quietFrom}, ${s.quietTo}, ${s.quietWeekend}, ${s.timeZone}, ${s.shows}, ${at})
    on conflict (user_id) do update set quiet = excluded.quiet, quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to, quiet_weekend = excluded.quiet_weekend,
      time_zone = excluded.time_zone, shows = excluded.shows, updated_at = excluded.updated_at`
}

export const endpointHash = (endpoint: string): Uint8Array => new Uint8Array(createHash('sha256').update(endpoint).digest())

export interface AddDevice {
  userId: string
  sessionId: string
  key: PushKey
  service: PushService
  /** As the push service's own address (web-push.ts, `pushService`). */
  endpoint: string
  input: PushDeviceInput
  at: Date
}

/**
 * This browser, for this person and session. The same person again keeps the device; in the browser of somebody else the device
 * of the one before is gone, with what waited for it: a browser belongs to whoever is signed in there. Row-level security hides
 * a device of somebody else, so this runs as the system. `isNew`: the person had not allowed this browser yet.
 */
export async function addDevice(db: Db, d: AddDevice): Promise<{ device: PushDevice; isNew: boolean; endedOthers: string[] }> {
  return db.system(
    'push.devices',
    async (tx) => {
      const hash = endpointHash(d.endpoint)
      await tx.named('push.device_lock')`select pg_advisory_xact_lock(hashtextextended(${`push.devices:${d.userId}`}, 0))`
      const [before] = await tx.named('push.device_before')<{ id: string; userId: string; isOver: boolean }>`
        select id::text as id, user_id::text as "userId", ended_at is not null as "isOver" from push_devices where endpoint_hash = ${hash} for update`
      const isOthers = before !== undefined && before.userId !== d.userId
      if (isOthers) await tx.named('push.device_of_other')`delete from push_devices where id = ${before.id}`
      const id = before && !isOthers ? before.id : Bun.randomUUIDv7()
      const sealed = sealDevice(d.key, id, { endpoint: d.endpoint, ...d.input.subscription.keys })
      // one browser has one address: the one that this session had before is no longer used
      const replaced = await tx.named('push.device_replaced')`delete from push_devices where session_id = ${d.sessionId} and id <> ${id} returning 1`
      // a browser gives its address up at a sign-out and gets another one when the person is back: it is one device in their list
      const cameBack = d.input.before
        ? await tx.named('push.device_back')`delete from push_devices where user_id = ${d.userId} and id <> ${id} and encode(substring(endpoint_hash from 1 for 8), 'hex') = ${d.input.before} returning 1`
        : []
      const pausedUntil = d.input.pausedUntil ? new Date(Math.min(Date.parse(d.input.pausedUntil), d.at.getTime() + DAY)) : null
      const [row] = await tx.named('push.device_add')<DeviceRow>`
        insert into push_devices (id, user_id, session_id, kid, endpoint_hash, sealed, service, kind, system, browser, paused_until, created_at, seen_at)
        values (${id}, ${d.userId}, ${d.sessionId}, ${d.key.kid}, ${hash}, ${sealed}, ${d.service}, ${d.input.kind}, ${d.input.system}, ${d.input.browser}, ${pausedUntil}, ${d.at}, ${d.at})
        on conflict (endpoint_hash) do update set session_id = excluded.session_id, kid = excluded.kid, sealed = excluded.sealed, service = excluded.service, kind = excluded.kind,
          system = excluded.system, browser = excluded.browser, paused_until = excluded.paused_until, seen_at = excluded.seen_at, ended_at = null, ended_why = null,
          created_at = case when push_devices.ended_at is null then push_devices.created_at else excluded.created_at end,
          unanswered = case when push_devices.ended_at is null then push_devices.unanswered else 0 end
        returning ${DEVICE(tx)}`
      await tx.named('push.settings_first')`insert into push_settings (user_id, time_zone, updated_at) values (${d.userId}, ${d.input.timeZone}, ${d.at}) on conflict (user_id) do nothing`
      const tooMany = await tx.named('push.devices_too_many')<{ id: string }>`
        delete from push_devices where id in (
          select id from push_devices where user_id = ${d.userId} and ended_at is null order by id = ${id} desc, seen_at desc, id desc offset ${PUSH_LIMITS.devices}
        ) returning id::text as id`
      return { device: deviceJson(row!, d.sessionId, d.at), isNew: (!before || isOthers || before.isOver) && replaced.length + cameBack.length === 0, endedOthers: tooMany.map((r) => r.id) }
    },
    { name: 'push.device_add' },
  )
}

/** The person ends one of their devices; what waits for it goes with it. In `withUser`. */
export async function endDevice(tx: Tx, userId: string, deviceId: string): Promise<boolean> {
  return (await tx.named('push.device_end')`delete from push_devices where id = ${deviceId} and user_id = ${userId} returning 1`).length > 0
}

/** One that keeps names out of its emails keeps them out of here until its admins say otherwise. */
const showsOf = (org: { shows: string | null; detail: string | null } | undefined): PushShows => (org?.shows === 'waits' || org?.shows === 'line' ? org.shows : org?.detail === 'minimal' ? 'waits' : 'line')

/** The most that a message of the organisation shows. */
export async function orgShows(tx: OrgTx): Promise<PushShows> {
  const [org] = await tx.named('push.org_shows')<{ shows: string | null; detail: string | null }>`
    select settings->'notifications'->>'pushShows' as shows, settings->'notifications'->>'emailDetail' as detail from organizations where id = ${tx.orgId}`
  return showsOf(org)
}

/** True when it changed. */
export async function setOrgShows(tx: OrgTx, shows: PushShows): Promise<boolean> {
  await tx.named('push.org_shows_lock')`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
  const [org] = await tx.named('push.org_shows_before')<{ shows: string | null }>`select settings->'notifications'->>'pushShows' as shows from organizations where id = ${tx.orgId}`
  if (org?.shows === shows || (org?.shows == null && (await orgShows(tx)) === shows)) return false
  await tx.named('push.org_shows_set')`
    update organizations set settings = jsonb_set(settings, '{notifications}', coalesce(settings->'notifications', '{}'::jsonb) || jsonb_build_object('pushShows', ${shows}::text), true) where id = ${tx.orgId}`
  return true
}

/** The person's organisations, and the most that a message of each shows. In `withUser`. */
export async function showsOfOrgs(tx: Tx, userId: string): Promise<Array<{ orgId: string; shows: PushShows }>> {
  const rows = await tx.named('push.my_orgs')<{ orgId: string; shows: string | null; detail: string | null }>`
    select o.id::text as "orgId", o.settings->'notifications'->>'pushShows' as shows, o.settings->'notifications'->>'emailDetail' as detail
    from memberships m join organizations o on o.id = m.org_id where m.user_id = ${userId} and o.deleted_at is null and (m.ends_at is null or m.ends_at > now()) order by o.id`
  return rows.map((o) => ({ orgId: o.orgId, shows: showsOf(o) }))
}

export const settingsOrDefault = (s: PushSettings | null): PushSettings => s ?? PUSH_DEFAULTS
