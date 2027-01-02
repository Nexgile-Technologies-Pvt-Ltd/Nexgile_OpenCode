/**
 * KNW-3: publishing what a person kept for themselves, keeping a new file private, and private copies (docs/specs/private-area.md).
 *
 * - A file keeps its id, so whatever names it finds it again. Its older versions go with their bytes: what others get is the file as
 *   it is now, added now.
 * - A page gets a new document and a new version 1, stored with the text it has at that moment. So nothing that was written and taken
 *   out again, no comment and no conversation of its person comes along. The old document stays in the area as a deleted one (30 days).
 * - Each is one transaction: when anything of it fails, the file is still private, all of it.
 * - What a page says is read before its bytes are stored and again under the lock. When somebody wrote in between it starts anew.
 */
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import { FEATURE_TREE_MAX_DEPTH, type KnowledgeFile, type PrivatePublishBody, type PrivatePublished, type SpecsAction } from '@nexgile/platform-client'
import { isKnowledgeRecordingType } from '@nexgile/platform-client/schemas/knowledge-recordings'
import { KNOWLEDGE_DOCUMENT_MAX_BYTES } from '@nexgile/spec-editor'
import { replaceRuleIds, ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { withMissingSections } from '@nexgile/spec-model/feature-template'
import { MAX_PROJECT_DOC_BYTES } from '@nexgile/spec-model/project-docs'
import { nextFreeSpecName, slugifySpecName } from '@nexgile/spec-model/spec-names'
import { ApiError } from '../../http/errors.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { arrangeFeatures, liveFeatures, placeNew } from '../../specs/feature-tree.ts'
import { syncFeatureRules } from '../../specs/feature-rules.ts'
import { holdReading } from '../../specs/meetings/store.ts'
import { ensurePrivateArea, projectOfArea } from '../../specs/private-areas/store.ts'
import { createProjectDoc, lockProject } from '../../specs/project-docs.ts'
import { withRestricted } from '../../specs/restricted/carry.ts'
import { copyMarks, restrictedUnder } from '../../specs/restricted/marks.ts'
import { claimOrRenumber } from '../../specs/rule-ids.ts'
import type { SpecsContext } from '../../specs/store.ts'
import { featureTemplateOf } from '../../specs/templates.ts'
import { compareAgain, forgetCopies } from '../copies/compare-job.ts'
import { createNoteDocument } from '../documents.ts'
import { checkLimits, createNote, deleteFile, fileJson, insertVersion, liveByName, lockKnowledge, lockKnowledgeOf, nameNotFree, nextVersion, recordAdded, recordKept, requireFile, requirePlaceFolder, storeNoteVersion, usageOf, versionObject, type FileRow, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { ownerRefOf } from '../object-ref.ts'
import { forgetOwnWords } from '../own-words.ts'
import { parseDecision, parseFindings } from '../personal-data/policy.ts'
import type { StoredState } from '../personal-data/store.ts'
import { checkText, type CheckedText } from '../personal-data/texts.ts'
import { enqueueIngest } from '../queue.ts'
import { releaseRecordings } from '../recordings/store.ts'
import { freeName } from '../sources.ts'
import { limitedAmong, pagesAbove } from '../tree/limited.ts'
import { leaveFolder } from '../tree/page-folder.ts'
import { placeTree } from '../tree/store.ts'
import { forgetActions, forgetDecided, forgetTexts, sourcesDue } from '../version-texts.ts'
import { asRequirement, titleOfPage } from './requirement-text.ts'
import { liveText, openSuggestions } from './text.ts'

type Objects = Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload' | 'delete' | 'read'>

export interface PrivateEnv {
  db: Pick<Db, 'withOrg'>
  objects: Objects
  knowledge: KnowledgeContext
  specs: SpecsContext
  now(): Date
  /** KB-3: whether a new note is a document (`specs.knowledge_documents`). */
  documents: boolean
  /** DPH-2: whether a page that becomes a feature gets the sections of the project's template that it does not have (`specs.full_depth`). */
  fullDepth: boolean
  /** Throws 403 or 404 unless the person may add to the project's knowledge now. */
  mayManage(tx: OrgTx, projectId: string): Promise<void>
  /** The same for what the person needs in the project's Specs. */
  checkSpecs(tx: OrgTx, action: SpecsAction, projectId: string): Promise<void>
}

const refuse = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const notPrivate = () => refuse('not_private', 'This is no longer private: everybody in the project can read it.')
const notReady = () => refuse('not_ready', 'This cannot go yet: it is still being read, could not be read, or waits for a decision about personal data.')
const changed = () => refuse('changed', 'This changed in the last moment. Look at it once more, then try again.')

/** The page was written to between the two looks at it. */
class Changed extends Error {}

const TRIES = 3

/** The file under its lock, in the caller's own private area, and the project that belongs to. */
async function privateFile(tx: OrgTx, fileId: string, lock: boolean): Promise<{ file: FileRow; projectId: string }> {
  const file = await requireFile(tx, fileId, { lock })
  const projectId = file.projectId === null ? null : await projectOfArea(tx, file.projectId)
  if (projectId === null) throw notPrivate()
  if (file.attachedTo) throw refuse('attached', 'This was attached to another file. Publish that one, and it goes with it.')
  return { file, projectId }
}

/** The text of a page, when it can leave now: nobody has to decide about a suggestion first. */
async function pageText(tx: OrgTx, documentId: string, lock: boolean): Promise<string> {
  const text = await liveText(tx, documentId, lock)
  if (text === null) throw new ApiError('not_found')
  const open = await openSuggestions(tx, documentId)
  if (open > 0) throw refuse('open_suggestions', 'Accept or reject the open suggestions first.', { open })
  if (Buffer.byteLength(text, 'utf8') > KNOWLEDGE_DOCUMENT_MAX_BYTES) throw refuse('too_large', 'This page is larger than a page may be.')
  return text
}

/** The name `wanted` is free in the place, or 409. */
async function requireFreeName(tx: OrgTx, projectId: string, wanted: string, fileId: string): Promise<void> {
  const other = await liveByName(tx, projectId, wanted)
  if (other && other.id !== fileId) throw other.hidden ? nameNotFree() : new ApiError('name_taken', 'Another file there has this name.')
}

/** Removes what is kept of the versions of a file but `keep` (null: of all of them), with their bytes. The caller locked the file. */
async function forgetVersions(tx: OrgTx, objects: Objects, fileId: string, keep: number | null): Promise<void> {
  const rows = await tx.named('knowledge.private.versions')<{ version: number; objectId: string | null }>`
    select version, object_id as "objectId" from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId} and version is distinct from ${keep}::int`
  for (const r of rows) {
    await releaseRecordings(tx, objects, fileId, r.version)
    await tx.named('knowledge.private.version_texts')`delete from knowledge_version_texts where file_id = ${fileId} and org_id = ${tx.orgId} and version = ${r.version}`
    await tx.named('knowledge.private.version')`delete from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId} and version = ${r.version}`
    if (r.objectId) await objects.delete(tx, tx.orgId, r.objectId)
  }
}

/** The file's row in its new place, as something that was added now. What was like it or counted instead of it was so in the other place. */
async function place(tx: OrgTx, fileId: string, to: { projectId: string; folderId: string | null; name: string }, now: Date): Promise<void> {
  await tx.named('knowledge.private.place')`
    update knowledge_files set project_id = ${to.projectId}, folder_id = ${to.folderId}::uuid, position = null, name = ${to.name}, only_opened_by = null,
      superseded_by = null, superseded_at = null, superseded_before = null, created_at = ${now}, updated_at = ${now}
    where id = ${fileId} and org_id = ${tx.orgId}`
  // KNW-2: it goes alone: what is below it stays, in its folder
  await leaveFolder(tx, fileId)
  await tx.named('knowledge.private.counts_again')`
    update knowledge_files set superseded_by = case when superseded_by = ${fileId} then null else superseded_by end, superseded_at = case when superseded_by = ${fileId} then null else superseded_at end,
      superseded_before = null
    where org_id = ${tx.orgId} and (superseded_by = ${fileId} or superseded_before = ${fileId})`
  await forgetCopies(tx, fileId)
}

/** The files that were attached to an email or a PDF here, and to one among those. */
async function attachedTo(tx: OrgTx, fileId: string): Promise<string[]> {
  const rows = await tx.named('knowledge.private.attached')<{ id: string }>`
    with recursive along as (
      select id, 1 as depth from knowledge_files where org_id = ${tx.orgId} and attached_to = ${fileId} and status <> 'deleted'
      union all
      select f.id, a.depth + 1 from along a join knowledge_files f on f.attached_to = a.id and f.org_id = ${tx.orgId} and f.status <> 'deleted' where a.depth < 20
    )
    select id from along order by depth, id`
  return rows.map((r) => r.id)
}

/** A file that is no page goes with its current version and everything read from it. */
async function moveFile(tx: OrgTx, env: PrivateEnv, actor: KnowledgeActor, file: FileRow, to: { projectId: string; folderId: string | null; name: string; published: boolean }, now: Date): Promise<void> {
  const along: FileRow[] = []
  for (const id of await attachedTo(tx, file.id)) {
    if (!to.published) await holdReading(tx, file.projectId!, id)
    along.push(await requireFile(tx, id, { lock: true }))
  }
  checkLimits(env.knowledge, await usageOf(tx, to.projectId), { newFiles: 1 + along.length, addBytes: 0 })
  for (const f of along) {
    if (to.published ? !isReady(f) : f.onlyOpenedBy !== actor.userId || (await isInUse(tx, f))) throw to.published ? notReady() : refuse('opened', 'Others could read what was attached to this already, so it cannot become private.')
  }
  for (const f of [file, ...along]) {
    if (to.published) await forgetVersions(tx, env.objects, f.id, f.currentVersion)
    // those are rows of the project
    else {
      await forgetDecided(tx, f.id)
      await forgetActions(tx, f.id)
    }
    // a name that is taken there is no reason to leave an attachment behind
    const name = f.id === file.id ? to.name : await freeName(tx, to.projectId, f.name, null)
    await place(tx, f.id, { projectId: to.projectId, folderId: to.folderId, name }, now)
    await tx.named('knowledge.private.added')`update knowledge_versions set uploaded_at = ${now} where file_id = ${f.id} and org_id = ${tx.orgId} and version = ${f.currentVersion}`
    await tx.named('knowledge.private.chunks')`update knowledge_chunks set project_id = ${to.projectId} where file_id = ${f.id} and org_id = ${tx.orgId}`
    await compareAgain(tx, f.id)
    await sourcesDue(tx, [f.id])
    if (to.published) {
      await recordAdded(tx, env.knowledge, actor, { fileId: f.id, projectId: to.projectId, version: f.currentVersion, kind: f.kind, sizeBytes: Number(f.sizeBytes), contentType: f.contentType, ...(f.attachedTo ? { attachedTo: f.attachedTo } : {}) })
    }
  }
}

/** A page goes with its text alone: version 1 of it, in a new document. The caller has its new bytes in `objectId`, and removes or hides the old document. */
async function movePage(tx: OrgTx, env: PrivateEnv, actor: KnowledgeActor, file: FileRow, to: { projectId: string; folderId: string | null; name: string }, page: { markdown: string; objectId: string; sizeBytes: number; sha256: string; checked: Omit<CheckedText, 'text'> }, now: Date): Promise<string> {
  checkLimits(env.knowledge, await usageOf(tx, to.projectId), { newFiles: 1, addBytes: Math.max(0, page.sizeBytes - Number(file.sizeBytes)) })
  const old = file.documentId!
  await tx.named('knowledge.private.forget_chunks')`delete from knowledge_chunks where file_id = ${file.id} and org_id = ${tx.orgId}`
  await forgetOwnWords(tx, file.id)
  await forgetTexts(tx, file.id)
  await forgetVersions(tx, env.objects, file.id, null)
  await tx.named('knowledge.private.first_version')`
    update knowledge_files set current_version = 1, status = 'processing', refused_reason = null, failed_reason = null where id = ${file.id} and org_id = ${tx.orgId}`
  await place(tx, file.id, to, now)
  await storeNoteVersion(tx, actor, { fileId: file.id, version: 1, objectId: page.objectId, sizeBytes: page.sizeBytes, sha256: page.sha256, checked: page.checked })
  const { documentId } = await createNoteDocument(tx, env.knowledge.audit, { userId: actor.userId, tokenId: null, ...actor.meta }, {
    fileId: file.id,
    projectId: to.projectId,
    name: to.name,
    markdown: page.markdown,
    createdBy: actor.userId,
    versionKind: 'auto',
    now,
  })
  // TRC-9: it rests on what the old one did
  await copyMarks(tx, new Map([[old, documentId]]), now)
  await sourcesDue(tx, [file.id])
  return documentId
}

/** DSI-6: nothing of it waits for a decision, and it was read. */
const isReady = (file: FileRow): boolean => file.status === 'ready' && file.personalData !== 'held' && file.personalData !== 'listed'

type Page = { documentId: string; name: string; text: string; checked: CheckedText }

/**
 * Stores the text of a page as an object and runs `move` with it in the object's transaction, under the organisation's knowledge
 * lock. `look` reads the page before, and `move` throws `Changed` when it says something else by then.
 */
async function withStoredPage<T>(env: PrivateEnv, orgId: string, actor: KnowledgeActor, fileId: string, look: (tx: OrgTx) => Promise<Page | null>, move: (tx: OrgTx, page: Page & { objectId: string; sizeBytes: number; sha256: string }) => Promise<T>): Promise<T | null> {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const page = await env.db.withOrg(orgId, look, { name: 'knowledge.private.look', userId: actor.userId, files: { userId: actor.userId } })
    if (!page) return null
    const bytes = new TextEncoder().encode(page.checked.text)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const ref = await env.objects.beginServerUpload({ orgId, class: 'knowledge', contentType: 'text/markdown' })
    let out: T | undefined
    try {
      await env.objects.putServerPart(ref, 1, bytes, bytes.byteLength)
      await env.objects.finishServerUpload(
        { ...ref, partCount: 1, sizeBytes: bytes.byteLength, sha256, fileName: page.name, contentType: 'text/markdown', createdBy: actor.userId, ownerRef: ownerRefOf(fileId), userId: actor.userId, files: { userId: actor.userId }, lock: lockKnowledgeOf(fileId) },
        async (tx, object) => {
          out = await move(tx, { ...page, objectId: object.id, sizeBytes: bytes.byteLength, sha256 })
        },
      )
      return out!
    } catch (err) {
      await env.objects.abortServerUpload(ref).catch(() => undefined)
      if (!(err instanceof Changed)) throw err
    }
  }
  throw changed()
}

async function auditPrivate(tx: OrgTx, env: PrivateEnv, actor: KnowledgeActor, action: 'specs.knowledge.file_published' | 'specs.knowledge.file_kept_private' | 'specs.knowledge.private_copy_made', fileId: string, details: Record<string, unknown>): Promise<void> {
  await env.knowledge.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'knowledge_file', id: fileId },
      outcome: 'success',
      details: details as never,
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

/** Makes a file or a page of the caller's private area a normal one of the project it belongs to. */
export async function publish(env: PrivateEnv, actor: KnowledgeActor, orgId: string, fileId: string, body: PrivatePublishBody): Promise<PrivatePublished> {
  const { to } = body
  const wanted = body.name?.normalize('NFC')
  if (to.kind === 'requirements') return publishAsRequirement(env, actor, orgId, fileId, { parentId: to.parentId ?? null, title: wanted ?? null, keep: body.keepPersonalData ?? null })
  const folderId = to.folderId ?? null
  const asked = { person: true, keep: body.keepPersonalData ?? null }
  const settle = async (tx: OrgTx, file: FileRow, projectId: string) => {
    await env.mayManage(tx, projectId)
    if (folderId !== null) await requirePlaceFolder(tx, projectId, folderId)
    const name = wanted ?? file.name
    await requireFreeName(tx, projectId, name, fileId)
    return { projectId, folderId, name }
  }
  const published = await withStoredPage(env, orgId, actor, fileId, async (tx) => {
    const { file, projectId } = await privateFile(tx, fileId, false)
    // said before anything is stored
    await settle(tx, file, projectId)
    if (!file.documentId) return null
    if (file.status === 'refused') throw notReady()
    const text = await pageText(tx, file.documentId, false)
    return { documentId: file.documentId, name: file.name, text, checked: await checkText(tx, text, asked) }
  }, async (tx, page) => {
    const { file, projectId } = await privateFile(tx, fileId, true)
    const there = await settle(tx, file, projectId)
    if (file.documentId !== page.documentId || (await pageText(tx, page.documentId, true)) !== page.text) throw new Changed()
    const now = env.now()
    const documentId = await movePage(tx, env, actor, file, there, { ...page, markdown: page.checked.text }, now)
    await tx.named('knowledge.private.leave_document')`update spec_documents set deleted_at = ${now} where id = ${page.documentId} and org_id = ${tx.orgId} and deleted_at is null`
    await recordKept(tx, env.knowledge, actor, fileId, 1, page.checked)
    await auditPrivate(tx, env, actor, 'specs.knowledge.file_published', fileId, { project_id: projectId, as: 'knowledge', document_id: documentId })
    await recordAdded(tx, env.knowledge, actor, { fileId, projectId, version: 1, kind: 'note', sizeBytes: page.sizeBytes, contentType: 'text/markdown' })
    return { file: fileJson(await requireFile(tx, fileId)), documentId }
  })
  if (published) return published
  return env.db.withOrg(
    orgId,
    async (tx) => {
      await lockKnowledge(tx)
      const { file, projectId } = await privateFile(tx, fileId, true)
      if (file.documentId) throw changed()
      if (!isReady(file)) throw notReady()
      const there = await settle(tx, file, projectId)
      await moveFile(tx, env, actor, file, { ...there, published: true }, env.now())
      await auditPrivate(tx, env, actor, 'specs.knowledge.file_published', fileId, { project_id: projectId, as: 'knowledge', document_id: null })
      return { file: fileJson(await requireFile(tx, fileId)), documentId: null }
    },
    { name: 'knowledge.private.publish', userId: actor.userId, files: { userId: actor.userId } },
  )
}

/** DPH-2: the text with the sections of the project's template that it does not have; as it is when the page would be too long with them. */
async function withTemplate(tx: OrgTx, projectId: string, title: string, text: string): Promise<string> {
  const template = await featureTemplateOf(tx, projectId)
  const page = withMissingSections(text, template.markdown, { title, language: template.language })
  return Buffer.byteLength(page) <= MAX_PROJECT_DOC_BYTES ? page : text
}

/** The draft becomes a feature document of its own, and leaves the private area. */
async function publishAsRequirement(env: PrivateEnv, actor: KnowledgeActor, orgId: string, fileId: string, as: { parentId: string | null; title: string | null; keep: string | null }): Promise<PrivatePublished> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      await lockKnowledge(tx)
      const { file, projectId } = await privateFile(tx, fileId, true)
      await env.checkSpecs(tx, 'spec.create', projectId)
      if (!file.documentId) throw refuse('not_a_page', 'Only a page can go among the requirements.')
      if (file.status === 'refused') throw notReady()
      await lockProject(tx, projectId)
      if (as.parentId !== null) {
        const parent = arrangeFeatures(await liveFeatures(tx, projectId)).find((f) => f.id === as.parentId!.toLowerCase())
        if (!parent) throw new ApiError('not_found', 'The requirement to put it under was not found in this project.')
        if (parent.level >= FEATURE_TREE_MAX_DEPTH) throw new ApiError('tree_invalid', `Requirements go at most ${FEATURE_TREE_MAX_DEPTH} levels deep.`, { details: { reason: 'too_deep', max: FEATURE_TREE_MAX_DEPTH } })
      }
      const checked = await checkText(tx, await pageText(tx, file.documentId, true), { person: true, keep: as.keep })
      const now = env.now()
      const title = Array.from(as.title ?? titleOfPage(file.name)).slice(0, env.specs.limits.maxTitleChars).join('')
      // a deleted one keeps its name, so that it can come back
      const names = new Set((await tx.named('knowledge.private.requirement_names')<{ name: string }>`
        select name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null`).map((d) => d.name))
      const ids = await claimOrRenumber(tx, { projectId, documentId: null, title }, ruleIdsOf(checked.text), new Set())
      const text = asRequirement(replaceRuleIds(checked.text, ids), title, file.name)
      const doc = await createProjectDoc(tx, env.specs, { userId: actor.userId, source: 'person', ...(actor.meta ? { meta: actor.meta } : {}) }, projectId, {
        kind: 'feature',
        name: nextFreeSpecName(slugifySpecName(title) || 'requirement', (name) => names.has(name)),
        title,
        markdown: env.fullDepth ? await withTemplate(tx, projectId, title, text) : text,
      })
      await syncFeatureRules(tx, doc.id, now)
      if (as.parentId !== null) await placeNew(tx, projectId, as.parentId.toLowerCase(), [doc.id])
      await copyMarks(tx, new Map([[file.documentId, doc.id]]), now)
      await recordKept(tx, env.knowledge, actor, fileId, file.currentVersion, checked)
      await deleteFile(tx, fileId)
      await auditPrivate(tx, env, actor, 'specs.knowledge.file_published', fileId, { project_id: projectId, as: 'requirement', document_id: doc.id })
      return { file: null, documentId: doc.id }
    },
    { name: 'knowledge.private.publish_requirement', userId: actor.userId, files: { userId: actor.userId } },
  )
}

