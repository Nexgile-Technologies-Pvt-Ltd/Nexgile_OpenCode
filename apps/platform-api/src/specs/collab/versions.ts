/**
 * Versions of a document (SPC-02 step 8). Every `spec_document_versions` row, of any kind, is written by
 * `writeDocumentVersion`: it reads the document's stored CRDT state (the snapshot and the updates after it),
 * materializes it first (step 7) and stores the state and the Markdown of that revision. A room writes an `auto`
 * version after SPECS_VERSIONS_AUTO_IDLE_SECONDS without a change, and at least every
 * SPECS_VERSIONS_AUTO_MAX_SECONDS of continuous change (and when it unloads with changes since its last version).
 * SPC-06 (named and restore), SPC-07 (`approval`) and SPC-13 (`import`, `export`) call it too; SPC-06 extends it
 * with `authors` and `sources`. An `auto` version whose Markdown equals the newest version's is not written again (two
 * instances that both held the document idle after the same changes write one).
 */
import type { OrgTx } from '@nexgile/db'
import { yjsAdapter } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { ApiError } from '../../http/errors.ts'
import type { SpecsEventContext } from '../activity.ts'
import { materializeInTx, type DocumentMaterialized } from './materialize.ts'
import { docOf, loadDocumentInTx } from './persistence.ts'

export type DocumentVersionKind = 'auto' | 'named' | 'approval' | 'import' | 'export' | 'restore'

export interface DocumentVersionInput {
  kind: DocumentVersionKind
  name?: string
  createdBy?: string
  restoredFromVersionId?: string
}

export interface WrittenVersion {
  versionId: string
  revision: number
  /** The new revision the version's materialization made (run its handlers after the commit), or null. */
  materialized: DocumentMaterialized | null
}

export interface VersionContext extends SpecsEventContext {
  /** SPECS_MAX_DOCUMENT_BYTES. */
  maxDocumentBytes: number
}

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/**
 * Writes one version of a document from its stored state, in the caller's transaction. Throws 404 `not_found`
 * when the document is gone and 422 `limit_reached` (`document_bytes`) when its Markdown is over the limit.
 */
export async function writeDocumentVersion(tx: OrgTx, documentId: string, v: DocumentVersionInput, ctx: VersionContext): Promise<WrittenVersion> {
  if (v.name !== undefined && (v.name.length < 1 || v.name.length > 100)) throw new ApiError('validation_failed', 'A version name has 1 to 100 characters.')
  const loaded = await loadDocumentInTx(tx, documentId)
  if (!loaded) throw new ApiError('not_found', 'The document does not exist.')
  const doc = docOf(loaded)
  try {
    const markdown = yjsAdapter.toMarkdown(doc, loaded.kind)
    const out = await materializeInTx(tx, ctx, { documentId, markdown, actorUserId: v.createdBy ?? null, maxBytes: ctx.maxDocumentBytes })
    if (out.status === 'gone') throw new ApiError('not_found', 'The document does not exist.')
    if (out.status === 'too_large') throw new ApiError('limit_reached', 'The document is larger than the limit.', { details: { limit: 'document_bytes', max: ctx.maxDocumentBytes } })
    const materialized = out.status === 'changed' ? out.event : null
    const sha = sha256Hex(markdown)
    if (v.kind === 'auto') {
      const [last] = await tx.named('specs.collab.version.last')<{ id: string; sha: string }>`
        select id, markdown_sha256 as sha from spec_document_versions where org_id = ${tx.orgId} and document_id = ${documentId} order by created_at desc, id desc limit 1`
      if (last?.sha === sha) return { versionId: last.id, revision: out.revision, materialized }
    }
    const versionId = Bun.randomUUIDv7()
    const source = v.restoredFromVersionId ? { restored_from_version_id: v.restoredFromVersionId } : null
    await tx.named('specs.collab.version.insert')`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, state, markdown, markdown_sha256, created_by, source)
      values (${versionId}, ${tx.orgId}, ${documentId}, ${loaded.projectId}, ${v.kind}, ${v.name ?? null}, ${Y.encodeStateAsUpdate(doc)}, ${markdown}, ${sha},
              ${v.createdBy ?? null}::uuid, ${source}::jsonb)`
    return { versionId, revision: out.revision, materialized }
  } finally {
    doc.destroy()
  }
}
