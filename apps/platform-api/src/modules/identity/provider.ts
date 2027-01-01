/**
 * Who a person is, from an identity provider (PLT-03 step 2, decision D4). `OidcIdentityProvider` is the only provider
 * until D4 is decided: the Nexgile account server over OpenID Connect (Authorization Code with PKCE S256), reusing the
 * desktop app's client (`@nexgile/server-core/account/oidc`). PLT-18 adds organisation single sign-on behind the same
 * interface.
 *
 * The server keeps no OIDC access or refresh token: they are dropped once the identity is verified, because the server
 * never calls the account server on the person's behalf. Discovery is cached for an hour, and the last good copy is
 * kept when a refresh fails. Each call to the provider is cut after 15 s (oidc.ts).
 */
import {
  buildAuthorizationUrl,
  discover,
  exchangeCode,
  fetchUserInfo,
  OidcError,
  profileFromClaims,
  verifyIdToken,
  type OidcDiscovery,
} from '@nexgile/server-core/account/oidc'
import type { IdentityConfig } from '../../config.ts'
import { fetchOut } from '../installation/gate.ts'

/** The `provider` of an identity made by a code sent to its address (ADR 0013); the subject is the address, lower case. */
export const EMAIL_PROVIDER_ID = 'email'

export interface VerifiedIdentity {
  /** 'nexgile' */
  provider: string
  /** The ID token's `sub`. */
  subject: string
  email: string | null
  emailVerified: boolean
  name: string | null
  /** From the `org_id`/`org_name` (or `nexgile_org`) claims: a hint only, never a membership (PLT-04). */
  organizationHint: { id?: string; name?: string } | null
  /** The ID token's `auth_time` (when the person last proved who they are), when the provider sends it. */
  authenticatedAt: Date | null
  /**
   * How long before this answer that was, in milliseconds on the provider's own clock (`iat` less `auth_time`, to the
   * second), so no difference of clocks counts; null when the provider does not say. SGN-11 signs with nothing older.
   */
  provedAgoMs?: number | null
}

/** The age of a sign-in at the provider that a token states with its `iat` and `auth_time` (seconds). */
export function provedAgo(claims: { iat?: unknown; auth_time?: unknown }): number | null {
  const { iat, auth_time: at } = claims
  if (typeof iat !== 'number' || typeof at !== 'number' || !Number.isFinite(iat) || !Number.isFinite(at)) return null
  return Math.max(0, iat - at) * 1000
}

export interface BeginSignInInput {
  redirectUri: string
  state: string
  nonce: string
  codeChallenge: string
  prompt?: 'login' | 'select_account'
  loginHint?: string
  /** Ask for a sign-in that is not older than this many seconds, and for its time (OIDC `max_age`). */
  maxAge?: number
}

export interface CompleteSignInInput {
  code: string
  redirectUri: string
  codeVerifier: string
  nonce: string
}

export interface IdentityProvider {
  readonly id: string
  beginSignIn(input: BeginSignInInput): Promise<{ authorizationUrl: string }>
  completeSignIn(input: CompleteSignInInput): Promise<VerifiedIdentity>
  endSessionUrl?(input: { postLogoutRedirectUri: string }): Promise<string | null>
}

/** The provider cannot be reached, or answered with a server error: `/sign-in?error=provider_unavailable`. */
export class ProviderUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'ProviderUnavailableError'
  }
}

/** The provider refused the sign-in, or its answer did not verify. `reason` is the audit reason of step 10. */
export class IdentityRejectedError extends Error {
  constructor(
    readonly reason: 'token_invalid' | 'provider_error' | 'attribute_missing',
    message: string,
    /** The provider's OAuth error code (for example `invalid_grant`), safe to log. */
    readonly providerCode?: string,
  ) {
    super(message)
    this.name = 'IdentityRejectedError'
  }
}

export const DISCOVERY_CACHE_MS = 3_600_000

/** The scopes the web app asks for: no `offline_access`, since no refresh token is kept. */
export const WEB_SCOPES = ['openid', 'profile', 'email'] as const

export interface OidcIdentityProviderOptions {
  fetch?: typeof fetch
  now?: () => number
}

type FetchFn = typeof fetch

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

export class OidcIdentityProvider implements IdentityProvider {
  readonly id = 'nexgile'
  private cached: { doc: OidcDiscovery; at: number } | null = null
  private inflight: Promise<OidcDiscovery> | null = null
  private readonly fetchFn: FetchFn
  private readonly now: () => number

  constructor(
    private readonly config: Pick<IdentityConfig, 'issuer' | 'clientId' | 'clientSecret'> & { clientId: string },
    options: OidcIdentityProviderOptions = {},
  ) {
    // Looked up on each call, so a fetch replaced after startup (tests) is used.
    this.fetchFn = options.fetch ?? (fetchOut('sign_in') as FetchFn)
    this.now = options.now ?? Date.now
  }

