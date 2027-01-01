/**
 * CLI-10: who has a word before the tab's client sends a request: where settings are kept in code, a person is asked before one of them is changed by hand
 * (`settings/kept-in-code/ask.ts`, loaded only there). It stands alone: `platform.ts` is loaded before the router and the pages.
 */
import type { PlatformClient } from '@nexgile/platform-client'

/** Nothing: the request goes at once. A promise that fails keeps it back, and its error is the answer that the page gets. */
export type Before = (id: string, input: unknown) => Promise<void> | undefined
let before: Before | null = null

export function setBeforeCall(next: Before | null): void {
  before = next
}

type Call = (id: string, input: unknown, opts?: unknown) => Promise<unknown>

export function waitingClient(client: PlatformClient): PlatformClient {
  const call = client.call as unknown as Call
  const waiting: Call = (id, input, opts) => before?.(id, input)?.then(() => call(id, input, opts)) ?? call(id, input, opts)
  return { ...client, call: waiting as unknown as PlatformClient['call'] }
}
