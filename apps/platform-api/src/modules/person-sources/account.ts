/**
 * CTL-7 (#2387): with which account a person signed in at a source, as they know it: an address or a name. Many services say it with the
 * sign-in (OpenID Connect), some when they are asked. Where nobody says it, nothing is made up: the page then says since when they are
 * signed in. It never fails a sign-in.
 */
import { decodeJwt } from 'jose'
import { PERSON_SOURCES_LIMITS } from '@nexgile/platform-client'
import { guarded, type OAuthRules } from '../../knowledge/systems/oauth.ts'
import { oneLine } from '../../knowledge/sync-rules.ts'
import type { KeptWay } from './ways.ts'

const ASK_MS = 5_000

const nameIn = (said: Record<string, unknown>): string | null => {
  for (const word of ['email', 'preferred_username', 'upn', 'userPrincipalName', 'mail', 'login', 'username', 'name', 'user']) {
    const value = said[word]
    if (typeof value === 'string' && value.trim() !== '') return oneLine(value, PERSON_SOURCES_LIMITS.accountChars) || null
  }
  return null
}

export async function accountOf(way: Extract<KeptWay, { by: 'page' }>, { access, idToken }: { access: string; idToken: string | null }, options: OAuthRules, signal: AbortSignal): Promise<string | null> {
  if (idToken) {
    try {
      // it came from the service itself over a protected line (OpenID Connect Core 3.1.3.7), and is only shown
      const name = nameIn(decodeJwt(idToken))
      if (name) return name
    } catch {
      // no token of that kind
    }
  }
  const page = way.service === 'slack' ? 'https://slack.com/api/auth.test' : way.service === 'microsoft' ? 'https://graph.microsoft.com/v1.0/me' : way.service === 'google' ? 'https://openidconnect.googleapis.com/v1/userinfo' : way.signIn.metadata.userinfo_endpoint
  if (!page) return null
  try {
    const res = await guarded(options, AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]))(page, { headers: { authorization: `Bearer ${access}`, accept: 'application/json' } })
    if (!res.ok) return null
    const said: unknown = await res.json()
    return said && typeof said === 'object' && !Array.isArray(said) ? nameIn(said as Record<string, unknown>) : null
  } catch {
    return null
  }
}
