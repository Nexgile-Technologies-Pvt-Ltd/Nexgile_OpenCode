/**
 * What the page of a document asks for before anything else: its project, its spec and the document (SPC-01, SHL-6). The
 * web app asks while the code of the page is on the way, so these three routes and their schemas are in the first
 * JavaScript of every page (`apps/web/src/shell/api-routes.ts`). Everything else about projects and specs is in
 * `specs.ts`, which hands these on: put a schema here only when one of the three answers needs it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** Project roles, highest first (the permission matrix is in apps/platform-api/src/specs/authz.ts and docs/specs/roles.md). */
export const SPECS_ROLES = ['owner', 'admin', 'editor', 'commenter', 'viewer'] as const
export type SpecsRole = (typeof SPECS_ROLES)[number]
export const SpecsRoleSchema = z.enum(SPECS_ROLES)

/** What a project role may do (`allowed` in a project's answer). */
export const SPECS_ACTIONS = [
  'project.view',
  'project.manage',
  'project.delete',
  'members.manage',
  'repositories.manage',
  'spec.create',
  'spec.delete',
  'document.read',
  'document.edit',
  'document.suggest',
  'document.comment',
  'suggestion.decide',
  'comment.moderate',
  'phase.approve',
  'phase.reopen',
  'version.name',
  'version.restore',
  'workItem.write',
  'workItem.delete',
  'repo.export',
  'repo.import',
] as const
export type SpecsAction = (typeof SPECS_ACTIONS)[number]
export const SpecsActionSchema = z.enum(SPECS_ACTIONS)

export const SPEC_PROJECT_VISIBILITIES = ['private', 'organisation'] as const
export const SpecProjectVisibilitySchema = z.enum(SPEC_PROJECT_VISIBILITIES)

