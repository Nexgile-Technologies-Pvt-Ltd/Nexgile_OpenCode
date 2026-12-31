/**
 * SPJ-1: **Copy project**. A person who may create projects (organisation Owners, Admins and Editors) and can view a
 * project makes a new one from it, with a new name and key, and the parts they choose (`PROJECT_COPY_PARTS`).
 *
 * - The new project is made first, in a transaction of its own (`createProject`: its creator is its only member and
 *   owner, the organisation's templates and the built-in skills come as for any new project), with its record in
 *   `spec_project_copies`. Then each part is copied in a transaction of its own, in the order of
 *   `PROJECT_COPY_PARTS`, and the record's `done` and `counts` grow in the same transaction as the part. A part that
 *   fails stops the copy: the record is `failed` with the part and the error code, the parts before it stay. The
 *   answer is the new project and the record either way (the project exists).
 * - **The rest** (#2408, `copyTheRest`): a copy that stopped, also because its server was stopped in the middle
 *   (`project-copy-record.ts`), goes on with the parts that are not there. Each is copied whole or not at all, so nothing comes
 *   twice. One attempt at a time: a part holds the record's row while it is written, and only the attempt that the row names writes.
 *   People may have worked in the new project meanwhile: **what it has under the same name stays as it is**, and is counted as
 *   skipped (a document, a design category, a template, a label, a phase, a term, its list of statuses, a setting), a folder of that name
 *   is used, and nothing of theirs is deleted. Somebody may also keep the project as it is (`keepAsItIs`).
 * - **Documents** (product, steering, design, and DOC-1's feature documents): each live document with its title, name and text as they are now, and
 *   one version, "Copied from <KEY>" by the person (an `import` version); its history, comments, suggestions and
 *   shares stay behind. A design document keeps its scope, its category (the design part copies the categories
 *   first) and its export path when the new project allows it (else the default one: repositories are not copied).
 *   Links, mentions and design blocks are worked out again in the new project, and the documents are indexed for
 *   search. A feature comes without the specs that change it (`spec_feature_links`: specs are never copied), and with
 *   its place in the feature tree (DOC-2.1: its parent's copy and its key), and on the map where a person said it lives (DGN-4). A link with the whole address of a page that is
 *   copied too, a mention of a component among them, leads to the copy's own (`project-copy-links.ts`).
 * - **Folders** (DOC-7): the folders of the specification in their order, and in them the product, steering and design documents that were
 *   copied; the places of its specs stay behind with them.
 * - **Skills**: every live skill, with its source and versions when it is a copy of a built-in skill, so a team's
 *   edited writing rules come along; the new project is then made without its own built-in copies, and a writing
 *   rule the old project lacks is added.
 * - **Templates**: the new project's templates become the old project's, and so does its own list of cases (DPH-3).
 * - **Terms** (DSI-4): the project's own words, agreed or proposed, without the person to ask, who need not be in the copy; the organisation's count in every project anyway.
 * - **Labels** and **phases**: names and colours; phases keep their order and move their dates so the first one
 *   starts today (the gaps between them kept).
 * - **Settings**: what the project's own row says about how it works, the work item statuses, and the variants
 *   (SCP-10), which come with documents too: their marks name them. The person who answers requests of other projects (SGN-5) comes
 *   along only when they may do it in the copy.
 * - **Automations**: each one turned off and run as the person copying (`createAutomation`, which checks it as for a
 *   new one, behind a savepoint of its own), still the entry's when it was added from the Recommended catalogue
 *   (AUTO-2.1): one whose trigger or action names something of the old project, or that the person may not set, is
 *   left out and counted as skipped.
 * - The **files** that a copied document shows (#1287): stored once more for the copy (project-copy-files.ts). A copy that has no
 *   room for them in the organisation's storage is refused before anything is made (402 `quota_exceeded`).
 * - **Some of the features** (BIG-1, `features`): only these, each with everything below it, and of the designs of features only
 *   theirs, so that a project that is full is divided. The old project keeps its own until somebody deletes them
 *   (`specs.room.deleteFeatures`).
 * - Never copied: specs (with their documents and the features they name), work items, feedback, members, repository
 *   connections, comments and versions, knowledge files.
 *
 * Events: the new project's `specs.project.created`, then one `specs.project.copied` (the source's id, the parts done
 * and whether it finished) in the new project; no event for each document. Ids, part names and counts only.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { CreateAutomationBody, PROJECT_COPY_PARTS, type ProjectCopyPart } from '@nexgile/platform-client'
import { SPECS_MAX_DOCUMENT_BYTES } from '@nexgile/spec-editor'
import { createAutomation, listProjectAutomations, type AutomationsEnv } from '../automations/service.ts'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { copySaid } from './design-map/feature-facts.ts'
import { arrangeFeatures, liveFeatures } from './feature-tree.ts'
import { refuseReadOnly } from './authz.ts'
import { followGoalsInTx } from './goals/follow.ts'
import { addBuiltinSkills, missingBuiltinSkills } from './builtin-skills.ts'
import { assertDesignExportPath, designRoots, exportPathOf, exportPathsTaken, exportPathTakenError } from './design-docs/export-path.ts'
import { documentsAtTheirPaths, storeLinksOfNew } from './design-docs/store.ts'
import { asItStands, COPY_COLUMNS, copyOfProject, openSource, partsLeft, type CopyCount, type ProjectCopyRow } from './project-copy-record.ts'
import { addCopiedFiles, dropFiles, filesInCopy, roomForFiles, storeFilesAgain, type CopiedFiles, type CopyFilesEnv } from './project-copy-files.ts'
import { linksInCopy, pagesInCopy, type PagesInCopy } from './project-copy-links.ts'
import { projectActionsOf, readRequestSettings } from './project-requests/store.ts'
import { checkRoom, documentCounts, lockProject } from './project-docs.ts'
import { copyContents } from './folders/service.ts'
import { copyMarks } from './restricted/marks.ts'
import { copyProjectCases } from './requirement-cases/list.ts'
import { indexNewDocuments } from './search/indexer.ts'
import { createProject, getProject, touchProject, type SpecsChangeActor, type SpecsContext } from './store.ts'

export interface CopyEnv extends CopyFilesEnv {
  specs: SpecsContext
  automations: AutomationsEnv
  log: Logger
}

export interface CopyInput {
  name: string
  key: string
  description?: string | null | undefined
  visibility: 'private' | 'organisation'
  parts: readonly ProjectCopyPart[]
  features?: readonly string[] | undefined
}

interface Copying {
  env: CopyEnv
  actor: SpecsChangeActor
  orgId: string
  sourceId: string
  sourceKey: string
  projectId: string
  copyId: string
  /** Which pages of the old project the copy has too: the links of the texts lead to those. */
  pages: PagesInCopy
  /** BIG-1: the features that are copied; null: all of them. */
  features: ReadonlySet<string> | null
  /** #2408: only the attempt that the record names writes. */
  attempt: number
  /** When the record last said that the copy goes on. */
  saidAt: number
}

