/** The routes of the short tours of Cowork (LST-6, `COWORK_TOUR_ROUTES`): what a person has seen is theirs, and stands beside what they have seen in Studio and the company map. */
import { COWORK_TOURS, type COWORK_TOUR_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import { keepTour, toursOf } from '../studio/tours/store.ts'

const READ = { action: 'org.read', orgFrom: 'params.orgId' } as const
const OWN = { none: 'which step of a tour somebody has seen: it is about nobody else, and changes nothing in the organisation' } as const

function personOf({ principal }: RequestContext): string {
  if (principal.kind !== 'user') throw new ApiError('unauthenticated')
  return principal.userId
}

export function coworkTourHandlers(): Handlers<typeof COWORK_TOUR_ROUTES> {
  return {
    'coworkTours.list': {
      authz: READ, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      handle: (ctx) => toursOf(orgScope(ctx).tx, personOf(ctx), COWORK_TOURS),
    },
    'coworkTours.keep': {
      authz: READ, rateLimit: { key: 'user', limit: 120, windowSeconds: 60 }, audit: OWN,
      async handle(ctx, { params, body }) {
        await keepTour(orgScope(ctx).tx, personOf(ctx), params.tour, body)
        return undefined
      },
    },
  }
}
