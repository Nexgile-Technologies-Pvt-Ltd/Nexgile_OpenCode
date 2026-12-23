/**
 * The routes of the goals (SCP-14): packages/platform-client/src/schemas/specs-goals.ts. Kill switch `specs.goals`: while
 * off the route gate refuses every change, and what was decided stays readable. The texts are followed all the same, so
 * that everything is right when it is on again.
 */
import type { SPECS_GOALS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { workItemsContext } from '../work-items/routes.ts'
import { decideGoals, decideWork, explain } from './decide.ts'
import { goalsOn } from './flag.ts'
import { documentGoals, goalsPage, listRequirements, workPage } from './store.ts'

export function goalHandlers(deps: AppDeps): Handlers<typeof SPECS_GOALS_ROUTES> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const write = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  return {
    'specs.goals.get': {
      ...read,
      async handle(ctx, { params }) {
        return goalsPage(orgScope(ctx).tx, params.projectId, goalsOn(deps.flags, params.orgId, actorOf(ctx).userId))
      },
    },

    'specs.goals.requirements': {
      ...read,
      async handle(ctx, { params, query }) {
        return listRequirements(orgScope(ctx).tx, params.projectId, query)
      },
    },

    'specs.goals.decide': {
      ...write,
      async handle(ctx, { params, body }) {
        const out = await decideGoals(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body)
        ctx.log.info('Goals of requirements were decided', { event: 'specs.goals.decided', project_id: params.projectId, action: body.action, requirements: out.done, skipped: out.skipped })
        return out
      },
    },

    'specs.goals.explain': {
      ...write,
      async handle(ctx, { params, body }) {
        return explain(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.changeId, body)
      },
    },

    'specs.goals.work': {
      ...read,
      async handle(ctx, { params }) {
        return workPage(orgScope(ctx).tx, params.projectId)
      },
    },

    'specs.goals.decideWork': {
      ...write,
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      async handle(ctx, { params, body }) {
        const out = await decideWork(orgScope(ctx).tx, specsContext(deps, ctx), workItemsContext(deps, ctx), actorOf(ctx), params.projectId, body)
        ctx.log.info('Work of dropped requirements was decided', { event: 'specs.goals.work_decided', project_id: params.projectId, action: body.action, items: out.done, skipped: out.skipped })
        return out
      },
    },

    'specs.goals.document': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, ...goals } = await documentGoals(orgScope(ctx).tx, params.documentId, goalsOn(deps.flags, params.orgId, actorOf(ctx).userId))
        traceProject(ctx, projectId)
        return goals
      },
    },
  }
}