/** The record names another attempt, or the copy was ended: somebody else has it, and this one stops without a word. */
class TakenOver extends Error {
  override name = 'TakenOver'
}

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const utf8 = new TextEncoder()
const textArray = (items: readonly string[]) => `{${items.join(',')}}`

async function readCopy(tx: OrgTx, copyId: string): Promise<ProjectCopyRow> {
  const [row] = await tx.named('specs.project_copy.read')<ProjectCopyRow>`select ${COPY_COLUMNS(tx)} from spec_project_copies where org_id = ${tx.orgId} and id = ${copyId}`
  if (!row) throw new ApiError('not_found')
  return row
}

/** The texts of the documents that the parts copy. */
async function textsOf(tx: OrgTx, sourceId: string, parts: readonly ProjectCopyPart[], features: ReadonlySet<string> | null): Promise<SourceDoc[]> {
  const texts: SourceDoc[] = []
  for (const kind of parts.flatMap((part) => KIND_OF_PART[part] ?? [])) texts.push(...(await sourceDocs(tx, sourceId, kind, features)))
  return texts
}

/**
 * Copy `sourceId` into a new project (see the file comment). 404 for a source that is gone, as `createProject` for
 * the name, key and limit. Answers the new project's id and the record's.
 */
export async function copyProject(env: CopyEnv, actor: SpecsChangeActor, orgId: string, sourceId: string, input: CopyInput): Promise<{ projectId: string; copyId: string }> {
  const parts = PROJECT_COPY_PARTS.filter((part) => input.parts.includes(part))
  const c = await env.db.withOrg(
    orgId,
    async (tx): Promise<Copying> => {
      const source = await getProject(tx, sourceId)
      if (!source) throw new ApiError('not_found')
      const chosen = input.features?.map((id) => id.toLowerCase()) ?? null
      const features = chosen && (await withBelow(tx, sourceId, chosen))
      const texts = await textsOf(tx, sourceId, parts, features)
      await roomForFiles(tx, env.objects, sourceId, texts)
      const project = await createProject(tx, env.specs, actor, { kind: source.kind === 'programme' ? 'programme' : 'project', name: input.name, key: input.key, description: input.description ?? null, visibility: input.visibility }, { builtinSkills: !parts.includes('skills') })
      const copyId = Bun.randomUUIDv7()
      const now = env.specs.now()
      await tx.named('specs.project_copy.insert')`
        insert into spec_project_copies (id, org_id, source_project_id, project_id, parts, features, created_by, created_at, updated_at)
        values (${copyId}, ${tx.orgId}, ${sourceId}, ${project.id}, ${textArray(parts)}::text[], ${chosen && textArray(chosen)}::uuid[], ${actor.userId}, ${new Date(now)}, ${new Date(now)})`
      return { env, actor, orgId, sourceId, sourceKey: source.key, projectId: project.id, copyId, pages: await pagesInCopy(tx, source, project.key, parts, texts), features, attempt: 1, saidAt: now }
    },
    { userId: actor.userId, name: 'specs.project_copy.create' },
  )
  await copyParts(c, parts)
  return { projectId: c.projectId, copyId: c.copyId }
}

const stillRunning = () => new ApiError('conflict', 'This project is still being copied.', { details: { reason: 'copy_running' } })

/** The record of the project's copy, held for this transaction, as it stands. 404 for a project that is no copy, 409 `copy_running` while somebody copies: whoever writes a part holds the row, also when it takes long. */
async function takeCopy(tx: OrgTx, env: Pick<CopyEnv, 'specs'>, projectId: string): Promise<ProjectCopyRow> {
  if (!(await copyOfProject(tx, projectId))) throw new ApiError('not_found', 'This project was not made as a copy of another one.')
  const [row] = await tx.named('specs.project_copy.take')<ProjectCopyRow>`
    select ${COPY_COLUMNS(tx)} from spec_project_copies where org_id = ${tx.orgId} and project_id = ${projectId} for update skip locked`
  const copy = row && asItStands(row, env.specs.now())
  if (!copy || copy.status === 'running') throw stillRunning()
  return copy
}

/**
 * #2408: the parts that are not there yet, from the old project as it is now. The caller has asked whether the person may change the new
 * project; that they may open the old one is asked here (404 when it is deleted, or they may not). 409 `copy_running` for the second of
 * two who press at the same moment. With nothing left it answers as it is.
 */
export async function copyTheRest(env: CopyEnv, actor: SpecsChangeActor, orgId: string, projectId: string): Promise<string> {
  const taken = await env.db.withOrg(
    orgId,
    async (tx) => {
      await refuseReadOnly(tx, projectId)
      const copy = await takeCopy(tx, env, projectId)
      const left = partsLeft(copy)
      const now = env.specs.now()
      if (left.length === 0) {
        await tx.named('specs.project_copy.whole')`
          update spec_project_copies set status = 'done', failed_part = null, error = null where org_id = ${tx.orgId} and id = ${copy.id} and status <> 'done'`
        return { copyId: copy.id }
      }
      const source = actor.userId === null ? null : await openSource(tx, actor.userId, copy.sourceProjectId)
      if (!source) throw new ApiError('not_found', 'The project that it was copied from is deleted, or you cannot open it.')
      const project = await getProject(tx, projectId)
      if (!project) throw new ApiError('not_found')
      const parts = PROJECT_COPY_PARTS.filter((part) => copy.parts.includes(part))
      // a feature that was deleted meanwhile is not copied
      const features = copy.features && (await withBelow(tx, source.id, copy.features, { orGone: true }))
      const texts = await textsOf(tx, source.id, parts, features)
      const waiting = new Set(left.flatMap((part) => KIND_OF_PART[part] ?? []))
      await roomForFiles(tx, env.objects, source.id, texts.filter((doc) => waiting.has(doc.kind)))
      const [row] = await tx.named('specs.project_copy.go_on')<{ attempt: number }>`
        update spec_project_copies set status = 'running', failed_part = null, error = null, attempt = attempt + 1, updated_at = ${new Date(now)}
        where org_id = ${tx.orgId} and id = ${copy.id} returning attempt`
      const c: Copying = { env, actor, orgId, sourceId: source.id, sourceKey: source.key, projectId, copyId: copy.id, pages: await pagesInCopy(tx, source, project.key, parts, texts), features, attempt: row!.attempt, saidAt: now }
      return { copyId: copy.id, c, left }
    },
    { userId: actor.userId, name: 'specs.project_copy.go_on' },
  )
  if (taken.c) await copyParts(taken.c, taken.left)
  return taken.copyId
}

