/**
 * A small OpenID Connect provider for tests of the Nexgile account sign-in (#82):
 * discovery, JWKS, authorize (PKCE S256 required), token (authorization_code and
 * refresh_token), userinfo, revocation and the Nexgile license endpoint.
 *
 * Used by the server-core unit tests and the Electron end-to-end test (one fixed `user`), and by platform-api's
 * development sign-in and tests (PLT-03: `apps/platform-api/scripts/dev-oidc.ts`). With a `users` list it is a
 * picker of people with no password: `login_hint` with an email address signs that person in at once (listed or not,
 * an unlisted one is named after the part before `@`); without a hint the authorize page lists the people as buttons
 * and has an email field for someone new. Every person signed in from the list has the subject `dev|<email>` and a
 * verified email.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose'
import { pickerPage } from './dev-sign-in.ts'

export interface FakeOidcUser {
  sub: string
  email?: string
  name?: string
  org_id?: string
  org_name?: string
  /** The groups of a person of the picker, when the sign-in asked for them (`setGroups`). */
  groups?: string[]
}

/** A person of the picker (`users` option); `sub` defaults to `dev|<email>`. */
export interface FakeOidcPerson {
  email: string
  name?: string
  sub?: string
}

export interface FakeOidcOptions {
  clientId?: string
  /** When set, the token endpoint requires `client_secret_basic` with this secret (a confidential client). */
  clientSecret?: string
  user?: FakeOidcUser
  /** A picker of people (see the file header). Without it, every sign-in is `user`. */
  users?: readonly FakeOidcPerson[]
  /** Listen address (default 127.0.0.1) and port (default 0, any free port). */
  host?: string
  port?: number
  /** The issuer URL clients use, with a path or without one (default `http://127.0.0.1:<port>`, or `http://<host>:<port>` for another host). */
  issuer?: string
  /** A name of a test beside those of this machine, such as `place.test`: it may send people back to every host below it. */
  returnsBelow?: string
  /** Body of the license endpoint; null leaves the endpoint out of discovery. */
  license?: Record<string, unknown> | null
  /** Put this license in the ID token as `nexgile_license`. */
  idTokenLicense?: Record<string, unknown>
  /** Access token lifetime in seconds. */
  accessTokenTtl?: number
  /** The authorize step answers with error=access_denied (the user said no). */
  deny?: boolean
  /** Clock for the ID token's `auth_time` (milliseconds; tests with a fake clock). */
  now?: () => number
  /**
   * Programs that sign in for themselves (`grant_type=client_credentials`): the id and the secret of each, and what their tokens are made for.
   * With `person=<email>` in the form the token is in the name of that person. A real service has the exchange "on behalf of" for it.
   */
  programs?: { audience: string; clients: Record<string, string> }
}

/** Changes the claims of the ID tokens issued from now on (tests of ID token checks). */
export type IdTokenTamper = (claims: Record<string, unknown>) => Record<string, unknown>

