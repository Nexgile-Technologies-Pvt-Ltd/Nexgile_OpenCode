/**
 * Metrics of single sign-on (PLT-18; never a domain, a token or a person):
 * - `sso_domain_checks_total{outcome}`: DNS checks of verified domains, by Verify and the daily re-check, by what
 *   they found (`found`, `missing`, `unavailable`);
 * - `sso_sign_in_total{kind,outcome}`: sign-ins through an organisation's provider (`kind` `oidc` or `saml`), by
 *   `succeeded` or the sign-in error code of `/sign-in?error=`; an owner's test is not counted;
 * - `sso_issuer_requests_total{outcome}`: calls to organisation providers (discovery, token, keys, userinfo), by `ok`
 *   (an answer below 500), `http_error` (500 or more) or the reason the outbound rules refused or lost the call
 *   (`address_blocked`, `scheme`, `timeout`, `redirect`, `too_large`, …; outbound.ts);
 * - `sso_enforcement_refusals_total`: requests refused 403 `sso_required` because the organisation enforces its
 *   provider (M4);
 * - `sso_break_glass_total{via}`: owners who reached an organisation without its enforced provider, once per session
 *   (`session`), personal API token (`api_token`) or OAuth grant (`oauth`, HND-06) (M4).
 * Three are signals for OPS-04's alerts about one organisation, which a metric cannot name (no organisation label);
 * the organisation is in the log line each time:
 * - `sso_sign_in_failures_excess_total`: failed sign-ins through an organisation's provider beyond the 20th of that
 *   organisation within 10 minutes (log `sso_sign_in_failures_high`);
 * - `sso_break_glass_excess_total`: break-glass uses beyond the 3rd of one organisation within 24 hours (log
 *   `sso_break_glass_frequent`);
 * - `sso_certificates_expiring_total`: warnings of the daily check for a certificate of an active SAML provider within
 *   7 days of its `notAfter` (log `sso_certificate_expiring` with `days` 7).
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
  enforcementRefusals: Counter
  breakGlass: Counter
  signInFailuresExcess: Counter
  breakGlassExcess: Counter
  certificatesExpiring: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, SsoMetrics>()

export function createSsoMetrics(registry: MetricsRegistry): SsoMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      domainChecks: registry.counter('sso_domain_checks_total', 'DNS checks of verified domains (Verify and the daily re-check), by outcome.', ['outcome']),
      signIns: registry.counter('sso_sign_in_total', "Sign-ins through an organisation's identity provider, by protocol and outcome (succeeded or the sign-in error code).", ['kind', 'outcome']),
      issuerRequests: registry.counter('sso_issuer_requests_total', 'Calls to organisation identity providers, by outcome (ok, http_error or why the call was refused or lost).', ['outcome']),
      enforcementRefusals: registry.counter('sso_enforcement_refusals_total', "Requests refused with sso_required: the organisation enforces its identity provider and the session did not come from it.", []),
      breakGlass: registry.counter('sso_break_glass_total', "Owners who reached an organisation without its enforced identity provider, once per session, personal API token or OAuth grant, by how.", ['via']),
      signInFailuresExcess: registry.counter('sso_sign_in_failures_excess_total', "Failed sign-ins through an organisation's identity provider beyond the 20th of that organisation within 10 minutes.", []),
      breakGlassExcess: registry.counter('sso_break_glass_excess_total', 'Break-glass uses beyond the 3rd of one organisation within 24 hours (its provider is probably broken).', []),
      certificatesExpiring: registry.counter('sso_certificates_expiring_total', "Warnings of the daily check for a certificate of an active SAML provider within 7 days of its notAfter.", []),
    }
    for (const outcome of SSO_DOMAIN_CHECK_RESULTS) m.domainChecks.inc({ outcome }, 0)
    for (const kind of SSO_PROVIDER_KINDS) for (const outcome of ['succeeded', ...SIGN_IN_ERRORS]) m.signIns.inc({ kind, outcome }, 0)
    for (const outcome of ISSUER_OUTCOMES) m.issuerRequests.inc({ outcome }, 0)
    m.enforcementRefusals.inc({}, 0)
    for (const via of ['session', 'api_token', 'oauth']) m.breakGlass.inc({ via }, 0)
    m.signInFailuresExcess.inc({}, 0)
    m.breakGlassExcess.inc({}, 0)
    m.certificatesExpiring.inc({}, 0)
    byRegistry.set(registry, m)
  }
  return m
}
