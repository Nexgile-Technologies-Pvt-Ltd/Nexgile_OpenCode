/**
 * Errors the data layer turns PostgreSQL and pool failures into, so the service can answer them the same way
 * everywhere: a busy pool, a cancelled statement, a lost connection, a full disk, a deadlock or a table that has just got another shape is 503
 * `unavailable`, never a 500.
 */

/** `disk_full`: it reads, and writes again when somebody has made room. `deadlock`, `new_shape`: nothing was written, and the next try goes through. */
export type DbUnavailableReason = 'pool_timeout' | 'statement_timeout' | 'connection' | 'disk_full' | 'deadlock' | 'new_shape'

/** The database cannot serve this request now (pool exhausted, connection lost, statement timeout, no room on its disk). */
export class DbUnavailableError extends Error {
  override readonly name: string = 'DbUnavailableError'
  constructor(
    readonly reason: DbUnavailableReason,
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
  /** When whoever asked should come again. */
  againMs = 1_000
}

/** `Db.close()` was called. */
export class DbClosedError extends DbUnavailableError {
  override readonly closed = true
  constructor(queryName: string) {
    super('connection', 'The database client is closed', queryName)
  }
}

/** No free connection within DATABASE_ACQUIRE_TIMEOUT_MS. `ahead`: it was told so at once, because so many wait already that its turn would come later than that. */
export class DbPoolTimeoutError extends DbUnavailableError {
  override readonly name = 'DbPoolTimeoutError'
  constructor(
    queryName: string,
    waitedMs: number,
    againMs = 1_000,
    ahead?: number,
  ) {
    super('pool_timeout', ahead === undefined ? `No free database connection after ${waitedMs} ms` : `No database connection will be free in time: ${ahead} wait already`, queryName)
    this.againMs = againMs
  }
}

/** PostgreSQL cancelled the statement at DATABASE_STATEMENT_TIMEOUT_MS (SQLSTATE 57014). */
export class DbStatementTimeoutError extends DbUnavailableError {
  override readonly name = 'DbStatementTimeoutError'
  constructor(queryName: string, cause?: unknown) {
    super('statement_timeout', 'The database statement took too long and was cancelled', queryName, { cause })
  }
}

/**
 * Two transactions each waited for what the other held, and PostgreSQL ended this one (SQLSTATE 40P01). It wrote nothing, and the other one went
 * on: asked again, it goes through. Its statements should take rows in the order of the others, so each of them is worth a look.
 */
export class DbDeadlockError extends DbUnavailableError {
  override readonly name = 'DbDeadlockError'
  /** As PostgreSQL's own error, for who looks at the SQLSTATE. */
  readonly code = '40P01'
  constructor(queryName: string, cause?: unknown) {
    super('deadlock', 'The database ended this because it and another change waited for each other', queryName, { cause })
  }
  /** Where it waited, such as `while locking tuple (0,3) in relation "work_items"`: names of tables, and nothing that anybody wrote. */
  get waitedAt(): string | undefined {
    const where = (this.cause as { where?: unknown } | undefined)?.where
    return typeof where === 'string' ? where.split('\n', 1)[0] : undefined
  }
}

/**
 * A migration gave a table another column while this process ran, as in every update that goes on while people work. A statement that reads all columns (`select *`,
 * `returning *`) and was prepared on this connection before fits no more, and PostgreSQL ends its transaction (SQLSTATE 0A000). Nothing was written, and the
 * statement is prepared anew: asked again, it goes through.
 */
export class DbNewShapeError extends DbUnavailableError {
  override readonly name = 'DbNewShapeError'
  /** As PostgreSQL's own error, for who looks at the SQLSTATE. */
  readonly code = '0A000'
  constructor(queryName: string, cause?: unknown) {
    super('new_shape', 'A table of the database has just got another shape', queryName, { cause })
  }
}
/** PostgreSQL has the same code for everything that it cannot do. Its words are in the language of the server, the name of its function is not. */
const isNewShape = (err: unknown): boolean => {
  const { routine, message } = err as { routine?: unknown; message?: unknown }
  return sqlState(err) === '0A000' && (routine === 'RevalidateCachedQuery' || message === 'cached plan must not change result type')
}

const UNAVAILABLE_NAMES = new Set(['DbUnavailableError', 'DbPoolTimeoutError', 'DbStatementTimeoutError', 'DbDeadlockError', 'DbNewShapeError'])
const REASONS: ReadonlySet<unknown> = new Set<DbUnavailableReason>(['pool_timeout', 'statement_timeout', 'connection', 'disk_full', 'deadlock', 'new_shape'])

/** True for the errors above (also when a second copy of this module created them). */
export function isDbUnavailable(err: unknown): err is DbUnavailableError {
  if (err instanceof DbUnavailableError) return true
  if (!(err instanceof Error) || !UNAVAILABLE_NAMES.has(err.name)) return false
  return REASONS.has((err as { reason?: unknown }).reason)
}

/** PgBouncer gives everything that it says itself one code, 08P01, also a wrong password. Its words, and the code that PostgreSQL has for the same. */
const POOLER_WORDS: Array<[RegExp, string]> = [
  [/^(?:SASL authentication failed|password authentication failed|no such user|auth failed)/, '28P01'],
  [/^no such database/, '3D000'],
  // no room for one more client, or no connection to the server became free in time
  [/^(?:no more connections allowed|query_wait_timeout)/, '53300'],
]

/** The SQLSTATE of a PostgreSQL error from Bun's client (`errno`) or the `postgres` and `pg` packages (`code`). */
export function sqlState(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined
  const e = err as { errno?: unknown; code?: unknown; message?: unknown }
  const state = [e.errno, e.code].find((one): one is string => typeof one === 'string' && /^[0-9A-Z]{5}$/.test(one))
  return (state === '08P01' && POOLER_WORDS.find(([words]) => words.test(String(e.message)))?.[1]) || state
}

/** A name as PostgreSQL's words have it, in the quotation marks of the server's language. */
const QUOTED = /["«»„“”「][\s]*[^\s"«»„“”「」]+[\s]*["«»“”」]/g

/**
 * True when a change names a row that is not there: somebody deleted it between the look at it and this statement. PostgreSQL has the same code for the other side,
 * a row that cannot go because others still name it, and tells them apart only in words, which are in the language of the server: there the table and the
 * constraint are named, here the table of the others as well.
 */
export const isRowGone = (err: unknown): boolean => sqlState(err) === '23503' && String((err as { message?: unknown }).message).match(QUOTED)?.length === 2

/**
 * True when not the disk of the server is full but its shared memory (`/dev/shm`), for which PostgreSQL has the same code. A container of Docker
 * has 64 MB there, and the helpers of one large question can need more. The name of the piece of memory is the same in every language.
 */
export function lacksSharedMemory(err: unknown): boolean {
  if (err instanceof DbUnavailableError) return lacksSharedMemory(err.cause)
  return sqlState(err) === '53100' && /\/PostgreSQL\.\d+|pg_dynshmem/.test(String((err as { message?: unknown }).message))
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
  // 08xxx connection exceptions, 57P01-57P03 admin shutdown, crash shutdown, cannot connect now, 57P05 idle for too long, 53300 too many clients, and
  // 25P03: this process stood still in a transaction until the server took its locks from it (let-go.ts)
  if (state && (state.startsWith('08') || state === '57P01' || state === '57P02' || state === '57P03' || state === '57P05' || state === '53300' || state === '25P03')) return true
  // An administrator lets nobody into this database for a while (`allow_connections false`). As the answer to a question, 55000 means something else
  return state === '55000' && (err as { severity?: unknown }).severity === 'FATAL'
}

/**
 * True when not the server has answered but a pooler in front of it, such as PgBouncer, which takes none of the settings with which a connection
 * begins. The service needs connections of its own, to hear from other instances for example, and has a pool itself.
 */
export function isBehindPooler(err: unknown): boolean {
  if (err instanceof DbUnavailableError) return isBehindPooler(err.cause)
  return sqlState(err) === '08P01' && /^unsupported startup parameter/.test(String((err as { message?: unknown }).message))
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
  if (sqlState(err) === '40P01') return new DbDeadlockError(queryName, err)
  if (isNewShape(err)) return new DbNewShapeError(queryName, err)
  if (lacksSharedMemory(err)) return new DbUnavailableError('connection', 'The database server has too little shared memory (/dev/shm) for this', queryName, { cause: err })
  if (sqlState(err) === '53100') return new DbUnavailableError('disk_full', 'The disk of the database is full', queryName, { cause: err })
  if (isBehindPooler(err)) return new DbUnavailableError('connection', 'The address of the database leads to a pooler, such as PgBouncer, and not to the server itself', queryName, { cause: err })
  if (isConnectionError(err)) return new DbUnavailableError('connection', 'The database connection failed', queryName, { cause: err })
  if (takesNoChanges(err)) return new DbUnavailableError('connection', 'The database takes no changes now', queryName, { cause: err })
  return err
}
