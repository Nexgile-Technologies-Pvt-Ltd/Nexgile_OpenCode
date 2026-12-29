/**
 * A role on a part of a project only (SGN-7, docs/specs/areas.md). An area is a feature of the feature tree with everything
 * under it; specs, work items, tests and knowledge files belong to it by the features the specs change.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/area-members                 specs.areas.list     specs.members.manage
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/area-members/:userId         specs.areas.put      specs.members.manage
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/area-members/:userId         specs.areas.remove   specs.members.manage
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/area-readers?documentIds=…   specs.areas.readers  specs.document.edit
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/people/:userId/sees          specs.areas.sees     specs.members.manage
 *
 * Only a member of the organisation without a role on the whole project gets one (422 `not_org_member`, 409
 * `project_member`), and only in a project of its own members (409 `project_open`: where the whole organisation reads
 * everything, a part would take nothing away).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, OpenedAt, Timestamp } from './common.ts'
import { SpecDocumentKindSchema } from './specs.ts'

/** The roles somebody can have on a part of a project, highest first. */
export const SPECS_AREA_ROLES = ['editor', 'commenter', 'viewer'] as const
export type SpecsAreaRole = (typeof SPECS_AREA_ROLES)[number]
export const SpecsAreaRoleSchema = z.enum(SPECS_AREA_ROLES)

export const SPECS_AREA_LIMITS = {
  /** People with a role on parts of one project. */
  membersPerProject: 200,
  /** Areas of one person in one project. */
  areasPerMember: 20,
  /** Documents asked about at once (`specs.areas.readers`). */
  documentsPerQuestion: 50,
  /** Rows of each kind that "What can this person see?" names; the numbers count all of them. */
  namedPerKind: 200,
} as const

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PersonParams = z.strictObject({ orgId: Id, projectId: Id, userId: Id })

/** A feature that is an area, with everything under it. */
export const SpecArea = z.strictObject({ documentId: Id, title: z.string().max(200) })
export type SpecArea = z.infer<typeof SpecArea>

export const SpecAreaMember = z.strictObject({
  userId: Id,
  displayName: z.string().max(200).nullable(),
  role: SpecsAreaRoleSchema,
  /** By title. Empty when every feature they were given is deleted: they see nothing then. */
  areas: z.array(SpecArea).max(SPECS_AREA_LIMITS.areasPerMember),
  addedBy: Id.nullable(),
  addedAt: Timestamp,
  updatedAt: Timestamp,
})
export type SpecAreaMember = z.infer<typeof SpecAreaMember>

export const SpecAreaMembersList = z.strictObject({
  items: z.array(SpecAreaMember).max(SPECS_AREA_LIMITS.membersPerProject),
  /** The whole organisation reads this project, so the roles in the list take nothing away until it is private again. */
  isOpen: z.boolean(),
})
export type SpecAreaMembersList = z.infer<typeof SpecAreaMembersList>

export const PutSpecAreaMemberBody = z.strictObject({
  role: SpecsAreaRoleSchema,
  documentIds: z
    .array(Id)
    .min(1)
    .max(SPECS_AREA_LIMITS.areasPerMember)
    .refine((ids) => new Set(ids).size === ids.length, 'names a feature twice'),
  /** The `updatedAt` of the part as the form was opened with it: what another Admin gave or took since is not undone unseen. */
  expectedUpdatedAt: OpenedAt,
})
export type PutSpecAreaMemberBody = z.infer<typeof PutSpecAreaMemberBody>

/** Somebody who sees a feature because of an area. */
export const SpecAreaReader = z.strictObject({
  userId: Id,
  displayName: z.string().max(200).nullable(),
  /** A guest of the organisation (SGN-2), by the mail domain they signed in with; null for a member. */
  guestDomain: z.string().max(255).nullable(),
  /** The area the feature is in: itself, or one above it. */
  area: SpecArea,
})
export type SpecAreaReader = z.infer<typeof SpecAreaReader>

export const SpecAreaReaders = z.strictObject({
  /** For each document asked about, who sees it only because of an area; people with a role on the project see all of it. */
  items: z.array(z.strictObject({ documentId: Id, readers: z.array(SpecAreaReader) })),
})
export type SpecAreaReaders = z.infer<typeof SpecAreaReaders>

const Named = z.strictObject({ id: Id, title: z.string().max(300) })
const some = <T extends z.ZodType>(item: T) => z.strictObject({ count: z.number().int().nonnegative(), items: z.array(item).max(SPECS_AREA_LIMITS.namedPerKind) })

/** What a person sees of a project (`specs.areas.sees`), worked out by the rule that decides it. */
export const SpecPersonSees = z.strictObject({
  userId: Id,
  displayName: z.string().max(200).nullable(),
  /**
   * `project`: everything, by a role on it, as an Owner or Admin of the organisation, or because the whole organisation reads it.
   * `areas`: the parts below. `documents`: only documents that were shared with them. `nothing`: none of these.
   */
  sees: z.enum(['project', 'areas', 'documents', 'nothing']),
  /** Their role on the project, or on the areas; null without one. */
  role: z.string().max(20).nullable(),
  areas: z.array(SpecArea).max(SPECS_AREA_LIMITS.areasPerMember),
  features: some(Named),
  specs: some(Named.extend({ slug: z.string().max(120) })),
  /** Documents of those specs, and documents shared with the person on their own. */
  documents: z.number().int().nonnegative(),
  shared: some(Named.extend({ kind: SpecDocumentKindSchema })),
  workItems: z.number().int().nonnegative(),
  testCases: z.number().int().nonnegative(),
  knowledgeFiles: some(Named),
})
export type SpecPersonSees = z.infer<typeof SpecPersonSees>

export const SPECS_AREA_ROUTES = {
  'specs.areas.list': defineRoute({
    id: 'specs.areas.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/area-members',
    params: ProjectParams,
    response: SpecAreaMembersList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.areas.put': defineRoute({
    id: 'specs.areas.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/area-members/:userId',
    params: PersonParams,
    body: PutSpecAreaMemberBody,
    response: SpecAreaMember,
    auth: 'session',
    scope: 'org',
  }),
  'specs.areas.remove': defineRoute({
    id: 'specs.areas.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/area-members/:userId',
    params: PersonParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.areas.readers': defineRoute({
    id: 'specs.areas.readers',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/area-readers',
    params: ProjectParams,
    query: z.strictObject({
      /** Features, by id, with commas between them. */
      documentIds: z
        .string()
        .max(SPECS_AREA_LIMITS.documentsPerQuestion * 37)
        .transform((v) => v.split(',').filter(Boolean))
        .pipe(z.array(Id).min(1).max(SPECS_AREA_LIMITS.documentsPerQuestion)),
    }),
    response: SpecAreaReaders,
    auth: 'session',
    scope: 'org',
  }),
  'specs.areas.sees': defineRoute({
    id: 'specs.areas.sees',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/people/:userId/sees',
    params: PersonParams,
    response: SpecPersonSees,
    auth: 'session',
    scope: 'org',
  }),
} as const
