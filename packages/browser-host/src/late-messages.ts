/**
 * Playwright runs its client and its server in one process and passes each message between them in a timer of its own.
 * A message about a page, a context or a handle that its client does not have (any more) throws there, where nobody can
 * catch it: "Cannot find parent object page@… to create handle@…". In a runner that is an uncaught exception, which ends
 * the process and with it every chat of the workspace, only because a browser was closed at an unlucky moment (#1654).
 *
 * Nothing waits for news about something that is gone, so such a message is dropped with a line in the log. When it is
 * the answer to a call, the call fails with the same words instead of waiting for ever.
 */
import type { BrowserHostLog } from './log'

/** What this file uses of Playwright's `Connection` (playwright-core's client). None of it is part of its public API. */
interface ClientConnection {
  dispatch(message: { id?: number }): void
  _callbacks?: Map<number, { reject(error: Error): void }>
}

const ABOUT_SOMETHING_GONE = /^(?:Cannot find (?:parent )?object |Unknown new child: |Object with guid \S+ was not bound)/

const patched = new WeakSet<ClientConnection>()

/** Playwright's connection behind one of its objects, or undefined when a newer version keeps it elsewhere. */
function connectionOf(playwrightObject: object): ClientConnection | undefined {
  const connection = (playwrightObject as { _connection?: Partial<ClientConnection> })._connection
  return typeof connection?.dispatch === 'function' ? (connection as ClientConnection) : undefined
}

/**
 * From now on a message about something that is gone ends nothing. `playwrightObject` is any object of the client, such
 * as `chromium`: all of them share one connection. Answers whether that connection was found.
 */
export function dropLateMessages(playwrightObject: object, log: BrowserHostLog): boolean {
  const connection = connectionOf(playwrightObject)
  if (!connection) return false
  if (patched.has(connection)) return true
  patched.add(connection)
  const dispatch = connection.dispatch
  connection.dispatch = function dispatchUnlessGone(message) {
    const call = message.id === undefined ? undefined : connection._callbacks?.get(message.id)
    try {
      dispatch.call(connection, message)
    } catch (error) {
      if (!(error instanceof Error) || !ABOUT_SOMETHING_GONE.test(error.message)) throw error
      log.warn(`[browser-host] a late message of the browser was dropped: ${error.message}`)
      call?.reject(error)
    }
  }
  return true
}
