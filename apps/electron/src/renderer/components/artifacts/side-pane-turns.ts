/**
 * The artifact panel and the browser beside one chat take turns. Both are drawn at the chat's side,
 * and together they left the transcript a sliver a word wide (a live model opened the browser to
 * check its page, then made the artifact, which opens by itself). The one opened last stays.
 */

export interface SidePaneTurnsState {
  /** The artifact the panel shows, or null when it is closed. */
  artifactId: string | null
  browserOpen: boolean
}

/** Which pane to close after a change from `before` to `now`; null when nothing has to. */
export function sidePaneToClose(before: SidePaneTurnsState, now: SidePaneTurnsState): 'browser' | 'artifact' | null {
  if (!now.artifactId || !now.browserOpen) return null
  if (now.artifactId !== before.artifactId) return 'browser'
  if (!before.browserOpen) return 'artifact'
  return null
}
