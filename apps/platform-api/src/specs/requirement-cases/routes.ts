/**
 * The routes of the cases (DPH-3): packages/platform-client/src/schemas/specs-requirement-cases.ts. Switch
 * `specs.full_depth`: while off the route gate refuses every change, and what was said stays readable.
 */
import type { SPECS_REQUIREMENT_CASE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { fullDepthOn } from '../full-depth.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, sharedDocumentResource, specsContext, traceProject, WRITES } from '../http.ts'
import { putOrgCases, putProjectCases, readCaseList, resetOrgCases, resetProjectCases } from './list.ts'
import { documentCaseStates, putCaseState } from './states.ts'

export function requirementCaseHandlers(deps: AppDeps): Handlers<typeof SPECS_REQUIREMENT_CASE_ROUTES> {
  const isOn = (ctx: RequestContext, orgId: string) => fullDepthOn(deps.flags, orgId, actorOf(ctx).userId)
  const readsProject = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const ofProject = { authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const ofOrg = { authz: { action: 'org.update', orgFrom: 'params.orgId' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  return {
    'specs.requirementCases.get': {
      ...readsProject,
      async handle(ctx, { params }) {
        return readCaseList(orgScope(ctx).tx, params.projectId, isOn(ctx, params.orgId))
      },
    },

    'specs.requirementCases.put': {
      ...ofProject,
      async handle(ctx, { params, body }) {
        const list = await putProjectCases(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body)
        ctx.log.info('Cases of a project saved', { event: 'specs.requirement_cases.updated', project_id: params.projectId, version: list.version })
        return list
      },
    },

    'specs.requirementCases.reset': {
      ...ofProject,
      async handle(ctx, { params, query }) {
        const list = await resetProjectCases(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, query.version)
        ctx.log.info('Cases of a project given up', { event: 'specs.requirement_cases.reset', project_id: params.projectId, version: list.version })
        return list
      },
    },

    'specs.orgRequirementCases.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return readCaseList(orgScope(ctx).tx, null, isOn(ctx, params.orgId))
      },
    },

    'specs.orgRequirementCases.put': {
      ...ofOrg,
      async handle(ctx, { body }) {
        const list = await putOrgCases(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), body)
        ctx.log.info('Cases of the organisation saved', { event: 'specs.org_requirement_cases.updated', version: list.version })
        return list
      },
    },

    'specs.orgRequirementCases.reset': {
      ...ofOrg,
      async handle(ctx, { query }) {
        const list = await resetOrgCases(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), query.version)
        ctx.log.info('Cases of the organisation given up', { event: 'specs.org_requirement_cases.reset', version: list.version })
        return list
      },
    },

    'specs.caseStates.get': {
      // a guest with whom the page was shared sees how its requirements stand, too
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, guests: true },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, ...states } = await documentCaseStates(orgScope(ctx).tx, params.documentId, isOn(ctx, params.orgId))
        traceProject(ctx, projectId)
        return states
      },
    },

    'specs.caseStates.put': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, ...requirement } = await putCaseState(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.documentId, params.caseId, body)
        traceProject(ctx, projectId)
        ctx.log.info('A case of a requirement was decided', { event: 'specs.requirement_case.said', document_id: params.documentId, state: body.state ?? 'open' })
        return requirement
      },
    },
  }
}