export interface FakeOidcServer {
  issuer: string
  clientId: string
  user: FakeOidcUser
  /** The port it listens on. */
  port: number
  authorizeRequests: URLSearchParams[]
  tokenRequests: URLSearchParams[]
  /** The Authorization header of each token request (client_secret_basic). */
  tokenAuthorizations: Array<string | undefined>
  licenseRequests: Array<{ authorization?: string }>
  revoked: Array<{ token: string; hint?: string }>
  setLicense(license: Record<string, unknown>): void
  /** Every access token issued so far stops working (the next call gets 401). */
  invalidateAccessTokens(): void
  /** Every refresh token issued so far stops working (refresh gets invalid_grant). */
  invalidateRefreshTokens(): void
  setDeny(deny: boolean): void
  /**
   * Puts a person of the picker into groups. From then on discovery names the scope `groups`, and a sign-in that asks for it gets the
   * claim `groups` in the ID token and from userinfo, as Okta, Dex and others do.
   */
  setGroups(email: string, groups: string[]): void
  /** Change the claims of the next ID tokens (null goes back to normal tokens). */
  tamperIdTokens(tamper: IdTokenTamper | null): void
  /** From now on the client is known by any of these secrets, as at a provider that lets several work beside each other. */
  knowSecrets(secrets: readonly string[]): void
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

const EMAIL = /^[^\s@<>"']{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,63}$/

function sameSecret(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb) && a.length === b.length
}

/** `Basic base64(urlencoded id : urlencoded secret)` → [id, secret]. */
function basicCredentials(header: string | undefined): [string, string] | null {
  if (!header?.startsWith('Basic ')) return null
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8')
  const colon = decoded.indexOf(':')
  if (colon < 0) return null
  const decode = (value: string) => decodeURIComponent(value.replace(/\+/g, ' '))
  try {
    return [decode(decoded.slice(0, colon)), decode(decoded.slice(colon + 1))]
  } catch {
    return null
  }
}

export async function startFakeOidcServer(options: FakeOidcOptions = {}): Promise<FakeOidcServer> {
  const clientId = options.clientId ?? 'nexgile-desktop'
  const user: FakeOidcUser = options.user ?? { sub: 'user-123', email: 'dev@example.com', name: 'Dev User', org_id: 'org-1', org_name: 'Example Org' }
  const people = options.users
  let license = options.license === undefined ? { status: 'active', plan: 'Pro', expires_at: '2099-01-01T00:00:00Z', seats: 5, features: ['agents'] } : options.license
  let deny = options.deny ?? false
  let tamper: IdTokenTamper | null = null
  let secrets: readonly string[] = options.clientSecret === undefined ? [] : [options.clientSecret]
  const ttl = options.accessTokenTtl ?? 3600
  const now = options.now ?? Date.now

  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'fake-key-1', alg: 'RS256', use: 'sig' }

  const codes = new Map<string, { challenge: string; nonce?: string; redirectUri: string; user: FakeOidcUser; authTime: number }>()
  const groupsByEmail = new Map<string, string[]>()
  const accessTokens = new Map<string, FakeOidcUser>()
  const refreshTokens = new Map<string, FakeOidcUser>()
  const state = {
    authorizeRequests: [] as URLSearchParams[],
    tokenRequests: [] as URLSearchParams[],
    tokenAuthorizations: [] as Array<string | undefined>,
    licenseRequests: [] as Array<{ authorization?: string }>,
    revoked: [] as Array<{ token: string; hint?: string }>,
  }
  let issuer = ''

  /** The person a picker sign-in ends as: listed (by email, any case) or new. */
  const personFor = (email: string): FakeOidcUser => {
    const listed = people?.find((p) => p.email.toLowerCase() === email.toLowerCase())
    const address = listed?.email ?? email
    return { sub: listed?.sub ?? `dev|${address.toLowerCase()}`, email: address, name: listed?.name ?? address.slice(0, address.indexOf('@')) }
  }

