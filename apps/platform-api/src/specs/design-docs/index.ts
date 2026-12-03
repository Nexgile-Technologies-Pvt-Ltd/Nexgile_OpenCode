/**
 * SPC-09: system design documents and the links of every document. `startDesignDocs` (main.ts, where the co-editing
 * rooms run) rebuilds a document's stored links after each new revision (SPC-02's
 * `onDocumentMaterialized('design-docs.links')`); a failed rebuild is logged (`specs.links.rebuild_failed`, the
 * document id only) and the next revision catches up, since each run reads the whole document. When the links changed
 * and hold a code link, a check of them is queued in the same transaction (jobs.ts: at most once a minute).
 */
import type { Db } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import { offDocumentMaterialized, onDocumentMaterialized } from '../collab/materialize.ts'
import { enqueueLinkCheck } from './jobs.ts'
import { rebuildDocumentLinks } from './store.ts'

export interface DesignDocsEnv {
  db: Db
  logger: Logger
  now?: () => number
}

export const LINKS_HANDLER = 'design-docs.links'

/** Registers the rebuild of links after each new revision. Returns a function that removes it. */
export function startDesignDocs(env: DesignDocsEnv): () => void {
  onDocumentMaterialized(LINKS_HANDLER, async (e) => {
    try {
      await env.db.withOrg(
        e.orgId,
        async (tx) => {
          const rebuilt = await rebuildDocumentLinks(tx, e.documentId)
          if (rebuilt?.changed && rebuilt.codeLinks > 0) await enqueueLinkCheck(env.db, tx, e.documentId, (env.now ?? Date.now)(), 'revision')
        },
        { name: 'specs.design_docs.links.rebuild' },
      )
    } catch (err) {
      env.logger.warn('The links of a document could not be stored', { event: 'specs.links.rebuild_failed', document_id: e.documentId, revision: e.revision, error_name: err instanceof Error ? err.name : typeof err })
    }
  })
  return () => offDocumentMaterialized(LINKS_HANDLER)
}
