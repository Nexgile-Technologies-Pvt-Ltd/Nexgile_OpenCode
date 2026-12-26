/**
 * OpenID Connect client for the optional Nexgile account (#82).
 *
 * Authorization Code flow with PKCE (RFC 7636) for a native app (RFC 8252): the system
 * browser opens the account server's sign-in page and redirects back to a loopback callback.
 * The ID token is verified against the issuer's JWKS (signature, issuer, audience, expiry,
 * nonce) before anything from it is trusted.
 */

import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'
import type { NexgileAccountProfile, NexgileLicense, NexgileLicenseStatus } from '@nexgile/shared/account/types'

export const DEFAULT_ACCOUNT_ISSUER = 'https://accounts.nexgile.com'
export const DEFAULT_ACCOUNT_CLIENT_ID = 'nexgile-desktop'
export const ACCOUNT_SCOPES = ['openid', 'profile', 'email', 'offline_access']

export interface AccountServerConfig {
  issuer: string
  clientId: string
  issuerFromEnvironment: boolean
}

/** NEXGILE_ACCOUNT_ISSUER and NEXGILE_ACCOUNT_CLIENT_ID override the defaults (e.g. a self-hosted account server). */
export function resolveAccountServer(env: Record<string, string | undefined> = process.env): AccountServerConfig {
  const fromEnv = env.NEXGILE_ACCOUNT_ISSUER?.trim()
  return {
    issuer: normalizeIssuer(fromEnv || DEFAULT_ACCOUNT_ISSUER),
    clientId: env.NEXGILE_ACCOUNT_CLIENT_ID?.trim() || DEFAULT_ACCOUNT_CLIENT_ID,
    issuerFromEnvironment: !!fromEnv,
  }
}

export function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, '')
}

