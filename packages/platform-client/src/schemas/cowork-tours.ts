/**
 * The short tours of Cowork (LST-6, docs/agents/tours.md): which ones a person was offered, and where they left one. It is kept with the person, in the same place as
 * the tours of Studio and of the company map, for every organisation and every browser. What a tour shows stands in `apps/web/src/cloud/tours`.
 *
 * No switch: a tour shows only what is on in the organisation. Under /api/v1/orgs/:orgId/cowork/tours:
 *
 * GET    /          coworkTours.list      org.read
 * PUT    /:tour     coworkTours.keep      org.read
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { StudioTourLeft, StudioToursSeen } from './studio-tours.ts'

export const COWORK_TOURS = ['cowork_places'] as const
export type CoworkTourName = (typeof COWORK_TOURS)[number]

const PATH = '/api/v1/orgs/:orgId/cowork/tours'
/** What somebody has seen is theirs: a person in front of the page, never a token. */
const people = { auth: 'session', scope: 'org' } as const

export const COWORK_TOUR_ROUTES = {
  'coworkTours.list': defineRoute({ ...people, id: 'coworkTours.list', method: 'GET', path: PATH, params: z.strictObject({ orgId: Id }), response: StudioToursSeen }),
  'coworkTours.keep': defineRoute({ ...people, id: 'coworkTours.keep', method: 'PUT', path: `${PATH}/:tour`, params: z.strictObject({ orgId: Id, tour: z.enum(COWORK_TOURS) }), body: StudioTourLeft, response: z.undefined(), status: 204 }),
} as const
