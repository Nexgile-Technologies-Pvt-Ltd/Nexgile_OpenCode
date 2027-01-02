/**
 * The email that tells a person their account was deleted (OPS-07 step 3). They are signed out everywhere and cannot
 * sign in again, so an email is the only way they learn of a deletion that somebody else made with their account, or
 * that support made. It goes once per request, to the account's own address, and says until when the data is still there.
 *
 * `requestAccountDeletion` enqueues it as soon as the request is made; the job reads the address itself, so no address
 * waits in a job's row. It is no notification: a deleted person has no settings to turn it off, and an
 * address that unsubscribed from everything gets it too. One that bounced or complained does not.
 */
import { createJobQueue, type Db } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import { RetryJobAt, type JobRegistry } from '../jobs/registry.ts'
import { EMAIL_SEND_TIMEOUT_MS, EmailPermanentError, EmailTransientError, type EmailProvider } from '../notifications/email/provider.ts'
import { suppressIn, suppressionOf } from '../notifications/email/suppressions.ts'
import { inLanguage, renderBody, type RenderedEmail } from '../notifications/email/templates/layout.ts'
import type { AppLanguageCode } from '@nexgile/platform-client'
import { languageToWrite, type Speaks, type StoredLanguages } from '../languages/index.ts'
import type { Logger } from '../observability/logger.ts'
import type { DeletionRequest } from './requests.ts'

export const ACCOUNT_DELETED_EMAIL_JOB = 'privacy.account_deleted_email'
/** The value of `X-Nexgile-Notification` for this email (no notification type: it is no notification). */
export const ACCOUNT_DELETED_TEMPLATE = 'privacy.account_deleted'
const MAX_ATTEMPTS = 8
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * Enqueues the email of a request, once however often it is called. A transaction of its own: in the person's
 * (`Db.withUser`) row security lets nobody insert a job, except the one of their own export.
 */
export async function enqueueAccountDeletedEmail(db: Db, request: DeletionRequest): Promise<void> {
  const job = { kind: ACCOUNT_DELETED_EMAIL_JOB, payload: { request_id: request.id }, dedupeKey: `${ACCOUNT_DELETED_EMAIL_JOB}:${request.id}`, maxAttempts: MAX_ATTEMPTS }
  await db.system('email.send', (tx) => createJobQueue(db).enqueue(job, tx), { name: 'privacy.account_deleted_email_enqueue' })
}

const day = (at: Date, language: AppLanguageCode) => `${new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : language, { dateStyle: 'long', timeZone: 'UTC' }).format(at)} (UTC)`

export function renderAccountDeleted(times: { requestedAt: Date; hardDeleteAfter: Date }, { publicUrl, replyTo }: Pick<AccountEmailOptions, 'publicUrl' | 'replyTo'>, language: AppLanguageCode = 'en'): RenderedEmail {
  const params = { date: day(times.requestedAt, language), until: day(times.hardDeleteAfter, language) }
  return renderBody(
    {
      subject: { key: 'web.privacy.deletedEmail.subject' },
      heading: { key: 'web.privacy.deletedEmail.subject' },
      paragraphs: [
        { key: 'web.privacy.deletedEmail.body', params },
        { key: 'web.privacy.deletedEmail.notYou', params },
      ],
      action: null,
      reason: { key: 'web.privacy.deletedEmail.reason' },
    },
    { ...inLanguage(language), publicUrl, orgName: '', orgSlug: '', personal: false, detail: 'full', replyTo, preferencesPath: null, unsubscribeUrl: null, unsubscribeAllUrl: null },
  )
}

export interface AccountEmailOptions {
  provider: EmailProvider
  auditSink: AuditSink
  from: string
  replyTo: string | null
  /** PLATFORM_PUBLIC_URL. */
  publicUrl: string
  /** EVR-5: whether the app speaks other languages for somebody. */
  speaks?: Speaks
}

type Loaded = { skip: 'gone' | 'suppressed' } | { email: string; language: AppLanguageCode; requestedAt: Date; hardDeleteAfter: Date }

/** One job. A request whose person is gone already (a job that waited out the 7 days) sends nothing. */
export async function sendAccountDeletedEmail(o: AccountEmailOptions, payload: Record<string, unknown>, ctx: { db: Db; jobId: string; log: Logger; signal?: AbortSignal; now(): Date }): Promise<void> {
  const requestId = payload.request_id
  if (typeof requestId !== 'string' || !ID.test(requestId)) {
    ctx.log.warn('An account deletion email job has a bad payload', { event: 'account_deleted_email', result: 'bad_payload' })
    return
  }
  const log = (result: string, extra: Record<string, unknown> = {}) => ctx.log.info('Account deletion email', { event: 'account_deleted_email', deletion_request_id: requestId, result, ...extra })
  const loaded = await ctx.db.system(
    'email.send',
    async (tx): Promise<Loaded> => {
      const [row] = await tx.named('privacy.account_deleted_email')<{ id: string; email: string; requested_at: Date; hard_delete_after: Date } & StoredLanguages>`
        select u.id, u.primary_email::text as email, u.language, u.browser_language, r.requested_at, r.hard_delete_after from deletion_requests r join users u on u.id = r.subject_id
        where r.id = ${requestId} and r.subject_type = 'user'`
      if (!row) return { skip: 'gone' }
      const suppressed = await suppressionOf(tx, row.email)
      if (suppressed && suppressed !== 'unsubscribed_all') return { skip: 'suppressed' }
      return { email: row.email, language: languageToWrite(o.speaks, { userId: row.id }, row), requestedAt: new Date(row.requested_at), hardDeleteAfter: new Date(row.hard_delete_after) }
    },
    { name: 'privacy.account_deleted_email' },
  )
  if ('skip' in loaded) return log('skipped', { reason: loaded.skip })

  const email = renderAccountDeleted(loaded, o, loaded.language)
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
        headers: { 'X-Nexgile-Notification': ACCOUNT_DELETED_TEMPLATE },
        idempotencyKey: ctx.jobId,
      },
      ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout,
    )
    log('sent')
  } catch (err) {
    if (err instanceof EmailPermanentError) {
      log('failed', { reason: err.kind })
      if (err.kind === 'bounced') await ctx.db.system('email.send', (tx) => suppressIn(tx, o.auditSink, loaded.email, 'bounce', 'send', { type: 'system', id: null }), { name: 'privacy.account_deleted_email_bounce' })
      return
    }
    if (err instanceof EmailTransientError && err.retryAfterSeconds !== undefined && Number.isFinite(err.retryAfterSeconds) && err.retryAfterSeconds > 0) {
      log('retry', { retry_after_seconds: err.retryAfterSeconds })
      throw new RetryJobAt(new Date(ctx.now().getTime() + Math.min(err.retryAfterSeconds, 86_400) * 1000), 'the email provider asked to wait')
    }
    log('retry')
    throw err
  }
}

export function registerAccountEmailJob(registry: JobRegistry, options: AccountEmailOptions): void {
  if (registry.has(ACCOUNT_DELETED_EMAIL_JOB)) return
  registry.register(ACCOUNT_DELETED_EMAIL_JOB, {
    samplePayload: { request_id: '01a2273d-97a2-7000-9e62-918f72541c7c' },
    maxAttempts: MAX_ATTEMPTS,
    handler: (payload, ctx) => sendAccountDeletedEmail(options, payload, ctx),
  })
}
