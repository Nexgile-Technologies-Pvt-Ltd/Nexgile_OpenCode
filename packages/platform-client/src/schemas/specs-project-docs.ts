/**
 * Product and steering documents of a spec project (SPC-08 step 2): the documents a project keeps next to its specs,
 * exported by SPC-13 to `<steering_root>/<name>.md` so the desktop agent reads them as steering files.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/documents               specs.projectDocs.list        specs.document.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/documents               specs.projectDocs.create      specs.spec.create (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/documents/starter-set   specs.projectDocs.starterSet  specs.spec.create
 * PATCH  /api/v1/orgs/:orgId/documents/:documentId                            specs.projectDocs.update      specs.document.edit
 * DELETE /api/v1/orgs/:orgId/documents/:documentId                            specs.projectDocs.delete      specs.spec.delete (restorable 30 days)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/deleted-documents       specs.projectDocs.listDeleted specs.spec.delete
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/deleted-documents/:documentId/restore  specs.projectDocs.restore  specs.spec.delete
 *
 * A document's `name` is its file name in the repository without `.md`: unique in the project across product and
 * steering documents and the export files of system design documents (409 `name_taken`), and fixed once the
 * document has been exported (409 `name_locked`). Its text is written only by live editing (SPC-02).
 *
 * SPC-09: create and patch also take system design documents (`kind: 'system_design'`) with a `scope`, an
 * `exportPath` (default `<steering_root>/design-<name>.md`; a relative path ending in `.md`, outside `.github/`, `.git`
 * and the specs folder, else 422 `path_not_allowed`; unique per repository, else 409 `export_path_taken`; fixed once
 * exported, 409 `export_path_locked`) and a `repositoryId` (a repository connected to the project, else 404; default
 * the project's first one). Their other routes are in `specs-design-docs.ts`.
 *
 * SSK-1: create, list (`?kind=skill`), patch and delete also take project skills (`kind: 'skill'`), with a
 * `description` and a `category` for their front matter, or the text of an uploaded `.md` or `.txt` file as `markdown`
 * (its own description and category win over the body's; front matter that is not YAML is 422
 * `skill_front_matter_invalid`). A skill's name is unique among the project's skills only, since it exports to its own
 * folder (`.nexgile/skills/<name>/SKILL.md`). Their list and an Editor's delete are in `specs-skills.ts`.
 *
 * DOC-1: create, list (`?kind=feature`), patch and delete also take feature documents (`kind: 'feature'`): what one
 * feature of the product does today, starting from the feature sections. A feature's name is unique among the
 * project's features only (it exports to `.nexgile/features/<name>.md`). The specs that change a feature, and a
 * spec's features, are in `specs-features.ts`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { PROJECT_DOC_NAME_PATTERN } from './names-in-addresses.ts'
import { SKILL_DESCRIPTION_MAX_CHARS, SKILL_MAX_BYTES, SkillCategorySchema } from './specs-skills.ts'

/** The kinds of the Product area (SPC-08): what the list returns. */
export const PROJECT_DOC_KINDS = ['product', 'steering'] as const
export type ProjectDocKindName = (typeof PROJECT_DOC_KINDS)[number]
export const ProjectDocKindSchema = z.enum(PROJECT_DOC_KINDS)

/** Every kind a project document (one without a spec) has: the Product area's, system design (SPC-09), skills (SSK-1) and features (DOC-1). */
export const PROJECT_LEVEL_DOC_KINDS = ['product', 'steering', 'system_design', 'skill', 'feature'] as const
export type ProjectLevelDocKind = (typeof PROJECT_LEVEL_DOC_KINDS)[number]

/**
 * What a system design document describes (`@nexgile/spec-model/project-docs` `DESIGN_SCOPES`; a test keeps them
 * equal). DOC-3 adds `decision` (the project's decision log) and `category` (a category the project added, named by
 * the document's `categoryId`). MAP-4 adds `feature` (how one feature works inside; the document's `featureId` says which).
 */
