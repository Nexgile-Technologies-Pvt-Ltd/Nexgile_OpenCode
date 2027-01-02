/**
 * MAP-4: how features work inside (docs/specs/features.md#how-a-feature-works-inside): which finished specs the design of a feature, or
 * of a part or piece of the system, has not taken in yet, and what became of each (`spec_design_updates`).
 *
 * A spec counts for a design when it is finished, live, and has a design that somebody wrote: a spec whose design still holds the hints it
 * started with decided nothing. It is **in** the design when the agent read it for its latest finish and nothing of that waits as a
 * suggestion any more. What no job read is in when somebody changed the design's text after the finish: they may have done it by hand.
 *
 * While nothing of a feature is built, its design is as new as the requirements it was proposed from (newer-page.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { FeatureDesign, FeatureDesignState } from '@nexgile/platform-client'
import { FEATURE_DESIGN_LIMITS } from '@nexgile/platform-client'
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { newDesignDocMarkdown } from '@nexgile/spec-model/project-docs'
import { designTemplateType } from '@nexgile/spec-model/templates'
import { hasOwnText } from '@nexgile/spec-model/starter-text'
import type { SpecType } from '@nexgile/spec-model/types'
import { uuidArray } from '../work-items/rules.ts'
import { valuesElsewhere } from '../still-says.ts'
import { updateOf } from '../features.ts'
import { IS_ITS_RETIREMENT } from '../retirement/store.ts'
import { isStarterText, starterTexts } from '../starter-text.ts'
import { projectTemplateText } from '../templates.ts'
import { textWrittenAt } from '../version-text-at.ts'
import { newerPages } from './newer-page.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export const DESIGN_UPDATE_KIND = 'design_update'

/** Bytes of a spec's design under which it may still be the text it started with. */
const STARTER_BYTES = 16_384
/** Finished specs that one question reads, the newest. */
const SPECS_MAX = 2000

export interface DesignDocument {
  id: string
  projectId: string
  name: string
  title: string
  scope: 'feature' | 'service' | 'module'
  markdown: string
  revision: number
  lock: string
  exportPath: string | null
  repositoryId: string | null
  featureId: string | null
}

const DESIGN_COLUMNS = (tx: OrgTx) => tx.fragment`
  d.id, d.project_id as "projectId", d.name, d.title, d.design_scope as scope, d.markdown, d.revision::float8 as revision, d.lock, d.export_path as "exportPath", d.repository_id as "repositoryId", d.design_feature_id as "featureId"`

/** A live design that finished specs bring up to date: of a feature the product still has, or of a part or piece as it is today. */
export async function readDesign(tx: OrgTx, documentId: string): Promise<DesignDocument | null> {
  const [design] = await tx.named('specs.feature_designs.design')<DesignDocument>`
    select ${DESIGN_COLUMNS(tx)} from spec_documents d
    left join spec_documents f on f.org_id = d.org_id and f.id = d.design_feature_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.kind = 'system_design' and d.deleted_at is null and d.retired_at is null and d.code_release_id is null
      and (d.design_scope in ('service', 'module') or (d.design_scope = 'feature' and f.deleted_at is null and f.retired_at is null and f.id is not null))`
  return design ?? null
}

/** Whether nobody has written in the design yet. */
export async function isUnwritten(tx: OrgTx, design: Pick<DesignDocument, 'projectId' | 'scope' | 'title' | 'markdown'>): Promise<boolean> {
  return isStarter(design, await projectTemplateText(tx, design.projectId, designTemplateType(design.scope)!))
}

function isStarter(design: Pick<DesignDocument, 'scope' | 'title' | 'markdown'>, projectTemplate: string | undefined): boolean {
  const starters = SPEC_LANGUAGES.map((language) => newDesignDocMarkdown(design.scope, design.title, { language }))
  if (projectTemplate !== undefined) starters.push(newDesignDocMarkdown(design.scope, design.title, { projectTemplate }))
  return !hasOwnText(design.markdown, starters)
}

/** The designs of features of one project that nobody has written in yet. */
async function unwrittenOf(tx: OrgTx, projectId: string, designs: ReadonlyArray<{ id: string; title: string; markdown: string }>): Promise<ReadonlySet<string>> {
  if (designs.length === 0) return new Set()
  const own = await projectTemplateText(tx, projectId, designTemplateType('feature')!)
  return new Set(designs.flatMap((d) => (isStarter({ ...d, scope: 'feature' }, own) ? [d.id] : [])))
}

