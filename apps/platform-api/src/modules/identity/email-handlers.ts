/**
 * The built-in sign-in: a code sent to the person's email address (ADR 0013, PLT-03).
 *
 * GET  /api/v1/auth/methods        auth.methods        public: which sign-ins this deployment offers
 * POST /api/v1/auth/email/start    auth.email.start    public: sends the code and sets the browser binding cookie
 * POST /api/v1/auth/email/verify   auth.email.verify   public: checks the code and sets the session cookie
 *
 * Signing up and signing in are the same two requests: the first sign-in of an address makes its account (subject to
 * `cloud.signup`, the beta allow-list and the new accounts per address of OPS-13, like every first sign-in), so
 * `start` answers the same for an address with and without an account.
 *
 * What protects it:
 * - the code is 8 random digits, good for 10 minutes, one sign-in and 5 tries; only a hash of it with the browser
 *   binding token is stored (store.ts `emailCodeHash`);
 * - the code works only in the browser that asked: `start` sets the binding cookie of PLT-03's sign-in
 *   (`__Host-nexgile_signin`, 10 minutes) and `verify` finds the code by it, so a code read from someone's mailbox or
 *   screen signs nobody in elsewhere, and nobody can be signed in to another person's account by a link (login CSRF);
 * - both routes take `application/json` only and refuse an `Origin` outside PLATFORM_ALLOWED_ORIGINS, so another
 *   site cannot call them from a browser;
 * - codes per email address (5 in 15 minutes, 20 a day) and per caller address (20 a minute, 300 an hour; more for people
 *   whom an organisation here waits for, `one-address.ts`) bound the email one address gets and the guesses at one
 *   account: at most 100 tries a day at 1 in 100,000,000 each;
 * - after 10 codes whose five tries were all wrong, no code of that caller address is taken for 10 minutes.
 *
 * The email is sent by the request itself through the deployment's `EmailProvider` (10 s), not through the outbox:
 * the outbox belongs to an organisation and keeps what it sends, and a code is kept nowhere. An address on the
 * suppression list for a bounce or a complaint gets no email and the same answer.
 *
 * Audit: `auth.sign_in.succeeded`, `auth.sign_in.failed` (reasons `code_wrong`, `code_expired`, `code_attempts`,
 * `code_no_request` and PLT-03's refusals) and `user.created`, with `provider: 'email'`, written by the identity
 * store in the transaction of the change. Logs name outcomes and ids, never the address or the code.
 */
import { EMAIL_SIGN_IN_CODE_LENGTH, type EmailSignInRefusal, type ROUTES } from '@nexgile/platform-client'
import { randomInt } from 'node:crypto'
import { signupGateFor } from '../../beta/allowlist.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { LANGUAGES_FLAG } from '../../languages/index.ts'
import { EmailPermanentError, errorText, sendForPage } from '../../notifications/email/provider.ts'
import { suppressionOf } from '../../notifications/email/suppressions.ts'
import { isExpected } from '../company/store.ts'
import { isClosed } from '../installation/gate.ts'
import { invitationTokenHash } from '../orgs/invitation-token.ts'
import { clearSignInCookie, cookieNames, readCookie, sessionCookie, signInCookie } from './cookie.ts'
import { signInCodeMessage } from './email-code-message.ts'
import { companyDomain, EXHAUSTED_CODES_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS, mayCreateAccount, SIGN_IN_ROUTE_LIMIT } from './one-address.ts'
import { EMAIL_PROVIDER_ID, type VerifiedIdentity } from './provider.ts'
import { safeReturnTo } from './return-to.ts'
import { cut, EMAIL_CODE_TTL_MS, emailDomain, IdentityStore } from './store.ts'
import { isTokenShape, randomToken, sha256 } from './tokens.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

type Routes = typeof ROUTES

/** Codes one email address may be sent: 5 in 15 minutes and 20 a day, whoever asks. */
export const EMAIL_CODES_PER_ADDRESS = 5
export const EMAIL_CODES_PER_ADDRESS_WINDOW_SECONDS = 900
export const EMAIL_CODES_PER_ADDRESS_DAY = 20
/**
 * Codes one caller address may ask for in a minute and an hour, for email addresses that no organisation here waits for.
 * Members of a company that confirmed no domain are among them (whether an account exists is not told apart here, because
 * the difference would answer it), so the hour is enough for an office that comes back after a long weekend.
 */
