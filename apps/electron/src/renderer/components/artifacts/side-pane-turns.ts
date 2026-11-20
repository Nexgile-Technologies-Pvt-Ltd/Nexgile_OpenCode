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

/**
 * An artifact the agent's browser pushed aside, brought back when the agent's turn ends. A live
 * model opened its browser mid-turn to check a page, which closed the artifact the person was
 * looking at, and left an empty browser beside the chat when it finished. The browser the person
 * opens stays: only one opened while the agent works is the agent's.
 */
export interface DisplacedArtifact {
  /** The artifact the browser closed. */
  artifactId: string
}

/**
 * After a change, the artifact the agent's browser pushed aside (kept until the turn ends), or
 * null. It is recorded when the browser closes the panel during a turn, and forgotten when the
 * person opens an artifact or closes the browser themselves.
 */
export function nextDisplacedArtifact(
  displaced: DisplacedArtifact | null,
  before: SidePaneTurnsState,
  now: SidePaneTurnsState,
  closed: 'browser' | 'artifact' | null,
  processing: boolean,
): DisplacedArtifact | null {
  if (closed === 'artifact') return processing && now.artifactId ? { artifactId: now.artifactId } : null
  if (now.artifactId && now.artifactId !== before.artifactId) return null
  if (!now.browserOpen) return null
  return displaced
}

/** At the end of a turn: the artifact to show again in place of the agent's browser, or null. */
export function artifactToBringBack(displaced: DisplacedArtifact | null, now: SidePaneTurnsState, wasProcessing: boolean, processing: boolean): string | null {
  if (!displaced || !wasProcessing || processing) return null
  if (!now.browserOpen || now.artifactId) return null
  return displaced.artifactId
}
