/**
 * Metrics of single sign-on (PLT-18; never a domain, a token or a person):
 * - `sso_domain_checks_total{outcome}`: DNS checks of verified domains, by Verify and the daily re-check, by what
 *   they found (`found`, `missing`, `unavailable`);
 * - `sso_sign_in_total{kind,outcome}`: sign-ins through an organisation's provider (`kind` `oidc` or `saml`), by
 *   `succeeded` or the sign-in error code of `/sign-in?error=`; an owner's test is not counted;
 * - `sso_issuer_requests_total{outcome}`: calls to organisation providers (discovery, token, keys, userinfo), by `ok`
 *   (an answer below 500), `http_error` (500 or more) or the reason the outbound rules refused or lost the call
 *   (`address_blocked`, `scheme`, `timeout`, `redirect`, `too_large`, …; outbound.ts).
 * Each is exported at 0 from the start for its known outcomes, so `increase()` sees an instance's first.
 */
import { SIGN_IN_ERRORS, SSO_DOMAIN_CHECK_RESULTS, SSO_PROVIDER_KINDS } from '@nexgile/platform-client'
import type { SafeFetchReason } from '../../http/safe-fetch.ts'
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'

export type IssuerRequestOutcome = 'ok' | 'http_error' | SafeFetchReason

const ISSUER_OUTCOMES: readonly IssuerRequestOutcome[] = ['ok', 'http_error', 'scheme', 'userinfo', 'invalid_url', 'host_not_allowed', 'address_blocked', 'dns_failed', 'timeout', 'redirect', 'too_large', 'network']

export interface SsoMetrics {
  domainChecks: Counter
  signIns: Counter
  issuerRequests: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, SsoMetrics>()

export function createSsoMetrics(registry: MetricsRegistry): SsoMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      domainChecks: registry.counter('sso_domain_checks_total', 'DNS checks of verified domains (Verify and the daily re-check), by outcome.', ['outcome']),
      signIns: registry.counter('sso_sign_in_total', "Sign-ins through an organisation's identity provider, by protocol and outcome (succeeded or the sign-in error code).", ['kind', 'outcome']),
      issuerRequests: registry.counter('sso_issuer_requests_total', 'Calls to organisation identity providers, by outcome (ok, http_error or why the call was refused or lost).', ['outcome']),
    }
    for (const outcome of SSO_DOMAIN_CHECK_RESULTS) m.domainChecks.inc({ outcome }, 0)
    for (const kind of SSO_PROVIDER_KINDS) for (const outcome of ['succeeded', ...SIGN_IN_ERRORS]) m.signIns.inc({ kind, outcome }, 0)
    for (const outcome of ISSUER_OUTCOMES) m.issuerRequests.inc({ outcome }, 0)
    byRegistry.set(registry, m)
  }
  return m
}
