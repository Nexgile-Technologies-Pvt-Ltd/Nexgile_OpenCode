/**
 * Where a person goes after signing in (WEB-03 step 2): the same rule as platform-api's
 * `safeReturnTo` (PLT-03, `apps/platform-api/src/modules/identity/return-to.ts`), so the web app
 * never sends anyone to another site, whichever side checks first.
 *
 * A safe value starts with one `/` (not `//` or `/\`), has no scheme, no backslash and no control
 * or space characters anywhere (browsers strip or rewrite those, which can turn `/\evil.example` or
 * `/<tab>/evil.example` into another site), and is at most 2,048 characters. Anything else is `/`.
 */
import { RETURN_TO_MAX_LENGTH } from '@nexgile/platform-client/schemas/auth'

export function safeReturnTo(value: string | null | undefined): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > RETURN_TO_MAX_LENGTH) return '/'
  if (!value.startsWith('/') || value.startsWith('//')) return '/'
  if (/[\\\u0000- \u007f-\u009f\u2028\u2029]/.test(value)) return '/'
  // A path that a URL parser resolves to another origin is refused too (belt and braces for the rules above)
  try {
    const base = 'https://return-to.invalid'
    if (new URL(value, base).origin !== base) return '/'
  } catch {
    return '/'
  }
  return value
}

/** The current page as a `returnTo` value: its path and query (never the fragment, which may hold a token). */
export function currentReturnTo(location: Pick<Location, 'pathname' | 'search'> = window.location): string {
  return safeReturnTo(`${location.pathname}${location.search}`)
}

/** `/sign-in?returnTo=…` for a page (`/sign-in` alone for `/`). */
export function signInPathFor(returnTo: string): string {
  const safe = safeReturnTo(returnTo)
  return safe === '/' ? '/sign-in' : `/sign-in?returnTo=${encodeURIComponent(safe)}`
}

/** The `returnTo` query parameter of the current address, checked. */
export function returnToFromQuery(search: string = window.location.search): string {
  return safeReturnTo(new URLSearchParams(search).get('returnTo'))
}

/**
 * A `reauth_required` sign-in address made to come back to `page` (WEB-15). The app sends no
 * `Referer` (WEB-10's `Referrer-Policy: no-referrer`), so platform-api's `returnTo` is `/` unless the
 * route names a page; then the page the person is on is used. Any other `returnTo` is kept.
 */
export function reauthBackTo(signInUrl: string, page: string): string {
  const safePage = safeReturnTo(page)
  const at = signInUrl.indexOf('?')
  const path = at === -1 ? signInUrl : signInUrl.slice(0, at)
  const params = new URLSearchParams(at === -1 ? '' : signInUrl.slice(at + 1))
  const current = params.get('returnTo')
  if (safePage === '/' || (current !== null && current !== '/')) return signInUrl
  params.set('returnTo', safePage)
  return `${path}?${params.toString()}`
}

/**
 * A `sso_required` sign-in address made to come back to `page` (PLT-18): the server names the organisation's home as
 * `returnTo`, and the person goes back to the page they were on instead (when it is not `/`).
 */
export function ssoBackTo(signInUrl: string, page: string): string {
  const safePage = safeReturnTo(page)
  if (safePage === '/') return signInUrl
  const at = signInUrl.indexOf('?')
  const path = at === -1 ? signInUrl : signInUrl.slice(0, at)
  const params = new URLSearchParams(at === -1 ? '' : signInUrl.slice(at + 1))
  params.set('returnTo', safePage)
  return `${path}?${params.toString()}`
}
