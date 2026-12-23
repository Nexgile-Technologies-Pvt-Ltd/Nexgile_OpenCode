/**
 * The routes of near-copies (REG-2, store.ts): the groups of a place, two texts beside each other, and what a person says
 * of a file. Reading needs `knowledge.read` where the files are; a decision needs `knowledge.manage` on every file that it
 * changes, which the store asks for each. The kill switch `specs.knowledge_copies` closes all of them (the route gate).
 */
import type { SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf } from '../../specs/http.ts'
import { KNOWLEDGE_FILE_RESOURCE, KNOWLEDGE_ORG_RESOURCE, KNOWLEDGE_PROJECT_RESOURCE } from '../authz.ts'
import { compareVersions } from '../version-texts.ts'
import { compareCopies, decideCopies, listCopies } from './store.ts'

type Routes = Pick<Handlers<typeof SPECS_KNOWLEDGE_ROUTES>, 'specs.knowledge.versions.compare' | 'specs.knowledge.org.copies.list' | 'specs.knowledge.project.copies.list' | 'specs.knowledge.copies.compare' | 'specs.knowledge.copies.decide'>

/** An open Knowledge page asks again while files are being compared. */
const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const oneFile = (i: { params: { orgId: string; fileId: string } }) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: i.params.fileId, orgId: i.params.orgId })

export function copyHandlers(deps: AppDeps): Routes {
  return {
    'specs.knowledge.org.copies.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: KNOWLEDGE_ORG_RESOURCE, id: params.orgId, orgId: params.orgId }) },
      rateLimit: READS,
      audit: null,
      handle: (ctx) => listCopies(orgScope(ctx).tx, actorOf(ctx).userId, null),
    },

    'specs.knowledge.project.copies.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: KNOWLEDGE_PROJECT_RESOURCE, id: params.projectId, orgId: params.orgId }) },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => listCopies(orgScope(ctx).tx, actorOf(ctx).userId, params.projectId),
    },

    'specs.knowledge.versions.compare': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: CHANGES,
      audit: null,
      handle: (ctx, { params, query }) => compareVersions(orgScope(ctx).tx, params.fileId, params.version, query.to),
    },

    'specs.knowledge.copies.compare': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: CHANGES,
      audit: null,
      handle: (ctx, { params }) => compareCopies(orgScope(ctx).tx, actorOf(ctx).userId, params.fileId, params.otherId),
    },

    'specs.knowledge.copies.decide': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: CHANGES,
      audit: { none: 'writes specs.knowledge.copies_decided in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const { userId, meta } = actorOf(ctx)
        await decideCopies(orgScope(ctx).tx, deps.auditSink, { userId, ...(meta ? { meta } : {}) }, params.fileId, body)
        return undefined
      },
    },
  }
}
