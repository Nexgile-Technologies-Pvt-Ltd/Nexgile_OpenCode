/**
 * SPC-14's indexer: one object's chunks rewritten from its source, in a transaction of its organisation.
 *
 * Each call reads the source, computes the chunks (`chunking.ts`), compares them with the stored ones by
 * `text_hash` and writes only the difference: new chunks inserted, vanished ones deleted, and a kept chunk whose
 * position moved gets its `chunk_index`. Running it again writes nothing, so a job that runs twice, the verify job
 * and the reindex script are all safe. An object whose source is gone (deleted, or its spec deleted) keeps no chunk.
 * One object is indexed at a time (a transaction advisory lock on its id).
 *
 * LNG-2: each chunk is read in the language it is written in (`text-search/passage.ts`: its own, its document's for a
 * short one, else English and the organisation's other languages). A chunk whose text did not change but whose
 * languages did, or that was never read this way (`search_configs` null), has only its words written again.
 *
 * - `indexDocument`: a spec document, an API contract of a spec, or a product, steering or system design document (not
 *   deleted, and its spec not deleted).
 * - `indexThread`: every comment of a thread (not deleted), each with the thread's quote and `resolved` flag.
 * - `indexWorkItem`: a work item, with its project key and label names.
 * - `indexTestCase`: a test case (TST-1), by its key (`TC-2`) and title only.
 * - `indexFeedback`: a message of Feedback (EAS-5), by its key (`FB-12`), its title and its text.
 */
import type { OrgTx } from '@nexgile/db'
import { feedbackKey, openPointKey } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import type { ContractPassage } from '@nexgile/spec-model/contracts/passages'
import { DETECT_MAX_CHARS, detectLanguage, type TextLanguage } from '@nexgile/spec-model/text-language'
import { plainEnglish, readPassage, type SearchConfig } from '../../text-search/passage.ts'
import { orgSearchConfigs, rememberConfigs } from '../../text-search/store.ts'
import { runVector } from '../../text-search/words.ts'
import { ChecksStopped, ChecksUnavailable } from '../checks/runner.ts'
import { contractWork } from '../contracts/runner.ts'
import { shaOf } from '../contracts/texts.ts'
import { commentChunk, contractChunks, documentChunks, feedbackChunk, openPointChunk, testCaseChunk, workItemChunk, type SearchChunk } from './chunking.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export type SearchObjectType = 'document' | 'comment' | 'work_item' | 'test_case' | 'open_point' | 'feedback'

/** The kinds of one chunk each, whose first line is their title. */
const TITLED: ReadonlySet<SearchObjectType> = new Set(['work_item', 'test_case', 'open_point', 'feedback'])

export interface IndexWrite {
  inserted: number
  updated: number
  deleted: number
}

export const NO_WRITE: IndexWrite = { inserted: 0, updated: 0, deleted: 0 }

export const addWrites = (a: IndexWrite, b: IndexWrite): IndexWrite => ({ inserted: a.inserted + b.inserted, updated: a.updated + b.updated, deleted: a.deleted + b.deleted })

export const wrote = (w: IndexWrite): number => w.inserted + w.updated + w.deleted

interface Placed {
  objectType: SearchObjectType
  objectId: string
  documentId: string | null
  specId: string | null
  chunk: SearchChunk
}

interface Stored {
  id: string
  objectId: string
  chunkIndex: number
  textHash: string
  /** LNG-2: the configurations it is read with; null: not read yet. */
  configs: string[] | null
}

/** What `spec_search_words` reads of a chunk: `words` is null for one that `tsv` serves (English alone). */
interface Reading {
  configs: SearchConfig[]
  words: string | null
  heading_runs: string | null
  runs: string | null
}

function readChunk(p: Placed, whole: TextLanguage | null, org: readonly SearchConfig[]): Reading {
  const reading = readPassage(p.chunk.text, { whole, org })
  // an item's title is its first line, and counts as a heading does
  const heading = p.chunk.headingPath ?? (TITLED.has(p.objectType) ? (p.chunk.text.split('\n', 1)[0] ?? '') : '')
  const headingRuns = runVector(heading)
  if (plainEnglish(reading) && headingRuns === null) return { configs: reading.configs, words: null, heading_runs: null, runs: null }
  return { configs: reading.configs, words: reading.plain ?? p.chunk.text, heading_runs: headingRuns, runs: reading.runs }
}

