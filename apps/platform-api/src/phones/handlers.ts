/** The licence of the Android tools (MCH-8; schemas: `@nexgile/platform-client` schemas/phones.ts). Every member reads whether it is accepted, owners and admins accept it and take that back. */
import { ANDROID_LICENCE, type ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import { actingPerson } from '../http/acting.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { acceptLicence, licenceOf, withdrawLicence } from './store.ts'

type Routes = typeof ROUTES
type PhonesRouteId = 'orgs.phones.get' | 'orgs.phones.setLicence'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

export function phonesHandlers(deps: AppDeps): { [Id in PhonesRouteId]: HandlerDef<Routes[Id]> } {
  return {
    'orgs.phones.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return licenceOf(orgScope(ctx).tx)
      },
    },

    'orgs.phones.setLicence': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: 'recorded as org.phone_licence_accepted or org.phone_licence_withdrawn when it changed' },
      async handle(ctx, { params: { orgId }, body }) {
        const userId = actingPerson(ctx)
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        // The page was open since before there was a newer text
        if (body.isAccepted && body.licence !== ANDROID_LICENCE.date) throw new ApiError('conflict', 'There is a newer text of the licence.', { details: { reason: 'licence_changed', licence: ANDROID_LICENCE.date } })
        const hasChanged = body.isAccepted ? await acceptLicence(tx, userId, new Date(deps.now())) : await withdrawLicence(tx)
        if (hasChanged) {
          await deps.auditSink.record(
            {
              action: body.isAccepted ? 'org.phone_licence_accepted' : 'org.phone_licence_withdrawn',
              orgId,
              actor: { type: 'user', id: userId },
              target: { type: 'organization', id: orgId },
              outcome: 'success',
              details: body.isAccepted ? { licence: ANDROID_LICENCE.date } : {},
              requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent'),
            },
            tx,
          )
        }
        return licenceOf(tx)
      },
    },
  }
}
