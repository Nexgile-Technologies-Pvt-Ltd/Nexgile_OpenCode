/**
 * The email list of subprocessor changes (OPS-14, #475). The owner decided there: "an email list that people join from
 * the subprocessors page, with 30 days' notice before a new subprocessor is used".
 *
 * - Joining (`legal.subprocessors.subscribe`, subprocessor-handlers.ts): the address is stored unconfirmed and gets a
 *   confirmation email. The route answers 202 the same way for every address. An address still waiting for its
 *   confirmation gets the email again an hour later at the earliest, and after that each time twice as long as it has waited
 *   already (1, 2, 4, 8 … hours): at most 9 emails in the 7 days for an address that somebody else wrote there. A confirmed or
 *   suppressed address (PLT-12: bounced, complained, unsubscribed from every email) gets nothing.
 * - Confirming: the email's link opens `/legal/subprocessors/confirm#t=<token>`, and the page posts the token to
 *   `legal.subprocessors.confirm` when the person presses Confirm (link scanners open pages). A confirmation link is
 *   valid 7 days, and an entry left unconfirmed is deleted after 7 days (`legal.subprocessor_list_retention`, daily).
 * - Notices: `bun run admin subprocessors notify` records the notice (the provider, what it does, and the date it starts,
 *   at least 30 days ahead) and enqueues one `legal.subprocessor_email` job per confirmed address. The jobs are spread to
 *   at most half of PLATFORM_EMAIL_MAX_PER_MINUTE a minute, so PLT-12's outbox keeps the other half.
 * - Leaving: every notice has a footer link to `/legal/subprocessors/unsubscribe#t=<token>` and, with an https
 *   PLATFORM_PUBLIC_URL, `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058 one-click). Either deletes the entry.
 *   An unsubscribe link is valid a year.
 *
 * Tokens: base64url("sp1|<entry id>|<confirm or unsubscribe>|<expiry, Unix seconds>") "." base64url(HMAC-SHA256),
 * signed with PLATFORM_UNSUBSCRIBE_KEY (a key of PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS still verifies) over the text with
 * a prefix of its own, so a notification's unsubscribe token is never one of these and the other way round.
 *
 * The job reads the entry (and the notice) by id when it sends, so an address that left in the meantime gets nothing.
 * It renders with PLT-12's layout and sends with a 10 s limit and the job id as the idempotency key. A bounce suppresses
 * the address (PLT-12's list); any other permanent refusal ends the job; anything else is retried with the queue's
 * backoff, 8 attempts. Log lines carry the entry id, never the address.
 *
 * Every database call here runs as `Db.system('legal.subprocessor_list')` (SYSTEM_DB_USES.md): the tables are global.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { createJobQueue, type Db, type Tx } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { RetryJobAt } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import { EMAIL_SEND_TIMEOUT_MS, EmailPermanentError, EmailTransientError, type EmailProvider } from '../notifications/email/provider.ts'
import { addressHash, suppressionOf, suppressIn } from '../notifications/email/suppressions.ts'
import { emailTranslator, renderBody, type EmailBody, type RenderedEmail } from '../notifications/email/templates/layout.ts'

/** The least notice before a new subprocessor starts processing customer data (the owner's decision on #475). */
export const SUBPROCESSOR_NOTICE_DAYS = 30
/** How long a confirmation link works, and how long an unconfirmed entry is kept. */
export const CONFIRM_DAYS = 7
/** How long an unsubscribe link works. */
export const UNSUBSCRIBE_TOKEN_DAYS = 365
/** An address waiting for its confirmation gets the email again after this time at the earliest. */
export const CONFIRMATION_RESEND_MS = 3_600_000
export const SUBPROCESSOR_EMAIL_JOB = 'legal.subprocessor_email'
export const SUBPROCESSOR_RETENTION_JOB = 'legal.subprocessor_list_retention'
export const SUBPROCESSOR_RETENTION_EVERY_SECONDS = 86_400
export const SUBPROCESSOR_EMAIL_MAX_ATTEMPTS = 8

