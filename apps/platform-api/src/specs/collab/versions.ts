/**
 * Versions of a document (SPC-02 step 8). Every `spec_document_versions` row, of any kind, is written by
 * `writeDocumentVersion`: it reads the document's stored CRDT state (the snapshot and the updates after it),
 * materializes it first (step 7) and stores the state and the Markdown of that revision. A room writes an `auto`
 * version after SPECS_VERSIONS_AUTO_IDLE_SECONDS without a change, and at least every
 * SPECS_VERSIONS_AUTO_MAX_SECONDS of continuous change (and when it unloads with changes since its last version).
 * SPC-06 (named and restore), SPC-07 (`approval`) and SPC-13 (`import`, `export`) call it too. An unnamed `auto` version
 * whose Markdown equals the newest version's is not written again (two instances that both held the document idle after
 * the same changes write one); SPC-06's "Before restore" is an `auto` version with a name, always written.
 *
 * SPC-06: every new row also holds the revision, its size, and who changed the document since the previous version
 * (`authors`, `sources`: the document's lists of `authors.ts`, emptied in the same transaction, whatever the kind). The
 * document's row is locked first (`for update`), before the compaction lock that loading takes: compaction takes the
 * row and then its lock in the same order, so the two never deadlock.
 *
 * TRC-1: every new row lists the sources of the document's requirements that counted then (`requirement_sources`).
 */
import type { OrgTx } from '@nexgile/db'
import { yjsAdapter } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { ApiError } from '../../http/errors.ts'
import type { SpecsEventContext } from '../activity.ts'
import { collectAuthorsInTx, resetAuthorsInTx } from './authors.ts'
import { materializeInTx, type DocumentMaterialized } from './materialize.ts'
import { activeSourcesOf } from '../source-rows.ts'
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
  /** Called after a new row is inserted (`specs_versions_written_total{kind}`). */
  onVersionWritten?: (kind: DocumentVersionKind) => void
}

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/**
 * Writes one version of a document from its stored state, in the caller's transaction. Throws 404 `not_found`
 * when the document is gone and 422 `limit_reached` (`document_bytes`) when its Markdown is over the limit.
 */
export async function writeDocumentVersion(tx: OrgTx, documentId: string, v: DocumentVersionInput, ctx: VersionContext): Promise<WrittenVersion> {
  if (v.name !== undefined && (v.name.length < 1 || v.name.length > 100)) throw new ApiError('validation_failed', 'A version name has 1 to 100 characters.')
  await tx.named('specs.collab.version.lock')`select 1 from spec_documents where id = ${documentId} and org_id = ${tx.orgId} for update`
  const loaded = await loadDocumentInTx(tx, documentId)
  if (!loaded) throw new ApiError('not_found', 'The document does not exist.')
  const doc = docOf(loaded)
  try {
    const markdown = yjsAdapter.toMarkdown(doc, loaded.kind)
    const out = await materializeInTx(tx, ctx, { documentId, markdown, actorUserId: v.createdBy ?? null, maxBytes: ctx.maxDocumentBytes })
    if (out.status === 'gone') throw new ApiError('not_found', 'The document does not exist.')
    if (out.status === 'too_large') throw new ApiError('limit_reached', 'The document is larger than the limit.', { details: { limit: 'document_bytes', max: out.maxBytes } })
    const materialized = out.status === 'changed' ? out.event : null
    // the people of every stored update the state above holds (the row lock keeps group commits out)
    await collectAuthorsInTx(tx, documentId)
    const sha = sha256Hex(markdown)
    // an unnamed `auto` version of the text the newest version holds is that version (a named one, "Before restore", is written)
    if (v.kind === 'auto' && v.name === undefined) {
      const [last] = await tx.named('specs.collab.version.last')<{ id: string; sha: string }>`
        select id, markdown_sha256 as sha from spec_document_versions where org_id = ${tx.orgId} and document_id = ${documentId} order by created_at desc, id desc limit 1`
      if (last?.sha === sha) return { versionId: last.id, revision: out.revision, materialized }
    }
    const versionId = Bun.randomUUIDv7()
    const named = v.name !== undefined
    await tx.named('specs.collab.version.insert')`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, state, markdown, markdown_sha256, created_by, revision, size_bytes,
                                          authors, sources, agent_chats, requirement_sources, named_by, named_at, restored_from_version_id)
      select ${versionId}, ${tx.orgId}, ${documentId}, ${loaded.projectId}, ${v.kind}, ${v.name ?? null}, ${Y.encodeStateAsUpdate(doc)}, ${markdown}, ${sha},
             ${v.createdBy ?? null}::uuid, ${out.revision}, ${Buffer.byteLength(markdown)}, d.authors_since_version, d.sources_since_version, d.agent_chats_since_version,
             ${activeSourcesOf(tx, documentId)},
             ${named ? (v.createdBy ?? null) : null}::uuid, ${named ? tx.fragment`now()` : tx.fragment`null`}, ${v.restoredFromVersionId ?? null}::uuid
      from spec_documents d where d.id = ${documentId} and d.org_id = ${tx.orgId}`
    await resetAuthorsInTx(tx, documentId)
    ctx.onVersionWritten?.(v.kind)
    return { versionId, revision: out.revision, materialized }
  } finally {
    doc.destroy()
  }
}
