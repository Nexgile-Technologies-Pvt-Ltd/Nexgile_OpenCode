/**
 * What the Agents home offers for each workspace (WEB-04 steps 1 and 2). The page never decides permissions itself:
 * it reads `myAccess` (PLT-07) and the person's organisation role (PLT-04), and a 403 from the server still wins
 * (`cloud.common.notAllowed`).
 *
 * | action | offered for `myAccess` | and when the state is |
 * |---|---|---|
 * | Open | owner, editor, viewer (a viewer's workspace page is read only, WEB-05) | not being deleted |
 * | Start | owner, editor, viewer, manage | stopped or failed, not asked to run already, and not in line for its start (TIM-4) |
 * | Stop | owner, editor, manage | asked to run: on its way to running, or running; in line it is taken out of it |
 * | Settings | owner, manage | not being deleted |
 * | Delete | owner, manage | not being deleted |
 *
 * An owner or admin of the organisation keeps what `manage` offers when the workspace's owner adds them as an editor
 * or a viewer: `myAccess` says the role they were given, and PLT-07 answers both.
 *
 * New workspace needs `workspace.create` (organisation owner, admin, editor); installing the GitHub App needs
 * `git.installation.manage` (owner, admin).
 */
import { memberAllows, type CoworkRight, type MemberStanding, type Workspace, type WorkspaceAccessLevel } from '@nexgile/platform-client'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { hasLostItsPlace, isInLine } from './state-labels'

export type WorkspaceAction = 'open' | 'start' | 'stop' | 'settings' | 'delete'

const BY_ACCESS: Readonly<Record<WorkspaceAccessLevel, readonly WorkspaceAction[]>> = {
  owner: ['open', 'start', 'stop', 'settings', 'delete'],
  editor: ['open', 'start', 'stop'],
  viewer: ['open', 'start'],
  manage: ['start', 'stop', 'settings', 'delete'],
}

const IN_ORDER: readonly WorkspaceAction[] = ['open', 'start', 'stop', 'settings', 'delete']

/** Whether the person may stop, set and delete the workspace: its owner, and the organisation's owners and admins, added to it or not. */
export function managesWorkspace(ws: Pick<Workspace, 'myAccess'>, who: MemberStanding | undefined): boolean {
  if (!(ws.myAccess in BY_ACCESS)) return false
  return ws.myAccess === 'owner' || ws.myAccess === 'manage' || (who !== undefined && memberAllows(who, 'workspace.manage'))
}

/** CTL-3: whether the person works in the workspace and their roles in the organisation let them do this there. `myRights` is left out when they let them do all of it. */
export const mayInWorkspace = (ws: Pick<Workspace, 'myAccess' | 'myRights'> | null | undefined, right: CoworkRight): boolean =>
  !!ws && (ws.myAccess === 'owner' || ws.myAccess === 'editor') && (ws.myRights === undefined || ws.myRights.includes(right))

/** The actions the home shows for a workspace, in the order it shows them. */
export function workspaceActions(ws: Pick<Workspace, 'myAccess' | 'state' | 'desiredState' | 'cowork' | 'line' | 'runsOn'> & { owner?: { left: boolean } }, who?: MemberStanding): WorkspaceAction[] {
  const own = BY_ACCESS[ws.myAccess] ?? []
  const allowed = IN_ORDER.filter(action => own.includes(action) || (managesWorkspace(ws, who) && BY_ACCESS.manage.includes(action)))
  const gone = ws.state === 'deleting' || ws.state === 'deleted' || ws.desiredState === 'deleted'
  return allowed.filter((action) => {
    if (gone) return false
    if (ws.cowork && !ws.cowork.canRun && (action === 'start' || action === 'stop')) return false
    switch (action) {
      case 'open':
        return true
      case 'start':
        // Without an owner nobody starts it (`owner_left`): an admin passes it on first. And its place may be gone (MCH-9)
        return !ws.owner?.left && !hasLostItsPlace(ws) && !isInLine(ws) && ws.desiredState !== 'running' && (ws.state === 'stopped' || ws.state === 'failed')
      case 'stop':
        return ws.desiredState === 'running' || isInLine(ws)
      case 'settings':
      case 'delete':
        return true
    }
  })
}

/** Whether the person may create a workspace (`workspace.create`). */
export function canCreateWorkspace(who: MemberStanding): boolean {
  return memberAllows(who, 'workspace.create')
}

/** Whether the person may install the GitHub App (`git.installation.manage`). */
export function canInstallApp(who: MemberStanding): boolean {
  return memberAllows(who, 'git.installation.manage')
}

