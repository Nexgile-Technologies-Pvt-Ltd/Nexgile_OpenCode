/**
 * Programmes (SGN-4, docs/specs/programmes.md): several projects that build one thing. A programme is a project of the
 * kind `programme`: its own documents, features, knowledge, approvals and search, its members and roles are a project's,
 * by the same routes (`/spec-projects/:projectId` with the programme's id). What is new is which projects are in it.
 * Being in a programme gives no right on its projects: whoever has no role on one reads its name alone, and the numbers
 * its own people publish.
 *
 * GET    /api/v1/orgs/:orgId/programmes                                            specs.programmes.list           org.read, those the caller sees
 * POST   /api/v1/orgs/:orgId/programmes                                            specs.programmes.create         specs.project.create
 * GET    /api/v1/orgs/:orgId/programmes/:programmeId                               specs.programmes.get            project.view on the programme
 * POST   /api/v1/orgs/:orgId/programmes/:programmeId/projects                      specs.programmes.addProject     project.manage on the programme, and a role on the project
 * DELETE /api/v1/orgs/:orgId/programmes/:programmeId/projects/:projectId           specs.programmes.removeProject  project.manage on the programme
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/programmes                   specs.programmes.ofProject      project.manage on the project
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/programmes/:programmeId      specs.programmes.publish        project.manage on the project
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/programmes/:programmeId      specs.programmes.leave          project.manage on the project
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { CreateSpecProjectBody, SpecProject, SpecProjectDetail, SpecsRoleSchema } from './specs.ts'

export const PROGRAMME_LIMITS = {
  /** Programmes of an organisation that are not archived. */
  perOrg: 100,
  /** Projects of one programme. */
  projects: 100,
} as const

const L = PROGRAMME_LIMITS

/** A programme in the list, with the caller's role on it and how many projects it has. */
export const ProgrammeListItem = SpecProject.extend({ myRole: SpecsRoleSchema, projectsCount: z.number().int().min(0).max(L.projects) })
export type ProgrammeListItem = z.output<typeof ProgrammeListItem>
export const Programmes = z.strictObject({ items: z.array(ProgrammeListItem).max(L.perOrg) })
export type Programmes = z.output<typeof Programmes>

/** A project of a programme, as the caller may know it. */
export const ProgrammeProject = z.strictObject({
  id: Id,
  name: z.string().max(120),
  /** Null without a role on the project: then its name is all they read. */
  key: z.string().max(6).nullable(),
  myRole: SpecsRoleSchema.nullable(),
  archived: z.boolean(),
  /** Its people publish its numbers to the programme. */
  publishes: z.boolean(),
  addedAt: Timestamp,
})
export type ProgrammeProject = z.output<typeof ProgrammeProject>

export const Programme = z.strictObject({
  id: Id,
  projects: z.array(ProgrammeProject).max(L.projects),
  /** The caller may add projects to it and take them out. */
  mayManage: z.boolean(),
})
export type Programme = z.output<typeof Programme>

export const AddProgrammeProjectBody = z.strictObject({ projectId: Id })
export type AddProgrammeProjectBody = z.input<typeof AddProgrammeProjectBody>

/** A programme a project is in, as the project's Owners and Admins read it. */
export const ProjectProgramme = z.strictObject({
  id: Id,
  name: z.string().max(120),
  /** Null without a role on the programme. */
  key: z.string().max(6).nullable(),
  publishes: z.boolean(),
  addedAt: Timestamp,
  addedByName: z.string().max(200).nullable(),
})
export type ProjectProgramme = z.output<typeof ProjectProgramme>
export const ProjectProgrammes = z.strictObject({ items: z.array(ProjectProgramme).max(L.perOrg) })
export type ProjectProgrammes = z.output<typeof ProjectProgrammes>

export const PublishToProgrammeBody = z.strictObject({ publishes: z.boolean() })
export type PublishToProgrammeBody = z.input<typeof PublishToProgrammeBody>

const ORG = '/api/v1/orgs/:orgId'
const BASE = `${ORG}/programmes`
const OF_PROJECT = `${ORG}/spec-projects/:projectId/programmes`
const OrgParams = z.strictObject({ orgId: Id })
const ProgrammeParams = OrgParams.extend({ programmeId: Id })
const ProjectParams = OrgParams.extend({ projectId: Id })
const PairParams = OrgParams.extend({ programmeId: Id, projectId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_PROGRAMME_ROUTES = {
  'specs.programmes.list': defineRoute({ id: 'specs.programmes.list', method: 'GET', path: BASE, params: OrgParams, response: Programmes, ...session }),
  'specs.programmes.create': defineRoute({ id: 'specs.programmes.create', method: 'POST', path: BASE, params: OrgParams, body: CreateSpecProjectBody, response: SpecProjectDetail, status: 201, idempotency: 'supported', ...session }),
  'specs.programmes.get': defineRoute({ id: 'specs.programmes.get', method: 'GET', path: `${BASE}/:programmeId`, params: ProgrammeParams, response: Programme, ...session }),
  'specs.programmes.addProject': defineRoute({ id: 'specs.programmes.addProject', method: 'POST', path: `${BASE}/:programmeId/projects`, params: ProgrammeParams, body: AddProgrammeProjectBody, response: Programme, ...session }),
  'specs.programmes.removeProject': defineRoute({ id: 'specs.programmes.removeProject', method: 'DELETE', path: `${BASE}/:programmeId/projects/:projectId`, params: PairParams, response: z.undefined(), status: 204, ...session }),
  'specs.programmes.ofProject': defineRoute({ id: 'specs.programmes.ofProject', method: 'GET', path: OF_PROJECT, params: ProjectParams, response: ProjectProgrammes, ...session }),
  'specs.programmes.publish': defineRoute({ id: 'specs.programmes.publish', method: 'PATCH', path: `${OF_PROJECT}/:programmeId`, params: PairParams, body: PublishToProgrammeBody, response: ProjectProgramme, ...session }),
  'specs.programmes.leave': defineRoute({ id: 'specs.programmes.leave', method: 'DELETE', path: `${OF_PROJECT}/:programmeId`, params: PairParams, response: z.undefined(), status: 204, ...session }),
} as const
