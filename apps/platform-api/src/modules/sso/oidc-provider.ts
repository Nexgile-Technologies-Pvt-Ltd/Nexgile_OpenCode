/**
 * An organisation's OpenID Connect provider (PLT-18 step 4) behind PLT-03's `IdentityProvider`, so the sign-in start,
 * the attempt and its binding cookie, the session and the audit of PLT-03 are the same as for the default provider.
 *
 * - Authorization Code with PKCE S256, through `@nexgile/server-core/account/oidc` (`discover`,
 *   `buildAuthorizationUrl`, `exchangeCode` with the client secret as `client_secret_basic`).
 * - Every call goes through `providerFetch` (outbound.ts): the issuer is customer input.
 * - The ID token is checked here rather than by `verifyIdToken`, whose JWKS fetch would bypass those checks: the JWKS
 *   is read through `providerFetch` (cached an hour, read again once for an unknown key id), then the signature, the
 *   issuer, the audience (the client id), the expiry (60 s of skew) and the nonce.
 * - The person comes from the claims by the attribute map (attribute-map.ts), completed by userinfo when the ID token
 *   has no email, or no groups where the organisation gives roles by them. The identity is stored as provider `org:<providerId>`, subject the `sub`.
 * Discovery is cached for an hour per provider configuration (`SsoServices.providers`).
 */
import { createLocalJWKSet, errors as joseErrors, jwtVerify, type JSONWebKeySet, type JWTPayload } from 'jose'
import { buildAuthorizationUrl, discover, exchangeCode, fetchUserInfo, OidcError, type OidcDiscovery } from '@nexgile/server-core/account/oidc'
import type { SsoAttributeMap } from '@nexgile/platform-client'
import { checkTarget, SafeFetchError } from '../../http/safe-fetch.ts'
import {
  IdentityRejectedError,
  provedAgo,
  ProviderUnavailableError,
  WEB_SCOPES,
  type BeginSignInInput,
  type CompleteSignInInput,
  type IdentityProvider,
  type VerifiedIdentity,
} from '../identity/provider.ts'
import { mapAttributes } from './attribute-map.ts'
import { groupsOf } from './group-roles.ts'
import { localProvidersAllowed, providerFetch, type OutboundOptions, type ProviderFetch } from './outbound.ts'

export const ORG_DISCOVERY_CACHE_MS = 3_600_000
export const ORG_JWKS_CACHE_MS = 3_600_000
/** The scope Okta, Dex, authentik and others send the groups for. No standard has it. */
const GROUPS_SCOPE = 'groups'

/** What the callback needs beyond PLT-03's identity: the claims (a test shows them). */
export interface OrgVerifiedIdentity extends VerifiedIdentity {
  claims: Record<string, unknown>
  /** The groups the provider sent for the person; null when nothing is known about them (group-roles.ts). */
  groups: string[] | null
}

export interface OrgOidcConfig {
  providerId: string
  issuer: string
  clientId: string
  clientSecret: string
  /** The one that takes its place with the first sign-in that works with it. */
  nextClientSecret: string | null
  attributeMap: SsoAttributeMap
  /** The organisation gives roles by group (or names where its groups are): the provider is asked for them. */
  wantsGroups?: boolean
}

/** `org:<providerId>`: the `user_identities.provider` of an organisation provider's people. */
export function orgProviderName(providerId: string): string {
  return `org:${providerId}`
}

/** Why a call to the provider failed, for a log line or the `…/test` answer: never a URL's query or a body. */
export function providerFailure(err: unknown): string {
  const cause = err instanceof Error && err.cause !== undefined ? err.cause : err
  if (cause instanceof SafeFetchError) return cause.detail ? `${cause.reason} (${cause.detail})` : cause.reason
  if (cause instanceof OidcError) return cause.code ?? 'invalid_response'
  return 'unreachable'
}

/** The secret that waits for its first use (client-secret.ts). Left out: it is not tried. */
export interface NextSecret {
  next?: {
    /** A test tells of this secret alone. */
    alone: boolean
    /** Whether the identity provider knows it. */
    said(works: boolean): void
  }
}

