/**
 * Document templates (DOC-5): a spec project's own starting text for each kind of document, and the organisation's
 * templates that a project created afterwards copies. Rows of `spec_templates` (migration 0085): `project_id` set for
 * a project's template, null for the organisation's. A type without a row is the code's built-in text
 * (`@nexgile/spec-model/templates` `builtInTemplate`); Reset to built-in deletes the row.
 *
 * - New documents read the project's template of their type: a spec's documents (`createSpec`), the starter product
 *   and steering documents and system design documents (`project-docs.ts`), and a work item made without a purpose
 *   (`createWorkItem`, every client: the API, MCP, Ask the agent; not one made from a task line). A work item
 *   template holds at most a description section's 16 KB.
 * - Who: every project member reads a project's templates (`specs.document.read`); project admins and owners
 *   (`specs.project.manage`, organisation owners and admins act as at least project admins) change and reset them.
 *   Every organisation member reads the organisation's templates (`org.read`); owners and admins change them
 *   (`org.update`).
 * - Each change is recorded: a project's with `recordSpecsEvent` (`specs.template.updated|reset`, and
 *   `specs.template.copied` when a new project copies the organisation's), an organisation's in the audit log
 *   (`specs.org_template.updated|reset`). Ids, the type and sizes only, never the text.
 *
 * GRN-9: the project's writing standard for requirements documents (`specs.writingStandard.get|put`): stable IDs or
 * numbered ones, and the Terminology and Behaviour and rules sections of the built-in requirements template. It is
 * `spec_projects.settings.requirementsStandard` (no migration: a reader fills a missing key with its default, as
 * SPC-12's `prSync` does). A new spec's requirements (`createSpec`), the built-in requirements template this tab shows,
 * and the guide of the agent's Draft and Refine jobs follow it. Saving it is `specs.project.manage`, recorded as
 * `specs.writing_standard.updated` (what changed; nothing written in a document).
 *
 * DPH-2: the template of a feature's page (`feature`, behind `specs.full_depth`). Which text counts is looked up when a
 * page is made ({@link featureTemplateOf}): the project's own, else the organisation's, else ours in the project's
 * language. So a new project copies no text of this type, and an organisation's text also reaches the projects it had
 * before. A page that was made is never changed by a template.
 */
