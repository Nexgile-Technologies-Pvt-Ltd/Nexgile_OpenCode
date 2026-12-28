/**
 * What stands in front of the two public routes of a sender's key (BTN-1), registered before the route binder by
 * `createPublicApp` (http/app.ts), for `/api/v1/feedback/<key>` and `/api/v1/feedback/<key>/files/<token>` only:
 *
 * 1. 120 requests a minute from one address, preflights included, counted before anything is looked up, so that a flood
 *    of made-up keys never reaches the database: 429 with `Retry-After`.
 * 2. CORS. A request's `Origin` that the key's sender allows gets `Access-Control-Allow-Origin` with exactly this origin, on
 *    every answer, so that the script in the page can read why a message was refused. Any other origin, and every origin
 *    with a wrong key or a sender that is switched off, gets no CORS header, so the browser stops there. Never
 *    `Access-Control-Allow-Credentials`: these routes read no cookie, also not from our own web app.
 *
 * It refuses nothing else: who may send is decided by the route itself (send.ts), which a program without a browser meets too.
 */
import { FEEDBACK_SIGNATURE_HEADER, matchingAddress } from '@nexgile/platform-client'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { SENDER_FLOOD } from './limits.ts'
import { hitLimit } from './public-form.ts'
import { openSender, orgOfSenderKey } from './senders.ts'

const SEND_PATH = /^\/api\/v1\/feedback\/([^/]+)(\/files\/[^/]+)?$/
export const SENDER_CORS_ALLOWED_HEADERS = `content-type, ${FEEDBACK_SIGNATURE_HEADER.toLowerCase()}`
export const SENDER_CORS_EXPOSED_HEADERS = 'X-Request-Id, Retry-After'

export function feedbackSenderGate(deps: Pick<AppDeps, 'db' | 'rateLimitStore' | 'now'>): MiddlewareHandler<AppEnv> {
  const allows = async (key: string, origin: string): Promise<boolean> => {
    const orgId = orgOfSenderKey(key)
    if (!orgId) return false
    const sender = await deps.db.withOrg(orgId, (tx) => openSender(tx, key), { name: 'feedback.sender_gate' })
    return Boolean(sender && matchingAddress(sender.addresses, origin))
  }
  return async (c, next) => {
    const m = SEND_PATH.exec(c.req.path)
    if (!m) return next()
    c.set('routeId', m[2] ? 'specs.feedback.sendFile' : 'specs.feedback.send')
    c.set('corsByModule', true)
    await hitLimit(deps, 'sender_flood', SENDER_FLOOD, `ip:${c.get('clientIp')}`)
    const origin = c.req.header('origin')
    const allowed = origin !== undefined && (await allows(m[1]!, origin))
    if (c.req.method === 'OPTIONS') {
      const method = m[2] ? 'PUT' : 'POST'
      const headers = new Headers({ Allow: `${method}, OPTIONS` })
      if (allowed) {
        headers.set('Access-Control-Allow-Origin', origin)
        headers.set('Access-Control-Allow-Methods', method)
        headers.set('Access-Control-Allow-Headers', SENDER_CORS_ALLOWED_HEADERS)
        headers.set('Access-Control-Max-Age', '600')
      }
      return new Response(null, { status: 204, headers })
    }
    await next()
    if (!allowed) return
    c.res = new Response(c.res.body, c.res)
    c.res.headers.set('Access-Control-Allow-Origin', origin)
    c.res.headers.set('Access-Control-Expose-Headers', SENDER_CORS_EXPOSED_HEADERS)
  }
}
