/** The routes of the short tours of Studio (LIB-5, `STUDIO_TOUR_ROUTES`): a person reads and writes only what is theirs. */
import { STUDIO_TOURS, type STUDIO_TOUR_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import { actorOf } from '../projects/routes.ts'
import { keepTour, toursOf } from './store.ts'

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const OWN = { none: 'which step of a tour somebody has seen: it is about nobody else, and changes nothing in Studio' } as const

export function studioTourHandlers(): Handlers<typeof STUDIO_TOUR_ROUTES> {
  return {
    'studio.tours.list': {
      authz: VIEW, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      handle: (ctx) => toursOf(orgScope(ctx).tx, actorOf(ctx).userId, STUDIO_TOURS),
    },
    'studio.tours.keep': {
      authz: VIEW, rateLimit: { key: 'user', limit: 120, windowSeconds: 60 }, audit: OWN,
      async handle(ctx, { params, body }) {
        await keepTour(orgScope(ctx).tx, actorOf(ctx).userId, params.tour, body)
        return undefined
      },
    },
  }
}