/** The pages the emails link to (apps/web/src/legal/SubprocessorListPage.tsx), and the one-click route. */
export const SUBPROCESSORS_PAGE = '/legal/subprocessors'
export const CONFIRM_PAGE = '/legal/subprocessors/confirm'
export const UNSUBSCRIBE_PAGE = '/legal/subprocessors/unsubscribe'
export const ONE_CLICK_PATH = '/api/v1/legal/subprocessors/unsubscribe'

const DAY_MS = 86_400_000
const VERSION = 'sp1'
const MAC_PREFIX = 'nexgile subprocessor list\n'
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MAX_TOKEN = 600
const DATE = /^\d{4}-\d{2}-\d{2}$/

// ---------------------------------------------------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------------------------------------------------

export type ListTokenPurpose = 'confirm' | 'unsubscribe'

export interface ListTokenClaims {
  entryId: string
  purpose: ListTokenPurpose
  /** Expiry, Unix seconds. */
  exp: number
}

const b64 = (b: Uint8Array | string) => Buffer.from(b).toString('base64url')
const mac = (key: Uint8Array, text: string) => new Uint8Array(createHmac('sha256', key).update(MAC_PREFIX + text, 'utf8').digest())

export function signListToken(key: Uint8Array, c: { entryId: string; purpose: ListTokenPurpose; exp?: number }, now: Date): string {
  if (!ID.test(c.entryId)) throw new TypeError('subprocessor list token: the entry must be an id')
  const days = c.purpose === 'confirm' ? CONFIRM_DAYS : UNSUBSCRIBE_TOKEN_DAYS
  const exp = c.exp ?? Math.floor(now.getTime() / 1000) + days * 86_400
  const text = [VERSION, c.entryId, c.purpose, String(exp)].join('|')
  return `${b64(text)}.${b64(mac(key, text))}`
}

export type ListTokenResult = { ok: true; claims: ListTokenClaims; expired: boolean } | { ok: false }

/** The claims of a token signed with one of `keys` (current first); `expired` once its time is over. */
export function verifyListToken(keys: readonly Uint8Array[], token: unknown, now: Date): ListTokenResult {
  if (typeof token !== 'string' || token.length > MAX_TOKEN) return { ok: false }
  const dot = token.indexOf('.')
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return { ok: false }
  const head = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  if (!/^[A-Za-z0-9_-]+$/.test(head) || !/^[A-Za-z0-9_-]{43}$/.test(sig)) return { ok: false }
  const text = Buffer.from(head, 'base64url').toString('utf8')
  // base64url has more than one spelling of the same bytes: only the canonical one is a token
  if (b64(text) !== head) return { ok: false }
  const given = new Uint8Array(Buffer.from(sig, 'base64url'))
  let signed = false
  for (const key of keys) {
    const expected = mac(key, text)
    if (expected.length === given.length && timingSafeEqual(expected, given)) signed = true
  }
  if (!signed) return { ok: false }
  const [version, entryId, purpose, exp, ...rest] = text.split('|')
  if (version !== VERSION || rest.length > 0 || !entryId || !ID.test(entryId)) return { ok: false }
  if (purpose !== 'confirm' && purpose !== 'unsubscribe') return { ok: false }
  if (!exp || !/^\d{1,12}$/.test(exp)) return { ok: false }
  const expSeconds = Number(exp)
  return { ok: true, claims: { entryId, purpose, exp: expSeconds }, expired: now.getTime() / 1000 >= expSeconds }
}

// ---------------------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------------------

/** What a sign-up did (logged; the route answers the same for every one). */
export type SubscribeResult = 'new' | 'resent' | 'waiting' | 'confirmed' | 'suppressed'

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')

/** The audit target of an address: its SHA-256, as PLT-12's suppression list keeps it. */
export function addressTarget(address: string): { type: 'email_address'; id: string } {
  return { type: 'email_address', id: hex(addressHash(address)) }
}

