/**
 * Document templates (DOC-5): the starting text of each kind of document a spec project makes. A project edits its
 * own (Project settings, Templates) and resets each to the built-in text; an organisation's owners and admins set
 * organisation templates, which a project created afterwards copies.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/templates          specs.templates.list        specs.document.read
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/templates/:type    specs.templates.get         specs.document.read
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/templates/:type    specs.templates.put         specs.project.manage
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/templates/:type    specs.templates.reset       specs.project.manage (204)
 * GET    /api/v1/orgs/:orgId/spec-templates                              specs.orgTemplates.list     org.read
 * GET    /api/v1/orgs/:orgId/spec-templates/:type                        specs.orgTemplates.get      org.read
 * PUT    /api/v1/orgs/:orgId/spec-templates/:type                        specs.orgTemplates.put      org.update
 * DELETE /api/v1/orgs/:orgId/spec-templates/:type                        specs.orgTemplates.reset    org.update (204)
 *
 * A template is Markdown of at most 256 KB with placeholders, `{{title}}`, `{{description}}` and (GRN-9) `{{prefix}}`,
 * filled in when a document is made from it. A type without a template of its own is the built-in text (`builtIn`, the
 * code's).
 *
 * DPH-2: the type `feature` (the page of a feature) stands behind `specs.full_depth`: while it is off for the caller, the
 * lists leave it out and the other routes answer 403 `feature_disabled` for it. Its text has at most 32 KB
 * (`FEATURE_TEMPLATE_MAX_BYTES`), `{{description}}` is not filled in, and a new project does not copy the organisation's:
 * a project without a text of its own takes the organisation's as it is that day.
 *
 * GRN-9: a project's writing standard for requirements documents, on the same tab:
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/writing-standard   specs.writingStandard.get   specs.document.read
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/writing-standard   specs.writingStandard.put   specs.project.manage
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** Every template type (`@nexgile/spec-model/templates` `TEMPLATE_TYPES`; a test keeps them equal), in the settings tab's order. */
export const TEMPLATE_TYPES = [
  'spec-requirements',
  'spec-design',
  'spec-design-high-level',
  'spec-design-low-level',
  'spec-tasks',
  'spec-bugfix',
  'spec-bugfix-design',
  'spec-bugfix-tasks',
  'spec-migration-requirements',
  'spec-migration-design',
  'spec-migration-tasks',
  'spec-ai-requirements',
  'steering-product',
  'steering-tech',
  'steering-structure',
  'product-problem',
  'product-users',
  'product-measures',
  'product-constraints',
  'system-design-overview',
  'system-design-service',
  'system-design-module',
  'system-design-decision',
  'system-design-feature',
  'work-item',
  'feature',
] as const
export type TemplateTypeName = (typeof TEMPLATE_TYPES)[number]
export const TemplateTypeSchema = z.enum(TEMPLATE_TYPES)

/** The groups the settings tab lists the types under. */
export const TEMPLATE_GROUPS = ['spec', 'product', 'design', 'work_item', 'feature'] as const
export type TemplateGroupName = (typeof TEMPLATE_GROUPS)[number]

/** Most UTF-8 bytes of a template (`MAX_TEMPLATE_BYTES`); a longer one is 422 `limit_reached` (`template_bytes`). */
export const MAX_TEMPLATE_BYTES = 256 * 1024

/**
 * Most UTF-8 bytes of the template of a feature's page (DPH-2; `@nexgile/spec-model/feature-template`): the agent reads
 * it before each page that it writes.
 */
export const FEATURE_TEMPLATE_MAX_BYTES = 32 * 1024

/** One template in a list: whether it is the project's (or organisation's) own, and when it last changed. */
export const TemplateSummary = z.strictObject({
  type: TemplateTypeSchema,
  group: z.enum(TEMPLATE_GROUPS),
  /** True when this project (or organisation) has its own text; false when the built-in text is used. */
  customised: z.boolean(),
  updatedAt: Timestamp.nullable(),
  /** Who last saved it; null for the built-in text, and once that person is deleted. */
  updatedBy: Id.nullable(),
})

export const TemplateList = z.strictObject({
  items: z.array(TemplateSummary).max(TEMPLATE_TYPES.length),
})

/** One template with its text: `markdown` is what new documents start from, `builtIn` the code's text. */
export const TemplateDetail = TemplateSummary.extend({
  markdown: z.string().max(4 * MAX_TEMPLATE_BYTES),
  builtIn: z.string().max(4 * MAX_TEMPLATE_BYTES),
  /**
   * DPH-2, only for the type `feature` of a project: the organisation has a text of its own, so `builtIn` is that one. It
   * counts for every project without a text of its own, also for those that exist.
   */
  fromOrganisation: z.literal(true).optional(),
})

/** The body of a save: the whole text. Its UTF-8 size is checked by the server (422 `limit_reached`). */
export const PutTemplateBody = z.strictObject({
  markdown: z.string().max(MAX_TEMPLATE_BYTES),
  /**
   * `updatedAt` of the template the text was made from (null: the built-in one). When somebody saved or reset it since,
   * nothing changes: 409 `conflict` with `details: { reason: 'settings_changed', current: { updatedAt } }`. Left out,
   * the new text always replaces it.
   */
  updatedAt: Timestamp.nullable().optional(),
})