export const DESIGN_SCOPES = ['overview', 'service', 'module', 'decision', 'category', 'feature'] as const
export type DesignScopeName = (typeof DESIGN_SCOPES)[number]
export const DesignScopeSchema = z.enum(DESIGN_SCOPES)

/** Characters of an export path (SPC-13's `REPO_SYNC_LIMITS.pathChars`); a longer one is 422 `path_not_allowed`. */
export const DESIGN_EXPORT_PATH_CHARS = 400

/** A requested export path: the server checks its shape (422 `path_not_allowed`), so only its size is a 400 here. */
const ExportPathInput = z.string().min(1).max(4 * DESIGN_EXPORT_PATH_CHARS)

/** A system design document's own fields (null on product and steering documents). */
export const DesignDocFields = z.strictObject({
  scope: DesignScopeSchema,
  /** The file SPC-13 writes, relative to the repository root. */
  exportPath: z.string().min(1).max(DESIGN_EXPORT_PATH_CHARS),
  /** The connected repository (`spec_project_repositories` id) it belongs to; null when none is connected. */
  repositoryId: Id.nullable(),
  /** A `category` document's category (DOC-3); null for the other scopes, and once its category was deleted. */
  categoryId: Id.nullable(),
  /** MAP-4: the feature that a `feature` document is the design of; absent for the other scopes, and once the feature is gone. */
  featureId: Id.optional(),
})

/** Names no new document gets, for Windows keeps them for devices (`@nexgile/spec-model/spec-names` `DEVICE_NAME_PATTERN`; a test keeps them equal). */
export const PROJECT_DOC_DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/
export const NO_DEVICE_NAME = 'is a name that Windows keeps for a device: a repository with such a file cannot be checked out there'

/** Steering inclusion modes (`@nexgile/spec-model/steering/types`). */
export const STEERING_INCLUSIONS = ['always', 'fileMatch', 'manual', 'auto'] as const
export const SteeringInclusionSchema = z.enum(STEERING_INCLUSIONS)

/** The starter documents (`STARTER_PROJECT_DOCS`), in the order the Product page lists them. */
export const STARTER_PROJECT_DOC_NAMES = ['product', 'tech', 'structure', 'problem', 'users', 'measures', 'constraints'] as const
export const StarterProjectDocNameSchema = z.enum(STARTER_PROJECT_DOC_NAMES)

export const ProjectDocName = z.string().regex(PROJECT_DOC_NAME_PATTERN, { message: 'must be 1 to 64 lower-case letters, digits and dashes, starting with a letter or digit' }).refine((v) => !PROJECT_DOC_DEVICE_NAME.test(v), { message: NO_DEVICE_NAME })

