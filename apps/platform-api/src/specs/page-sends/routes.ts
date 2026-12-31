/** BIG-3: the `specs.sentPages.*` routes (packages/platform-client/src/schemas/specs-sent-pages.ts), behind `specs.full_depth`. */
import type { SPECS_SENT_PAGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { pagesSentTo, pageToRead } from '../agent-chat/pages-to-take.ts'
import { applyProposal } from '../agent-chat/service.ts'
import { specsCheckOf } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject } from '../http.ts'
import { pageTakesEnv } from '../page-takes/env.ts'
import { workItemsContext } from '../work-items/routes.ts'
import { sendPages, sendPeople } from './service.ts'
import { sentPageAt } from './store.ts'

const SENDS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

export function sentPageHandlers(deps: AppDeps): Handlers<typeof SPECS_SENT_PAGE_ROUTES> {
  const view = { authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const env = (ctx: Parameters<typeof specsContext>[1]) => ({ flagEnabled: deps.flags.isEnabled.bind(deps.flags), specs: specsContext(deps, ctx) })
  return {
    'specs.sentPages.list': {
      ...view,
      handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return pagesSentTo(env(ctx), orgScope(ctx).tx, actorOf(ctx).userId, params.projectId)
      },
    },
    'specs.sentPages.people': { ...view, handle: (ctx, { params }) => sendPeople(orgScope(ctx).tx, actorOf(ctx).userId, params.projectId) },
    'specs.sentPages.get': {
      ...view,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        return pageToRead(env(ctx), tx, userId, await sentPageAt(tx, userId, params), { isSent: true })
      },
    },
    'specs.sentPages.send': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: SENDS,
      audit: { none: OWN_AUDIT },
      handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const { userId, meta } = actorOf(ctx)
        return sendPages(orgScope(ctx).tx, { userId, meta, checkSpecs: specsCheckOf(deps), notifier: createSpecsNotifier(deps.notifier), audit: deps.auditSink, now: new Date(deps.now()) }, params.projectId, body)
      },
    },
    'specs.sentPages.take': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: SENDS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { userId, meta } = actorOf(ctx)
        const { orgId, projectId, messageId, proposalId } = params
        const at = await deps.db.withOrg(orgId, (tx) => sentPageAt(tx, userId, { projectId, messageId, proposalId }), { userId, name: 'specs.page_sends.at' })
        traceProject(ctx, projectId)
        // never the answer: what else is in it is its person's
        const { proposal } = await applyProposal(pageTakesEnv(deps).chat, { orgId, ...at, isSent: true, acceptRestricted: body.acceptRestricted, text: body.text, actor: { userId, ...(meta ? { meta } : {}) }, specs: specsContext(deps, ctx), workItems: workItemsContext(deps, ctx) })
        return { applied: proposal.applied! }
      },
    },
  }
}