  /** Discovery, cached for an hour; on a failed refresh the last good copy is used. */
  async discovery(): Promise<OidcDiscovery> {
    const now = this.now()
    if (this.cached && now - this.cached.at < DISCOVERY_CACHE_MS) return this.cached.doc
    this.inflight ??= (async () => {
      try {
        const doc = await discover(this.config.issuer, this.fetchFn)
        this.cached = { doc, at: this.now() }
        return doc
      } catch (err) {
        if (this.cached) return this.cached.doc
        throw new ProviderUnavailableError(`The identity provider's discovery failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
      } finally {
        this.inflight = null
      }
    })()
    return this.inflight
  }

  /** True while the last discovery refresh failed and an older copy is in use. */
  get usingStaleDiscovery(): boolean {
    return this.cached !== null && this.now() - this.cached.at >= DISCOVERY_CACHE_MS
  }

  async beginSignIn(input: BeginSignInInput): Promise<{ authorizationUrl: string }> {
    const d = await this.discovery()
    return {
      authorizationUrl: buildAuthorizationUrl({
        discovery: d,
        clientId: this.config.clientId,
        redirectUri: input.redirectUri,
        state: input.state,
        nonce: input.nonce,
        codeChallenge: input.codeChallenge,
        scopes: WEB_SCOPES,
        ...(input.prompt ? { prompt: input.prompt } : {}),
        ...(input.maxAge !== undefined ? { maxAge: input.maxAge } : {}),
        ...(input.loginHint ? { loginHint: input.loginHint } : {}),
      }),
    }
  }

  async completeSignIn(input: CompleteSignInInput): Promise<VerifiedIdentity> {
    const d = await this.discovery()
    let tokens
    try {
      tokens = await exchangeCode(
        {
          discovery: d,
          clientId: this.config.clientId,
          ...(this.config.clientSecret ? { clientSecret: this.config.clientSecret } : {}),
          code: input.code,
          redirectUri: input.redirectUri,
          codeVerifier: input.codeVerifier,
        },
        this.fetchFn,
      )
    } catch (err) {
      if (err instanceof OidcError && err.status !== undefined && err.status >= 400 && err.status < 500) {
        // invalid_grant: the code is unknown, used, expired, or the PKCE verifier does not match.
        throw new IdentityRejectedError(err.code === 'invalid_grant' ? 'token_invalid' : 'provider_error', 'The identity provider refused the code', err.code)
      }
      throw new ProviderUnavailableError(`The identity provider's token endpoint failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
    if (!tokens.id_token) throw new IdentityRejectedError('token_invalid', 'The identity provider sent no ID token')
    let claims: Record<string, unknown>
    try {
      claims = (await verifyIdToken(tokens.id_token, { discovery: d, clientId: this.config.clientId, nonce: input.nonce })) as Record<string, unknown>
    } catch (err) {
      throw new IdentityRejectedError('token_invalid', err instanceof Error ? err.message : 'The ID token is not valid')
    }
    // userinfo only fills what the ID token lacks; a failure there does not stop the sign-in.
    let info: Record<string, unknown> | undefined
    if (!str(claims.email) && d.userinfo_endpoint) {
      info = await fetchUserInfo(d, tokens.access_token, this.fetchFn).catch(() => undefined)
    }
    const profile = profileFromClaims(claims, info)
    // `user_identities.subject` holds at most 255 characters; a longer or empty subject cannot be stored as it is.
    if (!profile.id || profile.id.length > 255) throw new IdentityRejectedError('token_invalid', 'The ID token subject is empty or longer than 255 characters')
    const authTime = typeof claims.auth_time === 'number' && Number.isFinite(claims.auth_time) ? new Date(claims.auth_time * 1000) : null
    return {
      provider: this.id,
      subject: profile.id,
      email: profile.email ?? null,
      emailVerified: profile.emailVerified === true,
      name: profile.name ?? null,
      organizationHint: profile.organization ?? null,
      authenticatedAt: authTime,
      provedAgoMs: provedAgo(claims),
    }
  }

  async endSessionUrl(input: { postLogoutRedirectUri: string }): Promise<string | null> {
    let d: OidcDiscovery
    try {
      d = await this.discovery()
    } catch {
      return null
    }
    if (!d.end_session_endpoint) return null
    const url = new URL(d.end_session_endpoint)
    url.searchParams.set('client_id', this.config.clientId)
    url.searchParams.set('post_logout_redirect_uri', input.postLogoutRedirectUri)
    return url.toString()
  }
}

/** The provider of the configuration, or null when PLATFORM_OIDC_CLIENT_ID is not set (development and test only). */
export function identityProviderFor(config: IdentityConfig, options: OidcIdentityProviderOptions = {}): IdentityProvider | null {
  if (!config.clientId) return null
  return new OidcIdentityProvider({ issuer: config.issuer, clientId: config.clientId, clientSecret: config.clientSecret }, options)
}
