/**
 * Documents (SPC-01 step 4): a document's metadata and Markdown as JSON, and its Markdown alone as `text/markdown`
 * with `ETag: "<markdown_sha256>"` (SAG-01, HND-01 and the agents read it). Writes to the Markdown happen only
 * through SPC-02's live editing. With `?download=1` (SPC-13 step 7) the Markdown comes as a file named as in a
 * repository: `<kind>.md` for a spec's document, `<name>.md` for a product or steering document, `design-<name>.md` for
 * a system design document.
 */
import type { SpecDocumentRow } from '@nexgile/db'
import { SPEC_MARKDOWN_CONTENT_TYPE, type SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { translator } from './doc-files/words.ts'
import { actorOf, documentJson, READS, sharedDocumentResource, traceProject } from './http.ts'
import { getDocument } from './reads.ts'
import { projectDocumentPath } from './repo-sync/layout.ts'
import { standingSignatures, withSignatures } from './signatures/print.ts'

type R = typeof SPECS_ROUTES
type DocumentRoutes = 'specs.document.get' | 'specs.document.markdown'

export function documentHandlers(deps: AppDeps): Pick<Handlers<R>, DocumentRoutes> {
  return {
    'specs.document.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource },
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
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const download = query.download === '1'
        const read = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const doc = await getDocument(tx, params.documentId)
            // SGN-11: a file that people read shows who signed it; the text itself, and a contract for other tools, stay as they are
            return doc && { doc, signatures: download && doc.kind !== 'contract' ? (await standingSignatures(tx, [doc.id])).get(doc.id) : undefined }
          },
          { userId: actorOf(ctx).userId, name: 'specs.document.markdown' },
        )
        if (!read) throw new ApiError('not_found')
        const { doc, signatures } = read
        const text = withSignatures(doc.markdown, signatures, translator())
        traceProject(ctx, doc.projectId)
        ctx.responseHeaders.set('ETag', `"${signatures ? new Bun.CryptoHasher('sha256').update(text).digest('hex') : doc.markdownSha256}"`)
        ctx.responseHeaders.set('Cache-Control', 'private, no-cache')
        if (download) {
          ctx.responseHeaders.set('Content-Disposition', `attachment; filename="${markdownFileName(doc)}"`)
          ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        }
        return { body: text, contentType: SPEC_MARKDOWN_CONTENT_TYPE }
      },
    },
  }
}

/** The file name of a document's download: its name in a repository (layout.ts), without the folders. */
export function markdownFileName(doc: Pick<SpecDocumentRow, 'kind' | 'name'>): string {
  if (doc.kind === 'contract' && doc.name) return doc.name
  return projectDocumentPath({ steeringRoot: '.' }, doc)?.slice(2) ?? `${doc.kind}.md`
}
