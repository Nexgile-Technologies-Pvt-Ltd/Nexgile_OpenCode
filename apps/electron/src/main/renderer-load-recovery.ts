/**
 * When a failed load of the app window should send it back to its start page (#13).
 *
 * `did-fail-load` also fires for the window's frames: an artifact or page frame whose `srcdoc` is
 * replaced while it loads (a theme switch, a new version) reports ERR_ABORTED (-3). Reloading the
 * window for that threw the person out of the artifact they had open, back to All Sessions. Only a
 * failed load of the window's own document is recovered, and never an aborted one: ERR_ABORTED means
 * another navigation took over, which is the load that counts.
 */
export const ERR_ABORTED = -3

export function shouldRecoverRendererLoad(errorCode: number, isMainFrame: boolean): boolean {
  return isMainFrame && errorCode !== ERR_ABORTED
}
