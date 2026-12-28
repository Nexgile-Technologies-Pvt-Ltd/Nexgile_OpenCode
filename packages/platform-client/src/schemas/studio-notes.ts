/**
 * Notes on the pictures of a project (FLW-8, docs/agents/notes.md). The notes themselves are files of the project and are saved like every
 * other one (schemas/studio-projects.ts), also by a program. Here is only whom a note can name: a list of who sees the project, for people.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId:
 *
 * GET    /notes/people      studio.notes.people      studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { studioPeople } from './studio-rights.ts'

export const STUDIO_NOTE_LIMITS = {
  /** People that one search finds, and the characters of what is searched for. */
  found: 20,
  query: 100,
  /** Notes of one save whose people are told, and people of one note. */
  told: 20,
  people: 50,
} as const

export const StudioNotePeopleQuery = z.strictObject({ q: z.string().trim().max(STUDIO_NOTE_LIMITS.query).default('') })
/** Those who can see the project and whose name or address has the words, the nearest first. */
export const StudioNotePeople = z.strictObject({ people: z.array(z.strictObject({ id: Id, name: z.string() })).max(STUDIO_NOTE_LIMITS.found) })
export type StudioNotePeople = z.infer<typeof StudioNotePeople>

export const STUDIO_NOTE_ROUTES = {
  'studio.notes.people': defineRoute({
    ...studioPeople('members'), id: 'studio.notes.people', method: 'GET', path: '/api/v1/orgs/:orgId/studio/projects/:projectId/notes/people', params: z.strictObject({ orgId: Id, projectId: Id }), query: StudioNotePeopleQuery,
    response: StudioNotePeople,
  }),
} as const