export const EMAIL_CODES_PER_IP_MINUTE = 20
export const EMAIL_CODES_PER_IP_HOUR = 300
/** The same for the people of a confirmed domain, and for those who come with the link of an invitation (`one-address.ts`). */
export const EXPECTED_EMAIL_CODES_PER_IP_HOUR = 2_000
/** How long the request waits for the email provider to take the message. */
export const EMAIL_CODE_SEND_TIMEOUT_MS = 10_000

const AUDIT_ITSELF = 'the identity store writes the auth.sign_in.* and user.created audit rows in the transaction of the sign-in'

/** `EMAIL_SIGN_IN_CODE_LENGTH` random digits, every value as likely as any other (leading zeros kept). */
export function newEmailCode(): string {
  return String(randomInt(0, 10 ** EMAIL_SIGN_IN_CODE_LENGTH)).padStart(EMAIL_SIGN_IN_CODE_LENGTH, '0')
}

/** The address as it is stored and compared: trimmed, lower case. */
export function normalEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** What a rate-limit key holds instead of an email address: the first 32 hex characters of its SHA-256. */
export function addressKey(email: string): string {
  return Buffer.from(sha256(normalEmail(email))).toString('hex').slice(0, 32)
}

function requestInfo(ctx: RequestContext) {
  return { ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId }
}

