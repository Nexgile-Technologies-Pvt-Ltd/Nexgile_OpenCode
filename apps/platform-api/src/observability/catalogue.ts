/**
 * Every metric platform-api registers, described (OPS-04's catalogue): the HTTP layer and the modules' metrics
 * (observability/metrics.ts), the gateway (PLT-08), the job worker (PLT-02), the database pool (PLT-02), the audit
 * sink (PLT-10), the backups (OPS-06), object storage (PLT-17), the abuse detector (OPS-13), notifications and
 * email (PLT-12), and the questions to databases and to the company map (PRV-4). A module that registers metrics of its own adds its constructor here, so the conventions tests
 * (`__tests__/metrics.test.ts`, `scripts/__tests__/metric-catalogue.test.ts`) see them.
 */
import { auditMetricsFor } from '../audit/sink.ts'
import { createAbuseMetrics } from '../modules/abuse/metrics.ts'
import { createBackupMetrics } from '../backups/volume-snapshots.ts'
import { createDbMetrics } from '../database.ts'
import { createDataMetrics } from '../data-connections/metrics.ts'
import { createJobMetrics } from '../jobs/worker.ts'
import { createGatewayMetrics } from '../modules/gateway/metrics.ts'
import { createNotificationMetrics } from '../notifications/metrics.ts'
import { createStorageMetrics } from '../modules/storage/metrics.ts'
import { createHttpMetrics, MetricsRegistry, type MetricDescription } from './metrics.ts'

export function platformMetricCatalogue(): MetricDescription[] {
  const registry = new MetricsRegistry()
  createHttpMetrics(registry)
  createGatewayMetrics(registry)
  createJobMetrics(registry)
  createDbMetrics(registry)
  auditMetricsFor(registry)
  createBackupMetrics(registry)
  createStorageMetrics(registry)
  createAbuseMetrics(registry)
  createNotificationMetrics(registry)
  createDataMetrics(registry)
  return registry.describe()
}
