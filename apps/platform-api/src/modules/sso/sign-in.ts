/**
 * Starting a sign-in through an organisation's provider (PLT-18 step 5), for three callers: PLT-03's
 * `GET /api/v1/auth/sign-in?loginHint=<email>` when the email's domain is verified by an organisation with an active
 * provider, `GET /api/v1/auth/sso/:orgSlug`, and an owner's `…/providers/:providerId/test`. Like PLT-03's start: a
 * sign-in attempt (state, nonce, PKCE verifier, `returnTo`) bound to the browser by the sign-in cookie, here also naming
 * the organisation, the provider and the purpose; then the provider's page, whose origin the redirect routes allow for
 * that answer only (`dynamicRedirect`): the OIDC authorization URL, or the SAML single sign-on URL with the
 * AuthnRequest (id `_<state>`, `RelayState` the state; the nonce and verifier are not used).
 */
import type { Db } from '@nexgile/db'
import type { NexgileEnv } from '../../config.ts'
import type { RequestContext } from '../../http/context.ts'
import { cookieNames, signInCookie } from '../identity/cookie.ts'
import { ProviderUnavailableError } from '../identity/provider.ts'
import type { IdentityStore } from '../identity/store.ts'
import { pkceChallenge, randomToken } from '../identity/tokens.ts'
import type { KeyServices } from '../keys/index.ts'
import { getProvider, providerForDomain, type ProviderRef, type ProviderRow } from './providers-store.ts'
import { decryptClientSecrets, oidcClientFor, samlClientFor, type OrgProviderClient, type SsoServices } from './service.ts'

export function ssoCallbackUrl(publicUrl: string): string {
  return `${publicUrl}/api/v1/auth/sso/oidc/callback`
}

/** The domain of an email address (lower case), or null for anything that is not one. */
export function emailDomainOf(value: string | null | undefined): string | null {
  if (!value) return null
  const at = value.lastIndexOf('@')
  if (at <= 0 || at === value.length - 1) return null
  const domain = value.slice(at + 1).trim().toLowerCase().replace(/\.$/, '')
  return /^[a-z0-9.-]{1,253}$/.test(domain) && domain.includes('.') ? domain : null
}

/** The active provider an email leads to: its domain verified by an organisation that has one. */
export async function providerForEmail(db: Db, email: string | null | undefined): Promise<ProviderRef | null> {
  const domain = emailDomainOf(email)
  return domain ? providerForDomain(db, domain) : null
}

export interface OrgSignInDeps {
  db: Db
  sso: SsoServices
  keys: Pick<KeyServices, 'decryptForOrg'>
  config: { env: NexgileEnv; publicUrl: string }
  now: () => number
}

/** A provider row and its client, read in the organisation's transaction. */
export async function loadOrgProvider(deps: OrgSignInDeps, orgId: string, providerId: string, purpose: 'sign_in' | 'test' = 'sign_in'): Promise<{ row: ProviderRow; client: OrgProviderClient } | null> {
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const row = await getProvider(tx, providerId)
      if (!row) return null
      if (row.kind === 'saml') return { row, client: samlClientFor(deps.sso, deps.config.publicUrl, row) }
      const secrets = await decryptClientSecrets(deps.keys, tx, row)
      return { row, client: oidcClientFor(deps.sso, deps.config.env, row, secrets, deps.now, purpose === 'test') }
    },
    { name: 'sso.provider_load' },
  )
}

export interface StartInput {
  orgId: string
  row: ProviderRow
  client: OrgProviderClient
  returnTo: string
  loginHint?: string
  prompt?: 'login' | 'select_account'
  maxAge?: number
  /** An owner's test of the provider. */
  test?: { userId: string }
}

/**
 * Creates the attempt and sets the binding cookie on the answer; returns the provider's page and its origin. Throws
 * `ProviderUnavailableError` when the provider cannot be discovered.
 */
export async function startOrgSignIn(deps: OrgSignInDeps, store: IdentityStore, ctx: RequestContext, input: StartInput): Promise<{ location: string; allowOrigin: string }> {
  const state = randomToken()
  const nonce = randomToken()
  const codeVerifier = randomToken()
  const binding = randomToken()
  const { authorizationUrl } = await input.client.beginSignIn({
    redirectUri: ssoCallbackUrl(deps.config.publicUrl),
    state,
    nonce,
    codeChallenge: pkceChallenge(codeVerifier),
    ...(input.prompt ? { prompt: input.prompt } : {}),
    ...(input.maxAge !== undefined ? { maxAge: input.maxAge } : {}),
    ...(input.loginHint ? { loginHint: input.loginHint } : {}),
  })
  let origin: string
  try {
    origin = new URL(authorizationUrl).origin
  } catch {
    throw new ProviderUnavailableError('The identity provider named an authorization endpoint that is not a URL')
  }
  await store.createAttempt({
    state,
    binding,
    nonce,
    codeVerifier,
    returnTo: input.returnTo,
    org: {
      orgId: input.orgId,
      providerId: input.row.id,
      purpose: input.test ? 'test' : 'sign_in',
      testUserId: input.test?.userId ?? null,
      providerConfigVersion: input.test ? input.row.configVersion : null,
    },
  })
  ctx.responseHeaders.append('Set-Cookie', signInCookie(cookieNames(deps.config), binding))
  ctx.responseHeaders.set('Cache-Control', 'no-store')
  return { location: authorizationUrl, allowOrigin: origin }
}
