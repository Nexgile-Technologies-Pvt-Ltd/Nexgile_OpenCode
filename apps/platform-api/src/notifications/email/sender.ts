/**
 * The `email.send` job (PLT-12 steps 8 and 9): sends the outbox.
 *
 * Every run claims due rows (`pending` whose `send_after` has come, and `sending` rows whose worker's lease ended:
 * a worker that died after the provider accepted the message sends it again with the same idempotency key) through
 * `Db.system('email.send')`, then for each row:
 *
 * 1. checks it again: the address is not suppressed; for a person, they are still a member, their address is still
 *    their verified primary address, email is still on for the type, and they may still see the resource; for an
 *    invitation, it is still open with the same token; for an agent's suggestions and an automation's calls, at least one still waits. A row
 *    that fails a check ends `cancelled` (or `suppressed`);
 * 2. applies the limits: 3 invitation emails per address a day (a fourth is `cancelled`, `daily_invitation_limit`),
 *    20 emails per person an hour (the rest join their next digest), 1,000 per organisation an hour (the rest wait),
 *    and `PLATFORM_EMAIL_MAX_PER_MINUTE` for the deployment. The messages to people who wrote feedback (FDB-3) are at most
 *    300 of an organisation's thousand an hour, 1,000 a day and 3 to one address a day, so that a team with many of them
 *    still gets its other emails in time; the rest wait;
 * 3. for a batched row, takes every pending batched row of the same person and organisation into one digest;
 * 4. renders at send time (templates/), sends, and records the result: `sent` (data cleared),
 *    `failed` for `EmailPermanentError` (a bounce also suppresses the address), or back to `pending` with PLT-02's
 *    backoff (`min(2^attempts × 10 s, 1 h)`) for anything else, `failed` after about a day of it: a mail server that is away for the night loses nothing.
 *
 * Nobody gets an email twice because a mail server is slow. Before each row, a run holds it anew, and leaves it out when another run has it by then; and
 * a send has four minutes, less than a row is held: the server says yes when it has looked at the message, and whoever goes away before that sends it again.
 *
 * Each attempt logs `email_send` with the outbox id, template, provider and result, never the address or content.
 */
