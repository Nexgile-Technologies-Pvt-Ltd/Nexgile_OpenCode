/**
 * The answers that the tab's client could not read (`invalid_response`), and the requests that it could not send because the code for them did not
 * come, for whoever wants to know of them (`NewerApp.tsx`): both happen to a page that was opened before an update. And the readings that
 * nobody answered. It stands alone: `platform.ts` is loaded before the router and the pages, and must not ask for them.
 */
import { ROUTES_NOT_LOADED, type PlatformClient } from '@nexgile/platform-client'
import { codeOf, isBusyNow, isUnanswered, reasonOf, tookTooLong } from './errors'

let listener: (() => void) | null = null
let missed: ((isSlow: boolean) => void) | null = null

/** The app's host installs what hears of them; null when it goes. */
export function onUnreadAnswer(next: (() => void) | null): void {
  listener = next
}

/**
 * A reading of the page found no server, or one that was too slow or too busy for it (`isSlow`), and is over. A page that read for the first time says so. One that
 * reads again after somebody else's change stays as it is, so `specs/hooks/use-missed-reads.ts` listens here.
 */
export function onMissedReading(next: (isSlow: boolean) => void): () => void {
  missed = next
  return () => {
    if (missed === next) missed = null
  }
}

type Call = (...of: unknown[]) => Promise<unknown>

/** A client that notices the answers which its schemas do not hold, and the schemas that are not there any more. The error goes on to the page as it is. */
export function noticingClient(client: PlatformClient): PlatformClient {
  const call = client.call as unknown as Call
  const noticing: Call = async (...of) => {
    try {
      return await call(...of)
    } catch (error) {
      if (codeOf(error) === 'invalid_response' || reasonOf(error) === ROUTES_NOT_LOADED) listener?.()
      if (isUnanswered(error)) missed?.(false)
      else if (tookTooLong(error) || isBusyNow(error)) missed?.(true)
      throw error
    }
  }
  return { ...client, call: noticing as unknown as PlatformClient['call'] }
}
