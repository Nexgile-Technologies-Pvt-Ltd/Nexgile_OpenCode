/**
 * Giving, changing and taking a role on a part of a project (SGN-7, docs/specs/areas.md).
 *
 * - The project's Owners and Admins do it, for a member of the organisation (422 `not_org_member`) who has no role on the whole
 *   project (409 `project_member`: that role would win, so the part would only look like a limit). A role on the whole project
 *   given later takes the part away (`putMember`).
 * - The project must be private (409 `project_open`): where the whole organisation reads everything, a part takes nothing away.
 *   One that is opened later keeps its parts; they count again once it is private.
 * - An area is a live feature of the project (422 `validation_failed` names the others). A programme has none.
 * - Each change is told to the open editors of the project (`notifyRightsChanged`), which close within seconds for somebody
 *   who lost the document, and is in the project's activity and the audit log with ids and counts.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_AREA_LIMITS, type PutSpecAreaMemberBody, type SpecAreaMember } from '@nexgile/platform-client'
import { type Standing, standingOfRow } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { managesProjects } from '../authz.ts'
import { refuseChangedSince } from '../changed-since.ts'
import { notifyRightsChanged } from '../collab/rights.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { countAreaMembers, deleteAreaMember, listAreaMembers, liveFeatures, readAreaMember, writeAreaMember } from './store.ts'

interface AreaProject {
  id: string
  isOpen: boolean
}

/** The live project, locked against a change of its members at the same time, but not against the versions and pages that others write meanwhile. */
async function requireAreaProject(tx: OrgTx, projectId: string, lock: boolean): Promise<AreaProject> {
  const rows = await tx.named('specs.areas.project')<{ id: string; visibility: string; kind: string }>`
    select id, visibility, kind from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and archived_at is null ${lock ? tx.fragment`for no key update` : tx.fragment``}`
  const project = rows[0]
  if (project?.kind !== 'project') throw new ApiError('not_found')
  return { id: project.id, isOpen: project.visibility === 'organisation' }
}

export async function areaMembers(tx: OrgTx, projectId: string): Promise<{ items: SpecAreaMember[]; isOpen: boolean }> {
  const project = await requireAreaProject(tx, projectId, false)
  return { items: await listAreaMembers(tx, projectId), isOpen: project.isOpen }
}

export async function putAreaMember(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, userId: string, input: PutSpecAreaMemberBody): Promise<SpecAreaMember> {
  const project = await requireAreaProject(tx, projectId, true)
  if (project.isOpen) throw new ApiError('project_open')
  const [person] = await tx.named('specs.areas.person')<{ who: Standing; isMember: boolean }>`
    select ${standingOfRow(tx)} as who, exists (select 1 from spec_project_members pm where pm.org_id = m.org_id and pm.project_id = ${projectId} and pm.user_id = m.user_id) as "isMember"
    from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId}`
  if (!person) throw new ApiError('not_org_member')
  if (person.isMember || managesProjects(person.who)) throw new ApiError('project_member')
  const live = await liveFeatures(tx, projectId, input.documentIds)
  const missing = input.documentIds.flatMap((id, i) => (live.has(id) ? [] : [{ path: `body.documentIds.${i}`, message: 'is not a feature of this project' }]))
  if (missing.length > 0) throw new ApiError('validation_failed', undefined, { details: missing })

  const before = await readAreaMember(tx, projectId, userId)
  refuseChangedSince(input.expectedUpdatedAt, before?.updatedAt)
  if (before && before.role === input.role && sameSet(before.areas.map((a) => a.documentId), input.documentIds)) return before
  if (!before && (await countAreaMembers(tx, projectId)) >= SPECS_AREA_LIMITS.membersPerProject) throw limitReached(ctx, 'area_members_per_project', SPECS_AREA_LIMITS.membersPerProject)
  await writeAreaMember(tx, { projectId, userId, role: input.role, documentIds: input.documentIds, by: actor.userId, at: new Date(ctx.now()) })
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.area_member.changed',
    objectType: 'user',
    objectId: userId,
    ...eventActor(actor),
    data: { project_id: projectId, role: input.role, areas: input.documentIds.length, added: !before },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, projectId)
  return (await readAreaMember(tx, projectId, userId)) as SpecAreaMember
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id))

/** False when the person had no role on a part. */
export async function removeAreaMember(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, userId: string): Promise<boolean> {
  if (!(await deleteAreaMember(tx, projectId, userId))) return false
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.area_member.removed',
    objectType: 'user',
    objectId: userId,
    ...eventActor(actor),
    data: { project_id: projectId },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, projectId)
  return true
}
