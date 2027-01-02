/**
 * Sign-in, sign-out, the current person and their sessions (PLT-03 step 5).
 *
 * GET  /api/v1/auth/sign-in        auth.signIn            public, 302 to the provider (PLT-18: an organisation's own
 *                                                          provider when `loginHint` is an email of a domain it verified)
 * GET  /api/v1/auth/callback       auth.callback          public, 302 to `returnTo` or `/sign-in?error=<code>`
 * POST /api/v1/auth/sign-out       auth.signOut           session, CSRF
 * GET  /api/v1/me                  me.get                 session (with the organisations of PLT-04)
 * GET  /api/v1/me/sessions         me.sessions.list       session
 * DELETE /api/v1/me/sessions/:id   me.sessions.revoke     session, CSRF
 * POST /api/v1/me/sessions/revoke-others  me.sessions.revokeOthers  session, CSRF
 *
 * The identity routes write their own audit rows (`auth.*`, `user.created`) in the same transaction as the change,
 * because one request can end several sessions; their binder audit setting says so.
 */
import type { ROUTES, SignInError } from '@nexgile/platform-client'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { signupGateFor } from '../../beta/allowlist.ts'
import { LANGUAGES_FLAG, myLanguages } from '../../languages/index.ts'
import { meOrganisations } from '../orgs/handlers.ts'
import { loadOrgProvider, providerForEmail, startOrgSignIn } from '../sso/sign-in.ts'
import { OrgStore } from '../orgs/store.ts'
import { clearSessionCookie, clearSignInCookie, cookieNames, readCookie, sessionCookie, signInCookie } from './cookie.ts'
import { FAILED_CALLBACK_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS, looksLikeAttack, mayCreateAccount, SIGN_IN_ROUTE_LIMIT, STARTS_PER_IP_MINUTE } from './one-address.ts'
import { IdentityRejectedError, ProviderUnavailableError } from './provider.ts'
import { safeReturnTo } from './return-to.ts'
import { effectiveExpiry } from './session-expiry.ts'
import { sessionOf } from './sessions.ts'
import { cut, IdentityStore } from './store.ts'
import { csrfTokenFor, isTokenShape, pkceChallenge, randomToken, sha256 } from './tokens.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

type Routes = typeof ROUTES


/** The audit reasons of `auth.sign_in.failed` (step 10). */
export type SignInFailureReason =
  | 'state_invalid'
  | 'binding_mismatch'
  | 'token_invalid'
  | 'provider_error'
  | 'account_exists'
  | 'user_disabled'
  | 'account_suspended'
  | 'domain_not_allowed'
  | 'not_in_beta'
  | 'signup_closed'
  | 'signup_limited'
  // PLT-18: the organisation's provider sent no email address
  | 'attribute_missing'

const AUDIT_ITSELF = 'the identity module writes its own auth.* audit rows in the same transaction as the change'

export function callbackUrl(publicUrl: string): string {
  return `${publicUrl}/api/v1/auth/callback`
}

/** An OAuth error code from the provider, safe to keep: lower-case letters and underscores, or `other`. */
function providerErrorCode(value: string | undefined): string {
  return value && /^[a-z_]{1,64}$/.test(value) ? value : 'other'
}

function requestInfo(ctx: RequestContext) {
  return { ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId }
}

