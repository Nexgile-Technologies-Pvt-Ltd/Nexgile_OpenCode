/**
 * Sends the messages of push/queue.ts (EVR-1, docs/cloud/on-the-phone.md). Three jobs, and each may run twice:
 *
 * - `push.send`, a moment after the notification was made. It looks again whether there is still something to say (`reasonNot`): the
 *   person may have read it, had the thread in front of them, lost the right to it or turned the kind off, or somebody answered.
 *   When it is quiet the message is held; otherwise it goes to every device whose session is alive. What a push service does not
 *   take now is tried again for about a day.
 * - `push.held`, when the quiet hours end: what still holds is sent, all of it as one message.
 * - `push.refresh`, when something that was sent is over: the message is taken off the devices, or says what is left.
 *
 * Apple's devices get no message that shows nothing: Safari takes the permission away for it
 * (https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers). The next
 * message, or the app when it is opened, takes the old one away there. Other browsers show a sentence of their own when a site
 * sends too many of them, so a device gets at most `takenBackADay`.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import type { AppLanguageCode, PushKind, PushPayload, PushShows } from '@nexgile/platform-client'
import type { Authorizer } from '../../authz/authorize.ts'
import { languageToWrite, type Speaks, type StoredLanguages } from '../../languages/index.ts'
import { ofThePlatform } from '../../modules/address-lists/came-from.ts'
import { workspacePeopleWho } from '../../modules/runners/access.ts'
import { sessionState } from '../../modules/identity/session-expiry.ts'
import type { Logger } from '../../observability/logger.ts'
import { RetryJobAt } from '../../jobs/registry.ts'
import { isNotificationType, type NotificationType } from '../catalogue.ts'
import { retryDelayMs } from '../email/sender.ts'
import { threadPath } from '../email/templates/index.ts'
import { inLanguage } from '../email/templates/layout.ts'
import { orgWords, type OrgWords } from '../org-words.ts'
import { worksForSeveral } from '../several-places.ts'
import { channelEnabled, preferencesFor, uuidArray } from '../preferences.ts'
import { goneSince, mayStillHave } from '../still.ts'
import { COUNTED, QUIET_GROUP, tagOf } from './groups.ts'
import { arrivalToken, openDevice, type PushKeys } from './keys.ts'
import type { PushMetrics } from './metrics.ts'
import { quietUntil } from './quiet.ts'
import { orgShows, settingsOf, settingsOrDefault } from './store.ts'
import type { ThreadRef } from './threads.ts'
import type { PushRequest, PushResult, PushTransport } from './transport.ts'
import { encryptPush, type VapidTokens } from './web-push.ts'
import { pushWords, shortAnswers, type PushItem, type ThreadWait } from './words.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

export const PUSH_SEND = {
  /** Messages of one person in an hour; more are in the app only. */
  perPersonHour: 60,
  /** What a push service keeps for a device that is off. A question may wait longer than the news that something is finished. */
  ttlMs: { waits: 3 * DAY, finished: DAY, budget: DAY, named: DAY } satisfies Record<PushKind, number>,
  /** Messages to one device in a day that only take something away. */
  takenBackADay: 10,
  /** A device that never said that a message arrived is taken off after so many, when nothing arrived for so long. */
  unanswered: 20,
  unansweredMs: 60 * DAY,
  /** Older than this and not sent (the jobs stood still): it is in the inbox, and nobody is woken up for it. */
  lateMs: DAY,
} as const

/** What the workspace says that a thread waits for. `unknown`: it could not be asked, or it is older than this question. */
export type ThreadNow = { state: 'waits'; wait: ThreadWait } | { state: 'over' } | { state: 'unknown' }

export interface PushSenderOptions {
  db: Db
  jobs: Pick<JobQueue, 'enqueue'>
  keys: PushKeys
  tokens: VapidTokens
  transport: PushTransport
  authorizer: Authorizer
  isOn(orgId: string, userId?: string): boolean
  /** EVR-5: whether the app speaks other languages for somebody. */
  speaks?: Speaks
  /** Whether the organisation refuses people from somewhere (CTL-4). */
  isHeld(orgId: string): boolean
  publicUrl: string
  log: Logger
  metrics?: PushMetrics
  now(): number
  threadNow?: (thread: ThreadRef) => Promise<ThreadNow>
  tellThread?: (thread: ThreadRef, answer: { waitId: string; answer: number; name: string | null }) => Promise<'taken' | 'over'>
}

interface Message {
  id: string
  userId: string
  notificationId: string | null
  type: string
  kind: PushKind
  group: string
  payload: Record<string, unknown> | null
  status: 'pending' | 'held' | 'sent' | 'dropped' | 'closed'
  createdAt: Date
}

