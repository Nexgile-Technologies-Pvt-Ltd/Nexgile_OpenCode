/**
 * Redirect URI rules (HND-06 step 4), used by registration, client ID metadata documents and authorize. Pure.
 *
 * A redirect URI is accepted when it is:
 * - an `https:` URL without a fragment or a user name;
 * - a loopback `http:` URL, `http://localhost`, `http://127.0.0.1` or `http://[::1]`, with any port or none
 *   (RFC 8252 §7.3 requires any port for the IP literals; both desktop flows and Cursor use `localhost`, so it is
 *   accepted the same way), without a fragment or a user name;
 * - a private-use URI (RFC 8252 §7.1, reverse domain form such as `com.example.app:/callback`) whose scheme is listed
 *   in OAUTH_EXTRA_REDIRECT_SCHEMES (empty by default: the MCP authorization specification says every redirect URI is
 *   `localhost` or HTTPS).
 * Everything else is refused (`http://evil.example/cb`, `javascript:`, `data:`, `file:`, a scheme without a dot,
 * `http://localhost.evil.example/cb`).
 *
 * At authorize the presented URI must equal a registered one exactly (path, query and a trailing slash all count),
 * except that a loopback URI's port is ignored on both sides.
 */

export const REDIRECT_URI_MAX_LENGTH = 2048

export type RedirectKind = 'https' | 'loopback' | 'private_use'

export type RedirectCheck = { ok: true; kind: RedirectKind } | { ok: false; reason: string }

/** `http://` + a loopback host (any letter case) + an optional port, then the path, query or end. */
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?(?=[/?]|$)/i
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** A private-use scheme in reverse domain form: at least one dot, letters, digits, `+`, `-` and `.`. */
export const PRIVATE_USE_SCHEME = /^[a-z][a-z0-9+-]*(\.[a-z0-9+-]+)+$/

/** Whether `uri` is a loopback `http:` redirect URI (the form whose port is ignored). */
export function isLoopbackRedirect(uri: string): boolean {
  return LOOPBACK.test(uri)
}

/** The form compared at authorize: the URI itself, or for a loopback URI the same without its port. */
export function redirectMatchForm(uri: string): string {
  return uri.replace(LOOPBACK, (_m, host: string) => `http://${host}`)
}

/** Whether `presented` (authorize's `redirect_uri`) matches a registered URI. */
export function redirectMatches(registered: readonly string[], presented: string): boolean {
  const form = redirectMatchForm(presented)
  return registered.some((r) => redirectMatchForm(r) === form)
}

/** The rules above for one URI. `extraSchemes` is OAUTH_EXTRA_REDIRECT_SCHEMES (lower case). */
export function checkRedirectUri(uri: unknown, extraSchemes: readonly string[] = []): RedirectCheck {
  if (typeof uri !== 'string' || uri.length === 0) return { ok: false, reason: 'a redirect URI must be a non-empty string' }
  if (uri.length > REDIRECT_URI_MAX_LENGTH) return { ok: false, reason: `a redirect URI must be at most ${REDIRECT_URI_MAX_LENGTH} characters` }
  if (/[\u0000- \u007f]/.test(uri)) return { ok: false, reason: 'a redirect URI must not hold spaces or control characters' }
  if (uri.includes('#')) return { ok: false, reason: 'a redirect URI must not have a fragment' }
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return { ok: false, reason: 'a redirect URI must be an absolute URI' }
  }
  if (url.username || url.password || /^[a-z][a-z0-9+.-]*:\/\/[^/?]*@/i.test(uri)) return { ok: false, reason: 'a redirect URI must not hold a user name or password' }
  const scheme = url.protocol.slice(0, -1).toLowerCase()
  if (scheme === 'https') {
    if (!url.hostname) return { ok: false, reason: 'an https redirect URI needs a host' }
    return { ok: true, kind: 'https' }
  }
  if (scheme === 'http') {
    const m = LOOPBACK.exec(uri)
    if (m && LOOPBACK_HOSTS.has(url.host.replace(/:\d+$/, '').toLowerCase())) return { ok: true, kind: 'loopback' }
    return { ok: false, reason: 'an http redirect URI must be http://localhost, http://127.0.0.1 or http://[::1] (any port); use https otherwise' }
  }
  if (!PRIVATE_USE_SCHEME.test(scheme)) return { ok: false, reason: `the scheme "${scheme.slice(0, 40)}" is not allowed: use https or a loopback http address` }
  if (!extraSchemes.includes(scheme)) {
    return { ok: false, reason: `the private-use scheme "${scheme.slice(0, 60)}" is not allowed here (only https and loopback http addresses, unless an operator allows it)` }
  }
  return { ok: true, kind: 'private_use' }
}

export type RedirectListCheck = { ok: true } | { ok: false; reason: string }

/** A client's list: 1 to `max` URIs, each by the rules above. */
export function checkRedirectUris(uris: unknown, extraSchemes: readonly string[] = [], max = 10): RedirectListCheck {
  if (!Array.isArray(uris) || uris.length === 0) return { ok: false, reason: 'redirect_uris must list at least one URI' }
  if (uris.length > max) return { ok: false, reason: `redirect_uris may list at most ${max} URIs` }
  for (const uri of uris) {
    const check = checkRedirectUri(uri, extraSchemes)
    if (!check.ok) return check
  }
  return { ok: true }
}

/** Whether every URI of a client is a loopback one (the consent page then warns that the approval stays on this computer). */
export function allLoopback(uris: readonly string[]): boolean {
  return uris.length > 0 && uris.every(isLoopbackRedirect)
}