interface UpdateRow {
  updateState: 'queued' | 'started' | 'not_updated' | null
  updateReason: string | null
  updateJobId: string | null
  updateAt: Date | null
  jobStatus: string | null
  jobError: string | null
  jobSuggestions: number | null
  jobFinishedAt: Date | null
}

export interface FinishedSpecRow extends UpdateRow {
  /** The design document it is for; null for a feature without one. */
  designId: string | null
  featureId: string | null
  specId: string
  slug: string
  title: string
  finishedAt: Date
  finish: number
  /** Suggestions of its job that nobody decided yet. */
  waiting: number
  /** Whether the design's text changed after the finish. */
  isChangedSince: boolean
}

interface FinishedSpecRead extends FinishedSpecRow {
  projectId: string
  type: SpecType
  documentTitle: string
  /** Only of a text that is short enough to be the one it started with. */
  shortText: string | null
}

/**
 * The finished specs of features, or those that an update of the design was queued for, the newest finish first. Those without a design
 * that somebody wrote are left out.
 */
export async function finishedSpecs(tx: OrgTx, of: { projectId: string; featureId?: string | undefined } | { designIds: readonly string[] }): Promise<FinishedSpecRow[]> {
  // Each table of the project is read once: joined directly, PostgreSQL went through all of its designs again for each spec and each feature it
  // changes (12 s with 1,000 designs) while its statistics did not know rows that were just written (BIG-1).
  const pairs =
    'designIds' in of
      ? tx.fragment`
          pairs as materialized (
            select d.id as design_id, d.design_feature_id as feature_id, p.spec_id from spec_documents d
            join lateral (
              select l.spec_id from spec_feature_links l where l.org_id = d.org_id and l.document_id = d.design_feature_id
              union select q.spec_id from spec_design_updates q where q.org_id = d.org_id and q.document_id = d.id) p on true
            where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(of.designIds)}::uuid[]))`
      : tx.fragment`
          changed as materialized (
            select l.document_id, l.spec_id from spec_feature_links l
            where l.org_id = ${tx.orgId} and l.project_id = ${of.projectId} and (${of.featureId ?? null}::uuid is null or l.document_id = ${of.featureId ?? null}::uuid)),
          designs as materialized (
            select d.id, d.design_feature_id from spec_documents d
            where d.org_id = ${tx.orgId} and d.design_feature_id = any(array(select document_id from changed)) and d.deleted_at is null),
          pairs as materialized (select d.id as design_id, l.document_id as feature_id, l.spec_id from changed l left join designs d on d.design_feature_id = l.document_id)`
  const rows = await tx.named('specs.feature_designs.finished_specs')<FinishedSpecRead>`
    with ${pairs},
    finished as materialized (
      select p.design_id, p.feature_id, s.id, s.org_id, s.slug, s.title, s.project_id, s.type, s.finished_at, s.finish_count
      from pairs p join specs s on s.org_id = ${tx.orgId} and s.id = p.spec_id and s.deleted_at is null and s.finished_at is not null)
    select s.design_id as "designId", s.feature_id as "featureId", s.id as "specId", s.slug, s.title, s.project_id as "projectId", s.type, s.finished_at as "finishedAt", s.finish_count as finish,
           t.title as "documentTitle", case when t.size_bytes < ${STARTER_BYTES} then t.markdown end as "shortText",
           u.state as "updateState", u.reason as "updateReason", u.job_id as "updateJobId", u.at as "updateAt",
           j.status as "jobStatus", j.error_code as "jobError", j.suggestion_count as "jobSuggestions", j.finished_at as "jobFinishedAt",
           coalesce(w.waiting, 0)::int as waiting,
           coalesce(d.updated_at > s.finished_at and d.markdown_sha256 is distinct from (
             select v.markdown_sha256 from spec_document_versions v where v.org_id = d.org_id and v.document_id = d.id and ${textWrittenAt(tx, tx.fragment`v`)} <= s.finished_at order by v.created_at desc, v.id desc limit 1), false) as "isChangedSince"
    from finished s
    join spec_documents t on t.org_id = s.org_id and t.spec_id = s.id and t.kind = 'design' and t.deleted_at is null
    left join spec_documents d on d.org_id = s.org_id and d.id = s.design_id
    left join spec_design_updates u on u.org_id = s.org_id and u.spec_id = s.id and u.document_id = s.design_id and u.finish = s.finish_count
    left join agent_jobs j on j.org_id = u.org_id and j.id = u.job_id
    left join lateral (
      select count(*) as waiting from spec_suggestions g where g.org_id = u.org_id and g.document_id = u.document_id and g.status = 'pending' and g.source = 'agent' and g.source_ref->>'agentRunId' = u.job_id::text) w on true
    where s.feature_id is null or not ${IS_ITS_RETIREMENT(tx, tx.fragment`s.feature_id`, tx.fragment`s.id`)}
    order by s.finished_at desc, s.id desc
    limit ${SPECS_MAX}`
  const out: FinishedSpecRow[] = []
  // a spec that changes several features is looked at once
  const written = new Map<string, boolean>()
  const isStart = starterTexts(tx)
  for (const { projectId, type, documentTitle, shortText, ...row } of rows) {
    let own = written.get(row.specId)
    if (own === undefined) written.set(row.specId, (own = shortText === null || !(await isStart('design', { projectId, title: documentTitle, type, markdown: shortText }))))
    if (own) out.push(row)
  }
  return out
}

