/**
 * RPO-16: who may read and change what is said about features of several projects. A comparison shows words of each of its
 * projects, so everything here needs all of them: a project that a person may not read makes it 404, or leaves it out of a
 * list. An answer counts for everyone, so it takes a role that edits documents on at least one of the projects.
 */
import type { OrgTx } from '@nexgile/db'
import type { ComparedProject, OrgRole } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { allowedSpecsActions, viewableProjectCondition, type SpecsProjectRef } from '../authz.ts'
import { orgRoleOf } from '../programmes/store.ts'

export const COMPARE_SYSTEMS_FLAG = 'specs.compare_systems'

export interface SystemOf extends ComparedProject {
  /** Whether the person may edit documents there. */
  edits: boolean
  /** Whether the person manages it, and so may stop its agent jobs. */
  manages: boolean
}

/** The live projects with these ids that the person may read, by their id. */
export async function readableSystems(tx: OrgTx, userId: string, ids: readonly string[]): Promise<Map<string, SystemOf>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.comparisons.projects')<ComparedProject & { visibility: 'private' | 'organisation'; kind: SpecsProjectRef['kind'] }>`
    select id, key, left(name, 200) as name, visibility, kind from spec_projects
    where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set(ids)])}::uuid[]) and kind = 'project' and archived_at is null`
  const out = new Map<string, SystemOf>()
  for (const { visibility, kind, ...project } of rows) {
    const { allowed } = await allowedSpecsActions(tx, { userId }, { id: project.id, orgId: tx.orgId, visibility, ...(kind ? { kind } : {}) })
    if (allowed.includes('document.read')) out.set(project.id, { ...project, edits: allowed.includes('document.edit'), manages: allowed.includes('project.manage') })
  }
  return out
}

/** These projects in this order; 404 when the person may not read one of them. */
export async function requireSystems(tx: OrgTx, userId: string, ids: readonly string[]): Promise<SystemOf[]> {
  const readable = await readableSystems(tx, userId, ids)
  return ids.map((id) => {
    const system = readable.get(id)
    if (!system) throw new ApiError('not_found')
    return system
  })
}

export const mayChange = (systems: readonly SystemOf[]): boolean => systems.some((s) => s.edits)

export function requireChange(systems: readonly SystemOf[]): void {
  if (!mayChange(systems)) throw new ApiError('forbidden', 'This takes a role that edits the documents of at least one of these projects.')
}

/** Who reads comparisons: the person with their role in the organisation. */
export interface ComparisonReader {
  userId: string
  orgRole: OrgRole
}
export const readerOf = async (tx: OrgTx, userId: string): Promise<ComparisonReader> => ({ userId, orgRole: await orgRoleOf(tx, userId) })

/**
 * The condition that the person may read each project that a comparison (`c`) has a feature of, archived ones too: what the
 * agent wrote may quote them.
 */
export function readableComparison(tx: OrgTx, { userId, orgRole }: ComparisonReader) {
  return tx.fragment`c.org_id = ${tx.orgId} and not exists (
    select 1 from feature_comparison_features f
      join spec_documents d on d.org_id = f.org_id and d.id = f.document_id
      join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
      left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    where f.org_id = c.org_id and f.comparison_id = c.id and not coalesce(${viewableProjectCondition(tx, orgRole)}, false))`
}
