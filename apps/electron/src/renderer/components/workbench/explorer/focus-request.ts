/**
 * "Put the keyboard in the explorer tree" (Show Explorer shortcut). The request is kept until the
 * tree has rows to focus, since the editor and the view load lazily on first use.
 */

export const EXPLORER_FOCUS_EVENT = 'nexgile:explorer-focus'

/** A request not met by then (no folder to show) is dropped, so it never steals focus later */
const REQUEST_TTL_MS = 5_000

let requestedAt = 0

export function requestExplorerFocus(): void {
  requestedAt = Date.now()
  window.dispatchEvent(new Event(EXPLORER_FOCUS_EVENT))
}

/** True once per request: the caller focuses the tree. */
export function takeExplorerFocusRequest(): boolean {
  const live = requestedAt > 0 && Date.now() - requestedAt < REQUEST_TTL_MS
  requestedAt = 0
  return live
}
