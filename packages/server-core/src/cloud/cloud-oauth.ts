/**
 * OAuth with Nexgile Cloud's authorization server for the desktop app's cloud account (HND-03, issue #435, step 3),
 * modelled on `account/oidc.ts` but for HND-06's OAuth 2.1 server (`docs/cloud/oauth.md`), not OpenID Connect: no
 * nonce or ID token, `resource` indicators (RFC 8707), `iss` in the authorization answer (RFC 9207) and revocation
 * (RFC 7009).
 *
 * The first-party client `nexgile-desktop-cloud` may ask for several resources at once: the authorize request names
 * both `<address>/api` and `<address>/mcp`, so the person sees one consent page; the code exchange takes `/api`, and a
 * refresh moves the family between the two (`refreshCloudToken({ resource })`).
 *
 * Pure: `fetch` is passed in, nothing is stored here. Errors are `CloudOAuthError` (an answer from the server, with
 * its OAuth `error` code and HTTP status) or what `fetch` threw (the server could not be reached).
 */
import { timingSafeEqual } from 'node:crypto'
import { NEXGILE_CLOUD_MAP_SCOPES, NEXGILE_CLOUD_SCOPES, NEXGILE_CLOUD_THREAD_SCOPES, NEXGILE_DESKTOP_CLOUD_CLIENT_ID, cloudApiResource, cloudGatewayResource, cloudMcpResource } from '@nexgile/shared/cloud/config'

export interface CloudAuthorizationServer {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  revocation_endpoint?: string
  registration_endpoint?: string
  /** Signing in with a code (RFC 8628, CLI-1); absent where it is turned off */
  device_authorization_endpoint?: string
  authorization_response_iss_parameter_supported?: boolean
}

export interface CloudTokenResponse {
  access_token: string
  token_type?: string
  expires_in?: number
  refresh_token?: string
  scope?: string
}

export class CloudOAuthError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) {
    super(message)
    this.name = 'CloudOAuthError'
  }
}

type FetchFn = typeof fetch

const REQUEST_TIMEOUT_MS = 15_000