/** The identity provider does not know this client, or not with this secret. */
const isUnknownClient = (err: unknown): boolean => err instanceof OidcError && (err.code === 'invalid_client' || err.code === 'unauthorized_client' || err.status === 401)

export class OrgOidcProvider implements IdentityProvider {
  readonly kind = 'oidc' as const
  readonly id: string
  private discoveryCache: { doc: OidcDiscovery; at: number } | null = null
  private jwksCache: { keys: JSONWebKeySet; at: number } | null = null
  private readonly fetchFn: ProviderFetch

  constructor(
    private readonly config: OrgOidcConfig,
    private readonly outbound: OutboundOptions,
    private readonly now: () => number = Date.now,
  ) {
    this.id = orgProviderName(config.providerId)
    this.fetchFn = providerFetch(outbound)
  }

  async discovery(): Promise<OidcDiscovery> {
    const now = this.now()
    if (this.discoveryCache && now - this.discoveryCache.at < ORG_DISCOVERY_CACHE_MS) return this.discoveryCache.doc
    try {
      const doc = await discover(this.config.issuer, this.fetchFn as typeof fetch)
      this.discoveryCache = { doc, at: this.now() }
      return doc
    } catch (err) {
      if (this.discoveryCache) return this.discoveryCache.doc
      throw new ProviderUnavailableError(`The organisation's identity provider could not be discovered: ${providerFailure(err)}`, { cause: err })
    }
  }

