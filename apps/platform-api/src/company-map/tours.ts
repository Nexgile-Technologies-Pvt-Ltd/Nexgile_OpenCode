/** The routes of the short tours of the company map (PRV-5, `COMPANY_MAP_TOUR_ROUTES`): what a person has seen is theirs, and stands beside what they have seen in Studio. */
import { COMPANY_MAP_TOURS, type COMPANY_MAP_TOUR_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import { keepTour, toursOf } from '../studio/tours/store.ts'
import { SignedIn } from './people.ts'

const READ = { action: 'company_map.read', orgFrom: 'params.orgId' } as const
const OWN = { none: 'which step of a tour somebody has seen: it is about nobody else, and changes nothing in the map' } as const

export function companyMapTourHandlers(): Handlers<typeof COMPANY_MAP_TOUR_ROUTES> {
  return {
    'companyMapTours.list': {
      authz: READ, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      handle: (ctx) => toursOf(orgScope(ctx).tx, SignedIn.of(ctx).userId, COMPANY_MAP_TOURS),
    },
    'companyMapTours.keep': {
      authz: READ, rateLimit: { key: 'user', limit: 120, windowSeconds: 60 }, audit: OWN,
      async handle(ctx, { params, body }) {
        await keepTour(orgScope(ctx).tx, SignedIn.of(ctx).userId, params.tour, body)
        return undefined
      },
    },
  }
}
