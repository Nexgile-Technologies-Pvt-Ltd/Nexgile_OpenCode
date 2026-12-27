/**
 * Signing in through an organisation's SAML provider (PLT-18 step 4), public routes:
 *
 * POST /api/v1/auth/sso/saml/acs                     sso.auth.samlAcs        a page of this origin that posts on at once
 * POST /api/v1/auth/sso/saml/acs/continue            sso.auth.samlContinue   303 to returnTo, or /sign-in?error=<code>
 * GET  /api/v1/auth/sso/saml/metadata/:providerId    sso.auth.samlMetadata   this service's metadata for the provider
 *
 * The identity provider's POST to the ACS is a cross-site request, so the browser does not send the `SameSite=Lax`
 * sign-in cookie with it. The ACS therefore checks nothing and creates nothing: it answers a page of this origin
 * (`no-store`, `no-referrer`, a CSP whose script nonce allows only the auto-submit) that posts `SAMLResponse` and
 * `RelayState` to `…/acs/continue`, a same-site request that carries the cookie. Every check runs there, in this
 * order:
 * 1. the failed sign-in lockout of PLT-03 (10 failures from an address in 10 minutes); an `Origin` other than this
 *    service's (or `null`, which the page's `no-referrer` makes browsers send) is refused;
 * 2. the attempt: by `RelayState` (the state), else by the `InResponseTo` the response names (`_<state>`); no
 *    organisation attempt is `not_in_response_to` (an unsolicited response: identity provider-initiated sign-in is not
 *    accepted);
 * 3. its provider, read in its organisation: a SAML provider, `active` (a test: any state but `disabled`);
 * 4. the response (saml.ts): no `DOCTYPE`, signatures, issuer, audience, times, the verified `InResponseTo` equal to
 *    this attempt's request id, recipient, destination, the person's email attribute;
 * 5. replay: the assertion id is recorded in the shared table (saml-store.ts); seen before is `replayed`, on any
 *    instance, and leaves the attempt to the post that recorded it;
 * 6. the attempt is used with the sign-in cookie: no cookie, another browser's, used or expired is
 *    `not_in_response_to`;
 * then sign-in-flow.ts ends the test or the sign-in. A refusal at 3 or 4 of a test attempt bound to this browser shows
 * the owner why on the settings page. Every refusal is audited with its reason in the organisation (once the attempt is
 * known) and in `auth.sign_in.failed`. The browser sees `/sign-in?error=` with `token_invalid` (signature, audience,
 * times, replay), `state_invalid` (not this sign-in), `attribute_missing`, `provider_error` (the identity provider
 * answered with an error status) or `provider_unavailable`.
 *
 * The metadata route answers for any SAML provider of an organisation not deleted (an owner configures the identity
 * provider before activating), 404 for any other id, and says nothing about the organisation.
 */
import { SSO_SAML_METADATA_CONTENT_TYPE, type ROUTES, type SignInError } from '@nexgile/platform-client'
import { tHtml } from '@nexgile/shared/i18n/html'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { html, safe } from '../../notifications/email/templates/html.ts'
import { emailTranslator } from '../../notifications/email/templates/layout.ts'
import { readCookie } from '../identity/cookie.ts'
import { SIGN_IN_ROUTE_LIMIT } from '../identity/one-address.ts'
import type { OrgAttempt } from '../identity/store.ts'
import { isTokenShape, randomToken } from '../identity/tokens.ts'
import { isSamlProvider } from './providers-store.ts'
import { previewResponse, reasonOf, SamlRejectedError, samlEndpoints, serviceProviderMetadata, stateOfRequestId, type SamlFailureReason, type SamlVerified } from './saml.ts'
import { recordAssertion } from './saml-store.ts'
import { signInFlows } from './sign-in-flow.ts'
import { loadOrgProvider } from './sign-in.ts'

type Routes = typeof ROUTES

export const SAML_CONTINUE_PATH = '/api/v1/auth/sso/saml/acs/continue'

/** The sign-in error code the browser sees for a SAML reason. */
function errorOf(reason: SamlFailureReason | 'provider_error'): SignInError {
  if (reason === 'not_in_response_to') return 'state_invalid'
  if (reason === 'attribute_missing') return 'attribute_missing'
  if (reason === 'provider_error') return 'provider_error'
  return 'token_invalid'
}

const t = (key: `cloud.sso.samlPost.${string}`) => safe(tHtml(emailTranslator(), key))

