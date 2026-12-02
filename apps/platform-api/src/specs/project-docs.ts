/**
 * Product and steering documents of a spec project (SPC-08 step 2): list, create, the starter set, rename and delete.
 * The documents live in SPC-01's `spec_documents` with `spec_id` null and a `name`, their text is written only by live
 * editing (SPC-02), and SPC-13 exports each one to `<steering_root>/<name>.md`.
 *
 * - A name is unique in the project across product and steering documents (migration 0045's
 *   `spec_documents_project_doc_name`, which keeps a deleted document's name for its 30 days) and the export files of
 *   system design documents (SPC-09: `<steering_root>/design-<name>.md` by default). Creating locks the project row
 *   (as `createSpec` does, so the counts are exact) and inserts with `on conflict do nothing`: the unique indexes
 *   decide, and a refused row is 409 `name_taken`.
 * - Once a document has been exported its name is its file name in a repository: SPC-13 registers
 *   `registerExportedDocumentCheck`, and a rename is then 409 `name_locked`.
 * - Every change is recorded with `recordSpecsEvent` (`specs.project_document.created|renamed|deleted`): ids, kinds
 *   and field names, never a name, title or text.
 */
import { sqlState, type OrgTx, type SpecDocumentRow } from '@nexgile/db'
import { type ProjectDocKindName, type SPECS_PROJECT_DOCS_ROUTES } from '@nexgile/platform-client'
import { bodyOfMarkdown, frontMatterOfMarkdown, frontMatterProblem } from '@nexgile/spec-editor/front-matter'
import { MAX_PROJECT_DOC_BYTES, MAX_PROJECT_DOCS_PER_PROJECT, newProjectDocMarkdown, STARTER_PROJECT_DOCS, starterProjectDoc, steeringPromptChars } from '@nexgile/spec-model/project-docs'
import { parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { notifyRightsChanged } from './collab/rights.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, SPEC_CREATES, specsContext, traceProject, WRITES } from './http.ts'
import { DOCUMENT_COLUMNS, getProject, limitReached, liveDocumentCount, touchProject, type SpecsChangeActor, type SpecsContext } from './store.ts'

const PROJECT_DOC_KIND_LIST = ['product', 'steering'] as const

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const utf8Bytes = (text: string) => Buffer.byteLength(text, 'utf8')
const iso = (d: Date) => d.toISOString()

// ---- the export check (SPC-13) ----

/** True when the document has been exported to a repository (an SPC-13 sync state exists for it). */
export type ExportedDocumentCheck = (tx: OrgTx, documentId: string) => Promise<boolean>

let exportedCheck: ExportedDocumentCheck | null = null

/**
 * SPC-13 registers how to tell that a document has been exported; until it does, no document has been and every
 * name can change. Returns a function that removes the check again (tests).
 */
export function registerExportedDocumentCheck(check: ExportedDocumentCheck): () => void {
  if (exportedCheck) throw new Error('registerExportedDocumentCheck: a check is already registered')
  exportedCheck = check
  return () => {
    if (exportedCheck === check) exportedCheck = null
  }
}

// ---- summaries ----

/** `inclusion:` of front matter too large to parse here (the summary marks it complex). */
const INCLUSION_LINE = /^inclusion:[ \t]*["']?(always|fileMatch|manual|auto)["']?[ \t]*(?:#.*)?$/m

/** Characters of a title as PostgreSQL's `length()` counts them. */
const chars = (text: string) => [...text].length

/** What the list answers for a document: its fields as the desktop reads them, never its text. */
export function projectDocSummary(d: SpecDocumentRow) {
  const raw = frontMatterOfMarkdown(d.markdown)
  const problem = frontMatterProblem(raw)
  let frontMatter: { inclusion: 'always' | 'fileMatch' | 'manual' | 'auto'; fileMatchPattern: string[] | null; description: string | null; name: string | null; complex: boolean }
  let body: string
  if (problem === 'too_large') {
    // Not parsed here: a summary must stay cheap whatever the text holds
    frontMatter = { inclusion: (raw!.match(INCLUSION_LINE)?.[1] as 'always') ?? 'always', fileMatchPattern: null, description: null, name: null, complex: true }
    body = bodyOfMarkdown(d.markdown)
  } else {
    const parsed = parseSteeringContent(d.markdown)
    frontMatter = {
      inclusion: parsed.inclusion,
      fileMatchPattern: parsed.fileMatchPattern ?? null,
      description: parsed.description ?? null,
      name: parsed.name ?? null,
      complex: problem === 'too_complex',
    }
    body = parsed.body
  }
  return {
    id: d.id,
    projectId: d.projectId,
    kind: d.kind as ProjectDocKindName,
    name: d.name ?? '',
    title: d.title,
    revision: d.revision,
    sizeBytes: d.sizeBytes,
    promptChars: steeringPromptChars(body),
    frontMatter,
    lock: d.lock,
    createdAt: iso(d.createdAt),
    updatedAt: iso(d.updatedAt),
  }
}

// ---- reads ----

export async function listProjectDocs(tx: OrgTx, projectId: string, kind?: ProjectDocKindName): Promise<SpecDocumentRow[]> {
  const kinds = kind ? [kind] : [...PROJECT_DOC_KIND_LIST]
  return tx.named('specs.project_docs.list')<SpecDocumentRow>`
    select ${DOCUMENT_COLUMNS(tx)} from spec_documents
    where project_id = ${projectId} and org_id = ${tx.orgId} and spec_id is null and deleted_at is null and kind = any(${`{${kinds.join(',')}}`}::text[])
    order by case kind when 'steering' then 0 else 1 end, name`
}

/**
 * A live product or steering document; 404 when it does not exist, 409 for a spec's document. With `lock`, the
 * project's row is locked first (as every create of the project locks it), then the document's.
 */
async function requireProjectDoc(tx: OrgTx, documentId: string, opts: { lock?: boolean } = {}): Promise<SpecDocumentRow> {
  const read = () => tx.named('specs.project_docs.get')<SpecDocumentRow>`
    select ${DOCUMENT_COLUMNS(tx)} from spec_documents where id = ${documentId} and org_id = ${tx.orgId} and deleted_at is null`
  let [doc] = await read()
  if (doc && opts.lock) {
    await lockProject(tx, doc.projectId)
    ;[doc] = await tx.named('specs.project_docs.lock')<SpecDocumentRow>`
      select ${DOCUMENT_COLUMNS(tx)} from spec_documents where id = ${documentId} and org_id = ${tx.orgId} and deleted_at is null for update`
  }
  if (!doc) throw new ApiError('not_found')
  if (doc.specId !== null || (doc.kind !== 'product' && doc.kind !== 'steering')) {
    throw new ApiError('conflict', 'Only product and steering documents can be renamed or deleted here.', { details: { reason: 'not_project_document' } })
  }
  return doc
}

// ---- names ----

const nameTaken = (name: string) => new ApiError('name_taken', undefined, { details: { name } })

/**
 * Whether a system design document of the project writes the file `<name>.md` into the steering folder. SPC-09 stores
 * an `export_path` (default `<steering_root>/design-<name>.md`); until it lands every system design document uses the
 * default. Deleted ones count too, as the unique index of migration 0045 counts them, so a restore never clashes.
 */
async function systemDesignExportTaken(tx: OrgTx, projectId: string, name: string): Promise<boolean> {
  if (!name.startsWith('design-')) return false
  const rows = await tx.named('specs.project_docs.design_export')`
    select 1 from spec_documents where project_id = ${projectId} and org_id = ${tx.orgId} and spec_id is null and kind = 'system_design' and name = ${name.slice('design-'.length)} limit 1`
  return rows.length > 0
}

/** The project's live product and steering documents, and all of its live documents (SPC-01's limit). */
async function documentCounts(tx: OrgTx, projectId: string): Promise<{ projectDocs: number; documents: number }> {
  const [counts] = await tx.named('specs.project_docs.counts')<{ projectDocs: number; documents: number }>`
    select (select count(*)::int from spec_documents where project_id = ${projectId} and org_id = ${tx.orgId} and spec_id is null and kind in ('product', 'steering') and deleted_at is null) as "projectDocs",
           (${liveDocumentCount(tx, projectId)}) as documents`
  return counts as { projectDocs: number; documents: number }
}

function checkRoom(ctx: SpecsContext, counts: { projectDocs: number; documents: number }, adding: number): void {
  if (counts.projectDocs + adding > MAX_PROJECT_DOCS_PER_PROJECT) throw limitReached(ctx, 'project_documents_per_project', MAX_PROJECT_DOCS_PER_PROJECT)
  if (counts.documents + adding > ctx.limits.maxDocumentsPerProject) throw limitReached(ctx, 'documents_per_project', ctx.limits.maxDocumentsPerProject)
}

async function lockProject(tx: OrgTx, projectId: string): Promise<void> {
  if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
}

// ---- changes ----

export interface CreateProjectDocInput {
  kind: ProjectDocKindName
  name: string
  title: string
  template?: string
}

/** Inserts one document and its first `auto` version; null when a unique index refused the name. */
async function insertProjectDoc(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, input: CreateProjectDocInput, at: Date): Promise<SpecDocumentRow | null> {
  const markdown = newProjectDocMarkdown(input.kind, input.title, input.template)
  const size = utf8Bytes(markdown)
  if (size > MAX_PROJECT_DOC_BYTES) throw limitReached(ctx, 'document_bytes', MAX_PROJECT_DOC_BYTES)
  const sha = sha256Hex(markdown)
  const id = Bun.randomUUIDv7()
  const [doc] = await tx.named('specs.project_docs.insert')<SpecDocumentRow>`
    insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, null, ${input.kind}, ${input.name}, ${input.title}, ${markdown}, ${sha}, ${size}, ${at}, ${at})
    on conflict do nothing
    returning ${DOCUMENT_COLUMNS(tx)}`
  if (!doc) return null
  await tx.named('specs.version.insert')`
    insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${id}, ${projectId}, 'auto', ${markdown}, ${sha}, ${actor.userId}, ${at})`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.project_document.created',
    objectType: 'spec_document',
    objectId: id,
    documentId: id,
    ...eventActor(actor),
    data: { project_id: projectId, kind: input.kind, from_template: input.template !== undefined && starterProjectDoc(input.template) !== undefined, size_bytes: size },
    meta: actor.meta,
  })
  return doc
}

