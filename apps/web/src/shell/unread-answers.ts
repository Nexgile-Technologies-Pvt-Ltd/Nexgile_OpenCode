/**
 * The answers that the tab's client could not read (`invalid_response`), for whoever wants to know of them (`NewerApp.tsx`). It stands
 * alone: `platform.ts` is loaded before the router and the pages, and must not ask for them.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import { codeOf } from './errors'

let listener: (() => void) | null = null

/** The app's host installs what hears of them; null when it goes. */
export function onUnreadAnswer(next: (() => void) | null): void {
  listener = next
}

type Call = (...of: unknown[]) => Promise<unknown>

/** A client that notices the answers which its schemas do not hold. The error goes on to the page as it is. */
export function noticingClient(client: PlatformClient): PlatformClient {
  const call = client.call as unknown as Call
  const noticing: Call = async (...of) => {
    try {
      return await call(...of)
    } catch (error) {
      if (codeOf(error) === 'invalid_response') listener?.()
      throw error
    }
  }
  return { ...client, call: noticing as unknown as PlatformClient['call'] }
}