/**
 * #2408: somebody keeps the project as it is: nothing more is copied, and nothing says any more that something is missing. A project whose
 * skills were not copied gets the built-in ones, as any new project has them: it was made without. 409 `copy_running` while it is copied.
 */
export async function keepAsItIs(tx: OrgTx, env: Pick<CopyEnv, 'specs'>, actor: SpecsChangeActor, projectId: string): Promise<ProjectCopyRow> {
  await refuseReadOnly(tx, projectId)
  const copy = await takeCopy(tx, env, projectId)
  if (copy.status === 'done') return copy
  if (partsLeft(copy).includes('skills')) {
    await lockProject(tx, projectId)
    await addBuiltinSkills(tx, env.specs, projectId)
  }
  const at = new Date(env.specs.now())
  await tx.named('specs.project_copy.keep')`
    update spec_project_copies set status = 'done', parts = done, failed_part = null, error = null, updated_at = ${at} where org_id = ${tx.orgId} and id = ${copy.id}`
  await sayCopied(tx, env.specs, actor, { projectId, sourceId: copy.sourceProjectId, attempt: copy.attempt }, copy.done, 'kept', at)
  return readCopy(tx, copy.id)
}

/** The parts one after the other; the one that fails is the last. Then the record says how it ended. */
async function copyParts(c: Copying, parts: readonly ProjectCopyPart[]): Promise<void> {
  const { env } = c
  let failed: { part: ProjectCopyPart; code: string } | null = null
  for (const part of parts) {
    try {
      await COPIERS[part](c)
    } catch (err) {
      if (err instanceof TakenOver) return env.log.warn('A project copy was taken over; this attempt stopped', { event: 'specs.project_copy.taken_over', project_id: c.projectId, part, attempt: c.attempt })
      failed = { part, code: err instanceof ApiError ? err.code : 'internal' }
      // ids, the part and the code only; an unexpected error's name, never its message (it may quote a text)
      env.log.warn('A part of a project copy failed; the copy stopped', {
        event: 'specs.project_copy.part_failed',
        project_id: c.projectId,
        part,
        error: failed.code,
        ...(err instanceof ApiError ? {} : { error_name: err instanceof Error ? err.name : 'unknown', sql_state: (err as { code?: unknown })?.code === undefined ? null : String((err as { code?: unknown }).code).slice(0, 40) }),
      })
      break
    }
  }
  await env.db.withOrg(
    c.orgId,
    async (tx) => {
      const at = new Date(env.specs.now())
      const [row] = await tx.named('specs.project_copy.finish')<{ done: string[] }>`
        update spec_project_copies set status = ${failed ? 'failed' : 'done'}, failed_part = ${failed?.part ?? null}, error = ${failed?.code ?? null}, updated_at = ${at}
        where org_id = ${tx.orgId} and id = ${c.copyId} and status = 'running' and attempt = ${c.attempt}
        returning done`
      if (row) await sayCopied(tx, env.specs, c.actor, c, row.done, failed ? 'failed' : 'done', at)
    },
    { userId: c.actor.userId, name: 'specs.project_copy.finish' },
  )
}

/** The new project's event: which parts are there now, and whether that is all (`kept`: somebody wanted no more). */
async function sayCopied(tx: OrgTx, specs: SpecsContext, actor: SpecsChangeActor, of: { projectId: string; sourceId: string; attempt: number }, done: readonly string[], status: 'done' | 'failed' | 'kept', at: Date): Promise<void> {
  await recordSpecsEvent(tx, specs, {
    projectId: of.projectId,
    verb: 'specs.project.copied',
    objectType: 'spec_project',
    objectId: of.projectId,
    ...eventActor(actor),
    data: { project_id: of.projectId, source_project_id: of.sourceId, parts: done.filter((p): p is ProjectCopyPart => (PROJECT_COPY_PARTS as readonly string[]).includes(p)), status, ...(of.attempt > 1 && status !== 'kept' ? { rest: true } : {}) },
    meta: actor.meta,
  })
  await touchProject(tx, of.projectId, at)
}

/** The record after the copy, for the answer. */
export async function copyRecord(db: Db, orgId: string, userId: string, copyId: string): Promise<ProjectCopyRow> {
  return db.withOrg(orgId, (tx) => readCopy(tx, copyId), { userId, name: 'specs.project_copy.read' })
}

/** One part in one transaction, its count written to the record in the same one. Nobody else takes the copy meanwhile: its row is held from the start. */
async function inPart(c: Copying, part: ProjectCopyPart, copy: (tx: OrgTx) => Promise<CopyCount>): Promise<void> {
  await c.env.db.withOrg(
    c.orgId,
    async (tx) => {
      const held = await tx.named('specs.project_copy.hold')`
        select 1 from spec_project_copies where org_id = ${tx.orgId} and id = ${c.copyId} and status = 'running' and attempt = ${c.attempt} for update`
      if (held.length === 0) throw new TakenOver()
      await markDone(tx, c, part, await copy(tx))
    },
    { userId: c.actor.userId, name: `specs.project_copy.${part}` },
  )
  c.saidAt = c.env.specs.now()
}

/** How often a copy says that it goes on while it stores the files of a part: well within `COPY_SILENT_MS`. */
const SAYS_EACH_MS = 45_000

async function sayGoesOn(c: Copying): Promise<void> {
  const now = c.env.specs.now()
  if (now - c.saidAt < SAYS_EACH_MS) return
  c.saidAt = now
  await c.env.db.withOrg(
    c.orgId,
    (tx) => tx.named('specs.project_copy.goes_on')`
      update spec_project_copies set updated_at = ${new Date(now)} where org_id = ${tx.orgId} and id = ${c.copyId} and status = 'running' and attempt = ${c.attempt}`,
    { userId: c.actor.userId, name: 'specs.project_copy.goes_on' },
  )
}