interface Device {
  id: string
  kid: string
  sealed: Uint8Array
  service: string
  identityProviderId: string | null
  sessionId: string
  state: 'active' | 'expired'
  /** The person paused the notifications in this browser. */
  isPaused: boolean
}

/** What a run of a job may still do: the last attempt gives up instead of failing. */
export interface Attempt {
  isLast: boolean
  attempt: number
}

export class PushSender {
  constructor(private readonly o: PushSenderOptions) {}

  // ─── push.send ────────────────────────────────────────────────────────────

  async send(orgId: string, messageId: string, attempt: Attempt): Promise<void> {
    const m = await this.o.db.withOrg(orgId, async (tx) => (await this.messages(tx, { id: messageId }))[0] ?? null, { name: 'push.message' })
    if (!m || (m.status !== 'pending' && m.status !== 'sent')) return
    const thread = await this.threadOf(orgId, m)
    if (m.status === 'sent') {
      // a device could not be reached before
      if (thread.state === 'over') await this.o.db.withOrg(orgId, (tx) => this.end(tx, [m.id], 'closed', 'over'), { name: 'push.over' })
      return this.deliver(orgId, m.userId, m.group, m.id, thread, attempt, false)
    }
    const { settings, devices } = await this.person(m.userId)
    const awake = devices.filter((d) => !d.isPaused)
    const until = quietUntil(settings, this.o.now())
    const next = await this.o.db.withOrg(
      orgId,
      async (tx) => {
        const [locked] = await this.messages(tx, { id: messageId, lock: true })
        if (locked?.status !== 'pending') return null
        const why = awake.length === 0 ? (devices.length === 0 ? 'no_device' : 'paused') : await this.reasonNot(tx, locked, thread)
        if (why) {
          await this.end(tx, [m.id], 'dropped', why)
          return null
        }
        if (until !== null) {
          await tx.named('push.hold')`update push_messages set status = 'held', send_after = ${new Date(until)} where org_id = ${orgId} and id = ${m.id}`
          await this.holdUntil(tx, m.userId, until)
          return null
        }
        const others = await this.messages(tx, { userId: m.userId, group: m.group, status: 'sent' })
        // it stands in the place of the one before
        if (!isCounted(m)) await this.end(tx, others.map((x) => x.id), 'closed', 'replaced')
        await this.markSent(tx, [m.id], m.id, awake, thread, await this.shows(tx, settings.shows))
        return { isFirst: others.length === 0 }
      },
      { name: 'push.decide' },
    )
    if (next) await this.deliver(orgId, m.userId, m.group, m.id, thread, attempt, next.isFirst)
  }

  // ─── push.held ────────────────────────────────────────────────────────────

  async held(orgId: string, userId: string, attempt: Attempt): Promise<void> {
    const messages = await this.o.db.withOrg(orgId, (tx) => this.messages(tx, { userId, status: 'held' }), { name: 'push.held' })
    if (messages.length === 0) return
    const { settings, devices } = await this.person(userId)
    const awake = devices.filter((d) => !d.isPaused)
    const until = quietUntil(settings, this.o.now())
    if (until !== null) return void (await this.o.db.withOrg(orgId, (tx) => this.holdUntil(tx, userId, until), { name: 'push.hold' }))
    const threads = new Map<string, ThreadNow>()
    // the last word of each thread is the one that counts
    for (const m of messages) if (!threads.has(m.group)) threads.set(m.group, await this.threadOf(orgId, m))
    const sent = await this.o.db.withOrg(
      orgId,
      async (tx) => {
        const locked = await this.messages(tx, { userId, status: 'held', lock: true })
        const left: Message[] = []
        for (const m of locked) {
          const isReplaced = !isCounted(m) && locked.some((n) => n.group === m.group && n.id > m.id)
          const why = awake.length === 0 ? (devices.length === 0 ? 'no_device' : 'paused') : isReplaced ? 'replaced' : await this.reasonNot(tx, m, threads.get(m.group) ?? { state: 'unknown' })
          if (why) await this.end(tx, [m.id], 'dropped', why)
          else left.push(m)
        }
        const last = left[left.length - 1]
        if (!last) return null
        const group = new Set(left.map((m) => m.group)).size > 1 ? QUIET_GROUP : last.group
        if (group === QUIET_GROUP) await tx.named('push.join')`update push_messages set group_key = ${QUIET_GROUP} where org_id = ${orgId} and id = any(${uuidArray(left.map((m) => m.id))}::uuid[])`
        const thread = threads.get(last.group) ?? { state: 'unknown' as const }
        await this.markSent(tx, left.map((m) => m.id), last.id, awake, thread, group === QUIET_GROUP ? 'waits' : await this.shows(tx, settings.shows))
        return { group, id: last.id, thread }
      },
      { name: 'push.release' },
    )
    if (!sent) return
    try {
      await this.deliver(orgId, userId, sent.group, sent.id, sent.thread, attempt, true)
    } catch (err) {
      if (!(err instanceof RetryJobAt)) throw err
      // nothing is held any more: the message itself goes on
      await this.o.jobs.enqueue({ kind: 'push.send', orgId, payload: { org_id: orgId, message_id: sent.id }, runAt: err.retryAt })
    }
  }

