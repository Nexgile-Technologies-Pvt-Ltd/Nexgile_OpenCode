/**
 * CTL-7 (#2387): how one signs in to a source, and what a call to it then has.
 *
 * What a workspace says of a source (`SourceWay`) is only a proposal: files there can be changed by whoever works in it. An
 * administrator sees where people will sign in before they choose, and from then on what is kept with the choice holds (`KeptWay`),
 * whatever the workspace says later.
 *
 * - An MCP server is asked itself where its people sign in, as MCP says (../../knowledge/systems/oauth.ts).
 * - Google's, Microsoft's and Slack's pages are written here, and their sign-ins go to addresses of theirs only.
 * - Another service has its pages written down with the source, or is asked for them.
 * - A key that a person types goes where the source's settings say.
 */
import type { PersonSourceSignIn } from '@nexgile/platform-client'
import type { ReportedSource, SourceWay } from '@nexgile/platform-client/internal'
import { spellingsOf } from '@nexgile/shared/agent/secret-spellings'
import { discoverOAuthServerInfo } from '@modelcontextprotocol/sdk/client/auth.js'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { findSignIn, guarded, type OAuthRules, type SystemClient, type SystemSignIn } from '../../knowledge/systems/oauth.ts'

export type Service = 'google' | 'microsoft' | 'slack'

/** Nexgile's own clients at the services that it knows, as the environment names them (`PLATFORM_SECRET_NAMES`). */
export const builtInClients =
  (env: Readonly<Record<'GOOGLE_OAUTH_CLIENT_ID' | 'GOOGLE_OAUTH_CLIENT_SECRET' | 'MICROSOFT_OAUTH_CLIENT_ID' | 'SLACK_OAUTH_CLIENT_ID' | 'SLACK_OAUTH_CLIENT_SECRET', string | null>>) =>
  (service: Service): SystemClient | null => {
    // Microsoft's is a public client: it has no secret, and PKCE stands in for one
    const [clientId, clientSecret] = service === 'google' ? [env.GOOGLE_OAUTH_CLIENT_ID, env.GOOGLE_OAUTH_CLIENT_SECRET] : service === 'slack' ? [env.SLACK_OAUTH_CLIENT_ID, env.SLACK_OAUTH_CLIENT_SECRET] : [env.MICROSOFT_OAUTH_CLIENT_ID, null]
    if (!clientId || (service !== 'microsoft' && !clientSecret)) return null
    return { clientId, ...(clientSecret ? { clientSecret } : { method: 'none' }) }
  }

export type KeyPlace = { at: 'bearer'; scheme: string } | { at: 'headers'; names: string[] } | { at: 'query'; name: string } | { at: 'basic' }
export type KeptWay =
  | { by: 'page'; signIn: SystemSignIn; service?: Service; /** Nexgile registers itself there, and may do it again. */ registers?: boolean }
  | { by: 'key'; place: KeyPlace; /** Below the address: what answers whoever has a good key. */ test?: string }

/** What a person has at a source. */
export type Secret = { by: 'tokens'; access: string; refresh: string | null; expiresAt: string | null; /** The client that got them. */ client?: string } | { by: 'key'; parts: Record<string, string> }

export const KEY_PART = 'key'
export const BASIC_PARTS = ['user name', 'password'] as const

export function partsOf(place: KeyPlace): string[] {
  if (place.at === 'headers') return place.names.length === 1 ? [KEY_PART] : place.names
  return place.at === 'basic' ? [...BASIC_PARTS] : [KEY_PART]
}

/** The host where people sign in: the page's, as they will see it in their browser. */
export const shownWay = (way: KeptWay): PersonSourceSignIn => (way.by === 'page' ? { by: 'page', host: new URL(way.signIn.metadata.authorization_endpoint).host } : { by: 'key', parts: partsOf(way.place) })

/** Before anybody was asked: what a source of a workspace needs, for its page there. */
export function expectedWay(kind: ReportedSource['kind'], address: string, way: SourceWay): PersonSourceSignIn {
  if (way.by !== 'oauth') return { by: 'key', parts: partsOf(placeOf(way)) }
  const page = way.service ? PAGES[way.service](way).page : kind === 'api' ? way.pages?.authorize : undefined
  return { by: 'page', host: URL.parse(page ?? address)?.host ?? new URL(address).host }
}