export interface WorkspaceGroups {
  /** `myAccess: 'owner'`. */
  yours: Workspace[]
  /** `editor` or `viewer`: added by the owner. */
  shared: Workspace[]
  /** `manage`: an organisation owner or admin who was not added. */
  other: Workspace[]
}

/** When the workspace was last used, for sorting: its last activity, else when it was made. */
export function activityTime(ws: Pick<Workspace, 'lastActiveAt' | 'createdAt'>): number {
  const at = Date.parse(ws.lastActiveAt ?? ws.createdAt)
  return Number.isFinite(at) ? at : 0
}

/** The home's three groups, each newest activity first (then by name, so the order never jumps). */
export function groupWorkspaces(items: readonly Workspace[]): WorkspaceGroups {
  const sorted = [...items].sort((a, b) => activityTime(b) - activityTime(a) || a.name.localeCompare(b.name, shownLocale()) || a.id.localeCompare(b.id, shownLocale()))
  return {
    yours: sorted.filter(w => w.myAccess === 'owner'),
    shared: sorted.filter(w => w.myAccess === 'editor' || w.myAccess === 'viewer'),
    other: sorted.filter(w => w.myAccess === 'manage'),
  }
}

/** The workspace's page. */
export function workspacePath(orgSlug: string, workspaceId: string): string {
  return `/o/${encodeURIComponent(orgSlug)}/agents/w/${encodeURIComponent(workspaceId)}`
}

export function agentsPath(orgSlug: string): string {
  return `/o/${encodeURIComponent(orgSlug)}/agents`
}

export function coworkPath(orgSlug: string): string {
  return `${agentsPath(orgSlug)}/open`
}

/** A server with no runner can still show the personal composer. */
export function openWorkspacePath(orgSlug: string, ws: Workspace): string {
  return ws.cowork && !ws.cowork.canRun ? coworkPath(orgSlug) : workspacePath(orgSlug, ws.id)
}

/** Where an owner or admin connects a Git host, GitHub or another one. */
export function gitSettingsPath(orgSlug: string): string {
  return `/o/${encodeURIComponent(orgSlug)}/settings/git`
}

/** The `notice` query value WEB-05's workspace page sends the person home with when its workspace was deleted. */
export const WORKSPACE_GONE_NOTICE = 'workspace_gone'

/** The Agents home saying the workspace the person had open was deleted (WEB-05). */
export function agentsGonePath(orgSlug: string): string {
  return `${agentsPath(orgSlug)}?notice=${WORKSPACE_GONE_NOTICE}`
}

/**
 * Whether the address carries the "workspace deleted" notice; when it does, the query is taken out of the address
 * (`replace`), so a reload does not say it again.
 */
export function takeGoneNotice(
  location: Pick<Location, 'search' | 'href'> | undefined = typeof window === 'undefined' ? undefined : window.location,
  replace: (href: string) => void = href => window.history.replaceState(window.history.state, '', href),
): boolean {
  if (!location) return false
  const params = new URLSearchParams(location.search)
  if (params.get('notice') !== WORKSPACE_GONE_NOTICE) return false
  const url = new URL(location.href)
  url.searchParams.delete('notice')
  replace(url.toString())
  return true
}

/**
 * WEB-04's new workspace page. `repository` (`owner/name`) is chosen when the page opens, and `returnTo` (a path of
 * this app) is where the person goes on once the new workspace's repositories are trusted (HND-02's Run in cloud dialog
 * comes back that way).
 */
export function newWorkspacePath(orgSlug: string, opts: { repository?: string; returnTo?: string } = {}): string {
  const params = new URLSearchParams()
  if (opts.repository) params.set('repository', opts.repository)
  if (opts.returnTo) params.set('returnTo', opts.returnTo)
  const query = params.toString()
  return `/o/${encodeURIComponent(orgSlug)}/agents/new${query ? `?${query}` : ''}`
}

/** A workspace's page that goes on to `returnTo` (a path of this app) once its owner trusted every repository. */
export const withReturnTo = (workspacePage: string, returnTo: string): string => `${workspacePage}?${new URLSearchParams({ returnTo }).toString()}`

/** WEB-18's usage page (WEB-01's placeholder until it lands), where a quota refusal links to. */
export function usagePath(orgSlug: string): string {
  return `/o/${encodeURIComponent(orgSlug)}/settings/usage`
}

/** The Delete button of the delete dialog: only for the name typed exactly (case and spaces included). */
export function deleteConfirmed(typed: string, name: string): boolean {
  return typed === name
}

/** What tells a workspace from the others: every agent's workspace has the same name, so its project stands beside it, with its key because two projects may share a name. */
export const workspaceTitle = (ws: Pick<Workspace, 'name' | 'project'>): string => (ws.project ? `${ws.name} (${ws.project.key}, ${ws.project.name})` : ws.name)
