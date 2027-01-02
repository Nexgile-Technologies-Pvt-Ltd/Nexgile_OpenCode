/**
 * How a person signs in at a system with an MCP server (docs/specs/other-systems.md), as MCP asks for it: OAuth 2.1 with PKCE. The
 * server says where people sign in (RFC 9728), that place says how (RFC 8414, or OpenID Connect), and Nexgile is made known there: it
 * registers itself (RFC 7591), or an Admin enters the client that their IT registered. The SDK speaks the protocol; what is here are
 * our rules:
 *
 * - Every call goes through `safeFetch`: HTTPS, no private network, no redirect. The place where people sign in may be another host than
 *   the server, such as the company's identity provider, so it is not held to the host of the connection.
 * - A place that does not say that it knows PKCE with S256 is refused, as MCP asks of a client.
 * - A token is asked for this server alone (`resource`, RFC 8707).
 * - What goes wrong is a `ConnectionProblem` in our own words. No code, token or secret is in a message or a log line.
 */
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  refreshAuthorization,
  registerClient,
  selectClientAuthMethod,
  startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js'
import { OAuthError } from '@modelcontextprotocol/sdk/server/auth/errors.js'
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js'
import type { AuthorizationServerMetadata, OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { safeFetch } from '../../http/safe-fetch.ts'
import { ConnectionProblem } from '../connections/kinds.ts'
import { type FetchRules, problemOf } from '../connections/session.ts'

/** Where the people of a system sign in, as `knowledge_connections.config` keeps it. */
export interface SystemSignIn {
  /** The address that names the place where people sign in. */
  server: string
  metadata: SignInMetadata
  /** The rights that are asked for; absent: the place gives what it gives. */
  scope?: string
  /** The server that a token is for. */
  resource?: string
  /** What else the address of the page has to say; null: it is left out, although the protocol's own code says it. */
  asks?: Record<string, string | null>
}

interface SignInMetadata {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  response_types_supported: string[]
  code_challenge_methods_supported: string[]
  registration_endpoint?: string
  revocation_endpoint?: string
  /** Where the place says whose sign-in it is (OpenID Connect). */
  userinfo_endpoint?: string
  token_endpoint_auth_methods_supported?: string[]
}

/** How Nexgile is known there. */
export interface SystemClient {
  clientId: string
  clientSecret?: string
  /** What the place said when Nexgile registered itself. */
  method?: string
  /** The address to which people come back, as Nexgile registered itself with it. Left out: somebody entered this client, or it is older than this field. */
  redirect?: string
  /** As what Nexgile was known there when it had another address. Whoever signed in then goes on with it. */
  before?: SystemClient[]
}

export interface PersonTokens {
  access: string
  /** Null: the place gave none, so the person signs in again when the access ends. */
  refresh: string | null
  /** Null: the place did not say. */
  expiresAt: Date | null
  /** The id of the client that got them: no other one can renew them. Left out: they are older than this field. */
  client?: string
}
/** `scope`: the rights that were given, in the place's words; null: it did not say. `idToken`: who signed in, where the place says it so. */
export type NewTokens = PersonTokens & { scope: string | null; idToken: string | null }

/** The place does not know Nexgile (any more): not the person's sign-in is wrong, but the connection. */
export class ClientRefused extends ConnectionProblem {
  constructor() {
    super('credential_refused', 'The place where people sign in does not know Nexgile any more.')
  }
}

/** The name that people read on the page where they allow it. */
const CLIENT_NAME = 'Nexgile'
const CALL_MS = 10_000
const ANSWER_BYTES = 256 * 1024
/** How a conversation with an MCP server begins. */
const HELLO = JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'nexgile-specs', version: '1.0.0' } } })

/** `localhost` is for the development machine, whose made-up system shows its page there. */
export interface OAuthRules {
  /** How a call leaves; a function: for this address. */
  rules?: FetchRules | ((url: URL) => FetchRules | undefined)
  /** An address of the development machine that a browser may be sent to without HTTPS. */
  development?: string | undefined
  /** CTL-7, on the development machine only: an address of it that is called without HTTPS too. */
  isDevelopment?: ((url: URL) => boolean) | undefined
  /** CTL-7, on the development machine only: the page that stands for the one of a service. */
  pageOf?: ((service: string) => string | undefined) | undefined
}
const rulesOf = ({ rules }: OAuthRules, address: string | URL): FetchRules | undefined => (typeof rules === 'function' ? rules(new URL(address)) : rules)

