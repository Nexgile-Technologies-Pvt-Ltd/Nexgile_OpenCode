/** The questions of a draft and of the checks of the map, over connections that are used again: only the catalogue's reader and the checks write them. */
import { ConnectionLost, SqlFailed, type SqlConnection } from '@nexgile/agent-ontology/from-sql'
import { withoutSecrets } from '../../secrets/without.ts'
import { GoneBefore, SqlFailure } from './failure.ts'
import type { Session } from './driver.ts'
import type { SessionPool } from './pool.ts'

export interface AskingOptions {
  /** So many of them can be there: each that is gone is thrown away, so the last try is with a new one. */
  connections: number
  /** The longest time of one question, in the database itself. */
  timeoutMs: number
  /** For the way there and back. */
  waitMs: number
  /** Ends all questions. */
  signal?: AbortSignal
  /** Of the system, for a message. */
  title: string
  secrets?: readonly string[]
}

/** Another try gives the same answer until somebody changes the account. */
const NOT_LET_IN = new Set(['no_login', 'too_many_rights'])

const AGAIN_MS = 500

/** Each question has a connection of its own from its begin to its end. It throws what a reader of the catalogue throws: `SqlFailed` and `ConnectionLost`. */
export function askOver(pool: Pick<SessionPool, 'use'>, { connections, timeoutMs, waitMs, signal: outer, title, secrets = [] }: AskingOptions): SqlConnection {
  const over = async <T>(work: (session: Session, signal: AbortSignal) => Promise<T>): Promise<T> => {
    const time = AbortSignal.timeout(waitMs + timeoutMs)
    const signal = outer ? AbortSignal.any([outer, time]) : time
    for (let left = connections; ; left--) {
      try {
        return await pool.use(signal, (session) => work(session, signal))
      } catch (error) {
        if (error instanceof GoneBefore && left > 0) continue
        // something else needed what it read: a copy of a database ends a question that is in the way of a change, and one to a large catalogue takes a while
        if (error instanceof SqlFailure && error.code === 'conflict' && left > 0) {
          await Bun.sleep(AGAIN_MS)
          continue
        }
        if (error instanceof SqlFailed || error instanceof ConnectionLost) throw error
        // nothing was asked yet: it says why nobody could sign in, and no value
        if (error instanceof SqlFailure) {
          const message = withoutSecrets(error.message, secrets)
          throw NOT_LET_IN.has(error.code) ? new SqlFailed(error.code, message) : new ConnectionLost(message, { cause: error })
        }
        outer?.throwIfAborted()
        if (time.aborted) throw new ConnectionLost(`${title} does not answer any more.`, { cause: error })
        throw error
      }
    }
  }
  return {
    query: (text, values) => over((session, signal) => session.catalog(text, values, signal, timeoutMs)),
    service: { place: () => over((session) => Promise.resolve(serviceOf(session, title).place())), ask: (asked) => over((session, signal) => serviceOf(session, title).ask(asked, signal)) },
  }
}

/** For the readers of the catalogue, over one session. */
export const askingWith = (session: Session, title: string, signal: AbortSignal): SqlConnection => ({
  query: (text, values) => session.catalog(text, values, signal),
  service: { place: () => Promise.resolve(serviceOf(session, title).place()), ask: (asked) => serviceOf(session, title).ask(asked, signal) },
})

function serviceOf({ service }: Session, title: string): NonNullable<Session['service']> {
  if (!service) throw new Error(`${title} says in its tables what is in it, and at no address.`)
  return service
}
