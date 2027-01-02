/**
 * `Notifier` (PLT-12 step 2): the one interface every product sends notifications through. `notify(tx, input)` runs in
 * the same transaction as the event, so a rolled-back change notifies nobody:
 *
 * - the actor is dropped (nobody is notified of what they did), and so is every recipient who is not a current member
 *   of the organisation, or who may not read the type's resource (PLT-04's authorizer, for example
 *   `workspace.connect` on the workspace of a thread notice). A guest of the organisation who is named stays for the
 *   types that say so, about a document given to them (SGN-2, guests.ts);
 * - `{ resource }` recipients are every member allowed the type's action on it; `{ email }` is accepted only for types
 *   with `allowExternalRecipient` (the invitation);
 * - one `notifications` row per remaining recipient whose in-app switch is on, and one `email_outbox` row when the
 *   email switch is on and their address is verified (PLT-03). Batched types wait 10 minutes for their digest (M2);
 *   a sensitive type's email data is encrypted with the organisation's key (PLT-09, AAD `email-outbox:<id>`);
 * - `pg_notify('notifications', '<userId>:<notificationId>')` in the same transaction: PostgreSQL delivers it only
 *   on commit, with ids only (the live stream of M3 re-reads the row);
 * - a message for the person's phone or computer when they have a device and want this kind there (EVR-1, push/queue.ts);
 * - `dedupeKey` is unique per recipient: a retried producer notifies nobody twice, unless it says that the message `renews` the one before.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { Authorizer, ResourceRef } from '../authz/authorize.ts'
import { isClosed } from '../modules/installation/gate.ts'
import type { Counter } from '../observability/metrics.ts'
import { notificationTypeSpec, NOTIFICATION_TYPES, type NotificationPayload, type NotificationType, type NotificationTypeSpec } from './catalogue.ts'
import { packEncrypted, type EncryptForOrg } from './email-data.ts'
import { guestReceives } from './guests.ts'
import { partReceivers } from './parts.ts'
import { channelEnabled, preferencesFor, uuidArray } from './preferences.ts'
import type { PushQueue } from './push/queue.ts'

export const NOTIFICATIONS_CHANNEL = 'notifications'
/** In place of a notification's id: the person read or archived some, so the count that their streams told is old. */
export const NOTIFICATIONS_READ = 'read'
/** Batched types wait this long, so every item of the window goes into one digest (M2). */
export const DIGEST_WAIT_MS = 10 * 60_000
/** `outdates` looks back this far: what somebody left unread for longer is not looked for in all that they ever got. */
const OUTDATES_BACK_MS = 30 * 86_400_000

export type Recipients = readonly string[] | { email: string } | { resource: ResourceRef }

export interface NotifyInput<T extends NotificationType> {
  type: T
  orgId: string
  recipients: Recipients
  payload: NotificationPayload<T>
  /** The person whose action this is; never notified of it. */
  actorId?: string | null
  /** Unique per recipient: the same key again notifies nobody (a retried producer, a runner event sent twice). */
  dedupeKey?: string
  /**
   * With a `dedupeKey`: this message says all that the one before with this key says, and more. The person has it in the app in its place, unread
   * and at the top, and the one before is archived. They get no second email of the same type. As a function: whether it does, by the one before.
   */
  renews?: boolean | ((before: { type: string; isRead: boolean }) => boolean)
  /** What the person has not read yet of these types, with this value in its payload, is said by this one: it is archived. An email that waits is still sent. */
  outdates?: { types: readonly NotificationType[]; field: string; value: string }
}

export interface NotifyResult {
  /** In-app notifications created. */
  created: number
  /** Emails queued in the outbox. */
  queuedEmails: number
}

export interface Notifier {
  notify<T extends NotificationType>(tx: OrgTx, input: NotifyInput<T>): Promise<NotifyResult>
}

