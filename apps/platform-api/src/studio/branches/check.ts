/**
 * What a protected branch refuses (BLD-8, docs/agents/branches.md): every change by somebody who may not release the project, whichever way it
 * comes. It is asked together with the locks, in the one place that makes each version of a project (`nextVersion` in ../projects/service.ts) and
 * wherever something of a project changes without one. So the pages, the canvas, the API, the assistant and a commit from outside are all held.
 *
 * Whoever asks holds the project's row, and so does whoever protects it: it holds for every change that comes after it.
 */
import type { OrgTx } from '@nexgile/db'
import type {  StudioBranchProtected, StudioProjectAccessKind } from '@nexgile/platform-client'
import { standingOfRow } from '../../authz/own-roles.ts'
import { type Standing } from '../../authz/policy.ts'
import { allowsInProject, grantOf } from '../../authz/studio-project.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseLocked, type LocksEnv } from '../locks/check.ts'
import { ownBranch } from './store.ts'

/** Whether this person may release the project now: their role or their right as an approver, and their right on the project. */
export async function mayReleaseProject(tx: OrgTx, projectId: string, userId: string | null): Promise<boolean> {
  if (userId === null) return false
  const [row] = await tx.named('studio.branches.may_release')<{ who: Standing; access: StudioProjectAccessKind; inUnit: boolean; may: number | null }>`
    select ${standingOfRow(tx)} as who, g.access, g.in_unit as "inUnit", g.may::int as may from memberships m cross join lateral studio_project_grant(${projectId}::uuid, m.user_id) g
    where m.org_id = ${tx.orgId} and m.user_id = ${userId} and (m.ends_at is null or m.ends_at > now())`
  return row !== undefined && allowsInProject({ ...row.who, studioProject: grantOf(row, row.may, row.who) }, 'studio.release.approve')
}

/** Whose change it is; null: somebody whom nobody knows, through Git. */
export interface ChangedBy {
  userId: string | null
  /** Who looked at this change of somebody else, and decided that it comes in: a commit that waited at a protected branch. */
  decidedBy?: string | null
}

/**
 * 409 `protected` when the branch is protected and neither of them may release the project. A note on a picture is in no release, so whoever
 * may change the project writes one here too: `files` are those that would change.
 */
export async function refuseProtected(tx: OrgTx, projectId: string, { userId, decidedBy = null }: ChangedBy, files: readonly string[] | null = null): Promise<void> {
  if (files !== null && files.every((path) => path.startsWith('notes/'))) return
  const branch = await ownBranch(tx, projectId)
  if (!branch?.isProtected || (await mayReleaseProject(tx, projectId, userId)) || (await mayReleaseProject(tx, projectId, decidedBy))) return
  const details: StudioBranchProtected = { reason: 'protected', branch: branch.name }
  throw new ApiError('conflict', `The branch "${branch.name}" is protected: only those who may release the project change it. Make a branch from it, and change that one.`, { details })
}

/** Before every change of a project: what somebody locked, and whether its branch is protected. */
export async function refuseChange(env: LocksEnv, tx: OrgTx, by: ChangedBy, projectId: string, what: Parameters<typeof refuseLocked>[3]): Promise<void> {
  await refuseLocked(env, tx, projectId, what)
  await refuseProtected(tx, projectId, by, typeof what === 'string' ? null : what)
}

/** What such a refusal says, for whoever catches it. */
export function protectedOf(err: unknown): StudioBranchProtected | null {
  if (!(err instanceof ApiError) || err.code !== 'conflict') return null
  const details = err.details as Partial<StudioBranchProtected> | undefined
  return details?.reason === 'protected' ? (details as StudioBranchProtected) : null
}
