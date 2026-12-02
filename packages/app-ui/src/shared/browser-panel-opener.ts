/**
 * Opening an address in the focused session's Browser panel from outside the React tree (WEB-08 step 7). The web
 * host's `openUrl` sends a loopback address here (a dev server inside the workspace, printed in the terminal or a
 * chat, or a thread app's Open), because the person's own browser cannot reach the runner. The shared app registers
 * the opener once it is mounted (`App.tsx`), with the same steps its own links take: a new tab in the session's
 * Browser panel, the panel opened, the address loaded.
 */

/** Opens `url` in the focused session's Browser panel; false when there is no session to open it in. */
export type BrowserPanelOpener = (url: string) => Promise<boolean>

let opener: BrowserPanelOpener | null = null

/** The shared app's opener; returns the function that removes it. */
export function setBrowserPanelOpener(next: BrowserPanelOpener): () => void {
  opener = next
  return () => {
    if (opener === next) opener = null
  }
}

/** Opens `url` in the Browser panel; false when no opener is registered or it had no session to open it in. */
export async function openInBrowserPanel(url: string): Promise<boolean> {
  return opener ? opener(url) : false
}
