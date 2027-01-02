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
 * - SPC-09: create, update and delete also take system design documents (`kind: 'system_design'`): a scope and its
 *   template, an export path (checked with SPC-13's path rules, unique per repository: design-docs/export-path.ts) and
 *   a connected repository. Once exported, the path and repository are fixed (409 `export_path_locked`). Their events
 *   are `specs.design_document.created|updated|deleted` and `specs.design_document.export_path_changed`; when the
 *   document's file appears at or leaves a path, the project's links to it follow (design-docs/store.ts).
 * - SSK-1: create, update and delete also take project skills (`kind: 'skill'`): front matter with the skill's name,
 *   description and category (`newSkillMarkdown`), or an uploaded file's text with those keys set
 *   (`withSkillFrontMatter`). A skill exports to its own folder (`.nexgile/skills/<name>/SKILL.md`), so its name is
 *   unique among the project's skills only (0012's `spec_documents_project_kind_name_key`), at most
 *   `MAX_SKILLS_PER_PROJECT` of them. Their events are `specs.project_document.*` with kind `skill`; their list and an
 *   Editor's delete are skills.ts.
 * - SSK-2: a project's writing-rules skills (writing-rules.ts) are edited and renamed here like any skill, but delete
 *   refuses them with 409 `skill_protected`.
 * - DOC-1: create, update and delete also take feature documents (`kind: 'feature'`), which start from the feature
 *   sections (`newFeatureMarkdown`), or with `specs.full_depth` from the template of a feature (DPH-2, templates.ts). A feature exports to its own folder (`.nexgile/features/<name>.md`), so its name
 *   is unique among the project's features only (0012's index), at most `MAX_FEATURES_PER_PROJECT` of them. Their
 *   events are `specs.project_document.*` with kind `feature`; the specs that change a feature are features.ts.
 *   DOC-2.1: a new feature goes last at the top of the feature tree, and a deleted one's sub-features move up to its
 *   parent (feature-tree.ts).
 * - MAP-4: a system design document of the scope `feature` says how one feature works inside. It names its feature
 *   (`design_feature_id`), and a feature has one at most: the project's row lock and a unique index decide.
 */
