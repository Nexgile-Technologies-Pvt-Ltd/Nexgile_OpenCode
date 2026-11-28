/**
 * Ask the Search view to take focus (Cmd/Ctrl+Shift+F), optionally with a query to search for.
 * Kept apart from SearchView.tsx so the shell can call it without loading the view.
 */

export const SEARCH_VIEW_FOCUS_EVENT = 'nexgile:search-view-focus'

let pending: { seed?: string } | null = null

/** Focus the Search view's input; a view that mounts later picks the request up. */
export function focusSearchView(seed?: string): void {
  pending = { seed }
  window.dispatchEvent(new CustomEvent(SEARCH_VIEW_FOCUS_EVENT))
}

/** Called by the Search view: the focus request waiting for it, if any. */
export function takeSearchViewFocusRequest(): { seed?: string } | null {
  const request = pending
  pending = null
  return request
}