/** Account servers must use HTTPS; plain HTTP is allowed only on this machine (local testing). */
export function assertSecureUrl(value: string, what: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${what} is not a valid URL: ${value}`)
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error(`${what} must use https: ${value}`)
  }
  return url
}

export interface OidcDiscovery {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  jwks_uri: string
  userinfo_endpoint?: string
  revocation_endpoint?: string
  /** RP-initiated logout (OpenID Connect RP-Initiated Logout 1.0), when the server offers it. */
  end_session_endpoint?: string
  scopes_supported?: string[]
  /** Nexgile extension: where the signed-in account's license is read. */
  nexgile_license_endpoint?: string
}

export interface TokenResponse {
  access_token: string
  token_type?: string
  expires_in?: number
  refresh_token?: string
  id_token?: string
  scope?: string
}

export class OidcError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) {
    super(message)
    this.name = 'OidcError'
  }
}

type FetchFn = typeof fetch

const REQUEST_TIMEOUT_MS = 15_000

async function request(fetchFn: FetchFn, url: string, init: RequestInit = {}): Promise<Response> {
  return fetchFn(url, { ...init, signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
}

async function readJson(res: Response, what: string): Promise<Record<string, unknown>> {
  const text = await res.text()
  let body: unknown
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    throw new OidcError(`${what}: the account server sent an invalid response (HTTP ${res.status})`, undefined, res.status)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new OidcError(`${what}: the account server sent an invalid response (HTTP ${res.status})`, undefined, res.status)
  }
  const obj = body as Record<string, unknown>
  if (!res.ok) {
    const code = typeof obj.error === 'string' ? obj.error : undefined
    const description = typeof obj.error_description === 'string' ? obj.error_description : undefined
    throw new OidcError(`${what} failed: ${description ?? code ?? `HTTP ${res.status}`}`, code, res.status)
  }
  return obj
}

export async function discover(issuer: string, fetchFn: FetchFn = fetch): Promise<OidcDiscovery> {
  const base = normalizeIssuer(assertSecureUrl(issuer, 'The account server').toString())
  const res = await request(fetchFn, `${base}/.well-known/openid-configuration`)
  const doc = await readJson(res, 'Account server discovery')
  for (const key of ['issuer', 'authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) {
    if (typeof doc[key] !== 'string' || !doc[key]) {
      throw new OidcError(`Account server discovery is missing ${key}`)
    }
  }
  if (normalizeIssuer(doc.issuer as string) !== base) {
    throw new OidcError(`Account server discovery names a different issuer (${String(doc.issuer)})`)
  }
  for (const key of ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'userinfo_endpoint', 'revocation_endpoint', 'end_session_endpoint', 'nexgile_license_endpoint'] as const) {
    if (typeof doc[key] === 'string') assertSecureUrl(doc[key] as string, key)
  }
  return doc as unknown as OidcDiscovery
}

export function buildAuthorizationUrl(input: {
  discovery: OidcDiscovery
  clientId: string
  redirectUri: string
  state: string
  nonce: string
  codeChallenge: string
  /** Scopes to ask for; `ACCOUNT_SCOPES` when not given. */
  scopes?: readonly string[]
  /** OIDC `prompt`, for example `login` to make the person sign in again. */
  prompt?: string
  /** OIDC `login_hint`: the email address (or other hint) the sign-in page starts with. */
  loginHint?: string
  /** OIDC `max_age` in seconds: with it the ID token has to say when the person signed in (`auth_time`). */
  maxAge?: number
}): string {
  const url = new URL(input.discovery.authorization_endpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', input.clientId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('scope', (input.scopes ?? ACCOUNT_SCOPES).join(' '))
  url.searchParams.set('state', input.state)
  url.searchParams.set('nonce', input.nonce)
  url.searchParams.set('code_challenge', input.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  if (input.prompt) url.searchParams.set('prompt', input.prompt)
  if (input.loginHint) url.searchParams.set('login_hint', input.loginHint)
  if (input.maxAge !== undefined) url.searchParams.set('max_age', String(input.maxAge))
  return url.toString()
}

function parseTokenResponse(body: Record<string, unknown>, what: string): TokenResponse {
  if (typeof body.access_token !== 'string' || !body.access_token) {
    throw new OidcError(`${what}: no access token in the response`)
  }
  return {
    access_token: body.access_token,
    token_type: typeof body.token_type === 'string' ? body.token_type : undefined,
    expires_in: typeof body.expires_in === 'number' ? body.expires_in : undefined,
    refresh_token: typeof body.refresh_token === 'string' ? body.refresh_token : undefined,
    id_token: typeof body.id_token === 'string' ? body.id_token : undefined,
    scope: typeof body.scope === 'string' ? body.scope : undefined,
  }
}

/**
 * The client's credentials for a token or revocation request. A public client (the desktop app) sends `client_id`
 * in the form; a confidential client (a server) sends `client_id` and `client_secret` as HTTP Basic
 * (`client_secret_basic`, RFC 6749 section 2.3.1, each part form-encoded) and leaves `client_id` out of the form.
 */
function clientAuth(clientId: string, clientSecret: string | undefined): { form: Record<string, string>; headers: Record<string, string> } {
  if (clientSecret === undefined) return { form: { client_id: clientId }, headers: {} }
  const encode = (value: string) => encodeURIComponent(value).replace(/%20/g, '+')
  const basic = Buffer.from(`${encode(clientId)}:${encode(clientSecret)}`, 'utf8').toString('base64')
  return { form: {}, headers: { authorization: `Basic ${basic}` } }
}

async function postForm(fetchFn: FetchFn, url: string, params: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> {
  return request(fetchFn, url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', ...headers },
    body: new URLSearchParams(params).toString(),
  })
}

export async function exchangeCode(input: {
  discovery: OidcDiscovery
  clientId: string
  /** Confidential clients only: sent as HTTP Basic (`client_secret_basic`). */
  clientSecret?: string
  code: string
  redirectUri: string
  codeVerifier: string
}, fetchFn: FetchFn = fetch): Promise<TokenResponse> {
  const auth = clientAuth(input.clientId, input.clientSecret)
  const res = await postForm(fetchFn, input.discovery.token_endpoint, {
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    ...auth.form,
    code_verifier: input.codeVerifier,
  }, auth.headers)
  return parseTokenResponse(await readJson(res, 'Sign-in'), 'Sign-in')
}

export async function refreshTokens(input: {
  discovery: OidcDiscovery
  clientId: string
  /** Confidential clients only: sent as HTTP Basic (`client_secret_basic`). */
  clientSecret?: string
  refreshToken: string
}, fetchFn: FetchFn = fetch): Promise<TokenResponse> {
  const auth = clientAuth(input.clientId, input.clientSecret)
  const res = await postForm(fetchFn, input.discovery.token_endpoint, {
    grant_type: 'refresh_token',
    refresh_token: input.refreshToken,
    ...auth.form,
  }, auth.headers)
  return parseTokenResponse(await readJson(res, 'Token refresh'), 'Token refresh')
}

/** RFC 7009 revocation; best effort (sign-out goes ahead when it fails). */
export async function revokeToken(input: {
  discovery: OidcDiscovery
  clientId: string
  /** Confidential clients only: sent as HTTP Basic (`client_secret_basic`). */
  clientSecret?: string
  token: string
  tokenTypeHint: 'refresh_token' | 'access_token'
}, fetchFn: FetchFn = fetch): Promise<boolean> {
  if (!input.discovery.revocation_endpoint) return false
  try {
    const auth = clientAuth(input.clientId, input.clientSecret)
    const res = await postForm(fetchFn, input.discovery.revocation_endpoint, {
      token: input.token,
      token_type_hint: input.tokenTypeHint,
      ...auth.form,
    }, auth.headers)
    return res.ok
  } catch {
    return false
  }
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

/** Verifies signature, issuer, audience, expiry and (when given) nonce. */
export async function verifyIdToken(idToken: string, input: {
  discovery: OidcDiscovery
  clientId: string
  nonce?: string
}): Promise<JWTPayload> {
  let jwks = jwksCache.get(input.discovery.jwks_uri)
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(input.discovery.jwks_uri))
    jwksCache.set(input.discovery.jwks_uri, jwks)
  }
  let payload: JWTPayload
  try {
    ({ payload } = await jwtVerify(idToken, jwks, {
      issuer: input.discovery.issuer,
      audience: input.clientId,
      clockTolerance: 60,
    }))
  } catch (error) {
    throw new OidcError(`The account server's ID token is not valid: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (input.nonce !== undefined && payload.nonce !== input.nonce) {
    throw new OidcError("The account server's ID token does not match this sign-in (nonce)")
  }
  if (typeof payload.sub !== 'string' || !payload.sub) {
    throw new OidcError("The account server's ID token has no subject")
  }
  return payload
}

