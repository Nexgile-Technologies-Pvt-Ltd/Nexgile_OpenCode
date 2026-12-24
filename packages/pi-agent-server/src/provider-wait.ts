import type { ExtensionAPI, InlineExtension } from '@earendil-works/pi-coding-agent'

/**
 * Told to the host while a request waits because the provider asked for it, and once it goes on.
 *
 * Pi repeats a request the provider refused with 408, 409, 429 or 5xx by itself and waits as long as
 * the provider's `retry-after` says, up to a minute each time, without an event of its own. The chat
 * then showed nothing but its spinner for minutes. The event is Craft's, like `context_usage`.
 */
export type ProviderWaitEvent =
  | { type: 'provider_wait'; status: number; delayMs: number }
  | { type: 'provider_wait_end' }

export const NEXGILE_PROVIDER_WAIT_EXTENSION_NAME = 'nexgile-provider-wait'

/** A shorter wait is over before anybody could read about it. */
const SHORTEST_WAIT_SAID_MS = 3_000

/** The wait a refused response asks for, in ms (`retry-after-ms`, then `retry-after` as seconds or a date), or null. */
export function askedWaitMs(headers: Record<string, string>, now = Date.now()): number | null {
  const milliseconds = Number.parseFloat(headers['retry-after-ms'] ?? '')
  if (Number.isFinite(milliseconds)) return milliseconds
  const retryAfter = headers['retry-after']
  if (!retryAfter) return null
  const seconds = Number.parseFloat(retryAfter)
  const delay = Number.isNaN(seconds) ? Date.parse(retryAfter) - now : seconds * 1000
  return Number.isFinite(delay) ? delay : null
}

/**
 * Inline extension that says when Pi waits inside a request. `limits` are the retry settings the
 * session runs with: after `maxRetries` refusals of one request Pi gives up, and a wait above
 * `maxRetryDelayMs` is never slept through, so neither is announced.
 */
export function createProviderWaitExtension(
  emit: (event: ProviderWaitEvent) => void,
  limits: { maxRetries: number; maxRetryDelayMs: number },
): InlineExtension {
  let refusals = 0
  let waiting = false
  const factory = (pi: ExtensionAPI): void => {
    pi.on('before_provider_request', () => {
      refusals = 0
      return undefined
    })
    pi.on('after_provider_response', (event) => {
      if (event.status < 400) {
        if (waiting) emit({ type: 'provider_wait_end' })
        waiting = false
        return
      }
      refusals++
      const repeated = event.status === 408 || event.status === 409 || event.status === 429 || event.status >= 500
      const delayMs = repeated && refusals <= limits.maxRetries ? askedWaitMs(event.headers) : null
      if (delayMs !== null && delayMs >= SHORTEST_WAIT_SAID_MS && delayMs <= limits.maxRetryDelayMs) {
        waiting = true
        emit({ type: 'provider_wait', status: event.status, delayMs })
      } else if (waiting) {
        waiting = false
        emit({ type: 'provider_wait_end' })
      }
    })
  }
  return { name: NEXGILE_PROVIDER_WAIT_EXTENSION_NAME, factory, hidden: true }
}