/** What of the project rests on the file. Only its person could name it anywhere so far. */
async function isInUse(tx: OrgTx, file: FileRow): Promise<boolean> {
  const [row] = await tx.named('knowledge.private.in_use')<{ used: boolean }>`
    select exists (select 1 from knowledge_links x where x.org_id = ${tx.orgId} and x.file_id = ${file.id})
      or exists (select 1 from requirement_sources x where x.org_id = ${tx.orgId} and x.file_id = ${file.id} and x.removed_at is null)
      or exists (select 1 from design_standards x where x.org_id = ${tx.orgId} and x.file_id = ${file.id})
      or exists (select 1 from spec_past_versions x where x.org_id = ${tx.orgId} and x.proof_file_id = ${file.id})
      or exists (select 1 from demand_sections x where x.org_id = ${tx.orgId} and x.file_id = ${file.id})
      or exists (select 1 from demands x where x.org_id = ${tx.orgId} and x.file_id = ${file.id})
      or exists (select 1 from open_point_sides x where x.org_id = ${tx.orgId} and x.file_id = ${file.id})
      or exists (select 1 from spec_meeting_points x where x.org_id = ${tx.orgId} and x.file_id = ${file.id} and x.state in ('asked', 'done'))
      or exists (select 1 from spec_meeting_questions x where x.org_id = ${tx.orgId} and x.file_id = ${file.id} and x.state = 'sent')
      or exists (select 1 from vendor_upgrade_notes x where x.org_id = ${tx.orgId} and x.file_id = ${file.id})
      or exists (select 1 from vendor_upgrade_findings x where x.org_id = ${tx.orgId} and x.said_file = ${file.id})
      or exists (select 1 from recovery_promises x where x.org_id = ${tx.orgId} and x.file_id = ${file.id})
      or exists (select 1 from recovery_orders x where x.org_id = ${tx.orgId} and x.file_id = ${file.id})
      or exists (select 1 from rule_wishes x where x.org_id = ${tx.orgId} and x.file_id = ${file.id})
      or exists (select 1 from old_spec_files x where x.org_id = ${tx.orgId} and (x.file_id = ${file.id} or x.copy_of = ${file.id}))
      or exists (select 1 from knowledge_files x where x.org_id = ${tx.orgId} and x.superseded_by = ${file.id} and x.status <> 'deleted')
      or exists (select 1 from spec_comment_threads x where x.org_id = ${tx.orgId} and x.document_id = ${file.documentId}::uuid) as used`
  return row!.used
}