  // ─── push.refresh ─────────────────────────────────────────────────────────

  async refresh(orgId: string, userId: string, group: string, attempt: Attempt): Promise<void> {
    const now = new Date(this.o.now())
    const state = await this.o.db.withOrg(
      orgId,
      async (tx) => {
        const items = await this.messages(tx, { userId, group, status: 'sent', lock: true })
        const read = await this.readOf(tx, items)
        const over = items.filter((m) => m.notificationId !== null && read.has(m.notificationId))
        await this.end(tx, over.map((m) => m.id), 'closed', 'read')
        const left = items.filter((m) => !over.includes(m))
        // one that is on its way says it itself, in the place of the one before
        const [coming] = await tx.named('push.coming')`select 1 from push_messages where org_id = ${orgId} and user_id = ${userId} and group_key = ${group} and status = 'pending'`
        if (coming || (left.length > 0 && over.length === 0)) return null
        const shown = await tx.named('push.shown')<{ messageId: string; deviceId: string }>`
          select d.message_id::text as "messageId", d.device_id::text as "deviceId" from push_deliveries d join push_messages m on m.org_id = d.org_id and m.id = d.message_id
          where m.org_id = ${orgId} and m.user_id = ${userId} and m.group_key = ${group} and d.status = 'sent' and d.closed_at is null and d.sent_at > ${new Date(now.getTime() - PUSH_SEND.ttlMs.waits)}`
        const quiet = await tx.named('push.taken_back')<{ deviceId: string; n: number }>`
          select d.device_id::text as "deviceId", count(*)::int as n from push_deliveries d join push_messages m on m.org_id = d.org_id and m.id = d.message_id
          where m.org_id = ${orgId} and m.user_id = ${userId} and m.created_at > ${new Date(now.getTime() - 4 * DAY)} and d.closed_at > ${new Date(now.getTime() - DAY)} group by 1`
        const org = await orgWords(tx)
        return { left, shown, org, shows: await this.orgShows(tx), tooMany: new Set(quiet.filter((q) => q.n >= PUSH_SEND.takenBackADay).map((q) => q.deviceId)) }
      },
      { name: 'push.refresh' },
    )
    if (!state?.org) return
    const { settings, devices, languages, hasSeveralPlaces } = await this.person(userId)
    const targets = devices.filter((d) => d.state === 'active' && d.service !== 'apple' && !state.tooMany.has(d.id) && state.shown.some((s) => s.deviceId === d.id))
    const tag = tagOf(userId, orgId, group)
    const payloadFor = (token: string): PushPayload => {
      if (state.left.length === 0) return { v: 1, do: 'close', tag, at: now.getTime() }
      const words = pushWords(group, state.left.map(itemOf), least(settings.shows, state.shows), { ...this.renderContext(state.org!, this.speaks(orgId, userId, languages, state.org!.language)), hasSeveralPlaces })
      return { v: 1, do: 'show', tag, title: words.title, body: words.body, path: words.path, again: false, notes: notesOf(state.left), over: [], user: userId, at: now.getTime(), arrived: token }
    }
    let retryAt: number | null = null
    for (const d of targets) {
      const r = await this.post(userId, d, { orgId, id: state.shown.find((s) => s.deviceId === d.id)!.messageId }, payloadFor, { ttlSeconds: DAY / 1000, urgency: 'normal', topic: tag })
      if (r.result === 'later') retryAt = Math.max(retryAt ?? 0, this.o.now() + (r.afterMs ?? retryDelayMs(attempt.attempt)))
      if (r.result === 'sent' && state.left.length === 0) {
        const ids = state.shown.filter((s) => s.deviceId === d.id).map((s) => s.messageId)
        await this.o.db.withOrg(orgId, (tx) => this.takenBack(tx, d.id, ids, now), { name: 'push.taken_back' })
      }
    }
    if (retryAt !== null && !attempt.isLast) throw new RetryJobAt(new Date(retryAt), 'A push service took no message')
  }

  // ─── A message that only tries a device ───────────────────────────────────