async function lockObject(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.search.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec-search:${id}`}, 0))`
}

/** Writes the difference between `stored` and `desired` (see the file comment); `whole` is the language of their document, or of each object's by its id. */
async function applyChunks(tx: OrgTx, projectId: string, stored: readonly Stored[], desired: readonly Placed[], whole: TextLanguage | null | ReadonlyMap<string, TextLanguage | null>): Promise<IndexWrite> {
  const org = desired.length > 0 ? await orgSearchConfigs(tx) : []
  const keyOf = (objectId: string, hash: string) => `${objectId}:${hash}`
  const kept = new Map<string, Stored[]>()
  for (const row of stored) {
    const key = keyOf(row.objectId, row.textHash)
    kept.set(key, [...(kept.get(key) ?? []), row])
  }
  const inserts: Array<Placed & { reading: Reading }> = []
  const moves: Array<{ id: string; chunk_index: number }> = []
  const rereads: Array<Reading & { id: string }> = []
  const used = new Set<SearchConfig>()
  const changed = new Set<string>()
  for (const p of desired) {
    const match = kept.get(keyOf(p.objectId, p.chunk.textHash))?.shift()
    const reading = readChunk(p, whole instanceof Map ? (whole.get(p.objectId) ?? null) : (whole as TextLanguage | null), org)
    for (const c of reading.configs) used.add(c)
    if (!match) {
      inserts.push({ ...p, reading })
      continue
    }
    if (match.chunkIndex !== p.chunk.chunkIndex) {
      moves.push({ id: match.id, chunk_index: p.chunk.chunkIndex })
      changed.add(match.id)
    }
    if (match.configs === null || match.configs.join() !== reading.configs.join()) {
      rereads.push({ id: match.id, ...reading })
      changed.add(match.id)
    }
  }
  const deletes = [...kept.values()].flat().map((r) => r.id)
  if (deletes.length > 0) {
    await tx.named('specs.search.delete')`delete from spec_search_chunks where org_id = ${tx.orgId} and id = any(${`{${deletes.join(',')}}`}::bigint[])`
  }
  if (moves.length > 0) {
    await tx.named('specs.search.move')`
      update spec_search_chunks c set chunk_index = m.chunk_index
      from jsonb_to_recordset((${{ v: moves }}::jsonb) -> 'v') as m(id bigint, chunk_index int)
      where c.org_id = ${tx.orgId} and c.id = m.id`
  }
  if (rereads.length > 0) {
    await tx.named('specs.search.reread')`
      update spec_search_chunks c set search_configs = r.configs,
        search_words = case when r.words is not null then spec_search_words(c.heading_path, r.words, r.configs, r.heading_runs, r.runs) end
      from (
        select x.id, array(select jsonb_array_elements_text(x.configs)) as configs, x.words, x.heading_runs, x.runs
        from jsonb_to_recordset((${{ v: rereads }}::jsonb) -> 'v') as x(id bigint, configs jsonb, words text, heading_runs text, runs text)
      ) r
      where c.org_id = ${tx.orgId} and c.id = r.id`
  }
  if (inserts.length > 0) {
    const rows = inserts.map((p) => ({
      object_type: p.objectType,
      object_id: p.objectId,
      document_id: p.documentId,
      spec_id: p.specId,
      chunk_index: p.chunk.chunkIndex,
      heading_path: p.chunk.headingPath,
      anchor: p.chunk.anchor,
      text: p.chunk.text,
      text_hash: p.chunk.textHash,
      ...p.reading,
    }))
    await tx.named('specs.search.insert')`
      insert into spec_search_chunks (org_id, project_id, object_type, object_id, document_id, spec_id, chunk_index, heading_path, anchor, text, text_hash, search_configs, search_words)
      select ${tx.orgId}, ${projectId}, r.object_type, r.object_id, r.document_id, r.spec_id, r.chunk_index, r.heading_path, r.anchor, r.text, r.text_hash, c.configs,
        case when r.words is not null then spec_search_words(r.heading_path, r.words, c.configs, r.heading_runs, r.runs) end
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v')
        as r(object_type text, object_id uuid, document_id uuid, spec_id uuid, chunk_index int, heading_path text, anchor jsonb, text text, text_hash text,
             configs jsonb, words text, heading_runs text, runs text)
      cross join lateral (select array(select jsonb_array_elements_text(r.configs)) as configs) c`
  }
  await rememberConfigs(tx, org, used)
  return { inserted: inserts.length, updated: changed.size, deleted: deletes.length }
}

