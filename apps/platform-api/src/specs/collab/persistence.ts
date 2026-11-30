/**
 * Storage of live documents (SPC-02 step 5): the first load of a room, the group commit of its updates and
 * compaction. Every statement runs in `Db.withOrg` of the document's organisation.
 *
 * - First load: the latest snapshot and the updates after it. A document with neither (every document SPC-01 or
 *   the `spec-project` seed made) is seeded once from its Markdown, inside a transaction that holds an advisory
 *   lock on the document and writes the first snapshot (`upto_update_id` 0), so two instances never seed it twice.
 * - Group commit: the document row is read `for share` first; when it is `lock = 'approved'` (SPC-07 approved it
 *   since the updates arrived) nothing of the batch is stored and the caller reloads its clients.
 * - Compaction: a new snapshot built from the stored rows alone (the previous snapshot and the updates up to the
 *   newest one), and the updates it covers deleted, in one transaction.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { isSpecDocumentKind, yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'

export interface LoadedDocument {
  documentId: string
  projectId: string
  specId: string | null
  kind: SpecDocumentKind
  lock: 'none' | 'approved'
  /** `spec_documents.revision` when it was loaded. */
  revision: number
  /** The snapshot the room starts from and the updates after it. */
  snapshot: { uptoUpdateId: bigint; state: Uint8Array }
  updates: Array<{ id: bigint; update: Uint8Array }>
  /** CRDT client id → person (`spec_doc_clients`). */
  clients: Map<number, string>
  /** True when this load wrote the first snapshot from the Markdown. */
  seeded: boolean
}

const bytes = (v: unknown): Uint8Array => (v instanceof Uint8Array ? v : new Uint8Array(v as ArrayBuffer))

/** The advisory lock key of a document for one purpose (seed, compaction), as `hashtextextended` of a text. */
const lockKey = (purpose: string, documentId: string) => `specs.collab.${purpose}:${documentId}`

async function latestSnapshot(tx: OrgTx, documentId: string): Promise<{ uptoUpdateId: bigint; state: Uint8Array } | null> {
  const [row] = await tx.named('specs.collab.snapshot.latest')<{ upto: string; state: Uint8Array }>`
    select upto_update_id::text as upto, state from spec_document_snapshots
    where document_id = ${documentId} and org_id = ${tx.orgId} order by upto_update_id desc limit 1`
  return row ? { uptoUpdateId: BigInt(row.upto), state: bytes(row.state) } : null
}

/** The document's live state, or null when it does not exist, is deleted or belongs to a deleted spec. */
export async function loadDocument(db: Db, orgId: string, documentId: string): Promise<LoadedDocument | null> {
  return db.withOrg(orgId, (tx) => loadDocumentInTx(tx, documentId), { name: 'specs.collab.load' })
}