const isRunning = (row: UpdateRow) => row.updateState === 'queued' || (row.updateState === 'started' && row.jobStatus !== null && !['succeeded', 'failed', 'canceled', 'refused'].includes(row.jobStatus))
/** The agent read the spec for its latest finish; the row of a job is kept for a year, the update for as long as both documents. */
const isRead = (row: UpdateRow) => row.updateState === 'started' && (row.jobStatus === null || row.jobStatus === 'succeeded')

/** The spec's design is not in the design it is for, and nobody works on it. */
export const isBehind = (row: FinishedSpecRow): boolean => row.designId !== null && !isRunning(row) && !isRead(row) && !row.isChangedSince
/** What an update of the design reads: what is not in it, what waits as a suggestion, and what is queued. */
export const isNotIn = (row: FinishedSpecRow): boolean => (isRead(row) ? row.waiting > 0 : isRunning(row) || !row.isChangedSince)

/**
 * The finished specs whose design stands in the lasting design of every feature they change, so nothing has to name them beside it: the
 * agent read them and people decided about each suggestion, or somebody wrote it in by hand.
 */
export async function specsTakenIn(tx: OrgTx, projectId: string): Promise<ReadonlySet<string>> {
  const rows = await finishedSpecs(tx, { projectId })
  if (!rows.some((row) => row.designId !== null)) return new Set()
  const short = await tx.named('specs.feature_designs.short')<{ id: string; title: string; markdown: string }>`
    select id, title, markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'system_design' and design_scope = 'feature' and deleted_at is null and size_bytes < ${STARTER_BYTES}`
  const unwritten = await unwrittenOf(tx, projectId, short)
  // of a feature without a design it is in none
  const isOpen = (row: FinishedSpecRow) => isNotIn(row) || unwritten.has(row.designId!)
  const open = new Set(rows.filter(isOpen).map((row) => row.specId))
  return new Set(rows.flatMap((row) => (open.has(row.specId) ? [] : [row.specId])))
}

interface FeatureRow {
  featureId: string
  featureName: string
  featureTitle: string
  designId: string | null
  name: string | null
  title: string | null
  changedAt: Date | null
  /** Only while the design may be the text it started with. */
  shortText: string | null
  suggestions: number
  hasJob: boolean
}

