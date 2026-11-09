/**
 * A small OpenID Connect provider for tests of the Nexgile account sign-in (#82):
 * discovery, JWKS, authorize (PKCE S256 required), token (authorization_code and
 * refresh_token), userinfo, revocation and the Nexgile license endpoint.
 *
 * Used by the server-core unit tests and the Electron end-to-end test.
 */

import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose'

export interface FakeOidcUser {
  sub: string
  email?: string
  name?: string
  org_id?: string
  org_name?: string
}

export interface FakeOidcOptions {
  clientId?: string
  user?: FakeOidcUser
  /** Body of the license endpoint; null leaves the endpoint out of discovery. */
  license?: Record<string, unknown> | null
  /** Put this license in the ID token as `nexgile_license`. */
  idTokenLicense?: Record<string, unknown>
  /** Access token lifetime in seconds. */
  accessTokenTtl?: number
  /** The authorize step answers with error=access_denied (the user said no). */
  deny?: boolean
}

export interface FakeOidcServer {
  issuer: string
  clientId: string
  user: FakeOidcUser
  authorizeRequests: URLSearchParams[]
  tokenRequests: URLSearchParams[]
  licenseRequests: Array<{ authorization?: string }>
  revoked: Array<{ token: string; hint?: string }>
  setLicense(license: Record<string, unknown>): void
  /** Every access token issued so far stops working (the next call gets 401). */
  invalidateAccessTokens(): void
  /** Every refresh token issued so far stops working (refresh gets invalid_grant). */
  invalidateRefreshTokens(): void
  setDeny(deny: boolean): void
  close(): Promise<void>
}

async function readBody(req: IncomingMessage): Promise<string> {
  let body = ''
  for await (const chunk of req) body += chunk
  return body
}

function token(): string {
  return randomBytes(24).toString('base64url')
}

