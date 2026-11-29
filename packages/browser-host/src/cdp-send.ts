/**
 * A CDP command on a Playwright page's session, sent again while a navigation swaps the page's frame
 * host. For a moment during a navigation (more often on a loaded machine), Chromium answers a page
 * session's command with "Not attached to an active page": the command did not run, and the same
 * command a few milliseconds later does. Without this, the history read after a link or a back
 * missed the new entry (`canGoForward` stayed false), and a script run then failed.
 */

/** Chromium's answer while the page is between frame hosts. */
export const BETWEEN_FRAME_HOSTS = /Not attached to an active page/i
/** How long a command keeps being sent while the page is between frame hosts. */
export const FRAME_HOST_WAIT_MS = 2_000
const FRAME_HOST_RETRY_MS = 10

export interface CdpSender {
  send(method: string, params?: Record<string, unknown>): Promise<any>
}

export async function sendThroughNavigation(
  session: CdpSender,
  method: string,
  params?: Record<string, unknown>,
  options: { waitMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<any> {
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const deadline = now() + (options.waitMs ?? FRAME_HOST_WAIT_MS)
  for (;;) {
    try {
      return await session.send(method, params)
    } catch (error) {
      if (!BETWEEN_FRAME_HOSTS.test(String(error)) || now() >= deadline) throw error
      await sleep(FRAME_HOST_RETRY_MS)
    }
  }
}
