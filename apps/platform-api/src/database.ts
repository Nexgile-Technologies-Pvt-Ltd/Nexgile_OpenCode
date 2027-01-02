/**
 * The database in platform-api (PLT-02): connecting, the startup checks, the `database` readiness check, the db
 * metrics and log events. Audit rows go through PLT-10's `AuditSink` (src/audit/). The data layer itself is `@nexgile/db`.
 *
 * Log events: `db_slow_query` (a query over 500 ms, with its name only), `db_system` (debug, each `Db.system()`
 * call), `db_pool_timeout` and `db_statement_timeout` (answered 503 by the error handler in http/app.ts),
 * `db_pool_replaced` (the database was silent for longer than a statement may take, or takes no changes), `db_plans_anew` (a statement of
 * Specs took far too long with a kept plan, packages/db/src/kept-plans.ts) and `db_plan_anew` (one of them is much faster without it).
 * Metrics: `db_query_duration_seconds{name}`, `db_pool_in_use{pool}`, `db_pool_waiting{pool}`,
 * `db_system_access_total{task}`. OPS-04: the server's own numbers, sampled every 30 s (`startDbServerSampler`):
 * `db_server_connections`, `db_server_max_connections`, `db_server_database_size_bytes`,
 * `db_server_storage_limit_bytes`, `db_server_start_time_seconds`, `db_server_in_recovery`; a failed sample logs
 * `db_server_sample_failed`.
 */
import {
  assertAppRole,
  checkMigrations,
  createDb,
  DbUnavailableError,
  MIGRATIONS_DIR,
  readVectorSupport,
  vectorAdvice,
  type Db,
  type DbObserver,
} from '@nexgile/db'
import type { PlatformConfig } from './config.ts'
import type { Lifecycle } from './lifecycle.ts'
import type { ReadinessRegistry } from './modules/health/readiness.ts'
import type { Logger } from './observability/logger.ts'
import type { Counter, DbServerMetrics, Gauge, Histogram, MetricsRegistry } from './observability/metrics.ts'

/** A query slower than this is logged as `db_slow_query` (name only, never SQL text). */
export const SLOW_QUERY_MS = 500

/** Query duration buckets, 1 ms to 10 s. */
export const DB_DURATION_BUCKETS = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const

/**
 * The code names some 6,000 queries, and a histogram is 16 series: by name for each of them, one instance had close to
 * 100,000. A query gets a name of its own in the metric once it took this long, and the first ones only (when the
 * database is slow, every query is); until then it counts under `other`.
 */
export const NAMED_QUERY_MS = 100
export const NAMED_QUERIES = 300

export interface DbMetrics {
  queryDuration: Histogram
  poolInUse: Gauge
  poolWaiting: Gauge
  systemAccess: Counter
}

export function createDbMetrics(registry: MetricsRegistry): DbMetrics {
  return {
    queryDuration: registry.histogram('db_query_duration_seconds', 'Time of a database query, by query name (`other` until one of its runs took 100 ms).', ['name'], DB_DURATION_BUCKETS),
    poolInUse: registry.gauge('db_pool_in_use', 'Database transactions running now, by pool (app or system).', ['pool']),
    poolWaiting: registry.gauge('db_pool_waiting', 'Transactions waiting for a free database connection, by pool.', ['pool']),
    systemAccess: registry.counter('db_system_access_total', 'Db.system() calls (cross-organisation access), by task.', ['task']),
  }
}

/** OPS-04: how often each instance samples the database server (the alert rules take the largest instance's value). */
export const DB_SERVER_SAMPLE_MS = 30_000

/**
 * OPS-04: samples the database server's connections, size, start time and recovery state for the database alerts
 * (infra/observability/alerts/database.yaml), through `Db.system('db.server_stats')` so it never takes a request
 * connection. One sample at a time; a failed one keeps the last values (the readiness check reports the outage).
 */
