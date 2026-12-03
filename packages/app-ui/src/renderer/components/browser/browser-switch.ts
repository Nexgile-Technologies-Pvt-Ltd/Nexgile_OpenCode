/**
 * OPS-16's `cloud.browser_tool` as the runner answers it (WEB-08). The web app reads the flag every 60 s and the runner
 * with its heartbeat, so for a while after the flag comes back on the runner can still refuse to open the chat's
 * browser with RUN-14's `BROWSER_SWITCHED_OFF` (`packages/browser-host/src/manager.ts`). The Browser panel then keeps
 * saying the browser is turned off for now and asks again after `BROWSER_SWITCH_RETRY_MS`, instead of closing.
 */

/** RUN-14's words for a browser call refused while the switch is on (`BROWSER_SWITCHED_OFF`, same text). */
export const BROWSER_SWITCHED_OFF_MESSAGE = 'The browser is switched off for this workspace right now.'

/** How long the panel waits before it asks the runner for the chat's browser again. */
export const BROWSER_SWITCH_RETRY_MS = 15_000

/** Whether a browser call failed because the runner has the browser switched off. */
export function isBrowserSwitchedOff(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return message.includes(BROWSER_SWITCHED_OFF_MESSAGE)
}
