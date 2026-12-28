/**
 * What a release holds (SCP-4 step 6) and what a freeze of it warns about (step 7).
 *
 * `scopeTables` is the start of a statement (`with recursive …`) that gives `scope_specs` (the live specs in scope) and
 * `scope_documents` (their documents, and the project's own ones in scope), so the check before a freeze, the freeze
 * itself and the record beside it all read the same set by the same words:
 *
 * - `project`: every live spec with its documents, and the project documents of `RELEASE_PROJECT_KINDS`;
 * - `features`: the features named with every live feature under them in the tree, and the live specs linked to one of
 *   those features (`spec_feature_links`);
 * - `specs`: the specs named.
 *
 * Knowledge files are sources, not what was agreed, and most have no document: a release does not hold them.
 */
import type { OrgTx } from '@nexgile/db'
import { DEFAULT_RELEASE_POLICY, RELEASE_WARNINGS, ReleasePolicy as ReleasePolicySchema, type ReleaseCheck, type ReleasePolicy, type ReleaseScope, type ReleaseWarning } from '@nexgile/platform-client'
import { flowPhases, isGatedFlow, parseWorkflowState } from '@nexgile/spec-model/flows'
import { ApiError } from '../../http/errors.ts'

/** The project documents a release of the whole project holds: what a download of the project holds. */
export const RELEASE_PROJECT_KINDS = ['product', 'steering', 'system_design', 'skill', 'feature'] as const

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/** `with recursive scope_features …, scope_specs …, scope_documents …` of the scope, now. More tables may follow it. */
export function scopeTables(tx: OrgTx, projectId: string, scope: ReleaseScope) {
  const features = uuidArray(scope.type === 'features' ? scope.featureIds : [])
  const specs = uuidArray(scope.type === 'specs' ? scope.specIds : [])
  return tx.fragment`
    with recursive scope_features as (
      select id from spec_documents
      where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null and id = any(${features}::uuid[])
      union
      select c.id from spec_documents c join scope_features f on c.parent_id = f.id
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.kind = 'feature' and c.spec_id is null and c.deleted_at is null and c.retired_at is null
    ),
    scope_specs as (
      select s.id, s.slug, s.title, s.type, s.workflow, s.finished_at from specs s
      where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
        and (${scope.type === 'project'}::boolean or s.id = any(${specs}::uuid[]) or (${scope.type === 'features'}::boolean and exists (
          select 1 from spec_feature_links l where l.org_id = s.org_id and l.spec_id = s.id and l.document_id in (select id from scope_features))))
    ),
    scope_documents as (
      select d.id, d.spec_id, d.kind, d.name, d.title, d.parent_id, d.position, d.lock, d.export_path, d.revision
      from spec_documents d
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.retired_at is null
        and (d.spec_id in (select id from scope_specs)
          or (d.spec_id is null and ((${scope.type === 'project'}::boolean and d.kind = any(${`{${RELEASE_PROJECT_KINDS.join(',')}}`}::text[])) or d.id in (select id from scope_features))))
    )`
}

/** What the scope of a planned release has to say for a freeze to take a document. */
export interface TakenBy {
  /** A release of the whole project takes it. */
  byProject: boolean
  /** The features of which one is enough: the document itself or one above it; for a document of a spec, those that the spec changes, and all above them. */
  featureIds: string[]
  specIds: string[]
}

/** The scopes that hold the document now: `scopeTables`, asked from the document. */
export async function scopesOfDocument(tx: OrgTx, projectId: string, documentId: string): Promise<TakenBy> {
  const [row] = await tx.named('specs.releases.scopes_of_document')<TakenBy>`
    with recursive asked as (
      select d.id, d.kind, d.spec_id from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = ${documentId} and d.deleted_at is null and d.retired_at is null and s.deleted_at is null
    ),
    above as (
      select f.id, f.parent_id from spec_documents f
      where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.kind = 'feature' and f.spec_id is null and f.deleted_at is null and f.retired_at is null
        and (f.id in (select id from asked) or f.id in (select l.document_id from spec_feature_links l join asked a on l.spec_id = a.spec_id where l.org_id = ${tx.orgId}))
      union
      select f.id, f.parent_id from spec_documents f join above a on f.id = a.parent_id
      where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.kind = 'feature' and f.spec_id is null and f.deleted_at is null and f.retired_at is null
    )
    select exists (select 1 from asked where spec_id is not null or kind = any(${`{${RELEASE_PROJECT_KINDS.join(',')}}`}::text[])) as "byProject",
           coalesce((select array_agg(id::text) from above), '{}') as "featureIds",
           coalesce((select array_agg(spec_id::text) from asked where spec_id is not null), '{}') as "specIds"`
  return row ?? { byProject: false, featureIds: [], specIds: [] }
}