/**
 * Which text is taken back: `updatedAt` of the one that the person saw. When somebody saved another since, that one stays: 409 `conflict` as
 * for a save. Left out, whatever stands there goes.
 */
export const ResetTemplateQuery = z.strictObject({ updatedAt: Timestamp.optional() })
export type ResetTemplateQuery = z.infer<typeof ResetTemplateQuery>

/**
 * GRN-9: how a project's new requirements documents name their requirements (`@nexgile/spec-model/requirement-ids`
 * `REQUIREMENT_ID_STYLES`; a test keeps them equal): `numbered` (`Requirement 3`, criteria `3.1`) or `stable`
 * (`REQ-CHK-003`, criteria `AC-CHK-003.1`, never renumbered).
 */
/** The languages a project's documents can be in (`SPEC_LANGUAGES` of `@nexgile/spec-model`; a test keeps them equal). */
export const SPEC_LANGUAGES = ['en', 'de', 'fr'] as const
export type SpecLanguageName = (typeof SPEC_LANGUAGES)[number]

export const REQUIREMENT_ID_STYLES = ['numbered', 'stable'] as const
export type RequirementIdStyleName = (typeof REQUIREMENT_ID_STYLES)[number]

/**
 * A project's writing standard for requirements documents: the ID style, and whether the built-in requirements
 * template has a Terminology section and a Behaviour and rules section. A project that never saved one has the
 * default (numbered, neither section): new requirements documents start as they always have. A project's own
 * requirements template is used as it is (it may write `REQ-{{prefix}}-001`). LNG-3: `language` is what new spec and
 * system design documents start in and what the agent writes in a document that does not show its own; documents
 * already written keep theirs.
 */
export const WritingStandard = z.strictObject({
  requirementIds: z.enum(REQUIREMENT_ID_STYLES),
  terminology: z.boolean(),
  behaviourRules: z.boolean(),
  language: z.enum(SPEC_LANGUAGES),
  /** TRC-7: the checks and the approval say which requirements have no source. Sent only when it is on. */
  sourceRequired: z.boolean().optional(),
})
export type WritingStandard = z.infer<typeof WritingStandard>

/**
 * The whole standard, as the settings tab saves it; without `language` or `sourceRequired` the saved one stays. `expected`: the
 * standard the change was made from. When somebody changed it since, nothing changes: 409 `conflict`,
 * `details: { reason: 'settings_changed', current }`.
 */
export const PutWritingStandardBody = WritingStandard.partial({ language: true }).extend({ expected: WritingStandard.optional() })
export type PutWritingStandardBody = z.infer<typeof PutWritingStandardBody>

export type TemplateSummary = z.infer<typeof TemplateSummary>
export type TemplateList = z.infer<typeof TemplateList>
export type TemplateDetail = z.infer<typeof TemplateDetail>
export type PutTemplateBody = z.infer<typeof PutTemplateBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ProjectTemplateParams = z.strictObject({ orgId: Id, projectId: Id, type: TemplateTypeSchema })
const OrgParams = z.strictObject({ orgId: Id })
const OrgTemplateParams = z.strictObject({ orgId: Id, type: TemplateTypeSchema })

/** Room for the largest template in JSON, its line breaks and quotes escaped (as the knowledge notes' routes allow). */
const TEMPLATE_BODY_BYTES = 2 * MAX_TEMPLATE_BYTES + 1024

export const SPECS_TEMPLATE_ROUTES = {
  'specs.templates.list': defineRoute({
    id: 'specs.templates.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/templates',
    params: ProjectParams,
    response: TemplateList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.templates.get': defineRoute({
    id: 'specs.templates.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/templates/:type',
    params: ProjectTemplateParams,
    response: TemplateDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.templates.put': defineRoute({
    id: 'specs.templates.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/templates/:type',
    params: ProjectTemplateParams,
    body: PutTemplateBody,
    response: TemplateDetail,
    maxBodyBytes: TEMPLATE_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.templates.reset': defineRoute({
    id: 'specs.templates.reset',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/templates/:type',
    params: ProjectTemplateParams,
    query: ResetTemplateQuery,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.writingStandard.get': defineRoute({
    id: 'specs.writingStandard.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/writing-standard',
    params: ProjectParams,
    response: WritingStandard,
    auth: 'session',
    scope: 'org',
  }),
  'specs.writingStandard.put': defineRoute({
    id: 'specs.writingStandard.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/writing-standard',
    params: ProjectParams,
    body: PutWritingStandardBody,
    response: WritingStandard,
    auth: 'session',
    scope: 'org',
  }),
  'specs.orgTemplates.list': defineRoute({
    id: 'specs.orgTemplates.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-templates',
    params: OrgParams,
    response: TemplateList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.orgTemplates.get': defineRoute({
    id: 'specs.orgTemplates.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-templates/:type',
    params: OrgTemplateParams,
    response: TemplateDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.orgTemplates.put': defineRoute({
    id: 'specs.orgTemplates.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-templates/:type',
    params: OrgTemplateParams,
    body: PutTemplateBody,
    response: TemplateDetail,
    maxBodyBytes: TEMPLATE_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.orgTemplates.reset': defineRoute({
    id: 'specs.orgTemplates.reset',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-templates/:type',
    params: OrgTemplateParams,
    query: ResetTemplateQuery,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