export function emailSignInHandlers(deps: AppDeps, storeOverride?: IdentityStore): {
  'auth.methods': HandlerDef<Routes['auth.methods']>
  'auth.email.start': HandlerDef<Routes['auth.email.start']>
  'auth.email.verify': HandlerDef<Routes['auth.email.verify']>
} {
  const { config, metrics } = deps
  const names = cookieNames(config)
  const store = storeOverride ?? new IdentityStore(deps.db, config.identity, deps.now, deps.logger, deps.auditSink, signupGateFor(deps.flags, config.singleOrg))
  const allowedOrigins = new Set(config.allowedOrigins)

  /** Off with PLATFORM_EMAIL_SIGNIN, and while an installation lets no email out: nobody would get the code. */
  const isEnabled = () => config.identity.emailSignIn && !isClosed('mail')
  /** 404 while it is off, as for a route that does not exist. */
  const requireEnabled = () => {
    if (!isEnabled()) throw new ApiError('not_found')
  }

  /**
   * A browser sends `Origin` with every POST: one outside PLATFORM_ALLOWED_ORIGINS is another site's page. (A JSON
   * body already needs a CORS preflight, which only those origins pass; this is the second lock.) A request without
   * `Origin` is no browser's.
   */
  const requireOwnOrigin = (ctx: RequestContext) => {
    const origin = ctx.headers.get('origin')
    if (origin === null || allowedOrigins.has(origin)) return
    ctx.log.warn('Cross-site request refused', { event: 'csrf_refused', reason: 'origin_not_allowed', route: ctx.route.id })
    throw new ApiError('csrf_invalid')
  }

  const refused = (error: EmailSignInRefusal, headers?: Record<string, string>) => new ApiError('sign_in_refused', undefined, { details: { error }, ...(headers ? { headers } : {}) })

  const overLimit = (ctx: RequestContext, route: string, resetAt: number): ApiError => {
    const retryAfter = Math.max(1, Math.ceil((resetAt - deps.now()) / 1000))
    metrics.rateLimitRefusals.inc({ route })
    ctx.log.warn('Sign-in codes are over their limit', { event: 'rate_limited', reason: route, retry_after_s: retryAfter })
    return new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  const recordFailure = (ctx: RequestContext, reason: string, userId: string | null) =>
    store
      .recordFailure(reason, { ...requestInfo(ctx), userId, details: { provider: EMAIL_PROVIDER_ID } })
      .catch((err) => ctx.log.error('Audit event could not be written', { event: 'audit_failed', err }))

  return {
    'auth.methods': {
      authz: { public: 'the sign-in page asks which sign-ins this deployment offers before anyone is signed in' },
      rateLimit: SIGN_IN_ROUTE_LIMIT,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { email: isEnabled(), account: deps.identityProvider !== null, ...(deps.flags.isEnabled(LANGUAGES_FLAG, {}) && { languages: true as const }), ...(config.singleOrg && { isSingleOrg: true as const }) }
      },
    },

    'auth.email.start': {
      authz: { public: 'starts the sign-in (or the sign-up) of a person who has no session yet' },
      rateLimit: [
        SIGN_IN_ROUTE_LIMIT,
        // each address has little room of its own here: an email goes out for it
        { key: 'global', limit: 600, windowSeconds: 60, eachAddress: 3 },
      ],
      audit: { none: 'no person is known yet and nothing of theirs changes; the sign-in the code leads to writes its own auth.sign_in.* rows' },
      async handle(ctx, { body }) {
        requireEnabled()
        requireOwnOrigin(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const email = normalEmail(body.email)
        const returnTo = safeReturnTo(body.returnTo)
        const answer = { expiresInSeconds: EMAIL_CODE_TTL_MS / 1000 }

        // Told at once, before any email: the deployment takes only some domains (PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS).
        const domains = config.identity.allowedEmailDomains
        if (domains.length > 0 && !domains.includes(emailDomain(email) ?? '')) {
          metrics.authSignIns.inc({ outcome: 'domain_not_allowed' })
          ctx.log.warn('Sign-in refused before a code was sent', { event: 'auth_callback_failed', reason: 'domain_not_allowed', outcome: 'domain_not_allowed' })
          await recordFailure(ctx, 'domain_not_allowed', null)
          throw refused('domain_not_allowed')
        }

        // Nothing about invitations is answered to a stranger: only the holder of the link's token may name one.
        const expected = await isExpected(deps.db, { email, domain: companyDomain(email), link: body.link ? invitationTokenHash(body.link) : null }, new Date(deps.now()))
        const key = addressKey(email)
        for (const [name, limit, windowSeconds] of [
          ...(expected
            ? ([[`auth.email.codes.ip.expected:${networkOf(ctx.clientIp)}`, EXPECTED_EMAIL_CODES_PER_IP_HOUR, 3600]] as const)
            : ([
                [`auth.email.codes.ip.minute:${networkOf(ctx.clientIp)}`, EMAIL_CODES_PER_IP_MINUTE, 60],
                [`auth.email.codes.ip:${networkOf(ctx.clientIp)}`, EMAIL_CODES_PER_IP_HOUR, 3600],
              ] as const)),
          [`auth.email.codes.address:${key}`, EMAIL_CODES_PER_ADDRESS, EMAIL_CODES_PER_ADDRESS_WINDOW_SECONDS],
          [`auth.email.codes.address.day:${key}`, EMAIL_CODES_PER_ADDRESS_DAY, 86_400],
        ] as const) {
          const result = await deps.rateLimitStore.hit(name, limit, windowSeconds)
          if (!result.allowed) throw overLimit(ctx, 'auth.email.codes', result.resetAt)
        }

        const binding = randomToken()
        // A bounce or a complaint took the address off every list: no email goes there, and the answer does not say so.
        const suppressed = await deps.db.system('email.send', (tx) => suppressionOf(tx, email), { name: 'identity.email_code_suppression' })
        if (suppressed === 'bounce' || suppressed === 'complaint') {
          metrics.authEmailCodes.inc({ outcome: 'suppressed' })
          ctx.log.warn('Sign-in code not sent: the address is suppressed', { event: 'auth_email_code', outcome: 'suppressed', reason: suppressed })
          ctx.responseHeaders.append('Set-Cookie', signInCookie(names, binding))
          return answer
        }

        const id = Bun.randomUUIDv7()
        const code = newEmailCode()
        await store.createEmailCode({ id, email, binding, code, returnTo, ip: ctx.clientIp })
        try {
          await sendForPage(
            deps.emailProvider,
            signInCodeMessage({ to: email, code, language: body.language, from: config.email.from, replyTo: config.email.replyTo, publicUrl: config.publicUrl, idempotencyKey: id }),
            AbortSignal.timeout(EMAIL_CODE_SEND_TIMEOUT_MS),
          )
        } catch (err) {
          await store.deleteEmailCode(id).catch((e) => ctx.log.error('A sign-in code that was not sent could not be deleted', { event: 'auth_email_code_delete_failed', err: e }))
          metrics.authEmailCodes.inc({ outcome: 'send_failed' })
          ctx.log.warn('Sign-in code could not be sent', { event: 'auth_email_code', outcome: 'send_failed', provider: deps.emailProvider.name, reason: errorText(err) })
          if (err instanceof EmailPermanentError && err.kind === 'invalid_address') {
            throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.email', message: 'The mail server does not take this address.' }] })
          }
          throw new ApiError('unavailable', 'The sign-in email could not be sent. Try again shortly.')
        }
        ctx.responseHeaders.append('Set-Cookie', signInCookie(names, binding))
        metrics.authEmailCodes.inc({ outcome: 'sent' })
        ctx.log.info('Sign-in code sent', { event: 'auth_email_code', outcome: 'sent', provider: deps.emailProvider.name })
        return answer
      },
    },

    'auth.email.verify': {
      authz: { public: 'ends the sign-in of a person who has no session yet: the code proves the mailbox' },
      rateLimit: [
        SIGN_IN_ROUTE_LIMIT,
        { key: 'global', limit: 1_200, windowSeconds: 60, eachAddress: 30 },
      ],
      audit: { none: AUDIT_ITSELF },
      async handle(ctx, { body }) {
        requireEnabled()
        requireOwnOrigin(ctx)
        const started = performance.now()
        const lockKey = `auth.email.exhausted:${networkOf(ctx.clientIp)}`
        // Whoever guesses uses up the tries of code after code: past the limit no code of this address is taken, not even the right one.
        const lock = await deps.rateLimitStore.peek(lockKey, EXHAUSTED_CODES_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS)
        if (!lock.allowed) {
          const retryAfter = Math.max(1, Math.ceil((lock.resetAt - deps.now()) / 1000))
          metrics.rateLimitRefusals.inc({ route: ctx.route.id })
          ctx.log.warn('Sign-in codes locked out after failures', { event: 'rate_limited', reason: 'auth.email.exhausted', retry_after_s: retryAfter })
          throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
        }
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const cookies = ctx.headers.get('cookie')

        const checked = await store.consumeEmailCode(readCookie(cookies, names.signIn), body.code)
        if (checked.kind !== 'ok') {
          if (checked.kind === 'attempts') await deps.rateLimitStore.hit(lockKey, EXHAUSTED_CODES_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS)
          metrics.authEmailCodes.inc({ outcome: checked.kind })
          ctx.log.warn('Sign-in code refused', { event: 'auth_callback_failed', reason: `code_${checked.kind}`, outcome: 'sign_in_code_invalid' })
          await recordFailure(ctx, `code_${checked.kind}`, null)
          throw new ApiError('sign_in_code_invalid', undefined, {
            details: { reason: checked.kind, ...(checked.kind === 'wrong' ? { attemptsLeft: checked.attemptsLeft } : {}) },
            // a code that is over leaves no cookie behind: the next request starts again
            ...(checked.kind === 'expired' || checked.kind === 'attempts' ? { headers: { 'Set-Cookie': clearSignInCookie(names) } } : {}),
          })
        }

        const info = requestInfo(ctx)
        const identity: VerifiedIdentity = {
          provider: EMAIL_PROVIDER_ID,
          subject: checked.email,
          email: checked.email,
          emailVerified: true,
          name: null,
          organizationHint: null,
          authenticatedAt: null,
          provedAgoMs: 0,
        }
        const previous = readCookie(cookies, names.session)
        const result = await store.finishSignIn({
          identity,
          linkVerifiedEmail: true,
          ...info,
          previousTokenHash: isTokenShape(previous) ? sha256(previous) : null,
          mayCreateAccount: mayCreateAccount(deps, ctx, checked.email),
        })
        if (result.kind !== 'ok') {
          metrics.authSignIns.inc({ outcome: result.kind })
          ctx.log.warn('Sign-in callback failed', { event: 'auth_callback_failed', reason: result.kind, outcome: result.kind })
          await recordFailure(ctx, result.kind, result.userId)
          metrics.authCallbackDuration.observe(undefined, Math.max(0, performance.now() - started) / 1000)
          throw refused(result.kind, { 'Set-Cookie': clearSignInCookie(names) })
        }

        const nowMs = deps.now()
        ctx.responseHeaders.append('Set-Cookie', sessionCookie(names, result.token, nowMs, result.absoluteExpiresAt.getTime()))
        ctx.responseHeaders.append('Set-Cookie', clearSignInCookie(names))
        metrics.authSignIns.inc({ outcome: 'succeeded' })
        const ownMs = Math.max(0, performance.now() - started)
        metrics.authCallbackDuration.observe(undefined, ownMs / 1000)
        ctx.log.info('Signed in', {
          event: 'auth_sign_in',
          outcome: 'succeeded',
          provider: EMAIL_PROVIDER_ID,
          user_id: result.userId,
          created: result.created,
          linked: result.linked,
          duration_ms: Math.round(ownMs * 100) / 100,
        })
        return { returnTo: checked.returnTo }
      },
    },
  }
}
