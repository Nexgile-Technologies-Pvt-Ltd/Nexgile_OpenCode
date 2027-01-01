/**
 * What can go wrong between the Runtime and its database, as one error with a code. The message says what to do and holds
 * no address, no password and no value of a row: PostgreSQL's own message can quote a row, so it is only the `cause`.
 */
import { DbUnavailableError, isConnectionError, lacksSharedMemory, sqlState, takesNoChanges } from '@nexgile/db/src/errors.ts'

export type StoreProblem =
  /** Every connection of the pool is in use, and none became free in time. Or the server has not enough memory, locks or connections now. */
  | 'busy'
  /** The database does not answer. */
  | 'unreachable'
  /** A statement ran longer than the limit and was canceled. */
  | 'too_slow'
  /** The disk of the database is full: nothing was written. */
  | 'full'
  /** The store was closed. */
  | 'closed'
  /** A newer version of the Runtime has changed this database. */
  | 'newer_database'
  /** This database lacks migrations of this version. */
  | 'older_database'
  /** A program that works is not let in any more: the password of its login was changed, or the login is gone. */
  | 'login_refused'
  /** A program that works does not trust the certificate that the server shows by now. */
  | 'certificate_refused'
  /** The login may do too much or too little, or a program that starts is not let in with it. */
  | 'wrong_login'
  /** The server shows a certificate that this program does not trust, or takes encrypted connections only. */
  | 'wrong_encryption'
  /** The address leads to a pooler that gives each transaction another connection. */
  | 'shared_connections'
  /** The database was made with a character set or a language that cannot hold the texts of the Runtime. */
  | 'wrong_letters'
  /** A rule of a table refused a row; `rule` names it. */
  | 'refused'
  /** Bytes in the object store are gone or are not the ones that were kept. */
  | 'value_lost'

export class StoreError extends Error {
  override readonly name = 'StoreError'
  constructor(
    readonly code: StoreProblem,
    message: string,
    options: { cause?: unknown; rule?: string; objectStore?: string } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.rule = options.rule
    this.objectStore = options.objectStore
  }
  /** The name of the constraint that refused a row. */
  readonly rule: string | undefined
  /**
   * Why the object store did not do it. Undefined: it was the database. It goes into the log, so it holds no address and no secret: a word of
   * the service or of the network, or which setting is wrong.
   */
  readonly objectStore: string | undefined
  /** The database answers, and refuses each change: another server has taken its place, or its provider keeps it so because the disk is nearly full. */
  get takesNoChanges(): boolean {
    return this.code === 'unreachable' && takesNoChanges(this.cause)
  }
}

const AWAY = new Set<StoreProblem>(['busy', 'unreachable', 'too_slow', 'full', 'login_refused', 'certificate_refused'])
/**
 * Whether the same question can have an answer in a moment: the database is away, has no room, or changes over to its other machine. Or an operator
 * has changed its password or its certificate, and gives this program the new one with the next start: no run may fail because of that.
 */
export const isAway = (err: unknown): err is StoreError => err instanceof StoreError && AWAY.has(err.code)

/**
 * It is away, and not only slow with this one question: that one can be too large for ever. Whoever has time waits until it is back, because
 * nobody has to change anything in the question.
 */
export const isDown = (err: unknown): err is StoreError => isAway(err) && err.code !== 'too_slow'

/** Its disk is full. Everything can be read, and nothing can be written until somebody makes room. */
export const isFull = (err: unknown): err is StoreError => err instanceof StoreError && err.code === 'full'

const CERTIFICATE_CODES = /^(?:CERT_[A-Z_]+|ERR_TLS_CERT_ALTNAME_INVALID|(?:DEPTH_ZERO_)?SELF_SIGNED_CERT(?:_IN_CHAIN)?|UNABLE_TO_(?:VERIFY|GET)_[A-Z_]+)$/
/** Whether this is the code of a certificate that is not trusted, as the clients of the store and of the engine give it. */
export const isCertificateCode = (code: unknown): boolean => typeof code === 'string' && CERTIFICATE_CODES.test(code)