export async function startFakeOidcServer(options: FakeOidcOptions = {}): Promise<FakeOidcServer> {
  const clientId = options.clientId ?? 'nexgile-desktop'
  const user: FakeOidcUser = options.user ?? { sub: 'user-123', email: 'dev@example.com', name: 'Dev User', org_id: 'org-1', org_name: 'Example Org' }
  let license = options.license === undefined ? { status: 'active', plan: 'Pro', expires_at: '2099-01-01T00:00:00Z', seats: 5, features: ['agents'] } : options.license
  let deny = options.deny ?? false
  const ttl = options.accessTokenTtl ?? 3600

  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'fake-key-1', alg: 'RS256', use: 'sig' }

  const codes = new Map<string, { challenge: string; nonce?: string; redirectUri: string }>()
  const accessTokens = new Set<string>()
  const refreshTokens = new Set<string>()
  const state = {
    authorizeRequests: [] as URLSearchParams[],
    tokenRequests: [] as URLSearchParams[],
    licenseRequests: [] as Array<{ authorization?: string }>,
    revoked: [] as Array<{ token: string; hint?: string }>,
  }
  let issuer = ''

  const idToken = async (nonce?: string) => new SignJWT({
    ...(nonce ? { nonce } : {}),
    email: user.email,
    email_verified: true,
    name: user.name,
    org_id: user.org_id,
    org_name: user.org_name,
    ...(options.idTokenLicense ? { nexgile_license: options.idTokenLicense } : {}),
  })
    .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
    .setIssuer(issuer)
    .setAudience(clientId)
    .setSubject(user.sub)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(privateKey)

  const json = (res: import('node:http').ServerResponse, status: number, body: unknown) => {
    res.statusCode = status
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(body))
  }

  const bearer = (req: IncomingMessage): string | undefined => {
    const header = req.headers.authorization
    return header?.startsWith('Bearer ') ? header.slice(7) : undefined
  }

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', issuer)
    try {
      if (url.pathname === '/.well-known/openid-configuration') {
        return json(res, 200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          userinfo_endpoint: `${issuer}/userinfo`,
          revocation_endpoint: `${issuer}/revoke`,
          ...(license !== null ? { nexgile_license_endpoint: `${issuer}/license` } : {}),
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
        })
      }
      if (url.pathname === '/jwks') return json(res, 200, { keys: [jwk] })

      if (url.pathname === '/authorize') {
        const params = url.searchParams
        state.authorizeRequests.push(params)
        const redirectUri = params.get('redirect_uri') ?? ''
        const target = new URL(redirectUri)
        if (!/^(localhost|127\.0\.0\.1)$/.test(target.hostname)) return json(res, 400, { error: 'invalid_request', error_description: 'redirect_uri must be loopback' })
        if (params.get('client_id') !== clientId) return json(res, 400, { error: 'unauthorized_client' })
        target.searchParams.set('state', params.get('state') ?? '')
        if (deny) {
          target.searchParams.set('error', 'access_denied')
        } else if (params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256' || !params.get('code_challenge')) {
          target.searchParams.set('error', 'invalid_request')
        } else {
          const code = token()
          codes.set(code, { challenge: params.get('code_challenge')!, nonce: params.get('nonce') ?? undefined, redirectUri })
          target.searchParams.set('code', code)
        }
        res.statusCode = 302
        res.setHeader('location', target.toString())
        return res.end()
      }

      if (url.pathname === '/token' && req.method === 'POST') {
        const params = new URLSearchParams(await readBody(req))
        state.tokenRequests.push(params)
        if (params.get('client_id') !== clientId) return json(res, 401, { error: 'invalid_client' })
        let nonce: string | undefined
        if (params.get('grant_type') === 'authorization_code') {
          const entry = codes.get(params.get('code') ?? '')
          codes.delete(params.get('code') ?? '')
          if (!entry) return json(res, 400, { error: 'invalid_grant', error_description: 'unknown code' })
          if (entry.redirectUri !== params.get('redirect_uri')) return json(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri mismatch' })
          const challenge = createHash('sha256').update(params.get('code_verifier') ?? '').digest('base64url')
          if (challenge !== entry.challenge) return json(res, 400, { error: 'invalid_grant', error_description: 'PKCE verification failed' })
          nonce = entry.nonce
        } else if (params.get('grant_type') === 'refresh_token') {
          const presented = params.get('refresh_token') ?? ''
          if (!refreshTokens.has(presented)) return json(res, 400, { error: 'invalid_grant', error_description: 'refresh token is not valid' })
          refreshTokens.delete(presented)
        } else {
          return json(res, 400, { error: 'unsupported_grant_type' })
        }
        const access = token()
        const refresh = token()
        accessTokens.add(access)
        refreshTokens.add(refresh)
        return json(res, 200, {
          access_token: access,
          token_type: 'Bearer',
          expires_in: ttl,
          refresh_token: refresh,
          id_token: await idToken(nonce),
          scope: 'openid profile email offline_access',
        })
      }

      if (url.pathname === '/userinfo') {
        if (!accessTokens.has(bearer(req) ?? '')) return json(res, 401, { error: 'invalid_token' })
        return json(res, 200, { sub: user.sub, email: user.email, name: user.name })
      }

      if (url.pathname === '/license') {
        state.licenseRequests.push({ authorization: req.headers.authorization })
        if (!accessTokens.has(bearer(req) ?? '')) return json(res, 401, { error: 'invalid_token' })
        return json(res, 200, license)
      }

      if (url.pathname === '/revoke' && req.method === 'POST') {
        const params = new URLSearchParams(await readBody(req))
        const revokedToken = params.get('token') ?? ''
        state.revoked.push({ token: revokedToken, hint: params.get('token_type_hint') ?? undefined })
        accessTokens.delete(revokedToken)
        refreshTokens.delete(revokedToken)
        res.statusCode = 200
        return res.end()
      }

      res.statusCode = 404
      res.end('not found')
    } catch (error) {
      json(res, 500, { error: 'server_error', error_description: String(error) })
    }
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    issuer,
    clientId,
    user,
    ...state,
    setLicense: next => { license = next },
    invalidateAccessTokens: () => accessTokens.clear(),
    invalidateRefreshTokens: () => refreshTokens.clear(),
    setDeny: next => { deny = next },
    close: () => new Promise(resolve => {
      server.closeAllConnections?.()
      server.close(() => resolve())
    }),
  }
}
