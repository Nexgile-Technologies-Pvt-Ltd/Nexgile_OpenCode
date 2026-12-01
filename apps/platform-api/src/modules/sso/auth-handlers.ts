/**
 * Signing in through an organisation's provider (PLT-18 steps 5 and 6), public routes:
 *
 * GET  /api/v1/auth/sso/:orgSlug?returnTo     sso.auth.start          302 to the provider, or /sign-in?error=sso_unavailable
 * POST /api/v1/auth/sso/discover { email }    sso.auth.discover       { method: 'sso' | 'default' }
 * GET  /api/v1/auth/sso/oidc/callback         sso.auth.oidcCallback   302 to returnTo, or /sign-in?error=<code>
 *
 * The callback is PLT-03's (identity/handlers.ts) for an attempt made for an organisation provider: the same failed
 * callback lockout per address, attempt, binding cookie, `auth.sign_in.*` rows and session, plus:
 * - the provider is read in its organisation and must still be `active` (a test: any state but `disabled`);
 * - an owner's test changes no session: it records what the provider sent (10 minutes), makes the draft `tested` when
 *   it succeeded for the current configuration (a test of an older one fails with `config_changed`), writes
 *   `sso.provider.tested` and goes back to the settings page with `?test=succeeded` or `?test=failed&reason=<code>`;
 * - a sign-in links the identity to the person with the same email when the organisation verified the email's domain
 *   (the provider asserts it; outside the organisation's verified domains its email counts as unverified), applies
 *   just-in-time membership (jit.ts) before and after the session is made, caps the session at `session_max_hours`,
 *   and writes `auth.sso.sign_in.succeeded` or `.failed` in the organisation's log;
 * - each outcome is counted in `sso_sign_in_total{kind,outcome}`, and a failure is logged `sso_sign_in_failed`
 *   (organisation, provider, reason; never a token or the secret).
 * Neither an unknown slug nor discover ever tells whether an organisation exists.
 */
import type { ROUTES, SignInError } from '@nexgile/platform-client'
import { SSO_TEST_RESULT_MINUTES } from '@nexgile/platform-client'
import { betaSignupGate } from '../../beta/allowlist.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { clearSignInCookie, cookieNames, readCookie, sessionCookie } from '../identity/cookie.ts'
import { ACCOUNTS_PER_IP_HOUR, FAILED_CALLBACK_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS, type SignInFailureReason } from '../identity/handlers.ts'
import { IdentityRejectedError, ProviderUnavailableError } from '../identity/provider.ts'
import { safeReturnTo } from '../identity/return-to.ts'
import { cut, IdentityStore, type OrgAttempt } from '../identity/store.ts'
import { isTokenShape, sha256 } from '../identity/tokens.ts'
import { testAttributes } from './attribute-map.ts'
import { applyJit, type JitOutcome } from './jit.ts'
import type { OrgVerifiedIdentity } from './oidc-provider.ts'
import { providerFailure } from './oidc-provider.ts'
import { providerForSlug, recordTest } from './providers-store.ts'
import { emailDomainOf, loadOrgProvider, providerForEmail, ssoCallbackUrl, startOrgSignIn } from './sign-in.ts'

type Routes = typeof ROUTES

const AUDIT_ITSELF = 'the sign-in writes its own auth.* and auth.sso.* audit rows'

/** An OAuth error code from the provider, safe to keep: lower-case letters and underscores, or `other`. */
function providerErrorCode(value: string | undefined): string {
  return value && /^[a-z_]{1,64}$/.test(value) ? value : 'other'
}

