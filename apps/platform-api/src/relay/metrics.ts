/** SRC-10: what is counted of the relays. No label says whose one is, or what was asked for. */
import type { MetricsRegistry } from '../observability/metrics.ts'
import type { RelayDeps } from './service.ts'

type RelayMetrics = NonNullable<RelayDeps['metrics']>

const byRegistry = new WeakMap<MetricsRegistry, RelayMetrics>()

/** The metrics of a registry, made once for each (a metric name can be registered only once). */
export function createRelayMetrics(registry: MetricsRegistry): RelayMetrics {
  const made = byRegistry.get(registry)
  if (made) return made
  const orders = registry.counter('relay_orders_total', 'Orders for relays, by what was asked (list, read, readers; git, git_write, git_repositories; tracker, tracker_write) and what came of it (ok, or the code of the problem; SRC-10, RPO-9).', ['kind', 'result'])
  const refused = registry.counter('relay_requests_refused_total', 'Requests of relays that were refused, by reason (relay_unknown, signature_invalid, clock, replayed; SRC-10).', ['reason'])
  const waited = registry.histogram('relay_order_seconds', 'How long whoever asked waited for the answer of a relay (SRC-10).', ['kind'], [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120, 300])
  const metrics: RelayMetrics = {
    orders: (kind, result) => orders.inc({ kind, result }),
    refusedRequests: (reason) => refused.inc({ reason }),
    waitedSeconds: (kind, seconds) => waited.observe({ kind }, seconds),
  }
  byRegistry.set(registry, metrics)
  return metrics
}
