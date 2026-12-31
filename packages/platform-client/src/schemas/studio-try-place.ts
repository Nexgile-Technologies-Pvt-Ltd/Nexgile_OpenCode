/**
 * Where a person can talk with an agent of a package (MDL-4, docs/agents/try-a-draft.md, "From the models of a Runtime"), or improve it from what went wrong
 * (EVA-4, docs/agents/improve.md): for a link of the Console of a Runtime, which knows its own number and the package, and neither the organisation nor the project.
 *
 * GET /api/v1/me/studio/try-place   me.tryPlace.find   one's own organisations; 404 for everything that this person does not see
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'

/** What somebody wants to do there. It says which switches have to be on. */
export const STUDIO_PLACES_FOR = ['try', 'improve'] as const
export const StudioTryPlaceQuery = z.strictObject({ runtime: Id, package: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/), for: z.enum(STUDIO_PLACES_FOR).default('try') })

export const StudioTryPlace = z.strictObject({ orgSlug: z.string().min(1).max(100), projectId: Id })
export type StudioTryPlace = z.infer<typeof StudioTryPlace>

export const STUDIO_TRY_PLACE_ROUTES = {
  'me.tryPlace.find': defineRoute({ id: 'me.tryPlace.find', method: 'GET', path: '/api/v1/me/studio/try-place', query: StudioTryPlaceQuery, response: StudioTryPlace, auth: 'session', scope: 'user' }),
} as const