/** A part that copies documents of `kind`: their files are stored before its transaction, and deleted again when it fails. */
async function inDocumentPart(c: Copying, part: ProjectCopyPart, kind: SourceDoc['kind'], copy: (tx: OrgTx, files: CopiedFiles) => Promise<CopyCount>): Promise<void> {
  const by = { orgId: c.orgId, userId: c.actor.userId }
  const docs = await c.env.db.withOrg(c.orgId, async (tx) => (await notThereYet(tx, c, await sourceDocs(tx, c.sourceId, kind, c.features))).fresh, { userId: c.actor.userId, name: 'specs.project_copy.texts' })
  const files = await storeFilesAgain(c.env, by, c.sourceId, docs, () => sayGoesOn(c))
  try {
    await inPart(c, part, (tx) => copy(tx, files))
  } catch (err) {
    await dropFiles(c.env, by, files)
    throw err
  }
}

async function markDone(tx: OrgTx, c: Copying, part: ProjectCopyPart, count: CopyCount): Promise<void> {
  const counts: Record<string, CopyCount> = { [part]: count }
  await tx.named('specs.project_copy.part_done')`
    update spec_project_copies set done = array_append(done, ${part}::text), counts = counts || ${counts}::jsonb, updated_at = ${new Date(c.env.specs.now())}
    where org_id = ${tx.orgId} and id = ${c.copyId}`
}

// ---- documents ----

interface SourceDoc {
  id: string
  kind: 'product' | 'steering' | 'system_design' | 'feature' | 'skill'
  name: string
  title: string
  markdown: string
  designScope: string | null
  designCategoryId: string | null
  exportPath: string | null
  skillSource: string | null
  skillSourceVersion: number | null
  skillKeptVersion: number | null
  /** DOC-2.1: a feature's place in the feature tree. */
  parentId: string | null
  position: string | null
  /** MAP-4: the feature that a design is the design of. */
  designFeatureId: string | null
  /** What it was called before: an address with that name leads to it. */
  formerNames: string[]
}

const KIND_OF_PART: Partial<Record<ProjectCopyPart, SourceDoc['kind']>> = { product: 'product', steering: 'steering', design: 'system_design', features: 'feature', skills: 'skill' }

/** BIG-1: these features of the project with everything below them. 422 for one that is not there, unless it may be gone (`orGone`). */
async function withBelow(tx: OrgTx, projectId: string, ids: readonly string[], { orGone = false } = {}): Promise<ReadonlySet<string>> {
  const all = arrangeFeatures(await liveFeatures(tx, projectId))
  const chosen = new Set(ids)
  if (!orGone && [...chosen].some((id) => !all.some((f) => f.id === id))) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.features', message: 'names a feature that the project does not have' }] })
  // each feature comes after the one it stands under
  for (const f of all) if (f.parentId !== null && chosen.has(f.parentId)) chosen.add(f.id)
  return chosen
}

/** `features`: of the features only these, and of the designs of features only theirs; null: all. */
async function sourceDocs(tx: OrgTx, projectId: string, kind: SourceDoc['kind'], features: ReadonlySet<string> | null = null): Promise<SourceDoc[]> {
  const docs = await readSourceDocs(tx, projectId, kind)
  if (features === null) return docs
  return docs.filter((d) => (d.kind === 'feature' ? features.has(d.id) : d.designFeatureId === null || features.has(d.designFeatureId)))
}

async function readSourceDocs(tx: OrgTx, projectId: string, kind: SourceDoc['kind']): Promise<SourceDoc[]> {
  return tx.named('specs.project_copy.documents')<SourceDoc>`
    select id, kind, name, title, markdown, design_scope as "designScope", design_category_id as "designCategoryId", export_path as "exportPath",
           skill_source as "skillSource", skill_source_version as "skillSourceVersion", skill_kept_version as "skillKeptVersion",
           parent_id as "parentId", position, design_feature_id as "designFeatureId", former_names as "formerNames"
    from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = ${kind} and deleted_at is null and retired_at is null
    order by created_at, id`
}

/**
 * #2408: which of these documents of the old project the new one does not have yet, and of the others the document that it has instead
 * (`there`, by the old id): one of the same name, or its copy of the same built-in skill. Only what people made there before the rest was
 * copied is in the way. A deleted document keeps its name, and stands for nothing. Product and steering documents share their names.
 */
async function notThereYet(tx: OrgTx, c: Copying, docs: readonly SourceDoc[]): Promise<{ fresh: SourceDoc[]; there: ReadonlyMap<string, string> }> {
  const there = new Map<string, string>()
  const kind = docs[0]?.kind
  if (kind === undefined) return { fresh: [], there }
  const kinds = kind === 'product' || kind === 'steering' ? ['product', 'steering'] : [kind]
  const present = await tx.named('specs.project_copy.there')<{ id: string; kind: string; name: string; source: string | null; live: boolean }>`
    select id, kind, name, skill_source as source, deleted_at is null and retired_at is null as live from spec_documents
    where org_id = ${tx.orgId} and project_id = ${c.projectId} and spec_id is null and kind = any(${textArray(kinds)}::text[])`
  const names = new Map(present.map((d) => [d.name, d]))
  const sources = new Map(present.flatMap((d) => (d.source !== null && d.live ? [[d.source, d]] : [])))
  const fresh = docs.filter((doc) => {
    const inTheWay = names.get(doc.name) ?? (doc.skillSource === null ? undefined : sources.get(doc.skillSource))
    if (inTheWay?.live) there.set(doc.id, inTheWay.id)
    return inTheWay === undefined
  })
  return { fresh, there }
}

interface Place {
  categoryId: string | null
  exportPath: string | null
  repositoryId: string | null
}
const NO_PLACE: Place = { categoryId: null, exportPath: null, repositoryId: null }

/** So many documents, or so many characters of text, go to the database together: a project of 1,000 features is copied in seconds (BIG-1). */
const TOGETHER = { documents: 100, chars: 4_000_000 }

/** `items` in their order, in portions that go to the database together. */
export function portions<T>(items: readonly T[], charsOf: (item: T) => number, most: { documents: number; chars: number } = TOGETHER): T[][] {
  const out: T[][] = []
  let chars = 0
  for (const item of items) {
    const own = charsOf(item)
    if (out.length === 0 || out.at(-1)!.length >= most.documents || chars + own > most.chars) {
      out.push([])
      chars = 0
    }
    out.at(-1)!.push(item)
    chars += own
  }
  return out
}

