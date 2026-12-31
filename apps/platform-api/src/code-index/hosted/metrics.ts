/**
 * The metrics of the code index on the platform (WIS-1), without the organisation: `hosted_code_builds_total{kind,result}` (`ok` or the code of the failure),
 * `hosted_code_build_seconds{kind}` from the first question to the machine to the stored file, `hosted_code_age_seconds` how old the push was when its index was
 * there, `hosted_code_searches_total{of,result}`, `hosted_code_search_seconds{of}`, `hosted_code_loads_total{from}` (`storage`, `disk`, `memory`).
 */
import type { Counter, Histogram, MetricsRegistry } from '../../observability/metrics.ts'

export interface HostedCodeMetrics {
  builds: Counter
  buildSeconds: Histogram
  ageSeconds: Histogram
  searches: Counter
  searchSeconds: Histogram
  loads: Counter
}

const LONG = [5, 15, 30, 60, 120, 180, 300, 600, 1_200, 3_600] as const
const SHORT = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 1.5, 3, 5, 10, 30] as const
const byRegistry = new WeakMap<MetricsRegistry, HostedCodeMetrics>()

export function createHostedCodeMetrics(registry: MetricsRegistry): HostedCodeMetrics {
  let metrics = byRegistry.get(registry)
  if (!metrics) {
    metrics = {
      builds: registry.counter('hosted_code_builds_total', 'Files of the code index on the platform that were made, by kind and result (ok, or why it failed).', ['kind', 'result']),
      buildSeconds: registry.histogram('hosted_code_build_seconds', 'Duration of making a file of the code index on the platform, from the first question to the machine to the stored file.', ['kind'], LONG),
      ageSeconds: registry.histogram('hosted_code_age_seconds', 'Time from a push to the stored index that holds it.', [], LONG),
      searches: registry.counter('hosted_code_searches_total', 'Questions to the code index on the platform, by what was asked for and the result.', ['of', 'result']),
      searchSeconds: registry.histogram('hosted_code_search_seconds', 'Duration of a question to the code index on the platform.', ['of'], SHORT),
      loads: registry.counter('hosted_code_loads_total', 'Files of the code index that a question needed, by where they were (memory, disk, storage).', ['from']),
    }
    byRegistry.set(registry, metrics)
  }
  return metrics
}