import { sqlState, wholeProject, type OrgTx, type SpecDocumentRow } from '@nexgile/db'
import { type DesignScopeName, type ProjectDocKindName, type ProjectDocumentSummary, type ProjectLevelDocKind, type SPECS_PROJECT_DOCS_ROUTES } from '@nexgile/platform-client'
import { bodyOfMarkdown, frontMatterOfMarkdown, frontMatterProblem } from '@nexgile/spec-editor/front-matter'
import {
  defaultDesignExportPath,
  MAX_DESIGN_DOCS_PER_PROJECT,
  MAX_PROJECT_DOC_BYTES,
  MAX_PROJECT_DOCS_PER_PROJECT,
  newDesignDocMarkdown,
  newProjectDocMarkdown,
  STARTER_PROJECT_DOCS,
  starterProjectDoc,
  steeringPromptChars,
} from '@nexgile/spec-model/project-docs'
import { renderedFeatureBytes, renderFeatureTemplate, usesPrefix } from '@nexgile/spec-model/feature-template'
import { MAX_FEATURES_PER_PROJECT, newFeatureHeading, newFeatureMarkdown } from '@nexgile/spec-model/features'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { MAX_SKILL_BYTES, MAX_SKILLS_PER_PROJECT, newSkillMarkdown, SkillFrontMatterInvalid, withSkillFrontMatter, type SkillCategory } from '@nexgile/spec-model/skills'
import { parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import { designTemplateType, renderedTemplateBytes, starterTemplateType, type TemplateType } from '@nexgile/spec-model/templates'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { lastPlace, liftChildren } from './feature-tree.ts'
import { formerNames, lastCalled, namesArray } from './former-names.ts'
import { notifyRightsChanged } from './collab/rights.ts'
import { followDeletedDocuments } from './demands/link-rows.ts'
import { followGoalsInTx, hasGoalDocumentKind } from './goals/follow.ts'
import { assertDesignExportPath, designRoots, exportPathOf, exportPathTaken, exportPathTakenError, type DesignRoots } from './design-docs/export-path.ts'
import { categoryForDocument } from './design-docs/categories.ts'
import { documentArrived, documentAtPath, documentLeft, documentsMade, rebuildDocumentLinks } from './design-docs/store.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, SPEC_CREATES, specsContext, traceProject, WRITES } from './http.ts'
import { freeRulePrefix } from './rule-prefixes.ts'
import { DEFAULT_STEERING_ROOT, DOCUMENT_COLUMNS, getProject, insertFirstVersion, limitReached, liveDocumentCount, touchProject, type SpecsChangeActor, type SpecsContext, type WrittenText } from './store.ts'
import { freeDesignNames, isNamedAfter } from './feature-designs/names.ts'
import { fullDepthOf, fullDepthOn } from './full-depth.ts'
import { readOnce } from './kept-readings.ts'
import { featureTemplateOf, projectTemplateText, projectTemplateTexts, projectWritingStandard } from './templates.ts'
import { refuseProtectedSkill } from './writing-rules.ts'

const PROJECT_DOC_KIND_LIST = ['product', 'steering'] as const

/** A project document's row with SPC-09's system design fields (null on product and steering documents). */
export type ProjectDocRow = SpecDocumentRow & { designScope: DesignScopeName | null; designCategoryId: string | null; designFeatureId: string | null; exportPath: string | null; repositoryId: string | null; skillSource: string | null; skillSourceVersion: number | null; skillKeptVersion: number | null; retiredAt: Date | null; formerNames: string[] }

export const PROJECT_DOC_COLUMNS = (tx: OrgTx) =>
  tx.fragment`${DOCUMENT_COLUMNS(tx)}, design_scope as "designScope", design_category_id as "designCategoryId", design_feature_id as "designFeatureId", export_path as "exportPath", repository_id as "repositoryId", skill_source as "skillSource", skill_source_version as "skillSourceVersion", skill_kept_version as "skillKeptVersion", retired_at as "retiredAt", former_names as "formerNames"`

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

/** Whether the document has been exported to a repository: its name is then its file name there and stays (also a contract's, DSI-1). */
export async function documentWasExported(tx: OrgTx, documentId: string): Promise<boolean> {
  return exportedCheck !== null && (await exportedCheck(tx, documentId))
}

// ---- summaries ----

/** `inclusion:` of front matter too large to parse here (the summary marks it complex). */
const INCLUSION_LINE = /^inclusion:[ \t]*["']?(always|fileMatch|manual|auto)["']?[ \t]*(?:#.*)?$/m

/** Characters of a title as PostgreSQL's `length()` counts them. */
const chars = (text: string) => [...text].length

/** What a summary says of the text itself. */
const summaryOfText = readOnce((markdown): Pick<ProjectDocumentSummary, 'frontMatter' | 'promptChars'> => {
  const raw = frontMatterOfMarkdown(markdown)
  const problem = frontMatterProblem(raw)
  if (problem === 'too_large') {
    // Not parsed here: a summary must stay cheap whatever the text holds
    const inclusion = (raw!.match(INCLUSION_LINE)?.[1] as 'always') ?? 'always'
    return { frontMatter: { inclusion, fileMatchPattern: null, description: null, name: null, complex: true }, promptChars: steeringPromptChars(bodyOfMarkdown(markdown)) }
  }
  const { inclusion, fileMatchPattern = null, description = null, name = null, body } = parseSteeringContent(markdown)
  return { frontMatter: { inclusion, fileMatchPattern, description, name, complex: problem === 'too_complex' }, promptChars: steeringPromptChars(body) }
})

/** What the list answers for a document: its fields as the desktop reads them, never its text. */
export function projectDocSummary(d: ProjectDocRow): ProjectDocumentSummary {
  return {
    id: d.id,
    projectId: d.projectId,
    kind: d.kind as ProjectDocumentSummary['kind'],
    name: d.name ?? '',
    title: d.title,
    revision: d.revision,
    sizeBytes: d.sizeBytes,
    ...summaryOfText(d.markdown),
    lock: d.lock,
    design:
      d.kind === 'system_design'
        ? { scope: d.designScope ?? 'overview', exportPath: d.exportPath ?? defaultDesignExportPath(DEFAULT_STEERING_ROOT, d.name ?? ''), repositoryId: d.repositoryId, categoryId: d.designCategoryId ?? null, ...(d.designFeatureId ? { featureId: d.designFeatureId } : {}) }
        : null,
    ...(d.retiredAt ? { retiredAt: iso(d.retiredAt) } : {}),
    ...(d.formerNames.length > 0 ? { formerNames: d.formerNames } : {}),
    createdAt: iso(d.createdAt),
    updatedAt: iso(d.updatedAt),
  }
}

// ---- reads ----

/** The product and steering documents of a project, or the documents of one kind (`system_design` too); retired features only when asked for. */
export async function listProjectDocs(tx: OrgTx, projectId: string, kind?: ProjectLevelDocKind, opts: { retired?: boolean; called?: string; shown?: string } = {}): Promise<ProjectDocRow[]> {
  const kinds = kind ? [kind] : [...PROJECT_DOC_KIND_LIST]
  return tx.named('specs.project_docs.list')<ProjectDocRow>`
    select ${PROJECT_DOC_COLUMNS(tx)} from spec_documents
    where project_id = ${projectId} and org_id = ${tx.orgId} and spec_id is null and deleted_at is null and kind = any(${`{${kinds.join(',')}}`}::text[])
      ${opts.retired ? tx.fragment`` : tx.fragment`and retired_at is null`}
      ${opts.called === undefined ? tx.fragment`` : tx.fragment`and (name = ${opts.called} or ${opts.called} = any(former_names) ${opts.shown === undefined ? tx.fragment`` : tx.fragment`or id = ${opts.shown}`})`}
    order by case kind when 'steering' then 0 else 1 end, name`
}

/**
 * A live product, steering or system design document; 404 when it does not exist, 409 for a spec's document. With
 * `lock`, the project's row is locked first (as every create of the project locks it), then the document's. Its key is not
 * locked: who stores the text of a sub-feature looks whether its parent is there, while a delete of the parent waits for that sub-feature.
 */
export async function requireProjectDoc(tx: OrgTx, documentId: string, opts: { lock?: boolean } = {}): Promise<ProjectDocRow> {
  const read = () => tx.named('specs.project_docs.get')<ProjectDocRow>`
    select ${PROJECT_DOC_COLUMNS(tx)} from spec_documents where id = ${documentId} and org_id = ${tx.orgId} and deleted_at is null`
  let [doc] = await read()
  if (doc && opts.lock) {
    await lockProject(tx, doc.projectId)
    ;[doc] = await tx.named('specs.project_docs.lock')<ProjectDocRow>`
      select ${PROJECT_DOC_COLUMNS(tx)} from spec_documents where id = ${documentId} and org_id = ${tx.orgId} and deleted_at is null for no key update`
  }
  if (!doc) throw new ApiError('not_found')
  if (doc.specId !== null || !isProjectLevelKind(doc.kind)) {
    throw new ApiError('conflict', 'Only product, steering, system design, skill and feature documents can be changed or deleted here.', { details: { reason: 'not_project_document' } })
  }
  return doc
}

const isProjectLevelKind = (kind: string): kind is ProjectLevelDocKind => kind === 'product' || kind === 'steering' || kind === 'system_design' || kind === 'skill' || kind === 'feature'

// ---- names ----

/** 409 `name_taken`; a skill's and a feature's names are unique among their own kind only, and the message says so. */
const nameTaken = (name: string, kind?: string) =>
  new ApiError('name_taken', kind === 'feature' ? 'Another feature of the project has this name.' : kind === 'skill' ? 'Another skill of the project has this name.' : undefined, { details: { name } })

/** The file that this name stands for is the export of a system design document: `by` lets the web app say so. */
const nameOfDesign = (name: string) => new ApiError('name_taken', 'A system design document of the project is exported to this file.', { details: { name, by: 'system_design' } })

/**
 * Whether a system design document of the project writes the file `<name>.md` into the steering folder of its
 * repository (its `export_path`, SPC-09; `<steering_root>/design-<x>.md` for a row without one). Deleted ones count
 * too, as the unique index of migration 0045 counts them, so a restore never clashes.
 */
async function systemDesignExportTaken(tx: OrgTx, projectId: string, name: string): Promise<boolean> {
  // the folders of the repositories, which a guest is not shown
  const rows = await wholeProject(
    tx,
    () => tx.named('specs.project_docs.design_export')`
      select 1 from spec_documents d
      left join spec_project_repositories r on r.org_id = d.org_id and r.id = d.repository_id
      where d.project_id = ${projectId} and d.org_id = ${tx.orgId} and d.spec_id is null and d.kind = 'system_design'
        and lower(coalesce(d.export_path, coalesce(r.steering_root, ${DEFAULT_STEERING_ROOT}) || '/design-' || d.name || '.md'))
          in (lower(coalesce(r.steering_root, ${DEFAULT_STEERING_ROOT}) || '/' || ${name} || '.md'),
              (select lower(p.steering_root || '/' || ${name} || '.md') from spec_project_repositories p where p.org_id = d.org_id and p.project_id = d.project_id order by exists (select 1 from repositories g where g.id = p.git_repository_id and g.provider = 'import'), p.created_at, p.id limit 1))
      limit 1`,
  )
  return rows.length > 0
}

interface DocumentCounts {
  projectDocs: number
  designDocs: number
  skills: number
  features: number
  documents: number
}

/** The project's live product and steering documents, its live system design documents, its live skills, its live features, and all of its live documents (SPC-01's limit). */
export async function documentCounts(tx: OrgTx, projectId: string): Promise<DocumentCounts> {
  const [counts] = await tx.named('specs.project_docs.counts')<DocumentCounts>`
    select (select count(*)::int from spec_documents where project_id = ${projectId} and org_id = ${tx.orgId} and spec_id is null and kind in ('product', 'steering') and deleted_at is null) as "projectDocs",
           (select count(*)::int from spec_documents where project_id = ${projectId} and org_id = ${tx.orgId} and spec_id is null and kind = 'system_design' and deleted_at is null and retired_at is null) as "designDocs",
           (select count(*)::int from spec_documents where project_id = ${projectId} and org_id = ${tx.orgId} and spec_id is null and kind = 'skill' and deleted_at is null) as skills,
           (select count(*)::int from spec_documents where project_id = ${projectId} and org_id = ${tx.orgId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null) as features,
           (${liveDocumentCount(tx, projectId)}) as documents`
  return counts as DocumentCounts
}

export function checkRoom(ctx: SpecsContext, counts: DocumentCounts, adding: number, kind: 'project' | 'design' | 'skill' | 'feature' = 'project'): void {
  if (kind === 'project' && counts.projectDocs + adding > MAX_PROJECT_DOCS_PER_PROJECT) throw limitReached(ctx, 'project_documents_per_project', MAX_PROJECT_DOCS_PER_PROJECT)
  if (kind === 'design' && counts.designDocs + adding > MAX_DESIGN_DOCS_PER_PROJECT) throw limitReached(ctx, 'design_documents_per_project', MAX_DESIGN_DOCS_PER_PROJECT)
  if (kind === 'skill' && counts.skills + adding > MAX_SKILLS_PER_PROJECT) throw limitReached(ctx, 'skills_per_project', MAX_SKILLS_PER_PROJECT)
  if (kind === 'feature' && counts.features + adding > MAX_FEATURES_PER_PROJECT) throw limitReached(ctx, 'features_per_project', MAX_FEATURES_PER_PROJECT)
  if (counts.documents + adding > ctx.limits.maxDocumentsPerProject) throw limitReached(ctx, 'documents_per_project', ctx.limits.maxDocumentsPerProject)
}

export async function lockProject(tx: OrgTx, projectId: string): Promise<void> {
  if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
}

/** MAP-4: the live feature of the project with this name, when it has no design yet. */
export async function featureWithoutDesign(tx: OrgTx, projectId: string, name: string): Promise<string | null> {
  const [feature] = await tx.named('specs.project_docs.feature_without_design')<{ id: string }>`
    select f.id from spec_documents f
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.kind = 'feature' and f.name = ${name} and f.deleted_at is null and f.retired_at is null
      and not exists (select 1 from spec_documents d where d.org_id = f.org_id and d.design_feature_id = f.id and d.deleted_at is null)`
  return feature?.id ?? null
}

// ---- changes ----

export interface CreateSteeringDocInput {
  kind: ProjectDocKindName
  name: string
  title: string
  template?: string
  /** PGE-7: the text of a page that is written already, below the front matter of its kind. Not a field of the create route. */
  markdown?: string
}

export interface CreateDesignDocInput {
  kind: 'system_design'
  name: string
  title: string
  scope: DesignScopeName
  /** DOC-3: with scope `category`, the project's category. */
  categoryId?: string
  /** MAP-4: with scope `feature`, the feature of the project that it is the design of. */
  featureId?: string
  exportPath?: string
  repositoryId?: string
  /** REG-1: what a decided open point makes of the starting text. Not a field of the create route. */
  compose?: (start: string) => string
}

export interface CreateSkillDocInput {
  kind: 'skill'
  name: string
  title: string
  description?: string
  category?: SkillCategory
  /** An uploaded file's text: its own description and category win over the fields above. */
  markdown?: string
}

/** DOC-1: a feature document. */
export interface CreateFeatureDocInput {
  kind: 'feature'
  name: string
  title: string
  /**
   * GRN-1.2: start with the title only, without the feature sections' lines of guidance: an agent's proposal brings the
   * sections as suggestions, so the document holds each once. Not a field of the create route.
   */
  titleOnly?: boolean
  /**
   * DPH-2: `specs.full_depth` is on for whoever makes it, so the page starts with the template of a feature
   * (`featureTemplateOf`) in place of the feature sections. Not a field of the create route.
   */
  fullDepth?: boolean
  /** RPL-8: the text of the same feature in another project, whose rules have ids of this project. Not a field of the create route. */
  markdown?: string
}

export type CreateProjectDocInput = CreateSteeringDocInput | CreateDesignDocInput | CreateSkillDocInput | CreateFeatureDocInput

/** The template a new document starts with: the project's own, the page of a feature, or none; and the language of a built-in one. */
interface StartFrom {
  projectTemplate?: string | undefined
  category?: DesignCategoryRef | undefined
  language?: SpecLanguage | undefined
  feature?: FeatureOfDesign | undefined
  page?: FeaturePage | undefined
}

const skillFrontMatterInvalid = (problem: string) =>
  new ApiError('skill_front_matter_invalid', 'The front matter of the file is not YAML, or too large or complex to read; the skill was not made.', { details: { problem } })

/** The text a new skill starts with: the uploaded file's with the skill's front matter set, or the starter text. */
export function skillMarkdownOf(input: CreateSkillDocInput): string {
  const fields = { name: input.name, description: input.description ?? '', category: input.category ?? 'general' }
  if (input.markdown === undefined) return newSkillMarkdown(fields, input.title)
  try {
    return withSkillFrontMatter(input.markdown, fields, { description: true, category: true })
  } catch (err) {
    if (err instanceof SkillFrontMatterInvalid) throw skillFrontMatterInvalid(err.problem)
    throw err
  }
}

/** A new document's text: a skill's (SSK-1), else the project's own template of its type (DOC-5) or the built-in one. */
function markdownOf(input: CreateProjectDocInput, at: Date, { projectTemplate, category, language, feature, page }: StartFrom): string {
  if (page) return page.markdown
  // DOC-3: a decision's day, and a category's starting text
  if (input.kind === 'system_design') {
    const start = newDesignDocMarkdown(input.scope, input.title, { today: at.toISOString().slice(0, 10), ...(category ? { category } : {}), ...(feature ? { feature: feature.name } : {}), ...(projectTemplate !== undefined ? { projectTemplate } : {}), ...(language ? { language } : {}) })
    return input.compose ? input.compose(start) : start
  }
  if (input.kind === 'skill') return skillMarkdownOf(input)
  if (input.kind === 'feature' && input.markdown !== undefined) return input.markdown
  if (input.kind === 'feature') return input.titleOnly ? `${newFeatureHeading(input.title, language)}\n` : newFeatureMarkdown(input.title, language)
  const start = newProjectDocMarkdown(input.kind, input.title, input.template, projectTemplate)
  return input.markdown === undefined ? start : `${start.slice(0, start.indexOf('\n# ') + 1)}${input.markdown}`
}

/** A design category a new document starts from (DOC-3). */
type DesignCategoryRef = Awaited<ReturnType<typeof categoryForDocument>>

/** The feature that a new document is the design of (MAP-4). */
interface FeatureOfDesign {
  id: string
  name: string
}

/** A system design document's resolved place: its repository's roots and its export path. */
interface DesignPlace {
  roots: DesignRoots
  exportPath: string
}

/**
 * The template type a new document starts from (DOC-5): its design scope's, or the starter document's it names. A
 * category's document has none (DOC-3): it starts from the category's own starting text.
 */
function templateTypeOf(input: CreateProjectDocInput): TemplateType | null {
  if (input.kind === 'system_design') return designTemplateType(input.scope)
  // SSK-1: a skill starts from its own starter text or an uploaded file, never a document template; a feature (DOC-1) from the feature sections
  if (input.kind === 'skill' || input.kind === 'feature') return null
  return input.template !== undefined ? starterTemplateType(input.template) : null
}

/**
 * Inserts one document and its first `auto` version; null when a unique index refused the name. `projectTemplate`:
 * the project's own template of the document's type (DOC-5), else the built-in text; `category`: a category document's
 * category (DOC-3), whose starting text it starts with; `page`: the page of a feature made from its template (DPH-2).
 */
async function insertProjectDoc(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, input: CreateProjectDocInput, at: Date, place?: DesignPlace, from: StartFrom = {}, written?: WrittenText): Promise<ProjectDocRow | null> {
  const design = input.kind === 'system_design' ? input : null
  const { category, feature, page } = from
  refuseLongTemplate(ctx, input.title, from.projectTemplate)
  // an upload's size is checked before its front matter is read
  if (input.kind === 'skill' && input.markdown !== undefined && utf8Bytes(input.markdown) > MAX_SKILL_BYTES) throw limitReached(ctx, 'document_bytes', MAX_SKILL_BYTES)
  const start = markdownOf(input, at, from)
  const markdown = written ? written.compose(start, input.kind) : start
  const size = utf8Bytes(markdown)
  if (size > MAX_PROJECT_DOC_BYTES) throw limitReached(ctx, 'document_bytes', MAX_PROJECT_DOC_BYTES)
  const sha = sha256Hex(markdown)
  const id = Bun.randomUUIDv7()
  const [doc] = await tx.named('specs.project_docs.insert')<ProjectDocRow>`
    insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, design_scope, design_category_id, design_feature_id, export_path, repository_id, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, null, ${input.kind}, ${input.name}, ${input.title}, ${markdown}, ${sha}, ${size},
            ${design?.scope ?? null}, ${category?.id ?? null}, ${feature?.id ?? null}, ${place?.exportPath ?? null}, ${place?.roots.repositoryId ?? null}, ${at}, ${at})
    on conflict do nothing
    returning ${PROJECT_DOC_COLUMNS(tx)}`
  if (!doc) return null
  await insertFirstVersion(tx, { documentId: id, projectId, markdown, sha, userId: actor.userId, at, written })
  const byAgent = written ? { by_agent: true as const } : {}
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: design ? 'specs.design_document.created' : 'specs.project_document.created',
    objectType: 'spec_document',
    objectId: id,
    documentId: id,
    ...eventActor(actor),
    data: design
      ? { project_id: projectId, scope: design.scope, repository_id: place?.roots.repositoryId ?? null, default_export_path: design.exportPath === undefined, size_bytes: size, ...byAgent }
      : input.kind === 'skill'
        ? { project_id: projectId, kind: 'skill', from_template: false, size_bytes: size, uploaded: input.markdown !== undefined }
        : input.kind === 'feature'
          ? { project_id: projectId, kind: 'feature', from_template: page?.fromTemplate ?? false, size_bytes: size, ...byAgent }
          : { project_id: projectId, kind: (input as CreateSteeringDocInput).kind, from_template: (input as CreateSteeringDocInput).template !== undefined && starterProjectDoc((input as CreateSteeringDocInput).template!) !== undefined, size_bytes: size, ...byAgent },
    meta: actor.meta,
  })
  return doc
}

