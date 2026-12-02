/**
 * Metrics of WEB-17's organisation AI settings (never a key, a slug or a person):
 * - `org_ai_settings_deliveries_total{result}`: runners' `GET /internal/v1/runner/ai-settings` answers, `ok` or
 *   `error` (a key that could not be decrypted, the workspace gone), both exported at 0 from the start.
 */
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'

export const DELIVERY_RESULTS = ['ok', 'error'] as const

export interface AiSettingsMetrics {
  deliveries: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, AiSettingsMetrics>()

export function createAiSettingsMetrics(registry: MetricsRegistry): AiSettingsMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = { deliveries: registry.counter('org_ai_settings_deliveries_total', "The organisation AI settings answered to runners, by result.", ['result']) }
    for (const result of DELIVERY_RESULTS) m.deliveries.inc({ result }, 0)
    byRegistry.set(registry, m)
  }
  return m
}
