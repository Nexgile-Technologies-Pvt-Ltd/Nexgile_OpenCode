/**
 * The two cookies of the sign-in (PLT-03 steps 5 and 6).
 *
 * - The session cookie `__Host-nexgile_session`: `Secure; HttpOnly; SameSite=Lax; Path=/`, no `Domain`, `Max-Age` up
 *   to the session's absolute expiry. `Lax`, not `Strict`, so a link from an email opens the app signed in; requests
 *   that change something are protected by the CSRF token and the Origin check, not by `SameSite`.
 * - The browser binding cookie `__Host-nexgile_signin` of a sign-in in progress (10 minutes): the callback checks it
 *   against the attempt, which stops login CSRF.
 *
 * When PLATFORM_PUBLIC_URL is plain `http://` (development on localhost) the names have no `__Host-` prefix and the
 * cookies no `Secure`, because browsers refuse `__Host-` cookies over plain HTTP (and `curl` keeps them).
 */
import type { PlatformConfig } from '../../config.ts'

export interface CookieNames {
  session: string
  signIn: string
  /** `Secure` is set (an https public URL). */
  secure: boolean
}

export const SIGN_IN_COOKIE_MAX_AGE_SECONDS = 600

export function cookieNames(config: Pick<PlatformConfig, 'publicUrl'>): CookieNames {
  const secure = config.publicUrl.startsWith('https:')
  return secure ? { session: '__Host-nexgile_session', signIn: '__Host-nexgile_signin', secure } : { session: 'nexgile_session', signIn: 'nexgile_signin', secure }
}

function serialize(name: string, value: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [`${name}=${value}`, 'Path=/', `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`, 'HttpOnly', 'SameSite=Lax']
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

/** `Set-Cookie` for a new session that lasts until `absoluteExpiresAtMs`. */
export function sessionCookie(names: CookieNames, token: string, nowMs: number, absoluteExpiresAtMs: number): string {
  return serialize(names.session, token, (absoluteExpiresAtMs - nowMs) / 1000, names.secure)
}

/** `Set-Cookie` that removes the session cookie. */
export function clearSessionCookie(names: CookieNames): string {
  return serialize(names.session, '', 0, names.secure)
}

/** `Set-Cookie` for the browser binding of a sign-in in progress. */
export function signInCookie(names: CookieNames, binding: string): string {
  return serialize(names.signIn, binding, SIGN_IN_COOKIE_MAX_AGE_SECONDS, names.secure)
}

export function clearSignInCookie(names: CookieNames): string {
  return serialize(names.signIn, '', 0, names.secure)
}

/**
 * The value of the first cookie called `name` in a `Cookie` header, or null. Only the first is read: browsers send
 * the most specific cookie first, and a second value of the same name is never tried (it could be planted).
 */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header || header.length > 16_384) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() !== name) continue
    let value = part.slice(eq + 1).trim()
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    return value
  }
  return null
}