  /**
   * The server-called endpoints of the discovery document pass the outbound checks before anything is sent to them
   * (the `…/test` route calls this, so a refused endpoint is named before a sign-in starts).
   */
  async checkEndpoints(): Promise<void> {
    const d = await this.discovery()
    if (localProvidersAllowed(this.outbound.env)) return
    for (const url of [d.token_endpoint, d.jwks_uri, d.userinfo_endpoint]) {
      if (!url) continue
      try {
        await checkTarget(url, this.outbound.resolve ? { resolve: this.outbound.resolve } : {})
      } catch (err) {
        throw new ProviderUnavailableError(`An endpoint of the identity provider is refused: ${providerFailure(err)}`, { cause: err })
      }
    }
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
        // only a provider that says it has this scope: Entra ID and Keycloak refuse a sign-in that asks for one they do not know
        scopes: this.config.wantsGroups && Array.isArray(d.scopes_supported) && d.scopes_supported.includes(GROUPS_SCOPE) ? [...WEB_SCOPES, GROUPS_SCOPE] : WEB_SCOPES,
        ...(input.prompt ? { prompt: input.prompt } : {}),
        ...(input.maxAge !== undefined ? { maxAge: input.maxAge } : {}),
        ...(input.loginHint ? { loginHint: input.loginHint } : {}),
      }),
    }
  }

  private async jwks(refresh: boolean): Promise<JSONWebKeySet> {
    const now = this.now()
    if (!refresh && this.jwksCache && now - this.jwksCache.at < ORG_JWKS_CACHE_MS) return this.jwksCache.keys
    const d = await this.discovery()
    let res: Response
    try {
      res = await this.fetchFn(d.jwks_uri, { headers: { accept: 'application/json' } })
    } catch (err) {
      throw new ProviderUnavailableError(`The identity provider's keys could not be read: ${providerFailure(err)}`, { cause: err })
    }
    const body = (await res.json().catch(() => null)) as JSONWebKeySet | null
    if (!res.ok || !body || !Array.isArray(body.keys)) throw new ProviderUnavailableError(`The identity provider's keys could not be read (HTTP ${res.status})`)
    this.jwksCache = { keys: body, at: this.now() }
    return body
  }

  private async verify(idToken: string, d: OidcDiscovery, nonce: string): Promise<JWTPayload> {
    const check = async (keys: JSONWebKeySet) =>
      (await jwtVerify(idToken, createLocalJWKSet(keys), { issuer: d.issuer, audience: this.config.clientId, clockTolerance: 60, currentDate: new Date(this.now()) })).payload
    let payload: JWTPayload
    try {
      try {
        payload = await check(await this.jwks(false))
      } catch (err) {
        // a key rotated since the JWKS was read: read it once more
        if (!(err instanceof joseErrors.JWKSNoMatchingKey)) throw err
        payload = await check(await this.jwks(true))
      }
    } catch (err) {
      if (err instanceof ProviderUnavailableError) throw err
      throw new IdentityRejectedError('token_invalid', `The ID token is not valid: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (payload.nonce !== nonce) throw new IdentityRejectedError('token_invalid', 'The ID token does not match this sign-in (nonce)')
    if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 255) throw new IdentityRejectedError('token_invalid', 'The ID token subject is empty or longer than 255 characters')
    return payload
  }

  async completeSignIn(input: CompleteSignInInput & NextSecret): Promise<OrgVerifiedIdentity> {
    const d = await this.discovery()
    const exchange = (clientSecret: string) =>
      exchangeCode({ discovery: d, clientId: this.config.clientId, clientSecret, code: input.code, redirectUri: input.redirectUri, codeVerifier: input.codeVerifier }, this.fetchFn as typeof fetch)
    const { clientSecret, nextClientSecret } = this.config
    let tokens
    try {
      if (nextClientSecret === null || !input.next) tokens = await exchange(clientSecret)
      else {
        try {
          tokens = await exchange(nextClientSecret)
          input.next.said(true)
        } catch (err) {
          if (!isUnknownClient(err)) throw err
          input.next.said(false)
          if (input.next.alone) throw err
          // a client that is not known has used up no code
          tokens = await exchange(clientSecret)
        }
      }
    } catch (err) {
      if (err instanceof OidcError && err.status !== undefined && err.status >= 400 && err.status < 500) {
        // `invalid_client`: a wrong client id or secret, which the words of `token_invalid` tell the owner to check
        const ours = err.code === 'invalid_grant' || err.code === 'invalid_client' || err.code === 'unauthorized_client'
        throw new IdentityRejectedError(ours ? 'token_invalid' : 'provider_error', 'The identity provider refused the code', err.code)
      }
      throw new ProviderUnavailableError(`The identity provider's token endpoint failed: ${providerFailure(err)}`, { cause: err })
    }
    if (!tokens.id_token) throw new IdentityRejectedError('token_invalid', 'The identity provider sent no ID token')
    const claims = (await this.verify(tokens.id_token, d, input.nonce)) as Record<string, unknown>
    let merged = claims
    let groups = groupsOf(claims, this.config.attributeMap)
    const lacksGroups = this.config.wantsGroups === true && groups?.length === 0
    if ((!mapAttributes(claims, this.config.attributeMap).email || lacksGroups) && d.userinfo_endpoint) {
      const info = await fetchUserInfo(d, tokens.access_token, this.fetchFn as typeof fetch).catch(() => undefined)
      // userinfo only fills what the ID token lacks, and only for the same subject
      if (info && info.sub === claims.sub) {
        merged = { ...info, ...claims }
        groups = groupsOf(merged, this.config.attributeMap)
      } else if (lacksGroups) {
        // the groups may be there, where nobody could look: that is no reason to take a role away
        groups = null
      }
    }
    const person = mapAttributes(merged, this.config.attributeMap)
    if (!person.email) throw new IdentityRejectedError('attribute_missing', 'The identity provider sent no email address')
    const authTime = typeof claims.auth_time === 'number' && Number.isFinite(claims.auth_time) ? new Date(claims.auth_time * 1000) : null
    return {
      provider: this.id,
      subject: claims.sub as string,
      email: person.email,
      emailVerified: person.emailVerified,
      name: person.name,
      organizationHint: null,
      authenticatedAt: authTime,
      provedAgoMs: provedAgo(claims),
      claims: merged,
      groups,
    }
  }
}
