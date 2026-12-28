/** The routes of the short tours of Studio (LIB-5, `STUDIO_TOUR_ROUTES`): a person reads and writes only what is theirs (`user_tours`, migration 0518). */
import type { STUDIO_TOUR_ROUTES, StudioToursSeen } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import { actorOf } from '../projects/routes.ts'

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const OWN = { none: 'which step of a tour somebody has seen: it is about nobody else, and changes nothing in Studio' } as const

type Row = StudioToursSeen['tours'][number] & { quiet: boolean }

export function studioTourHandlers(): Handlers<typeof STUDIO_TOUR_ROUTES> {
  return {
    'studio.tours.list': {
      authz: VIEW,
      rateLimit: { key: 'user', limit: 240, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        const rows = await orgScope(ctx).tx.named('studio.tours_of_person')<Row>`select tour, step, address, quiet from user_tours where user_id = ${actorOf(ctx).userId} order by tour`
        return { tours: rows.map(({ tour, step, address }) => ({ tour, step, address })), quiet: rows.some(({ quiet }) => quiet) }
      },
    },
    'studio.tours.keep': {
      authz: VIEW,
      rateLimit: { key: 'user', limit: 120, windowSeconds: 60 },
      audit: OWN,
      async handle(ctx, { params, body }) {
        await orgScope(ctx).tx.named('studio.keep_tour')`
          insert into user_tours (user_id, tour, step, address, quiet) values (${actorOf(ctx).userId}, ${params.tour}, ${body.step}, ${body.address}, ${body.quiet})
          on conflict (user_id, tour) do update set step = excluded.step, address = excluded.address, quiet = user_tours.quiet or excluded.quiet, changed_at = now()`
        return undefined
      },
    },
  }
}