function emailJob(entryId: string, noticeId: string | null, dedupe: string, runAt?: Date) {
  return {
    kind: SUBPROCESSOR_EMAIL_JOB,
    payload: { entry_id: entryId, notice_id: noticeId },
    dedupeKey: `${SUBPROCESSOR_EMAIL_JOB}:${dedupe}`,
    maxAttempts: SUBPROCESSOR_EMAIL_MAX_ATTEMPTS,
    ...(runAt ? { runAt } : {}),
  }
}

/** Puts `email` on the list unconfirmed and enqueues its confirmation email, unless the rules above say not to. */
export async function subscribe(db: Db, email: string, now: Date): Promise<SubscribeResult> {
  const address = email.trim()
  const queue = createJobQueue(db)
  return db.system(
    'legal.subprocessor_list',
    async (tx) => {
      if (await suppressionOf(tx, address)) return 'suppressed'
      const id = Bun.randomUUIDv7()
      const inserted = await tx.named('legal.subprocessor_list_insert')`
        insert into subprocessor_subscribers (id, email, created_at, confirmation_sent_at)
        values (${id}, ${address}, ${now}, ${now})
        on conflict (email) do nothing
        returning id`
      if (inserted.length > 0) {
        await queue.enqueue(emailJob(id, null, `confirm:${id}:${now.getTime()}`), tx)
        return 'new'
      }
      const [entry] = await tx.named('legal.subprocessor_list_lock')<{ id: string; confirmed_at: Date | null; confirmation_sent_at: Date; created_at: Date }>`
        select id, confirmed_at, confirmation_sent_at, created_at from subprocessor_subscribers where email = ${address} for update`
      // Deleted between the insert and this select (it left, or the retention ran): asked again, it is new next time
      if (!entry) return 'waiting'
      if (entry.confirmed_at) return 'confirmed'
      const [asked, sent] = [new Date(entry.created_at).getTime(), new Date(entry.confirmation_sent_at).getTime()]
      if (now.getTime() - sent < Math.max(CONFIRMATION_RESEND_MS, sent - asked)) return 'waiting'
      await tx.named('legal.subprocessor_list_resend')`update subprocessor_subscribers set confirmation_sent_at = ${now} where id = ${entry.id}`
      await queue.enqueue(emailJob(entry.id, null, `confirm:${entry.id}:${now.getTime()}`), tx)
      return 'resent'
    },
    { name: 'legal.subprocessor_list_subscribe' },
  )
}

export interface RequestInfo {
  requestId?: string | null
  ip?: string | null
  userAgent?: string | null
}

/**
 * Confirms the entry of a confirmation token: `confirmed` (audited `legal.subprocessor_list_confirmed` in the same
 * transaction), `already` when it was confirmed before, `gone` when the entry no longer exists (it was left
 * unconfirmed for 7 days, or it unsubscribed).
 */
export async function confirmEntry(db: Db, auditSink: AuditSink, entryId: string, now: Date, request: RequestInfo = {}): Promise<'confirmed' | 'already' | 'gone'> {
  return db.system(
    'legal.subprocessor_list',
    async (tx) => {
      const [row] = await tx.named('legal.subprocessor_list_confirm')<{ email: string }>`
        update subprocessor_subscribers set confirmed_at = ${now} where id = ${entryId} and confirmed_at is null returning email::text as email`
      if (!row) {
        const [exists] = await tx.named('legal.subprocessor_list_exists')`select 1 from subprocessor_subscribers where id = ${entryId}`
        return exists ? 'already' : 'gone'
      }
      await auditSink.record(
        {
          action: 'legal.subprocessor_list_confirmed',
          orgId: null,
          actor: { type: 'anonymous', id: null },
          target: addressTarget(row.email),
          outcome: 'success',
          details: {},
          requestId: request.requestId ?? null,
          ip: request.ip ?? null,
          userAgent: request.userAgent ?? null,
        },
        tx,
      )
      return 'confirmed'
    },
    { name: 'legal.subprocessor_list_confirm' },
  )
}