const placeOf = (way: Exclude<SourceWay, { by: 'oauth' }>): KeyPlace => {
  if (way.by === 'bearer') return { at: 'bearer', scheme: way.scheme }
  if (way.by === 'headers') return { at: 'headers', names: way.names }
  return way.by === 'query' ? { at: 'query', name: way.name } : { at: 'basic' }
}

interface Written {
  issuer: string
  page: string
  token: string
  revoke?: string
  method: 'client_secret_basic' | 'client_secret_post'
  asks: NonNullable<SystemSignIn['asks']>
  /** The hosts of the service itself: its sign-ins go nowhere else. */
  hosts: RegExp
}

const PAGES: Readonly<Record<Service, (way: Extract<SourceWay, { by: 'oauth' }>) => Written>> = {
  // https://developers.google.com/identity/protocols/oauth2/web-server: without the two Google gives what renews only once in a person's life
  google: () => ({
    issuer: 'https://accounts.google.com',
    page: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    revoke: 'https://oauth2.googleapis.com/revoke',
    method: 'client_secret_post',
    asks: { access_type: 'offline', prompt: 'consent select_account' },
    hosts: /(?:^|\.)googleapis\.com$/,
  }),
  // https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow
  microsoft: ({ tenant }) => {
    const at = `https://login.microsoftonline.com/${encodeURIComponent(tenant ?? 'common')}`
    return {
      issuer: `${at}/v2.0`,
      page: `${at}/oauth2/v2.0/authorize`,
      token: `${at}/oauth2/v2.0/token`,
      method: 'client_secret_post',
      asks: { prompt: 'select_account' },
      hosts: /(?:^|\.)(?:microsoft\.com|office\.com|office365\.com|sharepoint\.com|dynamics\.com|powerbi\.com|azure\.com)$/,
    }
  },
  // https://docs.slack.dev/authentication/installing-with-oauth: the rights of a person stand in a word of their own
  slack: ({ scopes }) => ({
    issuer: 'https://slack.com',
    page: 'https://slack.com/oauth/v2/authorize',
    token: 'https://slack.com/api/oauth.v2.access',
    method: 'client_secret_post',
    asks: { scope: null, user_scope: (scopes ?? []).join(',') },
    hosts: /(?:^|\.)slack\.com$/,
  }),
}

/** The settings of a source as they are kept with the choice. What is wrong with them is a `ConnectionProblem` for who chooses. */
export async function settleWay(source: Pick<ReportedSource, 'kind' | 'way' | 'test'> & { address: string }, options: OAuthRules, signal: AbortSignal): Promise<KeptWay> {
  const { kind, address, way, test } = source
  if (way.by !== 'oauth') return { by: 'key', place: placeOf(way), ...(test ? { test } : {}) }
  if (way.service) {
    const place = PAGES[way.service](way)
    if (!place.hosts.test(new URL(address).hostname) && !isOnThisMachine(address, options)) throw new ConnectionProblem('address_invalid', `The address of this source is not one of ${NAMES[way.service]}, so nobody's sign-in there goes to it.`)
    return { by: 'page', service: way.service, signIn: written({ ...place, page: options.pageOf?.(way.service) ?? place.page }, way.scopes) }
  }
  if (kind === 'mcp') return withRegistration({ ...(await findSignIn(address, options, signal)), ...(way.scopes?.length ? { scope: way.scopes.join(' ') } : {}) })
  if (way.pages) {
    const { authorize, token, revoke } = way.pages
    for (const page of [authorize, token, ...(revoke ? [revoke] : [])]) requireAddress(page, options)
    return { by: 'page', signIn: { ...written({ issuer: new URL(authorize).origin, page: authorize, token, ...(revoke ? { revoke } : {}), method: 'client_secret_post', asks: way.asks ?? {} }, way.scopes), ...(way.resource ? { resource: way.resource } : {}) } }
  }
  const found = await discoverOAuthServerInfo(address, { fetchFn: guarded(options, signal) }).catch(() => null)
  const said = found?.authorizationServerMetadata as (NonNullable<NonNullable<typeof found>['authorizationServerMetadata']> & { revocation_endpoint?: unknown }) | undefined
  if (!said?.token_endpoint || !said.authorization_endpoint) throw new ConnectionProblem('sign_in_unknown', 'This source does not say where people sign in. Its settings have to name the pages.')
  for (const page of [said.authorization_endpoint, said.token_endpoint, said.registration_endpoint, said.revocation_endpoint]) if (typeof page === 'string') requireAddress(page, options)
  const revoke = said.revocation_endpoint
  const register = said.registration_endpoint
  return withRegistration({
    ...written({ issuer: said.issuer, page: said.authorization_endpoint, token: said.token_endpoint, ...(typeof revoke === 'string' ? { revoke } : {}), method: 'client_secret_post', asks: way.asks ?? {} }, way.scopes),
    ...(typeof register === 'string' ? { register } : {}),
  })
}