import type { OrgTx } from '@nexgile/db'
import { WORK_ITEM_LIMITS, type SPECS_TEMPLATE_ROUTES, type TemplateDetail, type TemplateSummary, type TemplateTypeName, type PutWritingStandardBody, type WritingStandard } from '@nexgile/platform-client'
import { builtInFeatureTemplate, FEATURE_TEMPLATE_MAX_BYTES } from '@nexgile/spec-model/feature-template'
import { builtInTemplate, MAX_TEMPLATE_BYTES, templateGroup, TEMPLATE_TYPES, type TemplateType } from '@nexgile/spec-model/templates'
import { DEFAULT_SPEC_LANGUAGE, isSpecLanguage, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { DEFAULT_REQUIREMENTS_STANDARD, REQUIREMENT_ID_STYLES, type RequirementsStandard } from '@nexgile/spec-model/requirement-ids'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { requireUnchanged } from '../http/unchanged.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { FULL_DEPTH_FLAG, fullDepthOn } from './full-depth.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from './http.ts'
import { getProject, type SpecsChangeActor, type SpecsContext } from './store.ts'

export interface TemplateRow {
  id: string
  projectId: string | null
  type: TemplateType
  markdown: string
  updatedBy: string | null
  updatedAt: Date
}

const TEMPLATE_COLUMNS = (tx: OrgTx) =>
  tx.fragment`id, project_id as "projectId", template_type as "type", markdown, updated_by as "updatedBy", updated_at as "updatedAt"`

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const utf8Bytes = (text: string) => Buffer.byteLength(text, 'utf8')

/** The rows of a project's templates, or of the organisation's (`projectId` null). */
async function templateRows(tx: OrgTx, projectId: string | null): Promise<TemplateRow[]> {
  return projectId === null
    ? tx.named('specs.templates.org_list')<TemplateRow>`select ${TEMPLATE_COLUMNS(tx)} from spec_templates where org_id = ${tx.orgId} and project_id is null`
    : tx.named('specs.templates.list')<TemplateRow>`select ${TEMPLATE_COLUMNS(tx)} from spec_templates where org_id = ${tx.orgId} and project_id = ${projectId}`
}

async function templateRow(tx: OrgTx, projectId: string | null, type: TemplateType): Promise<TemplateRow | null> {
  const rows =
    projectId === null
      ? await tx.named('specs.templates.org_get')<TemplateRow>`
          select ${TEMPLATE_COLUMNS(tx)} from spec_templates where org_id = ${tx.orgId} and project_id is null and template_type = ${type}`
      : await tx.named('specs.templates.get')<TemplateRow>`
          select ${TEMPLATE_COLUMNS(tx)} from spec_templates where org_id = ${tx.orgId} and project_id = ${projectId} and template_type = ${type}`
  return rows[0] ?? null
}

/**
 * The text a new document of this type starts from in the project: its own template, or undefined when it has none
 * (the caller then writes the built-in text, byte for byte as before DOC-5).
 */
export async function projectTemplateText(tx: OrgTx, projectId: string, type: TemplateType): Promise<string | undefined> {
  return (await templateRow(tx, projectId, type))?.markdown
}

/** The project's own templates of these types, by type (types without one are absent). */
export async function projectTemplateTexts(tx: OrgTx, projectId: string, types: readonly TemplateType[]): Promise<Map<TemplateType, string>> {
  if (types.length === 0) return new Map()
  const rows = await tx.named('specs.templates.texts')<{ type: TemplateType; markdown: string }>`
    select template_type as "type", markdown from spec_templates
    where org_id = ${tx.orgId} and project_id = ${projectId} and template_type = any(${`{${types.join(',')}}`}::text[])`
  return new Map(rows.map((r) => [r.type, r.markdown]))
}

/** DPH-2: the text of a feature's page that the project or its organisation wrote, the project's first; null when neither did. */
export async function writtenFeatureTemplate(tx: OrgTx, projectId: string): Promise<{ markdown: string; of: 'project' | 'organisation' } | null> {
  const [row] = await tx.named('specs.templates.feature')<{ markdown: string; own: boolean }>`
    select markdown, project_id is not null as own from spec_templates
    where org_id = ${tx.orgId} and template_type = 'feature' and (project_id = ${projectId} or project_id is null)
    order by project_id nulls last limit 1`
  return row ? { markdown: row.markdown, of: row.own ? 'project' : 'organisation' } : null
}

export interface FeatureTemplate {
  markdown: string
  /** Whose text it is; `built_in` is ours. */
  of: 'project' | 'organisation' | 'built_in'
  /** The language of the project's documents. */
  language: SpecLanguage
}

/** DPH-2: what a new feature page of the project starts with. */
export async function featureTemplateOf(tx: OrgTx, projectId: string): Promise<FeatureTemplate> {
  const { language } = await projectWritingStandard(tx, projectId)
  return { ...((await writtenFeatureTemplate(tx, projectId)) ?? { markdown: builtInFeatureTemplate(language), of: 'built_in' as const }), language }
}

function summaryOf(type: TemplateType, row: TemplateRow | undefined | null): TemplateSummary {
  return { type, group: templateGroup(type), customised: !!row, updatedAt: row ? row.updatedAt.toISOString() : null, updatedBy: row?.updatedBy ?? null }
}

/**
 * A template with its text; a project's built-in requirements templates follow its writing standard (GRN-9), and so do
 * the tasks that cite them (RPL-2). Each spec, system design and feature template is in the standard's language (LNG-3).
 */
function detailOf(type: TemplateType, row: TemplateRow | null, standard?: RequirementsStandard, organisation?: string): TemplateDetail {
  const builtIn = organisation ?? builtInTemplate(type, standard)
  return { ...summaryOf(type, row), markdown: row ? row.markdown : builtIn, builtIn, ...(organisation !== undefined ? { fromOrganisation: true as const } : {}) }
}

/** The answer for one type of a project (its row given), with what stands there without a text of its own. */
async function projectDetailOf(tx: OrgTx, projectId: string, type: TemplateType, row: TemplateRow | null): Promise<TemplateDetail> {
  const standard = followsStandard(type) ? await projectWritingStandard(tx, projectId) : undefined
  // DPH-2: an organisation's page of a feature stands in each project that has none of its own
  const organisation = type === 'feature' ? (await templateRow(tx, null, type))?.markdown : undefined
  return detailOf(type, row, standard, organisation)
}

/** Whether the project's writing standard changes the built-in text of a type. */
const followsStandard = (type: TemplateType) => type.startsWith('spec-') || type.startsWith('system-design-') || type === 'feature'

/**
 * Every type, in the catalogue's order, with whether the project (or the organisation) has its own text. The page of a
 * feature only with `fullDepth` (DPH-2): a page of the web app that was loaded before does not know the type.
 */
export async function listTemplates(tx: OrgTx, projectId: string | null, fullDepth = false): Promise<TemplateSummary[]> {
  const rows = new Map((await templateRows(tx, projectId)).map((r) => [r.type, r]))
  return TEMPLATE_TYPES.filter((type) => type !== 'feature' || fullDepth).map((type) => summaryOf(type, rows.get(type)))
}

export async function getTemplate(tx: OrgTx, projectId: string | null, type: TemplateType): Promise<TemplateDetail> {
  const row = await templateRow(tx, projectId, type)
  return projectId === null ? detailOf(type, row) : projectDetailOf(tx, projectId, type, row)
}

// ---- GRN-9: the writing standard ----

/** The standard with its language (LNG-3), which a project that never chose one has as English. */
export type SavedStandard = RequirementsStandard & { language: SpecLanguage; sourceRequired?: true }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The standard `spec_projects.settings` holds: each key missing or not of its kind is its default. */
export function writingStandardOf(settings: unknown): SavedStandard {
  const saved = isObject(settings) && isObject(settings.requirementsStandard) ? settings.requirementsStandard : {}
  const ids = saved.requirementIds
  const flag = (key: 'terminology' | 'behaviourRules') => (typeof saved[key] === 'boolean' ? (saved[key] as boolean) : DEFAULT_REQUIREMENTS_STANDARD[key])
  return {
    requirementIds: (REQUIREMENT_ID_STYLES as readonly unknown[]).includes(ids) ? (ids as RequirementsStandard['requirementIds']) : DEFAULT_REQUIREMENTS_STANDARD.requirementIds,
    terminology: flag('terminology'),
    behaviourRules: flag('behaviourRules'),
    language: isSpecLanguage(saved.language) ? saved.language : DEFAULT_SPEC_LANGUAGE,
    // TRC-7: only when it is on, so that a page loaded before it reads the answer
    ...(saved.sourceRequired === true ? { sourceRequired: true as const } : {}),
  }
}

/** A live project's settings row (locked with `forUpdate`), or null. */
async function projectSettings(tx: OrgTx, projectId: string, forUpdate = false): Promise<{ settings: unknown } | null> {
  const rows = forUpdate
    ? await tx.named('specs.writing_standard.lock')<{ settings: unknown }>`
        select settings from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null for no key update`
    : await tx.named('specs.writing_standard.read')<{ settings: unknown }>`
        select settings from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null`
  return rows[0] ?? null
}

/** The project's writing standard (the default for a project that never saved one, or that is gone). */
export async function projectWritingStandard(tx: OrgTx, projectId: string): Promise<SavedStandard> {
  return writingStandardOf((await projectSettings(tx, projectId))?.settings)
}

const STANDARD_KEYS = ['requirementIds', 'terminology', 'behaviourRules', 'language', 'sourceRequired'] as const
/** Each key as the event's data names it. */
const EVENT_KEYS = { requirementIds: 'requirement_ids', terminology: 'terminology', behaviourRules: 'behaviour_rules', language: 'language', sourceRequired: 'source_required' } as const satisfies Record<(typeof STANDARD_KEYS)[number], string>

/**
 * Save the project's writing standard (404 for a project that is gone). Nothing is written or recorded when nothing
 * changed; documents already written keep their IDs, their sections and their language. A body without a `language`
 * (a page loaded before LNG-3) or without `sourceRequired` (before TRC-7) keeps the one saved.
 */
export async function putWritingStandard(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: PutWritingStandardBody): Promise<WritingStandard> {
  const row = await projectSettings(tx, projectId, true)
  if (!row) throw new ApiError('not_found')
  const current = writingStandardOf(row.settings)
  requireUnchanged<WritingStandard>(body.expected, current)
  const { requirementIds, terminology, behaviourRules } = body
  const value: SavedStandard = { requirementIds, terminology, behaviourRules, language: body.language ?? current.language, ...((body.sourceRequired ?? current.sourceRequired) ? { sourceRequired: true } : {}) }
  const changed = STANDARD_KEYS.filter((k) => value[k] !== current[k])
  if (changed.length === 0) return current
  const at = new Date(ctx.now())
  await tx.named('specs.writing_standard.update')`
    update spec_projects set settings = jsonb_set(settings, '{requirementsStandard}', ${JSON.stringify(value)}::text::jsonb), updated_at = greatest(updated_at, ${at})
    where id = ${projectId} and org_id = ${tx.orgId}`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.writing_standard.updated',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: {
      project_id: projectId,
      changed: changed.map((k) => EVENT_KEYS[k]),
      requirement_ids: value.requirementIds,
      terminology: value.terminology,
      behaviour_rules: value.behaviourRules,
      language: value.language,
      source_required: value.sourceRequired === true,
    },
    meta: actor.meta,
  })
  return value
}

