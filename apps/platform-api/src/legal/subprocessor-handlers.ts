/**
 * The public routes of the email list of subprocessor changes (OPS-14, #475; subprocessor-list.ts has the rules):
 *
 *   legal.subprocessors.subscribe    POST /api/v1/legal/subprocessors/subscribe    `{ email }`, always 202 `received`
 *   legal.subprocessors.confirm      POST /api/v1/legal/subprocessors/confirm      `{ t }` of the confirmation email
 *   legal.subprocessors.unsubscribe  POST /api/v1/legal/subprocessors/unsubscribe  `?t=` (RFC 8058) or `{ t }` as JSON
 *
 * No cookie is read and none is set. A bad, expired or wrong-purpose token answers 400 `validation_failed` and changes
 * nothing; a confirmation link whose entry is gone (left unconfirmed 7 days) answers the same, so the page says to
 * sign up again. Unsubscribing an address that already left answers 200. The sign-up is limited like the waitlist (5
 * an hour from one address, 600 an hour in all), the links to 30 a minute from one address.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { tokenOf } from '../notifications/unsubscribe.ts'
import { confirmEntry, leaveList, subscribe, verifyListToken, type ListTokenPurpose } from './subprocessor-list.ts'

type Routes = typeof ROUTES

const LINKS: RateLimitRule = { key: 'ip', limit: 30, windowSeconds: 60 }
const PUBLIC = 'people without an account join, confirm and leave the email list of subprocessor changes (the subprocessors page and its emails)'

const badToken = () => new ApiError('validation_failed', 'This link is not valid or has expired.', { details: [{ path: 't', message: 'Not a valid subprocessor list token.' }] })

export function subprocessorListHandlers(deps: AppDeps): {
  'legal.subprocessors.subscribe': HandlerDef<Routes['legal.subprocessors.subscribe']>
  'legal.subprocessors.confirm': HandlerDef<Routes['legal.subprocessors.confirm']>
  'legal.subprocessors.unsubscribe': HandlerDef<Routes['legal.subprocessors.unsubscribe']>
} {
  const keys = [deps.config.notifications.unsubscribeKey, ...deps.config.notifications.previousUnsubscribeKeys]
  const now = () => new Date(deps.now())
  const claimsOf = (t: unknown, purpose: ListTokenPurpose) => {
    const v = verifyListToken(keys, t, now())
    if (!v.ok || v.expired || v.claims.purpose !== purpose) throw badToken()
    return v.claims
  }

  return {
    'legal.subprocessors.subscribe': {
      authz: { public: PUBLIC },
      rateLimit: [
        { key: 'ip', limit: 5, windowSeconds: 3600 },
        { key: 'global', limit: 600, windowSeconds: 3600 },
      ],
      audit: 'legal.subprocessor_list_requested',
      async handle(ctx, { body }) {
        const result = await subscribe(deps.db, body.email, now())
        // The log says what happened; the answer never does.
        ctx.log.info('Subprocessor list sign-up received', { event: 'subprocessor_list_subscribe', result })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { status: 'received' as const }
      },
    },

    'legal.subprocessors.confirm': {
      authz: { public: PUBLIC },
      rateLimit: LINKS,
      audit: { none: 'recorded as legal.subprocessor_list_confirmed in the same transaction, when the entry was confirmed' },
      async handle(ctx, { body }) {
        const claims = claimsOf(body.t, 'confirm')
        const request = { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') }
        const result = await confirmEntry(deps.db, deps.auditSink, claims.entryId, now(), request)
        ctx.log.info('Subprocessor list confirmation', { event: 'subprocessor_list_confirm', entry_id: claims.entryId, result })
        if (result === 'gone') throw badToken()
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { ok: true as const }
      },
    },

    'legal.subprocessors.unsubscribe': {
      authz: { public: PUBLIC },
      rateLimit: LINKS,
      audit: { none: 'recorded as legal.subprocessor_list_unsubscribed in the same transaction, when the entry was there' },
      async handle(ctx, { query, bodyStream }) {
        const { t, via } = await tokenOf(ctx, query, bodyStream)
        const claims = claimsOf(t, 'unsubscribe')
        const request = { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') }
        const left = await leaveList(deps.db, deps.auditSink, claims.entryId, via, request)
        ctx.log.info('Subprocessor list unsubscribe', { event: 'subprocessor_list_unsubscribe', entry_id: claims.entryId, via, left })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { ok: true as const }
      },
    },
  }
}