const ONE_LINE = /^[^\p{Cc}]*$/u
const TitleText = z.string().trim().min(1).max(200).regex(ONE_LINE, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/** The front matter as the desktop reads it once the document is exported. */
export const ProjectDocFrontMatter = z.strictObject({
  inclusion: SteeringInclusionSchema,
  fileMatchPattern: z.array(z.string().max(4096)).max(200).nullable(),
  description: z.string().max(16_384).nullable(),
  /** The `#name` it answers to, when not its file name. */
  name: z.string().max(80).nullable(),
  /** True when the front matter is too large or complex to edit in the panel (over 16 KB, or an alias expansion). */
  complex: z.boolean(),
})

export const ProjectDocumentSummary = z.strictObject({
  id: Id,
  projectId: Id,
  kind: z.enum(PROJECT_LEVEL_DOC_KINDS),
  name: z.string().max(64),
  title: z.string().max(200),
  revision: z.number().int().min(1),
  sizeBytes: z.number().int().min(0),
  /** Characters of the body that reach a chat (`STEERING_FILE_MAX_CHARS` cuts at 16,000). */
  promptChars: z.number().int().min(0),
  frontMatter: ProjectDocFrontMatter,
  lock: z.enum(['none', 'approved']),
  /** A system design document's scope, export path and repository (SPC-09); null for the other kinds. */
  design: DesignDocFields.nullable(),
  /** IMP-11: since when a feature is retired; absent for every other document. */
  retiredAt: Timestamp.optional(),
  /** What it was called before, the last one at the end: an address of before leads to it, unless another document has the name now. */
  formerNames: z.array(z.string().max(64)).max(20).optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

export const ProjectDocumentList = z.strictObject({
  items: z.array(ProjectDocumentSummary).max(1000),
})

export const ListProjectDocsQuery = z.strictObject({
  /** One kind; without it, the product and steering documents (system design documents are asked for by name: SPC-09). */
  kind: z.enum(PROJECT_LEVEL_DOC_KINDS).optional(),
  /** IMP-11: with `kind=feature`, the retired features too (each with `retiredAt`); they are left out otherwise. */
  retired: z.literal('include').optional(),
  /** Only what has this name, or had it before: what a page needs that shows one document. A product can have a thousand. */
  called: z.string().min(1).max(64).optional(),
  /** With `called`, the document of this id too, whatever it is called now: a page follows the one that it shows to a new name. */
  shown: Id.optional(),
})

export const CreateProjectDocBody = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: ProjectDocKindSchema,
    name: ProjectDocName,
    title: TitleText,
    /** A starter document whose text the new document starts with; else front matter and the title. */
    template: StarterProjectDocNameSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal('system_design'),
    name: ProjectDocName,
    title: TitleText,
    /** The template the document starts with (SPC-09 step 2). */
    scope: DesignScopeSchema,
    /** DOC-3: with scope `category`, the project's category (its starting text is the document's); else refused. */
    categoryId: Id.optional(),
    /** MAP-4: with scope `feature`, the project's feature; else refused. A feature has one design: 409 `conflict` (`feature_has_design`). */
    featureId: Id.optional(),
    /** Default `<steering_root>/design-<name>.md` of its repository (`.nexgile/steering` without one). */
    exportPath: ExportPathInput.optional(),
    /** A repository connected to the project; default the project's first one. */
    repositoryId: Id.optional(),
  }),
  z.strictObject({
    kind: z.literal('skill'),
    name: ProjectDocName,
    title: TitleText,
    /** What the agent reads to decide whether the skill fits a request; empty when not given. */
    description: z.string().max(SKILL_DESCRIPTION_MAX_CHARS).optional(),
    /** Default `general`. */
    category: SkillCategorySchema.optional(),
    /**
     * The text of an uploaded `.md` or `.txt` file (one skill per file); its front matter's own description and
     * category win over the fields above. Without it the skill starts with the starter text. Over 256 KB is 422
     * `limit_reached` (`document_bytes`).
     */
    markdown: z.string().max(SKILL_MAX_BYTES * 4).optional(),
  }),
  z.strictObject({
    /** DOC-1: a feature document, starting from the feature sections (Overview, Terminology, Requirements, …). */
    kind: z.literal('feature'),
    name: ProjectDocName,
    title: TitleText,
  }),
])

export const StarterSetResult = z.strictObject({
  /** Names of the documents this call created, in the starter set's order (empty when all existed). */
  created: z.array(StarterProjectDocNameSchema).max(STARTER_PROJECT_DOC_NAMES.length),
})

/** A deleted document of the project itself, or a deleted API contract of a spec, that can be brought back until `purgeAfter`. */
export const DeletedDocument = z.strictObject({
  id: Id,
  kind: z.enum([...PROJECT_LEVEL_DOC_KINDS, 'contract']),
  name: z.string().max(100),
  title: z.string().max(200),
  /** An API contract: the title of its spec. Null for a document of the project itself. */
  specTitle: z.string().max(200).nullable(),
  deletedAt: Timestamp,
  /** It is deleted for good after this moment. */
  purgeAfter: Timestamp,
  /** SGN-11: an API contract that was signed: after `purgeAfter` nobody can bring it back, and it stays stored. */
  staysStored: z.literal(true).optional(),
})
export const DeletedDocumentsPage = Page(DeletedDocument)

