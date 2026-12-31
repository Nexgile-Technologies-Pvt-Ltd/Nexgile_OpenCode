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
import { useSyncExternalStore } from 'react'
import { i18n } from '@nexgile/shared/i18n'
import type { MemberStanding, Workspace } from '@nexgile/platform-client'
import type { HostWorkspaceMenu, WorkspaceItem } from '@/host/types'
import { platform } from '../../shell/platform'
import { orgBySlug } from '../../shell/session'
import { spaceWording } from '../../shell/space-wording'
import { agentsPath, canCreateWorkspace, groupWorkspaces, newWorkspacePath, openWorkspacePath, workspaceActions } from './agents-model'
import { checkWorkspaceName, NAME_FAULT_KEYS } from './new-workspace'
import { stateKeyOf } from './state-labels'
import { updateProblem } from './workspace-settings'
import { workspacesStoreFor, type AgentsClient, type WorkspacesStore } from './workspaces-store'

export interface WorkspaceMenuOptions {
  orgId: string
  orgSlug: string
  /** Who the person is in the organisation. */
  who: MemberStanding
  /** Null until the person has opened a workspace in Cowork. */
  currentId: string | null
  /** Given while Cowork shows without a running workspace: the person's own one, or null when they have none. */
  notRunning?: { personal: Pick<Workspace, 'cowork' | 'lastActiveAt'> | null }
  store?: WorkspacesStore
  client?: AgentsClient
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
      state: translate(stateKeyOf(ws)),
      current: ws.id === options.currentId,
      href: openWorkspacePath(options.orgSlug, ws),
    }))
}

/**
 * Why Cowork has no workspace to show yet, for the person: theirs starts with their first message, or again
 * with the next one, this server cannot run one, they have others to choose from, they may create one, or nobody
 * has shared one with them.
 */
function withoutWorkspaceKey(personal: Pick<Workspace, 'cowork' | 'lastActiveAt'> | null, items: readonly Workspace[], mayCreate: boolean): string {
  if (personal && !personal.cowork?.canRun) return 'cloud.cowork.noRunnerHere'
  if (personal) return personal.lastActiveAt ? 'cloud.cowork.stopped' : 'cloud.cowork.firstMessage'
  if (items.some(ws => workspaceActions(ws).includes('open'))) return 'cloud.cowork.chooseWorkspace'
  return mayCreate ? 'cloud.cowork.createWorkspace' : 'cloud.agents.empty.descriptionNoCreate'
}

export function createWorkspaceMenu(options: WorkspaceMenuOptions): HostWorkspaceMenu {
  const store = options.store ?? workspacesStoreFor(options.orgId)
  const allHref = agentsPath(options.orgSlug)
  const newHref = canCreateWorkspace(options.who) ? newWorkspacePath(options.orgSlug) : null
  const client = options.client ?? platform
  const words = (key: string, values?: Record<string, string | number>) => options.translate?.(key) ?? i18n.t(key, { ...spaceWording(orgBySlug(options.orgSlug)), ...values })
  const rename = async (name: string) => {
    if (!options.currentId) return
    const fault = checkWorkspaceName(name)
    if (fault) throw new Error(words(NAME_FAULT_KEYS[fault]))
    try {
      const { workspace } = await client.call('workspaces.update', { params: { orgId: options.orgId, workspaceId: options.currentId }, body: { name: name.trim() } })
      store.upsert(workspace)
    } catch (error) {
      const problem = updateProblem(error)
      throw new Error(words(problem.key, problem.values))
    }
  }
  const { notRunning } = options
  return {
    ...(notRunning ? { withoutWorkspace: () => words(withoutWorkspaceKey(notRunning.personal, store.getSnapshot().items, !!newHref)) } : {}),
    useItems() {
      const { items } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
      const current = items.find(ws => ws.id === options.currentId)
      const mayRename = !!current && workspaceActions(current, options.who).includes('settings')
      return { items: workspaceMenuItems(items, options), allHref, newHref, accountHref: options.accountHref ?? null, signOut: options.signOut ?? null, rename: mayRename ? rename : null }
    },
  }
}