  const idToken = async (who: FakeOidcUser, authTime: number, nonce?: string) => {
    const iat = Math.floor(Date.now() / 1000)
    let claims: Record<string, unknown> = {
      iss: issuer,
      aud: clientId,
      sub: who.sub,
      iat,
      exp: iat + 3600,
      auth_time: Math.floor(authTime / 1000),
      ...(nonce ? { nonce } : {}),
      email: who.email,
      email_verified: true,
      name: who.name,
      org_id: who.org_id,
      org_name: who.org_name,
      ...(who.groups ? { groups: who.groups } : {}),
      ...(options.idTokenLicense ? { nexgile_license: options.idTokenLicense } : {}),
    }
    if (tamper) claims = tamper({ ...claims })
    return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: jwk.kid }).sign(privateKey)
  }

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.statusCode = status
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(body))
  }

  const bearer = (req: IncomingMessage): string | undefined => {
    const header = req.headers.authorization
    return header?.startsWith('Bearer ') ? header.slice(7) : undefined
  }

  /** The client of a token request: `client_secret_basic` when a secret is configured, else `client_id` in the form. */
  const clientOk = (req: IncomingMessage, params: URLSearchParams): boolean => {
    if (options.clientSecret === undefined) return params.get('client_id') === clientId
    const basic = basicCredentials(req.headers.authorization)
    return !!basic && basic[0] === clientId && secrets.some(secret => sameSecret(basic[1], secret))
  }

  /** The program that a token request is from, when its secret is right. */
  const programOf = (req: IncomingMessage, params: URLSearchParams): string | null => {
    const [id, secret] = basicCredentials(req.headers.authorization) ?? [params.get('client_id') ?? '', params.get('client_secret') ?? '']
    const own = options.programs && Object.hasOwn(options.programs.clients, id) ? options.programs.clients[id]! : null
    return own !== null && sameSecret(secret, own) ? id : null
  }
  const programToken = (program: string, person: string | null, scope: string | null): Promise<string> => {
    const iat = Math.floor(Date.now() / 1000)
    const who = person === null ? { sub: program, client_id: program } : { sub: personFor(person).sub, azp: program, sid: token() }
    return new SignJWT({ iss: issuer, aud: options.programs!.audience, iat, exp: iat + ttl, jti: token(), ...who, ...(scope && { scope }) }).setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: jwk.kid! }).sign(privateKey)
  }

  const server: Server = createServer(async (req, res) => {
    // Bun can hand over a request that was waiting on the port before the code after `listen` sets the issuer:
    // answer "not ready" instead of throwing outside the try, which ended the process (and `cloud:dev` with it).
    if (!issuer) {
      res.setHeader('retry-after', '1')
      return json(res, 503, { error: 'temporarily_unavailable', error_description: 'starting' })
    }
    const url = new URL(req.url ?? '/', issuer)
    // one of several behind one name, as a tenant or a realm: its issuer has a path
    const below = new URL(issuer).pathname
    if (below !== '/' && url.pathname.startsWith(`${below}/`)) url.pathname = url.pathname.slice(below.length)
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
          ...(groupsByEmail.size > 0 ? { scopes_supported: ['openid', 'profile', 'email', 'groups'] } : {}),
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: [options.clientSecret === undefined ? 'none' : 'client_secret_basic'],
        })
      }
      if (url.pathname === '/jwks') return json(res, 200, { keys: [jwk] })

      if (url.pathname === '/authorize') {
        const params = url.searchParams
        state.authorizeRequests.push(params)
        const redirectUri = params.get('redirect_uri') ?? ''
        let target: URL
        try {
          target = new URL(redirectUri)
        } catch {
          return json(res, 400, { error: 'invalid_request', error_description: 'redirect_uri is not a URL' })
        }
        // Back to this machine (every name below `localhost` is this one), or to the machine of the issuer itself (a test in a cluster has no loopback)
        if (!['localhost', '127.0.0.1', new URL(issuer).hostname].includes(target.hostname) && !target.hostname.endsWith('.localhost') && !(options.returnsBelow && target.hostname.endsWith(`.${options.returnsBelow}`))) return json(res, 400, { error: 'invalid_request', error_description: 'redirect_uri must be loopback' })
        if (params.get('client_id') !== clientId) return json(res, 400, { error: 'unauthorized_client' })
        let who = user
        if (people && !deny) {
          const hint = params.get('login_hint')?.trim() ?? ''
          if (!EMAIL.test(hint)) {
            res.statusCode = 200
            res.setHeader('content-type', 'text/html; charset=utf-8')
            res.setHeader('cache-control', 'no-store')
            return res.end(pickerPage(params, people))
          }
          who = personFor(hint)
          const groups = groupsByEmail.get(hint.toLowerCase())
          if (groups && (params.get('scope') ?? '').split(' ').includes('groups')) who = { ...who, groups }
        }
        target.searchParams.set('state', params.get('state') ?? '')
        if (deny) {
          target.searchParams.set('error', 'access_denied')
        } else if (params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256' || !params.get('code_challenge')) {
          target.searchParams.set('error', 'invalid_request')
        } else {
          const code = token()
          codes.set(code, { challenge: params.get('code_challenge')!, nonce: params.get('nonce') ?? undefined, redirectUri, user: who, authTime: now() })
          target.searchParams.set('code', code)
        }
        res.statusCode = 302
        res.setHeader('location', target.toString())
        return res.end()
      }

      if (url.pathname === '/token' && req.method === 'POST') {
        const params = new URLSearchParams(await readBody(req))
        state.tokenRequests.push(params)
        state.tokenAuthorizations.push(req.headers.authorization)
        if (options.programs && params.get('grant_type') === 'client_credentials') {
          const program = programOf(req, params)
          if (program === null) return json(res, 401, { error: 'invalid_client' })
          const person = params.get('person')
          if (person !== null && !EMAIL.test(person)) return json(res, 400, { error: 'invalid_request', error_description: 'person is an email address' })
          return json(res, 200, { access_token: await programToken(program, person, params.get('scope')), token_type: 'Bearer', expires_in: ttl })
        }
        if (!clientOk(req, params)) return json(res, 401, { error: 'invalid_client' })
        let nonce: string | undefined
        let who = user
        let authTime = now()
        if (params.get('grant_type') === 'authorization_code') {
          const entry = codes.get(params.get('code') ?? '')
          codes.delete(params.get('code') ?? '')
          if (!entry) return json(res, 400, { error: 'invalid_grant', error_description: 'unknown code' })
          if (entry.redirectUri !== params.get('redirect_uri')) return json(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri mismatch' })
          const challenge = createHash('sha256').update(params.get('code_verifier') ?? '').digest('base64url')
          if (challenge !== entry.challenge) return json(res, 400, { error: 'invalid_grant', error_description: 'PKCE verification failed' })
          nonce = entry.nonce
          who = entry.user
          authTime = entry.authTime
        } else if (params.get('grant_type') === 'refresh_token') {
          const presented = params.get('refresh_token') ?? ''
          const owner = refreshTokens.get(presented)
          if (!owner) return json(res, 400, { error: 'invalid_grant', error_description: 'refresh token is not valid' })
          refreshTokens.delete(presented)
          who = owner
        } else {
          return json(res, 400, { error: 'unsupported_grant_type' })
        }
        const access = token()
        const refresh = token()
        accessTokens.set(access, who)
        refreshTokens.set(refresh, who)
        return json(res, 200, {
          access_token: access,
          token_type: 'Bearer',
          expires_in: ttl,
          refresh_token: refresh,
          id_token: await idToken(who, authTime, nonce),
          scope: 'openid profile email offline_access',
        })
      }

      if (url.pathname === '/userinfo') {
        const who = accessTokens.get(bearer(req) ?? '')
        if (!who) return json(res, 401, { error: 'invalid_token' })
        return json(res, 200, { sub: who.sub, email: who.email, name: who.name, ...(who.groups ? { groups: who.groups } : {}) })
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

  const host = options.host ?? '127.0.0.1'
  const issuerFor = (port: number) => (options.issuer ?? `http://${host === '0.0.0.0' || host === '127.0.0.1' ? '127.0.0.1' : host}:${port}`).replace(/\/+$/, '')
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, host, () => {
      server.off('error', reject)
      // Set the issuer here, not after the await: requests can be served before the awaiting code resumes.
      issuer = issuerFor((server.address() as AddressInfo).port)
      resolve()
    })
  })
  const port = (server.address() as AddressInfo).port

  return {
    issuer,
    clientId,
    user,
    port,
    ...state,
    setLicense: next => { license = next },
    invalidateAccessTokens: () => accessTokens.clear(),
    invalidateRefreshTokens: () => refreshTokens.clear(),
    setDeny: next => { deny = next },
    setGroups: (email, groups) => void groupsByEmail.set(email.toLowerCase(), groups),
    tamperIdTokens: next => { tamper = next },
    knowSecrets: next => { secrets = next },
    close: () => new Promise(resolve => {
      server.closeAllConnections?.()
      server.close(() => resolve())
    }),
  }
}
