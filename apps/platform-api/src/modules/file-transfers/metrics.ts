/**
 * Metrics of WEB-14's file transfers (never a file name, a path or a URL):
 * - `file_transfers_total{direction,outcome}`: transfers by how each step ended (`created`, `stored`, `claimed`,
 *   `cancelled`, `refused_<reason>`, `failed_<reason>`); OPS-04 alerts when failures pass 5 percent over 15 minutes;
 * - `file_transfer_bytes_total{direction}`: bytes that reached the workspace (uploads claimed) or storage (downloads);
 * - `file_transfer_phase_seconds{direction,phase}`: how long a phase took on the server (`create`, `content`,
 *   `claim`, `store`), and for an upload the time from create to claim (`total`).
 */
import type { Counter, Histogram, MetricsRegistry } from '../../observability/metrics.ts'

export interface TransferMetrics {
  transfers: Counter
  bytes: Counter
  phaseSeconds: Histogram
}

const PHASE_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 900, 1800] as const

const byRegistry = new WeakMap<MetricsRegistry, TransferMetrics>()

export function createTransferMetrics(registry: MetricsRegistry): TransferMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      transfers: registry.counter('file_transfers_total', 'File transfers between browsers and workspaces, by direction and how a step ended.', ['direction', 'outcome']),
      bytes: registry.counter('file_transfer_bytes_total', 'Bytes of file transfers that reached the workspace (uploads) or storage (downloads), by direction.', ['direction']),
      phaseSeconds: registry.histogram('file_transfer_phase_seconds', 'Duration of each server-side phase of a file transfer, by direction and phase.', ['direction', 'phase'], PHASE_BUCKETS),
    }
    byRegistry.set(registry, m)
  }
  return m
}
