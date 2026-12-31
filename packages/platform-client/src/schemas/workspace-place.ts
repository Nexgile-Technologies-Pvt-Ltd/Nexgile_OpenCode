/**
 * What somebody is in a workspace, and what they may do there (CTL-3, docs/cloud/roles.md#in-a-workspace).
 *
 * A place in a workspace is a row of its access list: its owner, an editor, or a viewer, who only looks. Work there needs the place AND the right
 * of the organisation (`cowork.…`, rights.ts), so a right never gives more than the place does:
 *
 * - whoever is an Editor, an Admin or an Owner of the organisation has all of these rights: the place alone decides, as it did before there were own roles;
 * - an organisation's Viewer without an own role is a viewer in every workspace, whatever the list says, but in their own one, which is theirs as before;
 * - a Viewer with an own role has the rights of their own roles in a workspace, no more, also in one that they own. Without any right for work in a workspace, they look.
 *
 * Server, gateway, runner and web app ask `mayThere(place, right)`, never for the name of a place.
 */
import type { MemberStanding } from './roles.ts'
import { memberAllows } from './roles.ts'
import { COWORK_RIGHTS, type CoworkRight } from './rights.ts'
import type { WorkspaceAccessLevel, WorkspaceRole } from './workspaces.ts'

export interface PersonPlace {
  role: WorkspaceRole
  /** The rights that count for them there, in the order of the list; none for a viewer. */
  rights: readonly CoworkRight[]
}

const LOOKS: PersonPlace = { role: 'viewer', rights: [] }

/** The place of somebody with `role` on the access list, who is `who` in the organisation; null: none, or no member any more. */
export function placeIn(role: WorkspaceRole | null | undefined, who: MemberStanding | null | undefined): PersonPlace | null {
  if (!role || !who) return null
  if (role === 'viewer') return LOOKS
  const rights = COWORK_RIGHTS.filter((right) => memberAllows(who, right))
  if (rights.length === COWORK_RIGHTS.length) return { role, rights }
  if (role === 'owner') return { role, rights: who.rights === undefined ? COWORK_RIGHTS : rights }
  return rights.length > 0 ? { role, rights } : LOOKS
}

/** Whether two answers of `placeIn` say the same. */
export const samePlace = (a: PersonPlace | null, b: PersonPlace | null): boolean =>
  a?.role === b?.role && (a?.rights ?? []).length === (b?.rights ?? []).length && (a?.rights ?? []).every((right) => b?.rights.includes(right))

/** Whether they may do this there. */
export const mayThere = (place: PersonPlace | null | undefined, right: CoworkRight): boolean => !!place && place.rights.includes(right)

/** Whether they may have an editor of their own there (SHW-6): it changes files, and it has a terminal. */
export const mayUseEditor = (place: PersonPlace | null | undefined): boolean => mayThere(place, 'cowork.files.change') && mayThere(place, 'cowork.terminal')

/** Whether they may do anything there but look: open its panels, wake it and put it to sleep. */
export const worksThere = (place: { role: WorkspaceAccessLevel } | null | undefined): boolean => !!place && place.role !== 'viewer'

/** The workspace is theirs: they say who is in it, give it to somebody else and delete it. */
export const ownsIt = (place: { role: WorkspaceAccessLevel } | null | undefined): boolean => place?.role === 'owner'

/** Whether somebody can be given a place with work in it: whoever has a right for a workspace in the organisation. */
export const canWorkInWorkspaces = (who: MemberStanding | null | undefined): boolean => !!who && COWORK_RIGHTS.some((right) => memberAllows(who, right))
