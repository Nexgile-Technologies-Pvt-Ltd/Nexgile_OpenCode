/**
 * Navigation helpers
 *
 * Small pure helpers over `NavigationState`. Keep these stateless and free of
 * React/Jotai imports — they're consumed both inside hooks (PanelStackContainer)
 * and in synchronous callbacks (CompactBackButton).
 */

import type { NavigationState } from '../../shared/types'

/**
 * Returns true when the focused panel's nav state is in "detail" mode —
 * i.e. the user has drilled past the navigator into a specific item.
 *
 * Used by compact-mode logic to flip the layout from navigator-only to
 * content-only with a back-button overlay.
 *
 * Per-navigator semantics:
 * - sessions: a session is selected, or the board shows (it renders full-width in the content panel)
 * - settings: a subpage is selected (bare `settings` route → false)
 * - sources / skills / specs / automations / hooks: a detail item is selected
 * - pages / workflows / work items: always — they render full-width in the content panel
 *   (no navigator list to fall back to)
 */
export function isDetailNavState(navState: NavigationState | null): boolean {
  if (!navState) return false
  switch (navState.navigator) {
    case 'sessions':
      return navState.details !== null || navState.viewMode === 'board'
    case 'settings':
      return navState.subpage !== null
    case 'sources':
    case 'skills':
    case 'specs':
    case 'steering':
    case 'automations':
    case 'hooks':
    case 'projects':
      return navState.details !== null
    case 'pages':
    case 'artifacts':
    case 'workflows':
    case 'workItems':
    case 'allWork':
      return true
  }
}