/** `err` as a StoreError. Errors that are not the database's pass through unchanged. `work` names the transaction. */
export function storeError(err: unknown, work: string): unknown {
  if (err instanceof StoreError) return err
  // the store asks without helpers from now on (`open.ts`), so the same question has an answer the next time
  if (lacksSharedMemory(err)) return new StoreError('busy', `The database server has too little shared memory, /dev/shm, for the helpers of a question (${work}). Nothing was written.`, { cause: err })
  // another machine has taken its place, and this one takes no changes any more
  if (takesNoChanges(err)) return new StoreError('unreachable', `The database takes no changes now (${work}).`, { cause: err })
  if (err instanceof DbUnavailableError) {
    if (err.reason === 'pool_timeout') return new StoreError('busy', `Every connection to the database is in use (${work}). Raise the number of connections, or look for work that holds one too long.`, { cause: err })
    if (err.reason === 'disk_full') return new StoreError('full', `The disk of the database is full (${work}). Nothing was written.`, { cause: err })
    if (err.reason === 'statement_timeout') return new StoreError('too_slow', `The database took too long and the statement was canceled (${work}).`, { cause: err })
    if (err.reason === 'deadlock') return new StoreError('busy', `Other work in the database was in the way (${work}). Nothing was written.`, { cause: err })
    if (err.reason === 'new_shape') return new StoreError('busy', `A table of the database has just got another shape (${work}). Nothing was written.`, { cause: err })
    return new StoreError('unreachable', `The database does not answer (${work}).`, { cause: err })
  }
  const state = sqlState(err)
  // too_many_connections: it is there, and has no room for one more
  if (state === '53300') return new StoreError('busy', `The database server takes no more connections (${work}).`, { cause: err })
  if (isConnectionError(err)) return new StoreError('unreachable', `The database does not answer (${work}).`, { cause: err })
  if (isCertificateCode((err as { code?: unknown } | null)?.code)) return new StoreError('certificate_refused', `The certificate of the database is not one that this program trusts (${work}).`, { cause: err })
  if (!state) return err
  if (state === '57014') return new StoreError('too_slow', `The database took too long and the statement was canceled (${work}).`, { cause: err })
  // disk_full
  if (state === '53100') return new StoreError('full', `The disk of the database is full (${work}). Nothing was written.`, { cause: err })
  // 53200 out_of_memory, 53000 insufficient_resources, 53400 configuration_limit_exceeded
  if (state.startsWith('53')) return new StoreError('busy', `The database server has not enough memory or another resource (${work}). Nothing was written.`, { cause: err })
  // 40001 and 40P01: ended for another transaction, 55P03 lock_not_available: a server that lets nobody wait long for a lock
  if (state === '40001' || state === '40P01' || state === '55P03') return new StoreError('busy', `Other work in the database was in the way (${work}). Nothing was written.`, { cause: err })
  // 58000 system_error, 58030 io_error, 58P01 undefined_file: what is under the server
  if (state.startsWith('58')) return new StoreError('unreachable', `The disk or the system under the database gives errors (${work}).`, { cause: err })
  // 28000, 28P01: no such login or a wrong password; 3D000: no such database
  if (state.startsWith('28')) return new StoreError('login_refused', 'The database refuses the login: its name or its password is wrong, or it may not come from here.', { cause: err })
  if (state === '3D000') return new StoreError('login_refused', 'The server has no database of this name.', { cause: err })
  if (state === '42501') return new StoreError('refused', `The database refused ${work}: the program has no right to it.`, { cause: err })
  const rule = (err as { constraint?: unknown }).constraint
  if (state.startsWith('23')) return new StoreError('refused', `The database refused ${work}${typeof rule === 'string' && rule ? `: rule ${rule}` : ''}.`, { cause: err, rule: typeof rule === 'string' && rule ? rule : undefined })
  return new StoreError('refused', `The database refused ${work} (SQLSTATE ${state}).`, { cause: err })
}

/** What a driver or a server says when the encryption keeps a connection from beginning, and what to do about it. */
const ENCRYPTION: ReadonlyArray<readonly [RegExp, string]> = [
  [/altnames|does not match certificate/i, 'The certificate of the database is for a server with another name. Write the name that the certificate has into the address of the database.'],
  [/certificate.*expired/i, 'The certificate of the database is over. Renew it at its server.'],
  [/access caFile path/i, 'The file that sslrootcert names in the address of the database cannot be read. Give the PEM file of the authority that made the certificate of the database.'],
  [/channel binding required/i, 'The address of the database asks for channel_binding, which needs encryption. Write sslmode=verify-full beside it.'],
  [/certificate/i, 'The certificate of the database is not one that this program trusts. Name the PEM file of the authority that made it in the variable NODE_EXTRA_CA_CERTS, or with sslrootcert=/path in the address of the database.'],
  [/no encryption/i, 'The database lets nobody in from here without encryption. Add ?sslmode=verify-full to its address.'],
  [/not support SSL/i, 'The database cannot encrypt, and its address asks for it. Turn "ssl" on at its server. Only for a database on the same machine, take sslmode out of the address.'],
]

/** What stands behind the "?" of an address goes to the server as a setting of its own, and it refuses a name that it does not know and a value that it cannot use. */
function parameterProblem(err: Error): StoreError | null {
  const [, what, name] = /^(unrecognized configuration|invalid value for) parameter "([A-Za-z_][A-Za-z0-9_.]{0,60})"/.exec(err.message) ?? []
  if (!name) return null
  return new StoreError('wrong_login', `The address of the database has ${JSON.stringify(name)} behind its "?", ${what!.startsWith('invalid') ? 'with a value that the server cannot use' : 'and the server knows no setting of this name'}.`, { cause: err })
}

export function encryptionProblem(message: string): StoreError | null {
  const known = ENCRYPTION.find(([words]) => words.test(message))
  return known ? new StoreError('wrong_encryption', known[1]) : null
}

/** As `storeError`, for the first connection of a program: no row was read yet, so the message is one about the connection. */
export function openingError(err: unknown, work: string): unknown {
  if (err instanceof StoreError || !(err instanceof Error)) return err
  const problem = encryptionProblem(err.message) ?? parameterProblem(err) ?? storeError(err, work)
  // nobody was let in before, so it is the settings that are wrong, and waiting does not help
  return problem instanceof StoreError && problem.code === 'login_refused' ? new StoreError('wrong_login', problem.message, { cause: err }) : problem
}
