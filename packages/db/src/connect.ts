/**
 * createDb: three pools on Bun's `SQL`.
 *
 * - app (`DATABASE_URL`, role `nexgile_app`, no BYPASSRLS): `withOrg`, `withUser` and the package's own platform rows;
 * - system (`DATABASE_SYSTEM_URL`, role `nexgile_system`, every row through the `platform_roles` policy): `system(task)` only;
 * - ping (one connection on the app URL): the readiness check, so a busy pool does not fail readiness.
 *
 * Each transaction sets `statement_timeout` (DATABASE_STATEMENT_TIMEOUT_MS) and passes a gate that waits at most
 * DATABASE_ACQUIRE_TIMEOUT_MS for a free connection.
 *
 * Development and test: when `DATABASE_URL` connects as a superuser (the local container's user), the app pool
 * connects as `nexgile_app` instead (password `nexgile-dev`, set by `migrate.ts up`), because a superuser bypasses
 * even forced row-level security and isolation bugs would stay hidden; `DATABASE_SYSTEM_URL` may be left unset.
 */
import { SQL } from 'bun'
import { NOTIFY_CHANNEL, SYSTEM_TASKS, type Db, type DbObserver, type ListenOptions, type OrgTx, type SystemTask, type Tx, type TxOptions } from './db.ts'
import { DbUnavailableError, mapDbError } from './errors.ts'
import { INTERNAL, type DbWithInternals } from './internal.ts'
import { createListener } from './listen.ts'
import { PoolGate } from './pool-gate.ts'
import { createFragmentTag, createSqlTag, QUERY_NAME } from './sql-tag.ts'
import { withCredentials } from './url.ts'

export type DbEnv = 'development' | 'test' | 'staging' | 'production'

export interface CreateDbOptions {
  /** DATABASE_URL. */
  url: string
  /** DATABASE_SYSTEM_URL; required in staging and production, defaults to `url` in development and test. */
  systemUrl?: string | null
  env: DbEnv
  /** DATABASE_POOL_MAX (default 20), for the app pool and the system pool each. */
  poolMax?: number
  /** DATABASE_STATEMENT_TIMEOUT_MS (default 15000). */
  statementTimeoutMs?: number
  /** DATABASE_ACQUIRE_TIMEOUT_MS (default 5000). */
  acquireTimeoutMs?: number
  observer?: DbObserver
}

export const DEV_APP_ROLE = 'nexgile_app'
export const DEV_APP_PASSWORD = 'nexgile-dev'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function assertUuid(kind: string, value: string): void {
  if (typeof value !== 'string' || !UUID.test(value)) throw new TypeError(`db: ${kind} must be a UUID`)
}

/** True when the URL's user is a PostgreSQL superuser. Throws DbUnavailableError when the server cannot be reached. */
export async function isSuperuserUrl(url: string): Promise<boolean> {
  const probe = new SQL(url, { max: 1, connectionTimeout: 5, idleTimeout: 1 })
  try {
    const [row] = await probe`select rolsuper from pg_roles where rolname = current_user`
    return row?.rolsuper === true
  } catch (err) {
    throw mapDbError(err, 'connect')
  } finally {
    await probe.close().catch(() => {})
  }
}

