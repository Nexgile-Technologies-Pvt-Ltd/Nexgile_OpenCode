/**
 * Metrics of single sign-on (PLT-18; never a domain, a token or a person):
 * - `sso_domain_checks_total{outcome}`: DNS checks of verified domains, by Verify and the daily re-check, by what
 *   they found (`found`, `missing`, `unavailable`), each exported at 0 from the start so `increase()` sees an
 *   instance's first.
 */
import { SSO_DOMAIN_CHECK_RESULTS } from '@nexgile/platform-client'
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'

export interface SsoMetrics {
  domainChecks: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, SsoMetrics>()

export function createSsoMetrics(registry: MetricsRegistry): SsoMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = { domainChecks: registry.counter('sso_domain_checks_total', 'DNS checks of verified domains (Verify and the daily re-check), by outcome.', ['outcome']) }
    for (const outcome of SSO_DOMAIN_CHECK_RESULTS) m.domainChecks.inc({ outcome }, 0)
    byRegistry.set(registry, m)
  }
  return m
}