  async tryDevice(userId: string, deviceId: string): Promise<'sent' | 'gone' | 'later' | null> {
    const { devices, languages } = await this.person(userId)
    const device = devices.find((d) => d.id === deviceId && d.state === 'active')
    if (!device) return null
    const tag = tagOf(userId, 'try', deviceId)
    const { t } = this.speaks(null, userId, languages)
    const r = await this.post(userId, device, null, (token) => ({
      v: 1, do: 'show', tag, title: String(t('web.push.try.title')), body: String(t('web.push.try.body')), path: '/account/notifications', again: true, notes: [], over: [], user: userId, at: this.o.now(), arrived: token,
    }), { ttlSeconds: 300, urgency: 'high', topic: tag })
    return r.result === 'refused' ? 'later' : r.result
  }

  // ─── push.answer ──────────────────────────────────────────────────────────

  /** Hands on the answer that the person pressed in a message (threads.ts), and says so on their devices when it came too late or did not arrive. */
  async answer(orgId: string, messageId: string, attempt: Attempt): Promise<void> {
    const found = await this.o.db.withOrg(
      orgId,
      async (tx) => {
        const [m] = await tx.named('push.answer_read')<{ userId: string; payload: Record<string, unknown> | null; group: string; waitId: string | null; answered: number | null; state: string | null; name: string | null }>`
          select m.user_id::text as "userId", m.payload, m.group_key as "group", m.wait_id as "waitId", m.answered, m.answer_state as state, u.display_name as name
          from push_messages m join users u on u.id = m.user_id where m.org_id = ${orgId} and m.id = ${messageId}`
        if (!m || m.state !== 'sending' || m.answered === null || !m.waitId || !m.payload) return null
        const { workspaceId, projectSlug, threadId } = m.payload
        if (typeof workspaceId !== 'string' || typeof projectSlug !== 'string' || typeof threadId !== 'string') return null
        // the right may be gone since the press
        const may = (await workspacePeopleWho(tx, workspaceId, 'cowork.approve')).includes(m.userId)
        return { ...m, waitId: m.waitId, answered: m.answered, may, thread: { orgId, workspaceId, projectSlug, threadId, userId: m.userId } }
      },
      { name: 'push.answer' },
    )
    if (!found) return
    let result: 'taken' | 'too_late' | 'failed'
    try {
      const told = found.may && this.o.tellThread ? await this.o.tellThread(found.thread, { waitId: found.waitId, answer: found.answered, name: found.name }) : 'over'
      result = told === 'taken' ? 'taken' : 'too_late'
    } catch (err) {
      if (!attempt.isLast) throw err
      result = 'failed'
    }
    await this.o.db.withOrg(orgId, (tx) => tx.named('push.answer_done')`update push_messages set answer_state = ${result} where org_id = ${orgId} and id = ${messageId} and answer_state = 'sending'`, { name: 'push.answer_done' })
    this.o.metrics?.answers.inc({ result })
    if (result === 'taken') return
    const { devices, languages } = await this.person(found.userId)
    const org = await this.o.db.withOrg(orgId, (tx) => orgWords(tx), { name: 'push.org' })
    if (!org) return
    const words = this.speaks(orgId, found.userId, languages, org.language)
    const { t } = words
    const tag = tagOf(found.userId, orgId, found.group)
    const { workspaceId, projectSlug, threadId } = found.thread
    const at = this.o.now()
    const path = threadPath(this.renderContext(org, words), workspaceId, projectSlug, threadId)
    for (const d of devices.filter((x) => x.state === 'active')) {
      await this.post(found.userId, d, null, (token) => ({
        v: 1, do: 'show', tag, title: String(t(result === 'failed' ? 'web.push.answer.failed' : 'web.push.answer.late')), body: String(t('web.push.open')), path, again: true, notes: [], over: [], user: found.userId, at, arrived: token,
      }), { ttlSeconds: DAY / 1000, urgency: 'high', topic: tag })
    }
  }

  // ─── The parts ────────────────────────────────────────────────────────────

  private async messages(tx: OrgTx, by: { id?: string; userId?: string; group?: string; status?: Message['status']; lock?: boolean }): Promise<Message[]> {
    return tx.named('push.messages')<Message>`
      select id::text as id, user_id::text as "userId", notification_id::text as "notificationId", type, kind, group_key as "group", payload, status, created_at as "createdAt"
      from push_messages where org_id = ${tx.orgId}
        and (${by.id ?? null}::uuid is null or id = ${by.id ?? null}::uuid) and (${by.userId ?? null}::uuid is null or user_id = ${by.userId ?? null}::uuid)
        and (${by.group ?? null}::text is null or group_key = ${by.group ?? null}) and (${by.status ?? null}::text is null or status = ${by.status ?? null})
        and created_at > ${new Date(this.o.now() - 7 * DAY)}
      order by id limit 500 ${by.lock ? tx.fragment`for update` : tx.fragment``}`
  }

