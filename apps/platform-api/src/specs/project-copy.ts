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
 *   new one, in a transaction of its own), still the entry's when it was added from the Recommended catalogue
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
import { CreateAutomationBody, PROJECT_COPY_PARTS, type ProjectCopy, type ProjectCopyPart } from '@nexgile/platform-client'
import { SPECS_MAX_DOCUMENT_BYTES } from '@nexgile/spec-editor'
import type { z } from 'zod'
import { createAutomation, listProjectAutomations, type AutomationsEnv } from '../automations/service.ts'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { copySaid } from './design-map/feature-facts.ts'
import { arrangeFeatures, liveFeatures } from './feature-tree.ts'
import { followGoalsInTx } from './goals/follow.ts'
import { addBuiltinSkills, missingBuiltinSkills } from './builtin-skills.ts'
import { assertDesignExportPath, designRoots, exportPathOf, exportPathsTaken, exportPathTakenError } from './design-docs/export-path.ts'
import { documentsAtTheirPaths, storeLinksOfNew } from './design-docs/store.ts'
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

export interface ProjectCopyRow {
  id: string
  sourceProjectId: string
  projectId: string
  parts: string[]
  done: string[]
  status: 'running' | 'done' | 'failed'
  failedPart: string | null
  error: string | null
  counts: Record<string, { copied: number; skipped: number }>
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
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
}

interface Count {
  copied: number
  skipped: number
}

const COPY_COLUMNS = (tx: OrgTx) => tx.fragment`
  id, source_project_id as "sourceProjectId", project_id as "projectId", parts, done, status, failed_part as "failedPart",
  error, counts, created_by as "createdBy", created_at as "createdAt", updated_at as "updatedAt"`

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const utf8 = new TextEncoder()
const textArray = (items: readonly string[]) => `{${items.join(',')}}`