/** Copies of `docs` in the new project, each with one version "Copied from <KEY>"; the new ids by the old ones. */
async function insertDocs(tx: OrgTx, c: Copying, docs: readonly SourceDoc[], files: CopiedFiles, at: Date, placeOf: (doc: SourceDoc) => Place = () => NO_PLACE): Promise<Map<string, string>> {
  const copies = new Map<string, string>()
  for (const portion of portions(docs, (doc) => doc.markdown.length)) {
    const rows = portion.map((doc) => {
      const id = Bun.randomUUIDv7()
      copies.set(doc.id, id)
      const named = filesInCopy(c.orgId, doc.markdown, files.get(doc.id))
      const linked = linksInCopy(named, doc.kind, c.pages)
      // a longer key in a hundred links: a text that is as long as one may be keeps those it has
      const markdown = utf8.encode(linked).byteLength > SPECS_MAX_DOCUMENT_BYTES ? named : linked
      const place = placeOf(doc)
      return {
        id,
        version_id: Bun.randomUUIDv7(),
        kind: doc.kind,
        name: doc.name,
        title: doc.title,
        markdown,
        sha: sha256Hex(markdown),
        size: utf8.encode(markdown).byteLength,
        design_scope: doc.designScope === 'category' && place.categoryId === null ? 'overview' : doc.designScope,
        category_id: place.categoryId,
        export_path: place.exportPath,
        repository_id: place.repositoryId,
        skill_source: doc.skillSource,
        skill_source_version: doc.skillSourceVersion,
        skill_kept_version: doc.skillKeptVersion,
        position: doc.kind === 'feature' ? doc.position : null,
      }
    })
    await tx.named('specs.project_copy.documents_insert')`
      insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, design_scope, design_category_id, export_path, repository_id,
                                  skill_source, skill_source_version, skill_kept_version, position, created_at, updated_at)
      select r.id, ${tx.orgId}, ${c.projectId}, null, r.kind, r.name, r.title, r.markdown, r.sha, r.size, r.design_scope, r.category_id, r.export_path, r.repository_id,
             r.skill_source, r.skill_source_version, r.skill_kept_version, r.position, ${at}, ${at}
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v')
        as r(id uuid, kind text, name text, title text, markdown text, sha text, size int, design_scope text, category_id uuid, export_path text, repository_id uuid,
             skill_source text, skill_source_version int, skill_kept_version int, position text)`
    await tx.named('specs.project_copy.versions_insert')`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, markdown, markdown_sha256, created_by, created_at)
      select r.version_id, d.org_id, d.id, d.project_id, 'import', ${`Copied from ${c.sourceKey}`}, d.markdown, d.markdown_sha256, ${c.actor.userId}, ${at}
      from jsonb_to_recordset((${{ v: rows.map(({ id, version_id }) => ({ id, version_id })) }}::jsonb) -> 'v') as r(id uuid, version_id uuid)
      join spec_documents d on d.org_id = ${tx.orgId} and d.id = r.id`
    for (const doc of portion) await addCopiedFiles(tx, { projectId: c.projectId, documentId: copies.get(doc.id)!, userId: c.actor.userId, at }, files.get(doc.id))
  }
  return copies
}

/** SCP-10: the variants that the marks in the documents and the settings are for; once, with the first part that needs them. */
async function copyVariants(tx: OrgTx, c: Copying, at: Date): Promise<void> {
  await tx.named('specs.project_copy.variants')`
    insert into spec_project_variants (org_id, project_id, dimensions, version, created_at, updated_at)
    select org_id, ${c.projectId}, dimensions, 1, ${at}, ${at} from spec_project_variants where org_id = ${tx.orgId} and project_id = ${c.sourceId}
    on conflict (org_id, project_id) do nothing`
}

/** After the documents of a part (`copies`: the old id, the new one): what they rest on (TRC-9), their links, mentions and design blocks in the new project, and their search chunks. */
async function settle(tx: OrgTx, c: Copying, docs: readonly SourceDoc[], copies: ReadonlyMap<string, string>, at: Date, index: boolean): Promise<void> {
  await copyMarks(tx, copies, at)
  for (const portion of portions(docs, (doc) => doc.markdown.length)) {
    const ids = portion.map((doc) => copies.get(doc.id)!)
    await storeLinksOfNew(tx, c.projectId, ids)
    if (index) await indexNewDocuments(tx, c.projectId, ids)
  }
}

function documentsCopier(part: 'product' | 'steering' | 'features') {
  const kind = part === 'features' ? 'feature' : part
  return (c: Copying) =>
    inDocumentPart(c, part, kind, async (tx, files) => {
      await lockProject(tx, c.projectId)
      const all = await sourceDocs(tx, c.sourceId, kind, c.features)
      const { fresh: docs, there } = await notThereYet(tx, c, all)
      checkRoom(c.env.specs, await documentCounts(tx, c.projectId), docs.length, kind === 'feature' ? 'feature' : 'project')
      const at = new Date(c.env.specs.now())
      if (docs.length > 0) await copyVariants(tx, c, at)
      const copies = await insertDocs(tx, c, docs, files, at)
      // DOC-2.1: the feature tree as it is, each copy under the copy of its parent (all of them are copied), or under what is there in its place
      const parents = docs.flatMap((doc) => {
        const parent = doc.parentId === null ? undefined : (copies.get(doc.parentId) ?? there.get(doc.parentId))
        return parent ? [{ id: copies.get(doc.id)!, parent }] : []
      })
      if (parents.length > 0) {
        await tx.named('specs.project_copy.feature_parents')`
          update spec_documents d set parent_id = r.parent from jsonb_to_recordset((${{ v: parents }}::jsonb) -> 'v') as r(id uuid, parent uuid) where d.org_id = ${tx.orgId} and d.id = r.id`
      }
      if (kind === 'feature') {
        await joinFeatureDesigns(tx, c)
        await copySaid(tx, c.projectId, copies, c.actor.userId, at)
      }
      await settle(tx, c, docs, copies, at, true)
      // SCP-14: the goals come with their documents; what served them stays with the specs, which are not copied
      if (copies.size > 0 && kind !== 'feature') await followGoalsInTx(tx, c.env.specs, eventActor(c.actor), c.projectId, at)
      return { copied: copies.size, skipped: all.length - docs.length }
    })
}

/** DOC-7: after the documents, which keep their names in the copy: each goes to the copy of its folder. */
async function copyFolders(c: Copying): Promise<void> {
  await inPart(c, 'folders', (tx) => copyContents(tx, c.sourceId, c.projectId, c.actor.userId, new Date(c.env.specs.now())))
}

/**
 * MAP-4: the design of a feature belongs to the copy of that feature. The two parts are copied one after the other and keep their
 * names, so each of them looks what is there of the other.
 */
