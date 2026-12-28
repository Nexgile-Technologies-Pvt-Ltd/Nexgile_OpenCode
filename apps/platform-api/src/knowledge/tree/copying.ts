/**
 * KNW-2 (#1941): a page, a folder or a file is copied with everything below it, as one.
 *
 * - The copy has the text of now and the files as they are now, in the same order, without their history, comments and links. A page gets
 *   a new document. Where a page of the copy names another one of it, it names the copy of that one.
 * - What protects something goes along: its label, that it does not count any more, until when it holds, and who looks after it. That an
 *   Admin approved it does not: they approved the other one. What was decided about personal data in a file is asked again.
 * - A copy never shows anybody what they could not open. What only some people may open, and what a source brought, stays behind and is
 *   counted (`leftOut`), with what is below such a page; so does what is still being read or waits for a decision.
 * - All of it or nothing: the bytes are stored first, and one transaction under the organisation's knowledge lock adds everything. When
 *   something in it changed meanwhile, it starts anew.
 */
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import { KNOWLEDGE_COPY_MAX_BYTES, KNOWLEDGE_COPY_MAX_ITEMS, type KnowledgeFileContentType, type KnowledgeTreeCopied, type KnowledgeTreeCopyBody, type KnowledgeTreeCounts } from '@nexgile/platform-client'
import { isKnowledgeRecordingType } from '@nexgile/platform-client/schemas/knowledge-recordings'
import { KNOWLEDGE_DOCUMENT_MAX_BYTES } from '@nexgile/spec-editor'
import { ApiError } from '../../http/errors.ts'
import type { FinishServerUploadInput, ObjectsService, ServerUploadRef } from '../../modules/storage/objects-service.ts'
import { addCopiedFiles, dropFiles, filesInCopy, roomForFiles, storeFilesAgain, type CopiedFiles } from '../../specs/project-copy-files.ts'
import { copyMarks } from '../../specs/restricted/marks.ts'
import { createNoteDocument } from '../documents.ts'
import { checkLimits, insertVersion, lockKnowledge, readsAs, recordKept, storeNoteVersion, usageOf, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { ownerRefOf } from '../object-ref.ts'
import { parseDecision } from '../personal-data/policy.ts'
import { checkText, type CheckedText } from '../personal-data/texts.ts'
import { liveText } from '../private/text.ts'
import { enqueueIngest } from '../queue.ts'
import { hiddenFolders } from '../readers/folders.ts'
import { freeName } from '../sources.ts'
import { recordTogether } from './deletions.ts'
import { inside } from './inside.ts'
import { freeFolderName, renameFolderOf } from './page-folder.ts'
import { checkFolders, isConnected, placeFor, refuse, roomFor } from './place.ts'
import { placeTree, readItem, type PlaceFolder } from './store.ts'

export interface CopyEnv {
  db: Db
  objects: Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUploads' | 'abortServerUpload' | 'read' | 'putFromServer' | 'delete' | 'assertRoom'>
  knowledge: KnowledgeContext
  /** KB-3: whether a new note is a document (`specs.knowledge_documents`). */
  documents: boolean
  now(): Date
}

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`
const encode = (text: string) => new TextEncoder().encode(text)

/** Bytes stored at the same time. */
const TOGETHER = 4
const TRIES = 3

/** Something in it was changed between the look at it and the copy. */
class Changed extends Error {}

interface Row {
  id: string
  name: string
  kind: 'file' | 'note'
  folderId: string | null
  position: string | null
  version: number
  documentId: string | null
  documentProjectId: string | null
  attachedTo: string | null
  isLimited: boolean
  isReady: boolean
  isRefused: boolean
  objectId: string | null
  contentType: KnowledgeFileContentType
  sizeBytes: number
  sha256: string
  decision: unknown
}

interface Copied extends Row {
  /** What is written in the page now, for one that is a document. */
  page: { documentId: string; projectId: string; checked: CheckedText } | null
}

interface Plan {
  /** How many levels it takes; 0 for something with nothing below. */
  height: number
  /** Its folder and those below, each before what is in it. */
  folders: PlaceFolder[]
  files: Copied[]
  counts: KnowledgeTreeCounts
  hidden: number
  leftOut: number
}

async function rowsOf(tx: OrgTx, ids: readonly string[]): Promise<Row[]> {
  return tx.named('knowledge.tree.to_copy')<Row>`
    select f.id, f.name, f.kind, f.folder_id as "folderId", f.position, f.current_version as version, d.id as "documentId", d.project_id as "documentProjectId", f.attached_to as "attachedTo",
      (f.source_id is not null or f.access_state <> 'open') as "isLimited",
      (f.status = 'ready' and coalesce(v.personal_data, '') not in ('held', 'listed')) as "isReady",
      (f.status = 'refused' or coalesce(v.personal_data, '') = 'listed') as "isRefused",
      o.id as "objectId", v.content_type as "contentType", v.size_bytes::float8 as "sizeBytes", v.sha256, v.personal_data_decision as decision
    from knowledge_files f join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
      left join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null
      left join objects o on o.org_id = v.org_id and o.id = v.object_id and o.state = 'ready'
    where f.org_id = ${tx.orgId} and f.id = any(${uuids(ids)}::uuid[]) and f.status <> 'deleted' order by f.id`
}

/** Those of the pages and files that only some people of the project may open, because they belong to a list that is limited. */
async function limitedAmong(tx: OrgTx, ids: readonly string[]): Promise<Set<string>> {
  const rows = await tx.named('knowledge.tree.limited_among')<{ id: string }>`
    select distinct x.id from demand_lists l cross join lateral unnest(l.file_ids) x (id) where l.org_id = ${tx.orgId} and l.is_limited and x.id = any(${uuids(ids)}::uuid[])`
  return new Set(rows.map((r) => r.id))
}

/** What is written in the page, or null when it cannot go yet. */
async function pageOf(tx: OrgTx, row: Row, isLocked: boolean): Promise<Copied['page']> {
  if (row.documentId === null || row.isRefused) return null
  const text = await liveText(tx, row.documentId, isLocked)
  if (text === null || Buffer.byteLength(text, 'utf8') > KNOWLEDGE_DOCUMENT_MAX_BYTES) return null
  try {
    const checked = await checkText(tx, text || '\n', { person: true, keep: parseDecision(row.decision)?.reason ?? null })
    return { documentId: row.documentId, projectId: row.documentProjectId!, checked }
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'personal_data_found' || err.code === 'personal_data_refused')) return null
    throw err
  }
}

/** What goes into the copy, as it stands in this transaction. Refuses what cannot be copied at all. */
async function plan(tx: OrgTx, ctx: KnowledgeContext, projectId: string | null, body: KnowledgeTreeCopyBody, isLocked: boolean): Promise<Plan> {
  const from = await inside(tx, projectId, body.item, { lock: isLocked })
  if (from.refused === 'connected') throw isConnected()
  const most = from.files.length + from.folders.length
  if (most > KNOWLEDGE_COPY_MAX_ITEMS) throw tooMuch('knowledge_copy_items', KNOWLEDGE_COPY_MAX_ITEMS, 'At most {max} pages, files and folders are copied together.')
  const tree = await placeTree(tx, projectId)
  const top = from.folders[0]
  const height = top ? tree.height(top.id) : 0
  const { folderId: into, page: below } = await placeFor(tx, projectId, tree, body.under, height)

  const itself = top ? top.pageId : from.files[0]!.id
  const closedFolders = await hiddenFolders(tx, projectId)
  const rows = await rowsOf(tx, from.files.map((f) => f.id))
  // a page that only some people may open keeps what is below it for them; the copy goes no further than that
  const pagesThere = [...(into === null ? [] : tree.path(into).flatMap((f) => f.pageId ?? [])), ...(below === null ? [] : [below.id])]
  const limited = await limitedAmong(tx, [...from.above, ...rows.map((r) => r.id)])
  if (from.above.some((id) => limited.has(id) && !pagesThere.includes(id))) throw refuse('limited', 'It is below a page that only some people may open, so it is copied only to a place below that page.')

  const shut = new Set(closedFolders.keys())
  for (const f of from.folders) if ((f.parentId !== null && shut.has(f.parentId)) || (f.pageId !== null && limited.has(f.pageId))) shut.add(f.id)
  const files: Copied[] = []
  let leftOut = 0
  const together = new Set(rows.map((r) => r.id))
  for (const row of rows) {
    const isBelowClosed = row.folderId !== null && shut.has(row.folderId)
    const isLimited = row.isLimited || limited.has(row.id) || isBelowClosed
    // what came with an email comes again when the copy of the email is read
    if (!isLimited && row.attachedTo !== null && together.has(row.attachedTo)) continue
    const page = isLimited ? null : await pageOf(tx, row, isLocked)
    const isStored = row.documentId === null && row.objectId !== null && row.isReady && !isKnowledgeRecordingType(row.contentType)
    if (!isLimited && (page || isStored)) {
      files.push({ ...row, page })
      continue
    }
    if (row.id === itself) {
      throw isLimited ? refuse('limited', 'Only some people may open this, or a source brought it, so it cannot be copied.') : refuse('not_ready', 'This cannot be copied yet: it is still being read, could not be read, or waits for a decision about personal data.')
    }
    leftOut += 1
  }
  const folders = from.folders.filter((f) => !shut.has(f.id))
  const bytes = files.reduce((n, f) => n + sizeOf(f), 0)
  if (bytes > KNOWLEDGE_COPY_MAX_BYTES) throw tooMuch('knowledge_copy_bytes', KNOWLEDGE_COPY_MAX_BYTES, 'At most {max} bytes are copied together.')
  if (folders.length > 0) checkFolders(ctx, tree, folders.length)
  if (files.length > 0) checkLimits(ctx, await usageOf(tx, projectId), { newFiles: files.length, addBytes: bytes })
  const pages = files.filter((f) => f.kind === 'note').length
  return { height, folders, files, hidden: from.hidden, leftOut, counts: { pages, files: files.length - pages, folders: folders.filter((f) => f.pageId === null).length } }
}

const tooMuch = (limit: string, max: number, words: string) => new ApiError('limit_reached', words.replace('{max}', String(max)), { details: { limit, max } })

const textOf = (page: NonNullable<Copied['page']>) => page.checked.text
const sizeOf = (file: Copied): number => (file.page ? Buffer.byteLength(textOf(file.page), 'utf8') : file.sizeBytes)

/** 402 before anything is stored when the organisation has no room for it. */
async function checkRoom(tx: OrgTx, env: CopyEnv, { files }: Plan): Promise<void> {
  const pages = files.flatMap((f) => (f.page ? [f.page] : []))
  if (pages[0]) await roomForFiles(tx, env.objects, pages[0].projectId, pages.map((p) => ({ id: p.documentId, markdown: textOf(p) })))
  await env.objects.assertRoom(tx, files.reduce((n, f) => n + sizeOf(f), 0))
}

/** Whether two looks saw the same. */
const printOf = ({ folders, files, hidden, leftOut }: Plan): string =>
  createHash('sha256')
    .update(JSON.stringify([folders.map((f) => [f.id, f.parentId, f.title, f.pageId, f.position]), files.map((f) => [f.id, f.name, f.folderId, f.position, f.page ? textOf(f.page) : `${f.version}/${f.sha256}`]), hidden, leftOut]))
    .digest('hex')

const ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi

/** The ids of the copy, by those of what is copied: its folders, files and documents. */
const newIds = ({ folders, files }: Plan): Map<string, string> => new Map([...folders.map((f) => f.id), ...files.flatMap((f) => (f.page ? [f.id, f.page.documentId] : [f.id]))].map((id) => [id, Bun.randomUUIDv7()]))

interface Stored {
  objects: Map<string, FinishServerUploadInput & { sha256: string }>
  attachments: CopiedFiles
}

/** Stores the bytes of the whole copy. What fails leaves nothing of it. */
async function store(env: CopyEnv, actor: KnowledgeActor, orgId: string, { files }: Plan, ids: ReadonlyMap<string, string>): Promise<Stored> {
  const by = { orgId, userId: actor.userId }
  const pages = files.flatMap((f) => (f.page ? [f.page] : []))
  // every page of a place belongs to the same project
  const attachments = pages[0] ? await storeFilesAgain(env, by, pages[0].projectId, pages.map((p) => ({ id: p.documentId, markdown: textOf(p) }))) : new Map()
  const stored: Stored = { objects: new Map(), attachments }
  const begun: ServerUploadRef[] = []
  const waiting = [...files]
  const failures: unknown[] = []
  const work = async () => {
    for (let file = waiting.shift(); file && failures.length === 0; file = waiting.shift()) {
      try {
        const contentType = file.page ? 'text/markdown' : file.contentType
        const ref = await env.objects.beginServerUpload({ orgId, class: 'knowledge', contentType })
        begun.push(ref)
        const text = file.page && encode(textInCopy(orgId, file.page, ids, attachments))
        const sizeBytes = text ? text.byteLength : file.sizeBytes
        await env.objects.putServerPart(ref, 1, text ?? (await env.objects.read(orgId, file.objectId!)), sizeBytes)
        const sha256 = text ? createHash('sha256').update(text).digest('hex') : file.sha256
        stored.objects.set(file.id, { ...ref, partCount: 1, sizeBytes, sha256, fileName: file.name, contentType, createdBy: actor.userId, ownerRef: ownerRefOf(ids.get(file.id)!) })
      } catch (error) {
        failures.push(error)
      }
    }
  }
  await Promise.all(Array.from({ length: TOGETHER }, work))
  if (failures.length === 0) return stored
  for (const ref of begun) await env.objects.abortServerUpload(ref).catch(() => undefined)
  await dropFiles(env, by, attachments)
  throw failures[0]
}

/** The text of a page's copy: what it names of the copied is named as in the copy, and its pictures are its own. */
const textInCopy = (orgId: string, page: NonNullable<Copied['page']>, ids: ReadonlyMap<string, string>, attachments: CopiedFiles): string =>
  filesInCopy(orgId, textOf(page), attachments.get(page.documentId)).replace(ID, (id) => ids.get(id.toLowerCase()) ?? id)

/** The folders of the copy, still without their pages; the first one goes below `into`. */
async function addFolders(tx: OrgTx, actor: KnowledgeActor, projectId: string | null, folders: readonly PlaceFolder[], ids: ReadonlyMap<string, string>, at: { into: string | null; position: string | null }): Promise<void> {
  const top = folders[0]
  if (!top) return
  const name = await freeFolderName(tx, projectId, at.into, top.title, null)
  const rows = folders.map((f) => ({ id: ids.get(f.id), ...(f === top ? { parentId: at.into, name, position: at.position } : { parentId: ids.get(f.parentId!), name: f.name, position: f.position }) }))
  await tx.named('knowledge.tree.copy_folders')`
    insert into knowledge_folders (id, org_id, project_id, parent_id, name, created_by, position)
    select g.id, ${tx.orgId}, ${projectId}::uuid, g."parentId", g.name, ${actor.userId}, g.position
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as g (id uuid, "parentId" uuid, name text, position text)`
}

/** The row of a copied file, with what goes along of the other one. */
async function addFile(tx: OrgTx, actor: KnowledgeActor, projectId: string | null, file: { id: string; from: string; folderId: string | null; position: string | null; name: string }, now: Date): Promise<void> {
  await tx.named('knowledge.tree.copy_file')`
    insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by, created_at, updated_at, description, folder_id, position, only_opened_by,
      language, label_id, label_set_by, label_set_at, inner_label_ids,
      document_state, state_set, state_set_version, state_set_by, state_set_at,
      source_state, withdrawn_at, withdrawn_reason, withdrawn_by, withdrawn_note, withdrawn_told_at,
      valid_from, valid_to, valid_set_at, valid_set_by, valid_found_from, valid_found_to, valid_found_words, valid_answered,
      owner_user_id, owner_label, owner_set_at, owner_set_by, trust_set, trust_set_version, trust_set_by, trust_set_at)
    select ${file.id}, f.org_id, f.project_id, ${file.name}, f.kind, 1, 'processing', ${actor.userId}, ${now}, ${now}, f.description, ${file.folderId}::uuid, ${file.position}::text, ${actor.inApp && projectId !== null ? actor.userId : null}::uuid,
      f.language, f.label_id, f.label_set_by, f.label_set_at, f.inner_label_ids,
      f.document_state, f.state_set, case when f.state_set is not null then 1 end, f.state_set_by, f.state_set_at,
      f.source_state, f.withdrawn_at, f.withdrawn_reason, f.withdrawn_by, f.withdrawn_note, case when f.withdrawn_at is not null then coalesce(f.withdrawn_told_at, ${now}) end,
      f.valid_from, f.valid_to, f.valid_set_at, f.valid_set_by, f.valid_found_from, f.valid_found_to, f.valid_found_words, f.valid_answered,
      f.owner_user_id, f.owner_label, f.owner_set_at, f.owner_set_by, g.level, case when g.level is not null then 1 end, case when g.level is not null then f.trust_set_by end, case when g.level is not null then f.trust_set_at end
    from knowledge_files f cross join lateral (select nullif(f.trust_set, 'approved') as level) g
    where f.org_id = ${tx.orgId} and f.id = ${file.from}`
}

/** Adds the copy as it was planned and stored, in the transaction that has its objects. */
async function add(tx: OrgTx, env: CopyEnv, actor: KnowledgeActor, projectId: string | null, body: KnowledgeTreeCopyBody, copy: Plan, ids: ReadonlyMap<string, string>, stored: Stored): Promise<KnowledgeTreeCopied> {
  const { folders, files } = copy
  const now = env.now()
  const at = await roomFor(tx, env.knowledge, actor, projectId, body, copy.height)
  await addFolders(tx, actor, projectId, folders, ids, { into: at.folderId, position: at.position })
  for (const file of files) {
    const id = ids.get(file.id)!
    const isTop = folders.length === 0
    const name = await freeName(tx, projectId, file.name, null)
    await addFile(tx, actor, projectId, { id, from: file.id, name, folderId: isTop ? at.folderId : ids.get(file.folderId!)!, position: isTop ? at.position : file.position }, now)
    const { objectId, sizeBytes, sha256, contentType } = stored.objects.get(file.id)!
    const version = { fileId: id, version: 1, objectId, sizeBytes, sha256 }
    if (!file.page) {
      await insertVersion(tx, actor, { ...version, contentType, uploadedBy: actor.userId })
      await enqueueIngest(tx, { orgId: tx.orgId, fileId: id, version: 1 })
      continue
    }
    const { page } = file
    await storeNoteVersion(tx, actor, { ...version, checked: page.checked })
    await recordKept(tx, env.knowledge, actor, id, 1, page.checked)
    if (!env.documents) {
      await enqueueIngest(tx, { orgId: tx.orgId, fileId: id, version: 1 })
      continue
    }
    const documentId = ids.get(page.documentId)!
    const markdown = textInCopy(tx.orgId, page, ids, stored.attachments)
    const made = await createNoteDocument(tx, env.knowledge.audit, { userId: actor.userId, tokenId: actor.tokenId ?? null, ...actor.meta }, { id: documentId, fileId: id, projectId, name, markdown, createdBy: actor.userId, versionKind: 'auto', now })
    // TRC-9: the same words rest on the same restricted files
    await copyMarks(tx, new Map([[page.documentId, documentId]]), now)
    await addCopiedFiles(tx, { projectId: made.projectId, documentId, userId: actor.userId, at: now }, stored.attachments.get(page.documentId))
  }
  await headFolders(tx, copy, ids)
  await countsAsBefore(tx, copy, ids)
  const itself = folders[0] ? { folderId: ids.get(folders[0].id)! } : { fileId: ids.get(files[0]!.id)! }
  const { counts, hidden, leftOut } = copy
  await recordTogether(tx, env.knowledge, actor, 'specs.knowledge.tree_copied', itself, projectId, { project_id: projectId, ...counts, left_out: leftOut })
  return { item: await readItem(tx, projectId, at.folderId, itself), folderId: at.folderId, counts, hidden, leftOut }
}

/** The copied pages become those of their folders, which are named after them. */
async function headFolders(tx: OrgTx, { folders, files }: Plan, ids: ReadonlyMap<string, string>): Promise<void> {
  const copied = new Set(files.map((f) => f.id))
  const rows = folders.filter((f) => f.pageId !== null && copied.has(f.pageId)).map((f) => ({ id: ids.get(f.id), pageId: ids.get(f.pageId!) }))
  await tx.named('knowledge.tree.copy_pages')`
    update knowledge_folders k set page_id = g."pageId" from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as g (id uuid, "pageId" uuid) where k.org_id = ${tx.orgId} and k.id = g.id`
  for (const { pageId } of rows) {
    const [page] = await tx.named('knowledge.tree.copy_name')<{ name: string }>`select name from knowledge_files where org_id = ${tx.orgId} and id = ${pageId!}`
    await renameFolderOf(tx, pageId!, page!.name)
  }
}

/** Another file counts instead of a copy, as instead of what it was copied from; its copy, when that is there too. */
async function countsAsBefore(tx: OrgTx, { files }: Plan, ids: ReadonlyMap<string, string>): Promise<void> {
  const rows = files.map((f) => ({ id: ids.get(f.id), from: f.id }))
  await tx.named('knowledge.tree.copy_counts')`
    with made as (select * from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as g (id uuid, "from" uuid))
    update knowledge_files c set superseded_by = coalesce((select m.id from made m where m."from" = f.superseded_by), f.superseded_by), superseded_at = f.superseded_at
    from made g join knowledge_files f on f.org_id = ${tx.orgId} and f.id = g."from" where c.org_id = ${tx.orgId} and c.id = g.id and f.superseded_by is not null`
}

/** Copies what `body.item` names with everything below it, to where `body` says. */
export async function copyTogether(env: CopyEnv, actor: KnowledgeActor, orgId: string, projectId: string | null, body: KnowledgeTreeCopyBody): Promise<KnowledgeTreeCopied> {
  const asCaller = readsAs(actor)
  for (let i = 0; i < TRIES; i++) {
    const copy = await env.db.withOrg(orgId, (tx) => plan(tx, env.knowledge, projectId, body, false), { name: 'knowledge.tree.copy_look', ...asCaller })
    // not in the look: that one can hold a page that is opened for the first time, and an upload holds the storage before it takes pages
    await env.db.withOrg(orgId, (tx) => checkRoom(tx, env, copy), { name: 'knowledge.tree.copy_room', ...asCaller })
    const ids = newIds(copy)
    const stored = await store(env, actor, orgId, copy, ids)
    try {
      return await env.objects.finishServerUploads({ orgId, lock: lockKnowledge, ...asCaller }, [...stored.objects.values()], async (tx) => {
        const now = await plan(tx, env.knowledge, projectId, body, true)
        if (printOf(now) !== printOf(copy)) throw new Changed()
        return add(tx, env, actor, projectId, body, copy, ids, stored)
      })
    } catch (err) {
      await dropFiles(env, { orgId, userId: actor.userId }, stored.attachments)
      if (!(err instanceof Changed)) throw err
    }
  }
  throw refuse('changed', 'What is in it is being changed right now. Try again in a moment.')
}