/** A new file or page of the project goes into the area of who added it, while nobody else has opened it. `mayHave` throws when they can have none there. */
export async function keepPrivate(env: PrivateEnv, actor: KnowledgeActor, orgId: string, fileId: string, mayHave: (tx: OrgTx, projectId: string) => Promise<void>): Promise<KnowledgeFile> {
  const ownNew = async (tx: OrgTx, lock: boolean): Promise<{ file: FileRow; projectId: string }> => {
    if (lock) {
      const { projectId } = await requireFile(tx, fileId)
      if (projectId !== null) await holdReading(tx, projectId, fileId)
    }
    const file = await requireFile(tx, fileId, { lock })
    if (file.privateIn !== null) throw refuse('already_private', 'Only you see this already.')
    if (file.attachedTo) throw refuse('attached', 'This was attached to another file. Keep that one private, and it goes with it.')
    if (file.projectId === null || file.onlyOpenedBy !== actor.userId) throw refuse('opened', 'Others could read this already, so it cannot become private. Make a private copy.')
    await mayHave(tx, file.projectId)
    if (await isInUse(tx, file)) throw refuse('in_use', 'Something in the project uses this already, so it cannot become private. Make a private copy.')
    return { file, projectId: file.projectId }
  }
  const areaFor = async (tx: OrgTx, projectId: string, name: string) => {
    const area = await ensurePrivateArea(tx, { projectId, userId: actor.userId, now: env.now() })
    // in the area nobody else is told of a name, so it may get a number there
    return { projectId: area.id, folderId: null, name: await freeName(tx, area.id, name, null) }
  }
  const kept = await withStoredPage(env, orgId, actor, fileId, async (tx) => {
    const { file } = await ownNew(tx, false)
    if (!file.documentId) return null
    const text = await pageText(tx, file.documentId, false)
    // what was found and decided about its personal data stays as it is; the next reading looks again
    const known = file.personalData as StoredState | null
    return { documentId: file.documentId, name: file.name, text, checked: { text, state: known, found: known ? parseFindings(file.personalDataFound) : [], decision: known ? parseDecision(file.personalDataDecision) : null } }
  }, async (tx, page) => {
    const { file, projectId } = await ownNew(tx, true)
    if (file.documentId !== page.documentId || (await pageText(tx, page.documentId, true)) !== page.text) throw new Changed()
    const now = env.now()
    await movePage(tx, env, actor, file, await areaFor(tx, projectId, file.name), { ...page, markdown: page.text }, now)
    // for good: a deleted document of the project would keep its text there for 30 days
    await tx.named('knowledge.private.take_document')`delete from spec_documents where id = ${page.documentId} and org_id = ${tx.orgId}`
    await auditPrivate(tx, env, actor, 'specs.knowledge.file_kept_private', fileId, { project_id: projectId })
    return fileJson(await requireFile(tx, fileId))
  })
  if (kept) return kept
  return env.db.withOrg(
    orgId,
    async (tx) => {
      await lockKnowledge(tx)
      const { file, projectId } = await ownNew(tx, true)
      if (file.documentId) throw changed()
      await moveFile(tx, env, actor, file, { ...(await areaFor(tx, projectId, file.name)), published: false }, env.now())
      await auditPrivate(tx, env, actor, 'specs.knowledge.file_kept_private', fileId, { project_id: projectId })
      return fileJson(await requireFile(tx, fileId))
    },
    { name: 'knowledge.private.keep', userId: actor.userId, files: { userId: actor.userId } },
  )
}