import { timingSafeEqual } from 'node:crypto'
import type { Db, OrgTx, Tx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { Authorizer } from '../../authz/authorize.ts'
import { invitationTokenHash } from '../../modules/orgs/invitation-token.ts'
import type { Logger } from '../../observability/logger.ts'
import { isNotificationType, notificationTypeSpec, type NotificationPayload, type NotificationType } from '../catalogue.ts'
import { mayStillTell, noteTold, type ToldResult } from '../../feedback/told.ts'
import { unpackEncrypted, type DecryptForOrg } from '../email-data.ts'
import type { NotificationMetrics } from '../metrics.ts'
import { orgWords, type OrgWords } from '../org-words.ts'
import { worksForSeveral } from '../several-places.ts'
import { channelEnabled, isFixedEmail, preferencesFor, uuidArray } from '../preferences.ts'
import { INVITATION_EMAILS_PER_DAY, invitationEmailsSent, isInvitationEmail } from './invitation-limit.ts'
import { goneSince, mayStillHave } from '../still.ts'
import { EMAIL_SEND_TIMEOUT_MS, EmailPermanentError, EmailTransientError, errorText, fromNamed, nameOf, type EmailProvider } from './provider.ts'
import { suppressionOf, suppressIn } from './suppressions.ts'
import { EMAILS_PER_PERSON_HOUR } from '../../config.ts'
import { languageToWrite, type Speaks, type StoredLanguages } from '../../languages/index.ts'
import { TemplateLinkError } from './templates/html.ts'
import { renderDigest, renderEmail, type DigestItem } from './templates/index.ts'
import { signUnsubscribeToken, type UnsubscribeScope } from '../unsubscribe-token.ts'
import { inLanguage, type RenderContext, type RenderedEmail } from './templates/layout.ts'

export const EMAIL_LIMITS = {
  /** Another number only on a developer's stack: `PLATFORM_EMAIL_MAX_PER_PERSON_HOUR`. */
  perRecipientPerHour: EMAILS_PER_PERSON_HOUR,
  perOrgPerHour: 1000,
  invitationsPerAddressPerDay: INVITATION_EMAILS_PER_DAY,
  /** FDB-3's messages to people outside who wrote feedback. */
  toldPerOrgPerHour: 300,
  toldPerOrgPerDay: 1000,
  toldPerAddressPerDay: 3,
  /** The first seven waits take 42 minutes, and each one after the ninth an hour: about a day in all. */
  maxAttempts: 32,
  /** How long a claimed row is this worker's before another may claim it again: longer than a send may take. */
  leaseMs: EMAIL_SEND_TIMEOUT_MS + 60_000,
  sendTimeoutMs: EMAIL_SEND_TIMEOUT_MS,
  /** Rows claimed at a time. What is claimed waits behind a slow one, and what is not goes out with the next run. */
  batch: 10,
  /** Claims per run (a run sends at most batch × rounds emails). */
  rounds: 100,
  /** Pending batched rows one digest takes at most (it lists 20 and counts the rest). */
  digestRows: 500,
} as const

export type EmailLimits = { -readonly [K in keyof typeof EMAIL_LIMITS]: number }

/** The preferences page every email to a person links to (WEB-15). */
export const PREFERENCES_PATH = '/account/notifications'

export interface EmailSenderOptions {
  db: Db
  provider: EmailProvider
  authorizer: Authorizer
  decryptForOrg: DecryptForOrg
  auditSink: AuditSink
  log: Logger
  metrics?: NotificationMetrics
  from: string
  replyTo: string | null
  /** PLATFORM_PUBLIC_URL: every link of every email is on it. */
  publicUrl: string
  /** CTL-10 (`RenderContext.isSingleOrg`). */
  isSingleOrg?: boolean
  maxPerMinute: number
  now(): Date
  limits?: Partial<EmailLimits>
  /** PLATFORM_UNSUBSCRIBE_KEY: signs the unsubscribe links of every email that is not mandatory (none without it). */
  unsubscribeKey?: Uint8Array
  /** FDB-3: whether messages to people who wrote feedback are sent for the organisation (`specs.feedback_told`); they wait while not. */
  tellsPeople?: (orgId: string) => boolean
  /** EVR-5: whether the app speaks other languages for somebody (`cloud.languages`); everybody gets English without it. */
  speaks?: Speaks
}

export interface SendSummary {
  claimed: number
  sent: number
  retried: number
  failed: number
  suppressed: number
  cancelled: number
  deferred: number
}

interface OutboxRow {
  id: string
  org_id: string
  user_id: string | null
  to_address: string
  template: string
  data: Record<string, unknown> | null
  data_encrypted: Uint8Array | null
  attempts: number
  digest: boolean
  created_at: Date
}

/** `guest`: the person is not a member but a guest of the organisation (SGN-2): the links are those of their own page. */
type Check = { ok: true; data: unknown; guest: boolean; languages: StoredLanguages | null } | { ok: false; status: 'cancelled'; reason: string }

interface UnsubscribeLinks {
  page: string
  /** Null for an email with one link of its own. */
  pageAll: string | null
  headers: Record<string, string>
}

const HOUR = 3_600_000
/** An email of a kind that came with a newer release waits for it: both run side by side while an update is put in place. After a day nobody knows it. */
const NEWER_AGAIN_MS = 5 * 60_000
const NEWER_WITHIN_MS = 24 * HOUR
const DAY = 24 * HOUR

/** PLT-02's backoff after attempt `n` (1 for the first), or the provider's own wait. */
export function retryDelayMs(attempt: number, retryAfterSeconds?: number): number {
  if (retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) return Math.min(retryAfterSeconds, 86_400) * 1000
  return Math.min(2 ** attempt * 10_000, HOUR)
}

export function createEmailSender(o: EmailSenderOptions): { run(): Promise<SendSummary> } {
  const limits: EmailLimits = { ...EMAIL_LIMITS, ...o.limits }
  const product = nameOf(o.from)

  const system = <T>(name: string, fn: (tx: Tx) => Promise<T>) => o.db.system('email.send', fn, { name })

  /** CTL-9: of an organisation whose own key was taken away go out only the mail that says so and the one about its deletion. Its others wait, as its jobs do: they say what nobody may read now. */
  async function claim(n: number, now: Date): Promise<OutboxRow[]> {
    const lease = new Date(now.getTime() + limits.leaseMs)
    return system('email.claim', (tx) =>
      tx.named('email.claim')<OutboxRow>`
        with due as (
          select id from email_outbox
          where ((status = 'pending' and send_after <= ${now}) or (status = 'sending' and locked_until < ${now}))
            and (template in ('customer_key.locked', 'org.deletion_scheduled') or org_id is null or org_id not in (select l.id from organizations l where l.key_locked_at is not null))
          order by send_after, id
          limit ${n}
          for update skip locked
        )
        update email_outbox o set status = 'sending', locked_until = ${lease}, attempts = o.attempts + 1, sent_with = null
        from due where o.id = due.id
        returning o.id, o.org_id, o.user_id, o.to_address::text as to_address, o.template, o.data, o.data_encrypted, o.attempts, o.digest, o.created_at`,
    )
  }

  /** Rows as this run claimed them: each claim counts one attempt more, so one that another run has taken since is none of them. */
  const claimedAs = (tx: Tx, rows: readonly OutboxRow[]) =>
    tx.fragment`(id, attempts) in (select * from unnest(${uuidArray(rows.map((r) => r.id))}::uuid[], ${`{${rows.map((r) => r.attempts).join(',')}}`}::int[])) and status = 'sending' and sent_with is null`

  /** Whether the row is still this run's, which then holds it for as long as a send may take. Its lease can have ended while the ones before it were sent, and another run has it since. */
  async function hold(tx: Tx, row: OutboxRow, now: Date): Promise<boolean> {
    const held = await tx.named('email.hold')`update email_outbox set locked_until = ${new Date(now.getTime() + limits.leaseMs)} where ${claimedAs(tx, [row])} returning 1`
    return held.length > 0
  }

  async function sentSince(since: Date): Promise<number> {
    const [r] = await system('email.rate', (tx) => tx.named('email.sent_last_minute')<{ n: number }>`select count(*)::int as n from email_outbox where status = 'sent' and sent_with is null and sent_at > ${since}`)
    return r?.n ?? 0
  }

  /** Ends rows with a final status; their data is cleared. */
  async function finish(ids: string[], status: 'sent' | 'failed' | 'suppressed' | 'cancelled', fields: { lastError?: string | null; providerMessageId?: string | null; at: Date; told?: ToldResult | undefined }): Promise<void> {
    if (ids.length === 0) return
    await system('email.finish', async (tx) => {
      if (fields.told) await noteTold(tx, ids, fields.told, fields.at)
      await tx.named('email.finish')`
        update email_outbox set status = ${status}, locked_until = null, data = null, data_encrypted = null,
          last_error = ${fields.lastError ?? null},
          provider_message_id = coalesce(${fields.providerMessageId ?? null}, provider_message_id),
          sent_at = ${status === 'sent' ? fields.at : null}
        where id = any(${uuidArray(ids)}::uuid[])`
    })
  }

  /** Puts rows back to `pending` (a retry of the leader; a digest's other rows as they were). */
  async function release(ids: string[], fields: { sendAfter?: Date; lastError?: string | null; uncount?: boolean; digest?: boolean; told?: ToldResult | undefined }): Promise<void> {
    if (ids.length === 0) return
    await system('email.release', async (tx) => {
      if (fields.told) await noteTold(tx, ids, fields.told, o.now())
      await tx.named('email.release')`
        update email_outbox set status = 'pending', locked_until = null, sent_with = null,
          send_after = coalesce(${fields.sendAfter ?? null}, send_after),
          last_error = coalesce(${fields.lastError ?? null}, last_error),
          attempts = case when ${fields.uncount === true} then greatest(attempts - 1, 0) else attempts end,
          digest = digest or ${fields.digest === true}
        where id = any(${uuidArray(ids)}::uuid[])`
    })
  }

  /** FDB-3: what the message's own row is told; nothing for every other type. */
  const told = (template: string, result: ToldResult): ToldResult | undefined => (template === 'feedback.live' ? result : undefined)

  function count(template: string, result: string, n = 1): void {
    o.metrics?.sent.inc({ template, result }, n)
  }

  function logSend(row: OutboxRow, template: string, result: string, extra: Record<string, unknown> = {}): void {
    const fields = { event: 'email_send', outbox_id: row.id, template, provider: o.provider.name, result, attempt: row.attempts, ...extra }
    if (result === 'failed') o.log.warn('Email not sent', fields)
    else o.log.info(result === 'sent' ? 'Email sent' : 'Email not sent now', fields)
  }

  async function dataOf(tx: OrgTx, row: OutboxRow): Promise<unknown> {
    if (row.data_encrypted) {
      const plain = await o.decryptForOrg(tx, { label: 'email-outbox', id: row.id }, unpackEncrypted(new Uint8Array(row.data_encrypted)))
      return JSON.parse(new TextDecoder().decode(plain))
    }
    if (row.data === null) throw new Error('email data was cleared')
    return row.data
  }

  /** The checks at send time of one row (step 8), in the row's organisation. */
  async function check(tx: OrgTx, row: OutboxRow, type: NotificationType, now: Date): Promise<Check> {
    const spec = notificationTypeSpec(type)
    const data = await dataOf(tx, row)
    let guest = false
    let languages: StoredLanguages | null = null
    if (row.user_id) {
      const may = await mayStillHave(tx, o.authorizer, row.user_id, type, data)
      if (!may.ok && may.reason === 'not_a_member') return { ok: false, status: 'cancelled', reason: may.reason }
      const [person] = await tx.named('email.person')<{ primary_email: string | null; email_verified: boolean } & StoredLanguages>`
        select primary_email::text as primary_email, email_verified, language, browser_language from users where id = ${row.user_id} and deleted_at is null and disabled_at is null`
      if (!person || !person.email_verified || !person.primary_email) return { ok: false, status: 'cancelled', reason: 'address_not_verified' }
      if (person.primary_email.toLowerCase() !== row.to_address.toLowerCase()) return { ok: false, status: 'cancelled', reason: 'address_changed' }
      if (!channelEnabled(type, 'email', tx.orgId, await preferencesFor(tx, [row.user_id], type))) return { ok: false, status: 'cancelled', reason: 'email_turned_off' }
      if (!may.ok) return { ok: false, status: 'cancelled', reason: may.reason }
      guest = may.guest
      languages = { language: person.language, browser_language: person.browser_language }
    }
    if (type === 'feedback.live') {
      // the theme came back, or the person's address was deleted since
      const may = await mayStillTell(tx, (data as NotificationPayload<'feedback.live'>).toldId, row.to_address)
      if (!may.ok) return { ok: false, status: 'cancelled', reason: may.reason }
    }
    if (type === 'automations.run_waits' || type === 'specs.suggestion.proposed') {
      const gone = await goneSince(tx, type, data, { userId: row.user_id, since: now })
      if (gone) return { ok: false, status: 'cancelled', reason: gone }
    }
    if (type === 'setup.step_ending') {
      // taken back, finished, or given 7 more days since
      const { handoverId, expiresAt } = data as NotificationPayload<'setup.step_ending'>
      const [step] = await tx.named('email.setup_step')<{ expiresAt: Date }>`select expires_at as "expiresAt" from setup_handovers where id = ${handoverId}::uuid and org_id = ${tx.orgId} and revoked_at is null and expires_at > ${now}`
      if (step?.expiresAt.getTime() !== Date.parse(expiresAt)) return { ok: false, status: 'cancelled', reason: 'step_closed' }
    }
    if (isInvitationEmail(type)) {
      const sent = data as { invitationId?: string; acceptUrl?: string; handoverId?: string; url?: string }
      const p = type === 'setup.step_received' ? { invitationId: sent.handoverId, acceptUrl: sent.url } : sent
      const table = type === 'invitation.received' ? tx.fragment`invitations` : type === 'setup.step_received' ? tx.fragment`setup_handovers` : tx.fragment`guest_invitations`
      // a step that they have open gets a new link with 7 more days; an invitation is over once it was accepted
      const [inv] = await tx.named('email.invitation')<{ open: boolean; token_hash: Uint8Array }>`
        select (${type === 'setup.step_received' ? tx.fragment`true` : tx.fragment`accepted_at is null`} and revoked_at is null and expires_at > ${now}) as open, token_hash
        from ${table} where id = ${p.invitationId ?? null}::uuid and org_id = ${tx.orgId}`
      if (!inv || !inv.open) return { ok: false, status: 'cancelled', reason: 'invitation_closed' }
      // A resend makes a new token: an email still queued with the old link is not sent.
      const hash = p.acceptUrl ? invitationTokenHash(new URL(p.acceptUrl).hash.replace(/^#token=/, '')) : null
      const stored = new Uint8Array(inv.token_hash)
      if (!hash || hash.length !== stored.length || !timingSafeEqual(hash, stored)) return { ok: false, status: 'cancelled', reason: 'invitation_resent' }
    }
    return { ok: true, data, guest, languages }
  }

  /** A limit that stops this row now: cancel it, or move it (into the next digest, or later). */
  async function limitOf(row: OutboxRow, type: NotificationType, now: Date): Promise<{ cancel: string } | { later: Date; digest: boolean } | null> {
    const spec = notificationTypeSpec(type)
    return system('email.limits', async (tx) => {
      if (isInvitationEmail(type)) {
        if ((await invitationEmailsSent(tx, row.to_address, now.getTime())) >= limits.invitationsPerAddressPerDay) return { cancel: 'daily_invitation_limit' }
      }
      if (row.user_id && !spec.mandatory) {
        const [r] = await tx.named('email.recipient_count')<{ n: number; first: Date | null }>`
          select count(*)::int as n, min(sent_at) as first from email_outbox
          where user_id = ${row.user_id} and status = 'sent' and sent_with is null and sent_at > ${new Date(now.getTime() - HOUR)}`
        if ((r?.n ?? 0) >= limits.perRecipientPerHour) return { later: new Date((r?.first ?? now).getTime() + HOUR), digest: true }
      }
      if (type === 'feedback.live') {
        const later = await toldLimit(tx, row, now)
        if (later) return { later, digest: false }
      }
      const [r] = await tx.named('email.org_count')<{ n: number; first: Date | null }>`
        select count(*)::int as n, min(sent_at) as first from email_outbox
        where org_id = ${row.org_id} and status = 'sent' and sent_with is null and sent_at > ${new Date(now.getTime() - HOUR)}`
      if ((r?.n ?? 0) >= limits.perOrgPerHour) return { later: new Date((r?.first ?? now).getTime() + HOUR), digest: false }
      return null
    })
  }

  /** When the next message to people who wrote feedback may go out, if not now (see the file comment). */
  async function toldLimit(tx: Tx, row: OutboxRow, now: Date): Promise<Date | null> {
    if (o.tellsPeople && !o.tellsPeople(row.org_id)) return new Date(now.getTime() + HOUR)
    const [r] = await tx.named('email.told_count')<{ hour: number; firstOfHour: Date | null; day: number; firstOfDay: Date | null; address: number; firstToAddress: Date | null }>`
      select (count(*) filter (where e.sent_at > ${new Date(now.getTime() - HOUR)}))::int as hour, min(e.sent_at) filter (where e.sent_at > ${new Date(now.getTime() - HOUR)}) as "firstOfHour",
        count(*)::int as day, min(e.sent_at) as "firstOfDay",
        (count(*) filter (where e.to_address = ${row.to_address}::citext))::int as address, min(e.sent_at) filter (where e.to_address = ${row.to_address}::citext) as "firstToAddress"
      from email_outbox e
      where e.org_id = ${row.org_id} and e.template = 'feedback.live' and e.status = 'sent' and e.sent_with is null and e.sent_at > ${new Date(now.getTime() - DAY)}`
    if (!r) return null
    const next = (first: Date | null, ms: number) => new Date(new Date(first ?? now).getTime() + ms)
    if (r.address >= limits.toldPerAddressPerDay) return next(r.firstToAddress, DAY)
    if (r.day >= limits.toldPerOrgPerDay) return next(r.firstOfDay, DAY)
    return r.hour >= limits.toldPerOrgPerHour ? next(r.firstOfHour, HOUR) : null
  }

  /**
   * The other batched rows of the leader's person and organisation, taken into its digest: the pending ones, and
   * `claimed`, the ones this run claimed with it (due at the same time).
   */
  async function gather(leader: OutboxRow, claimed: readonly OutboxRow[], now: Date): Promise<OutboxRow[]> {
    if (!leader.digest || !leader.user_id) return []
    const lease = new Date(now.getTime() + limits.leaseMs)
    return system('email.gather', (tx) =>
      tx.named('email.digest_gather')<OutboxRow>`
        with mine as (
          select id from email_outbox
          where user_id = ${leader.user_id} and org_id = ${leader.org_id} and digest and id <> ${leader.id}
            and (status = 'pending' or (${claimedAs(tx, claimed)}))
          order by created_at, id
          limit ${limits.digestRows - 1}
          for update skip locked
        )
        update email_outbox o set status = 'sending', locked_until = ${lease}, sent_with = ${leader.id}
        from mine where o.id = mine.id
        returning o.id, o.org_id, o.user_id, o.to_address::text as to_address, o.template, o.data, o.data_encrypted, o.attempts, o.digest, o.created_at`,
    )
  }

  /** False: it has waited long enough. */
  async function leftToNewer(row: OutboxRow, now: Date): Promise<boolean> {
    if (now.getTime() - row.created_at.getTime() >= NEWER_WITHIN_MS) return false
    await release([row.id], { sendAfter: new Date(now.getTime() + NEWER_AGAIN_MS), uncount: true })
    return true
  }

  async function processRow(row: OutboxRow, summary: SendSummary, claimedWith: readonly OutboxRow[] = []): Promise<void> {
    const now = o.now()
    if (!isNotificationType(row.template)) {
      if (await leftToNewer(row, now)) {
        summary.deferred++
        count('unknown', 'deferred')
        logSend(row, 'unknown', 'deferred')
        return
      }
      await finish([row.id], 'failed', { lastError: `unknown template ${row.template.slice(0, 100)}`, at: now })
      summary.failed++
      count('unknown', 'failed')
      logSend(row, 'unknown', 'failed')
      return
    }
    const type = row.template

    // 1. whether it is still this run's, the suppression list, then the checks of the row in its organisation
    const { isHeld, suppressed, isFixed } = await system('email.suppression_check', async (tx) => ({ isHeld: await hold(tx, row, now), suppressed: await suppressionOf(tx, row.to_address), isFixed: row.user_id !== null && (await isFixedEmail(tx, row.org_id, type)) }))
    if (!isHeld) return
    // somebody who wanted no more emails still gets the ones their account needs, and those that their organisation has fixed
    if (suppressed && !(suppressed === 'unsubscribed_all' && (isFixed || (notificationTypeSpec(type).mandatory && !notificationTypeSpec(type).ownStopLink)))) {
      await finish([row.id], 'suppressed', { lastError: `suppressed: ${suppressed}`, at: now, told: told(type, 'blocked') })
      summary.suppressed++
      count(type, 'suppressed')
      logSend(row, type, 'suppressed', { reason: suppressed })
      return
    }

    let org: OrgWords | null = null
    let leaderCheck: Check
    let hasSeveralPlaces = false
    try {
      ;({ org, leaderCheck } = await o.db.withOrg(row.org_id, async (tx) => {
        // OPS-07: a type that is sent for a deleted one
        const info = await orgWords(tx, notificationTypeSpec(type).sentForDeletedOrg === true)
        if (!info) return { org: null, leaderCheck: { ok: false, status: 'cancelled', reason: 'organization_deleted' } as Check }
        return { org: info, leaderCheck: await check(tx, row, type, now) }
      }, { name: 'email.check' }))
      const userId = row.user_id
      if (leaderCheck.ok && userId) hasSeveralPlaces = await o.db.withUser(userId, (tx) => worksForSeveral(tx, userId), { name: 'email.several_places' })
    } catch (err) {
      await retryOrFail(row, [], type, err, summary)
      return
    }
    if (!leaderCheck.ok || !org) {
      const reason = leaderCheck.ok ? 'organization_deleted' : leaderCheck.reason
      await finish([row.id], 'cancelled', { lastError: reason, at: now, told: told(type, reason === 'not_live' ? 'not_live' : 'address_gone') })
      summary.cancelled++
      count(type, 'cancelled')
      logSend(row, type, 'cancelled', { reason })
      return
    }

    // 2. the limits
    const limit = await limitOf(row, type, now)
    if (limit && 'cancel' in limit) {
      await finish([row.id], 'cancelled', { lastError: limit.cancel, at: now })
      summary.cancelled++
      count(type, 'cancelled')
      logSend(row, type, 'cancelled', { reason: limit.cancel })
      return
    }
    if (limit) {
      await release([row.id], { sendAfter: limit.later, uncount: true, digest: limit.digest, told: told(type, 'later') })
      summary.deferred++
      count(type, 'deferred')
      logSend(row, type, 'deferred', { send_after: limit.later.toISOString(), digest: limit.digest })
      return
    }

    // 3. a digest takes the person's other pending batched rows in this organisation
    const others = await gather(row, claimedWith, now)
    const items: Array<{ row: OutboxRow; item: DigestItem }> = [{ row, item: { type, data: leaderCheck.data } }]
    if (others.length > 0) {
      const dropped: Array<{ row: OutboxRow; reason: string }> = []
      await o.db.withOrg(row.org_id, async (tx) => {
        for (const other of others) {
          if (!isNotificationType(other.template)) {
            dropped.push({ row: other, reason: 'unknown_template' })
            continue
          }
          const c = await check(tx, other, other.template, now)
          if (c.ok) items.push({ row: other, item: { type: other.template, data: c.data } })
          else dropped.push({ row: other, reason: c.reason })
        }
      }, { name: 'email.check_digest' })
      for (const d of dropped) {
        if (d.reason === 'unknown_template' && (await leftToNewer(d.row, now))) continue
        await finish([d.row.id], 'cancelled', { lastError: d.reason, at: now })
        summary.cancelled++
        count(d.row.template, 'cancelled')
      }
    }
    const carried = items.slice(1).map((i) => i.row.id)
    // oldest first: the statement that takes them answers in no order (ids are UUIDv7, so in the order they were made)
    items.sort((a, b) => (a.row.id < b.row.id ? -1 : 1))
    const template = items.length > 1 ? 'digest' : type
    const links = unsubscribeLinks(row, type, items.length > 1, isFixed, now, leaderCheck.data)

    // 4. render, send, record
    let email: RenderedEmail
    try {
      const ctx: RenderContext = {
        ...inLanguage(languageToWrite(o.speaks, { orgId: row.org_id, userId: row.user_id }, leaderCheck.languages, org.language)),
        publicUrl: o.publicUrl,
        ...(o.isSingleOrg && { isSingleOrg: true }),
        orgName: org.name,
        orgSlug: org.slug,
        personal: org.personal,
        hasSeveralPlaces,
        usesAi: org.usesAi,
        ...(product ? { product } : {}),
        // a guest's email names no spec and no project of an organisation that is not theirs
        detail: leaderCheck.guest ? 'minimal' : org.detail,
        guest: leaderCheck.guest,
        fixed: isFixed && items.length === 1,
        replyTo: o.replyTo,
        preferencesPath: row.user_id ? PREFERENCES_PATH : null,
        unsubscribeUrl: links?.page ?? null,
        unsubscribeAllUrl: links?.pageAll ?? null,
      }
      email = items.length > 1 ? renderDigest(items.map((i) => i.item), ctx) : renderEmail(type, leaderCheck.data, ctx)
    } catch (err) {
      // a payload that no longer parses or a link off PLATFORM_PUBLIC_URL: a bug, not worth retrying
      const reason = err instanceof TemplateLinkError ? `render: ${err.message}` : `render: ${errorText(err)}`
      await finish([row.id, ...carried], 'failed', { lastError: reason, at: now, told: told(type, 'failed') })
      summary.failed += 1 + carried.length
      count(template, 'failed')
      logSend(row, template, 'failed', { reason: 'render', items: items.length })
      return
    }

    const started = performance.now()
    try {
      const { providerMessageId } = await o.provider.send(
        {
          to: row.to_address,
          from: email.from ? fromNamed(o.from, email.from) : o.from,
          ...(o.replyTo ? { replyTo: o.replyTo } : {}),
          subject: email.subject,
          text: email.text,
          html: email.html,
          headers: { 'X-Nexgile-Notification': template, ...(row.user_id && { 'X-Nexgile-Organisation': org.slug }), ...(links?.headers ?? {}) },
          idempotencyKey: row.id,
        },
        AbortSignal.timeout(limits.sendTimeoutMs),
      )
      o.metrics?.sendSeconds.observe(undefined, (performance.now() - started) / 1000)
      const at = o.now()
      await finish([row.id, ...carried], 'sent', { providerMessageId: providerMessageId.slice(0, 500), at, told: told(type, 'sent') })
      summary.sent++
      count(template, 'sent')
      logSend(row, template, 'sent', { items: items.length })
    } catch (err) {
      await retryOrFail(row, carried, template, err, summary)
    }
  }

  /**
   * The unsubscribe links of an email to a person that is not mandatory (RFC 8058): the footer's links to WEB-15's
   * page (the token in the fragment), and with an https PLATFORM_PUBLIC_URL the List-Unsubscribe headers (exactly
   * one https URI, with the token in the query string, and List-Unsubscribe-Post). FDB-3: a message to somebody outside who
   * wrote feedback has one of its own, to be forgotten.
   */
  function unsubscribeLinks(row: OutboxRow, type: NotificationType, digest: boolean, isFixed: boolean, now: Date, data: unknown): UnsubscribeLinks | null {
    if (!o.unsubscribeKey) return null
    const key = o.unsubscribeKey
    if (type === 'feedback.live') {
      if (!data) return null
      const own = signUnsubscribeToken(key, { userId: (data as NotificationPayload<'feedback.live'>).toldId, orgId: row.org_id, scope: 'feedback', type: null }, now)
      return linksFor(own, null)
    }
    // a link that would change nothing is none
    if (!row.user_id || notificationTypeSpec(type).mandatory || (isFixed && !digest)) return null
    const token = (scope: UnsubscribeScope) => signUnsubscribeToken(key, { userId: row.user_id as string, orgId: row.org_id, scope, type: scope === 'type' ? type : null }, now)
    return linksFor(token(digest ? 'digest' : 'type'), token('all'))
  }

  function linksFor(t: string, all: string | null): UnsubscribeLinks {
    const base = o.publicUrl.replace(/\/+$/, '')
    const headers: Record<string, string> = base.startsWith('https://')
      ? { 'List-Unsubscribe': `<${base}/api/v1/notifications/unsubscribe?t=${encodeURIComponent(t)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
      : {}
    return { page: `${base}/unsubscribe#t=${t}`, pageAll: all && `${base}/unsubscribe#t=${all}`, headers }
  }

  async function retryOrFail(row: OutboxRow, carried: string[], template: string, err: unknown, summary: SendSummary): Promise<void> {
    const now = o.now()
    const text = errorText(err)
    if (err instanceof EmailPermanentError || row.attempts >= limits.maxAttempts) {
      const bounced = err instanceof EmailPermanentError && err.kind === 'bounced'
      await finish([row.id, ...carried], 'failed', { lastError: text, at: now, told: told(row.template, bounced || (err instanceof EmailPermanentError && err.kind === 'invalid_address') ? 'bounced' : 'failed') })
      summary.failed += 1 + carried.length
      count(template, 'failed')
      logSend(row, template, 'failed', { reason: err instanceof EmailPermanentError ? err.kind : 'attempts' })
      if (bounced) {
        const added = await system('email.suppress_bounce', (tx) => suppressIn(tx, o.auditSink, row.to_address, 'bounce', 'send', { type: 'system', id: null }))
        if (added) o.metrics?.suppressed.inc({ reason: 'bounce' })
      }
      return
    }
    const retryAfter = err instanceof EmailTransientError ? err.retryAfterSeconds : undefined
    const sendAfter = new Date(now.getTime() + retryDelayMs(row.attempts, retryAfter))
    await release([row.id], { sendAfter, lastError: text, told: told(row.template, 'refused') })
    await release(carried, {})
    summary.retried++
    count(template, 'retry')
    logSend(row, template, 'retry', { send_after: sendAfter.toISOString() })
  }

  return {
    async run() {
      const summary: SendSummary = { claimed: 0, sent: 0, retried: 0, failed: 0, suppressed: 0, cancelled: 0, deferred: 0 }
      for (let round = 0; round < limits.rounds; round += 1) {
        const now = o.now()
        const budget = o.maxPerMinute - (await sentSince(new Date(now.getTime() - 60_000)))
        if (budget <= 0) break
        const rows = await claim(Math.min(limits.batch, budget), now)
        summary.claimed += rows.length
        // Batched rows of one person and organisation due together are one digest: the first leads, it takes the others.
        const groups = new Map<string, OutboxRow[]>()
        const leaders: OutboxRow[] = []
        for (const row of rows) {
          if (!row.digest || !row.user_id) {
            leaders.push(row)
            continue
          }
          const key = `${row.user_id}:${row.org_id}`
          const group = groups.get(key)
          if (group) group.push(row)
          else {
            groups.set(key, [row])
            leaders.push(row)
          }
        }
        for (const row of leaders) {
          const group = row.digest && row.user_id ? (groups.get(`${row.user_id}:${row.org_id}`) ?? []) : []
          const extras = group.slice(1)
          await processRow(row, summary, extras)
          // A leader that stopped early (cancelled, deferred) took none of them: they are due again at once.
          if (extras.length > 0) {
            await system('email.release_unused', (tx) =>
              tx.named('email.release_unused')`
                update email_outbox set status = 'pending', locked_until = null, attempts = greatest(attempts - 1, 0)
                where ${claimedAs(tx, extras)}`,
            )
          }
        }
        if (rows.length < Math.min(limits.batch, budget)) break
      }
      const at = o.now()
      const [pending] = await system('email.pending', (tx) =>
        tx.named('email.pending_count')<{ n: number; oldest: number | null }>`
          select count(*)::int as n, extract(epoch from (${at}::timestamptz - min(send_after) filter (where send_after <= ${at})))::float8 as oldest
          from email_outbox where status in ('pending', 'sending')`,
      )
      o.metrics?.pending.set(pending?.n ?? 0)
      o.metrics?.oldestSeconds.set(Math.max(0, pending?.oldest ?? 0))
      return summary
    },
  }
}
