/**
 * The short tours of Studio (LIB-5, docs/agents/tours.md): which ones a person was offered, and where they left one. It is kept with the person, for every
 * organisation and every browser. What a tour shows stands in `apps/web/src/studio/tours`.
 *
 * Every route needs the switch `studio.gaps.lib` beside `studio.enabled`. Under /api/v1/orgs/:orgId/studio/tours:
 *
 * GET    /          studio.tours.list      studio.project.view
 * PUT    /:tour     studio.tours.keep      studio.project.view
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_TOURS = ['chat', 'first_project'] as const
export type StudioTourName = (typeof STUDIO_TOURS)[number]

const left = {
  /** The step at which they left it. Null: they were offered it, or it is over. */
  step: z.string().regex(/^[a-z_]{1,40}$/).nullable(),
  /** The page on which that step stood, such as `o/acme/studio/store`. It is no address of another place. */
  address: z.string().max(500).regex(/^[a-z][\w.~%-]*(?:\/[\w.~%-]+)*$/).nullable(),
}

export const StudioToursSeen = z.strictObject({
  tours: z.array(z.strictObject({ tour: z.string(), ...left })),
  /** No tour comes by itself any more. */
  quiet: z.boolean(),
})
export type StudioToursSeen = z.infer<typeof StudioToursSeen>

export const StudioTourLeft = z
  .strictObject({ ...left, quiet: z.boolean().default(false) })
  .refine(({ step, address }) => step !== null || address === null, { path: ['address'], message: 'a tour that is over has no page' })
export type StudioTourLeft = z.input<typeof StudioTourLeft>

const PATH = '/api/v1/orgs/:orgId/studio/tours'

export const STUDIO_TOUR_ROUTES = {
  'studio.tours.list': defineRoute({ ...studioRead, id: 'studio.tours.list', method: 'GET', path: PATH, params: z.strictObject({ orgId: Id }), response: StudioToursSeen }),
  'studio.tours.keep': defineRoute({ ...studioWrite, id: 'studio.tours.keep', method: 'PUT', repeatable: true, path: `${PATH}/:tour`, params: z.strictObject({ orgId: Id, tour: z.enum(STUDIO_TOURS) }), body: StudioTourLeft, response: z.undefined(), status: 204 }),
} as const