/** The page that posts the identity provider's answer on to `…/acs/continue` from this origin. */
export function samlPostPage(samlResponse: string, relayState: string, nonce: string): string {
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${t('cloud.sso.samlPost.title')}</title></head>
<body><form method="post" action="${SAML_CONTINUE_PATH}" id="saml"><input type="hidden" name="SAMLResponse" value="${samlResponse}"><input type="hidden" name="RelayState" value="${relayState}"><noscript><button type="submit">${t('cloud.sso.samlPost.continue')}</button></noscript></form>
<script nonce="${nonce}">document.getElementById('saml').submit()</script></body></html>`.toString()
}

export function ssoSamlHandlers(deps: AppDeps): {
  'sso.auth.samlAcs': HandlerDef<Routes['sso.auth.samlAcs']>
  'sso.auth.samlContinue': HandlerDef<Routes['sso.auth.samlContinue']>
  'sso.auth.samlMetadata': HandlerDef<Routes['sso.auth.samlMetadata']>
} {
  const { config } = deps
  const flows = signInFlows(deps)
  const { store, names, finishTest } = flows

  return {
    'sso.auth.samlAcs': {
      authz: { public: "SAML HTTP-POST binding from the customer's identity provider" },
      rateLimit: SIGN_IN_ROUTE_LIMIT,
      audit: { none: 'checks and creates nothing: its page posts on to sso.auth.samlContinue, which writes the audit rows' },
      async handle(ctx, { bodyStream }) {
        const form = new URLSearchParams(await new Response(bodyStream ?? null).text())
        const nonce = randomToken()
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        ctx.responseHeaders.set('Referrer-Policy', 'no-referrer')
        ctx.responseHeaders.set('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`)
        return { body: samlPostPage(form.get('SAMLResponse') ?? '', form.get('RelayState') ?? '', nonce), contentType: 'text/html; charset=utf-8' }
      },
    },

    'sso.auth.samlContinue': {
      authz: { public: "the SAML response, posted on from this origin's ACS page before the person has a session" },
      rateLimit: SIGN_IN_ROUTE_LIMIT,
      audit: { none: 'the sign-in writes its own auth.* and auth.sso.* audit rows' },
      async handle(ctx, { bodyStream }) {
        const flow = flows.begin(ctx, 'saml')
        await flow.checkLock()
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { fail } = flow
        const refuse = (reason: SamlFailureReason | 'provider_error') => fail(reason, errorOf(reason), { orgReason: reason })

        const origin = ctx.headers.get('origin')
        if (origin !== null && origin !== 'null' && origin !== config.publicOrigin) return refuse('not_in_response_to')
        const form = new URLSearchParams(await new Response(bodyStream ?? null).text())
        const samlResponse = form.get('SAMLResponse') ?? ''
        const relayState = form.get('RelayState')
        if (!samlResponse) return refuse('not_in_response_to')

        // 2. the attempt this answers
        let state: string | null = isTokenShape(relayState) ? relayState : null
        if (!state) {
          try {
            const xml = Buffer.from(samlResponse, 'base64').toString('utf8')
            state = stateOfRequestId((await previewResponse(xml)).inResponseTo)
          } catch (err) {
            return refuse(reasonOf(err))
          }
        }
        const peek = state && isTokenShape(state) ? await store.peekOrgAttempt(state) : null
        if (!state || !peek) return refuse('not_in_response_to')
        flow.state.org = peek
        const cookie = readCookie(ctx.headers.get('cookie'), names.signIn)

        /** A refusal after the attempt is known: a test bound to this browser shows its owner why. */
        const refuseAttempt = async (reason: SamlFailureReason | 'provider_error', error: SignInError = errorOf(reason)) => {
          const consumed = await store.consumeAttempt(state, cookie, 'org')
          if (consumed.kind === 'ok') {
            flow.state.bindingChecked = true
            const org = consumed.attempt.org as OrgAttempt
            if (org.purpose === 'test') return finishTest(ctx, org, consumed.attempt.returnTo, null, error === 'provider_unavailable' ? error : reason)
          }
          return fail(reason, error, { orgReason: reason })
        }

        // 3. its provider
        const loaded = await loadOrgProvider(deps, peek.orgId, peek.providerId)
        if (!loaded || loaded.client.kind !== 'saml' || loaded.row.state === 'disabled' || (peek.purpose !== 'test' && loaded.row.state !== 'active')) {
          return refuseAttempt('provider_error', 'provider_unavailable')
        }
        const client = loaded.client

        // 4. the response
        let verified: SamlVerified
        const t0 = performance.now()
        try {
          verified = await client.verifyResponse(samlResponse, state)
        } catch (err) {
          flow.state.providerMs += performance.now() - t0
          if (!(err instanceof SamlRejectedError)) throw err
          ctx.log.info('SAML response refused', { event: 'sso_saml_refused', provider_id: peek.providerId, reason: err.reason, detail: err.message })
          return refuseAttempt(err.reason)
        }
        flow.state.providerMs += performance.now() - t0

        // 5. replay, on every instance. A replay leaves the attempt alone: the post that recorded the assertion first
        // may still be on its way to step 6 (a browser that posted twice, or two instances at once).
        if (!(await recordAssertion(deps.db, peek.providerId, verified.assertionId, verified.acceptedUntil))) return refuse('replayed')

        // 6. the attempt, with this browser's cookie
        const consumed = await store.consumeAttempt(state, cookie, 'org')
        if (consumed.kind !== 'ok') return refuse('not_in_response_to')
        flow.state.bindingChecked = true
        const { attempt } = consumed
        const org = attempt.org as OrgAttempt
        if (org.purpose === 'test') {
          // the entity id, SSO URL or certificates changed since this test started
          if (loaded.row.configVersion !== org.providerConfigVersion) return finishTest(ctx, org, attempt.returnTo, null, 'config_changed')
          return finishTest(ctx, org, attempt.returnTo, verified.identity, null)
        }
        return flow.succeed(attempt, org, loaded.row, verified.identity)
      },
    },

    'sso.auth.samlMetadata': {
      authz: { public: "this service's SAML metadata, which an owner gives the organisation's identity provider" },
      rateLimit: { key: 'ip', limit: 60, windowSeconds: 60 },
      audit: null,
      async handle(ctx, { params }) {
        if (!(await isSamlProvider(deps.db, params.providerId))) throw new ApiError('not_found', 'There is no such SAML provider.')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { body: serviceProviderMetadata(samlEndpoints(config.publicUrl, params.providerId)), contentType: SSO_SAML_METADATA_CONTENT_TYPE }
      },
    },
  }
}
