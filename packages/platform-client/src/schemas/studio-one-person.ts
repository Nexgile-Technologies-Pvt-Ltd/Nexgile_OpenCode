/**
 * What one person sees and may do in Studio, and why, what they answer for, and which keys act as them (FIN-3, docs/agents/project-members.md).
 * For Owners and Admins, before somebody changes teams or leaves.
 *
 * Under /api/v1/orgs/:orgId/studio, all of them studio.people.manage:
 *
 * GET /access/people                      studio.access.people           the people of the organisation, by name
 * GET /access/people/:userId              studio.access.person           one of them
 * GET /access/people/:userId/projects     studio.access.personProjects   the projects that they see, and why each one
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { OrgRoleSchema } from './roles.ts'
import { STUDIO_ACCESS_HOW, STUDIO_ACCESS_LIMITS } from './studio-access.ts'
import { STUDIO_PROJECT_ACCESS, STUDIO_PROJECT_RIGHTS, StudioPerson } from './studio-projects.ts'
import { studioPeople } from './studio-rights.ts'
import { STUDIO_UNIT_RIGHTS } from './studio-units.ts'

export const STUDIO_ONE_PERSON_LIMITS = {
  page: STUDIO_ACCESS_LIMITS.page,
  /** Of each other list the first ones, with how many there are. */
  shown: 100,
} as const
const L = STUDIO_ONE_PERSON_LIMITS

const Count = z.number().int().min(0)
const PageQuery = z.strictObject({ q: z.string().trim().max(STUDIO_ACCESS_LIMITS.query).default(''), offset: z.coerce.number().int().min(0).max(100_000).default(0) })

export const StudioOnePerson = z.strictObject({
  id: Id,
  name: z.string(),
  email: z.string(),
  role: OrgRoleSchema,
  /** An Owner or Admin said that they may approve versions, whatever their role is. */
  approver: z.boolean(),
  /** Until then they are in the organisation. */
  endsAt: Timestamp.nullable(),
})
export type StudioOnePerson = z.infer<typeof StudioOnePerson>
export const StudioOnePeople = z.strictObject({ people: z.array(StudioOnePerson).max(L.page), total: Count })
export type StudioOnePeople = z.infer<typeof StudioOnePeople>

/** A group through which a person has something. */
export const StudioThrough = z.strictObject({ kind: z.enum(['group', 'directory']), id: Id, name: z.string() })
export type StudioThrough = z.infer<typeof StudioThrough>
const Named = z.strictObject({ id: Id, name: z.string() })

export const StudioPersonPlace = z.strictObject({
  unit: Named,
  may: z.enum(STUDIO_UNIT_RIGHTS),
  /** Null: by themselves. */
  through: StudioThrough.nullable(),
  /** Nobody else is an administrator of this unit, Owners and Admins apart. */
  isAlone: z.boolean(),
})
export type StudioPersonPlace = z.infer<typeof StudioPersonPlace>

/** `agent`: of a project, by its id in the package. `outside`: an agent that was built elsewhere. `skill`, `table`: a decision table of the library, and `tests`: a test set. */
export const STUDIO_ANSWERS_FOR = ['agent', 'outside', 'skill', 'table', 'tests'] as const
export const StudioAnswersFor = z.strictObject({ kind: z.enum(STUDIO_ANSWERS_FOR), id: z.string(), name: z.string(), project: Named.nullable() })
export type StudioAnswersFor = z.infer<typeof StudioAnswersFor>

export const StudioPersonAccess = z.strictObject({
  person: StudioOnePerson,
  groups: z.strictObject({ items: z.array(StudioThrough).max(L.shown), total: Count }),
  units: z.strictObject({ items: z.array(StudioPersonPlace).max(L.shown), total: Count }),
  answersFor: z.strictObject({ items: z.array(StudioAnswersFor).max(L.shown), total: Count }),
  /** Projects of some people that nobody else manages. */
  onlyManagerOf: z.strictObject({ items: z.array(Named).max(L.shown), total: Count }),
  /** Tokens with which programs act as this person, and that work. */
  keys: z.strictObject({ items: z.array(z.strictObject({ id: Id, name: z.string(), lastUsedAt: Timestamp.nullable(), endsAt: Timestamp })).max(L.shown), total: Count }),
})
export type StudioPersonAccess = z.infer<typeof StudioPersonAccess>

/** Why somebody sees a project. `role`: Owners and Admins see everything that is for everybody. `everyone`: it is for everybody in the organisation. */
export const StudioSightReason = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('role') }),
  z.strictObject({ kind: z.literal('everyone') }),
  z.strictObject({
    kind: z.literal('unit'),
    /** Where they have a place: the unit of the project, one above it, or one below it (`isBelow`), from which they may look. */
    unit: Named,
    isBelow: z.boolean(),
    may: z.enum(STUDIO_PROJECT_RIGHTS),
    through: StudioThrough.nullable(),
  }),
  z.strictObject({
    kind: z.literal('entry'),
    may: z.enum(STUDIO_PROJECT_RIGHTS),
    through: StudioThrough.nullable(),
    how: z.enum(STUDIO_ACCESS_HOW),
    reason: z.string().nullable(),
    by: StudioPerson.nullable(),
    at: Timestamp,
  }),
])
export type StudioSightReason = z.infer<typeof StudioSightReason>

export const StudioPersonProject = z.strictObject({
  id: Id,
  title: z.string(),
  access: z.enum(STUDIO_PROJECT_ACCESS),
  unit: Named.nullable(),
  /** What the project lets them do. */
  may: z.enum(STUDIO_PROJECT_RIGHTS),
  /** What of it their role in the organisation does not allow. */
  roleForbids: z.array(z.enum(STUDIO_PROJECT_RIGHTS)),
  why: z.array(StudioSightReason).min(1),
})
export type StudioPersonProject = z.infer<typeof StudioPersonProject>
export const StudioPersonProjects = z.strictObject({ projects: z.array(StudioPersonProject).max(L.page), total: Count })
export type StudioPersonProjects = z.infer<typeof StudioPersonProjects>

const PEOPLE = '/api/v1/orgs/:orgId/studio/access/people' as const
const PERSON = `${PEOPLE}/:userId` as const
const ofPerson = z.strictObject({ orgId: Id, userId: Id })

export const STUDIO_ONE_PERSON_ROUTES = {
  'studio.access.people': defineRoute({ ...studioPeople('members'), id: 'studio.access.people', method: 'GET', path: PEOPLE, params: z.strictObject({ orgId: Id }), query: PageQuery, response: StudioOnePeople }),
  'studio.access.person': defineRoute({ ...studioPeople('members'), id: 'studio.access.person', method: 'GET', path: PERSON, params: ofPerson, response: StudioPersonAccess }),
  'studio.access.personProjects': defineRoute({ ...studioPeople('members'), id: 'studio.access.personProjects', method: 'GET', path: `${PERSON}/projects`, params: ofPerson, query: PageQuery, response: StudioPersonProjects }),
} as const