/** Deletes the entry of an unsubscribe token; true when it was there (audited `legal.subprocessor_list_unsubscribed`). */
export async function leaveList(db: Db, auditSink: AuditSink, entryId: string, via: 'one_click' | 'page', request: RequestInfo = {}): Promise<boolean> {
  return db.system(
    'legal.subprocessor_list',
    async (tx) => {
      const [row] = await tx.named('legal.subprocessor_list_leave')<{ email: string }>`delete from subprocessor_subscribers where id = ${entryId} returning email::text as email`
      if (!row) return false
      await auditSink.record(
        {
          action: 'legal.subprocessor_list_unsubscribed',
          orgId: null,
          actor: { type: 'anonymous', id: null },
          target: addressTarget(row.email),
          outcome: 'success',
          details: { via },
          requestId: request.requestId ?? null,
          ip: request.ip ?? null,
          userAgent: request.userAgent ?? null,
        },
        tx,
      )
      return true
    },
    { name: 'legal.subprocessor_list_leave' },
  )
}

/** Deletes entries left unconfirmed for 7 days; returns how many. */
export async function runSubprocessorListRetention(db: Db, now: Date): Promise<number> {
  const before = new Date(now.getTime() - CONFIRM_DAYS * DAY_MS)
  const rows = await db.system('legal.subprocessor_list', (tx) => tx.named('legal.subprocessor_list_retention')`delete from subprocessor_subscribers where confirmed_at is null and created_at < ${before} returning id`, {
    name: 'legal.subprocessor_list_retention',
  })
  return rows.length
}

export interface ListCounts {
  confirmed: number
  pending: number
}

export interface NoticeRow {
  id: string
  provider: string
  purpose: string
  startsOn: string
  createdAt: Date
  createdBy: string
  recipients: number
}

/** The counts of the list and every notice sent, newest first (`bun run admin subprocessors list`). */
export async function describeList(db: Db): Promise<{ counts: ListCounts; notices: NoticeRow[] }> {
  return db.system(
    'legal.subprocessor_list',
    async (tx) => {
      const [counts] = await tx.named('legal.subprocessor_list_counts')<ListCounts>`
        select count(*) filter (where confirmed_at is not null)::int as confirmed, count(*) filter (where confirmed_at is null)::int as pending
        from subprocessor_subscribers`
      const notices = await tx.named('legal.subprocessor_notices_list')<{
        id: string
        provider: string
        purpose: string
        starts_on: string
        created_at: Date
        created_by: string
        recipients: number
      }>`select id, provider, purpose, starts_on::text as starts_on, created_at, created_by, recipients from subprocessor_notices order by created_at desc, id desc`
      return {
        counts: counts ?? { confirmed: 0, pending: 0 },
        notices: notices.map((n) => ({ id: n.id, provider: n.provider, purpose: n.purpose, startsOn: n.starts_on, createdAt: new Date(n.created_at), createdBy: n.created_by, recipients: n.recipients })),
      }
    },
    { name: 'legal.subprocessor_list_describe' },
  )
}

export class SubprocessorNoticeError extends Error {
  override readonly name = 'SubprocessorNoticeError'
}

export interface NoticeInput {
  provider: string
  purpose: string
  /** YYYY-MM-DD, UTC: the day the provider starts processing customer data. */
  startsOn: string
  operator: string
}

/** The first day a notice given at `now` may name (30 full days ahead, UTC). */
export function earliestStart(now: Date): string {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return new Date(today + SUBPROCESSOR_NOTICE_DAYS * DAY_MS).toISOString().slice(0, 10)
}

/** Refuses a start date that is not a real date, or that gives less than 30 days' notice. */
export function checkStartDate(startsOn: string, now: Date): void {
  if (!DATE.test(startsOn) || Number.isNaN(Date.parse(`${startsOn}T00:00:00Z`)) || new Date(`${startsOn}T00:00:00Z`).toISOString().slice(0, 10) !== startsOn) {
    throw new SubprocessorNoticeError(`--starts must be a date, YYYY-MM-DD (got "${startsOn.slice(0, 20)}")`)
  }
  const earliest = earliestStart(now)
  if (startsOn < earliest) throw new SubprocessorNoticeError(`a new subprocessor needs ${SUBPROCESSOR_NOTICE_DAYS} days' notice: --starts must be ${earliest} or later`)
}

