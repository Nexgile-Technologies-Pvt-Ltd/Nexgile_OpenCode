/**
 * The routes of the scanned pages of a knowledge file (DRD-5.3, page-corrections.ts): the pages, the text of one, and
 * a person's correction. Reading needs `knowledge.read` on the file, correcting `knowledge.manage`. The kill switch
 * `specs.knowledge_scans` stops corrections (the route gate); what is there stays readable.
 */
import type { SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { actorOf } from '../specs/http.ts'
import { KNOWLEDGE_FILE_RESOURCE } from './authz.ts'
import { correctScan, listScans, readScan } from './page-corrections.ts'

type Routes = Pick<Handlers<typeof SPECS_KNOWLEDGE_ROUTES>, `specs.knowledge.pages.${'list' | 'get' | 'correct'}`>

/** Somebody who leafs through a scanned file reads a page with each step. */
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const oneFile = (i: { params: { orgId: string; fileId: string } }) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: i.params.fileId, orgId: i.params.orgId })

export function pageHandlers(deps: AppDeps): Routes {
  return {
    'specs.knowledge.pages.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => listScans(orgScope(ctx).tx, params.fileId),
    },

    'specs.knowledge.pages.get': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => readScan(orgScope(ctx).tx, params.fileId, params.page),
    },

    'specs.knowledge.pages.correct': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: CHANGES,
      audit: { none: 'writes specs.knowledge.page_corrected in the transaction of the change (never the text)' },
      handle(ctx, { params, body }) {
        const { userId, meta } = actorOf(ctx)
        const change = { audit: deps.auditSink, actor: { userId, ...(meta ? { meta } : {}) }, now: new Date(deps.now()) }
        return correctScan(orgScope(ctx).tx, change, params.fileId, params.page, body, deps.config.knowledge.extractMaxChars)
      },
    },
  }
}
