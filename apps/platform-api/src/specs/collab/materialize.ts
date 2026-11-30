/**
 * The Markdown copy of a live document (SPC-02 step 7): `spec_documents.markdown`, `markdown_sha256`, `size_bytes`
 * and `revision`, kept current for agents, export and every reader that does not speak the CRDT.
 *
 * A room materializes 2 s after the last update, and at most every 10 s while people keep typing, from the
 * updates it has stored (never from text that is not stored yet). A changed Markdown gets `revision + 1`, the
 * activity row `specs.document.changed` (ids and byte counts only) and, after the transaction commits, a call of
 * every `onDocumentMaterialized` handler: SPC-04 marks vanished suggestions outdated, SPC-10 syncs `tasks.md`,
 * SPC-14 re-indexes. A failing handler is logged and never undoes the revision. Markdown over
 * SPECS_MAX_DOCUMENT_BYTES is not written: the room refuses growing updates until the document is small again.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import type { Logger } from '../../observability/logger.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'

/** A new revision of a document's Markdown, as handlers receive it. */
export interface DocumentMaterialized {
  orgId: string
  projectId: string
  specId: string | null
  documentId: string
  kind: SpecDocumentKind
  revision: number
}

export type DocumentMaterializedHandler = (e: DocumentMaterialized) => Promise<void>

const HANDLERS = new Map<string, DocumentMaterializedHandler>()

/** Registers a handler of new revisions, run after each one commits; a name is registered once. */
export function onDocumentMaterialized(name: string, handle: DocumentMaterializedHandler): void {
  if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(name)) throw new Error(`onDocumentMaterialized: "${name.slice(0, 80)}" is not a handler name`)
  if (HANDLERS.has(name)) throw new Error(`onDocumentMaterialized: "${name}" is registered twice`)
  HANDLERS.set(name, handle)
}

/** Removes a handler (tests). */
export function offDocumentMaterialized(name: string): void {
  HANDLERS.delete(name)
}

/** Runs every handler for a new revision; a failure is logged (`specs.collab.materialize_handler_failed`) and the others still run. */
export async function runMaterializedHandlers(e: DocumentMaterialized, log: Logger): Promise<void> {
  for (const [name, handle] of HANDLERS) {
    try {
      await handle(e)
    } catch (err) {
      log.warn('A materialized-document handler failed', { event: 'specs.collab.materialize_handler_failed', handler: name, document_id: e.documentId, revision: e.revision, err })
    }
  }
}

export type MaterializeOutcome =
  | { status: 'changed'; revision: number; sizeBytes: number; event: DocumentMaterialized }
  | { status: 'unchanged'; revision: number }
  | { status: 'too_large'; revision: number; sizeBytes: number }
  | { status: 'gone' }

export interface MaterializeInput {
  documentId: string
  markdown: string
  /** The person whose edits these are (the last writer), or null for a server change. */
  actorUserId: string | null
  /** SPECS_MAX_DOCUMENT_BYTES. */
  maxBytes: number
}

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/** Writes the Markdown of a document when it changed (one row lock, `for update`), in the caller's transaction. */
export async function materializeInTx(tx: OrgTx, ctx: SpecsEventContext, input: MaterializeInput): Promise<MaterializeOutcome> {
  const [row] = await tx.named('specs.collab.materialize.read')<{ projectId: string; specId: string | null; kind: SpecDocumentKind; sha: string; revision: string; size: number; deleted: boolean }>`
    select project_id as "projectId", spec_id as "specId", kind, markdown_sha256 as sha, revision::text as revision, size_bytes as size, deleted_at is not null as deleted
    from spec_documents where id = ${input.documentId} and org_id = ${tx.orgId} for update`
  if (!row || row.deleted) return { status: 'gone' }
  const current = Number(row.revision)
  const sha = sha256Hex(input.markdown)
  if (sha === row.sha) return { status: 'unchanged', revision: current }
  const size = Buffer.byteLength(input.markdown)
  if (size > input.maxBytes) return { status: 'too_large', revision: current, sizeBytes: size }
  const [updated] = await tx.named('specs.collab.materialize.write')<{ revision: string }>`
    update spec_documents set markdown = ${input.markdown}, markdown_sha256 = ${sha}, size_bytes = ${size}, revision = revision + 1, updated_at = now()
    where id = ${input.documentId} and org_id = ${tx.orgId}
    returning revision::text as revision`
  const revision = Number(updated?.revision ?? current + 1)
  await recordSpecsEvent(tx, ctx, {
    projectId: row.projectId,
    verb: 'specs.document.changed',
    objectType: 'spec_document',
    objectId: input.documentId,
    ...(row.specId ? { specId: row.specId } : {}),
    documentId: input.documentId,
    source: input.actorUserId ? 'person' : 'system',
    actorUserId: input.actorUserId,
    data: { project_id: row.projectId, revision, size_bytes: size, previous_size_bytes: row.size },
  })
  return {
    status: 'changed',
    revision,
    sizeBytes: size,
    event: { orgId: tx.orgId, projectId: row.projectId, specId: row.specId, documentId: input.documentId, kind: row.kind, revision },
  }
}