/** The `fetch` of a sign-in: under the rules for addresses that customers give. */
export const guarded =
  (options: OAuthRules, signal: AbortSignal) =>
  async (url: string | URL, init: RequestInit = {}): Promise<Response> => {
    const rules = rulesOf(options, url)
    const res = await safeFetch(String(url), {
      out: 'sources',
      ...rules,
      method: (init.method ?? 'GET') as 'GET' | 'POST',
      headers: Object.fromEntries(new Headers(init.headers)),
      ...(init.body == null ? {} : { body: init.body instanceof URLSearchParams ? init.body.toString() : String(init.body) }),
      maxBytes: ANSWER_BYTES,
      timeoutMs: rules?.timeoutMs ?? CALL_MS,
      signal,
    })
    return new Response(res.status === 204 || res.status === 304 ? null : (res.body as Uint8Array<ArrayBuffer>), { status: res.status, headers: res.headers })
  }

const noSignIn = () => new ConnectionProblem('sign_in_unknown', 'This MCP server does not say where people sign in.')
const isAddress = (address: unknown, development?: string, isDevelopment?: (url: URL) => boolean): address is string => {
  if (typeof address !== 'string') return false
  const url = URL.parse(address)
  if (!url || url.username || url.password) return false
  return url.protocol === 'https:' || (development !== undefined && url.origin === new URL(development).origin) || isDevelopment?.(url) === true
}

/** What the server answers to a call without a token: a refusal may say where to look, and which rights to ask for. */
async function refusalOf(address: string, options: OAuthRules, signal: AbortSignal): Promise<ReturnType<typeof extractWWWAuthenticateParams>> {
  const rules = rulesOf(options, address)
  const res = await safeFetch(address, {
    out: 'sources',
    ...rules,
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: HELLO,
    readBody: false,
    timeoutMs: rules?.timeoutMs ?? CALL_MS,
    signal,
  }).catch((err: unknown) => {
    throw problemOf(err)
  })
  if (res.status === 404 || res.status === 405) throw new ConnectionProblem('not_mcp', 'There is no MCP server at this address.')
  return extractWWWAuthenticateParams(new Response(null, { status: 401, headers: res.headers }))
}

/** Asks the server where its people sign in, and how. */
export async function findSignIn(address: string, options: OAuthRules, signal: AbortSignal): Promise<SystemSignIn> {
  const refusal = await refusalOf(address, options, signal)
  const found = await discoverOAuthServerInfo(address, {
    fetchFn: guarded(options, signal),
    ...(refusal.resourceMetadataUrl ? { resourceMetadataUrl: refusal.resourceMetadataUrl } : {}),
  }).catch((err: unknown) => {
    // what is no answer of a sign-in, or none that can be read
    const problem = asProblem(err)
    throw problem.code === 'unreachable' && !signal.aborted ? noSignIn() : problem
  })
  const { authorizationServerUrl: server, authorizationServerMetadata: said, resourceMetadata } = found
  if (!said || !isAddress(said.authorization_endpoint, options.development, options.isDevelopment) || !isAddress(said.token_endpoint, undefined, options.isDevelopment) || !said.response_types_supported.includes('code')) throw noSignIn()
  if (!said.code_challenge_methods_supported?.includes('S256')) throw new ConnectionProblem('sign_in_unknown', 'The place where people sign in does not protect a sign-in as MCP asks for (PKCE with S256).')
  // the token is for the server that was entered, and for none that another address speaks of
  const resource = resourceMetadata?.resource
  if (resource && new URL(resource).origin !== new URL(address).origin) throw new ConnectionProblem('sign_in_unknown', 'The place where people sign in belongs to another address than this one.')
  // an identity provider names it too, although OpenID Connect does not
  const revocation = (said as { revocation_endpoint?: unknown }).revocation_endpoint
  const about = (said as { userinfo_endpoint?: unknown }).userinfo_endpoint
  const scope = refusal.scope ?? resourceMetadata?.scopes_supported?.join(' ')
  return {
    server,
    metadata: {
      issuer: said.issuer,
      authorization_endpoint: said.authorization_endpoint,
      token_endpoint: said.token_endpoint,
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
      ...(isAddress(said.registration_endpoint, undefined, options.isDevelopment) ? { registration_endpoint: said.registration_endpoint } : {}),
      ...(isAddress(revocation, undefined, options.isDevelopment) ? { revocation_endpoint: revocation } : {}),
      ...(isAddress(about, undefined, options.isDevelopment) ? { userinfo_endpoint: about } : {}),
      ...(said.token_endpoint_auth_methods_supported ? { token_endpoint_auth_methods_supported: said.token_endpoint_auth_methods_supported } : {}),
    },
    ...(scope ? { scope } : {}),
    resource: resource ?? address,
  }
}