/**
 * Where a system design document goes: the repository (the project's first without one; 404 for one that is not the
 * project's), the export path (default `<steering_root>/design-<name>.md`), checked (422 `path_not_allowed`) and
 * free (409 `export_path_taken`).
 */
export async function designPlace(tx: OrgTx, projectId: string, name: string, requested: { exportPath?: string | undefined; repositoryId?: string | null | undefined }, exceptId: string | null): Promise<DesignPlace> {
  const roots = await designRoots(tx, projectId, requested.repositoryId)
  const exportPath = exportPathOf(roots, name, requested.exportPath)
  assertDesignExportPath(exportPath, roots)
  if (await exportPathTaken(tx, projectId, roots, exportPath, exceptId)) throw exportPathTakenError(exportPath)
  return { roots, exportPath }
}

/** The page that a new feature starts with, and whether the project or its organisation wrote the template. */
interface FeaturePage {
  markdown: string
  fromTemplate: boolean
}

/** DPH-2: a feature's page from the project's template, with letters for its ids that no other feature has. The project is locked. */
async function featurePageOf(tx: OrgTx, ctx: SpecsContext, projectId: string, title: string): Promise<FeaturePage> {
  const template = await featureTemplateOf(tx, projectId)
  const { language } = template
  const values = { title, language, ...(usesPrefix(template.markdown) ? { prefix: await freeRulePrefix(tx, { projectId, documentId: null, title }, language) } : {}) }
  // refused before the text is built: a template of many placeholders and a long title would make megabytes
  if (renderedFeatureBytes(template.markdown, values) > MAX_PROJECT_DOC_BYTES) throw limitReached(ctx, 'document_bytes', MAX_PROJECT_DOC_BYTES)
  return { markdown: renderFeatureTemplate(template.markdown, values), fromTemplate: template.of !== 'built_in' }
}

