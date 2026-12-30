/**
 * What a customer's sign-in service says of itself (OpenID Connect Discovery 1.0): the hosts that its parts are at, which the Runtime has to reach, and what it can be asked for. The address is one that a customer
 * wrote, so it is asked as every other one of that kind (`modules/sso/outbound.ts`): over https, only in the open internet, and with a limit for time and size.
 */
import type { NexgileEnv } from '../../../config.ts'
import { type ProviderFetch, providerFetch } from '../../../modules/sso/outbound.ts'
import { entryOf } from './addresses.ts'
import { scopesOf } from './spec.ts'

const PARTS = ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'userinfo_endpoint', 'end_session_endpoint', 'revocation_endpoint'] as const
/** The browser goes there, and never the Runtime. */
const OF_BROWSER: readonly string[] = ['authorization_endpoint', 'end_session_endpoint']

export type AskSignIn = (issuer: string) => Promise<{ hosts: string[]; scopes: string[] } | null>

export const askSignInWith = (env: NexgileEnv, ask: ProviderFetch = providerFetch({ env })): AskSignIn => async (issuer) => {
  try {
    const answer = await ask(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`)
    if (!answer.ok) return null
    const said = (await answer.json()) as Record<string, unknown> | null
    if (typeof said !== 'object' || said === null || typeof said.authorization_endpoint !== 'string' || typeof said.token_endpoint !== 'string') return null
    const hosts = PARTS.filter((part) => !OF_BROWSER.includes(part)).flatMap((part) => (typeof said[part] === 'string' ? [entryOf(said[part])] : [])).filter((one) => one !== null)
    const known = Array.isArray(said.scopes_supported) ? said.scopes_supported.filter((one) => typeof one === 'string') : null
    return { hosts: [...new Set(hosts)].sort(), scopes: scopesOf(known) }
  } catch {
    return null
  }
}