export function identityHandlers(deps: AppDeps, storeOverride?: IdentityStore): {
  'auth.signIn': HandlerDef<Routes['auth.signIn']>
  'auth.callback': HandlerDef<Routes['auth.callback']>
  'auth.signOut': HandlerDef<Routes['auth.signOut']>
  'me.get': HandlerDef<Routes['me.get']>
  'me.update': HandlerDef<Routes['me.update']>
  'me.broken_page': HandlerDef<Routes['me.broken_page']>
  'me.sessions.list': HandlerDef<Routes['me.sessions.list']>
  'me.sessions.revoke': HandlerDef<Routes['me.sessions.revoke']>
  'me.sessions.revokeOthers': HandlerDef<Routes['me.sessions.revokeOthers']>
} {
  const { config, metrics } = deps
  const names = cookieNames(config)
  // OPS-16: the first sign-in checks `cloud.signup` and, while `cloud.beta_allowlist` is on, the beta allow-list.
  const store = storeOverride ?? new IdentityStore(deps.db, config.identity, deps.now, deps.logger, deps.auditSink, signupGateFor(deps.flags, config.singleOrg))
  const orgs = new OrgStore(deps.db, deps.now, config.orgs, deps.auditSink)
  const redirectUri = callbackUrl(config.publicUrl)
  const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'

  /** The person's own session, or 401 (the binder already refused callers that are not a signed-in person). */
  const session = (ctx: RequestContext) => {
    const s = sessionOf(ctx.principal)
    if (!s) throw new ApiError('unauthenticated')
    return s
  }

  return {
    'auth.signIn': {
      authz: { public: 'starts the sign-in of a person who has no session yet' },
      rateLimit: SIGN_IN_ROUTE_LIMIT,
      audit: null,
      redirectOrigins: (c) => [c.identity.issuer],
      dynamicRedirect: { reason: "PLT-18: the identity provider of the organisation that verified the loginHint's email domain" },
      async handle(ctx, { query }) {
        const returnTo = safeReturnTo(query.returnTo)
        const provider = deps.identityProvider
        const again = { ...(query.prompt ? { prompt: query.prompt } : {}), ...(query.maxAge !== undefined ? { maxAge: Number(query.maxAge) } : {}) }
        const unavailable = async (why: string, err?: unknown) => {
          metrics.authSignIns.inc({ outcome: 'provider_unavailable' })
          ctx.log.warn('Sign-in could not start: the identity provider is unavailable', { event: 'auth_sign_in', outcome: 'provider_unavailable', reason: why, err })
          await store
            .recordFailure('provider_error', { ...requestInfo(ctx), userId: null, details: { stage: 'start', provider_unavailable: true } })
            .catch((e) => ctx.log.error('Audit event could not be written', { event: 'audit_failed', err: e }))
          return { location: '/sign-in?error=provider_unavailable' }
        }
        // PLT-18: an email whose domain an organisation verified, with an active provider, signs in there.
        const routed = query.loginHint ? await providerForEmail(deps.db, query.loginHint) : null
        if (routed) {
          const org = await loadOrgProvider(deps, routed.orgId, routed.providerId)
          if (org && org.row.state === 'active') {
            try {
              return await startOrgSignIn(deps, store, ctx, { orgId: routed.orgId, row: org.row, client: org.client, returnTo, loginHint: query.loginHint, ...again })
            } catch (err) {
              if (!(err instanceof ProviderUnavailableError)) throw err
              deps.sso.metrics.signIns.inc({ kind: org.row.kind, outcome: 'provider_unavailable' })
              return unavailable('org_provider_unavailable', err)
            }
          }
        }
        if (!provider) {
          if (!config.identity.emailSignIn) return unavailable('not_configured')
          // ADR 0013: a deployment without a client at the account server signs people in on its own page, by a code
          // sent to their email address. `again` keeps the form there for someone who is signed in (a sign-in that
          // must be recent, or another account).
          const page = new URLSearchParams({ returnTo })
          if (query.prompt) page.set('again', '1')
          ctx.responseHeaders.set('Cache-Control', 'no-store')
          return { location: `/sign-in?${page.toString()}` }
        }
        const starts = await deps.rateLimitStore.hit(`auth.starts:${networkOf(ctx.clientIp)}`, STARTS_PER_IP_MINUTE, 60)
        if (!starts.allowed) {
          // A browser follows this address: a page that says it, not an error in the API's own form.
          metrics.rateLimitRefusals.inc({ route: ctx.route.id })
          ctx.log.warn('Sign-ins begun from this address are over their limit', { event: 'rate_limited', reason: 'auth.starts' })
          ctx.responseHeaders.set('Cache-Control', 'no-store')
          return { location: `/sign-in?${new URLSearchParams({ returnTo, error: 'too_many' }).toString()}` }
        }
        const state = randomToken()
        const nonce = randomToken()
        const codeVerifier = randomToken()
        const binding = randomToken()
        let authorizationUrl: string
        try {
          ;({ authorizationUrl } = await provider.beginSignIn({
            redirectUri,
            state,
            nonce,
            codeChallenge: pkceChallenge(codeVerifier),
            ...again,
            ...(query.loginHint ? { loginHint: query.loginHint } : {}),
          }))
        } catch (err) {
          if (err instanceof ProviderUnavailableError) return unavailable('discovery_failed', err)
          throw err
        }
        // The binder only redirects to the issuer's origin; an authorization endpoint elsewhere is a misconfiguration.
        if (new URL(authorizationUrl).origin !== new URL(config.identity.issuer).origin) return unavailable('authorization_endpoint_origin')
        await store.createAttempt({ state, binding, nonce, codeVerifier, returnTo })
        ctx.responseHeaders.append('Set-Cookie', signInCookie(names, binding))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { location: authorizationUrl }
      },
    },

    'auth.callback': {
      authz: { public: "the identity provider's redirect back, before the person has a session" },
      rateLimit: [
        SIGN_IN_ROUTE_LIMIT,
        { key: 'global', limit: 1_200, windowSeconds: 60, eachAddress: 30 },
      ],
      audit: null,
      async handle(ctx, { query }) {
        const started = performance.now()
        let providerMs = 0
        const info = requestInfo(ctx)
        const lockKey = `auth.callback.failed:${networkOf(ctx.clientIp)}`
        // Locked out after `FAILED_CALLBACK_LIMIT` callbacks that looked like an attack, even with a valid state.
        const lock = await deps.rateLimitStore.peek(lockKey, FAILED_CALLBACK_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS)
        if (!lock.allowed) {
          const retryAfter = Math.max(1, Math.ceil((lock.resetAt - deps.now()) / 1000))
          metrics.rateLimitRefusals.inc({ route: ctx.route.id })
          ctx.log.warn('Sign-in callbacks locked out after failures', { event: 'rate_limited', reason: 'auth.callback.failed', retry_after_s: retryAfter })
          throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
        }
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const cookies = ctx.headers.get('cookie')
        let bindingChecked = false

        const fail = async (reason: SignInFailureReason, error: SignInError, extra: { userId?: string | null; details?: Record<string, unknown> } = {}) => {
          if (looksLikeAttack(error)) await deps.rateLimitStore.hit(lockKey, FAILED_CALLBACK_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS)
          metrics.authSignIns.inc({ outcome: error })
          ctx.log.warn('Sign-in callback failed', { event: 'auth_callback_failed', reason, outcome: error })
          await store
            .recordFailure(reason, { ...info, userId: extra.userId ?? null, details: { provider: deps.identityProvider?.id ?? 'none', ...extra.details } })
            .catch((err) => ctx.log.error('Audit event could not be written', { event: 'audit_failed', err }))
          if (bindingChecked) ctx.responseHeaders.append('Set-Cookie', clearSignInCookie(names))
          metrics.authCallbackDuration.observe(undefined, Math.max(0, performance.now() - started - providerMs) / 1000)
          return { location: `/sign-in?error=${error}` }
        }

        const provider = deps.identityProvider
        if (!query.state) return fail('state_invalid', 'state_invalid')
        const consumed = await store.consumeAttempt(query.state, readCookie(cookies, names.signIn))
        if (consumed.kind === 'state_invalid') return fail('state_invalid', 'state_invalid')
        if (consumed.kind === 'binding_mismatch') return fail('binding_mismatch', 'binding_mismatch')
        bindingChecked = true
        const { attempt } = consumed
        if (query.error !== undefined) {
          const code = providerErrorCode(query.error)
          return fail('provider_error', code === 'access_denied' ? 'denied' : 'provider_error', { details: { provider_error: code } })
        }
        if (!query.code) return fail('provider_error', 'provider_error', { details: { provider_error: 'no_code' } })
        if (!provider) return fail('provider_error', 'provider_unavailable')

        let identity
        const t0 = performance.now()
        try {
          identity = await provider.completeSignIn({ code: query.code, redirectUri, codeVerifier: attempt.codeVerifier, nonce: attempt.nonce })
        } catch (err) {
          providerMs += performance.now() - t0
          if (err instanceof IdentityRejectedError) {
            return fail(err.reason, err.reason === 'token_invalid' ? 'token_invalid' : 'provider_error', err.providerCode ? { details: { provider_error: providerErrorCode(err.providerCode) } } : {})
          }
          if (err instanceof ProviderUnavailableError) {
            ctx.log.warn('The identity provider failed during sign-in', { event: 'auth_provider_failed', err })
            return fail('provider_error', 'provider_unavailable')
          }
          throw err
        }
        providerMs += performance.now() - t0

        const previous = readCookie(cookies, names.session)
        const result = await store.finishSignIn({
          identity,
          ...info,
          previousTokenHash: isTokenShape(previous) ? sha256(previous) : null,
          mayCreateAccount: mayCreateAccount(deps, ctx, identity.emailVerified ? identity.email : null),
        })
        if (result.kind !== 'ok') return fail(result.kind, result.kind, { userId: result.userId })

        const nowMs = deps.now()
        ctx.responseHeaders.append('Set-Cookie', sessionCookie(names, result.token, nowMs, result.absoluteExpiresAt.getTime()))
        ctx.responseHeaders.append('Set-Cookie', clearSignInCookie(names))
        metrics.authSignIns.inc({ outcome: 'succeeded' })
        const ownMs = Math.max(0, performance.now() - started - providerMs)
        metrics.authCallbackDuration.observe(undefined, ownMs / 1000)
        ctx.log.info('Signed in', {
          event: 'auth_sign_in',
          outcome: 'succeeded',
          provider: identity.provider,
          user_id: result.userId,
          created: result.created,
          duration_ms: Math.round(ownMs * 100) / 100,
          provider_ms: Math.round(providerMs * 100) / 100,
        })
        return { location: attempt.returnTo }
      },
    },

    'auth.signOut': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: AUDIT_ITSELF },
      async handle(ctx) {
        const s = session(ctx)
        await store.signOut(s.userId, s.sessionId, requestInfo(ctx))
        ctx.responseHeaders.append('Set-Cookie', clearSessionCookie(names))
        const endSessionUrl = (await deps.identityProvider?.endSessionUrl?.({ postLogoutRedirectUri: `${config.publicUrl}/` }).catch(() => null)) ?? null
        return { endSessionUrl }
      },
    },

    'me.get': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: 300, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        const s = session(ctx)
        const me = await store.me(s.userId)
        if (!me) throw new ApiError('unauthenticated', undefined, { headers: { 'Set-Cookie': clearSessionCookie(names) } })
        const { memberships, currentOrgId, standards } = await meOrganisations(orgs, ctx)
        const languages = myLanguages(deps.flags, s.userId, me, standards)
        // Use the same in-memory rules and user context as flags.org. The shell
        // can draw its product links before the full set of flags arrives.
        const productFlags = Object.fromEntries(memberships.filter(m => !m.suspended).map(({ orgId }) => {
          const subject = { orgId, userId: s.userId }
          return [orgId, {
            'specs.enabled': deps.flags.isEnabled('specs.enabled', subject),
            'studio.enabled': deps.flags.isEnabled('studio.enabled', subject),
            'cloud.cowork.direct': deps.flags.isEnabled('cloud.cowork.direct', subject),
            'cloud.ai': deps.flags.isEnabled('cloud.ai', subject),
          }]
        }))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return {
          user: { id: me.id, email: me.email, emailVerified: me.emailVerified, displayName: me.displayName, workArea: me.workArea, acceptsAtOnce: me.acceptsAtOnce, quietUseSign: me.quietUseSign },
          csrfToken: csrfTokenFor(s.token),
          session: { id: s.sessionId, createdAt: s.createdAt.toISOString(), expiresAt: effectiveExpiry(s).toISOString() },
          memberships,
          productFlags,
          ...(languages && { languages }),
          currentOrgId,
          ...(config.singleOrg && { isSingleOrg: true as const }),
          ...(me.emailVerified && me.email && config.operators.includes(me.email.toLowerCase()) && { operates: true as const }),
        }
      },
    },

    'me.sessions.list': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: 300, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        const s = session(ctx)
        const rows = await store.listSessions(s.userId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return {
          items: rows.map((r) => ({
            id: r.id,
            createdAt: r.createdAt.toISOString(),
            lastSeenAt: r.lastSeenAt.toISOString(),
            userAgent: r.userAgent,
            ipPrefix: r.ipPrefix,
            current: r.id === s.sessionId,
          })),
        }
      },
    },

    'me.sessions.revoke': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: AUDIT_ITSELF },
      async handle(ctx, { params }) {
        const s = session(ctx)
        const outcome = await store.revokeSession(s.userId, params.sessionId, 'user', requestInfo(ctx))
        if (outcome === 'not_found') throw new ApiError('not_found')
        if (params.sessionId === s.sessionId) ctx.responseHeaders.append('Set-Cookie', clearSessionCookie(names))
        return undefined
      },
    },

    'me.update': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: 'the identity store writes user.name_changed in the transaction of the change' },
      async handle(ctx, { body }) {
        const s = session(ctx)
        if (body.language !== undefined || body.browserLanguage !== undefined) {
          const { standards } = await meOrganisations(orgs, ctx)
          if (!myLanguages(deps.flags, s.userId, { language: null, browserLanguage: null }, standards)) throw new ApiError('feature_disabled', undefined, { details: { flag: LANGUAGES_FLAG } })
        }
        // The session was read a moment ago, so the person exists; null is a deletion that ran in between.
        const profile = await store.updateProfile(s.userId, body, requestInfo(ctx))
        if (!profile) throw new ApiError('unauthenticated')
        const { language, ...said } = profile
        return { ...said, ...(body.language !== undefined && { language }) }
      },
    },

    'me.broken_page': {
      authz: signedIn,
      // a page on which everything breaks says so ten times (`@nexgile/ui/broken-page`)
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: 'a line of the log, and nothing of the person or an organisation changes' },
      async handle(ctx, { body: { page, error, at, release, isGone } }) {
        ctx.log.error('A page of the app broke in a browser', { event: 'page_broke', page, mistake: error, ...(at !== null && { at }), ...(release !== null && { release }), stands: !isGone })
        return { number: ctx.requestId }
      },
    },

    'me.sessions.revokeOthers': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: AUDIT_ITSELF },
      async handle(ctx) {
        const s = session(ctx)
        return { revoked: await store.revokeOthers(s.userId, s.sessionId, requestInfo(ctx)) }
      },
    },
  }
}