export interface NotifierOptions {
  authorizer: Pick<Authorizer, 'check' | 'checkGuest'>
  /** PLT-09's `keys.encryptForOrg`, for sensitive email data. */
  encryptForOrg: EncryptForOrg
  now?: () => number
  /** EVR-1: messages on phones and computers; without it there are none. */
  push?: Pick<PushQueue, 'add' | 'read'>
  /** `notifications_created_total{type}` (M3). */
  created?: Counter
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/
/** Whether an email can be sent to it (`{ email }` recipients; anything else is a programming mistake there). */
export const isEmailAddress = (address: string): boolean => EMAIL.test(address)

export function createNotifier(options: NotifierOptions): Notifier {
  const now = options.now ?? Date.now

  return {
    async notify(tx, input) {
      if (input.orgId !== tx.orgId) throw new TypeError(`notify(${input.type}): the transaction is another organisation's`)
      const spec = notificationTypeSpec(input.type)
      if (!Object.hasOwn(NOTIFICATION_TYPES, input.type)) throw new TypeError(`notify: unknown type ${JSON.stringify(input.type)}`)
      const payload = spec.payload.parse(input.payload) as Record<string, unknown>
      const at = new Date(now())
      const sendAfter = new Date(at.getTime() + (spec.batch ? DIGEST_WAIT_MS : 0))
      const result: NotifyResult = { created: 0, queuedEmails: 0 }

      // An address that may have no account yet (the invitation): one email, no in-app row.
      if ('email' in input.recipients) {
        if (!spec.allowExternalRecipient) throw new TypeError(`notify(${input.type}): this type is not sent to an email address`)
        const address = input.recipients.email.trim().toLowerCase()
        if (!isEmailAddress(address)) throw new TypeError(`notify(${input.type}): not an email address`)
        if (await queueEmail(tx, { type: input.type, userId: null, address, payload, notificationIds: [], sendAfter, digest: spec.batch === true, dedupeKey: input.dedupeKey, sensitive: spec.sensitive === true })) {
          result.queuedEmails++
        }
        return result
      }

      if (Array.isArray(input.recipients) && input.recipients.length === 0) return result
      // who hears of it, and how they want to, does not depend on whom the person who did it sees: a guest of a project sees few people
      return forNobody(tx, () => toPeople(tx, input, { spec, payload, at, sendAfter }))
    },
  }

  /** Tells the people of the organisation, and guests who are named. */
  async function toPeople<T extends NotificationType>(tx: OrgTx, input: NotifyInput<T>, about: { spec: NotificationTypeSpec; payload: Record<string, unknown>; at: Date; sendAfter: Date }): Promise<NotifyResult> {
    const { spec, payload, at, sendAfter } = about
    const recipients = input.recipients as Exclude<Recipients, { email: string }>
    const result: NotifyResult = { created: 0, queuedEmails: 0 }

    // never the actor
    let candidates: string[]
    let others: string[] = []
    if ('resource' in recipients) {
      if (!spec.resource) throw new TypeError(`notify(${input.type}): this type has no resource rule for { resource } recipients`)
      const rows = await tx.named('notifications.members')<{ user_id: string }>`select user_id from memberships where org_id = ${tx.orgId}`
      candidates = rows.map((r) => r.user_id)
    } else {
      const ids = [...new Set(recipients)]
      const rows = await tx.named('notifications.members')<{ user_id: string }>`
        select user_id from memberships where org_id = ${tx.orgId} and user_id = any(${uuidArray(ids)}::uuid[])`
      candidates = rows.map((r) => r.user_id)
      others = spec.guests || spec.resource ? ids.filter((id) => id !== input.actorId && !candidates.includes(id)).sort() : []
    }
    candidates = candidates.filter((id) => id !== input.actorId).sort()

    // Only people allowed to read the type's resource.
    if (spec.resource) {
      const resource = 'resource' in recipients ? recipients.resource : spec.resource.of(payload as never, tx.orgId)
      const allowed: string[] = []
      const refused: string[] = []
      for (const userId of candidates) {
        const decision = await options.authorizer.check(tx, { kind: 'user', userId, sessionId: 'notifier' }, spec.resource.action, { orgId: tx.orgId, resource })
        ;(decision.allow ? allowed : refused).push(userId)
      }
      candidates = [...allowed, ...(await partReceivers(tx, refused, input.type, payload))]
    }
    for (const userId of others) if (await guestReceives(tx, options.authorizer, userId, input.type, payload)) candidates.push(userId)
    if (candidates.length === 0) return result

    const prefs = await preferencesFor(tx, candidates, input.type)
    const people = await tx.named('notifications.people')<{ id: string; primary_email: string | null; email_verified: boolean }>`
      select id, primary_email::text as primary_email, email_verified from users where id = any(${uuidArray(candidates)}::uuid[]) and deleted_at is null and disabled_at is null`
    const byId = new Map(people.map((p) => [p.id, p]))
    const actorName = input.actorId ? await displayName(tx, input.actorId) : null
    const resource = spec.resource ? spec.resource.of(payload as never, tx.orgId) : null
    const onDevices: Array<{ userId: string; notificationId: string | null }> = []
    const said: string[] = []

    for (const userId of candidates) {
      const person = byId.get(userId)
      if (!person) continue
      const notificationIds: string[] = []
      if (channelEnabled(input.type, 'in_app', tx.orgId, prefs.filter((p) => p.userId === userId))) {
        const id = Bun.randomUUIDv7()
        if (input.dedupeKey && (typeof input.renews === 'function' ? await renewsOne(tx, userId, input.dedupeKey, input.renews) : input.renews)) {
          const before = await tx.named('notifications.renew')<{ id: string }>`
            update notifications set dedupe_key = null, read_at = coalesce(read_at, ${at}), archived_at = coalesce(archived_at, ${at}) where org_id = ${tx.orgId} and user_id = ${userId} and dedupe_key = ${input.dedupeKey} returning id`
          said.push(...before.map((b) => b.id))
        }
        const inserted = await tx.named('notifications.insert')`
          insert into notifications (id, org_id, user_id, type, payload, resource_type, resource_id, actor_id, actor_name, dedupe_key, created_at)
          values (${id}, ${tx.orgId}, ${userId}, ${input.type}, ${payload}::jsonb, ${resource?.type ?? null}, ${resource?.id ?? null},
            ${input.actorId ?? null}, ${actorName}, ${input.dedupeKey ?? null}, ${at})
          on conflict (user_id, dedupe_key) do nothing returning id`
        if (inserted.length === 0) continue // sent before (the same dedupe key): no email either
        notificationIds.push(id)
        result.created++
        if (input.outdates) {
          const { types, field, value } = input.outdates
          const before = await tx.named('notifications.outdate')<{ id: string }>`
            update notifications set read_at = ${at}, archived_at = ${at}
            where org_id = ${tx.orgId} and user_id = ${userId} and id <> ${id} and archived_at is null and read_at is null
              and created_at > ${new Date(at.getTime() - OUTDATES_BACK_MS)} and type = any(${`{${types.join(',')}}`}::text[]) and payload->>${field}::text = ${value} returning id`
          said.push(...before.map((b) => b.id))
        }
        options.created?.inc({ type: input.type })
        await tx.named('notifications.pg_notify')`select pg_notify(${NOTIFICATIONS_CHANNEL}, ${`${userId}:${id}`})`
      }
      if (person.email_verified && person.primary_email && channelEnabled(input.type, 'email', tx.orgId, prefs.filter((p) => p.userId === userId))) {
        if (
          await queueEmail(tx, { type: input.type, userId, address: person.primary_email.toLowerCase(), payload, notificationIds, sendAfter, digest: spec.batch === true, dedupeKey: input.dedupeKey, sensitive: spec.sensitive === true })
        ) {
          result.queuedEmails++
        }
      }
      if (options.push && channelEnabled(input.type, 'push', tx.orgId, prefs.filter((p) => p.userId === userId))) onDevices.push({ userId, notificationId: notificationIds[0] ?? null })
    }
    if (options.push) {
      await options.push.read(tx, said)
      await options.push.add(tx, { type: input.type, payload, at, dedupeKey: input.dedupeKey, people: onDevices })
    }
    return result
  }

  /** Whether there is a message with this key that the new one stands for. */
  async function renewsOne(tx: OrgTx, userId: string, dedupeKey: string, renews: (before: { type: string; isRead: boolean }) => boolean): Promise<boolean> {
    const [before] = await tx.named('notifications.before')<{ type: string; isRead: boolean }>`
      select type, read_at is not null or archived_at is not null as "isRead" from notifications where org_id = ${tx.orgId} and user_id = ${userId} and dedupe_key = ${dedupeKey}`
    return before !== undefined && renews(before)
  }

  /** One outbox row; false when the dedupe key already queued this email, and where no email goes out: it would wait for ever, or come all at once on the day on which somebody opens it. */
  async function queueEmail(
    tx: OrgTx,
    e: { type: NotificationType; userId: string | null; address: string; payload: Record<string, unknown>; notificationIds: string[]; sendAfter: Date; digest: boolean; dedupeKey: string | undefined; sensitive: boolean },
  ): Promise<boolean> {
    if (isClosed('mail')) return false
    const id = Bun.randomUUIDv7()
    const encrypted = e.sensitive ? packEncrypted(await options.encryptForOrg(tx, { label: 'email-outbox', id }, JSON.stringify(e.payload))) : null
    const rows = await tx.named('notifications.outbox_insert')`
      insert into email_outbox (id, org_id, user_id, to_address, template, data, data_encrypted, notification_ids, dedupe_key, send_after, digest)
      values (${id}, ${tx.orgId}, ${e.userId}, ${e.address}, ${e.type}, ${e.sensitive ? null : e.payload}::jsonb, ${encrypted},
        ${uuidArray(e.notificationIds)}::uuid[], ${e.dedupeKey ?? null}, ${e.sendAfter}, ${e.digest})
      on conflict (org_id, to_address, template, dedupe_key) where dedupe_key is not null do nothing returning id`
    return rows.length > 0
  }
}

async function displayName(tx: OrgTx, userId: string): Promise<string | null> {
  const rows = await tx.named('notifications.actor')<{ display_name: string | null }>`select display_name from users where id = ${userId}`
  const name = rows[0]?.display_name ?? null
  return name === null ? null : name.slice(0, 200)
}

/** A notifier that records what it was asked (tests of the products that call it). */
export function recordingNotifier(): Notifier & { calls: Array<NotifyInput<NotificationType>> } {
  const calls: Array<NotifyInput<NotificationType>> = []
  return {
    calls,
    async notify(_tx, input) {
      calls.push(input as NotifyInput<NotificationType>)
      return { created: 0, queuedEmails: 0 }
    },
  }
}
