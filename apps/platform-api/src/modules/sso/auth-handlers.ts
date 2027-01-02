/**
 * Signing in through an organisation's provider (PLT-18 steps 5 and 6), public routes:
 *
 * GET  /api/v1/auth/sso/:orgSlug?returnTo     sso.auth.start          302 to the provider, or /sign-in?error=sso_unavailable
 * POST /api/v1/auth/sso/discover { email }    sso.auth.discover       { method: 'sso' | 'default' }
 * GET  /api/v1/auth/sso/oidc/callback         sso.auth.oidcCallback   302 to returnTo, or /sign-in?error=<code>
 *
 * The callback ends the sign-in through sign-in-flow.ts (PLT-03's checks, the test of a provider, linking, just-in-time
 * membership, the session and the audit rows) once the attempt is used and the provider's answer verified; the
 * provider is read in its organisation and must still be an `active` OIDC provider (a test: any state but `disabled`).
 * The SAML routes are in saml-handlers.ts. Neither an unknown slug nor discover ever tells whether an organisation
 * exists.
 */
import type { ROUTES, SignInError } from '@nexgile/platform-client'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { readCookie } from '../identity/cookie.ts'
import type { SignInFailureReason } from '../identity/handlers.ts'
import { SIGN_IN_ROUTE_LIMIT } from '../identity/one-address.ts'
import { IdentityRejectedError, ProviderUnavailableError } from '../identity/provider.ts'
import { safeReturnTo } from '../identity/return-to.ts'
import type { OrgAttempt } from '../identity/store.ts'
import { settleClientSecret, triesNextSecret } from './client-secret.ts'
import { OrgOidcProvider, providerFailure, type OrgVerifiedIdentity } from './oidc-provider.ts'
import { providerForSlug } from './providers-store.ts'
import { signInFlows, type FailExtra } from './sign-in-flow.ts'
import { loadOrgProvider, providerForEmail, ssoCallbackUrl, startOrgSignIn } from './sign-in.ts'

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
  const { metrics } = deps
  const flows = signInFlows(deps)
  const { store, names, finishTest } = flows
  const redirectUri = ssoCallbackUrl(deps.config.publicUrl)

  return {
    'sso.auth.start': {
      authz: { public: "starts a sign-in through an organisation's own identity provider (a 'sign in with your company' link)" },
      rateLimit: SIGN_IN_ROUTE_LIMIT,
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
          return await startOrgSignIn(deps, store, ctx, { orgId: ref.orgId, row: org.row, client: org.client, returnTo, ...(query.prompt ? { prompt: query.prompt } : {}), ...(query.maxAge !== undefined ? { maxAge: Number(query.maxAge) } : {}) })
        } catch (err) {
          if (!(err instanceof ProviderUnavailableError)) throw err
          metrics.authSignIns.inc({ outcome: 'provider_unavailable' })
          deps.sso.metrics.signIns.inc({ kind: org.row.kind, outcome: 'provider_unavailable' })
          ctx.log.warn("Sign-in could not start: the organisation's identity provider is unavailable", { event: 'auth_sign_in', outcome: 'provider_unavailable', provider_id: ref.providerId, reason: providerFailure(err) })
          return { location: '/sign-in?error=provider_unavailable' }
        }
      },
    },

    'sso.auth.discover': {
      authz: { public: 'the sign-in page asks whether an email signs in through its organisation (never which one)' },
      rateLimit: SIGN_IN_ROUTE_LIMIT,
      audit: { none: 'reads only' },
      async handle(ctx, { body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { method: (await providerForEmail(deps.db, body.email)) ? 'sso' : 'default' }
      },
    },

    'sso.auth.oidcCallback': {
      authz: { public: "an organisation identity provider's redirect back, before the person has a session" },
      rateLimit: [
        SIGN_IN_ROUTE_LIMIT,
        { key: 'global', limit: 1_200, windowSeconds: 60, eachAddress: 30 },
      ],
      audit: { none: AUDIT_ITSELF },
      async handle(ctx, { query }) {
        const flow = flows.begin(ctx, 'oidc')
        await flow.checkLock()
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { fail } = flow

        if (!query.state) return fail('state_invalid', 'state_invalid')
        const consumed = await store.consumeAttempt(query.state, readCookie(ctx.headers.get('cookie'), names.signIn), 'org')
        if (consumed.kind === 'state_invalid') return fail('state_invalid', 'state_invalid')
        if (consumed.kind === 'binding_mismatch') return fail('binding_mismatch', 'binding_mismatch')
        flow.state.bindingChecked = true
        const { attempt } = consumed
        const org = attempt.org as OrgAttempt
        flow.state.org = org
        const test = org.purpose === 'test'
        const failed = (reason: SignInFailureReason, error: SignInError, extra: FailExtra = {}) =>
          test ? finishTest(ctx, org, attempt.returnTo, null, error) : fail(reason, error, extra)

        if (query.error !== undefined) {
          const code = providerErrorCode(query.error)
          return failed('provider_error', code === 'access_denied' ? 'denied' : 'provider_error', { details: { provider_error: code } })
        }
        if (!query.code) return failed('provider_error', 'provider_error', { details: { provider_error: 'no_code' } })
        const loaded = await loadOrgProvider(deps, org.orgId, org.providerId, org.purpose)
        if (!loaded || !(loaded.client instanceof OrgOidcProvider) || loaded.row.state === 'disabled' || (!test && loaded.row.state !== 'active')) {
          return failed('provider_error', 'provider_unavailable')
        }
        // the issuer, client id or secret changed since this test started: it says nothing about the new configuration
        if (test && loaded.row.configVersion !== org.providerConfigVersion) return finishTest(ctx, org, attempt.returnTo, null, 'config_changed')

        let identity: OrgVerifiedIdentity
        let nextWorks: boolean | null = null
        const t0 = performance.now()
        const next = test || triesNextSecret(loaded.row, deps.now()) ? { next: { alone: test, said: (works: boolean) => void (nextWorks = works) } } : {}
        try {
          identity = await loaded.client.completeSignIn({ code: query.code, redirectUri, codeVerifier: attempt.codeVerifier, nonce: attempt.nonce, ...next })
        } catch (err) {
          flow.state.providerMs += performance.now() - t0
          if (err instanceof IdentityRejectedError) {
            const error: SignInError = err.reason === 'attribute_missing' ? 'attribute_missing' : err.reason === 'token_invalid' ? 'token_invalid' : 'provider_error'
            return failed(err.reason, error, err.providerCode ? { details: { provider_error: providerErrorCode(err.providerCode) } } : {})
          }
          if (err instanceof ProviderUnavailableError) {
            ctx.log.warn("The organisation's identity provider failed during sign-in", { event: 'auth_provider_failed', provider_id: org.providerId, reason: providerFailure(err) })
            return failed('provider_error', 'provider_unavailable')
          }
          throw err
        } finally {
          if (nextWorks !== null) await settleClientSecret(deps, ctx.log, loaded.row, nextWorks)
        }
        flow.state.providerMs += performance.now() - t0
        if (test) return finishTest(ctx, org, attempt.returnTo, identity, null)
        return flow.succeed(attempt, org, loaded.row, identity)
      },
    },
  }
}