/** Refused before the text is built (DOC-5): a template of many placeholders and a long title would make megabytes. */
function refuseLongTemplate(ctx: SpecsContext, title: string, projectTemplate: string | undefined): void {
  if (projectTemplate !== undefined && renderedTemplateBytes(projectTemplate, { title }) > MAX_PROJECT_DOC_BYTES) {
    throw limitReached(ctx, 'document_bytes', MAX_PROJECT_DOC_BYTES)
  }
}

/** The template of a new document, and the language that the project writes in (LNG-3: of a system design document and a feature that start without a template). */
async function startFrom(tx: OrgTx, ctx: SpecsContext, projectId: string, input: CreateProjectDocInput): Promise<StartFrom> {
  const page = input.kind === 'feature' && input.fullDepth && !input.titleOnly && input.markdown === undefined ? await featurePageOf(tx, ctx, projectId, input.title) : undefined
  const templateType = templateTypeOf(input)
  const projectTemplate = templateType ? await projectTemplateText(tx, projectId, templateType) : undefined
  const isTextGiven = projectTemplate !== undefined || page !== undefined || (input.kind === 'feature' && input.markdown !== undefined)
  const language = (input.kind === 'system_design' || input.kind === 'feature') && !isTextGiven ? (await projectWritingStandard(tx, projectId)).language : undefined
  return { page, projectTemplate, language }
}

