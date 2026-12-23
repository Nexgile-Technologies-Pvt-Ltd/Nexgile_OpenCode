/**
 * The routes of SRC-8 (schemas/knowledge-shared.ts): which projects a source of the organisation is shared with, for its
 * Owners and Admins (`knowledge.connect`; another member gets 403), and what the Owners and Admins of a project ask them for
 * (`knowledge.decide` on the project's files). The kill switch `specs.knowledge_shared_sources` closes the two that change
 * something for others, sharing and asking (the route gate); what is shared stays shared.
 */
import type { KNOWLEDGE_SHARED_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, traceProject } from '../../specs/http.ts'
import { KNOWLEDGE_PROJECT_RESOURCE } from '../authz.ts'
import type { KnowledgeActor, KnowledgeContext } from '../files.ts'
import { askForSource, dropAsk, listAsks, shareSource, sharingOf } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

export function knowledgeSharedHandlers(deps: AppDeps): Handlers<typeof KNOWLEDGE_SHARED_ROUTES> {
  const context = (ctx: RequestContext): KnowledgeContext => ({
    audit: deps.auditSink,
    config: deps.config.knowledge,
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Knowledge limit reached', { event: 'specs.limit_reached', limit })
    },
  })
  const callerOf = (ctx: RequestContext): KnowledgeActor => {
    const { userId, meta } = actorOf(ctx)
    return { userId, meta }
  }
  const managers = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const
  const projectAdmins = {
    action: 'knowledge.decide',
    orgFrom: 'params.orgId',
    resource: (i: { params: { orgId: string; projectId: string } }) => ({ type: KNOWLEDGE_PROJECT_RESOURCE, id: i.params.projectId, orgId: i.params.orgId }),
  } as const

  return {
    'specs.knowledgeShared.projects.get': {
      authz: managers,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => sharingOf(orgScope(ctx).tx, params.sourceId),
    },

    'specs.knowledgeShared.projects.change': {
      authz: managers,
      rateLimit: CHANGES,
      audit: { none: 'shared/store.ts writes specs.knowledge.source_shared in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const { source, sharing, changed, added, removed } = await shareSource(orgScope(ctx).tx, context(ctx), callerOf(ctx), params.sourceId, body)
        if (changed) ctx.log.info('Knowledge source shared', { event: 'knowledge.source_shared', source_id: source.id, only: sharing.only, added, removed })
        return { source, sharing }
      },
    },

    'specs.knowledgeShared.asks': {
      authz: managers,
      rateLimit: READS,
      audit: null,
      handle: (ctx) => listAsks(orgScope(ctx).tx),
    },

    'specs.knowledgeShared.ask': {
      authz: projectAdmins,
      rateLimit: CHANGES,
      audit: { none: 'a question to the Owners and Admins, which gives nobody anything: what they share is audited' },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const { ask, changed } = await askForSource(orgScope(ctx).tx, deps.notifier, callerOf(ctx), params.projectId, body.note, new Date(deps.now()))
        if (changed) ctx.log.info('Knowledge source asked for', { event: 'knowledge.source_asked', project_id: params.projectId })
        return { ask }
      },
    },

    'specs.knowledgeShared.dropAsk': {
      authz: projectAdmins,
      rateLimit: CHANGES,
      audit: { none: 'takes a question away: nothing that was shared changes' },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        await dropAsk(orgScope(ctx).tx, params.projectId)
        return undefined
      },
    },
  }
}