/** The ids a scope names that are not a live spec or feature of the project. */
export async function unknownInScope(tx: OrgTx, projectId: string, scope: ReleaseScope): Promise<string[]> {
  if (scope.type === 'project') return []
  const ids = [...new Set(scope.type === 'specs' ? scope.specIds : scope.featureIds)]
  const rows =
    scope.type === 'specs'
      ? await tx.named('specs.releases.scope_known_specs')<{ id: string }>`
          select id from specs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null and id = any(${uuidArray(ids)}::uuid[])`
      : await tx.named('specs.releases.scope_known_features')<{ id: string }>`
          select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null and id = any(${uuidArray(ids)}::uuid[])`
  const known = new Set(rows.map((r) => r.id))
  return ids.filter((id) => !known.has(id))
}

/** 422 `release_scope_invalid` (`unknown`) when the scope names something the project does not have (any more). */
export async function requireKnownScope(tx: OrgTx, projectId: string, scope: ReleaseScope): Promise<void> {
  const ids = await unknownInScope(tx, projectId, scope)
  if (ids.length > 0) throw new ApiError('release_scope_invalid', undefined, { details: { reason: 'unknown', ids: ids.slice(0, 20) } })
}

/** The scope as it is stored: each id once, in the order given. */
export function cleanScope(scope: ReleaseScope): ReleaseScope {
  if (scope.type === 'features') return { type: 'features', featureIds: [...new Set(scope.featureIds)] }
  if (scope.type === 'specs') return { type: 'specs', specIds: [...new Set(scope.specIds)] }
  return { type: 'project' }
}

/** The policy as stored (a key left out, or a value that does not read, warns). */
export function releasePolicyOf(raw: unknown): ReleasePolicy {
  const given = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: Record<string, unknown> = { ...DEFAULT_RELEASE_POLICY }
  for (const key of RELEASE_WARNINGS) if (given[key] === 'stop') out[key] = 'stop'
  return ReleasePolicySchema.parse(out)
}

export async function readReleasePolicy(tx: OrgTx, projectId: string): Promise<ReleasePolicy> {
  const [row] = await tx.named('specs.releases.policy')<{ policy: unknown }>`select release_policy as policy from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return releasePolicyOf(row?.policy)
}

/** A spec's phases that take an approval, each with whether it has it; none for a Quick spec, whose phases take none. Pure. */
export function phasesOf(workflow: unknown): Array<{ phase: string; approved: boolean }> {
  const state = parseWorkflowState(workflow)
  if (!state || !isGatedFlow(state.flow)) return []
  return flowPhases(state.flow).map((phase) => ({ phase, approved: state.approvals[phase] !== undefined }))
}

export type WarningCounts = Record<ReleaseWarning, number>

/** The warnings that stop a freeze by the policy. Pure. */
export function blockedBy(policy: ReleasePolicy, counts: WarningCounts): ReleaseWarning[] {
  return RELEASE_WARNINGS.filter((w) => policy[w] === 'stop' && counts[w] > 0)
}

/** 409 `release_blocked` when the policy stops a freeze with these counts. */
export function refuseBlocked(policy: ReleasePolicy, counts: WarningCounts): void {
  const by = blockedBy(policy, counts)
  if (by.length > 0) throw new ApiError('release_blocked', undefined, { details: { blockedBy: by, ...Object.fromEntries(by.map((w) => [w, counts[w]])) } })
}

/** What the scope holds now, and what a freeze of it would warn about or be stopped by. The texts are looked at by `checkRelease`. */
export async function checkScope(tx: OrgTx, projectId: string, scope: ReleaseScope): Promise<Omit<ReleaseCheck, 'secrets'>> {
  await requireKnownScope(tx, projectId, scope)
  const [row] = await tx.named('specs.releases.check')<{ documents: number; specs: number; pendingSuggestions: number; openPoints: number; workflows: unknown[] | null }>`
    ${scopeTables(tx, projectId, scope)}
    select (select count(*)::int from scope_documents) as documents,
           (select count(*)::int from scope_specs) as specs,
           (select count(*)::int from spec_suggestions g where g.org_id = ${tx.orgId} and g.status = 'pending' and g.document_id in (select id from scope_documents)) as "pendingSuggestions",
           (select count(*)::int from spec_comment_threads t where t.org_id = ${tx.orgId} and t.status = 'open' and t.document_id in (select id from scope_documents)) as "openPoints",
           (select jsonb_agg(workflow) from scope_specs) as workflows`
  const unapprovedPhases = (row?.workflows ?? []).reduce<number>((n, w) => n + phasesOf(w).filter((p) => !p.approved).length, 0)
  const counts = { pendingSuggestions: row?.pendingSuggestions ?? 0, openPoints: row?.openPoints ?? 0, unapprovedPhases }
  return { documents: row?.documents ?? 0, specs: row?.specs ?? 0, ...counts, blockedBy: blockedBy(await readReleasePolicy(tx, projectId), counts) }
}
