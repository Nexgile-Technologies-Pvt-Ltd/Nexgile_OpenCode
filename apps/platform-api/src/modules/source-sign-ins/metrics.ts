/**
 * Metrics of WEB-16's hosted source sign-ins (never a code, a state, a slug or a person):
 * - `source_sign_ins_total{result}`: callbacks by the `/oauth/done` result they sent the person to (`ok`, `denied`,
 *   `error`, `expired`, `wrong_account`, `forbidden`, `signed_out`, `workspace_unavailable`), each exported at 0 from
 *   the start so `increase()` sees an instance's first; `SourceSignInMisuse` (infra/observability/alerts/sources.yaml)
 *   tickets when `wrong_account` with the runner's `state_mismatch` passes 10 an hour, a sign of someone handing out
 *   sign-in links;
 * - `source_sign_in_records_total{outcome}`: the runners' records (`recorded`, `refused_<reason>`).
 */
import { OAUTH_DONE_RESULTS } from '@nexgile/platform-client'
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'

export interface SourceSignInMetrics {
  callbacks: Counter
  records: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, SourceSignInMetrics>()

export function createSourceSignInMetrics(registry: MetricsRegistry): SourceSignInMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      callbacks: registry.counter('source_sign_ins_total', 'Hosted source sign-in callbacks, by the result the person was sent to.', ['result']),
      records: registry.counter('source_sign_in_records_total', 'Source sign-ins recorded by runners, by outcome.', ['outcome']),
    }
    for (const result of OAUTH_DONE_RESULTS) m.callbacks.inc({ result }, 0)
    byRegistry.set(registry, m)
  }
  return m
}
