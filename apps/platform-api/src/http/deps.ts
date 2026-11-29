/**
 * Everything the HTTP layer depends on, passed in once so tests can swap any part (test/helpers/test-app.ts).
 */
import type { Db } from '@nexgile/db'
import type { PlatformConfig } from '../config.ts'
import { logAuditHook, type AuditHook } from '../audit.ts'
import { notConnectedDb } from '../database.ts'
import { Lifecycle } from '../lifecycle.ts'
import { ReadinessRegistry } from '../modules/health/readiness.ts'
import type { Logger } from '../observability/logger.ts'
import { createHttpMetrics, type HttpMetrics } from '../observability/metrics.ts'
import { createTracer, type Tracer } from '../observability/tracing.ts'
import { anonymousAuthenticator, type Authenticator } from './middleware/authenticate.ts'
import { refuseAllCsrfVerifier, type CsrfVerifier } from './middleware/csrf.ts'
import { MemoryIdempotencyStore, type IdempotencyStore } from './middleware/idempotency.ts'
import { MemoryRateLimitStore, type RateLimitStore } from './middleware/rate-limit.ts'

export interface AppDeps {
  config: PlatformConfig
  logger: Logger
  metrics: HttpMetrics
  tracer: Tracer
  rateLimitStore: RateLimitStore
  /** Stored answers of create requests sent with an Idempotency-Key (PLT-13); PostgreSQL in main.ts. */
  idempotency: IdempotencyStore
  authenticator: Authenticator
  csrfVerifier: CsrfVerifier
  audit: AuditHook
  readiness: ReadinessRegistry
  lifecycle: Lifecycle
  /** The database (PLT-02). Tests without PostgreSQL pass the fake of test/helpers/fake-db.ts. */
  db: Db
}

export function createDeps(config: PlatformConfig, logger: Logger, overrides: Partial<AppDeps> = {}): AppDeps {
  return {
    config,
    logger,
    metrics: overrides.metrics ?? createHttpMetrics(),
    tracer:
      overrides.tracer ??
      createTracer({
        serviceName: config.otelServiceName,
        version: config.version,
        env: config.env,
        onError: (message) => logger.warn('Trace export failed', { event: 'otlp_export_failed', reason: message }),
      }),
    rateLimitStore: overrides.rateLimitStore ?? new MemoryRateLimitStore(),
    idempotency: overrides.idempotency ?? new MemoryIdempotencyStore(),
    authenticator: overrides.authenticator ?? anonymousAuthenticator,
    csrfVerifier: overrides.csrfVerifier ?? refuseAllCsrfVerifier,
    audit: overrides.audit ?? logAuditHook(logger),
    readiness: overrides.readiness ?? new ReadinessRegistry(),
    lifecycle: overrides.lifecycle ?? new Lifecycle(),
    db: overrides.db ?? notConnectedDb(),
  }
}