/** The record of the copy that made `projectId`, or null (a project made otherwise). */
export async function copyOfProject(tx: OrgTx, projectId: string): Promise<ProjectCopyRow | null> {
  const [row] = await tx.named('specs.project_copy.of_project')<ProjectCopyRow>`
    select ${COPY_COLUMNS(tx)} from spec_project_copies where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row ?? null
}

async function readCopy(tx: OrgTx, copyId: string): Promise<ProjectCopyRow> {
  const [row] = await tx.named('specs.project_copy.read')<ProjectCopyRow>`select ${COPY_COLUMNS(tx)} from spec_project_copies where org_id = ${tx.orgId} and id = ${copyId}`
  if (!row) throw new ApiError('not_found')
  return row
}

/** The record as the API answers it: the counts in the order of the parts. */
export function copyJson(row: ProjectCopyRow): z.input<typeof ProjectCopy> {
  const known = (part: string): part is ProjectCopyPart => (PROJECT_COPY_PARTS as readonly string[]).includes(part)
  return {
    id: row.id,
    sourceProjectId: row.sourceProjectId,
    projectId: row.projectId,
    parts: row.parts.filter(known),
    done: row.done.filter(known),
    status: row.status,
    failedPart: row.failedPart !== null && known(row.failedPart) ? row.failedPart : null,
    error: row.error,
    counts: row.parts.filter(known).flatMap((part) => {
      const c = row.counts[part]
      return c ? [{ part, copied: c.copied, skipped: c.skipped }] : []
    }),
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/**
 * Copy `sourceId` into a new project (see the file comment). 404 for a source that is gone, as `createProject` for
 * the name, key and limit. Answers the new project's id and the record's.
 */
export async function copyProject(env: CopyEnv, actor: SpecsChangeActor, orgId: string, sourceId: string, input: CopyInput): Promise<{ projectId: string; copyId: string }> {
  const parts = PROJECT_COPY_PARTS.filter((part) => input.parts.includes(part))
  const made = await env.db.withOrg(
    orgId,
    async (tx) => {
      const source = await getProject(tx, sourceId)
      if (!source) throw new ApiError('not_found')
      const kinds = parts.flatMap((part) => KIND_OF_PART[part] ?? [])
      const features = input.features ? await withBelow(tx, sourceId, input.features) : null
      const texts: SourceDoc[] = []
      for (const kind of kinds) texts.push(...(await sourceDocs(tx, sourceId, kind, features)))
      await roomForFiles(tx, env.objects, sourceId, texts)
      const project = await createProject(tx, env.specs, actor, { kind: source.kind === 'programme' ? 'programme' : 'project', name: input.name, key: input.key, description: input.description ?? null, visibility: input.visibility }, { builtinSkills: !parts.includes('skills') })
      const copyId = Bun.randomUUIDv7()
      const at = new Date(env.specs.now())
      await tx.named('specs.project_copy.insert')`
        insert into spec_project_copies (id, org_id, source_project_id, project_id, parts, created_by, created_at, updated_at)
        values (${copyId}, ${tx.orgId}, ${sourceId}, ${project.id}, ${textArray(parts)}::text[], ${actor.userId}, ${at}, ${at})`
      return { projectId: project.id, copyId, sourceKey: source.key, pages: await pagesInCopy(tx, source, project.key, parts, texts), features }
    },
    { userId: actor.userId, name: 'specs.project_copy.create' },
  )
  const c: Copying = { env, actor, orgId, sourceId, sourceKey: made.sourceKey, projectId: made.projectId, copyId: made.copyId, pages: made.pages, features: made.features }
  let failed: { part: ProjectCopyPart; code: string } | null = null
  for (const part of parts) {
    try {
      await COPIERS[part](c)
    } catch (err) {
      failed = { part, code: err instanceof ApiError ? err.code : 'internal' }
      // ids, the part and the code only; an unexpected error's name, never its message (it may quote a text)
      env.log.warn('A part of a project copy failed; the copy stopped', {
        event: 'specs.project_copy.part_failed',
        project_id: made.projectId,
        part,
        error: failed.code,
        ...(err instanceof ApiError ? {} : { error_name: err instanceof Error ? err.name : 'unknown', sql_state: (err as { code?: unknown })?.code === undefined ? null : String((err as { code?: unknown }).code).slice(0, 40) }),
      })
      break
    }
  }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const at = new Date(env.specs.now())
      const [row] = await tx.named('specs.project_copy.finish')<{ done: string[] }>`
        update spec_project_copies set status = ${failed ? 'failed' : 'done'}, failed_part = ${failed?.part ?? null}, error = ${failed?.code ?? null}, updated_at = ${at}
        where org_id = ${tx.orgId} and id = ${c.copyId}
        returning done`
      await recordSpecsEvent(tx, env.specs, {
        projectId: c.projectId,
        verb: 'specs.project.copied',
        objectType: 'spec_project',
        objectId: c.projectId,
        ...eventActor(actor),
        data: { project_id: c.projectId, source_project_id: sourceId, parts: (row?.done ?? []).filter((p): p is ProjectCopyPart => (PROJECT_COPY_PARTS as readonly string[]).includes(p)), status: failed ? 'failed' : 'done' },
        meta: actor.meta,
      })
      await touchProject(tx, c.projectId, at)
    },
    { userId: actor.userId, name: 'specs.project_copy.finish' },
  )
  return { projectId: made.projectId, copyId: made.copyId }
}

/** The record after the copy, for the answer. */
export async function copyRecord(db: Db, orgId: string, userId: string, copyId: string): Promise<ProjectCopyRow> {
  return db.withOrg(orgId, (tx) => readCopy(tx, copyId), { userId, name: 'specs.project_copy.read' })
}

/** One part in one transaction, its count written to the record in the same one. */
async function inPart(c: Copying, part: ProjectCopyPart, copy: (tx: OrgTx) => Promise<Count>): Promise<void> {
  await c.env.db.withOrg(c.orgId, async (tx) => markDone(tx, c, part, await copy(tx)), { userId: c.actor.userId, name: `specs.project_copy.${part}` })
}

/** A part that copies documents of `kind`: their files are stored before its transaction, and deleted again when it fails. */
async function inDocumentPart(c: Copying, part: ProjectCopyPart, kind: SourceDoc['kind'], copy: (tx: OrgTx, files: CopiedFiles) => Promise<Count>): Promise<void> {
  const by = { orgId: c.orgId, userId: c.actor.userId }
  const docs = await c.env.db.withOrg(c.orgId, (tx) => sourceDocs(tx, c.sourceId, kind, c.features), { userId: c.actor.userId, name: 'specs.project_copy.texts' })
  const files = await storeFilesAgain(c.env, by, c.sourceId, docs)
  try {
    await inPart(c, part, (tx) => copy(tx, files))
  } catch (err) {
    await dropFiles(c.env, by, files)
    throw err
  }
}

async function markDone(tx: OrgTx, c: Copying, part: ProjectCopyPart, count: Count): Promise<void> {
  const counts: Record<string, Count> = { [part]: count }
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

/** BIG-1: these features of the project with everything below them. 422 for one that is not there. */
async function withBelow(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
  const all = arrangeFeatures(await liveFeatures(tx, projectId))
  const chosen = new Set(ids.map((id) => id.toLowerCase()))
  if ([...chosen].some((id) => !all.some((f) => f.id === id))) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.features', message: 'names a feature that the project does not have' }] })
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
      const docs = await sourceDocs(tx, c.sourceId, kind, c.features)
      checkRoom(c.env.specs, await documentCounts(tx, c.projectId), docs.length, kind === 'feature' ? 'feature' : 'project')
      const at = new Date(c.env.specs.now())
      if (docs.length > 0) await copyVariants(tx, c, at)
      const copies = await insertDocs(tx, c, docs, files, at)
      // DOC-2.1: the feature tree as it is, each copy under the copy of its parent (all of them are copied)
      const parents = docs.flatMap((doc) => (doc.parentId && copies.has(doc.parentId) ? [{ id: copies.get(doc.id)!, parent: copies.get(doc.parentId)! }] : []))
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
      return { copied: copies.size, skipped: 0 }
    })
}

/** DOC-7: after the documents, which keep their names in the copy: each goes to the copy of its folder. */
async function copyFolders(c: Copying): Promise<void> {
  await inPart(c, 'folders', async (tx) => ({ copied: await copyContents(tx, c.sourceId, c.projectId, c.actor.userId, new Date(c.env.specs.now())), skipped: 0 }))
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
  const copied = await tx.named('specs.project_copy.designs_and_features')<{ id: string; kind: string; name: string; isAlone: boolean }>`
    select id, kind, name, design_scope = 'feature' and design_feature_id is null as "isAlone" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${c.projectId} and kind in ('system_design', 'feature') and deleted_at is null`
  const featureOf = new Map(designs.map((d) => [d.name, d.feature]))
  const features = new Map(copied.filter((d) => d.kind === 'feature').map((d) => [d.name, d.id]))
  const pairs = copied.flatMap((d) => {
    const feature = d.kind === 'system_design' && d.isAlone ? features.get(featureOf.get(d.name) ?? '') : undefined
    return feature ? [{ id: d.id, feature }] : []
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
      const id = Bun.randomUUIDv7()
      await tx.named('specs.project_copy.category_insert')`
        insert into spec_design_categories (id, org_id, project_id, name, starting_text, created_by, created_at, updated_at)
        values (${id}, ${tx.orgId}, ${c.projectId}, ${category.name}, ${linksInCopy(category.startingText, 'system_design', c.pages)}, ${c.actor.userId}, ${at}, ${at})`
      categoryIds.set(category.id, id)
    }
    const docs = await sourceDocs(tx, c.sourceId, 'system_design', c.features)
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
    return { copied: copies.size, skipped: 0 }
  })
}

async function copySkills(c: Copying): Promise<void> {
  await inDocumentPart(c, 'skills', 'skill', async (tx, files) => {
    await lockProject(tx, c.projectId)
    const docs = await sourceDocs(tx, c.sourceId, 'skill')
    checkRoom(c.env.specs, await documentCounts(tx, c.projectId), docs.length, 'skill')
    const at = new Date(c.env.specs.now())
    const copies = await insertDocs(tx, c, docs, files, at)
    await settle(tx, c, docs, copies, at, false)
    // every project has the writing rules: one the old project lacks is added as for a new project
    const missing = (await missingBuiltinSkills(tx, c.projectId)).filter((skill) => skill.protected)
    if (missing.length > 0) await addBuiltinSkills(tx, c.env.specs, c.projectId, missing)
    return { copied: copies.size, skipped: 0 }
  })
}

async function copyTemplates(c: Copying): Promise<void> {
  await inPart(c, 'templates', async (tx) => {
    const at = new Date(c.env.specs.now())
    // the new project's templates (the organisation's, from its creation) become the old project's
    await tx.named('specs.project_copy.templates_clear')`delete from spec_templates where org_id = ${tx.orgId} and project_id = ${c.projectId}`
    const templates = await tx.named('specs.project_copy.templates')<{ type: string; markdown: string; sha: string }>`
      select template_type as "type", markdown, markdown_sha256 as sha from spec_templates where org_id = ${tx.orgId} and project_id = ${c.sourceId} order by template_type`
    for (const t of templates) {
      const markdown = linksInCopy(t.markdown, 'product', c.pages)
      await tx.named('specs.project_copy.template_insert')`
        insert into spec_templates (id, org_id, project_id, template_type, markdown, markdown_sha256, updated_by, created_at, updated_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.projectId}, ${t.type}, ${markdown}, ${markdown === t.markdown ? t.sha : sha256Hex(markdown)}, ${c.actor.userId}, ${at}, ${at})`
    }
    // DPH-3: with them the project's own list of cases, which stands on the same page
    const cases = await copyProjectCases(tx, c.sourceId, c.projectId, c.actor.userId, at)
    return { copied: templates.length + (cases > 0 ? 1 : 0), skipped: 0 }
  })
}

async function copyTerms(c: Copying): Promise<void> {
  await inPart(c, 'terms', async (tx) => {
    const at = new Date(c.env.specs.now())
    const [row] = await tx.named('specs.project_copy.terms')<{ n: number }>`
      with copied as (
        insert into spec_terms (id, org_id, project_id, term, term_key, language, meaning, allowed, avoid, exceptions, code_name, state, source, created_by, updated_by, created_at, updated_at)
        select gen_random_uuid(), t.org_id, ${c.projectId}, t.term, t.term_key, t.language, t.meaning, t.allowed, t.avoid, t.exceptions, t.code_name, t.state, t.source,
               ${c.actor.userId}, ${c.actor.userId}, ${at}, ${at}
        from spec_terms t where t.org_id = ${tx.orgId} and t.project_id = ${c.sourceId}
        returning 1)
      select count(*)::int as n from copied`
    return { copied: row?.n ?? 0, skipped: 0 }
  })
}

async function copyLabels(c: Copying): Promise<void> {
  await inPart(c, 'labels', async (tx) => {
    const at = new Date(c.env.specs.now())
    const labels = await tx.named('specs.project_copy.labels')<{ name: string; colour: string }>`
      select name, colour from work_item_labels where org_id = ${tx.orgId} and project_id = ${c.sourceId} order by created_at, id`
    for (const label of labels) {
      await tx.named('specs.project_copy.label_insert')`
        insert into work_item_labels (id, org_id, project_id, name, colour, created_by, created_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.projectId}, ${label.name}, ${label.colour}, ${c.actor.userId}, ${at})`
    }
    return { copied: labels.length, skipped: 0 }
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
    for (const phase of shiftedPhaseDates(phases, dateOf(at.getTime()))) {
      await tx.named('specs.project_copy.phase_insert')`
        insert into spec_project_phases (id, org_id, project_id, name, position, start_date, target_date, created_by, created_at, updated_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.projectId}, ${phase.name}, ${phase.position}, ${phase.startDate}::date, ${phase.targetDate}::date, ${c.actor.userId}, ${at}, ${at})`
    }
    return { copied: phases.length, skipped: 0 }
  })
}

async function copySettings(c: Copying): Promise<void> {
  await inPart(c, 'settings', async (tx) => {
    const at = new Date(c.env.specs.now())
    await copyVariants(tx, c, at)
    // what the project's own row says about how it works; the test "every column of a project" says why the other columns stay behind
    await tx.named('specs.project_copy.settings')`
      update spec_projects t
      set settings = s.settings, speaker_names = s.speaker_names, time_zone = s.time_zone, places_word = s.places_word,
          drift_checks = s.drift_checks, drift_conclusion_on_difference = s.drift_conclusion_on_difference, drift_comment = s.drift_comment, drift_fork_prs = s.drift_fork_prs,
          drift_second_after_days = s.drift_second_after_days, drift_admins_after_days = s.drift_admins_after_days, drift_settings_updated_by = ${c.actor.userId},
          release_policy = s.release_policy, scope_settings = s.scope_settings, standards_kinds = s.standards_kinds, figma_ready_only = s.figma_ready_only,
          new_code_weekly = s.new_code_weekly, new_code_alert_files = s.new_code_alert_files, new_code_alert_days = s.new_code_alert_days, updated_at = ${at}
      from spec_projects s
      where t.org_id = ${tx.orgId} and t.id = ${c.projectId} and s.org_id = ${tx.orgId} and s.id = ${c.sourceId}`
    // SGN-5: whoever answers requests has to be able to (as the setting itself asks); without them the copy's Owners and Admins do
    const person = (await readRequestSettings(tx, c.projectId))?.personId
    if (person && !(await projectActionsOf(tx, c.projectId, person)).has('workItem.write')) {
      await tx.named('specs.project_copy.requests_person')`update spec_projects set settings = settings #- '{requests,personId}' where org_id = ${tx.orgId} and id = ${c.projectId}`
    }
    // the work item statuses (WI-4): the new project has no items, so its list is simply the old one's
    const statuses = await tx.named('specs.project_copy.statuses')<{ category: string; name: string; position: number; isDefault: boolean }>`
      select category, name, position, is_default as "isDefault" from spec_work_item_statuses where org_id = ${tx.orgId} and project_id = ${c.sourceId} order by position, id`
    for (const st of statuses) {
      await tx.named('specs.project_copy.status_insert')`
        insert into spec_work_item_statuses (id, org_id, project_id, category, name, position, is_default, created_at, updated_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.projectId}, ${st.category}, ${st.name}, ${st.position}, ${st.isDefault}, ${at}, ${at})`
    }
    return { copied: 1 + statuses.length, skipped: 0 }
  })
}