/** How the live features of a project, or one of them, work inside: the design of each and how new it is. */
export async function featureDesigns(tx: OrgTx, projectId: string, featureId?: string): Promise<FeatureDesign[]> {
  const features = await tx.named('specs.feature_designs.features')<FeatureRow>`
    select f.id as "featureId", f.name as "featureName", f.title as "featureTitle", d.id as "designId", d.name, d.title, d.updated_at as "changedAt", case when d.size_bytes < ${STARTER_BYTES} then d.markdown end as "shortText",
           (select count(*)::int from spec_suggestions g where g.org_id = d.org_id and g.document_id = d.id and g.status = 'pending' and g.source = 'agent') as suggestions,
           exists (select 1 from agent_jobs j where j.org_id = d.org_id and j.document_id = d.id and j.kind = ${DESIGN_UPDATE_KIND} and j.status not in ('succeeded', 'failed', 'canceled', 'refused')) as "hasJob"
    from spec_documents f
    -- the one of each feature by its index: right after an import, before PostgreSQL counted the rows, it read every document for each feature
    left join lateral (select i.id, i.org_id, i.name, i.title, i.updated_at, i.size_bytes, i.markdown from spec_documents i where i.org_id = f.org_id and i.design_feature_id = f.id and i.deleted_at is null offset 0) d on true
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.kind = 'feature' and f.deleted_at is null and f.retired_at is null
      and (${featureId ?? null}::uuid is null or f.id = ${featureId ?? null}::uuid)
    order by ${nameOrder(tx, tx.fragment`f.title`)}, f.id`
  if (features.length === 0) return []
  const specs = Map.groupBy(await finishedSpecs(tx, { projectId, featureId }), (row) => row.featureId)
  // only a design that is newer than every finished spec would be said to be up to date
  const old = new Map((await valuesElsewhere(tx, projectId, features.filter((f) => f.designId !== null).map((f) => f.featureId))).flatMap(({ rule, was, now, places }) => places.filter((p) => p.on === 'design').map((p) => [p.id, { rule: rule.name, was, now }] as const)))
  const unwritten = await unwrittenOf(tx, projectId, features.flatMap((f) => (f.designId !== null && f.shortText !== null ? [{ id: f.designId, title: f.title!, markdown: f.shortText }] : [])))
  const newer = new Map((await newerPages(tx, projectId, { featureId })).map((page) => [page.featureId, page.since]))
  const out: FeatureDesign[] = []
  for (const f of features) {
    const own = specs.get(f.featureId) ?? []
    const isEmpty = f.designId !== null && unwritten.has(f.designId)
    // what nobody wrote yet lacks all of them; it is no alert but a first text to write
    const behind = isEmpty ? [] : own.filter(isBehind)
    const pageChangedAt = isEmpty ? undefined : newer.get(f.featureId)
    const state: FeatureDesignState =
      f.designId === null ? 'none'
      : f.hasJob || own.some(isRunning) ? 'running'
      : isEmpty && f.suggestions === 0 ? 'empty'
      : behind.length > 0 || pageChangedAt ? 'behind'
      : f.suggestions > 0 ? 'suggested'
      : 'up_to_date'
    out.push({
      featureId: f.featureId,
      featureName: f.featureName,
      featureTitle: f.featureTitle,
      design: f.designId === null ? null : { documentId: f.designId, name: f.name!, title: f.title!, changedAt: f.changedAt!.toISOString() },
      state,
      behind: behind.slice(0, FEATURE_DESIGN_LIMITS.behind).map((row) => ({ specId: row.specId, slug: row.slug, title: row.title, finishedAt: row.finishedAt.toISOString(), update: updateOf(row) })),
      behindCount: behind.length,
      pageChangedAt: pageChangedAt?.toISOString() ?? null,
      suggestions: f.suggestions,
      finishedSpecs: own.length,
      oldValue: (f.designId !== null && old.get(f.designId)) || null,
    })
  }
  return out
}

// ── what a finish does ──────────────────────────────────────────────────────

/** The live designs of parts and pieces that the design of a spec links to, names with `#`, or describes in a block of the same name. */
export async function touchedDesigns(tx: OrgTx, specId: string, limit: number): Promise<string[]> {
  const rows = await tx.named('specs.feature_designs.touched')<{ id: string; title: string; markdown: string; projectId: string; scope: 'service' | 'module' }>`
    with design as (select id, org_id, project_id from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and kind = 'design' and deleted_at is null),
    named as (
      select lower(c.name) as key from design t join spec_design_components c on c.org_id = t.org_id and c.document_id = t.id
      union select lower(split_part(split_part(l.href, '/design/components/', 2), '?', 1)) from design t join spec_document_links l on l.org_id = t.org_id and l.document_id = t.id where l.href like '%/design/components/%')
    select d.id, d.title, d.markdown, d.project_id as "projectId", d.design_scope as scope
    from design t join spec_documents d on d.org_id = t.org_id and d.project_id = t.project_id and d.kind = 'system_design' and d.design_scope in ('service', 'module') and d.deleted_at is null and d.retired_at is null and d.code_release_id is null
    where exists (select 1 from spec_document_links l where l.org_id = t.org_id and l.document_id = t.id and l.target_document_id = d.id)
      or exists (select 1 from spec_design_components c join named n on n.key = c.name_key where c.org_id = d.org_id and c.document_id = d.id)
    order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id`
  const out: string[] = []
  for (const row of rows) {
    if (out.length >= limit) break
    // a design that nobody wrote yet has nothing that the spec could change
    if (!(await isUnwritten(tx, row))) out.push(row.id)
  }
  return out
}

