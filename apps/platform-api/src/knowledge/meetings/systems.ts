/**
 * KNW-6 (#1945): how a person signs in where their meetings are, at Microsoft, Zoom or Google (docs/specs/meetings-arrive.md). None of them
 * lets a program register itself or says how with a file of its own, so what an MCP server tells (../systems/oauth.ts) is written down here:
 *
 * - Microsoft: https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow
 * - Zoom: https://developers.zoom.us/docs/integrations/oauth/
 * - Google: https://developers.google.com/identity/protocols/oauth2/web-server
 *
 * What a person is asked for is `KNOWLEDGE_CONNECTION_RIGHTS`: with it a program sees what this person sees of their own meetings, and nothing
 * of anybody else's. At Zoom the app says it, and nobody can ask for less.
 */
import { KNOWLEDGE_CONNECTION_RIGHTS, type MeetingConnectionKind } from '@nexgile/platform-client'
import { type ConnectionConfig, GOOGLE_LOGIN_HOST, GRAPH_HOST, MICROSOFT_LOGIN_HOST, ZOOM_LOGIN_HOST } from '../connections/kinds.ts'
import type { SystemSignIn } from '../systems/oauth.ts'

/** Microsoft's own words for the sign-in itself, which its answer does not name among what was given. */
const NOT_GRAPHS = new Set<string>(['offline_access'])

/** `development`: the made-up places of a development machine show their page there. */
export function meetingSignIn(kind: MeetingConnectionKind, config: Pick<ConnectionConfig, 'tenant'>, development?: string): SystemSignIn {
  const place = PLACES[kind](config)
  return {
    server: place.issuer,
    metadata: {
      issuer: place.issuer,
      authorization_endpoint: development ? `${development}/_dev/sign-in?place=${kind}` : place.page,
      token_endpoint: place.token,
      ...(place.revoke ? { revocation_endpoint: place.revoke } : {}),
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: [place.method],
    },
    ...(place.scope ? { scope: place.scope } : {}),
    ...(place.asks ? { asks: place.asks } : {}),
  }
}

interface Written {
  issuer: string
  page: string
  token: string
  revoke?: string
  method: 'client_secret_basic' | 'client_secret_post'
  scope?: string
  asks?: SystemSignIn['asks']
}

const PLACES: Readonly<Record<MeetingConnectionKind, (config: Pick<ConnectionConfig, 'tenant'>) => Written>> = {
  teams_meetings({ tenant }) {
    const at = `https://${MICROSOFT_LOGIN_HOST}/${encodeURIComponent(tenant!)}`
    return {
      issuer: `${at}/v2.0`,
      page: `${at}/oauth2/v2.0/authorize`,
      token: `${at}/oauth2/v2.0/token`,
      method: 'client_secret_post',
      scope: KNOWLEDGE_CONNECTION_RIGHTS.teams_meetings.map((right) => (NOT_GRAPHS.has(right) ? right : `https://${GRAPH_HOST}/${right}`)).join(' '),
      // to ask for the consent again is to ask everybody for an administrator, who has given it for them all
      asks: { prompt: null },
    }
  },
  zoom_meetings: () => ({
    issuer: `https://${ZOOM_LOGIN_HOST}`,
    page: `https://${ZOOM_LOGIN_HOST}/oauth/authorize`,
    token: `https://${ZOOM_LOGIN_HOST}/oauth/token`,
    revoke: `https://${ZOOM_LOGIN_HOST}/oauth/revoke`,
    method: 'client_secret_basic',
  }),
  google_meet: () => ({
    issuer: 'https://accounts.google.com',
    page: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: `https://${GOOGLE_LOGIN_HOST}/token`,
    revoke: `https://${GOOGLE_LOGIN_HOST}/revoke`,
    method: 'client_secret_post',
    scope: KNOWLEDGE_CONNECTION_RIGHTS.google_meet.join(' '),
    // without the two Google gives a token for renewing once in a person's life
    asks: { access_type: 'offline', prompt: 'consent' },
  }),
}

/** The rights that a person did not give, by the names of `KNOWLEDGE_CONNECTION_RIGHTS`: on Google's page each can be left out. Nothing said: none. */
export function rightsNotGiven(kind: MeetingConnectionKind, given: string | null): string[] {
  if (!given) return []
  const names = new Set(given.split(/[\s,]+/).map((name) => name.replace(`https://${GRAPH_HOST}/`, '').toLowerCase()))
  // Zoom's words for the same right of an administrator's or a user's app end differently
  return KNOWLEDGE_CONNECTION_RIGHTS[kind].filter((right) => !NOT_GRAPHS.has(right) && ![...names].some((name) => name === right.toLowerCase() || (kind === 'zoom_meetings' && name.startsWith(`${right.toLowerCase()}:`))))
}