async function joinFeatureDesigns(tx: OrgTx, c: Copying): Promise<void> {
  const designs = await tx.named('specs.project_copy.feature_designs')<{ name: string; feature: string }>`
    select d.name, f.name as feature from spec_documents d join spec_documents f on f.org_id = d.org_id and f.id = d.design_feature_id
    where d.org_id = ${tx.orgId} and d.project_id = ${c.sourceId} and d.kind = 'system_design' and d.design_feature_id is not null and d.deleted_at is null`
  if (designs.length === 0) return
  const copied = await tx.named('specs.project_copy.designs_and_features')<{ id: string; kind: string; name: string; isAlone: boolean; of: string | null }>`
    select id, kind, name, design_scope = 'feature' and design_feature_id is null as "isAlone", design_feature_id as "of" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${c.projectId} and kind in ('system_design', 'feature') and deleted_at is null`
  const featureOf = new Map(designs.map((d) => [d.name, d.feature]))
  const features = new Map(copied.filter((d) => d.kind === 'feature').map((d) => [d.name, d.id]))
  // a feature has one design: one that somebody gave a design of its own meanwhile keeps that
  const designed = new Set(copied.map((d) => d.of))
  const pairs = copied.flatMap((d) => {
    const feature = d.kind === 'system_design' && d.isAlone ? features.get(featureOf.get(d.name) ?? '') : undefined
    return feature && !designed.has(feature) ? [{ id: d.id, feature }] : []
  })
  if (pairs.length === 0) return
  await tx.named('specs.project_copy.feature_designs_join')`
    update spec_documents d set design_feature_id = r.feature from jsonb_to_recordset((${{ v: pairs }}::jsonb) -> 'v') as r(id uuid, feature uuid) where d.org_id = ${tx.orgId} and d.id = r.id`
}

/** The export path of each copy: the old one where the new project allows it (it has no repository) and none before it has it, else the default one. */
async function designPlaces(tx: OrgTx, projectId: string, docs: readonly SourceDoc[]): Promise<{ repositoryId: string | null; paths: ReadonlyMap<string, string> }> {
  const roots = await designRoots(tx, projectId)
  const taken = await exportPathsTaken(tx, projectId, roots)
  const isFree = (path: string) => !taken.has(path.toLowerCase())
  const mayBe = (path: string) => {
    try {
      assertDesignExportPath(path, roots)
      return true
    } catch (err) {
      if (err instanceof ApiError) return false
      throw err
    }
  }
  const paths = new Map<string, string>()
  for (const doc of docs) {
    const own = exportPathOf(roots, doc.name, undefined)
    const path = doc.exportPath !== null && mayBe(doc.exportPath) && isFree(doc.exportPath) ? doc.exportPath : own
    if (!isFree(path)) throw exportPathTakenError(path)
    paths.set(doc.id, path)
    taken.add(path.toLowerCase())
  }
  return { repositoryId: roots.repositoryId, paths }
}

async function copyDesign(c: Copying): Promise<void> {
  await inDocumentPart(c, 'design', 'system_design', async (tx, files) => {
    await lockProject(tx, c.projectId)
    const at = new Date(c.env.specs.now())
    // the categories first: the documents of a category scope name theirs
    const categories = await tx.named('specs.project_copy.categories')<{ id: string; name: string; startingText: string }>`
      select id, name, starting_text as "startingText" from spec_design_categories where org_id = ${tx.orgId} and project_id = ${c.sourceId} order by created_at, id`
    const categoryIds = new Map<string, string>()
    for (const category of categories) {
      const [row] = await tx.named('specs.project_copy.category_insert')<{ id: string }>`
        with made as (
          insert into spec_design_categories (id, org_id, project_id, name, starting_text, created_by, created_at, updated_at)
          values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.projectId}, ${category.name}, ${linksInCopy(category.startingText, 'system_design', c.pages)}, ${c.actor.userId}, ${at}, ${at})
          on conflict do nothing returning id)
        select id from made union all select id from spec_design_categories where org_id = ${tx.orgId} and project_id = ${c.projectId} and lower(name) = lower(${category.name})`
      categoryIds.set(category.id, row!.id)
    }
    const all = await sourceDocs(tx, c.sourceId, 'system_design', c.features)
    const { fresh: docs } = await notThereYet(tx, c, all)
    checkRoom(c.env.specs, await documentCounts(tx, c.projectId), docs.length, 'design')
    if (docs.length > 0) await copyVariants(tx, c, at)
    const places = await designPlaces(tx, c.projectId, docs)
    const copies = await insertDocs(tx, c, docs, files, at, (doc) => ({
      categoryId: doc.designCategoryId === null ? null : (categoryIds.get(doc.designCategoryId) ?? null),
      exportPath: places.paths.get(doc.id)!,
      repositoryId: places.repositoryId,
    }))
    await documentsAtTheirPaths(tx, c.projectId, docs.map((doc) => ({ id: copies.get(doc.id)!, path: places.paths.get(doc.id)! })))
    await joinFeatureDesigns(tx, c)
    await settle(tx, c, docs, copies, at, true)
    return { copied: copies.size, skipped: all.length - docs.length }
  })
}

async function copySkills(c: Copying): Promise<void> {
  await inDocumentPart(c, 'skills', 'skill', async (tx, files) => {
    await lockProject(tx, c.projectId)
    const all = await sourceDocs(tx, c.sourceId, 'skill')
    const { fresh: docs } = await notThereYet(tx, c, all)
    checkRoom(c.env.specs, await documentCounts(tx, c.projectId), docs.length, 'skill')
    const at = new Date(c.env.specs.now())
    const copies = await insertDocs(tx, c, docs, files, at)
    await settle(tx, c, docs, copies, at, false)
    // every project has the writing rules: one the old project lacks is added as for a new project
    const missing = (await missingBuiltinSkills(tx, c.projectId)).filter((skill) => skill.protected)
    if (missing.length > 0) await addBuiltinSkills(tx, c.env.specs, c.projectId, missing)
    return { copied: copies.size, skipped: all.length - docs.length }
  })
}

