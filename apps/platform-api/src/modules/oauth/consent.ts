/**
 * What the consent page shows (HND-06 step 7), from a request the person opened (store.ts `openRequest`). Pure.
 *
 * - `client.verified` only for a first-party client ("Verified by Nexgile"); every other client "registered itself".
 * - `client.host`: the host of a metadata document's URL, else of `client_uri`; null when there is neither.
 * - `redirectHost`: where the answer goes, which the MCP specification says the page must show: the redirect URI's
 *   host name, or the scheme of a private-use URI (`com.example.app`).
 * - `loopbackOnly`: a client that is not first-party and whose redirect URIs are all loopback; the page warns that the
 *   approval goes to an app on this computer.
 * - `covered`: a first-party client whose live grant already covers every requested scope and resource; the page then
 *   allows it without asking. Never for a sign-in with a code (`device`, CLI-1): whoever began it is not in this browser.
 */
import { COWORK_IN_MAX, isCoworkOAuthScope, isMapOAuthScope, type MapOAuthScope, type OAuthClientKind, type OAuthConsentRequest, type OAuthScope } from '@nexgile/platform-client'
import { allLoopback } from './redirects.ts'
import type { ConsentRequest } from './store.ts'
import { isTurnedOn, type ToolScopes } from './tool-scopes.ts'

function hostOf(uri: string | null): string | null {
  if (!uri) return null
  try {
    const url = new URL(uri)
    return url.hostname ? url.hostname.slice(0, 255) : null
  } catch {
    return null
  }
}

/**
 * DOR-3, USE-8: the scopes of Cowork and of the company map count in organisations that have them on. Of a person without one nothing is asked that they cannot give: these
 * scopes are left out, and they allow the rest as ever. When there is no rest, the request stays as it is, and the page says why it can only be refused.
 */
export function leftOutScopes(requested: readonly OAuthScope[], turnedOn: ToolScopes): OAuthScope[] {
  const off = requested.filter((scope) => !isTurnedOn(scope, turnedOn))
  return off.length === requested.length ? [] : off
}

/** Where the scopes of other AI tools count for a person: the names of their organisations. `mapScopes`: those of the company map that one of `map` has. */
export interface ToolPlaces {
  cowork: readonly string[]
  map: readonly string[]
  mapScopes: readonly MapOAuthScope[]
}
export const NOWHERE: ToolPlaces = { cowork: [], map: [], mapScopes: [] }

/** The host an app comes from: its metadata document's URL, else its `client_uri`; null when there is neither. */
export function clientHostOf(kind: OAuthClientKind, clientId: string, clientUri: string | null): string | null {
  return kind === 'metadata_document' ? hostOf(clientId) : hostOf(clientUri)
}

/** The redirect URI's host name, or the scheme of a private-use URI. */
export function redirectHostOf(uri: string): string {
  try {
    const url = new URL(uri)
    return (url.hostname || url.protocol.replace(/:$/, '')).slice(0, 255)
  } catch {
    return ''
  }
}

export function consentView(request: ConsentRequest, places: ToolPlaces = NOWHERE, device: OAuthConsentRequest['device'] | null = null): OAuthConsentRequest {
  const left = leftOutScopes(request.scopes, { cowork: places.cowork.length > 0, map: places.mapScopes })
  const r = { ...request, scopes: request.scopes.filter((scope) => !left.includes(scope)) }
  const firstParty = r.clientKind === 'first_party'
  const grantScopes: readonly string[] = r.grant?.scopes ?? []
  const grantResources: readonly string[] = r.grant?.resources ?? []
  const covered = !device && firstParty && r.grant !== null && r.scopes.every((s) => grantScopes.includes(s)) && r.resources.every((x) => grantResources.includes(x))
  return {
    id: r.id,
    client: {
      id: r.clientId,
      name: r.clientName,
      kind: r.clientKind,
      host: clientHostOf(r.clientKind, r.clientId, r.clientUri),
      verified: firstParty,
    },
    redirectHost: device ? '' : redirectHostOf(r.redirectUri),
    loopbackOnly: !firstParty && allLoopback(r.clientRedirectUris),
    scopes: r.scopes.map((scope) => ({ scope, granted: grantScopes.includes(scope) })),
    // our own program is no tool of somebody else: it is asked about as ever, with these rights in its list
    ...(!firstParty && r.scopes.some(isCoworkOAuthScope) ? { coworkIn: places.cowork.slice(0, COWORK_IN_MAX) } : {}),
    // none where the map is there and what is asked of it is not: questions to the sources have a switch of their own
    ...(!firstParty && r.scopes.some(isMapOAuthScope) ? { mapIn: r.scopes.some((scope) => isMapOAuthScope(scope) && places.mapScopes.includes(scope)) ? places.map.slice(0, COWORK_IN_MAX) : [] } : {}),
    resources: [...r.resources],
    ...(device ? { device } : {}),
    covered,
    expiresAt: r.expiresAt.toISOString(),
  }
}
