import { parseRouteToNavigationState } from '../../shared/route-parser'
import { isSessionsNavigation } from '../../shared/types'

interface SemanticHistoryKeyInput {
  workspaceSlug: string | null
  panelRoutes: string[]
  focusedPanelIndex: number
  sidebarParam: string
}

interface InitialRestoreGateInput {
  isReady: boolean
  isSessionsReady: boolean
  workspaceId: string | null
  initialRouteRestored: boolean
}

/**
 * Builds a semantic history key used to dedupe pushState entries.
 *
 * Includes focused panel index so states with duplicate routes remain distinct
 * when focus moves between panels.
 */
export function buildSemanticHistoryKey({
  workspaceSlug,
  panelRoutes,
  focusedPanelIndex,
  sidebarParam,
}: SemanticHistoryKeyInput): string {
  return [
    workspaceSlug ?? '',
    panelRoutes.join('|'),
    String(focusedPanelIndex),
    sidebarParam,
  ].join('::')
}

/**
 * Returns whether initial route restoration is allowed to run.
 */
export function canRunInitialRestore({
  isReady,
  isSessionsReady,
  workspaceId,
  initialRouteRestored,
}: InitialRestoreGateInput): boolean {
  return isReady && isSessionsReady && !!workspaceId && !initialRouteRestored
}

/**
 * Whether the initial restore opens the default view (All sessions). Only when the URL names no
 * route and nobody went anywhere yet: a navigation made while the sessions were still loading
 * (a click in the first second, an "open this artifact" from another window) is where the person
 * is, and the default must not take them away from it.
 */
export function shouldOpenDefaultRoute({
  hasUrlRoute,
  navigatedBeforeRestore,
}: {
  hasUrlRoute: boolean
  navigatedBeforeRestore: boolean
}): boolean {
  return !hasUrlRoute && !navigatedBeforeRestore
}

/**
 * Brings the browser's address up to date once a view is drawn. A navigation adds its history entry a moment after the
 * click (`pushPending`), but React may draw the new view first, when the click changed something else as well. The entry
 * is then added here: bringing the current entry up to date before it would write the new address over the page the
 * person came from, and Back would stay where they are.
 */
export function writeHistoryAfterRender({
  pushPending,
  push,
  replace,
}: {
  pushPending: boolean
  push: () => void
  replace: () => void
}): void {
  if (pushPending) push()
  replace()
}

/**
 * How the app shell leaves a settings route on a wide screen, where Settings is a window over the current view: `back` to
 * the view before it, or `replace` it with the chats when the address was the first one. `null`: nothing to do, or not
 * yet. Before the address is restored a navigation does not hold: the restore would put the settings page back.
 */
export function settingsRedirect({
  isCompact,
  isOnSettings,
  isRestored,
  redirected,
  canGoBack,
}: {
  isCompact: boolean
  isOnSettings: boolean
  isRestored: boolean
  /** This visit was sent on already; the back navigation has not landed yet */
  redirected: boolean
  canGoBack: boolean
}): 'back' | 'replace' | null {
  if (isCompact || !isOnSettings || !isRestored || redirected) return null
  return canGoBack ? 'back' : 'replace'
}

/**
 * Whether the person stands on a list of sessions with none selected, where the app starts a new one by itself. Asked
 * again at the moment it does: on a busy machine the page they went to meanwhile may not be drawn yet, and the new
 * session would take them away from it.
 */
export function standsOnNoSession(route: string | null | undefined): boolean {
  const state = route ? parseRouteToNavigationState(route) : null
  // No route is all sessions too
  return !state || (isSessionsNavigation(state) && !state.details)
}

/**
 * Whether a session that has just been made takes over the focused panel. Making one takes a
 * moment (longer on a busy machine); if the panel moved in that time, the person chose somewhere
 * newer and stays there. The session is still made and listed. (#287: the empty history view's
 * automatic "New chat" landed after a page had been opened and took the person away from it.)
 */
export function shouldFollowNewSession(routeBefore: string | null | undefined, routeNow: string | null | undefined): boolean {
  return (routeBefore ?? null) === (routeNow ?? null)
}
