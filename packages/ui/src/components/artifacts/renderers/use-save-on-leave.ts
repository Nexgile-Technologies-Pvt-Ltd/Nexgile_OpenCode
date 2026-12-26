/**
 * Saves the edits of a sheet or a whiteboard before the page goes away: hidden, reloaded or closed.
 *
 * `beforeunload` is the one that counts in a browser: by `pagehide` the connection to the workspace
 * is closed, and what is sent then never arrives. `pagehide` stays for a page that goes away without
 * `beforeunload` (a phone's browser).
 */

import * as React from 'react'

/** Calls `save` whenever the page may go away; returns what stops it, which saves a last time. */
export function saveOnLeave(save: () => void): () => void {
  const onHide = () => { if (document.visibilityState === 'hidden') save() }
  document.addEventListener('visibilitychange', onHide)
  window.addEventListener('beforeunload', save)
  window.addEventListener('pagehide', save)
  return () => {
    document.removeEventListener('visibilitychange', onHide)
    window.removeEventListener('beforeunload', save)
    window.removeEventListener('pagehide', save)
    save()
  }
}

/** `saveOnLeave` while the grid or the board is on the screen, and once more when it goes. */
export function useSaveOnLeave(save: () => void): void {
  React.useEffect(() => saveOnLeave(save), [save])
}