export function ssoAuthHandlers(deps: AppDeps): {
  'sso.auth.start': HandlerDef<Routes['sso.auth.start']>
  'sso.auth.discover': HandlerDef<Routes['sso.auth.discover']>
  'sso.auth.oidcCallback': HandlerDef<Routes['sso.auth.oidcCallback']>
} {
  const { config, metrics } = deps
  const names = cookieNames(config)
  const store = new IdentityStore(deps.db, config.identity, deps.now, deps.logger, deps.auditSink, betaSignupGate(deps.flags))
  const redirectUri = ssoCallbackUrl(config.publicUrl)
  const requestInfo = (ctx: RequestContext) => ({ ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId })

  /** The organisation's own record of a refused sign-in (its owners read why their people could not sign in). */
  const orgFailure = async (ctx: RequestContext, org: OrgAttempt, reason: string, userId: string | null) => {
    await deps.auditSink
      .record({
        action: 'auth.sso.sign_in.failed',
        orgId: org.orgId,
        actor: { type: userId ? 'user' : 'anonymous', id: userId },
        ...(userId ? { target: { type: 'user', id: userId } } : {}),
        outcome: 'failure',
        details: { provider_id: org.providerId, reason },
        requestId: ctx.requestId,
        ip: ctx.clientIp,
        userAgent: ctx.headers.get('user-agent'),
      })
      .catch((err) => ctx.log.error('Audit event could not be written', { event: 'audit_failed', err }))
  }

  /** An owner's test ends here: its result is kept 10 minutes and audited; the browser goes back to the settings page. */
  const finishTest = async (ctx: RequestContext, org: OrgAttempt, returnTo: string, identity: OrgVerifiedIdentity | null, reason: string | null) => {
    const at = new Date(deps.now())
    const result = { at: at.toISOString(), outcome: reason ? ('failed' as const) : ('succeeded' as const), reason, attributes: identity ? testAttributes(identity.claims) : {} }
    await deps.db.withOrg(
      org.orgId,
      async (tx) => {
        const row = await recordTest(tx, org.providerId, org.providerConfigVersion ?? 0, result, new Date(at.getTime() + SSO_TEST_RESULT_MINUTES * 60_000))
        if (!row) return
        await deps.auditSink.record(
          {
            action: 'sso.provider.tested',
            orgId: org.orgId,
            actor: { type: 'user', id: org.testUserId },
            target: { type: 'org_identity_provider', id: org.providerId },
            outcome: reason ? 'failure' : 'success',
            details: { reason },
            requestId: ctx.requestId,
            ip: ctx.clientIp,
            userAgent: ctx.headers.get('user-agent'),
          },
          tx,
        )
      },
      { ...(org.testUserId ? { userId: org.testUserId } : {}), name: 'sso.provider_tested' },
    )
    ctx.responseHeaders.append('Set-Cookie', clearSignInCookie(names))
    ctx.log.info('Identity provider tested', { event: 'sso_provider_tested', provider_id: org.providerId, outcome: result.outcome, reason })
    return { location: `${returnTo}?test=${result.outcome}${reason ? `&reason=${reason}` : ''}` }
  }

  return {
    'sso.auth.start': {
      authz: { public: "starts a sign-in through an organisation's own identity provider (a 'sign in with your company' link)" },
      rateLimit: { key: 'ip', limit: 20, windowSeconds: 60 },
      audit: null,
      dynamicRedirect: { reason: "the organisation's identity provider, read from its record" },
      async handle(ctx, { params, query }) {
        const returnTo = safeReturnTo(query.returnTo)
        const unavailable = { location: '/sign-in?error=sso_unavailable' }
        const ref = await providerForSlug(deps.db, params.orgSlug.toLowerCase())
        if (!ref) return unavailable
        const org = await loadOrgProvider(deps, ref.orgId, ref.providerId)
        if (!org || org.row.state !== 'active') return unavailable
        try {
          return await startOrgSignIn(deps, store, ctx, { orgId: ref.orgId, row: org.row, client: org.client, returnTo })
        } catch (err) {
          if (!(err instanceof ProviderUnavailableError)) throw err
          metrics.authSignIns.inc({ outcome: 'provider_unavailable' })
          deps.sso.metrics.signIns.inc({ kind: 'oidc', outcome: 'provider_unavailable' })
          ctx.log.warn("Sign-in could not start: the organisation's identity provider is unavailable", { event: 'auth_sign_in', outcome: 'provider_unavailable', provider_id: ref.providerId, reason: providerFailure(err) })
          return { location: '/sign-in?error=provider_unavailable' }
        }
      },
    },

    'sso.auth.discover': {
      authz: { public: 'the sign-in page asks whether an email signs in through its organisation (never which one)' },
      rateLimit: { key: 'ip', limit: 20, windowSeconds: 60 },
      audit: { none: 'reads only' },
      async handle(ctx, { body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { method: (await providerForEmail(deps.db, body.email)) ? 'sso' : 'default' }
      },
    },

    'sso.auth.oidcCallback': {
      authz: { public: "an organisation identity provider's redirect back, before the person has a session" },
      rateLimit: [
        { key: 'ip', limit: 20, windowSeconds: 60 },
        { key: 'global', limit: 200, windowSeconds: 60 },
      ],
      audit: { none: AUDIT_ITSELF },
      async handle(ctx, { query }) {
        const started = performance.now()
        let providerMs = 0
        const info = requestInfo(ctx)
        // the same lockout as PLT-03's callback: 10 failed callbacks from an address in 10 minutes
        const lockKey = `auth.callback.failed:${ctx.clientIp}`
        const lock = await deps.rateLimitStore.peek(lockKey, FAILED_CALLBACK_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS)
        if (!lock.allowed) {
          const retryAfter = Math.max(1, Math.ceil((lock.resetAt - deps.now()) / 1000))
          metrics.rateLimitRefusals.inc({ route: ctx.route.id })
          ctx.log.warn('Sign-in callbacks locked out after failures', { event: 'rate_limited', reason: 'auth.callback.failed', retry_after_s: retryAfter })
          throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
        }
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        let bindingChecked = false
        let org: OrgAttempt | null = null

        const fail = async (reason: SignInFailureReason | 'seats_full', error: SignInError, extra: { userId?: string | null; details?: Record<string, unknown> } = {}) => {
          if (!['provider_unavailable', 'not_in_beta', 'signup_closed', 'signup_limited', 'seats_full'].includes(error)) await deps.rateLimitStore.hit(lockKey, FAILED_CALLBACK_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS)
          metrics.authSignIns.inc({ outcome: error })
          if (org) {
            deps.sso.metrics.signIns.inc({ kind: 'oidc', outcome: error })
            ctx.log.warn("Sign-in through an organisation's identity provider failed", { event: 'sso_sign_in_failed', reason, outcome: error, org_id: org.orgId, provider_id: org.providerId })
          } else {
            ctx.log.warn('Sign-in callback failed', { event: 'auth_callback_failed', reason, outcome: error })
          }
          await store
            .recordFailure(reason, { ...info, userId: extra.userId ?? null, details: { provider: org ? `org:${org.providerId}` : 'org', ...extra.details } })
            .catch((err) => ctx.log.error('Audit event could not be written', { event: 'audit_failed', err }))
          if (org) await orgFailure(ctx, org, error, extra.userId ?? null)
          if (bindingChecked) ctx.responseHeaders.append('Set-Cookie', clearSignInCookie(names))
          metrics.authCallbackDuration.observe(undefined, Math.max(0, performance.now() - started - providerMs) / 1000)
          return { location: `/sign-in?error=${error}` }
        }

        if (!query.state) return fail('state_invalid', 'state_invalid')
        const cookies = ctx.headers.get('cookie')
        const consumed = await store.consumeAttempt(query.state, readCookie(cookies, names.signIn), 'org')
        if (consumed.kind === 'state_invalid') return fail('state_invalid', 'state_invalid')
        if (consumed.kind === 'binding_mismatch') return fail('binding_mismatch', 'binding_mismatch')
        bindingChecked = true
        const { attempt } = consumed
        org = attempt.org as OrgAttempt
        const test = org.purpose === 'test'
        const failed = (reason: SignInFailureReason | 'seats_full', error: SignInError, extra: { userId?: string | null; details?: Record<string, unknown> } = {}) =>
          test && org ? finishTest(ctx, org, attempt.returnTo, null, error) : fail(reason, error, extra)

        if (query.error !== undefined) {
          const code = providerErrorCode(query.error)
          return failed('provider_error', code === 'access_denied' ? 'denied' : 'provider_error', { details: { provider_error: code } })
        }
        if (!query.code) return failed('provider_error', 'provider_error', { details: { provider_error: 'no_code' } })
        const loaded = await loadOrgProvider(deps, org.orgId, org.providerId)
        if (!loaded || loaded.row.state === 'disabled' || (!test && loaded.row.state !== 'active')) return failed('provider_error', 'provider_unavailable')
        // the issuer, client id or secret changed since this test started: it says nothing about the new configuration
        if (test && loaded.row.configVersion !== org.providerConfigVersion) return finishTest(ctx, org, attempt.returnTo, null, 'config_changed')

        let identity: OrgVerifiedIdentity
        const t0 = performance.now()
        try {
          identity = await loaded.client.completeSignIn({ code: query.code, redirectUri, codeVerifier: attempt.codeVerifier, nonce: attempt.nonce })
        } catch (err) {
          providerMs += performance.now() - t0
          if (err instanceof IdentityRejectedError) {
            const error: SignInError = err.reason === 'attribute_missing' ? 'attribute_missing' : err.reason === 'token_invalid' ? 'token_invalid' : 'provider_error'
            return failed(err.reason, error, err.providerCode ? { details: { provider_error: providerErrorCode(err.providerCode) } } : {})
          }
          if (err instanceof ProviderUnavailableError) {
            ctx.log.warn("The organisation's identity provider failed during sign-in", { event: 'auth_provider_failed', provider_id: org.providerId, reason: providerFailure(err) })
            return failed('provider_error', 'provider_unavailable')
          }
          throw err
        }
        providerMs += performance.now() - t0
        if (test) return finishTest(ctx, org, attempt.returnTo, identity, null)

        // Step 6: the organisation verified the email's domain, so its provider speaks for that mailbox. Outside its
        // verified domains the provider's word is not enough: the email is kept unverified (never linked, PLT-03).
        const domain = emailDomainOf(identity.email)
        const domainVerified = domain
          ? await deps.db.withOrg(org.orgId, async (tx) => (await tx.named('sso.domain_verified')`select 1 from org_domains where org_id = ${tx.orgId} and domain = ${domain}::citext and state = 'verified'`).length > 0, {
              name: 'sso.domain_verified',
            })
          : false
        const person = { ...identity, emailVerified: domainVerified }
        const jitDeps = { db: deps.db, auditSink: deps.auditSink, notifier: deps.notifier, defaultMaxMembers: config.orgs.defaultMaxMembers, now: deps.now }
        const jitProvider = { id: loaded.row.id, jitEnabled: loaded.row.jitEnabled, defaultRole: loaded.row.defaultRole }
        const known = await store.personFor(person, domainVerified)
        if ((await applyJit(jitDeps, org.orgId, jitProvider, known, { dryRun: true })) === 'seats_full') return fail('seats_full', 'seats_full', { userId: known })

        const previous = readCookie(cookies, names.session)
        const result = await store.finishSignIn({
          identity: person,
          org: { providerId: loaded.row.id, linkByEmail: domainVerified, sessionMaxHours: loaded.row.sessionMaxHours },
          ...info,
          previousTokenHash: isTokenShape(previous) ? sha256(previous) : null,
          mayCreateAccount: async () => {
            const quota = await deps.rateLimitStore.hit(`auth.accounts:${ctx.clientIp}`, ACCOUNTS_PER_IP_HOUR, 3600)
            if (!quota.allowed) metrics.rateLimitRefusals.inc({ route: 'auth.accounts' })
            return quota.allowed
          },
        })
        if (result.kind !== 'ok') return fail(result.kind, result.kind, { userId: result.userId })

        const jit: JitOutcome = await applyJit(jitDeps, org.orgId, jitProvider, result.userId, { dryRun: false, request: info })
        if (jit === 'seats_full') {
          // a seat was taken between the check and now: the new session ends at once
          await store.revokeSession(result.userId, result.sessionId, 'seats_full', info)
          return fail('seats_full', 'seats_full', { userId: result.userId })
        }
        await deps.auditSink.record({
          action: 'auth.sso.sign_in.succeeded',
          orgId: org.orgId,
          actor: { type: 'user', id: result.userId },
          target: { type: 'session', id: result.sessionId },
          outcome: 'success',
          details: {
            provider_id: org.providerId,
            user_id: result.userId,
            created: result.created,
            linked: result.linked,
            jit: jit === 'added' ? 'added' : jit === 'member' ? 'member' : jit === 'off' ? 'off' : 'skipped',
            ...(jit === 'removed' ? { jit_skipped: 'removed' as const } : {}),
          },
          ...info,
        })

        const nowMs = deps.now()
        ctx.responseHeaders.append('Set-Cookie', sessionCookie(names, result.token, nowMs, result.absoluteExpiresAt.getTime()))
        ctx.responseHeaders.append('Set-Cookie', clearSignInCookie(names))
        metrics.authSignIns.inc({ outcome: 'succeeded' })
        deps.sso.metrics.signIns.inc({ kind: 'oidc', outcome: 'succeeded' })
        const ownMs = Math.max(0, performance.now() - started - providerMs)
        metrics.authCallbackDuration.observe(undefined, ownMs / 1000)
        ctx.log.info('Signed in', {
          event: 'auth_sign_in',
          outcome: 'succeeded',
          provider: identity.provider,
          user_id: result.userId,
          created: result.created,
          linked: result.linked,
          jit,
          duration_ms: Math.round(ownMs * 100) / 100,
          provider_ms: Math.round(providerMs * 100) / 100,
        })
        return { location: attempt.returnTo }
      },
    },
  }
}
