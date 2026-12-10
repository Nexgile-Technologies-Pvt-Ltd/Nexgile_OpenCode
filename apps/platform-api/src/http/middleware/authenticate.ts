/**
 * Authentication: who is calling. `operator` routes are checked here against PLATFORM_OPERATOR_TOKEN; `runner` routes
 * ask PLT-15's runner authenticator (`deps.runnerControl.authenticator`, modules/runners/control.ts); every other
 * route asks the `Authenticator`: PLT-03's session cookie (`modules/identity/sessions.ts`, wired in main.ts), then
 * PLT-14 API tokens, then HND-06's OAuth access tokens (`ngat_`, modules/oauth/auth.ts), and on `/mcp` personal API
 * tokens first (HND-04, mcp/auth.ts). The default of `createDeps` (unit tests) answers `anonymous`, so `session`
 * routes answer 401 there.
 */
import type { AnyRouteDef, RouteAuth } from '@nexgile/platform-client'
import type { MiddlewareHandler } from 'hono'
import type { PlatformConfig } from '../../config.ts'
import type { Logger } from '../../observability/logger.ts'
import { ANONYMOUS, type AppEnv, type Principal } from '../context.ts'
import { ApiError } from '../errors.ts'
import { constantTimeEqual } from './csrf.ts'

export interface AuthenticateInput {
  request: Request
  route: AnyRouteDef
  requestId: string
  clientIp: string
  /** The request's logger (request_id and route bound). */
  log: Logger
}

export interface Authenticator {
  authenticate(input: AuthenticateInput): Promise<Principal>
}

export const anonymousAuthenticator: Authenticator = {
  async authenticate() {
    return ANONYMOUS
  },
}

/** Which principal kinds may call a route of each `auth` value. Later issues add their kinds here. */
export const ALLOWED_PRINCIPALS: Record<RouteAuth, readonly string[] | 'any'> = {
  public: 'any',
  webhook: 'any',
  session: ['user'],
  session_or_token: ['user', 'api_token', 'oauth'],
  runner: ['runner'],
  operator: ['operator'],
  // HND-04: `/mcp` also takes personal API tokens (src/mcp/auth.ts); no other oauth route is ever given one
  oauth: ['oauth', 'api_token'],
}

export function principalSatisfies(auth: RouteAuth, principal: Principal): boolean {
  const allowed = ALLOWED_PRINCIPALS[auth]
  return allowed === 'any' || allowed.includes(principal.kind)
}

/** The token of `Authorization: Bearer <token>`, or null. */
export function bearerToken(header: string | null | undefined): string | null {
  if (!header) return null
  const match = /^Bearer[ ]+([^\s]+)\s*$/i.exec(header)
  return match ? (match[1] as string) : null
}

/** Operator names: lower-case letters, digits, dot, dash and underscore (never an email address). */
export const OPERATOR_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/

/** Check an operator call. Throws 401 without the right token and 400 without a valid X-Nexgile-Operator header. */
export function authenticateOperator(config: PlatformConfig, headers: Headers): Principal {
  const expected = config.operatorToken
  if (!expected) throw new ApiError('not_found')
  const token = bearerToken(headers.get('authorization'))
  if (!token || !constantTimeEqual(token, expected)) {
    throw new ApiError('unauthenticated', 'An operator token is required.', { headers: { 'WWW-Authenticate': 'Bearer' } })
  }
  const name = headers.get('x-nexgile-operator')
  if (!name || !OPERATOR_NAME.test(name)) {
    throw new ApiError('bad_request', 'Send the X-Nexgile-Operator header with your operator name (a-z, 0-9, . _ -).')
  }
  return { kind: 'operator', name }
}

export interface AuthenticateOptions {
  /**
   * A refused credential (401) makes the caller `anonymous` instead of an answer; the refusal's headers (the cleared
   * session cookie) go on the route's answer. For a handler with `signedOut` (bind-routes.ts).
   */
  signedOutToHandler?: boolean
}

export function authenticateMiddleware(route: AnyRouteDef, config: PlatformConfig, authenticator: Authenticator, options: AuthenticateOptions = {}): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    let principal: Principal
    try {
      principal =
        route.auth === 'operator'
          ? authenticateOperator(config, c.req.raw.headers)
          : await authenticator.authenticate({ request: c.req.raw, route, requestId: c.get('requestId'), clientIp: c.get('clientIp'), log: c.get('log') })
    } catch (err) {
      if (!(options.signedOutToHandler && err instanceof ApiError && err.code === 'unauthenticated')) throw err
      const headers = c.get('responseHeaders')
      for (const [name, value] of Object.entries(err.headers)) if (name.toLowerCase() === 'set-cookie') headers?.append(name, value)
      principal = ANONYMOUS
    }
    c.set('principal', principal)
    await next()
  }
}