/** Kept in step with `@nexgile/spec-model` (this package imports only zod). */
export const SpecTypeSchema = z.enum(['feature', 'bugfix'])
export const SpecFlowSchema = z.enum(['requirements-first', 'design-first', 'bugfix', 'quick'])
export const SpecDesignLevelSchema = z.enum(['high-level', 'low-level'])
/** The documents of a spec, and the project-level documents of later issues (project skills: SSK-1; a knowledge note's text: KB-3; features: DOC-1). `contract`: an API contract of a spec (DSI-1). */
export const SpecDocumentKindSchema = z.enum(['requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'system_design', 'skill', 'knowledge', 'feature', 'contract'])
export const SpecDocumentLockSchema = z.enum(['none', 'approved'])

/** Largest text of an API contract (`contract`, DSI-1), in UTF-8 bytes. */
export const SPEC_CONTRACT_MAX_BYTES = 2_097_152

// ---- projects ----

export const SpecProject = z.strictObject({
  id: Id,
  key: z.string().max(6),
  name: z.string().max(120),
  description: z.string().max(2000).nullable(),
  visibility: SpecProjectVisibilitySchema,
  /** SGN-4: it is a programme (schemas/specs-programmes.ts). Absent for every other project. */
  kind: z.literal('programme').optional(),
  /**
   * RPL-9: the system it describes was switched off on this day, so the project can only be read. `replacedBy`: the
   * project of the system that took its place, null when the caller may not see it. Absent for every other project.
   */
  switchedOff: z.strictObject({ on: z.string(), replacedBy: z.strictObject({ key: z.string(), name: z.string(), /** The parity plan that says what was done; absent for who cannot open it there: a guest, somebody with a part. */ planId: Id.optional() }).nullable() }).optional(),
  /** KNW-4: nobody is named with what was said in a meeting. Absent where names are kept. */
  speakerNames: z.literal(false).optional(),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

/**
 * SPJ-1: the parts **Copy project** can copy, in the order it copies them: the product, steering and design documents
 * (the design categories with them), the folders of the specification (DOC-7) with those documents in them, the feature documents (DOC-1; the specs that change them stay behind), the skills, the project's templates and terms (DSI-4), the work item labels, the phases (their
 * dates moved to start today), the settings (pull request and drift check settings, the work item statuses), and
 * the automations (turned off, run as the person copying). Specs, work items, feedback, members, repositories,
 * comments and versions are never copied.
 */
export const PROJECT_COPY_PARTS = ['product', 'steering', 'design', 'folders', 'features', 'skills', 'templates', 'terms', 'labels', 'phases', 'settings', 'automations'] as const
export const ProjectCopyPartSchema = z.enum(PROJECT_COPY_PARTS)
export type ProjectCopyPart = z.infer<typeof ProjectCopyPartSchema>

/** #2408: a project that was made as a copy, and is without some of what was asked for. */
export const UnfinishedProjectCopy = z.strictObject({
  /** `running`: it is still being copied; `failed`: it stopped at `failedPart`. */
  state: z.enum(['running', 'failed']),
  done: z.array(ProjectCopyPartSchema),
  left: z.array(ProjectCopyPartSchema).min(1),
  failedPart: ProjectCopyPartSchema.nullable(),
  /** The error code that stopped it; `interrupted` when its server was stopped in the middle. */
  error: z.string().max(64).nullable(),
  /** The project it is copied from; null when that is deleted, or the caller may not open all of it. */
  source: z.strictObject({ key: z.string(), name: z.string() }).nullable(),
  /** Whether the caller may copy the rest: not without the old project (`noSource`), nor with a role that makes no projects (`notAllowed`). */
  rest: z.enum(['yes', 'noSource', 'notAllowed']),
})
export type UnfinishedProjectCopy = z.infer<typeof UnfinishedProjectCopy>

/** A project with the caller's effective role and what it allows. */
export const SpecProjectDetail = SpecProject.extend({
  myRole: SpecsRoleSchema,
  allowed: z.array(SpecsActionSchema).max(SPECS_ACTIONS.length),
  /**
   * IMP-10: the caller is one of the project's security contacts, or is on the list of one of its security findings, so
   * the app shows them the page. Absent for anyone else, whether the project has findings or not.
   */
  securityFindings: z.literal(true).optional(),
  /**
   * SGN-7: the caller has a role on these parts of the project only: features, with everything under them and what belongs to
   * those. Absent for everybody with a role on all of it. Empty when the features are gone.
   */
  areas: z.array(z.strictObject({ documentId: Id, title: z.string().max(200) })).max(20).optional(),
  /**
   * SGN-7: somebody else has a role on a part of this project only, so moving a feature can change who sees it. For people
   * who may move one; absent when nobody has.
   */
  hasParts: z.literal(true).optional(),
  /** SGN-11: something was signed in it, so it is not deleted for good 30 days after it was archived. For people who may archive it. */
  staysStored: z.literal(true).optional(),
  /** SGN-10: the caller is a guest of the organisation, with this role on the project: its members, settings and other projects are not theirs. */
  guest: z.literal(true).optional(),
  /** #2408: the project is a copy that is not whole. For people who may archive it; absent for everybody else, and once everything is there. */
  unfinishedCopy: UnfinishedProjectCopy.optional(),
  /**
   * RPL-9: the project can only be read, and the caller still reads what whoever writes in a project reads of it: the sets of questions
   * with their answers, the interviews, the checks of the rules. Absent for a Viewer and a Commenter, and for every project that is at work.
   */
  readsRecords: z.literal(true).optional(),
})

// ---- specs ----

const PhaseApproval = z.strictObject({ approvedAt: Timestamp })

/** A spec's workflow (the desktop app's `workflow.json` without its chat session). */
export const SpecWorkflow = z.strictObject({
  version: z.literal(1),
  flow: SpecFlowSchema,
  designLevel: SpecDesignLevelSchema.optional(),
  approvals: z.strictObject({
    requirements: PhaseApproval.optional(),
    bugfix: PhaseApproval.optional(),
    design: PhaseApproval.optional(),
    tasks: PhaseApproval.optional(),
  }),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

export const SpecDocumentSummary = z.strictObject({
  id: Id,
  kind: SpecDocumentKindSchema,
  title: z.string().max(200),
  revision: z.number().int().min(1),
  sizeBytes: z.number().int().min(0),
  updatedAt: Timestamp,
})

/** A spec with its documents (without their text: `specs.document.get` and `specs.document.markdown` read it). */
export const Spec = z.strictObject({
  id: Id,
  projectId: Id,
  /** The folder name in a repository; it never changes. */
  slug: z.string().max(64),
  title: z.string().max(200),
  type: SpecTypeSchema,
  workflow: SpecWorkflow,
  /** The connected repository (`SpecProjectRepository.id`) the spec belongs to, if any. */
  repositoryId: Id.nullable(),
  documents: z.array(SpecDocumentSummary).max(10),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

// ---- documents ----

export const SpecDocument = z.strictObject({
  id: Id,
  projectId: Id,
  /** null for a project-level document (product, steering, system design). */
  specId: Id.nullable(),
  kind: SpecDocumentKindSchema,
  /** The name of a project-level document, the file name of an API contract (DSI-1); null for a spec's other documents. */
  name: z.string().max(100).nullable(),
  title: z.string().max(200),
  /** The text: Markdown, at most 512 KB; an API contract's YAML or JSON, at most 2 MB. */
  markdown: z.string().max(SPEC_CONTRACT_MAX_BYTES),
  markdownSha256: z.string().regex(/^[0-9a-f]{64}$/).max(64),
  sizeBytes: z.number().int().min(0),
  revision: z.number().int().min(1),
  lock: SpecDocumentLockSchema,
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

export type SpecProject = z.infer<typeof SpecProject>
export type SpecProjectDetail = z.infer<typeof SpecProjectDetail>
export type Spec = z.infer<typeof Spec>
export type SpecDocumentSummary = z.infer<typeof SpecDocumentSummary>
export type SpecDocument = z.infer<typeof SpecDocument>

export const SPECS_OPENING_ROUTES = {
  'specs.projects.getByKey': defineRoute({
    id: 'specs.projects.getByKey',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/by-key/:key',
    params: z.strictObject({ orgId: Id, key: z.string().min(1).max(32) }),
    response: SpecProjectDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.specs.getBySlug': defineRoute({
    id: 'specs.specs.getBySlug',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/specs/by-slug/:slug',
    params: z.strictObject({ orgId: Id, projectId: Id, slug: z.string().min(1).max(64) }),
    response: Spec,
    auth: 'session',
    scope: 'org',
  }),
  'specs.document.get': defineRoute({
    id: 'specs.document.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    response: SpecDocument,
    auth: 'session',
    scope: 'org',
  }),
} as const