export const RestoredDocument = DeletedDocument.omit({ specTitle: true, deletedAt: true, purgeAfter: true, staysStored: true }).extend({
  /** A feature: how many of the sub-features that moved up when it was deleted are below it again. */
  subFeatures: z.number().int().min(0),
  /** DGN-5: a feature whose design was deleted with it: that is there again too. Absent: it had none, or the switch `specs.full_depth` was off. */
  withDesign: z.literal(true).optional(),
})

export const UpdateProjectDocBody = z
  .strictObject({
    title: TitleText.optional(),
    name: ProjectDocName.optional(),
    /** System design documents only (SPC-09); on another kind 409 `conflict` (`details.reason: 'not_system_design'`). */
    scope: DesignScopeSchema.optional(),
    /** DOC-3: the category of a `category` document (with `scope: 'category'`, or on one that is already). */
    categoryId: Id.optional(),
    /** MAP-4: the feature of a `feature` document (with `scope: 'feature'`, or on one that is already). */
    featureId: Id.optional(),
    exportPath: ExportPathInput.optional(),
    repositoryId: Id.optional(),
    /** What the page showed when the person began: when somebody else changed the same one since, nothing changes, 409 `stale_revision` with what it is now (`details.title`, `details.name`). */
    from: z.strictObject({ title: z.string().max(1000).optional(), name: z.string().max(1000).optional() }).optional(),
  })
  .refine(({ from: _from, ...body }) => Object.values(body).some((v) => v !== undefined), { message: 'title, name, scope, categoryId, featureId, exportPath or repositoryId is required' })

export type DeletedDocument = z.infer<typeof DeletedDocument>
export type RestoredDocument = z.infer<typeof RestoredDocument>
export type ProjectDocumentSummary = z.infer<typeof ProjectDocumentSummary>
export type ProjectDocumentList = z.infer<typeof ProjectDocumentList>
export type CreateProjectDocBody = z.infer<typeof CreateProjectDocBody>
export type StarterSetResult = z.infer<typeof StarterSetResult>
export type UpdateProjectDocBody = z.infer<typeof UpdateProjectDocBody>
export type ProjectDocFrontMatter = z.infer<typeof ProjectDocFrontMatter>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })

export const SPECS_PROJECT_DOCS_ROUTES = {
  'specs.projectDocs.list': defineRoute({
    id: 'specs.projectDocs.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/documents',
    params: ProjectParams,
    query: ListProjectDocsQuery,
    response: ProjectDocumentList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectDocs.create': defineRoute({
    id: 'specs.projectDocs.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/documents',
    params: ProjectParams,
    body: CreateProjectDocBody,
    response: ProjectDocumentSummary,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectDocs.starterSet': defineRoute({
    id: 'specs.projectDocs.starterSet',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/documents/starter-set',
    params: ProjectParams,
    response: StarterSetResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectDocs.update': defineRoute({
    id: 'specs.projectDocs.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/documents/:documentId',
    params: DocumentParams,
    body: UpdateProjectDocBody,
    response: ProjectDocumentSummary,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectDocs.delete': defineRoute({
    id: 'specs.projectDocs.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/documents/:documentId',
    params: DocumentParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectDocs.listDeleted': defineRoute({
    id: 'specs.projectDocs.listDeleted',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/deleted-documents',
    params: ProjectParams,
    query: PageQuery,
    response: DeletedDocumentsPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectDocs.restore': defineRoute({
    id: 'specs.projectDocs.restore',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/deleted-documents/:documentId/restore',
    params: z.strictObject({ orgId: Id, projectId: Id, documentId: Id }),
    response: RestoredDocument,
    auth: 'session',
    scope: 'org',
  }),
} as const