async function forget(tx: OrgTx, name: string, where: 'document' | 'thread' | 'work_item' | 'test_case' | 'open_point' | 'feedback', id: string): Promise<IndexWrite> {
  const rows =
    where === 'document'
      ? await tx.named(name)`delete from spec_search_chunks where org_id = ${tx.orgId} and object_type = 'document' and object_id = ${id} returning id`
      : where === 'thread'
        ? await tx.named(name)`delete from spec_search_chunks where org_id = ${tx.orgId} and object_type = 'comment' and anchor->>'threadId' = ${id} returning id`
        : await tx.named(name)`delete from spec_search_chunks where org_id = ${tx.orgId} and object_type = ${where} and object_id = ${id} returning id`
  return { ...NO_WRITE, deleted: rows.length }
}

/**
 * What is searched of an API contract (DSI-1), read on the contracts' own threads. Null for a file that is no contract, and
 * for one whose reading was stopped or failed: it is then searched as it is written. No free thread is an error, and the
 * object is indexed later.
 */
async function passagesOf(path: string, name: string, text: string): Promise<ContractPassage[] | null> {
  try {
    return await contractWork().runner.run({ task: 'passages', path, name, text })
  } catch (error) {
    if (error instanceof ChecksStopped || (error instanceof ChecksUnavailable && error.reason === 'failed')) return null
    throw error
  }
}

/** What was read of API contracts, by their place and their text. The place alone: whatever its text is, it is searched as it is written. */
export type ContractsRead = Map<string, ContractPassage[] | null>

interface ContractToRead {
  path: string
  key: string
  read(): Promise<ContractPassage[] | null>
}

/** Ends a transaction that met API contracts nobody read yet: `indexing` lets a thread read them, and then runs the transaction again. */
class ContractsToRead extends Error {
  override readonly name = 'ContractsToRead'
  constructor(readonly contracts: readonly ContractToRead[]) {
    super('API contracts are read first. Index them through `indexing`.')
  }
}

/** Each edit makes a new text. After so many of one contract it is searched as it is written, until its next change. */
const MOST_TEXTS_READ = 5
/** Contracts whose texts wait for a thread at the same time (each at most 2 MB). */
const READ_TOGETHER = 10

/** Runs a transaction that indexes documents. No connection is held while a thread reads the API contracts of it (#1554). */
export async function indexing<T>(run: (contracts: ContractsRead) => Promise<T>): Promise<T> {
  const contracts: ContractsRead = new Map()
  const texts = new Map<string, number>()
  for (;;) {
    try {
      return await run(contracts)
    } catch (error) {
      if (!(error instanceof ContractsToRead)) throw error
      await Promise.all(error.contracts.map(async ({ path, key, read }) => {
        const count = (texts.get(path) ?? 0) + 1
        texts.set(path, count)
        if (count <= MOST_TEXTS_READ) contracts.set(key, await read())
        else contracts.set(path, null)
      }))
    }
  }
}

/** Indexes one after the other. The API contracts that have to be read first are all named together. */
export async function indexEach(ids: readonly string[], index: (id: string) => Promise<IndexWrite>): Promise<IndexWrite> {
  let write = NO_WRITE
  const toRead: ContractToRead[] = []
  for (const id of ids) {
    try {
      write = addWrites(write, await index(id))
    } catch (error) {
      if (!(error instanceof ContractsToRead)) throw error
      toRead.push(...error.contracts)
      if (toRead.length >= READ_TOGETHER) break
    }
  }
  if (toRead.length > 0) throw new ContractsToRead(toRead)
  return write
}

