/** STU-12: what is counted of the connected Runtimes. No label says whose one is. */
import type { MetricsRegistry } from '../../observability/metrics.ts'
import type { StudioLinkDeps } from './link-service.ts'

type LinkMetrics = NonNullable<StudioLinkDeps['metrics']>

const byRegistry = new WeakMap<MetricsRegistry, LinkMetrics>()

/** The metrics of a registry, made once for each (a metric name can be registered only once). */
export function createStudioLinkMetrics(registry: MetricsRegistry): LinkMetrics {
  const made = byRegistry.get(registry)
  if (made) return made
  const asked = registry.counter('studio_link_questions_total', 'Questions of connected Runtimes, by whether they were answered with something new (news, nothing; STU-12).', ['result'])
  const refused = registry.counter('studio_link_requests_refused_total', 'Requests of Runtimes that were refused, by reason (runtime_unknown, signature_invalid, clock, replayed; STU-12).', ['reason'])
  const answered = registry.counter('studio_link_orders_total', 'Orders that a Runtime answered, by kind (try, tests) and by what came of them (done, or the word of the failure; STU-12).', ['kind', 'result'])
  const metrics: LinkMetrics = {
    asked: (result) => asked.inc({ result }),
    refused: (reason) => refused.inc({ reason }),
    answered: (kind, result) => answered.inc({ kind, result }),
  }
  byRegistry.set(registry, metrics)
  return metrics
}
