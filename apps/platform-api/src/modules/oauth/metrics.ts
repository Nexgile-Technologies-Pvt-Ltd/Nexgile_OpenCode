/**
 * Metrics of the OAuth authorization server (HND-06 step 12; never a person, client, grant or token as a label):
 * - `oauth_registrations_total{result}`: dynamic registrations, by `created`, `refused` (invalid metadata or redirect
 *   URI), `rate_limited` (the 10 per hour of one address, or the 1,000 per day of everyone) and `disabled` (OPS-16's
 *   `specs.oauth_registration` is off). OPS-04's ticket fires above 1,000 created in a day.
 * - `oauth_resource_defaulted_total`: authorization requests without `resource`, given `/mcp`.
 * Each is exported at 0 from the start for its known results, so `increase()` sees an instance's first.
 */
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'

export const REGISTRATION_RESULTS = ['created', 'refused', 'rate_limited', 'disabled'] as const
export type RegistrationResult = (typeof REGISTRATION_RESULTS)[number]

export interface OAuthMetrics {
  registrations: Counter
  resourceDefaulted: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, OAuthMetrics>()

export function createOAuthMetrics(registry: MetricsRegistry): OAuthMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      registrations: registry.counter('oauth_registrations_total', 'OAuth dynamic client registrations, by result (created, refused, rate_limited, disabled).', ['result']),
      resourceDefaulted: registry.counter('oauth_resource_defaulted_total', 'OAuth authorization requests without a resource parameter, given the MCP endpoint.', []),
    }
    for (const result of REGISTRATION_RESULTS) m.registrations.inc({ result }, 0)
    m.resourceDefaulted.inc({}, 0)
    byRegistry.set(registry, m)
  }
  return m
}