/** A document's chunks, from its current text (none when it or its spec is deleted; none for a knowledge note, which the knowledge search finds (KB-3)). */
export async function indexDocument(tx: OrgTx, documentId: string, contracts: ContractsRead = new Map()): Promise<IndexWrite> {
  await lockObject(tx, documentId)
  const [doc] = await tx.named('specs.search.document')<{ projectId: string; specId: string | null; specSlug: string | null; kind: SpecDocumentKind; name: string | null; markdown: string }>`
    select d.project_id as "projectId", d.spec_id as "specId", s.slug as "specSlug", d.kind, d.name, d.markdown
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null) and d.kind <> 'knowledge'`
  if (!doc) return forget(tx, 'specs.search.forget_document', 'document', documentId)
  const stored = await tx.named('specs.search.stored_document')<Stored>`
    select id::text as id, object_id as "objectId", chunk_index as "chunkIndex", text_hash as "textHash", search_configs as configs
    from spec_search_chunks where org_id = ${tx.orgId} and object_type = 'document' and object_id = ${documentId}`
  let contract: { name: string; passages: ContractPassage[] | null } | null = null
  if (doc.kind === 'contract' && doc.name !== null && doc.specSlug !== null) {
    const { name, markdown } = doc
    const path = contractPath(doc.specSlug, name)
    const key = `${path}@${shaOf(markdown)}`
    const passages = contracts.has(path) ? null : contracts.get(key)
    if (passages === undefined) throw new ContractsToRead([{ path, key, read: () => passagesOf(path, name, markdown) }])
    contract = { name, passages }
  }
  const chunks = contract ? contractChunks(contract.name, doc.markdown, contract.passages) : documentChunks(doc.markdown, doc.kind)
  const desired = chunks.map((chunk) => ({ objectType: 'document' as const, objectId: documentId, documentId, specId: doc.specId, chunk }))
  // the language of a contract is that of what people wrote in it, and not of its keys
  const prose = contract?.passages ? contract.passages.map((p) => p.text).join('\n') : doc.markdown
  return applyChunks(tx, doc.projectId, stored, desired, detectLanguage(prose))
}

/**
 * BIG-1: `indexDocument` for project documents that this transaction made: the chunks of hundreds of them in as many statements as for one.
 * Nobody else has them yet, so none is locked, and none has a chunk. No API contracts, which belong to specs.
 */
