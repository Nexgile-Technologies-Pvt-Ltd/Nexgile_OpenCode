/**
 * The short tours of the company map (PRV-5, docs/agents/tours.md): which ones a person was offered, and where they left one. It is kept with the person, in the same
 * place as the tours of Studio, for every organisation and every browser. What a tour shows stands in `apps/web/src/company-map/tours`.
 *
 * Both need the switch `cloud.company_map`. Under /api/v1/orgs/:orgId/company-map/tours:
 *
 * GET    /          companyMapTours.list      company_map.read
 * PUT    /:tour     companyMapTours.keep      company_map.read
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { StudioTourLeft, StudioToursSeen } from './studio-tours.ts'

export const COMPANY_MAP_TOURS = ['map_ask', 'map_graph'] as const
export type CompanyMapTourName = (typeof COMPANY_MAP_TOURS)[number]

const PATH = '/api/v1/orgs/:orgId/company-map/tours'
/** What somebody has seen is theirs: a person in front of the page, never a token. */
const people = { auth: 'session', scope: 'org' } as const

export const COMPANY_MAP_TOUR_ROUTES = {
  'companyMapTours.list': defineRoute({ ...people, id: 'companyMapTours.list', method: 'GET', path: PATH, params: z.strictObject({ orgId: Id }), response: StudioToursSeen }),
  'companyMapTours.keep': defineRoute({ ...people, id: 'companyMapTours.keep', method: 'PUT', path: `${PATH}/:tour`, params: z.strictObject({ orgId: Id, tour: z.enum(COMPANY_MAP_TOURS) }), body: StudioTourLeft, response: z.undefined(), status: 204 }),
} as const
