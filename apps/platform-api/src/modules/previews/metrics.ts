/**
 * Metrics of the preview addresses (SHW-1), without a name, an organisation or a person:
 * - `platform_previews_requests_total{kind,result}`: what came to an address. kind: `http`, `socket`. result: `app` (the app answered) or why not
 *   (`PREVIEW_RESULTS`);
 * - `platform_previews_answer_seconds`: from the request to the app's first byte, workspace and all;
 * - `platform_previews_bytes_total{direction}`: bodies and messages, `up` to the app and `down` to the visitor;
 * - `platform_previews_open{kind}`: requests and WebSockets open now on this copy.
 */
import type { Counter, Gauge, Histogram, MetricsRegistry } from '../../observability/metrics.ts'

export const PREVIEW_RESULTS = ['app', 'signed_out', 'elsewhere', 'limit', 'asleep', 'no_listener', 'no_answer', 'busy', 'ended', 'own', 'cancelled', 'not_now'] as const
export type PreviewResult = (typeof PREVIEW_RESULTS)[number]
export type PreviewKind = 'http' | 'socket'

export interface PreviewMetrics {
  requests: Counter
  seconds: Histogram
  bytes: Counter
  open: Gauge
}

const byRegistry = new WeakMap<MetricsRegistry, PreviewMetrics>()

export function createPreviewMetrics(registry: MetricsRegistry): PreviewMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      requests: registry.counter('platform_previews_requests_total', 'Requests to preview addresses, by kind and result.', ['kind', 'result']),
      seconds: registry.histogram('platform_previews_answer_seconds', "Seconds until an app behind a preview address began to answer.", [], [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 120]),
      bytes: registry.counter('platform_previews_bytes_total', 'Bytes of bodies and messages through preview addresses, by direction.', ['direction']),
      open: registry.gauge('platform_previews_open', 'Requests and WebSockets of preview addresses open now.', ['kind']),
    }
    for (const kind of ['http', 'socket'] as const) {
      m.open.set(0, { kind })
      for (const result of ['app', 'no_answer', 'limit'] as const) m.requests.inc({ kind, result }, 0)
    }
    byRegistry.set(registry, m)
  }
  return m
}