function request(fetchFn: FetchFn, url: string, init: RequestInit = {}): Promise<Response> {
  return fetchFn(url, { ...init, signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
}

async function readJson(res: Response, what: string): Promise<Record<string, unknown>> {
  const text = await res.text()
  let body: unknown
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    throw new CloudOAuthError(`${what}: Nexgile Cloud sent an invalid answer (HTTP ${res.status})`, undefined, res.status)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new CloudOAuthError(`${what}: Nexgile Cloud sent an invalid answer (HTTP ${res.status})`, undefined, res.status)
  }
  const obj = body as Record<string, unknown>
  if (!res.ok) {
    const code = typeof obj.error === 'string' ? obj.error : undefined
    const description = typeof obj.error_description === 'string' ? obj.error_description : undefined
    throw new CloudOAuthError(`${what} failed: ${description ?? code ?? `HTTP ${res.status}`}`, code, res.status)
  }
  return obj
}

function trimSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

/**
 * Reads `<address>/.well-known/oauth-authorization-server` (HND-06 step 3). The issuer must be the address (HND-06's
 * issuer is PLATFORM_PUBLIC_URL, the address people use), so a document that names another issuer is refused.
 */
export async function discoverCloud(address: string, fetchFn: FetchFn = fetch): Promise<CloudAuthorizationServer> {
  const base = trimSlash(address)
  const res = await request(fetchFn, `${base}/.well-known/oauth-authorization-server`, { headers: { accept: 'application/json' } })
  const doc = await readJson(res, 'Nexgile Cloud discovery')
  for (const key of ['issuer', 'authorization_endpoint', 'token_endpoint'] as const) {
    if (typeof doc[key] !== 'string' || !doc[key]) throw new CloudOAuthError(`Nexgile Cloud discovery is missing ${key}`)
  }
  if (trimSlash(doc.issuer as string) !== base) {
    throw new CloudOAuthError(`Nexgile Cloud discovery names a different issuer (${String(doc.issuer)})`)
  }
  return {
    issuer: doc.issuer as string,
    authorization_endpoint: doc.authorization_endpoint as string,
    token_endpoint: doc.token_endpoint as string,
    ...(typeof doc.revocation_endpoint === 'string' ? { revocation_endpoint: doc.revocation_endpoint } : {}),
    ...(typeof doc.registration_endpoint === 'string' ? { registration_endpoint: doc.registration_endpoint } : {}),
    ...(typeof doc.device_authorization_endpoint === 'string' ? { device_authorization_endpoint: doc.device_authorization_endpoint } : {}),
    ...(doc.authorization_response_iss_parameter_supported === true ? { authorization_response_iss_parameter_supported: true } : {}),
  }
}

/** What one cloud has for our programs and another one not: threads (CLI-2), and questions to the company map (USE-2). */
const PART_SCOPES = { threads: NEXGILE_CLOUD_THREAD_SCOPES, map: NEXGILE_CLOUD_MAP_SCOPES } as const
export type CloudPart = keyof typeof PART_SCOPES
const PARTS = Object.keys(PART_SCOPES) as CloudPart[]

/** Which parts a list of scopes covers whole. */
export const cloudPartsIn = (scopes: readonly unknown[]): CloudPart[] => PARTS.filter((part) => PART_SCOPES[part].every((scope) => scopes.includes(scope)))

/**
 * Which parts the cloud lets our programs work with: its document of `<address>/api` (RFC 9728) names all scopes of each. One that has no such document
 * has none.
 */
export async function discoverCloudParts(address: string, fetchFn: FetchFn = fetch): Promise<CloudPart[]> {
  const res = await request(fetchFn, `${trimSlash(address)}/.well-known/oauth-protected-resource/api`, { headers: { accept: 'application/json' } })
  if (res.status >= 500) throw new Error(`HTTP ${res.status}`)
  const { scopes_supported: scopes } = await readJson(res, 'Nexgile Cloud discovery').catch((): Record<string, unknown> => ({}))
  return Array.isArray(scopes) ? cloudPartsIn(scopes) : []
}

/** What a sign-in asks for. */
const scopesOf = (parts: readonly CloudPart[] = []): string => [...NEXGILE_CLOUD_SCOPES, ...parts.flatMap((part): readonly string[] => PART_SCOPES[part])].join(' ')

/**
 * The authorize address: code flow with PKCE S256, the first-party client, both scopes, and the two resources
 * `<address>/api` and `<address>/mcp` (HND-06 step 6 lets a first-party client name several).
 */
export function buildCloudAuthorizationUrl(input: {
  metadata: CloudAuthorizationServer
  address: string
  redirectUri: string
  state: string
  codeChallenge: string
  clientId?: string
  /** Also the scopes of these (`discoverCloudParts`). */
  parts?: readonly CloudPart[]
}): string {
  const url = new URL(input.metadata.authorization_endpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', input.clientId ?? NEXGILE_DESKTOP_CLOUD_CLIENT_ID)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('scope', scopesOf(input.parts))
  url.searchParams.set('state', input.state)
  url.searchParams.set('code_challenge', input.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.append('resource', cloudApiResource(input.address))
  url.searchParams.append('resource', cloudMcpResource(input.address))
  url.searchParams.append('resource', cloudGatewayResource(input.address))
  return url.toString()
}

/** Equal strings, compared in constant time (a `state` from the browser against the one this sign-in made). */
export function sameSecret(a: string | undefined, b: string): boolean {
  if (typeof a !== 'string') return false
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Why a callback answer was refused (no code is exchanged for any of these). */
export type CloudCallbackProblem = 'state' | 'issuer' | 'denied' | 'error' | 'no_code'

/**
 * Checks the loopback callback's query (HND-03 step 14): the `state` this sign-in generated (constant time), and an
 * `iss` equal to the discovered issuer when present (RFC 9207; HND-06 always sends it, so a missing one is refused
 * too when the server says it supports the parameter). Gives the code, or the problem.
 */
export function checkCloudCallback(
  query: Record<string, string>,
  expected: { state: string; issuer: string; issRequired: boolean },
): { ok: true; code: string } | { ok: false; problem: CloudCallbackProblem; detail?: string } {
  if (!sameSecret(query.state, expected.state)) return { ok: false, problem: 'state' }
  const iss = query.iss
  if (iss !== undefined ? trimSlash(iss) !== trimSlash(expected.issuer) : expected.issRequired) return { ok: false, problem: 'issuer' }
  if (query.error) {
    return query.error === 'access_denied'
      ? { ok: false, problem: 'denied' }
      : { ok: false, problem: 'error', detail: query.error_description || query.error }
  }
  if (!query.code) return { ok: false, problem: 'no_code' }
  return { ok: true, code: query.code }
}

function tokenFrom(body: Record<string, unknown>, what: string): CloudTokenResponse {
  if (typeof body.access_token !== 'string' || !body.access_token) throw new CloudOAuthError(`${what}: no access token in the answer`)
  return {
    access_token: body.access_token,
    ...(typeof body.token_type === 'string' ? { token_type: body.token_type } : {}),
    ...(typeof body.expires_in === 'number' ? { expires_in: body.expires_in } : {}),
    ...(typeof body.refresh_token === 'string' ? { refresh_token: body.refresh_token } : {}),
    ...(typeof body.scope === 'string' ? { scope: body.scope } : {}),
  }
}

async function postForm(fetchFn: FetchFn, url: string, form: Record<string, string> | [string, string][]): Promise<Response> {
  return request(fetchFn, url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
  })
}

/** Exchanges the code for the family's first tokens, with `resource=<address>/api`. */
export async function exchangeCloudCode(
  input: { metadata: CloudAuthorizationServer; address: string; code: string; redirectUri: string; codeVerifier: string; clientId?: string },
  fetchFn: FetchFn = fetch,
): Promise<CloudTokenResponse> {
  const res = await postForm(fetchFn, input.metadata.token_endpoint, {
    grant_type: 'authorization_code',
    code: input.code,
    client_id: input.clientId ?? NEXGILE_DESKTOP_CLOUD_CLIENT_ID,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
    resource: cloudApiResource(input.address),
  })
  return tokenFrom(await readJson(res, 'Signing in to Nexgile Cloud'), 'Signing in to Nexgile Cloud')
}

const DEVICE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code'

/** The two codes of a sign-in without a browser on this computer (RFC 8628 §3.2). */
export interface CloudDeviceCode {
  deviceCode: string
  /** What the person types at `page`, or finds typed already at `pageWithCode` */
  userCode: string
  page: string
  pageWithCode: string
  expiresInSeconds: number
  intervalSeconds: number
}

/** Asks for the codes, for the same scopes and resources as a sign-in in the browser. */
export async function requestCloudDeviceCode(input: { metadata: CloudAuthorizationServer; address: string; parts?: readonly CloudPart[] }, fetchFn: FetchFn = fetch): Promise<CloudDeviceCode> {
  const { metadata, address } = input
  if (!metadata.device_authorization_endpoint) throw new CloudOAuthError('Nexgile Cloud offers no sign-in with a code here.', 'unauthorized_client')
  const what = 'Signing in with a code'
  const res = await postForm(fetchFn, metadata.device_authorization_endpoint, [
    ['client_id', NEXGILE_DESKTOP_CLOUD_CLIENT_ID],
    ['scope', scopesOf(input.parts)],
    ...[cloudApiResource(address), cloudMcpResource(address), cloudGatewayResource(address)].map((resource): [string, string] => ['resource', resource]),
  ])
  const body = await readJson(res, what)
  const text = (key: string): string => {
    const value = body[key]
    if (typeof value !== 'string' || !value) throw new CloudOAuthError(`${what}: Nexgile Cloud sent no ${key}`)
    return value
  }
  const seconds = (key: string, otherwise: number): number => (typeof body[key] === 'number' && body[key] > 0 ? body[key] : otherwise)
  // Both are shown to a person and the page is opened for them: only a page of the address itself, and only a code that can be typed
  const pageOf = (value: string): string => {
    const url = URL.parse(value)
    if (url?.origin !== new URL(address).origin) throw new CloudOAuthError(`${what}: the page to type the code at is not one of ${address}`)
    return url.href
  }
  const page = pageOf(text('verification_uri'))
  const userCode = text('user_code')
  if (!/^[A-Z0-9-]{4,20}$/i.test(userCode)) throw new CloudOAuthError(`${what}: Nexgile Cloud sent a code that cannot be typed`)
  return {
    deviceCode: text('device_code'),
    userCode,
    page,
    pageWithCode: typeof body.verification_uri_complete === 'string' ? pageOf(body.verification_uri_complete) : page,
    expiresInSeconds: seconds('expires_in', 600),
    intervalSeconds: seconds('interval', 5),
  }
}

/** Asks once whether the person has answered: the family's first tokens, or why there are none yet (RFC 8628 §3.5). */
export async function askForCloudDeviceTokens(
  input: { metadata: CloudAuthorizationServer; address: string; deviceCode: string },
  fetchFn: FetchFn = fetch,
): Promise<{ tokens: CloudTokenResponse } | { wait: 'as_before' | 'longer' }> {
  const res = await postForm(fetchFn, input.metadata.token_endpoint, {
    grant_type: DEVICE_GRANT_TYPE,
    device_code: input.deviceCode,
    client_id: NEXGILE_DESKTOP_CLOUD_CLIENT_ID,
    resource: cloudApiResource(input.address),
  })
  if (res.status === 429 || res.status >= 500) {
    await res.arrayBuffer().catch(() => undefined)
    return { wait: 'longer' }
  }
  try {
    return { tokens: tokenFrom(await readJson(res, 'Signing in to Nexgile Cloud'), 'Signing in to Nexgile Cloud') }
  } catch (error) {
    if (error instanceof CloudOAuthError && error.code === 'authorization_pending') return { wait: 'as_before' }
    if (error instanceof CloudOAuthError && error.code === 'slow_down') return { wait: 'longer' }
    throw error
  }
}

/** Refreshes the family for `resource` (one of the grant's); the refresh token rotates. */
export async function refreshCloudToken(
  input: { metadata: CloudAuthorizationServer; refreshToken: string; resource: string; clientId?: string },
  fetchFn: FetchFn = fetch,
): Promise<CloudTokenResponse> {
  const res = await postForm(fetchFn, input.metadata.token_endpoint, {
    grant_type: 'refresh_token',
    refresh_token: input.refreshToken,
    client_id: input.clientId ?? NEXGILE_DESKTOP_CLOUD_CLIENT_ID,
    resource: input.resource,
  })
  return tokenFrom(await readJson(res, 'Renewing the Nexgile Cloud sign-in'), 'Renewing the Nexgile Cloud sign-in')
}

/**
 * Revokes a token (RFC 7009): a refresh token ends its whole family. The server answers 200 whatever the token was;
 * a server without `revocation_endpoint` is skipped (false).
 */
export async function revokeCloudToken(
  input: { metadata: Pick<CloudAuthorizationServer, 'revocation_endpoint'>; token: string; tokenTypeHint?: 'refresh_token' | 'access_token'; clientId?: string },
  fetchFn: FetchFn = fetch,
): Promise<boolean> {
  if (!input.metadata.revocation_endpoint) return false
  const res = await postForm(fetchFn, input.metadata.revocation_endpoint, {
    token: input.token,
    client_id: input.clientId ?? NEXGILE_DESKTOP_CLOUD_CLIENT_ID,
    ...(input.tokenTypeHint ? { token_type_hint: input.tokenTypeHint } : {}),
  })
  if (!res.ok) await readJson(res, 'Signing out of Nexgile Cloud')
  else await res.arrayBuffer().catch(() => undefined)
  return true
}
