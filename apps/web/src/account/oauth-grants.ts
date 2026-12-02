/**
 * The pure parts of `/account/connected-apps` (HND-06 step 11): loading and revoking the person's OAuth grants, and
 * the message of each refusal. Not named `connected-apps.ts`: Vite serves `src/` as its root and would answer a reload
 * of `/account/connected-apps` with this module's source in development (account-tabs.test.ts checks every tab).
 */
import type { OAuthGrantItem, OAuthGrantsList, PlatformClient } from '@nexgile/platform-client'
import { codeOf, requestIdOf, retryAfterOf, statusOf } from '../shell/errors'

export type GrantsProblem = { key: string; values?: Record<string, string | number>; gone?: boolean }

/** A refusal of `me.oauthGrants.list` or `me.oauthGrants.revoke` (a 401 is the session's: it signs the tab in again). */
export function grantsProblem(error: unknown): GrantsProblem {
  const code = codeOf(error)
  // Revoked meanwhile (another tab, or Nexgile): the row goes
  if (code === 'not_found') return { key: 'web.oauth.connectedApps.alreadyGone', gone: true }
  if (code === 'rate_limited' || statusOf(error) === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}

export async function loadGrants(client: Pick<PlatformClient, 'call'>): Promise<OAuthGrantsList> {
  return client.call('me.oauthGrants.list', {})
}

/** "Revoke" (`DELETE /api/v1/me/oauth-grants/:grantId`). */
export async function revokeGrant(client: Pick<PlatformClient, 'call'>, grant: Pick<OAuthGrantItem, 'id'>): Promise<void> {
  await client.call('me.oauthGrants.revoke', { params: { grantId: grant.id } })
}

/** The line under an app's name: "Verified by Nexgile", or that it registered itself (and where from, when known). */
export function clientOriginKey(client: OAuthGrantItem['client']): { key: string; values?: Record<string, string> } {
  if (client.verified) return { key: 'web.oauth.consent.verified' }
  return client.host ? { key: 'web.oauth.connectedApps.registeredFrom', values: { host: client.host } } : { key: 'web.oauth.consent.unverified' }
}

/** The names of the apps the 50 limit signed out, joined for the notice ("A, B and C"). */
export function endedNames(list: Pick<OAuthGrantsList, 'endedByLimit'>, language: string): string {
  const names = [...new Set(list.endedByLimit.map(g => g.client.name))]
  try {
    return new Intl.ListFormat(language || 'en', { style: 'long', type: 'conjunction' }).format(names)
  } catch {
    return names.join(', ')
  }
}