/**
 * BIG-2: the text that `createProjectDoc` would start the document with, for a page that is read before somebody makes it. Nothing is
 * locked, and what the document may not be (a name in use, a limit) is said when it is made.
 */
export async function startOfProjectDoc(tx: OrgTx, ctx: SpecsContext, projectId: string, input: CreateProjectDocInput): Promise<string> {
  const feature = input.kind === 'system_design' && input.featureId !== undefined ? await featureForDesign(tx, projectId, input.featureId, null) : undefined
  const from = { ...(await startFrom(tx, ctx, projectId, input)), feature }
  refuseLongTemplate(ctx, input.title, from.projectTemplate)
  return markdownOf(input, new Date(ctx.now()), from)
}

/**
 * Create a project document. 409 `name_taken`, `export_path_taken`; 422 `limit_reached`, `path_not_allowed`; 404 for a project that is
 * gone. BIG-2: with `written`, it holds that text at once, and says that an agent wrote it.
 */
export async function createProjectDoc(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, input: CreateProjectDocInput, written?: WrittenText): Promise<ProjectDocRow> {
  if (chars(input.title) > ctx.limits.maxTitleChars) throw limitReached(ctx, 'title_chars', ctx.limits.maxTitleChars)
  await lockProject(tx, projectId)
  let place: DesignPlace | undefined
  let category: DesignCategoryRef | undefined
  let feature: FeatureOfDesign | undefined
  if (input.kind === 'system_design') {
    if (input.scope === 'category' && input.categoryId === undefined) throw categoryRequired()
    if (input.scope !== 'category' && input.categoryId !== undefined) throw categoryNotAllowed()
    if (input.categoryId !== undefined) category = await categoryForDocument(tx, projectId, input.categoryId)
    if (input.scope === 'feature' && input.featureId === undefined) throw featureRequired()
    if (input.scope !== 'feature' && input.featureId !== undefined) throw featureNotAllowed()
    if (input.featureId !== undefined) feature = await featureForDesign(tx, projectId, input.featureId, null)
    place = await designPlace(tx, projectId, input.name, input, null)
    checkRoom(ctx, await documentCounts(tx, projectId), 1, 'design')
  } else if (input.kind === 'skill') {
    checkRoom(ctx, await documentCounts(tx, projectId), 1, 'skill')
  } else if (input.kind === 'feature') {
    checkRoom(ctx, await documentCounts(tx, projectId), 1, 'feature')
  } else {
    if (await systemDesignExportTaken(tx, projectId, input.name)) throw nameOfDesign(input.name)
    checkRoom(ctx, await documentCounts(tx, projectId), 1)
  }
  const at = new Date(ctx.now())
  const from = { ...(await startFrom(tx, ctx, projectId, input)), category, feature }
  let doc: ProjectDocRow | null
  try {
    doc = await insertProjectDoc(tx, ctx, actor, projectId, input, at, place, from, written)
  } catch (err) {
    // 23505 from 0067's index: two documents of one repository and path (checked above under the project lock)
    if (place && sqlState(err) === '23505') throw exportPathTakenError(place.exportPath)
    throw err
  }
  if (!doc) throw nameTaken(input.name, input.kind)
  // DOC-2.1: a new feature goes last at the top of the feature tree
  if (input.kind === 'feature') {
    await tx.named('specs.project_docs.feature_place')`update spec_documents set position = ${await lastPlace(tx, projectId, doc.id)} where org_id = ${tx.orgId} and id = ${doc.id}`
  }
  // its own links, and those of the project's other documents to it
  await documentsMade(tx, projectId, [doc.id], ctx.now())
  await touchProject(tx, projectId, at)
  // SCP-14: a document that comes with goals
  if (hasGoalDocumentKind(input.kind)) await followGoalsInTx(tx, ctx, eventActor(actor), projectId, at)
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
    select name from spec_documents where project_id = ${projectId} and org_id = ${tx.orgId} and spec_id is null and kind in ('product', 'steering') and name = any(${`{${names.join(',')}}`}::text[])`
  const takenNames = new Set(taken.map((r) => r.name))
  const missing = STARTER_PROJECT_DOCS.filter((d) => !takenNames.has(d.name))
  if (missing.length === 0) return []
  checkRoom(ctx, await documentCounts(tx, projectId), missing.length)
  const at = new Date(ctx.now())
  const templates = await projectTemplateTexts(tx, projectId, missing.map((d) => starterTemplateType(d.name)).filter((t): t is TemplateType => t !== null))
  const created: Array<{ id: string; name: string }> = []
  for (const doc of missing) {
    if (await systemDesignExportTaken(tx, projectId, doc.name)) continue
    const type = starterTemplateType(doc.name)
    const row = await insertProjectDoc(tx, ctx, actor, projectId, { kind: doc.kind, name: doc.name, title: doc.title, template: doc.name }, at, undefined, { projectTemplate: type ? templates.get(type) : undefined })
    if (row) created.push({ id: row.id, name: doc.name })
  }
  if (created.length > 0) {
    await documentsMade(tx, projectId, created.map((doc) => doc.id), ctx.now())
    await touchProject(tx, projectId, at)
    await followGoalsInTx(tx, ctx, eventActor(actor), projectId, at)
  }
  return created.map((doc) => doc.name)
}

export interface UpdateProjectDocInput {
  title?: string
  name?: string
  scope?: DesignScopeName
  categoryId?: string
  featureId?: string
  exportPath?: string
  repositoryId?: string
  from?: { title?: string | undefined; name?: string | undefined } | undefined
}

const notSystemDesign = () => new ApiError('conflict', 'Only a system design document has a scope, an export path and a repository.', { details: { reason: 'not_system_design' } })
const categoryRequired = () => new ApiError('validation_failed', undefined, { details: [{ path: 'categoryId', message: 'is required with the scope category' }] })
const categoryNotAllowed = () => new ApiError('validation_failed', undefined, { details: [{ path: 'categoryId', message: 'is allowed only with the scope category' }] })
const featureRequired = () => new ApiError('validation_failed', undefined, { details: [{ path: 'featureId', message: 'is required with the scope feature' }] })
const featureNotAllowed = () => new ApiError('validation_failed', undefined, { details: [{ path: 'featureId', message: 'is allowed only with the scope feature' }] })

/** The feature that a document becomes the design of: one of the project that is there (422 `invalid_target` else), without a design yet (409). */
async function featureForDesign(tx: OrgTx, projectId: string, featureId: string, exceptId: string | null): Promise<FeatureOfDesign> {
  const [feature] = await tx.named('specs.project_docs.feature_of_design')<FeatureOfDesign & { designId: string | null }>`
    select f.id, f.name, d.id as "designId" from spec_documents f
    left join spec_documents d on d.org_id = f.org_id and d.design_feature_id = f.id and d.deleted_at is null and d.id is distinct from ${exceptId}::uuid
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.id = ${featureId} and f.kind = 'feature' and f.deleted_at is null and f.retired_at is null`
  if (!feature) throw new ApiError('invalid_target', 'featureId is not a feature of this project.', { details: { reason: 'not_feature_document' } })
  if (feature.designId) throw new ApiError('conflict', 'This feature has a design already.', { details: { reason: 'feature_has_design', documentId: feature.designId } })
  return { id: feature.id, name: feature.name }
}

/**
 * Change a document's title or name, and a system design document's scope, export path or repository. 409
 * `name_taken`, `name_locked` (exported), `export_path_taken`, `export_path_locked` (exported), `conflict` for a
 * spec's document or design fields on another kind; 422 `path_not_allowed`; 404 for a repository not the project's.
 */
export async function updateProjectDoc(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, input: UpdateProjectDocInput): Promise<ProjectDocRow> {
  const doc = await requireProjectDoc(tx, documentId, { lock: true })
  const design = doc.kind === 'system_design'
  if (!design && (input.scope !== undefined || input.categoryId !== undefined || input.featureId !== undefined || input.exportPath !== undefined || input.repositoryId !== undefined)) throw notSystemDesign()
  const others = (['title', 'name'] as const).filter((field) => {
    const was = input.from?.[field]
    return input[field] !== undefined && input[field] !== doc[field] && was !== undefined && was !== (doc[field] ?? '')
  })
  if (others.length > 0)
    throw new ApiError('stale_revision', 'Somebody else named it since.', { details: { reason: 'changed_meanwhile', title: doc.title, name: doc.name, now: Object.fromEntries(others.map((field) => [field, doc[field]])) } })
  const exported = () => documentWasExported(tx, documentId)
  const fields: Array<'name' | 'title' | 'scope' | 'category' | 'feature' | 'export_path' | 'repository'> = []
  if (input.name !== undefined && input.name !== doc.name) {
    if (await exported()) throw new ApiError('name_locked')
    if (!design && doc.kind !== 'skill' && doc.kind !== 'feature' && (await systemDesignExportTaken(tx, doc.projectId, input.name))) throw nameOfDesign(input.name)
    fields.push('name')
  }
  if (input.title !== undefined && input.title !== doc.title) {
    if (chars(input.title) > ctx.limits.maxTitleChars) throw limitReached(ctx, 'title_chars', ctx.limits.maxTitleChars)
    fields.push('title')
  }
  if (input.scope !== undefined && input.scope !== (doc.designScope ?? 'overview')) fields.push('scope')
  // DOC-3: a `category` document's category; another scope has none
  const scopeNext = input.scope ?? doc.designScope ?? 'overview'
  let categoryNext = scopeNext === 'category' ? doc.designCategoryId : null
  // MAP-4: a `feature` document's feature; another scope has none
  let featureNext = scopeNext === 'feature' ? doc.designFeatureId : null
  if (design) {
    if (input.categoryId !== undefined) {
      if (scopeNext !== 'category') throw categoryNotAllowed()
      categoryNext = (await categoryForDocument(tx, doc.projectId, input.categoryId)).id
    } else if (fields.includes('scope') && scopeNext === 'category') throw categoryRequired()
    if (categoryNext !== doc.designCategoryId) fields.push('category')
    if (input.featureId !== undefined) {
      if (scopeNext !== 'feature') throw featureNotAllowed()
      featureNext = (await featureForDesign(tx, doc.projectId, input.featureId, documentId)).id
    } else if (fields.includes('scope') && scopeNext === 'feature') throw featureRequired()
    if (featureNext !== doc.designFeatureId) fields.push('feature')
  }
  const currentPath = design ? (doc.exportPath ?? defaultDesignExportPath(DEFAULT_STEERING_ROOT, doc.name ?? '')) : null
  let place: DesignPlace | null = null
  const repositoryChanged = input.repositoryId !== undefined && input.repositoryId !== doc.repositoryId
  if (design && (repositoryChanged || (input.exportPath !== undefined && input.exportPath !== currentPath))) {
    if (await exported()) throw new ApiError('export_path_locked')
    place = await designPlace(tx, doc.projectId, input.name ?? doc.name ?? '', { exportPath: input.exportPath ?? currentPath ?? undefined, repositoryId: repositoryChanged ? input.repositoryId : doc.repositoryId }, documentId)
    if (place.exportPath !== currentPath) fields.push('export_path')
    if (place.roots.repositoryId !== doc.repositoryId) fields.push('repository')
  }
  if (fields.length === 0) return doc
  const at = new Date(ctx.now())
  const next = {
    name: fields.includes('name') ? input.name! : doc.name,
    formerNames: fields.includes('name') ? formerNames(doc.formerNames, doc.name, input.name!) : doc.formerNames,
    title: fields.includes('title') ? input.title! : doc.title,
    scope: fields.includes('scope') ? input.scope! : doc.designScope,
    categoryId: design ? categoryNext : null,
    featureId: design ? featureNext : null,
    exportPath: place ? place.exportPath : doc.exportPath,
    repositoryId: place ? place.roots.repositoryId : doc.repositoryId,
  }
  let rows: ProjectDocRow[]
  try {
    rows = await tx.named('specs.project_docs.update')<ProjectDocRow>`
      update spec_documents set name = ${next.name}, former_names = ${namesArray(next.formerNames)}::text[], title = ${next.title}, design_scope = ${next.scope}, design_category_id = ${next.categoryId}, design_feature_id = ${next.featureId}, export_path = ${next.exportPath}, repository_id = ${next.repositoryId}, updated_at = ${at}
      where id = ${documentId} and org_id = ${tx.orgId}
      returning ${PROJECT_DOC_COLUMNS(tx)}`
  } catch (err) {
    // 23505: a unique index refused the name or the export path (the request's transaction ends with this error)
    if (sqlState(err) === '23505') throw place && !fields.includes('name') ? exportPathTakenError(place.exportPath) : nameTaken(input.name ?? '', doc.kind)
    throw err
  }
  if (fields.includes('name') && doc.name !== null) await lastCalled(tx, doc.projectId, documentId, doc.kind as ProjectLevelDocKind, doc.name)
  const moved = fields.includes('export_path') || fields.includes('repository')
  await recordSpecsEvent(tx, ctx, {
    projectId: doc.projectId,
    verb: design ? 'specs.design_document.updated' : 'specs.project_document.renamed',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...eventActor(actor),
    data: design ? { project_id: doc.projectId, fields } : { project_id: doc.projectId, kind: doc.kind as ProjectDocKindName | 'skill' | 'feature', fields: fields as Array<'name' | 'title'> },
    meta: actor.meta,
  })
  if (moved && place) {
    await recordSpecsEvent(tx, ctx, {
      projectId: doc.projectId,
      verb: 'specs.design_document.export_path_changed',
      objectType: 'spec_document',
      objectId: documentId,
      documentId,
      ...eventActor(actor),
      data: { project_id: doc.projectId, repository_id: place.roots.repositoryId, repository_changed: fields.includes('repository') },
      meta: actor.meta,
    })
    // its own links are relative to its file, and the project's links to the old file are no longer to it
    await documentLeft(tx, documentId)
    await documentAtPath(tx, doc.projectId, place.exportPath, documentId)
    await rebuildDocumentLinks(tx, documentId, { force: true })
  }
  // another name is another file, and the links to the one before lead here too
  else if (fields.includes('name')) await documentArrived(tx, doc.projectId, documentId)
  if (doc.kind === 'feature' && fullDepthOf(tx.orgId)) await renameItsDesign(tx, ctx, actor, doc, next)
  await touchProject(tx, doc.projectId, at)
  return rows[0] as ProjectDocRow
}

/** The live design of a feature. */
export async function designOf(tx: OrgTx, featureId: string): Promise<Pick<ProjectDocRow, 'id' | 'name' | 'title'> | null> {
  const [design] = await tx.named('specs.project_docs.design_of')<Pick<ProjectDocRow, 'id' | 'name' | 'title'>>`
    select id, name, title from spec_documents where org_id = ${tx.orgId} and design_feature_id = ${featureId} and deleted_at is null`
  return design ?? null
}

/** DGN-5: the design of a feature is called as the feature is, until somebody gives it a name of its own. The name of a file that was exported stays. */
async function renameItsDesign(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, was: ProjectDocRow, now: Pick<ProjectDocRow, 'name' | 'title'>): Promise<void> {
  const design = await designOf(tx, was.id)
  if (!design) return
  const isNamed = now.name !== was.name && isNamedAfter(design.name, was.name) && !(await documentWasExported(tx, design.id))
  const name = isNamed ? (await freeDesignNames(tx, was.projectId, now.name!, design.id))[0] : undefined
  const title = now.title !== was.title && design.title === was.title ? now.title : undefined
  if (name === undefined && title === undefined) return
  await updateProjectDoc(tx, ctx, actor, design.id, { ...(name === undefined ? {} : { name }), ...(title === undefined ? {} : { title }) })
}

/**
 * Soft-delete a document: it answers 404 from then on, its name stays taken, and `specs.purge` removes it after 30 days. Until then
 * `deleted-documents.ts` lists it and brings it back.
 * DGN-5: the design of a feature goes with it, at the same moment, by which `restoreDocument` knows it again.
 * `skillOf` (SSK-1's delete route): only a skill of that project is deleted; any other document answers 404. A
 * project's writing-rules skill (SSK-2) is never deleted: 409 `skill_protected`.
 */
export async function deleteProjectDoc(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, opts: { skillOf?: string } = {}): Promise<{ projectId: string }> {
  const doc = await requireProjectDoc(tx, documentId, { lock: true })
  if (opts.skillOf !== undefined && (doc.kind !== 'skill' || doc.projectId !== opts.skillOf)) throw new ApiError('not_found')
  refuseProtectedSkill(doc.skillSource)
  const at = new Date(ctx.now())
  await tx.named('specs.project_docs.delete')`update spec_documents set deleted_at = ${at}, updated_at = ${at} where id = ${documentId} and org_id = ${tx.orgId}`
  // DOC-2.1: a deleted feature's sub-features move up to its parent
  if (doc.kind === 'feature') await liftChildren(tx, documentId, { remember: true })
  // SCP-1: the demands its rules answer are open again
  if (doc.kind === 'feature') await followDeletedDocuments(tx, ctx, eventActor(actor), { documentId }, true)
  const itsDesign = doc.kind === 'feature' && fullDepthOf(tx.orgId) ? await designOf(tx, documentId) : null
  if (itsDesign) await deleteProjectDoc(tx, { ...ctx, now: () => at.getTime() }, actor, itsDesign.id)
  const design = doc.kind === 'system_design'
  await recordSpecsEvent(tx, ctx, {
    projectId: doc.projectId,
    verb: design ? 'specs.design_document.deleted' : 'specs.project_document.deleted',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...eventActor(actor),
    data: design ? { project_id: doc.projectId, scope: doc.designScope ?? 'overview' } : { project_id: doc.projectId, kind: doc.kind as ProjectDocKindName | 'skill' | 'feature' },
    meta: actor.meta,
  })
  await documentLeft(tx, documentId)
  // Open editors of the document are closed (their access is checked again and the document is gone)
  await notifyRightsChanged(tx, doc.projectId)
  await touchProject(tx, doc.projectId, at)
  // SCP-14: its goals go with it
  if (hasGoalDocumentKind(doc.kind)) await followGoalsInTx(tx, ctx, eventActor(actor), doc.projectId, at)
  return { projectId: doc.projectId }
}

/**
 * LRN-5: a deleted skill is there again, with its text, its versions and its name, which stayed taken; 404 once it is purged. Only what a
 * proposal of **Improve our skills** deleted comes back this way: no page has a list of deleted skills.
 */
export async function undeleteSkill(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, documentId: string): Promise<void> {
  await lockProject(tx, projectId)
  checkRoom(ctx, await documentCounts(tx, projectId), 1, 'skill')
  const at = new Date(ctx.now())
  const rows = await tx.named('specs.project_docs.undelete')`
    update spec_documents set deleted_at = null, updated_at = ${at} where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${documentId} and kind = 'skill' and deleted_at is not null returning id`
  if (rows.length === 0) throw new ApiError('not_found')
  await documentArrived(tx, projectId, documentId)
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.project_document.restored',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...eventActor(actor),
    data: { project_id: projectId, kind: 'skill' },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, projectId)
  await touchProject(tx, projectId, at)
}

// ---- handlers ----

/** What is done with a deleted document is in deleted-documents.ts, a change of a document's name and fields in name-in-text.ts. */
type R = Omit<typeof SPECS_PROJECT_DOCS_ROUTES, 'specs.projectDocs.listDeleted' | 'specs.projectDocs.restore' | 'specs.projectDocs.update'>

function logCreated(ctx: RequestContext, doc: SpecDocumentRow, template: boolean): void {
  if (doc.kind === 'system_design') ctx.log.info('System design document created', { event: 'specs.design_document.created', project_id: doc.projectId, document_id: doc.id })
  else ctx.log.info('Project document created', { event: 'specs.project_document.created', project_id: doc.projectId, document_id: doc.id, kind: doc.kind, from_template: template })
}

export function projectDocHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.projectDocs.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const rows = await listProjectDocs(orgScope(ctx).tx, params.projectId, query.kind, { retired: query.retired === 'include', called: query.called, shown: query.shown })
        return { items: rows.map(projectDocSummary) }
      },
    },

    'specs.projectDocs.create': {
      authz: { action: 'specs.spec.create', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: SPEC_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const fullDepth = body.kind === 'feature' && fullDepthOn(deps.flags, params.orgId, actor.userId)
        const doc = await createProjectDoc(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, fullDepth ? { ...body, fullDepth } : body)
        logCreated(ctx, doc, 'template' in body && body.template !== undefined)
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