/** Create a product or steering document. 409 `name_taken`, 422 `limit_reached`, 404 for a project that is gone. */
export async function createProjectDoc(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, input: CreateProjectDocInput): Promise<SpecDocumentRow> {
  if (chars(input.title) > ctx.limits.maxTitleChars) throw limitReached(ctx, 'title_chars', ctx.limits.maxTitleChars)
  await lockProject(tx, projectId)
  if (await systemDesignExportTaken(tx, projectId, input.name)) throw nameTaken(input.name)
  checkRoom(ctx, await documentCounts(tx, projectId), 1)
  const at = new Date(ctx.now())
  const doc = await insertProjectDoc(tx, ctx, actor, projectId, input, at)
  if (!doc) throw nameTaken(input.name)
  await touchProject(tx, projectId, at)
  return doc
}

/**
 * Create the documents of the starter set the project does not have yet (by name, deleted ones included), in the
 * set's order. A second call creates nothing; two calls at once create each document once (the project row is locked
 * and the unique indexes decide).
 */
export async function createStarterSet(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string): Promise<string[]> {
  await lockProject(tx, projectId)
  const names = STARTER_PROJECT_DOCS.map((d) => d.name)
  const taken = await tx.named('specs.project_docs.starter_taken')<{ name: string }>`
    select name from spec_documents where project_id = ${projectId} and org_id = ${tx.orgId} and spec_id is null and name = any(${`{${names.join(',')}}`}::text[])`
  const takenNames = new Set(taken.map((r) => r.name))
  const missing = STARTER_PROJECT_DOCS.filter((d) => !takenNames.has(d.name))
  if (missing.length === 0) return []
  checkRoom(ctx, await documentCounts(tx, projectId), missing.length)
  const at = new Date(ctx.now())
  const created: string[] = []
  for (const doc of missing) {
    const row = await insertProjectDoc(tx, ctx, actor, projectId, { kind: doc.kind, name: doc.name, title: doc.title, template: doc.name }, at)
    if (row) created.push(doc.name)
  }
  if (created.length > 0) await touchProject(tx, projectId, at)
  return created
}