export async function indexNewDocuments(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<IndexWrite> {
  if (ids.length === 0) return NO_WRITE
  const documents = await tx.named('specs.search.new_documents')<{ id: string; kind: SpecDocumentKind; markdown: string }>`
    select id, kind, markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${`{${ids.join(',')}}`}::uuid[]) and spec_id is null and deleted_at is null and kind not in ('knowledge', 'contract')`
  const desired = documents.flatMap((d) => documentChunks(d.markdown, d.kind).map((chunk) => ({ objectType: 'document' as const, objectId: d.id, documentId: d.id, specId: null, chunk })))
  return applyChunks(tx, projectId, [], desired, new Map(documents.map((d) => [d.id, detectLanguage(d.markdown)])))
}

interface ThreadSource {
  projectId: string
  documentId: string
  specId: string | null
  status: 'open' | 'resolved'
  anchor: { type: string; quote?: { exact?: string } }
  /** The beginning of the document, for its language. */
  markdown: string
}

/** Every comment of a thread (none when the thread, its document or its spec is gone, or on a knowledge note: see `indexDocument`). */
export async function indexThread(tx: OrgTx, threadId: string): Promise<IndexWrite> {
  await lockObject(tx, threadId)
  const [thread] = await tx.named('specs.search.thread')<ThreadSource>`
    select t.project_id as "projectId", t.document_id as "documentId", d.spec_id as "specId", t.status, t.anchor,
      left(d.markdown, ${DETECT_MAX_CHARS}) as markdown
    from spec_comment_threads t
    join spec_documents d on d.org_id = t.org_id and d.id = t.document_id
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where t.org_id = ${tx.orgId} and t.id = ${threadId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null) and d.kind <> 'knowledge'`
  if (!thread) return forget(tx, 'specs.search.forget_thread', 'thread', threadId)
  const comments = await tx.named('specs.search.thread_comments')<{ id: string; body: string }>`
    select id, body from spec_comments where org_id = ${tx.orgId} and thread_id = ${threadId} and deleted_at is null order by seq`
  const quote = thread.anchor.type === 'range' && typeof thread.anchor.quote?.exact === 'string' ? thread.anchor.quote.exact : null
  const stored = await tx.named('specs.search.stored_thread')<Stored>`
    select id::text as id, object_id as "objectId", chunk_index as "chunkIndex", text_hash as "textHash", search_configs as configs
    from spec_search_chunks
    where org_id = ${tx.orgId} and document_id = ${thread.documentId} and object_type = 'comment' and anchor->>'threadId' = ${threadId}`
  const desired: Placed[] = []
  for (const c of comments) {
    const chunk = commentChunk({ body: c.body, quote, threadId, resolved: thread.status === 'resolved' })
    if (chunk) desired.push({ objectType: 'comment', objectId: c.id, documentId: thread.documentId, specId: thread.specId, chunk })
  }
  return applyChunks(tx, thread.projectId, stored, desired, detectLanguage(thread.markdown))
}

/** A work item's chunk (none when it is gone, or its spec is deleted). */
export async function indexWorkItem(tx: OrgTx, itemId: string): Promise<IndexWrite> {
  await lockObject(tx, itemId)
  const [item] = await tx.named('specs.search.work_item')<{
    projectId: string
    specId: string | null
    key: string
    title: string
    purpose: string
    acceptance: unknown
    outOfScope: string
    labels: string[]
  }>`
    select w.project_id as "projectId", w.spec_id as "specId", p.key || '-' || w.number as key, w.title, w.purpose, w.acceptance,
           w.out_of_scope as "outOfScope",
           coalesce((select array_agg(l.name order by ${nameOrder(tx, tx.fragment`l.name`)}) from work_item_label_links ll
                     join work_item_labels l on l.org_id = ll.org_id and l.id = ll.label_id
                     where ll.org_id = w.org_id and ll.item_id = w.id), '{}') as labels
    from work_items w
    join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    left join specs s on s.org_id = w.org_id and s.id = w.spec_id
    where w.org_id = ${tx.orgId} and w.id = ${itemId} and (w.spec_id is null or s.deleted_at is null)`
  if (!item) return forget(tx, 'specs.search.forget_work_item', 'work_item', itemId)
  const acceptance = Array.isArray(item.acceptance) ? item.acceptance.filter((l): l is string => typeof l === 'string') : []
  const chunk = workItemChunk({ key: item.key, title: item.title, purpose: item.purpose, acceptance, outOfScope: item.outOfScope, labels: item.labels })
  const stored = await tx.named('specs.search.stored_work_item')<Stored>`
    select id::text as id, object_id as "objectId", chunk_index as "chunkIndex", text_hash as "textHash", search_configs as configs
    from spec_search_chunks where org_id = ${tx.orgId} and object_type = 'work_item' and object_id = ${itemId}`
  return applyChunks(tx, item.projectId, stored, [{ objectType: 'work_item', objectId: itemId, documentId: null, specId: item.specId, chunk }], null)
}

/** A test case's chunk: its key and title (none when it is deleted). */
export async function indexTestCase(tx: OrgTx, caseId: string): Promise<IndexWrite> {
  await lockObject(tx, caseId)
  const [row] = await tx.named('specs.search.test_case')<{ projectId: string; number: number; title: string }>`
    select project_id as "projectId", number, title from test_cases where org_id = ${tx.orgId} and id = ${caseId} and deleted_at is null`
  if (!row) return forget(tx, 'specs.search.forget_test_case', 'test_case', caseId)
  const chunk = testCaseChunk({ key: `TC-${row.number}`, title: row.title })
  const stored = await tx.named('specs.search.stored_test_case')<Stored>`
    select id::text as id, object_id as "objectId", chunk_index as "chunkIndex", text_hash as "textHash", search_configs as configs
    from spec_search_chunks where org_id = ${tx.orgId} and object_type = 'test_case' and object_id = ${caseId}`
  return applyChunks(tx, row.projectId, stored, [{ objectType: 'test_case', objectId: caseId, documentId: null, specId: null, chunk }], null)
}

/** An open point's chunk: its key, title, note and decision (REG-1), what an assumption says (REG-4), and who relies on what looks wrong (IMP-7). */
export async function indexOpenPoint(tx: OrgTx, pointId: string): Promise<IndexWrite> {
  await lockObject(tx, pointId)
  const [row] = await tx.named('specs.search.open_point')<{ projectId: string; number: number; title: string; note: string | null; decision: string | null; reason: string | null; assumed: string | null; howToCheck: string | null; ifWrong: string | null; reliedOnBy: string | null }>`
    select project_id as "projectId", number, title, note, decision, reason, assumed, how_to_check as "howToCheck", if_wrong as "ifWrong", relied_on_by as "reliedOnBy" from open_points where org_id = ${tx.orgId} and id = ${pointId}`
  if (!row) return forget(tx, 'specs.search.forget_open_point', 'open_point', pointId)
  const chunk = openPointChunk({ ...row, key: openPointKey(row.number) })
  const stored = await tx.named('specs.search.stored_open_point')<Stored>`
    select id::text as id, object_id as "objectId", chunk_index as "chunkIndex", text_hash as "textHash", search_configs as configs
    from spec_search_chunks where org_id = ${tx.orgId} and object_type = 'open_point' and object_id = ${pointId}`
  return applyChunks(tx, row.projectId, stored, [{ objectType: 'open_point', objectId: pointId, documentId: null, specId: null, chunk }], null)
}

/** A message of Feedback (EAS-5): one chunk. Its text never changes; its title can, when an alarm says more. */
export async function indexFeedback(tx: OrgTx, itemId: string): Promise<IndexWrite> {
  await lockObject(tx, itemId)
  const [row] = await tx.named('specs.search.feedback')<{ projectId: string; number: number; title: string; body: string }>`
    select project_id as "projectId", number, title, body from feedback_items where org_id = ${tx.orgId} and id = ${itemId}`
  if (!row) return forget(tx, 'specs.search.forget_feedback', 'feedback', itemId)
  const stored = await tx.named('specs.search.stored_feedback')<Stored>`
    select id::text as id, object_id as "objectId", chunk_index as "chunkIndex", text_hash as "textHash", search_configs as configs
    from spec_search_chunks where org_id = ${tx.orgId} and object_type = 'feedback' and object_id = ${itemId}`
  return applyChunks(tx, row.projectId, stored, [{ objectType: 'feedback', objectId: itemId, documentId: null, specId: null, chunk: feedbackChunk({ ...row, key: feedbackKey(row.number) }) }], null)
}

/** Everything of a spec (its documents, their threads and its work items): after a restore. */
export async function indexSpec(tx: OrgTx, specId: string, contracts?: ContractsRead): Promise<IndexWrite> {
  const docs = await tx.named('specs.search.spec_documents')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} order by id`
  const threads = await tx.named('specs.search.spec_threads')<{ id: string }>`
    select t.id from spec_comment_threads t join spec_documents d on d.org_id = t.org_id and d.id = t.document_id
    where t.org_id = ${tx.orgId} and d.spec_id = ${specId} order by t.id`
  const items = await tx.named('specs.search.spec_items')<{ id: string }>`select id from work_items where org_id = ${tx.orgId} and spec_id = ${specId} order by id`
  let out = await indexEach(docs.map((d) => d.id), (id) => indexDocument(tx, id, contracts))
  for (const t of threads) out = addWrites(out, await indexThread(tx, t.id))
  for (const i of items) out = addWrites(out, await indexWorkItem(tx, i.id))
  return out
}

/** A document that was brought back, with the discussions in it: the trigger `spec_search_forget` took them out of the index when it was deleted. */
export async function indexRestoredDocument(tx: OrgTx, documentId: string, contracts?: ContractsRead): Promise<IndexWrite> {
  const threads = await tx.named('specs.search.document_threads')<{ id: string }>`select id from spec_comment_threads where org_id = ${tx.orgId} and document_id = ${documentId} order by id`
  let out = await indexDocument(tx, documentId, contracts)
  for (const t of threads) out = addWrites(out, await indexThread(tx, t.id))
  return out
}