export async function createDb(options: CreateDbOptions): Promise<Db> {
  const poolMax = options.poolMax ?? 20
  const statementTimeoutMs = options.statementTimeoutMs ?? 15_000
  const acquireTimeoutMs = options.acquireTimeoutMs ?? 5_000
  const relaxed = options.env === 'development' || options.env === 'test'
  if (!options.systemUrl && !relaxed) throw new Error('DATABASE_SYSTEM_URL is required in staging and production')
  const systemUrl = options.systemUrl || options.url

  let appUrl = options.url
  if (relaxed && (await isSuperuserUrl(options.url))) {
    appUrl = withCredentials(options.url, { user: DEV_APP_ROLE, password: DEV_APP_PASSWORD })
  }

  const poolOptions = { max: poolMax, idleTimeout: 30, connectionTimeout: 5, maxLifetime: 1800 }
  const appSql = new SQL(appUrl, poolOptions)
  const systemSql = new SQL(systemUrl, poolOptions)
  const pingSql = new SQL(appUrl, { max: 1, idleTimeout: 60, connectionTimeout: 2 })
  const listener = createListener(appUrl)
  const observer = options.observer
  const appGate = new PoolGate(poolMax, acquireTimeoutMs, (inUse, waiting) => observer?.onPool?.('app', inUse, waiting))
  const systemGate = new PoolGate(poolMax, acquireTimeoutMs, (inUse, waiting) => observer?.onPool?.('system', inUse, waiting))
  let closed = false

  const makeTx = (raw: SQL, name: string): Tx => ({
    sql: createSqlTag(raw, name, observer),
    named: (n: string) => createSqlTag(raw, n, observer),
    fragment: createFragmentTag(raw),
  })

  async function run<T>(pool: SQL, gate: PoolGate, name: string, orgId: string, userId: string, fn: (raw: SQL) => Promise<T>, as: { guest?: { orgId: string; userId: string }; isServiceToken?: boolean } = {}): Promise<T> {
    if (closed) throw new DbUnavailableError('connection', 'The database client is closed', name)
    if (!QUERY_NAME.test(name)) throw new TypeError(`db: transaction name must match ${QUERY_NAME}`)
    const release = await gate.acquire(name)
    try {
      // Boxed: Bun's begin() treats an array returned by the callback as queries to await and rebuilds it, which
      // would drop a result's `count`.
      const box = (await pool.begin(async (raw) => {
        await raw`select set_config('app.org_id', ${orgId}, true), set_config('app.user_id', ${userId}, true), set_config('statement_timeout', ${String(statementTimeoutMs)}, true)`
        if (as.guest) await raw`select set_config('app.guest_org_id', ${as.guest.orgId}, true), set_config('app.guest_user_id', ${as.guest.userId}, true)`
        if (as.isServiceToken) await raw`select set_config('app.service_token', 'on', true)`
        return { value: await fn(raw) }
      })) as { value: T }
      return box.value
    } catch (err) {
      throw mapDbError(err, name)
    } finally {
      release()
    }
  }

  const db: DbWithInternals = {
    withOrg(orgId, fn, opts = {}) {
      assertUuid('orgId', orgId)
      if (opts.userId !== undefined) assertUuid('userId', opts.userId)
      const name = opts.name ?? 'tx'
      return run(appSql, appGate, name, orgId, opts.userId ?? '', (raw) => fn({ ...makeTx(raw, name), orgId } satisfies OrgTx), { isServiceToken: opts.isServiceToken === true })
    },
    withGuest(orgId, userId, fn, opts: TxOptions = {}) {
      assertUuid('orgId', orgId)
      assertUuid('userId', userId)
      const name = opts.name ?? 'tx'
      return run(appSql, appGate, name, '', '', (raw) => fn({ ...makeTx(raw, name), orgId, guestUserId: userId } satisfies OrgTx), { guest: { orgId, userId } })
    },
    withUser(userId, fn, opts: TxOptions = {}) {
      assertUuid('userId', userId)
      const name = opts.name ?? 'tx'
      return run(appSql, appGate, name, '', userId, (raw) => fn(makeTx(raw, name)))
    },
    system(task: SystemTask, fn, opts: TxOptions = {}) {
      if (!(SYSTEM_TASKS as readonly string[]).includes(task)) throw new TypeError(`db: unknown system task ${JSON.stringify(task)}`)
      observer?.onSystemAccess?.(task)
      const name = opts.name ?? `system.${task}`
      return run(systemSql, systemGate, name, '', '', (raw) => fn(makeTx(raw, name)))
    },
    async notify(channel, payload) {
      if (!NOTIFY_CHANNEL.test(channel)) throw new TypeError(`db: notify channel must match ${NOTIFY_CHANNEL}`)
      await run(appSql, appGate, 'notify', '', '', (raw) => raw`select pg_notify(${channel}, ${payload})`)
    },
    async listen(channel, onPayload, opts: ListenOptions = {}) {
      if (!NOTIFY_CHANNEL.test(channel)) throw new TypeError(`db: listen channel must match ${NOTIFY_CHANNEL}`)
      try {
        return await listener.listen(channel, onPayload, opts.onListen)
      } catch (err) {
        throw mapDbError(err, 'listen')
      }
    },
    async ping() {
      try {
        await pingSql`select 1`
      } catch (err) {
        throw mapDbError(err, 'ping')
      }
    },
    async close() {
      if (closed) return
      closed = true
      await Promise.allSettled([listener.close(), appSql.close({ timeout: 2 }), systemSql.close({ timeout: 2 }), pingSql.close({ timeout: 1 })])
    },
    [INTERNAL]: {
      env: options.env,
      appTx: (name, fn) => run(appSql, appGate, name, '', '', (raw) => fn(makeTx(raw, name))),
    },
  }
  return db
}