/** Change a document's title or name. 409 `name_taken`, `name_locked` (exported), `conflict` for a spec's document. */
export async function updateProjectDoc(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, input: { title?: string; name?: string }): Promise<SpecDocumentRow> {
  const doc = await requireProjectDoc(tx, documentId, { lock: true })
  const fields: Array<'name' | 'title'> = []
  if (input.name !== undefined && input.name !== doc.name) {
    if (exportedCheck && (await exportedCheck(tx, documentId))) throw new ApiError('name_locked')
    if (await systemDesignExportTaken(tx, doc.projectId, input.name)) throw nameTaken(input.name)
    fields.push('name')
  }
  if (input.title !== undefined && input.title !== doc.title) {
    if (chars(input.title) > ctx.limits.maxTitleChars) throw limitReached(ctx, 'title_chars', ctx.limits.maxTitleChars)
    fields.push('title')
  }
  if (fields.length === 0) return doc
  const at = new Date(ctx.now())
  let rows: SpecDocumentRow[]
  try {
    rows = await tx.named('specs.project_docs.update')<SpecDocumentRow>`
      update spec_documents set name = ${fields.includes('name') ? input.name! : doc.name}, title = ${fields.includes('title') ? input.title! : doc.title}, updated_at = ${at}
      where id = ${documentId} and org_id = ${tx.orgId}
      returning ${DOCUMENT_COLUMNS(tx)}`
  } catch (err) {
    // 23505: a unique index refused the name (the request's transaction ends with this error)
    if (sqlState(err) === '23505') throw nameTaken(input.name ?? '')
    throw err
  }
  await recordSpecsEvent(tx, ctx, {
    projectId: doc.projectId,
    verb: 'specs.project_document.renamed',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...eventActor(actor),
    data: { project_id: doc.projectId, kind: doc.kind as ProjectDocKindName, fields },
    meta: actor.meta,
  })
  await touchProject(tx, doc.projectId, at)
  return rows[0] as SpecDocumentRow
}