/** `loadDocument` in a transaction already open for the document's organisation (versions, server changes). */
export async function loadDocumentInTx(tx: OrgTx, documentId: string): Promise<LoadedDocument | null> {
  const [doc] = await tx.named('specs.collab.document')<{ projectId: string; specId: string | null; kind: string; markdown: string; lock: 'none' | 'approved'; revision: string; deleted: boolean }>`
    select d.project_id as "projectId", d.spec_id as "specId", d.kind, d.markdown, d.lock, d.revision::text as revision,
           (d.deleted_at is not null or s.deleted_at is not null or p.archived_at is not null) as deleted
    from spec_documents d
    join spec_projects p on p.id = d.project_id
    left join specs s on s.id = d.spec_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId}`
  if (!doc || doc.deleted || !isSpecDocumentKind(doc.kind)) return null
  const kind = doc.kind
  let snapshot = await latestSnapshot(tx, documentId)
  let seeded = false
  if (!snapshot) {
    await tx.named('specs.collab.seed.lock')`select pg_advisory_xact_lock(hashtextextended(${lockKey('seed', documentId)}, 0))`
    snapshot = await latestSnapshot(tx, documentId)
    if (!snapshot) {
      const [anyUpdate] = await tx.named('specs.collab.seed.updates')<{ one: number }>`
        select 1 as one from spec_document_updates where document_id = ${documentId} and org_id = ${tx.orgId} limit 1`
      // Never seeded but holding updates cannot happen (the seed writes the snapshot before any client is
      // served); start from an empty document then rather than doubling the text.
      const state = anyUpdate ? Y.encodeStateAsUpdate(new Y.Doc()) : yjsAdapter.encodeState(yjsAdapter.fromMarkdown(doc.markdown, kind))
      await tx.named('specs.collab.seed.snapshot')`
        insert into spec_document_snapshots (org_id, document_id, upto_update_id, state) values (${tx.orgId}, ${documentId}, 0, ${state})`
      snapshot = { uptoUpdateId: 0n, state }
      seeded = !anyUpdate
    }
  }
  const rows = await tx.named('specs.collab.updates.after')<{ id: string; update: Uint8Array }>`
    select id::text as id, "update" from spec_document_updates
    where document_id = ${documentId} and org_id = ${tx.orgId} and id > ${snapshot.uptoUpdateId.toString()}::bigint order by id`
  const owners = await tx.named('specs.collab.clients')<{ clientId: string; userId: string }>`
    select client_id::text as "clientId", user_id as "userId" from spec_doc_clients where document_id = ${documentId} and org_id = ${tx.orgId}`
  return {
    documentId,
    projectId: doc.projectId,
    specId: doc.specId,
    kind,
    lock: doc.lock,
    revision: Number(doc.revision),
    snapshot,
    updates: rows.map((r) => ({ id: BigInt(r.id), update: bytes(r.update) })),
    clients: new Map(owners.map((o) => [Number(o.clientId), o.userId])),
    seeded,
  }
}

/** The Yjs document of a load: its snapshot and the updates after it. */
export function docOf(loaded: Pick<LoadedDocument, 'snapshot' | 'updates'>): Y.Doc {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, loaded.snapshot.state, 'load')
  for (const u of loaded.updates) Y.applyUpdate(doc, u.update, 'load')
  return doc
}

export interface StoredUpdate {
  update: Uint8Array
  actorUserId: string | null
  source: 'person' | 'server'
  sourceRef?: Record<string, unknown> | null
}

export type StoreResult =
  | { stored: true; lastId: bigint; count: number; bytes: number }
  | { stored: false; reason: 'locked' | 'gone' }

/**
 * Stores a batch of updates in one transaction, with the CRDT client ids of people not seen before. Nothing is
 * stored when the document is approved (`locked`) or gone. `inTx` runs last in the same transaction (SPC-02 M3 sends
 * its notification there).
 */
export async function storeUpdates(
  db: Db,
  orgId: string,
  documentId: string,
  batch: readonly StoredUpdate[],
  newClients: ReadonlyArray<{ clientId: number; userId: string }>,
  inTx?: (tx: OrgTx, lastId: bigint) => Promise<void>,
): Promise<StoreResult> {
  return db.withOrg(
    orgId,
    async (tx): Promise<StoreResult> => {
      const res = await storeUpdatesInTx(tx, documentId, batch, newClients)
      if (res.stored && inTx) await inTx(tx, res.lastId)
      return res
    },
    { name: 'specs.collab.persist' },
  )
}