/** The largest template of a type: a work item's description section holds 16 KB, a feature's page 32 KB, every other template 256 KB. */
export function templateByteLimit(type: TemplateType): number {
  if (type === 'feature') return FEATURE_TEMPLATE_MAX_BYTES
  return type === 'work-item' ? WORK_ITEM_LIMITS.sectionBytes : MAX_TEMPLATE_BYTES
}

function checkSize(ctx: SpecsContext, type: TemplateType, markdown: string): number {
  const size = utf8Bytes(markdown)
  const max = templateByteLimit(type)
  if (size > max) {
    ctx.onLimit?.('template_bytes')
    throw new ApiError('limit_reached', `The limit template_bytes (${max}) is reached.`, { details: { limit: 'template_bytes', max } })
  }
  return size
}

/** A live project of the organisation (locked), or 404: an archived project's templates do not change. */
async function requireProject(tx: OrgTx, projectId: string): Promise<void> {
  if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
}

/** When the text that stands was saved, null for the built-in one; until the transaction ends nobody else saves this template or takes it back. */
async function heldSavedAt(tx: OrgTx, projectId: string | null, type: TemplateType): Promise<string | null> {
  // also of a template that nobody saved yet
  await tx.named('specs.templates.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec-template:${tx.orgId}:${projectId ?? ''}:${type}`}, 0))`
  const [row] = await tx.named('specs.templates.saved_at')<{ updatedAt: Date }>`
    select updated_at as "updatedAt" from spec_templates
    where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid and template_type = ${type} for update`
  return row?.updatedAt.toISOString() ?? null
}

/** Insert or replace a template's text; returns the row. `from`: when the text that was changed was saved (`PutTemplateBody.updatedAt`). */
async function upsert(tx: OrgTx, projectId: string | null, type: TemplateType, markdown: string, userId: string, at: Date, from?: string | null): Promise<TemplateRow> {
  if (from !== undefined) requireUnchanged({ updatedAt: from }, { updatedAt: await heldSavedAt(tx, projectId, type) })
  const sha = sha256Hex(markdown)
  const rows =
    projectId === null
      ? await tx.named('specs.templates.org_upsert')<TemplateRow>`
          insert into spec_templates (id, org_id, project_id, template_type, markdown, markdown_sha256, updated_by, created_at, updated_at)
          values (${Bun.randomUUIDv7()}, ${tx.orgId}, null, ${type}, ${markdown}, ${sha}, ${userId}, ${at}, ${at})
          on conflict (org_id, template_type) where project_id is null
          do update set markdown = excluded.markdown, markdown_sha256 = excluded.markdown_sha256, updated_by = excluded.updated_by, updated_at = excluded.updated_at
          returning ${TEMPLATE_COLUMNS(tx)}`
      : await tx.named('specs.templates.upsert')<TemplateRow>`
          insert into spec_templates (id, org_id, project_id, template_type, markdown, markdown_sha256, updated_by, created_at, updated_at)
          values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${projectId}, ${type}, ${markdown}, ${sha}, ${userId}, ${at}, ${at})
          on conflict (org_id, project_id, template_type) where project_id is not null
          do update set markdown = excluded.markdown, markdown_sha256 = excluded.markdown_sha256, updated_by = excluded.updated_by, updated_at = excluded.updated_at
          returning ${TEMPLATE_COLUMNS(tx)}`
  return rows[0] as TemplateRow
}

/** Save a project's template of a type. 422 `limit_reached` (`template_bytes`); 404 for a project that is gone. */
export async function putProjectTemplate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, type: TemplateType, markdown: string, from?: string | null): Promise<TemplateDetail> {
  const size = checkSize(ctx, type, markdown)
  await requireProject(tx, projectId)
  const row = await upsert(tx, projectId, type, markdown, actor.userId, new Date(ctx.now()), from)
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.template.updated',
    objectType: 'spec_template',
    objectId: row.id,
    ...eventActor(actor),
    data: { project_id: projectId, template_type: type, size_bytes: size },
    meta: actor.meta,
  })
  return projectDetailOf(tx, projectId, type, row)
}

