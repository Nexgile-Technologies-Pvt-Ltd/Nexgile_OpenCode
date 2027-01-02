export type BrowserOwnershipReleaser = {
  clearVisualsForSession(sessionId: string): Promise<void>
  unbindAllForSession(sessionId: string): void
}

/**
 * Release this session's browser ownership when the agent is forced to stop
 * (plan submitted, auth interrupt, user stop). Accepts either a direct
 * releaser handle (local Electron path) or a per-session resolver
 * (server path, where the actual BPM may be a `RemoteBrowserPaneManager`).
 *
 * `getBpm` is preferred — it lets the caller bind release to the right
 * session-scoped BPM without leaking session identity into the releaser type.
 *
 * It never throws: the end of the turn comes after it, and the person waits for that. Where no desktop app is connected (the engine of the
 * terminal program, a server) the browser is a remote one, and taking its marks away fails with BROWSER_NO_CAPABLE_CLIENT. `onError` is told.
 */
export async function releaseBrowserOwnershipOnForcedStop(
  source: BrowserOwnershipReleaser | ((sessionId: string) => BrowserOwnershipReleaser | null) | null | undefined,
  sessionId: string,
  onError: (error: unknown) => void = () => {},
): Promise<void> {
  if (!source) return
  try {
    const releaser = typeof source === 'function' ? source(sessionId) : source
    if (!releaser) return
    await releaser.clearVisualsForSession(sessionId).catch(onError)
    releaser.unbindAllForSession(sessionId)
  } catch (error) {
    onError(error)
  }
}
