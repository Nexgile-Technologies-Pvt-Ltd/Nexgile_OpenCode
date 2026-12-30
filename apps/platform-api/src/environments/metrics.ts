/**
 * The metrics of builds (MCH-3), without the organisation: `environment_builds_total{cause,result}` counts the builds that ended (`good`, `stopped`, or
 * the code of the failure), `environment_build_seconds` how long the good ones took from the start of their first machine.
 */
import type { Counter, Histogram, MetricsRegistry } from '../observability/metrics.ts'

export interface EnvironmentMetrics {
  builds: Counter
  seconds: Histogram
}

const BUCKETS = [30, 60, 120, 300, 600, 1_200, 1_800, 3_600, 7_200, 14_400] as const
const byRegistry = new WeakMap<MetricsRegistry, EnvironmentMetrics>()

export function createEnvironmentMetrics(registry: MetricsRegistry): EnvironmentMetrics {
  let metrics = byRegistry.get(registry)
  if (!metrics) {
    metrics = {
      builds: registry.counter('environment_builds_total', 'Builds of environments that ended, by what started them and their result (good, stopped, or why they failed).', ['cause', 'result']),
      seconds: registry.histogram('environment_build_seconds', 'Duration of the good builds of environments, from the start of their first machine to the kept copy of the disk.', [], BUCKETS),
    }
    byRegistry.set(registry, metrics)
  }
  return metrics
}