/** Makes Nexgile known at the place where people sign in; `client_needed` when that takes a person there. */
export async function registerThere(signIn: SystemSignIn, redirect: string, options: OAuthRules, signal: AbortSignal): Promise<SystemClient> {
  const needed = () => new ConnectionProblem('client_needed', 'The place where people sign in does not let Nexgile register itself.')
  if (!signIn.metadata.registration_endpoint) throw needed()
  try {
    const made = await registerClient(signIn.server, {
      metadata: metadataOf(signIn),
      clientMetadata: {
        client_name: CLIENT_NAME,
        redirect_uris: [redirect],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: signIn.metadata.token_endpoint_auth_methods_supported?.includes('none') === false ? 'client_secret_basic' : 'none',
      },
      ...(signIn.scope ? { scope: signIn.scope } : {}),
      fetchFn: guarded(options, signal),
    })
    return { clientId: made.client_id, ...(made.client_secret ? { clientSecret: made.client_secret } : {}), ...(made.token_endpoint_auth_method ? { method: made.token_endpoint_auth_method } : {}), redirect }
  } catch (err) {
    if (err instanceof OAuthError) throw needed()
    throw asProblem(err)
  }
}

/** So many addresses of before are remembered. */
const MOST_BEFORE = 4
/**
 * A client that Nexgile registered itself, when Nexgile has another address now: the place sends nobody back to an address that it does not know, so no person could sign in there any more. Nexgile registers
 * itself once more, and what it was known as stays for the people who have signed in. Null: the client is good as it is.
 */
export async function registerAgain(signIn: SystemSignIn, client: SystemClient, redirect: string, options: OAuthRules, signal: AbortSignal): Promise<SystemClient | null> {
  if (client.redirect === redirect) return null
  try {
    const { before = [], ...was } = client
    return { ...(await registerThere(signIn, redirect, options, signal)), before: [was, ...before].slice(0, MOST_BEFORE) }
  } catch (err) {
    // it is older than the field, so it may well be known with this address
    if (client.redirect === undefined && err instanceof ConnectionProblem) return null
    throw err
  }
}

/** The client that got these tokens. Those without a name of it are from when there was one client, the oldest. */
export function clientOfTokens(client: SystemClient, got: string | undefined): SystemClient {
  const all = [client, ...(client.before ?? [])]
  return got === undefined ? all.at(-1)! : (all.find(({ clientId }) => clientId === got) ?? client)
}

/** The address that the person's browser opens, and the secret that proves later that it was us who asked. */
export async function beginSignIn(signIn: SystemSignIn, client: SystemClient, given: { redirect: string; state: string }): Promise<{ url: string; verifier: string }> {
  const { authorizationUrl, codeVerifier } = await startAuthorization(signIn.server, {
    metadata: metadataOf(signIn),
    clientInformation: clientOf(client),
    redirectUrl: given.redirect,
    state: given.state,
    ...(signIn.scope ? { scope: signIn.scope } : {}),
    ...(signIn.resource ? { resource: new URL(signIn.resource) } : {}),
  })
  for (const [name, value] of Object.entries(signIn.asks ?? {})) {
    if (value === null) authorizationUrl.searchParams.delete(name)
    else authorizationUrl.searchParams.set(name, value)
  }
  return { url: authorizationUrl.href, verifier: codeVerifier }
}

/** Whether the place knows the client that somebody entered, without a person there: it looks at that before it looks at a code, and this is none. */
export async function requireKnown(signIn: SystemSignIn, client: SystemClient, redirect: string, now: number, options: OAuthRules, signal: AbortSignal): Promise<void> {
  await endSignIn(signIn, client, { code: 'is-this-client-known', verifier: 'a'.repeat(43), redirect }, now, options, signal).catch((err: unknown) => {
    if (!(err instanceof ConnectionProblem) || err.code !== 'credential_expired') throw err
  })
}

