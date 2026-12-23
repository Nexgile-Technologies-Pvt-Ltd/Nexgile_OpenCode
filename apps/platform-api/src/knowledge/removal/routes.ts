/**
 * The routes of SRC-19 (schemas/knowledge-removals.ts), for the organisation's Owners and Admins with a session: **Delete
 * for legal reasons** of a file, what it would take, and the report of what was removed. The kill switch
 * `specs.knowledge_removals` closes the first two (the route gate); the report stays open.
 */
import type { KNOWLEDGE_REMOVAL_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf } from '../../specs/http.ts'
import { lockKnowledge } from '../files.ts'
import { enqueueRemoval } from './queue.ts'
import { legalPreview, removeFile } from './remove.ts'
import { getRemoval, listRemovals } from './report.ts'

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

export function knowledgeRemovalHandlers(deps: AppDeps): Handlers<typeof KNOWLEDGE_REMOVAL_ROUTES> {
  return {
    'specs.knowledgeRemovals.preview': {
      authz: { action: 'knowledge.erase', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => legalPreview(orgScope(ctx).tx, params.fileId),
    },

    'specs.knowledgeRemovals.create': {
      authz: { action: 'knowledge.erase', orgFrom: 'params.orgId' },
      rateLimit: CHANGES,
      audit: { none: 'writes specs.knowledge.file_removed for each file in the transaction of the change (never a file name)' },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const now = new Date(deps.now())
        await lockKnowledge(tx)
        const { removals } = await removeFile(tx, { audit: deps.auditSink }, actorOf(ctx), params.fileId, { reason: 'legal' }, now)
        await enqueueRemoval(tx, now, 0)
        ctx.log.info('Knowledge file deleted for legal reasons', { event: 'knowledge.file_erased', file_id: params.fileId, files: removals.length })
        return { removals: removals.map((r) => ({ id: r.id, fileId: r.fileId })) }
      },
    },

    'specs.knowledgeRemovals.list': {
      authz: { action: 'knowledge.erase', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { query }) => listRemovals(orgScope(ctx).tx, query),
    },

    'specs.knowledgeRemovals.get': {
      authz: { action: 'knowledge.erase', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => getRemoval(orgScope(ctx).tx, params.removalId, actorOf(ctx).userId),
    },
  }
}
