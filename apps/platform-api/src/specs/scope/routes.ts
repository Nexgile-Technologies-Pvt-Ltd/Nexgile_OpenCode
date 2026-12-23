/**
 * The routes of the scope (SCP-11): packages/platform-client/src/schemas/specs-scope.ts. Kill switch `specs.scope`: while
 * off nothing is changed, what was decided stays readable, and "not now" keeps no requirement out of the work items.
 */
import type { SPECS_SCOPE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { documentScope, readBoard } from './board.ts'
import { SCOPE_FLAG, scopeOn } from './flag.ts'
import { cutScope, setPlan, setRequirement, setSettings } from './store.ts'

export function scopeHandlers(deps: AppDeps): Handlers<typeof SPECS_SCOPE_ROUTES> {
  const requireOn = (orgId: string, userId: string) => {
    if (!scopeOn(deps.flags, orgId, userId)) throw new ApiError('feature_disabled', 'The Scope board is turned off at the moment.', { details: { flag: SCOPE_FLAG } })
  }
  const write = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  return {
    'specs.scope.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const of = query.specId ? { specId: query.specId } : { releaseId: query.releaseId! }
        return (await readBoard(orgScope(ctx).tx, params.projectId, of, scopeOn(deps.flags, params.orgId, actorOf(ctx).userId))).board
      },
    },

    'specs.scope.set': {
      ...write,
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        return setRequirement(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, body)
      },
    },

    'specs.scope.setPlan': {
      ...write,
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        return setPlan(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, body)
      },
    },

    'specs.scope.cut': {
      ...write,
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        const board = await cutScope(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, body)
        ctx.log.info('A cut of the scope was taken or taken back', { event: 'specs.scope.cut', project_id: params.projectId, action: body.action, requirements: board.requirements.length })
        return board
      },
    },

    'specs.scope.setSettings': {
      ...write,
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        return setSettings(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, body)
      },
    },

    'specs.scope.document': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const scope = await documentScope(tx, params.documentId, scopeOn(deps.flags, params.orgId, actorOf(ctx).userId))
        const [document] = await tx.named('specs.scope.trace')<{ projectId: string }>`select project_id as "projectId" from spec_documents where org_id = ${tx.orgId} and id = ${params.documentId}`
        if (document) traceProject(ctx, document.projectId)
        return scope
      },
    },
  }
}
