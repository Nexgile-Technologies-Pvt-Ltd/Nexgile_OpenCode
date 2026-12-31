/**
 * What a person may do in one project of Studio (ORG-1, docs/agents/project-members.md). `decide()` asks it after the role in the
 * organisation allowed the action, so a right on a project never gives more than the role does.
 *
 * A project that is for everybody works by the role alone, and is managed by whoever its members page says, and by Owners and Admins. In a
 * project of some people only their own right counts, for Owners and Admins too. For everybody else it is not there (404).
 *
 * A project of a unit (ORG-3, docs/agents/units.md) that is for everybody is for everybody in the unit: what they may do there is their right
 * in the unit, or their own right on the project when that is more. Owners and Admins manage it.
 *
 * The binder makes each route below `/studio/projects/:projectId` one about that project (`studioProjectOf`), so none can forget to ask. What
 * a query finds is limited by the policy `project_access` of the database besides (migration 0445).
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_PROJECT_RIGHTS, studioRightAllows, type OrgRole, type StudioProjectAccessKind, type StudioProjectRight } from '@nexgile/platform-client'
import type { Action } from './actions.ts'
import { memberAllows, type Standing } from './policy.ts'

export const STUDIO_PROJECT = 'studio_project'

/** 403 `project_right`: the role would allow it, the right on the project does not. */
export const NO_PROJECT_RIGHT = 'You may not do this in this project. Whoever manages the project can give you the right to.'

export interface StudioProjectGrant {
  access: StudioProjectAccessKind
  may: StudioProjectRight
}

/** The project that a route is about by its path. */
export function studioProjectOf(route: { path: string }, params: unknown): { type: typeof STUDIO_PROJECT; id: string; orgId: string } | null {
  if (!route.path.includes('/studio/projects/:projectId')) return null
  const { orgId, projectId } = params as { orgId: string; projectId: string }
  return { type: STUDIO_PROJECT, id: projectId, orgId }
}

/** What `studio_project_rights` says of a person and a project (1 to 4, or none), and their role in the organisation, come to. Null: the project is shut to them. */
export function grantOf({ access, inUnit }: { access: StudioProjectAccessKind; inUnit: boolean }, right: number | null, who: OrgRole | Standing): StudioProjectGrant | null {
  const own = right === null ? null : STUDIO_PROJECT_RIGHTS[right - 1]!
  if (access === 'people' || inUnit) return own && { access, may: own }
  return { access, may: own === 'manage' || memberAllows(who, 'studio.people.manage') ? 'manage' : 'release' }
}

/** The person's right on the project in the organisation of `tx`, or null: there is no such project for them. `userId` null: a token that acts for nobody. */
export async function studioProjectGrant(tx: OrgTx, projectId: string, userId: string | null, who: OrgRole | Standing): Promise<StudioProjectGrant | null> {
  const [row] = await tx.named('authz.studio_project')<{ access: StudioProjectAccessKind; inUnit: boolean; may: number | null }>`
    select access, in_unit as "inUnit", may::int as may from studio_project_grant(${projectId}::uuid, ${userId}::uuid)`
  return row ? grantOf(row, row.may, who) : null
}

/** Somebody in one project: their place in the organisation, and what they may do in the project. Null: it is shut to them. */
export interface ProjectStanding extends Standing {
  studioProject: StudioProjectGrant | null
}

/** Whether their role and their right on the project allow it, as `decide()` asks for a route. */
export const allowsInProject = (one: ProjectStanding, action: Action): boolean => memberAllows(one, action) && one.studioProject !== null && studioRightAllows(one.studioProject, action)
