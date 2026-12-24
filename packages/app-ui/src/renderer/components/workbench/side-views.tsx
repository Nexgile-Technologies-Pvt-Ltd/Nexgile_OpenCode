/**
 * Views of the editor's side panel, chosen from the activity strip at the workbench's edge:
 * Explorer (E2-2), and the views other features add here (Search, Run and Debug, Problems). Each view is
 * a lazily loaded component that gets the folder it works in (use-workbench-root.ts).
 *
 * To add a view: write a component taking SideViewProps and append an entry below; its id is
 * what `showSideView` / the view's action opens.
 */

import * as React from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { Bug, CircleAlert, Files, Search, type LucideIcon } from 'lucide-react'

export interface SideViewProps {
  /** Folder the view works in: the focused chat's working directory; null before a chat is focused */
  root: string | null
  /**
   * Every folder of the focused chat's session, `root` first (multi-root, E2-10). Views that
   * work across a session's folders (Explorer, Search) use these; others keep using `root`.
   */
  roots: string[]
  /** Session that folder belongs to */
  sessionId: string | null
}

export interface SideViewDefinition {
  id: string
  /** i18n key of the view's name (activity strip tooltip and panel heading) */
  labelKey: string
  icon: LucideIcon
  /** Action that shows the view; its shortcut is shown in the tooltip */
  actionId?: string
  component: React.LazyExoticComponent<React.ComponentType<SideViewProps>>
}

export const SIDE_VIEWS: SideViewDefinition[] = [
  {
    id: 'explorer',
    labelKey: 'workbench.explorer.title',
    icon: Files,
    actionId: 'view.showExplorer',
    component: lazyPart(() => import('./explorer/ExplorerView')),
  },
  {
    id: 'search',
    labelKey: 'search.title',
    icon: Search,
    actionId: 'view.showSearch',
    component: lazyPart(() => import('./SearchView')),
  },
  {
    id: 'debug',
    labelKey: 'debug.title',
    icon: Bug,
    actionId: 'view.showDebug',
    component: lazyPart(() => import('./DebugView')),
  },
  {
    id: 'problems',
    labelKey: 'problems.title',
    icon: CircleAlert,
    actionId: 'view.showProblems',
    component: lazyPart(() => import('./ProblemsView')),
  },
]

export function getSideView(id: string | null | undefined): SideViewDefinition | undefined {
  return id ? SIDE_VIEWS.find(view => view.id === id) : undefined
}
