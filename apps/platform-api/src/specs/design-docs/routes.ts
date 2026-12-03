/**
 * The routes of SPC-09 step 3 that read system design documents and the links of any document (the create and patch
 * of a system design document are SPC-08's project document routes). Every one needs `specs.document.read` on the
 * project or document: a Viewer reads links and their status.
 */
import type { SPECS_DESIGN_DOCS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { documentResource, projectResource, READS } from '../http.ts'
import { backlinksOf, documentLinks, linkCheckOf, listDesignDocs } from './store.ts'

type R = typeof SPECS_DESIGN_DOCS_ROUTES

export function designDocHandlers(_deps: AppDeps): Handlers<R> {
  return {
    'specs.designDocs.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return { items: await listDesignDocs(orgScope(ctx).tx, params.projectId, query.scope) }
      },
    },

    'specs.designDocs.links': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const [items, check] = [await documentLinks(tx, params.documentId), await linkCheckOf(tx, params.documentId)]
        return { items, check: { ...check, paused: false } }
      },
    },

    'specs.designDocs.backlinks': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const items = await backlinksOf(orgScope(ctx).tx, params.documentId)
        if (!items) throw new ApiError('not_found')
        return { items }
      },
    },
  }
}