async function copyTemplates(c: Copying): Promise<void> {
  await inPart(c, 'templates', async (tx) => {
    const at = new Date(c.env.specs.now())
    // the new project's templates (the organisation's, from its creation) become the old project's; one that somebody wrote since stays
    await tx.named('specs.project_copy.templates_clear')`
      delete from spec_templates t using spec_projects p
      where t.org_id = ${tx.orgId} and t.project_id = ${c.projectId} and p.org_id = t.org_id and p.id = t.project_id and t.created_at = p.created_at and t.updated_at = p.created_at`
    const templates = await tx.named('specs.project_copy.templates')<{ type: string; markdown: string; sha: string }>`
      select template_type as "type", markdown, markdown_sha256 as sha from spec_templates where org_id = ${tx.orgId} and project_id = ${c.sourceId} order by template_type`
    const count: CopyCount = { copied: 0, skipped: 0 }
    for (const t of templates) {
      const markdown = linksInCopy(t.markdown, 'product', c.pages)
      const added = await tx.named('specs.project_copy.template_insert')`
        insert into spec_templates (id, org_id, project_id, template_type, markdown, markdown_sha256, updated_by, created_at, updated_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.projectId}, ${t.type}, ${markdown}, ${markdown === t.markdown ? t.sha : sha256Hex(markdown)}, ${c.actor.userId}, ${at}, ${at})
        on conflict do nothing returning 1`
      count[added.length > 0 ? 'copied' : 'skipped']++
    }
    // DPH-3: with them the project's own list of cases, which stands on the same page
    const cases = await copyProjectCases(tx, c.sourceId, c.projectId, c.actor.userId, at)
    return { ...count, copied: count.copied + (cases > 0 ? 1 : 0) }
  })
}

async function copyTerms(c: Copying): Promise<void> {
  await inPart(c, 'terms', async (tx) => {
    const at = new Date(c.env.specs.now())
    const [row] = await tx.named('specs.project_copy.terms')<{ n: number; all: number }>`
      with copied as (
        insert into spec_terms (id, org_id, project_id, term, term_key, language, meaning, allowed, avoid, exceptions, code_name, state, source, created_by, updated_by, created_at, updated_at)
        select gen_random_uuid(), t.org_id, ${c.projectId}, t.term, t.term_key, t.language, t.meaning, t.allowed, t.avoid, t.exceptions, t.code_name, t.state, t.source,
               ${c.actor.userId}, ${c.actor.userId}, ${at}, ${at}
        from spec_terms t where t.org_id = ${tx.orgId} and t.project_id = ${c.sourceId}
        on conflict do nothing returning 1)
      select (select count(*)::int from copied) as n, (select count(*)::int from spec_terms where org_id = ${tx.orgId} and project_id = ${c.sourceId}) as "all"`
    return { copied: row?.n ?? 0, skipped: (row?.all ?? 0) - (row?.n ?? 0) }
  })
}

async function copyLabels(c: Copying): Promise<void> {
  await inPart(c, 'labels', async (tx) => {
    const at = new Date(c.env.specs.now())
    const labels = await tx.named('specs.project_copy.labels')<{ name: string; colour: string }>`
      select name, colour from work_item_labels where org_id = ${tx.orgId} and project_id = ${c.sourceId} order by created_at, id`
    const count: CopyCount = { copied: 0, skipped: 0 }
    for (const label of labels) {
      const added = await tx.named('specs.project_copy.label_insert')`
        insert into work_item_labels (id, org_id, project_id, name, colour, created_by, created_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.projectId}, ${label.name}, ${label.colour}, ${c.actor.userId}, ${at})
        on conflict do nothing returning 1`
      count[added.length > 0 ? 'copied' : 'skipped']++
    }
    return count
  })
}

const DAY_MS = 86_400_000
const dayOf = (date: string) => Date.parse(`${date}T00:00:00.000Z`)
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/**
 * Phase dates moved so the earliest one (a start, else a target) is `today`, the gaps between them kept; a phase
 * without dates keeps none. Pure.
 */
export function shiftedPhaseDates<T extends { startDate: string | null; targetDate: string | null }>(phases: readonly T[], today: string): T[] {
  const dates = phases.flatMap((p) => [p.startDate, p.targetDate]).filter((d): d is string => d !== null)
  if (dates.length === 0) return phases.map((p) => ({ ...p }))
  const first = Math.min(...dates.map(dayOf))
  const shift = Math.round((dayOf(today) - first) / DAY_MS) * DAY_MS
  const moved = (d: string | null) => (d === null ? null : dateOf(dayOf(d) + shift))
  return phases.map((p) => ({ ...p, startDate: moved(p.startDate), targetDate: moved(p.targetDate) }))
}

async function copyPhases(c: Copying): Promise<void> {
  await inPart(c, 'phases', async (tx) => {
    const at = new Date(c.env.specs.now())
    const phases = await tx.named('specs.project_copy.phases')<{ name: string; position: number; startDate: string | null; targetDate: string | null }>`
      select name, position, start_date::text as "startDate", target_date::text as "targetDate"
      from spec_project_phases where org_id = ${tx.orgId} and project_id = ${c.sourceId} and not from_past order by position, created_at, id`
    // after those that people made there meanwhile
    const [last] = await tx.named('specs.project_copy.phases_there')<{ next: number }>`
      select coalesce(max(position) + 1, 0)::int as next from spec_project_phases where org_id = ${tx.orgId} and project_id = ${c.projectId}`
    const count: CopyCount = { copied: 0, skipped: 0 }
    for (const phase of shiftedPhaseDates(phases, dateOf(at.getTime()))) {
      const added = await tx.named('specs.project_copy.phase_insert')`
        insert into spec_project_phases (id, org_id, project_id, name, position, start_date, target_date, created_by, created_at, updated_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.projectId}, ${phase.name}, ${last!.next + phase.position}, ${phase.startDate}::date, ${phase.targetDate}::date, ${c.actor.userId}, ${at}, ${at})
        on conflict do nothing returning 1`
      count[added.length > 0 ? 'copied' : 'skipped']++
    }
    return count
  })
}

/**
 * How a new project works, for each column that the settings bring along: what stands so in the copy, nobody has chosen there, and it
 * becomes the old project's. The test "every column of a project" compares it with a project that was just made.
 */
export const NEW_PROJECT_SETTINGS = {
  settings: { prSync: { moveItems: true, doneOnMerge: true, commentOnPr: false } },
  speaker_names: true,
  time_zone: null,
  places_word: null,
  drift_checks: 'linked_prs',
  drift_conclusion_on_difference: 'neutral',
  drift_comment: false,
  drift_fork_prs: false,
  drift_second_after_days: 3,
  drift_admins_after_days: 7,
  release_policy: {},
  scope_settings: {},
  standards_kinds: [],
  figma_ready_only: false,
  new_code_weekly: true,
  new_code_alert_files: null,
  new_code_alert_days: null,
}

type ProjectSettings = Record<keyof typeof NEW_PROJECT_SETTINGS, unknown>

