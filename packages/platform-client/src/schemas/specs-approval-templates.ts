/**
 * Templates of approval policies (SGN-1 step 7): an organisation keeps policies under a name ("With Legal"), and a
 * project chooses the one its new specs start with. A spec gets a copy: changing or deleting a template changes no
 * spec that exists. "Standard", the policy a spec had before there were templates, is always there and is not a row.
 *
 * GET    /api/v1/orgs/:orgId/approval-templates                          specs.approvalTemplates.list     org.read
 * POST   /api/v1/orgs/:orgId/approval-templates                          specs.approvalTemplates.create   org.update (201)
 * PATCH  /api/v1/orgs/:orgId/approval-templates/:templateId              specs.approvalTemplates.update   org.update
 * DELETE /api/v1/orgs/:orgId/approval-templates/:templateId              specs.approvalTemplates.delete   org.update (204)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/approval-default   specs.approvalDefault.get        specs.document.read
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/approval-default   specs.approvalDefault.put        specs.project.manage
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { ApprovalPolicy } from './specs-approvals.ts'

export const APPROVAL_TEMPLATE_LIMITS = {
  /** Templates of an organisation. */
  perOrg: 50,
  nameChars: 60,
} as const

const Name = z.string().trim().min(1).max(APPROVAL_TEMPLATE_LIMITS.nameChars).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const ApprovalTemplate = z.strictObject({
  id: Id,
  name: z.string().max(APPROVAL_TEMPLATE_LIMITS.nameChars),
  policy: ApprovalPolicy,
  /** The projects whose new specs start with it. */
  projects: z.number().int().min(0),
  updatedAt: Timestamp,
  /** Who last saved it; null once that person is deleted. */
  updatedBy: Id.nullable(),
})
export type ApprovalTemplate = z.infer<typeof ApprovalTemplate>

/** By name. */
export const ApprovalTemplateList = z.strictObject({ items: z.array(ApprovalTemplate).max(APPROVAL_TEMPLATE_LIMITS.perOrg) })
export type ApprovalTemplateList = z.infer<typeof ApprovalTemplateList>

export const CreateApprovalTemplateBody = z.strictObject({ name: Name, policy: ApprovalPolicy })
export type CreateApprovalTemplateBody = z.infer<typeof CreateApprovalTemplateBody>

/**
 * At least one field; `policy` is the whole policy. `expected`: the policy the change was made from. When somebody changed it since,
 * nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`.
 */
export const UpdateApprovalTemplateBody = CreateApprovalTemplateBody.partial().extend({ expected: ApprovalPolicy.optional() }).refine((b) => Object.keys(b).some((field) => field !== 'expected'), { message: 'must change at least one field' })
export type UpdateApprovalTemplateBody = z.infer<typeof UpdateApprovalTemplateBody>

/** The template a project's new specs start with; null: Standard. */
export const ApprovalDefault = z.strictObject({ templateId: Id.nullable() })
export type ApprovalDefault = z.infer<typeof ApprovalDefault>

const OrgParams = z.strictObject({ orgId: Id })
const TemplateParams = z.strictObject({ orgId: Id, templateId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
/** A policy of ten steps for each phase, fifty people named in each. */
const POLICY_BODY_BYTES = 160 * 1024

export const SPECS_APPROVAL_TEMPLATE_ROUTES = {
  'specs.approvalTemplates.list': defineRoute({
    id: 'specs.approvalTemplates.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/approval-templates',
    params: OrgParams,
    response: ApprovalTemplateList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.approvalTemplates.create': defineRoute({
    id: 'specs.approvalTemplates.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/approval-templates',
    params: OrgParams,
    body: CreateApprovalTemplateBody,
    response: ApprovalTemplate,
    status: 201,
    maxBodyBytes: POLICY_BODY_BYTES,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.approvalTemplates.update': defineRoute({
    id: 'specs.approvalTemplates.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/approval-templates/:templateId',
    params: TemplateParams,
    body: UpdateApprovalTemplateBody,
    response: ApprovalTemplate,
    maxBodyBytes: POLICY_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.approvalTemplates.delete': defineRoute({
    id: 'specs.approvalTemplates.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/approval-templates/:templateId',
    params: TemplateParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.approvalDefault.get': defineRoute({
    id: 'specs.approvalDefault.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/approval-default',
    params: ProjectParams,
    response: ApprovalDefault,
    auth: 'session',
    scope: 'org',
  }),
  'specs.approvalDefault.put': defineRoute({
    id: 'specs.approvalDefault.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/approval-default',
    params: ProjectParams,
    body: ApprovalDefault,
    response: ApprovalDefault,
    auth: 'session',
    scope: 'org',
  }),
} as const
