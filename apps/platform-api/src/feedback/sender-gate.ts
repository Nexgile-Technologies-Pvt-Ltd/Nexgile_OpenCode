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
 * 3. An address that has the right key and is not on the list is written down (`senderRefused`), so that the people of the project see
 *    that somebody tried and can allow it. A browser asks here first and then sends nothing, so nowhere else would know of it.
 *
 * It refuses nothing else: who may send is decided by the route itself (send.ts), which a program without a browser meets too.
 */
import { FEEDBACK_SIGNATURE_HEADER, matchingAddress } from '@nexgile/platform-client'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { SENDER_FLOOD } from './limits.ts'
import { hitLimit } from './public-form.ts'
import { openSender, orgOfSenderKey, senderRefused } from './senders.ts'
import { networkOf } from '../http/middleware/client-ip.ts'

/** What a browser says as the address of a page, and never `null` or an extension. */
const WEB_ORIGIN = /^https?:\/\/[^/?#@\s\\*]+$/i
const SEND_PATH = /^\/api\/v1\/feedback\/([^/]+)(\/files\/[^/]+)?$/
export const SENDER_CORS_ALLOWED_HEADERS = `content-type, ${FEEDBACK_SIGNATURE_HEADER.toLowerCase()}`
export const SENDER_CORS_EXPOSED_HEADERS = 'X-Request-Id, Retry-After'

export function feedbackSenderGate(deps: Pick<AppDeps, 'config' | 'db' | 'rateLimitStore' | 'now'>): MiddlewareHandler<AppEnv> {
  const allows = async (key: string, origin: string, isMessage: boolean): Promise<boolean> => {
    const orgId = orgOfSenderKey(key)
    if (!orgId) return false
    return await deps.db.withOrg(
      orgId,
      async (tx) => {
        const sender = await openSender(tx, key)
        if (!sender) return false
        if (matchingAddress(sender.addresses, origin)) return true
        // the page Connect tries the button from our own address
        if (isMessage && WEB_ORIGIN.test(origin) && !deps.config.allowedOrigins.includes(origin)) await senderRefused(tx, sender.id, origin, new Date(deps.now()))
        return false
      },
      { name: 'feedback.sender_gate' },
    )
  }
  return async (c, next) => {
    const m = SEND_PATH.exec(c.req.path)
    if (!m) return next()
    c.set('routeId', m[2] ? 'specs.feedback.sendFile' : 'specs.feedback.send')
    c.set('corsByModule', true)
    await hitLimit(deps, 'sender_flood', SENDER_FLOOD, `ip:${networkOf(c.get('clientIp'))}`)
    const origin = c.req.header('origin')
    const allowed = origin !== undefined && (await allows(m[1]!, origin, m[2] === undefined))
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
