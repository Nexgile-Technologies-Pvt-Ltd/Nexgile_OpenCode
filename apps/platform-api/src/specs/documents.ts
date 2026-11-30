/**
 * Documents (SPC-01 step 4): a document's metadata and Markdown as JSON, and its Markdown alone as `text/markdown`
 * with `ETag: "<markdown_sha256>"` (SAG-01, HND-01 and the agents read it). Writes to the Markdown happen only
 * through SPC-02's live editing.
 */
import { SPEC_MARKDOWN_CONTENT_TYPE, type SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { actorOf, documentJson, documentResource, READS, traceProject } from './http.ts'
import { getDocument } from './reads.ts'

type R = typeof SPECS_ROUTES
type DocumentRoutes = 'specs.document.get' | 'specs.document.markdown'

export function documentHandlers(deps: AppDeps): Pick<Handlers<R>, DocumentRoutes> {
  return {
    'specs.document.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const doc = await getDocument(orgScope(ctx).tx, params.documentId)
        if (!doc) throw new ApiError('not_found')
        traceProject(ctx, doc.projectId)
        return documentJson(doc)
      },
    },

    'specs.document.markdown': {
      // A stream route: the decision has its own transaction, and the read opens one as the caller.
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const doc = await deps.db.withOrg(params.orgId, (tx) => getDocument(tx, params.documentId), { userId: actorOf(ctx).userId, name: 'specs.document.markdown' })
        if (!doc) throw new ApiError('not_found')
        traceProject(ctx, doc.projectId)
        ctx.responseHeaders.set('ETag', `"${doc.markdownSha256}"`)
        ctx.responseHeaders.set('Cache-Control', 'private, no-cache')
        return { body: doc.markdown, contentType: SPEC_MARKDOWN_CONTENT_TYPE }
      },
    },
  }
}
