/**
 * Detecting sign-in popup URLs.
 *
 * Split out of browser-pane-manager.ts (issue #90); browser-pane-manager.ts re-exports the public names.
 */

/** A URL's origin ("null" for opaque ones such as about:blank and file:). */
export function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return 'null'
  }
}

export const SIGN_IN_HOSTS = /(^|\.)(accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|github\.com|auth0\.com|okta\.com|onelogin\.com|amazoncognito\.com|slack\.com)$/i

export const SIGN_IN_PATH = /(^|\/)(__\/auth|oauth2?|auth|authorize|login|signin|sign-in|sso)(\/|$)/i

/** Whether a popup URL looks like a sign-in window (an identity provider, or an auth/login path). */
export function isSignInPopupUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return SIGN_IN_HOSTS.test(parsed.hostname) || SIGN_IN_PATH.test(parsed.pathname)
  } catch {
    return false
  }
}