/** Another text than the one the person took back stands there (`ResetTemplateQuery.updatedAt`): it stays, and they are told. */
async function requireSeen(tx: OrgTx, projectId: string | null, type: TemplateType, seen: string | undefined): Promise<void> {
  if (seen === undefined) return
  const updatedAt = await heldSavedAt(tx, projectId, type)
  if (updatedAt !== null) requireUnchanged({ updatedAt: seen }, { updatedAt })
}

/** Reset a project's template of a type to the built-in text (its row is deleted). Nothing happens when it has none. */
export async function resetProjectTemplate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, type: TemplateType, seen?: string): Promise<boolean> {
  await requireProject(tx, projectId)
  await requireSeen(tx, projectId, type, seen)
  const rows = await tx.named('specs.templates.reset')<{ id: string }>`
    delete from spec_templates where org_id = ${tx.orgId} and project_id = ${projectId} and template_type = ${type} returning id`
  const row = rows[0]
  if (!row) return false
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.template.reset',
    objectType: 'spec_template',
    objectId: row.id,
    ...eventActor(actor),
    data: { project_id: projectId, template_type: type },
    meta: actor.meta,
  })
  return true
}

/** Save an organisation template of a type (owners and admins). 422 `limit_reached` (`template_bytes`). */
export async function putOrgTemplate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, type: TemplateType, markdown: string, from?: string | null): Promise<TemplateDetail> {
  const size = checkSize(ctx, type, markdown)
  const row = await upsert(tx, null, type, markdown, actor.userId, new Date(ctx.now()), from)
  await ctx.audit.record(
    {
      action: 'specs.org_template.updated',
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'organization', id: tx.orgId },
      outcome: 'success',
      details: { template_type: type, size_bytes: size },
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
  return detailOf(type, row)
}

/** Reset an organisation template to the built-in text. Projects that copied it keep their copy. */
export async function resetOrgTemplate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, type: TemplateType, seen?: string): Promise<boolean> {
  await requireSeen(tx, null, type, seen)
  const rows = await tx.named('specs.templates.org_reset')<{ id: string }>`
    delete from spec_templates where org_id = ${tx.orgId} and project_id is null and template_type = ${type} returning id`
  if (rows.length === 0) return false
  await ctx.audit.record(
    {
      action: 'specs.org_template.reset',
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'organization', id: tx.orgId },
      outcome: 'success',
      details: { template_type: type },
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
  return true
}

/**
 * Copy the organisation's templates into a new project (`createProject` calls it in its transaction): each becomes
 * the project's own, which its admins may change or reset; later changes to the organisation's leave it as it is.
 * Returns how many were copied. The page of a feature is not copied (DPH-2): the project finds the organisation's.
 */
export async function copyOrgTemplates(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, at: Date): Promise<number> {
  const org = await tx.named('specs.templates.org_texts')<{ type: TemplateType; markdown: string; sha: string }>`
    select template_type as "type", markdown, markdown_sha256 as sha from spec_templates where org_id = ${tx.orgId} and project_id is null and template_type <> 'feature' order by template_type`
  for (const t of org) {
    await tx.named('specs.templates.copy')`
      insert into spec_templates (id, org_id, project_id, template_type, markdown, markdown_sha256, updated_by, created_at, updated_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${projectId}, ${t.type}, ${t.markdown}, ${t.sha}, ${actor.userId}, ${at}, ${at})`
  }
  if (org.length > 0) {
    await recordSpecsEvent(tx, ctx, {
      projectId,
      verb: 'specs.template.copied',
      objectType: 'spec_project',
      objectId: projectId,
      ...eventActor(actor),
      data: { project_id: projectId, count: org.length },
      meta: actor.meta,
    })
  }
  return org.length
}

// ---- handlers ----

type R = typeof SPECS_TEMPLATE_ROUTES

export function templateHandlers(deps: AppDeps): Handlers<R> {
  const fullDepth = (ctx: RequestContext, orgId: string) => fullDepthOn(deps.flags, orgId, ctx.principal.kind === 'user' ? ctx.principal.userId : null)
  /** The type of the address; 403 for the page of a feature while its switch is off. */
  const typeOf = (ctx: RequestContext, { orgId, type }: { orgId: string; type: TemplateTypeName }): TemplateType => {
    if (type === 'feature' && !fullDepth(ctx, orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: FULL_DEPTH_FLAG } })
    return type
  }
  return {
    'specs.templates.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: await listTemplates(orgScope(ctx).tx, params.projectId, fullDepth(ctx, params.orgId)) }
      },
    },

    'specs.templates.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return getTemplate(orgScope(ctx).tx, params.projectId, typeOf(ctx, params))
      },
    },

    'specs.templates.put': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const detail = await putProjectTemplate(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, typeOf(ctx, params), body.markdown, body.updatedAt)
        ctx.log.info('Project template saved', { event: 'specs.template.updated', project_id: params.projectId, template_type: params.type })
        return detail
      },
    },

    'specs.templates.reset': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const reset = await resetProjectTemplate(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, typeOf(ctx, params), query.updatedAt)
        if (reset) ctx.log.info('Project template reset', { event: 'specs.template.reset', project_id: params.projectId, template_type: params.type })
        return undefined
      },
    },

    'specs.writingStandard.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const row = await projectSettings(orgScope(ctx).tx, params.projectId)
        if (!row) throw new ApiError('not_found')
        return writingStandardOf(row.settings)
      },
    },

    'specs.writingStandard.put': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const saved = await putWritingStandard(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body)
        ctx.log.info('Writing standard saved', { event: 'specs.writing_standard.updated', project_id: params.projectId, requirement_ids: saved.requirementIds })
        return saved
      },
    },

    'specs.orgTemplates.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: await listTemplates(orgScope(ctx).tx, null, fullDepth(ctx, params.orgId)) }
      },
    },

    'specs.orgTemplates.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return getTemplate(orgScope(ctx).tx, null, typeOf(ctx, params))
      },
    },

    'specs.orgTemplates.put': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const detail = await putOrgTemplate(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), typeOf(ctx, params), body.markdown, body.updatedAt)
        ctx.log.info('Organisation template saved', { event: 'specs.org_template.updated', template_type: params.type })
        return detail
      },
    },

    'specs.orgTemplates.reset': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const reset = await resetOrgTemplate(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), typeOf(ctx, params), query.updatedAt)
        if (reset) ctx.log.info('Organisation template reset', { event: 'specs.org_template.reset', template_type: params.type })
        return undefined
      },
    },
  }
}
