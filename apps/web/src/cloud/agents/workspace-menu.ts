/**
 * The web host's workspace menu (WEB-04 step 6): what the shared app's workspace switchers list inside a cloud
 * workspace page, from the tab's workspace cache (`workspaces-store.ts`, so the switcher adds no list request of its
 * own). Items are the organisation's workspaces the person may open (`owner`, `editor`, `viewer`: never `manage`,
 * which has no Open), with their state's words and the current one checked; "All workspaces" is the Agents home and
 * "New workspace" its page when the person's role may create one. Choosing any of them is a full page load.
 *
 * WEB-05 passes `createWorkspaceMenu(...)` as `workspaceMenu` when it mounts the shared app on a workspace page, with
 * Account (`/account`) and Sign out (WEB-03's session sign-out).
 */
import { i18n } from '@nexgile/shared/i18n'
import type { OrgRole, Workspace } from '@nexgile/platform-client'
import type { HostWorkspaceMenu, WorkspaceItem } from '@/host/types'
import { orgBySlug } from '../../shell/session'
import { spaceWording } from '../../shell/space-wording'
import { agentsPath, canCreateWorkspace, groupWorkspaces, newWorkspacePath, workspaceActions, workspacePath } from './agents-model'
import { shownState, WORKSPACE_STATE_KEYS } from './state-labels'
import { useWorkspaces, workspacesStoreFor, type WorkspacesStore } from './workspaces-store'

export interface WorkspaceMenuOptions {
  orgId: string
  orgSlug: string
  role: OrgRole
  /** The workspace the page shows. */
  currentId: string
  store?: WorkspacesStore
  translate?: (key: string) => string
  /** The account page (WEB-05). */
  accountHref?: string
  /** Signs the person out (WEB-05). */
  signOut?: () => void
}

/** The menu's items: workspaces the person may open, newest activity first ("Yours", then "Shared with you"). */
export function workspaceMenuItems(items: readonly Workspace[], options: Pick<WorkspaceMenuOptions, 'orgSlug' | 'currentId' | 'translate'>): WorkspaceItem[] {
  // Outside React, so outside `SpaceWording`: the menu's own space decides the wording (ADR 0014)
  const translate = options.translate ?? ((key: string) => i18n.t(key, spaceWording(orgBySlug(options.orgSlug))))
  const groups = groupWorkspaces(items)
  return [...groups.yours, ...groups.shared]
    .filter(ws => workspaceActions(ws).includes('open') || ws.id === options.currentId)
    .map(ws => ({
      id: ws.id,
      name: ws.name,
      state: translate(WORKSPACE_STATE_KEYS[shownState(ws)]),
      current: ws.id === options.currentId,
      href: workspacePath(options.orgSlug, ws.id),
    }))
}

export function createWorkspaceMenu(options: WorkspaceMenuOptions): HostWorkspaceMenu {
  const store = options.store ?? workspacesStoreFor(options.orgId)
  const allHref = agentsPath(options.orgSlug)
  const newHref = canCreateWorkspace(options.role) ? newWorkspacePath(options.orgSlug) : null
  return {
    useItems() {
      const { items } = useWorkspaces(options.orgId, store)
      return { items: workspaceMenuItems(items, options), allHref, newHref, accountHref: options.accountHref ?? null, signOut: options.signOut ?? null }
    },
  }
}
