/**
 * Where the billing page may send the browser (WEB-18 step 3): the `url` of `billing.checkout` or `billing.portal` is
 * followed with `location.assign` only when its origin is one of `billing.get`'s `allowedRedirectOrigins` (PLT-16's
 * `PLATFORM_BILLING_ALLOWED_ORIGINS`; the web app keeps no list of its own). Anything else (another origin, a
 * scheme other than http(s), a user name or password in the address, an empty list) is refused: the page shows
 * `web.settings.billing.unexpectedRedirect` and reports it once to the web `CrashReporter`, without the address,
 * which may hold the provider's session id.
 */
import { reportSettingsProblem } from './settings-crash'

/** An allowed origin as the browser writes it (`https://pay.example`, a default port left out), or null. */
export function normaliseOrigin(value: string): string | null {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.username || url.password) return null
  return url.origin
}

/** The address to go to, as the URL parser reads it, or null when its origin is not allowed. */
export function allowedRedirect(url: string, allowedOrigins: readonly string[]): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  if (parsed.username || parsed.password) return null
  const allowed = new Set(allowedOrigins.map(normaliseOrigin).filter((origin): origin is string => origin !== null))
  return allowed.has(parsed.origin) ? parsed.href : null
}

/** The refusal reported to the `CrashReporter`: its name only, never the address. */
export class UnexpectedBillingRedirect extends Error {
  constructor() {
    super('The billing provider answered with an address whose origin is not allowed')
    this.name = 'UnexpectedBillingRedirect'
  }
}

export interface FollowDeps {
  assign(url: string): void
  report(error: unknown): void
}

const browserDeps: FollowDeps = {
  assign: url => window.location.assign(url),
  report: error => reportSettingsProblem(error, 'billing'),
}

/** Goes to `url` when allowed and answers true; otherwise reports the refusal once and answers false. */
export function followBillingRedirect(url: string, allowedOrigins: readonly string[], deps: FollowDeps = browserDeps): boolean {
  const target = allowedRedirect(url, allowedOrigins)
  if (target === null) {
    deps.report(new UnexpectedBillingRedirect())
    return false
  }
  deps.assign(target)
  return true
}
