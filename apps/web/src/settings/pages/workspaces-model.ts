/**
 * What the Workspaces settings page (WEB-07 step 4) offers for each workspace, and the words of its refusals. The page
 * never decides permissions itself: it reads `myAccess` (PLT-07) and the person's organisation role (PLT-04), and the
 * server still decides every request.
 *
 * | control | offered when |
 * |---|---|
 * | Who can open it | `myAccess: 'owner'` on an interactive workspace (only the owner changes the access list) |
 * | Secrets | the same: PLT-07 grants `workspace.secret.manage` to the owner and to no one else |
 * | Transfer | an owner or admin of the organisation, when the workspace's owner left the organisation (PLT-07 transfers only then) |
 * | Code index | anyone who sees the workspace, when it checks out a repository (SAG-07: the dialog shows each repository's index; Rebuild index is for the owner and `manage`) |
 * | Settings (name, size, idle time, time zone), Stop, Delete | its owner, and the organisation's owners and admins, in the states WEB-04's home offers them |
 *
 * The workspaces of agents (`kind: 'specs_agent'`, SAG-01, `'studio_agent'`, STU-3, `'review_agent'`, PRQ-1, and `'search_agent'`, SCN-2) are listed for owners and admins only, with Code index,
 * Settings, Stop and Delete: nobody opens them, so they have no access list or secrets and are never transferred from here.
 *
 * On the access list, an organisation viewer can only be a workspace viewer (PLT-07 answers 403 `org_viewer` for
 * Editor), so the role choice offers Viewer only for them.
 */
import { canWorkIn, memberAllows, WORKSPACE_MEMBER_ROLES, type Member, type MemberStanding, type Workspace, type WorkspaceAccessEntry, type WorkspaceMemberRole } from '@nexgile/platform-client'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { managesWorkspace, workspaceActions } from '../../cloud/agents/agents-model'
import { detailNumber, reasonOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export type WorkspaceControl = 'access' | 'secrets' | 'transfer' | 'codeIndex' | 'settings' | 'stop' | 'delete'

/** The controls of a workspace's row, in the order the row shows them. */
export function workspaceControls(ws: Pick<Workspace, 'kind' | 'myAccess' | 'state' | 'desiredState' | 'owner' | 'repositories' | 'line'>, who?: MemberStanding): WorkspaceControl[] {
  const controls: WorkspaceControl[] = []
  const manager = managesWorkspace(ws, who)
  const actions = workspaceActions(ws, who)
  const leaving = ws.desiredState === 'deleted' || ws.state === 'deleting' || ws.state === 'deleted'
  if (ws.kind === 'interactive' && ws.myAccess === 'owner' && !leaving) controls.push('access', 'secrets')
  if (ws.kind === 'interactive' && manager && ws.owner.left && !leaving) controls.push('transfer')
  if (ws.myAccess && !leaving && ws.repositories.some(r => !r.removed)) controls.push('codeIndex')
  if (manager && actions.includes('settings')) controls.push('settings')
  if (manager && actions.includes('stop')) controls.push('stop')
  if (manager && actions.includes('delete')) controls.push('delete')
  return controls
}

/** Whether the person sees the "Specs agent workspaces" filter (organisation owners and admins: `workspace.manage`). */
export function canSeeSpecsAgentWorkspaces(who: MemberStanding): boolean {
  return memberAllows(who, 'workspace.manage')
}

/** The roles the owner may give a member: only Viewer to somebody who may do nothing in a workspace. */
export function accessRoleOptions(member: WhereTheyWork | undefined): readonly WorkspaceMemberRole[] {
  return member && !canWorkIn(member, 'cowork') ? ['viewer'] : WORKSPACE_MEMBER_ROLES
}
type WhereTheyWork = Pick<Member, 'role' | 'worksIn'>

/** Organisation members not yet on the access list, by name. */
export function addableMembers(members: readonly Member[], access: readonly Pick<WorkspaceAccessEntry, 'userId'>[]): Member[] {
  const listed = new Set(access.map(a => a.userId.toLowerCase()))
  return members.filter(m => !m.accountDeleted && !listed.has(m.userId.toLowerCase())).sort((a, b) => memberLabel(a).localeCompare(memberLabel(b), shownLocale()))
}

/** Who may receive a workspace whose owner left: a member who may work in one. */
export function transferCandidates(members: readonly Member[], formerOwnerId: string): Member[] {
  return members
    .filter(m => m.userId.toLowerCase() !== formerOwnerId.toLowerCase() && canWorkIn(m, 'cowork') && !m.accountDeleted)
    .sort((a, b) => memberLabel(a).localeCompare(memberLabel(b), shownLocale()))
}

/** A member's name for a list: the display name, else the email (owners and admins see it), else `unnamed`, else the id. */
export function memberLabel(member: Pick<Member, 'displayName' | 'email' | 'userId'>, unnamed?: string): string {
  return member.displayName || member.email || unnamed || member.userId
}

/** The name of whoever added a person to the list, from the members read for the dialog; null when not known. */
export function addedByName(addedBy: string | null, members: readonly Member[], unnamed?: string): string | null {
  if (!addedBy) return null
  const found = members.find(m => m.userId.toLowerCase() === addedBy.toLowerCase())
  return found ? memberLabel(found, unnamed) : null
}

/** The access list in a stable order: the owner first, then editors, then viewers, each by name. */
export function sortAccess(items: readonly WorkspaceAccessEntry[]): WorkspaceAccessEntry[] {
  const rank = { owner: 0, editor: 1, viewer: 2 } as const
  return [...items].sort((a, b) => rank[a.role] - rank[b.role] || (a.displayName ?? '').localeCompare(b.displayName ?? '', shownLocale()) || a.userId.localeCompare(b.userId, shownLocale()))
}

/** PLT-07's refusals on the access list and on transfer, worded; anything else as on every settings page. */
export function workspacesProblem(error: unknown): SettingsProblem {
  const reason = reasonOf(error)
  switch (reason) {
    case 'org_viewer':
      return { key: 'web.settings.workspaces.orgViewerOnly' }
    case 'owner':
      return { key: 'web.settings.workspaces.ownerFixed' }
    case 'access_list_full':
      return { key: 'web.settings.workspaces.accessListFull', values: { max: detailNumber(error, 'max') ?? 1000 } }
    case 'own_rows':
      return { key: 'web.settings.workspaces.ownRows' }
    case 'owner_is_member':
      return { key: 'web.settings.workspaces.ownerIsMember' }
    case 'workspace_deleted':
      return { key: 'web.settings.workspaces.beingDeleted', gone: true }
    case 'specs_agent':
      return { key: 'web.settings.workspaces.specsAgentNoAccess' }
    case 'studio_agent':
      return { key: 'web.settings.workspaces.studioAgentNoAccess' }
    case 'review_agent':
      return { key: 'web.settings.workspaces.reviewAgentNoAccess' }
    case 'search_agent':
      return { key: 'web.settings.workspaces.searchAgentNoAccess' }
  }
  // A 404 is the workspace, or the person (no longer a member, or already off the list): the page reads again
  return settingsProblem(error)
}

export { workspaceTitle } from '../../cloud/agents/agents-model'
