/**
 * Navigation Utilities
 *
 * Provides a unified `navigate()` function for internal navigation.
 * Works by dispatching a custom event that the NavigationContext listens for.
 *
 * Usage:
 *   import { navigate, routes } from '@/lib/navigate'
 *
 *   navigate(routes.tab.settings())
 *   navigate(routes.action.newChat({ agentId: 'claude' }))
 *   navigate(routes.view.allSessions())
 */

import { routes, type Route } from '../../shared/routes'

// Re-export routes for convenience
export { routes }
export type { Route }

// Event name for internal navigation
export const NAVIGATE_EVENT = 'craft-agent-navigate'

export interface NavigateOptions {
  /** Open the target in a new panel instead of navigating the current one */
  newPanel?: boolean
  /**
   * Optional explicit lane target for new-panel opens.
   *
   * This is intentionally generic (not browser-specific) so future lane types
   * can reuse the same API without introducing per-feature navigation flags.
   */
  targetLaneId?: 'main'
  /** Skip auto-selecting first item when navigating to a list view (used when closing panels) */
  skipAutoSelect?: boolean
  /** Take the place of the current history entry: Back then leads to what was before it, not to it */
  replace?: boolean
  /** A newly created session may not be in the mounted app's cache yet. */
  refreshSession?: boolean
}

/**
 * Navigate to a route
 *
 * This dispatches a custom event that the NavigationContext listens for.
 * Can be called from anywhere in the app.
 */
export function navigate(route: Route, options?: NavigateOptions): void {
  const event = new CustomEvent(NAVIGATE_EVENT, {
    detail: { route, ...options },
    bubbles: true,
  })
  window.dispatchEvent(event)
}

let routeNow: () => string | null = () => null
/** The provider says which route the focused panel shows. @returns stops saying so */
export function sayRoute(read: () => string | null): () => void {
  routeNow = read
  return () => { if (routeNow === read) routeNow = () => null }
}

/** Taken before something that lasts. What it gives says afterwards whether the person is still on the same route. */
export function stillHere(): () => boolean {
  const from = routeNow()
  return () => routeNow() === from
}

/** @returns whether it went */
export type GoFromHere = (route: Route, options?: NavigateOptions) => boolean

let presses = 0
/**
 * `navigate()` for what is made, copied or deleted first, which may take seconds. Taken at the press, and called once the answer is there: it
 * goes only when the person is still where they pressed. Whoever has gone on to another chat or page by then stays there (#287, #2490), and of
 * two presses at one place the later one decides.
 */
export function navigateFromHere(): GoFromHere {
  const press = ++presses
  const isHere = stillHere()
  return (route, options) => {
    if (press !== presses || !isHere()) return false
    navigate(route, options)
    return true
  }
}

/**
 * Answers every `navigate()` with whatever `handler.current` is at that moment.
 *
 * The provider's own navigate function changes whenever what it depends on does. Were the listener replaced with it,
 * a `navigate()` from an effect of the same render would reach nobody: React takes every old listener off before it
 * runs the first new effect, and a child's effects run before its parent's.
 *
 * @returns stops listening
 */
export function listenForNavigate(
  handler: { readonly current: (route: Route, options?: NavigateOptions) => unknown },
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  const onNavigate = (event: Event) => {
    const detail = (event as CustomEvent<({ route?: Route } & NavigateOptions) | undefined>).detail
    if (!detail?.route) return
    const { route, ...options } = detail
    void handler.current(route, Object.keys(options).length > 0 ? options : undefined)
  }
  target.addEventListener(NAVIGATE_EVENT, onNavigate)
  return () => target.removeEventListener(NAVIGATE_EVENT, onNavigate)
}