/** A copy of a file that the caller reads, for them alone: its current version, without its history. */
export async function privateCopy(env: PrivateEnv, actor: KnowledgeActor, orgId: string, projectId: string, fileId: string): Promise<KnowledgeFile> {
  const asCaller = { userId: actor.userId, files: { userId: actor.userId } }
  const from = await env.db.withOrg(
    orgId,
    async (tx) => {
      const file = await requireFile(tx, fileId)
      if (file.privateIn !== null) throw refuse('already_private', 'Only you see this already.')
      // SRC-6, SRC-19: who may open it is said by its source, and a file that goes there goes here
      if (file.sourceId !== null || file.isAtSource) throw refuse('limited', 'This comes from a source that says who may open it, so it cannot be copied.')
      // a copy could be published, and everybody would read what these people alone may open
      if ((await limitedAmong(tx, [file.id, ...pagesAbove(await placeTree(tx, file.projectId, { leaves: false }), file.folderId)])).size > 0) throw refuse('limited', 'Only some people may open this, so it cannot be copied.')
      if (file.documentId) {
        if (file.status === 'refused' || file.personalData === 'listed') throw notReady()
        const text = await liveText(tx, file.documentId, false)
        if (text === null) throw new ApiError('not_found')
        return { file, page: { text, keep: parseDecision(file.personalDataDecision)?.reason ?? null, marks: await restrictedUnder(tx, [file.documentId]) }, bytes: null }
      }
      if (!isReady(file) || isKnowledgeRecordingType(file.contentType)) throw notReady()
      const [limited] = await tx.named('knowledge.private.is_limited')<{ limited: boolean }>`select access_state <> 'open' as limited from knowledge_files where id = ${fileId} and org_id = ${tx.orgId}`
      if (limited?.limited !== false) throw refuse('limited', 'Only some people may open this, so it cannot be copied.')
      const { objectId, sizeBytes, contentType } = await versionObject(tx, fileId, file.currentVersion)
      const [version] = await tx.named('knowledge.private.bytes')<{ sha256: string }>`select sha256 from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId} and version = ${file.currentVersion}`
      return { file, page: null, bytes: { objectId, sizeBytes, contentType, sha256: version!.sha256 } }
    },
    { name: 'knowledge.private.copy_from', ...asCaller },
  )
  const placeOf = async (tx: OrgTx) => {
    const area = await ensurePrivateArea(tx, { projectId, userId: actor.userId, now: env.now() })
    return { areaId: area.id, name: await freeName(tx, area.id, from.file.name, null) }
  }
  /** SRC-15: a label a person gave goes along, so that a model that must not read the file does not read the copy. */
  const finish = async (tx: OrgTx, copyId: string) => {
    await tx.named('knowledge.private.copy_label')`
      update knowledge_files c set label_id = f.label_id, label_set_by = f.label_set_by, label_set_at = f.label_set_at, inner_label_ids = f.inner_label_ids, language = f.language
      from knowledge_files f where c.id = ${copyId} and c.org_id = ${tx.orgId} and f.id = ${fileId} and f.org_id = ${tx.orgId}`
    await auditPrivate(tx, env, actor, 'specs.knowledge.private_copy_made', copyId, { project_id: projectId, from_file_id: fileId })
    return fileJson(await requireFile(tx, copyId))
  }
  if (from.page) {
    const { page } = from
    const { areaId, name } = await env.db.withOrg(orgId, async (tx) => {
      await lockKnowledge(tx)
      return placeOf(tx)
    }, { name: 'knowledge.private.copy_place', ...asCaller })
    const made = await withRestricted(page.marks, () => createNote(env.db, env.knowledge, env.objects, actor, { orgId, projectId: areaId, name, markdown: page.text, documents: env.documents, now: env.now, personalData: { person: true, keep: page.keep } }, { onlyNew: true }))
    return env.db.withOrg(orgId, (tx) => finish(tx, made.id), { name: 'knowledge.private.copied', ...asCaller })
  }
  const { bytes } = from
  const ref = await env.objects.beginServerUpload({ orgId, class: 'knowledge', contentType: bytes.contentType })
  let copy: KnowledgeFile | null = null
  try {
    await env.objects.putServerPart(ref, 1, await env.objects.read(orgId, bytes.objectId), bytes.sizeBytes)
    await env.objects.finishServerUpload(
      { ...ref, partCount: 1, sizeBytes: bytes.sizeBytes, sha256: bytes.sha256, fileName: from.file.name, contentType: bytes.contentType, createdBy: actor.userId, ownerRef: ownerRefOf(ref.objectId), userId: actor.userId, files: { userId: actor.userId }, lock: lockKnowledge },
      async (tx, object) => {
        const { areaId, name } = await placeOf(tx)
        checkLimits(env.knowledge, await usageOf(tx, areaId), { newFiles: 1, addBytes: bytes.sizeBytes })
        const next = await nextVersion(tx, actor, areaId, name, 'file', null, from.file.description)
        await tx.named('knowledge.private.copy_owner')`update objects set owner_ref = ${ownerRefOf(next.fileId)} where id = ${object.id} and org_id = ${tx.orgId}`
        await insertVersion(tx, actor, { fileId: next.fileId, version: 1, objectId: object.id, contentType: bytes.contentType, sizeBytes: bytes.sizeBytes, sha256: bytes.sha256, uploadedBy: actor.userId })
        await tx.named('knowledge.private.copy_read')`update knowledge_files set status = 'processing' where id = ${next.fileId} and org_id = ${tx.orgId}`
        await enqueueIngest(tx, { orgId, fileId: next.fileId, version: 1 })
        copy = await finish(tx, next.fileId)
      },
    )
  } catch (err) {
    await env.objects.abortServerUpload(ref).catch(() => undefined)
    throw err
  }
  return copy!
}