  private async person(userId: string) {
    return this.o.db.withUser(
      userId,
      async (tx) => {
        const now = this.o.now()
        const settings = settingsOrDefault(await settingsOf(tx, userId))
        const rows = await tx.named('push.devices')<{
          id: string; kid: string; sealed: Uint8Array; service: string; identityProviderId: string | null; sessionId: string | null
          revokedAt: Date | null; lastSeenAt: Date; idleExpiresAt: Date; absoluteExpiresAt: Date; userDisabledAt: Date | null; userDeletedAt: Date | null; pausedUntil: Date | null; language: string | null; browser_language: string | null
        }>`
          select d.id::text as id, d.kid, d.sealed, d.service, s.identity_provider_id::text as "identityProviderId", s.id::text as "sessionId", s.revoked_at as "revokedAt", s.last_seen_at as "lastSeenAt",
            s.idle_expires_at as "idleExpiresAt", s.absolute_expires_at as "absoluteExpiresAt", u.disabled_at as "userDisabledAt", u.deleted_at as "userDeletedAt", d.paused_until as "pausedUntil", u.language, u.browser_language
          from push_devices d join users u on u.id = d.user_id left join user_sessions s on s.id = d.session_id and s.user_id = d.user_id
          where d.user_id = ${userId} and d.ended_at is null order by d.id`
        const devices: Device[] = []
        const signedOut: string[] = []
        for (const r of rows) {
          const state = r.sessionId === null ? 'revoked' : sessionState(r, now)
          if (state === 'revoked' || state === 'user_disabled') signedOut.push(r.id)
          else devices.push({ id: r.id, kid: r.kid, sealed: r.sealed, service: r.service, identityProviderId: r.identityProviderId, sessionId: r.sessionId!, state: state === 'active' ? 'active' : 'expired', isPaused: r.pausedUntil !== null && r.pausedUntil.getTime() > now })
        }
        if (signedOut.length > 0) await tx.named('push.devices_signed_out')`update push_devices set ended_at = ${new Date(now)}, ended_why = 'signed_out', sealed = null where user_id = ${userId} and id = any(${uuidArray(signedOut)}::uuid[])`
        return { settings, devices, languages: rows[0] ?? null, hasSeveralPlaces: await worksForSeveral(tx, userId) }
      },
      { name: 'push.person' },
    )
  }

  /** What the workspace says of the thread that a message is about; `unknown` for every other message. */
  private async threadOf(orgId: string, m: Message): Promise<ThreadNow> {
    const p = m.payload
    if (!this.o.threadNow || !p || (m.type !== 'thread.needs_you' && m.type !== 'thread.reminder')) return { state: 'unknown' }
    if (typeof p.workspaceId !== 'string' || typeof p.projectSlug !== 'string' || typeof p.threadId !== 'string') return { state: 'unknown' }
    try {
      return await this.o.threadNow({ orgId, workspaceId: p.workspaceId, projectSlug: p.projectSlug, threadId: p.threadId, userId: m.userId })
    } catch (err) {
      this.o.log.debug('A workspace did not say what a thread waits for', { event: 'push_thread', message_id: m.id, error: err instanceof Error ? err.name : 'unknown' })
      return { state: 'unknown' }
    }
  }

  /** Why the person is not told, or null when they are. */
  private async reasonNot(tx: OrgTx, m: Message, thread: ThreadNow): Promise<string | null> {
    if (!this.o.isOn(tx.orgId, m.userId)) return 'switch'
    if (!m.payload || !isNotificationType(m.type)) return 'unknown_type'
    if (!(await orgWords(tx))) return 'org_deleted'
    if (m.status === 'pending' && this.o.now() - m.createdAt.getTime() > PUSH_SEND.lateMs) return 'late'
    const may = await mayStillHave(tx, this.o.authorizer, m.userId, m.type, m.payload)
    if (!may.ok) return may.reason
    if (!channelEnabled(m.type, 'push', tx.orgId, await preferencesFor(tx, [m.userId], m.type))) return 'turned_off'
    if (m.notificationId && (await this.readOf(tx, [m])).has(m.notificationId)) return 'read'
    const gone = await goneSince(tx, m.type, m.payload, { userId: m.userId, since: m.createdAt })
    if (gone) return gone
    if (thread.state === 'over') return 'over'
    const [hour] = await tx.named('push.hour')<{ n: number }>`select count(*)::int as n from push_messages where org_id = ${tx.orgId} and user_id = ${m.userId} and sent_at > ${new Date(this.o.now() - HOUR)}`
    return (hour?.n ?? 0) >= PUSH_SEND.perPersonHour ? 'too_many' : null
  }

