/**
 * Storage of live documents (SPC-02 step 5): the first load of a room, the group commit of its updates and
 * compaction. Every statement runs in `Db.withOrg` of the document's organisation.
 *
 * - First load: the latest snapshot and the updates after it. A document with neither (every document SPC-01 or
 *   the `spec-project` seed made) is seeded once from its Markdown, inside a transaction that holds an advisory
 *   lock on the document and writes the first snapshot (`upto_update_id` 0), so two instances never seed it twice.
 * - Group commit: the document row is read `for no key update` first, so the group commits of one document (from
 *   every instance) take their ids one after the other: a reader that sees an update of a document also sees every
 *   update of it with a smaller id (fan-out, step 6, reads "everything after the last id I applied" and never misses
 *   one; compaction never deletes an update committed after it read). When the row is `lock = 'approved'` (SPC-07
 *   approved it since the updates arrived) nothing of the batch is stored and the caller reloads its clients. Under
 *   the same lock the batch also reads what other instances stored after the room's last id (`remote`).
 * - Compaction: a new snapshot built from the stored rows alone (the previous snapshot and the updates up to the
 *   newest one), and the updates it covers deleted, in one transaction. Loads and fan-out reads hold the compaction
 *   lock in shared mode, so a snapshot and the updates after it are always read from the same state. Before deleting,
 *   it adds the authors of the updates it folds to the document's lists (SPC-06, `authors.ts`), under the document's
 *   row lock, taken before the compaction lock as group commits and version writes take them.
 * - Ids are read as text (`id::text as id`), so every read orders by the qualified column (`order by u.id`): a bare
 *   `order by id` names the text alias and sorts 10 before 9, and a room that applied 10 first skipped 9.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { isSpecDocumentKind, yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { collectAuthorsInTx } from './authors.ts'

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
  /**
   * The updates that were stored after the Markdown copy was last written, in their order: the process that stored them may have
   * ended before it wrote the copy, and nobody else would. Updates that left the text as it was are here too.
   */
  uncopied?: ReadonlyArray<Pick<StoredUpdate, 'actorUserId' | 'source' | 'sourceRef'>>
  /** CRDT client id → person (`spec_doc_clients`). */
  clients: Map<number, string>
  /** True when this load wrote the first snapshot from the Markdown. */
  seeded: boolean
}

const bytes = (v: unknown): Uint8Array => (v instanceof Uint8Array ? v : new Uint8Array(v as ArrayBuffer))

/** The advisory lock key of a document for one purpose (seed, compaction), as `hashtextextended` of a text. */
const lockKey = (purpose: string, documentId: string) => `specs.collab.${purpose}:${documentId}`

/** Shared while reading a snapshot and the updates after it; compaction holds it exclusively. */
async function holdCompactionShared(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.collab.compact.shared')`select pg_advisory_xact_lock_shared(hashtextextended(${lockKey('compact', documentId)}, 0))`
}

async function latestSnapshot(tx: OrgTx, documentId: string): Promise<{ uptoUpdateId: bigint; state: Uint8Array } | null> {
  const [row] = await tx.named('specs.collab.snapshot.latest')<{ upto: string; state: Uint8Array }>`
    select upto_update_id::text as upto, state from spec_document_snapshots
    where document_id = ${documentId} and org_id = ${tx.orgId} order by upto_update_id desc limit 1`
  return row ? { uptoUpdateId: BigInt(row.upto), state: bytes(row.state) } : null
}