/** The old project's settings, but for those that somebody chose in the copy; how many these are. Each of the keys in `settings` is one of its own. Pure. */
export function settingsInCopy(source: ProjectSettings, copy: ProjectSettings): { settings: ProjectSettings; kept: number } {
  let kept = 0
  const merged = (from: Record<string, unknown>, there: Record<string, unknown>, fresh: Record<string, unknown>): Record<string, unknown> => {
    const chosen = Object.entries(there).filter(([key, value]) => !Bun.deepEquals(value, fresh[key] ?? null))
    kept += chosen.length
    return { ...from, ...Object.fromEntries(chosen) }
  }
  const { settings: fromSettings, ...from } = source
  const { settings: thereSettings, ...there } = copy
  const { settings: freshSettings, ...fresh } = NEW_PROJECT_SETTINGS
  const settings = merged(fromSettings as Record<string, unknown>, thereSettings as Record<string, unknown>, freshSettings)
  return { settings: { ...merged(from, there, fresh), settings } as ProjectSettings, kept }
}

async function copySettings(c: Copying): Promise<void> {
  await inPart(c, 'settings', async (tx) => {
    await lockProject(tx, c.projectId)
    const at = new Date(c.env.specs.now())
    await copyVariants(tx, c, at)
    // what the project's own row says about how it works; the test "every column of a project" says why the other columns stay behind
    const columns = Object.keys(NEW_PROJECT_SETTINGS)
    const [rows] = await tx.named('specs.project_copy.settings_there')<{ source: ProjectSettings; copy: ProjectSettings }>`
      select (select jsonb_object_agg(key, value) from jsonb_each(to_jsonb(s)) where key = any(${textArray(columns)}::text[])) as source,
             (select jsonb_object_agg(key, value) from jsonb_each(to_jsonb(t)) where key = any(${textArray(columns)}::text[])) as copy
      from spec_projects s join spec_projects t on t.org_id = s.org_id and t.id = ${c.projectId} where s.org_id = ${tx.orgId} and s.id = ${c.sourceId}`
    if (!rows) throw new ApiError('not_found')
    const { settings, kept } = settingsInCopy(rows.source, rows.copy)
    await tx.named('specs.project_copy.settings')`
      update spec_projects t
      set settings = n.settings, speaker_names = n.speaker_names, time_zone = n.time_zone, places_word = n.places_word,
          drift_checks = n.drift_checks, drift_conclusion_on_difference = n.drift_conclusion_on_difference, drift_comment = n.drift_comment, drift_fork_prs = n.drift_fork_prs,
          drift_second_after_days = n.drift_second_after_days, drift_admins_after_days = n.drift_admins_after_days, drift_settings_updated_by = ${c.actor.userId},
          release_policy = n.release_policy, scope_settings = n.scope_settings, standards_kinds = n.standards_kinds, figma_ready_only = n.figma_ready_only,
          new_code_weekly = n.new_code_weekly, new_code_alert_files = n.new_code_alert_files, new_code_alert_days = n.new_code_alert_days, updated_at = ${at}
      from jsonb_populate_record(null::spec_projects, ${settings}::jsonb) n
      where t.org_id = ${tx.orgId} and t.id = ${c.projectId}`
    // SGN-5: whoever answers requests has to be able to (as the setting itself asks); without them the copy's Owners and Admins do
    const person = (await readRequestSettings(tx, c.projectId))?.personId
    if (person && !(await projectActionsOf(tx, c.projectId, person)).has('workItem.write')) {
      await tx.named('specs.project_copy.requests_person')`update spec_projects set settings = settings #- '{requests,personId}' where org_id = ${tx.orgId} and id = ${c.projectId}`
    }
    // the work item statuses (WI-4): the new project has no items, so its list is simply the old one's; a list that somebody made there meanwhile stays
    const statuses = await tx.named('specs.project_copy.statuses')<{ category: string; name: string; position: number; isDefault: boolean; hasOwn: boolean }>`
      select category, name, position, is_default as "isDefault", exists (select 1 from spec_work_item_statuses o where o.org_id = ${tx.orgId} and o.project_id = ${c.projectId}) as "hasOwn"
      from spec_work_item_statuses where org_id = ${tx.orgId} and project_id = ${c.sourceId} order by position, id`
    const added = statuses.filter((st) => !st.hasOwn)
    for (const st of added) {
      await tx.named('specs.project_copy.status_insert')`
        insert into spec_work_item_statuses (id, org_id, project_id, category, name, position, is_default, created_at, updated_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.projectId}, ${st.category}, ${st.name}, ${st.position}, ${st.isDefault}, ${at}, ${at})`
    }
    return { copied: 1 + added.length, skipped: kept + statuses.length - added.length }
  })
}

/** All of them in one transaction, so that a copy that stops in the middle has none, and the rest brings none a second time. */
async function copyAutomations(c: Copying): Promise<void> {
  await inPart(c, 'automations', async (tx) => {
    const { rows } = await listProjectAutomations(tx, c.env.automations, c.sourceId)
    const count: CopyCount = { copied: 0, skipped: 0 }
    for (const row of rows) {
      const body = CreateAutomationBody.safeParse({ name: row.name, enabled: false, triggers: row.triggers, action: row.action, restrictions: row.restrictions })
      if (!body.success) {
        count.skipped++
        continue
      }
      // a savepoint each: an automation the new project refuses (it names a document, spec or repository of the
      // old one; a setting the person may not use; the limit) is left out, the others are copied
      await tx.named('specs.project_copy.automation_begin')`savepoint copied_automation`
      try {
        // one added from the Recommended catalogue stays its entry's (AUTO-2.1), so the copy is offered its updates
        const from = row.recommendedId !== null && row.recommendedVersion !== null ? { entryId: row.recommendedId, version: row.recommendedVersion } : null
        await createAutomation(tx, c.env.automations, c.actor.userId, c.projectId, body.data, from)
        count.copied++
      } catch (err) {
        if (!(err instanceof ApiError && err.status < 500)) throw err
        await tx.named('specs.project_copy.automation_undo')`rollback to savepoint copied_automation`
        count.skipped++
      }
    }
    return count
  })
}

const COPIERS: Record<ProjectCopyPart, (c: Copying) => Promise<void>> = {
  product: documentsCopier('product'),
  steering: documentsCopier('steering'),
  design: copyDesign,
  folders: copyFolders,
  features: documentsCopier('features'),
  skills: copySkills,
  templates: copyTemplates,
  terms: copyTerms,
  labels: copyLabels,
  phases: copyPhases,
  settings: copySettings,
  automations: copyAutomations,
}