export interface NoticeResult {
  noticeId: string
  /** False when the same provider and start date were sent before: nobody is emailed twice. */
  created: boolean
  recipients: number
}

/**
 * Records the notice and enqueues its email for every confirmed address, in one transaction with the audit event
 * `legal.subprocessor_notice_sent`. `perMinute` spreads the emails (half of PLATFORM_EMAIL_MAX_PER_MINUTE).
 */
export async function sendNotice(deps: { db: Db; auditSink: AuditSink }, input: NoticeInput, now: Date, perMinute: number): Promise<NoticeResult> {
  checkStartDate(input.startsOn, now)
  const provider = input.provider.trim()
  // The email ends the sentence itself
  const purpose = input.purpose.trim().replace(/(?<![.\s])[.\s]+$/, '')
  if (!provider || provider.length > 200) throw new SubprocessorNoticeError('--provider must be 1 to 200 characters')
  if (!purpose || purpose.length > 500) throw new SubprocessorNoticeError('--purpose must be 1 to 500 characters')
  const rate = Math.max(1, Math.floor(perMinute))
  const queue = createJobQueue(deps.db)
  return deps.db.system(
    'legal.subprocessor_list',
    async (tx) => {
      const id = Bun.randomUUIDv7()
      const inserted = await tx.named('legal.subprocessor_notice_insert')`
        insert into subprocessor_notices (id, provider, purpose, starts_on, created_at, created_by, recipients)
        values (${id}, ${provider}, ${purpose}, ${input.startsOn}::date, ${now}, ${input.operator}, 0)
        on conflict (provider, starts_on) do nothing
        returning id`
      if (inserted.length === 0) {
        const [existing] = await tx.named('legal.subprocessor_notice_existing')<{ id: string; recipients: number }>`
          select id, recipients from subprocessor_notices where provider = ${provider} and starts_on = ${input.startsOn}::date`
        return { noticeId: existing!.id, created: false, recipients: existing!.recipients }
      }
      const entries = await tx.named('legal.subprocessor_list_confirmed')<{ id: string }>`
        select id from subprocessor_subscribers where confirmed_at is not null order by id`
      for (const [i, entry] of entries.entries()) {
        const runAt = new Date(now.getTime() + Math.floor(i / rate) * 60_000)
        await queue.enqueue(emailJob(entry.id, id, `notice:${id}:${entry.id}`, runAt), tx)
      }
      await tx.named('legal.subprocessor_notice_count')`update subprocessor_notices set recipients = ${entries.length} where id = ${id}`
      await deps.auditSink.record(
        {
          action: 'legal.subprocessor_notice_sent',
          orgId: null,
          actor: { type: 'operator', id: input.operator },
          target: { type: 'subprocessor_notice', id },
          outcome: 'success',
          details: { provider: provider.slice(0, 200), starts_on: input.startsOn, recipients: entries.length },
        },
        tx,
      )
      return { noticeId: id, created: true, recipients: entries.length }
    },
    { name: 'legal.subprocessor_notice_send' },
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// The emails
// ---------------------------------------------------------------------------------------------------------------------

/** "15 January 2027", in UTC, for a YYYY-MM-DD date. */
export function noticeDate(startsOn: string): string {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${startsOn}T00:00:00Z`))
}

/** The confirmation email: one button to the confirm page with the token in the fragment. */
export function confirmationBody(confirmToken: string): EmailBody {
  return {
    subject: { key: 'web.legal.subprocessorEmail.confirm.subject' },
    heading: { key: 'web.legal.subprocessorEmail.confirm.heading' },
    paragraphs: [
      { key: 'web.legal.subprocessorEmail.confirm.body', params: { days: SUBPROCESSOR_NOTICE_DAYS } },
      { key: 'web.legal.subprocessorEmail.confirm.ignore', params: { days: CONFIRM_DAYS } },
    ],
    action: { label: { key: 'web.legal.subprocessorEmail.confirm.action' }, href: `${CONFIRM_PAGE}#t=${confirmToken}` },
    reason: { key: 'web.legal.subprocessorEmail.confirm.reason' },
  }
}

export interface NoticeText {
  provider: string
  purpose: string
  startsOn: string
}

/** The notice of a new subprocessor: who, what for, from when, and how to object; the button opens the list. */
export function noticeBody(notice: NoticeText): EmailBody {
  const date = noticeDate(notice.startsOn)
  return {
    subject: { key: 'web.legal.subprocessorEmail.notice.subject', params: { provider: notice.provider } },
    heading: { key: 'web.legal.subprocessorEmail.notice.heading', params: { provider: notice.provider } },
    paragraphs: [
      { key: 'web.legal.subprocessorEmail.notice.body', params: { provider: notice.provider, purpose: notice.purpose, date } },
      { key: 'web.legal.subprocessorEmail.notice.object', params: { date } },
    ],
    action: { label: { key: 'web.legal.subprocessorEmail.notice.action' }, href: SUBPROCESSORS_PAGE },
    reason: { key: 'web.legal.subprocessorEmail.notice.reason' },
  }
}

export interface ListEmailOptions {
  provider: EmailProvider
  auditSink: AuditSink
  from: string
  replyTo: string | null
  /** PLATFORM_PUBLIC_URL. */
  publicUrl: string
  /** PLATFORM_UNSUBSCRIBE_KEY: signs the links. */
  unsubscribeKey: Uint8Array
}

/** Renders an email of the list with PLT-12's layout (no settings link: the address has no account). */
export function renderListEmail(body: EmailBody, { publicUrl, replyTo }: { publicUrl: string; replyTo: string | null }, unsubscribeUrl: string | null): RenderedEmail {
  return renderBody(body, {
    t: emailTranslator(),
    publicUrl,
    orgName: '',
    orgSlug: '',
    personal: false,
    detail: 'full',
    replyTo,
    preferencesPath: null,
    unsubscribeUrl,
    unsubscribeAllUrl: null,
  })
}

const UUID_OR_NULL = (v: unknown): v is string | null => v === null || (typeof v === 'string' && ID.test(v))

type Loaded =
  | { skip: 'gone' | 'suppressed' | 'confirmed' | 'unconfirmed' | 'no_notice' }
  | { email: string; notice: NoticeText | null }

/** One `legal.subprocessor_email` job: the confirmation email (`notice_id` null) or a notice. */
export async function sendListEmail(o: ListEmailOptions, payload: Record<string, unknown>, ctx: { db: Db; jobId: string; log: Logger; signal?: AbortSignal; now(): Date }): Promise<void> {
  const entryId = payload.entry_id
  const noticeId = payload.notice_id ?? null
  if (typeof entryId !== 'string' || !ID.test(entryId) || !UUID_OR_NULL(noticeId)) {
    ctx.log.warn('A subprocessor list email job has a bad payload', { event: 'subprocessor_email', result: 'bad_payload' })
    return
  }
  const kind = noticeId ? 'notice' : 'confirm'
  const loaded = await ctx.db.system(
    'legal.subprocessor_list',
    async (tx: Tx): Promise<Loaded> => {
      const [entry] = await tx.named('legal.subprocessor_email_entry')<{ email: string; confirmed_at: Date | null }>`
        select email::text as email, confirmed_at from subprocessor_subscribers where id = ${entryId}`
      if (!entry) return { skip: 'gone' }
      if (await suppressionOf(tx, entry.email)) return { skip: 'suppressed' }
      if (!noticeId) return entry.confirmed_at ? { skip: 'confirmed' } : { email: entry.email, notice: null }
      if (!entry.confirmed_at) return { skip: 'unconfirmed' }
      const [notice] = await tx.named('legal.subprocessor_email_notice')<{ provider: string; purpose: string; starts_on: string }>`
        select provider, purpose, starts_on::text as starts_on from subprocessor_notices where id = ${noticeId}`
      if (!notice) return { skip: 'no_notice' }
      return { email: entry.email, notice: { provider: notice.provider, purpose: notice.purpose, startsOn: notice.starts_on } }
    },
    { name: 'legal.subprocessor_email_read' },
  )
  const log = (result: string, extra: Record<string, unknown> = {}) =>
    ctx.log.info('Subprocessor list email', { event: 'subprocessor_email', kind, entry_id: entryId, ...(noticeId ? { notice_id: noticeId } : {}), result, ...extra })
  if ('skip' in loaded) {
    log('skipped', { reason: loaded.skip })
    return
  }

  const now = ctx.now()
  const base = o.publicUrl.replace(/\/+$/, '')
  let email: RenderedEmail
  let headers: Record<string, string> = { 'X-Nexgile-Notification': kind === 'notice' ? 'legal.subprocessor_notice' : 'legal.subprocessor_confirm' }
  if (loaded.notice) {
    const t = signListToken(o.unsubscribeKey, { entryId, purpose: 'unsubscribe' }, now)
    email = renderListEmail(noticeBody(loaded.notice), o, `${UNSUBSCRIBE_PAGE}#t=${t}`)
    if (base.startsWith('https://')) headers = { ...headers, 'List-Unsubscribe': `<${base}${ONE_CLICK_PATH}?t=${encodeURIComponent(t)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
  } else {
    email = renderListEmail(confirmationBody(signListToken(o.unsubscribeKey, { entryId, purpose: 'confirm' }, now)), o, null)
  }

  const timeout = AbortSignal.timeout(EMAIL_SEND_TIMEOUT_MS)
  try {
    await o.provider.send(
      {
        to: loaded.email,
        from: o.from,
        ...(o.replyTo ? { replyTo: o.replyTo } : {}),
        subject: email.subject,
        text: email.text,
        html: email.html,
        headers,
        idempotencyKey: ctx.jobId,
      },
      ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout,
    )
    log('sent')
  } catch (err) {
    if (err instanceof EmailPermanentError) {
      log('failed', { reason: err.kind })
      if (err.kind === 'bounced') {
        await ctx.db.system('legal.subprocessor_list', (tx) => suppressIn(tx, o.auditSink, loaded.email, 'bounce', 'send', { type: 'system', id: null }), { name: 'legal.subprocessor_email_bounce' })
      }
      return
    }
    if (err instanceof EmailTransientError && err.retryAfterSeconds !== undefined && Number.isFinite(err.retryAfterSeconds) && err.retryAfterSeconds > 0) {
      log('retry', { retry_after_seconds: err.retryAfterSeconds })
      throw new RetryJobAt(new Date(now.getTime() + Math.min(err.retryAfterSeconds, 86_400) * 1000), 'the email provider asked to wait')
    }
    log('retry')
    throw err
  }
}

/** The list's job kinds: its emails, and the daily deletion of unconfirmed entries. */
export function registerSubprocessorListJobs(registry: JobRegistry, options: ListEmailOptions): void {
  if (!registry.has(SUBPROCESSOR_EMAIL_JOB)) {
    registry.register(SUBPROCESSOR_EMAIL_JOB, {
      samplePayload: { entry_id: '01a2273d-97a2-7000-9e62-918f72541c7c', notice_id: null },
      maxAttempts: SUBPROCESSOR_EMAIL_MAX_ATTEMPTS,
      handler: (payload, ctx) => sendListEmail(options, payload, ctx),
    })
  }
  if (!registry.has(SUBPROCESSOR_RETENTION_JOB)) {
    registry.register(SUBPROCESSOR_RETENTION_JOB, {
      samplePayload: {},
      schedule: { everySeconds: SUBPROCESSOR_RETENTION_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const deleted = await runSubprocessorListRetention(ctx.db, ctx.now())
        ctx.log.info('Subprocessor list retention done', { event: 'subprocessor_list_retention', unconfirmed_deleted: deleted })
      },
    })
  }
}
