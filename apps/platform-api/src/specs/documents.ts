/**
 * Documents (SPC-01 step 4): a document's metadata and Markdown as JSON, and its Markdown alone as `text/markdown`
 * with `ETag: "<markdown_sha256>"` (SAG-01, HND-01 and the agents read it). Writes to the Markdown happen only
 * through SPC-02's live editing. With `?download=1` (SPC-13 step 7) the Markdown comes as a file: `<spec>-<kind>.md` for a
 * spec's document, `<name>.md` for a product or steering document, `design-<name>.md` for a system design document (saved-names.ts),
 * and `SKILL.md` for a skill, which has this name in the skill's folder. With `variant=DE` (SCP-10) it is the text of that variant, under its own `ETag`.
 */
import { SPEC_MARKDOWN_CONTENT_TYPE, type SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { contentDisposition } from '../modules/storage/object-store.ts'
import { translator } from './doc-files/words.ts'
import { actorOf, documentJson, READS, sharedDocumentResource, traceProject } from './http.ts'
import { getDocument } from './reads.ts'
import { askBeforeSending, askEnv } from './restricted/ways-out.ts'
import { namedDocument, savedDocumentName } from './saved-names.ts'
import { standingSignatures, withSignatures } from './signatures/print.ts'
import { requireVariants } from './variants/flag.ts'
import { chosenVariant, variantFileName } from './variants/store.ts'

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
        const { userId } = actorOf(ctx)
        if (query.variant) requireVariants(deps.flags, params.orgId, userId)
        const read = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const doc = await getDocument(tx, params.documentId)
            // TRC-9: reading it in the app is not taking it away
            if (doc && download) await askBeforeSending(tx, askEnv(deps), actorOf(ctx), 'download', doc.projectId, { documentIds: [doc.id] }, query.acceptRestricted)
            return (
              doc && {
                doc,
                named: download && doc.kind !== 'skill' ? await namedDocument(tx, doc.id) : null,
                variant: query.variant ? await chosenVariant(tx, doc.projectId, query.variant, 'query.variant') : null,
                // SGN-11: a file that people read shows who signed it; the text itself, and a contract for other tools, stay as they are
                signatures: download && doc.kind !== 'contract' ? (await standingSignatures(tx, [doc.id])).get(doc.id) : undefined,
              }
            )
          },
          { userId, name: 'specs.document.markdown' },
        )
        if (!read) throw new ApiError('not_found')
        const { doc, named, variant, signatures } = read
        traceProject(ctx, doc.projectId)
        const text = withSignatures(doc.markdown, signatures, translator(), variant && { name: variant.name, markdown: variant.text(doc.markdown, doc.kind, { forOthers: true }).markdown })
        ctx.responseHeaders.set('ETag', `"${text === doc.markdown ? doc.markdownSha256 : new Bun.CryptoHasher('sha256').update(text).digest('hex')}"`)
        ctx.responseHeaders.set('Cache-Control', 'private, no-cache')
        if (download) {
          const { stem, ending } = named ? savedDocumentName(named) : { stem: 'SKILL', ending: '.md' }
          ctx.responseHeaders.set('Content-Disposition', contentDisposition(variantFileName(`${stem}${ending}`, variant)))
          ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        }
        return { body: text, contentType: SPEC_MARKDOWN_CONTENT_TYPE }
      },
    },
  }
}