export function startDbServerSampler(input: {
  db: Pick<Db, 'system'>
  metrics: DbServerMetrics
  storageLimitBytes: number | null
  lifecycle: Pick<Lifecycle, 'onShutdown'>
  logger: Logger
  intervalMs?: number
}): { sample(): Promise<void>; stop(): void } {
  input.metrics.storageLimit.set(input.storageLimitBytes ?? 0)
  let running: Promise<void> | null = null
  const sample = (): Promise<void> =>
    (running ??= (async () => {
      try {
        const [row] = await input.db.system(
          'db.server_stats',
          (tx) => tx.named('db.server_stats')<{ connections: number; max_connections: number; database_bytes: number; started_at: number; in_recovery: boolean }>`
            select (select count(*) from pg_stat_activity where backend_type = 'client backend')::int as connections,
              current_setting('max_connections')::int as max_connections,
              pg_database_size(current_database())::float8 as database_bytes,
              extract(epoch from pg_postmaster_start_time())::float8 as started_at,
              pg_is_in_recovery() as in_recovery`,
          { name: 'db.server_stats' },
        )
        if (!row) return
        input.metrics.connections.set(row.connections)
        input.metrics.maxConnections.set(row.max_connections)
        input.metrics.databaseSize.set(row.database_bytes)
        input.metrics.startTime.set(row.started_at)
        input.metrics.inRecovery.set(row.in_recovery ? 1 : 0)
      } catch (err) {
        input.logger.warn('The database server could not be sampled', { event: 'db_server_sample_failed', err })
      } finally {
        running = null
      }
    })())
  const timer = setInterval(() => void sample(), input.intervalMs ?? DB_SERVER_SAMPLE_MS)
  ;(timer as { unref?: () => void }).unref?.()
  void sample()
  const stop = () => clearInterval(timer)
  input.lifecycle.onShutdown('db_server sampler', async () => stop())
  return { sample, stop }
}

/** Connects the data layer's hooks to the metrics and the logger. */
export function createDbObserver(metrics: DbMetrics, logger: Logger): DbObserver {
  const named = new Set<string>()
  return {
    onQuery(name, durationMs, failed) {
      if (durationMs >= NAMED_QUERY_MS && named.size < NAMED_QUERIES) named.add(name)
      metrics.queryDuration.observe({ name: named.has(name) ? name : 'other' }, durationMs / 1000)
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
    onPoolReplaced(pool, why) {
      const what = why === 'silent' ? 'The database went silent on an open connection' : 'The database takes no changes, as the copy of another server does'
      logger.error(`${what}; the pool has new connections`, { event: 'db_pool_replaced', pool, why })
    },
    onPlansAnew(name, durationMs) {
      logger.warn('A statement took far too long with the plan that was kept for it; the statements of Specs are planned anew for a while', { event: 'db_plans_anew', query: name, duration_ms: Math.round(durationMs) })
    },
    onPlanAnew(name, keptMs, anewMs) {
      logger.info('A statement was late with the plan that was kept for it, and is planned for its values from here on', { event: 'db_plan_anew', query: name, kept_ms: Math.round(keptMs), anew_ms: Math.round(anewMs) })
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

const NAMED_MIGRATIONS = 10
export class MigrationsMissingError extends Error {
  override readonly name = 'MigrationsMissingError'
  constructor(readonly pending: string[]) {
    // a new database has none of them, and nobody reads a thousand names
    const named = pending.length > NAMED_MIGRATIONS ? `${pending.slice(0, 2).join(', ')} … ${pending.at(-1)}` : pending.join(', ')
    super(`The database is missing ${pending.length} ${pending.length === 1 ? 'migration' : 'migrations'} of this release (${named}): run bun run db:migrate`)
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

/**
 * LNG-1: whether the database can search by meaning, once at startup. Without pgvector the service runs as before and
 * this warning names the step to do (`vector_missing`); it never stops the start. Answers whether it can.
 */
export async function reportVectorSupport(db: Db, logger: Pick<Logger, 'info' | 'warn'>): Promise<boolean> {
  try {
    const support = await db.system('migrations', (tx) => readVectorSupport(tx.sql))
    const advice = vectorAdvice(support)
    if (advice) logger.warn(advice.charAt(0).toUpperCase() + advice.slice(1), { event: 'vector_missing', vector_state: support.state, vector_version: support.created ?? support.offered })
    else logger.info('The database has pgvector', { event: 'vector_ready', vector_version: support.created })
    return !advice
  } catch (err) {
    logger.warn('Whether the database has pgvector could not be read', { event: 'vector_unknown', err })
    return false
  }
}

/** GET /readyz `database`: `select 1` on the ping connection (the registry gives it 2 s). */
export function registerDatabaseReadiness(readiness: ReadinessRegistry, db: Db): void {
  readiness.register({ name: 'database', check: () => db.ping() })
}

/** A Db that refuses everything (the default of createDeps when no database is given). */
export function notConnectedDb(): Db {
  const refuse = () => Promise.reject(new DbUnavailableError('connection', 'No database is connected'))
  return {
    withOrg: refuse,
    withGuest: refuse,
    withUser: refuse,
    system: refuse,
    notify: refuse,
    listen: refuse,
    ping: refuse,
    close: async () => {},
  }
}