/** The designs of the live features that the spec changes. */
export async function designsOfFeatures(tx: OrgTx, specId: string): Promise<string[]> {
  const rows = await tx.named('specs.feature_designs.of_spec')<{ id: string }>`
    select d.id from spec_feature_links l
    join spec_documents f on f.org_id = l.org_id and f.id = l.document_id and f.kind = 'feature' and f.deleted_at is null and f.retired_at is null
    join spec_documents d on d.org_id = f.org_id and d.design_feature_id = f.id and d.deleted_at is null
    where l.org_id = ${tx.orgId} and l.spec_id = ${specId} and not ${IS_ITS_RETIREMENT(tx, tx.fragment`l.document_id`, specId)}
    order by d.id`
  return rows.map((row) => row.id)
}

/** Whether the spec has a design that somebody wrote. */
export async function hasWrittenDesign(tx: OrgTx, specId: string): Promise<boolean> {
  const [doc] = await tx.named('specs.feature_designs.spec_design')<{ projectId: string; title: string; type: SpecType; markdown: string }>`
    select d.project_id as "projectId", d.title, s.type, d.markdown from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.kind = 'design' and d.deleted_at is null`
  return doc !== undefined && !(await isStarterText(tx, 'design', doc))
}

/** An update of the designs waits for its job. */
export async function writeQueued(tx: OrgTx, row: { projectId: string; specId: string; finish: number; designIds: readonly string[]; at: Date }): Promise<void> {
  await tx.named('specs.feature_designs.queued')`
    insert into spec_design_updates (org_id, project_id, spec_id, document_id, finish, state, at)
    select ${tx.orgId}, ${row.projectId}, ${row.specId}, d.id, ${row.finish}, 'queued', ${row.at} from unnest(${uuidArray(row.designIds)}::uuid[]) as d(id)
    on conflict (org_id, spec_id, document_id) do update set finish = excluded.finish, state = 'queued', reason = null, job_id = null, at = excluded.at`
}

/** The agent job reads these specs for the design. */
export async function writeStarted(tx: OrgTx, row: { projectId: string; designId: string; jobId: string; specs: readonly Pick<FinishedSpecRow, 'specId' | 'finish'>[]; at: Date }): Promise<void> {
  if (row.specs.length === 0) return
  await tx.named('specs.feature_designs.started')`
    insert into spec_design_updates (org_id, project_id, spec_id, document_id, finish, state, job_id, at)
    select ${tx.orgId}, ${row.projectId}, s.id, ${row.designId}, s.finish, 'started', ${row.jobId}, ${row.at}
    from jsonb_to_recordset((${{ v: row.specs.map((s) => ({ id: s.specId, finish: s.finish })) }}::jsonb) -> 'v') as s(id uuid, finish int)
    on conflict (org_id, spec_id, document_id) do update set finish = excluded.finish, state = 'started', reason = null, job_id = excluded.job_id, at = excluded.at`
}

/** No job ran for the finish, and why; only while the update still waits for it. */
export async function writeNotUpdated(tx: OrgTx, row: { specId: string; designId: string; finish: number; reason: string; at: Date }): Promise<void> {
  await tx.named('specs.feature_designs.not_updated')`
    update spec_design_updates set state = 'not_updated', reason = ${row.reason}, job_id = null, at = ${row.at}
    where org_id = ${tx.orgId} and spec_id = ${row.specId} and document_id = ${row.designId} and finish = ${row.finish} and state = 'queued'`
}

/** Under a lock: whether the design still waits for this finish of the spec. */
export async function isQueued(tx: OrgTx, row: { specId: string; designId: string; finish: number }): Promise<boolean> {
  const rows = await tx.named('specs.feature_designs.queued_lock')`
    select 1 from spec_design_updates where org_id = ${tx.orgId} and spec_id = ${row.specId} and document_id = ${row.designId} and finish = ${row.finish} and state = 'queued' for update`
  return rows.length > 0
}
