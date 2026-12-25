/** A database or an object store that is away is no failed step: the engine waits until it is back. */
import { StoreError, type StoreProblem } from '../store/index.ts'

/**
 * SQLSTATE classes and codes that say that the server cannot do it now: connections, no room, shutting down, a login that is being changed, a
 * server that became a read-only copy, a database that is being restored. Not 57014, which is a limit of time for one statement.
 */
const AWAY_STATES = /^(?:08...|53...|28...|57P..|25006|3D000)$/
const AWAY_ERRNOS = new Set(['ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN'])
const AWAY_WORDS = /connection terminated|connection timeout|timeout exceeded when trying to connect|server closed the connection|encountered a connection error/i
const AWAY_STORE = new Set<StoreProblem>(['busy', 'unreachable', 'too_slow', 'full'])

/** The code of an error that says that it is away now, or null for any other error. */
export function awayCode(err: unknown): string | null {
  if (err === null || typeof err !== 'object') return null
  if (err instanceof StoreError) return AWAY_STORE.has(err.code) ? err.code : null
  const { code, message, errors, cause } = err as { code?: unknown; message?: unknown; errors?: unknown; cause?: unknown }
  if (typeof code === 'string' && (AWAY_STATES.test(code) || AWAY_ERRNOS.has(code))) return code
  if (typeof message === 'string' && AWAY_WORDS.test(message)) return 'connection_lost'
  if (Array.isArray(errors)) for (const one of errors) {
    const found = awayCode(one)
    if (found) return found
  }
  return cause === undefined || cause === err ? null : awayCode(cause)
}

/**
 * Runs `work` until what it needs is there. Only for work that may run twice: the answer to a commit can be lost.
 * Ends with the error once the engine closes.
 */
export type Patiently = <T>(work: () => Promise<T>) => Promise<T>

export function patience(onAway: (code: string) => void, closed: AbortSignal): Patiently {
  return async (work) => {
    for (let pause = 100; ; pause = Math.min(pause * 2, 2000)) {
      try {
        return await work()
      } catch (err) {
        const code = awayCode(err)
        if (code === null || closed.aborted) throw err
        onAway(code)
        await Bun.sleep(pause * (0.5 + Math.random()))
      }
    }
  }
}