/** `storeUpdates` in a transaction already open for the document's organisation. */
export async function storeUpdatesInTx(
  tx: OrgTx,
  documentId: string,
  batch: readonly StoredUpdate[],
  newClients: ReadonlyArray<{ clientId: number; userId: string }>,
): Promise<StoreResult> {
  const [doc] = await tx.named('specs.collab.persist.lock')<{ lock: string; deleted: boolean }>`
    select lock, deleted_at is not null as deleted from spec_documents where id = ${documentId} and org_id = ${tx.orgId} for share`
  if (!doc || doc.deleted) return { stored: false, reason: 'gone' }
  if (doc.lock === 'approved' && batch.some((u) => u.source === 'person')) return { stored: false, reason: 'locked' }
  let lastId = 0n
  let total = 0
  for (const u of batch) {
    const [row] = await tx.named('specs.collab.persist.update')<{ id: string }>`
      insert into spec_document_updates (org_id, document_id, "update", actor_user_id, source, source_ref)
      values (${tx.orgId}, ${documentId}, ${u.update}, ${u.actorUserId}, ${u.source}, ${u.sourceRef ?? null})
      returning id::text as id`
    lastId = BigInt(row?.id ?? '0')
    total += u.update.byteLength
  }
  for (const c of newClients) {
    await tx.named('specs.collab.persist.client')`
      insert into spec_doc_clients (org_id, document_id, client_id, user_id) values (${tx.orgId}, ${documentId}, ${c.clientId}, ${c.userId})
      on conflict (document_id, client_id) do nothing`
  }
  return { stored: true, lastId, count: batch.length, bytes: total }
}

/** Updates and their bytes since the latest snapshot (to decide on compaction after a restart). */
export async function updatesSinceSnapshot(tx: OrgTx, documentId: string, uptoUpdateId: bigint): Promise<{ count: number; bytes: number }> {
  const [row] = await tx.named('specs.collab.updates.count')<{ count: number; bytes: string | null }>`
    select count(*)::int as count, sum(octet_length("update"))::text as bytes from spec_document_updates
    where document_id = ${documentId} and org_id = ${tx.orgId} and id > ${uptoUpdateId.toString()}::bigint`
  return { count: row?.count ?? 0, bytes: Number(row?.bytes ?? 0) }
}

/**
 * Writes a snapshot of every stored update and deletes the updates it covers (and older snapshots). Built from the
 * stored rows, never from a room's memory, so a snapshot holds nothing that was not stored. Returns the new
 * snapshot's `upto_update_id`, or null when there was nothing to compact.
 */
export async function compactDocument(db: Db, orgId: string, documentId: string): Promise<{ uptoUpdateId: bigint; compacted: number } | null> {
  return db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('specs.collab.compact.lock')`select pg_advisory_xact_lock(hashtextextended(${lockKey('compact', documentId)}, 0))`
      const snapshot = await latestSnapshot(tx, documentId)
      if (!snapshot) return null
      const rows = await tx.named('specs.collab.compact.updates')<{ id: string; update: Uint8Array }>`
        select id::text as id, "update" from spec_document_updates
        where document_id = ${documentId} and org_id = ${tx.orgId} and id > ${snapshot.uptoUpdateId.toString()}::bigint order by id`
      if (rows.length === 0) return null
      const doc = new Y.Doc()
      Y.applyUpdate(doc, snapshot.state)
      for (const r of rows) Y.applyUpdate(doc, bytes(r.update))
      const upto = BigInt(rows[rows.length - 1]?.id as string)
      const state = Y.encodeStateAsUpdate(doc)
      doc.destroy()
      await tx.named('specs.collab.compact.snapshot')`
        insert into spec_document_snapshots (org_id, document_id, upto_update_id, state) values (${tx.orgId}, ${documentId}, ${upto.toString()}::bigint, ${state})`
      await tx.named('specs.collab.compact.delete_updates')`
        delete from spec_document_updates where document_id = ${documentId} and org_id = ${tx.orgId} and id <= ${upto.toString()}::bigint`
      await tx.named('specs.collab.compact.delete_snapshots')`
        delete from spec_document_snapshots where document_id = ${documentId} and org_id = ${tx.orgId} and upto_update_id < ${upto.toString()}::bigint`
      return { uptoUpdateId: upto, compacted: rows.length }
    },
    { name: 'specs.collab.compact' },
  )
}