async function copyAutomations(c: Copying): Promise<void> {
  const { rows } = await c.env.db.withOrg(c.orgId, (tx) => listProjectAutomations(tx, c.env.automations, c.sourceId), { userId: c.actor.userId, name: 'specs.project_copy.automations' })
  const count: Count = { copied: 0, skipped: 0 }
  for (const row of rows) {
    const body = CreateAutomationBody.safeParse({ name: row.name, enabled: false, triggers: row.triggers, action: row.action, restrictions: row.restrictions })
    if (!body.success) {
      count.skipped++
      continue
    }
    try {
      // one transaction each: an automation the new project refuses (it names a document, spec or repository of the
      // old one; a setting the person may not use; the limit) is left out, the others are copied
      // one added from the Recommended catalogue stays its entry's (AUTO-2.1), so the copy is offered its updates
      const from = row.recommendedId !== null && row.recommendedVersion !== null ? { entryId: row.recommendedId, version: row.recommendedVersion } : null
      await c.env.db.withOrg(c.orgId, (tx) => createAutomation(tx, c.env.automations, c.actor.userId, c.projectId, body.data, from), { userId: c.actor.userId, name: 'specs.project_copy.automation' })
      count.copied++
    } catch (err) {
      if (err instanceof ApiError && err.status < 500) {
        count.skipped++
        continue
      }
      throw err
    }
  }
  await c.env.db.withOrg(c.orgId, (tx) => markDone(tx, c, 'automations', count), { userId: c.actor.userId, name: 'specs.project_copy.automations_done' })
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