const NAMES: Readonly<Record<Service, string>> = { google: 'Google', microsoft: 'Microsoft', slack: 'Slack' }

const written = ({ issuer, page, token, revoke, method, asks }: Omit<Written, 'hosts'>, scopes: readonly string[] | undefined): SystemSignIn => ({
  server: issuer,
  metadata: {
    issuer,
    authorization_endpoint: page,
    token_endpoint: token,
    ...(revoke ? { revocation_endpoint: revoke } : {}),
    response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: [method, 'none'],
  },
  ...(scopes?.length ? { scope: scopes.join(' ') } : {}),
  ...(Object.keys(asks).length > 0 ? { asks } : {}),
})

function withRegistration(signIn: SystemSignIn & { register?: string }): KeptWay {
  const { register, ...rest } = signIn
  const metadata = register ? { ...rest.metadata, registration_endpoint: register } : rest.metadata
  return { by: 'page', signIn: { ...rest, metadata }, ...(metadata.registration_endpoint ? { registers: true } : {}) }
}

const isOnThisMachine = (address: string, options: OAuthRules): boolean => options.isDevelopment?.(new URL(address)) === true

function requireAddress(address: string, options: OAuthRules): void {
  const url = URL.parse(address)
  if (url && !url.username && !url.password && (url.protocol === 'https:' || options.isDevelopment?.(url))) return
  throw new ConnectionProblem('address_invalid', 'A page where people sign in has an address without protection (HTTPS).')
}

// ── a call as somebody ───────────────────────────────────────────────────────

/** The address and the headers of a call with what the person has at the source. */
export function asPerson(way: KeptWay, secret: Secret, address: string, headers: Headers): string {
  if (secret.by === 'tokens') {
    headers.set('authorization', `Bearer ${secret.access}`)
    return address
  }
  if (way.by !== 'key') throw new Error('a key for a source with a page')
  const { place } = way
  const { parts } = secret
  if (place.at === 'bearer') headers.set('authorization', place.scheme ? `${place.scheme} ${parts[KEY_PART]!}` : parts[KEY_PART]!)
  else if (place.at === 'headers') for (const name of place.names) headers.set(name, parts[place.names.length === 1 ? KEY_PART : name]!)
  else if (place.at === 'basic') headers.set('authorization', `Basic ${basicOf(parts)}`)
  else {
    const url = new URL(address)
    url.searchParams.set(place.name, parts[KEY_PART]!)
    return url.href
  }
  return address
}

const basicOf = (parts: Record<string, string>): string => Buffer.from(`${parts[BASIC_PARTS[0]]!}:${parts[BASIC_PARTS[1]]!}`, 'utf8').toString('base64')

/** The headers that a call may not bring itself: they are how the person is known there. */
export function ownHeaders(way: KeptWay): string[] {
  return ['authorization', ...(way.by === 'key' && way.place.at === 'headers' ? way.place.names.map((n) => n.toLowerCase()) : [])]
}

/** What must not come back in an answer: a source that repeats what it was asked with would hand the sign-in to the workspace. */
export function hiddenWords(secret: Secret): string[] {
  const words = secret.by === 'tokens' ? [secret.access] : [...Object.entries(secret.parts).filter(([name]) => name !== BASIC_PARTS[0]).map(([, value]) => value), ...(BASIC_PARTS[1] in secret.parts ? [basicOf(secret.parts)] : [])]
  return [...new Set(words.flatMap(spellingsOf))].filter((word) => word.length >= 6)
}
