/** The way from a file of a person to a document of a package (`STUDIO_DOCUMENT_ROUTES`; docs/agents/knowledge.md, "Documents of a package"). */
import { STUDIO_DOCUMENT_LIMITS as L, type STUDIO_DOCUMENT_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { mediaType } from '../../http/middleware/content-type.ts'
import { extractorFor, type KnowledgeExtractor } from '../../knowledge/extractor.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { actorOf } from '../projects/routes.ts'
import { openProject } from '../projects/service.ts'
import { asDocument } from './as-document.ts'
import { nameOfFile, readGivenFile } from './given-file.ts'

const mayHave = (chars: number): void => {
  if (chars > L.chars) throw new ApiError('limit_reached', `The text of a file can have at most ${L.chars} characters.`, { details: { limit: 'studio_document_chars', max: L.chars } })
}

export function studioDocumentHandlers(deps: AppDeps): Handlers<typeof STUDIO_DOCUMENT_ROUTES> {
  let own: KnowledgeExtractor | null = null
  const extractor = () => (own ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge))
  return {
    'studio.documents.read': {
      // each transaction is a short one: the converter can take a minute
      authz: { action: 'studio.package.edit', orgFrom: 'params.orgId', transaction: 'authz-only' },
      // a shelf of 500 files at once, and no more
      rateLimit: [{ key: 'user', limit: 120, windowSeconds: 60 }, { key: 'user', limit: 600, windowSeconds: 3_600 }],
      audit: { none: 'nothing is kept: the person sees the text, and the version with it is audited' },
      async handle(ctx, { params: { orgId, projectId }, query, bodyStream }) {
        const { userId } = actorOf(ctx)
        await deps.db.withOrg(orgId, (tx) => openProject(tx, projectId), { userId, name: 'studio.documents.project' })
        const bytes = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        const contentType = mediaType(ctx.headers.get('content-type') ?? undefined) ?? ''
        const { text: written, starts, scanned } = await readGivenFile(extractor, { name: query.name, contentType, bytes }, { mayHave, signal: ctx.signal })
        const { title, text: whole, unseen } = asDocument(written, starts)
        // the pages in the headings and the marks for hidden values make it longer than it was
        const text = await deps.db.withOrg(orgId, (tx) => enforceText(tx, whole, 2 * L.chars), { userId, name: 'studio.documents.personal_data' })
        return { name: nameOfFile(query.name), title, text, pages: starts.length === 0 ? null : starts.length, scanned, unseen }
      },
    },
  }
}