/** The document's live state, or null when it does not exist, is deleted or belongs to a deleted spec. */
export async function loadDocument(db: Pick<Db, 'withOrg'>, orgId: string, documentId: string): Promise<LoadedDocument | null> {
  return db.withOrg(orgId, (tx) => loadDocumentInTx(tx, documentId), { name: 'specs.collab.load', privateAreas: 'platform' })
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
  await holdCompactionShared(tx, documentId)
  let snapshot = await latestSnapshot(tx, documentId)
  let seeded = false
  if (!snapshot) {
    // The row first: a version holds it when it comes here (`writeDocumentVersion`), and the snapshot below needs it to stay
    // (and its text as it is then: a document that nobody opened yet may be given a newer one without its live state, builtin-skills-all.ts)
    const [held] = await tx.named('specs.collab.seed.document')<{ markdown: string; revision: string }>`
      select markdown, revision::text as revision from spec_documents where id = ${documentId} and org_id = ${tx.orgId} for key share`
    // somebody took the page back in this moment, and it is gone for good
    if (!held) return null
    Object.assign(doc, held)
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
  const rows = await tx.named('specs.collab.updates.after')<{ id: string; update: Uint8Array; uncopied: boolean } & Pick<StoredUpdate, 'actorUserId' | 'source' | 'sourceRef'>>`
    select u.id::text as id, u."update", u.actor_user_id as "actorUserId", u.source, u.source_ref as "sourceRef", u.created_at > coalesce(d.text_changed_at, d.created_at) as uncopied
    from spec_document_updates u join spec_documents d on d.id = u.document_id and d.org_id = u.org_id
    where u.document_id = ${documentId} and u.org_id = ${tx.orgId} and u.id > ${snapshot.uptoUpdateId.toString()}::bigint order by u.id`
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
    uncopied: rows.filter((r) => r.uncopied).map((r) => ({ actorUserId: r.actorUserId, source: r.source, sourceRef: r.sourceRef ?? null })),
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

/** What other instances stored after an id: the snapshot when a compaction covered that id, and the updates after both. */
export interface StoredAfter {
  snapshot: { uptoUpdateId: bigint; state: Uint8Array } | null
  updates: Array<{ id: bigint; update: Uint8Array }>
}

/** The stored state after `afterId` (fan-out, step 6), in a transaction of the document's organisation. */
export async function readStoredAfterInTx(tx: OrgTx, documentId: string, afterId: bigint): Promise<StoredAfter> {
  await holdCompactionShared(tx, documentId)
  const [snap] = await tx.named('specs.collab.fanout.snapshot')<{ upto: string; state: Uint8Array | null }>`
    select upto_update_id::text as upto, case when upto_update_id > ${afterId.toString()}::bigint then state end as state
    from spec_document_snapshots where document_id = ${documentId} and org_id = ${tx.orgId} order by upto_update_id desc limit 1`
  const snapshot = snap?.state ? { uptoUpdateId: BigInt(snap.upto), state: bytes(snap.state) } : null
  const from = snapshot ? snapshot.uptoUpdateId : afterId
  const rows = await tx.named('specs.collab.fanout.updates')<{ id: string; update: Uint8Array }>`
    select id::text as id, "update" from spec_document_updates u
    where document_id = ${documentId} and org_id = ${tx.orgId} and id > ${from.toString()}::bigint order by u.id`
  return { snapshot, updates: rows.map((r) => ({ id: BigInt(r.id), update: bytes(r.update) })) }
}

export function readStoredAfter(db: Pick<Db, 'withOrg'>, orgId: string, documentId: string, afterId: bigint): Promise<StoredAfter> {
  return db.withOrg(orgId, (tx) => readStoredAfterInTx(tx, documentId, afterId), { name: 'specs.collab.fanout.read' })
}

/** The newest stored id (an update, or a snapshot past every update) of each document, for the fan-out poll. */
export async function latestStoredIds(db: Pick<Db, 'withOrg'>, orgId: string, documentIds: readonly string[]): Promise<Map<string, bigint>> {
  if (documentIds.length === 0) return new Map()
  const rows = await db.withOrg(
    orgId,
    (tx) => tx.named('specs.collab.fanout.latest')<{ documentId: string; latest: string }>`
      select d.id as "documentId",
             greatest(coalesce((select max(u.id) from spec_document_updates u where u.org_id = d.org_id and u.document_id = d.id), 0),
                      coalesce((select max(s.upto_update_id) from spec_document_snapshots s where s.org_id = d.org_id and s.document_id = d.id), 0))::text as latest
      from spec_documents d where d.org_id = ${tx.orgId} and d.id = any(${`{${documentIds.join(',')}}`}::uuid[])`,
    { name: 'specs.collab.fanout.poll', privateAreas: 'platform' },
  )
  return new Map(rows.map((r) => [r.documentId, BigInt(r.latest)]))
}

export type StoreResult =
  | { stored: true; lastId: bigint; count: number; bytes: number; remote?: StoredAfter }
  | { stored: false; reason: 'locked' | 'gone' }

export interface StoreOptions {
  /** The room's last applied id: what other instances stored after it is read under the row lock (`remote`). */
  afterId?: bigint
  /** Runs last in the same transaction (the fan-out notification). */
  inTx?: (tx: OrgTx, lastId: bigint) => Promise<void>
}

/**
 * Stores a batch of updates in one transaction, with the CRDT client ids of people not seen before. Nothing is
 * stored when the document is approved (`locked`) or gone.
 */
export async function storeUpdates(
  db: Pick<Db, 'withOrg'>,
  orgId: string,
  documentId: string,
  batch: readonly StoredUpdate[],
  newClients: ReadonlyArray<{ clientId: number; userId: string }>,
  opts: StoreOptions = {},
): Promise<StoreResult> {
  return db.withOrg(
    orgId,
    async (tx): Promise<StoreResult> => {
      const res = await storeUpdatesInTx(tx, documentId, batch, newClients, opts.afterId)
      if (res.stored && opts.inTx) await opts.inTx(tx, res.lastId)
      return res
    },
    { name: 'specs.collab.persist' },
  )
}

/**
 * `storeUpdates` in a transaction already open for the document's organisation. The time of an update is the one at which it is stored, under the
 * document's row lock, and not the one at which its transaction began to wait for it: so it stands on the right side of a revision (`onlyChangedBySince`).
 */
export async function storeUpdatesInTx(
  tx: OrgTx,
  documentId: string,
  batch: readonly StoredUpdate[],
  newClients: ReadonlyArray<{ clientId: number; userId: string }>,
  afterId?: bigint,
): Promise<StoreResult> {
  const [doc] = await tx.named('specs.collab.persist.lock')<{ lock: string; deleted: boolean }>`
    select lock, deleted_at is not null as deleted from spec_documents where id = ${documentId} and org_id = ${tx.orgId} for no key update`
  if (!doc || doc.deleted) return { stored: false, reason: 'gone' }
  if (doc.lock === 'approved' && batch.some((u) => u.source === 'person')) return { stored: false, reason: 'locked' }
  const remote = afterId === undefined ? undefined : await readStoredAfterInTx(tx, documentId, afterId)
  let lastId = 0n
  let total = 0
  for (const u of batch) {
    const [row] = await tx.named('specs.collab.persist.update')<{ id: string }>`
      insert into spec_document_updates (org_id, document_id, "update", actor_user_id, source, source_ref, created_at)
      values (${tx.orgId}, ${documentId}, ${u.update}, ${u.actorUserId}, ${u.source}, ${u.sourceRef ?? null}, clock_timestamp())
      returning id::text as id`
    lastId = BigInt(row?.id ?? '0')
    total += u.update.byteLength
  }
  for (const c of newClients) {
    await tx.named('specs.collab.persist.client')`
      insert into spec_doc_clients (org_id, document_id, client_id, user_id) values (${tx.orgId}, ${documentId}, ${c.clientId}, ${c.userId})
      on conflict (document_id, client_id) do nothing`
  }
  return { stored: true, lastId, count: batch.length, bytes: total, ...(remote ? { remote } : {}) }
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
export async function compactDocument(db: Pick<Db, 'withOrg'>, orgId: string, documentId: string): Promise<{ uptoUpdateId: bigint; compacted: number } | null> {
  return db.withOrg(
    orgId,
    async (tx) => {
      // the row before the compaction lock: the order of group commits and version writes, so none of them deadlocks with this
      await tx.named('specs.collab.compact.document')`select 1 from spec_documents where id = ${documentId} and org_id = ${tx.orgId} for no key update`
      await tx.named('specs.collab.compact.lock')`select pg_advisory_xact_lock(hashtextextended(${lockKey('compact', documentId)}, 0))`
      const snapshot = await latestSnapshot(tx, documentId)
      if (!snapshot) return null
      const rows = await tx.named('specs.collab.compact.updates')<{ id: string; update: Uint8Array }>`
        select id::text as id, "update" from spec_document_updates u
        where document_id = ${documentId} and org_id = ${tx.orgId} and id > ${snapshot.uptoUpdateId.toString()}::bigint order by u.id`
      if (rows.length === 0) return null
      const doc = new Y.Doc()
      Y.applyUpdate(doc, snapshot.state)
      for (const r of rows) Y.applyUpdate(doc, bytes(r.update))
      const upto = BigInt(rows[rows.length - 1]?.id as string)
      const state = Y.encodeStateAsUpdate(doc)
      doc.destroy()
      await tx.named('specs.collab.compact.snapshot')`
        insert into spec_document_snapshots (org_id, document_id, upto_update_id, state) values (${tx.orgId}, ${documentId}, ${upto.toString()}::bigint, ${state})`
      await collectAuthorsInTx(tx, documentId, upto)
      await tx.named('specs.collab.compact.delete_updates')`
        delete from spec_document_updates where document_id = ${documentId} and org_id = ${tx.orgId} and id <= ${upto.toString()}::bigint`
      await tx.named('specs.collab.compact.delete_snapshots')`
        delete from spec_document_snapshots where document_id = ${documentId} and org_id = ${tx.orgId} and upto_update_id < ${upto.toString()}::bigint`
      return { uptoUpdateId: upto, compacted: rows.length }
    },
    { name: 'specs.collab.compact' },
  )
}