/** The person's tokens for the code that came back. */
export async function endSignIn(signIn: SystemSignIn, client: SystemClient, given: { code: string; verifier: string; redirect: string }, now: number, options: OAuthRules, signal: AbortSignal): Promise<NewTokens> {
  try {
    const tokens = await exchangeAuthorization(signIn.server, {
      metadata: metadataOf(signIn),
      clientInformation: clientOf(client),
      authorizationCode: given.code,
      codeVerifier: given.verifier,
      redirectUri: given.redirect,
      ...(signIn.resource ? { resource: new URL(signIn.resource) } : {}),
      fetchFn: guarded(options, signal),
    })
    return { ...tokensOf(tokens, null, now), client: client.clientId, scope: tokens.scope ?? null, idToken: tokens.id_token ?? null }
  } catch (err) {
    throw asProblem(err)
  }
}

/** New tokens; `credential_expired` when the person has to sign in again. */
export async function renewTokens(signIn: SystemSignIn, client: SystemClient, refresh: string, now: number, options: OAuthRules, signal: AbortSignal): Promise<PersonTokens> {
  try {
    const tokens = await refreshAuthorization(signIn.server, {
      metadata: metadataOf(signIn),
      clientInformation: clientOf(client),
      refreshToken: refresh,
      ...(signIn.resource ? { resource: new URL(signIn.resource) } : {}),
      fetchFn: guarded(options, signal),
    })
    return { ...tokensOf(tokens, refresh, now), client: client.clientId }
  } catch (err) {
    throw asProblem(err)
  }
}

/** Tells the place that the sign-in is over (RFC 7009), where it takes that. It never fails: what we had is forgotten here already. */
export async function giveBack(signIn: SystemSignIn, client: SystemClient, tokens: PersonTokens, options: OAuthRules, signal: AbortSignal): Promise<boolean> {
  const address = signIn.metadata.revocation_endpoint
  if (!address) return false
  const information = clientOf(client)
  const body = new URLSearchParams({ token: tokens.refresh ?? tokens.access, token_type_hint: tokens.refresh ? 'refresh_token' : 'access_token' })
  const headers = new Headers({ 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' })
  const method = selectClientAuthMethod(information, signIn.metadata.token_endpoint_auth_methods_supported ?? [])
  if (method === 'client_secret_basic') headers.set('authorization', `Basic ${btoa(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret ?? '')}`)}`)
  else {
    body.set('client_id', client.clientId)
    if (method === 'client_secret_post' && client.clientSecret) body.set('client_secret', client.clientSecret)
  }
  return guarded(options, signal)(address, { method: 'POST', headers, body }).then(
    (res) => res.ok,
    () => false,
  )
}

const metadataOf = (signIn: SystemSignIn): AuthorizationServerMetadata => signIn.metadata as AuthorizationServerMetadata
const clientOf = ({ clientId, clientSecret, method }: SystemClient): OAuthClientInformationMixed =>
  ({ client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}), ...(method ? { token_endpoint_auth_method: method } : {}) }) as OAuthClientInformationMixed

const tokensOf = (tokens: OAuthTokens, before: string | null, now: number): PersonTokens => ({
  access: tokens.access_token,
  refresh: tokens.refresh_token ?? before,
  expiresAt: tokens.expires_in === undefined ? null : new Date(now + tokens.expires_in * 1000),
})

/** What the place refuses is about the person's sign-in, except when it does not know us (any more). */
function asProblem(err: unknown): ConnectionProblem {
  if (err instanceof OAuthError) {
    if (err.errorCode === 'server_error' || err.errorCode === 'temporarily_unavailable' || err.errorCode === 'too_many_requests') return new ConnectionProblem('unreachable', 'The place where people sign in did not answer.')
    if (err.errorCode === 'invalid_client' || err.errorCode === 'unauthorized_client') return new ClientRefused()
    return new ConnectionProblem('credential_expired', 'The sign-in is not valid any more.')
  }
  try {
    return problemOf(err)
  } catch {
    return new ConnectionProblem('unreachable', 'The place where people sign in gave an answer that cannot be read.')
  }
}