  /** The notifications of these that the person has read or put away, or that are gone. */
  private async readOf(tx: OrgTx, messages: readonly Message[]): Promise<Set<string>> {
    const ids = messages.flatMap((m) => (m.notificationId ? [m.notificationId] : []))
    if (ids.length === 0) return new Set()
    const unread = await tx.named('push.unread')<{ id: string }>`select id::text as id from notifications where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and read_at is null and archived_at is null`
    const left = new Set(unread.map((r) => r.id))
    return new Set(ids.filter((id) => !left.has(id)))
  }

  private async end(tx: OrgTx, ids: readonly string[], status: 'dropped' | 'closed', why: string): Promise<void> {
    if (ids.length === 0) return
    const rows = await tx.named('push.end')<{ kind: PushKind }>`
      update push_messages set status = ${status}, why = ${why}, closed_at = ${new Date(this.o.now())} where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and status in ('pending', 'held', 'sent') returning kind`
    if (status === 'dropped') for (const r of rows) this.o.metrics?.messages.inc({ kind: r.kind, result: why })
  }

  private async holdUntil(tx: OrgTx, userId: string, until: number): Promise<void> {
    await this.o.jobs.enqueue({ kind: 'push.held', payload: { org_id: tx.orgId, user_id: userId }, runAt: new Date(until), dedupeKey: `push.held:${tx.orgId}:${userId}:${until}` }, tx)
  }

  private async shows(tx: OrgTx, own: PushShows): Promise<PushShows> {
    return least(own, await this.orgShows(tx))
  }

  /** A phone is anywhere: where an organisation listed its addresses, a message says only that something waits (CTL-4). */
  private async orgShows(tx: OrgTx): Promise<PushShows> {
    return this.o.isHeld(tx.orgId) ? 'waits' : orgShows(tx)
  }