/** Soft-delete a document: it answers 404 from then on, its name stays taken, and `specs.purge` removes it after 30 days. */
export async function deleteProjectDoc(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string): Promise<{ projectId: string }> {
  const doc = await requireProjectDoc(tx, documentId, { lock: true })
  const at = new Date(ctx.now())
  await tx.named('specs.project_docs.delete')`update spec_documents set deleted_at = ${at}, updated_at = ${at} where id = ${documentId} and org_id = ${tx.orgId}`
  await recordSpecsEvent(tx, ctx, {
    projectId: doc.projectId,
    verb: 'specs.project_document.deleted',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...eventActor(actor),
    data: { project_id: doc.projectId, kind: doc.kind as ProjectDocKindName },
    meta: actor.meta,
  })
  // Open editors of the document are closed (their access is checked again and the document is gone)
  await notifyRightsChanged(tx, doc.projectId)
  await touchProject(tx, doc.projectId, at)
  return { projectId: doc.projectId }
}

// ---- handlers ----

type R = typeof SPECS_PROJECT_DOCS_ROUTES

function logCreated(ctx: RequestContext, doc: SpecDocumentRow, template: boolean): void {
  ctx.log.info('Project document created', { event: 'specs.project_document.created', project_id: doc.projectId, document_id: doc.id, kind: doc.kind, from_template: template })
}

export function projectDocHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.projectDocs.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const rows = await listProjectDocs(orgScope(ctx).tx, params.projectId, query.kind)
        return { items: rows.map(projectDocSummary) }
      },
    },

    'specs.projectDocs.create': {
      authz: { action: 'specs.spec.create', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: SPEC_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const doc = await createProjectDoc(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body)
        logCreated(ctx, doc, body.template !== undefined)
        return projectDocSummary(doc)
      },
    },

    'specs.projectDocs.starterSet': {
      authz: { action: 'specs.spec.create', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: SPEC_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const created = await createStarterSet(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId)
        if (created.length > 0) ctx.log.info('Starter product documents created', { event: 'specs.project_document.created', project_id: params.projectId, count: created.length, from_template: true })
        return { created: created as never }
      },
    },

    'specs.projectDocs.update': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const doc = await updateProjectDoc(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.documentId, body)
        traceProject(ctx, doc.projectId)
        return projectDocSummary(doc)
      },
    },

    'specs.projectDocs.delete': {
      authz: { action: 'specs.spec.delete', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { projectId } = await deleteProjectDoc(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.documentId)
        traceProject(ctx, projectId)
        return undefined
      },
    },
  }
}
