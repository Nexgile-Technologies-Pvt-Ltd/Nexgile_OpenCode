/** A database or an object store that is away is no failed step: the engine waits until it is back. */
import { isAway, isCertificateCode, StoreError, storeError } from '../store/index.ts'

/**
 * SQLSTATE classes and codes that say that the server cannot do it now: connections, no room, shutting down, a login that is being changed, a
 * server that became a read-only copy, a database that is being restored, errors of the disk under it, other work that was in the way. Not
 * 57014, which is a limit of time for one statement.
 */
const AWAY_STATES = /^(?:08...|53...|28...|57P..|58...|25006|3D000|40001|40P01|55P03)$/
const AWAY_ERRNOS = new Set(['ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'EMFILE', 'ENFILE'])
const AWAY_WORDS = /connection terminated|connection timeout|timeout exceeded when trying to connect|server closed the connection|encountered a connection error/i

/** What PostgreSQL says in English, for whoever has only the text of an error. */
const AWAY_TEXTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/shared memory segment/i, '53200'],
  [/No space left on device/i, '53100'],
  [/too many (?:clients|connections)|connection slots/i, '53300'],
  [/out of (?:shared )?memory/i, '53200'],
  [/Input\/output error/i, '58030'],
  [/deadlock detected/i, '40P01'],
  [/due to lock timeout/i, '55P03'],
  [/read-only transaction/i, '25006'],
  [/authentication failed|not permitted to log in/i, '28000'],
  [/the database system is |terminating connection|not currently accepting connections/i, '57P03'],
  [AWAY_WORDS, 'connection_lost'],
]
/** Where only the text of the error is there, and it is one that nobody here knows. */
export const NOT_KNOWN = 'not_known'

/** The code of a database that is away, from a line that quotes its error. Nothing else of the line goes on. */
export function awayCodeIn(line: string): string {
  const network = line.match(/\bE[A-Z_]{4,}\b/g)?.find((word) => AWAY_ERRNOS.has(word))
  return network ?? AWAY_TEXTS.find(([text]) => text.test(line))?.[1] ?? NOT_KNOWN
}

/** The code of an error that says that it is away now, or null for any other error. */
export function awayCode(err: unknown): string | null {
  if (err === null || typeof err !== 'object') return null
  if (err instanceof StoreError) return isAway(err) ? err.code : null
  const { code, severity, message, errors, cause } = err as { code?: unknown; severity?: unknown; message?: unknown; errors?: unknown; cause?: unknown }
  if (typeof code === 'string' && (AWAY_STATES.test(code) || AWAY_ERRNOS.has(code) || isCertificateCode(code))) return code
  // an administrator lets nobody into this database for a while. As the answer to a statement, 55000 means something else
  if (code === '55000' && severity === 'FATAL') return code
  if (typeof message === 'string' && AWAY_WORDS.test(message)) return 'connection_lost'
  if (Array.isArray(errors)) for (const one of errors) {
    const found = awayCode(one)
    if (found) return found
  }
  return cause === undefined || cause === err ? null : awayCode(cause)
}

/**
 * The SQLSTATE of an error of PostgreSQL that the engine's driver gave, whatever it says, or null. The statements of the engine and of its library
 * are always the same, so it says something about the database and nothing about the run.
 */
export function refusedCode(err: unknown): string | null {
  if (err === null || typeof err !== 'object') return null
  const { code, severity, cause } = err as { code?: unknown; severity?: unknown; cause?: unknown }
  if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) && severity !== undefined) return code
  return cause === undefined || cause === err ? null : refusedCode(cause)
}

/** Errors of the engine's own connections. The same code of the network can also come from a system that somebody else has asked. */
const ofOwnLine = new WeakSet<object>()
export function fromOwnLine(err: unknown): void {
  if (err !== null && typeof err === 'object') ofOwnLine.add(err)
}

/**
 * An error of the engine's driver as the store says it, for whoever has asked the engine for something: the disk of the database is full, or it is
 * away. Without that it looks like a mistake in the Runtime. Others pass through unchanged.
 */
export function asStoreError(err: unknown): unknown {
  if (refusedCode(err) !== null) return storeError(err, 'the engine')
  const isLost = awayCode(err) === 'connection_lost' || (typeof err === 'object' && err !== null && ofOwnLine.has(err))
  return isLost ? new StoreError('unreachable', 'The database does not answer (the engine).', { cause: err }) : err
}

/**
 * For what follows something that is written down already, and that a round does later too. The database or the object store may be away for it now:
 * whoever has asked must not hear that nothing was done. True: it was done now.
 */
export async function orLater(work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work()
    return true
  } catch (err) {
    if (awayCode(err) === null) throw err
    return false
  }
}

/**
 * Runs `work` until what it needs is there. Only for work that may run twice: the answer to a commit can be lost.
 * Ends with the error once the engine closes.
 */
export type Patiently = <T>(work: () => Promise<T>) => Promise<T>

export function patience(onAway: (err: unknown, code: string) => void, closed: AbortSignal): Patiently {
  return async (work) => {
    for (let pause = 100; ; pause = Math.min(pause * 2, 2000)) {
      try {
        return await work()
      } catch (err) {
        const code = awayCode(err)
        if (code === null || closed.aborted) throw err
        onAway(err, code)
        await Bun.sleep(pause * (0.5 + Math.random()))
      }
    }
  }
}
