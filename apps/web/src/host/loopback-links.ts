/**
 * Loopback links in the web app (WEB-08 step 7). An `http(s)` address on `localhost`, `*.localhost`, `127.0.0.1` (any
 * `127.x.x.x`), `[::1]` or `0.0.0.0` names a server inside the workspace: a dev server printed in the terminal or a
 * chat, or a thread app's Open. The person's own browser cannot reach the runner, so `openUrl` opens such an address in
 * the session's Browser panel, where the runner's browser routes it to the sandbox that runs the server (RUN-17).
 * Every other address is unchanged: a public one still opens in a new tab of the person's browser (WEB-02).
 */
import { isLoopbackHost } from '@nexgile/shared/config/browser-site-policy'

/** Whether `url` is an `http:` or `https:` address of a loopback host. */
export function isLoopbackUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  return host === '0.0.0.0' || isLoopbackHost(host)
}