  /** `carrier`: the message that the devices get, in the name of all of `ids`. */
  private async markSent(tx: OrgTx, ids: readonly string[], carrier: string, devices: readonly Device[], thread: ThreadNow, shows: PushShows): Promise<void> {
    const at = new Date(this.o.now())
    const wait = thread.state === 'waits' ? thread.wait : null
    const answers = shows === 'line' && shortAnswers(wait) ? 2 : null
    await tx.named('push.mark_sent')`
      update push_messages set status = 'sent', sent_at = ${at}, wait_id = case when id = ${carrier}::uuid then ${wait?.id ?? null}::text end, answers = case when id = ${carrier}::uuid then ${answers}::smallint end
      where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
    const userId = (await tx.named('push.whose')<{ userId: string }>`select user_id::text as "userId" from push_messages where org_id = ${tx.orgId} and id = ${carrier}`)[0]!.userId
    for (const d of devices) {
      // a device shows only what its own sign-in would open: an organisation can ask for a sign-in of its own (PLT-18)
      const may = await this.o.authorizer.check(tx, ofThePlatform({ kind: 'user', userId, sessionId: d.sessionId, identityProviderId: d.identityProviderId } as const), 'org.read', { orgId: tx.orgId })
      const refused = !may.allow && (may.reason === 'sso_required' || may.reason === 'suspended' || may.reason === 'own_key')
      await tx.named('push.delivery_add')`
        insert into push_deliveries (org_id, message_id, device_id, status, next_at, last_error)
        values (${tx.orgId}, ${carrier}, ${d.id}, ${refused ? 'failed' : 'pending'}, ${refused ? null : at}, ${refused ? may.reason : null}) on conflict do nothing`
    }
  }

  /** Sends the group's message to the devices that did not get it yet; throws `RetryJobAt` when a push service is away. */
  private async deliver(orgId: string, userId: string, group: string, carrier: string, thread: ThreadNow, attempt: Attempt, again: boolean): Promise<void> {
    const now = this.o.now()
    const state = await this.o.db.withOrg(
      orgId,
      async (tx) => {
        const open = await this.messages(tx, { userId, group, status: 'sent' })
        const m = open.find((x) => x.id === carrier)
        const items = m && (group === QUIET_GROUP || isCounted(m)) ? open : m ? [m] : []
        const isLast = m !== undefined && open[open.length - 1]!.id === m.id
        if (!m || !isLast) {
          await tx.named('push.delivery_over')`update push_deliveries set status = 'failed', next_at = null, last_error = ${m ? 'replaced' : 'over'} where org_id = ${orgId} and message_id = ${carrier} and status = 'pending'`
          return null
        }
        const due = await tx.named('push.due')<{ deviceId: string; attempts: number }>`
          select device_id::text as "deviceId", attempts from push_deliveries where org_id = ${orgId} and message_id = ${carrier} and status = 'pending' and next_at <= ${new Date(now + 1000)}`
        const old = await tx.named('push.not_taken_back')<{ messageId: string; deviceId: string; group: string }>`
          select d.message_id::text as "messageId", d.device_id::text as "deviceId", m.group_key as "group" from push_deliveries d join push_messages m on m.org_id = d.org_id and m.id = d.message_id
          where m.org_id = ${orgId} and m.user_id = ${userId} and m.status = 'closed' and m.group_key <> ${group} and d.status = 'sent' and d.closed_at is null and m.created_at > ${new Date(now - 7 * DAY)}
            and not exists (select from push_messages o where o.org_id = m.org_id and o.user_id = m.user_id and o.group_key = m.group_key and o.status in ('pending', 'sent')) order by m.id desc limit 200`
        return { m, items, due, old, org: await orgWords(tx), shows: await this.orgShows(tx) }
      },
      { name: 'push.deliver' },
    )
    if (!state?.org) return
    const { m, items, due, old, org } = state
    const { settings, devices, languages, hasSeveralPlaces } = await this.person(userId)
    const spoken = this.speaks(orgId, userId, languages, org.language)
    const { t } = spoken
    const wait = thread.state === 'waits' && !COUNTED.has(m.kind) && group !== QUIET_GROUP ? thread.wait : null
    const words = pushWords(group, items.map(itemOf), least(settings.shows, state.shows), { ...this.renderContext(org, spoken), hasSeveralPlaces }, wait)
    const tag = tagOf(userId, orgId, group)
    const at = m.createdAt.getTime()
    const isWaiting = items.some((i) => i.kind === 'waits')
    const ttl = PUSH_SEND.ttlMs[isWaiting ? 'waits' : m.kind] - (now - at)

    let retryAt: number | null = null
    await Promise.all(
      due.map(async ({ deviceId, attempts }) => {
        const device = devices.find((d) => d.id === deviceId)
        const mine = old.filter((x) => x.deviceId === deviceId)
        if (!device || ttl < 60_000 || (device.state === 'expired' && !isWaiting)) return this.record(orgId, carrier, deviceId, { result: 'refused', why: device ? 'late' : 'no_device' }, null)
        const isSignedOut = device.state === 'expired'
        const r = await this.post(
          userId,
          device,
          { orgId, id: carrier },
          (token): PushPayload => ({
            v: 1,
            do: 'show',
            tag,
            ...(isSignedOut ? { title: String(t('web.push.signIn.title')), body: String(t('web.push.signIn.body')) } : { title: words.title, body: words.body }),
            path: words.path,
            again: again || m.kind === 'waits' || m.kind === 'named',
            notes: notesOf(items),
            over: [...new Set(mine.map((x) => tagOf(userId, orgId, x.group)))].slice(0, 20),
            ...(words.answers && !isSignedOut
              ? {
                  answers: {
                    to: `/api/v1/orgs/${orgId}/push-messages/${carrier}/answer`,
                    texts: [...words.answers],
                    said: words.answers.map((answer) => String(t('web.push.answer.said', { answer }))),
                    before: String(t('web.push.answer.before')),
                    late: String(t('web.push.answer.late')),
                    failed: String(t('web.push.answer.failed')),
                  },
                }
              : {}),
            user: userId,
            at,
            arrived: token,
          }),
          { ttlSeconds: Math.floor(ttl / 1000), urgency: isWaiting ? 'high' : 'normal', topic: tag },
        )
        const next = r.result === 'later' && !attempt.isLast ? this.o.now() + (r.afterMs ?? retryDelayMs(attempts + 1)) : null
        if (next !== null) retryAt = Math.min(retryAt ?? next, next)
        await this.record(orgId, carrier, deviceId, r, next)
        if (r.result !== 'sent') return
        this.o.metrics?.seconds.observe({ kind: m.kind }, Math.max(0, this.o.now() - at) / 1000)
        if (mine.length > 0) await this.o.db.withOrg(orgId, (tx) => this.takenBack(tx, deviceId, mine.map((x) => x.messageId), new Date(this.o.now())), { name: 'push.taken_back' })
        // whoever is signed out by time hears it once, and allows the device again after they signed in
        if (isSignedOut) await this.endDevice(userId, deviceId, 'signed_out')
      }),
    )
    this.o.metrics?.messages.inc({ kind: m.kind, result: 'sent' })
    if (retryAt !== null) throw new RetryJobAt(new Date(retryAt), 'A push service took no message')
  }

  /** One message to one device: sealed with the device's own keys, and what became of it noted at the device. */
  private async post(userId: string, d: Device, message: { orgId: string; id: string } | null, payloadFor: (token: string) => PushPayload, how: Pick<PushRequest, 'ttlSeconds' | 'urgency' | 'topic'>): Promise<PushResult> {
    const key = await this.o.keys.byId(d.kid)
    if (!key) {
      await this.endDevice(userId, d.id, 'key')
      return { result: 'gone' }
    }
    const to = openDevice(key, d.id, d.sealed)
    const body = encryptPush(new TextEncoder().encode(JSON.stringify(payloadFor(arrivalToken(key, d.id, message)))), to)
    const r = await this.o.transport({ endpoint: to.endpoint, body, authorization: await this.o.tokens.for(key, to.endpoint), ...how })
    this.o.metrics?.sends.inc({ service: d.service, result: r.result })
    if (r.result === 'refused') this.o.log.warn('A push service refused a message', { event: 'push_refused', service: d.service, device_id: d.id, reason: r.why })
    if (r.result === 'gone') await this.endDevice(userId, d.id, 'gone')
    if (r.result === 'sent') {
      const at = new Date(this.o.now())
      await this.o.db.withUser(
        userId,
        (tx) => tx.named('push.device_sent')`
          update push_devices set last_sent_at = ${at}, unanswered = unanswered + 1,
            ended_at = case when unanswered + 1 >= ${PUSH_SEND.unanswered} and coalesce(last_arrived_at, created_at) < ${new Date(at.getTime() - PUSH_SEND.unansweredMs)} then ${at}::timestamptz end,
            ended_why = case when unanswered + 1 >= ${PUSH_SEND.unanswered} and coalesce(last_arrived_at, created_at) < ${new Date(at.getTime() - PUSH_SEND.unansweredMs)} then 'unanswered' end,
            sealed = case when unanswered + 1 >= ${PUSH_SEND.unanswered} and coalesce(last_arrived_at, created_at) < ${new Date(at.getTime() - PUSH_SEND.unansweredMs)} then null else sealed end
          where id = ${d.id} and user_id = ${userId} and ended_at is null`,
        { name: 'push.device_sent' },
      )
    }
    return r
  }

  private async record(orgId: string, messageId: string, deviceId: string, r: PushResult, nextAt: number | null): Promise<void> {
    const at = new Date(this.o.now())
    const status = r.result === 'sent' ? 'sent' : nextAt !== null ? 'pending' : 'failed'
    await this.o.db.withOrg(
      orgId,
      (tx) => tx.named('push.delivery_done')`
        update push_deliveries set status = ${status}, attempts = attempts + 1, next_at = ${nextAt === null ? null : new Date(nextAt)}, sent_at = ${status === 'sent' ? at : null}, last_error = ${'why' in r ? r.why : r.result === 'gone' ? 'gone' : null}
        where org_id = ${orgId} and message_id = ${messageId} and device_id = ${deviceId} and status = 'pending'`,
      { name: 'push.delivery_done' },
    )
  }

  private async takenBack(tx: OrgTx, deviceId: string, messageIds: readonly string[], at: Date): Promise<void> {
    await tx.named('push.deliveries_closed')`update push_deliveries set closed_at = ${at} where org_id = ${tx.orgId} and device_id = ${deviceId} and message_id = any(${uuidArray([...new Set(messageIds)])}::uuid[]) and closed_at is null`
  }

  private async endDevice(userId: string, deviceId: string, why: 'gone' | 'signed_out' | 'key'): Promise<void> {
    await this.o.db.withUser(
      userId,
      (tx) => tx.named('push.device_over')`update push_devices set ended_at = ${new Date(this.o.now())}, ended_why = ${why}, sealed = null where id = ${deviceId} and user_id = ${userId} and ended_at is null`,
      { name: 'push.device_over' },
    )
  }

  private speaks(orgId: string | null, userId: string, languages: StoredLanguages | null, standard: AppLanguageCode | null = null) {
    return inLanguage(languageToWrite(this.o.speaks, { ...(orgId ? { orgId } : {}), userId }, languages, standard))
  }

  private renderContext(org: OrgWords, language: ReturnType<typeof inLanguage>) {
    return { ...language, publicUrl: this.o.publicUrl, orgName: org.name, orgSlug: org.slug, personal: org.personal, usesAi: org.usesAi, detail: org.detail }
  }
}

const itemOf = (m: Message): PushItem => ({ type: m.type as NotificationType, kind: m.kind, payload: m.payload ?? {} })
const notesOf = (items: readonly Message[]): string[] => items.flatMap((m) => (m.notificationId ? [m.notificationId] : [])).slice(-20)
/** Whether the messages of its group are counted in one; of the others the newest stands for all. */
const isCounted = (m: Pick<Message, 'kind'>): boolean => COUNTED.has(m.kind) || m.kind === 'named'
const least = (a: PushShows, b: PushShows): PushShows => (a === 'line' && b === 'line' ? 'line' : 'waits')
