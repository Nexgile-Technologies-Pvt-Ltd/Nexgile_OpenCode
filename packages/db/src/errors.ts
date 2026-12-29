/**
 * Errors the data layer turns PostgreSQL and pool failures into, so the service can answer them the same way
 * everywhere: a busy pool, a cancelled statement or a lost connection is 503 `unavailable`, never a 500.
 */

/** The database cannot serve this request now (pool exhausted, connection lost, statement timeout). */
export class DbUnavailableError extends Error {
  override readonly name: string = 'DbUnavailableError'
  constructor(
    /** `pool_timeout`, `statement_timeout` or `connection`. */
    readonly reason: 'pool_timeout' | 'statement_timeout' | 'connection',
    message: string,
    /** The query or transaction name (never SQL text). */
    readonly queryName?: string,
    options?: { cause?: unknown },
  ) {
    super(message, options)
  }
  /** This process closed its client: no later try can answer. */
  readonly closed: boolean = false
  /** COMMIT was sent and no answer came: the database may have stored the whole transaction, or nothing of it. */
  maybeDone = false
}

/** `Db.close()` was called. */
export class DbClosedError extends DbUnavailableError {
  override readonly closed = true
  constructor(queryName: string) {
    super('connection', 'The database client is closed', queryName)
  }
}

/** No free connection within DATABASE_ACQUIRE_TIMEOUT_MS. */
export class DbPoolTimeoutError extends DbUnavailableError {
  override readonly name = 'DbPoolTimeoutError'
  constructor(queryName: string, waitedMs: number) {
    super('pool_timeout', `No free database connection after ${waitedMs} ms`, queryName)
  }
}

/** PostgreSQL cancelled the statement at DATABASE_STATEMENT_TIMEOUT_MS (SQLSTATE 57014). */
export class DbStatementTimeoutError extends DbUnavailableError {
  override readonly name = 'DbStatementTimeoutError'
  constructor(queryName: string, cause?: unknown) {
    super('statement_timeout', 'The database statement took too long and was cancelled', queryName, { cause })
  }
}

const UNAVAILABLE_NAMES = new Set(['DbUnavailableError', 'DbPoolTimeoutError', 'DbStatementTimeoutError'])

/** True for the errors above (also when a second copy of this module created them). */
export function isDbUnavailable(err: unknown): err is DbUnavailableError {
  if (err instanceof DbUnavailableError) return true
  if (!(err instanceof Error) || !UNAVAILABLE_NAMES.has(err.name)) return false
  const reason = (err as { reason?: unknown }).reason
  return reason === 'pool_timeout' || reason === 'statement_timeout' || reason === 'connection'
}

/** The SQLSTATE of a PostgreSQL error from Bun's client (`errno`) or the `postgres` package (`code`). */
export function sqlState(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined
  const e = err as { errno?: unknown; code?: unknown }
  if (typeof e.errno === 'string' && /^[0-9A-Z]{5}$/.test(e.errno)) return e.errno
  if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)) return e.code
  return undefined
}

// Bun 1.4 adds ERR_POSTGRES_CONNECTION_REFUSED and ERR_POSTGRES_CONNECTION_FAILED for a connection that never opens
// (Bun 1.3.10 gave ECONNREFUSED or ERR_POSTGRES_CONNECTION_CLOSED)
const CONNECTION_CODES = new Set([
  'ERR_POSTGRES_CONNECTION_REFUSED',
  'ERR_POSTGRES_CONNECTION_FAILED',
  'ERR_POSTGRES_CONNECTION_CLOSED',
  'ERR_POSTGRES_CONNECTION_TIMEOUT',
  'ERR_POSTGRES_IDLE_TIMEOUT',
  'ERR_POSTGRES_LIFETIME_TIMEOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
])

/** True when the error means the connection to PostgreSQL is gone (not a problem with the query). */
export function isConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const code = (err as { code?: unknown }).code
  if (typeof code === 'string' && CONNECTION_CODES.has(code)) return true
  const state = sqlState(err)
  // 08xxx connection exceptions, 57P01-57P03 admin shutdown, crash shutdown, cannot connect now, 53300 too many clients, and
  // 25P03: this process stood still in a transaction until the server took its locks from it (let-go.ts)
  return !!state && (state.startsWith('08') || state === '57P01' || state === '57P02' || state === '57P03' || state === '53300' || state === '25P03')
}

/**
 * True when the server takes no changes (25006 read_only_sql_transaction): another one has taken its place and it is the copy now, or its
 * provider has stopped all changes because its disk is nearly full.
 */
export const takesNoChanges = (err: unknown): boolean => sqlState(err instanceof DbUnavailableError ? err.cause : err) === '25006'

/** Map a driver error to the typed errors above; other errors (constraint, RLS, syntax) pass through unchanged. */
export function mapDbError(err: unknown, queryName: string): unknown {
  if (err instanceof DbUnavailableError) return err
  if (sqlState(err) === '57014') return new DbStatementTimeoutError(queryName, err)
  if (isConnectionError(err)) return new DbUnavailableError('connection', 'The database connection failed', queryName, { cause: err })
  if (takesNoChanges(err)) return new DbUnavailableError('connection', 'The database takes no changes now', queryName, { cause: err })
  return err
}
