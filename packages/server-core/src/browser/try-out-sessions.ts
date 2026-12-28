/**
 * CWK-4: chat sessions that try a change out in the running application (`threads/try-out.ts`), and what their browsers may reach.
 *
 * - **Addresses.** Everything such a browser asks for, pages, pictures, calls and WebSockets, goes to the application (this machine's
 *   own addresses) or to an address the project allows it (`sites` of `.nexgile/start.json`, as the branch the work started from has
 *   it). An address of an environment that `.nexgile/browser.json` calls production is refused, listed or not. The browser host asks
 *   {@link tryOutRefusal} for every request, and the runner's browser proxy {@link tryOutMayReach} for every connection, so that a
 *   redirect cannot leave either. The hosts that were refused are told to whoever made the session.
 * - **The application.** Only the dev server of this try answers (`appOwner`), not another one of the workspace on the same port.
 * - **Test accounts.** `readTypedSecretsProject` gives such a session the accounts of the checkout's local environment, which is where
 *   the application runs now, and the passwords that were made for this try (`made`), which the application got as variables.
 */
import { isLoopbackUrl, parseSitePattern, siteMatchesPattern, type SitePattern, type SitePolicyDecision } from '@nexgile/shared/config/browser-site-policy'

export interface TryOutBrowsing {
  /** The dev-server owner of the application. */
  appOwner: string
  /** The checkout, whose `.nexgile/browser.json` names the test accounts. */
  folder: string
  /** Where the application answers (`http://localhost:4000`). */
  address: string
  /** Addresses outside the workspace that the project allows it. */
  sites: readonly string[]
  /** Addresses of environments that are production, never opened. */
  production: readonly string[]
  /** Passwords made for this try, by the name that types them. */
  made: ReadonlyMap<string, string>
  /** A host that was refused. */
  refused?(host: string): void
}

interface Kept {
  browsing: TryOutBrowsing
  sites: SitePattern[]
  production: SitePattern[]
}

const sessions = new Map<string, Kept>()

const patterns = (entries: readonly string[]): SitePattern[] => entries.flatMap(entry => {
  if (entry.trim().startsWith('!')) return []
  const parsed = parseSitePattern(entry)
  return parsed.ok ? [parsed.pattern] : []
})

/** Makes a session one that tries a change out, or with undefined takes it back. */
export function setTryOutBrowsing(sessionId: string, browsing: TryOutBrowsing | undefined): void {
  if (browsing) sessions.set(sessionId, { browsing, sites: patterns(browsing.sites), production: patterns(browsing.production) })
  else sessions.delete(sessionId)
}

export function tryOutBrowsingOf(sessionId: string | null | undefined): TryOutBrowsing | undefined {
  return sessionId ? sessions.get(sessionId)?.browsing : undefined
}

type Refused = Exclude<SitePolicyDecision, { allowed: true }>

function decide(kept: Kept, url: URL, connection: boolean): Refused | null {
  if (isLoopbackUrl(url.href)) return null
  const matches = (pattern: SitePattern) => siteMatchesPattern(url, connection ? { ...pattern, path: null } : pattern)
  const host = url.hostname.toLowerCase()
  const refuse = (message: string, rule?: string): Refused => {
    if (!connection || !BROWSERS_OWN.test(host)) kept.browsing.refused?.(host)
    return { allowed: false, reason: rule ? 'blocked' : 'not-allowed', ...(rule ? { rule } : {}), host, message }
  }
  const production = kept.production.find(matches)
  if (production) return refuse(`${host} belongs to production. A change is never tried out there.`, production.raw)
  if (kept.sites.some(matches)) return null
  return refuse(`${host} is outside this workspace. Only the application itself opens here, and what the project allows it ("sites" in .nexgile/start.json).`)
}

/** Why a session that tries a change out may not ask for `address`; null for any other session, and when it may. */
export function tryOutRefusal(sessionId: string | null | undefined, address: string): Refused | null {
  const kept = sessionId ? sessions.get(sessionId) : undefined
  if (!kept) return null
  let url: URL
  try {
    url = new URL(address.replace(/^ws(s?):/i, 'http$1:'))
  } catch {
    return null
  }
  return url.protocol === 'http:' || url.protocol === 'https:' ? decide(kept, url, false) : null
}

/** Hosts that Chromium itself calls, for filling in forms and its own updates. A page that asks for one of them is told by {@link tryOutRefusal}. */
const BROWSERS_OWN = /^(?:www\.google\.com|accounts\.google\.com|clients\d*\.google\.com|(?:[\w-]+\.)+googleapis\.com|(?:[\w-]+\.)*gvt[12]\.com)$/

/**
 * Whether a connection of the session to `host` may go out: the same rules, without the path, which a connection does not say. What the
 * browser wants for itself is refused too, but not told: the application did not ask for it.
 */
export function tryOutMayReach(sessionId: string | null | undefined, host: string, port: number): boolean {
  const kept = sessionId ? sessions.get(sessionId) : undefined
  if (!kept) return true
  try {
    return decide(kept, new URL(`${port === 443 ? 'https' : 'http'}://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}/`), true) === null
  } catch {
    return false
  }
}
