import type { SPECS_SHARED_REQUIREMENT_ROUTES as Routes } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { answerShared, availableRequirements, insertRequirement, publishRequirement, sharedRequirementDetail, sharedRequirementsOf, withdrawRequirement, type SharedEnv, type Shown } from './service.ts'
import { SHARED_REQUIREMENTS_FLAG } from './store.ts'
import type { OrgTx } from '@nexgile/db'
import { askBeforeSending, askEnv } from '../restricted/ways-out.ts'

export function sharedRequirementHandlers(deps: AppDeps): Handlers<typeof Routes> {
  const envOf = (ctx: RequestContext): SharedEnv => ({ specs: specsContext(deps, ctx), suggestions: suggestionsEnv(deps) })
  const on = (ctx: RequestContext, orgId: string) => deps.flags.isEnabled(SHARED_REQUIREMENTS_FLAG, { orgId, userId: actorOf(ctx).userId })
  const shown = async (ctx: RequestContext, tx: OrgTx, { orgId, projectId }: { orgId: string; projectId: string }): Promise<Shown> => {
    const enabled = on(ctx, orgId)
    const project = enabled ? await findLiveProject(tx, projectId) : null
    return { enabled, mayPublish: project !== null && (await allowedSpecsActions(tx, actorOf(ctx), project)).allowed.includes('project.manage') }
  }
  const read = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource } as const
  const publish = { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource } as const
  const use = { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: documentResource } as const

  return {
    'specs.shared.list': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        return sharedRequirementsOf(tx, params.projectId, await shown(ctx, tx, params))
      },
    },
    'specs.shared.get': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        return sharedRequirementDetail(tx, actorOf(ctx).userId, params.projectId, params.sharedId, await shown(ctx, tx, params))
      },
    },
    'specs.shared.publish': {
      // the live document is read outside a transaction
      authz: { ...publish, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body: { acceptRestricted, ...body } }) {
        traceProject(ctx, params.projectId)
        await deps.db.withOrg(
          params.orgId,
          (tx) => askBeforeSending(tx, askEnv(deps), actorOf(ctx), 'shared_requirement', params.projectId, { documentIds: [body.documentId] }, acceptRestricted),
          { userId: actorOf(ctx).userId, name: 'specs.shared.publish_ask' },
        )
        return publishRequirement(envOf(ctx), actorOf(ctx), params.orgId, params.projectId, body)
      },
    },
    'specs.shared.withdraw': {
      authz: publish,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return withdrawRequirement(orgScope(ctx).tx, envOf(ctx), actorOf(ctx), params.projectId, params.sharedId, body)
      },
    },
    'specs.shared.available': {
      authz: use,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        if (!on(ctx, params.orgId)) return { enabled: false, items: [], total: 0 }
        return { enabled: true, ...(await availableRequirements(orgScope(ctx).tx, ctx.principal, actorOf(ctx).userId, params.documentId, query.query ?? '')) }
      },
    },
    'specs.shared.insert': {
      authz: { ...use, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle(ctx, { params, body }) {
        return insertRequirement(envOf(ctx), ctx.principal, actorOf(ctx), params.orgId, params.documentId, body)
      },
    },
    'specs.shared.answer': {
      // of an approved document too; who may say what: `answerShared`
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle(ctx, { params, body }) {
        return answerShared(envOf(ctx), ctx.principal, actorOf(ctx), params.orgId, params.documentId, params.sourceId, body)
      },
    },
  }
}