async function getWithBearer(fetchFn: FetchFn, url: string, accessToken: string, what: string): Promise<Record<string, unknown>> {
  const res = await request(fetchFn, url, { headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' } })
  return readJson(res, what)
}

export async function fetchUserInfo(discovery: OidcDiscovery, accessToken: string, fetchFn: FetchFn = fetch): Promise<Record<string, unknown> | undefined> {
  if (!discovery.userinfo_endpoint) return undefined
  return getWithBearer(fetchFn, discovery.userinfo_endpoint, accessToken, 'Account details')
}

export async function fetchLicense(discovery: OidcDiscovery, accessToken: string, fetchFn: FetchFn = fetch): Promise<NexgileLicense | undefined> {
  if (!discovery.nexgile_license_endpoint) return undefined
  const body = await getWithBearer(fetchFn, discovery.nexgile_license_endpoint, accessToken, 'License check')
  return parseLicense(body, 'license_endpoint')
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

/** Profile from verified ID token claims, completed by userinfo (whose `sub` must match). */
export function profileFromClaims(claims: Record<string, unknown>, userInfo?: Record<string, unknown>): NexgileAccountProfile {
  const sub = str(claims.sub)!
  const info = userInfo && userInfo.sub === sub ? userInfo : {}
  const merged = { ...info, ...claims } as Record<string, unknown>
  const org = merged.nexgile_org && typeof merged.nexgile_org === 'object' ? merged.nexgile_org as Record<string, unknown> : undefined
  const orgId = str(org?.id) ?? str(merged.org_id)
  const orgName = str(org?.name) ?? str(merged.org_name)
  return {
    id: sub,
    ...(str(merged.email) ? { email: str(merged.email) } : {}),
    ...(typeof merged.email_verified === 'boolean' ? { emailVerified: merged.email_verified } : {}),
    ...(str(merged.name) ? { name: str(merged.name) } : {}),
    ...(orgId || orgName ? { organization: { ...(orgId ? { id: orgId } : {}), ...(orgName ? { name: orgName } : {}) } } : {}),
  }
}

const LICENSE_STATUSES: NexgileLicenseStatus[] = ['active', 'trial', 'expired', 'none']

/**
 * License from the license endpoint's body, or from the ID token's `nexgile_license` claim.
 * Accepts snake_case or camelCase; an end date in the past always reads as expired.
 */
export function parseLicense(raw: unknown, source: NexgileLicense['source'], now = Date.now()): NexgileLicense | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  const rawStatus = str(obj.status)?.toLowerCase()
  let status: NexgileLicenseStatus = LICENSE_STATUSES.includes(rawStatus as NexgileLicenseStatus) ? rawStatus as NexgileLicenseStatus : 'none'
  let expiresAt: string | undefined
  const rawExpiry = obj.expires_at ?? obj.expiresAt
  if (typeof rawExpiry === 'number') expiresAt = new Date(rawExpiry < 1e12 ? rawExpiry * 1000 : rawExpiry).toISOString()
  else if (typeof rawExpiry === 'string' && !Number.isNaN(Date.parse(rawExpiry))) expiresAt = new Date(rawExpiry).toISOString()
  if (expiresAt && Date.parse(expiresAt) < now && (status === 'active' || status === 'trial')) status = 'expired'
  const seats = typeof obj.seats === 'number' && Number.isFinite(obj.seats) ? obj.seats : undefined
  const features = Array.isArray(obj.features) ? obj.features.filter((f): f is string => typeof f === 'string') : undefined
  return {
    status,
    source,
    ...(str(obj.plan) ? { plan: str(obj.plan) } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    ...(seats !== undefined ? { seats } : {}),
    ...(features?.length ? { features } : {}),
  }
}
