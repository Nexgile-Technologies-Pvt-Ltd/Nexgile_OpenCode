/**
 * The database in platform-api (PLT-02): connecting, the startup checks, the `database` readiness check, the db
 * metrics and log events, and the audit hook that writes `audit_events`. The data layer itself is `@nexgile/db`.
 *
 * Log events: `db_slow_query` (a query over 500 ms, with its name only), `db_system` (debug, each `Db.system()`
 * call), `db_pool_timeout` and `db_statement_timeout` (answered 503 by the error handler in http/app.ts).
 * Metrics: `db_query_duration_seconds{name}`, `db_pool_in_use{pool}`, `db_pool_waiting{pool}`,
 * `db_system_access_total{task}`.
 */
import {
  assertAppRole,
  checkMigrations,
  createAuditWriter,
  createDb,
  DbUnavailableError,
  MIGRATIONS_DIR,
  type AuditActorType,
  type AuditWriter,
  type Db,
  type DbObserver,
} from '@nexgile/db'
import type { AuditEvent, AuditHook } from './audit.ts'
import { logAuditHook } from './audit.ts'
import type { PlatformConfig } from './config.ts'
import type { ReadinessRegistry } from './modules/health/readiness.ts'
import type { Logger } from './observability/logger.ts'
import type { Counter, Gauge, Histogram, MetricsRegistry } from './observability/metrics.ts'

/** A query slower than this is logged as `db_slow_query` (name only, never SQL text). */
export const SLOW_QUERY_MS = 500

/** Query duration buckets, 1 ms to 10 s. */
export const DB_DURATION_BUCKETS = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const

export interface DbMetrics {
  queryDuration: Histogram
  poolInUse: Gauge
  poolWaiting: Gauge
  systemAccess: Counter
}

export function createDbMetrics(registry: MetricsRegistry): DbMetrics {
  return {
    queryDuration: registry.histogram('db_query_duration_seconds', 'Time of a database query, by query name.', ['name'], DB_DURATION_BUCKETS),
    poolInUse: registry.gauge('db_pool_in_use', 'Database transactions running now, by pool (app or system).', ['pool']),
    poolWaiting: registry.gauge('db_pool_waiting', 'Transactions waiting for a free database connection, by pool.', ['pool']),
    systemAccess: registry.counter('db_system_access_total', 'Db.system() calls (cross-organisation access), by task.', ['task']),
  }
}

/** Connects the data layer's hooks to the metrics and the logger. */
export function createDbObserver(metrics: DbMetrics, logger: Logger): DbObserver {
  return {
    onQuery(name, durationMs, failed) {
      metrics.queryDuration.observe({ name }, durationMs / 1000)
      if (durationMs > SLOW_QUERY_MS) logger.warn('Slow database query', { event: 'db_slow_query', query: name, duration_ms: Math.round(durationMs), failed })
    },
    onSystemAccess(task) {
      metrics.systemAccess.inc({ task })
      logger.debug('db.system', { event: 'db_system', task })
    },
    onPool(pool, inUse, waiting) {
      metrics.poolInUse.set(inUse, { pool })
      metrics.poolWaiting.set(waiting, { pool })
    },
  }
}

/** Open the pools of `config.database`. Throws DbUnavailableError when PostgreSQL cannot be reached. */
export function connectDatabase(config: PlatformConfig, observer?: DbObserver): Promise<Db> {
  return createDb({
    url: config.database.url,
    systemUrl: config.database.systemUrl,
    env: config.env,
    poolMax: config.database.poolMax,
    statementTimeoutMs: config.database.statementTimeoutMs,
    acquireTimeoutMs: config.database.acquireTimeoutMs,
    observer,
  })
}

/**
 * The startup role check of staging and production: DATABASE_URL must connect as a role that row-level security
 * applies to. Throws `database role must not be a superuser, have BYPASSRLS or own tables (…)`. Exported so the
 * integration test calls it directly (the other production checks, such as TLS, would fail first otherwise).
 */
export function checkDatabaseRole(url: string): Promise<void> {
  return assertAppRole(url)
}

export class MigrationsMissingError extends Error {
  override readonly name = 'MigrationsMissingError'
  constructor(readonly pending: string[]) {
    super(`The database is missing ${pending.length} ${pending.length === 1 ? 'migration' : 'migrations'} of this release (${pending.join(', ')}): run bun run db:migrate`)
  }
}

/**
 * Refuse to serve when a migration of this release is not applied. A database migrated by a newer release (an
 * applied id this release does not know) is accepted: the previous release keeps running during a deploy and
 * after an image rollback. Returns the unknown ids for the startup log.
 */
export async function checkStartupMigrations(db: Db, dir = MIGRATIONS_DIR): Promise<{ unknown: number[] }> {
  const { pending, unknown } = await checkMigrations(db, dir)
  if (pending.length > 0) throw new MigrationsMissingError(pending)
  return { unknown }
}

/** GET /readyz `database`: `select 1` on the ping connection (the registry gives it 2 s). */
export function registerDatabaseReadiness(readiness: ReadinessRegistry, db: Db): void {
  readiness.register({ name: 'database', check: () => db.ping() })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The actor of an audit row: the principal kind and its id. */
export function auditActor(principal: AuditEvent['principal']): { actorType: AuditActorType; actorId: string | null; orgId: string | null } {
  const p = principal as { kind: string } & Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  switch (p.kind) {
    case 'operator':
      return { actorType: 'operator', actorId: str(p.name), orgId: null }
    case 'user':
      return { actorType: 'user', actorId: str(p.userId), orgId: null }
    case 'api_token':
      return { actorType: 'api_token', actorId: str(p.tokenId), orgId: str(p.orgId) }
    case 'runner':
      return { actorType: 'runner', actorId: str(p.runnerInstanceId), orgId: str(p.orgId) }
    default:
      return { actorType: 'anonymous', actorId: null, orgId: null }
  }
}

/**
 * The audit hook of PLT-02: each event goes to `audit_events` through the AuditWriter (and to the log, as PLT-01's
 * hook did). The organisation is the caller's (API token, runner) or the target's `org_id`; without either the row
 * is a platform row. PLT-10 replaces this with its AuditSink.
 */
export function dbAuditHook(writer: AuditWriter, logger: Logger): AuditHook {
  const log = logAuditHook(logger)
  return {
    async record(event) {
      await log.record(event)
      const actor = auditActor(event.principal)
      const targetOrg = event.target?.org_id && UUID.test(event.target.org_id) ? event.target.org_id : null
      const [targetType, targetId] = Object.entries(event.target ?? {}).find(([k]) => k !== 'org_id') ?? [targetOrg ? 'organization' : null, targetOrg]
      await writer.record({
        orgId: actor.orgId ?? targetOrg,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: event.action,
        targetType: targetType ? targetType.replace(/_id$/, '') : null,
        targetId: targetId ?? null,
        outcome: event.outcome,
        requestId: event.requestId,
        ip: event.clientIp,
        details: { route: event.routeId, status: event.status, ...(event.details ?? {}) },
      })
    },
  }
}

export function createDbAuditHook(db: Db, logger: Logger): AuditHook {
  return dbAuditHook(createAuditWriter(db), logger)
}

/** A Db that refuses everything (the default of createDeps when no database is given). */
export function notConnectedDb(): Db {
  const refuse = () => Promise.reject(new DbUnavailableError('connection', 'No database is connected'))
  return {
    withOrg: refuse,
    withUser: refuse,
    system: refuse,
    notify: refuse,
    listen: refuse,
    ping: refuse,
    close: async () => {},
  }
}
