/**
 * Deputies (SGN-8, docs/specs/deputies.md): somebody who stands in for a person from one day to another, in all
 * projects or in chosen ones. While it lasts both may act: the deputy approves in the person's steps ("Dana for Kim"),
 * and hears of what the person is asked. Nobody gets more rights on a document than they have.
 *
 * GET    /api/v1/orgs/:orgId/spec-deputies                 specs.deputies.list     one's own; with `projectId` or as an
 *                                                                                  owner or admin, other people's too
 * POST   /api/v1/orgs/:orgId/spec-deputies                 specs.deputies.set      for oneself, or for somebody who is ill
 * PATCH  /api/v1/orgs/:orgId/spec-deputies/:deputyId       specs.deputies.change
 * DELETE /api/v1/orgs/:orgId/spec-deputies/:deputyId       specs.deputies.end
 *
 * For somebody else: the organisation's owners and admins (`member.remove`), and a project's Owners and Admins
 * (`specs.members.manage`) for that project alone.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { TimeZone } from './workspaces.ts'

export const DEPUTY_LIMITS = {
  /** Current and coming ones of one person. */
  perPerson: 20,
  /** Projects one of them names. */
  projects: 50,
  /** Days from the first to the last. */
  days: 366,
  /** Days from today to the first. */
  aheadDays: 366,
  /** What a list answers. */
  listed: 500,
  /** Projects a list names in which the deputy's role is too low. */
  missing: 20,
} as const

const L = DEPUTY_LIMITS
const Day = z.iso.date()
const Person = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })
const ProjectRef = z.strictObject({ id: Id, key: z.string(), name: z.string() })
const ProjectRole = z.enum(['owner', 'admin', 'editor', 'commenter', 'viewer'])

/** A project in which the deputy cannot approve for the person: `needs` is the lowest role that could. */
export const DeputyMissingRole = z.strictObject({ project: ProjectRef, needs: ProjectRole, has: ProjectRole.nullable() })
export type DeputyMissingRole = z.output<typeof DeputyMissingRole>

export const SpecDeputy = z.strictObject({
  id: Id,
  /** Who is away. */
  person: Person,
  /** Who stands in. */
  deputy: Person,
  /** The first and the last day, both included, in `timeZone`. */
  from: Day,
  until: Day,
  timeZone: z.string(),
  state: z.enum(['now', 'later']),
  /** Null: in every project. */
  projects: z.array(ProjectRef).max(L.projects).nullable(),
  /** Chosen projects the caller cannot see. */
  otherProjects: z.number().int().min(0),
  /** Where it helps nobody, of the projects the caller sees. */
  missing: z.array(DeputyMissingRole).max(L.missing),
  /** Who set it when it was not the person. */
  setBy: Person.nullable(),
  mayChange: z.boolean(),
  /** The deputy may say no at any time. */
  mayEnd: z.boolean(),
})
export type SpecDeputy = z.output<typeof SpecDeputy>

export const SpecDeputies = z.strictObject({ items: z.array(SpecDeputy).max(L.listed) })
export type SpecDeputies = z.output<typeof SpecDeputies>

const Projects = z
  .array(Id)
  .min(1)
  .max(L.projects)
  .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, { message: 'must not repeat a project' })
  .nullable()

export const SetSpecDeputyBody = z
  .strictObject({
    /** Who is away; oneself when absent. */
    userId: Id.optional(),
    deputyUserId: Id,
    from: Day,
    until: Day,
    timeZone: TimeZone,
    projectIds: Projects,
  })
  .refine((b) => b.from <= b.until, { path: ['until'], message: 'must not be before the first day' })
export type SetSpecDeputyBody = z.input<typeof SetSpecDeputyBody>

export const ChangeSpecDeputyBody = z
  .strictObject({ deputyUserId: Id.optional(), from: Day.optional(), until: Day.optional(), timeZone: TimeZone.optional(), projectIds: Projects.optional(),
    /** What the person saw: when somebody else changed the same since, nothing changes, 409 `conflict` with the reason `changed_meanwhile` and what stands there `now`. */
    was: z.strictObject({ deputyUserId: Id.optional(), from: Day.optional(), until: Day.optional(), timeZone: z.string().max(200).optional(), projectIds: z.array(Id).max(L.projects).nullable().optional() }).optional(),
  })
  .refine(({ was: _, ...b }) => Object.values(b).some((v) => v !== undefined), { message: 'must change something' })
export type ChangeSpecDeputyBody = z.input<typeof ChangeSpecDeputyBody>

const BASE = '/api/v1/orgs/:orgId/spec-deputies'
const OrgParams = z.strictObject({ orgId: Id })
const DeputyParams = OrgParams.extend({ deputyId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_DEPUTY_ROUTES = {
  'specs.deputies.list': defineRoute({ id: 'specs.deputies.list', method: 'GET', path: BASE, params: OrgParams, query: z.strictObject({ projectId: Id.optional() }), response: SpecDeputies, ...session }),
  'specs.deputies.set': defineRoute({ id: 'specs.deputies.set', method: 'POST', path: BASE, params: OrgParams, body: SetSpecDeputyBody, response: SpecDeputy, status: 201, idempotency: 'supported', ...session }),
  'specs.deputies.change': defineRoute({ id: 'specs.deputies.change', method: 'PATCH', path: `${BASE}/:deputyId`, params: DeputyParams, body: ChangeSpecDeputyBody, response: SpecDeputy, ...session }),
  'specs.deputies.end': defineRoute({ id: 'specs.deputies.end', method: 'DELETE', path: `${BASE}/:deputyId`, params: DeputyParams, response: z.undefined(), status: 204, ...session }),
} as const
