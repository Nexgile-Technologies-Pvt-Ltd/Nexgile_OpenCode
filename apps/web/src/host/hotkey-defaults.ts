/**
 * The web app's default shortcuts (WEB-12 step 6), FND-03's host field `hotkeyDefaults`: read after the person's own
 * bindings and before each action's `defaultHotkey`. A browser keeps some key combinations for itself and never passes
 * them to the page (Ctrl or Cmd with N, T or W in Chromium), so the actions the desktop puts there move to keys the
 * page gets. Proposed: the manual check of docs/cloud/supported-browsers.md ("Shortcuts the browser keeps") confirms
 * them per browser, and a key that turns out to be taken changes here.
 */
import type { ActionOverrides } from '@/actions/registry'

export const WEB_HOTKEY_DEFAULTS: ActionOverrides = {
  // Ctrl/Cmd+N opens a browser window
  'app.newChat': 'alt+n',
  // Ctrl/Cmd+T opens a browser tab
  'app.newChatInPanel': 'alt+shift+n',
  // Ctrl/Cmd+Shift+N opens a private window; the command palette still offers New Window (a new tab)
  'app.newWindow': null,
  // Ctrl/Cmd+Q quits the browser; quitting is a desktop action (WEB-02: menuQuit is desktop only)
  'app.quit': null,
}

/**
 * Key combinations the browsers of the policy keep for themselves (Proposed; the manual check lists them per browser).
 * No web default may use one: `__tests__/hotkey-defaults.test.ts`.
 */
export const BROWSER_RESERVED: readonly string[] = ['mod+n', 'mod+shift+n', 'mod+t', 'mod+shift+t', 'mod+w', 'mod+shift+w', 'mod+q', 'ctrl+tab', 'ctrl+shift+tab']
